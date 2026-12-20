import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link as LinkIcon, ShieldCheck, ShieldOff } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useConfirm } from "@/components/seller-ui/confirm";
import {
  AdminButton, AdminPage, DataTable, EmptyState, Pager, ResultCount, SearchInput, Stat, StatRow, Toolbar, ViewTabs,
  count, money, type BadgeSpec, type ViewTab,
} from "@/features/admin-ui";
import { SellerSheet } from "@/features/admin-finance/SellerSheet";
import { ReasonDialog } from "@/features/admin-settings/ReasonDialog";
import { friendlyError } from "@/lib/friendlyError";
import { linkCardMeta, linkColumns, linkRowLabel, type LinkContext } from "@/features/admin-payment-links/LinkRows";
import { LinkSheet } from "@/features/admin-payment-links/LinkSheet";
import {
  ACTION_DONE, ACTION_STATUS, MAX_BLOCK_REASON, PAGE_SIZE, blockedByAccount, linkError, parseLinksPage,
  type LinkFilter, type LinkRow, type LinksPage, type ModerationAction,
} from "@/features/admin-payment-links/linksModel";

async function fetchLinks(search: string, status: LinkFilter, page: number): Promise<LinksPage> {
  const { data, error } = await supabase.rpc("get_admin_payment_links_page" as never, {
    _search: search || null, _status: status, _billing_type: "all", _page: page, _page_size: PAGE_SIZE,
  } as never);
  if (error) throw error;
  return parseLinksPage(data);
}

/** Muda a moderação e devolve a linha do link como ficou no banco (a função devolve `payment_links`, sem os números). */
async function setStatus(link: LinkRow, action: ModerationAction, reason: string | null): Promise<LinkRow> {
  const { data, error } = await supabase.rpc("admin_set_payment_link_status" as never, { _payment_link_id: link.id, _status: ACTION_STATUS[action], _reason: reason } as never);
  if (error) throw new Error(linkError(error));
  const row = data && typeof data === "object" && (data as { id?: unknown }).id === link.id ? (data as Partial<LinkRow>) : null;
  return row ? { ...link, ...row, seller_name: link.seller_name, seller_email: link.seller_email, pending_count: link.pending_count, net_revenue: link.net_revenue, last_payment_at: link.last_payment_at } : link;
}

