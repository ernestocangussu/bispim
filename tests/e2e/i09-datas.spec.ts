import type { Page } from '@playwright/test';
import { CRIAR, EDITAR, simularF03, type MundoF03 } from './f03-tela-apoio';
import { recuperacaoSimulada } from './f16-apoio';
import { abrirEdicao } from './f16-navegar';
import { expect, test } from './helpers';

// I09, telas de /admin (só no computador), com a API simulada: o que só existe na tela. C1 e C2 (fim da viagem no campo),
// C5 (min e max, troca de tipo), C9 (marca na lista), C10 (viagem mudou com o formulário aberto), C11 (buscar voo) e
// C14 (teclado). A regra em si está em tests/scripts/i09-datas.test.ts e tests/unit/i09-api.test.ts.

test.use({ serviceWorkers: 'block' });
test.skip(() => test.info().project.name !== 'desktop', 'criar e editar viagem e reserva é só no computador (F16)');

const ADMIN = '/admin/viagens/v1/reservas';
const LONDRES = 'Europe/London';
const VOOS = /^GET \/api\/voos$/;
const CRIAR_VIAGEM = /^POST \/api\/viagens$/;
const EDITAR_VIAGEM = /^PATCH \/api\/viagens\/[^/]+$/;
const TEXTO_INICIO = 'Escolha um dia da viagem: de 10/01/2027 a 20/01/2027.';
const TEXTO_FIM = 'O fim pode ser até 20/01/2027, o último dia da viagem.';
const TEXTO_FIM_TRANSPORTE = 'O fim pode ser até 21/01/2027, um dia depois do fim da viagem.';

const campo = (page: Page, nome: string) => page.getByTestId(`campo-${nome}`);
const erro = (page: Page, nome: string) => page.getByTestId(`erro-${nome}`);
const em = (local: string, fuso = LONDRES) => ({ local, fuso });

/** Ana, criadora da viagem v1, de 10/01 a 20/01/2027, conectada. */
function cena(m: MundoF03) {
  const ana = m.pessoa('Ana', 'ana');
  const v = m.viagem({ id: 'v1', nome: 'Praia', criador: ana });
  m.entrarComo(ana);
  return { ana, v };
}
async function abrir(page: Page, preparo: (m: MundoF03) => void = cena, caminho = ADMIN) {
  const m = await simularF03(page, preparo);
  await recuperacaoSimulada(page, true);
  await page.goto(caminho);
  if (caminho === ADMIN) {
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await expect(page.getByTestId('nova-reserva')).toBeVisible();
  } else await expect(campo(page, 'nome-viagem')).toBeVisible();
  return m;
}
async function novaReserva(page: Page, tipo: string) {
  await page.getByTestId('nova-reserva').click();
  await campo(page, 'tipo').selectOption(tipo);
  await campo(page, 'titulo').fill('Meu título');
}

/** Digita dia, mês e ano no teclado (Tab entre eles, exigido pelo WebKit) e confere que o campo recebeu a data. */
async function digitar(page: Page, nome: string, data: string) {
  const [ano, mes, dia] = data.split('-') as [string, string, string];
  await campo(page, nome).focus();
  await page.keyboard.type(dia);
  await page.keyboard.press('Tab');
  await page.keyboard.type(mes);
  await page.keyboard.press('Tab');
  await page.keyboard.type(ano);
  await expect(campo(page, nome), 'a digitação chegou ao campo').toHaveValue(data);
}
/** A mensagem está no campo: visível, com role="alert" e ligada por aria-describedby. */
async function conferirMensagem(page: Page, nomeErro: string, nomeCampo: string, texto?: string) {
  const e = erro(page, nomeErro);
  await expect(e).toBeVisible();
  if (texto) await expect(e).toHaveText(texto);
  await expect(e).toHaveAttribute('role', 'alert');
  const id = await e.getAttribute('id');
  expect(id).toBeTruthy();
  expect(((await campo(page, nomeCampo).getAttribute('aria-describedby')) ?? '').split(/\s+/)).toContain(id);
}

