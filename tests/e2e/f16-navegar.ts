import { expect, type Browser, type BrowserContext, type Locator, type Page, type Request } from '@playwright/test';

// F16, PRs 1 e 2a: onde cada controle foi parar no layout novo. Os testes das outras features chegam aos controles por aqui, e
// não por passos repetidos em cada arquivo. Nenhum ajudante confere regra: só abre a camada ou a seção certa.

/** Camada (diálogo, folha ou menu) aberta. */
const camada = (page: Page) => page.locator('dialog[open]');

/** Espera as animações de entrada e saída acabarem, para medir a tela parada. Ignora as que não têm fim. */
export async function esperarParada(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.allSettled(
      document
        .getAnimations()
        .filter((x) => Number.isFinite(x.effect?.getComputedTiming().endTime))
        .map((x) => x.finished),
    ),
  );
}

/** Espera a ação confirmada terminar: o diálogo fecha e nenhum botão fica ocupado (`aria-disabled`). */
export async function esperarAcaoAcabar(page: Page): Promise<void> {
  await expect(page.getByTestId('confirmar')).toHaveCount(0);
  await expect(page.locator('button[aria-disabled="true"]')).toHaveCount(0);
}

/** Leituras (`GET /api/`) pendentes de cada contexto, e quando saiu ou acabou a última. */
const leituras = new WeakMap<BrowserContext, { pendentes: Map<Request, Page>; ultima: number }>();

/** Todo contexto novo do navegador anota as próprias leituras, para `esperarLeitura`. Já chamada por `test` (helpers.ts). */
export function anotarLeituras(navegador: Browser): void {
  const original = navegador.newContext.bind(navegador);
  navegador.newContext = async (opcoes) => {
    const ctx = await original(opcoes);
    const l = { pendentes: new Map<Request, Page>(), ultima: 0 };
    leituras.set(ctx, l);
    ctx.on('request', (r) => {
      if (r.method() !== 'GET' || !new URL(r.url()).pathname.startsWith('/api/')) return;
      try {
        l.pendentes.set(r, r.frame().page());
        l.ultima = Date.now();
      } catch {
        // Pedido do service worker: sem página.
      }
    });
    const fim = (r: Request) => {
      if (l.pendentes.delete(r)) l.ultima = Date.now();
    };
    ctx.on('requestfinished', fim);
    ctx.on('requestfailed', fim);
    return ctx;
  };
}

/** Espera a página ficar `quieto` ms sem leitura pendente: a dos tempos (F12) só sai depois das outras. */
async function esperarLeiturasPendentes(page: Page, quieto = 100, limite = 10_000): Promise<void> {
  const l = leituras.get(page.context());
  if (!l) throw new Error('esperarLeitura sem anotarLeituras: use o `test` de helpers.ts');
  const pendentes = () => [...l.pendentes].filter(([, p]) => p === page).map(([r]) => new URL(r.url()).pathname);
  const inicio = Date.now();
  while (pendentes().length > 0 || Date.now() - Math.max(l.ultima, inicio) < quieto) {
    if (Date.now() - inicio > limite)
      throw new Error(`Leituras ainda pendentes após ${limite} ms: ${pendentes().join(', ') || '(não ficou quieto)'}`);
    await page.waitForTimeout(20);
  }
}

/**
 * Espera a leitura do que está à vista terminar. Antes disso, mudar os dados do servidor ou contar pedidos pega a leitura
 * que ainda está a caminho (I01). No iPhone, a seção à vista (Roteiro, Reservas ou Grupo) tem `aria-busy="true"` enquanto
 * lê, inclusive ao reler (F16, 2c, P181): espera a tela da viagem aparecer, para não terminar antes de ela existir, e o
 * sinal sair. O computador não tem o sinal: lá, espera o "Carregando…" sair. Depois, nas duas telas, espera as leituras que
 * não têm sinal, como a dos tempos (P359). As escritas não contam: há teste que as segura de propósito.
 */
export async function esperarLeitura(page: Page): Promise<void> {
  const semSinal = async () => {
    if (new URL(page.url()).pathname.startsWith('/admin')) {
      await expect(page.getByText(/^Carregando.*…$/).filter({ visible: true })).toHaveCount(0);
      return;
    }
    await expect(page.getByTestId('titulo-viagem')).toBeAttached();
    await expect(page.locator('[aria-busy="true"]').filter({ visible: true })).toHaveCount(0);
  };
  await semSinal();
  await esperarLeiturasPendentes(page);
  await semSinal();
}

/** Abre "Sua conta" pelo avatar (trocar nome, código de recuperação, Sair), se ainda não estiver aberta. */
export async function abrirConta(page: Page): Promise<void> {
  if (await page.getByTestId('folha').getByTestId('sair').isVisible()) return;
  await page.getByTestId('abrir-conta').click();
  await expect(page.getByTestId('folha').getByTestId('sair')).toBeVisible();
  await esperarParada(page);
}

/**
 * Se o código de recuperação está na tela, toca "Já guardei": até lá, a folha da conta mostra só o código. Espera a folha
 * sumir (I08: ela desce antes), para o próximo `abrirConta` não a tomar por aberta.
 */
