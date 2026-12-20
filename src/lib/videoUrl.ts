/**
 * Vídeo da aula: uma classificação só para o construtor (seller) e a área do aluno.
 * Regra: só `https://`. Arquivo do bucket "course-content" é tocado por link assinado (ver courseFiles.ts).
 */
import { courseContentPathFromUrl } from "@/lib/courseFiles";

const YOUTUBE_ID = /^[A-Za-z0-9_-]{6,20}$/;

/** Id do vídeo do YouTube: watch?v=, watch?x=1&v=, youtu.be/, embed/, v/, shorts/, live/ e youtube-nocookie.com. */
export function extractYouTubeId(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  const host = parsed.hostname.replace(/^(www\.|m\.|music\.)/, "");
  let id: string | null = null;
  if (host === "youtu.be") id = parsed.pathname.split("/")[1] ?? null;
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts[0] === "watch") id = parsed.searchParams.get("v");
    else if (["embed", "v", "shorts", "live"].includes(parts[0] ?? "")) id = parts[1] ?? null;
  }
  return id && YOUTUBE_ID.test(id) ? id : null;
}

export function extractVimeoId(url: string): string | null {
  const m = url.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  return m ? m[1] : null;
}

/** Hosts de player liberados no CSP (`frame-src` do index.html). */
export const EMBED_HOSTS = ["fast.wistia.net", "player.hotmart.com", "cdn.embedly.com", "iframe.mediadelivery.net"];

const ALLOWED_VIDEO_HOSTS = [
  "youtube.com", "www.youtube.com", "youtu.be", "youtube-nocookie.com", "www.youtube-nocookie.com",
  "player.vimeo.com", "vimeo.com", "www.vimeo.com",
  ...EMBED_HOSTS,
];

export function isAllowedVideoUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && ALLOWED_VIDEO_HOSTS.some((d) => u.hostname === d || u.hostname.endsWith("." + d));
  } catch {
    return false;
  }
}

const FILE_EXT = /\.(mp4|webm|ogg|ogv|mov|m4v)$/i;

export type VideoKind = "none" | "file" | "youtube" | "vimeo" | "embed" | "link";
export interface VideoInfo {
  kind: VideoKind;
  /** Endereço para o iframe (YouTube, Vimeo, players liberados). */
  embedUrl?: string;
  /** Nome curto da origem, para a tela ("YouTube", "Arquivo enviado"…). */
  source: string;
}

/**
 * O que é o vídeo da aula. `file` = arquivo do bucket ou endereço https terminado em .mp4/.webm/.ogg/.ogv/.mov/.m4v.
 * `embed` = player de host liberado. `link` = qualquer outro https (o aluno abre em outra aba). Texto que não é
 * https vira `none` (não toca em lugar nenhum).
 */
export function describeVideo(url: string | null | undefined): VideoInfo {
  const u = (url ?? "").trim();
  if (!u) return { kind: "none", source: "" };
  if (courseContentPathFromUrl(u)) return { kind: "file", source: "Arquivo enviado" };
  let parsed: URL;
  try {
    parsed = new URL(u);
  } catch {
    return { kind: "none", source: "" };
  }
  if (parsed.protocol !== "https:") return { kind: "none", source: "" };
  const yt = extractYouTubeId(u);
  if (yt) return { kind: "youtube", embedUrl: `https://www.youtube.com/embed/${yt}`, source: "YouTube" };
  const vimeo = /(^|\.)vimeo\.com$/.test(parsed.hostname) ? extractVimeoId(u) : null;
  if (vimeo) return { kind: "vimeo", embedUrl: `https://player.vimeo.com/video/${vimeo}`, source: "Vimeo" };
  if (FILE_EXT.test(parsed.pathname)) return { kind: "file", source: "Arquivo de vídeo" };
  const host = EMBED_HOSTS.find((h) => parsed.hostname === h || parsed.hostname.endsWith(`.${h}`));
  if (host) {
    const source = host.includes("wistia") ? "Wistia" : host.includes("hotmart") ? "Hotmart" : host.includes("mediadelivery") ? "Bunny" : "Embedly";
    return { kind: "embed", embedUrl: u, source };
  }
  return { kind: "link", source: parsed.hostname.replace(/^www\./, "") };
}

/** Link aceito no campo de vídeo: só `https://` com um endereço de verdade depois. */
export function isValidVideoLink(url: string): boolean {
  const v = url.trim();
  if (!/^https:\/\/\S+$/i.test(v)) return false;
  try {
    const parsed = new URL(v);
    return parsed.protocol === "https:" && parsed.hostname.includes(".");
  } catch {
    return false;
  }
}
