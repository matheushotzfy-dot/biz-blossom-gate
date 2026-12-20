import { useQuery } from "@tanstack/react-query";
import "./adminLinks.css";
import { Clock } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  AdminButton, DetailSheet, EmptyState, ErrorState, InfoList, Notice, RowMenu, SheetSection, SkeletonRows, count, money, useLastValue, type InfoItem,
} from "@/features/admin-ui";
import { fmtDateTime } from "@/features/admin-finance/format";
import { friendlyError } from "@/lib/friendlyError";
import { safeNavigationUrl } from "@/lib/safeUrl";
import { linkMenuItems, sellerName, type LinkContext } from "./LinkRows";
import {
  ACTION_LABEL, actorLabel, billingLabel, blockedByAccount, dedupeEvents, eventLabel, eventReason, linkSituation, methodsLabel, moderationActions,
  pricingLabel, publicLinkUrl, usesLabel, type LinkEvent, type LinkRow,
} from "./linksModel";

interface LinkOption { id: string; label: string; amount_delta: number; is_required: boolean; is_active: boolean }

/** Ficha do link: o que ele vende, os números, a moderação e o histórico. As ações de moderação ficam no pé. */
export function LinkSheet({ link, onClose, ctx }: { link: LinkRow | null; onClose: () => void; ctx: LinkContext }) {
  const l = useLastValue(link);
  const id = link?.id;
  const events = useQuery({
    queryKey: ["admin-link-events", id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from("payment_link_events").select("id, event_type, actor_type, created_at, metadata")
        .eq("payment_link_id", id as string).order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      return dedupeEvents((data ?? []) as LinkEvent[]);
    },
  });
  const options = useQuery({
    queryKey: ["admin-link-options", id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from("payment_link_options").select("id, label, amount_delta, is_required, is_active")
        .eq("payment_link_id", id as string).order("position", { ascending: true }).limit(50);
      if (error) throw error;
      return (data ?? []) as LinkOption[];
    },
  });
  if (!l) return null;

  const s = linkSituation(l);
  const actions = moderationActions(l);
  const fromAccount = blockedByAccount(l);
  const redirect = l.redirect_url ? safeNavigationUrl(l.redirect_url) : null;
  const cover = l.cover_url || l.image_url;
  const coverUrl = cover ? safeNavigationUrl(cover) : null;
  const activeOptions = (options.data ?? []).filter((o) => o.is_active);

  const sells: InfoItem[] = [
    { label: "Preço", value: pricingLabel(l) },
    { label: "Formas de pagamento", value: methodsLabel(l) },
    { label: "Cobrança", value: billingLabel(l) },
    { label: "Quantidade", value: l.max_quantity ? `Quem paga escolhe, até ${l.max_quantity}` : "Quem paga escolhe", hidden: !l.allow_quantity },
    { label: "Descrição", value: <span style={{ whiteSpace: "pre-wrap" }}>{l.description}</span>, hidden: !l.description?.trim() },
    { label: "Instruções depois de pagar", value: <span style={{ whiteSpace: "pre-wrap" }}>{l.instructions}</span>, hidden: !l.instructions?.trim() },
    { label: "Redireciona para", value: redirect ? <a className="au-link" href={redirect} target="_blank" rel="noopener noreferrer" style={{ wordBreak: "break-all" }}>{redirect}</a> : l.redirect_url, copy: l.redirect_url, hidden: !l.redirect_url },
    { label: "Capa", value: coverUrl ? <a className="au-link" href={coverUrl} target="_blank" rel="noopener noreferrer">Ver imagem</a> : "Endereço inválido", hidden: !cover },
    { label: "Código de referência", value: l.reference_code, copy: l.reference_code, hidden: !l.reference_code },
    { label: "Endereço", value: <span style={{ wordBreak: "break-all" }}>{publicLinkUrl(l.slug)}</span>, copy: publicLinkUrl(l.slug) },
  ];
  const numbers: InfoItem[] = [
    { label: "Pagamentos", value: usesLabel(l) },
    { label: "Pagamentos pendentes", value: count(l.pending_count), hidden: l.pending_count <= 0 },
    { label: "Visitas", value: count(l.clicks) },
    { label: "Última cobrança gerada", value: fmtDateTime(l.last_payment_at), hidden: !l.last_payment_at },
    { label: "Vence em", value: l.expires_at ? fmtDateTime(l.expires_at) : "Não vence" },
    { label: "Criado em", value: fmtDateTime(l.created_at) },
  ];
  const moderation: InfoItem[] = [
    { label: "Situação", value: s.label },
    { label: "Moderação", value: l.admin_status === "blocked" ? "Bloqueado pela equipe" : l.admin_status === "review" ? "Marcado para revisão" : "Sem marca da equipe" },
    { label: "Motivo do bloqueio", value: l.admin_block_reason, hidden: l.admin_status !== "blocked" || !l.admin_block_reason, tone: "bad" },
    { label: "Bloqueado em", value: fmtDateTime(l.admin_blocked_at), hidden: l.admin_status !== "blocked" || !l.admin_blocked_at },
  ];

  const review = actions.find((a) => a === "review" || a === "clear");
  const main = actions.find((a) => a === "block" || a === "unblock");

  return (
    <DetailSheet open={!!link} onClose={onClose} title={l.title} subtitle={`${sellerName(l)}, /pl/${l.slug}`}
      badge={l.admin_status === "review" && s.key !== "blocked" ? { tone: "warn", label: "Em revisão" } : { tone: s.tone, label: s.label }}
      menu={<RowMenu label="Mais ações do link" items={linkMenuItems(l, ctx, { withModeration: false })} />}
      footer={actions.length > 0 ? <>
        {review && <AdminButton disabled={ctx.busy} onClick={() => ctx.onAction(l, review)}>{ACTION_LABEL[review]}</AdminButton>}
        {main && <AdminButton variant={main === "block" ? "danger" : "primary"} busy={ctx.busy} onClick={() => ctx.onAction(l, main)}>{ACTION_LABEL[main]}</AdminButton>}
      </> : undefined}>
      <div className="au-sheet-hero">
        <div><p>Líquido vendido pelo link</p><b>{money(l.net_revenue)}</b></div>
        <p>{l.pricing_type === "fixed" || !l.pricing_type ? `Preço de ${money(l.amount)}` : pricingLabel(l)}</p>
      </div>
      {fromAccount && <div style={{ marginTop: 16 }}><Notice tone="warn">Bloqueado porque a conta do seller foi bloqueada. Desbloquear a conta devolve os links sozinho.</Notice></div>}
      {!fromAccount && l.admin_status === "blocked" && <div style={{ marginTop: 16 }}><Notice tone="bad">Bloqueado pela equipe: ninguém consegue pagar por este link.{l.admin_block_reason ? ` Motivo: ${l.admin_block_reason}` : ""}</Notice></div>}
      {!fromAccount && l.admin_status === "review" && <div style={{ marginTop: 16 }}><Notice tone="warn">Em revisão o link continua recebendo, e o vendedor vê a marca "Em revisão" na lista dele.</Notice></div>}
      {l.archived_at && l.admin_status !== "blocked" && <div style={{ marginTop: 16 }}><Notice tone="info">O vendedor arquivou este link em {fmtDateTime(l.archived_at)}. Ele não aceita pagamento.</Notice></div>}

      <SheetSection title="O que o link vende"><InfoList items={sells} /></SheetSection>
      {(l.pricing_type === "fixed_options" || activeOptions.length > 0 || options.isError) && (
        <SheetSection title="Opções do link">
          {options.isError ? <Notice tone="warn" action={{ label: "Tentar de novo", onClick: () => void options.refetch() }}>As opções do link não carregaram.</Notice>
            : options.isPending ? <SkeletonRows rows={2} label="Carregando opções" />
              : activeOptions.length === 0 ? <p className="al-none">Nenhuma opção ligada.</p>
                : <InfoList items={activeOptions.map((o) => ({ label: o.label + (o.is_required ? ", obrigatória" : ""), value: Number(o.amount_delta) ? `+ ${money(o.amount_delta)}` : "Sem custo" }))} />}
        </SheetSection>
      )}
      <SheetSection title="Números"><InfoList items={numbers} /></SheetSection>
      <SheetSection title="Moderação"><InfoList items={moderation} /></SheetSection>
      <SheetSection title="Histórico">
        {events.isPending ? <SkeletonRows rows={3} label="Carregando o histórico" />
          : events.isError ? <ErrorState title="Não foi possível carregar o histórico." text={friendlyError(events.error, "Tente de novo em instantes.")} onRetry={() => void events.refetch()} retrying={events.isFetching} />
            : events.data.length === 0 ? <EmptyState icon={Clock} title="Sem histórico" text="Nada foi registrado para este link ainda." />
              : (
                <ol className="al-log" aria-label="Histórico do link">
                  {events.data.map((ev) => (
                    <li key={ev.id}>
                      <b>{eventLabel(ev.event_type)}</b>
                      <span>{fmtDateTime(ev.created_at)}, {actorLabel(ev.actor_type).toLowerCase()}</span>
                      {eventReason(ev) && <p>Motivo: {eventReason(ev)}</p>}
                    </li>
                  ))}
                </ol>
              )}
      </SheetSection>
    </DetailSheet>
  );
}
