/**
 * Moldura da área do aluno: exige sessão, mantém o tema escuro e mostra a barra do topo (menos no curso, que tem a
 * própria). Sem sessão manda para a entrada guardando para onde a pessoa ia (`?voltar=`); se a sessão termina com a
 * página aberta, avisa por quê (`motivo=sessao`). O contexto do <Outlet> leva o usuário e o primeiro nome.
 */
import { useEffect, useRef, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { User } from "@supabase/supabase-js";
import { LogOut } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useMemberSkin } from "@/hooks/useMemberSkin";
import { VenxpayLogo } from "@/components/VenxpayLogo";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useMemberCertificates } from "@/components/member/useMemberCertificates";
import { Spinner } from "@/components/member/ui";

export type MemberOutletContext = { user: User; name: string };

const LOGIN = "/membros-area/login";

export default function MemberLayout() {
  useMemberSkin();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const leaving = useRef(false);
  const hadUser = useRef(false);
  const here = useRef("");
  here.current = location.pathname + location.search;

  useEffect(() => {
    let alive = true;
    const toLogin = (expired: boolean) => {
      const q = new URLSearchParams({ voltar: here.current });
      if (expired) q.set("motivo", "sessao");
      navigate(`${LOGIN}?${q.toString()}`, { replace: true });
    };
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!alive) return;
      if (!session) { toLogin(false); return; }
      hadUser.current = true;
      setUser(session.user);
      setLoading(false);
    }, () => { if (alive) toLogin(false); });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!alive) return;
      if (!session) {
        if (leaving.current) return;
        queryClient.clear();
        toLogin(hadUser.current);
        return;
      }
      hadUser.current = true;
      setUser(session.user);
      setLoading(false);
    });
    return () => { alive = false; subscription.unsubscribe(); };
  }, [navigate, queryClient]);

  const profile = useQuery({
    queryKey: ["member-profile", user?.id],
    enabled: !!user,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data } = await supabase.from("profiles").select("full_name, nickname").eq("user_id", (user as User).id).maybeSingle();
      return data;
    },
  });
  const certs = useMemberCertificates(user?.id);

  const signOut = async () => {
    leaving.current = true;
    try { await supabase.auth.signOut(); } catch { /* sem rede: a sessão local já foi descartada */ }
    queryClient.clear();
    navigate(LOGIN, { replace: true });
  };

  if (loading || !user) {
    return <div className="alu" style={{ display: "grid", placeItems: "center" }}><Spinner label="Carregando" /></div>;
  }

  const isCourse = location.pathname.includes("/curso/");
  const full = profile.data?.full_name?.trim() || profile.data?.nickname?.trim() || (user.user_metadata?.full_name as string | undefined)?.trim() || "";
  const email = user.email ?? "";
  const first = full.split(/\s+/)[0] || email.split("@")[0] || "aluno";
  const name = first.charAt(0).toUpperCase() + first.slice(1);
  const ctx: MemberOutletContext = { user, name };

  if (isCourse) return <Outlet context={ctx} />;

  const hasCerts = (certs.data?.length ?? 0) > 0;
  const onCerts = location.hash === "#certificados";

  return (
    <div className="alu">
      <header className="alu-top">
        <div className="alu-top-in">
          <Link to="/membros-area" className="alu-brand" aria-label="Área de membros, início">
            <VenxpayLogo size={30} />
            <span className="alu-brand-name">Área de membros</span>
          </Link>
          <nav aria-label="Principal" className="alu-nav">
            <Link to="/membros-area" aria-current={location.pathname === "/membros-area" && !onCerts ? "page" : undefined}>Meus cursos</Link>
            {hasCerts && <Link to="/membros-area#certificados" aria-current={onCerts ? "page" : undefined}>Certificados</Link>}
          </nav>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className="alu-me" aria-label={`Sua conta, ${full || email}`}>{name.charAt(0)}</button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" collisionPadding={16} className="w-64 rounded-[16px] p-1.5">
              <DropdownMenuLabel className="px-3 py-2.5">
                <span className="block truncate text-[15px] font-bold text-foreground">{full || name}</span>
                <span className="block truncate text-[13px] font-normal text-muted-foreground">{email}</span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void signOut()} className="cursor-pointer gap-2.5 rounded-[12px] px-3 py-2.5 text-[14.5px] font-semibold">
                <LogOut className="h-4 w-4" aria-hidden /> Sair da conta
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      <main className="alu-main">
        <Outlet context={ctx} />
      </main>
    </div>
  );
}
