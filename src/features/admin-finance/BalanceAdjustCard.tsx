import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { AdminButton, Notice, Segmented, money } from "@/features/admin-ui";
import { FieldLabel } from "@/components/seller-ui/form";
import { rpcErrorMessage } from "./types";
import { useSensitiveConfirm } from "./useSensitiveConfirm";
import { parseAmount, validateAdjustment } from "@/features/admin-withdrawals/withdrawalsModel";

interface PendingRequest { id: string; type: string; amount: number; reason: string; created_at: string }

interface BalanceAdjustCardProps { userId: string; onDone: () => void }

const kindLabel = (t: string) => (t === "credit" ? "crédito" : "débito");

/**
 * Credita ou debita o saldo do seller pela rotina auditada do servidor (senha de novo, `assert_recent_auth`).
 * Para o dono o ajuste vale na hora; pedido da equipe espera a aprovação do dono, aqui embaixo.
 */
export function BalanceAdjustCard({ userId, onDone }: BalanceAdjustCardProps) {
  const [type, setType] = useState<"credit" | "debit">("credit");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingRequest[]>([]);
  const [pendingFailed, setPendingFailed] = useState(false);
  const decidingRef = useRef(false);
  const { confirm, dialog } = useSensitiveConfirm();

  const loadPending = useCallback(async () => {
    const { data, error: e } = await supabase.from("balance_adjustment_requests")
      .select("id,type,amount,reason,created_at").eq("user_id", userId).eq("status", "pending")
      .order("created_at", { ascending: false }).limit(20);
    if (e) { setPendingFailed(true); return; }
    setPendingFailed(false);
    setPending((data ?? []) as PendingRequest[]);
  }, [userId]);

  useEffect(() => { void loadPending(); }, [loadPending]);

  const submit = () => {
    if (busy) return;
    // mesmo parser do ajuste da aba Saques: "1.500" não vira R$ 1,50 por engano
    const problem = validateAdjustment({ userId, amount, reason });
    if (problem) { setError(problem); return; }
    setError(null);
    const value = parseAmount(amount) ?? 0;
    confirm(`${type === "credit" ? "Creditar" : "Debitar"} ${money(value)} ${type === "credit" ? "no saldo" : "do saldo"} deste seller. Fica na auditoria e não dá para desfazer.`, () => execute(value));
  };

  const execute = async (value: number) => {
    setBusy(true);
    try {
      const { data, error: e } = await supabase.rpc("admin_request_balance_adjustment", { _user_id: userId, _type: type, _amount: value, _reason: reason.trim() });
      if (e) { setError(rpcErrorMessage(e)); return; }
      const status = (data as { status?: string } | null)?.status;
      toast.success(status === "pending_approval" ? "Pedido enviado para a aprovação do dono" : `${type === "credit" ? "Crédito" : "Débito"} de ${money(value)} aplicado`);
      setAmount(""); setReason("");
      void loadPending(); onDone();
    } finally { setBusy(false); }
  };

  const decide = (req: PendingRequest, approve: boolean) => {
    if (decidingRef.current) return;
    confirm(`${approve ? "Aprovar" : "Recusar"} o pedido de ${kindLabel(req.type)} de ${money(req.amount)}.`, () => executeDecision(req.id, approve));
  };

  const executeDecision = async (id: string, approve: boolean) => {
    if (decidingRef.current) return;
    decidingRef.current = true; setDeciding(id);
    try {
      const { error: e } = await supabase.rpc("admin_decide_balance_adjustment", { _request_id: id, _approve: approve });
      if (e) { toast.error(rpcErrorMessage(e)); void loadPending(); return; }
      toast.success(approve ? "Ajuste aprovado" : "Ajuste recusado");
      void loadPending(); onDone();
    } finally { decidingRef.current = false; setDeciding(null); }
  };

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 14 }}>
      <Segmented<"credit" | "debit"> label="Tipo de ajuste" value={type} onChange={(v) => { setType(v); setError(null); }}
        options={[{ value: "credit", label: "Creditar" }, { value: "debit", label: "Debitar" }]} />
      <div>
        <FieldLabel htmlFor={`bal-amount-${userId}`}>Valor do ajuste</FieldLabel>
        <input id={`bal-amount-${userId}`} className="vp-field" inputMode="decimal" autoComplete="off" placeholder="0,00" value={amount}
          onChange={(e) => { setAmount(e.target.value); if (error) setError(null); }} />
      </div>
      <div>
        <FieldLabel htmlFor={`bal-reason-${userId}`} hint="Fica na auditoria do ajuste.">Motivo</FieldLabel>
        <textarea id={`bal-reason-${userId}`} className="vp-field resize-none" rows={2} maxLength={1000} value={reason}
          onChange={(e) => { setReason(e.target.value); if (error) setError(null); }} />
      </div>
      {error && <p role="alert" className="text-[13px] font-medium text-destructive">{error}</p>}
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <AdminButton variant="primary" busy={busy} onClick={submit}>{busy ? "Aplicando" : "Confirmar ajuste"}</AdminButton>
      </div>

      {pendingFailed && <Notice tone="warn" action={{ label: "Tentar de novo", onClick: () => void loadPending() }}>Os pedidos de ajuste da equipe não carregaram.</Notice>}
      {pending.length > 0 && (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 8, paddingTop: 12, borderTop: "1px solid var(--au-line, hsl(var(--border)))" }}>
          <p className="text-[13.5px] font-semibold text-foreground">Pedidos da equipe esperando a sua aprovação</p>
          {pending.map((p) => (
            <div key={p.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <div style={{ minWidth: 0 }}>
                <p className="text-[13.5px] font-semibold text-foreground">{p.type === "credit" ? "Crédito" : "Débito"} de {money(p.amount)}</p>
                <p className="text-[12.5px] text-muted-foreground" style={{ overflowWrap: "anywhere" }}>{p.reason}</p>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <AdminButton size="sm" variant="danger" disabled={deciding !== null} onClick={() => decide(p, false)} aria-label={`Recusar ${kindLabel(p.type)} de ${money(p.amount)}`}>Recusar</AdminButton>
                <AdminButton size="sm" busy={deciding === p.id} disabled={deciding !== null} onClick={() => decide(p, true)} aria-label={`Aprovar ${kindLabel(p.type)} de ${money(p.amount)}`}>Aprovar</AdminButton>
              </div>
            </div>
          ))}
        </div>
      )}
      {dialog}
    </div>
  );
}
