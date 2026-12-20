import "./staffAdmin.css";
import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft, Briefcase, UserPlus, Users } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { DialogBody, DialogError, DialogFoot, DialogHead, dialogBox } from "@/components/seller-ui/form";
import { useReason } from "@/components/seller-ui/confirm";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { usePeople } from "@/features/admin-finance/usePeople";
import type { SellerHit } from "@/features/admin-referrals/referralsModel";
import { SellerPicker } from "@/features/admin-settings/SellerPicker";
import {
  AdminButton, DataTable, EmptyState, ErrorState, FilterSelect, IdentityCell, Notice, ResultCount, SearchInput, SkeletonRows, Toolbar, count, type Column,
} from "@/features/admin-ui";
import { day, matchesSearch, staffServerError, type StaffMember } from "./staffModel";
import { fetchAllPages, staffTeamKey } from "./useStaffTeam";

export interface Assignment { id: string; manager_user_id: string; seller_user_id: string; started_at: string }
export const assignmentsKey = ["staff-assignments"] as const;

/**
 * Vínculos ATIVOS (sem corte: antes vinham os 300 mais recentes, ativos e encerrados juntos, e o gerente antigo
 * perdia sellers da lista) e quem recebe os sellers novos. Falha de leitura é erro, nunca "carteira vazia".
 */
export function useAssignments(enabled = true) {
  return useQuery({
    queryKey: assignmentsKey,
    enabled,
    staleTime: 30_000,
    queryFn: async () => {
      const [rows, settings] = await Promise.all([
        fetchAllPages((f, t) => supabase.from("manager_seller_assignments").select("id,manager_user_id,seller_user_id,started_at").is("ended_at", null).order("started_at", { ascending: false }).range(f, t)),
        supabase.from("manager_settings" as never).select("manager_user_id,auto_assign_new_sellers"),
      ]);
      if (settings.error) throw settings.error;
      const defaults = (settings.data ?? []) as unknown as { manager_user_id: string; auto_assign_new_sellers: boolean }[];
      return { rows: rows as Assignment[], defaultManager: defaults.find((d) => d.auto_assign_new_sellers)?.manager_user_id ?? "" };
    },
  });
}

function useRefreshPortfolio() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: assignmentsKey });
    void qc.invalidateQueries({ queryKey: staffTeamKey("manager") });
  };
}

/**
 * Tirar da carteira e escolher quem recebe os sellers novos. As duas pedem a senha de novo: o servidor só aceita
 * com a senha confirmada nos últimos 10 minutos (`assert_recent_auth`).
 */
export function usePortfolioActions(managerName: (id: string) => string, sellerName: (id: string) => string) {
  const { ask: askReason, dialog: reasonDialog } = useReason();
  const sensitive = useSensitiveConfirm("Confirme sua senha");
  const refresh = useRefreshPortfolio();
  const running = useRef(false);
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, job: () => Promise<void>) => {
    if (running.current) return;
    running.current = true; setBusy(key);
    try { await job(); } finally { running.current = false; setBusy(null); }
  };

  const remove = async (row: Assignment) => {
    if (running.current) return;
    const who = sellerName(row.seller_user_id), from = managerName(row.manager_user_id);
    const reason = await askReason({
      title: `Tirar ${who} da carteira?`,
      description: `${from} deixa de ver este seller e de ganhar comissão nas próximas vendas dele. A comissão que já ganhou continua registrada.`,
      label: "Motivo", minLength: 5, maxLength: 1000, confirmLabel: "Tirar da carteira", tone: "danger",
    });
    if (!reason) return;
    sensitive.confirm(`Tirar ${who} da carteira de ${from}.`, () => run(`rm:${row.id}`, async () => {
      const { error } = await supabase.rpc("remove_seller_manager" as never, { _seller: row.seller_user_id, _reason: reason } as never);
      if (error) { toast.error(staffServerError(error)); return; }
      toast.success(`${who} saiu da carteira de ${from}.`);
      refresh();
    }));
  };

  const setDefault = (managerId: string, enabled: boolean) => {
    if (running.current) return;
    const who = managerName(managerId);
    sensitive.confirm(enabled ? `${who} passa a receber os sellers novos que forem aprovados sem gerente escolhido.` : `${who} deixa de receber os sellers novos.`, () => run(`def:${managerId}`, async () => {
      const { error } = await supabase.rpc("set_default_manager" as never, { _manager: managerId, _enabled: enabled } as never);
      if (error) { toast.error(staffServerError(error)); return; }
      toast.success(enabled ? `${who} recebe os sellers novos a partir de agora.` : `${who} não recebe mais os sellers novos.`);
      refresh();
    }));
  };

  return { remove, setDefault, busy, dialogs: <>{reasonDialog}{sensitive.dialog}</> };
}

