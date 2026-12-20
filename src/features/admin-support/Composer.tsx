import { useEffect, useRef, useState } from "react";
import { MessageSquareText, Paperclip, Send, X } from "lucide-react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { MESSAGE_MAX, mergeAttachments } from "@/components/support/supportModel";
import { AdminButton } from "@/features/admin-ui";
import { friendlyError } from "@/lib/friendlyError";
import { ACCEPTED_MIME, MAX_FILES_PER_MESSAGE, MAX_FILE_SIZE_MB, discardAttachments, humanSize, uploadTicketAttachments, type Attachment } from "@/lib/ticketAttachments";
import { callRpc } from "./supportAdminApi";
import { QUICK_REPLIES, bucketImageProblem, replyProblem, withQuickReply } from "./supportAdminModel";

/**
 * Resposta ao seller, fixa no pé da ficha. O rascunho e os arquivos ficam no pai, um por chamado: trocar de
 * conversa não leva o texto de uma para a outra. Quem responde (nome e cargo) é definido pelo servidor.
 */
export function Composer({ ticketId, draft, files, onDraft, onFiles, onTyping, onSent }: {
  ticketId: string; draft: string; files: File[]; onDraft: (v: string) => void; onFiles: (f: File[]) => void; onTyping: () => void; onSent: () => void;
}) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const length = draft.trim().length;
  const over = length > MESSAGE_MAX;
  const problem = replyProblem(draft, files.length);

  const addFiles = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const incoming = Array.from(list);
    // o bucket aceita só algumas imagens: o resto é recusado aqui, com o motivo, e não na hora de enviar
    const refused = incoming.map(bucketImageProblem).filter((p): p is string => !!p);
    const { files: merged, errors } = mergeAttachments(files, incoming.filter((f) => !bucketImageProblem(f)));
    onFiles(merged);
    const all = [...refused, ...errors];
    setError(all.length ? all[0] : null);
  };

  // o campo cresce com o texto (até umas 7 linhas) e volta a encolher depois de enviar
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, [draft, ticketId]);

  const send = async () => {
    if (sending || problem) { if (problem) setError(problem); return; }
    setSending(true);
    setError(null);
    let uploaded: Attachment[] = [];
    try {
      uploaded = await uploadTicketAttachments(ticketId, files);
    } catch {
      // a mensagem do envio traz o nome do arquivo: não passa por `friendlyError` (um "401.pdf" virava "sessão expirada")
      setError(files.length === 1 ? `Não foi possível enviar o arquivo "${files[0].name}". Confira o arquivo e tente de novo.` : "Não foi possível enviar os arquivos. Confira os arquivos e tente de novo.");
      setSending(false);
      return;
    }
    try {
      await callRpc("admin_reply_ticket", { _ticket_id: ticketId, _body: draft.trim(), _attachments: uploaded });
      toast.success("Resposta enviada.");
      onSent();
    } catch (e) {
      await discardAttachments(uploaded);
      setError(friendlyError(e, "Não foi possível enviar a resposta. Nada foi enviado."));
    } finally { setSending(false); }
  };

  return (
    <div className="asp-compose">
      {files.length > 0 && (
        <ul className="asp-chips" aria-label="Arquivos para enviar">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`}>
              <Paperclip aria-hidden />
              <span className="asp-chip-name">{f.name}</span>
              <span className="asp-chip-size">{humanSize(f.size)}</span>
              <button type="button" disabled={sending} onClick={() => onFiles(files.filter((_, j) => j !== i))} aria-label={`Tirar ${f.name}`} title={`Tirar ${f.name}`}><X aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}

      <label htmlFor="support-reply" className="au-sr">Resposta ao seller</label>
      <textarea ref={area} id="support-reply" className="vp-field asp-input" rows={2} value={draft} disabled={sending}
        placeholder="Escreva a resposta ao seller. Ctrl+Enter envia."
        aria-invalid={over || undefined} aria-describedby="support-reply-count"
        onChange={(e) => { onDraft(e.target.value); setError(null); onTyping(); }}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); } }} />

      {error && <p role="alert" className="asp-error">{error}</p>}

      <div className="asp-compose-bar">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <AdminButton variant="quiet" size="sm" icon={MessageSquareText} disabled={sending}>Texto pronto</AdminButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" collisionPadding={16}>
            {QUICK_REPLIES.map((q) => <DropdownMenuItem key={q.label} onSelect={() => onDraft(withQuickReply(draft, q.text))}>{q.label}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
        <input ref={input} type="file" multiple accept={ACCEPTED_MIME} className="au-sr" aria-hidden tabIndex={-1} data-testid="support-file-input"
          onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
        <AdminButton variant="quiet" size="sm" icon={Paperclip} disabled={sending || files.length >= MAX_FILES_PER_MESSAGE} onClick={() => input.current?.click()}
          title={`Até ${MAX_FILES_PER_MESSAGE} arquivos de ${MAX_FILE_SIZE_MB} MB: imagem, PDF, Word, Excel, TXT ou CSV.`}>Anexar</AdminButton>
        <span id="support-reply-count" className="asp-count" data-over={over ? "true" : undefined}>{length}/{MESSAGE_MAX}</span>
        <AdminButton variant="primary" icon={Send} busy={sending} disabled={!!problem} onClick={() => void send()}>{sending ? "Enviando" : "Enviar resposta"}</AdminButton>
      </div>
    </div>
  );
}
