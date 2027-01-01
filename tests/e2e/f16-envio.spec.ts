import type { Page } from '@playwright/test';
import { CRIAR, EDITAR, enviadosPelaPagina, LISTA, MIB, type MundoF03, sha256 } from './f03-tela-apoio';
import { vigiarTela, vistos } from './f14-correcoes-apoio';
import { SEM_REDE } from './f14-tela-apoio';
import {
  abrir,
  anexar,
  arquivo,
  type Envios,
  erro,
  faixa,
  type Fim,
  fecharPainel,
  irA,
  irAViagem,
  nomesDe,
  soltarNoMeio,
  tamanhos,
} from './f16-envio-apoio';
import { abrirGastos, GASTOS, LANCAR, LER_GASTOS, novoGasto, preencher, salvar } from './f05-apoio';
import { descoberto } from './f16-apoio';
import { abrirNovaViagem, abrirReserva, editarReserva, esperarLeitura } from './f16-navegar';
import { recusarAvisos } from './f16-texto-apoio';
import { expect, test } from './helpers';

// F16, PR 3e (D29 a D34, P376, P378, P379 e P388): a fila de envio de anexos no /admin. O que toca a conta está em
// f16-envio-conta.spec.ts. API simulada; tudo inventado.

test.use({ serviceWorkers: 'block' });

/** D29, D30, D34 e P388: só no computador. D31 a D33 também no WebKit, porque o /admin abre no iPhone. */
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop' && !/^(D31|D32|D33)/.test(info.title), 'só no computador');
});

const FALHA = { status: 503, json: { erro: 'falha_ao_guardar' } };
const cancelar = (page: Page) => page.getByTestId('cancelar-envio').click();
/** Tudo o que o servidor tem, por reserva. */
const gravados = (m: MundoF03) => m.reservas.flatMap((r) => r.anexos.map((a) => `${r.id}:${a.nome}`));
/** O parágrafo do aviso que fala do arquivo. */
const avisoDe = (page: Page, nome: string) => erro(page).getByText(nome);
async function semEnvio(page: Page) {
  await expect(faixa(page)).toHaveCount(0);
  await esperarLeitura(page);
}

// ---------------------------------------------------------------------------------------------------------------------
// D29.

test('D29: com 3 arquivos em envio, abrir, editar e salvar outra reserva funciona, e o envio não para', async ({
  page,
}) => {
  const { m, envios } = await abrir(page);
  await anexar(page, 'hotel', 'um.pdf', 'dois.pdf', 'tres.pdf');
  await envios.chegou('um.pdf');
  await expect(faixa(page)).toContainText('um.pdf');
  await expect(faixa(page)).toContainText('3');
  await editarReserva(page, 'voo');
  await page.getByTestId('campo-localizador').fill('ABC123');
  await page.getByTestId('salvar-reserva').click();
  await expect.poll(() => m.porId('voo')!.localizador).toBe('ABC123');
  await expect(page.getByTestId('form-reserva')).toHaveCount(0);
  await expect(page.getByTestId('painel-reserva')).toContainText('ABC123');
  await envios.chegou('um.pdf');
  await envios.terminar('um.pdf');
  await envios.chegou('dois.pdf');
  await expect(faixa(page)).toContainText('dois.pdf');
  await expect(faixa(page)).toContainText('2');
  // Com um formulário aberto, o fim de um arquivo não mexe no que a pessoa digita.
  await editarReserva(page, 'trem');
  await page.getByTestId('campo-detalhes').click();
  await page.keyboard.type('Jane');
  await envios.terminar('dois.pdf');
  await envios.chegou('tres.pdf');
  await esperarLeitura(page);
  await page.keyboard.type('la');
  await expect(page.getByTestId('campo-detalhes')).toHaveValue('Janela');
  await envios.terminar('tres.pdf');
  await semEnvio(page);
  await expect(page.getByTestId('campo-detalhes')).toHaveValue('Janela');
  await page.getByTestId('salvar-reserva').click();
  await expect.poll(() => m.porId('trem')!.detalhes).toBe('Janela');
  const painel = await abrirReserva(page, 'hotel');
  for (const nome of ['um.pdf', 'dois.pdf', 'tres.pdf']) await expect(painel).toContainText(nome);
  await expect(erro(page)).toHaveCount(0);
});

test('D29: a faixa mostra o arquivo atual e quantos faltam em toda tela do /admin, sem interromper o envio', async ({
  page,
}) => {
  const { m, envios } = await abrir(page);
  await anexar(page, 'hotel', 'um.pdf', 'dois.pdf', 'tres.pdf');
  const conferir = async () => {
    await expect(faixa(page)).toHaveCount(1);
    await expect(faixa(page)).toContainText('um.pdf');
    await expect(faixa(page)).toContainText('3');
    await envios.chegou('um.pdf');
  };
  for (const secao of ['roteiro', 'lugares', 'gastos', 'grupo', 'reservas']) {
    await irA(page, secao);
    await conferir();
  }
  await irAViagem(page, 'v1', 'Praia');
  await conferir();
  await abrirNovaViagem(page);
  await conferir();
  await page.goBack();
  await conferir();
  await irAViagem(page, 'v2', 'Serra');
  await conferir();
  for (const nome of ['um.pdf', 'dois.pdf', 'tres.pdf']) await envios.terminar(nome);
  await expect.poll(() => nomesDe(m, 'hotel')).toEqual(['um.pdf', 'dois.pdf', 'tres.pdf']);
  await semEnvio(page);
});

// ---------------------------------------------------------------------------------------------------------------------
// D30.

test('D30: arquivos anexados durante o envio entram na fila, na ordem, entre reservas e viagens; nunca dois envios ao mesmo tempo', async ({
  page,
}) => {
  const { m, envios } = await abrir(page);
  await anexar(page, 'hotel', 'um.pdf', 'dois.pdf');
  await envios.chegou('um.pdf');
  await anexar(page, 'voo', 'tres.pdf');
  // Pelo mouse, na mesma reserva do envio em curso.
  await soltarNoMeio(page, 'reserva-hotel', 'quatro.pdf');
  await expect(faixa(page)).toContainText('4');
  await irAViagem(page, 'v2', 'Serra');
  await irA(page, 'reservas');
  await anexar(page, 'chale', 'cinco.pdf');
  await expect(faixa(page)).toContainText('5');
  await expect(erro(page), 'nenhum foi ignorado').toHaveCount(0);
  const ordem = ['um.pdf', 'dois.pdf', 'tres.pdf', 'quatro.pdf', 'cinco.pdf'];
  for (const nome of ordem) await envios.terminar(nome);
  await semEnvio(page);
  expect(envios.nomes()).toEqual(ordem);
  expect(envios.juntos).toBe(1);
  expect(envios.todos.map((e) => `${e.viagem}/${e.reserva}`)).toEqual([
    'v1/hotel',
    'v1/hotel',
    'v1/voo',
    'v1/hotel',
    'v2/chale',
  ]);
  expect(gravados(m)).toEqual([
    'hotel:um.pdf',
    'hotel:dois.pdf',
    'hotel:quatro.pdf',
    'voo:tres.pdf',
    'chale:cinco.pdf',
  ]);
  await expect(await abrirReserva(page, 'chale')).toContainText('cinco.pdf');
});

