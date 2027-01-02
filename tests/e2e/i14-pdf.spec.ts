import type { Page } from '@playwright/test';
import { AGORA } from './f16-apoio';
import { comAnexos, detalhe, pagina, paginaDesenhada, pareceCom, pdf, PNG, visor } from './f16-anexos-apoio';
import { expect, test } from './helpers';
import { prenderArquivo, SEM_PROGRESSO_MS, tocarEReceberLeitor } from './i14-apoio';
import {
  corEm,
  estragarDesenho,
  incompletas,
  INCOMPLETA,
  paginasIncompletas,
  pdfComCmap,
  pdfComPaginaPerdida,
  pdfComPostScript,
  pdfDe,
  SEM_IMAGEM,
  semImagem,
  type Peca,
} from './i14-pdf-apoio';

// I14, PR 2, o PDF no iPhone: página em que faltou uma parte ou que não pôde ser desenhada (K5), e PDFs que pedem mais arquivos
// ao leitor (K11). API simulada, com o leitor de verdade e o relógio adiantado. O aviso nas larguras: i14-pdf-largura.spec.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });

const DECODIFICADORES = '**/wasm/*';
/** As letras, menos a da primeira página (Helvetica, que o leitor troca por Liberation Sans). */
const OUTRAS_LETRAS = /\/standard_fonts\/(?!.*(Sans|Helv))/;
const BRANCO = [255, 255, 255];
const VERMELHO = [220, 30, 30];
const AZUL = [0, 0, 255];

async function abrirPdf(page: Page, arquivo: Buffer) {
  await page.clock.install({ time: AGORA });
  const cena = await comAnexos(page, { 'x.pdf': arquivo, 'mapa.png': PNG });
  const abrir = async () => {
    await cena.botao('x.pdf').click();
    await paginaDesenhada(page, 1);
  };
  return { ...cena, abrir };
}
const ver = (page: Page, n: number) => pagina(page, n).scrollIntoViewIfNeeded();

