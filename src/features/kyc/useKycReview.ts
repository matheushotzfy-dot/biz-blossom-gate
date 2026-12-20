import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { KYC_BUCKET } from "./kycFiles";
import { parseReview, type KycReview } from "./kycReviewModel";

export const kycReviewKey = (sellerId: string | null | undefined) => ["kyc-review", sellerId] as const;

/** Validade dos links assinados (15 min) e quando renovar (10 min, antes de vencer). */
const LINK_TTL_S = 900;
const RENEW_MS = 10 * 60_000;

export interface KycReviewData extends KycReview {
  urls: Record<string, string>;
  /** Documentos que existem na pasta mas cujo link não foi gerado (o storage recusou ou falhou). */
  unsigned: string[];
  signedAt: number;
}

async function signPaths(paths: string[]): Promise<{ urls: Record<string, string>; unsigned: string[] }> {
  const urls: Record<string, string> = {};
  if (!paths.length) return { urls, unsigned: [] };
  try {
    const { data, error } = await supabase.storage.from(KYC_BUCKET).createSignedUrls(paths, LINK_TTL_S);
    if (!error) for (const s of data ?? []) if (s.path && s.signedUrl) urls[s.path] = s.signedUrl;
  } catch { /* falha de rede: os documentos ficam sem link e a tela avisa */ }
  return { urls, unsigned: paths.filter((p) => !urls[p]) };
}

/**
 * Ficha de análise (`get_kyc_review`) + links assinados dos documentos (o bucket é privado e a política só libera
 * admin e a equipe atribuída com permissão de KYC). Cada abertura fica registrada na auditoria e conta no limite, por
 * isso: não relê ao focar a janela, não tenta de novo sozinha e sai do cache assim que a ficha fecha (`gcTime: 0`, o
 * documento completo não fica guardado). Os links são renovados a cada 10 min enquanto a ficha está aberta, sem reler
 * a ficha.
 */
export function useKycReview(sellerId: string | null | undefined) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: kycReviewKey(sellerId),
    enabled: !!sellerId,
    staleTime: 60_000,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
    queryFn: async (): Promise<KycReviewData> => {
      const { data, error } = await supabase.rpc("get_kyc_review", { _seller: sellerId as string });
      if (error) throw error;
      const review = parseReview(data);
      const signed = await signPaths(review.documents.map((d) => d.path).filter(Boolean));
      return { ...review, ...signed, signedAt: Date.now() };
    },
  });

  const [resigning, setResigning] = useState(false);
  const resign = useCallback(async () => {
    const cur = qc.getQueryData<KycReviewData>(kycReviewKey(sellerId));
    if (!cur) return;
    setResigning(true);
    try {
      const signed = await signPaths(cur.documents.map((d) => d.path).filter(Boolean));
      qc.setQueryData<KycReviewData>(kycReviewKey(sellerId), (old) => (old ? { ...old, ...signed, signedAt: Date.now() } : old));
    } finally {
      setResigning(false);
    }
  }, [qc, sellerId]);

  const signedAt = q.data?.signedAt;
  useEffect(() => {
    if (!signedAt) return undefined;
    const t = window.setTimeout(() => { void resign(); }, Math.max(1000, signedAt + RENEW_MS - Date.now()));
    return () => window.clearTimeout(t);
  }, [signedAt, resign]);

  return Object.assign(q, { resign, resigning });
}
