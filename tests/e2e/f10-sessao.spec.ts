import type { Page } from '@playwright/test';
import { passkeySimulado, vigiarTela, vistos } from './f14-correcoes-apoio';
import {
  abrirDias,
  abrirLugares,
  abrirMenu,
  ADICIONAR,
  barra,
  caixa,
  campoLink,
  campoNome,
  cartao,
  D,
  dialogoDias,
  ENDERECO,
  ESCRITA,
  salvarLugar,
  VISITAR,
  type MundoF10,
} from './f10-apoio';
import { contarPedidosApi } from './f16-navegar';
import { expect, test } from './helpers';

// F10, PR 1: a sessão vence ou a conta é trocada noutra aba com a seção Lugares aberta ("como nas reservas": P130 e C28).
// API e passkey simulados. Nenhum teste recarrega a página: a tela precisa descobrir sozinha.

test.use({ serviceWorkers: 'block' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'a seção Lugares, no PR 1, só existe no computador');
});

const SEGREDOS = /Praia|Farol Velho|Café & Pão|Bar da Praia|Mirante/;
/** Cada escrita que a pessoa pode estar fazendo, parada antes do último toque; devolve o toque. */
const ACOES: Record<string, (page: Page) => Promise<() => Promise<void>>> = {
  adicionar: async (page) => {
    await page.getByTestId('novo-lugar').first().click();
    await campoLink(page).fill(barra('0xf1:0x1', 'Mirante'));
    await caixa(page.getByTestId('form-lugar'), D(8)).check();
    return () => salvarLugar(page).click();
  },
  'mudar os dias': async (page) => {
    await abrirDias(page, 'farol', VISITAR);
    await caixa(dialogoDias(page), D(8)).check();
    return () => page.getByTestId('salvar-dias').click();
  },
  renomear: async (page) => {
    await abrirMenu(page, 'farol', VISITAR);
    await page.getByTestId('renomear-lugar').click();
    await page.getByTestId('lugar-nome-novo').fill('Mirante');
    return () => page.getByTestId('salvar-nome-lugar').click();
  },
  excluir: async (page) => {
    await abrirMenu(page, 'farol', VISITAR);
    await page.getByTestId('excluir-lugar').click();
    return () => page.getByTestId('confirmar').click();
  },
};
const foto = (m: MundoF10) => structuredClone(m.lugares);

for (const [acao, preparar] of Object.entries(ACOES)) {
  test(`Interface: a sessão vence antes de ${acao}: vai à entrada, sem diálogo nem dado da viagem; a mesma conta volta a Lugares`, async ({
    page,
  }) => {
    const api = contarPedidosApi(page);
    const { m } = await abrirLugares(page);
    await passkeySimulado(page, m, () => m.pessoas.get('ana')!);
    await page.reload();
    await expect(cartao(page, 'farol', VISITAR)).toBeVisible();
    const tocar = await preparar(page);
    const antes = foto(m);
    await api.esperarSemPedidos();
    m.eu = null;
    await tocar();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(SEGREDOS);
    expect(foto(m)).toEqual(antes);
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
    await expect(page).toHaveURL(new RegExp(`${ENDERECO}$`));
    await expect(cartao(page, 'farol', VISITAR)).toBeVisible();
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });

  test(`Interface: a conta é trocada noutra aba antes de ${acao}: nada é gravado, a ação sai uma vez só, e nada da Ana fica na tela`, async ({
    page,
  }) => {
    const api = contarPedidosApi(page);
    const { m } = await abrirLugares(page, { mais: (m) => void m.pessoa('Caio', 'caio') });
    const tocar = await preparar(page);
    const antes = foto(m);
    await api.esperarSemPedidos();
    const escritas = m.contarEnviados(ESCRITA);
    m.entrarComo(m.pessoas.get('caio')!);
    await tocar();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Caio');
    await expect(page.locator('body')).not.toContainText(SEGREDOS);
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    expect((await m.contarEnviadosDepois(ESCRITA)) - escritas).toBe(1);
    expect(foto(m)).toEqual(antes);
    // Só a ação foi recusada pela conta; as leituras seguintes já são do Caio.
    expect(m.contaRecusada.map((c) => c.conta)).toEqual(['ana']);
  });
}

test('Interface: a conta é trocada para outro membro da viagem: o rascunho e as ações do criador não passam para ele', async ({
  page,
}) => {
  const api = contarPedidosApi(page);
  const { m } = await abrirLugares(page);
  const tocar = await ACOES.adicionar!(page);
  await api.esperarSemPedidos();
  m.entrarComo(m.pessoas.get('bia')!);
  await tocar();
  await expect(page.getByTestId('status')).toHaveText('Conectado como Bia');
  await api.esperarSemPedidos();
  await expect(page.locator('[data-testid^="escolher-dias-"]')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('Mirante');
  if (await campoNome(page).isVisible()) await expect(campoNome(page)).toHaveValue('');
  expect(m.contar(ADICIONAR)).toBe(1);
  expect(m.lugares).toHaveLength(3);
});

test('Interface: a sessão vence em Lugares e entra outra conta: vai a /admin, sem nada nem mensagem da viagem de antes', async ({
  page,
}) => {
  const api = contarPedidosApi(page);
  const { m } = await abrirLugares(page);
  const caio = m.pessoa('Caio', 'caio');
  await passkeySimulado(page, m, () => caio);
  await page.reload();
  await expect(cartao(page, 'farol', VISITAR)).toBeVisible();
  await api.esperarSemPedidos();
  m.eu = null;
  await page.getByTestId('atualizar').click();
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  const lidas = m.contarEnviados(/^GET \/api\/viagens\/v1/);
  await vigiarTela(page);
  await page.getByTestId('entrar').click();
  await expect(page.getByTestId('status')).toHaveText('Conectado como Caio');
  await expect(page).toHaveURL(/\/admin$/);
  expect((await m.contarEnviadosDepois(/^GET \/api\/viagens\/v1/)) - lidas).toBe(0);
  expect((await vistos(page)).mensagens).toEqual([]);
  await expect(page.locator('body')).not.toContainText(SEGREDOS);
});