/**
 * "Pôr seller na carteira": gerente, seller (busca no servidor) e motivo. Se o seller já está com outro gerente,
 * vira "Passar para este gerente" (o vínculo antigo é encerrado e a comissão já ganha fica com o anterior).
 */
export function AssignSellerDialog({ open, onClose, managers, assignments, initialManager }: {
  open: boolean; onClose: () => void; managers: StaffMember[]; assignments: Assignment[]; initialManager?: string;
}) {
  const sensitive = useSensitiveConfirm("Confirme sua senha");
  const refresh = useRefreshPortfolio();
  const [member, setMember] = useState(initialManager ?? "");
  const [seller, setSeller] = useState<SellerHit | null>(null);
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) { setMember(initialManager ?? ""); setSeller(null); setReason(""); setTouched(false); setError(null); }
  }

  const nameOf = (id: string) => managers.find((m) => m.user_id === id)?.name ?? "Conta sem perfil";
  const current = seller ? assignments.find((a) => a.seller_user_id === seller.user_id) : undefined;
  const moving = !!current && current.manager_user_id !== member;
  const errs = {
    member: !member ? "Escolha o gerente." : null,
    seller: !seller ? "Escolha o seller." : current && !moving ? "Esse seller já está na carteira desse gerente." : null,
    reason: reason.trim().length < 5 ? "Escreva o motivo (pelo menos 5 letras)." : null,
  };
  const show = (k: keyof typeof errs) => (touched ? errs[k] : null);
  const active = managers.filter((m) => !m.frozen);

  const submit = () => {
    setTouched(true);
    if (busy || errs.member || errs.seller || errs.reason || !seller) return;
    const to = nameOf(member), who = seller.name, from = current ? nameOf(current.manager_user_id) : "";
    sensitive.confirm(moving ? `Passar ${who} da carteira de ${from} para a de ${to}.` : `Pôr ${who} na carteira de ${to}.`, async () => {
      setBusy(true); setError(null);
      const { error: e } = await supabase.rpc("transfer_seller_manager" as never, { _seller: seller.user_id, _new_manager: member, _reason: reason.trim() } as never);
      setBusy(false);
      if (e) { setError(staffServerError(e)); return; }
      toast.success(moving ? `${who} agora está na carteira de ${to}. ${from} fica só com a comissão que já ganhou.` : `${who} entrou na carteira de ${to}.`);
      refresh();
      onClose();
    });
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(v) => { if (!v && !busy) onClose(); }}>
        <DialogContent className={dialogBox("md")}>
          <DialogHead icon={moving ? <ArrowRightLeft className="h-5 w-5" /> : <UserPlus className="h-5 w-5" />} title={moving ? "Passar para outro gerente" : "Pôr seller na carteira"}
            subtitle="Cada seller fica com um gerente por vez." />
          <form noValidate className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); submit(); }} aria-label="Pôr seller numa carteira">
            <DialogBody>
              <div className="ae-stack">
                <div className="ae-field">
                  <span className="ae-label">Gerente</span>
                  <Select value={member} onValueChange={setMember}>
                    <SelectTrigger aria-label="Gerente que recebe o seller" className="au-select" style={{ width: "100%" }} aria-invalid={!!show("member") || undefined}>
                      <SelectValue placeholder="Escolher o gerente" />
                    </SelectTrigger>
                    <SelectContent collisionPadding={16}>
                      {active.map((m) => <SelectItem key={m.user_id} value={m.user_id}>{m.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {show("member") && <p className="ae-error" role="alert">{show("member")}</p>}
                </div>
                <div>
                  <SellerPicker id="assignment-seller" value={seller} onChange={setSeller} error={show("seller")} />
                  {seller && current && (
                    <p className="ae-hint" style={{ marginTop: 8 }}>Hoje {seller.name} está na carteira de <b>{nameOf(current.manager_user_id)}</b>, desde {day(current.started_at)}.</p>
                  )}
                </div>
                <div className="ae-field">
                  <label htmlFor="assignment-reason">Motivo (fica no histórico)</label>
                  <textarea id="assignment-reason" className="au-input" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)}
                    placeholder="Ex.: seller indicado por este gerente" aria-invalid={!!show("reason") || undefined} />
                  {show("reason") && <p className="ae-error" role="alert">{show("reason")}</p>}
                </div>
              </div>
            </DialogBody>
            {error && <DialogError>{error}</DialogError>}
            <DialogFoot>
              <AdminButton disabled={busy} onClick={onClose}>Cancelar</AdminButton>
              <AdminButton type="submit" variant="primary" busy={busy}>{moving ? "Passar para este gerente" : "Pôr na carteira"}</AdminButton>
            </DialogFoot>
          </form>
        </DialogContent>
      </Dialog>
      {sensitive.dialog}
    </>
  );
}