test.describe('C1, C2: datas da viagem', () => {
  test('C1/C14: fim digitado antes do início → mensagem no campo ao sair dele, Salvar não envia e leva o foco ao fim; no mesmo dia do início é aceito', async ({
    page,
  }) => {
    const m = await abrir(page, cena, '/admin/nova');
    await expect(campo(page, 'fim'), 'sem início, sem min').not.toHaveAttribute('min', /./);
    await campo(page, 'nome-viagem').fill('Serra');
    await digitar(page, 'inicio', '2027-01-10');
    await expect(campo(page, 'fim')).toHaveAttribute('min', '2027-01-10');
    for (const a of ['min', 'max']) await expect(campo(page, 'inicio'), a).not.toHaveAttribute(a, /./);

    await digitar(page, 'fim', '2027-01-09');
    await expect(erro(page, 'viagem-fim'), 'ainda no campo').toHaveCount(0);
    await campo(page, 'nome-viagem').focus();
    await conferirMensagem(page, 'viagem-fim', 'fim');
    await page.getByTestId('salvar-viagem').click();
    await expect(campo(page, 'fim')).toBeFocused();
    await expect(erro(page, 'viagem-fim')).toBeVisible();
    expect(await m.contarEnviadosDepois(CRIAR_VIAGEM)).toBe(0);

    await digitar(page, 'fim', '2027-01-10');
    await expect(erro(page, 'viagem-fim')).toHaveCount(0);
    await page.getByTestId('salvar-viagem').click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Serra');
    expect(m.corpos(CRIAR_VIAGEM)).toEqual([
      expect.objectContaining({ dataInicio: '2027-01-10', dataFim: '2027-01-10' }),
    ]);
  });

  test('C2: início mudado para depois do fim → mensagem no fim, sem apagá-lo; corrigir qualquer um dos dois tira a mensagem', async ({
    page,
  }) => {
    const m = await abrir(page);
    await abrirEdicao(page);
    const quebrar = async () => {
      await digitar(page, 'inicio', '2027-01-25');
      await campo(page, 'nome-viagem').focus();
      await conferirMensagem(page, 'viagem-fim', 'fim');
      await expect(campo(page, 'fim')).toHaveValue('2027-01-20');
      await expect(campo(page, 'fim')).toHaveAttribute('min', '2027-01-25');
    };
    await quebrar();
    await campo(page, 'inicio').fill('2027-01-12');
    await expect(erro(page, 'viagem-fim'), 'corrigido pelo início').toHaveCount(0);
    await quebrar();
    await campo(page, 'fim').fill('2027-01-28');
    await expect(erro(page, 'viagem-fim'), 'corrigido pelo fim').toHaveCount(0);
    await page.getByTestId('salvar-viagem').click();
    await expect.poll(() => m.contar(EDITAR_VIAGEM)).toBe(1);
    expect(m.viagemPorId('v1')).toMatchObject({ dataInicio: '2027-01-25', dataFim: '2027-01-28' });
  });
});

