import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

type Res = { data?: unknown; error?: unknown };
const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => {
  const ch: Record<string, unknown> = {};
  ch.on = (_e: string, f: { table: string }, fn: (p: unknown) => void) => { listeners.push({ table: f.table, fn }); return ch; }; ch.subscribe = () => ch;
  return { supabase: { rpc: (...a: unknown[]) => rpc(...a), from: () => ({}), channel: () => ch, removeChannel: vi.fn(), functions: { invoke: vi.fn() } } };
});
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
let typingOthers: { role: string; name: string }[] = [];
vi.mock("@/hooks/useTicketTyping", () => ({ useTicketTyping: () => ({ others: typingOthers, notifyTyping: vi.fn() }) }));
// o canal de tempo real guarda os ouvintes para o teste disparar eventos
const listeners: { table: string; fn: (p: unknown) => void }[] = [];
const upload = vi.fn();
const discard = vi.fn();
vi.mock("@/lib/ticketAttachments", async (orig) => ({
  ...(await orig<typeof import("@/lib/ticketAttachments")>()),
  uploadTicketAttachments: (...a: unknown[]) => upload(...a),
  discardAttachments: (...a: unknown[]) => discard(...a),
  playIncomingBeep: vi.fn(),
}));

import { toast } from "sonner";
import { playIncomingBeep } from "@/lib/ticketAttachments";
import SupportCenter from "@/features/admin-support/SupportCenter";
import {
  durationLabel, emptyCopy, parseSupportPage, parseTicketDetail, previewLine, priorityInfo, replyProblem, sellerName, ticketRef, withQuickReply,
  messageLabel, accountStatusLabel, accountStatusInfo, bucketImageProblem, isIncomingCustomerMessage, messageText, typingState, MESSAGE_MAX,
} from "@/features/admin-support/supportAdminModel";

/* ───────── dados ───────── */

const ago = (h: number) => new Date(Date.now() - h * 36e5).toISOString();
const ID1 = "847a1c39-0000-4000-8000-000000000001";
const ID2 = "e5f6a7b8-0000-4000-8000-000000000002";
const ID3 = "aaaa1111-0000-4000-8000-000000000003";

const row = (over: Record<string, unknown> = {}) => ({
  id: ID1, subject: "Saque pendente há 3 dias", first: "Meu saque está pendente.", status: "open", stage: "waiting", priority: "urgent",
  created_at: ago(48), last_message_at: ago(5), replied_at: ago(30), unread_by_staff: 2, last_sender: "customer", last_body: "Entendi, mas já faz mais de 72 horas.",
  user: { user_id: "u1", name: "Marina Duarte", email: "marina@exemplo.com" }, ...over,
});
const rows = () => [
  row(),
  row({ id: ID2, subject: "Como configurar o webhook", priority: "high", unread_by_staff: 0, last_body: "Erro 401 ao validar.", user: { user_id: "u2", name: "Loja do Caio", email: "caio@exemplo.com" } }),
];
const page = (items: unknown[] = rows(), over: Record<string, unknown> = {}) => ({
  items, total: items.length, can_reply: true,
  counts: { waiting: 2, unread: 1, urgent: 1, answered: 3, done: 4, all: 9 },
  program: { waiting: 2, waiting_since: ago(5), unread: 2, unread_tickets: 1, urgent: 1, answered: 3, done: 4, total: 9, median_first_reply_seconds: 1500, reply_sample: 6 },
  ...over,
});
const msg = (over: Record<string, unknown> = {}) => ({
  id: "m1", sender_type: "customer", sender_name: null, sender_role: null, body: "Categoria: Saques e financeiro\nReferência: saque 4F2A\n\nMeu saque de R$ 1.200,00 está pendente.",
  created_at: ago(30), attachments: [], ...over,
});
const detail = (over: Record<string, unknown> = {}) => ({
  id: ID1, subject: "Saque pendente há 3 dias", first: "Meu saque está pendente.", status: "open", stage: "waiting", priority: "urgent",
  created_at: ago(48), last_message_at: ago(5), replied_at: ago(30), unread_by_staff: 2, can_reply: true, messages_total: 2,
  messages: [msg(), msg({ id: "m2", sender_type: "staff", sender_name: "Admin", sender_role: "admin", body: "Oi, Marina! Veja https://exemplo.com/ajuda", created_at: ago(29) })],
  user: {
    user_id: "u1", name: "Marina Duarte", email: "marina@exemplo.com", account_status: "approved", joined_at: ago(24 * 90), sales: 12, gross: 4500.5, last_sale: ago(3), tickets_total: 2,
    previous: [{ id: ID3, subject: "Alterar chave Pix", status: "closed", stage: "done", created_at: ago(24 * 20) }],
  }, ...over,
});

