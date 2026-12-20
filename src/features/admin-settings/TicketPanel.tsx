import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Ticket } from "lucide-react";
import { toast } from "sonner";
import { ChoiceGrid, FieldHint, FieldLabel } from "@/components/seller-ui/form";
import { maskBRL, parseBRL, toMaskedBRL } from "@/components/seller-ui/money";
import { AdminButton, SettingGroup, SettingRow, count, money } from "@/features/admin-ui";
import { ReasonDialog } from "./ReasonDialog";
import { SETTINGS_KEY, callRpc } from "./settingsApi";
import { REASON_PRESETS, TICKET_MAX, TICKET_MIN, TICKET_SCOPES, changedBy, checkTicket, type SettingsData, type TicketScope } from "./settingsModel";
import "./settings.css";

/**
 * Limite por venda. "Só para quem criar conta depois" grava o limite de hoje como limite próprio de todas as contas
 * existentes, então a contagem de limites próprios inclui essas contas (a tela não diz mais "definido em Sellers").
 */
export function TicketPanel({ data, onOpenExceptions }: { data: SettingsData; onOpenExceptions?: () => void }) {
  const [open, setOpen] = useState(false);
  const t = data.maxTicket;
  return (
    <SettingGroup title="Limite por venda" description="O maior valor que uma venda pode ter.">
      <SettingRow label="Limite padrão"
        hint={<>Vale para quem não tem limite próprio. {t.configured && t.updatedAt ? changedBy("Alterado", t.updatedAt, t.updatedBy) : "Valor de fábrica, ainda não alterado."}</>}
        control={<><span className="cfg-value">{money(t.value)}</span><AdminButton size="sm" onClick={() => setOpen(true)}>Alterar limite</AdminButton></>} />
      <SettingRow label="Sellers com limite próprio"
        hint={t.individual > 0
          ? <>Inclui quem ficou com o limite antigo quando o padrão mudou só para contas novas. O de um seller muda na ficha dele. {onOpenExceptions && <button type="button" className="au-link" onClick={onOpenExceptions}>Ver exceções</button>}</>
          : "Nenhum seller tem limite próprio."}
        control={<span className="cfg-value" data-soft={t.individual === 0 ? "true" : undefined}>{count(t.individual)}</span>} />
      <TicketDialog open={open} onClose={() => setOpen(false)} data={data} />
    </SettingGroup>
  );
}

function TicketDialog({ open, onClose, data }: { open: boolean; onClose: () => void; data: SettingsData }) {
  const qc = useQueryClient();
  const cur = data.maxTicket;
  const [text, setText] = useState("");
  const [scope, setScope] = useState<TicketScope>("new");
  const [shown, setShown] = useState(false);
  useEffect(() => { if (open) { setText(toMaskedBRL(cur.value)); setScope("new"); setShown(false); } }, [open, cur.value]);

  const value = parseBRL(text);
  // Mesmo valor só muda algo com "para todos" quando há limite próprio para apagar (o servidor recusa o resto).
  const nothing = value === cur.value && (scope === "new" || cur.individual === 0);
  const problem = checkTicket(value > 0 ? value : null) ?? (nothing ? (scope === "new" ? "Esse já é o limite atual." : "Nada muda: ninguém tem limite próprio e o valor é o mesmo.") : null);
  const id = "settings-ticket";

  return (
    <ReasonDialog open={open} onClose={onClose} icon={<Ticket className="h-5 w-5" />} title="Alterar o limite por venda"
      subtitle={`Hoje: ${money(cur.value)}`} confirmLabel="Salvar limite" reason="required" presets={REASON_PRESETS.ticket}
      extraProblem={problem} onTouched={() => setShown(true)}
      confirmText={`Limite por venda: de ${money(cur.value)} para ${money(value)}, ${scope === "all" ? "para todos os sellers (limites próprios são apagados)" : "só para quem criar conta depois"}.`}
      onSubmit={async (reason) => {
        await callRpc("admin_set_max_ticket", { _value: value, _scope: scope, _reason: reason });
        // O total que o servidor devolve conta também quem já tinha limite próprio: a mensagem não cita número.
        toast.success(scope === "all" ? "Limite aplicado a todos os sellers." : `Novo limite salvo. Quem já tinha conta continua com o limite que tinha.`);
        await qc.invalidateQueries({ queryKey: SETTINGS_KEY });
      }}>
      <div>
        <FieldLabel htmlFor={id}>Novo limite</FieldLabel>
        <div className="relative">
          <span aria-hidden className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[14px] text-muted-foreground">R$</span>
          <input id={id} inputMode="numeric" autoComplete="off" className="vp-field tabular-nums" style={{ paddingLeft: 44 }} value={text}
            onChange={(e) => { setText(maskBRL(e.target.value)); setShown(false); }} aria-invalid={shown && !!problem} aria-describedby={`${id}-msg`} />
        </div>
        {shown && problem
          ? <p id={`${id}-msg`} role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">{problem}</p>
          : <FieldHint><span id={`${id}-msg`}>Entre {money(TICKET_MIN)} e {money(TICKET_MAX)}.</span></FieldHint>}
      </div>
      <div>
        <FieldLabel>Para quem vale</FieldLabel>
        <ChoiceGrid<TicketScope> label="Para quem vale" columns={1} value={scope} onChange={setScope}
          options={TICKET_SCOPES.map((s) => ({ value: s.value, label: s.title, description: s.hint(cur.value, cur.individual) }))} />
      </div>
    </ReasonDialog>
  );
}