test.describe('C5: limites dos campos da reserva', () => {
  const limites = async (page: Page, nome: string) => [
    await campo(page, nome).getAttribute('min'),
    await campo(page, nome).getAttribute('max'),
  ];

  test('C5: min e max seguem a viagem, o início e o tipo; trocar o tipo não apaga o fim, e a mensagem aparece e some', async ({
    page,
  }) => {
    const m = await abrir(page);
    await novaReserva(page, 'voo');
    await expect.poll(() => limites(page, 'inicio-data')).toEqual(['2027-01-10', '2027-01-20']);
    await expect.poll(() => limites(page, 'fim-data')).toEqual(['2027-01-10', '2027-01-21']);
    for (const nome of ['inicio-data', 'fim-data'])
      await expect(campo(page, nome), 'nada preenchido sozinho').toHaveValue('');
    await campo(page, 'inicio-data').fill('2027-01-18');
    await expect.poll(() => limites(page, 'fim-data')).toEqual(['2027-01-18', '2027-01-21']);
    await campo(page, 'fim-data').fill('2027-01-21');
    await campo(page, 'titulo').focus();
    await expect(erro(page, 'fim-data')).toHaveCount(0);

    await campo(page, 'tipo').selectOption('hospedagem');
    await expect.poll(() => limites(page, 'fim-data')).toEqual(['2027-01-18', '2027-01-20']);
    await conferirMensagem(page, 'fim-data', 'fim-data', TEXTO_FIM);
    await expect(campo(page, 'fim-data')).toHaveValue('2027-01-21');

    await campo(page, 'tipo').selectOption('voo');
    await expect.poll(() => limites(page, 'fim-data')).toEqual(['2027-01-18', '2027-01-21']);
    await expect(erro(page, 'fim-data')).toHaveCount(0);
    await expect(campo(page, 'fim-data')).toHaveValue('2027-01-21');
    expect(await m.contarEnviadosDepois(CRIAR)).toBe(0);
  });
});

test.describe('C14: teclado', () => {
  test('C14: durante a digitação do ano nenhuma mensagem aparece; ao sair, início e fim fora têm cada um a sua; Salvar não envia e foca o início; corrigidos, salva', async ({
    page,
  }) => {
    const m = await abrir(page);
    await novaReserva(page, 'voo');
    await campo(page, 'inicio-data').focus();
    await page.keyboard.type('09');
    await page.keyboard.press('Tab');
    await page.keyboard.type('01');
    await page.keyboard.press('Tab');
    const vistos: string[] = [];
    for (const algarismo of '2027') {
      await page.keyboard.type(algarismo);
      vistos.push(await campo(page, 'inicio-data').inputValue());
      await page.waitForTimeout(100);
      await expect(erro(page, 'inicio-data'), `depois de "${algarismo}"`).toHaveCount(0);
    }
    expect(vistos.at(-1)).toBe('2027-01-09');
    expect(vistos[0], 'controle: o ano pela metade já é uma data fora da viagem').toBe('0002-01-09');
    await campo(page, 'titulo').focus();
    await conferirMensagem(page, 'inicio-data', 'inicio-data', TEXTO_INICIO);

    await digitar(page, 'fim-data', '2027-01-22');
    await expect(erro(page, 'fim-data'), 'ainda no campo').toHaveCount(0);
    await campo(page, 'titulo').focus();
    await conferirMensagem(page, 'fim-data', 'fim-data', TEXTO_FIM_TRANSPORTE);

    await page.getByTestId('salvar-reserva').click();
    await expect(campo(page, 'inicio-data')).toBeFocused();
    expect(await m.contarEnviadosDepois(CRIAR)).toBe(0);

    await digitar(page, 'inicio-data', '2027-01-20');
    await expect(erro(page, 'inicio-data')).toHaveCount(0);
    await page.getByTestId('salvar-reserva').click();
    await expect(campo(page, 'fim-data'), 'só o fim ainda está errado').toBeFocused();
    expect(await m.contarEnviadosDepois(CRIAR)).toBe(0);
    await digitar(page, 'fim-data', '2027-01-21');
    await expect(erro(page, 'fim-data')).toHaveCount(0);
    await page.getByTestId('salvar-reserva').click();
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(m.corpos(CRIAR)).toHaveLength(1);
    expect(m.reservas[0]).toMatchObject({ inicio: { local: '2027-01-20' }, fim: { local: '2027-01-21' } });
  });
});

