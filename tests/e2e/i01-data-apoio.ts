import type { Page } from '@playwright/test';
import { expect, test } from './helpers';
import { DATA_FIXA_MS, lerHojeDoMac, lerSemDataFixa, relogioDoNavegador } from './i01-data';

// I01, C28: o relógio do navegador dos testes, nos dois motores. Chamado por i01-data.spec.ts (iPhone no
// WebKit e computador no Chromium) e i01-data.passkey.spec.ts (Chromium, onde os testes com passkey criam o próprio contexto).
// O que o navegador tem de ver depende das variáveis do processo, para o mesmo teste valer nas três rodadas:
//   sem variável ou só E2E_HOJE_DO_MAC: a data fixa;
//   E2E_SEM_DATA_FIXA=1 com E2E_HOJE_DO_MAC: o dia simulado do Mac (controle do C27: a simulação pega).
// A validação das variáveis: tests/scripts/i01-data.test.ts e i01-playwright.test.ts.

const HOJE_DO_MAC = lerHojeDoMac(process.env.E2E_HOJE_DO_MAC);
const SEM_DATA_FIXA = lerSemDataFixa(process.env.E2E_SEM_DATA_FIXA);
/** O relógio simulado do Mac começou com o worker, antes deste teste: até 15 min de folga. */
const FOLGA_DO_MAC = 15 * 60_000;
/** Arredondamento e ida e volta ao navegador. */
const FOLGA = 1_000;

/** Página vazia, sem o app: só o relógio importa. */
async function abrirVazia(page: Page): Promise<void> {
  await page.route('**/vazia', (r) => r.fulfill({ contentType: 'text/html', body: '<p>vazia</p>' }));
  await page.goto('/vazia');
}

/** Tudo o que o teste confere do `Date` do navegador, lido de uma vez. */
const lerRelogio = (page: Page) =>
  page.evaluate(() => {
    const now = Date.now();
    const novo = new Date();
    class Filha extends Date {}
    const filha = new Filha();
    const semNew = (Date as unknown as (...a: unknown[]) => unknown)();
    const semNewComArgs = (Date as unknown as (...a: unknown[]) => unknown)(2000, 0, 1);
    return {
      now,
      novo: novo.getTime(),
      semNew,
      tipoSemNew: typeof semNew,
      semNewComArgs,
      instancia: novo instanceof Date,
      prototipo: Object.getPrototypeOf(novo) === Date.prototype,
      construtor: novo.constructor === Date,
      filha: filha instanceof Filha && filha instanceof Date,
      horaDaFilha: filha.getTime(),
      comArgumento: new Date(0).getTime(),
      comPartes: new Date(2027, 0, 2, 3, 4, 5, 6).getMilliseconds(),
      parse: Date.parse('2027-01-02T00:00:00Z'),
      utc: Date.UTC(2027, 0, 2),
      nome: Date.name,
      tamanho: Date.length,
      texto: Object.prototype.toString.call(novo),
    };
  });

/**
 * Confere que o `Date` continua sendo um `Date` e que a hora lida fica em [de, ate]. Com o `page.clock`, o `Date` é o
 * dele, que não aceita subclasse nem se chama Date: isso não é conferido.
 */
function conferir(r: Awaited<ReturnType<typeof lerRelogio>>, de: number, ate: number, doPageClock = false) {
  const horas: [string, number][] = [
    ['Date.now()', r.now],
    ['new Date()', r.novo],
  ];
  if (!doPageClock) horas.push(['subclasse', r.horaDaFilha]);
  for (const [nome, valor] of horas) {
    expect(valor, nome).toBeGreaterThanOrEqual(de);
    expect(valor, nome).toBeLessThanOrEqual(ate);
  }
  // Date() sem new devolve texto, com segundos: a hora dele bate com a de Date.now().
  expect(r.tipoSemNew).toBe('string');
  expect(Math.abs(Date.parse(r.semNew as string) - r.now)).toBeLessThan(2_000);
  expect(Math.abs(Date.parse(r.semNewComArgs as string) - r.now), 'Date() sem new ignora os argumentos').toBeLessThan(
    2_000,
  );
  expect(r).toMatchObject({
    instancia: true,
    prototipo: true,
    comArgumento: 0,
    comPartes: 6,
    parse: 1_798_848_000_000,
    utc: 1_798_848_000_000,
    tamanho: 7,
    texto: '[object Date]',
  });
  if (!doPageClock) expect(r).toMatchObject({ construtor: true, filha: true, nome: 'Date' });
}

/** Onde o relógio do navegador começa, sem `page.clock`, num contexto criado em `criadoEm` (hora do Node). */
function inicioEsperado(criadoEm: number): { de: number; ate: number } {
  if (!SEM_DATA_FIXA) return { de: DATA_FIXA_MS, ate: DATA_FIXA_MS };
  if (HOJE_DO_MAC === null) return { de: criadoEm, ate: criadoEm };
  return { de: HOJE_DO_MAC, ate: HOJE_DO_MAC + FOLGA_DO_MAC };
}

