import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { uniqueChannelName } from "@/lib/realtime";
import { AdminButton, DetailSheet, Notice, StatusBadge, type Tone } from "@/features/admin-ui";
import { fmtDateTime } from "@/features/admin-finance/format";

interface Alert { id: string; kind: string; severity: string; message: string; created_at: string }

const SEVERITY: Record<string, { tone: Tone; label: string }> = {
  critical: { tone: "bad", label: "Crítico" },
  warning: { tone: "warn", label: "Atenção" },
  info: { tone: "info", label: "Informação" },
};
const KIND: Record<string, string> = {
  staff_request: "Pedido da equipe", delivery_pending: "Entrega pendente", checkout_delivery: "Entrega do checkout",
  error_rate: "Erros do site", chargeback_rate: "Chargeback", withdrawal: "Saque", webhook: "Webhook",
};
const kindLabel = (k: string) => KIND[k] ?? k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const plural = (n: number) => (n === 1 ? "1 alerta aberto" : `${n} alertas abertos`);

/**
 * Alertas do banco (`admin_alerts` sem `resolved_at`): um aviso de uma linha que abre a lista na ficha lateral.
 * "Resolver" só marca que alguém olhou (não corrige a causa). Sem alertas, nada aparece.
 */
export function AdminAlertsBanner({ isAdmin = false }: { isAdmin?: boolean }) {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [resolving, setResolving] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    const { data, error: queryError } = await supabase
      .from("admin_alerts")
      .select("id, kind, severity, message, created_at")
      .is("resolved_at", null)
      .order("created_at", { ascending: false })
      .limit(50);
    setError(Boolean(queryError));
    if (!queryError) setAlerts((data as Alert[]) || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
    const ch = supabase
      .channel(uniqueChannelName("admin-alerts-banner"))
      .on("postgres_changes", { event: "*", schema: "public", table: "admin_alerts" }, () => { void load(); })
      .subscribe();
    const t = setInterval(() => { void load(); }, 60_000);
    return () => { supabase.removeChannel(ch); clearInterval(t); };
  }, [load]);

  const resolve = async (id: string) => {
    setResolving(id);
    const { error: updateError } = await supabase.from("admin_alerts").update({ resolved_at: new Date().toISOString() }).eq("id", id);
    if (!updateError) setAlerts((a) => a.filter((x) => x.id !== id));
    else setError(true);
    setResolving(null);
  };

  if (loading) return null;
  if (error && alerts.length === 0) return <Notice tone="bad" action={{ label: "Tentar de novo", onClick: () => void load() }}>Não foi possível carregar os alertas.</Notice>;
  if (alerts.length === 0) return null;

  const sorted = [...alerts].sort((a, b) => Number(b.severity === "critical") - Number(a.severity === "critical"));
  const critical = alerts.some((a) => a.severity === "critical");
  const top = sorted[0];

  return (
    <>
      <Notice tone={critical ? "bad" : "warn"} action={{ label: "Ver alertas", onClick: () => setOpen(true) }}>
        <b>{plural(alerts.length)}.</b> {top.message}
      </Notice>
      <DetailSheet open={open} onClose={() => setOpen(false)} title="Alertas abertos" subtitle={plural(alerts.length)}>
        {error && <div style={{ marginTop: 16 }}><Notice tone="bad">Não foi possível marcar como resolvido. Tente de novo.</Notice></div>}
        <ul className="au-alerts">
          {sorted.map((a) => {
            const sev = SEVERITY[a.severity] ?? SEVERITY.warning;
            return (
              <li key={a.id}>
                <div className="au-alerts-head">
                  <StatusBadge tone={sev.tone}>{sev.label}</StatusBadge>
                  <span>{kindLabel(a.kind)}</span>
                  <time dateTime={a.created_at}>{fmtDateTime(a.created_at)}</time>
                </div>
                <p>{a.message}</p>
                {isAdmin && <AdminButton size="sm" busy={resolving === a.id} onClick={() => void resolve(a.id)}>Marcar como resolvido</AdminButton>}
              </li>
            );
          })}
        </ul>
      </DetailSheet>
    </>
  );
}