test('D30: sair da viagem e voltar a ela durante o envio, e anexar de novo: continua um envio por vez', async ({
  page,
}) => {
  const { m, envios } = await abrir(page);
  await anexar(page, 'hotel', 'um.pdf');
  await envios.chegou('um.pdf');
  await irAViagem(page, 'v2', 'Serra');
  await irAViagem(page, 'v1', 'Praia');
  await irA(page, 'reservas');
  await anexar(page, 'hotel', 'dois.pdf');
  await page.waitForTimeout(300);
  await envios.chegou('um.pdf');
  await envios.terminar('um.pdf');
  await envios.terminar('dois.pdf');
  await expect.poll(() => nomesDe(m, 'hotel')).toEqual(['um.pdf', 'dois.pdf']);
  expect(envios.juntos).toBe(1);
});

// ---------------------------------------------------------------------------------------------------------------------
// D31.

for (const gravou of [false, true])
  test(`D31: cancelar com o arquivo ${gravou ? 'já gravado' : 'não gravado'} no servidor: para este e os seguintes, relê a lista e diz quais não foram enviados`, async ({
    page,
  }) => {
    const { m, envios } = await abrir(page);
    await anexar(page, 'hotel', 'um.pdf', 'dois.pdf', 'tres.pdf');
    await envios.terminar('um.pdf');
    const atual = await envios.chegou('dois.pdf');
    await anexar(page, 'voo', 'quatro.pdf');
    await esperarLeitura(page);
    if (gravou) await envios.gravar(atual);
    const lidas = m.contarEnviados(LISTA);
    await cancelar(page);
    await semEnvio(page);
    expect(atual.estado).toBe('interrompido');
    expect(m.contarEnviados(LISTA)).toBeGreaterThan(lidas);
    await envios.nadaMais(2);
    await expect(erro(page)).toHaveCount(1);
    await expect(erro(page)).toContainText(/Não (foi enviado|foram enviados)/);
    for (const nome of ['tres.pdf', 'quatro.pdf']) await expect(erro(page)).toContainText(nome);
    await expect(erro(page)).not.toContainText('um.pdf');
    if (gravou) await expect(erro(page), 'o gravado não é "não enviado"').not.toContainText('dois.pdf');
    else await expect(erro(page)).toContainText('dois.pdf');
    await fecharPainel(page);
    const painel = await abrirReserva(page, 'hotel');
    await expect(painel).toContainText('um.pdf');
    await expect(painel.locator('[data-testid^="baixar-"]')).toHaveCount(gravou ? 2 : 1);
    expect(gravados(m)).toEqual(gravou ? ['hotel:um.pdf', 'hotel:dois.pdf'] : ['hotel:um.pdf']);
  });

test('D31, D34: cancelar sem conseguir reler a lista: do arquivo em curso não se sabe, e o aviso pede para conferir; os outros não foram enviados', async ({
  page,
}) => {
  const { m, envios } = await abrir(page);
  await anexar(page, 'hotel', 'um.pdf', 'dois.pdf');
  await envios.gravar(await envios.chegou('um.pdf'));
  m.regra(LISTA, SEM_REDE, 'resposta', 9);
  await cancelar(page);
  await expect(faixa(page)).toHaveCount(0);
  await expect(avisoDe(page, 'um.pdf')).toContainText(/Confira/);
  await expect(avisoDe(page, 'um.pdf').filter({ hasText: /Não foi (salvo|enviado):[^.]*um\.pdf/ })).toHaveCount(0);
  await expect(avisoDe(page, 'dois.pdf')).toContainText(/Não (foi enviado|foram enviados)/);
});

test('D31: cancelar de outra viagem, e anexar de novo depois: o envio novo funciona, e a falha antiga continua até fechar', async ({
  page,
}) => {
  const { m, envios } = await abrir(page);
  await anexar(page, 'hotel', 'um.pdf', 'dois.pdf');
  await envios.chegou('um.pdf');
  await irAViagem(page, 'v2', 'Serra');
  await cancelar(page);
  await semEnvio(page);
  for (const nome of ['um.pdf', 'dois.pdf']) await expect(erro(page)).toContainText(nome);
  await expect(erro(page)).toContainText('Praia');
  await irA(page, 'reservas');
  await anexar(page, 'chale', 'tres.pdf');
  await envios.terminar('tres.pdf');
  await expect.poll(() => nomesDe(m, 'chale')).toEqual(['tres.pdf']);
  await semEnvio(page);
  await expect(erro(page)).toContainText('dois.pdf');
  await page.getByTestId('fechar-falhas').click();
  await expect(erro(page)).toHaveCount(0);
  expect(nomesDe(m, 'hotel')).toEqual([]);
});

test('D31 (P642): cancelar com duas viagens na fila: o envio seguinte, em cada uma, conta só os arquivos novos', async ({
  page,
}) => {
  const { envios } = await abrir(page);
  await anexar(page, 'hotel', 'um.pdf', 'dois.pdf', 'tres.pdf');
  await irAViagem(page, 'v2', 'Serra');
  await irA(page, 'reservas');
  await anexar(page, 'chale', 'quatro.pdf', 'cinco.pdf');
  await expect(faixa(page)).toContainText('Faltam 5 arquivos');
  await cancelar(page);
  await semEnvio(page);
  const sozinho = async (id: string, nome: string) => {
    await anexar(page, id, nome);
    await envios.chegou(nome);
    await expect(faixa(page)).toContainText('Falta só este arquivo');
    const linha = page.getByTestId('progresso-envio').locator('xpath=..');
    await expect(linha).toContainText(nome);
    await expect(linha, 'sem contar os cancelados').not.toContainText(/de [2-9]/);
    await envios.terminar(nome);
    await semEnvio(page);
  };
  await sozinho('chale', 'seis.pdf');
  await irAViagem(page, 'v1', 'Praia');
  await irA(page, 'reservas');
  await sozinho('hotel', 'sete.pdf');
});

