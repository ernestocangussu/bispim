import type { Page } from '@playwright/test';
import {
  ADICIONAR,
  abrirIphone,
  abrirMenu,
  APAGAR,
  barra,
  bloco,
  caixa,
  campoLink,
  campoNome,
  cartao,
  ENDERECO,
  IPHONE,
  IPHONE_LUGARES,
  J,
  LER,
  salvarLugar,
  semCamada,
  VISITAR,
  type MundoF10,
} from './f10-apoio';
import { simularGastos } from './f05-apoio';
import { SEM_REDE } from './f14-tela-apoio';
import { caminhoDo, cenaConvite } from './f14-convite-simulado';
import { descoberto } from './f16-apoio';
import { contarPedidosApi, esperarLeitura } from './f16-navegar';
import { expect, test } from './helpers';

// F10, PR 3b (C41 a C43, C46 e bordas): do iPhone para a seção Lugares do /admin e de volta, com a API simulada. Larguras,
// letra e temas (C44, C45): f10-iphone-largura.spec.ts; as linhas só para ler (C47): f10-iphone.spec.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'o caminho do iPhone');
});

const editar = (page: Page) => page.getByTestId('editar-lugares');
const voltar = (page: Page) => page.getByTestId('voltar-ao-iphone');
const titulo = (page: Page) => page.getByTestId('titulo-viagem');
const noCaminho = (page: Page, caminho: string) => expect(page).toHaveURL(new RegExp(`:\\d+${caminho}$`));
const doDia = (page: Page, d: string) => page.getByTestId(`lugares-do-dia-${d}`);

type Api = ReturnType<typeof contarPedidosApi>;
/** Abre a aba Lugares do iPhone, com os pedidos contados desde o início. */
async function abrir(page: Page, o: Parameters<typeof abrirIphone>[1] = {}) {
  const api = contarPedidosApi(page);
  return { api, ...(await abrirIphone(page, { caminho: IPHONE_LUGARES, ...o })) };
}
/** Da aba Lugares para o /admin, com a seção pronta. */
async function irEditar(page: Page, api: Api) {
  await editar(page).click();
  await noCaminho(page, ENDERECO);
  await expect(page.getByTestId('novo-lugar').first()).toBeVisible();
  await api.esperarSemPedidos();
}
/** Do /admin para o iPhone, pelo botão ou pelo gesto (o voltar do navegador). */
async function sair(page: Page, como: 'botão' | 'gesto') {
  if (como === 'botão') await voltar(page).click();
  else await page.goBack();
  await noCaminho(page, IPHONE_LUGARES);
}
async function preencher(page: Page, dia: string) {
  await page.getByTestId('novo-lugar').first().click();
  await campoLink(page).fill(barra('0xf1:0x1', 'Mirante'));
  await expect(campoNome(page)).toHaveValue('Mirante');
  await caixa(page.getByTestId('form-lugar'), dia).check();
}

for (const [eu, texto] of [
  ['ana', 'Adicionar ou editar'],
  ['bia', 'Adicionar lugar'],
] as const)
  test(`C41: ${eu === 'ana' ? 'criador' : 'outro membro'}: "${texto}" abre a seção Lugares da mesma viagem, sem recarregar nem pedir login`, async ({
    page,
  }) => {
    const { api, m } = await abrir(page, { eu });
    await expect(editar(page)).toHaveText(texto);
    // Antes dos blocos.
    const [b, l] = [(await editar(page).boundingBox())!, (await bloco(page, VISITAR).boundingBox())!];
    expect(b.y + b.height, 'antes dos blocos').toBeLessThanOrEqual(l.y);
    // A marca some, e um documento é pedido, se a página recarregar.
    await page.evaluate(() => void ((window as unknown as { marca: string }).marca = 'a mesma página'));
    const documentos: string[] = [];
    page.on('request', (r) => void (r.resourceType() === 'document' && documentos.push(r.url())));
    const contas = m.contarEnviados(/^GET \/api\/me$/);
    await irEditar(page, api);
    await expect(titulo(page)).toHaveText('Praia');
    await expect(cartao(page, 'cafe', J(17))).toBeVisible();
    const inteira = () => page.evaluate(() => (window as unknown as { marca?: string }).marca);
    expect(await inteira(), 'ida').toBe('a mesma página');
    await expect(page.getByTestId('entrar')).toHaveCount(0);
    await sair(page, 'botão');
    await expect(cartao(page, 'cafe', J(17))).toBeVisible();
    expect(await inteira(), 'volta').toBe('a mesma página');
    expect(documentos).toEqual([]);
    expect(m.contarEnviados(/^GET \/api\/me$/), 'a conta não é lida de novo').toBe(contas);
  });

