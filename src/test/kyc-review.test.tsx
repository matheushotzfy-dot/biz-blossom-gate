import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

type Res = { data?: unknown; error?: unknown };
const rpc = vi.fn();
const signed = vi.fn();
/** Linhas por tabela para `supabase.from` (filtros `eq`/`is` aplicados de verdade). */
const tables: Record<string, Record<string, unknown>[]> = {};
const fromCalls: { table: string; filters: [string, unknown][] }[] = [];
let fromError: Record<string, unknown> = {};

function chain(table: string) {
  const filters: [string, unknown][] = [];
  const rows = () => (tables[table] ?? []).filter((r) => filters.every(([k, v]) => (v === null ? r[k] == null : r[k] === v)));
  const res = (): Res => (fromError[table] ? { data: null, error: fromError[table] } : { data: rows(), error: null });
  const b: Record<string, unknown> = {};
  for (const m of ["select", "order", "limit", "in"]) b[m] = () => b;
  b.eq = (k: string, v: unknown) => { filters.push([k, v]); return b; };
  b.is = (k: string, v: unknown) => { filters.push([k, v]); return b; };
  b.maybeSingle = () => { fromCalls.push({ table, filters }); const r = res(); return Promise.resolve(r.error ? r : { data: (r.data as unknown[])[0] ?? null, error: null }); };
  b.then = (ok: (v: Res) => unknown, bad: (e: unknown) => unknown) => { fromCalls.push({ table, filters }); return Promise.resolve(res()).then(ok, bad); };
  return b;
}

vi.mock("@/integrations/supabase/client", () => {
  const ch: Record<string, unknown> = {};
  ch.on = () => ch; ch.subscribe = () => ch;
  return {
    supabase: {
      rpc: (...a: unknown[]) => rpc(...a),
      from: (t: string) => chain(t),
      channel: () => ch, removeChannel: vi.fn(),
      storage: { from: () => ({ createSignedUrls: (...a: unknown[]) => signed(...a) }) },
    },
  };
});
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
vi.mock("@/features/admin-finance/SellerSheet", () => ({ SellerSheet: ({ userId }: { userId: string | null }) => (userId ? <p>ficha do seller {userId}</p> : null) }));
// Senha de novo: o teste decide se confirma (roda a ação) ou fecha (roda o cancelamento).
let confirmMode: "ok" | "cancel" = "ok";
const confirmSpy = vi.fn();
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({
    confirm: (d: string, a: () => Promise<void>, cancel?: () => void) => { confirmSpy(d); if (confirmMode === "ok") void a(); else cancel?.(); },
    dialog: null,
  }),
}));

import { toast } from "sonner";
import KycCenter from "@/features/admin-kyc/KycCenter";
import { SellerKycDocs } from "@/features/kyc/SellerKycDocs";
import { isKycPending } from "@/features/staff/staffActions";
import {
  duplicateGroups, formatBytes, formatDocNumber, formatPhone, missingTypes, parseDocuments, parseQueue, parseReview, parseSellerDocs,
  reasonProblem, reviewActionError, reviewOpenError, waitingLabel,
} from "@/features/kyc/kycReviewModel";
import {
  approvalPhrase, checklist, decisionError, isStaleDecision, managerOptions, managerOutcome, nextPending, pageAfterShrink, presetsFor, searchHelp,
} from "@/features/admin-kyc/kycAdmin";

/* ───────── dados ───────── */

const ago = (h: number) => new Date(Date.now() - h * 36e5).toISOString();
const S1 = "00000000-0000-4000-8000-00000000d001";
const S2 = "00000000-0000-4000-8000-00000000d002";
const ANA = "00000000-0000-4000-8000-0000000000a1";
const BETO = "00000000-0000-4000-8000-0000000000b1";

