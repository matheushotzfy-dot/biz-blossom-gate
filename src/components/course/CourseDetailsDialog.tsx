import { useEffect, useMemo, useRef, useState } from "react";
import "./membros.css";
import { useNavigate } from "react-router-dom";
import { GraduationCap, ImagePlus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ChoiceGrid, DialogBody, DialogError, DialogFoot, DialogHead, FormField, dialogBox, fieldAria, focusWithoutKeyboard } from "@/components/seller-ui/form";
import { useConfirm } from "@/components/seller-ui/confirm";
import { COURSE_CATEGORIES, getCategoryLabel } from "@/components/course/contentPresentation";
import {
  COVER_ACCEPT, MAX_COURSE_DESCRIPTION, MAX_COURSE_TITLE, MIN_COURSE_TITLE, STARTER_TEMPLATES, checkCoverFile, type StarterId,
} from "@/components/course/builder/builderModel";
import { discardUploadedCover, removeCover, uploadCover } from "@/components/course/courseApi";
import { cn } from "@/lib/utils";

export interface DetailsProduct { id: string; name: string; price: number; status?: string | null }
export interface DetailsCourse {
  id: string;
  title: string;
  description: string | null;
  category: string | null;
  product_id: string | null;
  thumbnail_url: string | null;
}
export type SavedCourse = DetailsCourse;

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/**
 * Criar ou editar os detalhes de uma área: nome (único obrigatório), descrição, categoria, produto vinculado e
 * capa; ao criar, a estrutura inicial. A mesma tela abre da lista e do construtor, então o produto se vincula
 * pelos dois caminhos. A capa só sobe ao salvar (cancelar não deixa arquivo solto) e a antiga sai depois que
 * o banco confirmou a nova.
 */
