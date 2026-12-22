import type { Locator, Page } from '@playwright/test';
import {
  abrirIphone,
  abrirLugares,
  cartao,
  D,
  IPHONE,
  IPHONE_LUGARES,
  J,
  LER,
  TIPOS_LUGAR,
  umDeCada,
  VISITAR,
  type MundoF10,
} from './f10-apoio';
import { irEVoltar } from './f16-apoio';
import { esperarLeitura } from './f16-navegar';
import { expect, test } from './helpers';

// F10, PR 3, na tela (C21, C29, C30), com a API simulada: o ícone do tipo, o crédito e "Como chegar" intacto. A busca em si:
// tests/unit/f10-pontos.test.ts. Larguras, letra e sobreposição: f10-tipo-largura.spec.ts; contraste e toque: estados
// "de cada tipo" de f10-apoio.ts, em f16-visual.spec.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });

const icone = (page: Page, id: string, b: string) => page.getByTestId(`tipo-lugar-${id}-${b}`);
const credito = (page: Page) => page.getByTestId('credito-osm').filter({ visible: true });
/** O desenho do ícone, sem os atributos do svg. */
const desenho = (alvo: Locator) => alvo.locator('svg').evaluate((e) => e.innerHTML);
const TEXTO = 'Museu Inventado, Rua Fictícia 10, 1000-001 Lisboa, Portugal';

/** As três telas do C30, com um lugar de cada tipo num dia. */
const TELAS = [
  [
    'computador',
    D(8),
    (page: Page, mais: (m: MundoF10) => void) =>
      abrirLugares(page, { vazia: true, mais: (m, v) => (umDeCada([D(8)])(m, v), mais(m)) }),
  ],
  [
    'aba Lugares',
    J(15),
    (page: Page, mais: (m: MundoF10) => void) =>
      abrirIphone(page, { caminho: IPHONE_LUGARES, mais: (m, v) => (umDeCada([J(15)])(m, v), mais(m)) }),
  ],
  [
    'Roteiro',
    J(15),
    (page: Page, mais: (m: MundoF10) => void) =>
      abrirIphone(page, { caminho: IPHONE, mais: (m, v) => (umDeCada([J(15)])(m, v), mais(m)) }),
  ],
] as const;

for (const [tela, dia, abrir] of TELAS) {
  test(`C29: ${tela}: cada tipo com o seu ícone antes do nome, dito ao leitor de tela; sem tipo, o alfinete, sem nome`, async ({
    page,
  }) => {
    const { m } = await abrir(page, () => undefined);
    const desenhos = new Map<string, string>();
    const nomes = new Map<string, string>();
    for (const tipo of [...TIPOS_LUGAR, 'nenhum']) {
      const id = `t-${tipo}`;
      const alvo = icone(page, id, dia);
      await expect(alvo.locator('svg'), tipo).toBeVisible();
      desenhos.set(tipo, await desenho(alvo));
      nomes.set(tipo, ((await alvo.textContent()) ?? '').trim());
      // Antes do nome, na leitura e na tela.
      const nome = cartao(page, id, dia).getByText(m.lugarPorId(id)!.nome, { exact: true }).first();
      const [i, n] = [(await alvo.locator('svg').boundingBox())!, (await nome.boundingBox())!];
      expect(i.x + i.width, `${tipo}: à esquerda do nome`).toBeLessThanOrEqual(n.x + 0.5);
      const depois = await alvo.evaluate(
        (e, n) => !!(e.compareDocumentPosition(n as Node) & Node.DOCUMENT_POSITION_FOLLOWING),
        await nome.elementHandle(),
      );
      expect(depois, `${tipo}: antes do nome na leitura`).toBe(true);
    }
    expect(new Set(desenhos.values()).size, 'um desenho para cada tipo, e outro para nenhum').toBe(8);
    expect(nomes.get('nenhum'), 'sem tipo, nada é anunciado').toBe('');
    const ditos = TIPOS_LUGAR.map((t) => nomes.get(t)!.toLowerCase());
    for (const [i, comeco] of ['museu', 'restaurante', 'caf', 'loja', 'hotel', 'parque', 'atra'].entries())
      expect(ditos[i]).toContain(comeco);
  });

  test(`C30: ${tela}: o crédito aparece com algum tipo, abre fora do app, e some quando nenhum lugar tem tipo`, async ({
    page,
  }) => {
    const { m } = await abrir(page, () => undefined);
    await expect(credito(page)).toHaveCount(1);
    await expect(credito(page)).toHaveText('Tipo e localização: Geoapify, © OpenStreetMap');
    const links = await credito(page)
      .locator('a')
      .evaluateAll((es) =>
        es.map((e) => [e.getAttribute('href'), e.getAttribute('target'), e.getAttribute('rel')?.split(' ').sort()]),
      );
    const fora = ['_blank', ['noopener', 'noreferrer']];
    expect(links).toEqual([
      ['https://www.geoapify.com/', ...fora],
      ['https://www.openstreetmap.org/copyright', ...fora],
    ]);
    // No fim: depois do último lugar.
    const [ultimo, c] = [(await cartao(page, 't-nenhum', dia).boundingBox())!, (await credito(page).boundingBox())!];
    expect(c.y).toBeGreaterThanOrEqual(ultimo.y + ultimo.height);

    for (const l of m.lugares) l.tipoLugar = null;
    await page.reload();
    await expect(cartao(page, 't-museu', dia)).toBeVisible();
    await expect(page.getByTestId('credito-osm')).toHaveCount(0);
  });
}

