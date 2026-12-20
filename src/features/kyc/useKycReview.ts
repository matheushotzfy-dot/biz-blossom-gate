import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { KYC_BUCKET } from "./kycFiles";
import { parseReview, parseSellerDocs, type KycDocument, type KycReview, type SellerKycDocsData } from "./kycReviewModel";

export const kycReviewKey = (sellerId: string | null | undefined) => ["kyc-review", sellerId] as const;
export const sellerKycDocsKey = (sellerId: string | null | undefined) => ["kyc-seller-docs", sellerId] as const;

/** Validade dos links assinados (15 min) e quando renovar (10 min, antes de vencer). */
const LINK_TTL_S = 900;
const RENEW_MS = 10 * 60_000;

interface Signed {
  urls: Record<string, string>;
  /** Documentos que existem na pasta mas cujo link não foi gerado (o storage recusou ou falhou). */
  unsigned: string[];
  signedAt: number;
}
export interface KycReviewData extends KycReview, Signed {}
export interface SellerKycDocsSigned extends SellerKycDocsData, Signed {}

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
 * Leitura com documentos + links assinados (o bucket é privado e a política só libera admin e a equipe atribuída com
 * permissão de KYC). Cada abertura fica registrada na auditoria e conta no limite, por isso: não relê ao focar a
 * janela, não tenta de novo sozinha e sai do cache assim que a ficha fecha (`gcTime: 0`). Os links são renovados a
 * cada 10 min enquanto a ficha está aberta, sem reler a ficha.
 */
function useSignedDocs<T extends { documents: KycDocument[] }>(key: readonly unknown[], sellerId: string | null | undefined, load: (id: string) => Promise<T>) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: key,
    enabled: !!sellerId,
    staleTime: 60_000,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
    queryFn: async (): Promise<T & Signed> => {
      const data = await load(sellerId as string);
      const signed = await signPaths(data.documents.map((d) => d.path).filter(Boolean));
      return { ...data, ...signed, signedAt: Date.now() };
    },
  });

  const [resigning, setResigning] = useState(false);
  const resign = useCallback(async () => {
    const cur = qc.getQueryData<T & Signed>(key);
    if (!cur) return;
    setResigning(true);
    try {
      const signed = await signPaths(cur.documents.map((d) => d.path).filter(Boolean));
      qc.setQueryData<T & Signed>(key, (old) => (old ? { ...old, ...signed, signedAt: Date.now() } : old));
    } finally {
      setResigning(false);
    }
  }, [qc, key]);

  const signedAt = q.data?.signedAt;
  useEffect(() => {
    if (!signedAt) return undefined;
    const t = window.setTimeout(() => { void resign(); }, Math.max(1000, signedAt + RENEW_MS - Date.now()));
    return () => window.clearTimeout(t);
  }, [signedAt, resign]);

  return Object.assign(q, { resign, resigning });
}

/** Ficha de análise completa (`get_kyc_review`): documento inteiro, telefone e endereço. Só para quem decide. */
export function useKycReview(sellerId: string | null | undefined) {
  const key = useMemo(() => kycReviewKey(sellerId), [sellerId]);
  return useSignedDocs<KycReview>(key, sellerId, async (id) => {
    const { data, error } = await supabase.rpc("get_kyc_review", { _seller: id });
    if (error) throw error;
    return parseReview(data);
  });
}

/**
 * Só os documentos da verificação, para a ficha do seller (`get_seller_kyc_documents`): o documento vem mascarado e
 * não vêm telefone nem endereço. Auditoria `kyc_docs_open`, mesmo limite de aberturas da análise.
 */
export function useSellerKycDocs(sellerId: string | null | undefined) {
  const key = useMemo(() => sellerKycDocsKey(sellerId), [sellerId]);
  return useSignedDocs<SellerKycDocsData>(key, sellerId, async (id) => {
    const { data, error } = await supabase.rpc("get_seller_kyc_documents" as never, { _seller: id } as never);
    if (error) throw error;
    return parseSellerDocs(data);
  });
}