export function testesDoRelogio(): void {
  test.use({ serviceWorkers: 'block' });

  test('C28: sem page.clock, o navegador começa na data fixa, o relógio anda e recarregar não o volta', async ({
    browser,
  }) => {
    const criadoEm = Date.now();
    const ctx = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await abrirVazia(page);
      const { de, ate } = inicioEsperado(criadoEm);
      const r = await lerRelogio(page);
      const depois = Date.now() - criadoEm;
      // Com a data fixa: o "agora" = data fixa + o tempo desde a criação do contexto.
      conferir(r, de - FOLGA, ate + depois + FOLGA);

      await page.waitForTimeout(300);
      const andou = await page.evaluate(() => Date.now());
      expect(andou - r.now, 'o relógio anda').toBeGreaterThanOrEqual(290);
      expect(andou - r.now).toBeLessThan(300 + 5_000);

      await page.reload();
      const recarregado = await page.evaluate(() => Date.now());
      expect(recarregado, 'recarregar não volta o relógio').toBeGreaterThanOrEqual(andou);
      expect(recarregado - andou).toBeLessThan(10_000);
    } finally {
      await ctx.close();
    }
  });

  test('C28: o contexto padrão do teste também nasce com a data fixa', async ({ page }) => {
    await abrirVazia(page);
    const r = await lerRelogio(page);
    const agora = Date.now();
    const { de, ate } = inicioEsperado(agora);
    // O contexto padrão nasceu antes do teste: até 2 min de folga.
    conferir(r, de - 2 * 60_000 - FOLGA, ate + 2 * 60_000 + FOLGA);
  });

  // O page.clock soma ao relógio dele a diferença entre o Date que encontra e a hora do Node, quando ela é para a frente.
  // Com o relógio do Mac depois da data fixa, o deslocamento é para trás e não apareceria: por isso cada caso roda também
  // com uma camada extra de 40 dias à frente, que reprova um Date que não sai da frente do page.clock.
  for (const extra of [0, 40 * 24 * 60 * 60_000]) {
    const sufixo = extra ? ' (com 40 dias à frente por baixo)' : '';
    /**
     * Com `extra`, a camada de 40 dias entra depois do script da data fixa, por cima dele, e por baixo do page.clock,
     * que o teste instala em seguida (os scripts de início rodam na ordem em que foram registrados).
     */
    const preparar = async (page: Page) => {
      if (extra) await page.context().addInitScript(relogioDoNavegador, extra);
    };

    test(`C28: page.clock.install antes de abrir: vale só o relógio instalado${sufixo}`, async ({ page }) => {
      await preparar(page);
      const instalado = Date.parse('2027-06-22T12:00:00-03:00');
      await page.clock.install({ time: instalado });
      await abrirVazia(page);
      const r = await lerRelogio(page);
      conferir(r, instalado, instalado + 30_000, true);
      await page.clock.runFor(60_000);
      const depois = await page.evaluate(() => Date.now());
      expect(depois - r.now).toBeGreaterThanOrEqual(60_000);
      expect(depois - r.now).toBeLessThan(60_000 + 30_000);
    });

    test(`C28: page.clock.install depois de abrir: vale só o relógio instalado${sufixo}`, async ({ page }) => {
      await preparar(page);
      await abrirVazia(page);
      const instalado = Date.parse('2027-03-01T08:00:00-03:00');
      await page.clock.install({ time: instalado });
      const r = await lerRelogio(page);
      conferir(r, instalado, instalado + 30_000, true);
      await page.clock.runFor(1_000);
      conferir(await lerRelogio(page), instalado + 1_000, instalado + 30_000, true);
    });

    test(`C28: page.clock.setFixedTime depois de abrir: vale só a hora fixada pelo teste${sufixo}`, async ({
      page,
    }) => {
      await preparar(page);
      await abrirVazia(page);
      const fixada = Date.parse('2027-01-13T00:30:00-03:00');
      await page.clock.setFixedTime(fixada);
      const r = await lerRelogio(page);
      conferir(r, fixada, fixada, true);
      await page.reload();
      expect(await page.evaluate(() => Date.now()), 'continua depois de recarregar').toBe(fixada);
    });

    test(`C28: page.clock.setFixedTime antes de abrir: vale só a hora fixada pelo teste${sufixo}`, async ({ page }) => {
      await preparar(page);
      const fixada = Date.parse('2027-01-11T12:00:00-03:00');
      await page.clock.setFixedTime(fixada);
      await abrirVazia(page);
      conferir(await lerRelogio(page), fixada, fixada, true);
    });
  }
}
