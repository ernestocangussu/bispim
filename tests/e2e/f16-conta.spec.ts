import type { Page } from '@playwright/test';
import { falharAoSair, passkeySimulado, sairSemMensagem, vigiarTela, vistos } from './f14-correcoes-apoio';
import { caminhoDo, cenaConvite } from './f14-convite-simulado';
import { Mundo, SEM_REDE, simularF14, type Pessoa, type Resp } from './f14-tela-apoio';
import { CODIGO, descoberto, gerarNaFolha, recuperacaoSimulada } from './f16-apoio';
import { expect, test } from './helpers';
import { abrirConta, abrirEdicao, abrirLista, fecharCamada, irParaGrupo } from './f16-navegar';

// F16: a conta no avatar (C5), Sair (C6, C39), copiar e compartilhar tardios (C7) e o código na tela (C35).
// API simulada. Com o servidor e o passkey de verdade: f16-conta.passkey.spec.ts.

test.use({ serviceWorkers: 'block' });

const CASCAS = ['/viagens/praia', '/admin/viagens/praia'] as const;
const nomeDaCasca = (c: string) => (c.startsWith('/admin') ? 'computador' : 'iPhone');

/** Ana com a viagem Praia; Bia com a Serra. */
function cena(m: Mundo) {
  const ana = m.pessoa('Ana');
  const bia = m.pessoa('Bia');
  m.viagem({ id: 'praia', nome: 'Praia Secreta', criador: ana });
  m.viagem({ id: 'serra', nome: 'Serra da Bia', criador: bia });
  m.entrarComo(ana);
  return { ana, bia };
}
async function montar(page: Page) {
  let g!: { ana: Pessoa; bia: Pessoa };
  const m = await simularF14(page, (m) => {
    g = cena(m);
  });
  const r = await recuperacaoSimulada(page);
  await passkeySimulado(page, m, () => g.bia);
  return { m, r, ...g };
}
/** O pedido de "Gerar código" (I01, P193: contado pelo que a página enviou). */
const GERAR = /^POST \/api\/recuperacao\/codigo$/;
const pronta = (page: Page) => expect(page.getByTestId('titulo-viagem')).toHaveText('Praia Secreta');
const semMensagem = async (page: Page, onde: string) => {
  await expect(page.getByTestId('erro'), onde).toHaveCount(0);
  await expect(page.getByTestId('aviso'), onde).toHaveCount(0);
};
const naEntrada = async (page: Page) => {
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  await expect(page.getByTestId('entrar')).toBeVisible();
};

test.describe('C5: a conta no avatar', () => {
  for (const casca of [...CASCAS, '/', '/admin'])
    test(`C5: ${casca}: trocar nome, código de recuperação e Sair`, async ({ page }) => {
      const { m, ana } = await montar(page);
      await page.goto(casca);
      await page.getByTestId('abrir-conta').click();
      await expect(page.getByTestId('folha')).toBeVisible();
      await page.getByTestId('editar-meu-nome').click();
      await page.getByTestId('campo-meu-nome').fill('Aninha');
      await page.getByTestId('salvar-meu-nome').click();
      await expect(page.getByTestId('status')).toHaveText('Conectado como Aninha');
      expect(ana.nome).toBe('Aninha');
      await page.getByTestId('gerar-codigo').click();
      await expect(page.getByTestId('codigo')).toHaveText(CODIGO);
      expect(await m.contarEnviadosDepois(GERAR)).toBe(1);
      await page.getByTestId('codigo-guardado').click();
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await abrirConta(page);
      await page.getByTestId('sair').click();
      await naEntrada(page);
      expect(m.eu).toBeNull();
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await semMensagem(page, 'na entrada');
    });

  test('C5: "Planejar no computador" só com 900 px ou mais, em /, e leva a /admin', async ({ page }) => {
    await montar(page);
    await page.setViewportSize({ width: 899, height: 800 });
    await page.goto('/viagens/praia');
    await abrirConta(page);
    await expect(page.getByTestId('planejar-no-computador')).toHaveCount(0);
    await fecharCamada(page);
    await page.setViewportSize({ width: 900, height: 800 });
    await abrirConta(page);
    await page.getByTestId('planejar-no-computador').click();
    await expect(page).toHaveURL(/\/admin/);
    await expect(page.locator('dialog[open]')).toHaveCount(0);
  });
});

