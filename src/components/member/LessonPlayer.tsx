import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { ExternalLink, FileText, RotateCcw, VideoOff } from "lucide-react";
import { describeVideo } from "@/lib/videoUrl";
import { signCourseFile } from "@/lib/courseFiles";
import { safeNavigationUrl } from "@/lib/safeUrl";
import { formatClock, playbackOf, resumeAt } from "@/components/member/courseModel";
import { freshSignedUrl } from "@/components/member/memberApi";
import { Spinner } from "@/components/member/ui";

export type PlayerHandle = {
  /** Segundo atual do vídeo enviado; null para vídeo incorporado (YouTube e afins não deixam ler daqui). */
  currentTime: () => number | null;
  seek: (seconds: number) => void;
};

type Props = {
  url: string | null | undefined;
  title: string;
  /** Onde o aluno parou (segundos). */
  startAt?: number;
  /** Grava o ponto do vídeo (a cada 15 s tocando, ao pausar, ao trocar de aba e ao sair). */
  onPosition?: (seconds: number) => void;
  /** O vídeo enviado chegou ao fim. */
  onEnded?: () => void;
  /** Cartão do fim: próxima aula. */
  next?: { title: string; onGo: () => void; locked?: boolean } | null;
  onKind?: (kind: "file" | "embed" | "link" | "none") => void;
};

const IFRAME_ALLOW = "accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen";
const SAVE_EVERY_MS = 15_000;

function Message({ icon, title, text, children, tone }: { icon: React.ReactNode; title: string; text?: string; children?: React.ReactNode; tone?: "lock" }) {
  return (
    <div className="alu-player-msg" data-tone={tone}>
      <div>
        <span className="alu-pm-mark" aria-hidden>{icon}</span>
        <b>{title}</b>
        {text && <p>{text}</p>}
        {children}
      </div>
    </div>
  );
}

/** Vídeo da aula: arquivo enviado (link assinado, volta de onde parou), incorporado, link externo ou aula de leitura. */
export const LessonPlayer = forwardRef<PlayerHandle, Props>(function LessonPlayer({ url, title, startAt = 0, onPosition, onEnded, next, onKind }, ref) {
  const play = playbackOf(url, describeVideo);
  useEffect(() => { onKind?.(play.kind); }, [play.kind, onKind]);

  if (play.kind === "none") {
    return <div className="alu-player"><Message icon={<FileText />} title="Aula de leitura" text="Esta aula não tem vídeo. O conteúdo está logo abaixo, na descrição e nos materiais." /></div>;
  }
  if (play.kind === "embed") {
    return (
      <div className="alu-player">
        <iframe
          key={play.src} src={play.src} title={`Vídeo da aula: ${title}`} allow={IFRAME_ALLOW} allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          {...(play.source === "YouTube" || play.source === "Vimeo" ? {} : { sandbox: "allow-scripts allow-same-origin allow-presentation" })}
        />
      </div>
    );
  }
  if (play.kind === "link") {
    const href = play.href ? safeNavigationUrl(play.href) : null;
    return (
      <div className="alu-player">
        <Message icon={<ExternalLink />} title="Este vídeo abre em outra página" text={`O produtor usou um endereço de ${play.source || "outro site"}, que não toca aqui dentro.`}>
          {href ? (
            <a className="alu-btn" data-tone="green" data-size="sm" href={href} target="_blank" rel="noopener noreferrer">Abrir o vídeo em outra aba</a>
          ) : (
            <p>O endereço do vídeo não é válido. Avise o produtor pelos comentários da aula.</p>
          )}
        </Message>
      </div>
    );
  }
  return <FilePlayer key={play.url} ref={ref} url={play.url} title={title} startAt={startAt} onPosition={onPosition} onEnded={onEnded} next={next} />;
});

type FileProps = { url: string; title: string; startAt: number; onPosition?: (s: number) => void; onEnded?: () => void; next?: Props["next"] };

