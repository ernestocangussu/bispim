import type { Page } from '@playwright/test';
import { conferirDentroDaTela } from './f14-tela-apoio';
import { alcancavel, descoberto } from './f16-apoio';
import { contrastes } from './f16-contraste';
import { abrir, anexar, erro, faixa, fecharPainel, irA, irAViagem } from './f16-envio-apoio';
import { abrirNovaViagem, editarReserva, esperarLeitura, esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F16, PR 3e: a faixa do envio e as falhas guardadas a 393, 899, 900 e 1280 px, nos dois temas, com nomes longos: inteiras,
// com contraste, e sem cobrir nada. Só no `desktop` (Chromium), com as medidas explícitas. API simulada.

test.use({ serviceWorkers: 'block' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'as medidas são explícitas');
});

const LONGO = `${'comprovante-inventado-da-reserva-'.repeat(3)}fim.pdf`;
const SEM_ESPACO = `${'W'.repeat(100)}.pdf`;

/** A faixa inteira na tela, com o texto e o botão alcançáveis, e nada por cima nem por baixo dela. */
async function faixaInteira(page: Page, onde: string) {
  await esperarParada(page);
  await expect(faixa(page), onde).toBeVisible();
  const r = (await faixa(page).boundingBox())!;
  const { width, height } = page.viewportSize()!;
  expect(r.x, `${onde}: esquerda`).toBeGreaterThanOrEqual(0);
  expect(r.y, `${onde}: alto`).toBeGreaterThanOrEqual(0);
  expect(r.x + r.width, `${onde}: direita`).toBeLessThanOrEqual(width);
  expect(r.y + r.height, `${onde}: pé`).toBeLessThanOrEqual(height);
  await alcancavel(page.getByTestId('cancelar-envio'), `${onde}: cancelar`);
  expect((await page.getByTestId('cancelar-envio').boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // Nenhum texto da faixa passa da caixa dela.
  expect(
    await faixa(page).evaluate((e) => {
      const c = e.getBoundingClientRect();
      const t = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
      const fora: string[] = [];
      while (t.nextNode()) {
        const f = document.createRange();
        f.selectNodeContents(t.currentNode);
        // O que as reticências cortam conta pela caixa do elemento, e não pelo texto inteiro.
        const corta = getComputedStyle(t.currentNode.parentElement!).overflowX !== 'visible';
        const q = corta ? t.currentNode.parentElement!.getBoundingClientRect() : f.getBoundingClientRect();
        if (q.width && (q.left < c.left - 0.5 || q.right > c.right + 0.5))
          fora.push(t.currentNode.textContent!.slice(0, 30));
      }
      return fora;
    }),
    `${onde}: texto fora da faixa`,
  ).toEqual([]);
  await conferirDentroDaTela(page, onde);
}
/** Cada controle da tela, rolado até ficar à vista, recebe o toque: a faixa não fica por cima dele. */
async function nadaCoberto(page: Page, onde: string) {
  const cobertos = await page.evaluate(() => {
    const faixa = document.querySelector('[data-testid="envio-em-curso"]')!;
    const ruins: string[] = [];
    for (const e of document.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea')) {
      if (faixa.contains(e) || e.closest('[inert]') || (e as HTMLInputElement).type === 'file') continue;
      if (!e.checkVisibility({ visibilityProperty: true })) continue;
      e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const r = e.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (topo && faixa.contains(topo)) ruins.push(e.dataset.testid ?? e.textContent!.trim().slice(0, 30));
    }
    return ruins;
  });
  expect(cobertos, `${onde}: controles cobertos pela faixa`).toEqual([]);
}
async function contraste(page: Page, onde: string) {
  const ruins = (await contrastes(page)).filter((m) => m.ratio < m.minimo);
  expect(
    ruins.map((m) => `${m.dono}: ${m.o} ${m.ratio.toFixed(2)} (mínimo ${m.minimo})`),
    `${onde}: contraste`,
  ).toEqual([]);
}

for (const width of [393, 899, 900, 1280])
  for (const tema of ['light', 'dark'] as const)
    test(`D29, D33: ${width} px, tema ${tema === 'light' ? 'claro' : 'escuro'}: a faixa e as falhas inteiras, sem cobrir nada, com contraste`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme: tema });
      const { envios } = await abrir(page);
      await anexar(page, 'hotel', SEM_ESPACO, LONGO, 'tres.pdf');
      const conferir = async (onde: string) => {
        await faixaInteira(page, `${onde}, ${width} px`);
        await contraste(page, `${onde}, ${width} px`);
        await nadaCoberto(page, `${onde}, ${width} px`);
      };
      await conferir('detalhe aberto');
      await envios.terminar(SEM_ESPACO, { status: 503, json: { erro: 'falha_ao_guardar' } });
      await envios.chegou(LONGO);
      await expect(erro(page)).toContainText(SEM_ESPACO);
      await alcancavel(page.getByTestId('fechar-falhas').filter({ visible: true }).first(), 'fechar as falhas');
      await conferir('detalhe com falha');
      await fecharPainel(page);
      await descoberto(erro(page), 'falhas em Reservas');
      await conferir('Reservas');
      await editarReserva(page, 'voo');
      await conferir('formulário');
      await alcancavel(page.getByTestId('salvar-reserva'), 'Salvar');
      await page.getByTestId('cancelar-reserva').click();
      await fecharPainel(page);
      for (const secao of ['roteiro', 'lugares', 'gastos', 'grupo']) {
        await irA(page, secao);
        await esperarLeitura(page);
        await conferir(secao);
      }
      await irAViagem(page, 'v2', 'Serra');
      await conferir('Visão geral');
      await descoberto(erro(page), 'falhas na Visão geral');
      await abrirNovaViagem(page);
      await conferir('viagem nova');
      await page.getByTestId('cancelar-envio').click();
      await expect(faixa(page)).toHaveCount(0);
      for (const nome of [SEM_ESPACO, LONGO, 'tres.pdf']) await expect(erro(page)).toContainText(nome);
      await descoberto(erro(page), 'as três falhas');
      await conferirDentroDaTela(page, `falhas, ${width} px`);
    });

