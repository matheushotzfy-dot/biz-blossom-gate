import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { DialogBody, DialogError, DialogFoot, DialogHead, FieldHint, FieldLabel, dialogBox } from "@/components/seller-ui/form";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { Chip } from "@/features/admin-settings/Chip";
import { SellerPicker } from "@/features/admin-settings/SellerPicker";
import type { SellerHit } from "@/features/admin-referrals/referralsModel";
import { friendlyError } from "@/lib/friendlyError";
import { cn } from "@/lib/utils";
import { PinnedNotice } from "@/features/notifications/PinnedNotice";
import { AUDIENCES_KEY, callRpc, useRefreshNotifications } from "./notificationsApi";
import {
  AUDIENCES, COMPOSE_TYPES, LINK_MAX, LINK_PRESETS, MESSAGE_MAX, TITLE_MAX, audienceCount, checkCompose, cleanText, parseAudiences, parseSendResult, sellersText, sendConfirmText, sentText,
  type AudienceKey, type ComposeType,
} from "./notificationsModel";

/** Novo aviso para os sellers. Para vários sellers pede a senha de novo; para um só, não. */
export function ComposeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const refresh = useRefreshNotifications();
  const sensitive = useSensitiveConfirm("Confirme sua senha");
  const [audience, setAudience] = useState<AudienceKey>("all");
  const [seller, setSeller] = useState<SellerHit | null>(null);
  const [type, setType] = useState<ComposeType>("info");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [linkChoice, setLinkChoice] = useState("");
  const [customLink, setCustomLink] = useState("");
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setAudience("all"); setSeller(null); setType("info"); setTitle(""); setMessage(""); setLinkChoice(""); setCustomLink(""); setTouched(false); setServerError(null);
  }, [open]);

  const aq = useQuery({
    queryKey: AUDIENCES_KEY,
    enabled: open,
    queryFn: async () => parseAudiences(await callRpc("get_admin_notification_audiences")),
  });
  const count = audienceCount(aq.data, audience);
  const link = (linkChoice === "custom" ? customLink : linkChoice).trim();
  const problems = checkCompose({ audience, seller, title, message, count, link });
  const invalid = Object.keys(problems).length > 0;
  const typeNow = COMPOSE_TYPES.find((t) => t.value === type)!;
  const changed = cleanText(title) !== title.trim() || cleanText(message) !== message.trim();

  const send = useMutation({
    mutationFn: async () => parseSendResult(await callRpc("admin_send_notification", {
      _audience: audience, _user_id: audience === "one" ? seller?.user_id ?? null : null, _title: cleanText(title), _message: cleanText(message), _type: type,
      _link: link || null,
    })),
    onSuccess: (r) => {
      toast.success(sentText(r.delivered, r.name));
      refresh();
      onClose();
    },
    onError: (e) => setServerError(friendlyError(e, "Não foi possível enviar o aviso. Nada foi enviado.")),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault(); setTouched(true); setServerError(null);
    if (invalid) return;
    if (audience === "one") { void send.mutateAsync().catch(() => undefined); return; }
    sensitive.confirm(sendConfirmText(title, audience, count ?? 0), async () => { await send.mutateAsync().catch(() => undefined); });
  };

  const lead = audience === "one"
    ? <p className="text-[13px] text-muted-foreground">{seller ? `Vai para ${seller.name}.` : "Escolha o seller."}</p>
    : <p className="text-[13px] text-muted-foreground">{aq.isPending ? "Contando os sellers…" : count === null ? "Não foi possível contar os sellers." : `Vai chegar para ${sellersText(count)}.`}</p>;

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => { if (!o && !send.isPending) onClose(); }}>
        <DialogContent className={dialogBox("lg")}>
          <DialogHead icon={<Send className="h-5 w-5" />} title="Novo aviso" subtitle="Fica fixado no topo do painel do seller até ele clicar em Li e entendi." />
          <form className="flex min-h-0 flex-1 flex-col" noValidate onSubmit={submit}>
            <DialogBody>
              <div>
                <FieldLabel>Para quem</FieldLabel>
                <div role="group" aria-label="Para quem" className="flex flex-wrap gap-2">
                  {AUDIENCES.map((a) => {
                    const n = a.value === "one" ? null : audienceCount(aq.data, a.value);
                    return <Chip key={a.value} active={audience === a.value} onClick={() => { setAudience(a.value); setServerError(null); }}>{n === null ? a.label : `${a.label} (${n.toLocaleString("pt-BR")})`}</Chip>;
                  })}
                </div>
                {touched && problems.audience ? <p role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">{problems.audience}</p>
                  : <FieldHint>{AUDIENCES.find((a) => a.value === audience)!.hint} Equipe e sócios não recebem.</FieldHint>}
              </div>

              {audience === "one" && <SellerPicker id="notification-seller" value={seller} onChange={setSeller} error={touched ? problems.seller : null} />}

              <div>
                <FieldLabel>Tipo</FieldLabel>
                <div role="group" aria-label="Tipo do aviso" className="flex flex-wrap gap-2">
                  {COMPOSE_TYPES.map((t) => <Chip key={t.value} active={type === t.value} onClick={() => setType(t.value)}>{t.label}</Chip>)}
                </div>
                <FieldHint>{typeNow.hint}</FieldHint>
              </div>

              <div>
                <FieldLabel htmlFor="notification-title">Título</FieldLabel>
                <input id="notification-title" className="vp-field" autoComplete="off" maxLength={TITLE_MAX + 40} value={title} onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ex.: Manutenção programada no sábado" aria-invalid={touched && !!problems.title} aria-describedby="notification-title-msg" />
                <div id="notification-title-msg" className="mt-1.5 flex items-start justify-between gap-3">
                  {touched && problems.title ? <p role="alert" className="text-[12.5px] font-medium text-destructive">{problems.title}</p> : <span />}
                  <span className={cn("shrink-0 text-[12.5px] tabular-nums", cleanText(title).length > TITLE_MAX ? "font-semibold text-destructive" : "text-muted-foreground")}>{cleanText(title).length}/{TITLE_MAX}</span>
                </div>
              </div>

              <div>
                <FieldLabel htmlFor="notification-message">Mensagem</FieldLabel>
                <textarea id="notification-message" className="vp-field resize-none" rows={4} maxLength={MESSAGE_MAX + 100} value={message} onChange={(e) => setMessage(e.target.value)}
                  placeholder="Diga o que mudou e o que o seller precisa fazer, se precisar." aria-invalid={touched && !!problems.message} aria-describedby="notification-message-msg" />
                <div id="notification-message-msg" className="mt-1.5 flex items-start justify-between gap-3">
                  {touched && problems.message ? <p role="alert" className="text-[12.5px] font-medium text-destructive">{problems.message}</p> : <span />}
                  <span className={cn("shrink-0 text-[12.5px] tabular-nums", cleanText(message).length > MESSAGE_MAX ? "font-semibold text-destructive" : "text-muted-foreground")}>{cleanText(message).length}/{MESSAGE_MAX}</span>
                </div>
                {changed && <FieldHint>Trechos entre &lt; e &gt; e a palavra “javascript:” são removidos por segurança. A prévia mostra o texto final.</FieldHint>}
              </div>

              <div>
                <FieldLabel>Botão no aviso</FieldLabel>
                <div role="group" aria-label="Página que o aviso abre" className="flex flex-wrap gap-2">
                  {LINK_PRESETS.map((l) => <Chip key={l.value || "none"} active={linkChoice === l.value} onClick={() => setLinkChoice(l.value)}>{l.label}</Chip>)}
                </div>
                {linkChoice === "custom" && (
                  <input id="notification-link" className="vp-field mt-2.5" autoComplete="off" spellCheck={false} maxLength={LINK_MAX + 20} value={customLink}
                    onChange={(e) => setCustomLink(e.target.value)} placeholder="/vendas/cupons" aria-label="Caminho da página"
                    aria-invalid={touched && !!problems.link} aria-describedby="notification-link-msg" />
                )}
                {touched && problems.link
                  ? <p id="notification-link-msg" role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">{problems.link}</p>
                  : <FieldHint>{link ? "O seller vê um botão que abre essa página do painel. Abrir não conta como lido." : "Sem botão: o aviso só tem o Li e entendi."}</FieldHint>}
              </div>

              <div>
                <FieldLabel>Prévia</FieldLabel>
                <div role="group" aria-label="Prévia do aviso"><PinnedNotice preview compact notice={{ title: cleanText(title), message: cleanText(message), type, created_at: new Date().toISOString(), link_path: problems.link ? null : link || null, batch_id: "preview" }} /></div>
                <FieldHint>É assim que aparece no topo do painel do seller, em todas as páginas.</FieldHint>
              </div>
            </DialogBody>
            {serverError && <DialogError>{serverError}</DialogError>}
            <DialogFoot lead={lead}>
              <button type="button" className="vp-ghost !h-12 justify-center" onClick={onClose} disabled={send.isPending}>Cancelar</button>
              <button type="submit" className="vp-cta !h-12 justify-center sm:min-w-[170px]" disabled={send.isPending}>
                {send.isPending ? <><Loader2 className="h-4 w-4 animate-spin" /> Enviando…</> : "Enviar aviso"}
              </button>
            </DialogFoot>
          </form>
        </DialogContent>
      </Dialog>
      {sensitive.dialog}
    </>
  );
}
