/**
 * Navegação do painel admin e regras puras da casca (sem React), para o painel e os testes usarem o mesmo código.
 * Quem pode abrir cada aba vem de `employeeAccess` (uma fonte só): admin abre tudo, staff só o que está marcado
 * (mais "Suporte" quando tem a permissão `view_support`).
 */
import {
  Shield, Zap, LayoutDashboard, Users, Package, AlertTriangle,
  ShieldAlert, CreditCard, ArrowDownToLine, Tag, GraduationCap,
  Activity, Settings, Bell, MessageSquare, UserCog, Coins, Bug, UserX, ShieldCheck,
  Package2, BarChart3, Trophy, Target, Gauge, Clock, Link as LinkIcon, PackageCheck,
  TrendingUp, Wrench, Flag, Repeat, Share2, Handshake, IdCard, Wallet, Inbox, ScrollText, Award,
  type LucideIcon,
} from "lucide-react";
import { differenceInCalendarDays, endOfDay, startOfDay, subDays } from "date-fns";

export interface NavItem {
  id: string;
  /** O mesmo nome no menu, no caminho do cabeçalho e na barra de baixo. */
  label: string;
  icon: LucideIcon;
  employeeAccess: boolean;
  /** Outras palavras pelas quais a tela é procurada na busca ("kyc", "estorno", "taxa"). */
  keywords?: string[];
}
export interface NavSection { id: string; label: string; items: NavItem[] }

/** Abas que realmente usam o período global; nas outras o cabeçalho não mostra período (cada uma tem o seu filtro, quando precisa). */
export const PERIOD_TABS: ReadonlySet<string> = new Set([
  "god-mode", "command-center", "analytics", "transactions", "sellers", "top-sellers", "top-products", "withdrawals", "tools",
]);

