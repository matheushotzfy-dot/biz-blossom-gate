import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, CheckCircle2, Database, Plus, RotateCcw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Json, Tables } from "@/integrations/supabase/types";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { ChoiceGrid, DialogBody, DialogError, DialogFoot, DialogHead, FormField, dialogBox } from "@/components/seller-ui/form";
import { useConfirm, useReason } from "@/components/seller-ui/confirm";
import { adminWriteError } from "@/features/admin-finance/adminWrites";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { useAuth } from "@/hooks/useAuth";
import { fmtDateTime } from "@/features/admin-finance/format";
import {
  AdminButton, DataTable, DetailSheet, EmptyState, IdentityCell, InfoList, Notice, Pager, ResultCount, Segmented, SheetSection, StatusBadge, Toolbar,
  count, useLastValue, type Column, type Tone,
} from "@/features/admin-ui";
import { functionErrorMessage } from "@/lib/functionError";
import { friendlyError } from "@/lib/friendlyError";
import { PAGE_SIZE, riskError } from "./antifraudModel";
import "./risk.css";

type Finding = Tables<"security_findings">;
type Recommendation = { priority: number; title: string; action: string; rationale: string };
type Source = "database" | "catalog" | "storage";
type View = "open" | "resolved" | "all";

export const SOURCE_LABEL: Record<string, string> = { database: "Banco de dados", catalog: "Catálogo", storage: "Armazenamento" };
export const RISK_LABEL: Record<string, string> = { critical: "Risco crítico", high: "Risco alto", medium: "Risco médio", low: "Risco baixo" };
export const STATUS_LABEL: Record<string, string> = { pending: "Aguardando análise", analyzing: "Analisando", analyzed: "Analisado", failed: "A análise falhou", resolved: "Resolvido" };
const RISK_TONE: Record<string, Tone> = { critical: "bad", high: "bad", medium: "warn", low: "neutral" };
const STATUS_TONE: Record<string, Tone> = { pending: "warn", analyzing: "info", analyzed: "neutral", failed: "bad", resolved: "good" };
const LIMIT = 100;
/** Análise parada em "analisando" há mais que isso (função interrompida) pode ser pedida de novo. */
export const STUCK_MS = 5 * 60 * 1000;

export function recommendations(value: Json): Recommendation[] {
  if (!Array.isArray(value)) return [];
  return value.filter((i): i is Recommendation => !!i && typeof i === "object" && "title" in i && "action" in i);
}
/** Texto das evidências que o admin escreveu ao registrar (`{ notes }`). */
export function evidenceNotes(value: Json): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const notes = (value as Record<string, unknown>).notes;
  return typeof notes === "string" && notes.trim() ? notes : null;
}
/** "Analisando" de verdade: pedido em andamento nesta tela, ou situação gravada há menos de 5 minutos. */
export function isAnalyzing(f: Pick<Finding, "status" | "updated_at">, busy: boolean, now = Date.now()): boolean {
  if (busy) return true;
  if (f.status !== "analyzing") return false;
  const at = new Date(f.updated_at).getTime();
  return !Number.isFinite(at) || now - at < STUCK_MS;
}
const analyzeLabel = (f: Finding) => (f.status === "failed" || f.status === "analyzing" ? "Analisar de novo" : f.ai_summary ? "Reanalisar" : "Analisar com IA");

