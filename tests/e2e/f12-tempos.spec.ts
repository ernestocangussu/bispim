import type { Page } from '@playwright/test';
import { naOrdem, subir } from './f12-apoio';
import {
  abrirTrechos,
  diaDe,
  LER_TEMPOS,
  linhas,
  norte,
  PEDIR_TEMPO,
  simularTempos,
  telaDe,
  trecho,
  type Cena,
  type Tela,
  type TempoSim,
} from './f12-trechos-apoio';
import { SEM_REDE, type Resp } from './f14-tela-apoio';
import { irEVoltar } from './f16-apoio';
import { contarPedidosApi, esperarLeitura } from './f16-navegar';
import { expect, test } from './helpers';

// F12, PR 3b, na tela: a distância que vira tempo de transporte, quando a tela pede, quando para e quando recomeça (C19 a
// C21, C23, C26), com a API simulada. Que trechos faltam e a conta das falhas, caso a caso: tests/scripts/f12-trechos.test.ts;
// a API: tests/unit/f12-trechos.test.ts; larguras, letra e temas: f12-trechos-largura.spec.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(async ({ page }, info) => {
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1280, height: 1600 });
});

/** Lugares `a`, `b`, `c`… a 8 km um do outro, no primeiro dia: `n` trechos ("a>b", "b>c"…). */
const emFila = (c: Cena, n: number) => {
  const ids = [...'abcdefgh'].slice(0, n + 1);
  for (const [i, id] of ids.entries())
    c.exato(id, `Lugar ${id.toUpperCase()}`, Number((12.3 + i * 0.06).toFixed(2)), [0]);
  c.ordem(0, ids.join(' '));
};
type Tempos = ReturnType<typeof simularTempos>;
/** Abre com `n` trechos; `fazer` roda com a simulação pronta e a página ainda fechada. */
async function abrir(
  page: Page,
  tela: Tela,
  n: number,
  responder: (par: string, vez: number) => TempoSim,
  fazer: (c: Cena, t: Tempos) => void = () => {},
) {
  let t!: Tempos;
  const m = await abrirTrechos(page, tela, (c) => {
    emFila(c, n);
    t = simularTempos(c.m, responder);
    fazer(c, t);
  });
  return { m, t, dia: diaDe(tela, 0) };
}
const textos = async (page: Page, dia: string) => (await linhas(page, dia)).map((l) => l[1]);
const creditoTransitous = (page: Page) => page.getByTestId('credito-transitous').filter({ visible: true });
/** O maior número de pedidos de tempo abertos ao mesmo tempo. Registre antes de abrir. */
function contarAbertos(page: Page) {
  const abertos = new Set<object>();
  const r = { maximo: 0 };
  page.on('request', (q) => {
    if (!PEDIR_TEMPO.test(`${q.method()} ${new URL(q.url()).pathname}`)) return;
    abertos.add(q);
    r.maximo = Math.max(r.maximo, abertos.size);
  });
  const fim = (q: object) => void abertos.delete(q);
  page.on('requestfinished', fim);
  page.on('requestfailed', fim);
  return r;
}
/** No iPhone: sai do Roteiro por Reservas e volta. */
async function sairDoRoteiro(page: Page) {
  await page.getByTestId('aba-reservas').click();
  await expect(page).toHaveURL(/\/reservas$/);
}
async function voltarAoRoteiro(page: Page, dia: string) {
  await page.getByTestId('aba-roteiro').click();
  await expect(trecho(page, dia, 0)).toBeVisible();
  await esperarLeitura(page);
}