test('D31 (P642): com duas viagens na fila, arquivos anexados enquanto o cancelamento ainda relê a lista: a contagem só tem os novos', async ({
  page,
}) => {
  const { m, envios } = await abrir(page);
  await anexar(page, 'hotel', 'um.pdf', 'dois.pdf', 'tres.pdf');
  await irAViagem(page, 'v2', 'Serra');
  await irA(page, 'reservas');
  await anexar(page, 'chale', 'quatro.pdf', 'cinco.pdf');
  await esperarLeitura(page);
  const soltar = m.segurar(LISTA);
  await cancelar(page);
  await expect(faixa(page)).toContainText('Cancelando');
  await anexar(page, 'chale', 'seis.pdf', 'sete.pdf');
  soltar();
  await envios.chegou('seis.pdf');
  await expect(faixa(page)).toContainText('Faltam 2 arquivos');
  await expect(page.getByTestId('progresso-envio').locator('xpath=..')).toContainText('(1 de 2)');
});

// Não duplicar.

for (const quando of ['antes de cancelar', 'só depois da releitura'] as const)
  test(`D31: o servidor grava ${quando}, e a pessoa anexa o mesmo arquivo de novo: fica um só`, async ({ page }) => {
    const { m, envios } = await abrir(page);
    await anexar(page, 'hotel', 'um.pdf');
    const e = await envios.chegou('um.pdf');
    if (quando === 'antes de cancelar') {
      await envios.gravar(e);
      // A pessoa cancela sem rede: o aviso pede para conferir.
      m.regra(LISTA, SEM_REDE, 'resposta', 9);
    }
    await cancelar(page);
    await expect(erro(page)).toContainText('um.pdf');
    await semEnvio(page);
    m.religar();
    if (quando === 'só depois da releitura') await envios.gravar(e);
    await anexar(page, 'hotel', 'um.pdf');
    await page.waitForTimeout(600);
    for (const p of envios.presos()) await envios.terminar(p.nome);
    await semEnvio(page);
    expect(nomesDe(m, 'hotel')).toEqual(['um.pdf']);
    await expect((await abrirReserva(page, 'hotel')).locator('[data-testid^="baixar-"]')).toHaveCount(1);
  });

test('D33, D34: resposta perdida e releitura que falha: pede para conferir; anexar o mesmo arquivo de novo não duplica; outro de mesmo nome e outro tamanho é enviado', async ({
  page,
}) => {
  const { m, envios } = await abrir(page);
  await anexar(page, 'hotel', 'um.pdf');
  await envios.chegou('um.pdf');
  m.regra(LISTA, SEM_REDE, 'resposta', 9);
  await envios.terminar('um.pdf', 'perde');
  await expect(avisoDe(page, 'um.pdf')).toContainText(/Confira/);
  await expect(erro(page)).not.toContainText(/Não foi (salvo|enviado):/);
  await semEnvio(page);
  m.religar();
  await anexar(page, 'hotel', 'um.pdf');
  await page.waitForTimeout(600);
  for (const p of envios.presos()) await envios.terminar(p.nome);
  await semEnvio(page);
  expect(nomesDe(m, 'hotel')).toEqual(['um.pdf']);
  await escolher(page, { ...arquivo('um.pdf'), buffer: Buffer.from('%PDF-1.4 outro conteúdo, bem maior') });
  await envios.terminar('um.pdf');
  await expect.poll(() => nomesDe(m, 'hotel')).toEqual(['um.pdf', 'um.pdf']);
});

for (const como of ['cancelar', 'perder a conexão'] as const)
  test(`D31, D33: já há um arquivo igual na reserva, e ${como} impede o segundo: o aviso diz que ele não foi, sem confundir com o antigo`, async ({
    page,
  }) => {
    const { m, envios } = await abrir(page);
    await anexar(page, 'hotel', 'um.pdf');
    await envios.terminar('um.pdf');
    await semEnvio(page);
    await anexar(page, 'hotel', 'um.pdf');
    await envios.chegou('um.pdf');
    if (como === 'cancelar') await cancelar(page);
    else await envios.terminar('um.pdf', 'rede');
    await semEnvio(page);
    await expect(erro(page)).toContainText('um.pdf');
    expect(nomesDe(m, 'hotel')).toEqual(['um.pdf']);
  });

test('D31: o arquivo em dúvida estava gravado, a pessoa o apaga e o anexa de novo: ele é enviado', async ({ page }) => {
  const { m, envios } = await abrir(page);
  await anexar(page, 'hotel', 'um.pdf');
  const e = await envios.chegou('um.pdf');
  await cancelar(page);
  await semEnvio(page);
  await envios.gravar(e);
  await page.getByTestId('fechar-falhas').click();
  await fecharPainel(page);
  await page.getByTestId('atualizar').click();
  await esperarLeitura(page);
  await abrirReserva(page, 'hotel');
  await page.getByTestId(`apagar-anexo-${m.porId('hotel')!.anexos[0]!.id}`).click();
  await page.getByTestId('confirmar').click();
  await expect.poll(() => nomesDe(m, 'hotel')).toEqual([]);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await esperarLeitura(page);
  await anexar(page, 'hotel', 'um.pdf');
  await envios.terminar('um.pdf');
  await expect.poll(() => nomesDe(m, 'hotel')).toEqual(['um.pdf']);
});

// P639: dois arquivos de mesmo nome e tamanho, com conteúdos diferentes. "Anexado" só se o servidor recebeu aquele conteúdo.
const [A, B] = ['A', 'B'].map((x) => ({ ...arquivo('um.pdf'), buffer: Buffer.from(`%PDF-1.4 conteúdo ${x}`) })) as [
  ReturnType<typeof arquivo>,
  ReturnType<typeof arquivo>,
];
const escolher = async (page: Page, ...arquivos: (typeof A)[]) => {
  await abrirReserva(page, 'hotel');
  for (const a of arquivos) tamanhos.set(a.name, a.buffer.length);
  await page.getByTestId('anexar-hotel').setInputFiles(arquivos);
};
const ANEXADO = /anexados?\./i;
/** Com `qual` em dúvida e um igual na lista: anexar de novo pede para conferir, sem enviar; outra vez, envia aquele conteúdo. */
async function confereEDepoisEnvia(page: Page, m: MundoF03, envios: Envios, qual: typeof A) {
  const [antes, naLista] = [envios.todos.length, nomesDe(m, 'hotel').length];
  await vigiarTela(page);
  await escolher(page, qual);
  await expect(
    avisoDe(page, 'um.pdf')
      .filter({ hasText: /Confira/ })
      .last(),
  ).toBeVisible();
  await semEnvio(page);
  await envios.nadaMais(antes);
  expect((await vistos(page)).mensagens.filter((x) => x.startsWith('aviso:') && ANEXADO.test(x))).toEqual([]);
  await escolher(page, qual);
  await envios.chegou('um.pdf');
  expect((await enviadosPelaPagina(page)).at(-1)!.sha, 'o conteúdo que faltava').toBe(sha256(qual.buffer));
  await envios.terminar('um.pdf');
  await expect.poll(() => nomesDe(m, 'hotel')).toHaveLength(naLista + 1);
  await semEnvio(page);
}
async function emDuvida(page: Page, m: MundoF03, envios: Envios, ...casos: [typeof A, 'rede' | 'perde'][]) {
  await escolher(page, ...casos.map(([a]) => a));
  await envios.chegou('um.pdf');
  m.regra(LISTA, SEM_REDE, 'resposta', 99);
  for (const [, fim] of casos) await envios.terminar('um.pdf', fim);
  await semEnvio(page);
  await expect(erro(page)).toContainText(/Confira/);
  m.religar();
  await page.getByTestId('fechar-falhas').click();
}

