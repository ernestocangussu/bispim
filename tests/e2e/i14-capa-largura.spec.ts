import type { Page } from '@playwright/test';
import { abrirComCapa, abrirDialogo, botao, dialogo, escolherCidade, mapaPronto } from './f16-capa-apoio';
import { esperarParada } from './f16-navegar';
import { expect as expectBase, test } from './helpers';

// I14, PR 2 (K4, P554), só no computador: a prévia da capa cobre a moldura inteira, sem a linha escura do fundo, também com
// medidas fracionadas, e a imagem salva não depende da janela. Mapa interceptado, todo de uma cor; cidades inventadas.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'o diálogo só existe no computador');
});
// Salvar desenha as duas imagens antes de enviar: sem placa de vídeo, no CI, isso já passou de 5 s.
const expect = expectBase.configure({ timeout: 15_000 });

const luz = ([r, g, b]: number[]) => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
/** A luz dos três primeiros pontos de cada lado da prévia, de fora para dentro, e a do mapa, pela foto da tela. */
async function bordas(page: Page): Promise<{ mapa: number; lados: Record<string, number[]> }> {
  const foto = await botao(page, 'previa-capa').screenshot();
  const limpa = await page.context().newPage();
  try {
    const cores = await limpa.evaluate(async (b64) => {
      const img = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]));
      const [w, h] = [img.width, img.height];
      const g = new OffscreenCanvas(w, h).getContext('2d')!;
      g.drawImage(img, 0, 0);
      const cor = (x: number, y: number) => [...g.getImageData(x, y, 1, 1).data.slice(0, 3)];
      // Longe dos cantos redondos e das marcas do recorte.
      const [x, y] = [Math.round(w * 0.07), Math.round(h * 0.87)];
      const em = (f: (i: number) => number[]) => [0, 1, 2].map(f);
      return {
        mapa: cor(x, y),
        esquerda: em((i) => cor(i, y)),
        direita: em((i) => cor(w - 1 - i, y)),
        alto: em((i) => cor(x, i)),
        baixo: em((i) => cor(x, h - 1 - i)),
      };
    }, foto.toString('base64'));
    const { mapa, ...lados } = cores;
    return {
      mapa: luz(mapa),
      lados: Object.fromEntries(Object.entries(lados).map(([l, cs]) => [l, cs.map(luz)])),
    };
  } finally {
    await limpa.close();
  }
}
/** Quanto o ponto mais escuro das bordas é mais escuro que o mapa. O ponto de fora se mistura com o diálogo, que é claro. */
async function linhaEscura(page: Page): Promise<number> {
  const { mapa, lados } = await bordas(page);
  return Math.max(...Object.values(lados).flatMap((ls) => ls.map((l) => mapa - l)));
}

test('K4: em várias medidas, também fracionadas, a prévia cobre a moldura inteira, sem linha escura', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await abrirComCapa(page, { capas: (c, v) => void c.por(v) });
  await abrirDialogo(page);
  await mapaPronto(page);
  const moldura = botao(page, 'previa-capa');
  const mapa = moldura.locator('canvas');
  const larguras: number[] = [];
  for (const [w, h] of [
    [1280, 900],
    [1280, 720],
    [1013, 807],
    [901, 763],
    [899, 700],
    [640, 811],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    await moldura.scrollIntoViewIfNeeded();
    await esperarParada(page);
    await mapaPronto(page);
    const onde = `${w}x${h}`;
    await expect
      .poll(async () => {
        const [m, c] = [(await moldura.boundingBox())!, (await mapa.boundingBox())!];
        const sobra = [m.x - c.x, m.y - c.y, c.x + c.width - m.x - m.width, c.y + c.height - m.y - m.height];
        return Math.min(...sobra);
      }, `${onde}: o mapa passa dos quatro lados da moldura`)
      .toBeGreaterThan(0);
    expect(await linhaEscura(page), `${onde}: linha escura`).toBeLessThan(6);
    larguras.push((await moldura.boundingBox())!.width);
  }
  expect(new Set(larguras.map(Math.round)).size, `montagem: larguras diferentes: ${larguras}`).toBeGreaterThan(1);
  expect(
    larguras.some((l) => Math.abs(l - Math.round(l)) > 0.1),
    `montagem: alguma fracionada: ${larguras}`,
  ).toBe(true);
  // Controle: com o mapa um pouco para o lado (ele é desenhado maior e reduzido), o fundo aparece, e a medida acusa.
  await mapa.evaluate((e) => void (e.style.translate = '30px'));
  expect(await linhaEscura(page), 'controle').toBeGreaterThan(50);
});

test('K4: a imagem salva é a mesma em qualquer janela: 1200 x 860, só o mapa, sem borda, com o mesmo enquadramento', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { c } = await abrirComCapa(page);
  for (const [w, h] of [
    [1280, 900],
    [640, 811],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    await abrirDialogo(page);
    await escolherCidade(page);
    await botao(page, 'salvar-capa').click();
    await expect(dialogo(page)).toHaveCount(0);
  }
  expect(c.envios).toHaveLength(2);
  const [larga, estreita] = c.envios as [(typeof c.envios)[0], (typeof c.envios)[0]];
  for (const k of ['lat', 'lng', 'larguraKm'] as const) expect(estreita.dados[k], k).toBe(larga.dados[k]);
  expect(larga.dados.larguraKm).toBe(13);
  const limpa = await page.context().newPage();
  for (const [onde, e] of [
    ['janela larga', larga],
    ['janela estreita', estreita],
  ] as const)
    for (const tema of ['claro', 'escuro'] as const) {
      const lida = await limpa.evaluate(async (b64) => {
        const img = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]));
        const g = new OffscreenCanvas(img.width, img.height).getContext('2d')!;
        g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, img.width, img.height).data;
        let diferenca = 0;
        for (let i = 0; i < d.length; i++) diferenca = Math.max(diferenca, Math.abs(d[i]! - d[i % 4]!));
        return { largura: img.width, altura: img.height, diferenca, cor: [...d.slice(0, 4)] };
      }, e[tema].toString('base64'));
      expect(lida, `${onde}, ${tema}`).toMatchObject({ largura: 1200, altura: 860 });
      expect(lida.diferenca, `${onde}, ${tema}: a imagem toda é do mapa`).toBeLessThan(8);
      expect(lida.cor[3], 'sem transparência').toBe(255);
    }
  await limpa.close();
});
