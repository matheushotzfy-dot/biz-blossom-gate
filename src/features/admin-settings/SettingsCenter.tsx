import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { History, Settings } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  AdminButton, AdminPage, EmptyState, ErrorState, Notice, SettingGroup, SettingRow, SkeletonRows, Stat, StatRow, ViewTabs, count, money, useAdminShell, type ViewTab,
} from "@/features/admin-ui";
import { SellerSheet } from "@/features/admin-finance/SellerSheet";
import { CryptoTermsPanel } from "@/features/admin-crypto/CryptoTermsPanel";
import { useAdminReserve } from "@/features/admin-reserve/reserveApi";
import { reserveHistoryEntries } from "@/features/admin-reserve/reserveModel";
import { ReserveExceptions, ReservePanel } from "@/features/admin-reserve/ReservePanel";
import { friendlyError } from "@/lib/friendlyError";
import { uniqueChannelName } from "@/lib/realtime";
import { FeesPanel, ResetFeesDialog } from "./FeesPanel";
import { HistorySheet } from "./HistoryPanel";
import { RefundFeePanel } from "./RefundFeePanel";
import { ReleaseDefaultRow, ReleaseExceptions } from "./ReleasePanel";
import { SIGNUP_RISK, SignupPanel } from "./SignupPanel";
import { TicketPanel } from "./TicketPanel";
import { SETTINGS_KEY, callRpc } from "./settingsApi";
import { fmtFee, mergeHistory, parseSettings, releaseLabel, settingsHistoryEntries, type SettingsData } from "./settingsModel";
import "./settings.css";

const WATCHED = ["platform_settings", "fees", "retention_settings", "custom_user_fees"] as const;

export type SettingsView = "fees" | "release" | "limits" | "refunds" | "crypto" | "exceptions";

/** Configurações da plataforma: taxas, prazo do cartão, retenção, limite por venda, cadastro, reembolso e cripto. Só administrador. */
export default function SettingsCenter({ isAdmin = true }: { isAdmin?: boolean; onNavigate?: (tab: string) => void }) {
  if (!isAdmin) return <EmptyState icon={Settings} title="As configurações são do administrador" text="Peça ao administrador para fazer a mudança." />;
  return <Center />;
}

/** "5,99% + R$ 1,00": o que a forma de pagamento cobra hoje, para o número do topo. */
function feeOf(d: SettingsData, pctName: string, fixedName: string): { value: string; hint: string } {
  const p = d.fees.find((f) => f.name === pctName);
  const x = d.fees.find((f) => f.name === fixedName);
  return { value: p ? fmtFee("percentage", p.value) : "Sem taxa", hint: x ? `mais ${fmtFee("fixed", x.value)} fixo` : "sem valor fixo" };
}