for (const quem of ['ana', 'bia'] as const)
  test(`D33 (P639): um arquivo em dúvida, não gravado, e outro igual no nome e no tamanho entra, posto ${quem === 'ana' ? 'pela mesma conta, em outro aparelho' : 'por outra pessoa'}: anexar o primeiro de novo pede para conferir; outra vez, envia`, async ({
    page,
  }) => {
    const { m, envios } = await abrir(page);
    await emDuvida(page, m, envios, [A, 'rede']);
    m.anexo(m.porId('hotel')!, m.pessoas.get(quem)!, 'um.pdf', B.buffer);
    await confereEDepoisEnvia(page, m, envios, A);
  });

test('D33 (P639): dois em dúvida, de mesmo nome e tamanho, e só um gravado, depois da releitura: anexar o outro de novo pede para conferir; outra vez, envia', async ({
  page,
}) => {
  const { m, envios } = await abrir(page);
  await emDuvida(page, m, envios, [A, 'rede'], [B, 'rede']);
  await envios.gravar(envios.todos[1]!);
  await confereEDepoisEnvia(page, m, envios, A);
});

// Aqui o app pode pedir para conferir ou enviar direto; o que não pode é dizer "anexado" sem o servidor ter aquele conteúdo.
for (const [nome, fila, meio] of [
  ['o segundo é anexado nesta mesma tela', [[A, 'rede']], B],
  [
    'o outro, na mesma fila, foi gravado sem resposta',
    [
      [A, 'rede'],
      [B, 'perde'],
    ],
    null,
  ],
] as [string, [typeof A, 'rede' | 'perde'][], typeof A | null][])
  test(`D33 (P639): arquivo em dúvida, não gravado, e ${nome}: "anexado" só se o servidor recebeu aquele conteúdo`, async ({
    page,
  }) => {
    const { m, envios } = await abrir(page);
    await emDuvida(page, m, envios, ...fila);
    if (meio) {
      await escolher(page, meio);
      await envios.terminar('um.pdf');
      await semEnvio(page);
    }
    const antes = envios.todos.length;
    await escolher(page, A);
    await expect
      .poll(async () => envios.presos().length > 0 || /Confira/.test((await erro(page).allInnerTexts()).join()))
      .toBe(true);
    if (envios.presos().length === 0) {
      await expect(page.getByTestId('aviso').filter({ hasText: ANEXADO })).toHaveCount(0);
      await escolher(page, A);
    }
    await envios.terminar('um.pdf');
    await semEnvio(page);
    expect(envios.nomes()).toHaveLength(antes + 1);
    expect((await enviadosPelaPagina(page)).at(-1)!.sha).toBe(sha256(A.buffer));
  });

// Risco lido no código pelo corretor: a lista relida antes de a resposta chegar já traz o arquivo em envio.
for (const [segundo, relida] of [
  ['dois.pdf', 'por Atualizar'],
  ['um.pdf', 'ao salvar outra reserva'],
] as const)
  test(`D31, D33: o arquivo em envio já está gravado, a lista é relida ${relida}, entra na fila ${segundo === 'um.pdf' ? 'outro de mesmo nome' : 'outro arquivo'} da mesma reserva, e a resposta do primeiro se perde: ele não aparece como não salvo`, async ({
    page,
  }) => {
    const { m, envios } = await abrir(page);
    await escolher(page, A);
    const e = await envios.chegou('um.pdf');
    await envios.gravar(e);
    const lidas = m.contarEnviados(LISTA);
    if (relida === 'por Atualizar') {
      await fecharPainel(page);
      await page.getByTestId('atualizar').click();
    } else {
      await fecharPainel(page);
      await editarReserva(page, 'voo');
      await page.getByTestId('campo-localizador').fill('ABC123');
      await page.getByTestId('salvar-reserva').click();
      await expect.poll(() => m.porId('voo')!.localizador).toBe('ABC123');
    }
    await expect.poll(() => m.contarEnviados(LISTA)).toBeGreaterThan(lidas);
    await esperarLeitura(page);
    await fecharPainel(page);
    await expect((await abrirReserva(page, 'hotel')).locator('[data-testid^="baixar-"]')).toHaveCount(1);
    await escolher(page, segundo === 'um.pdf' ? B : arquivo('dois.pdf'));
    // Gravado antes; só a resposta se perde.
    e.estado = 'respondido';
    await e.rota.abort('internetdisconnected');
    await envios.terminar(segundo);
    await semEnvio(page);
    await page.waitForTimeout(300);
    await expect(page.locator('body')).not.toContainText(/Não (foi|foram) (salvo|enviado)s?:[^.]*um\.pdf/);
    await expect(erro(page)).toHaveCount(0);
    expect(nomesDe(m, 'hotel')).toEqual(['um.pdf', segundo]);
  });

test('D31, D33: com um igual em dúvida e não gravado, o segundo é gravado, a resposta se perde, e a lista relida já o traz: ele não aparece como não salvo', async ({
  page,
}) => {
  const { m, envios } = await abrir(page);
  await emDuvida(page, m, envios, [A, 'rede']);
  await escolher(page, B);
  await envios.terminar('um.pdf', 'perde');
  await semEnvio(page);
  await page.waitForTimeout(300);
  expect(nomesDe(m, 'hotel')).toEqual(['um.pdf']);
  await expect(page.locator('body')).not.toContainText(/Não (foi|foram) (salvo|enviado)s?:[^.]*um\.pdf/);
});

