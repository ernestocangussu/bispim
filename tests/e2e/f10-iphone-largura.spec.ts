import type { Page } from '@playwright/test';
import { abrirIphone, abrirLugares, barra, cartao, ENDERECO, IPHONE_LUGARES, J, type MundoF10 } from './f10-apoio';
import { conferirDentroDaTela, TOCAVEIS, type ViagemSim } from './f14-tela-apoio';
import { alcancavel, rolagem } from './f16-apoio';
import { contrastesForaDaBarra } from './f16-contraste';
import { esperarLeitura, esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F10, C17 (cinco abas desde a F05): as abas do iPhone com 393 px (iphone-pro) e 440 px (iphone-pro-max), com a letra em 100% e em 125%:
// nada cortado nem sobreposto, 44 px ou mais, e a barra não cobre o último lugar (C41 da F16).
// PR 3b: os botões de ir ao /admin e voltar, até 599 px (C44) e nas mesmas larguras, letras e temas (C45). API simulada.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'a barra de abas é medida nas larguras do iPhone');
});

const ABAS = ['roteiro', 'reservas', 'lugares', 'gastos', 'grupo'] as const;

for (const letra of [100, 125])
  test(`C17: letra em ${letra}%: as cinco abas inteiras, sem sobrepor, com 44 px ou mais, seja qual for a aberta`, async ({
    page,
  }, info) => {
    const { width, height } = page.viewportSize()!;
    expect(width, 'largura do perfil').toBe(info.project.name === 'iphone-pro' ? 393 : 440);
    await abrirIphone(page, {
      caminho: IPHONE_LUGARES,
      mais: (m, v) => {
        for (let i = 0; i < 15; i++)
          m.lugar(v, m.pessoas.get('ana')!, {
            id: `l${i}`,
            nome: `Lugar ${i}`,
            mapsLink: barra(`0xd${i}:0x2`),
            dias: [J(23)],
          });
      },
    });
    await page.evaluate((f) => {
      const raiz = document.documentElement;
      const px = parseFloat(getComputedStyle(raiz).fontSize) * f;
      raiz.style.setProperty('font-size', `${px}px`, 'important');
    }, letra / 100);
    for (const aberta of ABAS) {
      await page.getByTestId(`aba-${aberta}`).click();
      await expect(page.getByTestId(`aba-${aberta}`)).toHaveAttribute('aria-current', 'page');
      await esperarLeitura(page);
      await esperarParada(page);
      const medidas = await page.locator('[data-testid^="aba-"]').evaluateAll((es) =>
        es.map((e) => {
          const c = e.getBoundingClientRect();
          const passo = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
          const textos: DOMRect[] = [];
          let cortado = false;
          while (passo.nextNode()) {
            if (!passo.currentNode.textContent!.trim()) continue;
            const f = document.createRange();
            f.selectNodeContents(passo.currentNode);
            for (const r of f.getClientRects()) if (r.width > 1) textos.push(r);
            // Reticências e recorte: o texto pede mais largura do que a caixa dele mostra.
            for (let p = passo.currentNode.parentElement; p && e.contains(p); p = p.parentElement)
              if (getComputedStyle(p).overflowX !== 'visible' && p.scrollWidth > p.clientWidth + 1) cortado = true;
          }
          return {
            id: (e as HTMLElement).dataset.testid,
            largura: c.width,
            altura: c.height,
            caixa: [c.left, c.right, c.top, c.bottom],
            texto: [
              Math.min(...textos.map((r) => r.left)),
              Math.max(...textos.map((r) => r.right)),
              Math.min(...textos.map((r) => r.top)),
              Math.max(...textos.map((r) => r.bottom)),
            ],
            linhas: new Set(textos.map((r) => Math.round(r.top))).size,
            cortado,
          };
        }),
      );
      expect(medidas.map((x) => x.id)).toEqual(ABAS.map((a) => `aba-${a}`));
      for (const [i, x] of medidas.entries()) {
        const onde = `${x.id}, com ${aberta} aberta: ${JSON.stringify(x)}`;
        expect(Math.min(x.largura, x.altura), `44 px: ${onde}`).toBeGreaterThanOrEqual(43.99);
        expect(x.cortado, `texto cortado: ${onde}`).toBe(false);
        expect(x.linhas, `uma linha: ${onde}`).toBe(1);
        const [[e, d, t, b], [te, td, tt, tb]] = [
          x.caixa as [number, number, number, number],
          x.texto as [number, number, number, number],
        ];
        expect(te >= e - 0.5 && td <= d + 0.5 && tt >= t - 0.5 && tb <= b + 0.5, `texto dentro da aba: ${onde}`).toBe(
          true,
        );
        expect(e >= 0 && d <= width && b <= height, `na tela: ${onde}`).toBe(true);
        const antes = medidas[i - 1];
        if (antes) expect(e, `sem sobrepor a anterior: ${onde}`).toBeGreaterThanOrEqual(antes.caixa[1]! - 0.5);
        await alcancavel(page.getByTestId(x.id!), onde);
      }
      await conferirDentroDaTela(page, aberta);
    }
    // No fim da página, o último lugar fica inteiro acima da barra, no Roteiro e em Lugares.
    for (const a of ['roteiro', 'lugares'] as const) {
      await page.getByTestId(`aba-${a}`).click();
      const ultimo = cartao(page, 'l14', J(23));
      await expect(ultimo).toBeAttached();
      await rolagem(page, Infinity);
      const [u, b] = [(await ultimo.boundingBox())!, (await page.getByTestId('aba-lugares').boundingBox())!];
      expect(u.y + u.height, `${a}: fim do último lugar`).toBeLessThanOrEqual(b.y);
    }
  });

