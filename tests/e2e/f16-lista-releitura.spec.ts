import type { Page } from '@playwright/test';
import { SEM_REDE, simularF14, VIAGENS, viagemGet, type Mundo } from './f14-tela-apoio';
import { AGORA, DATAS, irEVoltar, recuperacaoSimulada, viagensDe } from './f16-apoio';
import { abrirLista, naBarra } from './f16-navegar';
import { semFundo } from './f20-fundo';
import { expect, test } from './helpers';

// P120 (F16, esclarecimentos de 19/12): a lista de viagens segue a regra da Releitura: ao voltar ao app depois de 60 s,
// relê sem apagar o que está na tela; antes disso, nenhum pedido. Reler nunca abre uma viagem sozinho. API simulada.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });

async function montar(page: Page, quais: Parameters<typeof viagensDe>[1]) {
  await semFundo(page);
  await page.clock.install({ time: AGORA });
  const m = await simularF14(page, (m) => void viagensDe(m, quais));
  await recuperacaoSimulada(page, true);
  return m;
}
const fora = (page: Page, segundos: number, fazer: () => void = () => undefined) =>
  irEVoltar(page, async () => {
    fazer();
    await page.clock.fastForward(segundos * 1000);
  });
const novaViagem = (m: Mundo) => void m.viagem({ id: 'nova', nome: 'Viagem nova', criador: m.eu!, ...DATAS.andamento });
const caminho = (page: Page) => new URL(page.url()).pathname;

test('P120: /: antes de 60 s, voltar não pede; depois, a viagem criada em outro aparelho aparece, e nada abre sozinho', async ({
  page,
}) => {
  const m = await montar(page, ['passada', 'proxima']);
  await abrirLista(page, true);
  const lidas = m.contarEnviados(VIAGENS);
  const abertas = m.contarEnviados(/^GET \/api\/viagens\/[^/]+$/);
  // Enche a espera: a lista foi lida ao abrir, e o relógio está parado desde então.
  await fora(page, 40, () => novaViagem(m));
  await page.waitForTimeout(500);
  expect(m.contarEnviados(VIAGENS), 'antes de 60 s').toBe(lidas);
  await expect(page.getByTestId('viagem-nova')).toHaveCount(0);
  await fora(page, 30);
  await expect(page.getByTestId('viagem-nova')).toBeVisible();
  expect(await m.contarEnviadosDepois(VIAGENS)).toBe(lidas + 1);
  // A nova está em andamento: ao carregar a página ela abriria; ao reler, não.
  await page.waitForTimeout(700);
  expect(caminho(page)).toBe('/');
  await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
  expect(m.contarEnviados(/^GET \/api\/viagens\/[^/]+$/)).toBe(abertas);
  // A releitura conta como leitura.
  await fora(page, 20);
  await page.waitForTimeout(500);
  expect(m.contarEnviados(VIAGENS)).toBe(lidas + 1);
});

for (const quais of [[], ['passada']] as const)
  test(`P120: a lista ${quais.length ? 'só com passadas' : 'vazia'} é relida e ganha uma viagem em andamento → aparece na lista, sem abrir`, async ({
    page,
  }) => {
    const m = await montar(page, [...quais]);
    await page.goto('/');
    await expect(page.getByTestId(quais.length ? 'lista-viagens' : 'sem-viagens')).toBeVisible();
    await fora(page, 61, () => novaViagem(m));
    await expect(page.getByTestId('viagem-nova')).toBeVisible();
    await expect(page.getByTestId('sem-viagens')).toHaveCount(0);
    await page.waitForTimeout(700);
    expect(caminho(page)).toBe('/');
    expect(m.contarEnviados(viagemGet('nova'))).toBe(0);
  });

