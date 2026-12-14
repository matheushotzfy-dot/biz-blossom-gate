import { useEffect, useMemo, useState } from "react";
import { ArrowRightLeft, CheckCircle2, Clock, RefreshCw, UserMinus, UserPlus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { friendlyError } from "@/lib/friendlyError";
import { useReason } from "@/components/seller-ui/confirm";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import type { SellerHit } from "@/features/admin-referrals/referralsModel";
import { SellerPicker } from "@/features/admin-settings/SellerPicker";
import { PremiumPanel } from "@/pages/admin/tabs/AdminPremium";

interface AccountOption { user_id: string; email: string | null; full_name: string | null }
interface AssignmentRow { id: string; manager_user_id: string; seller_user_id: string; started_at: string; ended_at: string | null; end_reason: string | null }

const since = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Sao_Paulo" });

/**
 * Carteiras dos gerentes: pôr um seller na carteira, passar de um gerente para outro, tirar, e escolher quem recebe
 * os sellers novos. Cada seller fica com um gerente por vez.
 *
 * As três mudanças pedem a senha de novo: o servidor só aceita com a senha confirmada nos últimos 10 minutos
 * (`assert_recent_auth`). Antes a tela chamava direto e, passado esse tempo do login, vincular e tirar seller
 * falhavam com "reautenticação necessária" sem ter onde confirmar a senha.
 */
export function StaffAssignment({ staff, sellers }: { staff: AccountOption[]; sellers: AccountOption[] }) {
  const { ask: askReason, dialog: reasonDialog } = useReason();
  const sensitive = useSensitiveConfirm("Confirme sua senha");
  const [member, setMember] = useState("");
  const [seller, setSeller] = useState<SellerHit | null>(null);
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [rows, setRows] = useState<AssignmentRow[]>([]);
  const [defaultManager, setDefaultManager] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const [{ data: assignments, error }, { data: settings }] = await Promise.all([
      supabase.from("manager_seller_assignments").select("id,manager_user_id,seller_user_id,started_at,ended_at,end_reason").order("started_at", { ascending: false }).limit(300),
      supabase.from("manager_settings" as never).select("manager_user_id,auto_assign_new_sellers"),
    ]);
    if (error) { toast.error("Não foi possível carregar os vínculos"); return; }
    setRows((assignments ?? []) as AssignmentRow[]);
    const defaults = (settings ?? []) as unknown as { manager_user_id: string; auto_assign_new_sellers: boolean }[];
    setDefaultManager(defaults.find(item => item.auto_assign_new_sellers)?.manager_user_id ?? "");
  };

  useEffect(() => { void load(); }, []);

  const activeBySeller = useMemo(() => new Map(rows.filter(row => !row.ended_at).map(row => [row.seller_user_id, row])), [rows]);
  const label = (id: string, options: AccountOption[]) => { const hit = options.find(item => item.user_id === id); return hit?.full_name || hit?.email || "Conta sem perfil"; };

  const current = seller ? activeBySeller.get(seller.user_id) : undefined;
  const moving = !!current && current.manager_user_id !== member;
  const problem = !member ? "Escolha o gerente." : !seller ? "Escolha o seller." : current && !moving ? "Esse seller já está na carteira desse gerente." : reason.trim().length < 5 ? "Escreva o motivo (pelo menos 5 letras)." : null;

  const transfer = () => {
    setTouched(true);
    if (problem || busy || !seller) return;
    const to = label(member, staff), who = seller.name, from = current ? label(current.manager_user_id, staff) : "";
    sensitive.confirm(moving ? `Passar ${who} da carteira de ${from} para a de ${to}.` : `Pôr ${who} na carteira de ${to}.`, async () => {
      setBusy(true);
      const { error } = await supabase.rpc("transfer_seller_manager" as never, { _seller: seller.user_id, _new_manager: member, _reason: reason.trim() } as never);
      setBusy(false);
      if (error) { toast.error(friendlyError(error)); return; }
      toast.success(moving ? `${who} agora está na carteira de ${to}. ${from} fica só com a comissão que já ganhou.` : `${who} entrou na carteira de ${to}.`);
      setReason(""); setSeller(null); setTouched(false);
      await load();
    });
  };

  const remove = async (row: AssignmentRow) => {
    const who = label(row.seller_user_id, sellers), from = label(row.manager_user_id, staff);
    const removalReason = await askReason({
      title: `Tirar ${who} da carteira?`,
      description: `${from} deixa de ver este seller e de ganhar comissão nas próximas vendas dele. A comissão que já ganhou continua registrada.`,
      label: "Motivo",
      minLength: 5,
      confirmLabel: "Tirar da carteira",
      tone: "danger",
    });
    if (!removalReason) return;
    sensitive.confirm(`Tirar ${who} da carteira de ${from}.`, async () => {
      const { error } = await supabase.rpc("remove_seller_manager" as never, { _seller: row.seller_user_id, _reason: removalReason } as never);
      if (error) { toast.error(friendlyError(error)); return; }
      toast.success(`${who} saiu da carteira de ${from}.`);
      await load();
    });
  };

  const setDefault = (managerId: string, enabled: boolean) => {
    const who = label(managerId, staff);
    sensitive.confirm(enabled ? `${who} passa a receber os sellers novos que forem aprovados sem gerente escolhido.` : `${who} deixa de receber os sellers novos.`, async () => {
      const { error } = await supabase.rpc("set_default_manager" as never, { _manager: managerId, _enabled: enabled } as never);
      if (error) { toast.error(friendlyError(error)); return; }
      toast.success(enabled ? `${who} recebe os sellers novos a partir de agora.` : `${who} não recebe mais os sellers novos.`);
      await load();
    });
  };

  if (!staff.length) return null;
  return (
    <PremiumPanel
      title="Carteiras"
      description="Cada seller fica com um gerente por vez. Passar para outro gerente encerra o vínculo antigo; a comissão que o gerente anterior já ganhou continua dele."
      action={<Button variant="outline" size="sm" className="gap-1.5" onClick={() => void load()}><RefreshCw className="h-3.5 w-3.5" /> Atualizar</Button>}
    >
    <div className="space-y-6">
      <form noValidate onSubmit={(e) => { e.preventDefault(); transfer(); }} aria-label="Pôr seller numa carteira" className="rounded-xl border border-border bg-muted/20 p-4 sm:p-5">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[repeat(2,minmax(0,1fr))]">
          <div>
            <Label className="mb-1.5 block text-[13px] font-medium text-muted-foreground">Gerente</Label>
            <Select value={member} onValueChange={setMember}>
              <SelectTrigger aria-label="Gerente que recebe o seller" className="h-11"><SelectValue placeholder="Escolher o gerente" /></SelectTrigger>
              <SelectContent>{staff.map(item => <SelectItem key={item.user_id} value={item.user_id}>{label(item.user_id, staff)}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <SellerPicker id="assignment-seller" value={seller} onChange={setSeller} error={touched && !seller ? "Escolha o seller." : null} />
        </div>
        {seller && current && (
          <p className="mt-3 text-[13px] text-muted-foreground">
            Hoje {seller.name} está na carteira de <span className="font-semibold text-foreground">{label(current.manager_user_id, staff)}</span>, desde {since(current.started_at)}.
          </p>
        )}
        <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
          <div>
            <Label htmlFor="assignment-reason" className="mb-1.5 block text-[13px] font-medium text-muted-foreground">Motivo (fica no histórico)</Label>
            <Input id="assignment-reason" className="h-11" value={reason} onChange={event => setReason(event.target.value)} maxLength={1000} placeholder="Ex.: seller indicado por este gerente" />
          </div>
          <Button type="submit" disabled={busy} className="h-11 gap-2 px-5">
            {moving ? <ArrowRightLeft className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />}{busy ? "Salvando…" : moving ? "Passar para este gerente" : "Pôr na carteira"}
          </Button>
        </div>
        {touched && problem && <p role="alert" className="mt-3 text-[13px] font-medium text-destructive">{problem}</p>}
      </form>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[repeat(2,minmax(0,1fr))]">
        {staff.map(manager => {
          const active = rows.filter(row => row.manager_user_id === manager.user_id && !row.ended_at);
          const isDefault = defaultManager === manager.user_id;
          const who = label(manager.user_id, staff);
          return <article key={manager.user_id} aria-label={`Carteira de ${who}`} className="rounded-xl border border-border bg-card p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-[15px] font-semibold text-foreground">{who}</p>
                <p className="text-[13px] text-muted-foreground">{active.length === 0 ? "Nenhum seller na carteira" : active.length === 1 ? "1 seller na carteira" : `${active.length} sellers na carteira`}</p>
              </div>
              <label className="flex items-center gap-2.5 text-[13px] text-muted-foreground">
                <Switch checked={isDefault} onCheckedChange={checked => setDefault(manager.user_id, checked)} aria-label={`${who} recebe os sellers novos`} />Recebe os sellers novos
              </label>
            </div>
            {isDefault && <p className="mt-2.5 flex items-center gap-1.5 text-[12.5px] font-medium text-success"><CheckCircle2 className="h-3.5 w-3.5" />Seller aprovado sem gerente escolhido entra nesta carteira.</p>}
            {active.length > 0 && (
              <ul className="mt-3 divide-y divide-border border-t border-border">
                {active.map(row => (
                  <li key={row.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-[14px] font-medium text-foreground">{label(row.seller_user_id, sellers)}</p>
                      <p className="flex items-center gap-1.5 text-[12px] text-muted-foreground"><Clock className="h-3 w-3" />Desde {since(row.started_at)}</p>
                    </div>
                    <Button type="button" variant="ghost" size="sm" className="h-8 shrink-0 gap-1.5 text-[12.5px] text-muted-foreground hover:text-destructive" onClick={() => void remove(row)}>
                      <UserMinus className="h-3.5 w-3.5" />Tirar da carteira
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </article>;
        })}
      </div>
      {reasonDialog}
      {sensitive.dialog}
    </div>
    </PremiumPanel>
  );
}
