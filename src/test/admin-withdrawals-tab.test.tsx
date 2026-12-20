import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

type Res = { data?: unknown; error?: unknown; count?: number };
type Row = Record<string, unknown>;
const state = {
  items: [] as Row[],
  pageError: null as unknown,
  check: { ok: true, blockers: [] } as Record<string, unknown>,
  checkError: null as unknown,
  reveal: [] as Res[],
  auto: { data: [] } as Res,
  adjustments: { data: [] } as Res,
  /** Resposta de `admin_reject_withdrawal` por saque; uma lista responde uma vez cada item, na ordem. */
  rejectResults: {} as Record<string, Res | Res[]>,
  proofRpc: [] as Res[],
  proofUpdate: { data: [{ id: "x" }], error: null } as Res,
  rpcOverride: {} as Record<string, Res>,
};
const updates: { payload: Record<string, unknown>; id?: string }[] = [];
const rpc = vi.fn();
const upload = vi.fn();

const groupOf = (s: string) => (["pending", "processing"].includes(s) ? "pending" : ["approved", "completed", "paid"].includes(s) ? "approved" : ["rejected", "failed"].includes(s) ? "rejected" : "other");
/** Imita get_admin_withdrawals_page: filtra tipo e busca, separa por situação, pagina e resume. */
function pageOf(a: Record<string, unknown>) {
  const q = String(a._search ?? "").toLowerCase();
  const base = state.items.filter((w) => (a._type === "all" || w.withdrawal_type === a._type)
    && (!q || String(w.seller_name).toLowerCase().includes(q) || String(w.seller_email).toLowerCase().includes(q) || String(w.id).startsWith(q)));
  const picked = base.filter((w) => a._status === "all" || groupOf(String(w.status)) === a._status)
    .sort((x, y) => Number(groupOf(String(y.status)) === "pending") - Number(groupOf(String(x.status)) === "pending") || String(x.created_at).localeCompare(String(y.created_at)));
  const size = Number(a._page_size), page = Number(a._page);
  const sum = (g: string) => { const r = base.filter((w) => groupOf(String(w.status)) === g); return { count: r.length, amount: r.reduce((n, w) => n + Number(w.amount), 0), fees: r.reduce((n, w) => n + Number(w.fee_amount), 0), net: 0 }; };
  const pend = state.items.filter((w) => groupOf(String(w.status)) === "pending");
  return {
    items: picked.slice((page - 1) * size, page * size), total: picked.length, page, page_size: size,
    summary: { pending: sum("pending"), approved: sum("approved"), rejected: sum("rejected"), other: sum("other") },
    queue: { count: pend.length, amount: pend.reduce((n, w) => n + Number(w.amount), 0), oldest_at: pend.map((w) => String(w.created_at)).sort()[0] ?? null, blocked: pend.filter((w) => w.withdrawal_blocked || w.balance_frozen).length },
    generated_at: new Date().toISOString(),
  };
}
function rpcAnswer(name: string, a: Record<string, unknown>): Res {
  if (state.rpcOverride[name]) return state.rpcOverride[name];
  if (name === "get_admin_withdrawals_page") return state.pageError ? { data: null, error: state.pageError } : { data: pageOf(a), error: null };
  if (name === "admin_crypto_withdrawal_check") return state.checkError ? { data: null, error: state.checkError } : { data: { id: a._id, ...state.check }, error: null };
  if (name === "admin_reject_withdrawal") {
    const r = state.rejectResults[String(a._id)];
    const one = Array.isArray(r) ? r.shift() : r;
    return one ?? { data: { id: a._id, status: "rejected" }, error: null };
  }
  if (name === "admin_set_withdrawal_proof") return state.proofRpc.shift() ?? { data: { id: a._id, payment_proof_url: a._path }, error: null };
  if (name === "admin_reveal_withdrawal_pix_key") return state.reveal.shift() ?? { data: null, error: { message: "sem resposta" } };
  return { data: {}, error: null };
}