export async function guardarCodigo(page: Page): Promise<void> {
  if (!(await page.getByTestId('codigo').isVisible())) return;
  await page.getByTestId('codigo-guardado').click();
  await expect(page.getByTestId('codigo')).toHaveCount(0);
  await expect(camada(page)).toHaveCount(0);
}

/** Fecha a folha ou o menu aberto. */
export async function fecharCamada(page: Page): Promise<void> {
  const fechar = page.getByTestId('fechar-folha');
  if (await fechar.isVisible()) await fechar.click();
  else await page.keyboard.press('Escape');
  await expect(camada(page)).toHaveCount(0);
}

/** Em /admin, deixa a lista de viagens à vista: abaixo de 900 px ela abre por um botão; acima, já está na tela. */
export async function abrirBarra(page: Page): Promise<void> {
  await expect(page.getByTestId('trocar-viagem').or(page.getByTestId('nova-viagem')).first()).toBeVisible();
  if (await page.getByTestId('nova-viagem').isVisible()) return;
  await page.getByTestId('trocar-viagem').click();
  await expect(page.getByTestId('nova-viagem')).toBeVisible();
  await esperarParada(page);
}

/** A lista de `/`, com viagens ou vazia. */
const listaPronta = (page: Page) => page.getByTestId('lista-viagens').or(page.getByTestId('sem-viagens')).first();

/** Faz `conferir` com a lista de viagens de /admin à vista e, abaixo de 900 px, fecha-a no fim. */
export async function naBarra(page: Page, conferir: () => Promise<void>): Promise<void> {
  await abrirBarra(page);
  await conferir();
  if (await page.getByTestId('trocar-viagem').isVisible()) await fecharCamada(page);
}

/** Em /admin, escolhe a viagem na barra lateral. */
export async function escolherViagem(page: Page, id: string): Promise<void> {
  await abrirBarra(page);
  await page.getByTestId(`viagem-${id}`).click();
}

/**
 * Em /admin, abre o formulário de viagem nova pela barra lateral e espera a barra sair. Numa tela estreita, o formulário
 * aparece um instante antes de ela fechar; até lá, o foco não entra nos campos, e o texto de `fill` se perde (P501).
 */
export async function abrirNovaViagem(page: Page): Promise<void> {
  await abrirBarra(page);
  await page.getByTestId('nova-viagem').click();
  await expect(page.getByTestId('campo-nome-viagem')).toBeVisible();
  await expect(camada(page)).toHaveCount(0);
}

/** Em /admin, abre o menu "…" da viagem (editar, excluir ou sair dela), se ainda não estiver aberto. */
export async function abrirOpcoes(page: Page): Promise<void> {
  if (await page.getByTestId('menu').isVisible()) return;
  await page.getByTestId('opcoes-viagem').click();
  await expect(page.getByTestId('menu')).toBeVisible();
}

/** Em /admin, abre o formulário de nome e datas da viagem. */
export async function abrirEdicao(page: Page): Promise<void> {
  if (await page.getByTestId('campo-nome-viagem').isVisible()) return;
  await abrirOpcoes(page);
  await page.getByTestId('editar-viagem').click();
  await expect(page.getByTestId('campo-nome-viagem')).toBeVisible();
}

/**
 * Em /admin, abre o detalhe da reserva no painel (F16, PR 3d): é nele que estão Editar, Excluir, os anexos, Como chegar e
 * Ligar. Devolve o painel. Não faz nada se o detalhe dela já está aberto. Se o painel cobre a lista com outra reserva, fecha-o antes.
 */
export async function abrirReserva(page: Page, id: string): Promise<Locator> {
  const fechar = page.getByTestId('fechar-detalhe');
  const aberta = () => new URL(page.url()).searchParams.get('reserva') === id;
  const painel = page.getByTestId('painel-reserva');
  if (aberta() && (await fechar.isVisible())) return painel;
  const linha = page.getByTestId(`abrir-reserva-${id}`);
  // Com o painel no lugar da lista, a linha existe, mas está escondida.
  await expect(linha.or(fechar).filter({ visible: true }).first()).toBeVisible();
  if (await fechar.isVisible()) {
    const [p, l] = [await painel.boundingBox(), await linha.boundingBox()];
    if (!p || !l || p.x < l.x + l.width) await fechar.click();
  }
  await linha.click();
  await expect(painel).toBeVisible();
  await expect(fechar).toBeVisible();
  await expect.poll(aberta, `endereço com a reserva ${id}`).toBe(true);
  return painel;
}

/**
 * Em /admin, deixa a lista de Reservas à vista: sem largura para os dois, o detalhe ocupa o lugar dela (F16, PR 3d, D21), e
 * é preciso fechá-lo. Com o painel ao lado, não faz nada. Não serve com o formulário aberto.
 */
