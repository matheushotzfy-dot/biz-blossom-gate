import { useQuery } from "@tanstack/react-query";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { AdminButton, DetailSheet, InfoList, Notice, SheetSection, useLastValue } from "@/features/admin-ui";
import { fmtDateTime } from "@/features/admin-finance/format";
import { accountLabel } from "@/features/admin-referrals/referralsModel";
import { SheetFailed, SheetLoading } from "@/features/admin-sistema/parts";
import { ERROR_DETAIL_KEY, callRpc, useSetResolved } from "./errorsApi";
import { agoLabel, areaInfo, dayLabel, deviceLabel, errorBadge, firstFrame, kindLabel, parseErrorDetail, reportText, timesLabel, type ErrDetail, type ErrItem } from "./errorsModel";

/** Um erro por inteiro, na ficha lateral: o que aconteceu, onde, quantas vezes, quem viu e a pilha para quem for consertar. */
export function ErrorSheet({ id, seed, onClose }: { id: string | null; seed: ErrItem | null; onClose: () => void }) {
  const cur = useLastValue(id ? { id, seed } : null);
  if (!cur) return null;
  return <Body key={cur.id} open={!!id} id={cur.id} seed={cur.seed} onClose={onClose} />;
}

function Body({ open, id, seed, onClose }: { open: boolean; id: string; seed: ErrItem | null; onClose: () => void }) {
  const set = useSetResolved();
  const q = useQuery({
    queryKey: [...ERROR_DETAIL_KEY, id],
    queryFn: async () => parseErrorDetail(await callRpc("get_admin_error_log_detail", { _id: id })),
  });
  const d = q.data;
  const resolved = d?.resolved ?? seed?.resolved ?? false;
  const context = d ? (typeof d.metadata.context === "string" ? d.metadata.context : null) : seed?.context ?? null;
  const area = d?.area ?? seed?.area ?? "unknown";
  const times = d?.occurrences ?? seed?.occurrences;

  const copy = async () => {
    if (!d) return;
    try { await navigator.clipboard.writeText(reportText(d)); toast.success("Relatório copiado."); }
    catch { toast.error("Não foi possível copiar. Selecione o texto e copie à mão."); }
  };

  return (
    <DetailSheet open={open} onClose={onClose} wide
      title={kindLabel(context, d?.error_type ?? seed?.error_type)}
      subtitle={times ? `${areaInfo(area).label}, ${timesLabel(times)}` : areaInfo(area).label}
      badge={errorBadge(resolved)}
      footer={<>
        <AdminButton icon={Copy} disabled={!d} onClick={() => void copy()}>Copiar relatório</AdminButton>
        <AdminButton variant="primary" busy={set.isPending} disabled={!d} onClick={() => d && set.mutate({ id: d.id, resolved: !d.resolved })}>
          {d?.resolved ? "Reabrir" : "Marcar como resolvido"}
        </AdminButton>
      </>}>
      {q.isPending ? <SheetLoading label="Carregando o erro" />
        : q.isError || !d ? <SheetFailed title="Não foi possível carregar o erro." error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} />
          : <DetailView d={d} />}
    </DetailSheet>
  );
}

function DetailView({ d }: { d: ErrDetail }) {
  const ua = typeof d.metadata.ua === "string" ? d.metadata.ua : null;
  const context = typeof d.metadata.context === "string" ? d.metadata.context : null;
  const frame = firstFrame(d.stack_trace);
  const extra = Object.entries(d.metadata).filter(([k]) => k !== "ua");
  const others = d.occurrences - 1;

  return (
    <>
      {d.resolved ? (
        <div style={{ marginTop: 16 }}>
          <Notice tone="good">Resolvido{d.resolved_by ? ` por ${d.resolved_by}` : ""}{d.resolved_at ? ` em ${fmtDateTime(d.resolved_at)}` : ""}. Se o mesmo erro voltar, ele reabre sozinho e soma mais uma vez.</Notice>
        </div>
      ) : d.occurrences >= 10 ? (
        <div style={{ marginTop: 16 }}><Notice tone="warn">Este erro já aconteceu {timesLabel(d.occurrences)}. Vale olhar antes dos outros.</Notice></div>
      ) : null}

      <SheetSection title="O que aconteceu">
        <p className="sis-text" data-strong="true">{d.message || "Erro sem mensagem"}</p>
        {frame && <p className="sis-note">Estourou em: {frame}</p>}
      </SheetSection>

      <SheetSection title="Quantas vezes">
        <InfoList items={[
          { label: "Vezes", value: d.occurrences === 1 ? "1, só esta" : `${d.occurrences.toLocaleString("pt-BR")}, repetições somadas`, tone: d.occurrences >= 10 && !d.resolved ? "warn" : undefined },
          { label: "Primeira vez", value: `${dayLabel(d.created_at)}, ${agoLabel(d.created_at)}` },
          { label: "Última vez", value: `${fmtDateTime(d.last_seen_at)}, ${agoLabel(d.last_seen_at)}` },
        ]} />
      </SheetSection>

      <SheetSection title="Onde aconteceu">
        <InfoList items={[
          { label: "Página", value: d.route ?? "Não registrada", copy: d.route },
          { label: "Parte do site", value: areaInfo(d.area).long },
          { label: "Origem", value: kindLabel(context, d.error_type) },
          { label: "Navegador", value: deviceLabel(ua) },
        ]} />
      </SheetSection>

      <SheetSection title="Quem viu" description={d.user && others > 0 ? `Conta do primeiro registro. As outras ${others.toLocaleString("pt-BR")} ${others === 1 ? "vez pode" : "vezes podem"} ter sido com outras pessoas.` : undefined}>
        {d.user ? (
          <InfoList items={[
            { label: "Conta", value: d.user.name },
            { label: "E-mail", value: d.user.email ?? "Não informado", copy: d.user.email },
            { label: "Situação da conta", value: accountLabel(d.user.account_status) },
          ]} />
        ) : <p className="sis-note" style={{ marginTop: 0 }}>Visitante sem login: o erro aconteceu numa página aberta sem conta.</p>}
      </SheetSection>

      <SheetSection title="Pilha do erro">
        {d.stack_trace
          ? <pre tabIndex={0} aria-label="Pilha do erro" className="au-pre">{d.stack_trace}</pre>
          : <p className="sis-note" style={{ marginTop: 0 }}>O navegador não enviou a pilha deste erro.</p>}
      </SheetSection>

      {extra.length > 0 && (
        <SheetSection>
          <details className="sis-details">
            <summary>Dados técnicos gravados</summary>
            <pre tabIndex={0} aria-label="Dados técnicos" className="au-pre">{JSON.stringify(Object.fromEntries(extra), null, 2)}</pre>
          </details>
        </SheetSection>
      )}
    </>
  );
}
