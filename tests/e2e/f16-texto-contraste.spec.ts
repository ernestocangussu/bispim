import type { Page } from '@playwright/test';
import { campo, formulario, RESERVAS, simularTexto } from './f16-texto-apoio';
import { esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F16, PR 3b (D14, P258): o campo de data vazio, com e sem foco, com 4,5:1 nos dois temas e nos dois motores. A cor é lida na
// imagem: f16-contraste.ts usa a cor calculada, e a que o WebKit pinta nas partes do campo pode ser outra (P398).

test.use({ serviceWorkers: 'block', deviceScaleFactor: 3 });

interface Parte {
  /** Onde começa, em px do campo. */
  x: number;
  texto: string;
  fundo: string;
  ratio: number;
}

/**
 * Fotografa o campo e mede cada parte do texto (grupo de colunas pintadas) contra o fundo dela. A parte com foco tem fundo
 * próprio: é a cor mais comum nas colunas dela. A cor do texto é o ponto mais distante do fundo: com 3 px por px, o miolo do
 * traço tem a cor cheia, e as bordas suavizadas ficam entre as duas.
 */
async function medir(page: Page, id: string): Promise<Parte[]> {
  await esperarParada(page);
  const foto = (await page.getByTestId(id).screenshot()).toString('base64');
  // Numa página limpa: a CSP do app não deixa ler a imagem.
  const limpa = await page.context().newPage();
  try {
    return await limpa.evaluate(async (foto) => {
      const bytes = Uint8Array.from(atob(foto), (c) => c.charCodeAt(0));
      const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const g = new OffscreenCanvas(img.width, img.height).getContext('2d', { willReadFrequently: true })!;
      g.drawImage(img, 0, 0);
      // Só o miolo: sem a borda do campo nem, à direita, o ícone do calendário.
      const [x0, y0] = [24, Math.round(img.height * 0.2)];
      const [w, h] = [Math.round(img.width * 0.6), Math.round(img.height * 0.6)];
      const d = g.getImageData(x0, y0, w, h).data;
      type Cor = [number, number, number];
      const cor = (x: number, y: number): Cor => {
        const i = 4 * (y * w + x);
        return [d[i]!, d[i + 1]!, d[i + 2]!];
      };
      const lum = (c: Cor) => {
        const [r, v, b] = c.map((k) => (k / 255 <= 0.04045 ? k / 255 / 12.92 : ((k / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r! + 0.7152 * v! + 0.0722 * b!;
      };
      const razao = (a: Cor, b: Cor) => {
        const [p, q] = [lum(a), lum(b)];
        return (Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05);
      };
      const maisComum = (de: number, ate: number): Cor => {
        const n = new Map<string, number>();
        for (let x = de; x < ate; x++)
          for (let y = 0; y < h; y++) n.set(cor(x, y).join(), (n.get(cor(x, y).join()) ?? 0) + 1);
        return [...n]
          .sort((a, b) => b[1] - a[1])[0]![0]
          .split(',')
          .map(Number) as Cor;
      };
      const campo = maisComum(0, w);
      const difere = (a: Cor, b: Cor) => a.some((k, i) => Math.abs(k - b[i]!) > 6);
      const pintada = (x: number) => Array.from({ length: h }, (_, y) => y).some((y) => difere(cor(x, y), campo));
      const partes: Parte[] = [];
      for (let x = 0; x < w; x++) {
        if (!pintada(x)) continue;
        const de = x;
        while (x < w && pintada(x)) x++;
        const fundo = maisComum(de, x);
        let texto = fundo;
        for (let i = de; i < x; i++)
          for (let y = 0; y < h; y++) if (razao(cor(i, y), fundo) > razao(texto, fundo)) texto = cor(i, y);
        partes.push({
          x: Math.round((x0 + de) / 3),
          texto: texto.join(),
          fundo: fundo.join(),
          ratio: Math.round(razao(texto, fundo) * 100) / 100,
        });
      }
      return partes;
    }, foto);
  } finally {
    await limpa.close();
  }
}

async function abrir(page: Page, tema: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: tema });
  await simularTexto(page);
  await page.goto(RESERVAS);
  await page.getByTestId('nova-reserva').click();
  await expect(formulario(page)).toBeVisible();
}

for (const tema of ['light', 'dark'] as const) {
  test(`D14 (P258): tema ${tema === 'light' ? 'claro' : 'escuro'}: a data vazia, sem e com foco, tem 4,5:1 na imagem`, async ({
    page,
  }) => {
    await abrir(page, tema);
    for (const id of ['campo-inicio-data', 'campo-fim-data'])
      for (const foco of [false, true]) {
        await (foco ? page.getByTestId(id) : campo(page, 'titulo')).focus();
        await expect(page.getByTestId(id)).toHaveValue('');
        const partes = await medir(page, id);
        expect(partes.length, `${id}: dia, mês e ano medidos`).toBeGreaterThanOrEqual(3);
        for (const p of partes)
          expect.soft(p.ratio, `${id}, ${foco ? 'com' : 'sem'} foco, ${JSON.stringify(p)}`).toBeGreaterThanOrEqual(4.5);
      }
  });
}

test('D14: controle: a medida acusa um texto apagado que só a imagem mostra', async ({ page }) => {
  await abrir(page, 'light');
  await page.evaluate(() => {
    // Folha construída: a CSP do app recusa <style> no documento.
    const f = new CSSStyleSheet();
    f.replaceSync(
      ['day', 'month', 'year']
        .map(
          (x) =>
            `::-webkit-datetime-edit-${x}-field { color: #aaa !important; -webkit-text-fill-color: #aaa !important; }`,
        )
        .join(' '),
    );
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, f];
  });
  await campo(page, 'titulo').focus();
  expect(Math.min(...(await medir(page, 'campo-fim-data')).map((p) => p.ratio))).toBeLessThan(3);
});
