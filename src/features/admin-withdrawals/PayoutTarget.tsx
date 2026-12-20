import { useEffect, useState } from "react";
import { Eye } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import { displayPixKey } from "@/lib/financial-input";
import { openExternal } from "@/lib/safeUrl";
import { AdminButton, InfoList, Notice, money, type InfoItem } from "@/features/admin-ui";
import { fmtRate, fmtUsdt, shortAddress, txUrl } from "@/features/crypto-withdraw/cryptoModel";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { revealWithdrawalPixKey } from "./withdrawalsApi";
import { PIX_KEY_LABEL, TYPE_LABEL, isRecentAuthError, revealErrorMessage, serverMessage, typeOf, unavailableKeyText, type WdExtra } from "./withdrawalsModel";

type Withdrawal = Tables<"withdrawals"> & WdExtra;
const keyLabel = (type: string | null | undefined) => (type ? PIX_KEY_LABEL[type.toLowerCase()] || type : "Pix");

/** Destino em uma linha, para a tabela: o tipo em cima e um pedaço do destino embaixo. */
export function destinationSummary(w: Withdrawal): { primary: string; secondary: string } {
  const kind = typeOf(w);
  if (kind === "crypto") {
    const coin = [w.crypto_currency || "Cripto", w.crypto_network].filter(Boolean).join(", ");
    return { primary: coin, secondary: w.crypto_address ? shortAddress(w.crypto_address) : "Sem endereço" };
  }
  if (kind === "pix_copy_paste") return { primary: TYPE_LABEL.pix_copy_paste, secondary: w.pix_copy_paste_code ? `${w.pix_copy_paste_code.slice(0, 14)}…` : "Código na ficha" };
  if (w.pix_key_snapshot === false) return { primary: "Pix", secondary: "Chave removida" };
  if (w.pix_key_masked) return { primary: `Pix, ${keyLabel(w.pix_key_type)}`, secondary: w.pix_key_masked };
  return { primary: "Pix", secondary: w.pix_key_id || w.pix_key_snapshot ? "Chave na ficha" : "Chave removida" };
}

/**
 * Destino completo, na ficha. Cripto e copia e cola já vêm no pedido. A chave Pix é a GRAVADA NO PEDIDO
 * (`admin_reveal_withdrawal_pix_key`), revelada sob demanda: se o seller apagou a chave antes da cópia existir, a
 * ficha diz isso e não oferece outra no lugar. O servidor pede a senha recente; a tela só abre a senha quando ele pede.
 */
export function PayoutDestination({ withdrawal: w }: { withdrawal: Withdrawal }) {
  const [revealed, setRevealed] = useState<{ type: string | null; value: string } | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const sensitive = useSensitiveConfirm("Confirme sua senha");
  useEffect(() => { setRevealed(null); setMissing(null); setProblem(null); }, [w.id]);
  const kind = typeOf(w);

  if (kind === "crypto") {
    const usdt = w.crypto_amount != null ? Number(w.crypto_amount) : null;
    const hashUrl = txUrl(w.crypto_tx_hash);
    const items: InfoItem[] = [
      { label: "Moeda e rede", value: [w.crypto_currency || "Cripto", w.crypto_network].filter(Boolean).join(", rede ") },
      { label: "USDT a enviar", value: usdt != null ? `${fmtUsdt(usdt)} USDT` : "Sem cotação travada", copy: usdt != null ? usdt.toFixed(2) : null, strong: true, tone: usdt == null ? "warn" : undefined },
      { label: "Cotação travada", value: w.crypto_rate != null ? `${fmtRate(Number(w.crypto_rate))} por USDT` : null, hidden: w.crypto_rate == null },
      { label: "Endereço", value: <span style={{ wordBreak: "break-all" }}>{w.crypto_address || "Sem endereço"}</span>, copy: w.crypto_address },
      { label: "Hash do envio", value: w.crypto_tx_hash ? <span style={{ wordBreak: "break-all" }}>{w.crypto_tx_hash}</span> : null, copy: w.crypto_tx_hash, hidden: !w.crypto_tx_hash },
    ];
    return (
      <>
        <InfoList items={items} />
        {hashUrl && <div style={{ marginTop: 10 }}><AdminButton size="sm" onClick={() => openExternal(hashUrl)}>Ver na rede TRON</AdminButton></div>}
      </>
    );
  }

  if (kind === "pix_copy_paste") {
    return <InfoList items={[
      { label: "Tipo", value: TYPE_LABEL.pix_copy_paste },
      { label: "Código Pix", value: <span style={{ wordBreak: "break-all" }}>{w.pix_copy_paste_code || "Sem código"}</span>, copy: w.pix_copy_paste_code },
    ]} />;
  }

  const run = async (askedPassword: boolean) => {
    setLoading(true); setProblem(null);
    try {
      const r = await revealWithdrawalPixKey(w.id);
      if (!r.available) { setMissing(unavailableKeyText(r.reason)); return; }
      setRevealed({ type: r.keyType, value: r.keyValue as string });
    } catch (e) {
      if (!askedPassword && isRecentAuthError(e)) {
        setLoading(false);
        sensitive.confirm(`Ver a chave Pix completa do saque de ${money(w.amount)}. A consulta fica na auditoria.`, () => run(true));
        return;
      }
      setProblem(revealErrorMessage(e, (err) => serverMessage(err, "Não foi possível revelar a chave. Tente de novo.")));
    } finally { setLoading(false); }
  };
  const reveal = () => { if (!loading) void run(false); };

  if (w.pix_key_snapshot === false || missing) {
    return <Notice tone="warn">{missing ?? unavailableKeyText("key_removed")}</Notice>;
  }
  if (revealed) {
    const shown = displayPixKey(revealed.value, revealed.type ?? "");
    return <InfoList items={[
      { label: "Tipo de chave", value: keyLabel(revealed.type ?? w.pix_key_type) },
      { label: "Chave Pix", value: <span style={{ wordBreak: "break-all" }}>{shown}</span>, copy: revealed.value, strong: true },
    ]} />;
  }
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 10 }}>
      {w.pix_key_masked && <InfoList items={[
        { label: "Tipo de chave", value: keyLabel(w.pix_key_type) },
        { label: "Chave Pix", value: w.pix_key_masked },
      ]} />}
      <div><AdminButton size="sm" icon={Eye} busy={loading} onClick={reveal}>{loading ? "Abrindo" : "Ver chave completa"}</AdminButton></div>
      <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: "var(--au-soft)" }}>É a chave que o seller escolheu ao pedir este saque. Ver a chave completa pode pedir a sua senha e fica na auditoria.</p>
      {problem && <Notice tone="bad" action={{ label: "Tentar de novo", onClick: reveal, busy: loading }}>{problem}</Notice>}
      {sensitive.dialog}
    </div>
  );
}