const handlers: Record<string, (a: Record<string, unknown>) => Res> = {};
const calls = (n: string) => rpc.mock.calls.filter((c) => c[0] === n).map((c) => c[1] as Record<string, unknown>);

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  rpc.mockReset(); upload.mockReset(); discard.mockReset(); typingOthers = []; listeners.length = 0; vi.mocked(playIncomingBeep).mockClear();
  upload.mockResolvedValue([]); discard.mockResolvedValue(undefined);
  for (const k of Object.keys(handlers)) delete handlers[k];
  vi.mocked(toast.error).mockClear(); vi.mocked(toast.success).mockClear();
  handlers.get_admin_support_page = () => ({ data: page(), error: null });
  handlers.get_admin_support_ticket = (a) => ({ data: a._id === ID2 ? detail({ id: ID2, subject: "Como configurar o webhook", priority: "high", unread_by_staff: 0 }) : a._id === ID3 ? detail({ id: ID3, subject: "Alterar chave Pix", stage: "done", status: "closed", priority: "normal", unread_by_staff: 0 }) : detail(), error: null });
  rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => (handlers[name] ? handlers[name](args) : { data: { ok: true }, error: null }));
});

const open = async (name: RegExp = /Saque pendente há 3 dias/) => {
  fireEvent.click(await screen.findByRole("button", { name }));
  await screen.findByRole("log", { name: "Mensagens do chamado" });
};
const textbox = () => screen.getByRole("textbox", { name: "Resposta ao seller" }) as HTMLTextAreaElement;
const menu = async (item: string) => {
  fireEvent.keyDown(screen.getByRole("button", { name: "Mais ações do chamado" }), { key: "Enter" });
  return screen.findByRole("menuitem", { name: item });
};
const closeSheet = () => fireEvent.click(screen.getByRole("button", { name: "Fechar" }));

/* ───────── modelo ───────── */