for (const como of ['botão', 'gesto'] as const)
  test(`C42: adicionar num dia e voltar (${como}) mostra o lugar na aba Lugares e no dia do Roteiro; excluir e voltar o tira dos dois`, async ({
    page,
  }) => {
    const { api, m } = await abrir(page);
    await irEditar(page, api);
    await preencher(page, J(18));
    await salvarLugar(page).click();
    await expect(page.getByTestId(`lugares-${J(18)}`)).toContainText('Mirante');
    const id = m.lugares.at(-1)!.id;
    expect(m.lugarPorId(id)).toMatchObject({ nome: 'Mirante', dias: [J(18)] });
    await api.esperarSemPedidos();
    await sair(page, como);
    await expect(cartao(page, id, J(18))).toContainText('Mirante');
    await esperarLeitura(page);
    await page.getByTestId('aba-roteiro').click();
    await expect(doDia(page, J(18))).toContainText('Mirante');
    await esperarLeitura(page);

    await page.getByTestId('aba-lugares').click();
    await irEditar(page, api);
    await abrirMenu(page, id, J(18));
    await page.getByTestId('excluir-lugar').click();
    await page.getByTestId('confirmar').click();
    await expect(cartao(page, id, J(18))).toHaveCount(0);
    await semCamada(page);
    expect(m.lugarPorId(id)).toBeUndefined();
    await api.esperarSemPedidos();
    await sair(page, como);
    await expect(cartao(page, 'cafe', J(17))).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Mirante');
    await esperarLeitura(page);
    await page.getByTestId('aba-roteiro').click();
    await expect(cartao(page, 'cafe', J(17))).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Mirante');
    await expect(doDia(page, J(18))).toHaveCount(0);
  });

test('Interface: ao voltar, a aba relê os lugares: mostra também o que outra pessoa mudou enquanto o /admin estava aberto', async ({
  page,
}) => {
  const { api, m, v } = await abrir(page);
  await irEditar(page, api);
  m.lugar(v, m.pessoas.get('bia')!, { id: 'n1', nome: 'Novo da Bia', mapsLink: barra('0xe2:0x1') });
  await sair(page, 'botão');
  await expect(cartao(page, 'n1', VISITAR)).toBeVisible();
});

for (const [secao, visto, destino] of [
  ['/lugares', 'novo-lugar', IPHONE_LUGARES],
  ['/reservas', 'nova-reserva', `${IPHONE}/reservas`],
  ['/grupo', 'lista-membros', `${IPHONE}/grupo`],
  // F05, PR 4 (G37).
  ['/gastos', 'novo-gasto', `${IPHONE}/gastos`],
  ['/roteiro', 'roteiro', IPHONE],
  // F16, PR 4a (E2): sem seção, a Visão geral; "Voltar" leva ao Roteiro do iPhone.
  ['', 'secao-geral', IPHONE],
] as const)
  test(`C43: no /admin em ${secao || 'viagem sem seção'}, "Voltar" leva a ${destino}, com o foco no título`, async ({
    page,
  }) => {
    const { api } = await abrir(page, { caminho: `/admin${IPHONE}${secao}`, mais: (m) => void simularGastos(m) });
    await expect(page.getByTestId(visto).first()).toBeVisible();
    await api.esperarSemPedidos();
    await expect(voltar(page)).toHaveText(/^\W*Voltar$/);
    await voltar(page).click();
    await noCaminho(page, destino);
    const aba = destino.split('/')[3] ?? 'roteiro';
    await expect(page.getByTestId(`aba-${aba}`)).toHaveAttribute('aria-current', 'page');
    await expect(titulo(page)).toHaveText('Praia');
    await expect(titulo(page)).toBeFocused();
    // O link criou entrada no histórico: voltar reabre a seção do /admin.
    await api.esperarSemPedidos();
    await page.goBack();
    await noCaminho(page, `/admin${IPHONE}${secao}`);
    await expect(page.getByTestId(visto).first()).toBeVisible();
  });

