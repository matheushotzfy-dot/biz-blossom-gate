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
    // A última migration que cita o gatilho tem de criá-lo (nenhuma depois o derruba).
    expect(lastMigrationWith(/trg_zz_clear_profile_admin_notes/)).toMatch(/CREATE TRIGGER trg_zz_clear_profile_admin_notes/);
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
    // a função antiga era escrita dentro de uma string (aspas dobradas, sem alias); a da rodada 7 é escrita direto e lê
    // `race_board_all ... b`: a mesma regra, com as aspas casando dos dois lados
    expect(sql).toMatch(/has_role\(auth\.uid\(\), ('{1,2})admin\1::public\.app_role\) THEN (?:b\.)?is_manual ELSE NULL::boolean END AS is_manual/);
    // se o ranking lê o ranking inteiro sem máscara, quem está logado não pode chamar essa função direto
    if (/race_board_all/.test(sql)) expect(sql).toMatch(/REVOKE ALL ON FUNCTION app_private\.race_board_all\(uuid\) FROM PUBLIC, anon, authenticated;/);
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
    // A criação saiu do editor para a criação rápida (`product-create/productApi.ts`); a cópia de produto também passa por lá.
    const api = source.find((f) => f.path.endsWith("productApi.ts"))?.text ?? "";
    expect(api).toMatch(/status: "draft", user_id: userId/);
    expect(api).not.toMatch(/status: "active"/);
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
  // Arquivo da auditoria de 2026-11-28 (trata de vários assuntos); o banimento é conferido na definição mais nova.
  const audit = () => readFileSync(join(ROOT, "supabase", "migrations", "20261128100000_auditoria_seguranca_banco.sql"), "utf8");
  const banFn = () => lastMigrationWith(/FUNCTION app_private\.admin_ban_seller\(_target uuid, _reason text\)/);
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
    expect(banFn()).toMatch(/assert_recent_auth\(\);/);
    expect(banFn()).toMatch(/banned_until = now\(\) \+ interval '100 years'/);
    expect(banFn()).toMatch(/PERFORM app_private\.revoke_user_sessions\(_target\)/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.revoke_user_sessions\(uuid\) TO service_role/);
    const ban = source.find((f) => f.path.endsWith("SellerSheet.tsx"))?.text ?? "";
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
  // A blindagem (políticas e chave Pix) mora numa migration; o guarda do saque foi regravado depois, quando o
  // saque em cripto ganhou colunas próprias, então cada conferência lê a migration mais recente do seu assunto.
  const sql = lastMigrationWith(/DROP POLICY IF EXISTS "Admins can insert withdrawals"/);
  const guardSql = lastMigrationWith(/FUNCTION public\.guard_withdrawal_direct_update/);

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
    const start = guardSql.indexOf("FUNCTION public.guard_withdrawal_direct_update");
    const fn = guardSql.slice(start, guardSql.indexOf("$function$;", start));
    expect(fn).toMatch(/current_user NOT IN \('authenticated', 'anon'\)/);
    expect(fn).toMatch(/NEW\.status <> 'rejected'/);
    for (const column of ["user_id", "amount", "net_amount", "pix_key_id", "bank_account_id", "crypto_address", "crypto_quote_id", "crypto_rate", "crypto_amount", "crypto_tx_hash"]) {
      expect(fn).toContain(`NEW.${column} IS DISTINCT FROM OLD.${column}`);
    }
    // Precisa ser INVOKER: com SECURITY DEFINER o current_user vira o dono e o guarda nunca dispara.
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


describe("saque em cripto: só conta liberada, só USDT/TRON, com cotação do servidor", () => {
  const sql = lastMigrationWith(/crypto_withdrawal_terms_tg/);
  const fn = (name: string) => { const i = sql.indexOf(`FUNCTION ${name}`); return sql.slice(i, sql.indexOf("$function$;", i)); };

  it("vem desligado e ninguém lê ou escreve as tabelas direto", () => {
    expect(sql).toMatch(/enabled boolean NOT NULL DEFAULT false/);
    for (const table of ["crypto_withdraw_settings", "crypto_withdraw_access", "crypto_quotes"]) {
      expect(sql).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`);
      expect(sql).toContain(`REVOKE ALL ON public.${table} FROM PUBLIC, anon, authenticated;`);
    }
    expect(sql).not.toMatch(/CREATE POLICY/);
  });

  it("o pedido passa pela trava: conta liberada, USDT na TRC20, endereço conferido e cotação própria, válida e de uso único", () => {
    const gate = fn("app_private.crypto_withdrawal_terms_tg");
    expect(gate).toMatch(/NOT app_private\.crypto_withdraw_enabled\(NEW\.user_id\)/);
    expect(gate).toMatch(/crypto_currency IS DISTINCT FROM 'USDT' OR NEW\.crypto_network IS DISTINCT FROM 'TRC20'/);
    expect(gate).toMatch(/NOT app_private\.tron_address_ok\(NEW\.crypto_address\)/);
    expect(gate).toMatch(/WHERE id = NEW\.crypto_quote_id AND user_id = NEW\.user_id FOR UPDATE/);
    expect(gate).toMatch(/q\.used_at IS NOT NULL/);
    expect(gate).toMatch(/q\.expires_at < clock_timestamp\(\)/);
    // O USDT sai do líquido e da cotação guardada, cortado na segunda casa; o que o cliente mandar é ignorado.
    expect(gate).toMatch(/NEW\.crypto_amount := trunc\(NEW\.net_amount \/ q\.rate, 2\)/);
    expect(gate).toMatch(/NEW\.crypto_tx_hash := NULL/);
    expect(sql).toMatch(/CREATE TRIGGER trg_20_crypto_withdrawal_terms BEFORE INSERT ON public\.withdrawals/);
  });

  it("a taxa do cripto é só a porcentagem das condições e a conferência do endereço usa divisão inteira", () => {
    const fee = fn("public.enforce_withdrawal_fee");
    expect(fee).toMatch(/ROUND\(NEW\.amount \* t\.fee_pct \/ 100, 2\)/);
    expect(fee).not.toMatch(/0\.05\) \+ 5/);
    const addr = fn("app_private.tron_address_ok");
    expect(addr).toMatch(/div\(n, 256\)/);
    expect(addr).not.toMatch(/trunc\(n \/ 256\)/);
  });

  it("só a chave de serviço cria cotação; ligar, mudar condições e fechar com o hash pedem admin e senha recente", () => {
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION app_private\.create_crypto_quote\(uuid, numeric, text\), public\.create_crypto_quote\(uuid, numeric, text\) FROM PUBLIC, anon, authenticated;/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION app_private\.create_crypto_quote\(uuid, numeric, text\), public\.create_crypto_quote\(uuid, numeric, text\) TO service_role;/);
    for (const name of ["admin_set_crypto_withdraw", "admin_set_crypto_terms", "admin_complete_crypto_withdrawal"]) {
      expect(fn(`app_private.${name}`)).toMatch(/_admin uuid := app_private\.assert_admin\(\)/);
      expect(fn(`app_private.${name}`)).toMatch(/app_private\.admin_audit\(/);
      expect(fn(`public.${name}`)).toMatch(/PERFORM app_private\.assert_recent_auth\(\)/);
    }
    const done = fn("app_private.admin_complete_crypto_withdrawal");
    expect(done).toMatch(/_h !~ '\^\[0-9a-f\]\{64\}\$'/);
    expect(done).toMatch(/w\.status <> 'pending'/);
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS withdrawals_crypto_tx_hash_key/);
  });

  it("a função de borda só aceita USDT na TRC20 com o id da cotação, e a de cotação não devolve o preço de mercado", () => {
    const action = readFileSync(join(ROOT, "supabase", "functions", "sensitive-financial-action", "index.ts"), "utf8");
    expect(action).toMatch(/crypto_currency: z\.literal\("USDT"\)/);
    expect(action).toMatch(/crypto_network: z\.literal\("TRC20"\)/);
    expect(action).toMatch(/!payload\.crypto_quote_id/);
    expect(action).not.toMatch(/"BTC"|"XMR"/);
    const quote = readFileSync(join(ROOT, "supabase", "functions", "crypto-quote", "index.ts"), "utf8");
    expect(quote).toMatch(/admin\.rpc\("create_crypto_quote"/);
    // O preço de mercado entra só na chamada ao banco; nenhuma resposta ao navegador o leva.
    expect(quote.match(/json\(req,[^\n]*market/g)).toBeNull();
    expect(quote).toMatch(/quote: \{ id: quote\.quote_id, rate: Number\(quote\.rate\), fee_pct: Number\(quote\.fee_pct\), expires_at: quote\.expires_at, seconds: quote\.seconds \}/);
  });
});

describe("comissão do gerente é uma parte da taxa da venda (2026-12-14)", () => {
  const sql = lastMigrationWith(/FUNCTION public\.apply_staff_commission_on_tx/);
  const accrual = sql.slice(sql.indexOf("FUNCTION public.apply_staff_commission_on_tx"), sql.indexOf("ELSIF NEW.status IN ('refunded'"));

  it("a base é a taxa cobrada na venda, nunca o líquido do seller, e venda sem taxa não gera comissão", () => {
    expect(accrual).toMatch(/_base:=GREATEST\(COALESCE\(NEW\.fee_amount,0\)-COALESCE\(NEW\.fee_refunded_amount,0\),0\)/);
    expect(accrual).toMatch(/_amount:=round\(\(_base\*_pct\/100\)::numeric,2\)/);
    expect(accrual).toMatch(/IF _amount<=0 THEN RETURN NEW; END IF;/);
    expect(accrual).not.toMatch(/net_amount/);
    // A comissão nunca passa da taxa: o percentual é limitado a 100.
    expect(accrual).toMatch(/LEAST\(COALESCE\(public\.resolve_commission_pct\(_staff,NEW\.user_id\),0\),100\)/);
  });

  it("o saldo é a soma dos lançamentos, sem depender da ordem deles", () => {
    const balance = lastMigrationWith(/FUNCTION public\.get_staff_commission_balance/);
    const body = balance.slice(balance.indexOf("FUNCTION public.get_staff_commission_balance"));
    expect(body.slice(0, 420)).toMatch(/SELECT sum\(amount\) FROM public\.staff_commissions_ledger WHERE staff_user_id = _staff/);
    expect(body.slice(0, 420)).not.toMatch(/ORDER BY created_at/);
  });

  it("as telas dizem taxa, não líquido, e o admin não grava mais a base antiga", () => {
    const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
    expect(read("src/features/staff-panel/CommissionSection.tsx")).toContain("% da taxa que cada venda paga da carteira gera");
    expect(read("src/features/staff/StaffSheet.tsx")).toContain("Comissão (% da taxa de cada venda)");
    expect(read("src/features/staff/StaffCreateDialog.tsx")).toContain("Comissão (% da taxa de cada venda)");
    // A % só muda pela RPC (`admin_configure_staff`, 0 a 50%, com auditoria): a tela de Comissões não grava mais direto.
    for (const p of ["src/pages/admin/tabs/AdminStaffCommissionsTab.tsx", "src/features/staff/CommissionSheet.tsx"]) {
      expect(read(p)).not.toMatch(/staff_commission_config"\)\.(upsert|update|insert)/);
      expect(read(p)).not.toContain('base: "net_amount"');
    }
    for (const p of ["src/features/staff-panel/CommissionSection.tsx", "src/features/staff-panel/PortfolioSection.tsx", "src/pages/admin/tabs/AdminStaffCommissionsTab.tsx", "src/features/staff/CommissionSheet.tsx", "src/features/staff/StaffSheet.tsx", "src/features/staff/StaffCreateDialog.tsx", "src/pages/admin/tabs/StaffManagementTab.tsx"]) {
      expect(read(p)).not.toMatch(/% (do|sobre o) (valor )?líquido/);
    }
  });
});

describe("o que o navegador guarda entre recargas (2026-12-19)", () => {
  const app = readFileSync(join(ROOT, "src/App.tsx"), "utf8");

  it("o cache de consultas vai para o sessionStorage, nunca para o localStorage", () => {
    expect(app).toMatch(/createSyncStoragePersister\(\{\s*storage: window\.sessionStorage/);
    expect(app).not.toMatch(/storage: window\.localStorage/);
    expect(app).toContain('window.localStorage.removeItem("venxpay-query-cache")');
  });

  it("nada consultado no admin, no painel da equipe ou no do sócio é guardado", () => {
    expect(app).toContain('const PRIVILEGED_PATHS = ["/admin-matheus", "/gerentes", "/socio"]');
    expect(app).toMatch(/shouldDehydrateQuery: \(query\) => defaultShouldDehydrateQuery\(query\) && !isPrivilegedPath\(\) && !privilegedQueries\.has\(query\.queryHash\)/);
  });

  it("qualquer saída da conta apaga o cache e o que estava guardado", () => {
    const block = app.slice(app.indexOf("supabase.auth.onAuthStateChange"));
    expect(block.slice(0, 260)).toMatch(/event !== "SIGNED_OUT"[\s\S]*queryClient\.clear\(\);[\s\S]*persister\?\.removeClient\(\)/);
  });
});

/**
 * Fase 2 do admin (2026-12-20, migration `20261220120000_fase2_sem_escrita_direta_admin.sql`): o admin não escreve
 * direto em saques, taxas individuais, permissões financeiras nem comissão; tudo passa por função com senha recente e
 * auditoria. A única escrita direta que sobra nessas tabelas é o gerente pedindo o próprio pagamento (`staff-panel`).
 */
describe("fase 2 do admin: sem escrita direta nas tabelas de dinheiro", () => {
  const TABLES = ["withdrawals", "custom_user_fees", "financial_role_permissions", "staff_commission_config", "staff_commission_overrides", "staff_commission_payouts"];
  const WRITES = new Set(["update", "insert", "upsert", "delete"]);
  const FROM = new RegExp(`\\.from\\(\\s*["'\`](${TABLES.join("|")})["'\`](?:\\s*as\\s+\\w+)?\\s*\\)`, "g");

  /** Métodos chamados em sequência depois do `.from(...)`, até a expressão acabar (mesmo quebrando linha). */
  function chainAfter(text: string, start: number): string[] {
    const methods: string[] = [];
    let depth = 0;
    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];
      if ("([{".includes(ch)) depth += 1;
      else if (")]}".includes(ch)) { depth -= 1; if (depth < 0) break; }
      else if (depth === 0 && (ch === ";" || ch === ",")) break;
      else if (depth === 0 && ch === "\n" && !/^\s*\./.test(text.slice(i + 1, i + 200))) break;
      else if (depth === 0 && ch === ".") {
        const m = /^\.\s*([A-Za-z_]\w*)\s*\(/.exec(text.slice(i, i + 60));
        if (m) methods.push(m[1]);
      }
    }
    return methods;
  }
  const directWrites = (text: string) => {
    const hits: string[] = [];
    for (const m of text.matchAll(FROM)) {
      const write = chainAfter(text, (m.index ?? 0) + m[0].length).find((x) => WRITES.has(x));
      if (write) hits.push(`${m[1]}.${write}`);
    }
    return hits;
  };

  it("o detector acha a escrita mesmo quebrando linha e ignora leitura", () => {
    expect(directWrites(`await supabase.from("withdrawals")\n  .update({ status: "rejected" })\n  .eq("id", id);`)).toEqual(["withdrawals.update"]);
    expect(directWrites(`supabase.from("custom_user_fees").upsert(payload, { onConflict: "user_id" })`)).toEqual(["custom_user_fees.upsert"]);
    expect(directWrites(`supabase.from("staff_commission_overrides" as never).delete().eq("id", o.id)`)).toEqual(["staff_commission_overrides.delete"]);
    expect(directWrites(`supabase.from("withdrawals").select("*").eq("user_id", uid).limit(10);\nconst x = y.update(1);`)).toEqual([]);
    expect(directWrites(`Promise.all([supabase.from("staff_commission_payouts").select("id"), other.insert(1)])`)).toEqual([]);
  });

  it("nenhum arquivo de src/ fora do painel da equipe grava direto nessas tabelas", () => {
    const offenders = source
      .filter((f) => !/[\\/]features[\\/]staff-panel[\\/]/.test(f.path))
      .flatMap((f) => directWrites(f.text).map((w) => `${f.path.slice(ROOT.length + 1)}: ${w}`));
    expect(offenders).toEqual([]);
  });

  it("o painel da equipe continua só pedindo o próprio pagamento (insert em staff_commission_payouts)", () => {
    const panel = source.filter((f) => /[\\/]features[\\/]staff-panel[\\/]/.test(f.path)).flatMap((f) => directWrites(f.text));
    expect(panel.every((w) => w === "staff_commission_payouts.insert")).toBe(true);
  });
});