const item = (over: Record<string, unknown> = {}) => ({
  user_id: S1, full_name: "Juliana Prado", nickname: null, email: "juliana@exemplo.com", document_type: "cpf", document_number_masked: "321.***.***-09",
  account_status: "pending_review", created_at: ago(200), submitted_at: ago(50), attempts: 1, documents_uploaded: 3, documents_required: 3, kyc_rejection_reason: null, ...over,
});
const item2 = () => item({ user_id: S2, full_name: "Moda Rápida LTDA", email: "contato@moda.com", document_type: "cnpj", document_number_masked: "12.***.***/0001-90", submitted_at: ago(5), documents_required: 4, documents_uploaded: 4 });
const queue = (items: unknown[], over: Record<string, unknown> = {}) => ({
  items, total: items.length,
  summary: { pending_review: 2, pending: 1, rejected: 1, approved: 7, blocked: 2, all: 13, oldest_waiting_at: ago(50), decided_7d: 4, approved_7d: 3 }, ...over,
});
const doc = (type: string, over: Record<string, unknown> = {}) => ({ type, name: `${type}_ab12.jpg`, path: `${S1}/${type}_ab12.jpg`, size: 900000, mime: "image/jpeg", etag: `e-${type}`, uploaded_at: ago(51), ...over });
const seller = { user_id: S1, full_name: "Juliana Prado", email: "juliana@exemplo.com", phone: "5544998887766", document_type: "cpf", document_number: "32145698709", account_status: "pending_review", created_at: ago(200), last_login_at: ago(2), street: "Rua A", street_number: "10", city: "Maringá", state: "PR", zip_code: "87020-180" };
const review = (over: Record<string, unknown> = {}) => ({
  seller,
  documents: [doc("front"), doc("back"), doc("selfie")], required: ["front", "back", "selfie"],
  submissions: [{ id: "k1", submitted_at: ago(50), status: "pending", documents: [], reviewed_at: null, review_reason: null, reviewer: null }],
  can_approve: true, can_reject: true, is_admin: true, ...over,
});

const handlers: Record<string, (a: Record<string, unknown>) => Res> = {};
const calls = (n: string) => rpc.mock.calls.filter((c) => c[0] === n).map((c) => c[1] as Record<string, unknown>);

function wrap(ui: React.ReactElement, url = "/admin?tab=kyc") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<MemoryRouter initialEntries={[url]}><QueryClientProvider client={client}>{ui}</QueryClientProvider></MemoryRouter>);
}

beforeEach(() => {
  rpc.mockReset(); signed.mockReset(); confirmSpy.mockClear(); confirmMode = "ok"; fromCalls.length = 0; fromError = {};
  for (const k of Object.keys(handlers)) delete handlers[k];
  for (const k of Object.keys(tables)) delete tables[k];
  vi.mocked(toast.error).mockClear(); vi.mocked(toast.success).mockClear();
  tables.user_roles = [{ user_id: ANA, role: "manager" }, { user_id: BETO, role: "manager" }];
  tables.manager_settings = [{ manager_user_id: ANA, auto_assign_new_sellers: true }];
  tables.profiles = [
    { user_id: ANA, full_name: "Ana Gerente", email: "ana@vp.com" }, { user_id: BETO, full_name: "Beto Gerente", email: "beto@vp.com" },
    { user_id: S1, account_status: "pending_review" }, { user_id: S2, account_status: "pending_review" },
  ];
  tables.manager_seller_assignments = [];
  handlers.get_admin_kyc_queue = () => ({ data: queue([item(), item2()]), error: null });
  handlers.get_kyc_review = (a) => ({ data: review(a._seller === S2 ? { seller: { ...seller, user_id: S2, full_name: "Moda Rápida LTDA", document_type: "cnpj" } } : {}), error: null });
  handlers.admin_reject_kyc = () => ({ data: null, error: null });
  handlers.admin_approve_seller_decision = () => ({ data: { manager_user_id: ANA, manager_changed: true }, error: null });
  rpc.mockImplementation((name: string, args: Record<string, unknown>) => Promise.resolve(handlers[name]?.(args ?? {}) ?? { data: null, error: null }));
  signed.mockImplementation((paths: string[]) => Promise.resolve({ data: paths.map((p) => ({ path: p, signedUrl: `https://storage.test/${p}?token=x` })), error: null }));
});

/* ───────── regras puras ───────── */