test.describe('C5/C8/C35: "Planejar no computador" com o código sendo gerado', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  /** Abre a conta na viagem e deixa a geração do código presa no caminho. */
  const gerando = async (page: Page) => {
    const { m, r } = await montar(page);
    let soltar!: () => void;
    const solto = new Promise<void>((ok) => (soltar = ok));
    let pedidos = 0;
    await page.route('**/api/recuperacao/codigo', async (rota) => {
      pedidos++;
      await solto;
      return rota.fallback();
    });
    await page.goto('/viagens/praia');
    await pronta(page);
    await abrirConta(page);
    await expect(page.getByTestId('planejar-no-computador')).toBeVisible();
    await page.getByTestId('gerar-codigo').click();
    await expect.poll(() => pedidos).toBe(1);
    return { m, r, soltar };
  };
  /** A pessoa continua na viagem, com a folha da conta na tela. */
  const ficou = async (page: Page, tempo = 5000) => {
    await expect(page).toHaveURL(/\/viagens\/praia$/, { timeout: tempo });
    await expect(page.getByTestId('folha')).toBeVisible({ timeout: tempo });
  };

  /** Aciona o link e confere que o acionamento chegou a ele; só não há acionamento se ele saiu da tela ou desligou. */
  const acionar = async (page: Page, como: 'toque' | 'Enter') => {
    const link = page.getByTestId('planejar-no-computador');
    if (!(await link.count())) return;
    await link.evaluate((e) => {
      const w = window as unknown as { __toques: number };
      w.__toques = 0;
      window.addEventListener('click', (ev) => void (e.contains(ev.target as Node) && w.__toques++), {
        capture: true,
        once: true,
      });
    });
    // force: o link pode estar marcado como desligado, e o toque da pessoa chega nele do mesmo jeito.
    if (como === 'toque') await link.click({ force: true });
    else {
      await link.focus();
      await page.keyboard.press('Enter');
    }
    const toques = await page.evaluate(() => (window as unknown as { __toques: number }).__toques);
    expect(toques, 'o acionamento não chegou ao link').toBe(1);
  };

  for (const como of ['toque', 'Enter'] as const)
    for (const final of ['código', 'falha'] as const)
      test(`C5/C8/C35: com ${como}, não navega nem fecha a folha; ${final === 'código' ? 'o código que chega aparece e pode ser guardado' : 'se a geração falha, a mensagem aparece, e depois o link funciona'}`, async ({
        page,
      }) => {
        const { m, r, soltar } = await gerando(page);
        if (final === 'falha') r.falhas = [{ status: 500, json: { erro: 'interno' } }];
        for (let i = 0; i < 2; i++) {
          await acionar(page, como);
          await page.waitForTimeout(400);
          await ficou(page);
        }
        soltar();
        if (final === 'falha') {
          await descoberto(page.getByTestId('erro'), 'erro ao gerar');
          await ficou(page);
          await page.getByTestId('planejar-no-computador').click();
          await expect(page).toHaveURL(/\/admin$/);
          return;
        }
        await expect(page.getByTestId('codigo')).toHaveText(CODIGO);
        await descoberto(page.getByTestId('codigo'), 'código');
        await page.waitForTimeout(500);
        await ficou(page);
        await expect(page.getByTestId('codigo')).toHaveText(CODIGO);
        expect(m.contarEnviados(GERAR)).toBe(1);
        await page.getByTestId('codigo-guardado').click();
        await expect(page.locator('dialog[open]')).toHaveCount(0);
        await pronta(page);
        // Guardado o código, o link volta a funcionar.
        await abrirConta(page);
        await page.getByTestId('planejar-no-computador').click();
        await expect(page).toHaveURL(/\/admin$/);
      });

  test('C5/C8/C35: controle: se a tela navegasse durante a geração, a conferência acusaria', async ({ page }) => {
    const { soltar } = await gerando(page);
    await ficou(page);
    await page.evaluate(() => {
      history.pushState(null, '', '/admin');
      dispatchEvent(new PopStateEvent('popstate', { state: null }));
    });
    await expect(ficou(page, 1500)).rejects.toThrow();
    soltar();
  });
});

