import { useEffect, useRef, useState } from "react";
import { Bitcoin, Copy } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import type { Tables } from "@/integrations/supabase/types";
import { ReasonDialog } from "@/features/admin-settings/ReasonDialog";
import { callRpc } from "@/features/admin-settings/settingsApi";
import { fmtRate, fmtUsdt, hashProblem, normalizeHash, shortAddress } from "@/features/crypto-withdraw/cryptoModel";
import { Notice, money as brl } from "@/features/admin-ui";
import { checkCryptoWithdrawal } from "@/features/admin-withdrawals/withdrawalsApi";
import { CRYPTO_BLOCKER_CODES, serverMessage, type CryptoBlocker } from "@/features/admin-withdrawals/withdrawalsModel";
import { ADMIN_CRYPTO_KEY } from "./cryptoAdminApi";

type Withdrawal = Tables<"withdrawals">;

const copy = (value: string, what: string) => {
  navigator.clipboard.writeText(value).then(
    () => toast.success(`${what} copiado`),
    () => toast.error("Não foi possível copiar. Selecione o texto e copie manualmente."),
  );
};

function CopyRow({ label, value, shown, what }: { label: string; value: string; shown: string; what: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="text-[12.5px] text-muted-foreground">{label}</p>
        <p className="break-all font-mono text-[14px] font-semibold text-foreground">{shown}</p>
      </div>
      <button type="button" onClick={() => copy(value, what)} className="vp-ghost !h-9 shrink-0 gap-1.5 px-3.5 text-[13px]" aria-label={`Copiar ${what.toLowerCase()}`}>
        <Copy className="h-3.5 w-3.5" aria-hidden />Copiar
      </button>
    </div>
  );
}

type Check = { state: "loading" } | { state: "error"; message: string } | { state: "done"; ok: boolean; blockers: CryptoBlocker[] };

/**
 * Fecha um saque em cripto. Ao abrir, pergunta ao servidor se o pedido pode ser pago agora
 * (`admin_crypto_withdrawal_check`: saldo congelado, bloqueio da equipe, conta fora de aprovada, pedido fechado, sem
 * cotação). Só com a conferência limpa mostra o que enviar (USDT exato e endereço, com copiar) e deixa colar o hash;
 * com a senha confirmada marca o pedido como enviado (`admin_complete_crypto_withdrawal`, que confere tudo de novo).
 * O envio em si é feito por fora, da carteira do dono; aqui só fica o registro.
 */