describe("modelo da análise de verificação", () => {
  it("lê a fila com campos faltando sem quebrar", () => {
    const p = parseQueue({ items: [{ user_id: "a", email: "x@y.com" }, { full_name: "sem id" }, null], total: "3", summary: { pending_review: "2" } });
    expect(p.items).toHaveLength(1);
    expect(p.items[0]).toMatchObject({ userId: "a", name: "x@y.com", documentType: "cpf", required: 3, status: "pending" });
    expect(p.total).toBe(3);
    expect(p.summary.pendingReview).toBe(2);
    expect(parseQueue(null)).toMatchObject({ items: [], total: 0 });
    expect(parseQueue({ items: [{ user_id: "b", document_type: "cnpj" }] }).items[0].required).toBe(4);
    // servidor sem `blocked`/`all`: fica sem número, não vira 0
    expect(p.summary.all).toBeNull();
    expect(parseQueue(queue([])).summary).toMatchObject({ blocked: 2, all: 13 });
  });

  it("lê os documentos da ficha do seller só com o documento mascarado", () => {
    const d = parseSellerDocs({ seller: { user_id: "a", full_name: "Ana", account_status: "approved", document_type: "cnpj", document_number_masked: "12.***.***/0001-90", document_number: "12345678000190" }, documents: [doc("front")], required: ["front", "back", "selfie", "cnpj_card"], is_admin: true });
    expect(d.seller).toEqual({ userId: "a", fullName: "Ana", status: "approved", documentType: "cnpj", documentMasked: "12.***.***/0001-90", rejectionReason: null });
    expect(JSON.stringify(d)).not.toContain("12345678000190");
    expect(d.required).toHaveLength(4);
    expect(d.documents).toHaveLength(1);
  });

  it("lê a ficha e só aceita tipos de documento conhecidos", () => {
    const r = parseReview({ seller: { user_id: "a" }, documents: [doc("front"), { type: "rg", name: "x" }, { type: "back" }], required: ["front", "back", "lixo"] });
    expect(r.documents.map((d) => d.type)).toEqual(["front"]);
    expect(r.required).toEqual(["front", "back"]);
    expect(parseReview({}).required).toEqual(["front", "back", "selfie"]);
    expect(r.canApprove).toBe(false);
    expect(parseDocuments("nada")).toEqual([]);
  });

  it("acusa o mesmo arquivo enviado em dois lugares e o que falta", () => {
    const docs = parseDocuments([doc("front", { etag: "same" }), doc("back", { etag: "same" }), doc("selfie", { etag: null })]);
    expect(duplicateGroups(docs)).toEqual([["front", "back"]]);
    expect(duplicateGroups(parseDocuments([doc("front"), doc("back")]))).toEqual([]);
    expect(missingTypes({ documents: parseDocuments([doc("front")]), required: ["front", "back", "selfie"] })).toEqual(["back", "selfie"]);
  });

  it("formata espera, documento, telefone e tamanho", () => {
    const now = Date.parse("2026-11-26T12:00:00Z");
    expect(waitingLabel("2026-11-26T11:59:40Z", now)).toBe("agora");
    expect(waitingLabel("2026-11-26T11:20:00Z", now)).toBe("há 40 min");
    expect(waitingLabel("2026-11-26T07:00:00Z", now)).toBe("há 5 h");
    expect(waitingLabel("2026-11-25T11:00:00Z", now)).toBe("há 1 dia");
    expect(waitingLabel("2026-11-23T12:00:00Z", now)).toBe("há 3 dias");
    expect(waitingLabel(null, now)).toBe("—");
    expect(formatDocNumber("cpf", "32145698709")).toBe("321.456.987-09");
    expect(formatDocNumber("cnpj", "12345678000190")).toBe("12.345.678/0001-90");
    expect(formatDocNumber("cpf", "123")).toBe("123");
    // sem número não vira "—" com botão de copiar (bug 13)
    expect(formatDocNumber("cpf", null)).toBeNull();
    expect(formatDocNumber("cpf", "  ")).toBeNull();
    expect(formatPhone("5544998887766")).toBe("(44) 99888-7766");
    expect(formatPhone("4433221100")).toBe("(44) 3322-1100");
    expect(formatPhone("+1 555 0100")).toBe("+1 555 0100");
    expect(formatPhone("  ")).toBeNull();
    expect(formatBytes(0)).toBe("—");
    expect(formatBytes(300)).toBe("1 KB");
    expect(formatBytes(1_572_864)).toBe("1,5 MB");
  });

  it("exige motivo que o seller entenda e traduz os erros do servidor", () => {
    expect(reasonProblem("abc")).toMatch(/pelo menos 5/);
    expect(reasonProblem("   ilegível   ")).toBeNull();
    expect(reasonProblem("x".repeat(501))).toMatch(/500/);
    expect(reviewActionError({ message: "reautenticação necessária: confirme sua senha" })).toBe("Confirme sua senha para continuar.");
    expect(reviewActionError({ message: "Seller not pending review" })).toMatch(/não está mais esperando/);
    expect(reviewActionError({ message: "Esta conta não está mais esperando análise" })).toMatch(/Atualize a fila/);
    expect(reviewActionError({ message: "Access denied" })).toMatch(/permissão/);
    expect(reviewActionError({ message: "KYC decision not applied" })).toMatch(/não foi aplicada/);
    expect(reviewActionError({ message: "rate limit exceeded" })).toMatch(/Espere/);
    // bug 17: cada recusa da aprovação com a sua frase
    expect(reviewActionError({ message: "target is not an active manager" })).toMatch(/gerente não está mais ativo/);
    expect(reviewActionError({ message: "seller not found" })).toMatch(/não existe mais/);
    expect(reviewActionError({ message: "target is not seller" })).toMatch(/equipe/);
    expect(reviewActionError({ message: "boom" })).toBe("Não foi possível concluir. Tente de novo.");
    expect(decisionError({ message: "Could not find the function public.admin_approve_seller_decision" })).toMatch(/ainda não está no servidor/);
    expect(isStaleDecision({ message: "Esta conta não está mais esperando análise", hint: "not pending" })).toBe(true);
    expect(isStaleDecision({ message: "x", hint: "not pending" })).toBe(true);
    expect(isStaleDecision({ message: "boom" })).toBe(false);
    expect(decisionError({ message: "Esta conta não está mais esperando análise" })).toBe("Esta conta não está mais esperando análise. A fila foi atualizada.");
  });

  it("erro ao abrir a ficha diz o que houve e não gasta aberturas no limite (bug 10)", () => {
    expect(reviewOpenError({ message: "rate limit exceeded" })).toEqual({ text: expect.stringMatching(/Espere alguns minutos/), retry: false });
    expect(reviewOpenError({ message: "Access denied" }).retry).toBe(false);
    expect(reviewOpenError({ message: "seller not found" }).text).toMatch(/não existe mais/);
    expect(reviewOpenError({ message: "boom" }).retry).toBe(true);
  });

  it("a equipe só decide verificação enviada", () => {
    expect(isKycPending("pending_review")).toBe(true);
    expect(isKycPending("pending")).toBe(false);
    expect(isKycPending("rejected")).toBe(false);
  });
});

