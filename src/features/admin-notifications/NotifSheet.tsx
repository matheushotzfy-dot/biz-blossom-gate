import { AdminButton, DetailSheet, InfoList, SheetSection, useLastValue } from "@/features/admin-ui";
import { fmtDateTime } from "@/features/admin-finance/format";
import { agoLabel } from "@/features/admin-errors/errorsModel";
import { kitTone } from "@/features/admin-sistema/parts";
import { notifWho } from "./NotificationsList";
import { typeInfo, type NotifItem } from "./notificationsModel";

/** Uma notificação da visão "Todas", só leitura. Se ela é a cópia de um aviso da equipe, leva à ficha do aviso. */
export function NotifSheet({ item, onClose, onOpenAviso }: { item: NotifItem | null; onClose: () => void; onOpenAviso: (batchId: string) => void }) {
  const n = useLastValue(item);
  if (!n) return null;
  const t = typeInfo(n.type);
  return (
    <DetailSheet open={!!item} onClose={onClose} title={n.title || "Notificação"} subtitle={`${notifWho(n)}, ${agoLabel(n.created_at)}`}
      badge={{ tone: kitTone(t.tone), label: t.label }}
      footer={n.batch_id ? <AdminButton variant="primary" onClick={() => onOpenAviso(n.batch_id as string)}>Abrir o aviso</AdminButton> : undefined}>
      <SheetSection title="Mensagem">
        <p className="sis-text">{n.message || "Sem texto."}</p>
      </SheetSection>
      <SheetSection title="Detalhes">
        <InfoList items={[
          { label: "Para", value: notifWho(n) },
          { label: "E-mail", value: n.user_email, copy: n.user_email, hidden: !n.user_email },
          { label: "Tipo", value: n.batch_id ? `${t.label}, aviso da equipe` : t.label },
          { label: "Situação", value: n.is_read ? "Lida" : "Não lida", tone: n.is_read ? undefined : "warn" },
          { label: "Criada em", value: fmtDateTime(n.created_at) },
          { label: "Código", value: n.id, copy: n.id },
        ]} />
      </SheetSection>
    </DetailSheet>
  );
}
