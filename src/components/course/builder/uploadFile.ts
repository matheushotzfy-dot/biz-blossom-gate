import { supabase } from "@/integrations/supabase/client";

export interface UploadResult { error: { message: string; statusCode?: number } | null }
export interface UploadOptions {
  contentType: string;
  /** 0 a 1. Sem andamento conhecido (caminho do SDK) recebe `null`. */
  onProgress?: (fraction: number | null) => void;
  signal?: AbortSignal;
}

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};

/**
 * Envia um arquivo para o storage com andamento e cancelamento. Usa o mesmo endereço e formato do SDK
 * (`POST /storage/v1/object/<bucket>/<caminho>`, sem sobrescrever); se o pedido falhar antes de enviar o
 * primeiro byte (rede, CSP, sem sessão), cai para `supabase.storage.upload`, que não tem andamento.
 */
export async function uploadWithProgress(bucket: string, path: string, file: Blob, opts: UploadOptions): Promise<UploadResult> {
  const sdk = async (): Promise<UploadResult> => {
    opts.onProgress?.(null);
    if (opts.signal?.aborted) return { error: { message: "aborted" } };
    const { error } = await supabase.storage.from(bucket).upload(path, file, { contentType: opts.contentType, upsert: false });
    if (opts.signal?.aborted) return { error: { message: "aborted" } };
    return { error: error ? { message: error.message, statusCode: Number((error as { statusCode?: string }).statusCode) || undefined } : null };
  };

  const base = env.VITE_SUPABASE_URL;
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!base || !key || typeof XMLHttpRequest === "undefined") return sdk();
  let token: string | undefined;
  try {
    const { data } = await supabase.auth.getSession();
    token = data?.session?.access_token;
  } catch {
    token = undefined;
  }
  if (!token) return sdk();

  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return new Promise<UploadResult>((resolve) => {
    const xhr = new XMLHttpRequest();
    let started = false;
    const onAbort = () => xhr.abort();
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    const done = (r: UploadResult) => { opts.signal?.removeEventListener("abort", onAbort); resolve(r); };

    xhr.open("POST", `${base.replace(/\/$/, "")}/storage/v1/object/${bucket}/${encoded}`);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("apikey", key);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.setRequestHeader("Content-Type", opts.contentType || "application/octet-stream");
    xhr.setRequestHeader("cache-control", "max-age=3600");
    xhr.upload.onprogress = (e) => {
      if (e.loaded > 0) started = true;
      if (e.lengthComputable) opts.onProgress?.(Math.min(1, e.loaded / e.total));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) { opts.onProgress?.(1); done({ error: null }); return; }
      let message = `HTTP ${xhr.status}`;
      try {
        const body = JSON.parse(xhr.responseText || "{}");
        message = body.message || body.error || message;
      } catch { /* corpo que não é JSON */ }
      done({ error: { message, statusCode: xhr.status } });
    };
    xhr.onerror = () => { if (!started) void sdk().then(done); else done({ error: { message: "network" } }); };
    xhr.onabort = () => done({ error: { message: "aborted" } });
    if (opts.signal?.aborted) { xhr.abort(); return; }
    opts.onProgress?.(0);
    xhr.send(file);
  });
}