/** Achados de segurança: falhas da plataforma que o admin registra; a IA classifica o risco e sugere o que fazer primeiro. */
export function SecurityFindingsPanel() {
  const qc = useQueryClient();
  const { ask, dialog: confirmDialog } = useConfirm();
  const { ask: askReason, dialog: reasonDialog } = useReason();
  const sensitive = useSensitiveConfirm();
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [view, setView] = useState<View>("open");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ["admin-security-findings"],
    queryFn: async () => {
      const { data, error } = await supabase.from("security_findings").select("*").order("created_at", { ascending: false }).limit(LIMIT);
      if (error) throw error;
      return data ?? [];
    },
  });
  const all = useMemo(() => q.data ?? [], [q.data]);
  const counts = useMemo(() => ({ open: all.filter((f) => f.status !== "resolved").length, resolved: all.filter((f) => f.status === "resolved").length, all: all.length }), [all]);
  const shown = useMemo(() => all.filter((f) => (view === "all" ? true : view === "resolved" ? f.status === "resolved" : f.status !== "resolved")), [all, view]);
  const pageRows = shown.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  useEffect(() => { const last = Math.max(1, Math.ceil(shown.length / PAGE_SIZE)); if (page > last) setPage(last); }, [shown.length, page]);
  const open = openId ? all.find((f) => f.id === openId) ?? null : null;
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin-security-findings"] });

  // um conjunto de ids: começar a análise de outro achado não libera o botão de quem ainda está rodando
  const analyze = async (id: string) => {
    if (busy.has(id)) return;
    setBusy((s) => new Set(s).add(id));
    try {
      const { data, error } = await supabase.functions.invoke("analyze-security-finding", { body: { findingId: id } });
      if (error || !data?.success) toast.error("A análise não foi concluída.", { description: await functionErrorMessage(error, data, "Tente de novo em instantes.") });
      else toast.success("Risco classificado e recomendações priorizadas.");
    } finally {
      setBusy((s) => { const n = new Set(s); n.delete(id); return n; });
      await refresh();
    }
  };

  const resolve = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("security_findings").update({ status: "resolved", resolved_at: new Date().toISOString() }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Achado marcado como resolvido."); void refresh(); },
    onError: (e) => toast.error("Não foi possível resolver o achado.", { description: friendlyError(e, "Tente de novo em instantes.") }),
  });
  const onResolve = async (f: Finding) => {
    if (await ask({ title: "Marcar como resolvido?", description: `"${f.title}" sai da lista de pendentes. Confirme só se a correção já está no ar.`, confirmLabel: "Marcar como resolvido", tone: "default" })) resolve.mutate(f.id);
  };

  /**
   * Reabrir: `admin_reopen_security_finding` (motivo ≥ 5, auditoria `security_finding_reopen`). Desde `20261223020000`
   * um update direto não tira mais o achado de "resolvido" (o gatilho segura), então só a função reabre.
   */
  const reopen = useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const { error } = await supabase.rpc("admin_reopen_security_finding" as never, { _id: id, _reason: reason } as never);
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Achado reaberto. Ele volta para Pendentes."); void refresh(); },
    onError: (e) => { toast.error("Não foi possível reabrir o achado.", { description: adminWriteError(e, "Tente de novo em instantes.") }); void refresh(); },
  });
  const onReopen = async (f: Finding) => {
    const reason = await askReason({
      title: "Reabrir este achado?", description: `"${f.title}" volta para Pendentes, com a análise que já tem.`,
      label: "Por que reabrir (fica na auditoria)", minLength: 5, maxLength: 1000, confirmLabel: "Continuar", tone: "default",
      placeholder: "Ex.: a correção voltou a falhar depois da publicação",
    });
    if (!reason) return;
    sensitive.confirm(`Reabrir o achado "${f.title}".`, async () => { await reopen.mutateAsync({ id: f.id, reason }).catch(() => undefined); });
  };

  const columns: Column<Finding>[] = [
    { key: "title", header: "Achado", cell: (f) => <IdentityCell primary={<span className="rk-wrap">{f.title}</span>} secondary={SOURCE_LABEL[f.source] ?? "Outro"} /> },
    { key: "risk", header: "Risco", cell: (f) => (f.risk_level ? <StatusBadge tone={RISK_TONE[f.risk_level] ?? "neutral"}>{RISK_LABEL[f.risk_level] ?? f.risk_level}</StatusBadge> : <span className="rk-sub">Sem classificação</span>) },
    {
      key: "status", header: "Situação", card: "hide",
      cell: (f) => { const a = isAnalyzing(f, busy.has(f.id)); return <StatusBadge tone={a ? "info" : STATUS_TONE[f.status] ?? "neutral"} pulse={a}>{a ? "Analisando" : f.status === "analyzing" ? "Análise parou" : STATUS_LABEL[f.status] ?? f.status}</StatusBadge>; },
    },
    { key: "when", header: "Registrado em", align: "end", tabular: true, soft: true, card: "aside", cell: (f) => fmtDateTime(f.created_at) },
  ];

  return (
    <>
      <Toolbar end={<>
        {q.data && <ResultCount>{count(shown.length)} {shown.length === 1 ? "achado" : "achados"}</ResultCount>}
        <AdminButton icon={Plus} onClick={() => setCreating(true)}>Registrar achado</AdminButton>
      </>}>
        <Segmented<View> label="Situação dos achados" value={view} onChange={(v) => { setView(v); setPage(1); }} options={[
          { value: "open", label: "Pendentes", count: q.data ? count(counts.open) : null },
          { value: "resolved", label: "Resolvidos", count: q.data ? count(counts.resolved) : null },
          { value: "all", label: "Todos", count: q.data ? count(counts.all) : null },
        ]} />
      </Toolbar>
      {all.length >= LIMIT && <Notice tone="info">Mostrando os {LIMIT} achados mais recentes.</Notice>}

      <DataTable<Finding>
        caption="Achados de segurança"
        columns={columns}
        rows={pageRows}
        rowKey={(f) => f.id}
        onRowClick={(f) => setOpenId(f.id)}
        rowLabel={(f) => `Abrir o achado ${f.title}`}
        rowTone={(f) => (f.status !== "resolved" && (f.risk_level === "critical" || f.risk_level === "high") ? "bad" : undefined)}
        cardMeta={(f) => <StatusBadge tone={STATUS_TONE[f.status] ?? "neutral"}>{STATUS_LABEL[f.status] ?? f.status}</StatusBadge>}
        loading={q.isPending}
        error={q.isError ? { title: "Não foi possível carregar os achados.", text: riskError(q.error), onRetry: () => void q.refetch() } : null}
        empty={all.length === 0
          ? <EmptyState icon={ShieldCheck} title="Nenhum achado registrado" text="Quando você encontrar uma falha, registre aqui para a IA classificar e priorizar." action={{ label: "Registrar achado", onClick: () => setCreating(true) }} />
          : <EmptyState icon={ShieldCheck} title={view === "open" ? "Nenhum achado pendente" : "Nenhum achado resolvido"} text="Troque a situação acima para ver os outros." />}
        footer={<Pager page={page} pageSize={PAGE_SIZE} total={shown.length} onPage={setPage} />}
      />

      <FindingSheet finding={open} onClose={() => setOpenId(null)} busy={!!open && busy.has(open.id)} resolving={resolve.isPending} reopening={reopen.isPending}
        onAnalyze={(f) => void analyze(f.id)} onResolve={(f) => void onResolve(f)} onReopen={(f) => void onReopen(f)} />
      <NewFindingDialog open={creating} onClose={() => setCreating(false)} onCreated={(id) => { void refresh(); setOpenId(id); void analyze(id); }} />
      {confirmDialog}{reasonDialog}{sensitive.dialog}
    </>
  );
}

