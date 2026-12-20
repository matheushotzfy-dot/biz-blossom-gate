import { useQuery } from "@tanstack/react-query";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { copyText } from "@/components/seller-ui/copy";
import { AdminButton, DetailSheet, InfoList, Notice, SheetSection, useAdminShell, useLastValue } from "@/features/admin-ui";
import { fmtDateTime } from "@/features/admin-finance/format";
import { SheetFailed, SheetLoading } from "@/features/admin-sistema/parts";
import { AUDIT_ENTRY_KEY, callRpc } from "./auditApi";
import {
  actionLabel, actorName, agoLabel, deviceLabel, fieldLabel, isEmptyDetail, isHidden, parseAuditEntry, reportText, roleLabel, sortedEntries, sourceLabel, targetLine, targetTab, valueText,
  type AuditDetail, type AuditEntry, type AuditItem, type SourceKey,
} from "./auditModel";

export interface AuditTarget { source: SourceKey; id: string }

/**
 * Um registro por inteiro, na ficha lateral: quem fez, em quê, de onde, o que mudou (sem segredos) e as últimas ações
 * no mesmo alvo. `trail` guarda os registros abertos antes ("Voltar" volta um).
 */
export function AuditSheet({ target, seed, onClose, onJump, onBack, canGoBack }: {
  target: AuditTarget | null; seed: AuditItem | null; onClose: () => void; onJump: (t: AuditTarget) => void; onBack: () => void; canGoBack: boolean;
}) {
  const cur = useLastValue(target ? { t: target, seed } : null);
  if (!cur) return null;
  return <Body key={`${cur.t.source}:${cur.t.id}`} open={!!target} t={cur.t} seed={cur.seed} onClose={onClose} onJump={onJump} onBack={onBack} canGoBack={canGoBack} />;
}

function Body({ open, t, seed, onClose, onJump, onBack, canGoBack }: {
  open: boolean; t: AuditTarget; seed: AuditItem | null; onClose: () => void; onJump: (t: AuditTarget) => void; onBack: () => void; canGoBack: boolean;
}) {
  const { navigate } = useAdminShell();
  const q = useQuery({
    queryKey: [...AUDIT_ENTRY_KEY, t.source, t.id],
    queryFn: async () => parseAuditEntry(await callRpc("get_admin_audit_entry", { _source: t.source, _id: t.id })),
    retry: false,
  });
  const e = q.data;
  const head = e ?? seed;
  const tab = head && navigate ? targetTab(head.entity_type) : null;
  // a busca de Sellers acha pelo nome; as outras telas acham pelo código
  const key = !head || !tab ? null : tab.tab === "sellers" ? head.entity_label : head.entity_id;
  const place = key ? tab : null;

  const goTarget = () => {
    if (!place || !key || !navigate) return;
    const what = place.tab === "sellers" ? "Nome do seller copiado" : "Código copiado";
    void navigator.clipboard?.writeText(key).then(() => toast.success(what, { description: "Cole na busca da tela para achar o registro." }), () => undefined);
    navigate(place.tab);
  };

  return (
    <DetailSheet open={open} onClose={onClose} wide
      title={head ? actionLabel(head.action, head.entity_type) : "Registro da auditoria"}
      subtitle={head ? `${sourceLabel(head.source)}, ${fmtDateTime(head.at)}` : "Carregando"}
      badge={head?.sensitive ? { tone: "warn", label: "Sensível" } : null}
      footer={<>
        {canGoBack && <AdminButton onClick={onBack}>Voltar</AdminButton>}
        <AdminButton icon={Copy} disabled={!e} onClick={() => e && void copyText(reportText(e), "Relatório copiado.")}>Copiar relatório</AdminButton>
        {place && <AdminButton variant="primary" onClick={goTarget}>{place.label}</AdminButton>}
      </>}>
      {q.isPending ? <SheetLoading label="Carregando o registro" />
        : q.isError || !e ? <SheetFailed title="Não foi possível carregar o registro." error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} />
          : <View e={e} onJump={onJump} />}
    </DetailSheet>
  );
}

const Val = ({ k, v }: { k: string; v: unknown }) => (
  isHidden(v) || v === null || v === "" ? <span style={{ color: "var(--au-soft)" }}>{valueText(k, v)}</span> : <em>{valueText(k, v)}</em>
);

