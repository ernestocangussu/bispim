import type { Page } from '@playwright/test';
import { EDITAR, LISTA, simularF03, type MundoF03 } from './f03-tela-apoio';
import { recuperacaoSimulada } from './f16-apoio';
import { editarReserva } from './f16-navegar';
import { expect, test } from './helpers';

// F17, PR 3 (P171), telas: só o que existe na tela (a mensagem do 409, o texto preservado no formulário,
// `ver-versao-nova` com a confirmação, e a releitura depois da resposta perdida). A regra (versão, 409, nada gravado,
// C18) está em tests/unit/f17-edicao.test.ts. API simulada (f03-tela-apoio.ts, com a versão do PR 3).

test.use({ serviceWorkers: 'block' });

const ADMIN = '/admin/viagens/v1/reservas';
const INICIO = { local: '2027-01-15T09:00', fuso: 'Europe/London' };
const MUDOU = /Esta reserva mudou desde que você abriu\. Seu texto continua aqui/;

/** Ana cria a viagem; Bia (membro) cadastrou o voo r1. Quem está conectada é a Bia. */
function cena(m: MundoF03) {
  const ana = m.pessoa('Ana', 'ana');
  const bia = m.pessoa('Bia', 'bia');
  const v = m.viagem({ id: 'v1', nome: 'Praia', criador: ana, outros: [bia] });
  m.reserva(v, bia, {
    id: 'r1',
    tipo: 'voo',
    titulo: 'Voo original',
    inicio: INICIO,
    localizador: 'ORIG01',
    detalhes: 'Assento 12A',
    versao: 5_000,
  });
  m.entrarComo(bia);
}

async function abrirFormulario(page: Page) {
  const m = await simularF03(page, cena);
  await recuperacaoSimulada(page, true);
  await page.goto(ADMIN);
  await expect(page.getByTestId('reserva-r1')).toBeVisible();
  await editarReserva(page, 'r1');
  await expect(page.getByTestId('form-reserva')).toBeVisible();
  await expect(campo(page, 'titulo')).toHaveValue('Voo original');
  return m;
}
const campo = (page: Page, nome: string) => page.getByTestId(`campo-${nome}`);
const salvar = (page: Page) => page.getByTestId('salvar-reserva').click();
/** A Ana salva pela própria tela enquanto o formulário da Bia está aberto. */
const anaSalva = (m: MundoF03) => m.mudarPorOutra('r1', { titulo: 'Voo da Ana', localizador: 'ANA001' });

test.describe('C17: a segunda a salvar vê o aviso e não perde o texto', () => {
  test('C17: Bia salva depois da Ana → mensagem do 409, o texto da Bia fica no formulário, nada dela gravado; ver-versao-nova pede confirmação e mostra os dados da Ana; depois a Bia salva', async ({
    page,
  }) => {
    const m = await abrirFormulario(page);
    const versaoAberta = m.porId('r1')!.versao;
    anaSalva(m);
    await campo(page, 'titulo').fill('Voo da Bia');
    await campo(page, 'detalhes').fill('Texto da Bia');
    await salvar(page);

    await expect(page.getByText(MUDOU)).toBeVisible();
    await expect(page.getByTestId('form-reserva')).toBeVisible();
    await expect(campo(page, 'titulo')).toHaveValue('Voo da Bia');
    await expect(campo(page, 'detalhes')).toHaveValue('Texto da Bia');
    expect(await m.contarEnviadosDepois(EDITAR)).toBe(1);
    expect((m.corpos(EDITAR)[0] as Record<string, unknown>).versao, 'o PATCH leva a versão lida ao abrir').toBe(
      versaoAberta,
    );
    expect(m.porId('r1')).toMatchObject({ titulo: 'Voo da Ana', localizador: 'ANA001', detalhes: 'Assento 12A' });

    // Texto alterado: pede confirmação; cancelar mantém o texto da Bia.
    await page.getByTestId('ver-versao-nova').click();
    await expect(page.getByTestId('confirmar')).toBeVisible();
    await page.getByTestId('cancelar').click();
    await expect(campo(page, 'titulo')).toHaveValue('Voo da Bia');
    await expect(campo(page, 'detalhes')).toHaveValue('Texto da Bia');

    // Confirmar relê e põe os dados salvos (os da Ana) no formulário.
    const leituras = m.contar(LISTA);
    await page.getByTestId('ver-versao-nova').click();
    await page.getByTestId('confirmar').click();
    await expect(campo(page, 'titulo')).toHaveValue('Voo da Ana');
    await expect(campo(page, 'localizador')).toHaveValue('ANA001');
    await expect(campo(page, 'detalhes')).toHaveValue('Assento 12A');
    expect(m.contar(LISTA), 'releu').toBeGreaterThan(leituras);

    // Com a versão nova, a Bia salva.
    await campo(page, 'detalhes').fill('Corredor');
    await salvar(page);
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(m.porId('r1')).toMatchObject({ titulo: 'Voo da Ana', localizador: 'ANA001', detalhes: 'Corredor' });
    expect((m.corpos(EDITAR).at(-1) as Record<string, unknown>).versao).not.toBe(versaoAberta);
    await expect(page.getByText(MUDOU)).toHaveCount(0);
  });

  test('C17/Telas: depois do aviso, com o texto de volta ao que foi aberto, ver-versao-nova mostra os dados da Ana sem pedir confirmação', async ({
    page,
  }) => {
    const m = await abrirFormulario(page);
    anaSalva(m);
    await campo(page, 'titulo').fill('Voo da Bia');
    await salvar(page);
    await expect(page.getByText(MUDOU)).toBeVisible();
    // A Bia desfaz o que digitou: o formulário volta a ser igual à reserva que ela abriu.
    await campo(page, 'titulo').fill('Voo original');
    await page.getByTestId('ver-versao-nova').click();
    await expect(campo(page, 'titulo')).toHaveValue('Voo da Ana');
    await expect(campo(page, 'localizador')).toHaveValue('ANA001');
    await expect(page.getByTestId('confirmar')).toHaveCount(0);
  });

  test('C17: a lista relida (Atualizar) com o formulário aberto não troca a versão do formulário: Bia ainda recebe o aviso', async ({
    page,
  }) => {
    // Atualizar fica na lista: precisa dela ao lado do painel, também no WebKit.
    await page.setViewportSize({ width: 1280, height: 800 });
    const m = await abrirFormulario(page);
    const versaoAberta = m.porId('r1')!.versao;
    anaSalva(m);
    const leituras = m.contar(LISTA);
    await page.getByRole('button', { name: 'Atualizar' }).click();
    await expect.poll(() => m.contar(LISTA)).toBeGreaterThan(leituras);
    await campo(page, 'titulo').fill('Voo da Bia');
    await salvar(page);
    await expect(page.getByText(MUDOU)).toBeVisible();
    expect((m.corpos(EDITAR)[0] as Record<string, unknown>).versao).toBe(versaoAberta);
    expect(m.porId('r1')!.titulo).toBe('Voo da Ana');
  });

  test('Sem mudança: salvar o formulário igual ao aberto, depois de a Ana salvar, não grava por cima da Ana', async ({
    page,
  }) => {
    const m = await abrirFormulario(page);
    anaSalva(m);
    await salvar(page);
    // Ou a tela não envia nada, ou envia com a versão aberta e recebe o aviso; em nenhum caso a Ana perde o que salvou.
    await expect(page.getByText(MUDOU).or(page.getByText('Reserva salva.'))).toBeVisible();
    expect(m.porId('r1')).toMatchObject({ titulo: 'Voo da Ana', localizador: 'ANA001' });
  });
});