// ---------------------------------------------------------------------------------------------------------------------
const voltar = (page: Page) => page.getByTestId('voltar-ao-iphone');

test('C44: "Voltar" aparece no /admin de uma viagem com 599 px, e não com 600; sem viagem aberta, nunca', async ({
  page,
}) => {
  await page.setViewportSize({ width: 599, height: 852 });
  await abrirLugares(page);
  for (const secao of ['', '/roteiro', '/reservas', '/grupo', '/lugares']) {
    await page.goto(`/admin/viagens/v1${secao}`);
    await expect(page.getByTestId('titulo-viagem')).toBeVisible();
    await alcancavel(voltar(page), `599 px, ${secao}`);
    await page.setViewportSize({ width: 600, height: 852 });
    await expect(voltar(page), `600 px, ${secao}`).toBeHidden();
    await page.setViewportSize({ width: 599, height: 852 });
    await expect(voltar(page)).toBeVisible();
  }
  for (const caminho of ['/admin', '/admin/nova']) {
    await page.goto(caminho);
    await expect(page.getByTestId('trocar-viagem').or(page.getByTestId('nova-viagem')).first()).toBeVisible();
    await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
    await expect(voltar(page), caminho).toHaveCount(0);
  }
});

/** Nome da viagem no limite (60) e lugares que enchem a tela. */
const NOME = 'Viagem inventada de nome comprido para o litoral e a montanha'.slice(0, 60);
const cheia = (m: MundoF10, v: ViagemSim) => {
  v.nome = NOME;
  for (let i = 0; i < 15; i++)
    m.lugar(v, m.pessoas.get('ana')!, {
      id: `l${i}`,
      nome: `Lugar ${i}`,
      mapsLink: barra(`0xd${i}:0x2`),
      dias: [v.dataInicio],
    });
};

/**
 * O que está errado no alto da tela (até 60% da altura, sem a barra de abas): controle menor que 44 px, fora da largura ou
 * por cima de outro; texto por cima de um controle que não é o dele; texto cortado ou para fora em `inteiros`.
 */
