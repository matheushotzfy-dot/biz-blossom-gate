import { useEffect, useRef, useState } from "react";
import { CheckCircle2, FlaskConical, ListChecks, Loader2, Search, XCircle } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { DialogBody, DialogFoot, DialogHead, dialogBox } from "@/components/seller-ui/form";
import type { AppDef, TestResult } from "./appCatalog";
import "./integrations.css";

export interface TestTarget { app: AppDef; connectionId: string; productLabel: string }

/** O pedido de teste que o `apps-dispatcher` monta (`action: "test"`): mostrado antes de enviar. */
const TEST_SALE: Array<[string, string]> = [
  ["Evento", "Venda aprovada"],
  ["Cliente", "Cliente Teste, cliente.teste@example.com"],
  ["Produto", "Produto de Teste"],
  ["Valor", "R$ 99,90 no Pix"],
];

/**
 * Teste de uma conexão, conforme a política do app: `safe` manda um pedido marcado como teste, `confirm` cria algo
 * de teste no app (e avisa), `blocked` não envia nada (atingiria pessoas ou notas de verdade) e explica como conferir.
 */
export function TestAppDialog({ target, onClose, onRun, onActivity }: {
  target: TestTarget | null;
  onClose: () => void;
  onRun: (connectionId: string) => Promise<TestResult>;
  /** App sem teste: abrir a atividade da conexão. */
  onActivity?: (connectionId: string) => void;
}) {
  const [phase, setPhase] = useState<"ask" | "run" | "done">("ask");
  const [result, setResult] = useState<TestResult | null>(null);
  const held = useRef<TestTarget | null>(null);
  if (target) held.current = target;
  const t = target ?? held.current;
  useEffect(() => { if (target) { setPhase("ask"); setResult(null); } }, [target]);

  const run = async () => {
    if (!t || phase === "run") return;
    setPhase("run"); setResult(null);
    setResult(await onRun(t.connectionId));
    setPhase("done");
  };

  const mode = t?.app.test?.mode;
  const note = t?.app.test?.note;
  const blocked = mode === "blocked";
  const name = t?.app.name ?? "";

  return (
    <Dialog open={!!target} onOpenChange={(o) => { if (!o && phase !== "run") onClose(); }}>
      <DialogContent className={dialogBox("md")} onInteractOutside={(e) => { if (phase === "run") e.preventDefault(); }} onEscapeKeyDown={(e) => { if (phase === "run") e.preventDefault(); }}>
        <DialogHead
          icon={blocked ? <Search className="h-5 w-5" /> : <FlaskConical className="h-5 w-5" />}
          title={blocked ? `Como conferir o ${name}` : `Testar ${name}`} subtitle={t?.productLabel}
        />
        <DialogBody>
          {blocked ? (
            <>
              <p className="ig-note"><FlaskConical aria-hidden /><span><strong>Este app não tem envio de teste.</strong> {note}</span></p>
              <ol className="ig-steps">
                <li>Espere a primeira venda do produto<span>O aviso sai em até 1 minuto depois do evento.</span></li>
                <li>Abra a atividade desta conexão<span>Cada envio aparece com a resposta do {name}. Se falhar, o motivo vem em português.</span></li>
              </ol>
            </>
          ) : phase === "ask" ? (
            <>
              <section>
                <h3 className="mb-2 text-[14px] font-bold text-foreground">O que vamos enviar</h3>
                <dl className="ig-facts !grid-cols-[minmax(0,1fr)] sm:!grid-cols-[repeat(2,minmax(0,1fr))]">
                  {TEST_SALE.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
                </dl>
              </section>
              <p className="ig-note" data-tone={mode === "safe" ? "brand" : "warning"}><FlaskConical aria-hidden /><span>{note}</span></p>
            </>
          ) : phase === "run" ? (
            <p role="status" className="flex items-center gap-3 text-[14.5px] text-foreground"><Loader2 className="h-5 w-5 animate-spin text-primary motion-reduce:animate-none" />Enviando o teste. Pode levar até 10 segundos.</p>
          ) : result && (
            <>
              <div className="ig-verdict" data-kind={result.ok ? "success" : "exhausted"} role="status">
                {result.status ? <span className="ig-verdict-code">{result.status}</span> : result.ok ? <CheckCircle2 aria-hidden className="h-8 w-8 text-primary" /> : <XCircle aria-hidden className="h-8 w-8 text-destructive" />}
                <p className="min-w-0 flex-1 text-[14.5px] font-semibold leading-snug text-foreground">{result.message}</p>
              </div>
              {result.detail && (
                <section>
                  <h3 className="mb-2 text-[14px] font-bold text-foreground">O que o {name} respondeu</h3>
                  <pre tabIndex={0} aria-label="Resposta do app" className="ig-code" data-wrap="true">{result.detail}</pre>
                </section>
              )}
            </>
          )}
        </DialogBody>
        <DialogFoot>
          {blocked ? (<>
            <button type="button" className="vp-ghost !h-12 justify-center" onClick={onClose}>Fechar</button>
            {onActivity && t && <button type="button" className="vp-cta !h-12 justify-center sm:min-w-[160px]" onClick={() => onActivity(t.connectionId)}><ListChecks className="h-4 w-4" />Ver atividade</button>}
          </>) : phase === "ask" ? (<>
            <button type="button" className="vp-ghost !h-12 justify-center" onClick={onClose}>Cancelar</button>
            <button type="button" className="vp-cta !h-12 justify-center sm:min-w-[160px]" onClick={() => { void run(); }}>Enviar teste</button>
          </>) : (<>
            <button type="button" className="vp-ghost !h-12 justify-center" onClick={() => { void run(); }} disabled={phase === "run"}>Testar de novo</button>
            <button type="button" className="vp-cta !h-12 justify-center sm:min-w-[140px]" onClick={onClose} disabled={phase === "run"}>Fechar</button>
          </>)}
        </DialogFoot>
      </DialogContent>
    </Dialog>
  );
}