test('C19, C21 e C26: a distância vira tempo sem mudar a altura, um pedido por vez; o crédito só com tempo à vista; reabrir não pede de novo', async ({
  page,
}, info) => {
  const tela = telaDe(info);
  const abertos = contarAbertos(page);
  let liberar!: () => void;
  const { m, t, dia } = await abrir(
    page,
    tela,
    3,
    (par) => (par === 'b>c' ? null : 33),
    (c) => {
      liberar = c.m.segurar(PEDIR_TEMPO);
    },
  );
  await expect.poll(() => m.contarEnviados(PEDIR_TEMPO)).toBe(1);
  expect(await m.contarEnviadosDepois(PEDIR_TEMPO), 'o segundo espera o primeiro').toBe(1);
  expect(await textos(page, dia)).toEqual(['cerca de 8 km', 'cerca de 8 km', 'cerca de 8 km']);
  await expect(creditoTransitous(page)).toHaveCount(0);
  const caixas = () =>
    page
      .getByTestId(`dia-${dia}`)
      .locator('[data-testid^="trecho-"], [data-testid^="lugar-"]')
      .evaluateAll((es) => (es as HTMLElement[]).map((e) => [e.offsetTop, e.offsetHeight]));
  const antes = await caixas();

  liberar();
  await expect
    .poll(() => linhas(page, dia))
    .toEqual([
      [0, 'cerca de 35 min de transporte', ['12.3,-45.6', '12.36,-45.6', 'transit']],
      [1, 'cerca de 8 km', ['12.36,-45.6', '12.42,-45.6', 'transit']],
      [2, 'cerca de 35 min de transporte', ['12.42,-45.6', '12.48,-45.6', 'transit']],
    ]);
  expect(await caixas(), 'nada muda de lugar').toEqual(antes);
  expect(t.pares).toEqual(['a>b', 'b>c', 'c>d']);
  expect(abertos.maximo).toBe(1);
  await expect(trecho(page, dia, 0)).toHaveAccessibleName(
    'De Lugar A a Lugar B, cerca de 35 min de transporte. Abrir rota no Google Maps',
  );
  await expect(creditoTransitous(page)).toContainText('Transporte: Transitous');
  const link = creditoTransitous(page)
    .locator('a')
    .or(creditoTransitous(page).and(page.locator('a')));
  await expect(link).toHaveAttribute('href', 'https://transitous.org/sources/');

  await page.reload();
  await expect.poll(() => textos(page, dia)).toContain('cerca de 35 min de transporte');
  expect(await m.contarEnviadosDepois(PEDIR_TEMPO)).toBe(3);
});

test('P359: esperarLeitura só termina com a leitura dos tempos respondida, mesmo atrasada', async ({ page }, info) => {
  const api: string[] = [];
  page.on('requestfinished', (r) => void api.push(`${r.method()} ${new URL(r.url()).pathname}`));
  await abrir(
    page,
    telaDe(info),
    1,
    () => 'servico',
    (c) => {
      const liberar = c.m.segurar(LER_TEMPOS);
      page.on('request', (r) => {
        if (LER_TEMPOS.test(`${r.method()} ${new URL(r.url()).pathname}`)) setTimeout(liberar, 1500);
      });
    },
  );
  // `abrir` termina em esperarLeitura.
  expect(api.filter((c) => LER_TEMPOS.test(c))).toHaveLength(1);
});

test('C20 e C26: mais lento que andar: o tempo a pé, com a rota a pé e sem o crédito do Transitous', async ({
  page,
}, info) => {
  const { t, dia } = await abrir(page, telaDe(info), 1, () => 300);
  await expect
    .poll(() => linhas(page, dia))
    .toEqual([[0, 'cerca de 105 min a pé', ['12.3,-45.6', '12.36,-45.6', 'walking']]]);
  expect(t.pares).toEqual(['a>b']);
  await expect(creditoTransitous(page)).toHaveCount(0);
});

test('C20b: a tela segue depois de uma falha; 200 zera a conta; "trecho" não conta nem zera; para na segunda falha seguida', async ({
  page,
}, info) => {
  const respostas: TempoSim[] = ['falhou', 30, 'falhou', 'trecho', 'falhou', 30, 30];
  const { m, t, dia } = await abrir(page, telaDe(info), 7, (_, vez) => respostas[vez - 1]!);
  await expect.poll(() => t.pares).toEqual(['a>b', 'b>c', 'c>d', 'd>e', 'e>f']);
  expect(await m.contarEnviadosDepois(PEDIR_TEMPO), 'parou').toBe(5);
  const km = 'cerca de 8 km';
  expect(await textos(page, dia)).toEqual([km, 'cerca de 30 min de transporte', km, km, km, km, km]);
  await expect(page.getByTestId('erro')).toHaveCount(0);
});

for (const [nome, resposta] of [
  ['202 "servico" (429, teto, desligado)', 'servico'],
  ['erro 500', { resp: { status: 500, json: { erro: 'interno' } } }],
  ['sem internet', { resp: SEM_REDE }],
] as [string, TempoSim][])
  test(`C20 e C20b: ${nome}: a tela para no primeiro, com as distâncias e sem mensagem de erro`, async ({
    page,
  }, info) => {
    test.skip(telaDe(info) !== 'iPhone', 'a mesma parada nas duas telas; a do computador está no teste das falhas');
    const { m, dia } = await abrir(page, 'iPhone', 3, () => resposta);
    await expect.poll(() => m.contarEnviados(PEDIR_TEMPO)).toBe(1);
    expect(await m.contarEnviadosDepois(PEDIR_TEMPO)).toBe(1);
    expect(await textos(page, dia)).toEqual(['cerca de 8 km', 'cerca de 8 km', 'cerca de 8 km']);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    await expect(page.getByRole('alert').filter({ visible: true, hasText: /\S/ })).toHaveCount(0);
  });

