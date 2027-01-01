import type { Page } from '@playwright/test';
import {
  abrir,
  cena,
  circulo,
  erro,
  irParaSerra,
  LER,
  MARCA,
  noCaminho,
  simularF19,
  TELA,
  type MundoF19,
} from './f19-apoio';
import { LISTA } from './f03-tela-apoio';
import { SEM_REDE } from './f14-tela-apoio';
import { irEVoltar, rolagem } from './f16-apoio';
import { esperarLeitura, esperarParada } from './f16-navegar';
import { semFundo } from './f20-fundo';
import { expect, test } from './helpers';

// F19, PR 1: o cartão no Roteiro (C1, C18) e a releitura (C22b).

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'o cartão é do iPhone');
});

const ROTEIRO = '/viagens/praia';
const cartao = (page: Page) => page.getByTestId('cartao-checklist');
/** O aviso de que o que está na tela pode ser velho, o geral e o do checklist. */
const DESATUALIZADA = /desatualizad/i;
const E500 = { status: 500, json: { erro: 'interno' } };

/** A cena, com uma reserva por dia, de 10 a 19/01, para o Roteiro rolar. */
function comReservas(m: MundoF19) {
  const c = cena(m);
  for (let d = 10; d < 20; d++)
    m.reserva(c.praia, c.ana, {
      id: `r${d}`,
      tipo: 'outro',
      titulo: `Passeio ${d}`,
      inicio: { local: `2027-01-${d}T15:00`, fuso: 'America/Sao_Paulo' },
    });
  return c;
}
/** O alto do cartão em relação ao que mais há no Roteiro. */
async function ondeEsta(page: Page): Promise<'antes das reservas' | 'depois das reservas' | 'no meio'> {
  await esperarParada(page);
  const topo = async (e: ReturnType<Page['getByTestId']>) => (await e.boundingBox())!.y;
  const c = await topo(cartao(page));
  const outros = [];
  for (const r of await page.locator('[data-testid^="reserva-r"]').all()) outros.push(await topo(r));
  expect(outros.length, 'reservas no Roteiro').toBeGreaterThan(0);
  if (outros.every((y) => c < y)) return 'antes das reservas';
  return outros.every((y) => c > y) ? 'depois das reservas' : 'no meio';
}

for (const [quando, agora, onde] of [
  ['semanas antes', '2026-12-20T12:00', 'antes das reservas'],
  ['na véspera', '2027-01-09T23:30', 'antes das reservas'],
  ['no começo do primeiro dia', '2027-01-10T00:10', 'antes das reservas'],
  ['no fim do primeiro dia', '2027-01-10T23:50', 'antes das reservas'],
  ['no começo do segundo dia', '2027-01-11T00:10', 'depois das reservas'],
  ['no meio da viagem', '2027-01-15T12:00', 'depois das reservas'],
] as const)
  test(`C1: ${quando}, o cartão fica ${onde === 'antes das reservas' ? 'logo abaixo da capa' : 'no fim do Roteiro'}`, async ({
    page,
  }) => {
    await page.clock.setFixedTime(new Date(`${agora}:00-03:00`));
    await abrir(page, comReservas, ROTEIRO);
    await expect(cartao(page)).toHaveCount(1);
    await expect(cartao(page)).toContainText('Faltam 2 para você e 1 do grupo');
    await esperarLeitura(page);
    expect(await ondeEsta(page)).toBe(onde);
    if (onde === 'antes das reservas') {
      // Logo abaixo: entre a capa (o nome da viagem) e o cartão, nada mais do Roteiro.
      const [t, c] = [(await page.getByTestId('titulo-viagem').boundingBox())!, (await cartao(page).boundingBox())!];
      expect(c.y).toBeGreaterThan(t.y);
      const entre = await page
        .locator('[data-testid^="dia-"], [data-testid^="faixa-"], [data-testid^="proxima-"]')
        .evaluateAll(
          (es, y) => es.filter((e) => e.getBoundingClientRect().top < y).map((e) => e.outerHTML.slice(0, 80)),
          c.y,
        );
      expect(entre).toEqual([]);
    }
  });

