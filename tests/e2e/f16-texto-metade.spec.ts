import type { Page } from '@playwright/test';
import { CRIAR, EDITAR, type MundoF03 } from './f03-tela-apoio';
import { campo, digitarEm, formulario, RESERVAS, simularTexto, TEXTO } from './f16-texto-apoio';
import { digitarData, expect, test } from './helpers';

// F16, PR 3b (D13b): Salvar com data ou hora pela metade não envia nada, no /admin, nos dois motores. Um campo pela metade
// tem valor vazio para a página; só o navegador sabe que há algo digitado (`validity.badInput`), e é por ele que cada teste
// prova que o campo está mesmo assim antes de tocar em Salvar.

test.use({ serviceWorkers: 'block' });

const MENSAGEM = 'Complete a data ou a hora, ou apague o que digitou.';
type Campo = 'inicio-data' | 'inicio-hora' | 'fim-data' | 'fim-hora';
const parDe = (c: Campo) => (c.startsWith('inicio') ? 'inicio-data' : 'fim-data');
const erroDe = (page: Page, c: Campo) => page.getByTestId(`erro-${parDe(c)}`);

/** Além das reservas do apoio: `trem`, com o fim em outro dia, e `passeio`, com o fim sem hora. */
async function abrir(page: Page): Promise<MundoF03> {
  const m = await simularTexto(page, (m) => {
    const em = (local: string) => ({ local, fuso: 'Europe/London' });
    const v = m.viagemPorId('v1')!;
    const ana = m.pessoas.get('ana')!;
    m.reserva(v, ana, {
      id: 'trem',
      tipo: 'trem',
      titulo: 'Trem',
      inicio: em('2027-01-16T22:00'),
      fim: em('2027-01-17T07:00'),
    });
    m.reserva(v, ana, {
      id: 'passeio',
      tipo: 'outro',
      titulo: 'Passeio',
      inicio: em('2027-01-15T10:00'),
      fim: em('2027-01-16'),
    });
  });
  await page.goto(RESERVAS);
  return m;
}
/** Formulário aberto, com texto nas notas e, se nova, o mínimo para poder salvar. */
async function preencher(page: Page, qual: string) {
  await digitarEm(page, qual);
  if (qual !== 'nova') return;
  await campo(page, 'tipo').selectOption('outro');
  await campo(page, 'titulo').fill('Trilha');
  await campo(page, 'inicio-data').fill('2027-01-15');
}

const pelaMetade = (page: Page, c: Campo) => campo(page, c).evaluate((e: HTMLInputElement) => e.validity.badInput);
/** Deixa o campo pela metade pelo teclado: cheio, apaga a primeira parte; vazio, digita um algarismo nela. */
async function deixarPelaMetade(page: Page, c: Campo) {
  await campo(page, c).focus();
  if (await campo(page, c).inputValue()) await page.keyboard.press('Backspace');
  else await page.keyboard.type('1');
  await expect(campo(page, c)).toHaveValue('');
  expect(await pelaMetade(page, c), `${c} está pela metade`).toBe(true);
}
/** Apaga o que sobrou, parte por parte, pelo teclado. */
async function apagar(page: Page, c: Campo) {
  await campo(page, c).focus();
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Backspace');
    await page.keyboard.press('ArrowRight');
  }
  await expect(campo(page, c)).toHaveValue('');
  expect(await pelaMetade(page, c), `${c} ficou vazio`).toBe(false);
}
async function completar(page: Page, c: Campo, valor: string) {
  await campo(page, c).focus();
  if (c.endsWith('data')) await digitarData(page, valor);
  else await campo(page, c).fill(valor);
  await expect(campo(page, c)).toHaveValue(valor);
}

/** Todos os campos, com o valor e se estão pela metade. */
const digitado = (page: Page) =>
  formulario(page).evaluate((f) =>
    [...f.querySelectorAll<HTMLInputElement>('input, select, textarea')].map(
      (e) =>
        `${e.dataset.testid}: ${e.type === 'checkbox' ? e.checked : e.value}${e.validity.badInput ? ' (pela metade)' : ''}`,
    ),
  );