for (const width of [393, 1280])
  test(`D33: ${width} px: dez falhas guardadas: dá para ler todas e fechar, e a tela continua em uso`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const { envios } = await abrir(page);
    const nomes = Array.from({ length: 10 }, (_, i) => `arquivo-inventado-${i}.pdf`);
    await anexar(page, 'hotel', ...nomes);
    for (const nome of nomes) await envios.terminar(nome, { status: 503, json: { erro: 'falha_ao_guardar' } });
    await expect(faixa(page)).toHaveCount(0);
    await fecharPainel(page);
    await irA(page, 'lugares');
    for (const nome of nomes) {
      await erro(page).getByText(nome).scrollIntoViewIfNeeded();
      await expect(erro(page).getByText(nome)).toBeInViewport({ ratio: 1 });
    }
    await page.getByTestId('novo-lugar').first().scrollIntoViewIfNeeded();
    await alcancavel(page.getByTestId('novo-lugar').first(), 'Novo lugar');
    await page.getByTestId('fechar-falhas').scrollIntoViewIfNeeded();
    await page.getByTestId('fechar-falhas').click();
    await expect(erro(page)).toHaveCount(0);
  });

for (const width of [393, 1280])
  for (const quantas of [1, 4, 10])
    test(`D33 (P642): ${width} px, painel aberto, ${quantas} falha(s) de nome longo: o cartão inteiro, sem corte no pé, e dá para ler todas`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      const { envios } = await abrir(page);
      const nomes = Array.from({ length: quantas }, (_, i) => `${i}${'W'.repeat(100)}.pdf`);
      await anexar(page, 'hotel', ...nomes);
      for (const nome of nomes) await envios.terminar(nome, { status: 503, json: { erro: 'falha_ao_guardar' } });
      await expect(faixa(page)).toHaveCount(0);
      await expect(page.getByTestId('fechar-detalhe')).toBeVisible();
      await esperarParada(page);
      // O cartão é a caixa arredondada em volta das falhas: nada acima dele o corta nem o faz rolar.
      const cortes = await erro(page).evaluate((e) => {
        let cartao: Element = e;
        while (parseFloat(getComputedStyle(cartao).borderTopLeftRadius) === 0) cartao = cartao.parentElement!;
        const r = cartao.getBoundingClientRect();
        const ruins: string[] = [];
        for (let p = cartao.parentElement; p; p = p.parentElement) {
          if (getComputedStyle(p).overflowY === 'visible') continue;
          const c = p.getBoundingClientRect();
          if (r.top < c.top - 0.5 || r.bottom > c.bottom + 0.5)
            ruins.push(`${p.className}: ${r.bottom} além de ${c.bottom}`);
        }
        if (r.bottom > innerHeight) ruins.push('passa da tela');
        return ruins;
      });
      expect(cortes).toEqual([]);
      for (const nome of nomes) {
        await erro(page).getByText(nome).scrollIntoViewIfNeeded();
        await expect(erro(page).getByText(nome)).toBeInViewport();
      }
      await alcancavel(page.getByTestId('fechar-falhas').filter({ visible: true }).first(), 'fechar as falhas');
      await alcancavel(page.getByTestId('fechar-detalhe'), 'fechar o detalhe');
    });