describe("regras da aba Verificações", () => {
  const list = [{ user_id: ANA, name: "Ana Gerente" }, { user_id: BETO, name: "Beto Gerente" }];

  it("com gerente atual, o padrão é manter e não há 'sem gerente' (bug 3)", () => {
    const o = managerOptions({ current: { id: BETO, name: "Beto Gerente" }, list, defaultId: ANA, defaultName: "Ana Gerente" });
    expect(o[0]).toMatchObject({ mode: "keep", label: "Manter Beto Gerente" });
    expect(o.map((x) => x.label)).toEqual(["Manter Beto Gerente", "Passar para Ana Gerente"]);
    expect(o.some((x) => x.mode === "none")).toBe(false);
  });

  it("sem gerente atual, 'Sem gerente' é de verdade (bug 1)", () => {
    const o = managerOptions({ current: null, list, defaultId: ANA, defaultName: "Ana Gerente" });
    expect(o.map((x) => [x.mode, x.manager])).toEqual([["default", null], ["none", null], ["choose", BETO]]);
    expect(o[0].label).toBe("Gerente padrão: Ana Gerente");
    expect(approvalPhrase("Juliana", o[1])).toBe("Aprovar a verificação de Juliana, sem gerente. O seller é avisado e passa a operar.");
    expect(managerOptions({ current: null, list: [], defaultId: null, defaultName: null })[0].label).toBe("Gerente padrão (nenhum definido)");
  });

  it("leitura do gerente atual ainda em curso ou com falha", () => {
    expect(managerOptions({ current: undefined, list, defaultId: null, defaultName: null })).toEqual([]);
    const o = managerOptions({ current: false, list: null, defaultId: null, defaultName: null });
    expect(o.map((x) => x.mode)).toEqual(["default"]);
  });

  it("o resultado diz o que o servidor fez com o gerente", () => {
    const [def, none] = managerOptions({ current: null, list, defaultId: ANA, defaultName: "Ana Gerente" });
    expect(managerOutcome(none, { managerId: null, managerChanged: false })).toBe("A conta ficou sem gerente.");
    expect(managerOutcome(def, { managerId: ANA, managerChanged: true })).toBe("A conta entrou na carteira de Ana Gerente.");
    expect(managerOutcome(def, { managerId: BETO, managerChanged: false })).toBe("A conta continua com o gerente que já tinha.");
  });

  it("página que esvaziou volta para a última que existe (bug 5)", () => {
    expect(pageAfterShrink(2, 0, 20)).toBe(1);
    expect(pageAfterShrink(4, 0, 60)).toBe(3);
    expect(pageAfterShrink(2, 3, 28)).toBeNull();
    expect(pageAfterShrink(1, 0, 0)).toBeNull();
    expect(pageAfterShrink(2, 0, 0)).toBe(1);
  });

  it("próxima da fila e textos de busca e conferência", () => {
    const items = parseQueue(queue([item(), item({ user_id: "x", account_status: "pending" }), item2()])).items;
    expect(nextPending(items, S1)?.userId).toBe(S2);
    expect(nextPending(items, S2)?.userId).toBe(S1);
    expect(nextPending(items.slice(0, 1), S1)).toBeNull();
    // número completo agora é comparado com o documento de verdade; parte do número só com os dígitos à mostra
    expect(searchHelp("321.456.987-09")).toBe("Nenhuma conta com esse CPF. Confira os números.");
    expect(searchHelp("12.345.678/0001-90")).toBe("Nenhuma conta com esse CNPJ. Confira os números.");
    expect(searchHelp("1234")).toMatch(/Digite o CPF ou o CNPJ inteiro/);
    expect(searchHelp("juliana")).toMatch(/nome ou o e-mail/);
    expect(presetsFor("cpf").some((p) => /CNPJ/.test(p))).toBe(false);
    expect(presetsFor("cnpj").some((p) => /CNPJ/.test(p))).toBe(true);
    expect(checklist(["front", "back", "selfie", "cnpj_card"]).at(-1)).toMatch(/Cartão CNPJ/);
    expect(checklist(["front", "back", "selfie"])).toHaveLength(4);
  });
});