test.describe('C5/C12: foco depois de "Planejar no computador"', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  /** Onde está o foco: na tela nova, à vista, ou o motivo de estar perdido. */
  const foco = (page: Page) =>
    page.evaluate(() => {
      const e = document.activeElement as HTMLElement | null;
      if (!e || e === document.body || e === document.documentElement) return 'perdido no body';
      if (!e.isConnected || e.closest('dialog')) return 'preso na folha';
      const r = e.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || r.bottom <= 0 || r.top >= innerHeight) return 'fora da vista';
      return 'na tela';
    });

  for (const de of ['/viagens/praia', '/'])
    for (const como of ['toque', 'Enter'])
      test(`C5/C12: de ${de}, com ${como}: o foco vai para a tela de /admin`, async ({ page }) => {
        await montar(page);
        await page.goto(de);
        await pronta(page);
        await abrirConta(page);
        const link = page.getByTestId('planejar-no-computador');
        if (como === 'toque') await link.click();
        else {
          await link.focus();
          await page.keyboard.press('Enter');
        }
        await expect(page).toHaveURL(/\/admin$/);
        await expect(page.locator('dialog[open]')).toHaveCount(0);
        await expect(page.getByTestId('nova-viagem')).toBeVisible();
        await expect.poll(() => foco(page)).toBe('na tela');
        // Continua lá depois de a tela assentar (a folha que fecha podia devolver o foco ao avatar que sumiu).
        await page.waitForTimeout(500);
        expect(await foco(page)).toBe('na tela');
      });

  test('C5/C12: controle: a medida acusa o foco no body e o foco na folha', async ({ page }) => {
    await montar(page);
    await page.goto('/viagens/praia');
    await pronta(page);
    await abrirConta(page);
    await page.getByTestId('sair').focus();
    expect(await foco(page)).toBe('preso na folha');
    await page.getByTestId('planejar-no-computador').click();
    await expect.poll(() => foco(page)).toBe('na tela');
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    expect(await foco(page)).toBe('perdido no body');
  });
});

