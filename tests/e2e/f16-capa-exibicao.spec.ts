import type { Page } from '@playwright/test';
import {
  abrirComCapa,
  capaTela,
  IMAGEM,
  imagemDe,
  imagemTela,
  mostraCapa,
  naMemoria,
  VIAGEM,
  vigiarCapa,
  type Capas,
} from './f16-capa-apoio';
import type { MundoF10 } from './f10-apoio';
import { ERRO_404, SEM_REDE, type Resp, type ViagemSim } from './f14-tela-apoio';
import { irEVoltar } from './f16-apoio';
import { contrastes } from './f16-contraste';
import { abrirConta, esperarLeitura, irParaGrupo } from './f16-navegar';
import { expect, test } from './helpers';

// F16, PR 4b: a capa com o mapa à vista, no Roteiro do iPhone (iphone-pro) e na Visão geral do computador (desktop): M1, M5
// a M9, M16 e M18, com a API simulada. O diálogo: f16-capa.spec.ts. Cidades e imagens inventadas.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });

const ehIphone = () => test.info().project.name !== 'desktop';
const abrir = (page: Page, o: Parameters<typeof abrirComCapa>[1] = {}) =>
  abrirComCapa(page, { iphone: ehIphone(), ...o });
const comUma = (c: Capas, v: ViagemSim) => void c.por(v);
/** Sai do app por mais de um minuto, para ele reler ao voltar (como nos outros testes do F16). */
const reler = (page: Page, enquanto: () => void = () => undefined) =>
  irEVoltar(page, async () => {
    enquanto();
    await page.clock.fastForward(61_000);
  });
const DARK = { colorScheme: 'dark' } as const;
/** O nome e as datas, legíveis sobre o que estiver atrás. */
async function legivel(page: Page) {
  const ms = (await contrastes(page)).filter((x) => x.dono === 'titulo-viagem' || x.o === '12 a 21 de junho de 2027');
  expect(ms.length).toBeGreaterThanOrEqual(2);
  expect(ms.filter((x) => x.ratio < 4.5)).toEqual([]);
}

// ---------------------------------------------------------------------------------------------------------------------
test('M5: outro membro vê a capa nova ao reler, a troca e a volta à praia', async ({ page }) => {
  const { c, v } = await abrir(page, { eu: 'bia' });
  await expect(imagemTela(page)).toHaveAttribute('data-capa', 'praia');
  for (let i = 0; i < 2; i++) {
    let id = '';
    await reler(page, () => void (id = c.por(v).id));
    await mostraCapa(page, id);
  }
  await reler(page, () => c.porViagem.clear());
  await mostraCapa(page, 'praia');
});

// ---------------------------------------------------------------------------------------------------------------------
test('M6: claro mostra a clara, escuro a escura; só a do modo em uso é baixada, e a atual fica até a outra chegar', async ({
  page,
}) => {
  const vistos = await vigiarCapa(page);
  const { m, c } = await abrir(page, { capas: comUma });
  const { id } = c.da('v1')!;
  await mostraCapa(page, id, 'claro');
  await page.waitForTimeout(500);
  expect(m.contarEnviados(imagemDe('escuro')), 'a outra não é baixada').toBe(0);
  const chegar = m.segurar(imagemDe('escuro'));
  await page.emulateMedia(DARK);
  await expect.poll(() => m.contar(imagemDe('escuro'))).toBe(1);
  await page.waitForTimeout(500);
  await mostraCapa(page, id, 'claro');
  chegar();
  await mostraCapa(page, id, 'escuro');
  // O vigia anota uma vez por quadro, e a troca pode ser lida antes do quadro seguinte (P548): espera a anotação. A lista só
  // cresce, então um vão já anotado reprova. A segunda leitura pega o vão que venha logo depois da troca.
  const desdeAClara = async () => {
    const todos = await vistos();
    return todos.slice(todos.indexOf(`${id} claro`));
  };
  const semVao = [`${id} claro`, `${id} escuro`];
  await expect.poll(desdeAClara, 'sem vão entre as duas').toEqual(semVao);
  await page.waitForTimeout(500);
  expect(await desdeAClara(), 'sem vão depois da troca').toEqual(semVao);
  await page.emulateMedia({ colorScheme: 'light' });
  await mostraCapa(page, id, 'claro');
  expect(await m.contarEnviadosDepois(IMAGEM), 'M8: as duas já estão na memória').toBe(2);
});

test('M6: aberto no modo escuro, só a escura é baixada', async ({ page }) => {
  await page.emulateMedia(DARK);
  const { m, c } = await abrir(page, { capas: comUma });
  await mostraCapa(page, c.da('v1')!.id, 'escuro');
  expect(await m.contarEnviadosDepois(imagemDe('claro'))).toBe(0);
});

