import { Pager } from "@/features/admin-ui";

interface AdminPagerProps {
  /** Página atual, começando em 1. */
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  loading?: boolean;
  className?: string;
}

/** LEGADO: use `Pager` (`src/features/admin-ui`). Mesma API de antes; mostra "1 a 25 de 130" e Anterior/Próxima. */
export default function AdminPager({ page, pageSize, totalCount, onPageChange, loading, className }: AdminPagerProps) {
  if (totalCount <= 0) return null;
  return (
    <div className={className ? `pt-3 ${className}` : "pt-3"}>
      <Pager page={page} pageSize={pageSize} total={totalCount} onPage={onPageChange} busy={loading} />
    </div>
  );
}