test.describe('C6: depois de Sair, nenhuma mensagem de antes', () => {
  /** Ações que ficam em andamento quando a pessoa toca em Sair. */
  const ACOES: { nome: string; pedido: string; fazer(page: Page): Promise<void>; casca?: string }[] = [
    {
      nome: 'trocar o nome',
      pedido: 'PATCH /api/me',
      async fazer(page) {
        await abrirConta(page);
        await page.getByTestId('editar-meu-nome').click();
        await page.getByTestId('campo-meu-nome').fill('Aninha');
        await page.getByTestId('salvar-meu-nome').click();
      },
    },
    {
      nome: 'convidar',
      pedido: 'POST /api/viagens/praia/convites',
      async fazer(page) {
        await irParaGrupo(page);
        await page.getByTestId('convidar').click();
      },
    },
    { nome: 'ler a viagem', pedido: 'GET /api/viagens/praia', fazer: () => Promise.resolve() },
    { nome: 'ler as reservas', pedido: 'GET /api/viagens/praia/reservas', fazer: () => Promise.resolve() },
    { nome: 'ler a lista', pedido: 'GET /api/viagens', casca: '/admin', fazer: () => Promise.resolve() },
  ];

  for (const casca of CASCAS)
    for (const acao of ACOES) {
      if (acao.casca && !casca.startsWith(acao.casca)) continue;
      for (const falha of [401, 500, 'rede'] as const)
        test(`C6: ${nomeDaCasca(casca)}: ${acao.nome} falha (${falha}) no instante em que a entrada aparece → nenhuma mensagem`, async ({
          page,
        }) => {
          await montar(page);
          await falharAoSair(page, acao.pedido, falha);
          await page.goto(casca);
          await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
          await acao.fazer(page);
          await sairSemMensagem(page);
          await naEntrada(page);
        });

      for (const [rotulo, resp] of [
        ['401', { status: 401, json: { erro: 'sem_sessao' } }],
        ['409', { status: 409, json: { erro: 'conta_mudou' } }],
        ['500', { status: 500, json: { erro: 'interno' } }],
        ['sem rede', SEM_REDE],
      ] as [string, Resp][])
        test(`C6: ${nomeDaCasca(casca)}: ${acao.nome} falha (${rotulo}) bem depois de sair → nenhuma mensagem; outra conta entra limpa`, async ({
          page,
        }) => {
          await montar(page);
          const [metodo, caminho] = acao.pedido.split(' ') as [string, string];
          let chegou = 0;
          let liberar!: () => void;
          const solto = new Promise<void>((ok) => (liberar = ok));
          let armado = true;
          await page.route(`**${caminho}`, async (r) => {
            if (!armado || r.request().method() !== metodo) return r.fallback();
            chegou++;
            await solto;
            // O app pode ter cancelado o pedido ao sair: aí não há resposta a entregar.
            if (!resp) return r.abort('internetdisconnected').catch(() => undefined);
            return r.fulfill({ status: resp.status, json: resp.json }).catch(() => undefined);
          });
          await page.goto(casca);
          await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
          await acao.fazer(page);
          await expect.poll(() => chegou).toBeGreaterThan(0);
          await abrirConta(page);
          await page.getByTestId('sair').click();
          await naEntrada(page);
          await vigiarTela(page);
          armado = false;
          liberar();
          await page.waitForTimeout(500);
          expect((await vistos(page)).mensagens).toEqual([]);
          await naEntrada(page);
          await page.getByTestId('entrar').click();
          await expect(page.getByTestId('status')).toHaveText('Conectado como Bia');
          await page.waitForTimeout(300);
          expect((await vistos(page)).mensagens.join()).not.toMatch(/Praia|sessão acabou/);
          await semMensagem(page, 'com a outra conta');
        });
    }

  for (const falha of [500, 'rede'] as const)
    test(`C6: com o código sendo gerado, Sair espera a resposta (${falha}); depois sai, sem mensagem`, async ({
      page,
    }) => {
      const { r } = await montar(page);
      let soltar!: () => void;
      const solto = new Promise<void>((ok) => (soltar = ok));
      r.falhas = [falha === 'rede' ? null : { status: 500, json: { erro: 'interno' } }];
      await page.route('**/api/recuperacao/codigo', async (rota) => {
        await solto;
        return rota.fallback();
      });
      await page.goto('/viagens/praia');
      await abrirConta(page);
      await page.getByTestId('gerar-codigo').click();
      await expect(page.getByTestId('sair')).toBeDisabled();
      soltar();
      await expect(page.getByTestId('erro')).toBeVisible();
      await page.getByTestId('sair').click();
      await naEntrada(page);
      await semMensagem(page, 'na entrada');
    });

  for (const casca of CASCAS)
    test(`C6: ${nomeDaCasca(casca)}: com erro e com aviso já na tela, Sair limpa os dois; voltar e avançar não os trazem`, async ({
      page,
    }) => {
      const { m } = await montar(page);
      for (const tipo of ['erro', 'aviso'] as const) {
        m.entrarComo([...m.pessoas.values()][0]!);
        await page.goto(casca);
        await pronta(page);
        if (tipo === 'erro') m.regra(/^PATCH \/api\/me$/, { status: 500, json: { erro: 'interno' } });
        await abrirConta(page);
        await page.getByTestId('editar-meu-nome').click();
        await page.getByTestId('campo-meu-nome').fill('Ana');
        await page.getByTestId('salvar-meu-nome').click();
        await expect(page.getByTestId(tipo)).toBeVisible();
        await page.getByTestId('sair').click();
        await naEntrada(page);
        await semMensagem(page, `${tipo}: na entrada`);
        await page.goBack();
        await page.waitForTimeout(400);
        await naEntrada(page);
        await expect(page.locator('body')).not.toContainText('Praia Secreta');
        await semMensagem(page, `${tipo}: depois de voltar`);
        await page.goForward();
        await page.waitForTimeout(400);
        await naEntrada(page);
        await semMensagem(page, `${tipo}: depois de avançar`);
      }
    });

  for (const casca of CASCAS)
    for (const [rotulo, resp] of [
      ['500', { status: 500, json: { erro: 'interno' } }],
      ['sem rede', SEM_REDE],
    ] as [string, Resp][])
      test(`C6/C37: ${nomeDaCasca(casca)}: o próprio Sair falha (${rotulo}) → mensagem descoberta, continua conectado; repetir sai, sem mensagem`, async ({
        page,
      }) => {
        await montar(page);
        let falhas = 1;
        await page.route('**/api/auth/sign-out', (r) => {
          if (falhas-- <= 0) return r.fallback();
          return resp ? r.fulfill({ status: resp.status, json: resp.json }) : r.abort('internetdisconnected');
        });
        await page.goto(casca);
        await pronta(page);
        await abrirConta(page);
        await page.getByTestId('sair').click();
        await descoberto(page.getByTestId('erro'), 'erro de sair');
        await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
        await abrirConta(page);
        await page.getByTestId('sair').click();
        await naEntrada(page);
        await semMensagem(page, 'depois de repetir');
      });
});

