import { AdminPage, PageHeader, useAdminShell, type AdminPageProps } from "@/features/admin-ui";

/**
 * `AdminPage` dentro do admin; no painel da equipe (que tem cabeçalho, "Atualizar" e respiro próprios e não
 * entrega a casca do kit) só o cabeçalho da página e a pilha de blocos, sem dobrar o respiro.
 */
export function AdminFrame({ children, ...head }: AdminPageProps) {
  const shell = useAdminShell();
  if (shell.crumb || shell.refresh) return <AdminPage {...head}>{children}</AdminPage>;
  return (
    <div className="asp-embed">
      <PageHeader {...head} refresh={false} />
      <div className="au-page-body">{children}</div>
    </div>
  );
}
