import { useCallback, useEffect, useRef, useState } from "react";
import { diffRow, isValid, SAVE_DELAY, savedSnapshotOf, snapshotOf, toRow, type CheckoutRow, type Settings } from "./builderModel";
import { saveRow, uploadBanner } from "./builderApi";

export type SaveView =
  | { kind: "saved"; at: Date | null }
  | { kind: "saving" }
  | { kind: "invalid" }
  | { kind: "error"; message: string };

interface Options {
  userId: string | undefined;
  productId: string | undefined;
  /** Ajustes já com as formas que a conta não libera cortadas. */
  settings: Settings | null;
  /** Linha gravada no banco (a "foto" de partida). */
  initialRow: CheckoutRow | null;
  /** Depois de subir um banner: troca o arquivo pela URL, se a pessoa não escolheu outro enquanto subia. */
  onBannerUploaded: (kind: "desktop" | "mobile", file: File, url: string) => void;
  delay?: number;
}

/**
 * Salvamento automático do construtor. Regras:
 * - só grava o que é válido e só as colunas que mudaram;
 * - um envio por vez; o que mudou durante um envio é gravado logo depois;
 * - falha mostra "Não salvou" e não fica tentando sozinha (a próxima mudança ou "Tentar de novo" tenta);
 * - `flush()` grava agora (sair da tela) e `useEffect` de desmontagem grava o que ficou pendente.
 */
export function useAutosave({ userId, productId, settings, initialRow, onBannerUploaded, delay = SAVE_DELAY }: Options) {
  const saved = useRef<CheckoutRow | null>(initialRow);
  const [savedKey, setSavedKey] = useState<string | null>(initialRow ? savedSnapshotOf(initialRow) : null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const busy = useRef<Promise<boolean> | null>(null);
  const latest = useRef(settings);
  latest.current = settings;
  const uploadedRef = useRef(onBannerUploaded);
  uploadedRef.current = onBannerUploaded;

  // Começa quando a linha do banco chega (a tela só fica editável depois disso).
  useEffect(() => {
    if (initialRow && saved.current === null) { saved.current = initialRow; setSavedKey(savedSnapshotOf(initialRow)); }
  }, [initialRow]);

  const fallback = () => saved.current?.checkout_timer_minutes ?? 15;
  const snapshot = settings ? snapshotOf(settings, saved.current?.checkout_timer_minutes ?? 15) : null;
  const dirty = snapshot !== null && savedKey !== null && snapshot !== savedKey;
  const valid = settings ? isValid(settings) : true;

  const persist = useCallback(async (): Promise<boolean> => {
    const s = latest.current;
    if (!s || !userId || !productId || !saved.current || !isValid(s)) return false;
    const key = snapshotOf(s, fallback());
    setSaving(true);
    try {
      const urls: { desktop?: string; mobile?: string } = {};
      // Banner primeiro: se falhar, nada é gravado (nunca um endereço `blob:` ou vazio no lugar do antigo).
      if (s.fileDesktop) urls.desktop = await uploadBanner(userId, productId, "desktop", s.fileDesktop);
      if (s.fileMobile) urls.mobile = await uploadBanner(userId, productId, "mobile", s.fileMobile);
      const row = toRow(s, urls, fallback());
      const patch = diffRow(saved.current, row);
      if (Object.keys(patch).length > 0) await saveRow(userId, productId, patch);
      saved.current = row;
      if (s.fileDesktop && urls.desktop) uploadedRef.current("desktop", s.fileDesktop, urls.desktop);
      if (s.fileMobile && urls.mobile) uploadedRef.current("mobile", s.fileMobile, urls.mobile);
      setSavedKey(savedSnapshotOf(row));
      setSavedAt(new Date());
      setFailure(null);
      return true;
    } catch (e) {
      setFailure({ key, message: e instanceof Error ? e.message : "Não foi possível salvar. Tente de novo." });
      return false;
    } finally {
      setSaving(false);
    }
  }, [userId, productId]);

  /** Grava agora (espera o envio que estiver em andamento e grava de novo se ainda faltar). */
  const flush = useCallback(async (): Promise<boolean> => {
    if (busy.current) await busy.current;
    const s = latest.current;
    if (!s || !saved.current) return true;
    if (snapshotOf(s, fallback()) === savedSnapshotOf(saved.current)) return true;
    if (!isValid(s)) return false;
    const run = persist();
    busy.current = run;
    const ok = await run;
    busy.current = null;
    return ok;
  }, [persist]);

  // Agenda o salvamento 1,2 s depois da última mudança válida.
  useEffect(() => {
    if (!dirty || !valid || saving) return;
    if (failure && failure.key === snapshot) return; // a mesma versão já falhou: espera "Tentar de novo" ou outra mudança
    const timer = window.setTimeout(() => { void flush(); }, delay);
    return () => window.clearTimeout(timer);
  }, [snapshot, dirty, valid, saving, failure, delay, flush]);

  // Saiu da tela (voltar do navegador, atalho): grava o que ficou pendente.
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => { void flushRef.current(); }, []);

  // Fechar ou recarregar a aba com mudança pendente pede confirmação ao navegador.
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => { if (dirtyRef.current) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  let view: SaveView;
  if (dirty && !valid) view = { kind: "invalid" };
  else if (saving || (dirty && !(failure && failure.key === snapshot))) view = { kind: "saving" };
  else if (failure && dirty) view = { kind: "error", message: failure.message };
  else view = { kind: "saved", at: savedAt };

  return { view, dirty, valid, flush, retry: flush };
}