for (const [quando, agora] of [
  ['antes da viagem', '2027-01-05T12:00:00-03:00'],
  ['no segundo dia', '2027-01-11T12:00:00-03:00'],
] as const)
  test(`C1: ${quando}, o cartão aparece na viagem vazia, com as reservas carregando e com erro nelas, e abre o checklist`, async ({
    page,
  }) => {
    await semFundo(page);
    await page.clock.setFixedTime(new Date(agora));
    const m = await simularF19(page);
    await page.goto(ROTEIRO);
    await expect(cartao(page), 'viagem vazia').toContainText('Faltam 2 para você');
    await esperarLeitura(page);

    const soltar = m.segurar(LISTA);
    m.regra(LISTA, E500, 'resposta', 1);
    await page.goto(ROTEIRO);
    await expect(cartao(page), 'reservas carregando').toContainText('Faltam 2 para você');
    soltar();
    await esperarLeitura(page);
    await expect(cartao(page), 'erro nas reservas').toContainText('Faltam 2 para você');
    await cartao(page).click();
    await noCaminho(page, TELA);
    await expect(circulo(page, 'pass')).toBeVisible();
  });

for (const [quando, agora] of [
  ['antes da viagem', '2027-01-05T12:00:00-03:00'],
  ['durante a viagem', '2027-01-13T12:00:00-03:00'],
] as const)
  for (const como of ['botão', 'gesto'] as const)
    test(`C1: ${quando}, voltar pelo ${como} cai no Roteiro na mesma rolagem`, async ({ page }) => {
      await page.clock.setFixedTime(new Date(agora));
      await abrir(page, comReservas, ROTEIRO);
      await esperarLeitura(page);
      await cartao(page).scrollIntoViewIfNeeded();
      const antes = await rolagem(page, quando === 'antes da viagem' ? 60 : Infinity);
      expect(antes).toBeGreaterThan(0);
      await cartao(page).click();
      await expect(circulo(page, 'pass')).toBeVisible();
      await esperarLeitura(page);
      if (como === 'botão') await page.getByTestId('voltar-ao-roteiro').click();
      else await page.goBack();
      await noCaminho(page, ROTEIRO);
      await expect(cartao(page)).toBeVisible();
      await expect.poll(async () => Math.abs((await rolagem(page)) - antes), 'rolagem').toBeLessThanOrEqual(2);
      // O voltar seguinte não reabre o checklist.
      await esperarLeitura(page);
      expect(Math.abs((await rolagem(page)) - antes)).toBeLessThanOrEqual(2);
    });

test('C1: aberto direto pelo endereço, "‹ Roteiro" leva ao Roteiro', async ({ page }) => {
  await abrir(page);
  await page.getByTestId('voltar-ao-roteiro').click();
  await noCaminho(page, ROTEIRO);
  await expect(cartao(page)).toBeVisible();
});

test('C18: o cartão com nada faltando, sem itens, carregando e com erro; o erro não impede o Roteiro', async ({
  page,
}) => {
  const m = await simularF19(page, (m) => {
    const c = cena(m);
    m.reserva(c.praia, c.ana, {
      id: 'r1',
      titulo: 'Voo',
      inicio: { local: '2027-01-12T10:00', fuso: 'Europe/London' },
    });
    for (const i of m.itens) i.marcas = i.alcance === 'grupo' ? ['bia'] : ['ana'];
  });
  await page.goto(ROTEIRO);
  await expect(cartao(page)).toContainText('Tudo pronto');
  m.itens = [];
  await page.goto(ROTEIRO);
  await expect(cartao(page)).toContainText('Documentos, mala e o que falta resolver');
  await expect(cartao(page)).not.toContainText('Tudo pronto');

  const soltar = m.segurar(LER);
  m.regra(LER, E500, 'resposta', 1);
  await page.goto(ROTEIRO);
  await expect(page.getByTestId('reserva-r1')).toBeVisible();
  await expect(cartao(page)).toContainText('Checklist');
  await expect(cartao(page)).not.toContainText(/Tudo pronto|Documentos|Falta/);
  soltar();
  await esperarLeitura(page);
  await expect(cartao(page)).toHaveText(/^\s*Checklist\s*$/);
  await expect(page.getByTestId('reserva-r1')).toBeVisible();
  await expect(erro(page)).toHaveCount(0);
  await expect(page.getByText(DESATUALIZADA)).toHaveCount(0);
});

