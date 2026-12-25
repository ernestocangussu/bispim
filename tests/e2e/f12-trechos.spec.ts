import type { Page } from '@playwright/test';
import { GRAVAR_ORDEM, LER } from './f10-apoio';
import { doDia, esperarNavegar, naOrdem, noRoteiro, subir } from './f12-apoio';
import {
  abrirTrechos,
  CAFE,
  DIA_CHEIO,
  diaCheio,
  diaDe,
  linhas,
  MUSEU,
  telaDe,
  trecho,
  type Cena,
} from './f12-trechos-apoio';
import { esperarLeitura } from './f16-navegar';
import { expect, test } from './helpers';

// F12, PR 3a, na tela: a linha entre um item e o seguinte, no iPhone (iphone-pro) e no computador (desktop), com a API
// simulada. As contas, o link e os pares, caso a caso: tests/scripts/f12-trechos.test.ts; larguras, letra e temas:
// f12-trechos-largura.spec.ts; contra a API de verdade: f12-roteiro.passkey.spec.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(async ({ page }, info) => {
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1280, height: 1600 });
});

test('C11, C12 e C13: um dia com todos os casos: o texto e a rota de cada trecho, no lugar certo da lista', async ({
  page,
}, info) => {
  const tela = telaDe(info);
  const dia = diaDe(tela, 0);
  await abrirTrechos(page, tela, diaCheio);
  await naOrdem(page, dia, DIA_CHEIO);
  // Os que faltam: 4, a menos de 100 m; 8 e 9, uma reserva sem nome nem endereço.
  await expect
    .poll(() => linhas(page, dia))
    .toEqual([
      [0, 'cerca de 20 min a pé', ['12.3,-45.6', CAFE, 'walking']],
      [1, 'Ver rota', [CAFE, 'Estação Exemplo Norte', 'transit']],
      [2, 'Ver rota', ['Estação Exemplo Sul', '12.5,-45.6', 'transit']],
      [3, 'cerca de 6,7 km', ['12.5,-45.6', '12.55,-45.6', 'transit']],
      [5, 'Ver rota', ['12.5505,-45.6', MUSEU, 'transit']],
      [6, 'Ver rota', [MUSEU, '14.5,-45.6', 'transit']],
      [7, 'Ver rota', ['14.5,-45.6', '12.55,-45.6', 'transit']],
    ]);
  // Cada linha fica entre os dois itens dela, na leitura e na tela.
  const itens = DIA_CHEIO.split(' ');
  const visto = await doDia(page, dia)
    .locator('[data-testid^="reserva-"], [data-testid^="lugar-"], [data-testid^="trecho-"]')
    .evaluateAll((es) =>
      es.map((e) => {
        const r = e.getBoundingClientRect();
        return { id: (e as HTMLElement).dataset.testid!, topo: r.top, fim: r.bottom };
      }),
    );
  for (const [i, x] of visto.entries()) {
    if (!x.id.startsWith('trecho-')) continue;
    const n = Number(x.id.split('-').at(-1));
    const [antes, depois] = [visto[i - 1]!, visto[i + 1]!];
    expect(antes.id, x.id).toMatch(new RegExp(`-${itens[n]}\\b`));
    expect(depois.id, x.id).toMatch(new RegExp(`-${itens[n + 1]}\\b`));
    expect(x.topo, x.id).toBeGreaterThanOrEqual(antes.fim - 0.5);
    expect(x.fim, x.id).toBeLessThanOrEqual(depois.topo + 0.5);
  }
});

test('C13 e Interface: abre fora do app; o leitor de tela ouve de onde, para onde e quanto, com a estação no lugar do título', async ({
  page,
}, info) => {
  const tela = telaDe(info);
  const dia = diaDe(tela, 0);
  await abrirTrechos(page, tela, diaCheio);
  for (const l of await page.locator('[data-testid^="trecho-"]').all()) {
    await expect(l).toHaveAttribute('target', '_blank');
    await expect(l).toHaveAttribute('rel', /noopener/);
  }
  const nome = (n: number) => expect(trecho(page, dia, n));
  await nome(0).toHaveAccessibleName(
    'De Praça Exemplo a Café Exemplo, cerca de 20 min a pé. Abrir rota no Google Maps',
  );
  await nome(1).toHaveAccessibleName(/^De Café Exemplo a Estação Exemplo Norte\b.*Abrir rota no Google Maps$/);
  await nome(2).toHaveAccessibleName(/^De Estação Exemplo Sul a Farol Exemplo\b.*Abrir rota no Google Maps$/);
  await nome(3).toHaveAccessibleName('De Farol Exemplo a Mirante Exemplo, cerca de 6,7 km. Abrir rota no Google Maps');
  // A linha inteira é o toque: a ponta esquerda e a direita são do próprio link.
  await trecho(page, dia, 0).scrollIntoViewIfNeeded();
  expect(
    await trecho(page, dia, 0).evaluate((e) => {
      const r = e.getBoundingClientRect();
      return [0.02, 0.98].map((f) => e.contains(document.elementFromPoint(r.left + r.width * f, r.top + r.height / 2)));
    }),
  ).toEqual([true, true]);
});