function chain(table: string) {
  const f: { eq: [string, unknown][]; mode: "select" | "update"; payload?: Record<string, unknown> } = { eq: [], mode: "select" };
  const result = (): Res => {
    if (table === "withdrawals" && f.mode === "update") {
      const id = f.eq.find(([c]) => c === "id")?.[1] as string;
      updates.push({ payload: f.payload!, id });
      if ("payment_proof_url" in (f.payload ?? {})) return state.proofUpdate;
      return { data: [{ id }], error: null }; // a tela não grava mais direto; se gravar, `updates` mostra
    }
    if (table === "withdrawals") { const id = f.eq.find(([c]) => c === "id")?.[1]; return { data: state.items.find((w) => w.id === id) ?? null, error: null }; }
    if (table === "profiles") return { data: [{ user_id: "adm1", full_name: "Admin Teste", email: "admin@exemplo.com", created_at: ago(900 * 1440) }], error: null };
    if (table === "seller_auto_withdraw") return state.auto;
    if (table === "balance_adjustments") return state.adjustments;
    return { data: [] };
  };
  const c: Record<string, unknown> = {};
  for (const m of ["select", "order", "limit", "gte", "lte", "in"]) c[m] = () => c;
  c.eq = (col: string, v: unknown) => { f.eq.push([col, v]); return c; };
  c.update = (p: Record<string, unknown>) => { f.mode = "update"; f.payload = p; return c; };
  c.maybeSingle = () => Promise.resolve(result());
  c.then = (res: (v: Res) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej);
  return c;
}
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (name: string, a: Record<string, unknown>) => { rpc(name, a); return Promise.resolve(rpcAnswer(name, a)); },
    from: (table: string) => chain(table),
    storage: { from: () => ({ upload: (...a: unknown[]) => upload(...a), createSignedUrl: vi.fn() }) },
  },
}));
const confirmSpy = vi.fn();
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({ confirm: (d: string, a: () => Promise<void>) => { confirmSpy(d); void a(); }, dialog: null }),
}));
const askReason = vi.fn();
vi.mock("@/components/seller-ui/confirm", () => ({ useReason: () => ({ ask: askReason, dialog: null }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "adm1" } }) }));
const logAdminAction = vi.fn();
vi.mock("@/lib/auditLog", () => ({ logAdminAction: (...a: unknown[]) => logAdminAction(...a) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
vi.mock("@/features/admin-settings/SellerPicker", () => ({
  SellerPicker: ({ value, onChange }: { value: { name: string } | null; onChange: (v: unknown) => void }) => (
    value ? <p>Seller escolhido: {value.name}</p>
      : <button type="button" onClick={() => onChange({ user_id: "s1", name: "Marina Duarte", email: "marina@exemplo.com" })}>Escolher Marina</button>
  ),
}));

// A lista suspensa do Radix não abre no jsdom: aqui ela vira um <select> nativo com o mesmo nome.
vi.mock("@/features/admin-ui", async (orig) => {
  const m = await orig<typeof import("@/features/admin-ui")>();
  return {
    ...m,
    FilterSelect: ({ value, onChange, options, label }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; label: string }) => (
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
    ),
  };
});

import { toast } from "sonner";
import AdminWithdrawalsTab from "@/pages/admin/tabs/AdminWithdrawalsTab";
import type { Tables } from "@/integrations/supabase/types";

const ADDRESS = "TW344ozATzAuPFsjBL31kzummpxpVwvPgY";
const HASH = "ab12".repeat(16);
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const SELLERS: Record<string, Row> = {
  s1: { seller_name: "Marina Duarte", seller_email: "marina@exemplo.com", seller_created_at: ago(200 * 1440) },
  s2: { seller_name: "Rafael Souza", seller_email: "rafael@exemplo.com", seller_created_at: ago(5 * 1440) },
};
const wd = (id: string, user_id: string, status: string, amount: number, minutesAgo: number, extra: Row = {}) =>
  ({ id, user_id, status, amount, fee_amount: 5, net_amount: amount - 5, created_at: ago(minutesAgo), withdrawal_type: "pix", origin: "manual", pix_key_id: "pk-order", pix_copy_paste_code: null,
    processed_by: null, processed_at: null, payment_proof_url: null, rejection_reason: null, failure_code: null, account_status: "approved", balance_frozen: false, withdrawal_blocked: false,
    withdrawal_block_reason: null, pix_key_type: "email", pix_key_masked: "ma***@exemplo.com", pix_key_snapshot: true, ...SELLERS[user_id], ...extra });
const crypto = (over: Row = {}) => wd("w9", "s1", "pending", 1000, 10, { withdrawal_type: "crypto", crypto_currency: "USDT", crypto_network: "TRC20", crypto_address: ADDRESS, crypto_amount: 173.35, crypto_rate: 5.48, crypto_tx_hash: null, pix_key_id: null, pix_key_snapshot: false, pix_key_masked: null, ...over });

const onReload = vi.fn();
function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><AdminWithdrawalsTab withdrawals={[]} profiles={[] as Tables<"profiles">[]} onReload={onReload} /></QueryClientProvider>);
}
const table = async () => screen.findByRole("table", { name: "Pedidos de saque" });
const bodyRows = async () => within(await table()).getAllByRole("row").slice(1);
const openSheet = async (name: RegExp) => { fireEvent.click(await screen.findByRole("button", { name })); return screen.findByRole("dialog", { name: /Saque de/ }); };
const calls = (name: string) => rpc.mock.calls.filter((c) => c[0] === name).map((c) => c[1] as Record<string, unknown>);
const pageCalls = () => calls("get_admin_withdrawals_page").filter((a) => a._page_size !== 1);

