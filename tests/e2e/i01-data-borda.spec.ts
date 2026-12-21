import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './helpers';

// I01, C28, pelo contrato da Interface (caixa-preta): a data fixa escrita aqui, sem importar a de i01-data.ts, e o que a
// pessoa veria em São Paulo. Complementa i01-data-apoio.ts com o que ele não cobre: outra aba e outra página no mesmo
// contexto não voltam o relógio, e o page.clock instalado continua valendo depois de recarregar.
// Na rodada de controle do C27 (E2E_SEM_DATA_FIXA=1) a data fixa está desligada de propósito: os testes que leem a data
// fixa não se aplicam e são pulados; os do page.clock valem nas três rodadas.

const FIXA = Date.parse('2026-12-20T12:00:00-03:00');
const SEM_DATA_FIXA = process.env.E2E_SEM_DATA_FIXA === '1';

test.use({ serviceWorkers: 'block' });

async function abrir(page: Page, caminho = '/vazia'): Promise<void> {
  await page.route('**/vazia*', (r) => r.fulfill({ contentType: 'text/html', body: '<p>vazia</p>' }));
  await page.goto(caminho);
}

const agoraNoNavegador = (page: Page) => page.evaluate(() => Date.now());

async function comContexto<T>(
  browser: { newContext: () => Promise<BrowserContext> },
  fn: (ctx: BrowserContext) => Promise<T>,
) {
  const ctx = await browser.newContext();
  try {
    return await fn(ctx);
  } finally {
    await ctx.close();
  }
}

test('C28: contexto novo lê 20/12/2026, 12:00 em São Paulo (data escrita no teste, não importada)', async ({
  browser,
}) => {
  test.skip(SEM_DATA_FIXA, 'controle do C27: a data fixa está desligada');
  const criadoEm = Date.now();
  await comContexto(browser, async (ctx) => {
    const page = await ctx.newPage();
    await abrir(page);
    const r = await page.evaluate(() => ({
      agora: Date.now(),
      texto: new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', hour12: false }),
      semNew: (Date as unknown as () => string)(),
      ano: new Date().getUTCFullYear(),
    }));
    const passou = Date.now() - criadoEm;
    expect(r.agora).toBeGreaterThanOrEqual(FIXA - 1_000);
    expect(r.agora).toBeLessThanOrEqual(FIXA + passou + 1_000);
    // O teste roda em segundos: a hora mostrada continua 12:0x.
    expect(r.texto).toMatch(/^20\/12\/2026,? 12:0\d:\d\d$/);
    expect(r.ano).toBe(2026);
    // Date() sem new é texto com a data fixa, não a do Mac.
    expect(typeof r.semNew).toBe('string');
    expect(Math.abs(Date.parse(r.semNew) - r.agora)).toBeLessThan(2_000);
  });
});

test('C28: outra aba e outra página no mesmo contexto continuam o relógio, sem voltar à data fixa', async ({
  browser,
}) => {
  await comContexto(browser, async (ctx) => {
    const a = await ctx.newPage();
    await abrir(a);
    const t1 = await agoraNoNavegador(a);
    await a.waitForTimeout(400);
    const b = await ctx.newPage();
    await abrir(b);
    const t2 = await agoraNoNavegador(b);
    expect(t2 - t1, 'a aba nova não volta o relógio').toBeGreaterThanOrEqual(390);
    expect(t2 - t1).toBeLessThan(15_000);
    await b.waitForTimeout(300);
    await abrir(b, '/vazia?outra=1');
    const t3 = await agoraNoNavegador(b);
    expect(t3 - t2, 'navegar para outra página não volta o relógio').toBeGreaterThanOrEqual(290);
    expect(t3 - t2).toBeLessThan(15_000);
    // As duas abas leem o mesmo relógio.
    const [x, y] = [await agoraNoNavegador(a), await agoraNoNavegador(b)];
    expect(Math.abs(y - x)).toBeLessThan(2_000);
  });
});

test('C28: page.clock.install antes de abrir continua valendo sozinho depois de recarregar', async ({ page }) => {
  const instalado = Date.parse('2027-01-15T09:00:00-03:00');
  await page.clock.install({ time: instalado });
  await abrir(page);
  const r1 = await agoraNoNavegador(page);
  expect(r1).toBeGreaterThanOrEqual(instalado);
  expect(r1).toBeLessThan(instalado + 30_000);
  await page.clock.runFor(5_000);
  await page.reload();
  const r2 = await agoraNoNavegador(page);
  expect(r2, 'depois de recarregar, o relógio é o do teste, sem a data fixa nem deslocamento').toBeGreaterThanOrEqual(
    instalado + 5_000,
  );
  expect(r2).toBeLessThan(instalado + 60_000);
});

test('C28: page.clock.setFixedTime numa data antes da fixa vale exatamente (deslocamento para trás não entra)', async ({
  page,
}) => {
  // Uma hora antes da data fixa e anos antes: um deslocamento somado apareceria como diferença.
  for (const fixada of [FIXA - 3_600_000, Date.parse('2020-02-29T23:59:00-03:00')]) {
    await page.clock.setFixedTime(fixada);
    await abrir(page);
    expect(await agoraNoNavegador(page)).toBe(fixada);
    expect(await page.evaluate(() => new Date().getTime())).toBe(fixada);
  }
});