for (const [nome, resp] of [
  ['sem internet', SEM_REDE],
  ['503', { status: 503, json: { erro: 'capa_indisponivel' } }],
] as [string, Resp][])
  test(`M6: ao trocar de modo, a outra imagem não chega (${nome}): fica a atual, inteira`, async ({ page }) => {
    const vistos = await vigiarCapa(page);
    const { m, c } = await abrir(page, { capas: comUma });
    const { id } = c.da('v1')!;
    await mostraCapa(page, id, 'claro');
    m.regra(imagemDe('escuro'), resp, 'resposta', 99);
    await page.emulateMedia(DARK);
    await expect.poll(() => m.contar(imagemDe('escuro'))).toBeGreaterThan(0);
    await page.waitForTimeout(3000); // passa da nova tentativa
    await mostraCapa(page, id, 'claro');
    const todos = await vistos();
    expect(todos.slice(todos.indexOf(`${id} claro`))).toEqual([`${id} claro`]);
    await legivel(page);
  });

// ---------------------------------------------------------------------------------------------------------------------
test('M7: enquanto a capa carrega, fundo escuro e texto legível: nem imagem quebrada nem a praia', async ({ page }) => {
  const vistos = await vigiarCapa(page);
  let chegar!: () => void;
  // Sem esperar: a tela só termina de ler quando a imagem chega.
  const abrindo = abrir(page, { capas: comUma, antes: (m) => void (chegar = m.segurar(IMAGEM)) });
  await expect(capaTela(page)).toBeVisible();
  await page.waitForTimeout(500);
  expect(await vistos()).toEqual(['nada']);
  await legivel(page);
  chegar();
  const { c } = await abrindo;
  const { id } = c.da('v1')!;
  await mostraCapa(page, id);
  // Como no M6: espera a anotação do vigia (P548) e relê depois.
  await expect.poll(vistos).toEqual(['nada', `${id} claro`]);
  await page.waitForTimeout(500);
  expect(await vistos()).toEqual(['nada', `${id} claro`]);
});

for (const [nome, vezes] of [
  ['a segunda tentativa dá certo', 1],
  ['falha de novo', 99],
] as const)
  test(`M7: com 503, tenta mais uma vez depois de 2 s: ${nome}`, async ({ page }) => {
    const vistos = await vigiarCapa(page);
    const horas: number[] = [];
    page.on('request', (r) => {
      if (IMAGEM.test(`${r.method()} ${new URL(r.url()).pathname}`)) horas.push(Date.now());
    });
    const { c } = await abrir(page, {
      capas: comUma,
      antes: (m) => m.regra(IMAGEM, { status: 503, json: { erro: 'capa_indisponivel' } }, 'resposta', vezes),
    });
    await expect.poll(() => horas.length, { timeout: 6000 }).toBe(2);
    expect(horas[1]! - horas[0]!).toBeGreaterThan(1800);
    expect(horas[1]! - horas[0]!).toBeLessThan(4000);
    if (vezes === 1) return mostraCapa(page, c.da('v1')!.id, 'claro');
    await page.waitForTimeout(3000);
    expect(horas, 'só mais uma vez').toHaveLength(2);
    expect(await vistos()).toEqual(['nada']);
    await legivel(page);
  });

test('M7: a imagem que não abre (arquivo estragado ou sem internet) não aparece quebrada', async ({ page }) => {
  const vistos = await vigiarCapa(page);
  const { m, c, v } = await abrir(page, {
    capas: (c, v) => void c.por(v, { claro: Buffer.from('RIFF\u0010\u0000\u0000\u0000WEBPVP8 xxxxxxxx', 'latin1') }),
  });
  await expect.poll(() => m.contar(IMAGEM)).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  await expect(imagemTela(page)).toHaveCount(0);
  await legivel(page);
  c.por(v);
  m.regra(IMAGEM, SEM_REDE, 'resposta', 99);
  await page.reload();
  await expect(page.getByTestId('titulo-viagem')).toBeVisible();
  await esperarLeitura(page);
  await page.waitForTimeout(500);
  await expect(imagemTela(page)).toHaveCount(0);
  const todos = await vistos();
  expect(todos.filter((x) => x !== 'nada')).toEqual([]);
});

test('M7: com 404 (a capa acabou de mudar), relê a viagem e mostra a atual', async ({ page }) => {
  let soltar!: () => void;
  let mundo!: { m: MundoF10; c: Capas };
  const abrindo = abrir(page, {
    capas: comUma,
    antes: (m, c) => {
      mundo = { m, c };
      soltar = m.segurar(new RegExp(`${c.da('v1')!.id}/`));
    },
  });
  await expect(capaTela(page)).toBeVisible();
  const { m, c } = mundo;
  await expect.poll(() => m.contar(IMAGEM)).toBe(1);
  const lidas = m.contar(VIAGEM);
  const { id } = c.por(m.viagemPorId('v1')!);
  soltar();
  await abrindo;
  await mostraCapa(page, id);
  expect(m.contar(VIAGEM)).toBeGreaterThan(lidas);
});

test('M7: com 404 e a mesma capa na viagem, não fica pedindo sem parar', async ({ page }) => {
  const vistos = await vigiarCapa(page);
  const { m } = await abrir(page, { capas: comUma, antes: (m) => m.regra(IMAGEM, ERRO_404, 'resposta', 999) });
  await page.waitForTimeout(4000);
  expect(m.contar(VIAGEM), 'releu').toBeGreaterThan(1);
  expect(m.contar(IMAGEM)).toBeLessThanOrEqual(4);
  expect(m.contar(VIAGEM)).toBeLessThanOrEqual(5);
  expect(await vistos()).toEqual(['nada']);
});

