import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Tables } from "@/integrations/supabase/types";

const rpc = vi.fn();
const confirmSpy = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({ confirm: (d: string, a: () => Promise<void>) => { confirmSpy(d); void a(); }, dialog: null }),
}));

import { CryptoSendDialog } from "@/features/admin-crypto/CryptoSendDialog";
import { CryptoTermsPanel } from "@/features/admin-crypto/CryptoTermsPanel";
import { SellerCryptoCard } from "@/features/admin-crypto/SellerCryptoCard";

const ADDRESS = "TW344ozATzAuPFsjBL31kzummpxpVwvPgY";
const HASH = "ab12".repeat(16);
const TERMS = { fee_pct: 5, spread: 0.03, quote_seconds: 90, min_usdt: 1, first_limit: 500, daily_limit: 6000, updated_at: null, updated_by: null, enabled_sellers: 2, pending: 1 };
const withdrawal = (over: Partial<Tables<"withdrawals">> = {}) => ({
  id: "w1", user_id: "s1", amount: 400, fee_amount: 20, net_amount: 380, status: "pending", withdrawal_type: "crypto", crypto_currency: "USDT", crypto_network: "TRC20",
  crypto_address: ADDRESS, crypto_amount: 69.34, crypto_rate: 5.48, crypto_tx_hash: null, crypto_quote_id: "q1", created_at: "2026-12-14T18:00:00Z", ...over,
}) as Tables<"withdrawals">;

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const calls = (name: string) => rpc.mock.calls.filter((c) => c[0] === name).map((c) => c[1]);

beforeEach(() => { rpc.mockReset(); confirmSpy.mockReset(); });
/** A conferência do servidor (`admin_crypto_withdrawal_check`) responde `check`; o resto responde `other`. */
const answer = (other: { data: unknown; error: unknown }, check: unknown = { ok: true, blockers: [] }) =>
  rpc.mockImplementation(async (name: string) => (name === "admin_crypto_withdrawal_check" ? { data: check, error: null } : other));

