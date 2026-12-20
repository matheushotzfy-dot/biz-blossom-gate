import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Send, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { useConfirm } from "@/components/seller-ui/confirm";
import { AdminButton, DetailSheet, InfoList, RowMenu, SearchInput, SheetSection, StatusBadge, useLastValue } from "@/features/admin-ui";
import { fmtDateTime } from "@/features/admin-finance/format";
import { agoLabel } from "@/features/admin-errors/errorsModel";
import { SheetFailed, SheetLoading, kitTone } from "@/features/admin-sistema/parts";
import { friendlyError } from "@/lib/friendlyError";
import { linkLabel } from "@/features/notifications/noticeModel";
import { BATCH_KEY, callRpc, useRefreshNotifications } from "./notificationsApi";
import { parseBatch, readPct, readText, retractedText, sellersText, typeInfo, type AvisoItem, type BatchDetail } from "./notificationsModel";

/** "Para 40 sellers, enviado há 2 h" (sem separadores soltos). */
const sentLine = (n: number, at: string) => `Para ${sellersText(n)}, enviado ${agoLabel(at)}`;

/** Um aviso enviado, na ficha lateral: o texto, quem recebeu e quem já leu. Daqui dá para mandar de novo ou recolher. */
export function AvisoSheet({ batchId, seed, onClose, onResend }: { batchId: string | null; seed: AvisoItem | null; onClose: () => void; onResend: (d: BatchDetail) => void }) {
  const cur = useLastValue(batchId ? { id: batchId, seed } : null);
  if (!cur) return null;
  return <Body key={cur.id} open={!!batchId} id={cur.id} seed={cur.seed} onClose={onClose} onResend={onResend} />;
}

function Body({ open, id, seed, onClose, onResend }: { open: boolean; id: string; seed: AvisoItem | null; onClose: () => void; onResend: (d: BatchDetail) => void }) {
  const refresh = useRefreshNotifications();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const q = useQuery({
    queryKey: [...BATCH_KEY, id],
    queryFn: async () => parseBatch(await callRpc("get_admin_notification_batch", { _batch_id: id })),
  });
  const d = q.data;
  const t = typeInfo(d?.type ?? seed?.type ?? "info");
  const head = d ?? seed;

  const retract = async () => {
    if (!d) return;
    const ok = await confirm.ask({
      title: "Recolher este aviso?", tone: "danger", icon: <Undo2 className="h-5 w-5" />, confirmLabel: "Recolher aviso",
      description: `Ele some da caixa de ${sellersText(d.recipients)}, inclusive de quem já leu. Não dá para desfazer. Fica na auditoria.`,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const out = (await callRpc("admin_retract_notification", { _batch_id: id })) as { removed?: number } | null;
      toast.success(retractedText(Number(out?.removed ?? d.recipients)));
      refresh();
      onClose();
    } catch (e) { toast.error(friendlyError(e, "Não foi possível recolher o aviso. Nada mudou.")); }
    finally { setBusy(false); }
  };

  return (
    <DetailSheet open={open} onClose={onClose} wide
      title={head?.title || "Aviso enviado"}
      subtitle={head ? sentLine(head.recipients, head.sent_at) : "Aviso enviado"}
      badge={{ tone: kitTone(t.tone), label: t.label }}
      menu={<RowMenu label="Mais ações do aviso" items={[{ label: busy ? "Recolhendo" : "Recolher aviso", icon: Undo2, danger: true, disabled: !d || busy, onSelect: () => void retract() }]} />}
      footer={<AdminButton variant="primary" icon={Send} disabled={!d || busy} onClick={() => d && onResend(d)}>Enviar de novo</AdminButton>}>
      {q.isPending ? <SheetLoading label="Carregando o aviso" />
        : q.isError || !d ? <SheetFailed title="Não foi possível carregar o aviso." error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} />
          : <Detail d={d} />}
      {confirm.dialog}
    </DetailSheet>
  );
}

function Detail({ d }: { d: BatchDetail }) {
  const [term, setTerm] = useState("");
  const unread = Math.max(0, d.recipients - d.read);
  const hidden = Math.max(0, d.recipients - d.items.length);
  const shown = useMemo(() => {
    const k = term.trim().toLowerCase();
    return k ? d.items.filter((r) => r.name.toLowerCase().includes(k) || (r.email ?? "").toLowerCase().includes(k)) : d.items;
  }, [d.items, term]);

  return (
    <>
      <div className="au-sheet-hero">
        <div><p>Leitura</p><b>{readPct(d.read, d.recipients)}%</b></div>
        <p>{readText(d.read, d.recipients)}</p>
      </div>

      <SheetSection title="Mensagem">
        <p className="sis-text">{d.message}</p>
      </SheetSection>

      <SheetSection title="Leitura">
        <InfoList items={[
          { label: "Enviado para", value: sellersText(d.recipients) },
          { label: "Já leram", value: `${d.read.toLocaleString("pt-BR")} (${readPct(d.read, d.recipients)}%)` },
          { label: "Ainda não leram", value: unread.toLocaleString("pt-BR"), tone: unread > 0 ? "warn" : undefined },
        ]} />
      </SheetSection>

      {d.items.length > 0 && (
        <SheetSection title="Quem recebeu" description={hidden > 0 ? `Mostrando ${d.items.length.toLocaleString("pt-BR")} de ${sellersText(d.recipients)}; quem ainda não leu vem primeiro.` : "Quem ainda não leu vem primeiro."}>
          {d.items.length > 8 && (
            <div className="sis-sheet-search">
              <SearchInput label="Buscar quem recebeu" placeholder="Nome ou e-mail" value={term} onChange={setTerm} />
            </div>
          )}
          <ul className="sis-list" aria-label="Quem recebeu o aviso">
            {shown.map((r, i) => (
              <li key={`${r.user_id}-${i}`}>
                <span className="sis-list-main">
                  <b>{r.name}</b>
                  {r.email && r.email !== r.name && <small>{r.email}</small>}
                </span>
                <span className="sis-list-side">
                  {r.is_read && r.read_at && <span>{agoLabel(r.read_at)}</span>}
                  <StatusBadge tone={r.is_read ? "good" : "warn"}>{r.is_read ? "Leu" : "Não leu"}</StatusBadge>
                </span>
              </li>
            ))}
          </ul>
          {shown.length === 0 && <p className="sis-note">Ninguém com "{term.trim()}" entre os {d.items.length.toLocaleString("pt-BR")} mostrados.</p>}
        </SheetSection>
      )}

      <SheetSection title="Envio">
        <InfoList items={[
          { label: "Enviado em", value: fmtDateTime(d.sent_at) },
          { label: "Enviado por", value: d.sent_by_name ?? "Equipe" },
          { label: "Botão no aviso", value: d.link_path ? `${linkLabel(d.link_path)} (${d.link_path})` : "Sem botão" },
          { label: "No painel do seller", value: "Fixado no topo até ele clicar em Li e entendi" },
        ]} />
      </SheetSection>
    </>
  );
}
