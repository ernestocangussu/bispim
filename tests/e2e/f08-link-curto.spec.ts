import type { Page, Request } from '@playwright/test';
import { CRIAR, linkDoLugar, simularF03 } from './f03-tela-apoio';
import { ESPERA_ENVIADOS_MS } from './f14-tela-apoio';
import { recuperacaoSimulada } from './f16-apoio';
import { contrastes } from './f16-contraste';
import { abrirReserva } from './f16-navegar';
import { expect, test } from './helpers';

// F08, PR 2, telas com a API simulada (iphone-pro (WebKit) e desktop (Chromium)): o link do botão Compartilhar no formulário do computador (C11 a C14, C19
// a C23) e "Como chegar" de um lugar da busca no iPhone (C12). POST /api/maps/link-longo é respondido aqui, no formato da
// spec. Regra e cálculo: tests/scripts/f08-rota-maps.test.ts e tests/unit/f08-link-curto.test.ts; de ponta a ponta, com o
// encurtador falso: f08-link-curto.passkey.spec.ts. Lugares públicos.

test.use({ serviceWorkers: 'block' });

const ADMIN = '/admin/viagens/v1/reservas';
const curto = (id: string) => `https://maps.app.goo.gl/${id}`;
const daBusca = (texto: string) =>
  `https://maps.google.com/?q=${encodeURIComponent(texto).replaceAll('%20', '+')}&ftid=0x1:0x2`;
const TORRE = 'Torre de Belém, Av. Brasília & Tejo, 1400-038 Lisboa, Portugal';
const LUGAR = daBusca(TORRE);
const PINO = 'https://maps.google.com/?q=38.6915837,-9.2159774';
const ROTA = 'https://maps.google.com/?saddr=Porto,+Portugal&daddr=Madrid,+Spain';
const BARRA = linkDoLugar('Museu do Farol', 12.3456, -45.6789);
const INDISPONIVEL =
  'Não deu para ler este link agora. Abra o lugar no Google Maps pelo navegador e copie o endereço da barra.';
const INCOMPLETO = 'O link está incompleto. Copie-o de novo no botão Compartilhar.';
const SEM_ID = ['https://maps.app.goo.gl', 'https://maps.app.goo.gl/', 'https://goo.gl/maps', 'https://goo.gl/maps/'];

/** Resposta de cada link curto: o link longo, 'indisponivel' (503) ou 'sem-rede'. Link fora da lista: 503. */
type Respostas = Record<string, string>;

async function abrir(page: Page, respostas: Respostas = {}, caminho = ADMIN) {
  const m = await simularF03(page, (m) => {
    const ana = m.pessoa('Ana', 'ana');
    const v = m.viagem({ id: 'v1', nome: 'Lisboa', criador: ana });
    m.reserva(v, ana, {
      id: 'torre',
      tipo: 'atracao',
      titulo: 'Passeio',
      inicio: { local: '2027-01-12T10:00', fuso: 'Europe/Lisbon' },
      origem: 'Torre de Belém',
      mapsLink: LUGAR,
    });
    m.entrarComo(ana);
  });
  const pedidos: { link: unknown; conta: string | undefined }[] = [];
  const presos = new Map<string, Promise<void>>();
  await page.route('**/api/maps/link-longo', async (rota) => {
    const req = rota.request();
    const { link } = req.postDataJSON() as { link: string };
    pedidos.push({ link, conta: req.headers()['x-conta'] });
    await presos.get(link.trim());
    const r = respostas[link.trim()] ?? 'indisponivel';
    if (r === 'sem-rede') return rota.abort('internetdisconnected');
    if (r === 'indisponivel') return rota.fulfill({ status: 503, json: { erro: 'link_curto_indisponivel' } });
    return rota.fulfill({ status: 200, json: { link: r } });
  });
  /** Segura a resposta deste link até chamar a função devolvida, que espera a tela recebê-la e ter tempo de reagir. */
  const segurar = (link: string) => {
    let soltar!: () => void;
    presos.set(link, new Promise<void>((ok) => (soltar = ok)));
    return async () => {
      const deste = (r: Request) => (r.postData() ?? '').includes(link);
      const chegou = Promise.race([
        page.waitForEvent('requestfinished', deste),
        page.waitForEvent('requestfailed', deste),
      ]);
      soltar();
      await chegou;
      await page.waitForTimeout(300);
    };
  };
  await recuperacaoSimulada(page, true);
  await page.goto(caminho);
  await expect(page.getByTestId('reserva-torre')).toBeVisible();
  return { m, pedidos, segurar };
}

