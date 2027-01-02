import type { Locator, Page } from '@playwright/test';
import { aumentar } from './f05-largura-apoio';
import { alturasDosControles, conferirDentroDaTela } from './f14-tela-apoio';
import { comAnexos, JPG, pagina, paginaDesenhada, pdf, visor, visorAberto } from './f16-anexos-apoio';
import { alcancavel, descoberto } from './f16-apoio';
import { contrastes } from './f16-contraste';
import { esperarParada } from './f16-navegar';
import { botaoCompartilhar, erroAoCompartilhar, responder, simularMenu } from './f20-compartilhar-apoio';
import { expect, test } from './helpers';

// F20, PR 3b (C33): a barra do anexo aberto, com "Salvar ou compartilhar", em 393 e 440 px (iphone-pro e iphone-pro-max), claro e
// escuro, letra a 100% e a 125%, com nome de arquivo longo; e o lugar dos botões com nome curto. O que o botão faz: f20-compartilhar.spec.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ browserName: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'só no iPhone');
});

/** Longo sem nenhum lugar para quebrar a linha, e longo com espaços. */
const PDF = `${'NomeDeArquivoComprido'.repeat(5)}.pdf`;
const FOTO = `${'Comprovante da reserva inventada '.repeat(3)}final.jpg`;

/** A barra inteira, com os dois botões de 44 px; nome, botões e anexo sem um cobrir o outro. */
async function barraCerta(page: Page, nome: string, onde: string, erro = false): Promise<void> {
  await esperarParada(page);
  await conferirDentroDaTela(page, onde);
  const [salvar, sair] = [botaoCompartilhar(page), page.getByTestId('fechar-visor')];
  await alcancavel(salvar, `${onde}: compartilhar`);
  await alcancavel(sair, `${onde}: fechar`);
  const texto = visor(page).getByText(nome, { exact: true });
  await expect(texto, `${onde}: o nome inteiro`).toHaveCount(1);
  await descoberto(texto, `${onde}: nome`);

  const conteudo = nome === PDF ? pagina(page, 1) : visor(page).locator('img');
  const partes = { compartilhar: salvar, fechar: sair, nome: texto, anexo: conteudo };
  const caixas: [string, { x: number; y: number; width: number; height: number }][] = [];
  for (const [parte, alvo] of Object.entries(partes)) caixas.push([parte, (await alvo.boundingBox())!]);
  if (erro) caixas.push(['erro', (await erroAoCompartilhar(page).boundingBox())!]);
  const porCima: string[] = [];
  for (const [i, [a, p]] of caixas.entries()) {
    if (a === 'compartilhar' || a === 'fechar') {
      expect.soft(p.width, `${onde}: largura de ${a}`).toBeGreaterThanOrEqual(43.99);
      expect.soft(p.height, `${onde}: altura de ${a}`).toBeGreaterThanOrEqual(43.99);
    }
    for (const [b, q] of caixas.slice(i + 1)) {
      const w = Math.min(p.x + p.width, q.x + q.width) - Math.max(p.x, q.x);
      const h = Math.min(p.y + p.height, q.y + q.height) - Math.max(p.y, q.y);
      if (w > 1 && h > 1) porCima.push(`${a} e ${b}`);
    }
  }
  expect.soft(porCima, `${onde}: um sobre o outro`).toEqual([]);
  expect.soft((await alturasDosControles(page)).filter((c) => c.altura < 43.99)).toEqual([]);

  for (const [parte, alvo] of [
    ['nome', texto],
    ['fechar', sair],
    ...(erro ? [['erro', erroAoCompartilhar(page)] as const] : []),
  ] as const) {
    // Corte do próprio texto ou de quem está em volta dele, até o visor.
    const cortes = await alvo.evaluate((e) => {
      const ruins: string[] = [];
      const f = document.createRange();
      f.selectNodeContents(e);
      const t = f.getBoundingClientRect();
      for (let p: Element | null = e; p; p = p.parentElement) {
        const s = getComputedStyle(p);
        const r = p.getBoundingClientRect();
        if (/hidden|clip/.test(s.overflowX) && (t.left < r.left - 1 || t.right > r.right + 1)) ruins.push('de lado');
        if (/hidden|clip/.test(s.overflowY) && (t.top < r.top - 1 || t.bottom > r.bottom + 1)) ruins.push('na altura');
        if (p.matches('[data-testid="visor-anexo"]')) break;
      }
      return ruins;
    });
    expect.soft(cortes, `${onde}: ${parte} cortado`).toEqual([]);
  }

  const medidas = await contrastes(page);
  expect(medidas.length, `${onde}: contraste medido`).toBeGreaterThan(0);
  expect.soft(medidas.filter((x) => x.ratio < x.minimo).map((x) => `${x.o}: ${x.ratio}`)).toEqual([]);
}

for (const tema of ['light', 'dark'] as const)
  for (const letra of [100, 125]) {
    const como = `${tema === 'light' ? 'claro' : 'escuro'}, letra a ${letra}%`;
    test(`C33: ${como}, nome longo, PDF e foto, também com o erro à vista: nada cortado, compartilhar e Fechar com 44 px, sem um cobrir o outro`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: tema });
      await simularMenu(page.context());
      const { botao } = await comAnexos(page, { [PDF]: pdf({ paginas: 2 }), [FOTO]: JPG });
      await responder(page, 'NotAllowedError');
      if (letra !== 100) await aumentar(page, letra);
      for (const nome of [PDF, FOTO]) {
        await botao(nome).click();
        await visorAberto(page, nome);
        if (nome === PDF) await paginaDesenhada(page, 1);
        const onde = `${como}, ${nome === PDF ? 'PDF' : 'foto'}`;
        await barraCerta(page, nome, onde);
        await botaoCompartilhar(page).click();
        await expect(erroAoCompartilhar(page)).toBeVisible();
        await descoberto(erroAoCompartilhar(page), `${onde}: erro`);
        await barraCerta(page, nome, `${onde}, com erro`, true);
        await page.getByTestId('fechar-visor').click();
        await expect(visor(page)).toHaveCount(0);
      }
    });
  }

test('C33: nome curto: compartilhar fica ao lado do Fechar, no canto direito da barra', async ({ page }) => {
  await simularMenu(page.context());
  const { botao } = await comAnexos(page, { 'a.pdf': pdf() });
  await botao('a.pdf').click();
  await paginaDesenhada(page, 1);
  await esperarParada(page);
  const caixa = async (alvo: Locator) => (await alvo.boundingBox())!;
  const salvar = await caixa(botaoCompartilhar(page));
  const sair = await caixa(page.getByTestId('fechar-visor'));
  const tela = await page.evaluate(() => document.documentElement.clientWidth);
  const medidas = JSON.stringify({ tela, salvar, sair });
  expect(tela - (sair.x + sair.width), `Fechar no canto direito: ${medidas}`).toBeLessThanOrEqual(24);
  const vao = sair.x - (salvar.x + salvar.width);
  expect(vao, `compartilhar à esquerda do Fechar: ${medidas}`).toBeGreaterThanOrEqual(-1);
  expect(vao, `compartilhar junto do Fechar: ${medidas}`).toBeLessThanOrEqual(24);
  const meio = (c: typeof sair) => c.y + c.height / 2;
  expect(Math.abs(meio(salvar) - meio(sair)), `na mesma linha: ${medidas}`).toBeLessThanOrEqual(2);
});
