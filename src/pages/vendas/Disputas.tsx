/**
 * Disputas do seller: MED Pix, chargeback e reembolso contestado abertos pela plataforma sobre vendas dele.
 * O valor da venda fica congelado enquanto a análise corre; aqui o seller vê o motivo, o prazo e manda a defesa
 * (`seller_respond_dispute`). Quem decide é a plataforma. Antes desta tela o seller só recebia o aviso e não tinha
 * onde responder.
 */
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Loader2, Scale, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Seo } from "@/components/Seo";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { PageHead } from "@/components/seller-ui/PageHead";
import { StatBand } from "@/components/seller-ui/StatBand";
import { SectionTabs } from "@/components/seller-ui/SectionTabs";
import { FilterPills } from "@/components/seller-ui/FilterPills";
import { EmptyPanel } from "@/components/seller-ui/EmptyPanel";
import { DialogHead, dialogShell } from "@/components/seller-ui/form";
import { cn } from "@/lib/utils";
import {
  MAX_RESPONSE, canRespond, checkResponse, deadlineText, filterDisputes, parseDisputes, respondError, statusInfo, summarize, typeLabel,
  type DisputeFilter, type SellerDispute, type Tone,
} from "@/features/seller-disputes/disputesModel";

const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("pt-BR") : "—");
const TONE: Record<Tone, string> = {
  warning: "bg-warning/15 text-warning", info: "bg-accent text-accent-foreground", success: "bg-success/15 text-success",
  danger: "bg-destructive/10 text-destructive", neutral: "bg-muted text-muted-foreground",
};