function Changes({ d }: { d: AuditDetail }) {
  const changes = sortedEntries(d.changes);
  const fields = sortedEntries(d.fields);
  const snap = sortedEntries(d.snapshot);
  return (
    <>
      {changes.length > 0 && (
        <div aria-label="Campos que mudaram" role="list">
          {changes.map(([k, c]) => (
            <div key={k} role="listitem" className="sis-change">
              <b>{fieldLabel(k)}</b>
              {isHidden(c.from) && isHidden(c.to)
                ? <span data-wide="true">Mudou, mas o valor não é mostrado aqui.</span>
                : <>
                    <span>Antes: <Val k={k} v={c.from} /></span>
                    <span>Depois: <Val k={k} v={c.to} /></span>
                  </>}
            </div>
          ))}
        </div>
      )}
      {snap.length > 0 && (
        <>
          <p className="sis-note">{d.snapshot_of === "before" ? "Como o registro estava antes de a ação acontecer." : "Como o registro ficou depois da ação."}</p>
          <InfoList items={snap.map(([k, v]) => ({ label: fieldLabel(k), value: valueText(k, v) }))} />
        </>
      )}
      {fields.length > 0 && <InfoList items={fields.map(([k, v]) => ({ label: fieldLabel(k), value: valueText(k, v) }))} />}
    </>
  );
}

function View({ e, onJump }: { e: AuditEntry; onJump: (t: AuditTarget) => void }) {
  const tl = targetLine(e);
  const empty = isEmptyDetail(e.detail);
  return (
    <>
      {e.sensitive && <div style={{ marginTop: 16 }}><Notice tone="warn">Ação sensível: mexe com dinheiro, acesso ou dados pessoais de alguém.</Notice></div>}

      <SheetSection title="Quem fez" description={!e.actor.name && e.actor.id ? `A conta de quem fez não existe mais no cadastro (código ${e.actor.id.slice(0, 8)}).` : undefined}>
        <InfoList items={[
          { label: "Nome", value: actorName(e.actor) },
          { label: "Função", value: roleLabel(e.actor.role) },
          { label: "E-mail", value: e.actor.email ?? "Não registrado", copy: e.actor.email },
          { label: "Quando", value: `${fmtDateTime(e.at)}, ${agoLabel(e.at)}` },
          { label: "IP", value: e.ip ?? "Não registrado", copy: e.ip, hidden: e.source !== "admin" },
          { label: "Navegador", value: deviceLabel(e.user_agent), hidden: e.source !== "admin" },
        ]} />
      </SheetSection>

      <SheetSection title="Em quê">
        <InfoList items={[
          { label: "Alvo", value: tl.title },
          { label: "Tipo", value: tl.type },
          { label: "Código", value: e.entity_id, copy: e.entity_id, hidden: !e.entity_id },
          { label: "Código da ação", value: e.action, copy: e.action },
        ]} />
      </SheetSection>

      <SheetSection title="O que mudou" description={!empty ? "Senhas, chaves e documentos nunca aparecem." : undefined}>
        {empty || !e.detail
          ? <p className="sis-note" style={{ marginTop: 0 }}>{e.detail?.changes ? "Nenhum campo relevante mudou." : "Esta ação não gravou mais detalhes."}</p>
          : <Changes d={e.detail} />}
      </SheetSection>

      {e.related.length > 0 && (
        <SheetSection title="Outras ações neste alvo" description="As mais recentes. Abrir uma troca a ficha; Voltar retorna a esta.">
          <ul className="sis-list">
            {e.related.map((r) => (
              <li key={`${r.source}:${r.id}`}>
                <button type="button" className="sis-list-btn" onClick={() => onJump({ source: r.source, id: r.id })} aria-label={`Abrir: ${actionLabel(r.action, e.entity_type)}, ${agoLabel(r.at)}`}>
                  <span className="sis-list-main">
                    <b>{actionLabel(r.action, e.entity_type)}</b>
                    <small>{r.actor_name ?? "Conta removida"}</small>
                  </span>
                  <span className="sis-list-side">{agoLabel(r.at)}</span>
                </button>
              </li>
            ))}
          </ul>
        </SheetSection>
      )}
    </>
  );
}