test('Interface: sem endereço do Maps, vale o "Local" da reserva; link acima de 2.048 caracteres: a estimativa aparece, sem toque', async ({
  page,
}, info) => {
  const tela = telaDe(info);
  await abrirTrechos(page, tela, (c) => {
    c.exato('praca', 'Praça Exemplo', 12.3, [0]);
    c.reserva('feira', 'evento', [0, '21:00'], { titulo: 'Feira Exemplo', origem: 'Parque Exemplo' });
    c.ordem(0, 'praca feira');
    c.exato('largo', 'Largo Exemplo', 12.3, [1]);
    c.porTexto('enorme', 'Loja Exemplo', `Loja Exemplo, ${'x'.repeat(2100)}`, [1], 12.31);
    c.ordem(1, 'largo enorme');
  });
  await expect
    .poll(() => linhas(page, diaDe(tela, 0)))
    .toEqual([[0, 'Ver rota', ['12.3,-45.6', 'Parque Exemplo', 'transit']]]);
  await expect(doDia(page, diaDe(tela, 1))).toContainText('cerca de 20 min a pé');
  await expect(doDia(page, diaDe(tela, 1)).locator('a[href*="origin="]')).toHaveCount(0);
});

const tresLugares = (c: Cena) => {
  c.exato('a', 'Praça Exemplo', 12.3, [0]);
  c.exato('b', 'Farol Exemplo', 12.31, [0]);
  c.exato('c', 'Mirante Exemplo', 12.36, [0]);
  c.ordem(0, 'a b c');
};
const ABC = [
  [0, 'cerca de 20 min a pé', ['12.3,-45.6', '12.31,-45.6', 'walking']],
  [1, 'cerca de 6,7 km', ['12.31,-45.6', '12.36,-45.6', 'transit']],
];
const ACB = [
  [0, 'cerca de 8 km', ['12.3,-45.6', '12.36,-45.6', 'transit']],
  [1, 'cerca de 6,7 km', ['12.36,-45.6', '12.31,-45.6', 'transit']],
];

test('C14: mover um lugar no computador muda os trechos na hora, antes de gravar', async ({ page }, info) => {
  test.skip(telaDe(info) !== 'computador', 'mover só existe no computador');
  const dia = diaDe('computador', 0);
  const m = await abrirTrechos(page, 'computador', tresLugares);
  await expect.poll(() => linhas(page, dia)).toEqual(ABC);
  const liberar = m.segurar(GRAVAR_ORDEM);
  await subir(page, 'c', dia).click();
  await naOrdem(page, dia, 'a c b');
  expect(await linhas(page, dia)).toEqual(ACB);
  expect(m.ordens.v1![dia]!.rev, 'ainda não gravou').toBe(1);
  liberar();
  await expect.poll(() => m.ordens.v1![dia]!.rev).toBe(2);
  await expect.poll(() => linhas(page, dia)).toEqual(ACB);
});

test('C14: o iPhone mostra os trechos da ordem nova na leitura seguinte', async ({ page }, info) => {
  test.skip(telaDe(info) !== 'iPhone', 'a releitura do iPhone');
  const dia = diaDe('iPhone', 0);
  const m = await abrirTrechos(page, 'iPhone', tresLugares);
  await expect.poll(() => linhas(page, dia)).toEqual(ABC);
  m.ordens.v1 = { [dia]: { itens: ['a', 'c', 'b'], rev: 2 } };
  await page.getByTestId('atualizar').click();
  await naOrdem(page, dia, 'a c b');
  await esperarLeitura(page);
  await expect.poll(() => linhas(page, dia)).toEqual(ACB);
});

test('Interface: no iPhone, com os lugares ainda por ler, nenhum trecho aparece, nem entre reservas', async ({
  page,
}, info) => {
  test.skip(telaDe(info) !== 'iPhone', 'só no iPhone');
  const dia = diaDe('iPhone', 0);
  let liberar!: () => void;
  const abrindo = abrirTrechos(page, 'iPhone', (c) => {
    const local = (titulo: string) => ({ titulo, origem: titulo });
    c.reserva('r1', 'evento', [0, '14:00'], local('Parque Exemplo'));
    c.reserva('r2', 'evento', [0, '20:00'], local('Teatro Exemplo'));
    c.exato('a', 'Praça Exemplo', 12.3, [0]);
    c.ordem(0, 'r1 a r2');
    liberar = c.m.segurar(LER);
  });
  await esperarNavegar(page, abrindo);
  await naOrdem(page, dia, 'r1 r2');
  await page.waitForTimeout(300);
  expect(await linhas(page, dia)).toEqual([]);
  liberar();
  await abrindo;
  expect(await linhas(page, dia)).toEqual([
    [0, 'Ver rota', ['Parque Exemplo', '12.3,-45.6', 'transit']],
    [1, 'Ver rota', ['12.3,-45.6', 'Teatro Exemplo', 'transit']],
  ]);
});

