import type { Page } from '@playwright/test';
import {
  abrirComCapa,
  abrirDialogo,
  botao,
  capaTela,
  dialogo,
  escolherCidade,
  imagemTela,
  mapaPronto,
  mostraCapa,
  webpLiso,
} from './f16-capa-apoio';
import type { MundoF10 } from './f10-apoio';
import { alturasDosControles, conferirDentroDaTela, type ViagemSim } from './f14-tela-apoio';
import { descoberto } from './f16-apoio';
import { aumentar } from './f05-largura-apoio';
import { contrastes } from './f16-contraste';
import { esperarLeitura } from './f16-navegar';
import { expect, test } from './helpers';

// F16, PR 4b, o que depende da largura: contraste sobre uma imagem toda branca (M21), o crédito sem cobrir nada (M16 e B2),
// as marcas do recorte (M3) e o diálogo nas larguras do computador. iPhone com 393 px (iphone-pro) e 440 px (iphone-pro-max);
// computador com 899, 900 e 1280 px. API simulada e mapa interceptado; tudo inventado.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });

const ehIphone = () => test.info().project.name !== 'desktop';
const soNoComputador = () => test.skip(ehIphone(), 'o diálogo só existe no computador');
const NOMES = {
  curto: 'Praia',
  longo: 'Viagem de fim de ano com toda a família pelo litoral em 2027',
  largo: 'W'.repeat(60),
};
const BRANCA = webpLiso([255, 255, 255]);
/** 20 pessoas: a Ana, a Bia e mais 18, com nomes no limite. */
const vinte = (m: MundoF10, v: ViagemSim) => {
  for (const l of 'CDEFGHIJKLMNOPQRST') v.ativos.push(m.pessoa(l + 'm'.repeat(59)).id);
};
const abrir = (page: Page, nome: string) =>
  abrirComCapa(page, {
    iphone: ehIphone(),
    nome,
    mais: (m, v) => {
      v.nome = nome;
      vinte(m, v);
    },
    capas: (c, v) => void c.por(v, { claro: BRANCA, escuro: BRANCA }),
  });
/** As larguras do projeto: a do aparelho, no iPhone; as três do computador. */
const larguras = () => (ehIphone() ? [test.info().project.use.viewport!.width] : [899, 900, 1280]);

// ---------------------------------------------------------------------------------------------------------------------
for (const tema of ['light', 'dark'] as const)
  test(`M21: tema ${tema === 'light' ? 'claro' : 'escuro'}, sobre uma imagem toda branca: nome, datas e crédito com 4,5:1; contagem e avatares na régua`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: tema });
    if (!ehIphone()) await page.setViewportSize({ width: 1280, height: 1000 });
    const { v, c } = await abrir(page, NOMES.curto);
    for (const nome of [NOMES.curto, NOMES.longo])
      for (const largura of larguras()) {
        if (!ehIphone()) await page.setViewportSize({ width: largura, height: 1000 });
        v.nome = nome;
        await page.reload();
        await expect(page.getByTestId('titulo-viagem')).toHaveText(nome);
        await esperarLeitura(page);
        await mostraCapa(page, c.da('v1')!.id, tema === 'light' ? 'claro' : 'escuro');
        // Controle: a imagem branca está mesmo à vista, no alto da capa.
        expect(await imagemTela(page).evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(1200);
        // Os avatares são enfeite para o leitor de tela, mas são texto que se vê.
        await capaTela(page)
          .locator('[aria-hidden="true"]')
          .evaluateAll((es) => es.filter((e) => e.textContent.trim()).forEach((e) => e.removeAttribute('aria-hidden')));
        const ms = await contrastes(page);
        const partes = {
          nome: ms.filter((x) => x.dono === 'titulo-viagem'),
          datas: ms.filter((x) => x.o === '12 a 21 de junho de 2027'),
          crédito: ms.filter((x) => x.dono === 'credito-capa'),
          contagem: ms.filter((x) => x.dono === 'contagem'),
          avatares: ms.filter((x) => x.dono === 'capa-viagem' && /^([A-Z]|\+16)$/.test(x.o)),
        };
        const rotulo = `${largura} px, ${nome.slice(0, 12)}`;
        for (const [parte, x] of Object.entries(partes)) {
          expect(x.length, `${rotulo}: ${parte} medido`).toBeGreaterThan(0);
          const minimo = ['nome', 'datas', 'crédito'].includes(parte) ? 4.5 : null;
          expect
            .soft(
              x.filter((m) => m.ratio < (minimo ?? m.minimo)).map((m) => `${m.o}: ${m.ratio} em ${m.fundo}`),
              `${rotulo}: ${parte}`,
            )
            .toEqual([]);
        }
      }
  });

