/**
 * Certificado público (/certificado/:code): qualquer pessoa com o código confere. Uma folha clara sobre o fundo
 * escuro da área do aluno, pronta para imprimir ou salvar em PDF. Lê `verify_certificate`; erro de rede nunca vira
 * "não encontrado".
 */
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Award, Copy, Printer, ShieldCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Seo } from "@/components/Seo";
import { VenxpayLogo } from "@/components/VenxpayLogo";
import { useMemberSkin } from "@/hooks/useMemberSkin";
import { formatLongDate } from "@/components/member/courseModel";
import { Note, Spinner } from "@/components/member/ui";

type Cert = { id: string; code: string; course_title: string; student_name: string; total_lessons: number; issued_at: string };

const CODE_RE = /^[A-Za-z0-9]{6,40}$/;

export default function Certificado() {
  useMemberSkin();
  const { code = "" } = useParams();
  const valid = CODE_RE.test(code);
  const [copied, setCopied] = useState<"ok" | "fail" | null>(null);
  const q = useQuery({
    queryKey: ["certificate", code],
    enabled: valid,
    retry: 1,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<Cert | null> => {
      const { data, error } = await supabase.rpc("verify_certificate", { _code: code });
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : data;
      return (row as Cert | undefined) ?? null;
    },
  });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied("ok");
    } catch {
      setCopied("fail");
    }
  };

  if (valid && q.isPending) return <main className="alu" style={{ display: "grid", placeItems: "center" }}><Spinner label="Conferindo o certificado" /></main>;

  if (valid && q.isError) {
    return (
      <main className="alu alu-state">
        <div>
          <span className="alu-empty-mark" aria-hidden><Award /></span>
          <h1 className="alu-h2" style={{ fontSize: 23 }}>Não deu para conferir o certificado agora</h1>
          <p>Confira a internet e tente de novo. O certificado continua valendo.</p>
          <div className="alu-state-acts"><button type="button" className="alu-btn" data-tone="green" data-size="sm" onClick={() => void q.refetch()}>Tentar de novo</button></div>
        </div>
      </main>
    );
  }

  const cert = valid ? q.data : null;
  if (!cert) {
    return (
      <main className="alu alu-state">
        <Seo title="Certificado não encontrado" description="Conferência de certificado." path={`/certificado/${code}`} noindex />
        <div>
          <span className="alu-empty-mark" aria-hidden><Award /></span>
          <h1 className="alu-h2" style={{ fontSize: 23 }}>Certificado não encontrado</h1>
          <p>Nenhum certificado foi emitido com o código <b style={{ color: "hsl(var(--foreground))", overflowWrap: "anywhere" }}>{code}</b>. Confira se o endereço foi copiado inteiro.</p>
          <div className="alu-state-acts"><Link to="/membros-area" className="alu-btn" data-size="sm">Ir para a área de membros</Link></div>
        </div>
      </main>
    );
  }

  const lessons = cert.total_lessons === 1 ? "a 1 aula" : `as ${cert.total_lessons} aulas`;
  const address = `${window.location.host}/certificado/${cert.code}`;

  return (
    <main className="alu alu-certpage">
      <Seo title={`Certificado: ${cert.course_title}`} description={`Certificado de conclusão do curso ${cert.course_title}.`} path={`/certificado/${cert.code}`} noindex />
      <div className="alu-certbar">
        <span className="alu-certbar-ok"><ShieldCheck aria-hidden /> Certificado conferido</span>
        <button type="button" className="alu-btn" data-size="sm" onClick={() => void copy()}><Copy aria-hidden />{copied === "ok" ? "Link copiado" : "Copiar link"}</button>
        <button type="button" className="alu-btn" data-size="sm" data-tone="green" onClick={() => window.print()}><Printer aria-hidden />Imprimir ou salvar PDF</button>
        {copied === "fail" && <div style={{ flexBasis: "100%" }}><Note tone="danger">Não deu para copiar. Copie o endereço na barra do navegador.</Note></div>}
      </div>

      <article className="alu-paper" aria-labelledby="alu-cert-name">
        <div className="alu-paper-in">
          <span className="alu-paper-mark"><VenxpayLogo size={26} /> Certificado de conclusão</span>
          <p className="alu-paper-kind">Certificamos que</p>
          <h1 id="alu-cert-name" className="alu-paper-name">{cert.student_name}</h1>
          <p className="alu-paper-line">concluiu {lessons} do curso</p>
          <h2 className="alu-paper-course">{cert.course_title}</h2>
          <div className="alu-paper-foot">
            <div><small>Emitido em</small><b>{formatLongDate(cert.issued_at)}</b></div>
            <div><small>Código</small><b>{cert.code}</b></div>
            <div><small>Confira em</small><b>{address}</b></div>
          </div>
        </div>
      </article>
    </main>
  );
}