const problemasNoTopo = (page: Page, inteiros: string[]) =>
  page.evaluate(
    ([seletor, inteiros]) => {
      const ruins: string[] = [];
      const id = (e: Element) => (e as HTMLElement).dataset.testid ?? `${e.tagName} ${e.textContent.trim()}`;
      const noTopo = (r: DOMRect) => r.width > 1 && r.height > 1 && r.top < innerHeight * 0.6;
      const cruza = (a: DOMRect, b: DOMRect) =>
        Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 &&
        Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
      const controles = [...document.querySelectorAll(seletor)]
        .filter((e) => getComputedStyle(e).visibility !== 'hidden' && !e.closest('[data-testid^="aba-"]'))
        .map((e) => ({ e, r: e.getBoundingClientRect() }))
        .filter((x) => noTopo(x.r));
      for (const [i, a] of controles.entries()) {
        if (Math.min(a.r.width, a.r.height) < 43.99) ruins.push(`${id(a.e)}: ${a.r.width} × ${a.r.height}`);
        if (a.r.left < -0.5 || a.r.right > innerWidth + 0.5) ruins.push(`${id(a.e)}: fora da tela`);
        for (const b of controles.slice(i + 1))
          if (!a.e.contains(b.e) && !b.e.contains(a.e) && cruza(a.r, b.r)) ruins.push(`${id(a.e)} sobre ${id(b.e)}`);
      }
      const passo = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (passo.nextNode()) {
        const pai = passo.currentNode.parentElement!;
        if (!passo.currentNode.textContent!.trim() || getComputedStyle(pai).visibility === 'hidden') continue;
        if (pai.closest('[data-testid^="aba-"], script, style')) continue;
        // Texto só para o leitor de tela.
        let recortado = false;
        for (let p: Element | null = pai; p; p = p.parentElement)
          if (getComputedStyle(p).clipPath !== 'none' || p.getBoundingClientRect().width <= 1) recortado = true;
        if (recortado) continue;
        const f = document.createRange();
        f.selectNodeContents(passo.currentNode);
        const dono = pai.closest(seletor);
        for (const r of [...f.getClientRects()].filter(noTopo)) {
          // Texto recortado por uma caixa (reticências) só ocupa a tela até a borda dela.
          let visto = r;
          for (let p: Element | null = pai; p; p = p.parentElement)
            if (getComputedStyle(p).overflowX !== 'visible') {
              const c = p.getBoundingClientRect();
              const [x, y] = [Math.max(visto.left, c.left), Math.max(visto.top, c.top)];
              visto = new DOMRect(
                x,
                y,
                Math.max(0, Math.min(visto.right, c.right) - x),
                Math.max(0, Math.min(visto.bottom, c.bottom) - y),
              );
            }
          for (const c of controles)
            if (c.e !== dono && !c.e.contains(pai) && cruza(visto, c.r))
              ruins.push(`texto "${passo.currentNode.textContent}" sobre ${id(c.e)}`);
          const alvo = pai.closest('[data-testid]') as HTMLElement | null;
          if (!alvo || !inteiros.includes(alvo.dataset.testid!)) continue;
          const c = alvo.getBoundingClientRect();
          if (visto.width < r.width - 0.5 || visto.height < r.height - 0.5) ruins.push(`${id(alvo)}: texto cortado`);
          if (r.left < c.left - 0.5 || r.right > c.right + 0.5 || r.top < c.top - 0.5 || r.bottom > c.bottom + 0.5)
            ruins.push(`${id(alvo)}: texto fora do botão`);
        }
      }
      return ruins;
    },
    [TOCAVEIS, inteiros] as const,
  );

