import { useEffect, useMemo, useState } from "react";
import { Handshake, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { ProductPicker, ProductThumb } from "@/components/integrations/ProductPicker";
import { cn, formatCurrency } from "@/lib/utils";
import { dialogShell } from "@/components/seller-ui/form";
import { SPLIT_DEFAULT, SPLIT_MAX, SPLIT_MIN, cleanEmail, isValidEmail, parseSplit, partnerShare } from "./coproMeta";

export interface InviteProduct { id: string; name: string; price: number; image_url?: string | null }
export interface InviteValues { productId: string; email: string; split: number }
export interface InviteSaveResult { ok: boolean; message?: string }

export interface InviteTarget {
  mode: "create" | "edit";
  productId?: string;
  email?: string;
  split?: number;
}

const QUICK = [20, 30, 40, 50];

/**
 * Convite de coprodução: o produto escolhido numa lista (capa, nome, preço), o e-mail do parceiro e a divisão
 * numa barra que mostra as duas partes, com arraste, porcentagens prontas e o valor de exemplo no preço do produto.
 * Na edição só a divisão muda (produto e parceiro aparecem fixos).
 */
export function InviteDialog({ target, products, ownEmail, onOpenChange, onSave }: {
  target: InviteTarget | null;
  /** Produtos que ainda podem receber um convite. */
  products: InviteProduct[];
  ownEmail: string;
  onOpenChange: (open: boolean) => void;
  onSave: (values: InviteValues) => Promise<InviteSaveResult>;
}) {
  const [productId, setProductId] = useState("");
  const [email, setEmail] = useState("");
  const [split, setSplit] = useState(String(SPLIT_DEFAULT));
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Depois de escolhido, o produto vira um cartão compacto com "Trocar", para o resto do convite caber sem rolar.
  const [picking, setPicking] = useState(true);

  useEffect(() => {
    if (target) {
      setProductId(target.productId ?? ""); setEmail(target.email ?? ""); setSplit(String(target.split ?? SPLIT_DEFAULT));
      setTouched(false); setBusy(false); setError(null); setPicking(!target.productId);
    }
  }, [target]);

  const edit = target?.mode === "edit";
  const product = useMemo(() => products.find((p) => p.id === productId), [products, productId]);
  const pct = parseSplit(split);
  const mail = cleanEmail(email);
  const emailMsg = !mail ? "Informe o e-mail do parceiro." : !isValidEmail(mail) ? "Esse e-mail parece incompleto." : mail === cleanEmail(ownEmail) ? "Você não pode convidar o seu próprio e-mail." : null;
  const productMsg = !productId ? "Escolha o produto." : null;
  const splitMsg = pct === null ? `Use um número inteiro entre ${SPLIT_MIN}% e ${SPLIT_MAX}%.` : null;
  const valid = !emailMsg && !productMsg && !splitMsg;
  const shown = pct ?? SPLIT_DEFAULT;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!valid || busy || pct === null) {
      document.getElementById(productMsg ? "co-product" : emailMsg ? "co-email" : "co-split")?.focus();
      return;
    }
    setBusy(true); setError(null);
    try {
      const res = await onSave({ productId, email: mail, split: pct });
      if (!res.ok) setError(res.message || "Não foi possível salvar. Tente de novo.");
    } finally { setBusy(false); }
  };

  return (
    <Dialog open={!!target} onOpenChange={(o) => { if (!busy) onOpenChange(o); }}>
      <DialogContent className={cn(dialogShell, "co-dialog flex max-h-[min(92dvh,760px)] w-[calc(100vw-1rem)] max-w-[540px] flex-col")}>
        <div className="co-head">
          <span className="co-head-icon" aria-hidden><Handshake className="h-5 w-5" /></span>
          <div className="min-w-0">
            <DialogTitle className="font-heading text-[21px] font-extrabold leading-tight tracking-[-0.03em] text-foreground">{edit ? "Alterar divisão" : "Nova coprodução"}</DialogTitle>
            <DialogDescription className="mt-0.5 text-[13.5px] leading-snug text-muted-foreground">
              {edit ? "Só dá para mudar enquanto o parceiro não respondeu." : "Convide um produtor para dividir as vendas de um produto seu."}
            </DialogDescription>
          </div>
        </div>

        <form onSubmit={(e) => { void submit(e); }} className="flex min-h-0 flex-1 flex-col" noValidate>
          <div className="min-h-0 flex-1 space-y-7 overflow-y-auto px-5 pb-6 pt-1 sm:px-7">
            {edit ? (
              <div className="flex items-center gap-3 rounded-[18px] bg-muted/60 px-4 py-3">
                {product && <ProductThumb product={{ name: product.name, image: product.image_url ?? null }} />}
                <div className="min-w-0">
                  <p className="truncate text-[15px] font-bold text-foreground">{product?.name ?? "Produto"}</p>
                  <p className="truncate text-[13px] text-muted-foreground">Parceiro: {email}</p>
                </div>
              </div>
            ) : (
              <>
                <section aria-labelledby="co-product-label">
                  <h3 id="co-product-label" className="co-step"><span aria-hidden>1</span>Qual produto</h3>
                  <div id="co-product" tabIndex={-1} className="mt-3 outline-none">
                    {product && !picking ? (
                      <div className="flex items-center gap-3 rounded-[18px] bg-muted/60 py-2.5 pl-2.5 pr-3">
                        <ProductThumb product={{ name: product.name, image: product.image_url ?? null }} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[14.5px] font-bold text-foreground">{product.name}</p>
                          {product.price > 0 && <p className="text-[12.5px] tabular-nums text-muted-foreground">{formatCurrency(product.price)}</p>}
                        </div>
                        <button type="button" className="vp-ghost !h-9 !px-3.5" onClick={() => setPicking(true)}>Trocar</button>
                      </div>
                    ) : (
                      <ProductPicker value={productId} onChange={(v) => { setProductId(v); setPicking(false); setError(null); }} products={products.map((p) => ({ id: p.id, name: p.name, price: p.price, image: p.image_url ?? null }))}
                        allowAll={false} label="Produto da coprodução" />
                    )}
                  </div>
                  {touched && productMsg && <p role="alert" className="mt-2 text-[12.5px] font-medium text-destructive">{productMsg}</p>}
                  {products.length === 0 && <p className="mt-2 text-[12.5px] text-muted-foreground">Todos os seus produtos já têm uma coprodução em andamento ou ainda são rascunho.</p>}
                </section>

                <section>
                  <label htmlFor="co-email" className="co-step"><span aria-hidden>2</span>Com quem</label>
                  <input id="co-email" type="email" autoComplete="off" inputMode="email" className="vp-field mt-3" value={email}
                    onChange={(e) => { setEmail(e.target.value); setError(null); }} placeholder="E-mail da conta do parceiro na Vemprapay"
                    aria-invalid={touched && !!emailMsg} aria-describedby="co-email-hint" />
                  <p id="co-email-hint" role={touched && emailMsg ? "alert" : undefined} className={cn("mt-1.5 text-[12.5px] leading-snug", touched && emailMsg ? "font-medium text-destructive" : "text-muted-foreground")}>
                    {touched && emailMsg ? emailMsg : "Ele vê o convite em Coproduções quando entrar com este e-mail. Não mandamos aviso por e-mail."}
                  </p>
                </section>
              </>
            )}

            <section aria-labelledby="co-split-label">
              <h3 id="co-split-label" className="co-step">{!edit && <span aria-hidden>3</span>}Como dividir</h3>

              <div className="co-bar mt-4" aria-hidden>
                <span className="co-bar-you" style={{ flexGrow: 100 - shown }}><b>Você</b>{100 - shown}%</span>
                <span className="co-bar-partner" style={{ flexGrow: shown }}><b>Parceiro</b>{shown}%</span>
              </div>
              <input id="co-split-range" type="range" min={SPLIT_MIN} max={SPLIT_MAX} step={1} value={shown} className="co-range mt-3"
                aria-label="Parte do parceiro, em porcentagem" aria-valuetext={`${shown}% para o parceiro`}
                onChange={(e) => { setSplit(e.target.value); setError(null); }} />

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <div role="group" aria-label="Porcentagens comuns" className="flex flex-wrap gap-1.5">
                  {QUICK.map((v) => (
                    <button key={v} type="button" className="co-quick" aria-pressed={pct === v} onClick={() => { setSplit(String(v)); setError(null); }}>{v}%</button>
                  ))}
                </div>
                <label className="ml-auto flex items-center gap-2 text-[13px] text-muted-foreground">
                  Parceiro
                  <span className="relative block w-[86px]">
                    <input id="co-split" inputMode="numeric" className="vp-field !h-10 !pr-8 text-right font-bold tabular-nums" value={split}
                      onChange={(e) => { setSplit(e.target.value.replace(/\D/g, "").slice(0, 2)); setError(null); }} aria-invalid={touched && !!splitMsg} aria-label="Porcentagem do parceiro" />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[13px] font-bold text-muted-foreground">%</span>
                  </span>
                </label>
              </div>
              {touched && splitMsg && <p role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">{splitMsg}</p>}

              <p className="mt-4 rounded-[16px] bg-accent px-4 py-3 text-[13.5px] leading-snug text-accent-foreground" aria-live="polite">
                {pct === null ? "Escolha a parte do parceiro para ver a divisão."
                  : product && product.price > 0
                    ? <>Numa venda de <b>{formatCurrency(product.price)}</b>, o parceiro recebe até <b>{formatCurrency(partnerShare(product.price, pct))}</b> e você fica com o resto, depois das taxas.</>
                    : <>A cada <b>{formatCurrency(100)}</b> líquidos, <b>{formatCurrency(partnerShare(100, pct))}</b> vão para o parceiro e <b>{formatCurrency(100 - partnerShare(100, pct))}</b> ficam com você.</>}
              </p>
              <p className="mt-2 text-[12.5px] leading-snug text-muted-foreground">A divisão é sobre o valor líquido e cai no saldo do parceiro quando o pagamento é aprovado. Se o produto tem afiliados, a comissão deles sai do que sobra para você.</p>
            </section>
          </div>

          {error && <p role="alert" className="border-t border-border bg-destructive/10 px-5 py-3 text-[13.5px] font-medium text-destructive sm:px-7">{error}</p>}
          <div className="co-foot">
            {!edit && valid && product && pct !== null && (
              <p className="min-w-0 flex-1 text-[13px] leading-snug text-muted-foreground"><b className="text-foreground">{mail}</b> recebe <b className="text-foreground">{pct}%</b> de cada venda de {product.name}.</p>
            )}
            <div className="ml-auto flex gap-2">
              <button type="button" className="vp-ghost !h-11" onClick={() => onOpenChange(false)} disabled={busy}>Cancelar</button>
              <button type="submit" className="vp-cta !h-11 justify-center" disabled={busy || (!edit && products.length === 0)}>
                {busy ? <><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />Salvando…</> : edit ? "Salvar divisão" : "Enviar convite"}
              </button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