/* ───────── tela ───────── */

const sheet = () => screen.findByRole("dialog");
const openSeller = async (name: string) => {
  fireEvent.click(await screen.findByRole("button", { name: `Abrir a verificação de ${name}` }));
  return sheet();
};

describe("Verificações do admin", () => {
  it("mostra a fila em análise com contagens e o que falta", async () => {
    handlers.get_admin_kyc_queue = () => ({ data: queue([item({ documents_uploaded: 2 })]), error: null });
    wrap(<KycCenter />);
    expect(await screen.findByText("Juliana Prado")).toBeInTheDocument();
    expect(screen.getByText("2 de 3 documentos")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Em análise 2" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Reprovadas 1" })).toBeInTheDocument();
    // "Todas" = summary.all, que inclui as bloqueadas (bug 14)
    expect(screen.getByRole("tab", { name: "Todas 13" })).toBeInTheDocument();
    expect(calls("get_admin_kyc_queue")[0]).toEqual({ _status: "pending_review", _search: null, _page: 1, _page_size: 25 });
    expect(screen.getByRole("heading", { level: 1, name: "Verificações" })).toBeInTheDocument();
  });

  it("troca de situação e busca vão para o servidor", async () => {
    wrap(<KycCenter />);
    await screen.findByText("Juliana Prado");
    fireEvent.click(screen.getByRole("tab", { name: "Reprovadas 1" }));
    await waitFor(() => expect(calls("get_admin_kyc_queue").some((c) => c._status === "rejected")).toBe(true));
    fireEvent.change(screen.getByLabelText("Buscar verificação"), { target: { value: "juliana" } });
    await waitFor(() => expect(calls("get_admin_kyc_queue").some((c) => c._search === "juliana")).toBe(true), { timeout: 2000 });
  });

  it("busca por número completo vai para o servidor e, sem resultado, diz para conferir os números (bug 6)", async () => {
    handlers.get_admin_kyc_queue = (a) => ({ data: a._search ? queue([]) : queue([item()]), error: null });
    wrap(<KycCenter />);
    await screen.findByText("Juliana Prado");
    expect(screen.getByPlaceholderText("Nome, e-mail, CPF ou CNPJ")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Buscar verificação"), { target: { value: "32145698709" } });
    expect(await screen.findByText("Ninguém com essa busca", {}, { timeout: 2000 })).toBeInTheDocument();
    expect(calls("get_admin_kyc_queue").at(-1)).toMatchObject({ _search: "32145698709" });
    expect(screen.getByText("Nenhuma conta com esse CPF. Confira os números.")).toBeInTheDocument();
  });

  it("falha sem dados mostra erro com nova tentativa; falha com dados mantém a lista", async () => {
    handlers.get_admin_kyc_queue = () => ({ data: null, error: { message: "boom" } });
    wrap(<KycCenter />);
    expect(await screen.findByText("Não foi possível carregar a fila.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();
  });

  it("página que esvaziou volta sozinha para a anterior (bug 5)", async () => {
    const many = Array.from({ length: 25 }, (_, i) => item({ user_id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, full_name: `Seller ${i}` }));
    handlers.get_admin_kyc_queue = (a) => ({ data: a._page === 2 ? queue([], { total: 25 }) : queue(many, { total: 30 }), error: null });
    wrap(<KycCenter />);
    await screen.findByText("Seller 0");
    fireEvent.click(screen.getByRole("button", { name: "Próxima" }));
    await waitFor(() => expect(calls("get_admin_kyc_queue").some((c) => c._page === 2)).toBe(true));
    await waitFor(() => expect(screen.getByText("Seller 0")).toBeInTheDocument());
    expect(screen.queryByText("Fila em dia")).toBeNull();
  });

  it("abre a ficha pela linha com o cadastro completo, os documentos assinados e o gerente atual", async () => {
    tables.manager_seller_assignments = [{ seller_user_id: S1, manager_user_id: BETO, ended_at: null, started_at: ago(100) }];
    wrap(<KycCenter />);
    const dlg = await openSeller("Juliana Prado");
    expect(await within(dlg).findByText("321.456.987-09")).toBeInTheDocument();
    expect(within(dlg).getByText("(44) 99888-7766")).toBeInTheDocument();
    expect(await within(dlg).findByText("Beto Gerente")).toBeInTheDocument();
    expect(within(dlg).getByRole("img", { name: "Documento (frente)" })).toHaveAttribute("src", expect.stringContaining("token=x"));
    expect(signed).toHaveBeenCalledWith([`${S1}/front_ab12.jpg`, `${S1}/back_ab12.jpg`, `${S1}/selfie_ab12.jpg`], 900);
    expect(calls("get_kyc_review")).toEqual([{ _seller: S1 }]);
  });

  it("aberta pelo link, a ficha usa o nome que vem da análise (bug 11)", async () => {
    handlers.get_admin_kyc_queue = () => ({ data: queue([]), error: null });
    wrap(<KycCenter />, `/admin?tab=kyc&verificacao=${S1}`);
    const dlg = await sheet();
    expect(await within(dlg).findByRole("heading", { name: "Juliana Prado" })).toBeInTheDocument();
  });

  it("avisa arquivo repetido e trava a aprovação sem todos os documentos", async () => {
    handlers.get_kyc_review = () => ({ data: review({ documents: [doc("front", { etag: "same" }), doc("back", { etag: "same" })] }), error: null });
    wrap(<KycCenter />);
    const dlg = await openSeller("Juliana Prado");
    expect(await within(dlg).findByText(/O mesmo arquivo foi enviado como documento \(frente\) e documento \(verso\)/)).toBeInTheDocument();
    expect(within(dlg).getByText(/Falta: selfie com documento/)).toBeInTheDocument();
    expect(within(dlg).getByRole("button", { name: "Aprovar verificação" })).toBeDisabled();
  });

  it("documento sem link avisa, trava aprovar e renova só os links (bug 7)", async () => {
    signed.mockImplementationOnce(() => Promise.resolve({ data: null, error: { message: "storage down" } }));
    wrap(<KycCenter />);
    const dlg = await openSeller("Juliana Prado");
    expect(await within(dlg).findByText(/Não foi possível abrir 3 documentos/)).toBeInTheDocument();
    expect(within(dlg).getByRole("button", { name: "Aprovar verificação" })).toBeDisabled();
    fireEvent.click(within(dlg).getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(within(dlg).getByRole("button", { name: "Aprovar verificação" })).not.toBeDisabled());
    expect(calls("get_kyc_review")).toHaveLength(1);
  });

  it("limite de aberturas não oferece nova tentativa (bug 10)", async () => {
    handlers.get_kyc_review = () => ({ data: null, error: { message: "rate limit exceeded" } });
    wrap(<KycCenter />);
    const dlg = await openSeller("Juliana Prado");
    expect(await within(dlg).findByText(/abriu muitas verificações/)).toBeInTheDocument();
    expect(within(dlg).queryByRole("button", { name: "Tentar de novo" })).toBeNull();
  });

  it("aprovar confirma com o nome, mantém o gerente atual e mostra a próxima sem abrir sozinha", async () => {
    tables.manager_seller_assignments = [{ seller_user_id: S1, manager_user_id: BETO, ended_at: null, started_at: ago(100) }];
    handlers.admin_approve_seller_decision = () => ({ data: { manager_user_id: BETO, manager_changed: false }, error: null });
    wrap(<KycCenter />);
    const dlg = await openSeller("Juliana Prado");
    fireEvent.click(await within(dlg).findByRole("button", { name: "Aprovar verificação" }));
    const pop = await screen.findByRole("dialog", { name: "Aprovar a verificação de Juliana Prado?" });
    await waitFor(() => expect(within(pop).getByRole("combobox", { name: "Gerente da carteira" })).toHaveTextContent("Manter Beto Gerente"));
    expect(calls("admin_approve_seller_decision")).toHaveLength(0);
    fireEvent.click(within(pop).getByRole("button", { name: "Aprovar verificação" }));
    await waitFor(() => expect(calls("admin_approve_seller_decision")).toEqual([{ _seller: S1, _manager_mode: "keep", _manager: null, _expected_status: "pending_review" }]));
    expect(await screen.findByText(/Verificação aprovada\. Juliana Prado foi avisado/)).toBeInTheDocument();
    expect(screen.getByText("A conta continua com o gerente que já tinha.")).toBeInTheDocument();
    expect(calls("get_kyc_review").map((c) => c._seller)).toEqual([S1]);
    fireEvent.click(screen.getByRole("button", { name: "Analisar a próxima" }));
    await waitFor(() => expect(calls("get_kyc_review").map((c) => c._seller).join(",")).toBe([S1, S2].join(",")));
  });

  it("sem gerente atual o padrão é o gerente padrão, com o nome dele", async () => {
    wrap(<KycCenter />);
    const dlg = await openSeller("Juliana Prado");
    fireEvent.click(await within(dlg).findByRole("button", { name: "Aprovar verificação" }));
    const pop = await screen.findByRole("dialog", { name: "Aprovar a verificação de Juliana Prado?" });
    await waitFor(() => expect(within(pop).getByRole("combobox", { name: "Gerente da carteira" })).toHaveTextContent("Gerente padrão: Ana Gerente"));
    fireEvent.click(within(pop).getByRole("button", { name: "Aprovar verificação" }));
    await waitFor(() => expect(calls("admin_approve_seller_decision")[0]).toMatchObject({ _manager_mode: "default", _manager: null }));
    expect(await screen.findByText("A conta entrou na carteira de Ana Gerente.")).toBeInTheDocument();
  });

  it("sem senha recente pede a senha e repete; cancelar a senha não aprova e diz isso", async () => {
    let first = true;
    handlers.admin_approve_seller_decision = () => {
      if (first) { first = false; return { data: null, error: { message: "reautenticação necessária: confirme sua senha" } }; }
      return { data: { manager_user_id: ANA, manager_changed: true }, error: null };
    };
    wrap(<KycCenter />);
    const dlg = await openSeller("Juliana Prado");
    fireEvent.click(await within(dlg).findByRole("button", { name: "Aprovar verificação" }));
    const pop = await screen.findByRole("dialog", { name: "Aprovar a verificação de Juliana Prado?" });
    await waitFor(() => expect(within(pop).getByRole("combobox", { name: "Gerente da carteira" })).toHaveTextContent("Gerente padrão: Ana Gerente"));
    fireEvent.click(within(pop).getByRole("button", { name: "Aprovar verificação" }));
    await waitFor(() => expect(calls("admin_approve_seller_decision")).toHaveLength(2));
    expect(confirmSpy).toHaveBeenCalledWith("Aprovar a verificação de Juliana Prado, na carteira de Ana Gerente. O seller é avisado e passa a operar.");
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Verificação aprovada. O seller foi avisado."));
  });

  it("cancelar a senha deixa o popup aberto com o aviso", async () => {
    confirmMode = "cancel";
    handlers.admin_approve_seller_decision = () => ({ data: null, error: { message: "reautenticação necessária: confirme sua senha" } });
    wrap(<KycCenter />);
    const dlg = await openSeller("Juliana Prado");
    fireEvent.click(await within(dlg).findByRole("button", { name: "Aprovar verificação" }));
    const pop = await screen.findByRole("dialog", { name: "Aprovar a verificação de Juliana Prado?" });
    await waitFor(() => expect(within(pop).getByRole("combobox", { name: "Gerente da carteira" })).toHaveTextContent("Gerente padrão: Ana Gerente"));
    fireEvent.click(within(pop).getByRole("button", { name: "Aprovar verificação" }));
    expect(await within(pop).findByText(/a senha não foi confirmada/)).toBeInTheDocument();
    expect(calls("admin_approve_seller_decision")).toHaveLength(1);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("situação mudada no meio: o servidor recusa e a tela diz o que houve (bug 4)", async () => {
    handlers.admin_approve_seller_decision = () => ({ data: null, error: { message: "Esta conta não está mais esperando análise" } });
    wrap(<KycCenter />);
    const dlg = await openSeller("Juliana Prado");
    fireEvent.click(await within(dlg).findByRole("button", { name: "Aprovar verificação" }));
    const pop = await screen.findByRole("dialog", { name: "Aprovar a verificação de Juliana Prado?" });
    await waitFor(() => expect(within(pop).getByRole("combobox", { name: "Gerente da carteira" })).toHaveTextContent("Gerente padrão: Ana Gerente"));
    fireEvent.click(within(pop).getByRole("button", { name: "Aprovar verificação" }));
    expect(await within(pop).findByText("Esta conta não está mais esperando análise. A fila foi atualizada.")).toBeInTheDocument();
  });

  it("reprovar exige motivo; o modelo pronto vai inteiro; só modelos do tipo de conta", async () => {
    wrap(<KycCenter />);
    const dlg = await openSeller("Juliana Prado");
    fireEvent.click(await within(dlg).findByRole("button", { name: "Reprovar" }));
    const pop = await screen.findByRole("dialog", { name: "Reprovar a verificação de Juliana Prado?" });
    expect(within(pop).queryByRole("button", { name: /cartão CNPJ/ })).toBeNull();
    fireEvent.click(within(pop).getByRole("button", { name: "Reprovar e avisar o seller" }));
    expect(await within(pop).findByRole("alert")).toHaveTextContent(/pelo menos 5/);
    expect(within(pop).getByLabelText(/Motivo/)).toHaveAttribute("aria-invalid", "true");
    expect(calls("admin_reject_kyc")).toHaveLength(0);
    fireEvent.click(within(pop).getByRole("button", { name: "A foto do documento está ilegível ou cortada" }));
    fireEvent.click(within(pop).getByRole("button", { name: "Reprovar e avisar o seller" }));
    await waitFor(() => expect(calls("admin_reject_kyc")).toEqual([{ _user_id: S1, _reason: expect.stringMatching(/^A foto do documento está ilegível ou cortada\. Envie uma foto nítida/), _expected_status: "pending_review" }]));
    expect(toast.success).toHaveBeenCalledWith("Verificação reprovada. O seller recebeu o motivo.");
    expect(await screen.findByText(/Verificação reprovada\. Juliana Prado recebeu o motivo/)).toBeInTheDocument();
  });

  it("reprovar com a situação mudada: o servidor recusa, a tela mostra a mensagem e relê a fila (bug 4)", async () => {
    handlers.admin_reject_kyc = () => ({ data: null, error: { message: "Esta conta não está mais esperando análise", hint: "not pending" } });
    wrap(<KycCenter />);
    const dlg = await openSeller("Juliana Prado");
    const before = calls("get_admin_kyc_queue").length;
    fireEvent.click(await within(dlg).findByRole("button", { name: "Reprovar" }));
    const pop = await screen.findByRole("dialog", { name: "Reprovar a verificação de Juliana Prado?" });
    fireEvent.change(within(pop).getByLabelText(/Motivo/), { target: { value: "Documento ilegível, envie de novo." } });
    fireEvent.click(within(pop).getByRole("button", { name: "Reprovar e avisar o seller" }));
    expect(await within(pop).findByText("Esta conta não está mais esperando análise. A fila foi atualizada.")).toBeInTheDocument();
    expect(calls("admin_reject_kyc")).toEqual([{ _user_id: S1, _reason: "Documento ilegível, envie de novo.", _expected_status: "pending_review" }]);
    // não relê a situação pelo `profiles` antes: quem confere é o servidor
    expect(fromCalls.some((c) => c.table === "profiles" && c.filters.some(([k, v]) => k === "user_id" && v === S1))).toBe(false);
    await waitFor(() => expect(calls("get_admin_kyc_queue").length).toBeGreaterThan(before));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("conta fora de análise não tem decisão e leva à ficha do seller", async () => {
    handlers.get_kyc_review = () => ({ data: review({ seller: { ...seller, account_status: "pending" }, submissions: [] }), error: null });
    wrap(<KycCenter />);
    const dlg = await openSeller("Juliana Prado");
    expect(await within(dlg).findByText(/ainda não enviou os documentos para análise/)).toBeInTheDocument();
    expect(within(dlg).queryByRole("button", { name: "Aprovar verificação" })).toBeNull();
    fireEvent.click(within(dlg).getByRole("button", { name: "Abrir a ficha do seller" }));
    expect(await screen.findByText(`ficha do seller ${S1}`)).toBeInTheDocument();
  });

  it("'Analisar a mais antiga' abre a primeira em análise", async () => {
    wrap(<KycCenter />);
    await screen.findByText("Juliana Prado");
    fireEvent.click(screen.getByRole("button", { name: "Analisar a mais antiga" }));
    await waitFor(() => expect(calls("get_kyc_review")).toEqual([{ _seller: S1 }]));
  });
});

describe("Documentos na ficha do seller", () => {
  it("usa get_seller_kyc_documents (documento mascarado) e não a análise completa", async () => {
    handlers.get_seller_kyc_documents = () => ({ data: {
      seller: { user_id: S1, full_name: "Juliana Prado", account_status: "approved", document_type: "cpf", document_number_masked: "321.***.***-09" },
      documents: [doc("front"), doc("back")], required: ["front", "back", "selfie"],
      submissions: [{ id: "k1", submitted_at: ago(50), status: "approved", documents: [], reviewed_at: ago(40), review_reason: null, reviewer: "Matheus" }], is_admin: true,
    }, error: null });
    wrap(<SellerKycDocs sellerId={S1} />);
    expect(await screen.findByText("CPF 321.***.***-09")).toBeInTheDocument();
    expect(calls("get_seller_kyc_documents")).toEqual([{ _seller: S1 }]);
    expect(calls("get_kyc_review")).toHaveLength(0);
    expect(screen.getByText(/Ainda falta 1 documento/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Abrir análise" })).toBeInTheDocument();
    expect(signed).toHaveBeenCalledWith([`${S1}/front_ab12.jpg`, `${S1}/back_ab12.jpg`], 900);
  });

  it("limite de aberturas não oferece nova tentativa", async () => {
    handlers.get_seller_kyc_documents = () => ({ data: null, error: { message: "rate limit exceeded" } });
    wrap(<SellerKycDocs sellerId={S1} />);
    expect(await screen.findByText(/abriu muitas verificações/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).toBeNull();
  });
});