test.describe('C9, C7: reservas que ficaram fora', () => {
  const FORA = 'Fora das datas da viagem';
  const marca = (page: Page, id: string) => page.getByTestId(`fora-da-viagem-${id}`);

  test('C9/C7: encurtar a viagem pela tela marca só as reservas que ficaram fora; editar só o título é aceito, e pôr num dia da viagem tira a marca', async ({
    page,
  }) => {
    const m = await abrir(page, (m) => {
      const { ana, v } = cena(m);
      m.reserva(v, ana, { id: 'dentro', tipo: 'outro', titulo: 'Dentro', inicio: em('2027-01-12') });
      m.reserva(v, ana, {
        id: 'volta',
        tipo: 'voo',
        titulo: 'Volta',
        inicio: em('2027-01-15T22:00'),
        fim: em('2027-01-16T06:00'),
      });
      m.reserva(v, ana, { id: 'inicio', tipo: 'outro', titulo: 'Passeio', inicio: em('2027-01-18') });
      m.reserva(v, ana, {
        id: 'fim',
        tipo: 'outro',
        titulo: 'Aluguel',
        inicio: em('2027-01-14'),
        fim: em('2027-01-16'),
      });
    });
    await expect(page.getByTestId('reserva-inicio')).toBeVisible();
    await expect(page.getByText(FORA)).toHaveCount(0);
    const antes = structuredClone(m.reservas);

    await abrirEdicao(page);
    await campo(page, 'fim').fill('2027-01-15');
    await page.getByTestId('salvar-viagem').click();
    for (const id of ['inicio', 'fim']) await expect(marca(page, id), id).toHaveText(FORA);
    for (const id of ['dentro', 'volta']) await expect(marca(page, id), id).toHaveCount(0);
    expect(m.reservas).toEqual(antes);

    await page.getByTestId('editar-reserva-inicio').click();
    await campo(page, 'titulo').fill('Passeio de barco');
    await page.getByTestId('salvar-reserva').click();
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    await expect(page.getByTestId('reserva-inicio')).toContainText('Passeio de barco');
    await expect(marca(page, 'inicio')).toHaveText(FORA);

    await page.getByTestId('editar-reserva-inicio').click();
    await campo(page, 'inicio-data').fill('2027-01-15');
    await page.getByTestId('salvar-reserva').click();
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    await expect(marca(page, 'inicio')).toHaveCount(0);
    expect(m.corpos(EDITAR)).toHaveLength(2);
  });
});

test.describe('C10: a viagem mudou com o formulário aberto', () => {
  test('C10: reserva nova num dia que saiu da viagem → mensagem com as datas novas, limites novos e o texto digitado mantido; corrigida, salva', async ({
    page,
  }) => {
    const m = await abrir(page);
    await novaReserva(page, 'outro');
    await campo(page, 'detalhes').fill('Levar casaco');
    await campo(page, 'inicio-data').fill('2027-01-18');
    m.viagemPorId('v1')!.dataFim = '2027-01-15'; // outra pessoa encurta a viagem
    await page.getByTestId('salvar-reserva').click();

    await conferirMensagem(page, 'inicio-data', 'inicio-data', 'Escolha um dia da viagem: de 10/01/2027 a 15/01/2027.');
    await expect(campo(page, 'inicio-data')).toHaveAttribute('max', '2027-01-15');
    await expect(campo(page, 'fim-data')).toHaveAttribute('max', '2027-01-15');
    await expect(campo(page, 'inicio-data')).toHaveValue('2027-01-18');
    await expect(campo(page, 'titulo')).toHaveValue('Meu título');
    await expect(campo(page, 'detalhes')).toHaveValue('Levar casaco');
    expect(m.reservas).toHaveLength(0);

    await campo(page, 'inicio-data').fill('2027-01-15');
    await expect(erro(page, 'inicio-data')).toHaveCount(0);
    await page.getByTestId('salvar-reserva').click();
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(m.reservas).toHaveLength(1);
  });

  test('C10: na edição, o fim que saiu da viagem → mensagem no fim com a data nova, e o texto fica', async ({
    page,
  }) => {
    const m = await abrir(page, (m) => {
      const { ana, v } = cena(m);
      m.reserva(v, ana, { id: 'r1', tipo: 'voo', titulo: 'Volta', inicio: em('2027-01-14T10:00') });
    });
    await page.getByTestId('editar-reserva-r1').click();
    await campo(page, 'titulo').fill('Volta para casa');
    await campo(page, 'fim-data').fill('2027-01-17');
    m.viagemPorId('v1')!.dataFim = '2027-01-15';
    await page.getByTestId('salvar-reserva').click();
    await conferirMensagem(
      page,
      'fim-data',
      'fim-data',
      'O fim pode ser até 16/01/2027, um dia depois do fim da viagem.',
    );
    await expect(campo(page, 'fim-data')).toHaveAttribute('max', '2027-01-16');
    await expect(campo(page, 'titulo')).toHaveValue('Volta para casa');
    expect(m.porId('r1')).toMatchObject({ titulo: 'Volta', fim: null });
  });

  test('C10/Textos: se a releitura também falha, a tela mostra o texto do código e mantém o que foi digitado', async ({
    page,
  }) => {
    const m = await abrir(page);
    await novaReserva(page, 'outro');
    await campo(page, 'inicio-data').fill('2027-01-18');
    m.viagemPorId('v1')!.dataFim = '2027-01-15';
    m.regra(/^GET \/api\/viagens\/v1$/, null, 'resposta', 9);
    await page.getByTestId('salvar-reserva').click();
    await expect(page.getByText('O início está fora das datas da viagem.')).toBeVisible();
    await expect(campo(page, 'titulo')).toHaveValue('Meu título');
    await expect(campo(page, 'inicio-data')).toHaveValue('2027-01-18');
  });
});