test.describe('C7: copiar ou compartilhar que falha depois de a tela fechar', () => {
  /** Copiar e compartilhar ficam pendentes até `__falhar()`. */
  const pendurar = (page: Page) =>
    page.addInitScript(() => {
      const w = window as unknown as { __falhar: () => void; __pedidos: number };
      const rejeitar: (() => void)[] = [];
      w.__pedidos = 0;
      w.__falhar = () => rejeitar.splice(0).forEach((f) => f());
      const pendente = () =>
        new Promise<void>((_, nao) => {
          w.__pedidos++;
          rejeitar.push(() => nao(new DOMException('simulado pelos testes', 'NotAllowedError')));
        });
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: pendente } });
      // Compartilhar: um erro de verdade, e não AbortError, que é a pessoa fechando o menu.
      Object.defineProperty(navigator, 'share', { configurable: true, value: pendente });
    });
  const falhar = (page: Page) => page.evaluate(() => (window as unknown as { __falhar: () => void }).__falhar());
  const pedidos = (page: Page) => page.evaluate(() => (window as unknown as { __pedidos: number }).__pedidos);

  for (const casca of CASCAS)
    for (const [alvo, abrir, botoes, fechar] of [
      [
        'código',
        async (page: Page) => {
          await abrirConta(page);
          await page.getByTestId('gerar-codigo').click();
          await expect(page.getByTestId('codigo')).toBeVisible();
        },
        ['copiar-codigo', 'compartilhar-codigo'],
        'codigo-guardado',
      ],
      [
        'link de convite',
        async (page: Page) => {
          await irParaGrupo(page);
          await page.getByTestId('convidar').click();
          await expect(page.getByTestId('link-convite')).toBeVisible();
        },
        ['copiar-link', 'compartilhar-link'],
        'fechar-link',
      ],
    ] as const)
      for (const botao of botoes)
        test(`C7: ${nomeDaCasca(casca)}: ${alvo}: ${botao} falha com a tela aberta → mensagem; depois de fechada ou de sair → nenhuma`, async ({
          page,
        }) => {
          await montar(page);
          await pendurar(page);
          await page.goto(casca);
          await pronta(page);
          // Com a tela aberta: a falha tem de aparecer (prova que a simulação chega ao app).
          await abrir(page);
          await page.getByTestId(botao).click();
          await expect.poll(() => pedidos(page)).toBe(1);
          await falhar(page);
          await expect(page.getByTestId('erro')).toBeVisible();
          // Pendente, fecha, e só então falha.
          await page.getByTestId(botao).click();
          await expect.poll(() => pedidos(page)).toBe(2);
          await page.getByTestId(fechar).click();
          await expect(page.getByTestId(botao)).toHaveCount(0);
          await vigiarTela(page);
          await falhar(page);
          await page.waitForTimeout(400);
          expect((await vistos(page)).mensagens.filter((t) => t.startsWith('erro'))).toEqual([]);
          await expect(page.getByTestId('erro')).toHaveCount(0);
          // Pendente, sai da conta, e só então falha.
          await abrir(page);
          await page.getByTestId(botao).click();
          await expect.poll(() => pedidos(page)).toBe(3);
          await page.getByTestId(fechar).click();
          await abrirConta(page);
          await page.getByTestId('sair').click();
          await naEntrada(page);
          await falhar(page);
          await page.waitForTimeout(400);
          await semMensagem(page, 'na entrada');
        });
});

