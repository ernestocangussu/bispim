import type { Page } from '@playwright/test';
import {
  abrir,
  abrirItem,
  ALCANCES,
  cena,
  circulo,
  digitarNovo,
  EDITAR,
  erro,
  linha,
  novoTexto,
  type MundoF19,
} from './f19-apoio';
import { alturasDosControles, conferirDentroDaTela } from './f14-tela-apoio';
import { alcancavel, descoberto, rolagem } from './f16-apoio';
import { contrastesForaDaBarra } from './f16-contraste';
import { esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F19, C21: 393 px (iphone-pro) e 440 px (iphone-pro-max), nos dois temas, com a letra em 100% e 125%. API simulada.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'medido nas larguras do iPhone');
});

const LONGO =
  'Conferir com a companhia aérea o tamanho da mala de mão, o peso permitido e se o seguro cobre atraso na volta do grupo'.padEnd(
    120,
    '!',
  );
const CORRIDO = 'w'.repeat(120);

/** Textos de 120 caracteres nas três seções, feitos e por fazer, e uma viagem de seis pessoas. */
function cheia(m: MundoF19) {
  const { praia, ana } = cena(m);
  for (const n of ['Duda', 'Edu', 'Fabi']) praia.ativos.push(m.pessoa(n, n.toLowerCase()).id);
  m.porItem(praia, ana, 'longo', 'cada', { texto: LONGO });
  m.porItem(praia, ana, 'corrido', 'cada', { texto: CORRIDO, marcas: ['ana'] });
  m.porItem(praia, ana, 'glongo', 'grupo', { texto: LONGO, marcas: ['bia'] });
  for (let i = 0; i < 8; i++) m.porItem(praia, ana, `e${i}`, 'eu', { texto: `Roupa ${i}` });
  m.porItem(praia, ana, 'ultimo', 'eu', { texto: CORRIDO });
}
const letraEm = (page: Page, letra: number) =>
  page.evaluate((f) => {
    const raiz = document.documentElement;
    raiz.style.setProperty('font-size', `${parseFloat(getComputedStyle(raiz).fontSize) * f}px`, 'important');
  }, letra / 100);

for (const tema of ['light', 'dark'] as const)
  for (const letra of [100, 125])
    test(`C21: tema ${tema === 'light' ? 'claro' : 'escuro'}, letra em ${letra}%: 120 caracteres quebram a linha sem empurrar nada; toques de 44 px; a barra não cobre o último; contraste`, async ({
      page,
    }, info) => {
      const { width } = page.viewportSize()!;
      expect(width, 'largura do perfil').toBe(info.project.name === 'iphone-pro' ? 393 : 440);
      await page.emulateMedia({ colorScheme: tema });
      await abrir(page, cheia);
      await letraEm(page, letra);
      await conferirDentroDaTela(page, 'checklist');

      const medir = (id: string) =>
        linha(page, id).evaluate((e, id) => {
          const de = (x: Element | null) => {
            const r = x!.getBoundingClientRect();
            return { esq: r.left, dir: r.right, topo: r.top, fim: r.bottom };
          };
          // O círculo, feito ou por fazer: a caixa quadrada mais à esquerda da linha, sem texto.
          const redondo = (x: Element) => {
            const r = x.getBoundingClientRect();
            return r.width >= 16 && r.width <= 40 && Math.abs(r.width - r.height) < 1 && !x.textContent?.trim();
          };
          const bola = [...e.querySelectorAll(`[data-testid="marcar-${id}"] *`)].find(redondo)!;
          // O texto em si, pelos retângulos das letras.
          const passo = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
          let no: Node | null = null;
          while (passo.nextNode()) if (passo.currentNode.textContent!.length >= 100) no = passo.currentNode;
          const alcance = document.createRange();
          alcance.selectNodeContents(no!);
          const rs = [...alcance.getClientRects()];
          const falta = e.querySelector(`[data-testid="quem-falta-${id}"]`);
          return {
            linha: de(e),
            circulo: de(bola),
            opcoes: de(e.querySelector(`[data-testid="opcoes-item-${id}"]`)),
            falta: falta ? de(falta) : null,
            texto: {
              esq: Math.min(...rs.map((r) => r.left)),
              dir: Math.max(...rs.map((r) => r.right)),
              linhas: new Set(rs.map((r) => Math.round(r.top))).size,
            },
          };
        }, id);
      let coluna: number | undefined;
      for (const id of ['longo', 'corrido', 'glongo', 'ultimo']) {
        const r = await medir(id);
        expect(r.texto.linhas, `${id}: quebra a linha`).toBeGreaterThan(1);
        coluna ??= r.circulo.esq;
        expect(Math.abs(r.circulo.esq - coluna), `${id}: o círculo na mesma coluna`).toBeLessThan(1);
        expect(r.circulo.esq, `${id}: o círculo na tela`).toBeGreaterThanOrEqual(0);
        expect(r.texto.esq, `${id}: texto depois do círculo`).toBeGreaterThanOrEqual(r.circulo.dir - 0.5);
        const limite =
          r.falta && r.falta.topo < r.linha.fim && r.falta.esq > r.texto.esq + 1 ? r.falta.esq : r.opcoes.esq;
        expect(r.texto.dir, `${id}: texto antes dos avatares e do "···"`).toBeLessThanOrEqual(limite + 0.5);
        expect(r.opcoes.dir, `${id}: "···" na tela`).toBeLessThanOrEqual(width);
        if (r.falta) expect(r.falta.dir, `${id}: avatares antes do "···"`).toBeLessThanOrEqual(r.opcoes.esq + 0.5);
      }

      expect((await alturasDosControles(page)).filter((a) => a.altura < 43.99)).toEqual([]);
      const largos = await page
        .locator('[data-testid^="opcoes-item-"]')
        .evaluateAll((es) => es.map((e) => e.getBoundingClientRect().width).filter((w) => w < 43.99));
      expect(largos, 'largura do "···"').toEqual([]);

      // Rolado até o fim, o último item e o Adicionar dele recebem o toque.
      await rolagem(page, Infinity);
      await esperarParada(page);
      await alcancavel(circulo(page, 'ultimo'), 'último item');
      await alcancavel(page.getByTestId('adicionar-eu'), 'Adicionar da última seção');

      const medidas = await contrastesForaDaBarra(page);
      expect(medidas.length).toBeGreaterThanOrEqual(10);
      expect(medidas.filter((x) => x.ratio < x.minimo).map((x) => `${x.o}: ${x.ratio} ${x.cor} em ${x.fundo}`)).toEqual(
        [],
      );
    });