test('C30: o crédito é de cada tela: só com um lugar sem dia com tipo, aparece em Lugares e não no Roteiro', async ({
  page,
}) => {
  await abrirIphone(page, { mais: (m) => void (m.lugarPorId('farol')!.tipoLugar = 'atracao') });
  await expect(cartao(page, 'cafe', J(15))).toBeVisible();
  await expect(credito(page)).toHaveCount(0);
  await page.getByTestId('aba-lugares').click();
  await expect(icone(page, 'farol', VISITAR)).toBeVisible();
  await expect(credito(page)).toHaveCount(1);
});

test('C21: no iPhone, o ícone do tipo e o crédito chegam na leitura seguinte, sem aviso; "Como chegar" segue pelo nome e endereço', async ({
  page,
}) => {
  const { m } = await abrirIphone(page, {
    caminho: IPHONE_LUGARES,
    mais: (m, v) => {
      m.lugares = [];
      m.lugar(v, m.pessoas.get('ana')!, {
        id: 'novo',
        nome: 'Museu Inventado',
        mapsLink: `https://maps.google.com/?q=${encodeURIComponent(TEXTO).replaceAll('%20', '+')}&ftid=0xc1:0x1`,
        dias: [J(15)],
      });
    },
  });
  const rota = () => cartao(page, 'novo', J(15)).getByTestId('como-chegar').getAttribute('href');
  const [alfinete, antes] = [await desenho(icone(page, 'novo', J(15))), await rota()];
  expect(new URL(antes!).searchParams.get('destination')).toBe(TEXTO);
  await expect(page.getByTestId('credito-osm')).toHaveCount(0);

  // A busca terminou no servidor; a pessoa sai do app e volta.
  Object.assign(m.lugarPorId('novo')!, { pontoAproximado: { lat: 38.71234, lng: -9.13456 }, tipoLugar: 'museu' });
  await irEVoltar(page, () => page.clock.fastForward(61_000));
  await expect.poll(() => m.contarEnviados(LER)).toBe(2);
  await esperarLeitura(page);
  await expect(icone(page, 'novo', J(15))).toContainText(/museu/i);
  expect(await desenho(icone(page, 'novo', J(15)))).not.toBe(alfinete);
  await expect(credito(page)).toHaveCount(1);
  expect(await rota(), 'o ponto aproximado não entra na rota').toBe(antes);
  await expect(page.getByTestId('erro')).toHaveCount(0);

  await page.getByTestId('aba-roteiro').click();
  await expect(icone(page, 'novo', J(15)).filter({ visible: true })).toContainText(/museu/i);
  expect(
    await cartao(page, 'novo', J(15)).filter({ visible: true }).getByTestId('como-chegar').getAttribute('href'),
  ).toBe(antes);
});