// A decisão inteira está em tests/unit/f16-envio.test.ts. Aqui, só que a tela distingue o arquivo que saiu inteiro do que saiu
// pela metade, e o 500 do app, com a lista lida.
const NAO = /Não foi (salvo|enviado): um\.pdf/;
for (const [caso, fim, gravou, diz] of [
  ['500 erro_interno, sem gravar', '500', false, 'confira'],
  ['500 erro_interno, mas gravou', '500 que gravou', true, 'nada'],
  ['resposta perdida com o arquivo inteiro, sem gravar', 'some', false, 'confira'],
  ['conexão que cai com o arquivo pela metade', 'rede', false, 'não'],
  ['cancelar com o arquivo inteiro, sem gravar', 'cancelar inteiro', false, 'confira'],
  ['cancelar com o arquivo pela metade', 'cancelar metade', false, 'não'],
] as [string, Fim | 'cancelar inteiro' | 'cancelar metade', boolean, 'confira' | 'nada' | 'não'][])
  test(`D31, D33, D34: ${caso}: ${diz === 'confira' ? 'pede para conferir' : diz === 'nada' ? 'nenhum aviso' : 'diz que não foi'}`, async ({
    page,
  }) => {
    const { m, envios } = await abrir(page);
    await anexar(page, 'hotel', 'um.pdf');
    const e = await envios.chegou('um.pdf');
    if (fim === 'cancelar inteiro' || fim === 'cancelar metade') {
      await envios.sair(e, fim === 'cancelar inteiro' ? 1 : 0.5);
      await cancelar(page);
    } else await envios.terminar('um.pdf', fim);
    await semEnvio(page);
    expect(nomesDe(m, 'hotel')).toEqual(gravou ? ['um.pdf'] : []);
    if (diz === 'nada') {
      await page.waitForTimeout(300);
      await expect(erro(page)).toHaveCount(0);
    } else if (diz === 'confira') {
      await expect(erro(page)).toContainText(/Confira.*um\.pdf/);
      await expect(erro(page)).not.toContainText(NAO);
    } else {
      await expect(erro(page)).toContainText(NAO);
      await expect(erro(page)).not.toContainText(/Confira/);
    }
  });

// Anexar de novo depois de cada aviso: nunca duplica calado. `tarde`: o servidor só grava depois do aviso.
for (const [aviso, fim, lista, grava] of [
  ['"Confira" com a lista que falhou, gravado', 'perde', 'falha', 'já'],
  ['"Confira" com a lista que falhou, não gravado', 'some', 'falha', 'não'],
  ['"Confira" de um 500, não gravado', '500', 'lê', 'não'],
  ['"Confira" de um 500, gravado tarde', '500', 'lê', 'tarde'],
  ['"Confira" de uma resposta perdida, gravado tarde', 'some', 'lê', 'tarde'],
  ['"Confira" de um 502 de fora do app, gravado tarde', 'html', 'lê', 'tarde'],
  ['"Não foi salvo" pela metade', 'rede', 'lê', 'não'],
  ['"Não foi salvo" do app', FALHA, 'lê', 'não'],
  ['"Não foi enviado" ao cancelar pela metade', 'cancelar metade', 'lê', 'não'],
  ['"Confira" ao cancelar inteiro, gravado tarde', 'cancelar inteiro', 'lê', 'tarde'],
] as [string, Fim | 'cancelar inteiro' | 'cancelar metade', 'falha' | 'lê', 'já' | 'não' | 'tarde'][])
  test(`D31, D33: depois de ${aviso}: anexar o mesmo arquivo de novo ${grava === 'não' ? 'envia, e fica um só' : 'não envia, e diz por quê'}`, async ({
    page,
  }) => {
    const { m, envios } = await abrir(page);
    await anexar(page, 'hotel', 'um.pdf');
    const e = await envios.chegou('um.pdf');
    if (lista === 'falha') m.regra(LISTA, SEM_REDE, 'resposta', 99);
    if (fim === 'cancelar inteiro' || fim === 'cancelar metade') {
      await envios.sair(e, fim === 'cancelar inteiro' ? 1 : 0.5);
      await cancelar(page);
    } else await envios.terminar('um.pdf', fim);
    await semEnvio(page);
    await expect(erro(page)).toContainText('um.pdf');
    m.religar();
    if (grava === 'tarde') await envios.gravar(e);
    await page.getByTestId('fechar-falhas').click();
    await expect(erro(page)).toHaveCount(0);
    await anexar(page, 'hotel', 'um.pdf');
    if (grava === 'não') {
      await envios.terminar('um.pdf');
      await semEnvio(page);
      await expect(erro(page)).toHaveCount(0);
    } else {
      await expect(erro(page)).toContainText(/Confira.*um\.pdf/);
      await envios.nadaMais(1);
    }
    expect(nomesDe(m, 'hotel')).toEqual(['um.pdf']);
  });

test('D31, D33: a lista falha também ao anexar de novo: não envia, e continua pedindo para conferir', async ({
  page,
}) => {
  const { m, envios } = await abrir(page);
  await anexar(page, 'hotel', 'um.pdf');
  await envios.chegou('um.pdf');
  m.regra(LISTA, SEM_REDE, 'resposta', 99);
  await envios.terminar('um.pdf', 'perde');
  await expect(erro(page)).toContainText(/Confira.*um\.pdf/);
  await page.getByTestId('fechar-falhas').click();
  await anexar(page, 'hotel', 'um.pdf');
  await expect(erro(page)).toContainText(/Confira.*um\.pdf/);
  await envios.nadaMais(1);
  expect(nomesDe(m, 'hotel')).toEqual(['um.pdf']);
});

test('D33: resposta perdida, mas gravou: a lista confirma, sem aviso, e a fila segue', async ({ page }) => {
  const { m, envios } = await abrir(page);
  await anexar(page, 'hotel', 'um.pdf', 'dois.pdf');
  await envios.terminar('um.pdf', 'perde');
  await envios.terminar('dois.pdf');
  await semEnvio(page);
  expect(nomesDe(m, 'hotel')).toEqual(['um.pdf', 'dois.pdf']);
  await expect(erro(page)).toHaveCount(0);
});

// ---------------------------------------------------------------------------------------------------------------------
// D32 (Sair está em f16-envio-conta.spec.ts).

test('D32: trocar de viagem não pergunta, e o envio vai até o fim; de volta, os arquivos estão lá', async ({
  page,
}) => {
  const { m, envios } = await abrir(page);
  await anexar(page, 'hotel', 'um.pdf', 'dois.pdf');
  await envios.chegou('um.pdf');
  await irAViagem(page, 'v2', 'Serra');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await envios.terminar('um.pdf');
  await envios.terminar('dois.pdf');
  await expect.poll(() => nomesDe(m, 'hotel')).toEqual(['um.pdf', 'dois.pdf']);
  await semEnvio(page);
  await irAViagem(page, 'v1', 'Praia');
  await irA(page, 'reservas');
  const painel = await abrirReserva(page, 'hotel');
  for (const nome of ['um.pdf', 'dois.pdf']) await expect(painel).toContainText(nome);
  await expect(erro(page)).toHaveCount(0);
});