function Center() {
  const qc = useQueryClient();
  const shell = useAdminShell();
  const [view, setView] = useState<SettingsView>("fees");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sellerId, setSellerId] = useState<string | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const q = useQuery({ queryKey: SETTINGS_KEY, queryFn: async () => parseSettings(await callRpc("get_admin_settings")) });
  const reserve = useAdminReserve();

  useEffect(() => {
    let ch = supabase.channel(uniqueChannelName("admin-settings-center"));
    for (const table of WATCHED) ch = ch.on("postgres_changes", { event: "*", schema: "public", table }, () => { void qc.invalidateQueries({ queryKey: SETTINGS_KEY }); });
    ch.subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [qc]);

  const d = q.data;
  const history = useMemo(() => mergeHistory(settingsHistoryEntries(d?.history ?? []), reserveHistoryEntries(reserve.data?.history ?? [])), [d?.history, reserve.data?.history]);
  const go = (v: SettingsView) => setView(v);
  const pix = d ? feeOf(d, "Taxa PIX", "Taxa Fixa PIX") : null;
  const card = d ? feeOf(d, "Taxa Cartão", "Taxa Fixa Cartão") : null;
  const dash = q.isError ? "Indisponível" : "Carregando";
  const exceptions = d ? d.release.overridesTotal + (reserve.data ? reserve.data.sellersTotal ?? reserve.data.sellers.length : 0) : null;

  const tabs: ViewTab<SettingsView>[] = [
    { value: "fees", label: "Taxas" },
    { value: "release", label: "Prazo e retenção" },
    { value: "limits", label: "Limite e cadastro" },
    { value: "refunds", label: "Reembolso e disputas" },
    { value: "crypto", label: "Saque em cripto" },
    { value: "exceptions", label: "Exceções", count: exceptions },
  ];

  return (
    <AdminPage title="Configurações" description="As regras que valem para toda a plataforma. A exceção de um seller fica na ficha dele."
      actions={<AdminButton icon={History} disabled={!d} onClick={() => setHistoryOpen(true)}>Histórico</AdminButton>}>
      <StatRow cols={4} label="Regras principais">
        <Stat label="Taxa do Pix" value={pix?.value ?? "—"} hint={pix?.hint ?? dash} onClick={d ? () => go("fees") : undefined} actionLabel="Abrir taxas" />
        <Stat label="Taxa do cartão" value={card?.value ?? "—"} hint={card?.hint ?? dash} onClick={d ? () => go("fees") : undefined} actionLabel="Abrir taxas" />
        <Stat label="Prazo do cartão" value={d ? releaseLabel(d.release.globalDays) : "—"}
          hint={d ? (d.release.overridesTotal > 0 ? `${count(d.release.overridesTotal)} com prazo próprio` : "todos no padrão") : dash}
          onClick={d ? () => go("release") : undefined} actionLabel="Abrir prazo e retenção" />
        <Stat label="Limite por venda" value={d ? money(d.maxTicket.value) : "—"}
          hint={d ? (d.maxTicket.individual > 0 ? `${count(d.maxTicket.individual)} com limite próprio` : "todos no padrão") : dash}
          onClick={d ? () => go("limits") : undefined} actionLabel="Abrir limite e cadastro" />
      </StatRow>

      {/* Na visão de cadastro o mesmo aviso fica junto do interruptor: aqui ele some para não aparecer duas vezes. */}
      {d && !d.signup.requireEmailVerification && view !== "limits" && (
        <Notice tone="warn" action={{ label: "Revisar", onClick: () => go("limits") }}>{SIGNUP_RISK}</Notice>
      )}
      {d && q.isError && (
        <Notice tone="bad" action={{ label: "Tentar de novo", onClick: () => void q.refetch(), busy: q.isFetching }}>Não foi possível atualizar. Os valores abaixo podem estar desatualizados.</Notice>
      )}

      <ViewTabs<SettingsView> label="Assunto" value={view} onChange={setView} tabs={tabs} panelId="cfg-view" />

      <div id="cfg-view" role="tabpanel" aria-label={tabs.find((t) => t.value === view)?.label} className="cfg-stack">
        {!d ? (
          q.isError
            ? <ErrorState title="Não foi possível carregar as configurações." text={friendlyError(q.error, "Tente de novo em instantes.")} onRetry={() => void q.refetch()} retrying={q.isFetching} />
            : <SkeletonRows rows={6} label="Carregando as configurações" />
        ) : view === "fees" ? (
          <FeesPanel data={d} onOpenExceptions={() => go("exceptions")} />
        ) : view === "release" ? (
          <>
            <SettingGroup title="Liberação do cartão" description="Quando o valor de uma venda no cartão vira saldo do seller.">
              <ReleaseDefaultRow data={d} />
              <SettingRow label="Sellers com prazo próprio"
                hint={d.release.overridesTotal > 0 ? <>Cada um com o seu prazo no lugar do padrão. <button type="button" className="au-link" onClick={() => go("exceptions")}>Ver exceções</button></> : "Todos seguem o prazo padrão."}
                control={<span className="cfg-value" data-soft={d.release.overridesTotal === 0 ? "true" : undefined}>{count(d.release.overridesTotal)}</span>} />
            </SettingGroup>
            <ReservePanel />
          </>
        ) : view === "limits" ? (
          <>
            <TicketPanel data={d} onOpenExceptions={() => go("exceptions")} />
            <SignupPanel data={d} />
          </>
        ) : view === "refunds" ? (
          <RefundFeePanel />
        ) : view === "crypto" ? (
          <CryptoTermsPanel />
        ) : (
          <>
            <SettingGroup title="Taxa e limite próprios"
              description={<>Os de um seller mudam na ficha dele, em {shell.navigate ? <button type="button" className="au-link" onClick={() => shell.navigate?.("sellers")}>Sellers</button> : "Sellers"}. Aqui fica só a ação para todos.</>}>
              <SettingRow label="Sellers com taxa própria"
                hint={d.individualFeeSellers > 0 ? "Pagam a taxa própria no lugar das taxas da plataforma, até alguém tirar. Inclui as definidas por gerentes." : "Nenhum seller tem taxa própria: todos pagam as taxas da plataforma."}
                control={<>
                  <span className="cfg-value" data-soft={d.individualFeeSellers === 0 ? "true" : undefined}>{count(d.individualFeeSellers)}</span>
                  <AdminButton size="sm" variant="danger" disabled={d.individualFeeSellers === 0} onClick={() => setResetOpen(true)}>Voltar todos ao padrão</AdminButton>
                </>} />
              <SettingRow label="Sellers com limite por venda próprio"
                hint={d.maxTicket.individual > 0 ? "Inclui quem ficou com o limite antigo quando o padrão mudou só para contas novas." : "Nenhum seller tem limite próprio."}
                control={<span className="cfg-value" data-soft={d.maxTicket.individual === 0 ? "true" : undefined}>{count(d.maxTicket.individual)}</span>} />
            </SettingGroup>
            <ReleaseExceptions data={d} onOpenSeller={setSellerId} />
            <ReserveExceptions onOpenSeller={setSellerId} />
            <ResetFeesDialog open={resetOpen} onClose={() => setResetOpen(false)} count={d.individualFeeSellers} />
          </>
        )}
      </div>

      <HistorySheet open={historyOpen} onClose={() => setHistoryOpen(false)} entries={history} reserveFailed={reserve.isError} />
      <SellerSheet userId={sellerId} onClose={() => setSellerId(null)} />
    </AdminPage>
  );
}
