import { Check, ChevronDown, IdCard, Lock, LockKeyhole, Phone, Store, User, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { VenxpayLogo } from "@/components/VenxpayLogo";
import { AFTER_SIGNUP, SIGNUP_STEPS, STEP_REASONS, type AccountPreview } from "@/features/auth/authModel";
import { Tight } from "@/components/landing-vp/Tight";

/**
 * Painel ao lado do formulário (computador), no mesmo verde do topo da landing. Muda com a tela:
 * - entrar: a tela real do painel (captura com dados de exemplo, avisado) com o aviso de venda que o painel mostra;
 * - cadastro: a conta que se monta com o que a pessoa digita (o anel em volta da foto enche a cada passo, o saldo
 *   de conta nova, cada dado numa linha; documento mascarado, senha só como força), o caminho até a primeira venda
 *   e, embaixo, por que pedimos o dado daquele passo;
 * - recuperação: os três passos e o que muda depois da troca.
 * Tudo aqui precisa ser verdade sobre o produto (sem prazo, número ou selo inventado): o saldo de uma conta nova é R$ 0,00.
 */
export type AsideMode = "login" | "signup" | "recovery";

export interface AuthAsideProps {
  mode?: AsideMode;
  /** Passo atual do cadastro (1 a 6). */
  step?: number;
  /** Prévia da conta enquanto a pessoa preenche o cadastro. */
  preview?: AccountPreview | null;
  className?: string;
}

/** O que o painel mostra de verdade a quem entra. */
const LOGIN_FACTS = [
  { t: "Saldo", d: "Separado entre disponível, em análise e aguardando liberação." },
  { t: "Vendas", d: "Cada venda com a situação real, a taxa e o que você recebe." },
  { t: "Saques", d: "Pedidos por Pix, sempre confirmados com a sua senha." },
] as const;

const RECOVERY_STEPS = [
  { t: "Informe o e-mail da conta", d: "O mesmo que você usa para entrar no painel." },
  { t: "Digite o código", d: "Seis números que chegam nesse e-mail." },
  { t: "Crie a nova senha", d: "Com 8 ou mais caracteres, maiúscula, minúscula e número." },
] as const;

/** O caminho inteiro, em ordem real: o trecho do cadastro enche conforme os passos andam. */
const PATH = ["Cadastro", "Documentos", "Aprovação", "Primeira venda"] as const;

function Brand() {
  return (
    <div className="relative flex items-center gap-2.5">
      <span className="vp-auth-logo-tile"><VenxpayLogo size={30} plate={false} /></span>
      <span className="text-[19px] font-extrabold tracking-[-0.035em]">vemprapay</span>
    </div>
  );
}

function greeting(now = new Date()): string {
  const h = now.getHours();
  return h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
}

/** Uma linha da prévia: o valor quando já foi preenchido, um traço cinza quando ainda não. */
function Row({ icon: Icon, label, value, active, locked }: { icon: LucideIcon; label: string; value: string; active: boolean; locked?: boolean }) {
  return (
    <div className="vp-acct-row" data-active={active ? "" : undefined} data-filled={value ? "" : undefined}>
      <dt><Icon aria-hidden="true" />{label}</dt>
      <dd>
        {value ? (
          <>
            <span className="vp-acct-value">{value}</span>
            {locked ? <Lock className="vp-acct-mark" /> : <Check className="vp-acct-mark" />}
          </>
        ) : (
          <span className="vp-acct-bar" />
        )}
      </dd>
    </div>
  );
}

const EMPTY_PREVIEW: AccountPreview = {
  step: 1, typeLabel: "Pessoa física", initials: "", greetingName: "", fullName: "", email: "", phone: "",
  documentLabel: "CPF", documentMasked: "", companyName: "", segmentLabel: "", passwordLevel: 0, passwordLabel: "", ready: false, created: false,
};

/** As linhas da conta (nome, contato, documento, negócio, senha); a do passo atual fica destacada. */
function AccountRows({ preview: p, step }: { preview: AccountPreview; step: number }) {
  const password = p.passwordLevel > 0 ? `•••••••• ${p.passwordLabel.toLowerCase()}` : "";
  return (
    <dl className="vp-acct-rows">
      <Row icon={User} label="Nome completo" value={p.fullName} active={step === 1} />
      <Row icon={Phone} label="WhatsApp" value={p.phone} active={step === 2} />
      <Row icon={IdCard} label={p.documentLabel} value={p.documentMasked} active={step === 3} locked />
      {p.documentLabel === "CNPJ" && <Row icon={Store} label="Razão social" value={p.companyName} active={step === 3} />}
      <Row icon={Store} label="Você vende" value={p.segmentLabel} active={step === 4} />
      <Row icon={LockKeyhole} label="Senha" value={password} active={step === 5} locked />
    </dl>
  );
}

/** Comprimento do anel de progresso (raio 26). */
const RING = 2 * Math.PI * 26;

const helloOf = (p: AccountPreview) => (p.greetingName ? `${greeting()}, ${p.greetingName}` : "Sua conta");

/** A conta montada com o que a pessoa digitou. Repete o formulário, então fica fora do leitor de tela. */
export function AccountCard({ preview, step }: { preview: AccountPreview; step: number }) {
  const p = preview;
  const chip = p.created ? "Conta criada" : p.ready && step === 6 ? "Pronta para criar" : p.typeLabel;
  // Passos já concluídos (o atual ainda não conta); com a conta criada, o anel fecha.
  const done = p.created ? 1 : Math.min(Math.max(step - 1, 0), SIGNUP_STEPS.length) / SIGNUP_STEPS.length;
  return (
    <div className="vp-acct" aria-hidden="true" data-testid="account-preview">
      <div className="vp-acct-head">
        <span className="vp-acct-ring">
          <svg viewBox="0 0 56 56"><circle cx="28" cy="28" r="26" /><circle cx="28" cy="28" r="26" strokeDasharray={RING} strokeDashoffset={RING * (1 - done)} /></svg>
          <span className="vp-acct-avatar">{p.initials || <User />}</span>
        </span>
        <div className="min-w-0 flex-1">
          <p className="vp-acct-hello">{helloOf(p)}</p>
          {p.email ? <p className="vp-acct-sub">{p.email}</p> : <span className="vp-acct-bar mt-1.5" style={{ width: "58%" }} />}
        </div>
        <span className="vp-acct-chip" data-tone={p.created || (p.ready && step === 6) ? "ok" : undefined}>{chip}</span>
      </div>

      <div className="vp-acct-balance">
        <div className="vp-acct-bal-top"><p className="vp-acct-bal-label">Saldo disponível</p><span className="vp-acct-bal-tag">Conta nova</span></div>
        <p className="vp-acct-money">R$ <b>0</b>,00</p>
        <p className="vp-acct-bal-hint">Sua primeira venda aparece aqui.</p>
      </div>

      <AccountRows preview={p} step={step} />
    </div>
  );
}

/**
 * Celular e tablet (sem o painel ao lado): a mesma conta numa faixa que abre. Fechada, mostra só a saudação e o
 * e-mail, que mudam enquanto a pessoa digita; aberta, as linhas da conta e por que o passo pede o que pede.
 */
export function AccountStrip({ preview, step }: { preview: AccountPreview; step: number }) {
  const p = preview;
  const current = Math.min(Math.max(step, 1), STEP_REASONS.length);
  const reason = STEP_REASONS[current - 1];
  return (
    <details className="auth-mini" data-testid="account-strip">
      <summary>
        <span className="vp-acct-avatar" aria-hidden="true">{p.initials || <User />}</span>
        <span className="min-w-0 flex-1">
          <span className="auth-mini-hello">{helloOf(p)}</span>
          <span className="auth-mini-sub">{p.email || "Seus dados aparecem aqui."}</span>
        </span>
        <span className="auth-mini-more">Ver conta<ChevronDown aria-hidden="true" /></span>
      </summary>
      <div aria-hidden="true"><AccountRows preview={p} step={current} /></div>
      <p className="auth-mini-why"><b>{reason.title}</b> {reason.text}</p>
    </details>
  );
}

/** Revisão: o que vem depois de criar a conta, em ordem. */
export function AfterSignupList({ className, tone = "light" }: { className?: string; tone?: "light" | "green" }) {
  return (
    <ol className={cn("auth-next", className)} data-tone={tone} aria-label="Depois de criar a conta">
      {AFTER_SIGNUP.map((item, index) => (
        <li key={item.title}>
          <span className="auth-next-n" aria-hidden="true">{index + 1}</span>
          <span><b>{item.title}</b> {item.text}</span>
        </li>
      ))}
    </ol>
  );
}

/** A conta numa linha: quem é, o e-mail, o documento só com o fim, e o saldo com que toda conta nasce. Repete o formulário, então fica fora do leitor de tela. */
export function AccountLine({ preview: p }: { preview: AccountPreview }) {
  return (
    <div className="au-id" aria-hidden="true" data-testid="account-preview">
      <span className="au-id-avatar">{p.initials || <User />}</span>
      <div className="min-w-0 flex-1">
        <p className="au-id-name">{p.fullName || "Sua conta aparece aqui"}</p>
        <p className="au-id-sub">{[p.email, p.documentMasked && `${p.documentLabel} ${p.documentMasked}`].filter(Boolean).join("  ") || "Conforme você preenche."}</p>
      </div>
      <div className="au-id-bal"><span>Saldo inicial</span><b>R$ 0,00</b></div>
    </div>
  );
}

export function AuthAside({ mode = "login", step = 1, preview, className }: AuthAsideProps) {
  const current = Math.min(Math.max(step, 1), STEP_REASONS.length);
  const reason = STEP_REASONS[current - 1];
  const created = !!preview?.created;

  return (
    <aside className={cn("vp-auth-aside relative isolate flex h-full flex-col overflow-hidden px-10 py-9 xl:px-14", className)} aria-label="Sobre a Vemprapay" data-mode={mode}>
      <Brand />

      {mode === "login" && (
        <>
          <div className="relative mt-auto max-w-[470px]">
            <h2 className="vp-auth-title"><Tight>Seu saldo, suas vendas e seus saques, do jeito que estão agora.</Tight></h2>
            <p className="vp-auth-text mt-4">Entre para ver cada venda com o status real e o saldo separado entre disponível, em análise e aguardando liberação.</p>
          </div>
          <dl className="au-facts" aria-label="O que você encontra ao entrar">
            {LOGIN_FACTS.map((f) => (
              <div key={f.t}><dt>{f.t}</dt><dd>{f.d}</dd></div>
            ))}
          </dl>
        </>
      )}

      {mode === "signup" && (
        // Sem cartão, sem barras cinza: só tipografia sobre o verde. O caminho real até a primeira venda, com o
        // cadastro aberto no passo em que a pessoa está, e a conta dela numa linha embaixo.
        <div className="au-side relative my-auto flex w-full max-w-[470px] flex-col py-8">
          <h2 className="vp-auth-title"><Tight>{created ? "Falta só confirmar o seu e-mail." : "Do cadastro à primeira venda."}</Tight></h2>
          <p className="vp-auth-text mt-3">
            {created
              ? "Abra o link que enviamos e entre no painel. Depois é enviar os documentos e montar o primeiro produto."
              : "São quatro etapas. Você está na primeira, e nada é criado antes de você confirmar no último passo."}
          </p>

          <ol className="au-road" aria-label="O caminho até a primeira venda">
            <li data-state={created ? "done" : "now"}>
              <span className="au-road-mark" aria-hidden="true">{created ? <Check /> : 1}</span>
              <div className="min-w-0">
                <p className="au-road-title">Cadastro</p>
                {!created && (
                  <>
                    <p className="au-road-meta">Passo {current} de {SIGNUP_STEPS.length}, {SIGNUP_STEPS[current - 1].tag.toLowerCase()}</p>
                    <div className="au-ticks" aria-hidden="true">{SIGNUP_STEPS.map((st, i) => <i key={st.tag} data-on={i < current - 1 ? "" : undefined} data-now={i === current - 1 ? "" : undefined} />)}</div>
                    {current < SIGNUP_STEPS.length && (
                      <p key={current} className="vp-auth-swap au-road-why" aria-live="polite"><b>{reason.title}</b> {reason.text}</p>
                    )}
                  </>
                )}
              </div>
            </li>
            <li data-state={created ? "now" : undefined}>
              <span className="au-road-mark" aria-hidden="true">2</span>
              <div><p className="au-road-title">Documentos</p><p className="au-road-meta">Você entra no painel e envia os documentos de identidade.</p></div>
            </li>
            <li>
              <span className="au-road-mark" aria-hidden="true">3</span>
              <div><p className="au-road-title">Aprovação</p><p className="au-road-meta">A equipe confere o cadastro.</p></div>
            </li>
            <li>
              <span className="au-road-mark" aria-hidden="true">4</span>
              <div><p className="au-road-title">Primeira venda</p><p className="au-road-meta">Aprovado, você cria produtos e saca.</p></div>
            </li>
          </ol>

          <AccountLine preview={preview ?? EMPTY_PREVIEW} />
        </div>
      )}

      {mode === "recovery" && (
        <div className="relative my-auto max-w-[460px] py-10">
          <h2 className="vp-auth-title"><Tight>Recupere o acesso em três passos.</Tight></h2>
          <ol className="vp-auth-steps">
            {RECOVERY_STEPS.map((s, i) => (
              <li key={s.t}>
                <span className="vp-auth-dot" aria-hidden>{i + 1}</span>
                <div><p className="text-[16px] font-bold leading-snug">{s.t}</p><p className="vp-auth-text mt-1 text-[14.5px]">{s.d}</p></div>
              </li>
            ))}
          </ol>
          <p className="vp-auth-text vp-auth-callout">Depois da troca, todos os aparelhos conectados saem da conta. Quem estava usando a sua senha antiga perde o acesso na hora.</p>
        </div>
      )}
    </aside>
  );
}

export default AuthAside;
