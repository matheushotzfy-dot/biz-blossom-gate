import { GraduationCap } from "lucide-react";
import { IdentityCell, StatusBadge, type Column } from "@/features/admin-ui";
import { ItemCell, NumCell, kitTone, plural } from "@/features/admin-products/catalog";
import { categoryLabel, courseAttention, courseState, durationLabel, productNote, productStateLabel, type CourseItem } from "./coursesModel";

/** Situação: etiqueta e uma linha de apoio (sem aula, produto fora do ar, motivo da retirada). */
export function CourseStateCell({ c }: { c: CourseItem }) {
  const st = courseState(c);
  const att = courseAttention(c);
  const note = att ? { text: att, tone: "warn" as const } : c.hold_reason ? { text: `Motivo: ${c.hold_reason}`, tone: undefined } : productNote(c) ? { text: "Produto fora do ar", tone: undefined } : null;
  return (
    <span className="cat-state">
      <StatusBadge tone={kitTone(st.tone)}>{st.label}</StatusBadge>
      {note && <small data-tone={note.tone} title={note.text}>{note.text}</small>}
    </span>
  );
}

export const courseColumns: Column<CourseItem>[] = [
  { key: "course", header: "Curso", cell: (c) => <ItemCell url={c.thumbnail_url} name={c.title} sub={categoryLabel(c.category)} icon={GraduationCap} /> },
  {
    key: "owner", header: "Seller e produto", cell: (c) => {
      const off = productStateLabel(c.product_id ? { status: c.product_status, deleted: c.product_deleted } : null);
      const product = c.product_id ? `${c.product_name ?? "Produto"}${off ? ` (${off})` : ""}` : "Sem produto ligado";
      // O produto pode ser cortado com reticências: o nome inteiro fica no texto (leitor de tela) e no balão do mouse.
      return <span className="cat-tight" title={`${c.seller_name}, ${product}`}><IdentityCell primary={<span style={{ fontWeight: 500 }}>{c.seller_name}</span>} secondary={product} /></span>;
    },
  },
  { key: "state", header: "Situação", card: "hide", cell: (c) => <CourseStateCell c={c} /> },
  { key: "lessons", header: "Aulas", align: "end", cell: (c) => <NumCell value={c.lessons.toLocaleString("pt-BR")} tone={c.lessons === 0 ? "soft" : undefined} sub={`${plural(c.modules, "módulo", "módulos")}${c.minutes > 0 ? `, ${durationLabel(c.minutes)}` : ""}`} /> },
  { key: "students", header: "Alunos com acesso", align: "end", card: "aside", cell: (c) => <NumCell value={c.students.toLocaleString("pt-BR")} sub={c.certificates > 0 ? plural(c.certificates, "certificado", "certificados") : "sem certificado"} /> },
];

export const courseRowLabel = (c: CourseItem) => `Abrir ${c.title}, de ${c.seller_name}`;
