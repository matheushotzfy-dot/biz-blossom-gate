import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Regras de segurança que dependem de NÃO voltar a escrever um certo código. Lê os arquivos do projeto. */
const ROOT = join(__dirname, "..", "..");
function files(dir: string, ext: RegExp, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "test" || name === "__preview__") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files(path, ext, out);
    else if (ext.test(name)) out.push(path);
  }
  return out;
}
const source = files(join(ROOT, "src"), /\.(ts|tsx)$/).map((path) => ({ path, text: readFileSync(path, "utf8") }));
const migrations = readdirSync(join(ROOT, "supabase", "migrations")).filter((f) => f.endsWith(".sql")).sort();
const lastMigrationWith = (needle: RegExp) => {
  const hit = [...migrations].reverse().find((f) => needle.test(readFileSync(join(ROOT, "supabase", "migrations", f), "utf8")));
  return hit ? readFileSync(join(ROOT, "supabase", "migrations", hit), "utf8") : "";
};

describe("contratos de segurança", () => {
  it("observação interna do admin não volta para profiles (o seller lê a própria linha inteira)", () => {
    const offenders = source.filter((f) => /from\("profiles"\)\s*\.update\(\{[^}]*admin_notes/.test(f.text)).map((f) => f.path);
    expect(offenders).toEqual([]);
    expect(lastMigrationWith(/seller_admin_notes/)).toMatch(/trg_zz_clear_profile_admin_notes/);
  });

  it("os pixels do checkout saem de uma view que o visitante consegue ler, sem token", () => {
    const sql = lastMigrationWith(/VIEW public\.product_pixels_public/);
    const view = sql.split("VIEW public.product_pixels_public")[1]?.split(";")[0] ?? "";
    expect(view).toMatch(/security_invoker = false/);
    expect(view).not.toMatch(/api_token/);
    expect(view).toMatch(/is_product_active\(product_id\)/);
  });

  it("nenhum número de WhatsApp de mentira no painel", () => {
    const offenders = source.filter((f) => /wa\.me\/55119{6,}/.test(f.text)).map((f) => f.path);
    expect(offenders).toEqual([]);
  });

  it("order bump só do mesmo dono, nunca o próprio produto e no máximo 5", () => {
    const sql = lastMigrationWith(/guard_order_bump/);
    expect(sql).toMatch(/order_bump_not_owner/);
    expect(sql).toMatch(/order_bump_self/);
    expect(sql).toMatch(/_count >= 5/);
  });

  it("disputa de reembolso perdida vira reembolso, não chargeback", () => {
    const sql = lastMigrationWith(/THEN ''refunded'' ELSE ''chargeback''/);
    expect(sql).toMatch(/WHEN NEW\.type = ''refund'' THEN ''refunded''/);
  });

  it("o ranking da corrida só mostra quem é valor fixo para o admin", () => {
    const sql = lastMigrationWith(/race_leaderboard/);
    expect(sql).toMatch(/has_role\(auth\.uid\(\), ''admin''::public\.app_role\) THEN is_manual ELSE NULL::boolean END AS is_manual/);
  });

  it("plano de assinatura custa pelo menos R$ 1 e só usa produto do próprio seller", () => {
    const sql = lastMigrationWith(/guard_subscription_plans_admin_hold/);
    expect(sql).toMatch(/NEW\.price < 1/);
    expect(sql).toMatch(/p\.user_id = auth\.uid\(\)/);
    expect(sql).toMatch(/CHECK \(price >= 1\)/);
  });

  it("curso novo de um produto chega a quem já comprou", () => {
    const sql = lastMigrationWith(/grant_course_to_product_buyers/);
    expect(sql).toMatch(/AFTER INSERT OR UPDATE OF product_id ON public\.courses/);
    expect(sql).toMatch(/is_simulated = false/);
    expect(sql).toMatch(/ON CONFLICT \(user_id, course_id\) DO NOTHING/);
  });
});

/** Achados do teste de ponta a ponta de 2026-11-28 (migration 20261128090000), rodado no banco de produção. */
describe("contratos do teste de ponta a ponta", () => {
  const body = (sql: string, fn: string) => sql.split(`CREATE OR REPLACE FUNCTION ${fn}`)[1]?.split("$function$;")[0] ?? "";

  it("a trava de status da venda lê o papel por auth.role() e deixa passar job do banco e reembolso registrado", () => {
    const fn = body(lastMigrationWith(/FUNCTION public\.protect_transaction_status/), "public.protect_transaction_status()");
    expect(fn).toMatch(/COALESCE\(auth\.role\(\), ''\)/);
    expect(fn).not.toMatch(/request\.jwt\.claim\.role/);
    expect(fn).toMatch(/session_user NOT IN \('authenticator', 'anon', 'authenticated'\)/);
    expect(fn).toMatch(/NEW\.status = 'refunded' AND current_setting\('app\.tx_refund', true\) = 'on'/);
    const sql = lastMigrationWith(/app\.tx_refund/);
    expect(sql).toMatch(/set_config\(''app\.tx_refund'', ''on'', true\)/);
    expect(sql).toMatch(/set_config\(''app\.tx_refund'', ''off'', true\)/);
  });

  it("seller não cria produto já no ar nem escolhe a classificação", () => {
    const sql = lastMigrationWith(/guard_product_insert/);
    expect(sql).toMatch(/ALTER COLUMN status SET DEFAULT 'draft'/);
    expect(sql).toMatch(/NEW\.status NOT IN \('draft', 'pending_review'\) THEN NEW\.status := 'draft'/);
    expect(sql).toMatch(/NEW\.classification := 'white'/);
    expect(sql).toMatch(/BEFORE INSERT ON public\.products/);
    const editor = source.find((f) => f.path.endsWith("ProductEditor.tsx"))?.text ?? "";
    expect(editor).toMatch(/status: "draft", user_id: user\.id/);
  });

  it("saldo congelado pelo admin barra o saque (a trava lia só a coluna antiga)", () => {
    const fn = body(lastMigrationWith(/FUNCTION public\.enforce_kyc_on_withdrawal/), "public.enforce_kyc_on_withdrawal()");
    expect(fn).toMatch(/COALESCE\(balance_frozen, false\)/);
    expect(fn).not.toMatch(/KYC/);
  });

  it("reembolso do seller confere a conta pelo user_id e barra saldo congelado", () => {
    const sql = lastMigrationWith(/WHERE user_id = _uid AND account_status = ''blocked''/);
    expect(sql).toMatch(/seller_refund_transaction\(uuid,numeric,text\)'::regprocedure/);
    expect(sql).toMatch(/balance_frozen/);
    expect(sql).toMatch(/fmt_brl\(_net\)/);
  });

  it("o valor retido do cartão volta para o saldo quando a venda paga vence o prazo", () => {
    const sql = lastMigrationWith(/release_due_card_holds/);
    expect(sql).toMatch(/WHERE status IN \('{1,2}approved'{1,2}, '{1,2}paid'{1,2}, '{1,2}completed'{1,2}\)/);
    // Venda com reserva que dura mais que o prazo do cartão sai em duas etapas, cada uma com a sua chave no livro-caixa.
    expect(sql).toMatch(/tx_holdrelease_/);
    expect(sql).toMatch(/tx_retrelease_/);
  });

  it("reembolso de uma compra não tira o curso de quem tem outra compra paga do mesmo produto", () => {
    const fn = body(lastMigrationWith(/FUNCTION app_private\.revoke_access_for_tx/), "app_private.revoke_access_for_tx(_tx uuid)");
    expect(fn).toMatch(/o\.status IN \('approved', 'paid', 'completed'\) AND o\.is_simulated = false/);
    expect(fn).toMatch(/UPDATE public\.user_access SET transaction_id = _other/);
  });

  it("valores que o seller lê saem em real e os avisos não falam KYC", () => {
    const sql = lastMigrationWith(/FUNCTION app_private\.fmt_brl/);
    expect(sql).toMatch(/'R\$ ' \|\| replace\(replace\(replace\(to_char/);
    expect(sql).toMatch(/app_private\.fmt_brl\(_available\)/);
    expect(sql).toMatch(/'Cadastro aprovado'/);
    const product = body(sql, "public.enforce_account_status_on_product()");
    expect(product).not.toMatch(/KYC/);
  });
});

describe("contratos da auditoria de 2026-11-28", () => {
  const audit = () => lastMigrationWith(/admin_ban_seller\(_target uuid, _reason text\)/);
  const notices = () => lastMigrationWith(/guard_notification_update/);

  it("produto desativado ou apagado pela equipe não volta pelas mãos do seller", () => {
    const sql = lastMigrationWith(/FUNCTION public\.guard_product_self_update/);
    expect(sql).toMatch(/NEW\.rejection_reason := OLD\.rejection_reason/);
    expect(sql).toMatch(/IF OLD\.deleted_at IS NOT NULL THEN\s+NEW\.deleted_at := OLD\.deleted_at;/);
    expect(sql).toMatch(/A equipe desativou este produto/);
    expect(sql).not.toMatch(/'manager'::app_role/);
  });

  it("buckets sem SVG e com lista de tipos", () => {
    const sql = audit();
    expect(sql).toMatch(/array_remove\(allowed_mime_types, 'image\/svg\+xml'\)/);
    expect(sql).toMatch(/WHERE id = 'course-content'/);
    expect(sql).toMatch(/WHERE id = 'ticket-attachments'/);
  });

  it("link de pagamento: só conta aprovada cria e os contadores nascem zerados", () => {
    const sql = audit();
    expect(sql).toMatch(/trg_00_guard_payment_link_insert BEFORE INSERT ON public\.payment_links/);
    expect(sql).toMatch(/NEW\.clicks := 0;/);
    expect(sql).toMatch(/NEW\.admin_status := 'clear';/);
  });

  it("cupom tem limite por IP, reembolso do seller pede a senha e o banimento derruba as sessões", () => {
    const sql = audit();
    expect(sql).toMatch(/coupon_ip:/);
    expect(sql).toMatch(/assert_recent_auth\(\);/);
    expect(sql).toMatch(/banned_until = now\(\) \+ interval '100 years'/);
    expect(sql).toMatch(/PERFORM app_private\.revoke_user_sessions\(_target\)/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.revoke_user_sessions\(uuid\) TO service_role/);
    const ban = source.find((f) => f.path.endsWith("AdminSellersTab.tsx"))?.text ?? "";
    expect(ban).toMatch(/rpc\("admin_ban_seller"/);
  });

  it("venda aprovada avisa uma vez, só na passagem para pago", () => {
    const sql = notices();
    expect(sql).toMatch(/IF TG_OP = 'UPDATE' AND OLD\.status IN \('approved', 'paid', 'completed'\) THEN RETURN NEW; END IF;/);
    expect(sql).toMatch(/AFTER INSERT OR UPDATE OF status ON public\.transactions/);
    expect(sql).toMatch(/'\/vendas\?venda=' \|\| NEW\.id::text/);
  });

  it("aviso da equipe fica fixado: marcar todas não leva e o seller só mexe na leitura", () => {
    const sql = notices();
    expect(sql).toMatch(/WHERE user_id = _uid AND NOT is_read AND NOT requires_ack/);
    expect(sql).toMatch(/current_setting\('app\.notif_ack', true\), ''\) <> 'on'/);
    expect(sql).toMatch(/NEW\.requires_ack := OLD\.requires_ack;/);
    expect(sql).toMatch(/VALUES \(_user_id, v_title, v_msg, v_type, v_admin, v_batch, true, v_link\)/);
    expect(sql).toMatch(/ALTER PUBLICATION supabase_realtime ADD TABLE public\.notifications/);
    const panel = source.find((f) => f.path.endsWith("useNotifications.ts"))?.text ?? "";
    expect(panel).toMatch(/rpc\("mark_notifications_read"\)/);
    expect(panel).toMatch(/rpc\("acknowledge_notification", \{ _id: n\.id \}\)/);
  });
});

describe("área de membros sem produto não fica aberta", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/20261204120000_area_sem_produto_fechada.sql"), "utf8");
  const policies = sql.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");

  it("a política que abria toda área publicada sem produto foi removida", () => {
    expect(policies).toMatch(/DROP POLICY IF EXISTS "Published courses visible" ON public\.courses;/);
    expect(policies).not.toMatch(/CREATE POLICY "Published courses visible"/);
  });

  it("módulos, aulas e comentários só abrem para dono, admin ou aluno com acesso ativo", () => {
    expect(policies).not.toMatch(/product_id IS NULL/i);
    for (const table of ["modules", "lessons", "lesson_comments"]) {
      const block = policies.slice(policies.indexOf(`ON public.${table} FOR SELECT`));
      expect(block).toMatch(/c\.user_id = auth\.uid\(\)/);
      expect(block).toMatch(/ua\.status = 'active'/);
    }
  });
});

describe("dinheiro não aceita escrita direta, nem de admin", () => {
  const sql = lastMigrationWith(/guard_withdrawal_direct_update/);

  it("as políticas de escrita direta em venda, ajuste, comissão, chave e saque foram removidas", () => {
    for (const policy of [
      "Admins can update transactions", "Admin can manage adjustments", "Admins insert commissions",
      "Admins manage all affiliate sales", "Admins can insert pix keys", "Admins can insert bank accounts",
      "Admins can update bank accounts", "Admins manage auto withdraw", "Admins can insert withdrawals",
    ]) expect(sql).toContain(`DROP POLICY IF EXISTS "${policy}"`);
    // O que volta é só leitura.
    const created = sql.match(/CREATE POLICY[^;]+;/g) ?? [];
    expect(created.length).toBeGreaterThan(0);
    for (const statement of created) expect(statement).toMatch(/FOR SELECT/);
  });

  it("na escrita direta o saque só pode ser recusado; valor, dono e destino não mudam", () => {
    expect(sql).toMatch(/current_user NOT IN \('authenticated', 'anon'\)/);
    expect(sql).toMatch(/NEW\.status <> 'rejected'/);
    for (const column of ["user_id", "amount", "net_amount", "pix_key_id", "bank_account_id", "crypto_address"]) {
      expect(sql).toContain(`NEW.${column} IS DISTINCT FROM OLD.${column}`);
    }
    // Precisa ser INVOKER: com SECURITY DEFINER o current_user vira o dono e o guarda nunca dispara.
    const fn = sql.slice(sql.indexOf("FUNCTION public.guard_withdrawal_direct_update"), sql.indexOf("DROP TRIGGER IF EXISTS trg_01_guard_withdrawal_direct_update"));
    expect(fn).not.toMatch(/SECURITY DEFINER/);
  });

  it("a tela do admin não escreve direto em venda, ajuste, comissão nem cria saque", () => {
    const direct = /from\("(transactions|balance_adjustments|staff_commissions_ledger|affiliate_sales|seller_auto_withdraw)"\)\s*\.(update|insert|upsert|delete)\(/;
    expect(source.filter((f) => direct.test(f.text)).map((f) => f.path)).toEqual([]);
    expect(source.filter((f) => /from\("withdrawals"\)\s*\.(insert|upsert|delete)\(/.test(f.text)).map((f) => f.path)).toEqual([]);
    const approves = source.filter((f) => /from\("withdrawals"\)\s*\.update\(\{[^}]*status:\s*"(?!rejected)/.test(f.text));
    expect(approves.map((f) => f.path)).toEqual([]);
  });

  it("a chave Pix do perfil não muda pela mão do próprio dono e a visão de perguntas de prova fechou", () => {
    expect(sql).toMatch(/trg_a_lock_profile_pix_self BEFORE UPDATE ON public\.profiles/);
    expect(sql).toMatch(/REVOKE ALL ON public\.quiz_questions_safe FROM anon, authenticated/);
    expect(source.filter((f) => /quiz_questions_safe/.test(f.text) && !/integrations\/supabase\/types/.test(f.path)).map((f) => f.path)).toEqual([]);
  });
});