test('D32: fechar e recarregar a aba com envio mostram o aviso do navegador, em qualquer seção; recusado, o envio continua; sem envio, não', async ({
  page,
}) => {
  const avisos = recusarAvisos(page);
  const { m, envios } = await abrir(page);
  const recarregar = () => page.evaluate(() => void setTimeout(() => location.reload(), 0));
  await anexar(page, 'hotel', 'um.pdf', 'dois.pdf');
  await envios.chegou('um.pdf');
  await irA(page, 'lugares');
  await recarregar();
  await expect.poll(() => avisos.vistos).toBe(1);
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => avisos.vistos).toBe(2);
  expect(page.isClosed()).toBe(false);
  await envios.terminar('um.pdf');
  await envios.terminar('dois.pdf', FALHA);
  await semEnvio(page);
  expect(nomesDe(m, 'hotel')).toEqual(['um.pdf']);
  await expect(erro(page)).toContainText('dois.pdf');
  // Só a falha guardada não segura a aba.
  const recarregou = page.waitForEvent('domcontentloaded');
  await recarregar();
  await recarregou;
  expect(avisos.vistos).toBe(2);
});

// ---------------------------------------------------------------------------------------------------------------------
// D33.

test('D33: falha no meio da fila mostra o nome e segue; a mensagem fica ao trocar de seção e de viagem, ao salvar outra coisa e com outra falha; some ao fechar', async ({
  page,
}) => {
  const { m, envios } = await abrir(page);
  await anexar(page, 'hotel', 'um.pdf', 'dois.pdf', 'tres.pdf');
  await envios.terminar('um.pdf');
  await envios.terminar('dois.pdf', FALHA);
  await envios.chegou('tres.pdf');
  const fica = async (...nomes: string[]) => {
    await expect(erro(page)).toHaveCount(1);
    await expect(erro(page)).toBeVisible();
    for (const nome of nomes) await expect(erro(page)).toContainText(nome);
    await expect(erro(page)).not.toContainText('um.pdf');
  };
  await fica('dois.pdf');
  await expect(erro(page)).toContainText('Hotel');
  await editarReserva(page, 'voo');
  await page.getByTestId('campo-localizador').fill('ABC123');
  await page.getByTestId('salvar-reserva').click();
  await expect.poll(() => m.porId('voo')!.localizador).toBe('ABC123');
  await esperarLeitura(page);
  await fica('dois.pdf');
  await envios.terminar('tres.pdf', FALHA);
  await semEnvio(page);
  await fica('dois.pdf', 'tres.pdf');
  for (const secao of ['lugares', 'grupo', 'roteiro']) {
    await irA(page, secao);
    await fica('dois.pdf', 'tres.pdf');
  }
  await irAViagem(page, 'v2', 'Serra');
  await fica('dois.pdf', 'tres.pdf');
  await irA(page, 'reservas');
  await editarReserva(page, 'chale');
  await page.getByTestId('campo-localizador').fill('XYZ');
  await page.getByTestId('salvar-reserva').click();
  await expect.poll(() => m.porId('chale')!.localizador).toBe('XYZ');
  await fica('dois.pdf', 'tres.pdf');
  await page.getByTestId('fechar-falhas').filter({ visible: true }).first().click();
  await expect(erro(page)).toHaveCount(0);
  await irAViagem(page, 'v1', 'Praia');
  await expect(erro(page), 'fechada, não volta').toHaveCount(0);
  expect(gravados(m)).toEqual(['hotel:um.pdf']);
});

test('D33: sem internet, cada arquivo da fila é tentado e dito pelo nome', async ({ page }) => {
  const { m, envios } = await abrir(page);
  await anexar(page, 'hotel', 'um.pdf', 'dois.pdf');
  await anexar(page, 'voo', 'tres.pdf');
  await esperarLeitura(page);
  m.regra(LISTA, SEM_REDE, 'resposta', 99);
  for (const nome of ['um.pdf', 'dois.pdf', 'tres.pdf']) await envios.terminar(nome, 'rede');
  await expect(faixa(page)).toHaveCount(0);
  for (const nome of ['um.pdf', 'dois.pdf', 'tres.pdf']) await expect(erro(page)).toContainText(nome);
  m.religar();
  // A internet volta: nada é enviado sozinho, e a tela continua funcionando.
  await envios.nadaMais(3);
  await anexar(page, 'voo', 'tres.pdf');
  await envios.terminar('tres.pdf');
  await expect.poll(() => nomesDe(m, 'voo')).toEqual(['tres.pdf']);
});

test('D33: 403 na reserva: diz o nome, e o arquivo da outra reserva é enviado', async ({ page }) => {
  const { m, envios } = await abrir(page);
  await anexar(page, 'hotel', 'um.pdf');
  await anexar(page, 'voo', 'dois.pdf');
  await envios.terminar('um.pdf', { status: 403, json: { erro: 'sem_permissao' } });
  await envios.terminar('dois.pdf');
  await semEnvio(page);
  await expect(erro(page)).toContainText('um.pdf');
  await expect(erro(page)).not.toContainText('dois.pdf');
  expect(gravados(m)).toEqual(['voo:dois.pdf']);
});

for (const onde of ['na própria viagem', 'em outra viagem'] as const)
  test(`D33: a reserva some com a pessoa ${onde}: saem da fila só os arquivos dela, ditos pelo nome`, async ({
    page,
  }) => {
    const { m, envios } = await abrir(page);
    await anexar(page, 'hotel', 'um.pdf', 'dois.pdf');
    await anexar(page, 'voo', 'tres.pdf');
    await anexar(page, 'hotel', 'quatro.pdf');
    await envios.chegou('um.pdf');
    if (onde === 'em outra viagem') await irAViagem(page, 'v2', 'Serra');
    m.reservas = m.reservas.filter((r) => r.id !== 'hotel');
    await envios.terminar('um.pdf');
    await envios.terminar('tres.pdf');
    await semEnvio(page);
    expect(envios.nomes(), 'os outros dela nem saem').toEqual(['um.pdf', 'tres.pdf']);
    expect(gravados(m)).toEqual(['voo:tres.pdf']);
    for (const nome of ['um.pdf', 'dois.pdf', 'quatro.pdf']) await expect(erro(page)).toContainText(nome);
    await expect(erro(page)).not.toContainText('tres.pdf');
  });

for (const onde of ['na própria viagem', 'em outra viagem'] as const)
  test(`D33: a viagem some com a pessoa ${onde}: saem da fila só os arquivos dela, ditos pelo nome; os da outra viagem seguem`, async ({
    page,
  }) => {
    const { m, envios } = await abrir(page);
    await anexar(page, 'hotel', 'um.pdf', 'dois.pdf');
    await anexar(page, 'voo', 'tres.pdf');
    await irAViagem(page, 'v2', 'Serra');
    await irA(page, 'reservas');
    await anexar(page, 'chale', 'quatro.pdf');
    if (onde === 'na própria viagem') await irAViagem(page, 'v1', 'Praia');
    await fecharPainel(page);
    await esperarLeitura(page);
    m.viagens = m.viagens.filter((v) => v.id !== 'v1');
    await envios.terminar('um.pdf');
    await envios.terminar('quatro.pdf');
    await semEnvio(page);
    expect(envios.nomes()).toEqual(['um.pdf', 'quatro.pdf']);
    expect(nomesDe(m, 'chale')).toEqual(['quatro.pdf']);
    for (const nome of ['um.pdf', 'dois.pdf', 'tres.pdf']) await expect(erro(page)).toContainText(nome);
    await expect(erro(page)).not.toContainText('quatro.pdf');
  });

