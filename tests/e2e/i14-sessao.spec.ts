import type { Page, Route } from '@playwright/test';
import { EDITAR, ENVIAR, LISTA, type MundoF03 } from './f03-tela-apoio';
import { irNoApp } from './f14-conta-esperada-apoio';
import { passkeySimulado, vistos } from './f14-correcoes-apoio';
import { type Mundo, SEM_REDE } from './f14-tela-apoio';
import { pdf } from './f16-anexos-apoio';
import { irEVoltar } from './f16-apoio';
import { abrirBarra, abrirConta, abrirReserva, editarReserva, escolherViagem, esperarLeitura } from './f16-navegar';
import { expect, test } from './helpers';
import { baixandoNoComputador, cenaI14, rede, SEM_PROGRESSO_MS, vencer } from './i14-apoio';

// I14, PR 2, o fim da sessão: Sair com a resposta perdida (K6) e o download do computador cancelado por qualquer caminho em que
// o app descobre que a sessão acabou ou que a conta é outra (K9). API simulada e relógio adiantado. O que `sair()` diz de cada
// falha, sem tela: tests/unit/i14-sair.test.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });

const SAIR = /^POST \/api\/auth\/sign-out$/;
const EU = /^GET \/api\/me$/;
const E500 = { status: 500, json: { erro: 'interno' } };
const ACABOU = 'erro: Sua sessão acabou. Entre de novo.';
const DE_ANA = /Praia|Museu|Teatro|Farol|Café|Ana|Bia/;

async function naEntrada(page: Page, onde = 'entrada'): Promise<void> {
  await expect(page.getByTestId('status'), onde).toHaveText('Sem sessão');
  await expect(page.getByTestId('entrar'), onde).toBeVisible();
}