/** Visão "Carteiras" da tela Gerentes: todos os vínculos ativos, com filtro por gerente e busca. */
export function PortfolioView({ managers, profiles }: { managers: StaffMember[]; profiles: Tables<"profiles">[] }) {
  const q = useAssignments();
  const rows = useMemo(() => q.data?.rows ?? [], [q.data]);
  const { nameOf: sellerName, emailOf, lookupFailed, retry } = usePeople(profiles, useMemo(() => rows.map((r) => r.seller_user_id), [rows]));
  const managerName = (id: string) => managers.find((m) => m.user_id === id)?.name ?? "Conta sem perfil";
  const actions = usePortfolioActions(managerName, (id) => sellerName(id));
  const [search, setSearch] = useState("");
  const [manager, setManager] = useState("all");

  const filtered = rows.filter((r) => (manager === "all" || r.manager_user_id === manager) && matchesSearch(search, sellerName(r.seller_user_id), emailOf(r.seller_user_id), managerName(r.manager_user_id)));
  const defaultManager = q.data?.defaultManager ?? "";
  const managerOptions = [{ value: "all", label: "Todos os gerentes" }, ...managers.map((m) => ({ value: m.user_id, label: m.name }))];

  const columns: Column<Assignment>[] = [
    { key: "seller", header: "Seller", cell: (r) => <IdentityCell primary={sellerName(r.seller_user_id)} secondary={emailOf(r.seller_user_id) || undefined} /> },
    { key: "manager", header: "Gerente", cell: (r) => managerName(r.manager_user_id) },
    { key: "since", header: "Na carteira desde", tabular: true, soft: true, cell: (r) => day(r.started_at) },
    { key: "act", header: "", align: "end", cell: (r) => <AdminButton size="sm" variant="quiet" busy={actions.busy === `rm:${r.id}`} disabled={!!actions.busy} onClick={() => void actions.remove(r)}>Tirar da carteira</AdminButton> },
  ];

  return (
    <>
      {q.data && (defaultManager
        ? <Notice tone="info">Sellers aprovados sem gerente escolhido entram na carteira de {managerName(defaultManager)}. Para trocar, abra a ficha do gerente.</Notice>
        : <Notice tone="info">Nenhum gerente recebe os sellers novos: quem for aprovado sem gerente escolhido fica fora de carteira.</Notice>)}
      {lookupFailed && <Notice tone="warn" action={{ label: "Tentar de novo", onClick: retry }}>Alguns nomes de seller não carregaram.</Notice>}
      <Toolbar end={q.data && <ResultCount>{count(filtered.length)} {filtered.length === 1 ? "seller" : "sellers"}</ResultCount>}>
        <SearchInput label="Buscar na carteira" placeholder="Seller, e-mail ou gerente" value={search} onChange={setSearch} />
        <FilterSelect label="Filtrar por gerente" value={manager} onChange={setManager} options={managerOptions} />
      </Toolbar>
      <DataTable<Assignment>
        caption="Sellers nas carteiras"
        columns={columns}
        rows={filtered}
        rowKey={(r) => r.id}
        loading={q.isPending}
        error={q.isError ? { title: "Não foi possível carregar as carteiras.", text: staffServerError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch(), retrying: q.isFetching } : null}
        empty={<EmptyState icon={Briefcase} title={rows.length ? "Nenhum seller com esses filtros" : "Nenhum seller em carteira"} text={rows.length ? "Limpe a busca ou troque o gerente." : "Use \"Pôr seller na carteira\" para começar."} />}
      />
      {actions.dialogs}
    </>
  );
}

