import type { Page } from '@playwright/test';
import { EDITAR, LISTA, simularF03, type MundoF03 } from './f03-tela-apoio';
import { recuperacaoSimulada } from './f16-apoio';
import { expect, test } from './helpers';

// F17, PR 3 (P171), telas: só o que existe na tela (a mensagem do 409, o texto preservado no formulário,
// `ver-versao-nova` com a confirmação, e a releitura depois da resposta perdida). A regra (versão, 409, nada gravado,
// C18) está em tests/unit/f17-edicao.test.ts. API simulada (f03-tela-apoio.ts, com a versão do PR 3).

test.use({ serviceWorkers: 'block' });

const ADMIN = '/admin/viagens/v1';
const INICIO = { local: '2027-01-15T09:00', fuso: 'Europe/London' };
const MUDOU = /Outra pessoa mudou esta reserva\. Seu texto continua aqui/;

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
  await page.getByTestId('editar-reserva-r1').click();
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
  test('C19: salvar com a resposta perdida e reenviar → a tela relê e mostra os dados salvos, sem o aviso de outra pessoa nem outro erro', async ({
    page,
  }) => {
    const m = await abrirFormulario(page);
    const leituras = m.contar(LISTA);
    m.perder(EDITAR);
    await campo(page, 'titulo').fill('Voo TAP 88');
    await salvar(page);
    // Gravou, mas a resposta não chegou. Se o formulário continua aberto, a pessoa tenta de novo (reenvio).
    await expect
      .poll(async () => (await m.contarEnviadosDepois(EDITAR)) >= 1 && m.porId('r1')!.titulo === 'Voo TAP 88')
      .toBe(true);
    await expect(page.getByTestId('salvar-reserva').or(page.getByTestId('reserva-r1'))).toBeVisible();
    if (await page.getByTestId('form-reserva').isVisible()) {
      await expect(page.getByTestId('salvar-reserva')).toBeEnabled();
      await salvar(page);
    }
    // Dados salvos à vista: no formulário relido ou no cartão (com o formulário fechado).
    await expect
      .poll(async () =>
        (await page.getByTestId('form-reserva').isVisible())
          ? await campo(page, 'titulo').inputValue()
          : await page.getByTestId('reserva-r1').innerText(),
      )
      .toContain('Voo TAP 88');
    expect(m.contar(LISTA), 'releu').toBeGreaterThan(leituras);
    await expect(page.getByText(MUDOU)).toHaveCount(0);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    expect(await m.contarEnviadosDepois(EDITAR)).toBeLessThanOrEqual(2);
    expect(m.porId('r1')).toMatchObject({ titulo: 'Voo TAP 88', localizador: 'ORIG01' });
  });
});
