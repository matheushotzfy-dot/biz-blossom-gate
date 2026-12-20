import { AdminPage } from "@/features/admin-ui";
import { StaffRequestForm } from "@/features/staff/StaffRequestForm";

/** Pedidos ao dono (só gerente): o que está fora do que o painel deixa fazer passa por aqui. */
export default function RequestsSection() {
  return (
    <AdminPage title="Pedidos ao dono" description="Troca de adquirente, taxa fora do seu piso, congelar um seller: o que só o dono decide. Pedido sobre seller vale só para quem está na sua carteira.">
      <StaffRequestForm sellerHint="O e-mail que o seller usa para entrar. Precisa ser um seller da sua carteira." />
    </AdminPage>
  );
}