test.describe('C19: resposta perdida', () => {
  test('C19 (a): salvar com a resposta perdida e a releitura funcionando → o formulário fecha com os dados salvos, sem erro nem aviso de outra pessoa', async ({
    page,
  }) => {
    const m = await abrirFormulario(page);
    const leituras = m.contar(LISTA);
    m.perder(EDITAR);
    await campo(page, 'titulo').fill('Voo TAP 88');
    await salvar(page);

    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    await expect(page.getByTestId('reserva-r1')).toContainText('Voo TAP 88');
    expect(m.contar(LISTA), 'releu').toBeGreaterThan(leituras);
    await expect(page.getByText(MUDOU)).toHaveCount(0);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    expect(await m.contarEnviadosDepois(EDITAR), 'não reenviou sozinho').toBe(1);
    expect(m.porId('r1')).toMatchObject({ titulo: 'Voo TAP 88', localizador: 'ORIG01' });
  });

  test('C19 (b): resposta e releitura perdidas → aviso e formulário aberto; reenviar → 1 PATCH com 409, relê, "Reserva salva.", sem aviso de outra pessoa, gravado uma vez só', async ({
    page,
  }) => {
    const m = await abrirFormulario(page);
    const versaoAberta = m.porId('r1')!.versao;
    const leituras = m.contar(LISTA);
    m.perder(EDITAR);
    m.perder(LISTA);
    await campo(page, 'titulo').fill('Voo TAP 88');
    await salvar(page);

    // O servidor gravou; a resposta e a releitura se perderam: a tela avisa e deixa o formulário aberto com o texto.
    await expect(page.getByTestId('erro')).toBeVisible();
    await expect(page.getByTestId('form-reserva')).toBeVisible();
    await expect(campo(page, 'titulo')).toHaveValue('Voo TAP 88');
    await expect(page.getByText(MUDOU)).toHaveCount(0);
    expect(m.contar(LISTA), 'tentou reler').toBeGreaterThan(leituras);
    expect(m.porId('r1')!.titulo).toBe('Voo TAP 88');
    const versaoGravada = m.porId('r1')!.versao;
    expect(versaoGravada).not.toBe(versaoAberta);
    expect(await m.contarEnviadosDepois(EDITAR), 'não reenviou sozinho').toBe(1);

    // A pessoa reenvia: o PATCH leva a versão aberta, recebe 409, a tela relê e reconhece que já estava salvo.
    const leiturasAntes = m.contar(LISTA);
    await expect(page.getByTestId('salvar-reserva')).toBeEnabled();
    const resposta = page.waitForResponse((r) => EDITAR.test(`${r.request().method()} ${new URL(r.url()).pathname}`));
    await salvar(page);
    expect((await resposta).status()).toBe(409);
    expect((m.corpos(EDITAR)[1] as Record<string, unknown>).versao).toBe(versaoAberta);

    await expect(page.getByText('Reserva salva.')).toBeVisible();
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    await expect(page.getByTestId('reserva-r1')).toContainText('Voo TAP 88');
    await expect(page.getByText(MUDOU)).toHaveCount(0);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    expect(m.contar(LISTA), 'releu depois do 409').toBeGreaterThan(leiturasAntes);
    expect(await m.contarEnviadosDepois(EDITAR), '1 reenvio, nenhum a mais').toBe(2);
    // Gravado uma vez só: o reenvio não mudou a versão nem os dados.
    expect(m.porId('r1')).toMatchObject({ titulo: 'Voo TAP 88', localizador: 'ORIG01', versao: versaoGravada });
  });
});
