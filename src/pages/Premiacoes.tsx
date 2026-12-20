import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ChevronDown, Sparkles, Trophy, X } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { usePrivacyMode } from "@/hooks/usePrivacyMode";
import { ClaimDialog } from "@/features/awards/ClaimDialog";
import { ClaimsList } from "@/features/awards/ClaimsList";
import { GalaPopup } from "@/features/awards/GalaPopup";
import { Hall } from "@/features/awards/Hall";
import { OpeningFilm } from "@/features/awards/OpeningFilm";
import { AWARDS, type AwardItem } from "@/features/awards/awards-data";
import { newlyUnlocked, pieceState, type PieceState } from "@/features/awards/awardMeta";
import { useAwards } from "@/features/awards/use-awards";
import "@/features/awards/awards.css";
import "@/features/awards/gala.css";

const INTRO_KEY = "vp-awards-intro";

const reducedMotion = () => {
  try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
};

/** A abertura toca uma vez por sessão e nunca com movimento reduzido. */
function introEligible(): boolean {
  try { return !reducedMotion() && sessionStorage.getItem(INTRO_KEY) !== "1"; } catch { return false; }
}

const HOW = [
  { title: "O que conta", text: "O valor líquido das suas vendas aprovadas, já descontadas as taxas. Vendas de teste não entram na conta." },
  { title: "Como pedir", text: "Quando uma peça é liberada, o botão de resgate aparece ao lado dela. Você informa o endereço, revisa e confirma. Cada peça pode ser pedida uma vez por conta." },
  { title: "Acompanhamento", text: "Cada mudança de etapa chega como notificação, e o rastreio aparece em Seus resgates assim que a equipe informar." },
  { title: "Endereço errado?", text: "Depois do pedido, só o suporte consegue alterar o endereço. Fale com a gente antes do envio." },
] as const;

const SEEN_KEY = (userId: string) => `vp-awards-seen:${userId}`;
type Backstage = "resgates" | "regras";

/**
 * Premiações é um popup de tela cheia, não uma página: a rota `/premiacoes` só existe para ele ter endereço
 * (links, notificações, voltar do navegador). Fechar devolve a pessoa para onde ela estava.
 */