// ---------------------------------------------------------------------------------------------------------------------
for (const letra of [100, 125] as const)
  for (const nome of ['longo', 'largo'] as const)
    test(`B2 e M16: nome ${nome} de 60 caracteres e 20 pessoas, letra em ${letra}%: o crédito não cobre nome, datas, contagem nem avatares`, async ({
      page,
    }) => {
      test.skip(letra === 125 && !ehIphone(), 'a letra grande é do iPhone');
      if (!ehIphone()) await page.setViewportSize({ width: 1280, height: 1000 });
      const { c } = await abrir(page, NOMES[nome]);
      await mostraCapa(page, c.da('v1')!.id);
      if (letra !== 100) await aumentar(page, letra);
      for (const largura of larguras()) {
        if (!ehIphone()) await page.setViewportSize({ width: largura, height: 1000 });
        const capa = capaTela(page);
        const credito = capa.getByTestId('credito-capa');
        const mais = capa.getByText('+16', { exact: true });
        await expect(mais).toBeVisible();
        const avatares = capa.getByText(/^[A-Z]$/).filter({ visible: true });
        const links = await credito.locator('a').all();
        expect(links).toHaveLength(2);
        // Com o nome em cinco linhas, o crédito pode ficar abaixo da tela: a pessoa rola até ele.
        await credito.evaluate((e) => e.scrollIntoView({ block: 'center' }));
        for (const [i, l] of links.entries()) await descoberto(l, `${largura} px: link ${i}`);
        const caixas = [];
        for (const [id, alvo] of [
          ['crédito', credito],
          ['nome', capa.getByTestId('titulo-viagem')],
          ['datas', capa.getByText('12 a 21 de junho de 2027')],
          ['contagem', capa.getByTestId('contagem')],
          ['primeiro avatar', avatares.first()],
          ['+16', mais],
        ] as const)
          caixas.push({ id, ...(await alvo.boundingBox())! });
        const [p, ...outros] = caixas as [(typeof caixas)[0], ...typeof caixas];
        const dentro = (await capa.boundingBox())!;
        expect(p.x, 'crédito: esquerda').toBeGreaterThanOrEqual(dentro.x);
        expect(p.x + p.width, 'crédito: direita').toBeLessThanOrEqual(dentro.x + dentro.width);
        expect(p.y + p.height, 'crédito: fim').toBeLessThanOrEqual(dentro.y + dentro.height);
        for (const q of outros)
          expect(
            p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height,
            `${largura} px: crédito x ${q.id} ${JSON.stringify([p, q])}`,
          ).toBe(false);
        await conferirDentroDaTela(page, `${largura} px`);
      }
    });

// ---------------------------------------------------------------------------------------------------------------------
test('M3: as marcas do recorte são o que cada tela mostra da imagem', async ({ page }) => {
  soNoComputador();
  await page.setViewportSize({ width: 1280, height: 900 });
  const { c } = await abrirComCapa(page, { capas: (c, v) => void c.por(v) });
  await mostraCapa(page, c.da('v1')!.id);
  /** A parte da imagem de 1200x860 à vista: fração da largura e da altura, e onde começa (`cover`, 50% e 25%). */
  const aVista = () =>
    imagemTela(page).evaluate((e: HTMLImageElement) => {
      const r = e.getBoundingClientRect();
      const escala = Math.max(r.width / 1200, r.height / 860);
      const [w, h] = [r.width / (1200 * escala), r.height / (860 * escala)];
      return { w, h, x: (1 - w) / 2, y: (1 - h) / 4, posicao: getComputedStyle(e).objectPosition };
    });
  const computador = await aVista();
  expect(computador.posicao).toBe('50% 25%');
  await abrirDialogo(page);
  await mapaPronto(page);
  const marca = (nome: string) =>
    botao(page, 'previa-capa')
      .getByText(nome, { exact: true })
      .evaluate((e) => {
        const [m, p] = [e.parentElement!, e.closest('[data-testid="previa-capa"]')!].map((x) =>
          x.getBoundingClientRect(),
        );
        return {
          w: m!.width / p!.width,
          h: m!.height / p!.height,
          x: (m!.left - p!.left) / p!.width,
          y: (m!.top - p!.top) / p!.height,
        };
      });
  const marcas = { computador: await marca('Computador'), iphone: await marca('iPhone') };
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/viagens/v1');
  await mostraCapa(page, c.da('v1')!.id);
  const iphone = await aVista();
  expect(iphone.posicao).toBe('50% 25%');
  for (const [onde, real, m] of [
    ['computador', computador, marcas.computador],
    ['iPhone', iphone, marcas.iphone],
  ] as const)
    for (const k of ['w', 'h', 'x', 'y'] as const)
      expect.soft(Math.abs(real[k] - m[k]), `${onde}, ${k}: tela ${real[k]}, marca ${m[k]}`).toBeLessThan(0.05);
});

for (const [largura, altura] of [
  [899, 700],
  [1280, 720],
] as const)
  for (const tema of ['light', 'dark'] as const)
    test(`Diálogo a ${largura}x${altura}, tema ${tema}: cabe na tela, com 44 px, contraste e Salvar ao alcance`, async ({
      page,
    }) => {
      soNoComputador();
      await page.emulateMedia({ colorScheme: tema });
      await page.setViewportSize({ width: largura, height: altura });
      await abrirComCapa(page, { capas: (c, v) => void c.por(v) });
      await abrirDialogo(page);
      await botao(page, 'cidade-capa').fill('Vila');
      await botao(page, 'buscar-cidade').click();
      await expect(botao(page, 'cidade-2')).toBeVisible();
      for (const passo of ['cidades', 'mapa'] as const) {
        if (passo === 'mapa') await escolherCidade(page);
        await conferirDentroDaTela(page, passo);
        const ids = await dialogo(page)
          .locator('button, input')
          .evaluateAll((es) => es.map((e) => (e as HTMLElement).dataset.testid));
        expect((await alturasDosControles(page)).filter((a) => ids.includes(a.id) && a.altura < 43.99)).toEqual([]);
        // O que está rolado para trás do pé do diálogo não se vê: fica de fora.
        const pe = (await botao(page, 'salvar-capa').boundingBox())!.y;
        const ruins = (await contrastes(page)).filter(
          (x) => x.ratio < x.minimo && (x.fim < pe || ['salvar-capa', 'remover-capa'].includes(x.dono)),
        );
        expect(
          ruins.map((x) => `${x.o}: ${x.ratio}`),
          passo,
        ).toEqual([]);
      }
      await botao(page, 'salvar-capa').scrollIntoViewIfNeeded();
      await expect(botao(page, 'salvar-capa')).toBeInViewport({ ratio: 1 });
    });