// ---------------------------------------------------------------------------------------------------------------------
test.describe('K5: faltou uma parte da página', () => {
  /** [o que falta, páginas, arquivos segurados, em quais páginas falta] */
  const CASOS: [string, Peca[][], string | RegExp, number[]][] = [
    ['a imagem da página 2', [[], ['jp2'], [], []], DECODIFICADORES, [2]],
    ['a mesma imagem, nas páginas 2 e 3', [[], ['jp2'], ['jp2'], []], DECODIFICADORES, [2, 3]],
    ['a imagem JBIG2 da página 2', [[], ['jbig2'], [], []], DECODIFICADORES, [2]],
    ['o molde JBIG2 da página 2', [[], ['molde'], [], []], DECODIFICADORES, [2]],
    ['a letra da página 2', [[], ['fonte'], [], []], OUTRAS_LETRAS, [2]],
  ];
  for (const [nome, paginas, arquivos, faltam] of CASOS)
    for (const modo of ['erro', 'presa'] as const)
      test(`K5: ${nome} não chega (${modo === 'erro' ? 'erro' : 'presa por 20 s'}): o desenho fica, com o aviso embaixo da folha, e as outras páginas aparecem`, async ({
        page,
      }) => {
        const { abrir } = await abrirPdf(page, pdfDe(...paginas));
        // Uma peça presa pode ser pedida de novo de outro jeito: a contagem é "pelo menos um".
        let pedidos = 0;
        await page.route(arquivos, (r) => {
          pedidos++;
          return modo === 'erro' ? r.abort() : undefined;
        });
        await abrir();
        await ver(page, 2);
        await expect.poll(() => pedidos, 'a peça foi pedida').toBeGreaterThan(0);
        if (modo === 'presa') {
          await page.clock.fastForward(SEM_PROGRESSO_MS - 1_000);
          await page.waitForTimeout(200);
          await expect(incompletas(page), 'aos 19 s, ainda espera').toHaveCount(0);
          await expect(semImagem(page)).toHaveCount(0);
          await page.clock.fastForward(1_300);
        }
        for (const n of faltam) {
          await ver(page, n);
          const d = await paginaDesenhada(page, n);
          if (arquivos === DECODIFICADORES) pareceCom(d.pe, BRANCO, `montagem: a imagem da página ${n} faltou`);
          await expect.poll(() => paginasIncompletas(page), `aviso da página ${n}`).toContain(n);
        }
        await expect(incompletas(page)).toHaveText(faltam.map(() => INCOMPLETA));
        for (let n = 1; n <= paginas.length; n++) {
          await ver(page, n);
          await paginaDesenhada(page, n);
        }
        expect(await paginasIncompletas(page), 'só nas páginas em que falta').toEqual(faltam);
        await expect(semImagem(page)).toHaveCount(0);
      });

  test('K5: controle: com a rede boa, imagens e letra aparecem, sem aviso nenhum', async ({ page }) => {
    const { abrir } = await abrirPdf(page, pdfDe([], ['jp2'], ['jbig2'], ['fonte']));
    await abrir();
    for (const [n, pe] of [
      [2, VERMELHO],
      [3, [0, 0, 0]],
      [4, BRANCO],
    ] as const) {
      await ver(page, n);
      await paginaDesenhada(page, n);
      pareceCom(await corEm(page, n, 160, 160), pe, `pé da página ${n}`);
    }
    await page.clock.fastForward(SEM_PROGRESSO_MS + 1_000);
    await page.waitForTimeout(200);
    await expect(incompletas(page)).toHaveCount(0);
    await expect(semImagem(page)).toHaveCount(0);
  });

  test('K5: "Feche e abra de novo": com a rede de volta, a página aparece inteira, sem o aviso', async ({ page }) => {
    const { abrir } = await abrirPdf(page, pdfDe([], ['jp2'], []));
    const d = await prenderArquivo(page, DECODIFICADORES);
    await abrir();
    await ver(page, 2);
    await expect.poll(() => d.pedidos).toBeGreaterThan(0);
    await page.clock.fastForward(SEM_PROGRESSO_MS + 300);
    await expect(incompletas(page)).toHaveCount(1);
    d.presa = false;
    await page.getByTestId('fechar-visor').click();
    await expect(visor(page)).toHaveCount(0);
    await abrir();
    await ver(page, 2);
    pareceCom((await paginaDesenhada(page, 2)).pe, VERMELHO, 'a imagem');
    await expect(incompletas(page)).toHaveCount(0);
  });

  for (const [nome, peca] of [
    ['o molde de dentro de um formulário', 'moldeNoFormulario'],
    ['o molde de uma letra Type3', 'moldeNaLetra'],
  ] as const)
    test(`K5: ${nome} não chega (erro): o desenho fica, com o aviso; com a rede boa, ele aparece`, async ({ page }) => {
      const { abrir } = await abrirPdf(page, pdfDe([], [peca], []));
      let falhar = true;
      await page.route(DECODIFICADORES, (r) => (falhar ? r.abort() : r.continue()));
      await abrir();
      await ver(page, 2);
      pareceCom((await paginaDesenhada(page, 2)).pe, BRANCO, 'montagem: o molde faltou');
      await expect(incompletas(page)).toHaveText([INCOMPLETA]);
      expect(await paginasIncompletas(page)).toEqual([2]);
      await expect(semImagem(page)).toHaveCount(0);
      // Controle: o PDF está certo, e o que faltava era mesmo o molde.
      falhar = false;
      await page.getByTestId('fechar-visor').click();
      await expect(visor(page)).toHaveCount(0);
      await abrir();
      await ver(page, 2);
      pareceCom((await paginaDesenhada(page, 2)).pe, AZUL, 'o molde');
      await expect(incompletas(page)).toHaveCount(0);
    });

  // P598: não é só o decodificador que falta: a rede inteira cai com o PDF aberto.
  for (const modo of ['fora', 'presa'] as const)
    test(`K5: a rede inteira ${modo === 'fora' ? 'cai' : 'fica presa'} depois da página 1: as páginas de texto aparecem${modo === 'fora' ? '' : ' antes do prazo'}, e as duas com imagem ficam com o desenho e o aviso`, async ({
      page,
      context,
    }) => {
      const { abrir } = await abrirPdf(page, pdfDe([], ['molde'], ['jp2'], [], [], []));
      // As páginas 2 e 3 são pedidas ao abrir: a rede cai no primeiro pedido de um decodificador.
      let caiu = false;
      let depois = 0;
      await page.route('**/*', async (r) => {
        if (!caiu && r.request().url().includes('/wasm/')) {
          caiu = true;
          if (modo === 'fora') await context.setOffline(true);
        }
        if (!caiu) return r.fallback();
        depois++;
        if (modo === 'fora') return r.abort('internetdisconnected');
      });
      const semAviso = async (n: number) => {
        await ver(page, n);
        await expect(pagina(page, n).locator('canvas').or(semImagem(page)).first()).toBeAttached();
        await expect(semImagem(page), `página ${n}`).toHaveCount(0);
        await paginaDesenhada(page, n);
      };
      await abrir();
      await ver(page, 2);
      await expect.poll(() => depois, 'montagem: a rede caiu com um decodificador pedido').toBeGreaterThan(0);
      if (modo === 'presa') {
        const inicio = await page.evaluate(() => Date.now());
        for (const n of [4, 5, 6]) await semAviso(n);
        const passou = (await page.evaluate(() => Date.now())) - inicio;
        expect(passou, 'as de texto não esperam o prazo da peça').toBeLessThan(SEM_PROGRESSO_MS - 5_000);
        await expect(incompletas(page), 'antes do prazo, nenhum aviso').toHaveCount(0);
        await page.clock.fastForward(SEM_PROGRESSO_MS + 300);
      }
      for (const n of [2, 3, 4, 5, 6]) await semAviso(n);
      for (const n of [2, 3]) {
        await ver(page, n);
        await expect.poll(() => paginasIncompletas(page), `aviso da página ${n}`).toContain(n);
        pareceCom((await paginaDesenhada(page, n)).pe, BRANCO, `montagem: a imagem da página ${n} faltou`);
      }
      for (const n of [1, 6]) await semAviso(n);
      await page.waitForTimeout(500); // tempo de um aviso a mais aparecer
      expect(await paginasIncompletas(page), 'só nas páginas em que falta').toEqual([2, 3]);
      await expect(incompletas(page)).toHaveText([INCOMPLETA, INCOMPLETA]);
    });

  test('K5: sem aviso falso: depois de o decodificador faltar na página 2, uma página só de texto, aberta depois, não tem aviso', async ({
    page,
  }) => {
    const { abrir } = await abrirPdf(page, pdfDe([], ['molde'], [], [], [], [], [], []));
    await page.route(DECODIFICADORES, (r) => r.abort());
    await abrir();
    await ver(page, 2);
    await expect.poll(() => paginasIncompletas(page)).toEqual([2]);
    await expect(pagina(page, 8).locator('canvas'), 'montagem: a página 8 ainda não foi desenhada').toHaveCount(0);
    await ver(page, 8);
    await paginaDesenhada(page, 8);
    await page.waitForTimeout(1_000); // tempo de um aviso aparecer
    expect(await paginasIncompletas(page), 'só a página 2').toEqual([2]);
    await expect(semImagem(page)).toHaveCount(0);
  });

  for (const volta of [false, true])
    test(`K5: o decodificador falha por erro já na primeira página: ela abre com o aviso (F20, C30); na página 2, ${volta ? 'com ele de volta, a imagem aparece, sem aviso' : 'se ele continua faltando, o desenho fica, com o aviso'}`, async ({
      page,
    }) => {
      const { abrir } = await abrirPdf(page, pdfDe(['molde'], ['molde'], []));
      let falhas = 0;
      await page.route(DECODIFICADORES, async (r) => {
        // O visor só aparece com a primeira página pronta: o que vem antes dele é dela, e as outras vêm depois.
        if (volta && (await visor(page).count())) return r.continue();
        falhas++;
        return r.abort();
      });
      await abrir();
      expect(falhas, 'montagem: o decodificador falhou na primeira página').toBeGreaterThan(0);
      pareceCom((await paginaDesenhada(page, 1)).pe, BRANCO, 'montagem: a imagem da página 1 faltou');
      await ver(page, 2);
      pareceCom((await paginaDesenhada(page, 2)).pe, volta ? AZUL : BRANCO, 'página 2');
      await expect(incompletas(page)).toHaveText(volta ? [INCOMPLETA] : [INCOMPLETA, INCOMPLETA]);
      await ver(page, 3);
      await paginaDesenhada(page, 3);
      await page.waitForTimeout(500); // tempo de um aviso aparecer
      expect(await paginasIncompletas(page)).toEqual(volta ? [1] : [1, 2]);
      await expect(semImagem(page)).toHaveCount(0);
    });

  test('K5: na primeira página, o erro de uma imagem não impede de abrir: o PDF abre, com o aviso só nela (F20, C30)', async ({
    page,
  }) => {
    // Presa na primeira página: "Sem conexão", em i14-leituras.spec.ts (L12).
    const { abrir } = await abrirPdf(page, pdfDe(['jp2'], []));
    await page.route(DECODIFICADORES, (r) => r.abort());
    await abrir();
    await ver(page, 2);
    await paginaDesenhada(page, 2);
    await expect(incompletas(page)).toHaveText([INCOMPLETA]);
    expect(await paginasIncompletas(page)).toEqual([1]);
    await expect(semImagem(page)).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('K5: a página não pôde ser desenhada', () => {
  test('K5: a última página não existe no arquivo: o aviso fica no lugar dela, e as outras aparecem', async ({
    page,
  }) => {
    const { abrir } = await abrirPdf(page, pdfComPaginaPerdida());
    await abrir();
    await ver(page, 3);
    await expect(pagina(page, 3).getByTestId('pagina-sem-imagem')).toHaveText(SEM_IMAGEM);
    for (const n of [1, 2]) {
      await ver(page, n);
      await paginaDesenhada(page, n);
    }
    await expect(semImagem(page)).toHaveCount(1);
    await expect(incompletas(page)).toHaveCount(0);
  });

  for (const modo of ['falha', 'trava'] as const)
    test(`K5: o desenho ${modo === 'falha' ? 'falha' : 'trava por 20 s, sem peça pendente'}: o aviso fica no lugar da página, e as já desenhadas continuam`, async ({
      page,
    }) => {
      const { abrir } = await abrirPdf(page, pdf({ paginas: 8 }));
      const estragar = estragarDesenho(page);
      await abrir();
      await ver(page, 2);
      await paginaDesenhada(page, 2);
      await estragar(modo);
      await ver(page, 6);
      const aviso = pagina(page, 6).getByTestId('pagina-sem-imagem');
      if (modo === 'trava') {
        await page.waitForTimeout(500); // o desenho da página 6 começa
        await page.clock.fastForward(SEM_PROGRESSO_MS - 1_000);
        await page.waitForTimeout(200);
        await expect(aviso, 'aos 19 s, ainda espera').toHaveCount(0);
        await page.clock.fastForward(1_300);
      }
      await expect(aviso).toHaveText(SEM_IMAGEM);
      await expect(incompletas(page)).toHaveCount(0);
      await expect(visor(page)).toBeVisible();
    });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('K11: PDFs que pedem mais do leitor', () => {
  const CMAPS = '**/cmaps/*';

  test('K11: letra asiática que não vem no arquivo: o leitor pede o cMap, e o texto aparece', async ({ page }) => {
    const { abrir } = await abrirPdf(page, pdfComCmap());
    const c = await prenderArquivo(page, CMAPS);
    c.presa = false;
    await abrir(); // confere o texto, pelos pontos escuros no alto
    expect(c.pedidos, 'o cMap foi pedido').toBeGreaterThan(0);
    await expect(incompletas(page)).toHaveCount(0);
  });

  test('K11: com o cMap preso, a leitura termina aos 20 s: "Sem conexão", o botão volta, os outros anexos abrem; com a rede boa, o PDF abre', async ({
    page,
  }) => {
    const { botao, abrir } = await abrirPdf(page, pdfComCmap());
    const parado = await botao('x.pdf').innerText();
    const c = await prenderArquivo(page, CMAPS);
    await tocarEReceberLeitor(page, botao('x.pdf'));
    await expect.poll(() => c.pedidos, 'o cMap foi pedido').toBeGreaterThan(0);
    await page.clock.fastForward(SEM_PROGRESSO_MS - 1_000);
    await page.waitForTimeout(200);
    await expect(botao('x.pdf'), 'aos 19 s, ainda espera').not.toHaveText(parado);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    await page.clock.fastForward(1_200);
    await expect(detalhe(page).getByTestId('erro')).toHaveText('Sem conexão');
    await expect(botao('x.pdf')).toHaveText(parado);
    await expect(visor(page)).toHaveCount(0);
    await botao('mapa.png').click();
    await expect(visor(page).locator('img')).toBeVisible();
    await page.getByTestId('fechar-visor').click();
    await expect(visor(page)).toHaveCount(0);
    c.presa = false;
    await abrir();
  });

  test('K11: função PostScript: a cor do quadro e o degradê saem certos', async ({ page }) => {
    const { abrir } = await abrirPdf(page, pdfComPostScript());
    await abrir(); // confere a cor do quadro, que sai da função
    pareceCom(await corEm(page, 1, 90, 160), [230, 128, 26], 'degradê: antes da metade');
    pareceCom(await corEm(page, 1, 230, 160), [26, 128, 230], 'degradê: depois da metade');
  });
});