const FilePlayer = forwardRef<PlayerHandle, FileProps>(function FilePlayer({ url, title, startAt, onPosition, onEnded, next }, ref) {
  const video = useRef<HTMLVideoElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [ended, setEnded] = useState(false);
  const [resumedAt, setResumedAt] = useState(0);
  const restoreTo = useRef<number | null>(null);
  const renewed = useRef(false);
  const lastSave = useRef(0);
  const positionCb = useRef(onPosition);
  positionCb.current = onPosition;

  const load = useCallback(async (fresh: boolean) => {
    setStatus("loading");
    try {
      const s = fresh ? await freshSignedUrl(url) : await signCourseFile(url);
      setSrc(s);
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }, [url]);

  useEffect(() => { void load(false); }, [load]);

  const save = useCallback(() => {
    const v = video.current;
    if (!v || !Number.isFinite(v.currentTime) || v.currentTime <= 0) return;
    lastSave.current = Date.now();
    const near = Number.isFinite(v.duration) && v.duration > 0 && v.currentTime >= v.duration - 15;
    positionCb.current?.(near ? 0 : v.currentTime);
  }, []);

  // Ao sair da aula ou da aba, guarda onde parou.
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") save(); };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", save);
    return () => { document.removeEventListener("visibilitychange", onHide); window.removeEventListener("pagehide", save); save(); };
  }, [save]);

  useImperativeHandle(ref, () => ({
    currentTime: () => (video.current && Number.isFinite(video.current.currentTime) ? video.current.currentTime : 0),
    seek: (s: number) => {
      const v = video.current;
      if (!v) return;
      v.currentTime = Math.max(0, s);
      setEnded(false);
      void v.play().catch(() => undefined);
      v.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    },
  }), []);

  const onMeta = () => {
    const v = video.current;
    if (!v) return;
    if (restoreTo.current !== null) { v.currentTime = restoreTo.current; restoreTo.current = null; return; }
    const at = resumeAt(startAt, v.duration);
    if (at > 0) { v.currentTime = at; setResumedAt(at); }
  };

  // Link vencido (ou rede que caiu): pede um link novo uma vez e volta ao mesmo ponto.
  const onError = () => {
    const v = video.current;
    if (!renewed.current) {
      renewed.current = true;
      restoreTo.current = v && Number.isFinite(v.currentTime) ? v.currentTime : null;
      void load(true);
      return;
    }
    setStatus("error");
  };

  const retry = () => { renewed.current = false; restoreTo.current = video.current?.currentTime ?? null; void load(true); };

  if (status === "error") {
    return (
      <div className="alu-player">
        <Message icon={<VideoOff />} title="O vídeo não abriu" text="Confira sua internet. Se continuar, o seu acesso a este curso pode ter sido encerrado.">
          <button type="button" className="alu-btn" data-size="sm" onClick={retry}>Tentar de novo</button>
        </Message>
      </div>
    );
  }

  return (
    <div className="alu-player">
      {src ? (
        <video
          ref={video} key={src} src={src} controls playsInline preload="metadata" controlsList="nodownload"
          aria-label={`Vídeo da aula: ${title}`}
          onLoadedMetadata={onMeta}
          onError={onError}
          onPlay={() => { setEnded(false); renewed.current = false; }}
          onPause={() => { if (!video.current?.ended) save(); }}
          onTimeUpdate={() => {
            const v = video.current;
            if (resumedAt && v && v.currentTime > resumedAt + 8) setResumedAt(0);
            if (Date.now() - lastSave.current > SAVE_EVERY_MS) save();
          }}
          onEnded={() => { positionCb.current?.(0); setEnded(true); setResumedAt(0); onEnded?.(); }}
        />
      ) : (
        <div className="alu-player-msg"><Spinner label="Carregando o vídeo" /></div>
      )}
      {status === "loading" && src && <div className="alu-player-msg" style={{ background: "transparent" }}><Spinner label="Carregando o vídeo" /></div>}
      {resumedAt > 0 && !ended && (
        <div className="alu-resume-chip" role="status">
          Continuando de {formatClock(resumedAt)}
          <button type="button" onClick={() => { if (video.current) video.current.currentTime = 0; setResumedAt(0); }}>Voltar ao começo</button>
        </div>
      )}
      {ended && (
        <div className="alu-endcard">
          <div>
            <p>Fim da aula</p>
            {next && !next.locked ? <b>A seguir: {next.title}</b> : <b>{next?.locked ? "A próxima aula ainda não abriu" : "Você chegou ao fim do curso"}</b>}
            <div className="alu-endcard-acts">
              <button type="button" className="alu-btn" data-size="sm" onClick={() => { const v = video.current; if (v) { v.currentTime = 0; void v.play().catch(() => undefined); } setEnded(false); }}>
                <RotateCcw aria-hidden /> Ver de novo
              </button>
              {next && !next.locked && <button type="button" className="alu-btn" data-size="sm" data-tone="green" onClick={next.onGo}>Assistir a próxima</button>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