beforeEach(() => {
  updates.length = 0;
  state.items = [
    wd("w-new", "s1", "pending", 480, 30), wd("w-old", "s2", "pending", 62000, 60 * 50), wd("w-mid", "s1", "pending", 1200, 60 * 6),
    wd("w-done", "s1", "approved", 2300, 60 * 72, { processed_by: "adm1", processed_at: ago(60) }),
  ];
  state.pageError = null;
  state.check = { ok: true, blockers: [] };
  state.checkError = null;
  state.reveal = [];
  state.auto = { data: [] };
  state.adjustments = { data: [] };
  state.rejectResults = {};
  state.proofRpc = [];
  state.proofUpdate = { data: [{ id: "x" }], error: null };
  state.rpcOverride = {};
  rpc.mockReset(); upload.mockReset(); confirmSpy.mockReset(); askReason.mockReset(); logAdminAction.mockReset(); onReload.mockReset();
  vi.mocked(toast.error).mockClear(); vi.mocked(toast.success).mockClear(); vi.mocked(toast.warning).mockClear();
});

describe("fila de saques (paginada no servidor)", () => {
  it("lê a fila pela função do servidor com os parâmetros da tela e mostra os números da fila inteira", async () => {
    renderTab();
    await waitFor(async () => expect(await bodyRows()).toHaveLength(3));
    const first = pageCalls()[0];
    expect(Object.keys(first).sort()).toEqual(["_from", "_page", "_page_size", "_search", "_status", "_to", "_type"]);
    expect(first).toMatchObject({ _status: "pending", _type: "all", _search: null, _page: 1, _page_size: 25 });
    expect(new Date(String(first._from)).getTime()).toBeLessThan(new Date(String(first._to)).getTime());
    // os números do topo vêm da mesma função, sem os filtros da lista
    expect(calls("get_admin_withdrawals_page")).toContainEqual(expect.objectContaining({ _status: "pending", _type: "all", _search: null, _page: 1, _page_size: 1 }));
    const rows = await bodyRows();
    expect(rows[0]).toHaveTextContent("Rafael Souza");
    expect(rows[0]).toHaveTextContent("Valor alto e mais 1");
    expect(rows[1]).toHaveTextContent("Marina Duarte");
    expect(rows[0]).toHaveTextContent("ma***@exemplo.com");
    expect(screen.getByRole("tab", { name: "Pendentes 3" })).toBeInTheDocument();
    expect(await screen.findByText("R$ 63.680,00")).toBeInTheDocument();
    expect(screen.getByText("3 pedidos, de qualquer data")).toBeInTheDocument();
  });

  it("tipo, busca, situação e página vão para o servidor", async () => {
    renderTab();
    await table();
    fireEvent.change(screen.getByRole("combobox", { name: "Filtrar por tipo" }), { target: { value: "crypto" } });
    await waitFor(() => expect(pageCalls().at(-1)).toMatchObject({ _type: "crypto", _page: 1 }));
    fireEvent.change(screen.getByRole("combobox", { name: "Filtrar por tipo" }), { target: { value: "all" } });
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar saque" }), { target: { value: "marina" } });
    await waitFor(() => expect(pageCalls().at(-1)).toMatchObject({ _search: "marina", _type: "all", _page: 1 }), { timeout: 2000 });
    fireEvent.click(screen.getByRole("tab", { name: /Aprovados/ }));
    await waitFor(() => expect(pageCalls().at(-1)).toMatchObject({ _status: "approved", _search: "marina" }));
  });

  it("vai para a próxima página pelo servidor", async () => {
    state.items = Array.from({ length: 30 }, (_, i) => wd(`w${String(i).padStart(2, "0")}`, "s1", "pending", 100 + i, 1000 - i));
    renderTab();
    await waitFor(async () => expect(await bodyRows()).toHaveLength(25));
    fireEvent.click(screen.getByRole("button", { name: /Próxima/ }));
    await waitFor(() => expect(pageCalls().at(-1)).toMatchObject({ _page: 2, _page_size: 25 }));
    await waitFor(async () => expect(await bodyRows()).toHaveLength(5));
  });

  it("filtro de alerta lê a lista toda daquela situação e filtra na tela", async () => {
    renderTab();
    await table();
    fireEvent.change(screen.getByRole("combobox", { name: "Filtrar por alerta" }), { target: { value: "high_value" } });
    await waitFor(() => expect(pageCalls().at(-1)).toMatchObject({ _status: "pending", _page: 1, _page_size: 100 }));
    await waitFor(async () => expect(await bodyRows()).toHaveLength(1));
    expect((await bodyRows())[0]).toHaveTextContent("Rafael Souza");
  });

  it("avisa que aprovar Pix depende da adquirente e não oferece botão de aprovar", async () => {
    renderTab();
    await table();
    expect(screen.getByText(/Saque por Pix só se aprova com uma adquirente/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /aprovar/i })).toBeNull();
  });

  it("sem pendentes, o vazio leva aos decididos em Todos", async () => {
    state.items = state.items.filter((w) => w.status !== "pending");
    renderTab();
    expect(await screen.findByText("Nenhum saque esperando decisão. Os decididos no período estão em Todos.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ver todos" }));
    await waitFor(async () => expect(await bodyRows()).toHaveLength(1));
    expect((await bodyRows())[0]).toHaveTextContent("Aprovado");
  });

  it("falha ao ler a fila mostra a mensagem do servidor, nunca 'nenhum saque'", async () => {
    state.pageError = { message: "período inválido" };
    renderTab();
    expect(await screen.findByText("Não foi possível carregar os saques.")).toBeInTheDocument();
    expect(screen.getAllByText("Período inválido").length).toBeGreaterThan(0);
    expect(screen.queryByText(/Nenhum saque/)).toBeNull();
  });
});