test('D33: a própria pessoa exclui a reserva com arquivos na fila: os dela saem, e os outros seguem', async ({
  page,
}) => {
  const { m, envios } = await abrir(page);
  await anexar(page, 'voo', 'um.pdf');
  await anexar(page, 'hotel', 'dois.pdf');
  await anexar(page, 'trem', 'tres.pdf');
  await envios.chegou('um.pdf');
  await abrirReserva(page, 'hotel');
  await page.getByTestId('excluir-reserva-hotel').click();
  await page.getByTestId('confirmar').click();
  await expect.poll(() => m.porId('hotel')).toBeUndefined();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await envios.terminar('um.pdf');
  await page.waitForTimeout(300);
  if (envios.presos()[0]?.nome === 'dois.pdf') await envios.terminar('dois.pdf');
  await envios.terminar('tres.pdf');
  await semEnvio(page);
  expect(gravados(m)).toEqual(['voo:um.pdf', 'trem:tres.pdf']);
  await expect(page.getByTestId('reserva-hotel')).toHaveCount(0);
});

test('D33: arquivo grande demais no meio: diz o nome, e os outros são enviados', async ({ page }) => {
  const { m, envios } = await abrir(page);
  await abrirReserva(page, 'hotel');
  await page
    .getByTestId('anexar-hotel')
    .setInputFiles([
      arquivo('um.pdf'),
      { ...arquivo('grande.pdf'), buffer: Buffer.alloc(15 * MIB + 1) },
      arquivo('tres.pdf'),
    ]);
  await envios.terminar('um.pdf');
  // O app pode recusar antes de enviar; se enviar, o servidor recusa.
  await expect.poll(() => envios.presos().length).toBe(1);
  if (envios.presos()[0]!.nome === 'grande.pdf')
    await envios.terminar('grande.pdf', { status: 413, json: { erro: 'arquivo_grande' } });
  await envios.terminar('tres.pdf');
  await semEnvio(page);
  expect(nomesDe(m, 'hotel')).toEqual(['um.pdf', 'tres.pdf']);
  await expect(erro(page)).toContainText('grande.pdf');
  await expect(erro(page)).toContainText('15 MB');
  await irA(page, 'lugares');
  await expect(erro(page), 'também fica').toContainText('grande.pdf');
});

// ---------------------------------------------------------------------------------------------------------------------
// D34: depois de sair da seção.

const fora = (page: Page) => page.getByTestId('salvando-fora');

for (const qual of ['edição', 'reserva nova'] as const)
  for (const destino of ['outra seção', 'outra viagem'] as const)
    test(`D34 (P376): ${qual} em salvamento, e a pessoa vai a ${destino}: "Salvando…" à vista até terminar`, async ({
      page,
    }) => {
      const { m } = await abrir(page);
      const pedido = qual === 'edição' ? EDITAR : CRIAR;
      const soltar = m.segurar(pedido);
      if (qual === 'edição') {
        await editarReserva(page, 'voo');
        await page.getByTestId('campo-localizador').fill('ABC123');
      } else {
        await page.getByTestId('nova-reserva').click();
        await page.getByTestId('campo-tipo').selectOption('outro');
        await page.getByTestId('campo-titulo').fill('Trilha');
        await page.getByTestId('campo-inicio-data').fill('2027-01-13');
      }
      await page.getByTestId('salvar-reserva').click();
      await expect.poll(() => m.contar(pedido)).toBe(1);
      await (destino === 'outra seção' ? irA(page, 'lugares') : irAViagem(page, 'v2', 'Serra'));
      await expect(fora(page)).toHaveText(/Salvando…/);
      await descoberto(fora(page), 'Salvando…');
      await page.waitForTimeout(600);
      await expect(fora(page)).toBeVisible();
      soltar();
      await expect(fora(page)).toHaveCount(0);
      await expect(erro(page)).toHaveCount(0);
      expect(m.contar(pedido)).toBe(1);
    });

test('D34 (P378): anexo com um 502 que não veio do app, e a releitura falha: o aviso pede para conferir, e não diz que não salvou', async ({
  page,
}) => {
  const { m, envios } = await abrir(page);
  await anexar(page, 'hotel', 'um.pdf');
  await envios.chegou('um.pdf');
  await irA(page, 'lugares');
  m.regra(LISTA, SEM_REDE, 'resposta', 9);
  await envios.terminar('um.pdf', 'html');
  await expect(avisoDe(page, 'um.pdf')).toContainText(/Confira/);
  await expect(erro(page)).not.toContainText(/Não foi (salvo|enviado)/);
});

test('D34 (P378): anexo com a resposta perdida, e a viagem sumiu (404): o aviso aparece, com o nome', async ({
  page,
}) => {
  const { m, envios } = await abrir(page);
  await anexar(page, 'hotel', 'um.pdf');
  await envios.chegou('um.pdf');
  await irAViagem(page, 'v2', 'Serra');
  m.viagens = m.viagens.filter((v) => v.id !== 'v1');
  await envios.terminar('um.pdf', 'rede');
  await expect(avisoDe(page, 'um.pdf')).toBeVisible();
});

test('D34 (P379): edição já gravada, com a resposta perdida, salva de novo com saída antes do 409: o aviso não diz que não salvou', async ({
  page,
}) => {
  const { m } = await abrir(page);
  await editarReserva(page, 'voo');
  await page.getByTestId('campo-localizador').fill('ABC123');
  m.perder(EDITAR);
  m.regra(LISTA, SEM_REDE, 'resposta', 9);
  await page.getByTestId('salvar-reserva').click();
  await expect.poll(() => m.porId('voo')!.localizador).toBe('ABC123');
  await expect(page.getByTestId('salvar-reserva')).toBeEnabled();
  await expect(page.getByTestId('campo-localizador')).toBeEditable();
  m.religar();
  const soltar = m.segurar(EDITAR);
  await page.getByTestId('salvar-reserva').click();
  await expect.poll(() => m.contar(EDITAR)).toBe(2);
  await irA(page, 'lugares');
  soltar();
  await expect(fora(page)).toHaveCount(0);
  await esperarLeitura(page);
  await page.waitForTimeout(300);
  await expect(page.locator('body')).not.toContainText(/Não foi salvo/);
  expect(m.porId('voo')!.localizador).toBe('ABC123');
});

