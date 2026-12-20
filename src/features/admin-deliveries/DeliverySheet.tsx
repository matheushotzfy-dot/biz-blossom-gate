import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { AdminButton, DetailSheet, InfoList, Notice, RowMenu, SheetSection, SkeletonRows, count, money, useLastValue, type InfoItem } from "@/features/admin-ui";
import { fmtDateTime } from "@/features/admin-finance/format";
import "@/features/admin-payment-links/adminLinks.css";
import { deliveryMenuItems, deliverySeller, productName, whenLabel, type DeliveryContext } from "./DeliveryRows";
import { canRetry, deliveryState, txStatusLabel, type Delivery } from "./deliveriesModel";

interface CourseRow { id: string; title: string; is_published: boolean | null }

/** Ficha da entrega: a compra, o comprador, os cursos do produto e as tentativas. Reprocessar fica no pé. */
export function DeliverySheet({ delivery, onClose, ctx }: { delivery: Delivery | null; onClose: () => void; ctx: DeliveryContext }) {
  const d = useLastValue(delivery);
  const productId = delivery?.product_id ?? null;
  const courses = useQuery({
    queryKey: ["admin-delivery-courses", productId],
    enabled: !!productId,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("courses").select("id, title, is_published").eq("product_id", productId as string).limit(20);
      if (error) throw error;
      return (data ?? []) as CourseRow[];
    },
  });
  if (!d) return null;

  const s = deliveryState(d);
  const retry = canRetry(d);
  const sale: InfoItem[] = [
    { label: "Código da compra", value: d.transaction_id, copy: d.transaction_id },
    { label: "Valor", value: d.tx_amount != null ? money(d.tx_amount) : "Não informado" },
    { label: "Situação do pagamento", value: txStatusLabel(d.tx_status), tone: d.tx_status && !["approved", "paid", "completed"].includes(d.tx_status) ? "warn" : undefined },
    { label: "Vendedor", value: deliverySeller(d) },
    { label: "E-mail do vendedor", value: d.seller_email, copy: d.seller_email, hidden: !d.seller_email || !d.seller_name },
  ];
  const buyer: InfoItem[] = [
    { label: "E-mail", value: d.customer_email, copy: d.customer_email },
    { label: "Conta do comprador", value: d.buyer_user_id ? "Encontrada" : "Ainda não encontrada com este e-mail confirmado" },
  ];
  const attempts: InfoItem[] = [
    { label: "Tentativas", value: count(d.attempt_count) },
    { label: "Última tentativa", value: fmtDateTime(d.last_attempt_at), hidden: !d.last_attempt_at },
    { label: "Criada em", value: fmtDateTime(d.created_at) },
    { label: "Entregue em", value: fmtDateTime(d.delivered_at), hidden: !d.delivered_at },
    { label: "Último erro registrado", value: d.last_error, hidden: !d.last_error?.trim() },
  ];

  return (
    <DetailSheet open={!!delivery} onClose={onClose} title={productName(d)} subtitle={`${d.customer_email}, ${whenLabel(d).charAt(0).toLowerCase()}${whenLabel(d).slice(1)}`}
      badge={{ tone: s.tone, label: s.label }}
      menu={<RowMenu label="Mais ações da entrega" items={deliveryMenuItems(d, ctx)} />}
      footer={<>
        <AdminButton onClick={() => ctx.onSale(d.transaction_id)}>Abrir a venda</AdminButton>
        {retry && <AdminButton variant={s.rowRetry ? "primary" : "secondary"} busy={ctx.retrying === d.id} disabled={ctx.busy} onClick={() => ctx.onRetry(d)}>Reprocessar entrega</AdminButton>}
      </>}>
      <div className="al-notes">
        <Notice tone={s.tone === "bad" ? "bad" : s.tone === "warn" ? "warn" : "info"}>{s.why}</Notice>
      </div>
      <SheetSection title="Compra"><InfoList items={sale} /></SheetSection>
      <SheetSection title="Comprador"><InfoList items={buyer} /></SheetSection>
      <SheetSection title="Cursos do produto">
        {!productId ? <p className="al-none">A entrega não tem produto ligado.</p>
          : courses.isPending ? <SkeletonRows rows={2} label="Carregando os cursos" />
            : courses.isError ? <Notice tone="warn" action={{ label: "Tentar de novo", onClick: () => void courses.refetch() }}>Os cursos do produto não carregaram.</Notice>
              : courses.data.length === 0 ? <p className="al-none">Nenhum curso ligado a este produto.</p>
                : <InfoList items={courses.data.map((c) => ({ label: c.title, value: c.is_published ? "Publicado" : "Rascunho" }))} />}
      </SheetSection>
      <SheetSection title="Tentativas"><InfoList items={attempts} /></SheetSection>
    </DetailSheet>
  );
}