function FindingSheet({ finding, onClose, busy, resolving, reopening, onAnalyze, onResolve, onReopen }: {
  finding: Finding | null; onClose: () => void; busy: boolean; resolving: boolean; reopening: boolean;
  onAnalyze: (f: Finding) => void; onResolve: (f: Finding) => void; onReopen: (f: Finding) => void;
}) {
  const f = useLastValue(finding);
  if (!f) return null;
  const recs = recommendations(f.ai_recommendations);
  const notes = evidenceNotes(f.evidence);
  const analyzing = isAnalyzing(f, busy);
  const done = f.status === "resolved";
  return (
    <DetailSheet open={!!finding} onClose={onClose} wide title={f.title} subtitle={`${SOURCE_LABEL[f.source] ?? "Outro"}, registrado em ${fmtDateTime(f.created_at)}`}
      badge={done ? { tone: "good", label: "Resolvido" } : f.risk_level ? { tone: RISK_TONE[f.risk_level] ?? "neutral", label: RISK_LABEL[f.risk_level] ?? f.risk_level } : null}
      footer={done ? <AdminButton icon={RotateCcw} busy={reopening} onClick={() => onReopen(f)}>Reabrir achado</AdminButton> : <>
        <AdminButton icon={Bot} busy={analyzing} onClick={() => onAnalyze(f)}>{analyzing ? "Analisando" : analyzeLabel(f)}</AdminButton>
        {/* durante a análise a função grava "analisado" ao terminar: resolver agora faria o achado voltar a pendente */}
        <AdminButton variant="primary" icon={CheckCircle2} busy={resolving} disabled={analyzing} title={analyzing ? "Espere a análise terminar" : undefined} onClick={() => onResolve(f)}>Marcar como resolvido</AdminButton>
      </>}>
      {f.error_message && <div className="rk-gap"><Notice tone="bad">{f.error_message}</Notice></div>}
      {f.status === "analyzing" && !analyzing && <div className="rk-gap"><Notice tone="warn">A análise começou há mais de 5 minutos e não terminou. Peça de novo.</Notice></div>}
      <SheetSection title="O que acontece"><p className="rk-text">{f.description}</p></SheetSection>
      {notes && <SheetSection title="Evidências"><p className="rk-text">{notes}</p></SheetSection>}
      <SheetSection title="O que a IA concluiu">
        {f.ai_summary ? <p className="rk-text">{f.ai_summary}</p> : <p className="rk-none">{analyzing ? "A análise está rodando." : "Ainda sem análise."}</p>}
        {f.ai_summary && <p className="rk-meta">A análise orienta, não decide.</p>}
      </SheetSection>
      {recs.length > 0 && (
        <SheetSection title="Recomendações, por prioridade">
          <ol className="rk-list rk-recs">
            {recs.map((r, i) => (
              <li key={`${f.id}-${i}`}>
                <i aria-hidden>{r.priority ?? i + 1}</i>
                <div><b>{r.title}</b><p>{r.action}</p>{r.rationale && <p>{r.rationale}</p>}</div>
              </li>
            ))}
          </ol>
        </SheetSection>
      )}
      <SheetSection title="Situação">
        <InfoList items={[
          { label: "Situação", value: STATUS_LABEL[f.status] ?? f.status },
          { label: "Analisado em", value: f.analyzed_at ? fmtDateTime(f.analyzed_at) : null, hidden: !f.analyzed_at },
          { label: "Resolvido em", value: f.resolved_at ? fmtDateTime(f.resolved_at) : null, hidden: !f.resolved_at },
        ]} />
      </SheetSection>
    </DetailSheet>
  );
}