// ---------------------------------------------------------------------------------------------------------------------
// P388: soltar fora de uma reserva.

const SOLTE = 'Solte o arquivo em cima de uma reserva.';
/** O aviso, e nada enviado; a página continua a mesma (o navegador não abriu o arquivo). */
async function avisou(page: Page, envios: Envios, endereco: string, enviados = 0) {
  const aviso = erro(page).filter({ hasText: SOLTE, visible: true }).first();
  await expect(aviso).toBeVisible();
  await descoberto(aviso, 'aviso de soltar');
  await envios.nadaMais(enviados);
  expect(page.url()).toBe(endereco);
}

for (const secao of ['', 'roteiro', 'lugares', 'gastos', 'grupo', 'reservas'])
  test(`P388: soltar no título da viagem, em ${secao || 'Visão geral'}: avisa onde soltar, e nada é enviado`, async ({
    page,
  }) => {
    const { envios } = await abrir(page, { caminho: `/admin/viagens/v1${secao && `/${secao}`}` });
    await soltarNoMeio(page, 'titulo-viagem', 'x.pdf');
    await avisou(page, envios, page.url());
  });

test('P388: soltar na lista de viagens de /admin: avisa', async ({ page }) => {
  const { envios } = await abrir(page, { caminho: '/admin' });
  await soltarNoMeio(page, 'viagem-v1', 'x.pdf');
  await avisou(page, envios, page.url());
});

test('P388 (P409): soltar sobre o formulário aberto: avisa, sem perder o texto', async ({ page }) => {
  const { envios } = await abrir(page);
  await editarReserva(page, 'voo');
  await page.getByTestId('campo-detalhes').fill('Janela');
  await soltarNoMeio(page, 'campo-detalhes', 'x.pdf');
  await avisou(page, envios, page.url());
  await expect(page.getByTestId('campo-detalhes')).toHaveValue('Janela');
});

for (const qual of ['excluir a reserva', 'apagar o anexo'] as const)
  test(`P388: soltar sobre a janela de ${qual}: avisa à vista, a janela continua, e nada é enviado nem apagado`, async ({
    page,
  }) => {
    const { m, envios } = await abrir(page);
    const a = m.anexo(m.porId('hotel')!, m.pessoas.get('ana')!, 'guardado.pdf');
    await page.getByTestId('atualizar').click();
    await esperarLeitura(page);
    await abrirReserva(page, 'hotel');
    await page.getByTestId(qual === 'excluir a reserva' ? 'excluir-reserva-hotel' : `apagar-anexo-${a.id}`).click();
    await expect(page.getByTestId('confirmar')).toBeVisible();
    await soltarNoMeio(page, 'confirmar', 'x.pdf');
    await avisou(page, envios, page.url());
    await expect(page.getByTestId('confirmar')).toBeVisible();
    expect(gravados(m)).toEqual(['hotel:guardado.pdf']);
  });

test('P388: soltar fora durante um envio avisa, sem entrar na fila nem parar o envio', async ({ page }) => {
  const { m, envios } = await abrir(page);
  await anexar(page, 'hotel', 'um.pdf');
  await envios.chegou('um.pdf');
  await irA(page, 'lugares');
  await soltarNoMeio(page, 'titulo-viagem', 'x.pdf');
  await avisou(page, envios, page.url(), 1);
  await envios.terminar('um.pdf');
  await semEnvio(page);
  expect(gravados(m)).toEqual(['hotel:um.pdf']);
});

test('D1b: com um envio em curso e outra reserva em salvamento, o arquivo solto é recusado e dito pelo nome; o envio e o salvamento terminam', async ({
  page,
}) => {
  const { m, envios } = await abrir(page);
  await anexar(page, 'hotel', 'um.pdf');
  await envios.chegou('um.pdf');
  const soltar = m.segurar(EDITAR);
  await editarReserva(page, 'voo');
  await page.getByTestId('campo-localizador').fill('ABC123');
  await page.getByTestId('salvar-reserva').click();
  await expect.poll(() => m.contar(EDITAR)).toBe(1);
  await soltarNoMeio(page, 'reserva-trem', 'dois.pdf');
  await expect(erro(page)).toContainText(/Não foi enviado:.*dois\.pdf/);
  await expect(erro(page)).toContainText('Trem');
  soltar();
  await expect.poll(() => m.porId('voo')!.localizador).toBe('ABC123');
  await envios.terminar('um.pdf');
  await semEnvio(page);
  await envios.nadaMais(1);
  expect(gravados(m)).toEqual(['hotel:um.pdf']);
  await expect(erro(page), 'o aviso continua no fim').toContainText('dois.pdf');
});

// ---------------------------------------------------------------------------------------------------------------------
// P640: o iPhone fora do /admin não muda. Um gasto, porque é o que se salva também no iPhone.

for (const comeco of ['/admin/viagens/v1/gastos', GASTOS] as const)
  test(`D33, D34 (P640): gasto começado em ${comeco} e terminado no iPhone: ${comeco === GASTOS ? 'sem' : 'com'} "Salvando…" e ${comeco === GASTOS ? 'sem' : 'com'} falha que fica`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'iphone-pro', 'o caminho do iPhone');
    const { m } = await abrirGastos(page, { caminho: comeco });
    await esperarLeitura(page);
    await novoGasto(page);
    await preencher(page, '20', 'Museu inventado');
    m.segurar(LANCAR);
    const soltar = m.segurar(LER_GASTOS);
    await salvar(page).click();
    await expect.poll(() => m.contar(LANCAR)).toBe(1);
    // Aos 10 s sem resposta, a folha deixa fechar.
    await page.clock.fastForward(10_500);
    await expect(page.getByText('Sem resposta. Conferindo…').filter({ visible: true })).toHaveCount(1);
    await page.getByTestId('fechar-folha').click();
    await page.getByTestId('confirmar').click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    if (comeco !== GASTOS) await page.getByTestId('voltar-ao-iphone').click();
    await expect(page).not.toHaveURL(/\/admin/);
    await page.getByTestId('aba-roteiro').click();
    await page.waitForTimeout(400);
    await expect(fora(page)).toHaveCount(comeco === GASTOS ? 0 : 1);
    soltar();
    const falha = erro(page).filter({ hasText: 'Museu inventado' });
    await expect(falha).toBeVisible();
    await expect(fora(page)).toHaveCount(0);
    await expect(page.getByTestId('fechar-falhas')).toHaveCount(comeco === GASTOS ? 0 : 1);
    await page.getByTestId('aba-reservas').click();
    await esperarLeitura(page);
    await expect(falha, 'depois de trocar de aba').toHaveCount(comeco === GASTOS ? 0 : 1);
  });
