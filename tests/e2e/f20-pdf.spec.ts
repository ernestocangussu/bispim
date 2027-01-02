import type { Page } from '@playwright/test';
import { comAnexos, corDaPagina, desenho, pagina, paginaDesenhada, pareceCom } from './f16-anexos-apoio';
import { AGORA } from './f16-apoio';
import { abrirConta } from './f16-navegar';
import { abrirApp, comCasa, guardados, LEITOR, semInternet, verGuardados } from './f20-apoio';
import { expect, test } from './helpers';
import { incompletas, INCOMPLETA, paginasIncompletas, pdfComCmap, pdfDe, semImagem, type Peca } from './i14-pdf-apoio';

// F20, PR 3a: o que falta num PDF: o aviso na primeira página (C30) e o leitor incompleto no resumo (C31). O aviso nas outras
// páginas: i14-pdf.spec.ts (K5 da I14).

test.use({ timezoneId: 'America/Sao_Paulo' });

test.describe('C30: falta uma parte da primeira página', () => {
  test.use({ serviceWorkers: 'block' });

  /** Oito páginas: a primeira sai de perto da tela ao rolar até o fim. */
  const so1 = (...pecas: Peca[]) => pdfDe(pecas, [], [], [], [], [], [], []);
  /** As letras, menos a que todas as páginas usam (Helvetica, que o leitor troca por Liberation Sans). */
  const OUTRAS_LETRAS = /\/standard_fonts\/(?!.*(Sans|Helv))/;
  const CASOS: [nome: string, arquivo: Buffer, falta: RegExp | null, paginas: number, comAviso: number[]][] = [
    ['o decodificador da imagem JPEG 2000', so1('jp2'), /\/wasm\//, 8, [1]],
    ['o decodificador da imagem JBIG2', so1('jbig2'), /\/wasm\//, 8, [1]],
    ['a fonte', so1('fonte'), OUTRAS_LETRAS, 8, [1]],
    ['o mapa de letras', pdfComCmap(8), /\/cmaps\//, 8, [1]],
    ['nada: PDF completo, com imagem, molde e fonte', so1('jp2', 'molde', 'fonte'), null, 8, []],
    ['nada: PDF completo, com mapa de letras', pdfComCmap(8), null, 8, []],
  ];
  for (const [nome, arquivo, falta, paginas, comAviso] of CASOS)
    test(`C30: falta ${nome}: ao abrir, ${comAviso.length ? 'a página 1 aparece com o aviso embaixo' : 'nenhum aviso'}, e o mesmo ao rolar até o fim e voltar`, async ({
      page,
    }) => {
      await page.clock.install({ time: AGORA });
      const cena = await comAnexos(page, { 'x.pdf': arquivo });
      let faltas = 0;
      if (falta)
        await page.route(falta, (r) => {
          faltas++;
          return r.abort();
        });
      // Sem o mapa de letras, o texto da página não tem como aparecer: confere só o quadro colorido.
      const pagina1 = async () => {
        if (falta && nome.includes('mapa')) {
          await expect(pagina(page, 1).locator('canvas')).toBeVisible({ timeout: 20_000 });
          await expect.poll(() => desenho(pagina(page, 1)), 'página 1 desenhada').not.toBeNull();
          pareceCom((await desenho(pagina(page, 1)))!.quadro, corDaPagina(1), 'página 1');
          return;
        }
        await paginaDesenhada(page, 1);
      };
      const avisos = async (quando: string) => {
        await expect(incompletas(page), quando).toHaveText(comAviso.map(() => INCOMPLETA));
        expect(await paginasIncompletas(page), `${quando}: embaixo da página 1`).toEqual(comAviso);
        await expect(semImagem(page), quando).toHaveCount(0);
      };
      await cena.botao('x.pdf').click();
      await pagina1();
      if (falta) expect(faltas, 'montagem: a peça foi pedida, e faltou').toBeGreaterThan(0);
      await avisos('ao abrir');
      if (falta && nome.includes('imagem'))
        pareceCom((await paginaDesenhada(page, 1)).pe, [255, 255, 255], 'montagem: a imagem faltou');
      for (let n = 2; n <= paginas; n++) {
        await pagina(page, n).scrollIntoViewIfNeeded();
        await paginaDesenhada(page, n);
      }
      await expect
        .poll(() => desenho(pagina(page, 1)), 'montagem: no fim, a página 1 não está mais desenhada')
        .toBeNull();
      await pagina(page, 1).scrollIntoViewIfNeeded();
      await pagina1();
      await page.waitForTimeout(800); // tempo de um aviso a mais aparecer, ou de o certo sumir
      await avisos('de volta à página 1');
    });
});

test.describe('C31: o resumo com o leitor incompleto', () => {
  test.describe.configure({ timeout: 90_000 });
  test.beforeEach(({ browserName: _ }, info) => {
    test.skip(info.project.name === 'desktop', 'só no iPhone');
  });
  const noResumo = async (page: Page, onde: 'folha' | 'tela-guardados', prontos: string) => {
    const r = page.getByTestId(onde).getByTestId('resumo-guardados');
    await expect(r).toContainText(/falta.*leitor/i);
    await expect(r, 'e diz também que falta um arquivo').toContainText(prontos);
    await expect(r).not.toContainText(/tudo pronto/i);
  };

  for (const [nome, qual] of [
    ['falta também uma foto', 'mapa'],
    ['falta também um PDF', 'cartao'],
  ] as const)
    test(`C31: com um PDF guardado e o leitor incompleto, e ${nome}: o resumo diz que falta o leitor, também sem internet`, async ({
      context,
      baseURL,
    }) => {
      await comCasa(context, baseURL!, async (x) => {
        x.c.rede([LEITOR, 'cai'], [new RegExp(`/anexos/${x.ids[qual]}$`), 503]);
        const page = await abrirApp(x);
        await guardados(
          x.parada,
          Object.values(x.ids).filter((id) => id !== x.ids[qual]),
        );
        await abrirConta(page);
        await noResumo(page, 'folha', '2 de 3');
        await page.close();
        await semInternet(x);
        const outra = await abrirApp(x);
        await verGuardados(outra);
        await noResumo(outra, 'tela-guardados', '2 de 3');
      });
    });
});