// P146: a lista conta como lida assim que aparece. A volta ao app acontece aqui no mesmo instante, antes de o navegador
// desenhar a tela: o observador é chamado logo depois de a lista entrar na página, sem nenhuma tarefa no meio.
for (const [segundos, leituras] of [
  [61, 2],
  [40, 1],
] as const)
  test(`P146: sair e voltar ${segundos} s depois, no instante em que a lista aparece → ${leituras === 2 ? 'relê' : 'não relê'}`, async ({
    page,
  }) => {
    const m = await montar(page, ['passada']);
    await page.addInitScript((ms) => {
      const w = window as unknown as { __voltas: number };
      w.__voltas = 0;
      const agora = Date.now.bind(Date);
      const mudar = (estado: 'hidden' | 'visible') => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => estado });
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => estado === 'hidden' });
        document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
      };
      const olho = new MutationObserver(() => {
        if (!document.querySelector('[data-testid="lista-viagens"]')) return;
        olho.disconnect();
        w.__voltas++;
        mudar('hidden');
        Date.now = () => agora() + ms;
        mudar('visible');
      });
      olho.observe(document, { childList: true, subtree: true });
    }, segundos * 1000);
    await page.goto('/');
    await expect(page.getByTestId('viagem-passada')).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __voltas: number }).__voltas), 'voltou uma vez').toBe(1);
    await expect.poll(() => m.contar(VIAGENS)).toBe(leituras);
    // Nem uma leitura a mais depois.
    await page.waitForTimeout(600);
    expect(m.contarEnviados(VIAGENS)).toBe(leituras);
  });

test('P120: durante a releitura a lista não some; a que saiu some ao chegar a resposta', async ({ page }) => {
  const m = await montar(page, ['passada', 'proxima', 'distante']);
  await abrirLista(page, true);
  const liberar = m.segurar(VIAGENS);
  const lidas = m.contar(VIAGENS);
  await fora(page, 61, () => void (m.viagens = m.viagens.filter((v) => v.id !== 'distante')));
  await expect.poll(() => m.contar(VIAGENS)).toBe(lidas + 1);
  for (const id of ['passada', 'proxima', 'distante']) await expect(page.getByTestId(`viagem-${id}`)).toBeVisible();
  liberar();
  await expect(page.getByTestId('viagem-distante')).toHaveCount(0);
  await expect(page.getByTestId('viagem-proxima')).toBeVisible();
});

test('P120: a releitura falha → a última lista fica, com o aviso de desatualizada; a seguinte, certa, tira o aviso', async ({
  page,
}) => {
  const m = await montar(page, ['passada', 'proxima']);
  await abrirLista(page, true);
  m.regra(VIAGENS, SEM_REDE, 'resposta', 1);
  await fora(page, 61);
  await expect(page.getByTestId('lista-desatualizada')).toBeVisible();
  await expect(page.getByTestId('viagem-proxima')).toBeVisible();
  await expect(page.getByTestId('viagem-passada')).toBeVisible();
  await fora(page, 61);
  await expect(page.getByTestId('lista-desatualizada')).toHaveCount(0);
  await expect(page.getByTestId('viagem-proxima')).toBeVisible();
});

test('P120: /admin: a lista da barra lateral também é relida, sem abrir a viagem', async ({ page }) => {
  const m = await montar(page, ['proxima']);
  await page.goto('/admin');
  await naBarra(page, () => expect(page.getByTestId('viagem-proxima')).toBeVisible());
  const lidas = m.contarEnviados(VIAGENS);
  await fora(page, 40, () => novaViagem(m));
  await page.waitForTimeout(500);
  expect(m.contarEnviados(VIAGENS)).toBe(lidas);
  await fora(page, 30);
  await naBarra(page, () => expect(page.getByTestId('viagem-nova')).toBeVisible());
  expect(caminho(page)).toBe('/admin');
  await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
});

test('P120: a sessão venceu enquanto o app estava fora → a releitura leva à tela de entrada', async ({ page }) => {
  const m = await montar(page, ['passada']);
  await page.goto('/');
  await expect(page.getByTestId('viagem-passada')).toBeVisible();
  await fora(page, 61, () => void (m.eu = null));
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  await expect(page.getByTestId('viagem-passada')).toHaveCount(0);
});