describe("admin: informar o envio de um saque em cripto", () => {
  it("mostra o USDT e o endereço exatos, só aceita hash de 64 caracteres e fecha o pedido com ele", async () => {
    answer({ data: { id: "w1" }, error: null });
    const onDone = vi.fn(), onClose = vi.fn();
    wrap(<CryptoSendDialog withdrawal={withdrawal()} sellerName="Ana Ribeiro" onClose={onClose} onDone={onDone} />);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("69,34 USDT")).toBeInTheDocument();
    expect(calls("admin_crypto_withdrawal_check")).toEqual([{ _id: "w1" }]);
    expect(dialog.textContent).toContain(ADDRESS);
    expect(dialog.textContent).toMatch(/cotação travada em R\$ 5,48 por USDT/);

    fireEvent.click(within(dialog).getByRole("button", { name: "Marcar como enviado" }));
    expect(await within(dialog).findByText("Cole o hash da transação.")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Hash da transação"), { target: { value: "abc123" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Marcar como enviado" }));
    expect(calls("admin_complete_crypto_withdrawal")).toEqual([]);

    fireEvent.change(within(dialog).getByLabelText("Hash da transação"), { target: { value: ` 0x${HASH.toUpperCase()} ` } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Marcar como enviado" }));
    await waitFor(() => expect(calls("admin_complete_crypto_withdrawal")).toEqual([{ _id: "w1", _tx_hash: HASH }]));
    expect(confirmSpy.mock.calls[0][0]).toMatch(/69,34 USDT para TW344o…VwvPgY, saque de Ana Ribeiro/);
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(onClose).toHaveBeenCalled();
  });

  it("pedido sem cotação travada não pode ser marcado como enviado", async () => {
    answer({ data: null, error: null }, { ok: false, blockers: [{ code: "no_quote", message: "Pedido sem cotação travada: recuse e peça ao seller para refazer." }] });
    wrap(<CryptoSendDialog withdrawal={withdrawal({ crypto_amount: null, crypto_rate: null })} sellerName="Ana" onClose={() => {}} onDone={() => {}} />);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Hash da transação")).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Marcar como enviado" }));
    expect((await within(dialog).findAllByText(/sem cotação travada/)).length).toBeGreaterThan(0);
    expect(calls("admin_complete_crypto_withdrawal")).toEqual([]);
  });

  it("o servidor recusa no fechamento (bloqueio novo): mostra o motivo de novo e nada fecha", async () => {
    let n = 0;
    rpc.mockImplementation(async (name: string) => {
      if (name === "admin_crypto_withdrawal_check") return { data: n++ === 0 ? { ok: true, blockers: [] } : { ok: false, blockers: [{ code: "withdrawal_block", message: "A equipe bloqueou os saques deste seller para análise: documento do titular. Não envie." }] }, error: null };
      return { data: null, error: { message: "A equipe bloqueou os saques deste seller para análise: documento do titular. Não envie.", hint: "withdrawal_block" } };
    });
    const onDone = vi.fn(), onClose = vi.fn();
    wrap(<CryptoSendDialog withdrawal={withdrawal()} sellerName="Ana" onClose={onClose} onDone={onDone} />);
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("69,34 USDT");
    fireEvent.change(within(dialog).getByLabelText("Hash da transação"), { target: { value: HASH } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Marcar como enviado" }));
    expect(await within(dialog).findByText("O servidor recusou o envio. O motivo está no aviso acima.")).toBeInTheDocument();
    expect((await within(dialog).findAllByText(/documento do titular\. Não envie\./)).length).toBeGreaterThan(0);
    expect(onDone).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("erro do servidor (hash repetido) aparece no diálogo e nada fecha", async () => {
    answer({ data: null, error: { message: "esse hash já fechou outro saque" } });
    const onDone = vi.fn(), onClose = vi.fn();
    wrap(<CryptoSendDialog withdrawal={withdrawal()} sellerName="Ana" onClose={onClose} onDone={onDone} />);
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("69,34 USDT");
    fireEvent.change(within(dialog).getByLabelText("Hash da transação"), { target: { value: HASH } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Marcar como enviado" }));
    expect(await within(dialog).findByText(/esse hash já fechou outro saque/i)).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("admin: liberar o saque em cripto na ficha do seller", () => {
  const seller = { user_id: "s1", name: "Ana Ribeiro", email: "ana@exemplo.com" };

  it("vem desligado; ligar pede motivo e senha e chama o servidor", async () => {
    rpc.mockImplementation(async (name: string) => (name === "admin_get_crypto_withdraw"
      ? { data: { enabled: false, pending: 0, sent: 0, sent_usdt: 0 }, error: null } : { data: { enabled: true }, error: null }));
    wrap(<SellerCryptoCard seller={seller} canEdit />);
    expect(await screen.findByText("Desligado para esta conta")).toBeInTheDocument();
    expect(screen.getByText(/Nunca foi ligado nesta conta/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ligar saque em cripto" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Ligar" }));
    expect(calls("admin_set_crypto_withdraw")).toEqual([]);
    fireEvent.change(within(dialog).getByLabelText(/Motivo/), { target: { value: "Conta antiga e sem disputas" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Ligar" }));
    await waitFor(() => expect(calls("admin_set_crypto_withdraw")).toEqual([{ _user_id: "s1", _enabled: true, _reason: "Conta antiga e sem disputas" }]));
    expect(confirmSpy.mock.calls[0][0]).toBe("Ligar o saque em cripto (USDT) de Ana Ribeiro.");
  });

  it("ligado mostra quem ligou, o que já foi enviado e oferece desligar", async () => {
    rpc.mockResolvedValue({ data: { enabled: true, reason: "Acordo comercial", updated_at: "2026-12-10T12:00:00Z", updated_by: "Lucker", pending: 1, sent: 2, sent_usdt: 242.69 }, error: null });
    wrap(<SellerCryptoCard seller={seller} canEdit />);
    expect(await screen.findByText("Ligado para esta conta")).toBeInTheDocument();
    expect(screen.getByText(/por Lucker\. Motivo: Acordo comercial\. Já recebeu 242,69 USDT em 2 saques\. 1 pedido espera o envio/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Desligar" })).toBeInTheDocument();
  });

  it("quem não é administrador não lê nem muda", () => {
    wrap(<SellerCryptoCard seller={seller} canEdit={false} />);
    expect(screen.getByText("Só o administrador liga ou desliga o saque em cripto.")).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("admin: condições do saque em cripto", () => {
  it("mostra as condições com o exemplo e salva a mudança com motivo", async () => {
    rpc.mockImplementation(async (name: string) => (name === "admin_get_crypto_terms" ? { data: TERMS, error: null } : { data: {}, error: null }));
    wrap(<CryptoTermsPanel />);
    expect(await screen.findByText("R$ 0,03")).toBeInTheDocument();
    expect(screen.getByText("1 min 30 s")).toBeInTheDocument();
    // 1.000 com 5% e cotação 5,48 dá 173,35: a mesma conta do banco.
    expect(screen.getByText("173,35 USDT")).toBeInTheDocument();
    expect(screen.getByText(/2 contas liberadas\. 1 pedido esperando o envio/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Alterar condições/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Motivo/), { target: { value: "Ajuste de mercado" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Salvar condições" }));
    expect(await within(dialog).findByText("Nada mudou nas condições.")).toBeInTheDocument();
    expect(calls("admin_set_crypto_terms")).toEqual([]);

    fireEvent.change(within(dialog).getByLabelText("Taxa de saque (%)"), { target: { value: "50" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Salvar condições" }));
    expect(await within(dialog).findByText("De 0 a 30%.")).toBeInTheDocument();
    expect(calls("admin_set_crypto_terms")).toEqual([]);

    fireEvent.change(within(dialog).getByLabelText("Taxa de saque (%)"), { target: { value: "4" } });
    fireEvent.change(within(dialog).getByLabelText("Acréscimo na cotação (R$)"), { target: { value: "0,05" } });
    expect(within(dialog).getByText("174,54 USDT")).toBeInTheDocument(); // 960 / 5,50
    fireEvent.click(within(dialog).getByRole("button", { name: "Salvar condições" }));
    await waitFor(() => expect(calls("admin_set_crypto_terms")).toEqual([{ _terms: { fee_pct: 4, spread: 0.05, quote_seconds: 90, min_usdt: 1, first_limit: 500, daily_limit: 6000 }, _reason: "Ajuste de mercado" }]));
    expect(confirmSpy.mock.calls[0][0]).toMatch(/taxa de 4%, R\$ 0,05 em cima da cotação/);
  });
});

describe("admin: números das condições do cripto", () => {
  it("ponto de milhar não vira casa decimal (antes '10.000' passava como R$ 10,00)", async () => {
    const { readTermNumber, checkTermsDraft, toTermsDraft } = await import("@/features/admin-crypto/cryptoAdminModel");
    expect(readTermNumber("10.000")).toBe(10000);
    expect(readTermNumber("1.000")).toBe(1000);
    expect(readTermNumber("6.000,50")).toBe(6000.5);
    expect(readTermNumber("0.030")).toBe(0.03);
    expect(readTermNumber("5.5")).toBe(5.5);
    expect(readTermNumber("5,5")).toBe(5.5);
    expect(readTermNumber("1.0000")).toBe(1);
    expect(readTermNumber("abc")).toBeNull();
    const base = { fee_pct: 5, spread: 0.03, quote_seconds: 90, min_usdt: 1, first_limit: 500, daily_limit: 6000 };
    const out = checkTermsDraft({ ...toTermsDraft(base), first_limit: "10.000", daily_limit: "60.000" });
    expect("terms" in out && out.terms).toMatchObject({ first_limit: 10000, daily_limit: 60000 });
    // "6.000" no limite por dia não dá mais o erro falso de "menor que o primeiro saque"
    const daily = checkTermsDraft({ ...toTermsDraft(base), daily_limit: "6.000" });
    expect("terms" in daily && daily.terms.daily_limit).toBe(6000);
  });
});