for (const letra of [100, 125])
  test(`C21: letra em ${letra}%: o campo de item novo, com a mensagem, e a folha do item cabem, com 44 px`, async ({
    page,
  }) => {
    await abrir(page, cheia);
    await letraEm(page, letra);
    await digitarNovo(page, 'grupo', 'a'.repeat(121));
    await page.getByTestId('salvar-novo-grupo').click();
    await expect(page.getByTestId('erro-novo-grupo')).toBeVisible();
    await conferirDentroDaTela(page, 'campo novo');
    expect((await alturasDosControles(page)).filter((a) => a.altura < 43.99)).toEqual([]);
    const fechar = (await page.getByTestId('fechar-novo-grupo').boundingBox())!;
    expect(fechar.width).toBeGreaterThanOrEqual(43.99);
    await novoTexto(page, 'grupo').fill('');
    await page.getByTestId('fechar-novo-grupo').click();
    await abrirItem(page, 'longo');
    await conferirDentroDaTela(page, 'folha do item');
    for (const id of ['texto-item', 'excluir-item', 'cancelar-item', 'salvar-item'])
      expect((await page.getByTestId(id).boundingBox())!.height, id).toBeGreaterThanOrEqual(43.99);
    for (const id of ['cancelar-item', 'salvar-item']) await alcancavel(page.getByTestId(id), id);
  });

for (const [nome, texto] of [
  ['com espaços', LONGO],
  ['sem espaços', CORRIDO],
] as const)
  test(`C21: letra em 125%, item de 120 caracteres ${nome}: a mensagem de falha ao salvar cabe na tela e não cobre o Salvar da folha`, async ({
    page,
  }) => {
    const m = await abrir(page, cheia);
    await letraEm(page, 125);
    m.regra(EDITAR, { status: 500, json: { erro: 'interno' } });
    // O nome de antes e o digitado têm 120 caracteres: o pior caso, seja qual for o que a mensagem usa.
    await abrirItem(page, texto === LONGO ? 'longo' : 'corrido', `${texto.slice(0, 119)}?`);
    await page.getByTestId('salvar-item').click();
    const msg = erro(page).or(page.getByTestId('erro-item')).filter({ visible: true }).first();
    await expect(msg).toContainText(texto.slice(0, 10));
    await conferirDentroDaTela(page, 'folha com a mensagem');
    await descoberto(msg, 'mensagem');
    expect(
      await msg.evaluate((e) => e.scrollWidth - e.clientWidth),
      'texto da mensagem cortado de lado',
    ).toBeLessThanOrEqual(1);
    const salvar = page.getByTestId('salvar-item');
    await salvar.scrollIntoViewIfNeeded();
    await alcancavel(salvar, 'Salvar');
    const [a, b] = [(await msg.boundingBox())!, (await salvar.boundingBox())!];
    expect(a.y + a.height <= b.y || b.y + b.height <= a.y, 'a mensagem e o Salvar não se sobrepõem').toBe(true);
  });

for (const a of ALCANCES)
  test(`C21: com a altura que sobra do teclado, o campo de "${a}" e o Salvar ficam à vista, também depois de salvar`, async ({
    page,
  }) => {
    await abrir(page, cheia);
    await page.getByTestId(`adicionar-${a}`).click();
    await expect(novoTexto(page, a)).toBeFocused();
    // O Playwright não abre o teclado do iPhone: a altura menor é a aproximação, e o aparelho é a prova.
    const { width, height } = page.viewportSize()!;
    await page.setViewportSize({ width, height: height - 336 });
    await page.waitForTimeout(400);
    await alcancavel(novoTexto(page, a), 'campo');
    await alcancavel(page.getByTestId(`salvar-novo-${a}`), 'Salvar');
    await page.keyboard.type('Lanterna');
    await page.keyboard.press('Enter');
    await expect(novoTexto(page, a)).toHaveValue('');
    await esperarParada(page);
    await alcancavel(novoTexto(page, a), 'campo, depois de salvar');
  });