/** A mensagem do par, à vista e ligada ao campo, que está marcado como inválido e tem o foco. */
async function conferirMensagem(page: Page, c: Campo, texto: string) {
  await expect(erroDe(page, c)).toBeVisible();
  await expect(erroDe(page, c)).toHaveText(texto);
  await expect(campo(page, c)).toHaveAttribute('aria-invalid', 'true');
  const id = await erroDe(page, c).getAttribute('id');
  expect(id).toBeTruthy();
  expect(((await campo(page, c).getAttribute('aria-describedby')) ?? '').split(/\s+/)).toContain(id);
  await expect(campo(page, c)).toBeFocused();
}
/** Toca em Salvar: nada sai, o formulário fica com tudo o que foi digitado, e a mensagem e o foco estão no campo `c`. */
async function salvarRecusado(page: Page, m: MundoF03, c: Campo) {
  const antes = await digitado(page);
  expect(antes.join()).toContain(TEXTO);
  await page.getByTestId('salvar-reserva').click();
  expect((await m.contarEnviadosDepois(CRIAR)) + m.contarEnviados(EDITAR), 'pedidos de gravação').toBe(0);
  await expect(formulario(page)).toBeVisible();
  expect(await digitado(page), 'o que foi digitado').toEqual(antes);
  await conferirMensagem(page, c, MENSAGEM);
}
/** Salva e devolve o corpo do único pedido de gravação. */
async function salvarAceito(page: Page, m: MundoF03, qual: string) {
  await page.getByTestId('salvar-reserva').click();
  await expect(formulario(page)).toHaveCount(0);
  const corpos = m.corpos(qual === 'nova' ? CRIAR : EDITAR);
  expect(corpos).toHaveLength(1);
  return corpos[0] as { inicio?: { local: string }; fim?: { local: string } | null; detalhes?: string };
}

const NOMES: Record<Campo, string> = {
  'inicio-data': 'data do início',
  'inicio-hora': 'hora do início',
  'fim-data': 'data do fim',
  'fim-hora': 'hora do fim',
};
const QUAIS: Record<string, { nome: string; campos: Campo[] }> = {
  nova: { nome: 'reserva nova', campos: ['inicio-data', 'inicio-hora', 'fim-data', 'fim-hora'] },
  voo: { nome: 'edição sem fim', campos: ['inicio-data', 'inicio-hora', 'fim-data'] },
  carro: { nome: 'edição com fim no mesmo dia', campos: ['fim-data', 'fim-hora'] },
  trem: { nome: 'edição com fim em outro dia', campos: ['fim-data', 'fim-hora'] },
  passeio: { nome: 'edição com fim sem hora', campos: ['fim-data', 'fim-hora'] },
};

for (const [qual, { nome, campos }] of Object.entries(QUAIS))
  for (const c of campos)
    test(`D13b: ${nome}, ${NOMES[c]} pela metade: nada é enviado, o formulário fica como estava, com a mensagem e o foco no campo`, async ({
      page,
    }) => {
      const m = await abrir(page);
      await preencher(page, qual);
      if (qual === 'nova' && c === 'fim-hora') await campo(page, 'fim-data').fill('2027-01-16');
      await deixarPelaMetade(page, c);
      await salvarRecusado(page, m, c);
    });

// ---------------------------------------------------------------------------------------------------------------------
// Completar ou apagar. "Sem ter tocado em Salvar" é o controle: o mesmo caminho, sem a recusa no meio.

