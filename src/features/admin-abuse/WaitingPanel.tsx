import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { LockKeyhole } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { AdminButton, DataTable, EmptyState, IdentityCell, Notice, StatusBadge, type Column } from "@/features/admin-ui";
import { riskError } from "@/features/admin-antifraud/antifraudModel";
import { blockReasonLabel, parseWaiting, scopeLabel, shortHash, timeLeft, untilLabel, type Block, type Lockout } from "./abuseModel";
import { useAbuseActions } from "./useAbuseActions";
import "@/features/admin-antifraud/risk.css";

/** Relógio que vira a cada 30 s, só para os "faltam N min" não ficarem parados. */
function useNow(ms = 30000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), ms); return () => window.clearInterval(t); }, [ms]);
  return now;
}

export const WAITING_KEY = ["admin-abuse-waiting"] as const;

/** Lista do que está em espera agora, relida a cada 30 s. A contagem do topo e da aba sai daqui (não do resumo), para não divergir. */
export function useWaiting() {
  return useQuery({
    queryKey: WAITING_KEY,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_abuse_waiting" as never);
      if (error) throw error;
      return parseWaiting(data);
    },
    refetchInterval: 30000,
  });
}

type Row = { kind: "lockout"; key: string; l: Lockout; until: string } | { kind: "block"; key: string; b: Block; until: string };
const lockKey = (l: Lockout) => `${l.kind}:${l.email ?? l.ip_hash}`;

/** Em espera agora: logins travados por senha errada e IPs em quarentena, com "Liberar" (motivo + senha). */
export function WaitingPanel() {
  const now = useNow();
  const act = useAbuseActions();
  const q = useWaiting();
  const rows: Row[] = [
    ...(q.data?.lockouts ?? []).map((l) => ({ kind: "lockout" as const, key: `l:${lockKey(l)}:${l.scope}`, l, until: l.resets_at })),
    ...(q.data?.blocks ?? []).map((b) => ({ kind: "block" as const, key: `b:${b.id}`, b, until: b.blocked_until })),
  ].sort((a, b) => a.until.localeCompare(b.until));

  const columns: Column<Row>[] = [
    {
      key: "who", header: "Quem",
      cell: (r) => r.kind === "lockout"
        ? <IdentityCell primary={r.l.kind === "email" ? r.l.email : <span className="rk-code" title={r.l.ip_hash ?? undefined}>IP {shortHash(r.l.ip_hash ?? "")}</span>} secondary={r.l.kind === "email" ? scopeLabel(r.l.scope) : "Todas as contas desse IP"} />
        : <IdentityCell primary={<span className="rk-code" title={r.b.ip_hash}>IP {shortHash(r.b.ip_hash)}</span>} secondary="Login de sellers e alunos" />,
    },
    {
      key: "type", header: "Tipo", card: "hide",
      cell: (r) => r.kind === "lockout" ? <StatusBadge tone="warn">Login travado</StatusBadge>
        : <StatusBadge tone={blockReasonLabel(r.b.reason).manual ? "info" : "warn"}>{blockReasonLabel(r.b.reason).manual ? "Quarentena manual" : "Quarentena automática"}</StatusBadge>,
    },
    {
      key: "why", header: "Motivo",
      cell: (r) => <span className="rk-wrap">{r.kind === "lockout" ? `${r.l.fails.toLocaleString("pt-BR")} ${r.l.fails === 1 ? "erro" : "erros"} seguidos` : blockReasonLabel(r.b.reason).text}</span>,
    },
    { key: "until", header: "Destrava", align: "end", card: "aside", cell: (r) => <span className="rk-num">às {untilLabel(r.until, now)}<span className="rk-sub">{timeLeft(r.until, now)}</span></span> },
    {
      key: "act", header: "", align: "end",
      cell: (r) => {
        const id = r.kind === "lockout" ? lockKey(r.l) : r.b.id;
        const name = r.kind === "lockout" ? (r.l.kind === "email" ? `o login de ${r.l.email ?? ""}` : `o login do IP ${shortHash(r.l.ip_hash ?? "")}`) : `o IP ${shortHash(r.b.ip_hash)}`;
        return <AdminButton size="sm" busy={act.busy === id} disabled={act.busy !== null} aria-label={`Liberar ${name}`}
          onClick={() => void (r.kind === "lockout" ? act.releaseLockout(r.l) : act.releaseBlock(r.b.id, r.b.ip_hash))}>Liberar</AdminButton>;
      },
    },
  ];

  return (
    <>
      {q.data && rows.length > 0 && <Notice tone="info" details="No login de sellers e alunos, 5 senhas erradas travam o e-mail e 20 travam o IP, por até 15 minutos. Um IP que passa de 100 tentativas em 10 segundos entra em quarentena por 15 minutos.">Libere aqui quem foi pego por engano. Tudo destrava sozinho no horário mostrado.</Notice>}
      <DataTable<Row>
        caption="Em espera agora"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.key}
        rowTone={(r) => (r.kind === "block" ? "warn" : undefined)}
        cardMeta={(r) => (r.kind === "lockout" ? <StatusBadge tone="warn">Login travado</StatusBadge> : <StatusBadge tone="warn">IP em quarentena</StatusBadge>)}
        loading={q.isPending}
        error={q.isError ? { title: "Não foi possível carregar o que está em espera.", text: riskError(q.error), onRetry: () => void q.refetch(), retrying: q.isFetching } : null}
        empty={<EmptyState icon={LockKeyhole} title="Nada em espera" text="Ninguém está travado nem em quarentena neste momento." />}
      />
      {act.dialogs}
    </>
  );
}