export function CourseDetailsDialog({ open, onOpenChange, course, products, onSaved, focusProduct }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** null = criar. */
  course: DetailsCourse | null;
  products: DetailsProduct[];
  onSaved?: (course: SavedCourse) => void;
  /** Abre com o foco no produto (veio do passo "Produto" do trilho). */
  focusProduct?: boolean;
}) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { ask, dialog: confirmDialog } = useConfirm();
  const editing = !!course;

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("geral");
  const [productId, setProductId] = useState("");
  const [cover, setCover] = useState<{ file: File | null; preview: string | null }>({ file: null, preview: null });
  const [starter, setStarter] = useState<StarterId>("blank");
  const [errors, setErrors] = useState<{ title?: string; cover?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const initial = useRef("");
  const blobUrl = useRef<string | null>(null);

  const releaseBlob = () => { if (blobUrl.current) URL.revokeObjectURL(blobUrl.current); blobUrl.current = null; };

  useEffect(() => {
    if (!open) return;
    setTitle(course?.title ?? "");
    setDescription(course?.description ?? "");
    setCategory(course?.category || "geral");
    setProductId(course?.product_id ?? "");
    releaseBlob();
    setCover({ file: null, preview: course?.thumbnail_url ?? null });
    setStarter("blank");
    setErrors({});
    setFailure(null);
    setBusy(false);
    lock.current = false;
    initial.current = JSON.stringify([course?.title ?? "", course?.description ?? "", course?.category || "geral", course?.product_id ?? "", course?.thumbnail_url ?? null, "blank"]);
    if (focusProduct) window.setTimeout(() => document.getElementById("cd-product")?.focus(), 120);
  }, [open, course, focusProduct]);

  useEffect(() => () => releaseBlob(), []);

  const dirty = JSON.stringify([title, description, category, productId, cover.file ? "new" : cover.preview, starter]) !== initial.current;
  const categoryKnown = COURSE_CATEGORIES.some((c) => c.value === category);
  const product = useMemo(() => products.find((p) => p.id === productId) ?? null, [products, productId]);
  const template = STARTER_TEMPLATES.find((t) => t.id === starter)!;

  const close = async () => {
    if (busy) return;
    if (dirty && !(await ask({ title: "Descartar o que você preencheu?", description: "As mudanças deste formulário não foram salvas.", confirmLabel: "Descartar", cancelLabel: "Continuar editando", tone: "warning" }))) return;
    onOpenChange(false);
  };

  const pickCover = (file: File) => {
    const check = checkCoverFile(file);
    if (!check.ok) { setErrors((e) => ({ ...e, cover: check.error })); return; }
    releaseBlob();
    const url = URL.createObjectURL(file);
    blobUrl.current = url;
    setCover({ file, preview: url });
    setErrors((e) => ({ ...e, cover: undefined }));
  };

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (lock.current || !user) return;
    const clean = title.trim();
    if (clean.length < MIN_COURSE_TITLE) {
      setErrors((x) => ({ ...x, title: clean ? `Use pelo menos ${MIN_COURSE_TITLE} letras.` : "Dê um nome para a área." }));
      document.getElementById("cd-title")?.focus();
      return;
    }
    lock.current = true;
    setBusy(true);
    setFailure(null);
    let uploaded: { url: string | null; path: string | null } = { url: null, path: null };
    try {
      if (cover.file) {
        const check = checkCoverFile(cover.file);
        const up = await uploadCover(user.id, cover.file, check.contentType, check.extension);
        if (up.error) { setFailure(up.error); return; }
        uploaded = up;
      }
      const thumbnail = cover.file ? uploaded.url : cover.preview;
      const fields = {
        title: clean,
        description: description.trim() || null,
        category: category || "geral",
        product_id: productId || null,
        thumbnail_url: thumbnail,
      };

      if (course) {
        const { data, error } = await supabase.from("courses").update(fields).eq("id", course.id).eq("user_id", user.id).select("id");
        if (error || !data || data.length === 0) {
          void discardUploadedCover(uploaded.path);
          setFailure(error ? "Não foi possível salvar os detalhes. Confira a conexão e tente de novo." : "A área não foi encontrada. Ela pode ter sido excluída em outra aba.");
          return;
        }
        if (course.thumbnail_url && course.thumbnail_url !== thumbnail) void removeCover(course.thumbnail_url, user.id);
        toast.success("Detalhes salvos.");
        onSaved?.({ id: course.id, ...fields });
        onOpenChange(false);
        return;
      }

      const { data, error } = await supabase.from("courses").insert({ ...fields, user_id: user.id, is_published: false }).select().maybeSingle();
      if (error || !data) {
        void discardUploadedCover(uploaded.path);
        setFailure("Não foi possível criar a área. Confira a conexão e tente de novo.");
        return;
      }
      let modulesFailed = false;
      if (template.modules.length > 0) {
        const { error: modErr } = await supabase.from("modules").insert(template.modules.map((t, i) => ({ course_id: data.id, title: t, sort_order: i })));
        modulesFailed = !!modErr;
      }
      if (modulesFailed) toast.warning("A área foi criada, mas os módulos do modelo não foram salvos. Crie os módulos no construtor.");
      else toast.success("Área criada como rascunho.");
      onSaved?.({ id: data.id, ...fields });
      onOpenChange(false);
      navigate(`/vendas/conteudo/${data.id}/builder`);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const initialLetter = (title.trim() || "A").charAt(0).toUpperCase();

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => { if (next) onOpenChange(true); else void close(); }}>
        <DialogContent className={dialogBox("wide")} onOpenAutoFocus={focusWithoutKeyboard} onPointerDownOutside={(e) => { if (dirty) e.preventDefault(); }}>
          <DialogHead
            icon={<GraduationCap className="h-5 w-5" />}
            title={editing ? "Detalhes da área" : "Nova área de membros"}
            subtitle={editing ? "Nome, capa e o produto que libera o acesso." : "Só o nome é obrigatório. Módulos e aulas você monta em seguida, no construtor."}
          />
          <form className="flex min-h-0 flex-1 flex-col" noValidate onSubmit={(e) => void submit(e)}>
            <div className="ma-split">
              <DialogBody>
                <FormField id="cd-title" label="Nome da área" error={errors.title} hint={`É o nome que o aluno vê ao entrar. ${title.length} de ${MAX_COURSE_TITLE}.`}>
                  <input
                    className="vp-field" {...fieldAria("cd-title", errors.title, true)} value={title} autoComplete="off" maxLength={MAX_COURSE_TITLE}
                    placeholder="Ex.: Método de vendas em 30 dias"
                    onChange={(e) => { setTitle(e.target.value); if (errors.title) setErrors((x) => ({ ...x, title: undefined })); }}
                  />
                </FormField>

                <FormField id="cd-description" label="Descrição curta" optional hint={`Uma ou duas frases sobre o que o aluno vai aprender. ${description.length} de ${MAX_COURSE_DESCRIPTION}.`}>
                  <textarea className="vp-field resize-none leading-relaxed" {...fieldAria("cd-description", null, true)} rows={3} maxLength={MAX_COURSE_DESCRIPTION} value={description} onChange={(e) => setDescription(e.target.value)} />
                </FormField>

                <div className="grid grid-cols-[minmax(0,1fr)] gap-5 md:grid-cols-[repeat(2,minmax(0,1fr))]">
                  <FormField id="cd-product" label="Produto vinculado" hint={product ? "Quem comprou ou comprar este produto recebe o acesso." : "Sem produto, nenhuma compra libera o acesso. Dá para vincular depois."}>
                    <Select value={productId || "none"} onValueChange={(v) => setProductId(v === "none" ? "" : v)}>
                      <SelectTrigger id="cd-product" aria-describedby="cd-product-msg" className="vp-r16 h-12 border-border bg-background px-4 text-[15px]"><SelectValue /></SelectTrigger>
                      <SelectContent collisionPadding={16} className="max-h-72">
                        <SelectItem value="none">Nenhum por enquanto</SelectItem>
                        {products.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}, {brl(p.price)}{p.status && p.status !== "active" ? " (fora do ar)" : ""}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </FormField>
                  <FormField id="cd-category" label="Categoria">
                    <Select value={category} onValueChange={setCategory}>
                      <SelectTrigger id="cd-category" className="vp-r16 h-12 border-border bg-background px-4 text-[15px]"><SelectValue /></SelectTrigger>
                      <SelectContent collisionPadding={16} className="max-h-72">
                        {!categoryKnown && category && <SelectItem value={category}>{getCategoryLabel(category)}</SelectItem>}
                        {COURSE_CATEGORIES.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </FormField>
                </div>
                {products.length === 0 && (
                  <p className="-mt-3 text-[13px] leading-snug text-muted-foreground">Você ainda não tem produto. Crie um em Produtos e vincule aqui depois.</p>
                )}

                <div>
                  <p className="mb-2 text-[13.5px] font-semibold text-foreground">Capa <span className="ml-1 text-[12.5px] font-medium text-muted-foreground">opcional</span></p>
                  <input ref={fileInput} type="file" accept={COVER_ACCEPT} className="hidden" aria-label="Escolher imagem da capa" onChange={(e) => { const f = e.target.files?.[0]; if (f) pickCover(f); e.target.value = ""; }} />
                  <div className="flex flex-wrap items-center gap-4">
                    <button
                      type="button" onClick={() => fileInput.current?.click()} disabled={busy}
                      onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) pickCover(f); }}
                      aria-label={cover.preview ? "Trocar a capa" : "Escolher a capa"}
                      className="ma-cover-pick vp-r16"
                    >
                      {cover.preview ? <img src={cover.preview} alt="" className="h-full w-full object-cover" /> : <ImagePlus className="h-6 w-6" />}
                    </button>
                    <div className="min-w-0 flex-1 space-y-2">
                      <p className="text-[13px] leading-snug text-muted-foreground">Imagem horizontal (16:9) em JPG, PNG ou WebP, até 5 MB. Sobe quando você salvar.</p>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" className="vp-ghost h-10 px-4 text-[13.5px]" onClick={() => fileInput.current?.click()} disabled={busy}>{cover.preview ? "Trocar imagem" : "Escolher imagem"}</button>
                        {cover.preview && (
                          <button type="button" className="vp-ghost h-10 px-4 text-[13.5px] !text-destructive" disabled={busy} onClick={() => { releaseBlob(); setCover({ file: null, preview: null }); }}>
                            <Trash2 className="h-4 w-4" />Remover capa
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                  {errors.cover && <p role="alert" className="mt-2 text-[12.5px] font-medium text-destructive">{errors.cover}</p>}
                </div>

                {!editing && (
                  <div>
                    <p id="cd-starter" className="mb-2 text-[13.5px] font-semibold text-foreground">Como começar</p>
                    <ChoiceGrid<StarterId> label="Estrutura inicial" value={starter} onChange={setStarter} options={STARTER_TEMPLATES.map((t) => ({ value: t.id, label: t.name, description: t.description }))} />
                    <p className="mt-2 text-[12.5px] leading-snug text-muted-foreground">Os módulos do modelo nascem vazios; renomeie, reordene ou apague no construtor.</p>
                  </div>
                )}
              </DialogBody>

              {/* Como o aluno vê a área. Repete o formulário, por isso fica fora da leitura de tela. */}
              <aside className="ma-split-pane" aria-hidden="true">
                <p className="ma-pv-eyebrow">Como o aluno vê</p>
                <div className="ma-pv-card">
                  <div className="ma-pv-cover" style={cover.preview ? { backgroundImage: `url("${cover.preview.replace(/"/g, "%22")}")` } : undefined}>
                    {!cover.preview && <span>{initialLetter}</span>}
                  </div>
                  <div className="ma-pv-body">
                    <p className="ma-pv-title">{title.trim() || "Nome da sua área"}</p>
                    <p className="ma-pv-desc">{description.trim() || "A descrição curta aparece aqui, logo abaixo do nome."}</p>
                    <div className="ma-pv-bar"><i /></div>
                    <p className="ma-pv-meta">0% concluído</p>
                  </div>
                </div>
                {!editing && template.modules.length > 0 && (
                  <ol className="ma-pv-mods">
                    {template.modules.map((m, i) => <li key={m}><b>{i + 1}</b><span>{m}</span></li>)}
                  </ol>
                )}
                <p className={cn("ma-pv-access", !product && "ma-pv-warn")}>
                  {product ? <>Quem compra <b>{product.name}</b> recebe o acesso.</> : "Sem produto vinculado, ninguém recebe o acesso pela compra."}
                </p>
              </aside>
            </div>
            {failure && <DialogError>{failure}</DialogError>}
            <DialogFoot>
              <button type="button" className="vp-ghost !h-12 justify-center" disabled={busy} onClick={() => void close()}>Cancelar</button>
              <button type="submit" className="vp-cta !h-12 justify-center sm:min-w-[180px]" disabled={busy}>
                {busy ? (editing ? "Salvando…" : "Criando…") : editing ? "Salvar detalhes" : "Criar área"}
              </button>
            </DialogFoot>
          </form>
        </DialogContent>
      </Dialog>
      {confirmDialog}
    </>
  );
}