const CONSERTOS: { qual: string; c: Campo; valor?: string; inicio?: string; fim?: string | null }[] = [
  { qual: 'nova', c: 'inicio-hora', valor: '09:30', inicio: '2027-01-15T09:30', fim: null },
  { qual: 'nova', c: 'fim-data', inicio: '2027-01-15', fim: null },
  { qual: 'voo', c: 'inicio-hora', inicio: '2027-01-12' },
  { qual: 'voo', c: 'inicio-data', valor: '2027-01-13', inicio: '2027-01-13T10:00' },
  { qual: 'trem', c: 'fim-data', valor: '2027-01-18', fim: '2027-01-18T07:00' },
  { qual: 'trem', c: 'fim-hora', fim: '2027-01-17' },
  { qual: 'passeio', c: 'fim-hora', valor: '09:30', fim: '2027-01-16T09:30' },
];
for (const { qual, c, valor, inicio, fim } of CONSERTOS)
  for (const recusado of [true, false])
    test(`D13b: ${QUAIS[qual]!.nome}, ${NOMES[c]} pela metade, ${recusado ? 'depois da recusa' : 'sem ter tocado em Salvar'}, ${valor ? 'completada' : 'apagada'}: salva, com o corpo certo`, async ({
      page,
    }) => {
      const m = await abrir(page);
      await preencher(page, qual);
      await deixarPelaMetade(page, c);
      if (recusado) await salvarRecusado(page, m, c);
      if (valor) await completar(page, c, valor);
      else await apagar(page, c);
      const corpo = await salvarAceito(page, m, qual);
      expect(corpo.detalhes).toBe(TEXTO);
      if (inicio !== undefined) expect(corpo.inicio?.local).toBe(inicio);
      if (fim !== undefined) expect(corpo.fim?.local ?? null).toBe(fim);
    });

// ---------------------------------------------------------------------------------------------------------------------
// Campo vazio.

test('D13b: reserva nova só com a data do início: os campos vazios não contam como pela metade, e ela salva', async ({
  page,
}) => {
  const m = await abrir(page);
  await preencher(page, 'nova');
  for (const c of ['inicio-hora', 'fim-data', 'fim-hora'] as const) {
    await expect(campo(page, c)).toHaveValue('');
    expect(await pelaMetade(page, c)).toBe(false);
  }
  const corpo = await salvarAceito(page, m, 'nova');
  expect(corpo.inicio?.local).toBe('2027-01-15');
  expect(corpo.fim ?? null).toBeNull();
});

test('D13b: data do início vazia: a mensagem de sempre, e não a de pela metade', async ({ page }) => {
  const m = await abrir(page);
  await preencher(page, 'nova');
  await campo(page, 'inicio-data').fill('');
  expect(await pelaMetade(page, 'inicio-data')).toBe(false);
  await page.getByTestId('salvar-reserva').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Escolha a data de início.' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText(MENSAGEM);
  expect(await m.contarEnviadosDepois(CRIAR)).toBe(0);
});

// ---------------------------------------------------------------------------------------------------------------------
// Antes das outras mensagens do par. O outro campo do par já tem, sozinho, motivo para ser recusado.

const FORA_INICIO = 'Escolha um dia da viagem: de 10/01/2027 a 20/01/2027.';
const FORA_FIM = 'O fim pode ser até 20/01/2027, o último dia da viagem.';

for (const [c, texto] of [
  ['inicio-data', FORA_INICIO],
  ['fim-data', FORA_FIM],
] as const)
  test(`D13b: controle: ${NOMES[c]} inteira, fora da viagem: a mensagem de sempre passa pela mesma conferência`, async ({
    page,
  }) => {
    const m = await abrir(page);
    await preencher(page, 'nova');
    await campo(page, c).fill('2027-01-25');
    await page.getByTestId('salvar-reserva').click();
    await conferirMensagem(page, c, texto);
    expect(await m.contarEnviadosDepois(CRIAR)).toBe(0);
  });