const SOURCES: { value: Source; label: string }[] = [
  { value: "database", label: "Banco de dados" }, { value: "catalog", label: "Catálogo" }, { value: "storage", label: "Armazenamento" },
];

function NewFindingDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const { user } = useAuth();
  const [source, setSource] = useState<Source>("database");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [evidence, setEvidence] = useState("");
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { if (open) { setSource("database"); setTitle(""); setDescription(""); setEvidence(""); setTouched(false); setServerError(null); } }, [open]);

  const titleError = title.trim().length < 3 ? "Dê um título com pelo menos 3 caracteres." : null;
  const descError = description.trim().length < 10 ? "Descreva o problema com pelo menos 10 caracteres." : null;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setTouched(true); setServerError(null);
    if (titleError || descError) return;
    if (!user) { setServerError("Sua sessão expirou. Entre de novo."); return; }
    setSaving(true);
    const evidenceJson: Json = evidence.trim() ? { notes: evidence.trim().slice(0, 5000) } : {};
    const { data, error } = await supabase.from("security_findings").insert({ created_by: user.id, source, title: title.trim(), description: description.trim(), evidence: evidenceJson }).select("id").single();
    setSaving(false);
    if (error || !data) { setServerError(friendlyError(error, "Não foi possível registrar o achado.")); return; }
    toast.success("Achado registrado. Analisando…");
    onClose();
    onCreated(data.id);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !saving) onClose(); }}>
      <DialogContent className={dialogBox("lg")}>
        <DialogHead icon={<Database className="h-5 w-5" />} title="Registrar achado de segurança" subtitle="Ao salvar, a IA classifica o risco e sugere os primeiros passos." />
        <form noValidate className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
          <DialogBody>
            <div className="space-y-5">
              <ChoiceGrid<Source> label="Onde está o problema" columns={3} value={source} onChange={setSource} options={SOURCES} />
              <FormField id="sf-title" label="Título" error={touched ? titleError : null}>
                <input id="sf-title" className="vp-field" maxLength={160} value={title} placeholder="Ex.: leitura pública excessiva no catálogo" onChange={(e) => setTitle(e.target.value)} aria-invalid={touched && titleError ? true : undefined} aria-describedby="sf-title-msg" />
              </FormField>
              <FormField id="sf-desc" label="O que acontece" hint="Comportamento, impacto e caminho afetado." error={touched ? descError : null}>
                <textarea id="sf-desc" className="vp-field resize-none" rows={4} maxLength={5000} value={description} onChange={(e) => setDescription(e.target.value)} aria-invalid={touched && descError ? true : undefined} aria-describedby="sf-desc-msg" />
              </FormField>
              <FormField id="sf-evid" label="Evidências (opcional)" hint="Política, tabela, bucket, consulta ou passos para reproduzir. Não cole senhas nem chaves.">
                <textarea id="sf-evid" className="vp-field resize-none" rows={3} maxLength={5000} value={evidence} onChange={(e) => setEvidence(e.target.value)} aria-describedby="sf-evid-msg" />
              </FormField>
            </div>
          </DialogBody>
          {serverError && <DialogError>{serverError}</DialogError>}
          <DialogFoot>
            <button type="button" className="vp-ghost !h-12 justify-center" disabled={saving} onClick={onClose}>Cancelar</button>
            <button type="submit" className="vp-cta !h-12 justify-center sm:min-w-[170px]" disabled={saving}>{saving ? "Registrando…" : "Registrar e analisar"}</button>
          </DialogFoot>
        </form>
      </DialogContent>
    </Dialog>
  );
}