export const NAV_SECTIONS: NavSection[] = [
  {
    id: "core", label: "Operacional",
    items: [
      { id: "god-mode", label: "Visão geral", icon: LayoutDashboard, employeeAccess: true, keywords: ["dashboard", "inicio", "resumo"] },
      { id: "command-center", label: "Centro de comando", icon: Gauge, employeeAccess: false, keywords: ["alertas", "saude da operacao", "webhooks"] },
      { id: "analytics", label: "Análises", icon: BarChart3, employeeAccess: false, keywords: ["analytics", "relatorio", "clientes"] },
      { id: "sellers", label: "Sellers", icon: Users, employeeAccess: true, keywords: ["contas", "vendedores", "cadastros"] },
      { id: "kyc", label: "Verificações", icon: IdCard, employeeAccess: false, keywords: ["kyc", "documentos", "identidade"] },
      { id: "top-sellers", label: "Ranking de sellers", icon: Zap, employeeAccess: false, keywords: ["top sellers", "melhores"] },
      { id: "inactive-sellers", label: "Sellers inativos", icon: UserX, employeeAccess: false, keywords: ["inativos", "sem venda"] },
    ],
  },
  {
    id: "treasury", label: "Financeiro",
    items: [
      { id: "fin-metrics", label: "Métricas financeiras", icon: TrendingUp, employeeAccess: false, keywords: ["metricas", "receita", "resultado"] },
      { id: "refund-approvals", label: "Reembolsos a confirmar", icon: Clock, employeeAccess: false, keywords: ["pendentes de aprovacao", "estorno", "repasse"] },
      { id: "acquirers-panel", label: "Adquirentes", icon: Package2, employeeAccess: false, keywords: ["roteamento", "gateway"] },
      { id: "withdrawals", label: "Saques", icon: ArrowDownToLine, employeeAccess: false, keywords: ["retirada", "pix"] },
      { id: "transactions", label: "Transações", icon: CreditCard, employeeAccess: true, keywords: ["vendas", "pagamentos", "pedidos"] },
      { id: "payment-links", label: "Links de pagamento", icon: LinkIcon, employeeAccess: false, keywords: ["cobranca"] },
      { id: "checkout-deliveries", label: "Entregas", icon: PackageCheck, employeeAccess: false, keywords: ["acesso ao curso", "entrega do checkout"] },
      { id: "financial-audit", label: "Auditoria financeira", icon: Activity, employeeAccess: false, keywords: ["ajuste de saldo", "historico financeiro"] },
    ],
  },
  {
    id: "team", label: "Equipe",
    items: [
      { id: "employees", label: "Funcionários", icon: UserCog, employeeAccess: false, keywords: ["staff", "permissoes"] },
      { id: "managers", label: "Gerentes", icon: Shield, employeeAccess: false, keywords: ["carteira"] },
      { id: "staff-commissions", label: "Comissões", icon: Coins, employeeAccess: false },
      { id: "staff-requests", label: "Pedidos da equipe", icon: Inbox, employeeAccess: false, keywords: ["solicitacoes"] },
    ],
  },
  {
    id: "risk", label: "Risco",
    items: [
      { id: "risk-compliance", label: "Antifraude", icon: ShieldCheck, employeeAccess: false, keywords: ["anti-fraude", "blacklist", "bloqueio", "velocidade"] },
      { id: "abuse-metrics", label: "Abuso e logins", icon: ShieldAlert, employeeAccess: false, keywords: ["tentativas de login", "ip", "auth"] },
      { id: "disputes", label: "Disputas", icon: AlertTriangle, employeeAccess: false, keywords: ["med pix", "pre med", "chargeback", "reembolso", "contestacao", "estorno", "devolucao pix", "disputa"] },
    ],
  },
  {
    id: "content", label: "Conteúdo",
    items: [
      { id: "products", label: "Produtos", icon: Package, employeeAccess: true, keywords: ["curadoria", "catalogo"] },
      { id: "top-products", label: "Ranking de produtos", icon: Award, employeeAccess: false, keywords: ["top produtos", "mais vendidos"] },
      { id: "courses", label: "Cursos", icon: GraduationCap, employeeAccess: false, keywords: ["area de membros", "aulas"] },
      { id: "coupons", label: "Cupons", icon: Tag, employeeAccess: false, keywords: ["desconto"] },
      { id: "affiliates", label: "Afiliados", icon: Handshake, employeeAccess: false, keywords: ["afiliacao"] },
      { id: "subscriptions", label: "Assinaturas", icon: Repeat, employeeAccess: false, keywords: ["planos", "recorrencia"] },
      { id: "referrals", label: "Indicações", icon: Share2, employeeAccess: false, keywords: ["indique e ganhe"] },
    ],
  },
  {
    id: "system", label: "Sistema",
    items: [
      { id: "settings", label: "Configurações", icon: Settings, employeeAccess: false, keywords: ["taxa", "taxas", "limite por venda", "prazo do cartao", "retencao", "reserva"] },
      { id: "error-logs", label: "Erros do site", icon: Bug, employeeAccess: false, keywords: ["erro", "error logs", "logs"] },
      { id: "notifications", label: "Avisos aos sellers", icon: Bell, employeeAccess: false, keywords: ["notificacoes", "aviso", "comunicado"] },
      { id: "support", label: "Suporte", icon: MessageSquare, employeeAccess: false, keywords: ["chamados", "tickets", "atendimento"] },
      { id: "rewards", label: "Premiações", icon: Trophy, employeeAccess: false, keywords: ["premios", "placas", "resgates"] },
      { id: "corridas", label: "Corridas", icon: Flag, employeeAccess: false, keywords: ["temporada", "corrida de faturamento"] },
      { id: "goals", label: "Metas", icon: Target, employeeAccess: false, keywords: ["meta de faturamento"] },
      { id: "tools", label: "Ferramentas", icon: Wrench, employeeAccess: false, keywords: ["pausar pagamentos", "manutencao"] },
      { id: "audit", label: "Auditoria", icon: ScrollText, employeeAccess: false, keywords: ["quem fez", "registro de acoes"] },
    ],
  },
];

/** Ícone de cada seção no menu lateral. */
export const SECTION_ICONS: Record<string, LucideIcon> = { core: LayoutDashboard, treasury: Wallet, team: UserCog, risk: ShieldCheck, content: Package, system: Settings };

/** Atalhos da barra de baixo (abaixo de 1280px). As outras telas abrem pelo "Menu". */
export const TABBAR_IDS = ["god-mode", "withdrawals", "sellers", "transactions"] as const;
/** Nome curto na barra de baixo, quando o do menu não cabe. */
export const TABBAR_LABEL: Record<string, string> = { "god-mode": "Início" };

/** Endereços antigos que abrem uma tela do menu já filtrada (as quatro abas de disputa viraram "Disputas"). */
export const TAB_ALIASES: Readonly<Record<string, string>> = { medpix: "disputes", chargeback: "disputes", refunds: "disputes", premed: "disputes" };
/** Id do item do menu de uma aba (o próprio id, ou o da tela que o apelido abre). */
export function canonicalTab(tabId: string): string { return TAB_ALIASES[tabId] ?? tabId; }

export const ALL_TAB_IDS = new Set([...NAV_SECTIONS.flatMap((s) => s.items.map((i) => i.id)), ...Object.keys(TAB_ALIASES)]);
export const EMPLOYEE_ALLOWED_TABS = new Set(NAV_SECTIONS.flatMap((s) => s.items.filter((i) => i.employeeAccess).map((i) => i.id)));
export const DEFAULT_TAB = "god-mode";

export interface Access { isEmployee: boolean; hasSupportPerm: boolean }