for (const { nome, c, outro, valor, sempre } of [
  {
    nome: 'início fora da viagem',
    c: 'inicio-hora',
    outro: 'inicio-data',
    valor: '2027-01-25',
    sempre: FORA_INICIO,
  },
  {
    nome: 'fim antes do início',
    c: 'fim-hora',
    outro: 'fim-data',
    valor: '2027-01-14',
    sempre: 'O fim não pode ser antes do início.',
  },
  { nome: 'fim fora da viagem', c: 'fim-hora', outro: 'fim-data', valor: '2027-01-25', sempre: FORA_FIM },
] as const)
  test(`D13b: ${nome} e ${NOMES[c]} pela metade: primeiro a mensagem de pela metade; completada, a de sempre`, async ({
    page,
  }) => {
    const m = await abrir(page);
    await preencher(page, 'nova');
    await campo(page, outro).fill(valor);
    await deixarPelaMetade(page, c);
    await salvarRecusado(page, m, c);
    await completar(page, c, '09:30');
    await page.getByTestId('salvar-reserva').click();
    await expect(page.getByRole('alert').filter({ hasText: sempre })).toBeVisible();
    await expect(page.locator('body')).not.toContainText(MENSAGEM);
    expect(await m.contarEnviadosDepois(CRIAR)).toBe(0);
  });

for (const [data, hora] of [
  ['inicio-data', 'inicio-hora'],
  ['fim-data', 'fim-hora'],
] as const)
  test(`D13b: ${NOMES[data]} vazia e ${NOMES[hora]} pela metade: a mensagem e o foco vão à hora, porque vazio não é pela metade`, async ({
    page,
  }) => {
    const m = await abrir(page);
    await preencher(page, 'nova');
    await campo(page, data).fill('');
    expect(await pelaMetade(page, data)).toBe(false);
    await deixarPelaMetade(page, hora);
    await salvarRecusado(page, m, hora);
  });

// ---------------------------------------------------------------------------------------------------------------------
// Mais de um campo pela metade: o foco vai ao primeiro; consertado esse, ao seguinte.

for (const [primeiro, segundo] of [
  ['inicio-hora', 'fim-data'],
  ['fim-data', 'fim-hora'],
] as const)
  test(`D13b: ${NOMES[primeiro]} e ${NOMES[segundo]} pela metade: o foco vai à primeira; completada, à segunda`, async ({
    page,
  }) => {
    const m = await abrir(page);
    await preencher(page, 'trem');
    // Na ordem contrária, para o foco não estar já no campo certo.
    await deixarPelaMetade(page, segundo);
    await deixarPelaMetade(page, primeiro);
    await campo(page, 'titulo').focus();
    await salvarRecusado(page, m, primeiro);
    await completar(page, primeiro, primeiro === 'inicio-hora' ? '21:00' : '2027-01-17');
    await salvarRecusado(page, m, segundo);
  });

// ---------------------------------------------------------------------------------------------------------------------
// Os dois pares pela metade: uma mensagem em cada um. Cada mensagem some sem tocar de novo em Salvar.

const TODOS = Object.keys(NOMES) as Campo[];
/** Só os campos `ruins` estão marcados como inválidos e ligados à mensagem do par; nos pares sem nenhum, não há mensagem. */
async function conferirPares(page: Page, ruins: Campo[]) {
  for (const c of TODOS) {
    const ruim = ruins.includes(c);
    if (ruim) await expect(campo(page, c)).toHaveAttribute('aria-invalid', 'true');
    else await expect(campo(page, c)).not.toHaveAttribute('aria-invalid', 'true');
    if (!ruins.some((r) => parDe(r) === parDe(c))) {
      await expect(erroDe(page, c)).toBeHidden();
      continue;
    }
    await expect(erroDe(page, c)).toBeVisible();
    await expect(erroDe(page, c)).toHaveText(MENSAGEM);
    const id = await erroDe(page, c).getAttribute('id');
    expect(id).toBeTruthy();
    const ligados = ((await campo(page, c).getAttribute('aria-describedby')) ?? '').split(/\s+/);
    expect(ligados.includes(id!), `${c} ligado à mensagem`).toBe(ruim);
  }
}
/** Completa (com valor) ou apaga o campo, que fica com o foco: a mensagem não pode depender de sair dele. */
async function consertar(page: Page, c: Campo, valor?: string) {
  if (valor) await completar(page, c, valor);
  else await apagar(page, c);
  await expect(campo(page, c)).toBeFocused();
}