describe("informar envio (cripto)", () => {
  it("seller bloqueado aparece na linha e o Informar envio fica desligado", async () => {
    state.items = [crypto({ withdrawal_blocked: true, withdrawal_block_reason: "Suspeita de fraude" })];
    renderTab();
    const [row] = await bodyRows();
    expect(row).toHaveTextContent("Saque bloqueado");
    expect(within(row).getByRole("button", { name: "Informar envio" })).toBeDisabled();
    const sheet = await openSheet(/Abrir saque de Marina Duarte/);
    expect(sheet).toHaveTextContent("Os saques deste seller estão bloqueados para análise (Suspeita de fraude)");
  });

  it("ao abrir, pergunta ao servidor; com bloqueio mostra o motivo e não deixa marcar como enviado", async () => {
    state.items = [crypto()];
    state.check = { ok: false, blockers: [{ code: "balance_frozen", message: "O saldo desta conta está congelado. Não envie: descongele ou recuse o pedido." }] };
    renderTab();
    const [row] = await bodyRows();
    fireEvent.click(within(row).getByRole("button", { name: "Informar envio" }));
    const dialog = await screen.findByRole("dialog", { name: "Informar o envio em USDT" });
    expect(await within(dialog).findByText(/O saldo desta conta está congelado/)).toBeInTheDocument();
    expect(calls("admin_crypto_withdrawal_check")).toEqual([{ _id: "w9" }]);
    expect(dialog).not.toHaveTextContent(ADDRESS);
    expect(within(dialog).getByLabelText("Hash da transação")).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Marcar como enviado" }));
    expect(calls("admin_complete_crypto_withdrawal")).toEqual([]);
  });

  it("sem bloqueio, mostra o USDT e o endereço exatos e fecha o pedido com o hash", async () => {
    state.items = [crypto()];
    renderTab();
    const [row] = await bodyRows();
    fireEvent.click(within(row).getByRole("button", { name: "Informar envio" }));
    const dialog = await screen.findByRole("dialog", { name: "Informar o envio em USDT" });
    expect(await within(dialog).findByText(ADDRESS)).toBeInTheDocument();
    expect(dialog).toHaveTextContent("173,35 USDT");
    fireEvent.change(within(dialog).getByLabelText("Hash da transação"), { target: { value: HASH } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Marcar como enviado" }));
    await waitFor(() => expect(calls("admin_complete_crypto_withdrawal")).toEqual([{ _id: "w9", _tx_hash: HASH }]));
    await waitFor(() => expect(onReload).toHaveBeenCalled());
  });

  it("se a conferência falha, não mostra o que enviar e deixa tentar de novo", async () => {
    state.items = [crypto()];
    state.checkError = { message: "Failed to fetch" };
    renderTab();
    fireEvent.click(within((await bodyRows())[0]).getByRole("button", { name: "Informar envio" }));
    const dialog = await screen.findByRole("dialog", { name: "Informar o envio em USDT" });
    expect(await within(dialog).findByText(/Não envie o USDT enquanto a conferência não passar/)).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent(ADDRESS);
    state.checkError = null;
    fireEvent.click(within(dialog).getByRole("button", { name: "Tentar de novo" }));
    expect(await within(dialog).findByText(ADDRESS)).toBeInTheDocument();
    expect(calls("admin_crypto_withdrawal_check")).toHaveLength(2);
  });
});

describe("corrigir hash", () => {
  it("na ficha de um cripto enviado: pede o hash certo e o motivo, e chama o servidor", async () => {
    state.items = [wd("w-sent", "s1", "approved", 900, 600, { withdrawal_type: "crypto", crypto_address: ADDRESS, crypto_amount: 156.02, crypto_rate: 5.48, crypto_tx_hash: HASH, processed_at: ago(30), pix_key_snapshot: false })];
    renderTab();
    fireEvent.click(await screen.findByRole("tab", { name: /Aprovados/ }));
    const sheet = await openSheet(/Abrir saque de Marina Duarte/);
    fireEvent.keyDown(within(sheet).getByRole("button", { name: "Mais ações do saque" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Corrigir hash" }));
    const dialog = await screen.findByRole("dialog", { name: "Corrigir o hash do envio" });
    fireEvent.change(within(dialog).getByLabelText("Hash certo"), { target: { value: HASH } });
    fireEvent.change(within(dialog).getByLabelText(/Motivo/), { target: { value: "Colei o hash de outro envio" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Trocar hash" }));
    expect(await within(dialog).findByText("É o mesmo hash que já está no pedido.")).toBeInTheDocument();
    const fixed = "cd34".repeat(16);
    fireEvent.change(within(dialog).getByLabelText("Hash certo"), { target: { value: `0x${fixed.toUpperCase()}` } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Trocar hash" }));
    await waitFor(() => expect(calls("admin_fix_crypto_withdrawal_hash")).toEqual([{ _id: "w-sent", _tx_hash: fixed, _reason: "Colei o hash de outro envio" }]));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringMatching(/Trocar o hash do envio de 156,02 USDT do saque de Marina Duarte/));
  });

  it("erro do servidor aparece no popup", async () => {
    state.items = [wd("w-sent", "s1", "approved", 900, 600, { withdrawal_type: "crypto", crypto_address: ADDRESS, crypto_amount: 156.02, crypto_rate: 5.48, crypto_tx_hash: HASH, processed_at: ago(30) })];
    state.rpcOverride.admin_fix_crypto_withdrawal_hash = { data: null, error: { message: "esse hash já fechou outro saque" } };
    renderTab();
    fireEvent.click(await screen.findByRole("tab", { name: /Aprovados/ }));
    const sheet = await openSheet(/Abrir saque de Marina Duarte/);
    fireEvent.keyDown(within(sheet).getByRole("button", { name: "Mais ações do saque" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Corrigir hash" }));
    const dialog = await screen.findByRole("dialog", { name: "Corrigir o hash do envio" });
    fireEvent.change(within(dialog).getByLabelText("Hash certo"), { target: { value: "cd34".repeat(16) } });
    fireEvent.change(within(dialog).getByLabelText(/Motivo/), { target: { value: "Hash errado" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Trocar hash" }));
    expect(await within(dialog).findByText("Esse hash já fechou outro saque")).toBeInTheDocument();
  });
});

describe("chave Pix do pedido", () => {
  const openPix = async () => { renderTab(); return openSheet(/Abrir saque de Marina Duarte, R\$\s480,00/); };

  it("mostra a máscara do pedido e revela a chave GRAVADA no saque", async () => {
    state.reveal = [{ data: { id: "w-new", available: true, key_type: "email", key_value: "marina.pix@exemplo.com", masked: "ma***@exemplo.com" }, error: null }];
    const sheet = await openPix();
    expect(sheet).toHaveTextContent("ma***@exemplo.com");
    fireEvent.click(within(sheet).getByRole("button", { name: "Ver chave completa" }));
    expect(await within(sheet).findByText("marina.pix@exemplo.com")).toBeInTheDocument();
    expect(calls("admin_reveal_withdrawal_pix_key")).toEqual([{ _id: "w-new" }]);
    expect(calls("admin_reveal_pix_keys")).toEqual([]);
  });

  it("chave removida: avisa e não oferece outra", async () => {
    state.reveal = [{ data: { id: "w-new", available: false, reason: "key_removed" }, error: null }];
    const sheet = await openPix();
    fireEvent.click(within(sheet).getByRole("button", { name: "Ver chave completa" }));
    expect(await within(sheet).findByText(/A chave deste pedido foi removida pelo seller/)).toBeInTheDocument();
  });

  it("pedido sem cópia da chave já abre dizendo que ela foi removida", async () => {
    state.items = [wd("w-new", "s1", "pending", 480, 30, { pix_key_snapshot: false, pix_key_masked: null })];
    const sheet = await openPix();
    expect(within(sheet).getByText(/A chave deste pedido foi removida pelo seller/)).toBeInTheDocument();
    expect(within(sheet).queryByRole("button", { name: "Ver chave completa" })).toBeNull();
  });

  it("o servidor pede a senha: confirma e tenta de novo uma vez", async () => {
    state.reveal = [{ data: null, error: { message: "reautenticação necessária: confirme sua senha" } }, { data: { available: true, key_type: "cpf", key_value: "12345678909" }, error: null }];
    const sheet = await openPix();
    fireEvent.click(within(sheet).getByRole("button", { name: "Ver chave completa" }));
    await waitFor(() => expect(confirmSpy).toHaveBeenCalledWith(expect.stringMatching(/Ver a chave Pix completa do saque de R\$\s480,00/)));
    await waitFor(() => expect(calls("admin_reveal_withdrawal_pix_key")).toHaveLength(2));
    expect(await within(sheet).findByText("123.456.789-09")).toBeInTheDocument();
  });

  it("o limite de revelações aparece com o nome dele", async () => {
    state.reveal = [{ data: null, error: { message: "muitas chaves reveladas em pouco tempo; espere alguns minutos" } }];
    const sheet = await openPix();
    fireEvent.click(within(sheet).getByRole("button", { name: "Ver chave completa" }));
    expect(await within(sheet).findByText(/até 60 a cada 10 minutos/)).toBeInTheDocument();
  });
});

describe("recusar", () => {
  it("um saque: diz que o seller lê o motivo, recusa pela função do servidor (que audita) e atualiza", async () => {
    askReason.mockResolvedValue("Chave Pix em nome de terceiros");
    renderTab();
    const sheet = await openSheet(/Abrir saque de Rafael Souza/);
    fireEvent.click(within(sheet).getByRole("button", { name: "Recusar saque" }));
    await waitFor(() => expect(onReload).toHaveBeenCalled());
    expect(askReason.mock.calls[0][0].description).toMatch(/ele vê este motivo/);
    expect(calls("admin_reject_withdrawal")).toEqual([{ _id: "w-old", _reason: "Chave Pix em nome de terceiros" }]);
    expect(updates).toHaveLength(0);
    expect(logAdminAction).not.toHaveBeenCalled();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("1 saque recusado"));
  });

  it("se o servidor pedir a senha, pede e repete com o mesmo motivo", async () => {
    askReason.mockResolvedValue("Chave Pix em nome de terceiros");
    state.rejectResults = { "w-old": [{ data: null, error: { message: "reautenticação necessária: confirme sua senha" } }] };
    renderTab();
    const sheet = await openSheet(/Abrir saque de Rafael Souza/);
    fireEvent.click(within(sheet).getByRole("button", { name: "Recusar saque" }));
    await waitFor(() => expect(calls("admin_reject_withdrawal")).toHaveLength(2));
    expect(confirmSpy).toHaveBeenCalledWith("Recusar o saque e devolver o valor ao saldo do seller.");
    expect(calls("admin_reject_withdrawal")[1]).toEqual({ _id: "w-old", _reason: "Chave Pix em nome de terceiros" });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("1 saque recusado")));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("no cripto, o pedido de motivo avisa para só recusar se nada foi enviado", async () => {
    state.items = [crypto()];
    askReason.mockResolvedValue(null);
    renderTab();
    const sheet = await openSheet(/Abrir saque de Marina Duarte/);
    fireEvent.click(within(sheet).getByRole("button", { name: "Recusar saque" }));
    await waitFor(() => expect(askReason).toHaveBeenCalled());
    expect(askReason.mock.calls[0][0].description).toMatch(/só recuse se você ainda não enviou o USDT/);
  });

  it("cancelar o motivo não mexe em nada; clique duplo pede o motivo uma vez só", async () => {
    let answer: (v: string | null) => void = () => {};
    askReason.mockReturnValue(new Promise((r) => { answer = r; }));
    renderTab();
    const sheet = await openSheet(/Abrir saque de Rafael Souza/);
    const button = within(sheet).getByRole("button", { name: "Recusar saque" });
    fireEvent.click(button); fireEvent.click(button);
    expect(askReason).toHaveBeenCalledTimes(1);
    await act(async () => { answer(null); });
    expect(updates).toHaveLength(0);
    expect(onReload).not.toHaveBeenCalled();
  });

  it("em lote: conta recusados, já decididos e com erro; o que falhou continua marcado", async () => {
    askReason.mockResolvedValue("Em análise de risco");
    state.rejectResults = { "w-mid": { data: null, error: { message: "este saque já foi decidido" } }, "w-new": { data: null, error: { message: "boom" } } };
    renderTab();
    await table();
    fireEvent.click(await screen.findByRole("button", { name: "Selecionar" }));
    for (const row of await bodyRows()) fireEvent.click(within(row).getByRole("checkbox"));
    expect(screen.getByText(/3 selecionados, R\$\s63\.680,00/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Recusar 3" }));
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    const text = vi.mocked(toast.warning).mock.calls[0][0] as string;
    expect(text).toContain("1 saque recusado");
    expect(text).toContain("1 já tinha sido decidido");
    expect(text).toContain("1 com erro (Boom.)");
    expect(calls("admin_reject_withdrawal").map((a) => a._id).sort()).toEqual(["w-mid", "w-new", "w-old"]);
    expect(logAdminAction).not.toHaveBeenCalled();
    expect(screen.getByText(/1 selecionado, R\$\s480,00/)).toBeInTheDocument();
  });
});

describe("comprovante", () => {
  const attach = async () => {
    upload.mockResolvedValue({ error: null });
    renderTab();
    fireEvent.click(await screen.findByRole("tab", { name: /Aprovados/ }));
    const sheet = await openSheet(/Abrir saque de Marina Duarte/);
    fireEvent.click(within(sheet).getByRole("button", { name: "Anexar comprovante" }));
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["%PDF-1"], "recibo final.pdf", { type: "application/pdf" })] } });
  };

  it("sobe o arquivo e liga ao saque pela função do servidor, sem gravar direto na tabela", async () => {
    await attach();
    await waitFor(() => expect(calls("admin_set_withdrawal_proof")).toHaveLength(1));
    const path = String(upload.mock.calls[0][0]);
    expect(path).toMatch(/^w-done\/\d+-recibo_final\.pdf$/);
    expect(calls("admin_set_withdrawal_proof")[0]).toEqual({ _id: "w-done", _path: path });
    expect(updates).toHaveLength(0);
    expect(logAdminAction).not.toHaveBeenCalled();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Comprovante anexado."));
  });

  it("erro do servidor ao ligar o arquivo aparece em português", async () => {
    state.proofRpc = [{ data: null, error: { message: "arquivo do comprovante inválido" } }];
    await attach();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("O arquivo subiu, mas não foi possível ligar ao saque.", { description: "Arquivo do comprovante inválido." }));
  });

  it("recusa formato que o bucket não aceita antes de enviar", async () => {
    renderTab();
    await table();
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.accept).toBe("image/jpeg,image/png,image/webp,application/pdf");
  });
});

describe("ajuste de saldo", () => {
  const open = async () => { renderTab(); await table(); fireEvent.click(screen.getByRole("button", { name: "Ajuste de saldo" })); return screen.findByRole("dialog", { name: "Ajuste de saldo" }); };

  it("valida seller, valor e motivo antes de pedir a senha", async () => {
    const dialog = await open();
    fireEvent.click(within(dialog).getByRole("button", { name: "Continuar" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Escolha o seller.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Escolher Marina" }));
    fireEvent.change(within(dialog).getByLabelText("Valor (R$)"), { target: { value: "1.500" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continuar" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Use vírgula nos centavos");
    fireEvent.change(within(dialog).getByLabelText("Valor (R$)"), { target: { value: "150,00" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continuar" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("pelo menos 5 caracteres");
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(calls("admin_request_balance_adjustment")).toEqual([]);
  });

  it("confirma com nome E e-mail do seller, aplica e fecha", async () => {
    const dialog = await open();
    fireEvent.click(within(dialog).getByRole("button", { name: "Escolher Marina" }));
    fireEvent.change(within(dialog).getByLabelText("Valor (R$)"), { target: { value: "1.234,50" } });
    fireEvent.change(within(dialog).getByLabelText("Motivo"), { target: { value: "Compensação de chargeback indevido" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continuar" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("admin_request_balance_adjustment", { _user_id: "s1", _type: "credit", _amount: 1234.5, _reason: "Compensação de chargeback indevido" }));
    expect(confirmSpy.mock.calls[0][0]).toMatch(/^Creditar R\$\s1\.234,50 no saldo de Marina Duarte \(marina@exemplo\.com\)/);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Ajuste de saldo" })).toBeNull());
    expect(onReload).toHaveBeenCalled();
  });

  it("erro do banco aparece no popup e ele continua aberto", async () => {
    state.rpcOverride.admin_request_balance_adjustment = { data: null, error: { message: "Saldo insuficiente para este débito" } };
    const dialog = await open();
    fireEvent.click(within(dialog).getByRole("radio", { name: /Débito/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Escolher Marina" }));
    fireEvent.change(within(dialog).getByLabelText("Valor (R$)"), { target: { value: "90" } });
    fireEvent.change(within(dialog).getByLabelText("Motivo"), { target: { value: "Correção de lançamento" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continuar" }));
    expect(await within(dialog).findByText("Saldo insuficiente para este débito")).toBeInTheDocument();
    expect(confirmSpy.mock.calls[0][0]).toMatch(/^Debitar .* do saldo de Marina/);
    expect(onReload).not.toHaveBeenCalled();
  });
});

describe("ajustes de saldo (lista)", () => {
  it("falha ao carregar não vira lista vazia: mostra o erro e deixa tentar de novo", async () => {
    state.adjustments = { error: { message: "boom" } };
    renderTab();
    await table();
    fireEvent.click(screen.getByRole("tab", { name: /Ajustes de saldo/ }));
    expect(await screen.findByText("Não foi possível carregar os ajustes.")).toBeInTheDocument();
    expect(screen.queryByText("Nenhum ajuste ainda")).toBeNull();
    state.adjustments = { data: [{ id: "a1", user_id: "s1", amount: 50, type: "credit", reason: "Compensação", admin_user_id: "adm1", created_at: ago(60) }] };
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    const t = await screen.findByRole("table", { name: "Ajustes de saldo" });
    expect(t).toHaveTextContent("Marina Duarte");
    await waitFor(() => expect(t).toHaveTextContent("Admin Teste"));
    expect(t).toHaveTextContent(/\+R\$\s50,00/);
  });
});
