import { useState } from "react";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { StickyNote } from "lucide-react";
import { toast } from "sonner";
import { FieldHint, FieldLabel } from "@/components/seller-ui/form";
import { AdminButton, EmptyState, ErrorState, Notice, SkeletonRows } from "@/features/admin-ui";
import "@/features/admin-sistema/sistema.css";
import { friendlyError } from "@/lib/friendlyError";
import { NOTES_KEY, callRpc, useRefreshTools } from "./toolsApi";
import { LIMITS, dateLabel, noteAuthor, parseNotes } from "./toolsModel";

/**
 * Notas internas de UM seller (Sellers 360 e a ficha de Ferramentas, Notas). O seller nunca vê, não se edita nem se
 * apaga, e a equipe com acesso ao seller lê as notas feitas depois do vínculo. Mostra 30 e carrega mais até 100
 * (o limite do servidor, que ainda não pagina).
 */
export function SellerNotesSection({ userId }: { userId: string }) {
  const refresh = useRefreshTools();
  const [text, setText] = useState("");
  const [limit, setLimit] = useState<number>(LIMITS.notesStep);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const field = `seller-note-${userId}`;

  const list = useQuery({
    queryKey: [...NOTES_KEY, userId, limit],
    queryFn: async () => parseNotes(await callRpc("get_admin_seller_notes", { _seller_id: userId, _limit: limit })),
    placeholderData: keepPreviousData,
  });

  const save = useMutation({
    mutationFn: (content: string) => callRpc("admin_add_seller_note", { _seller_id: userId, _content: content }),
    onSuccess: (raw) => {
      const dup = typeof raw === "object" && raw !== null && (raw as { duplicate?: unknown }).duplicate === true;
      toast.success(dup ? "Essa nota já estava salva." : "Nota salva.");
      setText("");
      refresh();
    },
    onError: (e) => setFieldError(friendlyError(e, "Não foi possível salvar a nota.")),
  });

  const clean = text.trim();
  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    setFieldError(null);
    if (clean.length < LIMITS.noteMin) return setFieldError(`Escreva pelo menos ${LIMITS.noteMin} caracteres.`);
    save.mutate(clean);
  };

  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const more = total > items.length;

  return (
    <div className="space-y-4">
      <form onSubmit={submit} noValidate className="space-y-3">
        <div>
          <div className="flex items-baseline justify-between gap-3">
            <FieldLabel htmlFor={field}>Nova nota</FieldLabel>
            <span className="text-[12.5px] tabular-nums text-muted-foreground">{text.length.toLocaleString("pt-BR")}/{LIMITS.note.toLocaleString("pt-BR")}</span>
          </div>
          <textarea id={field} className="vp-field min-h-[88px] resize-y py-3 leading-relaxed" value={text} maxLength={LIMITS.note}
            onChange={(e) => { setText(e.target.value); setFieldError(null); }} aria-describedby={`${field}-hint`} />
          <div id={`${field}-hint`}>
            <FieldHint>O seller não vê esta nota, e ela não pode ser editada nem apagada depois. Confira antes de salvar.</FieldHint>
          </div>
        </div>
        {fieldError && <Notice tone="bad">{fieldError}</Notice>}
        <AdminButton type="submit" variant="primary" icon={StickyNote} busy={save.isPending}>Salvar nota</AdminButton>
      </form>

      {list.isError && !list.data ? (
        <ErrorState title="Não foi possível carregar as notas." text={friendlyError(list.error, "Tente de novo em instantes.")} onRetry={() => void list.refetch()} retrying={list.isFetching} />
      ) : list.isPending ? (
        <SkeletonRows rows={3} label="Carregando as notas" />
      ) : items.length === 0 ? (
        <EmptyState icon={StickyNote} title="Nenhuma nota sobre este seller" text="O que a equipe precisa lembrar sobre ele fica aqui." />
      ) : (
        <ul className="sis-list" aria-label="Notas sobre o seller" aria-busy={list.isPlaceholderData || undefined} style={list.isPlaceholderData ? { opacity: .6 } : undefined}>
          {items.map((n) => (
            <li key={n.id} style={{ display: "block" }}>
              <p className="sis-note" style={{ marginTop: 0 }}>{dateLabel(n.created_at)}, {noteAuthor(n)}</p>
              <p className="sis-text" style={{ marginTop: 4, fontSize: 13.5 }}>{n.content}</p>
            </li>
          ))}
        </ul>
      )}
      {list.data && items.length > 0 && (more || items.length > LIMITS.notesStep) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[12.5px] text-muted-foreground">Mostrando as {items.length.toLocaleString("pt-BR")} mais recentes de {total.toLocaleString("pt-BR")}.{more && limit >= LIMITS.notesMax ? ` A tela mostra no máximo ${LIMITS.notesMax}.` : ""}</p>
          {more && limit < LIMITS.notesMax && (
            <AdminButton size="sm" busy={list.isFetching} onClick={() => setLimit((l) => Math.min(LIMITS.notesMax, l + LIMITS.notesStep))}>Carregar mais</AdminButton>
          )}
        </div>
      )}
    </div>
  );
}
