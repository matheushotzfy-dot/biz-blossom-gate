import { useEffect, useMemo, useRef, useState } from "react";
import { Hourglass, KeyRound, Loader2, Pencil, Repeat2, ShieldCheck } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { ChoiceChip, CopyField, DialogBody, DialogError, DialogFoot, DialogHead, FormField, chipTone, dialogBox, fieldAria } from "@/components/seller-ui/form";
import { cn } from "@/lib/utils";
import { RevealWarning, useRevealGuard } from "./SecretReveal";
import { KEY_NAME_MAX, dateShort, nextKeyName } from "./intMeta";
import "./integrations.css";

export interface KeyNameTarget { mode: "create" | "rename" | "replace"; name?: string; /** nome da chave que está sendo trocada */ from?: string }
export interface SaveResult { ok: boolean; message?: string }
export interface RevealedKey { name: string; public_key: string; secret_key: string; /** nome da chave que esta substitui */ replaces?: string }
/** Ao criar, a página devolve a chave: o mesmo popup passa a mostrar a secreta. */
export type KeySaveResult = SaveResult & { reveal?: RevealedKey };

/** Validade que a edge `generate-api-key` grava (90 dias a partir da criação). */
const KEY_DAYS = 90;
const NAME_IDEAS = ["Produção", "Testes", "Loja", "Zapier", "ERP"];

/** Nome sugerido para uma chave nova: "Produção", ou "Produção 2" se já existir. */
export function suggestKeyName(taken: string[]): string {
  const used = new Set(taken.map((n) => n.trim().toLowerCase()));
  return used.has("produção") ? nextKeyName("Produção", taken) : "Produção";
}

/**
 * Nome da chave: serve para criar, renomear e trocar. Ao criar (ou trocar), o mesmo popup vira a tela do segredo,
 * que só aparece uma vez.
 */