/** Links de pagamento: os links de cobrança dos vendedores, com revisão e bloqueio pela equipe. */
export default function AdminPaymentLinksTab() {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [status, setFilter] = useState<LinkFilter>("all");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const [sellerId, setSellerId] = useState<string | null>(null);
  const [sensitive, setSensitive] = useState<{ link: LinkRow; action: "block" | "unblock" } | null>(null);
  const confirm = useConfirm();

  useEffect(() => {
    const t = window.setTimeout(() => { setDebounced(search.trim()); setPage(1); }, 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const q = useQuery({
    queryKey: ["admin-payment-links", debounced, status, page],
    queryFn: () => fetchLinks(debounced, status, page),
    placeholderData: keepPreviousData,
  });
  const items = useMemo(() => q.data?.items ?? [], [q.data]);
  const summary = q.data?.summary;
  const total = q.data?.total ?? 0;
  /* A ficha mostra a linha da página atual: depois de moderar, a lista relida já traz a situação nova. */
  const [held, setHeld] = useState<LinkRow | null>(null);
  const listed = openId ? items.find((l) => l.id === openId) ?? null : null;
  const kept = held?.id === openId ? held : null;
  const open = listed && kept ? (Date.parse(kept.updated_at ?? "") > Date.parse(listed.updated_at ?? "") ? kept : listed) : listed ?? kept;

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["admin-payment-links"] });
    void qc.invalidateQueries({ queryKey: ["admin-link-events"] });
  };

  const review = useMutation({
    mutationFn: (v: { link: LinkRow; action: "review" | "clear" }) => setStatus(v.link, v.action, null),
    onSuccess: (row, v) => { toast.success(ACTION_DONE[v.action]); setHeld((h) => (h?.id === row.id ? row : h)); refresh(); },
    onError: (e) => toast.error("Não foi possível atualizar o link. Nada mudou.", { description: friendlyError(e, "Tente de novo em instantes.") }),
  });

  const onAction = async (link: LinkRow, action: ModerationAction) => {
    if (action === "block" || action === "unblock") { setSensitive({ link, action }); return; }
    const ok = await confirm.ask(action === "review"
      ? { title: "Marcar para revisão?", description: `"${link.title}" continua recebendo pagamentos. O vendedor passa a ver a marca "Em revisão" na lista dele.`, confirmLabel: "Marcar para revisão", tone: "warning" }
      : { title: "Liberar da revisão?", description: `A marca "Em revisão" sai de "${link.title}" para o vendedor.`, confirmLabel: "Liberar da revisão", tone: "default" });
    if (ok) review.mutate({ link, action });
  };

  const ctx: LinkContext = { busy: review.isPending, onAction: (l, a) => void onAction(l, a), onSeller: setSellerId };
  const columns = useMemo(() => linkColumns(ctx), [review.isPending]); // eslint-disable-line react-hooks/exhaustive-deps
  const filtersActive = status !== "all" || !!debounced;
  const clear = () => { setFilter("all"); setSearch(""); setDebounced(""); setPage(1); };
  const pick = (v: LinkFilter) => { setFilter(v); setPage(1); };
  const dash = q.isError ? "Indisponível" : "Carregando";

  const tabs: ViewTab<LinkFilter>[] = [
    { value: "all", label: "Tudo", count: summary?.total },
    { value: "active", label: "Abertos", count: summary?.active },
    { value: "paused", label: "Pausados", count: summary?.paused },
    { value: "review", label: "Em revisão", count: summary?.review },
    { value: "blocked", label: "Bloqueados", count: summary?.blocked },
    { value: "archived", label: "Arquivados", count: summary?.archived },
  ];
  const badge: BadgeSpec | null = !summary ? (q.isError ? { tone: "bad", label: "Não foi possível carregar" } : null)
    : summary.review > 0 ? { tone: "warn", label: `${count(summary.review)} em revisão` } : null;

  const s = sensitive;
  const fromAccount = s ? blockedByAccount(s.link) : false;

  return (
    <AdminPage title="Links de pagamento" description="Links de cobrança criados pelos vendedores. Revise e bloqueie o que for preciso." badge={badge}>
      <StatRow cols={4}>
        <Stat label="Abertos" value={summary ? count(summary.active) : "—"} hint={summary ? "Contam vencidos e esgotados" : dash}
          onClick={summary ? () => pick("active") : undefined} actionLabel="Ver os links abertos" />
        <Stat label="Em revisão" value={summary ? count(summary.review) : "—"} hint={summary ? "Continuam recebendo" : dash} tone={summary && summary.review > 0 ? "warn" : "neutral"}
          onClick={summary ? () => pick("review") : undefined} actionLabel="Ver os links em revisão" />
        <Stat label="Bloqueados" value={summary ? count(summary.blocked) : "—"} hint={summary ? "Não aceitam pagamento" : dash} tone={summary && summary.blocked > 0 ? "bad" : "neutral"}
          onClick={summary ? () => pick("blocked") : undefined} actionLabel="Ver os links bloqueados" />
        <Stat label="Líquido vendido" value={summary ? money(summary.net_revenue) : "—"} hint={summary ? "Vendas pagas, sem as taxas" : dash} />
      </StatRow>

      <ViewTabs<LinkFilter> label="Situação dos links" value={status} onChange={pick} tabs={tabs} panelId="pl-lista" />

      <Toolbar end={<>
        {filtersActive && <AdminButton variant="quiet" size="sm" onClick={clear}>Limpar filtros</AdminButton>}
        {summary && <ResultCount>{count(total)} {total === 1 ? "link" : "links"}</ResultCount>}
      </>}>
        <SearchInput label="Buscar link" placeholder="Título, endereço, vendedor ou e-mail" value={search} onChange={setSearch} />
      </Toolbar>

      <div id="pl-lista" role="tabpanel" aria-label="Lista de links">
        <DataTable<LinkRow>
          caption="Links de pagamento"
          columns={columns}
          rows={items}
          rowKey={(l) => l.id}
          onRowClick={(l) => { setHeld(l); setOpenId(l.id); }}
          rowLabel={linkRowLabel}
          rowTone={(l) => (l.admin_status === "review" ? "warn" : undefined)}
          cardMeta={linkCardMeta}
          loading={q.isPending}
          stale={q.isPlaceholderData}
          error={q.isError && !q.isFetching ? { title: "Não foi possível carregar os links.", text: friendlyError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch() } : null}
          empty={<EmptyState icon={LinkIcon} title="Nenhum link aqui"
            text={filtersActive ? "Nenhum link bate com esses filtros." : "Os vendedores ainda não criaram links de pagamento."}
            action={filtersActive ? { label: "Limpar filtros", onClick: clear } : undefined} />}
          footer={<Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} busy={q.isFetching} noun="links" />}
        />
      </div>

      <LinkSheet link={open} onClose={() => setOpenId(null)} ctx={ctx} />
      <SellerSheet userId={sellerId} onClose={() => setSellerId(null)} />

      <ReasonDialog open={!!s} onClose={() => setSensitive(null)}
        icon={s?.action === "unblock" ? <ShieldCheck className="h-5 w-5" /> : <ShieldOff className="h-5 w-5" />}
        title={s?.action === "unblock" ? "Desbloquear este link?" : "Bloquear este link?"}
        subtitle={s ? `${s.link.title}, de ${s.link.seller_name || s.link.seller_email || "seller"}` : undefined}
        confirmLabel={s?.action === "unblock" ? "Desbloquear link" : "Bloquear link"} busyLabel={s?.action === "unblock" ? "Desbloqueando" : "Bloqueando"}
        danger={s?.action === "block"} reason={s?.action === "block" ? "required" : "none"}
        presets={s?.action === "block" ? ["Promete resultado garantido", "Produto proibido na plataforma", "Suspeita de golpe"] : undefined}
        confirmText={s ? (s.action === "block" ? `Bloquear "${s.link.title}". Ninguém consegue pagar por ele enquanto estiver bloqueado.` : `Desbloquear "${s.link.title}". Ele volta a aceitar pagamentos.`) : ""}
        onSubmit={async (reason) => {
          if (!s) return;
          const row = await setStatus(s.link, s.action, s.action === "block" ? reason.slice(0, MAX_BLOCK_REASON) : null);
          toast.success(ACTION_DONE[s.action]);
          setHeld((h) => (h?.id === row.id ? row : h));
          refresh();
        }}>
        <p className="text-[14px] leading-relaxed text-foreground/90">
          {s?.action === "block"
            ? "Ninguém consegue pagar por este link enquanto estiver bloqueado. O vendedor vê o motivo na lista dele."
            : fromAccount
              ? "Este link foi bloqueado junto com a conta do seller. Para devolver todos os links, desbloqueie a conta na ficha do seller."
              : "O link volta a aceitar pagamentos e o motivo do bloqueio deixa de aparecer para o vendedor."}
        </p>
      </ReasonDialog>
      {confirm.dialog}
    </AdminPage>
  );
}
