import { useCallback, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { AdminPage, FilterSelect, Notice, Stat, StatRow, ViewTabs, count, type BadgeSpec } from "@/features/admin-ui";
import { riskError } from "@/features/admin-antifraud/antifraudModel";
import { ActivityPanel } from "@/features/admin-abuse/ActivityPanel";
import { IpsPanel } from "@/features/admin-abuse/IpsPanel";
import { WaitingPanel, useWaiting } from "@/features/admin-abuse/WaitingPanel";
import { HOURS, lastLabel, parseOverview, type Hours } from "@/features/admin-abuse/abuseModel";

type View = "espera" | "ips";
const WINDOW_OPTIONS = HOURS.map((h) => ({ value: `${h}` as `${Hours}`, label: h === 1 ? "Última hora" : h < 48 ? `Últimas ${h} horas` : `Últimos ${h / 24} dias` }));

/**
 * Abuso e logins: senhas erradas no login de sellers e alunos, quem está travado agora (liberar) e os IPs que
 * insistem (quarentena). A janela vale para os números, os IPs e o gráfico; "em espera" é sempre o agora.
 */
export default function AdminAbuseMetricsTab() {
  const [params, setParams] = useSearchParams();
  const view: View = params.get("visao") === "ips" ? "ips" : "espera";
  const setView = useCallback((v: View) => {
    setParams((prev) => { const next = new URLSearchParams(prev); if (v === "espera") next.delete("visao"); else next.set("visao", v); return next; }, { replace: true });
  }, [setParams]);
  const [hours, setHours] = useState<Hours>(24);

  const ov = useQuery({
    queryKey: ["admin-abuse-overview", hours],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_abuse_overview" as never, { _hours: hours } as never);
      if (error) throw error;
      return parseOverview(data);
    },
    placeholderData: keepPreviousData,
  });
  const waitingQ = useWaiting();
  const o = ov.data;
  const w = waitingQ.data;
  // "em espera" sai da lista relida a cada 30 s; o resumo só cobre quando a lista ainda não chegou
  const lockouts = w ? w.lockouts.length : o?.lockouts_active;
  const blocks = w ? w.blocks.length : o?.blocks_active;
  const waiting = lockouts !== undefined && blocks !== undefined ? lockouts + blocks : undefined;
  const dash = ov.isError ? "Indisponível" : "Carregando";

  const badge: BadgeSpec | null = waiting === undefined ? (ov.isError && waitingQ.isError ? { tone: "bad", label: "Não foi possível carregar" } : null)
    : waiting > 0 ? { tone: "warn", label: `${count(waiting)} em espera agora`, pulse: true }
      : { tone: "good", label: "Nada travado agora" };

  return (
    <AdminPage
      title="Abuso e logins"
      description="Senhas erradas no login de sellers e alunos, quem está travado agora e os IPs que insistem."
      badge={badge}
      periodSlot={<FilterSelect<`${Hours}`> label="Janela dos números" value={`${hours}`} onChange={(v) => setHours(Number(v) as Hours)} options={WINDOW_OPTIONS} />}
    >
      <StatRow cols={4} label="Resumo de logins">
        <Stat label="E-mail ou senha errados" value={o ? count(o.failed) : "—"} hint={o ? lastLabel(hours) : dash} />
        <Stat label="Barrados por excesso" value={o ? count(o.rate_limited) : "—"} hint={o ? "Tentativas depois do limite" : dash} tone={o && o.rate_limited > 0 ? "warn" : "neutral"} />
        <Stat label="IPs diferentes" value={o ? count(o.distinct_ips) : "—"} hint={o ? `${count(o.distinct_accounts)} ${o.distinct_accounts === 1 ? "e-mail tentado" : "e-mails tentados"}` : dash} onClick={() => setView("ips")} actionLabel="Abrir os IPs mais ativos" />
        <Stat label="Em espera agora" value={waiting !== undefined ? count(waiting) : "—"}
          hint={waiting !== undefined ? `${count(lockouts)} ${lockouts === 1 ? "login" : "logins"}, ${count(blocks)} ${blocks === 1 ? "IP" : "IPs"}` : waitingQ.isError ? "Indisponível" : "Carregando"}
          tone={waiting ? "warn" : "neutral"} onClick={() => setView("espera")} actionLabel="Abrir o que está em espera" />
      </StatRow>

      {ov.isError && <Notice tone="bad" action={{ label: "Tentar de novo", onClick: () => void ov.refetch(), busy: ov.isFetching }}>Não foi possível carregar o resumo. {riskError(ov.error)}</Notice>}

      <ViewTabs<View> label="Listas" value={view} onChange={setView} panelId="ab-painel" tabs={[
        { value: "espera", label: "Em espera agora", count: waiting },
        { value: "ips", label: "IPs mais ativos" },
      ]} />

      <div id="ab-painel" role="tabpanel" aria-label="Lista" className="au-page-body">
        {view === "espera" ? <WaitingPanel /> : <IpsPanel hours={hours} />}
      </div>

      {o && <ActivityPanel o={o} hours={hours} />}
    </AdminPage>
  );
}
