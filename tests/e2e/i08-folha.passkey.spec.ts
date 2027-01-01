import type { Page } from '@playwright/test';
import { visor, visorAberto } from './f16-anexos-apoio';
import { gerarNaFolha } from './f16-apoio';
import { abrirConta, abrirMembro, esperarParada } from './f16-navegar';
import { expect, test } from './helpers';
import {
  abrirReserva,
  altura,
  cor,
  Dedo,
  detalhe,
  estado,
  folha,
  FOLHAS,
  gravar,
  meio,
  montar,
  naAlca,
  sumiu,
  topo,
  ultima,
  voltou,
} from './i08-apoio';

// I08: a folha do iPhone acompanha o dedo e fecha ao ser arrastada. Toque real, que só o Chromium do Playwright gera (CDP);
// por isso o arquivo é .passkey, o sufixo dos que rodam no Chromium. A regra dos números: tests/unit/i08-arrasto.test.ts.
// O WebKit, a saída com animação e a alça: i08-folha.spec.ts. O que depende da largura: i08-folha-largura.spec.ts.

test.use({ serviceWorkers: 'block', viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

const LIMIAR = 8;

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C1: acompanha o dedo', () => {
  test('C1: da alça, do título e do conteúdo, a folha desce 1:1 com o dedo, depois de uns 8 px', async ({ page }) => {
    await montar(page);
    const alvo = await abrirReserva(page, 'r8');
    const t = await topo(alvo);
    const d = await Dedo.em(page);
    for (const [onde, [x, y]] of [
      ['alça', await naAlca(alvo)],
      ['título', await meio(alvo.locator('h2'))],
      ['conteúdo', await meio(alvo.locator('h3').first())],
    ] as const) {
      await d.desce(x, y);
      await d.anda(0, 5, 1);
      expect(await topo(alvo), `${onde}: 5 px ainda não movem`).toBe(t);
      await d.anda(0, 55);
      const a = await topo(alvo);
      expect(a - t, `${onde}: 60 px do dedo, menos o limiar`).toBeGreaterThanOrEqual(60 - LIMIAR - 2);
      expect(a - t, `${onde}: não passa do dedo`).toBeLessThanOrEqual(60);
      await d.anda(0, 70);
      expect((await topo(alvo)) - a, `${onde}: mais 70 px`).toBeCloseTo(70, 0);
      await d.anda(0, -40);
      expect((await topo(alvo)) - a, `${onde}: volta com o dedo`).toBeCloseTo(30, 0);
      await d.paraESobe();
      await voltou(alvo, t, onde);
    }
  });

  test('C1: movimento mais horizontal que vertical não move a folha', async ({ page }) => {
    await montar(page);
    const alvo = await abrirReserva(page, 'r8');
    const t = await topo(alvo);
    const d = await Dedo.em(page);
    for (const [x, y] of [await naAlca(alvo), await meio(alvo.locator('h2')), await meio(alvo.locator('h3').first())]) {
      await d.desce(x, y);
      await d.anda(90, 40);
      expect(await topo(alvo)).toBe(t);
      await d.paraESobe();
      await voltou(alvo, t);
    }
  });

  test('C1: o escurecido do fundo clareia na proporção do arrasto', async ({ page }) => {
    await montar(page);
    // O alto da tela, no meio: fora da folha, sobre o fundo escurecido.
    const luz = async () =>
      (await cor(page, { x: 0, y: 60, width: 393, height: 100 })).media.reduce((a, b) => a + b, 0) / 3;
    const alvo = await abrirReserva(page, 'r8');
    const [escuro, h, t] = [await luz(), await altura(alvo), await topo(alvo)];
    const d = await Dedo.em(page);
    await d.desce(...(await naAlca(alvo)));
    const medidas: [number, number][] = [];
    for (const dy of [h * 0.25, h * 0.25, h * 0.25]) {
      await d.anda(0, dy);
      medidas.push([((await topo(alvo)) - t) / h, await luz()]);
    }
    await d.anda(0, -h * 0.75);
    await d.paraESobe();
    await voltou(alvo, t);
    expect(Math.abs((await luz()) - escuro), 'volta a escurecer').toBeLessThan(2);
    await page.getByTestId('fechar-detalhe').click();
    await sumiu(page);
    const claro = await luz();
    expect(claro - escuro, 'há escurecido para medir').toBeGreaterThan(40);
    for (const [fracao, l] of medidas)
      expect(
        Math.abs((l - escuro) / (claro - escuro) - fracao),
        `com ${Math.round(fracao * 100)}% do caminho, clareou ${Math.round(((l - escuro) / (claro - escuro)) * 100)}%`,
      ).toBeLessThan(0.1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C2: fecha', () => {
  for (const f of FOLHAS)
    test(`C2: ${f.nome}: soltar depois de 40% da altura fecha, a partir de onde está, como o X: endereço, histórico e foco`, async ({
      page,
    }) => {
      await montar(page);
      await f.abrir(page);
      await page.getByTestId(f.x).click();
      await sumiu(page);
      const peloX = await estado(page);
      expect(peloX.foco).toBe(f.foco);

      const alvo = await f.abrir(page);
      const [t, h] = [await topo(alvo), await altura(alvo)];
      const d = await Dedo.em(page);
      await d.desce(...(await naAlca(alvo)));
      await d.anda(0, h * 0.4 + 20);
      const solta = await topo(alvo);
      expect(solta).toBeGreaterThan(t + h * 0.4);
      const gravado = await gravar(page);
      await d.paraESobe();
      await sumiu(page);
      const g = await gravado();
      const { topos } = g;
      const { percurso, viveu, duracao } = ultima(g);
      expect(Math.min(...topos, ...percurso), 'não volta para cima ao soltar').toBeGreaterThanOrEqual(solta - 1);
      expect(Math.max(...percurso), 'desce').toBeGreaterThan(solta + 20);
      expect(viveu, 'só some no fim da animação').toBeGreaterThanOrEqual(duracao);
      expect(topos, 'só desce').toEqual([...topos].sort((a, b) => a - b));
      await expect.poll(() => estado(page)).toEqual(peloX);
    });

  test('C2: um deslize rápido e curto fecha, da alça e do conteúdo', async ({ page }) => {
    await montar(page);
    for (const onde of ['alça', 'conteúdo'] as const) {
      const alvo = await abrirReserva(page, 'r8');
      expect(await altura(alvo), 'curto: bem menos de 40%').toBeGreaterThan(300);
      const d = await Dedo.em(page);
      await d.desce(...(onde === 'alça' ? await naAlca(alvo) : await meio(alvo.locator('h3').first())));
      await d.anda(0, 70, 2, true);
      await d.sobe();
      await sumiu(page);
      await expect(page, onde).toHaveURL(/\/viagens\/praia\/reservas$/);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C3: volta', () => {
  test('C3: soltar antes dos 40%, parado, devolve a folha, com animação', async ({ page }) => {
    await montar(page);
    const alvo = await abrirReserva(page, 'r8');
    const [t, h] = [await topo(alvo), await altura(alvo)];
    const d = await Dedo.em(page);
    await d.desce(...(await naAlca(alvo)));
    await d.anda(0, h * 0.35);
    const solta = await topo(alvo);
    const gravado = await gravar(page);
    await d.paraESobe();
    await voltou(alvo, t);
    const { percurso, viveu, duracao } = ultima(await gravado());
    expect(percurso.filter((y) => y > t + 2 && y < solta - 2).length, 'momentos no caminho').toBeGreaterThan(1);
    expect(viveu, 'a animação vai até o fim').toBeGreaterThanOrEqual(duracao);
    await expect(page).toHaveURL(/\?reserva=r8$/);
  });

  test('C3: soltar já movendo para cima devolve, mesmo depois dos 40%', async ({ page }) => {
    await montar(page);
    const alvo = await abrirReserva(page, 'r8');
    const [t, h] = [await topo(alvo), await altura(alvo)];
    const d = await Dedo.em(page);
    await d.desce(...(await naAlca(alvo)));
    await d.anda(0, h * 0.6);
    await d.anda(0, -40, 4, true);
    expect(await topo(alvo), 'ainda depois dos 40%').toBeGreaterThan(t + h * 0.4);
    await d.sobe();
    await voltou(alvo, t);
  });

  test('C3: gesto interrompido pelo sistema (touchcancel) devolve, mesmo depois dos 40%', async ({ page }) => {
    await montar(page);
    const alvo = await abrirReserva(page, 'r8');
    const [t, h] = [await topo(alvo), await altura(alvo)];
    const d = await Dedo.em(page);
    await d.desce(...(await naAlca(alvo)));
    await d.anda(0, h * 0.6);
    await d.evento('touchCancel', []);
    await voltou(alvo, t);
  });

  test('C3: um segundo dedo não move a folha nem a fecha', async ({ page }) => {
    await montar(page);
    const alvo = await abrirReserva(page, 'r8');
    const t = await topo(alvo);
    const d = await Dedo.em(page);
    const [x, y] = await naAlca(alvo);
    await d.desce(x, y);
    await d.anda(0, 60);
    const a = await topo(alvo);
    const um = { x, y: y + 60, id: 1 };
    await d.evento('touchStart', [um, { x: 100, y: 500, id: 2 }]);
    for (let i = 1; i <= 10; i++) await d.evento('touchMove', [um, { x: 100, y: 500 + i * 30, id: 2 }]);
    expect(await topo(alvo), 'com o segundo dedo descendo').toBeLessThanOrEqual(a);
    await d.paraESobe();
    await voltou(alvo, t);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test('C4: conteúdo rolado só rola no toque inteiro; no topo, para baixo move a folha e para cima rola', async ({
  page,
}) => {
  await montar(page);
  const alvo = await abrirReserva(page, 'r9');
  const t = await topo(alvo);
  const d = await Dedo.em(page);
  /** Quanto rolou a parte da folha que rola. */
  const rolado = () => alvo.evaluate((e) => Math.max(...[...e.querySelectorAll('*')].map((x) => x.scrollTop)));

  // No topo, para cima: rola o conteúdo, e a folha fica.
  await d.desce(196, 600);
  await d.anda(0, -250);
  expect(await topo(alvo), 'para cima, no topo').toBe(t);
  await d.paraESobe();
  await expect.poll(rolado).toBeGreaterThan(150);

  // Rolado, para baixo: só rola, mesmo depois de chegar ao topo, no mesmo toque.
  const antes = await rolado();
  await d.desce(196, 300);
  await d.anda(0, 100);
  expect(await topo(alvo), 'rolado, para baixo').toBe(t);
  expect(await rolado()).toBeLessThan(antes);
  await d.anda(0, 400);
  expect(await topo(alvo), 'o mesmo toque, já no topo').toBe(t);
  await d.paraESobe();
  await expect.poll(rolado).toBe(0);
  await voltou(alvo, t);

  // Toque novo, no topo: move a folha.
  await d.desce(196, 300);
  await d.anda(0, 100);
  expect(await topo(alvo), 'toque novo, no topo').toBeGreaterThan(t + 80);
  expect(await rolado()).toBe(0);
  await d.paraESobe();
  await voltou(alvo, t);
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C5: fundo parado', () => {
  // No app quem rola é uma área interna, e no Chromium a rolagem não passa da folha para ela. Para o defeito aparecer, o
  // documento ganha rolagem com a folha aberta (spec, Testes). Na main de antes da I08, ficam vermelhos a alça, o título e o
  // fundo escurecido. Sobre o conteúdo o Chromium não mostra o defeito: ali o teste só guarda contra regressão.
  const darRolagem = async (page: Page) => {
    await page.evaluate(() => {
      for (const e of [document.documentElement, document.body]) e.style.minHeight = '3000px';
      scrollTo(0, 500);
    });
    expect(await page.evaluate(() => scrollY), 'o documento rola').toBe(500);
    await esperarParada(page);
  };
  /** A rolagem do documento e de tudo o que está atrás da camada. */
  const fundo = (page: Page) =>
    page.evaluate(() => [
      scrollY,
      ...[...document.querySelectorAll('body *')]
        .filter((e) => !e.closest('dialog') && e.scrollTop > 0)
        .map((e) => e.scrollTop),
    ]);
  const DIRECOES = [
    [0, 60],
    [0, -200],
    [40, 60],
    [-60, -150],
    [90, 5],
  ] as const;
  /** Arrasta em todas as direções a partir do ponto; a tela de trás não rola em nenhum momento, e a camada continua aberta. */
  const naoRola = async (page: Page, ponto: () => Promise<[number, number]>, onde: string) => {
    const antes = await fundo(page);
    const d = await Dedo.em(page);
    for (const [dx, dy] of DIRECOES) {
      await d.desce(...(await ponto()));
      await d.anda(dx, dy);
      expect(await fundo(page), `${onde}, ${dx},${dy}: com o dedo na tela`).toEqual(antes);
      await d.paraESobe();
      // Dá tempo a uma rolagem que continue depois de soltar.
      await page.waitForTimeout(150);
      await esperarParada(page);
      expect(await fundo(page), `${onde}, ${dx},${dy}: depois de soltar`).toEqual(antes);
      await expect(page.locator('dialog[open]'), `${onde}, ${dx},${dy}: continua aberta`).toHaveCount(1);
    }
  };

  for (const f of FOLHAS)
    for (const onde of ['alça', 'título', 'fundo escurecido'] as const)
      test(`C5: ${f.nome}: arrastar sobre ${onde} não rola a tela de trás`, async ({ page }) => {
        await montar(page);
        const alvo = await f.abrir(page);
        await darRolagem(page);
        const t = await topo(alvo);
        const ponto = {
          alça: () => naAlca(alvo),
          título: () => meio(alvo.locator('h2')),
          'fundo escurecido': () => Promise.resolve<[number, number]>([150, t - 20]),
        }[onde];
        await naoRola(page, ponto, onde);
        await voltou(alvo, t);
      });

  test('C5: "Suas viagens": arrastar sobre o pé não rola a tela de trás', async ({ page }) => {
    await montar(page);
    const alvo = await FOLHAS[1].abrir(page);
    await darRolagem(page);
    await naoRola(page, () => meio(alvo.getByTestId('ver-todas')), 'pé');
    await expect(page).toHaveURL(/\/viagens\/praia\/reservas$/);
  });

  for (const [caso, id, noFim] of [
    ['que cabe inteiro', 'r8', false],
    ['que rola, no topo', 'r9', false],
    ['que rola, no fim', 'r9', true],
  ] as const)
    test(`C5: conteúdo ${caso}: arrastar não rola a tela de trás (só regressão)`, async ({ page }) => {
      await montar(page);
      const alvo = await abrirReserva(page, id);
      await darRolagem(page);
      const ponto = async (): Promise<[number, number]> => {
        // Cada direção parte do mesmo lugar do conteúdo.
        await alvo.evaluate((d, noFim) => {
          for (const e of d.querySelectorAll('*')) e.scrollTop = noFim ? e.scrollHeight : 0;
        }, noFim);
        return [196, 600];
      };
      await naoRola(page, ponto, caso);
    });

  for (const [caso, abrir] of [
    [
      'confirmação',
      async (page: Page) => {
        await abrirMembro(page, 'bia');
        await page.getByTestId('remover-bia').click();
        await expect(page.getByTestId('confirmar')).toBeVisible();
      },
    ],
    ['menu', (page: Page) => abrirMembro(page, 'bia')],
  ] as const)
    test(`C5: ${caso}: arrastar sobre o fundo não rola a tela de trás`, async ({ page }) => {
      await montar(page, '/viagens/praia/grupo');
      await abrir(page);
      await darRolagem(page);
      await naoRola(page, () => Promise.resolve([150, 700]), caso);
    });
});

// ---------------------------------------------------------------------------------------------------------------------
test('C6: para cima, pela alça e pelo título, sobe no máximo 16 px, sem vão no pé da tela, e volta', async ({
  page,
}) => {
  await montar(page);
  const alvo = await abrirReserva(page, 'r8');
  const t = await topo(alvo);
  const d = await Dedo.em(page);
  // Na margem da folha, rente ao pé da tela: só a cor da folha.
  const pe = async () => (await cor(page, { x: 2, y: 812, width: 6, height: 40 })).minimo;
  const antes = await pe();
  for (const [onde, [x, y]] of [
    ['alça', await naAlca(alvo)],
    ['título', await meio(alvo.locator('h2'))],
  ] as const) {
    await d.desce(x, y);
    await d.anda(0, -220);
    const subiu = t - (await topo(alvo));
    expect(subiu, `${onde}: sobe`).toBeGreaterThan(4);
    expect(subiu, `${onde}: teto`).toBeLessThanOrEqual(16);
    // Um risco do fundo escurecido aparecendo entre a folha e o pé da tela escurece ao menos uma linha de pixels.
    const escureceu = Math.max(...(await pe()).map((c, i) => antes[i]! - c));
    expect(escureceu, `${onde}: sem vão no pé (quanto a linha mais escura difere da folha)`).toBeLessThanOrEqual(3);
    await d.sobe();
    await voltou(alvo, t, onde);
  }
});

for (const [nome, abrir, ondes] of [
  // Esclarecimento da spec: conteúdo que cabe inteiro, puxado para cima, tem a mesma resistência.
  [FOLHAS[0].nome, FOLHAS[0].abrir, ['conteúdo']],
  [FOLHAS[1].nome, FOLHAS[1].abrir, ['alça', 'título']],
  [FOLHAS[2].nome, FOLHAS[2].abrir, ['alça', 'título']],
] as const)
  for (const onde of ondes)
    test(`C6: ${nome}: para cima, por ${onde}, sobe no máximo 16 px, sem vão no pé da tela, e volta`, async ({
      page,
    }) => {
      await montar(page);
      const alvo = await abrir(page);
      const t = await topo(alvo);
      const d = await Dedo.em(page);
      const pe = async () => (await cor(page, { x: 2, y: 812, width: 6, height: 40 })).minimo;
      const antes = await pe();
      const ponto = {
        alça: () => naAlca(alvo),
        título: () => meio(alvo.locator('h2')),
        conteúdo: () => meio(alvo.locator('h3').first()),
      }[onde];
      await d.desce(...(await ponto()));
      await d.anda(0, -220);
      const subiu = t - (await topo(alvo));
      expect(subiu, 'sobe').toBeGreaterThan(4);
      expect(subiu, 'teto').toBeLessThanOrEqual(16);
      const escureceu = Math.max(...(await pe()).map((c, i) => antes[i]! - c));
      expect(escureceu, 'sem vão no pé (quanto a linha mais escura difere da folha)').toBeLessThanOrEqual(3);
      await d.sobe();
      await voltou(alvo, t);
    });

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C7: quando não pode fechar', () => {
  test('C7: com uma ação em curso, desce no máximo 48 px e volta; o deslize rápido também não fecha', async ({
    page,
  }) => {
    await montar(page);
    let soltar!: () => void;
    let pedidos = 0;
    const solto = new Promise<void>((ok) => (soltar = ok));
    await page.route('**/api/recuperacao/codigo', async (rota) => {
      pedidos++;
      await solto;
      return rota.fallback();
    });
    await abrirConta(page);
    await page.getByTestId('gerar-codigo').click();
    await expect.poll(() => pedidos).toBe(1);
    await esperarParada(page);
    const alvo = folha(page);
    const t = await topo(alvo);
    const d = await Dedo.em(page);
    await d.desce(...(await naAlca(alvo)));
    await d.anda(0, 350);
    const desceu = (await topo(alvo)) - t;
    expect(desceu, 'responde ao dedo').toBeGreaterThan(8);
    expect(desceu, 'teto').toBeLessThanOrEqual(48);
    await d.paraESobe();
    await voltou(alvo, t, 'devagar');
    await d.desce(...(await naAlca(alvo)));
    await d.anda(0, 200, 2, true);
    await d.sobe();
    await voltou(alvo, t, 'rápido');
    // Se tivesse fechado, o código não apareceria.
    soltar();
    await expect(alvo.getByTestId('codigo')).toBeVisible();
  });

  test('C7: com o código de recuperação na tela, a folha volta e abre a confirmação do X; cancelar mantém o código, confirmar fecha', async ({
    page,
  }) => {
    await montar(page);
    await abrirConta(page);
    await gerarNaFolha(page);
    await esperarParada(page);
    const alvo = folha(page);
    const confirmacao = page.getByRole('alertdialog');
    const texto = async () => {
      await expect(confirmacao).toBeVisible();
      return confirmacao.innerText();
    };
    await page.getByTestId('fechar-folha').click();
    const doX = await texto();
    await page.getByTestId('cancelar').click();
    await expect(confirmacao).toHaveCount(0);

    const t = await topo(alvo);
    const h = await altura(alvo);
    const d = await Dedo.em(page);
    for (const como of ['deslize rápido', 'mais de 40%'] as const) {
      await d.desce(...(await naAlca(alvo)));
      if (como === 'mais de 40%') {
        await d.anda(0, h * 0.4 + 20);
        await d.paraESobe();
      } else {
        await d.anda(0, 70, 2, true);
        await d.sobe();
      }
      expect(await texto(), como).toBe(doX);
      await voltou(alvo, t, como);
      await page.getByTestId('cancelar').click();
      await expect(confirmacao).toHaveCount(0);
      await expect(page.getByTestId('codigo'), como).toBeVisible();
    }
    await d.desce(...(await naAlca(alvo)));
    await d.anda(0, 70, 2, true);
    await d.sobe();
    await page.getByTestId('confirmar').click();
    await sumiu(page);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C8: toques continuam', () => {
  /** Conta os cliques que chegam a cada controle, sem deixar o navegador seguir um link para fora do app. */
  const contarCliques = async (page: Page) => {
    await page.evaluate(() => {
      const w = window as unknown as { __cliques: string[] };
      w.__cliques = [];
      window.addEventListener('click', (e) => {
        const c = (e.target as Element).closest<HTMLElement>('button, a');
        if (!c) return;
        w.__cliques.push(c.dataset.testid ?? c.getAttribute('href') ?? '?');
        if (c.getAttribute('href')?.startsWith('tel:')) e.preventDefault();
      });
    });
    return () => page.evaluate(() => (window as unknown as { __cliques: string[] }).__cliques);
  };

  test('C8: tocar em copiar, telefone, link, anexo e X funciona', async ({ page }) => {
    await montar(page);
    const d = await Dedo.em(page);
    const cliques = await contarCliques(page);
    let alvo = await abrirReserva(page, 'r10');
    await d.toca(alvo.getByTestId('copiar-localizador'));
    await expect.poll(cliques).toContain('copiar-localizador');
    const telefone = alvo.locator('a[href^="tel:"]');
    await d.toca(telefone);
    const href = (await telefone.getAttribute('href'))!;
    const id = await telefone.getAttribute('data-testid');
    await expect.poll(cliques).toContain(id ?? href);
    await d.toca(alvo.getByTestId('fechar-detalhe'));
    await sumiu(page);

    alvo = await abrirReserva(page, 'r8');
    await d.toca(alvo.getByRole('button', { name: 'Abrir mapa.png' }));
    await expect(visor(page)).toBeVisible();
    await page.getByTestId('fechar-visor').click();
    await expect(visor(page)).toHaveCount(0);
    await d.toca(alvo.getByTestId('fechar-detalhe'));
    await sumiu(page);

    alvo = await FOLHAS[1].abrir(page);
    await d.toca(alvo.getByTestId('viagem-serra'));
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Serra');
  });

  test('C8: arrasto que começa num botão ou link não o aciona, nem voltando ao ponto de partida', async ({ page }) => {
    await montar(page);
    const d = await Dedo.em(page);
    const cliques = await contarCliques(page);
    const arrastar = async (alvo: ReturnType<typeof folha>, ids: string[]) => {
      const t = await topo(alvo);
      for (const id of ids)
        for (const volta of [false, true]) {
          await d.desce(...(await meio(alvo.getByTestId(id))));
          await d.anda(0, 60);
          expect(await topo(alvo), `${id}: a folha acompanha`).toBeGreaterThan(t + 40);
          if (volta) await d.anda(0, -60);
          await d.paraESobe();
          await voltou(alvo, t, id);
        }
    };
    await arrastar(await abrirReserva(page, 'r8'), ['fechar-detalhe', 'copiar-localizador']);
    await d.toca(detalhe(page).getByTestId('fechar-detalhe'));
    await sumiu(page);
    const antes = await cliques();
    expect(
      antes.filter((c) => c !== 'abrir-reserva-r8'),
      'só o toque de verdade no X',
    ).toEqual(['fechar-detalhe']);
    await arrastar(await FOLHAS[1].abrir(page), ['viagem-serra', 'ver-todas']);
    expect((await cliques()).slice(antes.length)).toEqual(['trocar-viagem']);
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
  });

  test('C8: o campo de texto aceita toque, digitação e seleção; com texto selecionado, arrastar o conteúdo não move a folha', async ({
    page,
  }) => {
    await montar(page);
    const d = await Dedo.em(page);
    await abrirConta(page);
    await page.getByTestId('editar-meu-nome').click();
    const campo = page.getByTestId('campo-meu-nome');
    await campo.fill('Ana Lima');
    await campo.evaluate((e) => e.blur());
    await esperarParada(page);
    await d.toca(campo);
    await expect(campo).toBeFocused();
    await page.keyboard.press('End');
    await page.keyboard.type('s');
    await expect(campo).toHaveValue('Ana Limas');
    await page.keyboard.press('ControlOrMeta+A');
    expect(await campo.evaluate((e: HTMLInputElement) => [e.selectionStart, e.selectionEnd])).toEqual([0, 9]);
    await page.getByTestId('fechar-folha').click();
    await sumiu(page);

    const alvo = await abrirReserva(page, 'r8');
    const t = await topo(alvo);
    const titulo = alvo.locator('h3').first();
    await titulo.evaluate((e) => getSelection()!.selectAllChildren(e));
    await d.desce(...(await meio(titulo)));
    await d.anda(0, 80);
    expect(await topo(alvo), 'esclarecimento: texto selecionado').toBe(t);
    await d.paraESobe();
    await voltou(alvo, t);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test('C10: com "Reduzir movimento", a folha acompanha o dedo, mas volta e fecha sem animação', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await montar(page);
  const alvo = await abrirReserva(page, 'r8');
  const [t, h] = [await topo(alvo), await altura(alvo)];
  const d = await Dedo.em(page);
  await d.desce(...(await naAlca(alvo)));
  await d.anda(0, 100);
  const solta = await topo(alvo);
  expect(solta).toBeGreaterThan(t + 80);
  let gravado = await gravar(page);
  await d.paraESobe();
  await voltou(alvo, t);
  let g = await gravado();
  expect(
    g.topos.filter((y) => y > t + 1 && y < solta - 1),
    'volta: nenhum quadro no caminho',
  ).toEqual([]);
  expect(g.duracoes, 'volta').toEqual([]);

  await d.desce(...(await naAlca(alvo)));
  await d.anda(0, h * 0.5);
  const embaixo = await topo(alvo);
  gravado = await gravar(page);
  await d.paraESobe();
  await sumiu(page);
  g = await gravado();
  expect(
    g.topos.filter((y) => Math.abs(y - embaixo) > 1),
    'fecha: some de onde está',
  ).toEqual([]);
  expect(g.duracoes, 'fecha').toEqual([]);
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C12: nada mais muda', () => {
  for (const nome of ['bilhete.pdf', 'mapa.png'])
    test(`C12: visor com ${nome}: ampliar com dois dedos e andar pela imagem ampliada continuam, sem mover a folha de baixo`, async ({
      page,
    }) => {
      await montar(page);
      const alvo = await abrirReserva(page, 'r8');
      await alvo.getByRole('button', { name: `Abrir ${nome}` }).click();
      await visorAberto(page, nome);
      await esperarParada(page);
      const t = await topo(alvo);
      const d = await Dedo.em(page);
      if (nome === 'bilhete.pdf') {
        await expect(page.getByTestId('pagina-pdf-1')).toBeVisible();
        const y = async () => (await page.getByTestId('pagina-pdf-1').boundingBox())!.y;
        const antes = await y();
        await d.desce(196, 600);
        await d.anda(0, -200);
        await d.paraESobe();
        await expect.poll(y, 'rola as páginas').toBeLessThan(antes - 100);
      }
      // Puxão para baixo, do alto e do meio do visor: não move nem fecha nada embaixo.
      for (const y of [20, 400]) {
        await d.desce(150, y);
        await d.anda(0, 400);
        await d.paraESobe();
        expect(await topo(alvo), `a folha de baixo, puxão em ${y}`).toBe(t);
      }
      await expect(visor(page)).toBeVisible();
      await expect(alvo).toBeVisible();

      const vista = () => page.evaluate(() => ({ escala: visualViewport!.scale, x: visualViewport!.offsetLeft }));
      const dois = (k: number) => [
        { x: 196 - k, y: 400, id: 1 },
        { x: 196 + k, y: 400, id: 2 },
      ];
      await d.evento('touchStart', dois(30));
      for (let k = 35; k <= 90; k += 5) await d.evento('touchMove', dois(k));
      await d.sobe();
      await expect.poll(async () => (await vista()).escala, 'amplia').toBeGreaterThan(1.5);
      const x = (await vista()).x;
      await d.desce(250, 400);
      await d.anda(-150, 0);
      await d.paraESobe();
      await expect.poll(async () => (await vista()).x, 'anda pelo ampliado').toBeGreaterThan(x + 30);
      await expect(visor(page)).toBeVisible();
    });

  test('C12: confirmação e menu não se arrastam', async ({ page }) => {
    await montar(page, '/viagens/praia/grupo');
    const d = await Dedo.em(page);
    const camada = page.locator('dialog[open]');
    const puxar = async (onde: string) => {
      await esperarParada(page);
      const t = await topo(camada);
      const b = (await camada.boundingBox())!;
      await d.desce(b.x + 30, b.y + 20);
      await d.anda(0, 200);
      expect(await topo(camada), onde).toBe(t);
      await d.sobe();
      await voltou(camada, t, onde);
    };
    await abrirMembro(page, 'bia');
    await puxar('menu');
    await page.getByTestId('remover-bia').click();
    await expect(page.getByTestId('confirmar')).toBeVisible();
    await puxar('confirmação');
  });
});