test.describe('C35: código de recuperação na tela', () => {
  const abrirCodigo = async (page: Page, casca: string) => {
    await montar(page);
    await page.goto(casca);
    await pronta(page);
    await abrirConta(page);
    await gerarNaFolha(page);
    await expect(page.getByTestId('codigo')).toHaveText(CODIGO);
  };
  const confirmacao = (page: Page) => page.getByRole('alertdialog');
  const SAIDAS: [string, (page: Page) => Promise<unknown>][] = [
    ['Esc', (page) => page.keyboard.press('Escape')],
    ['voltar', (page) => page.goBack()],
    ['tocar fora', (page) => page.mouse.click(4, 4)],
    ['X', (page) => page.getByTestId('fechar-folha').click()],
  ];

  for (const casca of CASCAS)
    for (const [nome, sair] of SAIDAS)
      test(`C35: ${nomeDaCasca(casca)}: ${nome} pede confirmação, que diz que o código some; cancelar mantém o código; confirmar fecha`, async ({
        page,
      }) => {
        await abrirCodigo(page, casca);
        const endereco = page.url();
        // Duas vezes: cancelar não pode gastar a proteção.
        for (let i = 0; i < 2; i++) {
          await sair(page);
          await expect(confirmacao(page)).toBeVisible();
          await expect(confirmacao(page)).toContainText(/código some/i);
          await expect(page.getByTestId('cancelar')).toBeFocused();
          await page.getByTestId('cancelar').click();
          await expect(confirmacao(page)).toHaveCount(0);
          await expect(page.getByTestId('codigo')).toHaveText(CODIGO);
          await descoberto(page.getByTestId('codigo'), 'código');
          expect(page.url()).toBe(endereco);
        }
        await sair(page);
        await page.getByTestId('confirmar').click();
        await expect(page.locator('dialog[open]')).toHaveCount(0);
        await expect(page.getByTestId('codigo')).toHaveCount(0);
        expect(page.url()).toBe(endereco);
        await expect(page.locator('body')).not.toContainText(CODIGO);
        await pronta(page);
      });

  for (const casca of CASCAS)
    test(`C35: ${nomeDaCasca(casca)}: "Já guardei" fecha direto; voltar e avançar não trazem o código de volta`, async ({
      page,
    }) => {
      await abrirCodigo(page, casca);
      await page.getByTestId('codigo-guardado').click();
      await expect(confirmacao(page)).toHaveCount(0);
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await expect(page.getByTestId('codigo')).toHaveCount(0);
      await pronta(page);
      await page.goForward().catch(() => undefined);
      await page.waitForTimeout(300);
      await expect(page.getByTestId('codigo')).toHaveCount(0);
      await expect(page.locator('body')).not.toContainText(CODIGO);
    });

  test('C35: voltar com a confirmação aberta, Esc na confirmação e voltar repetido não perdem o código', async ({
    page,
  }) => {
    await abrirCodigo(page, '/viagens/praia');
    await page.goBack();
    await expect(confirmacao(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(confirmacao(page)).toHaveCount(0);
    await expect(page.getByTestId('codigo')).toHaveText(CODIGO);
    for (let i = 0; i < 4; i++) {
      await page.goBack();
      await page.waitForTimeout(150);
      await expect(page.getByTestId('codigo'), `voltar ${i + 1}`).toHaveText(CODIGO);
    }
    expect(new URL(page.url()).pathname).toBe('/viagens/praia');
  });

  test('C35: com o código na tela, a folha mostra só o código (esclarecimento 6)', async ({ page }) => {
    await abrirCodigo(page, '/viagens/praia');
    for (const id of ['sair', 'gerar-codigo', 'editar-meu-nome']) await expect(page.getByTestId(id), id).toHaveCount(0);
  });

  for (const [rotulo, falhas] of [
    ['500', [{ status: 500, json: { erro: 'interno' } }]],
    ['sem rede', [null]],
    ['409 outra conta', [{ status: 409, json: { erro: 'outra_conta' } }]],
  ] as [string, Resp[]][])
    test(`C35/C37: gerar falha (${rotulo}) → mensagem descoberta na folha, sem código; fechar não pede confirmação`, async ({
      page,
    }) => {
      const { r } = await montar(page);
      r.falhas = falhas;
      await page.goto('/viagens/praia');
      await abrirConta(page);
      await page.getByTestId('gerar-codigo').click();
      await descoberto(page.getByTestId('erro'), 'erro ao gerar');
      await expect(page.getByTestId('codigo')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog[open]')).toHaveCount(0);
    });

  test('C35: gerar demora e a pessoa tenta fechar ou toca duas vezes → um pedido só, e o código que chega não se perde calado', async ({
    page,
  }) => {
    const { m, r } = await montar(page);
    let soltar!: () => void;
    const solto = new Promise<void>((ok) => (soltar = ok));
    await page.route('**/api/recuperacao/codigo', async (rota) => {
      await solto;
      return rota.fallback();
    });
    await page.goto('/viagens/praia');
    await abrirConta(page);
    await page.getByTestId('gerar-codigo').click();
    await page
      .getByTestId('gerar-codigo')
      .click({ force: true, timeout: 1500 })
      .catch(() => undefined);
    await page.keyboard.press('Escape');
    soltar();
    await expect.poll(() => r.geracoes).toBe(1);
    await page.waitForTimeout(400);
    expect(m.contarEnviados(GERAR)).toBe(1);
    // Interface: enquanto uma ação está em curso, o diálogo não fecha. O código aparece.
    await expect(page.getByTestId('codigo')).toHaveText(CODIGO);
  });

  // I01 (P175): "Gerar código" falhou, e a sessão ainda está sendo relida.
  const FALHAS = {
    '500': { status: 500, json: { erro: 'interno' } },
    '409': { status: 409, json: { erro: 'outra_conta' } },
    'sem rede': SEM_REDE,
  } satisfies Record<string, Resp>;
  /** Gera o código com falha e para na mensagem, com GET /api/me preso; `soltar` deixa a releitura terminar. */
  const falharAoGerar = async (page: Page, falha: keyof typeof FALHAS, onde: 'viagem' | 'lista' = 'viagem') => {
    const { m, r, bia } = await montar(page);
    if (onde === 'lista') await abrirLista(page, m);
    else {
      await page.goto('/viagens/praia');
      await pronta(page);
    }
    await abrirConta(page);
    const releituras = m.contar(/^GET \/api\/me$/);
    const soltar = m.segurar(/^GET \/api\/me$/);
    r.falhas = [FALHAS[falha]];
    await page.getByTestId('gerar-codigo').click();
    await descoberto(page.getByTestId('erro'), 'erro ao gerar');
    // Prova que a releitura está mesmo presa. Sem rede, o app não relê (esclarecimento 1).
    if (falha !== 'sem rede') await expect.poll(() => m.contar(/^GET \/api\/me$/)).toBe(releituras + 1);
    return { m, bia, soltar };
  };

  for (const [falha, indice] of [
    ['500', 0],
    ['500', 1],
    ['500', 2],
    ['500', 3],
    ['409', 0],
    ['sem rede', 0],
  ] as const) {
    const [como, sair] = SAIDAS[indice]!;
    test(`I01 C22: gerar falha (${falha}) e a sessão ainda está sendo relida: ${como} fecha a folha, sem confirmação`, async ({
      page,
    }) => {
      const { soltar } = await falharAoGerar(page, falha);
      const endereco = page.url();
      await sair(page);
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      expect(page.url()).toBe(endereco);
      soltar();
      await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
      await pronta(page);
    });
  }

  for (const quem of ['outra conta', 'nenhuma conta'] as const)
    test(`I01, esclarecimento 3: a folha já foi fechada e a releitura traz ${quem} → a mensagem da falha reaparece`, async ({
      page,
    }) => {
      // Na lista: numa viagem da Ana, a mensagem de viagem indisponível para a Bia entra logo depois, no lugar desta.
      const { m, bia, soltar } = await falharAoGerar(page, '500', 'lista');
      const mensagem = await page.getByTestId('erro').innerText();
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      m.entrarComo(quem === 'outra conta' ? bia : null);
      soltar();
      await expect(page.getByTestId('status')).toHaveText(quem === 'outra conta' ? 'Conectado como Bia' : 'Sem sessão');
      await expect(page.getByTestId('erro')).toHaveText(mensagem);
      await descoberto(page.getByTestId('erro'), 'mensagem da falha');
      await expect(page.locator('body')).not.toContainText('Praia Secreta');
    });

  test('I01 C24: a releitura da sessão nunca responde → em até 10 s os botões voltam, com a mensagem na tela', async ({
    page,
  }) => {
    await falharAoGerar(page, '500');
    const mensagem = await page.getByTestId('erro').innerText();
    const botoes = ['sair', 'gerar-codigo'];
    for (const id of botoes) await expect(page.getByTestId(id), `${id}: travado durante a releitura`).toBeDisabled();
    // Os 10 s contam do início da releitura; a folga é do esclarecimento 4.
    await expect(page.getByTestId('sair')).toBeEnabled({ timeout: 12_000 });
    for (const id of botoes) await expect(page.getByTestId(id), id).toBeEnabled();
    await expect(page.getByTestId('erro')).toHaveText(mensagem);
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
    await pronta(page);
    // E funcionam: gerar de novo dá certo.
    await page.getByTestId('gerar-codigo').click();
    await expect(page.getByTestId('codigo')).toHaveText(CODIGO);
  });

  test('I01: durante o próprio pedido de gerar, Esc, voltar, tocar fora e X não fecham a folha', async ({ page }) => {
    const { m, r } = await montar(page);
    r.falhas = [FALHAS['500']];
    let pedidos = 0;
    let soltar!: () => void;
    const solto = new Promise<void>((ok) => (soltar = ok));
    await page.route('**/api/recuperacao/codigo', async (rota) => {
      pedidos++;
      await solto;
      return rota.fallback();
    });
    await page.goto('/viagens/praia');
    await pronta(page);
    await abrirConta(page);
    await page.getByTestId('gerar-codigo').click();
    await expect.poll(() => pedidos).toBe(1);
    for (const [como, sair] of SAIDAS) {
      // O X pode estar desligado: o toque da pessoa chega nele do mesmo jeito.
      if (como === 'X') await page.getByTestId('fechar-folha').click({ force: true });
      else await sair(page);
      await expect(page.getByTestId('folha'), como).toBeVisible();
    }
    // Se algum deles tivesse fechado a folha com atraso, a mensagem não apareceria dentro dela.
    soltar();
    await expect(page.getByTestId('folha').getByTestId('erro')).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/viagens/praia');
    expect(await m.contarEnviadosDepois(GERAR)).toBe(1);
  });
});

test.describe('C39: Sair em /viagens/X e entrar com outra conta', () => {
  for (const casca of CASCAS)
    test(`C39: ${nomeDaCasca(casca)}: a outra conta não vê o endereço, o nome nem mensagem da viagem; nem voltando`, async ({
      page,
    }) => {
      const { m } = await montar(page);
      // A Ana andou pelo app: há entradas dela no histórico.
      await page.goto(casca.startsWith('/admin') ? '/admin' : '/');
      await page.goto(casca);
      await pronta(page);
      if (casca.startsWith('/admin')) {
        await irParaGrupo(page);
        await abrirEdicao(page);
        await fecharCamada(page);
      }
      await abrirConta(page);
      await page.getByTestId('sair').click();
      await naEntrada(page);
      const raiz = casca.startsWith('/admin') ? '/admin' : '/';
      await expect.poll(() => new URL(page.url()).pathname).toBe(raiz);
      await vigiarTela(page);
      await page.getByTestId('entrar').click();
      await expect(page.getByTestId('status')).toHaveText('Conectado como Bia');
      await page.waitForTimeout(500);
      expect(page.url()).not.toContain('praia');
      await expect(page.locator('body')).not.toContainText('Praia Secreta');
      expect(await page.title()).not.toContain('Praia');
      const { mensagens, caminhos } = await vistos(page);
      expect(mensagens).toEqual([]);
      expect(caminhos.join()).not.toContain('praia');
      const lidas = m.contarEnviados(/^GET \/api\/viagens\/praia/);
      // Voltar, dentro do mesmo documento, não leva a Bia ao endereço da Ana.
      for (let i = 0; i < 2; i++) {
        await page.evaluate(() => history.back());
        await page.waitForTimeout(500);
        if (!page.url().startsWith('http')) break;
        expect.soft(page.url(), `voltar ${i + 1}: endereço`).not.toContain('praia');
        await expect.soft(page.getByTestId('erro'), `voltar ${i + 1}: mensagem`).toHaveCount(0);
        await expect(page.locator('body')).not.toContainText('Praia Secreta');
      }
      expect.soft(m.contarEnviados(/^GET \/api\/viagens\/praia/), 'pediu a viagem da Ana').toBe(lidas);
    });

  test('C39: sair mantém o ?convite= (esclarecimento 7), e a outra conta vê o convite, sem mensagem da viagem anterior', async ({
    page,
  }) => {
    const s = await cenaConvite(page);
    s.cs.quemEntra = s.m.pessoa('Bia Souza');
    const minha = s.m.viagens.find((v) => v.criadorId === s.ana.id)!;
    await page.goto(`/viagens/${minha.id}`);
    await expect(page.getByTestId('titulo-viagem')).toBeVisible();
    await page.goto(caminhoDo(s.c));
    await expect(page.getByTestId('convite-viagem')).toBeVisible();
    await abrirConta(page);
    await page.getByTestId('sair').click();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    expect(new URL(page.url()).searchParams.get('convite')).toBe(s.c.token);
    await semMensagem(page, 'na entrada');
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Bia Souza');
    await expect(page.getByTestId('convite-viagem')).toContainText(s.v.nome);
    await semMensagem(page, 'com a outra conta');
    await expect(page.locator('body')).not.toContainText(minha.nome);
  });
});