test.describe('C11: buscar voo', () => {
  const ponta = (iata: string, fuso: string, local: string) => ({ iata, aeroporto: iata, cidade: iata, fuso, local });

  test('C11: data de início fora da viagem → motivo em erro-busca-voo e nenhum pedido a /api/voos; dentro, busca', async ({
    page,
  }) => {
    const m = await abrir(page);
    await page.route(
      (u) => u.pathname === '/api/voos',
      (r) => r.fulfill({ status: 404, json: { erro: 'voo_nao_encontrado' } }),
    );
    await novaReserva(page, 'voo');
    await campo(page, 'numero').fill('ab 1234');
    await campo(page, 'inicio-data').fill('2027-01-21');
    await page.getByTestId('buscar-voo').click();
    await expect(erro(page, 'busca-voo')).toBeVisible();
    await expect(erro(page, 'busca-voo')).toContainText('de 10/01/2027 a 20/01/2027');
    expect(await m.contarEnviadosDepois(VOOS)).toBe(0);

    await campo(page, 'inicio-data').fill('2027-01-20');
    await page.getByTestId('buscar-voo').click();
    await expect.poll(() => m.contarEnviados(VOOS)).toBe(1);
  });

  test('Borda: "Usar estes dados" com chegada 2 dias depois do fim da viagem preenche, e a mensagem aparece ao salvar', async ({
    page,
  }) => {
    const m = await abrir(page);
    const voo = {
      numero: 'AB 1234',
      companhia: 'Linhas Exemplo',
      partida: ponta('GRU', 'America/Sao_Paulo', '2027-01-20T22:00'),
      chegada: ponta('AKL', 'Pacific/Auckland', '2027-01-22T06:00'),
    };
    await page.route(
      (u) => u.pathname === '/api/voos',
      (r) => r.fulfill({ status: 200, json: { voos: [voo], fonte: 'aerodatabox' } }),
    );
    await novaReserva(page, 'voo');
    await campo(page, 'numero').fill('ab 1234');
    await campo(page, 'inicio-data').fill('2027-01-20');
    await page.getByTestId('buscar-voo').click();
    await page.locator('[data-testid^="usar-voo-"]').first().click();
    await expect(campo(page, 'fim-data')).toHaveValue('2027-01-22');
    await page.getByTestId('salvar-reserva').click();
    await conferirMensagem(page, 'fim-data', 'fim-data', TEXTO_FIM_TRANSPORTE);
    await expect(campo(page, 'fim-data')).toHaveValue('2027-01-22');
    expect(await m.contarEnviadosDepois(CRIAR)).toBe(0);
  });
});
