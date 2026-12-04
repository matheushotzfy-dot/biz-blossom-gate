/**
 * Textos e dados da landing. Tudo aqui precisa ser verdade sobre o produto:
 * nada de taxa de aprovação, prazo de saque ou "adquirência exclusiva" que o painel não prove.
 * As telas mostradas são capturas reais do painel e do checkout com dados de exemplo, e a página avisa isso.
 */

export const NAV_LINKS = [
  { href: "#como-funciona", label: "Como funciona" },
  { href: "#recursos", label: "Recursos" },
  { href: "#premiacoes", label: "Premiações" },
  { href: "#seguranca", label: "Segurança" },
  { href: "#devs", label: "Para devs" },
  { href: "#duvidas", label: "Dúvidas" },
] as const;

/**
 * Quem está por trás da plataforma. Só aparece na página quando razão social e CNPJ estiverem preenchidos:
 * enquanto estiverem vazios, a seção "Empresa" e a linha do rodapé ficam escondidas (nunca inventar dado de empresa).
 */
export const COMPANY: {
  legalName: string | null;
  cnpj: string | null;
  city: string | null;
  email: string | null;
  whatsapp: string | null;
} = {
  legalName: null,
  cnpj: null,
  city: null,
  email: null,
  whatsapp: null,
};

export const hasCompany = (c = COMPANY) => !!(c.legalName?.trim() && c.cnpj?.trim());

/** Provas que o visitante confere sozinho, sem criar conta. */
export const PROOFS = [
  { t: "Status ao vivo", d: "Veja agora se o servidor, o login e os pagamentos estão no ar.", to: "/status", cta: "Abrir o status" },
  { t: "Documentação aberta", d: "Webhooks, assinatura e eventos explicados, sem precisar de cadastro.", to: "/documentacao", cta: "Ler a documentação" },
  { t: "Regras por escrito", d: "Termos de uso e política de privacidade, escrita de acordo com a LGPD.", to: "/termos-de-uso", cta: "Ler os termos" },
] as const;

/** Do cadastro ao primeiro saque, na ordem em que acontece. */
export const STEPS = [
  { t: "Abra a conta", d: "Com CPF ou CNPJ, em poucos minutos. Depois envie os documentos para a verificação de identidade." },
  { t: "Monte o produto", d: "Com a conta aprovada, defina preço, formas de pagamento, o checkout com a sua cara e o curso. A equipe revisa antes do checkout receber." },
  { t: "Venda", d: "Mande o link do checkout ou crie um link de pagamento. O Pix aprovado entra no saldo na hora." },
  { t: "Saque por Pix", d: "Peça o saque para a sua chave, confirmando com a sua senha, ou ligue o saque automático." },
] as const;

export const FAQ = [
  {
    q: "Quanto custa para usar?",
    a: "Abrir a conta é grátis e não tem mensalidade. Você paga uma taxa por venda aprovada, que muda conforme a forma de pagamento, e uma taxa fixa por saque. Os valores ficam no seu painel, em Financeiro, na página Taxas, antes de você fazer a primeira venda.",
  },
  {
    q: "Quando o dinheiro chega ao meu saldo?",
    a: "O Pix entra no saldo assim que é aprovado. Cartão e boleto seguem o prazo mostrado na página Taxas do painel. Do saldo, você pede o saque por Pix para a chave que cadastrou, ou liga o saque automático, que pede o saque sozinho quando o saldo chega ao valor que você escolheu.",
  },
  {
    q: "Quais formas de pagamento posso aceitar?",
    a: "Pix, cartão de crédito (parcelado em até 12x) e boleto. Você liga ou desliga cada uma por produto, e a forma precisa estar liberada para a sua conta.",
  },
  {
    q: "Preciso ter CNPJ?",
    a: "Não. Você abre a conta como pessoa física, com CPF, ou como empresa, com CNPJ. Nos dois casos a conta passa por uma verificação de identidade com envio de documentos, e o saque só é processado depois que ela é aprovada.",
  },
  {
    q: "Em quanto tempo começo a vender?",
    a: "A conta abre em poucos minutos. Depois você envia os documentos pelo painel e, com a verificação de identidade aprovada, cria os produtos e pede saques. Cada produto novo ainda passa por uma revisão da equipe antes de o checkout aceitar pagamentos, e você acompanha essa revisão no painel.",
  },
  {
    q: "Como funciona a área de membros?",
    a: "Você monta o curso com módulos e aulas (vídeo, materiais para baixar e quiz) e liga o curso a um produto. Quando o pagamento é confirmado, o acesso é liberado para o e-mail da compra. O aluno acompanha o próprio progresso e pode emitir certificado.",
  },
  {
    q: "Posso dividir a venda com coprodutor e afiliado?",
    a: "Pode. Na coprodução, você define de 1% a 99% do valor líquido para o parceiro. No programa de afiliados, a comissão vai de 1% a 90%. As duas divisões caem no saldo de cada um quando a venda é aprovada, e a comissão do afiliado nunca passa do que sobra depois do coprodutor.",
  },
  {
    q: "Tem API para integrar com o meu sistema?",
    a: "Hoje você tem webhooks assinados (com reenvio e teste ao vivo pelo painel) e chaves de API. A API pública para criar cobranças ainda não está aberta; quando abrir, ela aparece na documentação.",
  },
  {
    q: "Meus dados e os dos meus clientes estão seguros?",
    a: "Credenciais de integração ficam criptografadas, o saque pede a sua senha de novo, e cada movimentação de saldo fica registrada num extrato que não se apaga. O tratamento de dados segue a nossa Política de Privacidade, escrita de acordo com a LGPD.",
  },
  {
    q: "Como falo com o suporte?",
    a: "Pelo painel, abrindo um chamado. As respostas chegam na mesma conversa e a equipe marca quando o assunto foi resolvido.",
  },
] as const;

