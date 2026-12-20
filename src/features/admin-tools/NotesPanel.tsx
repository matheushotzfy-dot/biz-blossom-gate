import { useState } from "react";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { StickyNote } from "lucide-react";
import { toast } from "sonner";
import { FieldHint, FieldLabel } from "@/components/seller-ui/form";
import { AdminButton, DataTable, DetailSheet, EmptyState, IdentityCell, Notice, ResultCount, SellerFilter, SheetSection, Toolbar, useLastValue, type Column } from "@/features/admin-ui";
import { SellerPicker } from "@/features/admin-settings/SellerPicker";
import type { SellerHit } from "@/features/admin-referrals/referralsModel";
import { Clamp } from "@/features/admin-sistema/parts";
import { friendlyError } from "@/lib/friendlyError";
import { SellerNotesSection } from "./SellerNotesSection";
import { NOTES_KEY, callRpc, useRefreshTools } from "./toolsApi";
import { LIMITS, dateLabel, noteAuthor, parseNotes, plural, type NoteItem } from "./toolsModel";

const columns: Column<NoteItem>[] = [
  { key: "seller", header: "Seller", cell: (n) => <IdentityCell primary={n.seller_name} secondary={n.seller_email ?? undefined} /> },
  { key: "note", header: "Nota", cell: (n) => <Clamp title={n.content}>{n.content}</Clamp> },
  { key: "author", header: "Autor", card: "hide", cell: (n) => noteAuthor(n) },
  { key: "at", header: "Data", align: "end", tabular: true, card: "aside", cell: (n) => dateLabel(n.created_at) },
];

/**
 * Notas internas sobre sellers: a lista de todas (ou de um seller, pelo filtro), a ficha com as notas daquele seller
 * e "Nova nota", que abre a ficha vazia para escolher o seller. Nunca aparece para ele, não se edita nem se apaga.
 */
export function NotesPanel() {
  const [seller, setSeller] = useState<SellerHit | null>(null);
  const [limit, setLimit] = useState<number>(LIMITS.notesStep);
  const [open, setOpen] = useState<{ id: string; name: string } | null>(null);
  const [writing, setWriting] = useState(false);

  const list = useQuery({
    queryKey: [...NOTES_KEY, seller?.user_id ?? "all", limit],
    queryFn: async () => parseNotes(await callRpc("get_admin_seller_notes", { _seller_id: seller?.user_id ?? null, _limit: limit })),
    placeholderData: keepPreviousData,
  });
  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const more = total > items.length;
  // ao trocar de seller o que está na tela ainda é o recorte anterior: esmaece (nunca mostra "notas de Fulano" com as de outros)
  const stale = list.isPlaceholderData;

  return (
    <>
      <Toolbar label="Filtros das notas" end={<>
        {list.data && !stale && <ResultCount>{plural(total, "nota", "notas")}</ResultCount>}
        <AdminButton variant="primary" icon={StickyNote} onClick={() => setWriting(true)}>Nova nota</AdminButton>
      </>}>
        <SellerFilter value={seller} onChange={(s) => { setSeller(s); setLimit(LIMITS.notesStep); }} />
      </Toolbar>

      <DataTable<NoteItem>
        caption={seller ? `Notas sobre ${seller.name}` : "Notas mais recentes"}
        columns={columns}
        rows={items}
        rowKey={(n) => n.id}
        onRowClick={(n) => setOpen({ id: n.seller_id, name: n.seller_name })}
        rowLabel={(n) => `Abrir notas de ${n.seller_name}`}
        loading={list.isPending}
        stale={stale}
        error={list.isError && !list.isFetching ? { title: "Não foi possível carregar as notas.", text: friendlyError(list.error, "Tente de novo em instantes."), onRetry: () => void list.refetch() } : null}
        empty={<EmptyState icon={StickyNote} title={seller ? "Nenhuma nota sobre este seller" : "Nenhuma nota ainda"} text="O que a equipe precisa lembrar sobre um seller fica aqui."
          action={{ label: "Escrever uma nota", onClick: () => setWriting(true) }} />}
        footer={(more || items.length > LIMITS.notesStep) ? <>
          <span className="au-pager-text">Mostrando as {items.length.toLocaleString("pt-BR")} mais recentes de {total.toLocaleString("pt-BR")}{more && limit >= LIMITS.notesMax ? `; a tela mostra no máximo ${LIMITS.notesMax}` : ""}</span>
          {more && limit < LIMITS.notesMax && <AdminButton size="sm" busy={list.isFetching} onClick={() => setLimit((l) => Math.min(LIMITS.notesMax, l + LIMITS.notesStep))}>Carregar mais</AdminButton>}
        </> : undefined}
      />

      <SellerNotesSheet seller={open} onClose={() => setOpen(null)} />
      <NewNoteSheet open={writing} initial={seller} onClose={() => setWriting(false)} />
    </>
  );
}