describe("modelo do suporte do admin", () => {
  it("lê a lista e o detalhe com tolerância, e recusa resposta que não é do servidor", () => {
    const p = parseSupportPage(page([row({ stage: "estranho", unread_by_staff: -3, last_sender: "x" })]));
    expect(p.items[0].stage).toBe("waiting");
    expect(p.items[0].unread_by_staff).toBe(0);
    expect(p.items[0].last_sender).toBeNull();
    expect(p.counts.all).toBe(9);
    expect(parseSupportPage({ items: [], program: { median_first_reply_seconds: null } }).program.median_first_reply_seconds).toBeNull();
    expect(() => parseSupportPage(null)).toThrow();
    expect(() => parseSupportPage({ total: 1 })).toThrow();
    expect(() => parseTicketDetail({})).toThrow();
    const d = parseTicketDetail(detail({ messages_total: 0 }));
    expect(d.messages_total).toBe(2);
    expect(d.messages[1].sender_type).toBe("staff");
    expect(d.user.previous[0].stage).toBe("done");
  });

  it("descarta anexo malformado e nunca marca resposta como permitida sem o servidor dizer", () => {
    const d = parseTicketDetail(detail({ can_reply: "true", messages: [msg({ attachments: [{ path: "a/b.png", name: "b.png", size: 10, type: "image/png" }, { path: 1 }, "x"] })] }));
    expect(d.can_reply).toBe(false);
    expect(d.messages[0].attachments).toHaveLength(1);
  });

  it("escreve tempos, referências e prévias em português claro", () => {
    expect(durationLabel(20)).toBe("menos de 1 min");
    expect(durationLabel(12 * 60)).toBe("12 min");
    expect(durationLabel(3 * 3600 + 20 * 60)).toBe("3 h 20 min");
    expect(durationLabel(5 * 3600)).toBe("5 h");
    expect(durationLabel(86400)).toBe("1 dia");
    expect(durationLabel(3 * 86400)).toBe("3 dias");
    expect(ticketRef("847a1c39-0000-4000-8000-000000000001")).toBe("#847A1C39");
    expect(sellerName({ name: null, email: "a@b.co" })).toBe("a@b.co");
    expect(sellerName({ name: null, email: null })).toBe("Seller sem nome");
    expect(previewLine({ last_sender: "staff", last_body: "Tudo certo\n\nobrigado" })).toBe("Equipe: Tudo certo obrigado");
    expect(previewLine({ last_sender: "customer", last_body: "Categoria: Saques e financeiro\nReferência: x\n\nOlá" })).toBe("Olá");
    expect(priorityInfo("urgent")).toEqual({ label: "Urgente", tone: "bad" });
    expect(priorityInfo("qualquer").label).toBe("Normal");
    expect(emptyCopy("waiting", false, true).title).toBe("Todos os chamados foram respondidos");
    expect(emptyCopy("all", false, false).title).toBe("Nenhum chamado ainda");
    expect(emptyCopy("done", true, true).title).toBe("Nada por aqui");
  });

  it("situação do cadastro usa os nomes do produto: pendente é quem não enviou, em análise é quem enviou", () => {
    expect(accountStatusLabel("approved")).toBe("Cadastro aprovado");
    expect(accountStatusLabel("pending")).toBe("Documentos ainda não enviados");
    expect(accountStatusInfo("pending_review")).toEqual({ label: "Documentos em análise", tone: "warn" });
    expect(accountStatusInfo("blocked").tone).toBe("bad");
    expect(accountStatusLabel(null)).toBe("Sem cadastro");
    expect(accountStatusLabel("frozen_x")).toBe("Situação do cadastro não reconhecida");
  });

  it("resposta só com arquivo não mostra o texto que o servidor grava no lugar", () => {
    const att = [{ path: "a/b.png", name: "b.png", size: 1, type: "image/png" }];
    expect(messageText({ body: "(anexo)", attachments: att })).toBe("");
    expect(messageText({ body: "(anexo)", attachments: [] })).toBe("(anexo)");
    expect(previewLine({ last_sender: "staff", last_body: "(anexo)" })).toBe("Equipe: Arquivo anexado");
  });

  it("recusa na tela a imagem que o bucket não aceita, com o motivo", () => {
    expect(bucketImageProblem({ name: "foto.bmp", type: "image/bmp" })).toMatch(/foto\.bmp.*não é aceito/);
    expect(bucketImageProblem({ name: "foto.tiff", type: "image/tiff" })).not.toBeNull();
    expect(bucketImageProblem({ name: "foto.png", type: "image/png" })).toBeNull();
    expect(bucketImageProblem({ name: "a.pdf", type: "application/pdf" })).toBeNull();
  });

  it("separa o seller digitando de outro atendente, e o aviso sonoro é só para mensagem que chega", () => {
    expect(typingState([{ role: "staff" }])).toEqual({ seller: false, staff: true });
    expect(typingState([{ role: "customer" }])).toEqual({ seller: true, staff: false });
    const m = { sender_type: "customer", ticket_id: ID1 };
    expect(isIncomingCustomerMessage({ eventType: "INSERT", new: m }, ID1)).toBe(true);
    expect(isIncomingCustomerMessage({ eventType: "UPDATE", new: m }, ID1)).toBe(false);
    expect(isIncomingCustomerMessage({ eventType: "INSERT", new: { ...m, sender_type: "staff" } }, ID1)).toBe(false);
    expect(isIncomingCustomerMessage({ eventType: "INSERT", new: m }, ID2)).toBe(false);
    expect(isIncomingCustomerMessage({ eventType: "INSERT", new: m }, null)).toBe(false);
  });

  it("valida a resposta antes de enviar e junta textos prontos ao rascunho", () => {
    expect(replyProblem("   ", 0)).toBe("Escreva a resposta.");
    expect(replyProblem("", 1)).toBeNull();
    expect(replyProblem("oi", 0)).toBeNull();
    expect(replyProblem("a".repeat(MESSAGE_MAX + 1), 0)).toContain("passa de");
    expect(withQuickReply("", "Pronto")).toBe("Pronto");
    expect(withQuickReply("Olá  \n", "Pronto")).toBe("Olá\n\nPronto");
  });

  it("mostra o cargo de quem respondeu e o nome do seller nas mensagens dele", () => {
    const roles = { admin: "Administrador" };
    const mine = parseTicketDetail(detail()).messages;
    expect(messageLabel(mine[0], "Marina Duarte", roles)).toEqual({ who: "Marina Duarte", role: null });
    expect(messageLabel(mine[1], "Marina Duarte", roles)).toEqual({ who: "Admin", role: "Administrador" });
    expect(messageLabel({ ...mine[1], sender_name: null, sender_role: null }, "x", roles)).toEqual({ who: "Suporte", role: "Suporte" });
  });
});