for (const tema of ['light', 'dark'] as const)
  for (const letra of [100, 125])
    test(`C45: tema ${tema === 'light' ? 'claro' : 'escuro'}, letra em ${letra}%: os dois botões e o resto do topo inteiros, sem sobrepor, com 44 px ou mais; "Voltar" fica à vista ao rolar`, async ({
      page,
    }, info) => {
      expect(page.viewportSize()!.width, 'largura do perfil').toBe(info.project.name === 'iphone-pro' ? 393 : 440);
      await page.emulateMedia({ colorScheme: tema });
      await abrirIphone(page, { caminho: IPHONE_LUGARES, nome: NOME, mais: cheia });
      const aumentar = () =>
        page.evaluate((f) => {
          const raiz = document.documentElement;
          raiz.style.setProperty('font-size', `${parseFloat(getComputedStyle(raiz).fontSize) * f}px`, 'important');
        }, letra / 100);
      await aumentar();
      const conferir = async (botao: string, onde: string) => {
        await esperarParada(page);
        expect(await problemasNoTopo(page, [botao]), onde).toEqual([]);
        await alcancavel(page.getByTestId(botao), onde);
        await conferirDentroDaTela(page, onde);
        const medidas = await contrastesForaDaBarra(page);
        expect(
          medidas.filter((x) => x.ratio < x.minimo).map((x) => `${x.o}: ${x.ratio} ${x.cor} em ${x.fundo}`),
          onde,
        ).toEqual([]);
      };
      await conferir('editar-lugares', 'aba Lugares');

      // A letra aumentada continua: a troca de tela não recarrega a página.
      await page.getByTestId('editar-lugares').click();
      await expect(page).toHaveURL(new RegExp(`${ENDERECO}$`));
      await expect(page.getByTestId('novo-lugar').first()).toBeVisible();
      await esperarLeitura(page);
      await conferir('voltar-ao-iphone', '/admin, Lugares');
      for (const y of [300, Infinity]) {
        expect(await rolagem(page, y), 'rolou').toBeGreaterThan(200);
        await alcancavel(voltar(page), `rolado até ${y}`);
        const v = (await voltar(page).boundingBox())!;
        expect(v.y, `rolado até ${y}`).toBeGreaterThanOrEqual(0);
        expect(Math.min(v.width, v.height)).toBeGreaterThanOrEqual(43.99);
      }
    });

// P372: no Linux do CI, a letra do sistema é uns 25% mais larga. A Verdana tem no Mac quase a mesma largura; no Linux, onde
// ela não existe, vale a letra de lá, que já é larga.
for (const [caso, letra, larga] of [
  ['letra em 100%', 100, false],
  ['letra em 125%', 125, false],
  ['letra em 125% e uns 25% mais larga', 125, true],
] as const)
  test(`C45: nas quatro seções do /admin, ${caso}: "Voltar" e o resto do topo inteiros, sem sobrepor, com 44 px ou mais`, async ({
    page,
  }) => {
    await abrirIphone(page, { caminho: ENDERECO, nome: NOME, mais: cheia });
    for (const secao of ['roteiro', 'lugares', 'reservas', 'grupo']) {
      await page.goto(`/admin/viagens/v1/${secao}`);
      await expect(page.getByTestId('titulo-viagem')).toHaveText(NOME);
      await esperarLeitura(page);
      const largura = await page.evaluate(
        ([f, larga]) => {
          const medir = () => {
            const e = document.createElement('span');
            e.style.cssText = 'position:fixed;white-space:nowrap';
            e.textContent = 'Voltar Viagens Atualizar Reservas';
            document.body.append(e);
            const w = e.getBoundingClientRect().width;
            e.remove();
            return w;
          };
          const raiz = document.documentElement;
          raiz.style.setProperty('font-size', `${parseFloat(getComputedStyle(raiz).fontSize) * f}px`, 'important');
          const antes = medir();
          if (larga) {
            const regras = new CSSStyleSheet();
            regras.replaceSync('* { font-family: Verdana, system-ui, sans-serif !important; }');
            document.adoptedStyleSheets = [...document.adoptedStyleSheets, regras];
          }
          return medir() / antes;
        },
        [letra / 100, larga] as const,
      );
      if (larga && process.platform === 'darwin') expect(largura, 'a letra ficou mais larga').toBeGreaterThan(1.15);
      await expect(page.getByTestId('trocar-viagem')).toHaveAccessibleName(/viagens/i);
      for (const tema of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: tema });
        await esperarParada(page);
        const onde = `${secao}, ${tema}`;
        expect.soft(await problemasNoTopo(page, ['voltar-ao-iphone']), onde).toEqual([]);
        await alcancavel(voltar(page), onde);
        await conferirDentroDaTela(page, onde);
      }
    }
  });