async function nova(page: Page) {
  await page.getByTestId('nova-reserva').click();
  await page.getByTestId('campo-tipo').selectOption('atracao');
  await page.getByTestId('campo-titulo').fill('Nova');
  await page.getByTestId('campo-inicio-data').fill('2027-01-15');
}
/**
 * Para o relógio da página (C21): a espera de 400 ms só anda com `page.clock.runFor`, e nada depende da velocidade da
 * máquina. Chame com o formulário já aberto.
 */
async function pararRelogio(page: Page) {
  const agora = Date.now();
  await page.clock.install({ time: agora });
  await page.clock.pauseAt(agora + 60_000);
}
/** Tempo real para um pedido proibido sair e chegar, com o relógio da página parado. */
const assentar = (page: Page) => page.waitForTimeout(ESPERA_ENVIADOS_MS);
const campo = (page: Page) => page.getByTestId('campo-maps-link');
const local = (page: Page) => page.getByTestId('campo-origem');
const lendo = (page: Page) => page.getByTestId('lendo-link');
const erro = (page: Page) => page.getByTestId('erro-maps-link');
const salvar = (page: Page) => page.getByTestId('salvar-reserva');
const trocarTipo = (page: Page, tipo: string) => page.getByTestId('campo-tipo').selectOption(tipo);
/** O valor de todos os campos do formulário à vista (C22: a leitura não mexe em nenhum). */
const valores = (page: Page) =>
  page
    .getByTestId('form-reserva')
    .locator('input, select, textarea')
    .evaluateAll((es) => es.map((e) => [e.getAttribute('data-testid'), (e as HTMLInputElement).value]));
const destino = async (page: Page, id: string) =>
  new URL((await (await abrirReserva(page, id)).getByTestId('como-chegar').getAttribute('href'))!).searchParams.get(
    'destination',
  );