export default function Disputas() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<DisputeFilter>("open");
  const [target, setTarget] = useState<SellerDispute | null>(null);

  const q = useQuery({
    queryKey: ["disputes", "page", user?.id],
    enabled: !!user?.id,
    queryFn: async () => {
      const { data, error } = await supabase.from("disputes_seller").select("*").eq("seller_user_id", user!.id).order("created_at", { ascending: false }).limit(200);
      if (error) throw error;
      return parseDisputes(data);
    },
  });
  const list = useMemo(() => q.data ?? [], [q.data]);
  const sum = useMemo(() => summarize(list), [list]);
  const shown = useMemo(() => filterDisputes(list, filter), [list, filter]);

  return (
    <div className="vp-fade space-y-5 pb-6 md:space-y-6">
      <Seo title="Disputas | Vemprapay" description="Contestações das suas vendas e a sua defesa." path="/vendas/disputas" noindex />
      <SectionTabs section="sales" />
      <PageHead
        title="Disputas"
        subtitle="Quando um comprador contesta uma venda no banco ou no cartão, o valor fica congelado até a análise terminar. Aqui você vê o motivo, o prazo e manda a sua defesa."
      />

      {q.isError ? (
        <section className="vp-sheet">
          <EmptyPanel icon={<AlertCircle className="h-7 w-7" strokeWidth={1.8} />} title="Não foi possível carregar as disputas" text="Confira sua conexão e tente de novo."
            action={<button type="button" className="vp-ghost" onClick={() => void q.refetch()}>Tentar de novo</button>} />
        </section>
      ) : (
        <>
          <StatBand
            label="Resumo das disputas"
            cells={[
              { label: "Em aberto", featured: true, loading: q.isLoading, value: String(sum.open), sub: sum.waiting > 0 ? `${sum.waiting} ${sum.waiting === 1 ? "espera a sua defesa" : "esperam a sua defesa"}` : sum.open > 0 ? "todas já com defesa enviada" : "nenhuma contestação aberta" },
              { label: "Valor em disputa", loading: q.isLoading, value: brl(sum.held), sub: sum.open > 0 ? "congelado até a decisão" : "nada congelado" },
              { label: "Próximo prazo", loading: q.isLoading, value: sum.nextDeadline ? day(sum.nextDeadline) : "—", sub: sum.nextDeadline ? "para mandar a defesa" : "sem defesa pendente" },
              { label: "Encerradas", loading: q.isLoading, value: String(sum.won + sum.lost), sub: sum.won + sum.lost === 0 ? "nenhuma até agora" : `${sum.won} a seu favor, ${sum.lost} a favor do cliente` },
            ]}
          />

          <FilterPills<DisputeFilter>
            label="Filtrar disputas por situação" value={filter} onChange={setFilter}
            options={[
              { value: "open", label: "Em aberto", count: sum.open },
              { value: "won", label: "A seu favor", count: sum.won },
              { value: "lost", label: "A favor do cliente", count: sum.lost },
              { value: "all", label: "Todas", count: list.length },
            ]}
          />

          <section className="vp-sheet overflow-hidden" aria-label="Disputas">
            {q.isLoading ? (
              <p className="flex items-center gap-2 px-6 py-10 text-[14px] text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Carregando as disputas…</p>
            ) : shown.length === 0 ? (
              <EmptyPanel icon={<ShieldCheck className="h-7 w-7" strokeWidth={1.8} />}
                title={list.length === 0 ? "Nenhuma disputa até agora" : "Nada nesta lista"}
                text={list.length === 0 ? "Se um comprador contestar uma venda, ela aparece aqui com o prazo para você responder." : "Troque o filtro para ver as outras disputas."} />
            ) : (
              <ul>
                {shown.map((d) => {
                  const st = statusInfo(d); const left = deadlineText(d); const answer = canRespond(d);
                  return (
                    <li key={d.id} className="grid grid-cols-[minmax(0,1fr)] gap-3 border-t border-border px-5 py-5 first:border-t-0 sm:px-7 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-6">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                          <span className="text-[15px] font-bold text-foreground">{typeLabel(d.type)}</span>
                          <span className={cn("rounded-full px-2.5 py-0.5 text-[12px] font-semibold", TONE[st.tone])}>{st.label}</span>
                        </div>
                        <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">
                          Aberta em {day(d.createdAt)}{d.buyer ? `, comprador ${d.buyer}` : ""}{d.transactionId ? `, venda ${d.transactionId.slice(0, 8)}` : ""}.
                          {left ? ` ${left.charAt(0).toUpperCase()}${left.slice(1)}${d.deadline ? ` (até ${day(d.deadline)})` : ""}.` : ""}
                          {d.resolvedAt ? ` Encerrada em ${day(d.resolvedAt)}.` : ""}
                        </p>
                        {d.reason && <p className="mt-1.5 break-words text-[13.5px] text-foreground"><span className="text-muted-foreground">Motivo informado: </span>{d.reason}</p>}
                        {d.response && <p className="mt-1.5 line-clamp-2 break-words text-[13.5px] text-foreground"><span className="text-muted-foreground">Sua defesa ({day(d.respondedAt)}): </span>{d.response}</p>}
                      </div>
                      <div className="flex items-center justify-between gap-4 lg:flex-col lg:items-end lg:gap-2.5">
                        <span className="vp-num text-[19px] font-extrabold tracking-[-0.03em] text-foreground">{brl(d.amount)}</span>
                        {answer && (
                          <button type="button" className={d.response ? "vp-ghost !h-10" : "vp-cta !h-10"} onClick={() => setTarget(d)}>
                            {d.response ? "Trocar a defesa" : "Responder"}
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}

      <RespondDialog dispute={target} onClose={() => setTarget(null)} onSent={() => { void qc.invalidateQueries({ queryKey: ["disputes"] }); }} />
    </div>
  );
}

function RespondDialog({ dispute, onClose, onSent }: { dispute: SellerDispute | null; onClose: () => void; onSent: () => void }) {
  const [last, setLast] = useState<SellerDispute | null>(dispute);
  const [text, setText] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  if (dispute && dispute !== last) { setLast(dispute); setText(dispute.response ?? ""); setTouched(false); setFailure(null); }
  const d = dispute ?? last;
  const problem = checkResponse(text);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!d || problem || busy) return;
    setBusy(true); setFailure(null);
    const { error } = await supabase.rpc("seller_respond_dispute", { _dispute_id: d.id, _response: text.trim() });
    setBusy(false);
    if (error) { setFailure(respondError(error)); return; }
    toast.success("Defesa enviada. A equipe analisa e você recebe um aviso com a decisão.");
    onSent(); onClose();
  };

  return (
    <Dialog open={!!dispute} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className={cn(dialogShell, "flex max-h-[min(92dvh,760px)] w-[calc(100vw-1rem)] max-w-[600px] flex-col")}>
        <DialogHead icon={<Scale className="h-5 w-5" />} title={d?.response ? "Trocar a defesa" : "Responder disputa"}
          subtitle={d ? `${typeLabel(d.type)} de ${brl(d.amount)}${d.deadline ? `, prazo até ${day(d.deadline)}` : ""}` : ""} />
        <form onSubmit={(e) => { void submit(e); }} className="flex min-h-0 flex-1 flex-col" noValidate>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-6 sm:px-8">
            {d?.reason && <p className="rounded-2xl bg-muted px-4 py-3 text-[13.5px] leading-relaxed text-foreground"><span className="font-semibold">Motivo informado: </span>{d.reason}</p>}
            <div className="space-y-2">
              <label htmlFor="dispute-response" className="block text-[14px] font-semibold text-foreground">Sua defesa</label>
              <textarea id="dispute-response" rows={7} maxLength={MAX_RESPONSE} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => setTouched(true)}
                aria-invalid={touched && !!problem} aria-describedby="dispute-response-help"
                placeholder="Conte o que foi vendido, quando e como o comprador recebeu (acesso liberado, entrega, conversa com ele)."
                className="vp-field !h-auto min-h-[168px] resize-y !py-3 leading-relaxed" />
              <p id="dispute-response-help" className={cn("flex justify-between gap-3 text-[12.5px]", touched && problem ? "font-medium text-destructive" : "text-muted-foreground")}>
                <span>{touched && problem ? problem : "Para comprovantes, cole os links no texto ou envie os arquivos por um chamado no Suporte."}</span>
                <span className="shrink-0 tabular-nums">{text.trim().length}/{MAX_RESPONSE}</span>
              </p>
            </div>
            <p className="text-[13px] leading-relaxed text-muted-foreground">Você pode trocar a defesa enquanto a disputa estiver aberta e dentro do prazo. A decisão é da equipe da plataforma.</p>
          </div>
          {failure && <p role="alert" className="border-t border-border bg-destructive/10 px-6 py-3 text-[13.5px] font-medium text-destructive sm:px-8">{failure}</p>}
          <div className="flex flex-col-reverse gap-2 border-t border-border bg-card px-6 py-4 sm:flex-row sm:justify-end sm:px-8">
            <button type="button" className="vp-ghost !h-12 justify-center" onClick={onClose} disabled={busy}>Cancelar</button>
            <button type="submit" className="vp-cta !h-12 justify-center" disabled={busy}>
              {busy ? <><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />Enviando…</> : "Enviar defesa"}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