for (const { qual, primeiro, segundo } of [
  { qual: 'nova', primeiro: 'inicio-data', segundo: 'fim-hora' },
  { qual: 'trem', primeiro: 'inicio-hora', segundo: 'fim-data' },
] as const)
  test(`D13b: ${QUAIS[qual]!.nome}, ${NOMES[primeiro]} e ${NOMES[segundo]} pela metade: as duas mensagens, cada uma no seu campo, e o foco no primeiro`, async ({
    page,
  }) => {
    const m = await abrir(page);
    await preencher(page, qual);
    if (qual === 'nova') await campo(page, 'fim-data').fill('2027-01-16');
    // Na ordem contrária, para o foco não estar já no campo certo.
    await deixarPelaMetade(page, segundo);
    await deixarPelaMetade(page, primeiro);
    await campo(page, 'titulo').focus();
    await salvarRecusado(page, m, primeiro);
    await conferirPares(page, [primeiro, segundo]);
  });

for (const { qual, primeiro, segundo, inicio, fim } of [
  // Início apagado, fim completado.
  {
    qual: 'trem',
    primeiro: { c: 'inicio-hora', valor: undefined },
    segundo: { c: 'fim-data', valor: '2027-01-18' },
    inicio: '2027-01-16',
    fim: '2027-01-18T07:00',
  },
  // Início completado, fim apagado.
  {
    qual: 'nova',
    primeiro: { c: 'inicio-data', valor: '2027-01-16' },
    segundo: { c: 'fim-data', valor: undefined },
    inicio: '2027-01-16',
    fim: null,
  },
] as const)
  test(`D13b: ${QUAIS[qual]!.nome}, dois pares pela metade: ${NOMES[primeiro.c]} ${primeiro.valor ? 'completada' : 'apagada'}, só a mensagem dela some, sem salvar; ${NOMES[segundo.c]} ${segundo.valor ? 'completada' : 'apagada'}, some a outra`, async ({
    page,
  }) => {
    const m = await abrir(page);
    await preencher(page, qual);
    await deixarPelaMetade(page, segundo.c);
    await deixarPelaMetade(page, primeiro.c);
    await salvarRecusado(page, m, primeiro.c);
    await consertar(page, primeiro.c, primeiro.valor);
    await conferirPares(page, [segundo.c]);
    await consertar(page, segundo.c, segundo.valor);
    await conferirPares(page, []);
    expect(m.contarEnviados(CRIAR) + m.contarEnviados(EDITAR), 'pedidos antes de salvar de novo').toBe(0);
    const corpo = await salvarAceito(page, m, qual);
    expect(corpo.inicio?.local).toBe(inicio);
    expect(corpo.fim?.local ?? null).toBe(fim);
  });

for (const { data, hora, valores } of [
  { data: 'inicio-data', hora: 'inicio-hora', valores: ['2027-01-15', '21:00'] },
  { data: 'fim-data', hora: 'fim-hora', valores: [undefined, undefined] },
] as const)
  test(`D13b: ${NOMES[data]} e ${NOMES[hora]} pela metade: a mensagem do par fica enquanto sobrar uma, e some com a última ${valores[0] ? 'completada' : 'apagada'}`, async ({
    page,
  }) => {
    const m = await abrir(page);
    await preencher(page, 'trem');
    await deixarPelaMetade(page, hora);
    await deixarPelaMetade(page, data);
    await salvarRecusado(page, m, data);
    await conferirPares(page, [data, hora]);
    await consertar(page, data, valores[0]);
    await conferirPares(page, [hora]);
    await consertar(page, hora, valores[1]);
    await conferirPares(page, []);
  });

// ---------------------------------------------------------------------------------------------------------------------
// Só no Chromium: trocar `min` ou `max` de um campo de data apaga o trecho digitado nele. Se o limite do fim acompanhar o
// início nessa hora, a data do fim some calada e a reserva é gravada sem ela. O controle prova isso na mesma tela.