/** Carteira de um gerente, dentro da ficha dele. */
export function ManagerPortfolio({ manager, managers, profiles, onAdd }: { manager: StaffMember; managers: StaffMember[]; profiles: Tables<"profiles">[]; onAdd: () => void }) {
  const q = useAssignments();
  const mine = useMemo(() => (q.data?.rows ?? []).filter((r) => r.manager_user_id === manager.user_id), [q.data, manager.user_id]);
  const { nameOf: sellerName, emailOf } = usePeople(profiles, useMemo(() => mine.map((r) => r.seller_user_id), [mine]));
  const managerName = (id: string) => managers.find((m) => m.user_id === id)?.name ?? "Conta sem perfil";
  const actions = usePortfolioActions(managerName, (id) => sellerName(id));
  const [search, setSearch] = useState("");

  if (q.isPending) return <SkeletonRows rows={3} label="Carregando a carteira" />;
  if (q.isError) return <ErrorState title="Não foi possível carregar a carteira." text={staffServerError(q.error, "Tente de novo em instantes.")} onRetry={() => void q.refetch()} retrying={q.isFetching} />;
  const isDefault = q.data.defaultManager === manager.user_id;
  const shown = mine.filter((r) => matchesSearch(search, sellerName(r.seller_user_id), emailOf(r.seller_user_id)));

  return (
    <div className="ae-stack">
      <label className="ae-toggle">
        <span>Recebe os sellers novos<small>Seller aprovado sem gerente escolhido entra nesta carteira. Um gerente por vez.</small></span>
        <Switch checked={isDefault} disabled={!!actions.busy || manager.frozen} onCheckedChange={(v) => actions.setDefault(manager.user_id, v)} aria-label={`${manager.name} recebe os sellers novos`} />
      </label>
      <div className="ae-row">
        {mine.length > 6 && <SearchInput label="Buscar na carteira" placeholder="Seller ou e-mail" value={search} onChange={setSearch} />}
        <AdminButton icon={UserPlus} size="sm" disabled={manager.frozen} onClick={onAdd}>Pôr seller na carteira</AdminButton>
      </div>
      {mine.length === 0 ? (
        <EmptyState icon={Users} title="Nenhum seller na carteira" text="O gerente só vê e ganha comissão dos sellers da carteira dele." />
      ) : (
        <ul className="ae-list" aria-label={`Carteira de ${manager.name}`}>
          {shown.map((r) => (
            <li key={r.id}>
              <div className="ae-list-main"><b>{sellerName(r.seller_user_id)}</b><span>Desde {day(r.started_at)}</span></div>
              <div className="ae-list-side">
                <AdminButton size="sm" variant="quiet" busy={actions.busy === `rm:${r.id}`} disabled={!!actions.busy} onClick={() => void actions.remove(r)} aria-label={`Tirar ${sellerName(r.seller_user_id)} da carteira`}>Tirar</AdminButton>
              </div>
            </li>
          ))}
        </ul>
      )}
      {actions.dialogs}
    </div>
  );
}