test('C20: a leitura dos tempos falha: as distâncias ficam, sem mensagem de erro', async ({ page }, info) => {
  test.skip(telaDe(info) !== 'iPhone', 'só no iPhone');
  const { m, dia } = await abrir(
    page,
    'iPhone',
    2,
    () => 'servico',
    (c) => c.m.regra(LER_TEMPOS, SEM_REDE, 'resposta', 9),
  );
  await expect.poll(() => m.contarEnviados(LER_TEMPOS)).toBeGreaterThan(0);
  await esperarLeitura(page);
  expect(await textos(page, dia)).toEqual(['cerca de 8 km', 'cerca de 8 km']);
  await expect(page.getByTestId('erro')).toHaveCount(0);
});

test('Interface: parada, recomeça ao voltar ao Roteiro, e ao voltar ao app só depois de 60 s', async ({
  page,
}, info) => {
  test.skip(telaDe(info) !== 'iPhone', 'só no iPhone');
  const { m, t, dia } = await abrir(page, 'iPhone', 1, (_, vez) => (vez < 3 ? 'servico' : 30));
  await expect.poll(() => m.contarEnviados(PEDIR_TEMPO)).toBe(1);
  await irEVoltar(page, () => page.clock.fastForward(30_000));
  expect(await m.contarEnviadosDepois(PEDIR_TEMPO), 'aos 30 s, não').toBe(1);
  await irEVoltar(page, () => page.clock.fastForward(61_000));
  await expect.poll(() => m.contarEnviados(PEDIR_TEMPO), 'depois de 60 s').toBe(2);
  await esperarLeitura(page);
  await sairDoRoteiro(page);
  await voltarAoRoteiro(page, dia);
  await expect.poll(() => textos(page, dia)).toEqual(['cerca de 30 min de transporte']);
  expect(t.pares).toEqual(['a>b', 'a>b', 'a>b']);
});

test('C20b e C21: a falha do pedido que estava em curso ao sair não conta na abertura nova, e nunca há dois abertos', async ({
  page,
}, info) => {
  test.skip(telaDe(info) !== 'iPhone', 'só no iPhone');
  const abertos = contarAbertos(page);
  let liberar!: () => void;
  // O servidor: o trecho que falhou há pouco responde "trecho"; a segunda falha é de outro trecho.
  const falharam = new Set<string>();
  const { m, t, dia } = await abrir(
    page,
    'iPhone',
    3,
    (par) => {
      if (par === 'c>d') return 30;
      if (falharam.has(par)) return 'trecho';
      falharam.add(par);
      return 'falhou';
    },
    (c) => (liberar = c.m.segurar(PEDIR_TEMPO)),
  );
  await expect.poll(() => m.contarEnviados(PEDIR_TEMPO)).toBe(1);
  await sairDoRoteiro(page);
  await voltarAoRoteiro(page, dia);
  await m.contarEnviadosDepois(PEDIR_TEMPO);
  liberar();
  await expect
    .poll(() => textos(page, dia))
    .toEqual(['cerca de 8 km', 'cerca de 8 km', 'cerca de 30 min de transporte']);
  expect(t.pares.at(-1)).toBe('c>d');
  expect(abertos.maximo).toBe(1);
});

test('C20b: cada abertura zera a conta: uma falha na primeira e outra na segunda não param a tela', async ({
  page,
}, info) => {
  test.skip(telaDe(info) !== 'iPhone', 'só no iPhone');
  const api = contarPedidosApi(page);
  // "trecho" não conta nem zera: a primeira abertura termina com uma falha na conta.
  const respostas: TempoSim[] = ['falhou', 'trecho', 'trecho', 'trecho', 'falhou', 30];
  const { m, t, dia } = await abrir(page, 'iPhone', 3, (_, vez) => respostas[vez - 1]!);
  await expect.poll(() => t.pares).toEqual(['a>b', 'b>c', 'c>d']);
  await api.esperarSemPedidos();
  expect(await textos(page, dia)).toEqual(['cerca de 8 km', 'cerca de 8 km', 'cerca de 8 km']);
  await sairDoRoteiro(page);
  await api.esperarSemPedidos();
  await voltarAoRoteiro(page, dia);
  await expect
    .poll(() => textos(page, dia), 'passa da falha e mostra o trecho seguinte')
    .toEqual(['cerca de 8 km', 'cerca de 8 km', 'cerca de 30 min de transporte']);
  expect(await m.contarEnviadosDepois(PEDIR_TEMPO)).toBe(6);
  expect(t.pares.slice(3)).toEqual(['a>b', 'b>c', 'c>d']);
});