test('C43: depois de trocar de seção no /admin, "Voltar" leva à seção que está aberta', async ({ page }) => {
  const { api } = await abrir(page);
  await irEditar(page, api);
  await page.getByTestId('trocar-viagem').click();
  await page.getByTestId('aba-reservas').click();
  await expect(page.getByTestId('nova-reserva')).toBeVisible();
  await semCamada(page);
  await api.esperarSemPedidos();
  await voltar(page).click();
  await noCaminho(page, `${IPHONE}/reservas`);
  await expect(page.getByTestId('reserva-museu')).toBeVisible();
});

test('C43: o voltar do navegador, logo depois de abrir, leva à aba Lugares; o foco vai ao título ao abrir', async ({
  page,
}) => {
  const { api } = await abrir(page);
  await editar(page).click();
  await noCaminho(page, ENDERECO);
  await expect(titulo(page)).toBeFocused();
  await api.esperarSemPedidos();
  await page.goBack();
  await noCaminho(page, IPHONE_LUGARES);
  await expect(page.getByTestId('aba-lugares')).toHaveAttribute('aria-current', 'page');
  await expect(cartao(page, 'farol', VISITAR)).toBeVisible();
  await expect(editar(page)).toBeVisible();
});

test('C46: sem nenhum lugar, o botão abre a seção, e o primeiro lugar adicionado aparece ao voltar', async ({
  page,
}) => {
  const { api } = await abrir(page, { mais: (m) => void (m.lugares = []) });
  await irEditar(page, api);
  await preencher(page, J(18));
  await salvarLugar(page).click();
  await expect(bloco(page, J(18))).toContainText('Mirante');
  await api.esperarSemPedidos();
  await sair(page, 'botão');
  await expect(bloco(page, J(18))).toContainText('Mirante');
  await expect(page.getByTestId('sem-lugares')).toHaveCount(0);
});

test('C46: a primeira leitura falha: só o erro e "Carregar lugares de novo"; o botão só aparece quando a lista chega', async ({
  page,
}) => {
  const { m } = await abrir(page, { mais: (m) => m.regra(LER, SEM_REDE) });
  const deNovo = page.getByTestId('carregar-lugares').filter({ visible: true });
  await expect(deNovo).toHaveText('Carregar lugares de novo');
  await expect(page.getByText(/Não foi possível carregar os lugares/).first()).toBeVisible();
  await expect(editar(page)).toHaveCount(0);
  await expect(page.getByTestId('sem-lugares')).toHaveCount(0);
  // Enquanto a lista não chegou, também não.
  const liberar = m.segurar(LER);
  const lidas = m.contarEnviados(LER);
  await deNovo.click();
  await expect.poll(() => m.contarEnviados(LER)).toBe(lidas + 1);
  await page.waitForTimeout(300);
  await expect(editar(page)).toHaveCount(0);
  liberar();
  await expect(editar(page)).toBeVisible();
  await expect(cartao(page, 'farol', VISITAR)).toBeVisible();
});

test('Borda: removida da viagem com o /admin aberto a partir do iPhone → /admin, com a mensagem, sem os dois botões', async ({
  page,
}) => {
  const { api, v } = await abrir(page, { eu: 'bia' });
  await irEditar(page, api);
  v.ativos = ['ana'];
  await page.getByTestId('atualizar').click();
  await noCaminho(page, '/admin');
  await descoberto(page.getByTestId('erro'), 'mensagem de quem foi removido');
  await expect(voltar(page)).toHaveCount(0);
  await expect(editar(page)).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(/Farol Velho|Café & Pão|Bar da Praia/);
});

for (const admin of [true, false])
  test(`Borda: convite aberto no endereço da aba Lugares${admin ? ' do /admin' : ''}: nenhum dos dois botões`, async ({
    page,
  }) => {
    const s = await cenaConvite(page);
    const minha = s.m.viagens.find((v) => v.criadorId === s.ana.id)!;
    const busca = new URL(caminhoDo(s.c), 'http://x').search;
    await page.goto(`${admin ? '/admin' : ''}/viagens/${minha.id}/lugares${busca}`);
    await expect(page.getByTestId('convite-viagem')).toBeVisible();
    await page.waitForTimeout(300);
    await expect(voltar(page)).toHaveCount(0);
    await expect(editar(page)).toHaveCount(0);
  });

