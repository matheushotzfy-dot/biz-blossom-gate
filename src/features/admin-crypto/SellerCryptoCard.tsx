import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Bitcoin, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ErrorBlock } from "@/features/admin-antifraud/BlacklistPanel";
import type { SellerHit } from "@/features/admin-referrals/referralsModel";
import { ReasonDialog } from "@/features/admin-settings/ReasonDialog";
import { callRpc } from "@/features/admin-settings/settingsApi";
import { PremiumPanel } from "@/pages/admin/tabs/AdminPremium";
import { ADMIN_CRYPTO_KEY, useSellerCrypto } from "./cryptoAdminApi";

const ON_PRESETS = ["Pedido do seller", "Conta antiga e sem disputas", "Acordo comercial"] as const;
const OFF_PRESETS = ["Pedido do seller", "Análise de risco", "Fim do acordo"] as const;
const usdt = (n: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Ficha do seller: liga ou desliga o saque em cripto (USDT na rede TRON) desta conta. */
export function SellerCryptoCard({ seller, canEdit }: { seller: SellerHit; canEdit: boolean }) {
  const qc = useQueryClient();
  const q = useSellerCrypto(seller.user_id, canEdit);
  const [asking, setAsking] = useState<boolean | null>(null); // o estado que o admin quer deixar
  const [last, setLast] = useState(true);
  const d = q.data;
  const target = asking ?? last;

  return (
    <PremiumPanel title="Saque em cripto (USDT)" icon={Bitcoin}>
      <p className="mb-4 max-w-3xl text-[13px] leading-relaxed text-muted-foreground">
        Quando ligado, este seller ganha a opção de sacar em USDT pela rede TRON, nas condições definidas em Configurações. Desligado, a opção nem aparece para ele e o servidor recusa o pedido.
      </p>
      {!canEdit ? (
        <p className="text-[13px] text-muted-foreground">Só o administrador liga ou desliga o saque em cripto.</p>
      ) : !d ? (
        q.isError ? <ErrorBlock title="Não foi possível carregar o saque em cripto deste seller." error={q.error} onRetry={() => void q.refetch()} />
          : <p className="flex items-center gap-2 py-4 text-[13px] text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando…</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <p className="mr-2 flex items-center gap-2.5 text-[15px] font-semibold text-foreground">
              <span aria-hidden className={d.enabled ? "h-2 w-2 rounded-full bg-success" : "h-2 w-2 rounded-full bg-muted-foreground/50"} />
              {d.enabled ? "Ligado para esta conta" : "Desligado para esta conta"}
            </p>
            <Button size="sm" variant={d.enabled ? "outline" : "default"} onClick={() => { setLast(!d.enabled); setAsking(!d.enabled); }}>
              {d.enabled ? "Desligar" : "Ligar saque em cripto"}
            </Button>
          </div>
          <p className="mt-3 text-[12.5px] leading-relaxed text-muted-foreground">
            {d.updated_at ? `${d.enabled ? "Ligado" : "Desligado"} em ${new Date(d.updated_at).toLocaleDateString("pt-BR")}${d.updated_by ? ` por ${d.updated_by}` : ""}${d.reason ? `. Motivo: ${d.reason}` : ""}.` : "Nunca foi ligado nesta conta."}
            {d.sent > 0 ? ` Já recebeu ${usdt(d.sent_usdt)} USDT em ${d.sent === 1 ? "1 saque" : `${d.sent} saques`}.` : ""}
            {d.pending > 0 ? ` ${d.pending === 1 ? "1 pedido espera" : `${d.pending} pedidos esperam`} o envio, na aba Saques.` : ""}
          </p>
          <ReasonDialog open={asking !== null} onClose={() => setAsking(null)} icon={<Bitcoin className="h-5 w-5" />}
            title={target ? "Ligar o saque em cripto" : "Desligar o saque em cripto"}
            subtitle={target ? `${seller.name} passa a poder sacar em USDT pela rede TRON.` : `${seller.name} deixa de ver a opção. Pedidos já feitos continuam na fila para você enviar ou recusar.`}
            confirmLabel={target ? "Ligar" : "Desligar"} reason="required" presets={target ? ON_PRESETS : OFF_PRESETS}
            confirmText={`${target ? "Ligar" : "Desligar"} o saque em cripto (USDT) de ${seller.name}.`}
            onSubmit={async (reason) => {
              await callRpc("admin_set_crypto_withdraw", { _user_id: seller.user_id, _enabled: target, _reason: reason });
              toast.success(target ? `Saque em cripto ligado para ${seller.name}. O seller foi avisado.` : `Saque em cripto desligado para ${seller.name}. O seller foi avisado.`);
              await qc.invalidateQueries({ queryKey: ADMIN_CRYPTO_KEY });
            }} />
        </>
      )}
    </PremiumPanel>
  );
}