/** Ficha das notas de um seller: as dele e o campo de nota nova (a mesma peça do Sellers 360). */
function SellerNotesSheet({ seller, onClose }: { seller: { id: string; name: string } | null; onClose: () => void }) {
  const s = useLastValue(seller);
  if (!s) return null;
  return (
    <DetailSheet open={!!seller} onClose={onClose} title={s.name} subtitle="Notas internas, só a equipe vê">
      <SheetSection><SellerNotesSection key={s.id} userId={s.id} /></SheetSection>
    </DetailSheet>
  );
}

/** Nota nova sobre qualquer seller: escolhe a conta e escreve. */
function NewNoteSheet({ open, initial, onClose }: { open: boolean; initial: SellerHit | null; onClose: () => void }) {
  const refresh = useRefreshTools();
  const [seller, setSeller] = useState<SellerHit | null>(initial);
  const [text, setText] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) { setWasOpen(open); if (open) { setSeller(initial); setText(""); setFieldError(null); } }

  const save = useMutation({
    mutationFn: (a: { seller: SellerHit; content: string }) => callRpc("admin_add_seller_note", { _seller_id: a.seller.user_id, _content: a.content }),
    onSuccess: (raw) => {
      const dup = typeof raw === "object" && raw !== null && (raw as { duplicate?: unknown }).duplicate === true;
      toast.success(dup ? "Essa nota já estava salva." : "Nota salva.");
      setText("");
      refresh();
      onClose();
    },
    onError: (e) => setFieldError(friendlyError(e, "Não foi possível salvar a nota.")),
  });

  const clean = text.trim();
  const submit = () => {
    setFieldError(null);
    if (!seller) return setFieldError("Escolha o seller da nota.");
    if (clean.length < LIMITS.noteMin) return setFieldError(`Escreva pelo menos ${LIMITS.noteMin} caracteres.`);
    save.mutate({ seller, content: clean });
  };

  return (
    <DetailSheet open={open} onClose={onClose} title="Nova nota" subtitle="O seller não vê. Não dá para editar nem apagar depois."
      footer={<AdminButton variant="primary" icon={StickyNote} busy={save.isPending} onClick={submit}>Salvar nota</AdminButton>}>
      <SheetSection>
        <form noValidate onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-3.5">
          <SellerPicker id="tools-note-seller" value={seller} onChange={(s) => { setSeller(s); setFieldError(null); }} />
          <div>
            <div className="flex items-baseline justify-between gap-3">
              <FieldLabel htmlFor="tools-note-text">Nota</FieldLabel>
              <span className="text-[12.5px] tabular-nums text-muted-foreground">{text.length.toLocaleString("pt-BR")}/{LIMITS.note.toLocaleString("pt-BR")}</span>
            </div>
            <textarea id="tools-note-text" className="vp-field min-h-[140px] resize-y py-3 leading-relaxed" value={text} maxLength={LIMITS.note}
              onChange={(e) => { setText(e.target.value); setFieldError(null); }} placeholder="Ex.: pediu para adiar a análise de documentos até segunda-feira" aria-describedby="tools-note-hint" />
            <div id="tools-note-hint">
              <FieldHint>Quem tem acesso ao seller na equipe vê as notas feitas depois que recebeu o acesso.</FieldHint>
            </div>
          </div>
          {fieldError && <Notice tone="bad">{fieldError}</Notice>}
        </form>
      </SheetSection>
    </DetailSheet>
  );
}