export function CryptoSendDialog({ withdrawal, sellerName, onClose, onDone }: {
  withdrawal: Withdrawal | null; sellerName: string; onClose: () => void; onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [hash, setHash] = useState("");
  const [touched, setTouched] = useState(false);
  const [last, setLast] = useState<Withdrawal | null>(null);
  const [check, setCheck] = useState<Check>({ state: "loading" });
  const run = useRef(0);

  const recheck = async (id: string) => {
    const mine = ++run.current;
    setCheck({ state: "loading" });
    try {
      const r = await checkCryptoWithdrawal(id);
      if (mine === run.current) setCheck({ state: "done", ok: r.ok, blockers: r.blockers });
    } catch (e) {
      if (mine === run.current) setCheck({ state: "error", message: serverMessage(e, "Não deu para conferir este pedido.") });
    }
  };
  useEffect(() => {
    if (!withdrawal) { run.current += 1; return; }
    setLast(withdrawal); setHash(""); setTouched(false);
    void recheck(withdrawal.id);
  }, [withdrawal]); // eslint-disable-line react-hooks/exhaustive-deps

  const w = withdrawal ?? last;
  const usdt = Number(w?.crypto_amount ?? 0);
  const locked = !!w && w.crypto_amount != null && w.crypto_rate != null && !!w.crypto_address;
  const blockers = check.state === "done" ? check.blockers : [];
  const cleared = check.state === "done" && check.ok;
  const problem = check.state === "loading" ? "Espere a conferência do pedido terminar."
    : check.state === "error" ? "Não deu para conferir este pedido. Nada foi enviado: tente de novo."
      : blockers.length ? blockers[0].message
        : !cleared ? "O servidor não liberou o envio deste pedido."
          : !locked ? "Este pedido não tem cotação travada. Recuse e peça ao seller para refazer." : hashProblem(hash);
  const canType = cleared && locked;

  return (
    <ReasonDialog open={!!withdrawal} onClose={onClose} icon={<Bitcoin className="h-5 w-5" />}
      title="Informar o envio em USDT" subtitle={`Saque de ${sellerName}. Envie da sua carteira e cole aqui o hash da transação.`}
      confirmLabel="Marcar como enviado" reason="none" extraProblem={problem} onTouched={() => setTouched(true)}
      confirmText={`Marcar como enviado: ${fmtUsdt(usdt)} USDT para ${shortAddress(w?.crypto_address ?? "")}, saque de ${sellerName}. Depois disso o pedido não volta para a fila.`}
      onSubmit={async () => {
        try {
          await callRpc("admin_complete_crypto_withdrawal", { _id: w!.id, _tx_hash: normalizeHash(hash) });
        } catch (e) {
          // O servidor achou um bloqueio no fechamento: mostra a lista de novo, com o motivo inteiro.
          const hint = String((e as { hint?: unknown } | null)?.hint ?? "");
          if ((CRYPTO_BLOCKER_CODES as readonly string[]).includes(hint)) {
            void recheck(w!.id);
            throw new Error("O servidor recusou o envio. O motivo está no aviso acima.");
          }
          throw new Error(serverMessage(e, "Não foi possível marcar como enviado. Nada mudou."));
        }
        toast.success(`Saque marcado como enviado. ${sellerName} foi avisado.`);
        void queryClient.invalidateQueries({ queryKey: ADMIN_CRYPTO_KEY });
        onDone();
      }}>
      {check.state === "loading" && <Notice tone="info">Conferindo bloqueio de saque, saldo e situação da conta antes do envio.</Notice>}
      {check.state === "error" && (
        <Notice tone="bad" action={{ label: "Tentar de novo", onClick: () => { if (w) void recheck(w.id); } }}>{check.message}{/[.!?]$/.test(check.message) ? "" : "."} Não envie o USDT enquanto a conferência não passar.</Notice>
      )}
      {blockers.length > 0 && (
        <div className="grid gap-2" role="group" aria-label="O que impede o envio">
          {blockers.map((b) => <Notice key={b.code + b.message} tone="bad">{b.message}</Notice>)}
        </div>
      )}
      {w && locked && cleared && (
        <div className="divide-y divide-border rounded-[16px] border border-border px-4">
          <CopyRow label="Enviar exatamente" value={usdt.toFixed(2)} shown={`${fmtUsdt(usdt)} USDT`} what="Valor" />
          <CopyRow label="Para o endereço (rede TRON, TRC20)" value={w.crypto_address as string} shown={w.crypto_address as string} what="Endereço" />
          <p className="py-3 text-[13px] leading-relaxed text-muted-foreground">
            Pedido de {brl(Number(w.amount))}, taxa de {brl(Number(w.fee_amount))}, cotação travada em {fmtRate(Number(w.crypto_rate))} por USDT. O valor já saiu do saldo do seller quando ele pediu.
          </p>
        </div>
      )}
      <div>
        <label htmlFor="crypto-send-hash" className="mb-1.5 block text-[14px] font-semibold text-foreground">Hash da transação</label>
        <input id="crypto-send-hash" className="vp-field font-mono text-[13px]" autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="64 caracteres" maxLength={80}
          value={hash} onChange={(e) => setHash(e.target.value.replace(/\s/g, ""))} disabled={!canType}
          aria-invalid={touched && !!problem} aria-describedby="crypto-send-hash-hint" />
        <p id="crypto-send-hash-hint" role={touched && problem ? "alert" : undefined} className={touched && problem ? "mt-1.5 text-[12.5px] font-medium text-destructive" : "mt-1.5 text-[12.5px] text-muted-foreground"}>
          {touched && problem ? problem : !canType && check.state !== "loading" ? "O campo fica travado enquanto houver o aviso acima." : "É o identificador que a carteira ou a corretora mostra depois do envio. O seller vai ver esse hash."}
        </p>
      </div>
    </ReasonDialog>
  );
}