export function KeyNameDialog({ target, taken = [], onOpenChange, onSave }: {
  target: KeyNameTarget | null;
  /** Nomes que as outras chaves já usam (avisa, não bloqueia). */
  taken?: string[];
  onOpenChange: (open: boolean) => void;
  onSave: (name: string) => Promise<KeySaveResult>;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [reveal, setReveal] = useState<RevealedKey | null>(null);
  const lock = useRef(false);

  useEffect(() => {
    if (!target) return;
    setName(target.name ?? (target.mode === "create" ? suggestKeyName(taken) : ""));
    setBusy(false); setTouched(false); setFailure(null); setReveal(null); lock.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  const clean = name.trim();
  const invalid = clean.length === 0;
  const mode = target?.mode ?? "create";
  const repeated = !invalid && mode !== "rename" && taken.some((n) => n.trim().toLowerCase() === clean.toLowerCase());
  const ideas = useMemo(() => NAME_IDEAS.filter((n) => !taken.some((t) => t.trim().toLowerCase() === n.toLowerCase())).slice(0, 4), [taken]);
  const until = dateShort(new Date(Date.now() + KEY_DAYS * 86_400_000).toISOString());
  const error = touched && invalid ? "Dê um nome para a chave." : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (invalid || busy || lock.current) return;
    lock.current = true; setBusy(true); setFailure(null);
    try {
      const res = await onSave(clean);
      if (!res.ok) setFailure(res.message || "Não foi possível salvar. Tente de novo.");
      else if (res.reveal) setReveal(res.reveal);
    } finally { lock.current = false; setBusy(false); }
  };

  const head = mode === "rename"
    ? { icon: <Pencil className="h-5 w-5" />, title: "Renomear chave", subtitle: "O nome só ajuda você a reconhecer a chave. Ela continua a mesma." }
    : mode === "replace"
      ? { icon: <Repeat2 className="h-5 w-5" />, title: "Trocar chave", subtitle: target?.from ? `Substitui "${target.from}"` : "Cria uma chave nova" }
      : { icon: <KeyRound className="h-5 w-5" />, title: "Nova chave de API", subtitle: "Uma chave por sistema: se uma vazar, você revoga só ela." };

  return (
    <Dialog open={!!target} onOpenChange={(o) => { if (!o && !busy && !reveal) onOpenChange(false); }}>
      <DialogContent className={cn(dialogBox("md"), reveal && "[&>button]:hidden")} onInteractOutside={(e) => { if (reveal || busy || (clean && clean !== (target?.name ?? ""))) e.preventDefault(); }} onEscapeKeyDown={(e) => { if (reveal) e.preventDefault(); }}>
        {reveal ? (
          <SecretStage value={reveal} onClose={() => onOpenChange(false)} />
        ) : (
          <>
            <DialogHead icon={head.icon} title={head.title} subtitle={head.subtitle} />
            <form onSubmit={(e) => { void submit(e); }} noValidate className="flex min-h-0 flex-1 flex-col">
              <DialogBody>
                <div>
                  <FormField
                    id="key-name" label={mode === "replace" ? "Nome da chave nova" : "Nome da chave"} error={error}
                    hint={repeated ? "Já existe uma chave com esse nome. Dá para usar, mas fica mais difícil saber qual é qual." : mode === "rename" ? undefined : "Onde ela vai ser usada: o sistema, a loja, o ambiente."}
                  >
                    <input
                      {...fieldAria("key-name", error, repeated || mode !== "rename")} className="vp-field" value={name} maxLength={KEY_NAME_MAX} autoFocus autoComplete="off"
                      onChange={(e) => { setName(e.target.value); setFailure(null); }} placeholder="Ex.: Produção, Loja, Zapier"
                    />
                  </FormField>
                  {mode === "create" && ideas.length > 0 && (
                    <div role="group" aria-label="Sugestões de nome" className="mt-3 flex flex-wrap gap-2">
                      {ideas.map((n) => <ChoiceChip key={n} active={clean === n} onClick={() => { setName(n); setFailure(null); }} className={chipTone(clean === n)}>{n}</ChoiceChip>)}
                    </div>
                  )}
                </div>

                {mode !== "rename" && (
                  <>
                    <div className="ig-keyparts" aria-label="O que vai ser criado">
                      <div className="ig-keypart"><code>pk_live_…</code><p><strong>Pública.</strong> Identifica a sua conta. Fica visível na lista.</p></div>
                      <div className="ig-keypart" data-secret="true"><code>sk_live_…</code><p><strong>Secreta.</strong> Autoriza as ações. Aparece inteira uma única vez, logo depois de criar.</p></div>
                    </div>
                    <p className="ig-note">
                      <Hourglass aria-hidden />
                      <span>
                        {mode === "replace" ? <>A atual continua valendo até você revogar. </> : null}
                        A nova vale até <strong>{until}</strong>. A API de cobranças ainda não abriu: por enquanto a chave fica guardada sem autenticar nada, mas os 90 dias já contam.
                      </span>
                    </p>
                  </>
                )}
              </DialogBody>
              {failure && <DialogError>{failure}</DialogError>}
              <DialogFoot>
                <button type="button" className="vp-ghost !h-12 justify-center" onClick={() => onOpenChange(false)} disabled={busy}>Cancelar</button>
                <button type="submit" className="vp-cta !h-12 justify-center sm:min-w-[160px]" disabled={busy}>
                  {busy ? <><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />{mode === "rename" ? "Salvando…" : "Criando…"}</> : mode === "rename" ? "Salvar nome" : mode === "replace" ? "Criar chave nova" : "Criar chave"}
                </button>
              </DialogFoot>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** A secreta inteira (só aqui: o servidor guarda apenas o hash), a pública e a confirmação de fechar sem copiar. */
function SecretStage({ value, onClose }: { value: RevealedKey; onClose: () => void }) {
  const guard = useRevealGuard();
  return (
    <>
      <DialogHead icon={<ShieldCheck className="h-5 w-5" />} title="Copie sua chave secreta" subtitle={value.name} />
      <DialogBody>
        <p className="ig-note" data-tone="warning">
          <ShieldCheck aria-hidden />
          <span><strong>Esta é a única vez que ela aparece inteira.</strong> Guarde num cofre de senhas ou numa variável de ambiente, nunca no código nem em repositório público. Se perder, crie outra.</span>
        </p>
        <div>
          <span className="ig-label" aria-hidden>Chave secreta</span>
          <CopyField label="Chave secreta" value={value.secret_key} copiedLabel="Copiada" onCopied={guard.markCopied} valueClassName="font-mono !text-[13px] !font-medium" autoFocus />
        </div>
        <div>
          <span className="ig-label" aria-hidden>Chave pública</span>
          <CopyField label="Chave pública" value={value.public_key} copiedLabel="Copiada" valueClassName="font-mono !text-[13px] !font-medium" />
          <p className="mt-1.5 text-[12.5px] text-muted-foreground">A pública continua visível na lista de credenciais.</p>
        </div>
        {value.replaces && (
          <p className="ig-note" data-tone="brand">
            <Repeat2 aria-hidden />
            <span>Esta chave substitui &ldquo;{value.replaces}&rdquo;, que continua valendo até você revogar. Troque no seu sistema primeiro e revogue a antiga depois.</span>
          </p>
        )}
      </DialogBody>
      {guard.warn && <RevealWarning what="a chave secreta" />}
      <DialogFoot>
        <button type="button" className={cn("!h-12 justify-center sm:min-w-[170px]", guard.warn ? "vp-ghost" : "vp-cta")} onClick={() => guard.request(onClose)}>{guard.warn ? "Fechar mesmo assim" : "Já guardei a chave"}</button>
      </DialogFoot>
    </>
  );
}

/** O segredo num popup próprio (quando a chave já foi criada por outro caminho). Não fecha por fora nem pelo Esc. */
export function SecretDialog({ value, onClose }: { value: RevealedKey | null; onClose: () => void }) {
  const held = useRef<RevealedKey | null>(null);
  if (value) held.current = value;
  return (
    <Dialog open={!!value} onOpenChange={() => { /* só fecha pelo botão: a chave não aparece de novo */ }}>
      <DialogContent className={cn(dialogBox("md"), "[&>button]:hidden")} onInteractOutside={(e) => e.preventDefault()} onEscapeKeyDown={(e) => e.preventDefault()}>
        {held.current && <SecretStage key={held.current.secret_key} value={held.current} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}
