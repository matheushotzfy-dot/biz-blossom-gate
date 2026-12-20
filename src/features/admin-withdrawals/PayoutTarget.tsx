import { useEffect, useState } from "react";
import { Eye } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import { displayPixKey } from "@/lib/financial-input";
import { friendlyError } from "@/lib/friendlyError";
import { openExternal } from "@/lib/safeUrl";
import { AdminButton, InfoList, Notice, type InfoItem } from "@/features/admin-ui";
import { fmtRate, fmtUsdt, shortAddress, txUrl } from "@/features/crypto-withdraw/cryptoModel";
import { revealPixKeys } from "./withdrawalsApi";
import { PIX_KEY_LABEL, TYPE_LABEL, keyOfWithdrawal, revealErrorMessage, typeOf } from "./withdrawalsModel";

type Withdrawal = Tables<"withdrawals">;

/** Destino em uma linha, para a tabela: o tipo em cima e um pedaço do destino embaixo. */
export function destinationSummary(w: Withdrawal): { primary: string; secondary: string } {
  const kind = typeOf(w);
  if (kind === "crypto") {
    const coin = [w.crypto_currency || "Cripto", w.crypto_network].filter(Boolean).join(", ");
    return { primary: coin, secondary: w.crypto_address ? shortAddress(w.crypto_address) : "Sem endereço" };
  }
  if (kind === "pix_copy_paste") return { primary: TYPE_LABEL.pix_copy_paste, secondary: w.pix_copy_paste_code ? `${w.pix_copy_paste_code.slice(0, 14)}…` : "Sem código" };
  return { primary: "Pix", secondary: w.pix_key_id ? "Chave na ficha" : "Chave removida" };
}

/**
 * Destino completo, na ficha. Cripto e copia e cola já vêm no pedido. A chave Pix é revelada sob demanda e é SÓ a do
 * pedido: se o seller apagou a chave depois de pedir, a ficha diz isso e não oferece outra no lugar.
 */
export function PayoutDestination({ withdrawal: w }: { withdrawal: Withdrawal }) {
  const [revealed, setRevealed] = useState<{ type: string; value: string } | null>(null);
  const [missing, setMissing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => { setRevealed(null); setMissing(false); setProblem(null); }, [w.id]);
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

  const reveal = async () => {
    if (loading) return;
    setLoading(true); setProblem(null);
    try {
      const match = keyOfWithdrawal(await revealPixKeys(w.user_id), w.pix_key_id);
      if (!match) { setMissing(true); return; }
      setRevealed({ type: match.key_type, value: match.key_value });
    } catch (e) {
      setProblem(revealErrorMessage(e, (err) => friendlyError(err, "Não foi possível revelar a chave. Tente de novo.")));
    } finally { setLoading(false); }
  };

  if (!w.pix_key_id || missing) {
    return <Notice tone="warn">A chave Pix deste pedido foi removida pelo seller. Não pague em outra chave: recuse e peça um pedido novo.</Notice>;
  }
  if (revealed) {
    const shown = displayPixKey(revealed.value, revealed.type);
    return <InfoList items={[
      { label: "Tipo de chave", value: PIX_KEY_LABEL[revealed.type?.toLowerCase()] || revealed.type || "Pix" },
      { label: "Chave Pix", value: <span style={{ wordBreak: "break-all" }}>{shown}</span>, copy: revealed.value, strong: true },
    ]} />;
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, alignItems: "flex-start" }}>
      <AdminButton size="sm" icon={Eye} busy={loading} onClick={() => void reveal()}>{loading ? "Abrindo" : "Ver chave Pix"}</AdminButton>
      {problem && <Notice tone="bad" action={{ label: "Tentar de novo", onClick: () => void reveal(), busy: loading }}>{problem}</Notice>}
    </div>
  );
}