// ---------------------------------------------------------------------------------------------------------------------
test('M8: a mesma capa é baixada uma vez, mesmo mudando de aba, relendo e indo a outra viagem', async ({ page }) => {
  const { m, c } = await abrir(page, {
    capas: comUma,
    mais: (m) =>
      void m.viagem({
        id: 'v2',
        nome: 'Serra',
        criador: m.pessoas.get('ana')!,
        dataInicio: '2027-07-01',
        dataFim: '2027-07-05',
      }),
  });
  const { id } = c.da('v1')!;
  await mostraCapa(page, id);
  const principal = ehIphone() ? 'aba-roteiro' : 'aba-geral';
  for (const aba of ['aba-reservas', principal, 'aba-lugares', principal]) await page.getByTestId(aba).click();
  await mostraCapa(page, id);
  const lidas = m.contar(VIAGEM);
  await reler(page);
  await expect.poll(() => m.contar(VIAGEM)).toBeGreaterThan(lidas);
  await esperarLeitura(page);
  await mostraCapa(page, id);
  if (ehIphone()) await page.getByTestId('trocar-viagem').click();
  await page.getByTestId('viagem-v2').click();
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Serra');
  await expect(imagemTela(page)).toHaveAttribute('data-capa', 'praia');
  if (ehIphone()) await page.getByTestId('trocar-viagem').click();
  await page.getByTestId('viagem-v1').click();
  await mostraCapa(page, id);
  expect(await m.contarEnviadosDepois(IMAGEM)).toBe(1);
});

test('M8: sair apaga a imagem da memória', async ({ page }) => {
  const { c } = await abrir(page, { capas: comUma });
  await mostraCapa(page, c.da('v1')!.id);
  const src = (await imagemTela(page).getAttribute('src'))!;
  expect(await naMemoria(page, src), 'controle').toBe(true);
  await abrirConta(page);
  await page.getByTestId('folha').getByTestId('sair').click();
  await expect(page.getByTestId('entrar')).toBeVisible();
  await expect.poll(() => naMemoria(page, src)).toBe(false);
});

test('M8: trocar de conta (em outra aba) apaga a imagem da memória, e a conta nova baixa a dela', async ({ page }) => {
  const { m, c } = await abrir(page, { capas: comUma });
  const { id } = c.da('v1')!;
  await mostraCapa(page, id);
  const src = (await imagemTela(page).getAttribute('src'))!;
  expect(await naMemoria(page, src), 'controle').toBe(true);
  await reler(page, () => m.entrarComo(m.pessoas.get('bia')!));
  await expect(page.getByTestId('status')).toHaveText('Conectado como Bia');
  await expect.poll(() => naMemoria(page, src)).toBe(false);
  await mostraCapa(page, id);
  expect(m.contar(IMAGEM)).toBe(2);
});

// ---------------------------------------------------------------------------------------------------------------------
test('M9 e M16: sem capa, a praia nos dois modos e sem crédito; com capa, o crédito com os dois links', async ({
  page,
}) => {
  const { m, c, v } = await abrir(page);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await mostraCapa(page, 'praia');
    await expect(page.getByTestId('credito-capa')).toHaveCount(0);
  }
  expect(await m.contarEnviadosDepois(IMAGEM)).toBe(0);
  const { id } = c.por(v);
  await page.reload();
  await mostraCapa(page, id);
  const credito = capaTela(page).getByTestId('credito-capa');
  await expect(credito).toHaveText(/^© OpenMapTiles\s*© OpenStreetMap$/);
  expect(await credito.locator('a').evaluateAll((es) => es.map((e) => (e as HTMLAnchorElement).href))).toEqual([
    'https://openmaptiles.org/',
    'https://www.openstreetmap.org/copyright',
  ]);
});

test('M1 e M18: no iPhone não há "Trocar capa", e nada do mapa é baixado', async ({ page }) => {
  test.skip(!ehIphone(), 'no computador: f16-capa.spec.ts');
  const scripts: Promise<string>[] = [];
  const fora: string[] = [];
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (u.protocol !== 'blob:' && u.hostname !== 'localhost') fora.push(u.href);
    if (/\.m?js$/.test(u.pathname)) scripts.push(r.text());
  });
  const { c } = await abrir(page, { capas: comUma });
  await mostraCapa(page, c.da('v1')!.id);
  for (const aba of ['reservas', 'lugares', 'gastos', 'roteiro']) {
    await page.getByTestId(`aba-${aba}`).click();
    await expect(page.getByTestId('trocar-capa')).toHaveCount(0);
  }
  await irParaGrupo(page);
  await expect(page.getByText(/trocar capa/i)).toHaveCount(0);
  const lidos = await Promise.all(scripts);
  expect(lidos.length).toBeGreaterThan(0);
  expect(lidos.filter((t) => t.includes('maplibregl'))).toHaveLength(0);
  expect(fora).toEqual([]);
});