/* ───────── tela ───────── */

describe("Suporte do admin", () => {
  it("quem não é admin e não tem a permissão não chama o servidor e vê o nome certo da permissão", () => {
    wrap(<SupportCenter isAdmin={false} hasSupportAccess={false} />);
    expect(screen.getByText("Você não tem acesso ao suporte")).toBeInTheDocument();
    expect(screen.getByText(/Ver chamados de suporte/)).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("mostra a fila com as contagens e começa pelos que esperam a equipe", async () => {
    wrap(<SupportCenter />);
    expect(await screen.findByRole("button", { name: /Saque pendente há 3 dias” de Marina Duarte, 2 mensagens novas/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Como configurar o webhook” de Loja do Caio$/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Aguardando 2" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Encerrados 4" })).toHaveAttribute("aria-selected", "false");
    expect(screen.getByText("25 min")).toBeInTheDocument();
    expect(calls("get_admin_support_page")[0]).toMatchObject({ _filter: "waiting", _search: null, _page: 1 });
  });

  it("troca a visão pelas abas e pelos números do topo", async () => {
    wrap(<SupportCenter />);
    await screen.findByRole("button", { name: /Saque pendente/ });
    fireEvent.click(screen.getByRole("tab", { name: "Urgentes 1" }));
    await waitFor(() => expect(calls("get_admin_support_page").some((c) => c._filter === "urgent")).toBe(true));
    await waitFor(() => expect(screen.getByRole("tab", { name: "Urgentes 1" })).toHaveAttribute("aria-selected", "true"));
    fireEvent.click(screen.getByRole("button", { name: /Mensagens sem ler/ }));
    await waitFor(() => expect(calls("get_admin_support_page").some((c) => c._filter === "unread")).toBe(true));
    expect(screen.queryByRole("button", { name: /Limpar filtros/ })).not.toBeInTheDocument();
  });

  it("a busca vai ao servidor depois de uma pausa", async () => {
    wrap(<SupportCenter />);
    await screen.findByRole("button", { name: /Saque pendente/ });
    fireEvent.change(screen.getByLabelText("Buscar chamados"), { target: { value: "marina" } });
    await waitFor(() => expect(calls("get_admin_support_page").some((c) => c._search === "marina")).toBe(true));
  });

  it("sem chamados explica o que fazer; com erro mostra o aviso e tenta de novo", async () => {
    handlers.get_admin_support_page = () => ({ data: page([], { total: 0, program: { ...page().program, total: 0, waiting: 0 } }), error: null });
    const first = wrap(<SupportCenter />);
    expect((await screen.findAllByText("Nenhum chamado ainda")).length).toBeGreaterThan(0);
    expect(screen.getByText("Quando um seller abrir um chamado, ele aparece aqui.")).toBeInTheDocument();
    first.unmount();

    handlers.get_admin_support_page = () => ({ data: null, error: { message: "permission denied for table support_tickets" } });
    wrap(<SupportCenter />);
    expect(await screen.findByText("Não foi possível carregar os chamados.")).toBeInTheDocument();
    expect(screen.queryByText(/permission denied/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Nenhum chamado/)).not.toBeInTheDocument();
    handlers.get_admin_support_page = () => ({ data: page(), error: null });
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("button", { name: /Saque pendente/ })).toBeInTheDocument();
  });

  it("uma recarga que falha mantém a lista na tela e avisa", async () => {
    wrap(<SupportCenter />);
    await screen.findByRole("button", { name: /Saque pendente/ });
    handlers.get_admin_support_page = () => ({ data: null, error: { message: "fetch failed" } });
    // o tempo real relê a lista 800 ms depois do evento (a mesma releitura do "Atualizar" da casca)
    listeners.filter((l) => l.table === "support_tickets").forEach((l) => l.fn({ eventType: "UPDATE", new: {} }));
    expect(await screen.findByText(/Não foi possível atualizar os chamados/, undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Saque pendente/ })).toBeInTheDocument();
  });

  it("abrir o chamado carrega a conversa e marca como lido uma vez", async () => {
    let read = false;
    handlers.admin_mark_ticket_read = () => { read = true; return { data: { ok: true }, error: null }; };
    handlers.get_admin_support_ticket = () => ({ data: detail({ unread_by_staff: read ? 0 : 2 }), error: null });
    wrap(<SupportCenter />);
    await open();
    expect(calls("get_admin_support_ticket")[0]).toEqual({ _id: ID1 });
    await waitFor(() => expect(calls("admin_mark_ticket_read")).toEqual([{ _ticket_id: ID1 }]));
    await waitFor(() => expect(calls("get_admin_support_ticket").length).toBeGreaterThan(1));
    expect(calls("admin_mark_ticket_read")).toHaveLength(1);
    expect(screen.getByText("Referência: saque 4F2A")).toBeInTheDocument();
    expect(screen.getByText(/Meu saque de R\$ 1\.200,00/)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "https://exemplo.com/ajuda" });
    expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
    expect(screen.getByRole("heading", { name: "Saque pendente há 3 dias" })).toBeInTheDocument();
  });

  it("quem só pode ler não marca a conversa como lida", async () => {
    handlers.get_admin_support_ticket = () => ({ data: detail({ can_reply: false }), error: null });
    wrap(<SupportCenter isAdmin={false} hasSupportAccess />);
    await open();
    await screen.findByText(/Você pode ler este chamado, mas não responder/);
    expect(calls("admin_mark_ticket_read")).toHaveLength(0);
  });

  it("quando o servidor responde marked:false o chamado continua sem ler e não pede de novo", async () => {
    handlers.admin_mark_ticket_read = () => ({ data: { ok: true, marked: false }, error: null });
    wrap(<SupportCenter />);
    await open();
    await waitFor(() => expect(calls("admin_mark_ticket_read")).toHaveLength(1));
    const reads = calls("get_admin_support_page").length;
    // sem marcar, nada para reler: a lista segue com as mensagens novas
    await new Promise((r) => setTimeout(r, 50));
    expect(calls("get_admin_support_page")).toHaveLength(reads);
    expect(calls("get_admin_support_ticket")).toHaveLength(1);
    // chega outra mensagem do seller: o contador muda, mas o servidor já disse que essa pessoa não marca
    handlers.get_admin_support_ticket = () => ({ data: detail({ unread_by_staff: 3 }), error: null });
    listeners.filter((l) => l.table === "ticket_messages").forEach((l) => l.fn({ eventType: "INSERT", new: { sender_type: "customer", ticket_id: ID1 } }));
    await waitFor(() => expect(calls("get_admin_support_ticket").length).toBeGreaterThan(1), { timeout: 3000 });
    expect(calls("admin_mark_ticket_read")).toHaveLength(1);
  });

  it("sem permissão de ver vendas a ficha não mostra vendas pagas, total nem última venda", async () => {
    handlers.get_admin_support_ticket = () => ({ data: detail({ user: { ...detail().user, sales_visible: false, sales: null, gross: null, last_sale: null } }), error: null });
    wrap(<SupportCenter />);
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Ver dados do seller" }));
    expect(await screen.findByText("Na plataforma desde")).toBeInTheDocument();
    expect(screen.queryByText("Vendas pagas")).not.toBeInTheDocument();
    expect(screen.queryByText("Total vendido")).not.toBeInTheDocument();
    expect(screen.queryByText("Última venda")).not.toBeInTheDocument();
    expect(screen.queryByText("Nenhuma ainda")).not.toBeInTheDocument();
  });

  it("com permissão de ver vendas (ou servidor sem a chave) os números aparecem", async () => {
    expect(parseTicketDetail(detail()).user.sales_visible).toBe(true);
    expect(parseTicketDetail(detail({ user: { ...detail().user, sales_visible: false } })).user.sales_visible).toBe(false);
    wrap(<SupportCenter />);
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Ver dados do seller" }));
    expect(await screen.findByText("Vendas pagas")).toBeInTheDocument();
    expect(screen.getByText("Total vendido")).toBeInTheDocument();
  });

  it("o aviso sonoro toca só quando chega mensagem nova do seller no chamado aberto", async () => {
    wrap(<SupportCenter />);
    await open();
    const fire = (eventType: string) => listeners.filter((l) => l.table === "ticket_messages").forEach((l) => l.fn({ eventType, new: { sender_type: "customer", ticket_id: ID1 } }));
    fire("UPDATE");
    expect(playIncomingBeep).not.toHaveBeenCalled();
    fire("INSERT");
    expect(playIncomingBeep).toHaveBeenCalledTimes(1);
  });

  it("outro atendente escrevendo não aparece como o seller digitando", async () => {
    typingOthers = [{ role: "staff", name: "Equipe" }];
    wrap(<SupportCenter />);
    await open();
    expect(screen.getByText("Outro atendente está escrevendo neste chamado.")).toBeInTheDocument();
    expect(screen.queryByText(/Marina Duarte está digitando/)).not.toBeInTheDocument();
  });

  it("'Ver dados do seller' mostra o cadastro e abre um chamado anterior na mesma ficha", async () => {
    wrap(<SupportCenter />);
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Ver dados do seller" }));
    expect(await screen.findByText("Cadastro aprovado")).toBeInTheDocument();
    expect(screen.getByText("R$ 4.500,50")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Abrir o chamado “Alterar chave Pix”/ }));
    await waitFor(() => expect(calls("get_admin_support_ticket").some((c) => c._id === ID3)).toBe(true));
    expect(await screen.findByText("Este chamado está encerrado. Reabra para responder ao seller.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Resposta ao seller" })).not.toBeInTheDocument();
  });

  it("responde com o texto aparado, sem mandar nome nem cargo, e limpa só esse rascunho", async () => {
    wrap(<SupportCenter />);
    await open();
    fireEvent.change(textbox(), { target: { value: "  Já resolvemos.  " } });
    fireEvent.click(screen.getByRole("button", { name: /Enviar resposta/ }));
    await waitFor(() => expect(calls("admin_reply_ticket")).toHaveLength(1));
    expect(calls("admin_reply_ticket")[0]).toEqual({ _ticket_id: ID1, _body: "Já resolvemos.", _attachments: [] });
    expect(toast.success).toHaveBeenCalledWith("Resposta enviada.");
    await waitFor(() => expect(textbox().value).toBe(""));
  });

  it("Ctrl+Enter envia; texto vazio não envia", async () => {
    wrap(<SupportCenter />);
    await open();
    expect(screen.getByRole("button", { name: /Enviar resposta/ })).toBeDisabled();
    fireEvent.change(textbox(), { target: { value: "Oi" } });
    fireEvent.keyDown(textbox(), { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(calls("admin_reply_ticket")).toHaveLength(1));
  });

  it("cada chamado guarda o seu rascunho: trocar de conversa não leva o texto", async () => {
    wrap(<SupportCenter />);
    await open();
    fireEvent.change(textbox(), { target: { value: "rascunho do primeiro" } });
    closeSheet();
    fireEvent.click(await screen.findByRole("button", { name: /Como configurar o webhook/ }));
    await screen.findByRole("heading", { name: "Como configurar o webhook" });
    expect(textbox().value).toBe("");
    closeSheet();
    fireEvent.click(await screen.findByRole("button", { name: /Saque pendente/ }));
    await screen.findByRole("heading", { name: "Saque pendente há 3 dias" });
    expect(textbox().value).toBe("rascunho do primeiro");
  });

  it("texto pronto entra no rascunho e pode ser editado antes de enviar", async () => {
    wrap(<SupportCenter />);
    await open();
    fireEvent.change(textbox(), { target: { value: "Oi Marina," } });
    fireEvent.keyDown(screen.getByRole("button", { name: "Texto pronto" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Recebemos" }));
    expect(textbox().value).toBe("Oi Marina,\n\nOlá! Recebemos o seu chamado e já estamos analisando. Voltamos com uma resposta o quanto antes.");
    expect(calls("admin_reply_ticket")).toHaveLength(0);
  });

  it("falha ao responder mostra o motivo no campo, descarta os anexos já enviados e mantém o texto", async () => {
    upload.mockResolvedValue([{ path: `${ID1}/a.png`, name: "a.png", size: 10, type: "image/png" }]);
    handlers.admin_reply_ticket = () => ({ data: null, error: { message: "relation \"ticket_messages\" does not exist" } });
    wrap(<SupportCenter />);
    await open();
    fireEvent.change(textbox(), { target: { value: "Resposta" } });
    fireEvent.click(screen.getByRole("button", { name: /Enviar resposta/ }));
    expect(await screen.findByText("Não foi possível enviar a resposta. Nada foi enviado.")).toBeInTheDocument();
    expect(discard).toHaveBeenCalledWith([expect.objectContaining({ path: `${ID1}/a.png` })]);
    expect(textbox().value).toBe("Resposta");
  });

  it("falha ao subir um arquivo com '401' no nome diz o arquivo, não 'sessão expirada'", async () => {
    upload.mockRejectedValue(new Error('Falha ao enviar "nota-401.pdf"'));
    wrap(<SupportCenter />);
    await open();
    const file = new File(["x"], "nota-401.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByTestId("support-file-input"), { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: /Enviar resposta/ }));
    expect(await screen.findByText('Não foi possível enviar o arquivo "nota-401.pdf". Confira o arquivo e tente de novo.')).toBeInTheDocument();
    expect(screen.queryByText(/Sessão expirada/)).not.toBeInTheDocument();
    expect(calls("admin_reply_ticket")).toHaveLength(0);
  });

  it("imagem de tipo que o bucket recusa nem entra na lista de arquivos", async () => {
    wrap(<SupportCenter />);
    await open();
    fireEvent.change(screen.getByTestId("support-file-input"), { target: { files: [new File(["x"], "scan.bmp", { type: "image/bmp" })] } });
    expect(await screen.findByText(/scan\.bmp.*não é aceito/)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Arquivos para enviar" })).not.toBeInTheDocument();
  });

  it("mostra a mensagem do servidor quando ela já está em português", async () => {
    handlers.admin_reply_ticket = () => ({ data: null, error: { message: "Este chamado está encerrado. Reabra para responder." } });
    wrap(<SupportCenter />);
    await open();
    fireEvent.change(textbox(), { target: { value: "Resposta" } });
    fireEvent.click(screen.getByRole("button", { name: /Enviar resposta/ }));
    expect(await screen.findByText("Este chamado está encerrado. Reabra para responder.")).toBeInTheDocument();
  });

  it("encerrar pede confirmação e só então chama o servidor, sem apagar anexos", async () => {
    wrap(<SupportCenter />);
    await open();
    fireEvent.click(await menu("Encerrar chamado"));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/anexos continuam guardados/)).toBeInTheDocument();
    expect(calls("admin_set_ticket_status")).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(calls("admin_set_ticket_status")).toHaveLength(0);

    fireEvent.click(await menu("Encerrar chamado"));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Encerrar chamado" }));
    await waitFor(() => expect(calls("admin_set_ticket_status")).toEqual([{ _ticket_id: ID1, _status: "closed" }]));
    expect(toast.success).toHaveBeenCalledWith("Chamado encerrado.");
  });

  it("reabre um chamado encerrado sem pedir confirmação", async () => {
    handlers.get_admin_support_ticket = () => ({ data: detail({ stage: "done", status: "closed", unread_by_staff: 0 }), error: null });
    wrap(<SupportCenter />);
    await open();
    fireEvent.click(await screen.findByRole("button", { name: "Reabrir chamado" }));
    await waitFor(() => expect(calls("admin_set_ticket_status")).toEqual([{ _ticket_id: ID1, _status: "open" }]));
    expect(toast.success).toHaveBeenCalledWith("Chamado reaberto.");
  });

  it("muda a prioridade pelo menu, com a atual desligada, e avisa quando o servidor recusa", async () => {
    wrap(<SupportCenter />);
    await open();
    expect(await menu("Prioridade urgente, a atual")).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("menuitem", { name: "Mudar para prioridade baixa" }));
    await waitFor(() => expect(calls("admin_set_ticket_priority")).toEqual([{ _ticket_id: ID1, _priority: "low" }]));
    expect(toast.success).toHaveBeenCalledWith("Prioridade baixa.");

    handlers.admin_set_ticket_priority = () => ({ data: null, error: { message: "not authorized" } });
    fireEvent.click(await menu("Mudar para prioridade normal"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Você não tem permissão para esta ação."));
  });

  it("quem só pode ler vê o aviso e não vê campo de resposta nem ações", async () => {
    handlers.get_admin_support_ticket = () => ({ data: detail({ can_reply: false }), error: null });
    wrap(<SupportCenter isAdmin={false} hasSupportAccess />);
    await open();
    expect(await screen.findByText(/Você pode ler este chamado, mas não responder/)).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Resposta ao seller" })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("button", { name: "Mais ações do chamado" }), { key: "Enter" });
    expect(await screen.findByRole("menuitem", { name: "Copiar código do chamado" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /Encerrar|prioridade/ })).not.toBeInTheDocument();
  });

  it("se a conversa não abre, mostra o erro e deixa tentar de novo", async () => {
    let fail = true;
    handlers.get_admin_support_ticket = () => (fail ? { data: null, error: { message: "relation \"x\" does not exist" } } : { data: detail(), error: null });
    wrap(<SupportCenter />);
    fireEvent.click(await screen.findByRole("button", { name: /Saque pendente/ }));
    expect(await screen.findByText("Não foi possível abrir este chamado.")).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("heading", { name: "Saque pendente há 3 dias" })).toBeInTheDocument();
  });
});