// ---------------------------------------------------------------------------------------------------------------------
// P366: sair com um salvamento em curso. "Ao voltar, a aba relê os lugares e mostra a mudança" (Interface).

/**
 * Segura uma escrita antes de o servidor aplicá-la e, se `leituraVelha`, a releitura seguinte, já calculada (sem a
 * mudança). Devolve como soltar cada uma.
 */
async function segurarEscrita(page: Page, m: MundoF10, casa: RegExp, leituraVelha: boolean) {
  const soltarEscrita = m.segurar(casa);
  let soltarLeitura!: () => void;
  const solta = new Promise<void>((ok) => (soltarLeitura = ok));
  let armada = false;
  let calculada = false;
  await page.route('**/api/viagens/v1/lugares', async (r) => {
    if (!leituraVelha || !armada || calculada || r.request().method() !== 'GET') return r.fallback();
    calculada = true;
    const velha = m.responder('GET', '/api/viagens/v1/lugares', null)!;
    await solta;
    await r.fulfill({ status: velha.status, json: velha.json });
  });
  return { soltarEscrita, soltarLeitura, armar: () => void (armada = true), calculou: () => calculada };
}

for (const ordem of ['antes', 'depois'] as const)
  for (const onde of ['a aba Lugares', 'o dia do Roteiro'] as const)
    test(`P366: "Voltar" com o lugar ainda sendo salvo, e a releitura respondida ${ordem} do fim do salvamento: ${onde} mostra o lugar`, async ({
      page,
    }) => {
      const { api, m } = await abrir(page);
      await irEditar(page, api);
      const s = await segurarEscrita(page, m, ADICIONAR, ordem === 'depois');
      await preencher(page, J(18));
      await salvarLugar(page).click();
      await expect.poll(() => m.contar(ADICIONAR), 'o pedido chegou ao servidor').toBe(1);
      const lidas = m.contarEnviados(LER);
      s.armar();
      await sair(page, 'botão');
      await expect.poll(() => m.contarEnviados(LER), 'a aba relê').toBeGreaterThan(lidas);
      if (ordem === 'antes') await esperarLeitura(page);
      else await expect.poll(() => s.calculou()).toBe(true);
      s.soltarEscrita();
      await expect.poll(() => m.lugares.at(-1)!.nome, 'o servidor gravou').toBe('Mirante');
      // Dá tempo de a resposta do salvamento chegar antes da releitura presa.
      await page.waitForTimeout(300);
      s.soltarLeitura();
      if (onde === 'o dia do Roteiro') await page.getByTestId('aba-roteiro').click();
      await expect(onde === 'a aba Lugares' ? bloco(page, J(18)) : doDia(page, J(18))).toContainText('Mirante');
    });

test('P366: com a exclusão em curso, o diálogo não deixa sair, nem pelo gesto; depois dela, "Voltar" mostra os dois sem o lugar', async ({
  page,
}) => {
  const { api, m } = await abrir(page);
  await irEditar(page, api);
  const soltar = m.segurar(APAGAR);
  await abrirMenu(page, 'bar', J(17));
  await page.getByTestId('excluir-lugar').click();
  await page.getByTestId('confirmar').click();
  await expect.poll(() => m.contar(APAGAR), 'o pedido chegou ao servidor').toBe(1);
  for (const vez of [1, 2]) {
    await page.goBack();
    await page.waitForTimeout(300);
    await noCaminho(page, ENDERECO);
    await expect(page.getByRole('alertdialog'), `voltar ${vez}`).toBeVisible();
  }
  soltar();
  await semCamada(page);
  await expect(cartao(page, 'bar', J(17))).toHaveCount(0);
  await api.esperarSemPedidos();
  await sair(page, 'botão');
  await expect(cartao(page, 'cafe', J(17))).toBeVisible();
  await expect(cartao(page, 'bar', J(17))).toHaveCount(0);
  await esperarLeitura(page);
  await page.getByTestId('aba-roteiro').click();
  await expect(cartao(page, 'cafe', J(17))).toBeVisible();
  await expect(cartao(page, 'bar', J(17))).toHaveCount(0);
});