test('C23: o ponto muda só no servidor: a linha fica com a distância, e "Atualizar" mostra o tempo sem outro pedido', async ({
  page,
}, info) => {
  test.skip(telaDe(info) !== 'iPhone', 'só no iPhone, que relê por "Atualizar"');
  const api = contarPedidosApi(page);
  let liberar!: () => void;
  const { m, t, dia } = await abrir(
    page,
    'iPhone',
    1,
    () => 20,
    (c) => (liberar = c.m.segurar(PEDIR_TEMPO)),
  );
  await expect.poll(() => m.contar(PEDIR_TEMPO)).toBe(1);
  // A tela já leu o ponto antigo; a resposta sai com a chave do novo.
  m.lugarPorId('b')!.ponto = norte(12.4);
  liberar();
  await expect.poll(() => t.pares).toEqual(['a>b']);
  await api.esperarSemPedidos();
  expect(await m.contarEnviadosDepois(PEDIR_TEMPO), 'a tela não insiste').toBe(1);
  expect(await textos(page, dia), 'o tempo é do ponto novo').toEqual(['cerca de 8 km']);
  await page.getByTestId('atualizar').click();
  await expect.poll(() => textos(page, dia)).toEqual(['cerca de 20 min de transporte']);
  expect(await m.contarEnviadosDepois(PEDIR_TEMPO), 'sem outro pedido').toBe(1);
});

test('C23: o ponto muda com o pedido no meio: a resposta antiga é ignorada, e o trecho novo é pedido', async ({
  page,
}, info) => {
  test.skip(telaDe(info) !== 'iPhone', 'só no iPhone, que relê por "Atualizar"');
  let liberar!: () => void;
  let velha: Resp = null;
  const { m, dia } = await abrir(
    page,
    'iPhone',
    1,
    (_, vez) => (vez === 1 ? { resp: velha } : 20),
    (c, t) => {
      velha = { status: 200, json: { chave: t.chave('a', 'b'), minutos: 35 } };
      liberar = c.m.segurar(PEDIR_TEMPO);
    },
  );
  await expect.poll(() => m.contar(PEDIR_TEMPO)).toBe(1);
  m.lugarPorId('b')!.ponto = norte(12.4);
  await page.getByTestId('atualizar').click();
  await expect.poll(() => textos(page, dia)).toEqual(['cerca de 13 km']);
  // Todo texto que a linha teve a partir daqui.
  await trecho(page, dia, 0).evaluate((e) => {
    const vistos: string[] = ((window as unknown as { vistos: string[] }).vistos = []);
    new MutationObserver(() => vistos.push(e.parentElement?.textContent ?? '')).observe(e.parentElement!, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  });
  liberar();
  await expect.poll(() => textos(page, dia)).toEqual(['cerca de 20 min de transporte']);
  const vistos = await page.evaluate(() => (window as unknown as { vistos: string[] }).vistos);
  expect(vistos.filter((x) => x.includes('35 min'))).toEqual([]);
  expect(m.contarEnviados(PEDIR_TEMPO)).toBe(2);
});

test('Borda: o mesmo par em dois dias: um pedido só, e o tempo nos dois', async ({ page }, info) => {
  const tela = telaDe(info);
  let t!: Tempos;
  const m = await abrirTrechos(page, tela, (c) => {
    c.exato('a', 'Lugar A', 12.3, [0, 1]);
    c.exato('b', 'Lugar B', 12.36, [0, 1]);
    c.ordem(0, 'a b');
    c.ordem(1, 'a b');
    t = simularTempos(c.m, () => 30);
  });
  for (const n of [0, 1])
    await expect.poll(() => textos(page, diaDe(tela, n))).toEqual(['cerca de 30 min de transporte']);
  expect(await m.contarEnviadosDepois(PEDIR_TEMPO)).toBe(1);
  expect(t.pares).toEqual(['a>b']);
});

test('C23: mover um lugar no computador: o tempo do par antigo some na hora, e o par novo é pedido', async ({
  page,
}, info) => {
  test.skip(telaDe(info) !== 'computador', 'mover só existe no computador');
  const { t, dia } = await abrir(page, 'computador', 2, (par) => (par === 'a>c' ? 50 : 30));
  await expect
    .poll(() => textos(page, dia))
    .toEqual(['cerca de 30 min de transporte', 'cerca de 30 min de transporte']);
  await subir(page, 'c', dia).click();
  await naOrdem(page, dia, 'a c b');
  await expect
    .poll(() => textos(page, dia))
    .toEqual(['cerca de 50 min de transporte', 'cerca de 30 min de transporte']);
  expect(t.pares).toEqual(['a>b', 'b>c', 'a>c', 'c>b']);
});