test('C15: com uma hospedagem no topo do dia, o primeiro trecho sai dela; com duas, não; no dia da entrada, ela é um item', async ({
  page,
}, info) => {
  const tela = telaDe(info);
  await abrirTrechos(page, tela, (c) => {
    const hotel = (titulo: string, lat: number) => ({ titulo, ponto: { lat, lng: -45.6 } });
    c.reserva('h1', 'hospedagem', [0, '15:00'], { ...hotel('Hotel Exemplo', 12.3), fim: [3, '11:00'] });
    c.reserva('h2', 'hospedagem', [1, '16:00'], { ...hotel('Pousada Exemplo', 12.33), fim: [2, '11:00'] });
    c.exato('a', 'Praça Exemplo', 12.31, [0, 1, 2, 3]);
    c.ordem(1, 'a h2');
  });
  const doHotel = ['12.3,-45.6', '12.31,-45.6', 'walking'];
  const ver = (n: number) => linhas(page, diaDe(tela, n));
  await expect.poll(() => ver(0), 'a entrada').toEqual([[0, 'cerca de 20 min a pé', doHotel]]);
  await expect
    .poll(() => ver(1), 'uma no topo')
    .toEqual([
      [0, 'cerca de 20 min a pé', doHotel],
      [1, 'cerca de 35 min a pé', ['12.31,-45.6', '12.33,-45.6', 'walking']],
    ]);
  expect(await ver(2), 'duas no topo').toEqual([]);
  await expect.poll(() => ver(3), 'a saída').toEqual([[0, 'cerca de 20 min a pé', doHotel]]);
  const primeiro = trecho(page, diaDe(tela, 1), 0);
  await expect(primeiro).toHaveAccessibleName(/^De Hotel Exemplo a Praça Exemplo, /);
  const [topo, linha, item] = await Promise.all(
    [page.getByTestId(`hospedagem-${diaDe(tela, 1)}`), primeiro, noRoteiro(page, 'a', diaDe(tela, 1))].map((l) =>
      l.boundingBox(),
    ),
  );
  expect(linha!.y, 'abaixo da hospedagem').toBeGreaterThanOrEqual(topo!.y + topo!.height - 0.5);
  expect(linha!.y + linha!.height, 'acima do item').toBeLessThanOrEqual(item!.y + 0.5);
});

test('Bordas: um item só, sem hospedagem: nenhuma linha; ida e volta são trechos diferentes', async ({
  page,
}, info) => {
  const tela = telaDe(info);
  await abrirTrechos(page, tela, (c) => {
    c.exato('a', 'Praça Exemplo', 12.3, [0, 1, 2]);
    c.exato('b', 'Farol Exemplo', 12.31, [1, 2]);
    c.ordem(1, 'a b');
    c.ordem(2, 'b a');
  });
  const ver = (n: number) => linhas(page, diaDe(tela, n));
  await expect.poll(() => ver(1)).toEqual([[0, 'cerca de 20 min a pé', ['12.3,-45.6', '12.31,-45.6', 'walking']]]);
  await expect.poll(() => ver(2)).toEqual([[0, 'cerca de 20 min a pé', ['12.31,-45.6', '12.3,-45.6', 'walking']]]);
  expect(await ver(0), 'um item só').toEqual([]);
});

test('Interface: o crédito do OpenStreetMap aparece quando uma estimativa usa ponto aproximado, e só então', async ({
  page,
}, info) => {
  const tela = telaDe(info);
  const credito = (p: Page) => p.getByTestId('credito-osm').filter({ visible: true });
  const m = await abrirTrechos(page, tela, (c) => {
    c.exato('a', 'Praça Exemplo', 12.3, [0]);
    c.porTexto('b', 'Café Exemplo', CAFE, [0], 12.31);
    c.ordem(0, 'a b');
  });
  const dia = diaDe(tela, 0);
  await expect(credito(page)).toContainText('OpenStreetMap');
  // Sem o ponto aproximado, "Ver rota" não usa dado nenhum do OpenStreetMap.
  m.lugarPorId('b')!.pontoAproximado = null;
  await page.reload();
  await expect.poll(() => linhas(page, dia)).toEqual([[0, 'Ver rota', ['12.3,-45.6', CAFE, 'transit']]]);
  await expect(credito(page)).toHaveCount(0);
  // Os dois exatos: também não.
  Object.assign(m.lugarPorId('b')!, { ponto: { lat: 12.31, lng: -45.6 }, lugarMaps: null });
  await esperarLeitura(page);
  await page.reload();
  await expect(trecho(page, dia, 0)).toContainText('cerca de 20 min a pé');
  await expect(credito(page)).toHaveCount(0);
});