test.describe('Computador: colar o link do botão Compartilhar', () => {
  test.beforeEach(({ page: _ }, info) => {
    test.skip(info.project.name !== 'desktop', 'o campo do link só existe no computador');
  });

  test('C11: pino solto: o campo vira o link longo, a reserva é salva com ele e "Como chegar" vai às coordenadas', async ({
    page,
  }) => {
    const { m, pedidos } = await abrir(page, { [curto('pino')]: PINO });
    await nova(page);
    await campo(page).fill(`  ${curto('pino')} `);
    await expect(campo(page)).toHaveValue(PINO);
    await expect(lendo(page)).toHaveCount(0);
    await expect(erro(page)).toHaveCount(0);
    expect(pedidos.map((p) => p.conta)).toEqual(['ana']);
    await salvar(page).click();
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(m.corpos(CRIAR)[0]).toMatchObject({ mapsLink: PINO });
    expect(await destino(page, m.reservas.find((r) => r.titulo === 'Nova')!.id)).toBe('38.6915837,-9.2159774');
  });

  test('C12/C20: lugar da busca: "Lendo o link…" com Salvar desativado; depois o nome, o local preenchido e a rota pelo texto inteiro', async ({
    page,
  }) => {
    const { m, segurar } = await abrir(page, { [curto('torre')]: LUGAR });
    await nova(page);
    const soltar = segurar(curto('torre'));
    await campo(page).fill(curto('torre'));
    await expect(lendo(page)).toHaveText('Lendo o link…');
    await expect(salvar(page)).toBeDisabled();
    // Enter no campo também não salva.
    await campo(page).press('Enter');
    expect(await m.contarEnviadosDepois(CRIAR)).toBe(0);
    await expect(erro(page)).toHaveCount(0);

    await soltar();
    await expect(campo(page)).toHaveValue(LUGAR);
    await expect(lendo(page)).toHaveCount(0);
    await expect(page.getByTestId('lugar-lido')).toContainText('Torre de Belém');
    await expect(page.getByTestId('lugar-lido')).not.toContainText('Brasília');
    await expect(local(page)).toHaveValue('Torre de Belém');
    await expect(salvar(page)).toBeEnabled();
    await salvar(page).click();
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(m.corpos(CRIAR)[0]).toMatchObject({ mapsLink: LUGAR, origem: 'Torre de Belém' });
    const r = m.reservas.find((r) => r.titulo === 'Nova')!;
    expect(r).toMatchObject({ lugarMaps: TORRE, ponto: null });
    expect(await destino(page, r.id)).toBe(TORRE);
  });

  test('C12: o local que a pessoa digitou não muda', async ({ page }) => {
    await abrir(page, { [curto('torre')]: LUGAR });
    await nova(page);
    await local(page).fill('Portão 3');
    await campo(page).fill(curto('torre'));
    await expect(page.getByTestId('lugar-lido')).toContainText('Torre de Belém');
    await expect(local(page)).toHaveValue('Portão 3');
  });

  for (const caso of ['indisponivel', 'sem-rede'])
    test(`C13: ${caso}: mensagem e foco no campo, nada é gravado; o link da barra resolve`, async ({ page }) => {
      const { m, segurar } = await abrir(page, { [curto('falha')]: caso });
      await nova(page);
      // Com o foco em outro campo: a mensagem o traz de volta.
      const soltar = segurar(curto('falha'));
      await campo(page).fill(curto('falha'));
      await expect(lendo(page)).toBeVisible();
      await page.getByTestId('campo-titulo').focus();
      await soltar();
      await expect(erro(page)).toHaveText(INDISPONIVEL);
      await expect(campo(page)).toBeFocused();
      const id = await erro(page).getAttribute('id');
      expect((await campo(page).getAttribute('aria-describedby'))?.split(/\s+/)).toContain(id);
      await expect(lendo(page)).toHaveCount(0);
      await expect(page.getByTestId('lugar-lido')).toHaveCount(0);
      await expect(local(page)).toHaveValue('');
      await salvar(page).click();
      await expect(erro(page)).toBeVisible();
      expect(await m.contarEnviadosDepois(CRIAR)).toBe(0);

      await campo(page).fill(BARRA);
      await expect(erro(page)).toHaveCount(0);
      await salvar(page).click();
      await expect(page.getByTestId('form-reserva')).toHaveCount(0);
      expect(m.corpos(CRIAR)[0]).toMatchObject({ mapsLink: BARRA });
    });

  test('C14: rota: o campo vira o link longo e mostra a recusa de link sem lugar; nada é gravado', async ({ page }) => {
    const { m } = await abrir(page, { [curto('rota')]: ROTA });
    await nova(page);
    await campo(page).fill(curto('rota'));
    await expect(campo(page)).toHaveValue(ROTA);
    await expect(erro(page)).toBeVisible();
    const recusa = (await erro(page).innerText()).trim();
    expect(recusa).not.toBe(INDISPONIVEL);
    await expect(page.getByTestId('lugar-lido')).toHaveCount(0);
    await expect(salvar(page)).toBeEnabled();
    await salvar(page).click();
    await expect(erro(page)).toHaveText(recusa);
    // É a recusa do PR 1: a mesma mensagem de um link de rota da barra.
    await campo(page).fill('https://www.google.com/maps/dir/Praça/Museu/@12.3,-45.6,13z/data=!4m2!4m1!3e0');
    await salvar(page).click();
    await expect(erro(page)).toHaveText(recusa);
    expect(await m.contarEnviadosDepois(CRIAR)).toBe(0);
  });

  test('C19: a resposta atrasada é descartada: o campo fica com o link da barra, com outro link curto ou vazio', async ({
    page,
  }) => {
    const { segurar } = await abrir(page, {
      [curto('torre')]: LUGAR,
      [curto('pino')]: PINO,
      [curto('falha')]: 'indisponivel',
    });
    await nova(page);
    let soltar = segurar(curto('torre'));
    await campo(page).fill(curto('torre'));
    await expect(lendo(page)).toBeVisible();
    await campo(page).fill(BARRA);
    await expect(lendo(page)).toHaveCount(0);
    await expect(salvar(page)).toBeEnabled();
    await soltar();
    await expect(campo(page)).toHaveValue(BARRA);
    await expect(page.getByTestId('lugar-lido')).toContainText('Museu do Farol');
    await expect(local(page)).toHaveValue('Museu do Farol');

    // Dois links curtos: a resposta do primeiro chega enquanto o segundo ainda é lido, e não encerra a espera dele.
    await campo(page).fill('');
    soltar = segurar(curto('falha'));
    const soltarPino = segurar(curto('pino'));
    await campo(page).fill(curto('falha'));
    await expect(lendo(page)).toBeVisible();
    await campo(page).fill(curto('pino'));
    await soltar();
    await expect(campo(page)).toHaveValue(curto('pino'));
    await expect(lendo(page)).toBeVisible();
    await expect(salvar(page)).toBeDisabled();
    await expect(erro(page)).toHaveCount(0);
    await soltarPino();
    await expect(campo(page)).toHaveValue(PINO);

    // Campo limpo: um erro atrasado não mostra mensagem nem puxa o foco.
    soltar = segurar(curto('outra-falha'));
    await campo(page).fill(curto('outra-falha'));
    await expect(lendo(page)).toBeVisible();
    await campo(page).fill('');
    await page.getByTestId('campo-titulo').focus();
    await soltar();
    await expect(campo(page)).toHaveValue('');
    await expect(erro(page)).toHaveCount(0);
    await expect(page.getByTestId('campo-titulo')).toBeFocused();
  });

  test('C21: digitado letra por letra: um pedido só, do link inteiro, 400 ms depois da última letra; até lá, nada é salvo', async ({
    page,
  }) => {
    const { m, pedidos } = await abrir(page, { [curto('torre')]: LUGAR });
    await nova(page);
    await pararRelogio(page);
    await campo(page).pressSequentially(curto('tor'));
    await expect(salvar(page)).toBeDisabled();
    // Cada letra recomeça a espera: 300 + 399 ms passam dos 400, mas não sem mudança no campo.
    await page.clock.runFor(300);
    await campo(page).pressSequentially('re');
    await expect(salvar(page)).toBeDisabled();
    await campo(page).press('Enter');
    await page.clock.runFor(399);
    await assentar(page);
    expect(pedidos).toEqual([]);
    await expect(salvar(page)).toBeDisabled();

    await page.clock.runFor(1);
    await expect(campo(page)).toHaveValue(LUGAR);
    await expect(page.getByTestId('lugar-lido')).toContainText('Torre de Belém');
    await expect(erro(page)).toHaveCount(0);
    await expect(salvar(page)).toBeEnabled();
    await page.clock.runFor(2_000);
    expect(await m.contarEnviadosDepois(CRIAR), 'o Enter durante a espera não salva, nem depois').toBe(0);
    expect(pedidos.map((p) => p.link)).toEqual([curto('torre')]);
  });

  // Um teste só para tudo o que cola: a área de transferência pode ser dividida entre testes em paralelo.
  test('C21: colado: lê na hora, com um pedido só; depois de um erro, colar o mesmo link lê de novo; sem id, nada', async ({
    page,
  }) => {
    const respostas: Respostas = { [curto('torre')]: 'indisponivel' };
    const { pedidos, segurar } = await abrir(page, respostas);
    await nova(page);
    await pararRelogio(page);
    const colar = async (texto: string) => {
      const titulo = page.getByTestId('campo-titulo');
      await titulo.fill(texto);
      await titulo.press('ControlOrMeta+a');
      await titulo.press('ControlOrMeta+c');
      await titulo.fill('Nova');
      await campo(page).press('ControlOrMeta+a');
      await campo(page).press('ControlOrMeta+v');
    };
    await colar('https://maps.app.goo.gl/');
    await expect(campo(page)).toHaveValue('https://maps.app.goo.gl/');
    await page.clock.runFor(2_000);
    await assentar(page);
    expect(pedidos).toEqual([]);
    await expect(lendo(page)).toHaveCount(0);

    // Com o relógio parado, só uma leitura sem espera chega a pedir.
    const soltar = segurar(curto('torre'));
    await colar(curto('torre'));
    await expect(lendo(page)).toBeVisible();
    await expect(salvar(page)).toBeDisabled();
    await expect.poll(() => pedidos.length).toBe(1);
    await page.clock.runFor(2_000);
    await assentar(page);
    expect(pedidos.map((p) => p.link)).toEqual([curto('torre')]);
    await soltar();
    await expect(erro(page)).toHaveText(INDISPONIVEL);
    await expect(campo(page)).toHaveValue(curto('torre'));

    respostas[curto('torre')] = LUGAR;
    await colar(curto('torre'));
    await expect(campo(page)).toHaveValue(LUGAR);
    await expect(erro(page)).toHaveCount(0);
    await page.clock.runFor(2_000);
    await assentar(page);
    expect(pedidos.map((p) => p.link)).toEqual([curto('torre'), curto('torre')]);
  });

  test('C21: link curto sem id: nenhum pedido, sem "Lendo o link…" e sem prender o Salvar', async ({ page }) => {
    const { pedidos } = await abrir(page);
    await nova(page);
    await pararRelogio(page);
    for (const link of [
      'https://maps.app.goo.gl',
      'https://maps.app.goo.gl/',
      'https://goo.gl/maps',
      'https://goo.gl/maps/',
    ]) {
      await campo(page).fill(link);
      await page.clock.runFor(2_000);
      await assentar(page);
      expect(pedidos, link).toEqual([]);
      await expect(lendo(page), link).toHaveCount(0);
      await expect(salvar(page), link).toBeEnabled();
    }
  });

  test('C19/C21: trocar o texto durante a espera de 400 ms: nenhum pedido para o texto antigo', async ({ page }) => {
    const { pedidos } = await abrir(page, { [curto('torre')]: LUGAR, [curto('pino')]: PINO });
    await nova(page);
    await pararRelogio(page);
    for (const novo of [BARRA, '']) {
      await campo(page).fill(curto('torre'));
      await expect(salvar(page)).toBeDisabled();
      await page.clock.runFor(399);
      await campo(page).fill(novo);
      await expect(salvar(page)).toBeEnabled();
      await page.clock.runFor(2_000);
      await assentar(page);
      expect(pedidos, novo).toEqual([]);
      await expect(campo(page)).toHaveValue(novo);
      await expect(lendo(page)).toHaveCount(0);
      await expect(erro(page)).toHaveCount(0);
    }
    await campo(page).fill(curto('torre'));
    await page.clock.runFor(399);
    await campo(page).fill(curto('pino'));
    await page.clock.runFor(400);
    await expect(campo(page)).toHaveValue(PINO);
    await page.clock.runFor(2_000);
    await assentar(page);
    expect(pedidos.map((p) => p.link)).toEqual([curto('pino')]);
  });

  test('C22: trocar para voo com a leitura em curso: a resposta não preenche a partida nem prende o Salvar; na volta, o link longo e o local', async ({
    page,
  }) => {
    const { m, pedidos, segurar } = await abrir(page, { [curto('torre')]: LUGAR });
    await nova(page);
    const soltar = segurar(curto('torre'));
    await campo(page).fill(curto('torre'));
    await expect(lendo(page)).toBeVisible();
    await trocarTipo(page, 'voo');
    await expect(campo(page)).toHaveCount(0);
    await expect(lendo(page)).toHaveCount(0);
    await expect(salvar(page)).toBeEnabled();
    const antes = await valores(page);
    await soltar();
    await expect(local(page)).toHaveValue('');
    expect(await valores(page)).toEqual(antes);
    await expect(salvar(page)).toBeEnabled();

    await trocarTipo(page, 'atracao');
    await expect(campo(page)).toHaveValue(LUGAR);
    await expect(local(page)).toHaveValue('Torre de Belém');
    await expect(page.getByTestId('lugar-lido')).toContainText('Torre de Belém');
    await expect(lendo(page)).toHaveCount(0);
    await expect(erro(page)).toHaveCount(0);
    await salvar(page).click();
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(m.corpos(CRIAR)).toHaveLength(1);
    expect(m.corpos(CRIAR)[0]).toMatchObject({ tipo: 'atracao', mapsLink: LUGAR, origem: 'Torre de Belém' });
    expect(pedidos.map((p) => p.link)).toEqual([curto('torre')]);
  });

  test('C22: trocar para voo durante a espera de 400 ms: a partida continua vazia; na volta, o link longo e o local', async ({
    page,
  }) => {
    const { pedidos } = await abrir(page, { [curto('torre')]: LUGAR });
    await nova(page);
    await pararRelogio(page);
    await campo(page).pressSequentially(curto('torre'));
    await page.clock.runFor(200);
    expect(pedidos).toEqual([]);
    await trocarTipo(page, 'voo');
    await expect(salvar(page)).toBeEnabled();
    const antes = await valores(page);
    const resposta = page.waitForResponse('**/api/maps/link-longo');
    await page.clock.runFor(400);
    await (await resposta).finished();
    await assentar(page);
    await expect(local(page)).toHaveValue('');
    expect(await valores(page)).toEqual(antes);
    await expect(salvar(page)).toBeEnabled();

    await trocarTipo(page, 'atracao');
    await page.clock.runFor(2_000);
    await expect(campo(page)).toHaveValue(LUGAR);
    await expect(local(page)).toHaveValue('Torre de Belém');
    await expect(salvar(page)).toBeEnabled();
    expect(pedidos.map((p) => p.link)).toEqual([curto('torre')]);
  });

  test('C22: salvar um trem com a leitura ainda em curso: gravado sem link e sem partida', async ({ page }) => {
    const { m, segurar } = await abrir(page, { [curto('torre')]: LUGAR });
    await nova(page);
    const soltar = segurar(curto('torre'));
    await campo(page).fill(curto('torre'));
    await expect(lendo(page)).toBeVisible();
    await trocarTipo(page, 'trem');
    await salvar(page).click();
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    await soltar();
    expect(await m.contarEnviadosDepois(CRIAR)).toBe(1);
    const r = m.reservas.find((r) => r.titulo === 'Nova')!;
    expect(r).toMatchObject({ tipo: 'trem', mapsLink: null, lugarMaps: null, ponto: null });
    expect(r.origem ?? '').toBe('');
  });

  test('C22: voltar para atração antes da resposta: "Lendo o link…" e Salvar desativado; depois, o fluxo do C12', async ({
    page,
  }) => {
    const { segurar, pedidos } = await abrir(page, { [curto('torre')]: LUGAR });
    await nova(page);
    const soltar = segurar(curto('torre'));
    await campo(page).fill(curto('torre'));
    await expect(lendo(page)).toBeVisible();
    await trocarTipo(page, 'voo');
    await expect(salvar(page)).toBeEnabled();
    await trocarTipo(page, 'atracao');
    await expect(lendo(page)).toHaveText('Lendo o link…');
    await expect(salvar(page)).toBeDisabled();
    await soltar();
    await expect(campo(page)).toHaveValue(LUGAR);
    await expect(lendo(page)).toHaveCount(0);
    await expect(page.getByTestId('lugar-lido')).toContainText('Torre de Belém');
    await expect(local(page)).toHaveValue('Torre de Belém');
    await expect(salvar(page)).toBeEnabled();
    expect(pedidos.map((p) => p.link)).toEqual([curto('torre')]);
  });

  test('C22: a leitura falha durante o voo: nada aparece nem puxa o foco; na volta, a mensagem do C13', async ({
    page,
  }) => {
    const { m, segurar } = await abrir(page, { [curto('falha')]: 'indisponivel' });
    await nova(page);
    const soltar = segurar(curto('falha'));
    await campo(page).fill(curto('falha'));
    await expect(lendo(page)).toBeVisible();
    await trocarTipo(page, 'voo');
    await page.getByTestId('campo-titulo').focus();
    const antes = await valores(page);
    await soltar();
    await expect(erro(page)).toHaveCount(0);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    await expect(page.getByText(INDISPONIVEL)).toHaveCount(0);
    await expect(page.getByTestId('campo-titulo')).toBeFocused();
    expect(await valores(page)).toEqual(antes);
    await expect(salvar(page)).toBeEnabled();

    await trocarTipo(page, 'atracao');
    await expect(erro(page)).toHaveText(INDISPONIVEL);
    await expect(campo(page)).toHaveValue(curto('falha'));
    await expect(lendo(page)).toHaveCount(0);
    await expect(local(page)).toHaveValue('');
    await salvar(page).click();
    await expect(erro(page)).toHaveText(INDISPONIVEL);
    expect(await m.contarEnviadosDepois(CRIAR)).toBe(0);
  });

  test('C22: a partida digitada no voo durante a leitura não muda, nem com a resposta nem na volta', async ({
    page,
  }) => {
    const { segurar } = await abrir(page, { [curto('torre')]: LUGAR });
    await nova(page);
    const soltar = segurar(curto('torre'));
    await campo(page).fill(curto('torre'));
    await expect(lendo(page)).toBeVisible();
    await trocarTipo(page, 'voo');
    await local(page).fill('Porto');
    await soltar();
    await expect(local(page)).toHaveValue('Porto');
    await trocarTipo(page, 'atracao');
    await expect(campo(page)).toHaveValue(LUGAR);
    await expect(local(page)).toHaveValue('Porto');
  });

  test('C23: link curto sem id: "O link está incompleto…" no campo, nada é gravado; com id e leitura falha, a do C13', async ({
    page,
  }) => {
    const { m, pedidos } = await abrir(page, { [curto('falha')]: 'indisponivel' });
    await nova(page);
    for (const link of SEM_ID) {
      await campo(page).fill(link);
      await expect(erro(page), link).toHaveText(INCOMPLETO);
      await salvar(page).click();
      await expect(erro(page), link).toHaveText(INCOMPLETO);
      await expect(campo(page), link).toBeFocused();
      // Um link completo tira a mensagem: o próximo caso começa limpo. (Vazio, o campo pediria o link obrigatório.)
      await campo(page).fill(BARRA);
      await expect(erro(page), link).toHaveCount(0);
    }
    expect(pedidos).toEqual([]);

    await campo(page).fill(curto('falha'));
    await expect(erro(page)).toHaveText(INDISPONIVEL);
    await page.getByTestId('campo-titulo').focus();
    await salvar(page).click();
    await expect(campo(page)).toBeFocused();
    await expect(erro(page)).toHaveText(INDISPONIVEL);
    expect(await m.contarEnviadosDepois(CRIAR)).toBe(0);
  });

  test('C20: durante a leitura e com o erro: toque de 44 px e contraste', async ({ page }) => {
    const { segurar } = await abrir(page);
    await nova(page);
    const soltar = segurar(curto('falha'));
    await campo(page).fill(curto('falha'));
    await expect(lendo(page)).toBeVisible();
    const medir = async (dono: string) => {
      await page.getByTestId(dono).scrollIntoViewIfNeeded();
      for (const alvo of [campo(page), salvar(page)])
        expect((await alvo.boundingBox())!.height, dono).toBeGreaterThanOrEqual(43.99);
      const medidas = await contrastes(page);
      expect(
        medidas.filter((x) => x.dono === dono),
        `${dono} medido`,
      ).not.toEqual([]);
      expect(
        medidas.filter((x) => x.ratio < x.minimo),
        dono,
      ).toEqual([]);
    };
    await medir('lendo-link');
    await soltar();
    await expect(erro(page)).toBeVisible();
    await medir('erro-maps-link');
  });
});

test('C12: iPhone: "Como chegar" de um lugar da busca leva o nome e o endereço inteiros', async ({ page }) => {
  await abrir(page, {}, '/viagens/v1/reservas');
  await page.getByTestId('abrir-reserva-torre').click();
  const link = page.getByTestId('detalhe-reserva').getByTestId('como-chegar');
  await expect(link).toHaveAccessibleName('Como chegar: Torre de Belém');
  const href = (await link.getAttribute('href'))!;
  expect(href.startsWith('https://www.google.com/maps/dir/?api=1&destination=')).toBe(true);
  expect(new URL(href).searchParams.get('destination')).toBe(TORRE);
});
