/**
 * Entrada do aluno: entrar, primeiro acesso (criar conta com o e-mail da compra), confirmar o e-mail e recuperar a
 * senha por código. O login passa sempre pela função `gated-login` (limite de tentativas, conta bloqueada); depois de
 * trocar a senha todas as sessões são encerradas e a pessoa entra de novo por ela. `?voltar=` leva de volta à aula
 * em que a pessoa estava; `?motivo=sessao` explica por que ela caiu aqui.
 */
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Check, Eye, EyeOff } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Seo } from "@/components/Seo";
import { VenxpayLogo } from "@/components/VenxpayLogo";
import { useMemberSkin } from "@/hooks/useMemberSkin";
import { safeReturnPath } from "@/components/member/courseModel";
import { PASSWORD_HINT, PASSWORD_RE, codeProblem, isEmail, loginProblem, newPasswordProblem, resetRequestProblem, withTimeout } from "@/components/member/authModel";
import { Note, Spinner } from "@/components/member/ui";

type Mode = "login" | "register" | "confirm" | "recover-email" | "recover-code";

const HOME = "/membros-area";
const TIMEOUT_MS = 20_000;
const RESEND_WAIT = 60;

function PasswordField({ id, value, onChange, autoComplete, disabled, describedBy, label }: {
  id: string; value: string; onChange: (v: string) => void; autoComplete: string; disabled?: boolean; describedBy?: string; label: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="alu-label">{label}</label>
      <div className="alu-pass">
        <input id={id} className="alu-field" type={show ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} disabled={disabled} aria-describedby={describedBy} />
        <button type="button" className="alu-icon" onClick={() => setShow((s) => !s)} aria-label={show ? "Esconder a senha" : "Mostrar a senha"} aria-pressed={show}>
          {show ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
        </button>
      </div>
    </div>
  );
}

const COPY: Record<Mode, { title: string; sub: string; cta: string }> = {
  login: { title: "Entrar", sub: "Acesse seus cursos com o e-mail que você usou na compra.", cta: "Entrar" },
  register: { title: "Primeiro acesso", sub: "Crie sua senha usando o mesmo e-mail da compra. Os cursos comprados com ele aparecem sozinhos.", cta: "Criar conta" },
  confirm: { title: "Confirme seu e-mail", sub: "", cta: "" },
  "recover-email": { title: "Recuperar a senha", sub: "Mandamos um código de 6 números para o e-mail da sua conta.", cta: "Enviar código" },
  "recover-code": { title: "Criar nova senha", sub: "Digite o código que chegou no e-mail e escolha a nova senha.", cta: "Salvar nova senha" },
};

export default function MemberAuth() {
  useMemberSkin();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const back = safeReturnPath(params.get("voltar")) ?? HOME;
  const [mode, setMode] = useState<Mode>(params.get("modo") === "criar" ? "register" : "login");
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(params.get("motivo") === "sessao" ? "Sua sessão terminou. Entre de novo para continuar de onde parou." : "");
  const [checking, setChecking] = useState(true);
  const [resendIn, setResendIn] = useState(0);
  const verified = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let alive = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!alive) return;
      if (data.session) navigate(back, { replace: true });
      else setChecking(false);
    }, () => { if (alive) setChecking(false); });
    return () => { alive = false; };
  }, [navigate, back]);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const go = (next: Mode, keepNotice = false) => {
    // Saiu da troca de senha com o código já conferido: a sessão aberta por ele não pode ficar valendo.
    if (verified.current && next !== "recover-code") { verified.current = false; void supabase.auth.signOut({ scope: "local" }).catch(() => undefined); }
    setMode(next); setError(""); if (!keepNotice) setNotice(""); setPassword(""); setConfirm(""); if (next !== "recover-code") setCode("");
    requestAnimationFrame(() => headingRef.current?.focus());
  };

  const fail = (msg: string) => { setError(msg); setBusy(false); };
  const cleanEmail = () => email.trim().toLowerCase();

  const login = async () => {
    const out = await withTimeout(supabase.functions.invoke("gated-login", { body: { email: cleanEmail(), password, scope: "member" } }) as never, TIMEOUT_MS);
    const problem = loginProblem(out as never);
    if (problem) return fail(problem);
    const body = out.data as { access_token: string; refresh_token: string };
    const { error: sessionErr } = await supabase.auth.setSession({ access_token: body.access_token, refresh_token: body.refresh_token });
    if (sessionErr) return fail("Não deu para abrir a sessão. Tente de novo.");
    navigate(back, { replace: true });
  };

  const register = async () => {
    if (!PASSWORD_RE.test(password)) return fail(PASSWORD_HINT);
    const { data, error: err } = await supabase.auth.signUp({
      email: cleanEmail(),
      password,
      options: { emailRedirectTo: `${window.location.origin}${HOME}`, data: { full_name: name.trim() } },
    });
    if (err) {
      if (/already|registered/i.test(err.message)) { go("login"); return fail("Este e-mail já tem conta. Entre com a sua senha ou recupere a senha."); }
      if (/password|weak|pwned/i.test(err.message)) return fail(`Escolha uma senha mais forte. ${PASSWORD_HINT}`);
      if (/rate|too many|429/i.test(err.message)) return fail("Muitas tentativas de criar conta. Espere alguns minutos.");
      return fail("A conta não foi criada. Confira a internet e tente de novo.");
    }
    // E-mail já cadastrado: o Supabase devolve um usuário sem identidades em vez de erro.
    if (data.user && (data.user.identities?.length ?? 1) === 0) { go("login"); return fail("Este e-mail já tem conta. Entre com a sua senha ou recupere a senha."); }
    if (data.session) { navigate(back, { replace: true }); return; }
    setBusy(false);
    setResendIn(RESEND_WAIT);
    go("confirm");
  };

  const resend = async () => {
    if (resendIn > 0 || busy) return;
    setBusy(true); setError(""); setNotice("");
    const { error: err } = await supabase.auth.resend({ type: "signup", email: cleanEmail(), options: { emailRedirectTo: `${window.location.origin}${HOME}` } });
    setBusy(false);
    if (err) {
      if (/after|seconds|rate|429/i.test(err.message)) { setResendIn(RESEND_WAIT); return fail("Espere um minuto para pedir outro e-mail."); }
      return fail("O e-mail não foi reenviado. Tente de novo em instantes.");
    }
    setResendIn(RESEND_WAIT);
    setNotice("Enviamos de novo. Confira também a caixa de spam.");
  };

  const requestCode = async () => {
    const out = await withTimeout(supabase.functions.invoke("password-reset-request", { body: { email: email.trim(), redirectTo: `${window.location.origin}${HOME}/login` } }) as never, TIMEOUT_MS);
    const problem = resetRequestProblem(out);
    if (problem) return fail(problem);
    verified.current = false;
    setBusy(false);
    go("recover-code");
    setNotice("Se este e-mail tiver conta, o código chega em instantes. Ele vale por pouco tempo.");
  };

  const resetPassword = async () => {
    if (!PASSWORD_RE.test(password)) return fail(PASSWORD_HINT);
    if (password !== confirm) return fail("As duas senhas não são iguais.");
    // O código só pode ser usado uma vez: se a senha for recusada, a segunda tentativa não confere o código de novo.
    if (!verified.current) {
      const { error: vErr } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: "recovery" });
      if (vErr) return fail(codeProblem(vErr.message));
      verified.current = true;
    }
    const { error: uErr } = await supabase.auth.updateUser({ password });
    if (uErr) return fail(newPasswordProblem(uErr.message));
    // Encerra a sessão aberta pelo código em todos os aparelhos: a entrada passa de novo pelo gated-login.
    await supabase.auth.signOut({ scope: "global" }).catch(() => undefined);
    verified.current = false;
    setBusy(false);
    go("login");
    setNotice("Senha trocada. Entre com a nova senha. Por segurança, encerramos a sessão em todos os aparelhos.");
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (mode !== "recover-code") setNotice("");
    if (!isEmail(email)) return fail("Escreva um e-mail válido, como nome@exemplo.com.");
    if (mode === "register" && name.trim().length < 2) return fail("Escreva o seu nome.");
    if (mode === "login" && !password) return fail("Escreva a sua senha.");
    if (mode === "recover-code" && !verified.current && !/^\d{6,8}$/.test(code.trim())) return fail("Digite o código de 6 números que chegou no seu e-mail.");
    setBusy(true);
    try {
      if (mode === "login") await login();
      else if (mode === "register") await register();
      else if (mode === "recover-email") await requestCode();
      else if (mode === "recover-code") await resetPassword();
    } catch {
      fail("Sem conexão. Confira a internet e tente de novo.");
    }
  };

  if (checking) return <div className="alu" style={{ display: "grid", placeItems: "center" }}><Spinner label="Carregando" /></div>;

  const c = COPY[mode];
  const doors = mode === "login" || mode === "register";

  return (
    <div className="alu">
      <Seo title="Entrar | Área de membros" description="Entre para assistir às aulas, baixar materiais e acompanhar seu progresso." path="/membros-area/login" noindex />
      <div className="alu-auth">
        <aside className="alu-auth-side" aria-hidden="true">
          <div className="alu-demo">
            <div className="alu-demo-head"><b>Como fica um curso</b><span>Exemplo</span></div>
            <ul className="alu-lessons">
              {[["done", "Boas-vindas"], ["done", "Primeiros passos"], ["current", "Colocando em prática"], ["todo", "Revisão e próximos passos"]].map(([state, t], i) => (
                <li key={t} data-done={state === "done" ? "" : undefined}>
                  <span className="alu-lesson" data-state={state}>
                    <span className="alu-node">{state === "done" ? <Check strokeWidth={3.2} /> : i + 1}</span>
                    <span className="alu-lesson-text"><b>{t}</b><small>{state === "done" ? "Concluída" : state === "current" ? "Parou em 4:30" : ""}</small></span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <h2>Suas aulas, na ordem, de onde você parou.</h2>
          <p>Vídeo, materiais, dúvidas e anotações em cada aula, e o certificado quando você concluir o curso.</p>
        </aside>

        <div className="alu-auth-main">
          <div className="alu-auth-brand"><VenxpayLogo size={32} /><span>Área de membros</span></div>

          {doors && (
            <div className="alu-doors" role="group" aria-label="Escolha como entrar">
              <button type="button" aria-pressed={mode === "login"} onClick={() => mode !== "login" && go("login", true)}>Já tenho conta</button>
              <button type="button" aria-pressed={mode === "register"} onClick={() => mode !== "register" && go("register", true)}>Primeiro acesso</button>
            </div>
          )}

          <h1 ref={headingRef} tabIndex={-1} className="alu-auth-title">{c.title}</h1>

          {mode === "confirm" ? (
            <>
              <p className="alu-auth-sub">Mandamos um link para <b style={{ color: "hsl(var(--foreground))", overflowWrap: "anywhere" }}>{cleanEmail()}</b>. Abra o e-mail e toque no link para ativar a conta.</p>
              <ol className="alu-steps">
                <li><span>1</span>Abra o e-mail que chegou (confira o spam).</li>
                <li><span>2</span>Toque em confirmar. Você volta para cá já com a conta ativa.</li>
                <li><span>3</span>Entre com o e-mail e a senha que acabou de criar.</li>
              </ol>
              <div className="alu-form" aria-live="polite">
                {error && <Note tone="danger">{error}</Note>}
                {!error && notice && <Note tone="ok">{notice}</Note>}
                <button type="button" className="alu-btn" data-wide="" onClick={() => void resend()} disabled={busy || resendIn > 0}>
                  {busy && <Spinner />}{resendIn > 0 ? `Reenviar o e-mail em ${resendIn} s` : "Reenviar o e-mail"}
                </button>
                <button type="button" className="alu-btn" data-tone="green" data-wide="" onClick={() => go("login")}>Já confirmei, quero entrar</button>
              </div>
            </>
          ) : (
            <>
              <p className="alu-auth-sub">{c.sub}</p>
              <form onSubmit={onSubmit} noValidate className="alu-form" aria-busy={busy}>
                {mode === "register" && (
                  <div>
                    <label htmlFor="alu-name" className="alu-label">Seu nome</label>
                    <input id="alu-name" className="alu-field" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" disabled={busy} />
                    <p className="alu-hint">Vai no seu certificado.</p>
                  </div>
                )}
                <div>
                  <label htmlFor="alu-email" className="alu-label">E-mail</label>
                  <input
                    id="alu-email" className="alu-field" type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)}
                    autoComplete="email" autoCapitalize="none" spellCheck={false} disabled={busy || mode === "recover-code"}
                  />
                </div>
                {mode === "recover-code" && (
                  <div>
                    <label htmlFor="alu-code" className="alu-label">Código</label>
                    <input id="alu-code" className="alu-field" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code} onChange={(e) => { setCode(e.target.value.replace(/\D/g, "")); verified.current = false; }} disabled={busy} style={{ letterSpacing: ".3em" }} />
                  </div>
                )}
                {(mode === "login" || mode === "register" || mode === "recover-code") && (
                  <PasswordField
                    id="alu-pass" value={password} onChange={setPassword} disabled={busy}
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    describedBy={mode === "login" ? undefined : "alu-pass-hint"}
                    label={mode === "recover-code" ? "Nova senha" : mode === "register" ? "Crie uma senha" : "Senha"}
                  />
                )}
                {(mode === "register" || mode === "recover-code") && <p id="alu-pass-hint" className="alu-hint" style={{ marginTop: -8 }}>{PASSWORD_HINT}</p>}
                {mode === "recover-code" && <PasswordField id="alu-confirm" value={confirm} onChange={setConfirm} disabled={busy} autoComplete="new-password" label="Repita a nova senha" />}

                {mode === "login" && (
                  <div style={{ textAlign: "right", marginTop: -6 }}>
                    <button type="button" className="alu-link" style={{ fontSize: 14 }} onClick={() => go("recover-email")}>Esqueci a senha</button>
                  </div>
                )}

                <div aria-live="polite" style={{ display: "grid", gap: 10 }}>
                  {error && <Note tone="danger">{error}</Note>}
                  {!error && notice && <Note tone="ok">{notice}</Note>}
                </div>

                <button type="submit" className="alu-btn" data-tone="green" data-wide="" disabled={busy}>
                  {busy && <Spinner />}{c.cta}
                </button>
              </form>

              <div className="alu-form-foot">
                {(mode === "recover-email" || mode === "recover-code") && <button type="button" className="alu-link" onClick={() => go("login")}>Voltar para entrar</button>}
                {mode === "recover-code" && <button type="button" className="alu-link" onClick={() => go("recover-email")}>Pedir um novo código</button>}
                {mode === "recover-email" && <button type="button" className="alu-link" onClick={() => { setNotice(""); go("recover-code"); }}>Já tenho um código</button>}
              </div>
            </>
          )}

          <p className="alu-auth-legal"><Link to="/">Voltar ao site</Link></p>
        </div>
      </div>
    </div>
  );
}