for (const controle of [false, true])
  test(`D13b: ${controle ? 'controle: com o limite do fim trocado junto com o início, o trecho do fim some' : 'edição com fim, data do fim pela metade e, depois, outra data do início: o trecho do fim continua, e salvar é recusado'}`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'trocar o limite só apaga o trecho no Chromium');
    const m = await abrir(page);
    await preencher(page, 'trem');
    if (controle)
      await campo(page, 'inicio-data').evaluate((inicio: HTMLInputElement) => {
        const fim = document.querySelector<HTMLInputElement>('[data-testid="campo-fim-data"]')!;
        inicio.addEventListener('input', () => (fim.min = inicio.value));
      });
    await deixarPelaMetade(page, 'fim-data');
    await completar(page, 'inicio-data', '2027-01-15');
    if (controle) {
      await expect.poll(() => pelaMetade(page, 'fim-data')).toBe(false);
      return;
    }
    await salvarRecusado(page, m, 'fim-data');
    expect(await pelaMetade(page, 'fim-data'), 'o trecho do fim continua no campo').toBe(true);
    await conferirPares(page, ['fim-data']);
  });

// ---------------------------------------------------------------------------------------------------------------------
// P404: o campo deixa de estar pela metade sem a pessoa digitar nele.

test('D13b (P404): a busca de voo completa os campos pela metade: as duas mensagens somem sem salvar, e o que ela trouxe é salvo', async ({
  page,
}) => {
  const m = await abrir(page);
  await page.route(
    (u) => u.pathname === '/api/voos',
    (r) =>
      r.fulfill({
        json: {
          fonte: 'aerodatabox',
          voos: [
            {
              numero: 'EX 200',
              companhia: 'Aérea Exemplo',
              situacao: null,
              partida: { aeroporto: 'Exemplo Um', iata: 'EXA', local: '2027-01-12T11:00', fuso: 'Europe/London' },
              chegada: { aeroporto: 'Exemplo Dois', iata: 'EXB', local: '2027-01-12T13:00', fuso: 'Europe/London' },
            },
          ],
        },
      }),
  );
  await preencher(page, 'voo');
  await deixarPelaMetade(page, 'inicio-hora');
  await deixarPelaMetade(page, 'fim-data');
  await page.getByTestId('salvar-reserva').click();
  await conferirPares(page, ['inicio-hora', 'fim-data']);
  await page.getByTestId('buscar-voo').click();
  await page.locator('[data-testid^="usar-voo-"]').first().click();
  await expect(campo(page, 'inicio-hora')).toHaveValue('11:00');
  await expect(campo(page, 'fim-data')).toHaveValue('2027-01-12');
  await conferirPares(page, []);
  expect(await m.contarEnviadosDepois(EDITAR), 'nada foi enviado até aqui').toBe(0);
  await page.getByTestId('salvar-reserva').click();
  await expect.poll(() => m.corpos(EDITAR).length).toBe(1);
  expect(m.corpos(EDITAR)[0]).toMatchObject({
    inicio: { local: '2027-01-12T11:00' },
    fim: { local: '2027-01-12T13:00' },
  });
});

test('D13b (P404): o campo pela metade é esvaziado sem tecla (como no Limpar do calendário): a mensagem some ao sair dele', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'no WebKit, esvaziar pelo código não apaga o trecho digitado');
  await abrir(page);
  await preencher(page, 'trem');
  await deixarPelaMetade(page, 'fim-hora');
  await page.getByTestId('salvar-reserva').click();
  await conferirPares(page, ['fim-hora']);
  await campo(page, 'fim-hora').evaluate((e: HTMLInputElement) => {
    e.value = '';
  });
  expect(await pelaMetade(page, 'fim-hora'), 'ficou vazio').toBe(false);
  await campo(page, 'titulo').click();
  await conferirPares(page, []);
});