export async function verLista(page: Page): Promise<void> {
  const [nova, fechar] = [page.getByTestId('nova-reserva'), page.getByTestId('fechar-detalhe')];
  await expect(nova.or(fechar).filter({ visible: true }).first()).toBeVisible();
  if (!(await nova.isVisible())) await fechar.click();
  await expect(nova).toBeVisible();
}

/** Em /admin, abre o formulário de edição da reserva: detalhe no painel e, nele, Editar. */
export async function editarReserva(page: Page, id: string): Promise<void> {
  await abrirReserva(page, id);
  await page.getByTestId(`editar-reserva-${id}`).click();
  await expect(page.getByTestId('form-reserva')).toBeVisible();
}

/** Deixa `sair-viagem` à vista: no computador está no menu "…"; no iPhone, na aba Grupo. */
export async function abrirSairDaViagem(page: Page): Promise<void> {
  if (new URL(page.url()).pathname.startsWith('/admin')) await abrirOpcoes(page);
  else await irParaGrupo(page);
}

/** Deixa `transferir-{id}` e `remover-{id}` à vista: no computador são botões da seção; no iPhone, estão no menu "…". */
export async function abrirMembro(page: Page, id: string): Promise<void> {
  await irParaGrupo(page);
  if (new URL(page.url()).pathname.startsWith('/admin')) return;
  if (await page.getByTestId('menu').isVisible()) return;
  await page.getByTestId(`opcoes-membro-${id}`).click();
  await expect(page.getByTestId('menu')).toBeVisible();
}

/**
 * Vai à seção (computador) ou à aba (iPhone) Grupo da viagem aberta: membros, convites e, no iPhone, sair dela. Só
 * termina com os convites lidos: ao entrar no Grupo, o iPhone relê a viagem junto com eles.
 */
export async function irParaGrupo(page: Page): Promise<void> {
  if (!new URL(page.url()).pathname.endsWith('/grupo')) {
    if (new URL(page.url()).pathname.startsWith('/admin')) await abrirBarra(page);
    await page.getByTestId('aba-grupo').click();
    await expect(page).toHaveURL(/\/grupo$/);
  }
  await expect(page.getByTestId('lista-membros')).toBeVisible();
  await esperarLeitura(page);
}

/** Do endereço de uma viagem no iPhone para a lista, por "Suas viagens" no topo (navegação dentro do app). */
export async function voltarALista(page: Page): Promise<void> {
  await page.getByTestId('trocar-viagem').click();
  await page.getByTestId('ver-todas').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(listaPronta(page)).toBeVisible();
}

interface ComViagens {
  eu: { id: string } | null;
  viagens: { ativos: string[]; dataFim: string }[];
}

/**
 * Carrega `/` e termina na lista de viagens. Com viagem em andamento ou futura, o app abre a viagem sozinho (F16, C1):
 * espera isso e volta pelo topo. `abre`: se vai abrir; com a API simulada, sai do estado dela.
 */
export async function abrirLista(page: Page, abre: boolean | ComViagens): Promise<void> {
  await page.goto('/');
  let vaiAbrir = abre;
  if (typeof vaiAbrir !== 'boolean') {
    const { eu, viagens } = vaiAbrir;
    const hoje = await page.evaluate(() => {
      const d = new Date();
      return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
    });
    vaiAbrir = viagens.some((v) => v.ativos.includes(eu?.id ?? '') && v.dataFim >= hoje);
  }
  if (vaiAbrir) {
    await expect(page.getByTestId('titulo-viagem')).toBeVisible();
    await voltarALista(page);
  }
  await expect(listaPronta(page)).toBeVisible();
}

/**
 * Conta os pedidos `/api/` da página (I03, P213). Registre antes do `goto`: o que sair antes do registro não entra na conta.
 * `esperarSemPedidos` termina quando nenhum pedido `/api/` está pendente há `quieto` ms; passado `limite` ms, falha com os
 * pedidos ainda pendentes na mensagem. Serve para mexer na sessão (limpar cookies) sem pegar uma leitura no meio.
 */
export function contarPedidosApi(page: Page): {
  esperarSemPedidos: (quieto?: number, limite?: number) => Promise<void>;
} {
  const pendentes = new Map<object, string>();
  let ultimo = Date.now();
  const ehApi = (url: string) => new URL(url).pathname.startsWith('/api/');
  page.on('request', (r) => {
    if (!ehApi(r.url())) return;
    pendentes.set(r, `${r.method()} ${new URL(r.url()).pathname}`);
    ultimo = Date.now();
  });
  const fim = (r: object) => {
    if (pendentes.delete(r)) ultimo = Date.now();
  };
  page.on('requestfinished', fim);
  page.on('requestfailed', fim);
  return {
    async esperarSemPedidos(quieto = 100, limite = 10_000) {
      const inicio = Date.now();
      while (pendentes.size > 0 || Date.now() - ultimo < quieto) {
        if (Date.now() - inicio > limite)
          throw new Error(
            `Pedidos /api/ ainda pendentes após ${limite} ms: ${[...pendentes.values()].join(', ') || '(nenhum; não ficou quieto)'}`,
          );
        await page.waitForTimeout(20);
      }
    },
  };
}
