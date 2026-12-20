import { useCallback, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { safeNavigationUrl } from "@/lib/safeUrl";
import { assetPath, imageProblem } from "./raceModel";

export const RACE_KEY = ["admin-race"] as const;
export const LIST_KEY = [...RACE_KEY, "list"] as const;
export const DETAIL_KEY = [...RACE_KEY, "detail"] as const;
const BUCKET = "race-assets";

/** Chama uma função do banco e lança o erro (a tela mostra a mensagem em português). */
export async function callRpc(name: string, args?: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.rpc(name as never, (args ?? {}) as never);
  if (error) throw error;
  return data;
}

export function useRefreshRace() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: LIST_KEY });
    void qc.invalidateQueries({ queryKey: DETAIL_KEY });
  };
}

/**
 * O bucket é privado: o seller lê por link assinado (edge `get-race-asset-urls`) e o admin, aqui.
 * Link de fora do bucket é usado como está (só http e https).
 */
export function useAssetUrl(url: string | null | undefined): string | null {
  const path = assetPath(url);
  const q = useQuery({
    queryKey: [...RACE_KEY, "asset", path],
    enabled: !!path,
    staleTime: 50 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path as string, 3600);
      if (error) throw error;
      return data.signedUrl;
    },
  });
  if (!url) return null;
  if (path) return q.data ?? null;
  return safeNavigationUrl(url);
}

/** Envia a imagem para `race-assets/<corrida>/…` (o seller só lê arquivos que começam com o id da corrida ativa). Devolve o endereço a gravar. */
export async function uploadRaceImage(raceId: string, kind: string, file: File): Promise<string> {
  const problem = imageProblem(file);
  if (problem) throw new Error(problem);
  const safeName = file.name.replace(/[^\w.-]/g, "_").slice(-60);
  const path = `${raceId}/${kind}-${Date.now()}-${safeName}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { upsert: false, contentType: file.type });
  if (error) throw error;
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

/** Apaga as imagens de uma corrida que foi removida. Se falhar, só sobra arquivo solto: não vale travar a tela. */
export async function removeRaceFiles(raceId: string): Promise<void> {
  try {
    const { data } = await supabase.storage.from(BUCKET).list(raceId, { limit: 100 });
    const files = (data ?? []).map((f) => `${raceId}/${f.name}`);
    if (files.length > 0) await supabase.storage.from(BUCKET).remove(files);
  } catch { /* arquivo solto não faz mal */ }
}

/** Apaga do bucket as imagens de corrida que deixaram de ser usadas. Link de fora do bucket é ignorado; falha não trava a tela. */
export async function removeRaceAssets(urls: Array<string | null | undefined>): Promise<void> {
  const paths = [...new Set(urls.map(assetPath).filter((p): p is string => !!p))];
  if (paths.length === 0) return;
  try { await supabase.storage.from(BUCKET).remove(paths); } catch { /* arquivo solto não faz mal */ }
}

/**
 * Imagens enviadas num formulário aberto. O envio acontece ao escolher o arquivo, antes de salvar; sem isto
 * a imagem trocada, a removida e a de um formulário cancelado ficavam no bucket para sempre (bug B14).
 * `saved(finais, antes)`: depois que o banco confirmou, apaga as antigas trocadas e as enviadas que não ficaram.
 * `cancelled()`: o formulário fechou sem salvar, apaga tudo que foi enviado nele.
 */
export function useAssetUploads() {
  const sent = useRef<string[]>([]);
  const track = useCallback((url: string) => { if (url) sent.current.push(url); }, []);
  const saved = useCallback((final: Array<string | null | undefined>, before: Array<string | null | undefined>) => {
    const keep = new Set(final.filter(Boolean) as string[]);
    const drop = [...before.filter((u) => !!u && !keep.has(u as string)), ...sent.current.filter((u) => !keep.has(u))];
    sent.current = [];
    void removeRaceAssets(drop);
  }, []);
  const cancelled = useCallback(() => { const drop = sent.current; sent.current = []; void removeRaceAssets(drop); }, []);
  const reset = useCallback(() => { sent.current = []; }, []);
  return { track, saved, cancelled, reset };
}
