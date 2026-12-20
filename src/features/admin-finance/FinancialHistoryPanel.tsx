import { useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { copyText } from "@/components/seller-ui/copy";
import {
  AdminButton, DataTable, DetailSheet, EmptyState, IdentityCell, InfoList, MoneyCell, Notice, Pager, PeriodControl, ResultCount, Segmented, SellerFilter, SheetSection,
  Toolbar, count, money, useAdminShell, useLastValue, type Column, type InfoItem,
} from "@/features/admin-ui";
import type { SellerHit } from "@/features/admin-referrals/referralsModel";
import { SaleSheet } from "@/features/admin-deliveries/SaleSheet";
import { friendlyError } from "@/lib/friendlyError";
import "@/features/admin-payment-links/adminLinks.css";
import { fmtDateTime } from "./format";
import { rangeToIso } from "./FinancialMetricsPanel";
import { ymd } from "./financialMetricsModel";
import { SellerSheet } from "./SellerSheet";
import { useAuditPeriod } from "./auditPeriod";
import {
  EXPORT_CAP, EXPORT_PAGE, PAGE, actionLabel, auditCsv, auditTarget, balanceEffect, parseAuditPage, roleLabel, who,
  type AuditGroup, type AuditPage, type AuditRow,
} from "./auditModel";

async function fetchHistory(seller: string, s: string, e: string, group: AuditGroup, limit: number, offset: number): Promise<AuditPage> {
  const { data, error } = await supabase.rpc("get_financial_action_history", {
    _seller: seller || undefined, _from: s, _to: e, _action: group === "all" ? undefined : group, _limit: limit, _offset: offset,
  });
  if (error) throw error;
  return parseAuditPage(data);
}

const sellerOf = (r: AuditRow) => r.seller_name || r.seller_email || "Seller sem nome";
const ORIGIN: Record<string, string> = { transaction: "Venda", dispute: "Disputa", balance_adjustment: "Ajuste de saldo" };

/** Filtros, consulta e exportação do Histórico. Fica na aba para o "Exportar CSV" morar no cabeçalho da página. */
export function useFinancialHistory() {
  const period = useAuditPeriod("30d");
  const [seller, setSellerHit] = useState<SellerHit | null>(null);
  const [group, setGroupRaw] = useState<AuditGroup>("all");
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const range = useMemo(() => rangeToIso(period.range), [period.range]);
  const sellerId = seller?.user_id ?? "";

  const q = useQuery({
    queryKey: ["financial-history", sellerId, range.s, range.e, group, page],
    enabled: !range.error,
    queryFn: () => fetchHistory(sellerId, range.s, range.e, group, PAGE, (page - 1) * PAGE),
    placeholderData: keepPreviousData,
  });
  const total = q.data?.total ?? 0;

  const setPeriod = (r: Parameters<typeof period.onChange>[0]) => { period.onChange(r); setPage(1); };
  const setSeller = (s: SellerHit | null) => { setSellerHit(s); setPage(1); };
  const setGroup = (g: AuditGroup) => { setGroupRaw(g); setPage(1); };

  const exportCsv = async () => {
    if (range.error || total === 0) { toast.error("Não há ações para exportar neste filtro."); return; }
    setExporting(true);
    try {
      const n = Math.min(total, EXPORT_CAP);
      const all: AuditRow[] = [];
      for (let p = 0; p * EXPORT_PAGE < n; p++) {
        const res = await fetchHistory(sellerId, range.s, range.e, group, EXPORT_PAGE, p * EXPORT_PAGE);
        all.push(...res.rows);
        if (res.rows.length === 0) break;
      }
      const rows = all.slice(0, n);
      const url = URL.createObjectURL(new Blob([auditCsv(rows, fmtDateTime)], { type: "text/csv;charset=utf-8;" }));
      const a = document.createElement("a");
      a.href = url; a.download = `auditoria-financeira-${ymd(period.range.from)}-a-${ymd(period.range.to)}.csv`; a.click();
      URL.revokeObjectURL(url);
      if (total > EXPORT_CAP) toast.warning(`${count(rows.length)} de ${count(total)} ações exportadas (limite de ${count(EXPORT_CAP)}). Estreite o período para o resto.`);
      else toast.success(`${count(rows.length)} ${rows.length === 1 ? "ação exportada" : "ações exportadas"}.`);
    } catch (e) {
      toast.error("Não foi possível exportar. Nada foi baixado.", { description: friendlyError(e, "Tente de novo em instantes.") });
    } finally {
      setExporting(false);
    }
  };

  return { period: period.range, setPeriod, seller, setSeller, group, setGroup, page, setPage, range, q, total, exporting, exportCsv };
}
export type FinancialHistory = ReturnType<typeof useFinancialHistory>;

function effectCell(r: AuditRow) {
  const fx = balanceEffect(r);
  if (fx === null) return <MoneyCell value={money(r.amount)} tone="soft" sub="Sem saldo registrado" />;
  if (fx === 0) return <MoneyCell value="Sem efeito" tone="soft" sub={money(r.amount)} />;
  return <MoneyCell value={`${fx > 0 ? "+" : ""}${money(fx)}`} tone={fx > 0 ? "good" : "bad"} />;
}

const COLUMNS: Column<AuditRow>[] = [
  { key: "action", header: "Ação e data", cell: (r) => <IdentityCell primary={actionLabel(r.action)} secondary={fmtDateTime(r.created_at)} /> },
  { key: "seller", header: "Seller", cell: (r) => <IdentityCell primary={<span style={{ fontWeight: 500 }}>{sellerOf(r)}</span>} secondary={r.seller_name ? r.seller_email : undefined} /> },
  { key: "who", header: "Responsável", cell: (r) => <IdentityCell primary={<span style={{ fontWeight: 400 }}>{who(r)}</span>} secondary={roleLabel(r.actor_role) && roleLabel(r.actor_role) !== who(r) ? roleLabel(r.actor_role) : undefined} /> },
  { key: "effect", header: "Efeito no saldo", align: "end", card: "aside", cell: effectCell },
  { key: "after", header: "Saldo depois", align: "end", tabular: true, soft: true, cell: (r) => (r.balance_after == null ? "Não registrado" : money(r.balance_after)) },
];

/** Histórico das ações que mexem no dinheiro dos sellers: filtros, tabela e a ficha de cada ação. */
export function FinancialHistoryPanel({ h }: { h: FinancialHistory }) {
  const [open, setOpen] = useState<AuditRow | null>(null);
  const { q, range } = h;
  const s = q.data?.summary;
  const rows = q.data?.rows ?? [];
  const filtersActive = h.group !== "all" || !!h.seller;
  const clear = () => { h.setGroup("all"); h.setSeller(null); };

  return (
    <>
      <Toolbar label="Filtros do histórico" end={<>
        {filtersActive && <AdminButton variant="quiet" size="sm" onClick={clear}>Limpar filtros</AdminButton>}
        {q.data && <ResultCount>{count(h.total)} {h.total === 1 ? "ação" : "ações"}</ResultCount>}
      </>}>
        <PeriodControl range={h.period} onChange={h.setPeriod} compact />
        <SellerFilter value={h.seller} onChange={h.setSeller} />
        <Segmented<AuditGroup> label="Tipo de ação" value={h.group} onChange={h.setGroup} options={[
          { value: "all", label: "Tudo", count: s?.total },
          { value: "ajuste", label: "Ajustes", count: s?.ajuste, name: "Ajustes de saldo" },
          { value: "reembolso", label: "Reembolsos", count: s?.reembolso },
          { value: "chargeback", label: "Chargebacks", count: s?.chargeback },
          { value: "disputa", label: "Disputas", count: s?.disputa },
        ]} />
      </Toolbar>

      {range.error ? <Notice tone="bad">{range.error}</Notice> : (
        <DataTable<AuditRow>
          caption="Ações financeiras do período"
          columns={COLUMNS}
          rows={rows}
          rowKey={(r) => r.id}
          onRowClick={setOpen}
          rowLabel={(r) => `Abrir ${actionLabel(r.action).toLowerCase()} de ${sellerOf(r)}`}
          loading={q.isPending}
          stale={q.isPlaceholderData}
          error={q.isError && !q.isFetching ? { title: "Não foi possível carregar o histórico.", text: friendlyError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch() } : null}
          empty={<EmptyState icon={History} title="Nenhuma ação neste filtro"
            text={filtersActive ? "Nenhum ajuste, reembolso, chargeback ou disputa bate com esses filtros no período." : "Nenhum ajuste, reembolso, chargeback ou disputa registrado neste período."}
            action={filtersActive ? { label: "Limpar filtros", onClick: clear } : undefined} />}
          footer={<Pager page={h.page} pageSize={PAGE} total={h.total} onPage={h.setPage} busy={q.isFetching} noun="ações" />}
        />
      )}

      <AuditSheet row={open} onClose={() => setOpen(null)} />
    </>
  );
}

/** Ficha de uma ação: tudo o que foi registrado e o atalho para a venda, a disputa ou o seller. */
function AuditSheet({ row, onClose }: { row: AuditRow | null; onClose: () => void }) {
  const r = useLastValue(row);
  const shell = useAdminShell();
  const [saleId, setSaleId] = useState<string | null>(null);
  const [sellerId, setSellerId] = useState<string | null>(null);
  if (!r) return <><SaleSheet id={saleId} onClose={() => setSaleId(null)} /><SellerSheet userId={sellerId} onClose={() => setSellerId(null)} /></>;

  const fx = balanceEffect(r);
  const target = auditTarget(r);
  const openDispute = () => {
    if (!r.entity_id || !shell.navigate) return;
    void copyText(r.entity_id, "Código da disputa copiado. Cole na busca de Disputas.");
    onClose();
    shell.navigate("disputes");
  };
  const items: InfoItem[] = [
    { label: "Seller", value: sellerOf(r) },
    { label: "E-mail do seller", value: r.seller_email, copy: r.seller_email, hidden: !r.seller_email },
    { label: "Responsável", value: who(r) },
    { label: "Cargo", value: roleLabel(r.actor_role), hidden: !roleLabel(r.actor_role) || roleLabel(r.actor_role) === who(r) },
    { label: "Data", value: fmtDateTime(r.created_at) },
    { label: "Valor registrado", value: money(r.amount) },
    { label: "Saldo antes", value: r.balance_before == null ? "Não registrado" : money(r.balance_before) },
    { label: "Saldo depois", value: r.balance_after == null ? "Não registrado" : money(r.balance_after), strong: true },
  ];
  const origin: InfoItem[] = [
    { label: "Origem", value: ORIGIN[r.entity_type ?? ""] ?? "Não registrada" },
    { label: "Código da origem", value: r.entity_id, copy: r.entity_id, hidden: !r.entity_id },
    { label: "Lançamento no extrato", value: r.ledger_id, copy: r.ledger_id, hidden: !r.ledger_id },
    { label: "Código do registro", value: r.id, copy: r.id },
  ];

  return (
    <>
      <DetailSheet open={!!row} onClose={onClose} title={actionLabel(r.action)} subtitle={`${sellerOf(r)}, ${fmtDateTime(r.created_at)}`}
        footer={<>
          {r.seller_user_id && <AdminButton onClick={() => setSellerId(r.seller_user_id ?? null)}>Abrir ficha do seller</AdminButton>}
          {target === "sale" && <AdminButton variant="primary" onClick={() => setSaleId(r.entity_id ?? null)}>Abrir a venda</AdminButton>}
          {target === "dispute" && shell.navigate && <AdminButton variant="primary" onClick={openDispute}>Ir para Disputas</AdminButton>}
        </>}>
        <div className="au-sheet-hero">
          <div><p>Efeito no saldo</p><b>{fx === null ? "Não registrado" : fx === 0 ? "Sem efeito" : `${fx > 0 ? "+" : ""}${money(fx)}`}</b></div>
          <p>{who(r)}</p>
        </div>
        <SheetSection title="Justificativa">
          <p className="al-none" style={{ color: r.reason ? "var(--au-ink)" : undefined, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{r.reason || "Nenhuma justificativa registrada."}</p>
        </SheetSection>
        <SheetSection title="Ação"><InfoList items={items} /></SheetSection>
        <SheetSection title="De onde veio"><InfoList items={origin} /></SheetSection>
      </DetailSheet>
      <SaleSheet id={saleId} onClose={() => setSaleId(null)} />
      <SellerSheet userId={sellerId} onClose={() => setSellerId(null)} />
    </>
  );
}