/** Controles que o painel aplica hoje, com o lugar do painel onde o vendedor confere cada um. */
export const SECURITY_POINTS = [
  { t: "Identidade verificada", d: "Todo vendedor envia documentos antes de sacar. Sem aprovação, o dinheiro fica no saldo.", where: "Minha conta", tab: "aba Identidade" },
  { t: "Saque com a senha de novo", d: "Pedir saque, trocar chave Pix ou ligar o saque automático exigem a sua senha na hora.", where: "Financeiro", tab: "Saldo e saques" },
  { t: "Extrato que não se apaga", d: "Venda, taxa, divisão e saque viram lançamentos no seu livro-razão, um por movimentação.", where: "Início", tab: "no extrato" },
  { t: "Segredos guardados com cuidado", d: "Credenciais de integração ficam criptografadas, e o segredo de uma chave de API só aparece uma vez.", where: "Integrações", tab: "apps e chaves" },
  { t: "Aparelhos sob controle", d: "Você vê o último acesso da conta e desconecta todos os outros aparelhos num clique.", where: "Minha conta", tab: "aba Segurança" },
  { t: "Documento travado", d: "O CPF ou CNPJ da conta fica criptografado e não muda depois do cadastro sem passar pela equipe.", where: "Minha conta", tab: "aba Perfil" },
] as const;

export const SELL_FEATURES = [
  { t: "Links de pagamento", d: "Gere um link em segundos e mande pelo WhatsApp, Instagram ou e-mail, sem precisar de site." },
  { t: "Checkout com a sua cara", d: "Cor do botão, banners, cronômetro de oferta e até 5 order bumps por produto." },
  { t: "Cupons de desconto", d: "Código com limite de usos e data de validade, e o painel mostra quanto cada cupom já abateu." },
  { t: "Afiliados e coprodução", d: "Programa de afiliados por produto e convite de coprodutor, com a divisão feita sozinha." },
  { t: "Pixels por produto", d: "Meta, Google Ads e outros pixels disparam os eventos da compra só nos produtos que você escolher." },
  { t: "Apps conectados", d: "UTMify e outros apps recebem as vendas sem você mexer em código." },
  { t: "Relatórios que saem do painel", d: "Filtre as vendas por período, status e produto, e baixe em CSV ou Excel." },
  { t: "Busca em qualquer tela", d: "Ctrl+K encontra venda, produto e cliente sem sair de onde você está." },
] as const;

/**
 * Ficha técnica: limites e regras do produto como estão hoje (os mesmos que o painel e o banco aplicam).
 * Ao mudar um limite no produto, mude aqui também.
 */
export const SPEC_SHEET = [
  {
    title: "Pagamento",
    rows: [
      ["Formas de pagamento", "Pix, cartão de crédito e boleto"],
      ["Parcelamento no cartão", "Em até 12x"],
      ["Ofertas no checkout", "Até 5 order bumps por produto"],
      ["Garantia mostrada no checkout", "7 dias"],
      ["Custo da conta", "Sem mensalidade. Taxa por venda aprovada e por saque"],
    ],
  },
  {
    title: "Divisão da venda",
    rows: [
      ["Coprodutor", "De 1% a 99% do valor líquido"],
      ["Afiliado", "Comissão de 1% a 90%"],
      ["Onde a parte de cada um cai", "No saldo de cada conta, quando a venda é aprovada"],
    ],
  },
  {
    title: "Webhooks",
    rows: [
      ["Eventos", "8, de cobrança criada a saque recusado"],
      ["Assinatura", "HMAC-SHA256, válida por 5 minutos"],
      ["Tentativas por entrega", "Até 5, esperando 10 s, 30 s, 2 min e 10 min"],
      ["Endereços por conta", "Até 10"],
    ],
  },
  {
    title: "Conta e saque",
    rows: [
      ["Quem pode abrir", "Pessoa física, com CPF, ou empresa, com CNPJ"],
      ["Antes do primeiro saque", "Verificação de identidade aprovada"],
      ["Saque", "Por Pix, confirmando a senha"],
      ["Exportação das vendas", "CSV e Excel"],
    ],
  },
] as const;
