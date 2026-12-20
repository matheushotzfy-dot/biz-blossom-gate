import { useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Check, Layers, Loader2, MoreHorizontal, Plus, Replace, Trash2 } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { DialogBody, DialogError, DialogFoot, DialogHead, dialogBox, focusWithoutKeyboard } from "@/components/seller-ui/form";
import { SellerMenuItem, SellerMenuSeparator, sellerMenuContent } from "@/components/seller-ui/menu";
import { useConfirm } from "@/components/seller-ui/confirm";
import { Notice } from "@/components/seller-ui/studio";
import { MAX_ORDER_BUMPS, orderBumpError } from "@/components/products/orderBumps";
import { formatCurrency } from "@/components/products/productPresentation";
import { bumpCandidates, bumpState, moveBump, nextSortOrder, sortBumps, type BumpProduct, type BumpRow } from "./builderModel";
import { deleteBump, insertBump, updateBump } from "./builderApi";
import { Group, SectionHead, Thumb } from "./BuilderParts";

type Picker = { mode: "add" } | { mode: "swap"; bump: BumpRow } | null;

const STATE_TEXT = { live: "Aparece no checkout", paused: "Pausada", offline: "Produto fora do ar, não aparece" } as const;

export function BumpsPanel({ productId, bumps, products, status, onRetry, onChange, onCreateProduct }: {
  productId: string;
  bumps: BumpRow[];
  products: BumpProduct[];
  status: "loading" | "ready" | "error";
  onRetry: () => void;
  onChange: (next: BumpRow[]) => void;
  onCreateProduct: () => void;
}) {
  const [picker, setPicker] = useState<Picker>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const lock = useRef(false); // um pedido por vez: clique duplo não repete
  const { ask, dialog } = useConfirm();
  const list = sortBumps(bumps);
  const full = list.length >= MAX_ORDER_BUMPS;
  const candidates = bumpCandidates(products, list, productId);
  const live = list.filter((b) => bumpState(b, products.find((p) => p.id === b.bump_product_id)) === "live").length;

  const guard = async (id: string, job: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(id);
    try { await job(); } finally { lock.current = false; setBusy(null); }
  };

  const setActive = (bump: BumpRow, on: boolean) => guard(bump.id, async () => {
    onChange(list.map((b) => (b.id === bump.id ? { ...b, is_active: on } : b)));
    const { error } = await updateBump(productId, bump.id, { is_active: on });
    if (error) { onChange(list); toast.error("Não foi possível mudar a oferta. Tente de novo."); }
  });

  const move = (bump: BumpRow, delta: -1 | 1) => guard(bump.id, async () => {
    const plan = moveBump(list, bump.id, delta);
    if (!plan) return;
    onChange(plan.rows);
    const results = await Promise.all(plan.changes.map((c) => updateBump(productId, c.id, { sort_order: c.sort_order })));
    if (results.some((r) => r.error)) { toast.error("A nova ordem não foi salva. Recarregamos a lista."); onRetry(); }
  });

  const remove = async (bump: BumpRow, name: string) => {
    const ok = await ask({ title: "Remover esta oferta?", description: `${name} deixa de aparecer no checkout. O produto continua existindo.`, confirmLabel: "Remover oferta", icon: <Trash2 className="h-5 w-5" /> });
    if (!ok) return;
    await guard(bump.id, async () => {
      const { error } = await deleteBump(productId, bump.id);
      if (error) { toast.error("Não foi possível remover a oferta. Tente de novo."); return; }
      onChange(list.filter((b) => b.id !== bump.id));
      toast.success("Oferta removida.");
    });
  };

  return (
    <>
      <SectionHead title="Order bumps">Outros produtos seus oferecidos antes do pagamento. O comprador marca e eles entram no mesmo pagamento.</SectionHead>

      {status === "loading" && <p className="flex items-center gap-2 py-8 text-[14px] text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> Carregando as ofertas</p>}
      {status === "error" && (
        <Notice tone="warn" title="As ofertas não carregaram" className="mt-4">
          Nada foi mudado nelas. <button type="button" onClick={onRetry} className="font-semibold text-primary underline underline-offset-2">Tentar de novo</button>
        </Notice>
      )}

      {status === "ready" && (
        <Group title="Ofertas neste checkout" id="ckb-g-bumps"
          description={list.length === 0 ? `Até ${MAX_ORDER_BUMPS} por produto.` : `${live === 1 ? "1 aparece" : `${live} aparecem`} para o comprador, nesta ordem.`}
          aside={<span className="ckb-count">{list.length} de {MAX_ORDER_BUMPS}</span>}>
          {list.length === 0 ? (
            <div className="ckb-bumps-empty">
              <strong>Nenhuma oferta ainda</strong>
              <p>{candidates.length > 0 ? "Escolha um produto seu para oferecer junto com este." : "Você precisa de outro produto no ar, com preço, para oferecer aqui."}</p>
            </div>
          ) : (
            <ol className="ckb-bumps" aria-label="Ofertas, na ordem do checkout">
              {list.map((bump, i) => {
                const p = products.find((x) => x.id === bump.bump_product_id);
                const state = bumpState(bump, p);
                const name = p?.name || "Produto apagado";
                return (
                  <li key={bump.id} className="ckb-bump" data-state={state}>
                    <span className="ckb-pos" aria-hidden>{i + 1}</span>
                    <Thumb src={p?.image_url} />
                    <div className="min-w-0">
                      <p className="ckb-bump-name" title={name}>{name}</p>
                      <p className="ckb-bump-meta">
                        {p && <strong>+ {formatCurrency(Number(p.price))}</strong>}
                        <span data-tone={state === "live" ? undefined : "warn"}>{STATE_TEXT[state]}</span>
                      </p>
                    </div>
                    <div className="ckb-bump-ctl">
                      {busy === bump.id ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground motion-reduce:animate-none" aria-hidden /> : null}
                      <Switch checked={bump.is_active} disabled={busy !== null || state === "offline"} onCheckedChange={(on) => void setActive(bump, on)} aria-label={`Mostrar ${name} no checkout`} />
                      <DropdownMenu modal={false}>
                        <DropdownMenuTrigger asChild>
                          <button type="button" className="vp-orb" aria-label={`Mais ações de ${name}`} disabled={busy !== null}><MoreHorizontal className="h-[18px] w-[18px]" aria-hidden /></button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" collisionPadding={16} className={sellerMenuContent}>
                          <SellerMenuItem icon={ArrowUp} label="Mover para cima" disabled={i === 0} onSelect={() => void move(bump, -1)} />
                          <SellerMenuItem icon={ArrowDown} label="Mover para baixo" disabled={i === list.length - 1} onSelect={() => void move(bump, 1)} />
                          <SellerMenuItem icon={Replace} label="Trocar produto" disabled={bumpCandidates(products, list, productId, bump.bump_product_id).filter((c) => c.id !== bump.bump_product_id).length === 0} onSelect={() => setPicker({ mode: "swap", bump })} />
                          <SellerMenuSeparator />
                          <SellerMenuItem icon={Trash2} label="Remover oferta" destructive onSelect={() => void remove(bump, name)} />
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}

          {full ? (
            <p className="ckb-fineprint">Este checkout já tem {MAX_ORDER_BUMPS} ofertas, o máximo. Remova uma para adicionar outra.</p>
          ) : candidates.length > 0 ? (
            <button type="button" className="vp-ghost ckb-add" onClick={() => setPicker({ mode: "add" })}><Plus className="h-4 w-4" aria-hidden /> Adicionar order bump</button>
          ) : (
            <button type="button" className="vp-ghost ckb-add" onClick={onCreateProduct}><Plus className="h-4 w-4" aria-hidden /> Criar outro produto</button>
          )}
          <p className="ckb-fineprint">No checkout, cada oferta aparece com o nome, a foto, a descrição e o preço do produto escolhido. Para mudar esses textos, edite o produto. Pausada ou de produto fora do ar, a oferta não aparece.</p>
        </Group>
      )}

      <BumpPicker
        picker={picker}
        productId={productId}
        candidates={picker?.mode === "swap" ? bumpCandidates(products, list, productId, picker.bump.bump_product_id).filter((c) => c.id !== picker.bump.bump_product_id) : candidates}
        onClose={() => setPicker(null)}
        onDone={(next) => { onChange(next); setPicker(null); }}
        list={list}
      />
      {dialog}
    </>
  );
}

function BumpPicker({ picker, productId, candidates, list, onClose, onDone }: {
  picker: Picker; productId: string; candidates: BumpProduct[]; list: BumpRow[]; onClose: () => void; onDone: (next: BumpRow[]) => void;
}) {
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const lock = useRef(false);
  const swap = picker?.mode === "swap";
  const open = picker !== null;

  const reset = () => { setPick(""); setFailure(null); };
  const submit = async () => {
    if (!pick || !picker || lock.current) return;
    lock.current = true; setBusy(true); setFailure(null);
    try {
      if (picker.mode === "swap") {
        const { error } = await updateBump(productId, picker.bump.id, { bump_product_id: pick });
        if (error) { setFailure(orderBumpError(error)); return; }
        onDone(list.map((b) => (b.id === picker.bump.id ? { ...b, bump_product_id: pick } : b)));
        toast.success("Produto da oferta trocado.");
      } else {
        const { data, error } = await insertBump(productId, pick, nextSortOrder(list));
        if (error || !data) { setFailure(orderBumpError(error)); return; }
        onDone([...list, { id: data.id, bump_product_id: data.bump_product_id, is_active: data.is_active !== false, sort_order: data.sort_order ?? nextSortOrder(list) }]);
        toast.success("Order bump adicionado ao checkout.");
      }
      reset();
    } finally { lock.current = false; setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && busy) return; if (!next) { reset(); onClose(); } }}>
      <DialogContent className={dialogBox("md")} onOpenAutoFocus={focusWithoutKeyboard}>
        <DialogHead icon={<Layers className="h-5 w-5" />} title={swap ? "Trocar o produto da oferta" : "Adicionar order bump"}
          subtitle={swap ? "A oferta fica na mesma posição, com o produto novo." : "Escolha um produto seu, no ar e com preço."} />
        <form className="flex min-h-0 flex-1 flex-col" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <DialogBody>
            {candidates.length === 0 ? (
              <p className="text-[14px] text-muted-foreground">Nenhum outro produto seu pode entrar agora: os que estão no ar já são ofertas aqui.</p>
            ) : (
              <div role="radiogroup" aria-label="Produto da oferta" className="ckb-picklist">
                {candidates.map((p) => {
                  const on = pick === p.id;
                  return (
                    <button key={p.id} type="button" role="radio" aria-checked={on} className="ckb-pick" onClick={() => setPick(p.id)}>
                      <span className="ckb-radio" aria-hidden>{on && <Check strokeWidth={3.5} />}</span>
                      <Thumb src={p.image_url} />
                      <span className="min-w-0">
                        <span className="block truncate text-[14.5px] font-semibold text-foreground">{p.name}</span>
                        <span className="block text-[13px] font-bold tabular-nums vp-green-ink">+ {formatCurrency(Number(p.price))}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </DialogBody>
          {failure && <DialogError>{failure}</DialogError>}
          <DialogFoot>
            <button type="button" className="vp-ghost !h-12 justify-center" onClick={() => { reset(); onClose(); }} disabled={busy}>Cancelar</button>
            <button type="submit" className="vp-cta !h-12 justify-center sm:min-w-[190px]" disabled={busy || !pick}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> : null}
              {busy ? (swap ? "Trocando…" : "Adicionando…") : swap ? "Trocar produto" : "Adicionar ao checkout"}
            </button>
          </DialogFoot>
        </form>
      </DialogContent>
    </Dialog>
  );
}