test('Cartão: cada viagem mostra o seu; o que marco no checklist muda o cartão', async ({ page }) => {
  await abrir(page);
  await circulo(page, 'pass').click();
  await circulo(page, 'rem').click();
  await page.getByTestId('voltar-ao-roteiro').click();
  await expect(cartao(page)).toContainText(/1 do grupo/);
  await expect(cartao(page)).not.toContainText('para você');
  await irParaSerra(page);
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Serra');
  await expect(cartao(page)).toContainText('Documentos, mala e o que falta resolver');
});

test.describe('C22b: releitura', () => {
  const comRelogio = async (page: Page, caminho: string) => {
    await page.clock.install({ time: new Date('2027-01-05T12:00:00-03:00') });
    const m = await abrir(page, undefined, caminho);
    await esperarLeitura(page);
    return m;
  };
  const fora = (page: Page, segundos: number, fazer: () => void) =>
    irEVoltar(page, async () => {
      fazer();
      await page.clock.fastForward(segundos * 1000);
    });

  test('C22b: no checklist, o que a Bia mudou aparece na volta depois de 60 s e em "Atualizar"', async ({ page }) => {
    const m = await comRelogio(page, TELA);
    await fora(page, 61, () => void (m.itemPorId('carro')!.marcas = ['bia']));
    await expect(circulo(page, 'carro')).toBeChecked();
    m.itemPorId('carro')!.texto = 'Carro com cadeirinha';
    await page.getByTestId('atualizar').click();
    await expect(circulo(page, 'carro')).toContainText('Carro com cadeirinha');
  });

  test('C22b: no Roteiro, o cartão também', async ({ page }) => {
    const m = await comRelogio(page, ROTEIRO);
    await expect(cartao(page)).toContainText('1 do grupo');
    await fora(page, 61, () => void (m.itemPorId('carro')!.marcas = ['bia']));
    await expect(cartao(page)).not.toContainText('do grupo');
    m.itemPorId('carro')!.marcas = [];
    await page.getByTestId('atualizar').click();
    await expect(cartao(page)).toContainText('1 do grupo');
  });

  for (const como of ['volta', 'Atualizar'] as const)
    test(`C22b: só o checklist falha (${como}): o Roteiro não diz que está desatualizado; o checklist, sim, e mantém a lista`, async ({
      page,
    }) => {
      const m = await comRelogio(page, ROTEIRO);
      const reler = async () => {
        const lidas = m.contar(LER);
        if (como === 'volta') await fora(page, 61, () => undefined);
        else await page.getByTestId('atualizar').click();
        await expect.poll(() => m.contar(LER)).toBeGreaterThan(lidas);
        await esperarLeitura(page);
      };
      m.regra(LER, SEM_REDE, 'resposta', 99);
      await reler();
      await expect(page.getByText(DESATUALIZADA)).toHaveCount(0);
      await expect(erro(page)).toHaveCount(0);
      await cartao(page).click();
      await expect(circulo(page, 'pass')).toBeVisible();
      await reler();
      await expect(page.getByText(DESATUALIZADA)).toBeVisible();
      await expect(page.getByTestId('carregar-checklist')).toBeVisible();
      await expect(circulo(page, 'pass')).toBeVisible();
      m.religar();
      await reler();
      await expect(page.getByText(DESATUALIZADA)).toHaveCount(0);
      expect(m.contarEnviados(MARCA)).toBe(0);
    });
});