/** Admin abre tudo; staff abre só o que está liberado (e o Suporte, se tiver a permissão). */
export function canOpenTab(tabId: string, { isEmployee, hasSupportPerm }: Access): boolean {
  if (!ALL_TAB_IDS.has(tabId)) return false;
  if (!isEmployee) return true;
  const id = canonicalTab(tabId);
  return EMPLOYEE_ALLOWED_TABS.has(id) || (id === "support" && hasSupportPerm);
}

/** Aba que de fato abre para o `?tab=` da URL: desconhecida ou proibida cai na Visão geral (liberada para todos). */
export function resolveActiveTab(urlTab: string, access: Access): string {
  if (canOpenTab(urlTab, access)) return urlTab;
  return DEFAULT_TAB;
}

export function sectionsFor(access: Access): NavSection[] {
  if (!access.isEmployee) return NAV_SECTIONS;
  return NAV_SECTIONS
    .map((s) => ({ ...s, items: s.items.filter((i) => canOpenTab(i.id, access)) }))
    .filter((s) => s.items.length > 0);
}

const fold = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** Filtro da busca do menu: ignora acento e caixa ("comissoes" acha "Comissões") e acha também pela seção e pelas palavras-chave ("kyc" acha Verificações). */
export function searchSections(sections: NavSection[], query: string): NavSection[] {
  const q = fold(query);
  if (!q) return sections;
  return sections
    .map((s) => ({ ...s, items: s.items.filter((i) => fold(i.label).includes(q) || fold(s.label).includes(q) || (i.keywords ?? []).some((k) => fold(k).includes(q))) }))
    .filter((s) => s.items.length > 0);
}

export interface TabHit { id: string; label: string; section: string; icon: LucideIcon }

/** Resultados da busca de telas, na ordem do menu: primeiro as que batem no nome, depois as que batem por seção ou palavra-chave. */
export function searchTabs(sections: NavSection[], query: string): TabHit[] {
  const q = fold(query);
  if (!q) return [];
  const hits = searchSections(sections, query).flatMap((s) => s.items.map((i) => ({ id: i.id, label: i.label, section: s.label, icon: i.icon })));
  return [...hits.filter((h) => fold(h.label).includes(q)), ...hits.filter((h) => !fold(h.label).includes(q))];
}

/** Seção e nome de uma tela, para o caminho do cabeçalho. */
export function tabPlace(tabId: string): { section: string; label: string } | null {
  const id = canonicalTab(tabId);
  for (const s of NAV_SECTIONS) { const item = s.items.find((i) => i.id === id); if (item) return { section: s.label, label: item.label }; }
  return null;
}

/* ───────────── Período ───────────── */

export type DatePresetId = "today" | "yesterday" | "7d" | "14d" | "30d" | "40d" | "90d" | "180d" | "365d";

export const DATE_PRESETS: { id: DatePresetId; label: string }[] = [
  { id: "today", label: "Hoje" },
  { id: "yesterday", label: "Ontem" },
  { id: "7d", label: "7d" },
  { id: "14d", label: "14d" },
  { id: "30d", label: "30d" },
  { id: "40d", label: "40d" },
  { id: "90d", label: "90d" },
  { id: "180d", label: "180d" },
  { id: "365d", label: "1 ano" },
];

/** Intervalo de cada atalho, sempre de 00:00 do primeiro dia até 23:59:59 do último ("7d" = hoje e os 6 dias antes). */
export function presetRange(id: DatePresetId, today: Date): { from: Date; to: Date } {
  if (id === "today") return { from: startOfDay(today), to: endOfDay(today) };
  if (id === "yesterday") { const y = subDays(today, 1); return { from: startOfDay(y), to: endOfDay(y) }; }
  const days = Number(id.replace("d", ""));
  return { from: startOfDay(subDays(today, days - 1)), to: endOfDay(today) };
}

/** Qual atalho corresponde ao intervalo (null = intervalo livre). Vira "Ontem" sozinho depois da meia-noite. */
export function matchDatePreset(range: { from: Date; to: Date }, today: Date): DatePresetId | null {
  for (const p of DATE_PRESETS) {
    const r = presetRange(p.id, today);
    if (differenceInCalendarDays(r.from, range.from) === 0 && differenceInCalendarDays(r.to, range.to) === 0) return p.id;
  }
  return null;
}

/* ───────────── Texto ───────────── */

/** "R$ 980,00", "R$ 12,4 mil", "R$ 2,3 mi": cabe no topo sem virar "R$ 1234.5K". */
export function compactBRL(value: number): string {
  const v = Number.isFinite(value) ? value : 0;
  const abs = Math.abs(v);
  const num = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 0 });
  if (abs >= 1_000_000) return `R$ ${num(v / 1_000_000)} mi`;
  if (abs >= 10_000) return `R$ ${num(v / 1_000)} mil`;
  return `R$ ${v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