export default function Premiacoes() {
  const a = useAwards();
  const { hidden } = usePrivacyMode();
  const navigate = useNavigate();
  const location = useLocation();
  const { awards, claims, revenue, loading, errors } = a;

  const states: PieceState[] = useMemo(() => awards.map((x) => pieceState(x, revenue, claims)), [awards, revenue, claims]);
  const revenueKnown = !errors.revenue;
  const claimsKnown = !errors.claims;

  const [index, setIndex] = useState(0);
  const touched = useRef(false);
  const [claimFor, setClaimFor] = useState<AwardItem | null>(null);
  const [backstage, setBackstage] = useState<Backstage | null>(null);

  // Peças que passaram a valer desde a última visita ganham um aviso (uma vez). Na primeira visita só registra o estado.
  const [fresh, setFresh] = useState<AwardItem[]>([]);
  const userId = a.user?.id;
  const unlockedKey = awards.filter((_, i) => states[i]?.unlocked).map((x) => x.id).join(",");
  useEffect(() => {
    if (loading || !userId || errors.revenue || awards.length === 0) return;
    try {
      const ids = unlockedKey ? unlockedKey.split(",") : [];
      const raw = localStorage.getItem(SEEN_KEY(userId));
      const added = newlyUnlocked(raw, ids);
      // Só acumula: uma peça já comemorada não volta a ser novidade se o faturamento oscilar (estorno, por exemplo).
      localStorage.setItem(SEEN_KEY(userId), [...new Set([...(raw ? raw.split(",") : []), ...ids])].filter(Boolean).join(","));
      if (added && added.length > 0) setFresh(awards.filter((x) => added.includes(x.id)));
    } catch { /* sem armazenamento: sem aviso, a sala continua igual */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, userId, errors.revenue, unlockedKey]);

  // Abre na peça que pede ação: a que dá para resgatar, senão a próxima da jornada.
  useEffect(() => {
    if (loading || touched.current || awards.length === 0) return;
    const ready = states.findIndex((s) => s.kind === "ready");
    const next = a.next ? awards.findIndex((x) => x.id === a.next?.id) : awards.length - 1;
    setIndex(ready >= 0 ? ready : Math.max(next, 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, awards, a.next?.id, states.map((s) => s.kind).join(",")]);

  const safeIndex = Math.min(index, Math.max(awards.length - 1, 0));
  const select = useCallback((i: number) => {
    if (i < 0 || i >= awards.length) return;
    touched.current = true;
    setIndex(i);
  }, [awards.length]);

  // Fechar volta para a tela de onde a pessoa veio; quem abriu o endereço direto vai para o Início.
  const close = useCallback(() => {
    if (location.key !== "default") navigate(-1);
    else navigate("/dashboard", { replace: true });
  }, [location.key, navigate]);

  // Abertura: o filme toca por cima de tudo enquanto os dados chegam; a sala acende na cena final.
  const [intro, setIntro] = useState<"off" | "film" | "reveal">(() => (introEligible() ? "film" : "off"));
  const finishIntro = useCallback(() => {
    setIntro("off");
    try { sessionStorage.setItem(INTRO_KEY, "1"); } catch { /* sem armazenamento: toca de novo, sem problema */ }
  }, []);
  const replay = () => {
    if (reducedMotion()) { toast.message("A abertura fica desligada porque seu dispositivo pede menos movimento."); return; }
    setIntro("film");
  };

  // Os bastidores abrem na parte pedida (resgates ou regras).
  useEffect(() => {
    if (!backstage) return;
    const id = window.requestAnimationFrame(() => {
      document.getElementById(backstage === "regras" ? "como-funciona" : "resgates")?.scrollIntoView({ block: "start" });
    });
    return () => window.cancelAnimationFrame(id);
  }, [backstage]);

  const share = async (award: AwardItem, state: PieceState) => {
    const text = state.unlocked ? `Conquistei a peça ${award.title} na Vemprapay.` : `Minha próxima meta na Vemprapay: ${award.title}.`;
    try {
      if (navigator.share) { await navigator.share({ title: `Vemprapay: ${award.title}`, text }); return; }
      await navigator.clipboard.writeText(text);
      toast.success("Texto copiado");
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") toast.error("Não foi possível compartilhar. Copie o texto manualmente.");
    }
  };

  const stageVisible = intro !== "film";
  const hasProblem = errors.revenue || errors.tiers || a.revenueCapped;

  const notice = hasProblem ? (
    <div role="alert" className="gl-note" data-tone="warn">
      <AlertTriangle aria-hidden />
      <p>
        <b>{errors.revenue ? "Não foi possível conferir seu faturamento." : errors.tiers ? (a.tiersState === "fallback" ? "Mostrando as peças padrão." : "Não foi possível atualizar as peças.") : "Parte do seu histórico ficou de fora da soma."}</b>{" "}
        {errors.revenue
          ? "Enquanto isso, os resgates ficam bloqueados para não mostrar um valor errado."
          : errors.tiers
            ? (a.tiersState === "fallback"
              ? "Não conseguimos carregar as peças atualizadas agora. O valor e a imagem de alguma peça podem estar diferentes do combinado."
              : "Você vê as peças da última leitura. Uma mudança feita agora pela equipe pode ainda não aparecer.")
            : "Seu histórico é maior do que conseguimos somar aqui, então o total pode estar abaixo do real. Fale com o suporte para conferir."}
      </p>
      {(errors.revenue || errors.tiers) && <button type="button" className="vw-ghost" onClick={() => { void a.reload(); }}>Tentar de novo</button>}
    </div>
  ) : fresh.length > 0 && stageVisible ? (
    <div role="status" className="gl-note">
      <Sparkles aria-hidden />
      <p><b>{fresh.length === 1 ? "Peça liberada desde a sua última visita:" : "Peças liberadas desde a sua última visita:"}</b> {fresh.map((x) => x.title).join(", ")}.</p>
      <button type="button" className="vw-ghost" onClick={() => { select(awards.findIndex((x) => x.id === fresh[0].id)); setFresh([]); }}>Ver a peça</button>
      <button type="button" className="vw-orb" aria-label="Dispensar aviso" onClick={() => setFresh([])}><X className="h-4 w-4" /></button>
    </div>
  ) : undefined;

  return (
    <>
      <GalaPopup
        onEscape={() => { if (backstage) setBackstage(null); else close(); }}
        onBackstageClose={() => setBackstage(null)}
        covered={intro !== "off"}
        backstage={backstage && (
          <>
            <ClaimsList claims={claims} awards={awards} loading={loading} failed={errors.claims} onRetry={() => { void a.reload(); }} />
            <section className="vp-sheet scroll-mt-4 p-5 sm:p-7" aria-labelledby="como-funciona">
              <h2 id="como-funciona" className="font-heading text-[22px] font-extrabold tracking-[-0.03em] text-foreground">Como funciona</h2>
              <div className="mt-2 divide-y divide-border">
                {HOW.map(({ title, text }, i) => (
                  <details key={title} className="group py-4" open={i === 0 || backstage === "regras"}>
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-[12px] text-[15.5px] font-bold text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
                      {title}
                      <ChevronDown className="h-5 w-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
                    </summary>
                    <p className="mt-2 max-w-[70ch] text-[14.5px] leading-relaxed text-muted-foreground">
                      {text}
                      {title === "Endereço errado?" && <> <Link to="/suporte" className="font-semibold text-primary hover:underline">Abrir o suporte</Link></>}
                    </p>
                  </details>
                ))}
              </div>
            </section>
          </>
        )}
      >
        {loading ? (
          <div className="gl-hall gl-wait" data-show="true" aria-busy="true">
            <header className="gl-top">
              <div className="gl-brand"><h1 id="gl-heading">Premiações</h1><p className="vw-dim">Carregando as peças</p></div>
              <div className="gl-tools"><button type="button" className="vw-orb gl-close" onClick={close} aria-label="Fechar premiações"><X className="h-5 w-5" /></button></div>
            </header>
            <div className="gl-wait-art" aria-hidden />
          </div>
        ) : awards.length === 0 ? (
          <div className="gl-hall gl-wait" data-show="true">
            <header className="gl-top">
              <div className="gl-brand"><h1 id="gl-heading">Premiações</h1></div>
              <div className="gl-tools"><button type="button" className="vw-orb gl-close" onClick={close} aria-label="Fechar premiações"><X className="h-5 w-5" /></button></div>
            </header>
            <div className="gl-empty">
              <Trophy aria-hidden />
              {a.tiersState === "hidden" ? (
                <>
                  <h2>Todas as peças estão ocultas</h2>
                  <p className="vw-dim">Nenhum seller vê peça agora. Para abrir alguma, mostre a peça na aba Premiações do admin.</p>
                </>
              ) : (
                <>
                  <h2>Nenhuma peça aberta agora</h2>
                  <p className="vw-dim">Não há premiação para conquistar neste momento. Quando a equipe abrir as peças, elas aparecem aqui com a meta de cada uma.</p>
                </>
              )}
              {notice}
            </div>
          </div>
        ) : (
          <Hall
            awards={awards}
            index={safeIndex}
            onSelect={select}
            revenue={revenue}
            revenueKnown={revenueKnown}
            recent={a.recent}
            claimsKnown={claimsKnown}
            hidden={hidden}
            unlocked={a.unlocked}
            states={states}
            show={stageVisible}
            claimsCount={errors.claims ? 0 : claims.length}
            onClaim={setClaimFor}
            onShare={(x, s) => { void share(x, s); }}
            onBackstage={setBackstage}
            onClose={close}
            onReplay={intro === "off" ? replay : undefined}
            notice={notice}
          />
        )}
      </GalaPopup>
      {intro !== "off" && (
        <OpeningFilm
          awards={awards.length > 0 ? awards : AWARDS}
          unlocked={loading || errors.revenue || awards.length === 0 ? null : a.unlocked}
          onReveal={() => setIntro((cur) => (cur === "film" ? "reveal" : cur))}
          onFinish={finishIntro}
        />
      )}
      <ClaimDialog
        award={claimFor}
        onOpenChange={(o) => { if (!o) setClaimFor(null); }}
        onCreated={(claim) => { a.setClaims((cur) => [claim, ...cur.filter((c) => c.id !== claim.id)]); window.setTimeout(() => setBackstage("resgates"), 350); }}
        onConflict={() => { void a.reload(); }}
      />
    </>
  );
}