// ---------------------------------------------------------------------------------------------------------------------
test.describe('K6: Sair com a resposta perdida', () => {
  /** Ana na Praia, no aparelho do projeto, com Sua conta aberta; conta as releituras da sessão a partir daí. */
  async function pronta(page: Page) {
    const m = await cenaI14(page);
    await passkeySimulado(page, m, () => m.pessoas.get('caio')!);
    m.pessoa('Caio', 'caio');
    const admin = test.info().project.name === 'desktop';
    await page.goto(admin ? '/admin/viagens/v1/reservas' : '/viagens/v1/lugares');
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await esperarLeitura(page);
    await abrirConta(page);
    return { m, eu: await rede(page, EU, 'boa'), raiz: admin ? /:\d+\/(admin)?$/ : /:\d+\/$/ };
  }
  /** A conta continua aberta, com o erro e com Sair funcionando. */
  async function continuaAberta(page: Page, erro: string | RegExp) {
    await expect(page.getByTestId('erro')).toHaveText(erro);
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await abrirConta(page);
    await expect(page.getByTestId('sair')).toBeEnabled();
  }

  test('K6: a sessão acabou: a tela de entrar, sem nada da conta anterior nem mensagem, com o endereço limpo; nem ao voltar, nem com outra conta', async ({
    page,
  }) => {
    const { m, eu, raiz } = await pronta(page);
    m.perder(SAIR);
    await page.getByTestId('sair').click();
    await naEntrada(page);
    expect(m.eu, 'saiu no servidor').toBeNull();
    await expect(page.getByTestId('erro')).toHaveCount(0);
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(DE_ANA);
    await expect(page).toHaveURL(raiz);
    expect(await m.contarEnviadosDepois(SAIR), 'não insiste sozinho').toBe(1);
    expect(eu.pedidos, 'relê a sessão uma vez').toBe(1);
    await page.goBack().catch(() => null);
    await page.waitForTimeout(300);
    await expect(page.locator('body')).not.toContainText(DE_ANA);
    if (!(await page.getByTestId('entrar').isVisible())) await page.goto('/');
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Caio');
    await expect(page.getByText('Você ainda não participa de nenhuma viagem.').filter({ visible: true })).toBeVisible();
    await expect(page.locator('body')).not.toContainText(DE_ANA);
    await expect(page.locator('body')).not.toContainText('Sem conexão');
  });

  test('K6: a sessão continua valendo: a conta fica aberta, com o erro de antes; Sair de novo sai', async ({
    page,
  }) => {
    const { m, eu } = await pronta(page);
    m.regra(SAIR, SEM_REDE);
    await page.getByTestId('sair').click();
    await expect.poll(() => eu.pedidos, 'relê a sessão').toBe(1);
    await continuaAberta(page, 'Sem conexão');
    expect(await m.contarEnviadosDepois(SAIR), 'não insiste sozinho').toBe(1);
    expect(eu.pedidos, 'uma vez só').toBe(1);
    await page.getByTestId('sair').click();
    await naEntrada(page);
    await expect(page.locator('body')).not.toContainText(DE_ANA);
  });

  for (const [falha, modo] of [
    ['sem rede', 'sem rede'],
    ['erro 500', E500],
    ['presa', 'presa'],
  ] as const)
    test(`K6: a releitura também falha (${falha}): a conta fica aberta, com o erro de antes; a leitura seguinte leva à entrada`, async ({
      page,
    }) => {
      const { m, eu } = await pronta(page);
      m.perder(SAIR);
      eu.modo = modo;
      await page.getByTestId('sair').click();
      await expect.poll(() => eu.pedidos, 'relê a sessão').toBe(1);
      if (modo === 'presa') await vencer(page, eu);
      await continuaAberta(page, 'Sem conexão');
      await page.waitForTimeout(300);
      expect(eu.pedidos, 'uma vez só').toBe(1);
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      eu.modo = 'boa';
      await page.getByTestId('atualizar').click();
      await naEntrada(page);
      await expect(page.locator('body')).not.toContainText(DE_ANA);
    });

  for (const [falha, preparar] of [
    ['erro 500', (_: Page, m: Mundo) => m.regra(SAIR, E500)],
    ['erro 429', (_: Page, m: Mundo) => m.regra(SAIR, { status: 429, json: { erro: 'muitas_tentativas' } })],
    [
      'aparelho já sem rede',
      (page: Page, m: Mundo) => {
        m.regra(SAIR, SEM_REDE);
        return page.evaluate(() =>
          Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false }),
        );
      },
    ],
  ] as const)
    test(`K6: Sair que falha com ${falha}: como antes, sem reler a sessão`, async ({ page }) => {
      const { m, eu } = await pronta(page);
      await preparar(page, m);
      await page.getByTestId('sair').click();
      await continuaAberta(page, /\S/);
      expect(m.eu?.nome).toBe('Ana');
      await page.waitForTimeout(300);
      expect(eu.pedidos).toBe(0);
    });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('K6 e K9: o download do computador', () => {
  test.beforeEach(({ page: _ }, info) => {
    test.skip(info.project.name !== 'desktop', 'a tela do computador');
  });
  type Baixando = Awaited<ReturnType<typeof baixandoNoComputador>>;

  /** Cancelado de verdade: o pedido foi interrompido, e o arquivo que ainda chegue não é salvo, nem o prazo dele dá erro. */
  async function cancelado(page: Page, b: Baixando): Promise<void> {
    await expect.poll(() => b.cancelados.length, 'o pedido foi cancelado').toBe(1);
    const antes = (await vistos(page)).mensagens;
    await b.entregar();
    await page.clock.fastForward(SEM_PROGRESSO_MS + 1_000);
    await page.waitForTimeout(500);
    expect(b.salvos, 'nenhum arquivo salvo').toEqual([]);
    const depois = (await vistos(page)).mensagens;
    // A da sessão pode chegar depois do cancelamento; ela não é do download.
    expect(
      depois.filter((t) => t !== ACABOU && !antes.includes(t)),
      'nenhuma mensagem do download',
    ).toEqual([]);
  }

  test('K6: Sair com a resposta perdida, e a sessão acabou: a releitura cancela o download, sem mensagem', async ({
    page,
  }) => {
    const b = await baixandoNoComputador(page);
    b.m.perder(SAIR);
    await abrirConta(page);
    await page.getByTestId('sair').click();
    await naEntrada(page);
    await cancelado(page, b);
    expect((await vistos(page)).mensagens).toEqual([]);
  });

  for (const [caso, preparar] of [
    ['a sessão continua valendo', (m: Mundo) => m.regra(SAIR, SEM_REDE)],
    [
      'a releitura também falha',
      (m: Mundo) => {
        m.perder(SAIR);
        m.regra(EU, SEM_REDE);
      },
    ],
  ] as const)
    test(`K6: Sair com a resposta perdida, e ${caso}: o download não é cancelado, e o arquivo chega`, async ({
      page,
    }) => {
      const b = await baixandoNoComputador(page);
      preparar(b.m);
      await abrirConta(page);
      await page.getByTestId('sair').click();
      await expect(page.getByTestId('erro')).toHaveText('Sem conexão');
      await page.waitForTimeout(300);
      expect(b.cancelados).toEqual([]);
      const [d] = await Promise.all([page.waitForEvent('download'), b.entregar()]);
      expect(d.suggestedFilename()).toBe('um.pdf');
    });

  test('K9: outra conta descoberta por 409 numa leitura, com a releitura da sessão falhando: cancela, e o download seguinte funciona', async ({
    page,
  }) => {
    const b = await baixandoNoComputador(page);
    await rede(page, EU, E500);
    const lista = await rede(page, LISTA, { status: 409, json: { erro: 'conta_mudou' } });
    await page.getByTestId('atualizar').click();
    await expect.poll(() => b.cancelados.length).toBe(1);
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
    lista.modo = 'boa';
    b.r.modo = 'boa';
    await b.baixar('um.pdf').click();
    await expect.poll(() => b.salvos).toEqual(['um.pdf']);
  });

  const COD = /^POST \/api\/recuperacao\/codigo$/;
  for (const [caso, codigo, sessao] of [
    ['401 ao gerar o código, com a releitura da sessão falhando', { status: 401, json: { erro: 'sem_sessao' } }, E500],
    ['409 ao gerar o código, com a releitura da sessão falhando', { status: 409, json: { erro: 'outra_conta' } }, E500],
    [
      'código gerado, e a releitura da sessão responde 401',
      { status: 201, json: { codigo: 'ABCD-EFGH-JKLM' } },
      { status: 401, json: { erro: 'sem_sessao' } },
    ],
  ] as const)
    test(`K9: ${caso}: o download é cancelado`, async ({ page }) => {
      const b = await baixandoNoComputador(page);
      await rede(page, EU, sessao);
      await rede(page, COD, codigo);
      await abrirConta(page);
      await page.getByTestId('gerar-codigo').click();
      await cancelado(page, b);
    });

  /** O que revela o 401; a sessão já terminou no servidor. [caso, ação, preparo antes do download] */
  const CONVITE = /^POST \/api\/convites\/(consultar|aceitar)$/;
  const irAoConvite = (page: Page) => irNoApp(page, `/admin?convite=${'A'.repeat(43)}`);
  const situacoes: Route[] = [];
  const CAMINHOS: [
    caso: string,
    revelar: (page: Page, b: Baixando) => Promise<void>,
    antes?: (page: Page, m: MundoF03) => Promise<void>,
  ][] = [
    [
      'numa gravação (editar a reserva)',
      async (page, b) => {
        await editarReserva(page, 'voo');
        await page.getByTestId('campo-titulo').fill('Ida mudada');
        b.m.entrarComo(null);
        await page.getByTestId('salvar-reserva').click();
        await expect.poll(() => b.m.contar(EDITAR)).toBe(1);
      },
    ],
    [
      // Na mesma viagem, o app não deixa anexar durante um download.
      'no envio de um anexo, em outra viagem',
      async (page, b) => {
        await escolherViagem(page, 'serra');
        await expect(page.getByTestId('titulo-viagem')).toHaveText('Serra');
        await abrirBarra(page);
        await page.getByTestId('aba-reservas').click();
        await abrirReserva(page, 'show');
        b.m.entrarComo(null);
        const novo = { name: 'novo.pdf', mimeType: 'application/pdf', buffer: pdf() };
        await page.getByTestId('anexar-show').setInputFiles(novo);
        await expect.poll(() => b.m.contar(ENVIAR)).toBe(1);
      },
      async (page, m) => {
        const datas = { dataInicio: '2031-01-10', dataFim: '2031-01-20' };
        const serra = m.viagem({ id: 'serra', nome: 'Serra', criador: m.eu!, ...datas });
        const inicio = { local: '2031-01-15T10:00', fuso: 'America/Sao_Paulo' };
        m.reserva(serra, m.eu!, { id: 'show', tipo: 'evento', titulo: 'Show', inicio });
        await page.reload();
        await abrirReserva(page, 'voo');
      },
    ],
    [
      'na volta à aba',
      (page, b) => irEVoltar(page, () => Promise.resolve(b.m.entrarComo(null))),
      // O app relê ao voltar depois de um minuto: ele passa antes do download, que não aguentaria tanto parado.
      (page) => page.clock.fastForward(61_000),
    ],
    [
      'ao trocar o nome',
      async (page, b) => {
        await abrirConta(page);
        await page.getByTestId('editar-meu-nome').click();
        await page.getByTestId('campo-meu-nome').fill('Ana Nova');
        b.m.entrarComo(null);
        await page.getByTestId('salvar-meu-nome').click();
      },
    ],
    [
      'na tela do convite, ao consultar',
      async (page, b) => {
        b.m.entrarComo(null);
        await rede(page, CONVITE, { status: 401, json: { erro: 'sem_sessao' } });
        await irAoConvite(page);
      },
    ],
    [
      'na tela do convite, ao participar',
      async (page, b) => {
        const consulta = { deViagem: true, viagem: 'Serra', convidadoPor: 'Bia', jaParticipa: false };
        const r = await rede(page, CONVITE, { status: 200, json: consulta });
        await irAoConvite(page);
        await expect(page.getByTestId('participar')).toBeVisible();
        b.m.entrarComo(null);
        r.modo = { status: 401, json: { erro: 'sem_sessao' } };
        await page.getByTestId('participar').click();
      },
    ],
    [
      'na situação do código',
      async (_, b) => {
        b.m.entrarComo(null);
        await situacoes.at(-1)!.fulfill({ status: 401, json: { erro: 'sem_sessao' } });
      },
      // Só é lida ao abrir o app: a resposta demora, e o download começa antes dela.
      async (page) => {
        situacoes.length = 0;
        await page.route('**/api/recuperacao', (r) => void situacoes.push(r));
        await page.reload();
        await expect.poll(() => situacoes.length, 'a situação foi pedida').toBeGreaterThan(0);
        await abrirReserva(page, 'voo');
      },
    ],
  ];
  for (const [caso, revelar, antes] of CAMINHOS)
    test(`K9: a sessão terminou, e o app descobre por 401 ${caso}: o download é cancelado`, async ({ page }) => {
      const b = await baixandoNoComputador(page, (m) => antes?.(page, m) ?? Promise.resolve());
      await revelar(page, b);
      await cancelado(page, b);
      // A leitura da situação só cancela o download; a tela de entrar vem na leitura seguinte.
      if (caso === 'na situação do código') await page.getByTestId('atualizar').click();
      await naEntrada(page);
    });

  test('K9: a sessão terminou, e o app descobre por 401 no próprio download: nenhum arquivo é salvo, e aparece a tela de entrar', async ({
    page,
  }) => {
    const b = await baixandoNoComputador(page);
    b.m.entrarComo(null);
    await b.r.soltar(0);
    await naEntrada(page);
    await page.waitForTimeout(500);
    expect(b.salvos).toEqual([]);
    await expect(page.locator('body')).not.toContainText(/Praia|Ida do grupo|um\.pdf/);
  });
});
