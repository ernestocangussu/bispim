import { writeFileSync } from 'node:fs';
import type { Page, Route } from '@playwright/test';
import { BAIXAR, EDITAR, ENVIAR, EXCLUIR, LISTA, simularF03, type MundoF03 } from './f03-tela-apoio';
import { abrirLugares, D, GRAVAR_ORDEM, IPHONE, J, LER_ORDEM, type MundoF10 } from './f10-apoio';
import { abrirRoteiro, abrirRoteiroNoIphone, cenaF12, naOrdem, ROTEIRO, subir } from './f12-apoio';
import { passkeySimulado, vigiarTela, vistos } from './f14-correcoes-apoio';
import { SEM_REDE, type Pessoa, type Resp } from './f14-tela-apoio';
import { recuperacaoSimulada } from './f16-apoio';
import {
  abrirConta,
  abrirReserva,
  contarPedidosApi,
  editarReserva,
  escolherViagem,
  esperarLeitura,
  voltarALista,
} from './f16-navegar';
import { semPergunta } from './f16-texto-apoio';
import { expect, test } from './helpers';

// F16, PR 3a (D1b, D2 e D3; o D1 deu lugar ao D30, no PR 3e): o que falha ou é ignorado no /admin passa a avisar. API simulada; cada resposta fica
// presa até o teste a soltar. Tudo inventado.

test.use({ serviceWorkers: 'block' });
/** A parte do D2 que termina na tela do iPhone; o resto é do computador. */
const NO_IPHONE = '@iphone';
test.beforeEach(({ page: _ }, info) => {
  test.skip((info.project.name === 'desktop') === info.title.includes(NO_IPHONE), 'é do outro perfil');
});

const RESERVAS = '/admin/viagens/v1/reservas';
const erro = (page: Page) => page.getByTestId('erro');

// ---------------------------------------------------------------------------------------------------------------------
// D1b: arquivos ignorados; e D30: a fila.

/** A viagem Praia, da Ana (conectada), com as reservas `hotel`, `voo` (com o anexo bilhete.pdf) e `trem`. */
async function abrirReservas(page: Page): Promise<MundoF03> {
  const m = await simularF03(page, (m) => {
    const ana = m.pessoa('Ana', 'ana');
    const v = m.viagem({ id: 'v1', nome: 'Praia', criador: ana });
    const em = (local: string) => ({ local, fuso: 'Europe/London' });
    m.reserva(v, ana, { id: 'hotel', tipo: 'outro', titulo: 'Hotel', inicio: em('2027-01-14T15:00') });
    const voo = m.reserva(v, ana, { id: 'voo', tipo: 'voo', titulo: 'Voo', inicio: em('2027-01-15T09:00') });
    m.anexo(voo, ana, 'bilhete.pdf', Buffer.from('%PDF-1.4 bilhete'));
    m.reserva(v, ana, { id: 'trem', tipo: 'outro', titulo: 'Trem', inicio: em('2027-01-16T09:00') });
    m.entrarComo(ana);
  });
  await recuperacaoSimulada(page, true);
  await page.goto(RESERVAS);
  await expect(page.getByTestId('reserva-hotel')).toBeVisible();
  await expect(page.getByTestId('reserva-voo')).toBeVisible();
  await esperarLeitura(page);
  return m;
}

const pdf = (name: string) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.4 ${name}`) });

/**
 * Solta arquivos do disco na reserva, com o mouse do navegador (só no Chromium). Ao contrário de um evento por código, não
 * atravessa uma janela aberta por cima (P388).
 */
async function soltarEm(page: Page, id: string, ...nomes: string[]) {
  const files = nomes.map((n) => {
    const caminho = test.info().outputPath(n);
    writeFileSync(caminho, `%PDF-1.4 ${n}`);
    return caminho;
  });
  const alvo = page.getByTestId(`reserva-${id}`);
  await alvo.scrollIntoViewIfNeeded();
  const r = (await alvo.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const data = { items: [], files, dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const)
    await cdp.send('Input.dispatchDragEvent', { type, x: r.x + r.width / 2, y: r.y + r.height / 2, data });
  await cdp.detach();
}

/** Escolhe arquivos como a pessoa: o campo com foco e Espaço abrem a escolha. */
async function escolherEm(page: Page, id: string, ...nomes: string[]) {
  await abrirReserva(page, id);
  const campo = page.getByTestId(`anexar-${id}`);
  await expect(campo).toBeEnabled();
  await campo.focus();
  const [escolha] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Space')]);
  await escolha.setFiles(nomes.map(pdf));
}

const nomesDe = (m: MundoF03, id: string) => m.porId(id)!.anexos.map((a) => a.nome);

/** Começa o envio de `nomes` no Hotel e volta com o primeiro pedido preso. */
async function enviarPreso(page: Page, m: MundoF03, ...nomes: string[]) {
  const soltar = m.segurar(ENVIAR);
  await abrirReserva(page, 'hotel');
  await page.getByTestId('anexar-hotel').setInputFiles(nomes.map(pdf));
  await expect.poll(() => m.contar(ENVIAR), 'o envio chegou ao servidor').toBe(1);
  await expect(page.getByTestId('progresso-envio')).toBeVisible();
  return soltar;
}

/** O aviso à vista enquanto a ação corre: o que não foi, de qual reserva, e que é preciso esperar e anexar de novo. */
async function avisoDurante(page: Page, nome: string, reserva: string) {
  await expect(erro(page)).toHaveCount(1);
  await expect(erro(page)).toBeVisible();
  await expect(erro(page)).toContainText(/Não (foi enviado|foram enviados):/);
  await expect(erro(page)).toContainText(nome);
  await expect(erro(page)).toContainText(`da reserva ${reserva}`);
  await expect(erro(page)).toContainText(/Espere .*anexe de novo\./);
}
/** Depois do fim, com a releitura acabada: o aviso continua, e nada mais foi enviado. */
async function avisoNoFim(page: Page, nome: string, reserva: string) {
  await expect(erro(page)).not.toContainText('Espere');
  await esperarLeitura(page);
  await expect(erro(page)).toHaveCount(1);
  await expect(erro(page)).toBeVisible();
  await expect(erro(page)).toContainText(/Não (foi enviado|foram enviados):/);
  await expect(erro(page)).toContainText(nome);
  await expect(erro(page)).toContainText(`da reserva ${reserva}`);
}

// D30 (PR 3e) no lugar do D1: o arquivo que chega durante um envio entra na fila. A ordem entre viagens está em f16-envio.spec.ts.
for (const [como, id] of [
  ['soltar', 'hotel'],
  ['escolher', 'voo'],
] as const)
  test(`D30: ${como} outro arquivo ${id === 'hotel' ? 'na mesma reserva' : 'em outra reserva'} com um envio em curso: entra na fila, sem aviso; o envio em curso não muda, e os dois são enviados`, async ({
    page,
  }) => {
    const m = await abrirReservas(page);
    const soltar = await enviarPreso(page, m, 'um.pdf');
    await (como === 'soltar' ? soltarEm : escolherEm)(page, id, 'dois.pdf');
    await expect(page.getByTestId('envio-em-curso')).toContainText('2');
    await expect(erro(page)).toHaveCount(0);
    await expect(page.getByTestId('progresso-envio'), 'o envio em curso não muda').toBeVisible();
    expect(await m.contarEnviadosDepois(ENVIAR), 'o segundo espera o primeiro').toBe(1);
    soltar();
    await expect.poll(() => nomesDe(m, 'hotel')).toContain('um.pdf');
    await expect.poll(() => nomesDe(m, id)).toContain('dois.pdf');
    await expect(page.getByTestId('progresso-envio')).toHaveCount(0);
    await esperarLeitura(page);
    await expect(await abrirReserva(page, 'hotel')).toContainText('um.pdf');
    expect(await m.contarEnviadosDepois(ENVIAR), 'cada um uma vez').toBe(2);
    expect(nomesDe(m, 'hotel')).toEqual(id === 'hotel' ? ['um.pdf', 'dois.pdf'] : ['um.pdf']);
    expect(nomesDe(m, 'voo')).toEqual(id === 'voo' ? ['bilhete.pdf', 'dois.pdf'] : ['bilhete.pdf']);
    await expect(erro(page)).toHaveCount(0);
  });

test('D30, D33: vários arquivos soltos, em duas reservas, com dois em envio e o primeiro falhando: a falha fica à vista com o nome, e todos os outros são enviados', async ({
  page,
}) => {
  const m = await abrirReservas(page);
  m.regra(ENVIAR, { status: 503, json: { erro: 'falha_ao_guardar' } });
  const soltar = await enviarPreso(page, m, 'um.pdf', 'dois.pdf');
  await soltarEm(page, 'hotel', 'a.pdf', 'b.pdf');
  await soltarEm(page, 'voo', 'c.pdf');
  await expect(erro(page)).toHaveCount(0);
  soltar();
  await expect.poll(() => nomesDe(m, 'hotel')).toEqual(['dois.pdf', 'a.pdf', 'b.pdf']);
  await expect.poll(() => nomesDe(m, 'voo')).toEqual(['bilhete.pdf', 'c.pdf']);
  await esperarLeitura(page);
  await expect(erro(page)).toHaveCount(1);
  await expect(erro(page)).toBeVisible();
  await expect(erro(page)).toContainText('um.pdf, da reserva Hotel');
  await expect(erro(page)).toContainText('Não deu para guardar o arquivo agora. Tente mais tarde.');
  await expect(erro(page)).not.toContainText(/dois\.pdf|a\.pdf|b\.pdf|c\.pdf/);
  expect(await m.contarEnviadosDepois(ENVIAR)).toBe(5);
});

test('D30, D33: o envio em curso falha com outro na fila: a falha fica à vista, e o da fila é enviado', async ({
  page,
}) => {
  const m = await abrirReservas(page);
  m.regra(ENVIAR, { status: 503, json: { erro: 'falha_ao_guardar' } });
  const soltar = await enviarPreso(page, m, 'um.pdf');
  await soltarEm(page, 'voo', 'dois.pdf');
  await expect(erro(page)).toHaveCount(0);
  soltar();
  await expect.poll(() => nomesDe(m, 'voo')).toEqual(['bilhete.pdf', 'dois.pdf']);
  await esperarLeitura(page);
  await expect(erro(page)).toHaveCount(1);
  await expect(erro(page)).toContainText('um.pdf');
  await expect(erro(page)).toContainText('Não deu para guardar o arquivo agora. Tente mais tarde.');
  await expect(erro(page)).not.toContainText('dois.pdf');
  expect(nomesDe(m, 'hotel')).toEqual([]);
});

/**
 * As ações do D1b. `presa`: o pedido que fica preso enquanto o arquivo é solto. Ao excluir, a janela de confirmar cobre a
 * seção até o servidor responder; o mouse só alcança as reservas depois, com a releitura em curso.
 */
const ACOES: Record<
  'salvar' | 'excluir' | 'baixar',
  {
    pedido: RegExp;
    presa: RegExp;
    falha: Resp;
    comecar(page: Page, m: MundoF03, id?: 'voo' | 'trem'): Promise<void>;
    certo(page: Page, m: MundoF03): Promise<void>;
  }
> = {
  salvar: {
    pedido: EDITAR,
    presa: EDITAR,
    falha: { status: 500, json: { erro: 'interno' } },
    async comecar(page) {
      await editarReserva(page, 'voo');
      await page.getByTestId('campo-localizador').fill('ABC123');
      await page.getByTestId('salvar-reserva').click();
    },
    async certo(page, m) {
      expect(m.porId('voo')!.localizador).toBe('ABC123');
      await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    },
  },
  excluir: {
    pedido: EXCLUIR,
    presa: LISTA,
    falha: SEM_REDE,
    async comecar(page, _m, id = 'voo') {
      await abrirReserva(page, id);
      await page.getByTestId(`excluir-reserva-${id}`).click();
      await page.getByTestId('confirmar').click();
      await expect(page.locator('dialog[open]')).toHaveCount(0);
    },
    async certo(page, m) {
      expect(m.porId('voo')).toBeUndefined();
      await expect(page.getByTestId('reserva-voo')).toHaveCount(0);
    },
  },
  baixar: {
    pedido: BAIXAR,
    presa: BAIXAR,
    falha: { status: 503, json: { erro: 'anexo_indisponivel' } },
    async comecar(page, m) {
      await abrirReserva(page, 'voo');
      await page.getByTestId(`baixar-${m.porId('voo')!.anexos[0]!.id}`).click();
    },
    certo: () => Promise.resolve(),
  },
};
type Acao = keyof typeof ACOES;
/** Começa a ação e volta com o pedido preso no servidor. */
async function agirPreso(page: Page, m: MundoF03, nome: Acao) {
  const { presa, comecar } = ACOES[nome];
  const antes = m.contar(presa);
  const soltar = m.segurar(presa);
  await comecar(page, m);
  await expect.poll(() => m.contar(presa), 'o pedido chegou ao servidor').toBe(antes + 1);
  return soltar;
}

for (const nome of ['salvar', 'excluir', 'baixar'] as const) {
  const acao = ACOES[nome];
  test(`D1b: ${nome} em curso: o arquivo ${nome === 'baixar' ? 'escolhido' : 'solto'} em outra reserva avisa que não foi enviado; a ação termina certa, e o aviso continua`, async ({
    page,
  }) => {
    const m = await abrirReservas(page);
    const baixou = nome === 'baixar' ? page.waitForEvent('download') : null;
    const soltar = await agirPreso(page, m, nome);
    await (nome === 'baixar' ? escolherEm : soltarEm)(page, 'hotel', 'dois.pdf');
    await avisoDurante(page, 'dois.pdf', 'Hotel');
    soltar();
    if (baixou) expect((await baixou).suggestedFilename()).toBe('bilhete.pdf');
    await avisoNoFim(page, 'dois.pdf', 'Hotel');
    await acao.certo(page, m);
    expect(await m.contarEnviadosDepois(ENVIAR)).toBe(0);
    expect(m.contar(acao.pedido), 'a ação em curso não muda').toBe(1);
  });

  test(`D1b: ${nome} em curso, ${nome === 'excluir' ? 'e a releitura falha' : 'que falha'}: a mensagem da falha e o aviso do arquivo ficam os dois à vista`, async ({
    page,
  }) => {
    const m = await abrirReservas(page);
    // Controle: a mesma falha, sem arquivo nenhum, dá o texto que não pode sumir.
    m.regra(acao.presa, acao.falha);
    await acao.comecar(page, m, 'trem');
    const mensagem = erro(page)
      .or(page.getByTestId('aviso'))
      .filter({ hasText: /Não|ainda/ });
    await expect(mensagem).toBeVisible();
    await esperarLeitura(page);
    const falha = (await mensagem.innerText()).trim();
    expect(falha).not.toBe('');
    await page.reload();
    await expect(page.getByTestId('reserva-hotel')).toBeVisible();
    await esperarLeitura(page);

    m.regra(acao.presa, acao.falha);
    const soltar = await agirPreso(page, m, nome);
    await soltarEm(page, 'hotel', 'dois.pdf');
    await avisoDurante(page, 'dois.pdf', 'Hotel');
    soltar();
    await avisoNoFim(page, 'dois.pdf', 'Hotel');
    await expect(erro(page)).toContainText(falha);
    expect(await m.contarEnviadosDepois(ENVIAR)).toBe(0);
    if (nome !== 'excluir') expect(m.porId('voo')).toMatchObject({ titulo: 'Voo', localizador: null });
  });
}

test('D1b: outra pessoa exclui a reserva do arquivo ignorado: o aviso continua no fim, sem pedir para anexar de novo nela', async ({
  page,
}) => {
  const m = await abrirReservas(page);
  const soltar = await agirPreso(page, m, 'salvar');
  await soltarEm(page, 'hotel', 'dois.pdf');
  await avisoDurante(page, 'dois.pdf', 'Hotel');
  m.reservas = m.reservas.filter((r) => r.id !== 'hotel');
  soltar();
  await expect(page.getByTestId('reserva-hotel')).toHaveCount(0);
  await avisoNoFim(page, 'dois.pdf', 'Hotel');
  await expect(erro(page)).not.toContainText(/anexe de novo/i);
  expect(await m.contarEnviadosDepois(ENVIAR)).toBe(0);
});

test('D1b: a ação em curso termina com 401: a tela sai para a entrada, com a mensagem da sessão, sem o aviso do arquivo nem envio', async ({
  page,
}) => {
  const m = await abrirReservas(page);
  const soltar = await agirPreso(page, m, 'salvar');
  await soltarEm(page, 'hotel', 'dois.pdf');
  await avisoDurante(page, 'dois.pdf', 'Hotel');
  m.eu = null;
  soltar();
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  await expect(page.locator('body')).toContainText('Sua sessão acabou');
  await expect(page.locator('body')).not.toContainText(/dois\.pdf|Hotel/);
  await expect(page.getByTestId('form-reserva')).toHaveCount(0);
  expect(await m.contarEnviadosDepois(ENVIAR)).toBe(0);
  expect(m.porId('voo')).toMatchObject({ titulo: 'Voo', localizador: null });
});

// ---------------------------------------------------------------------------------------------------------------------
// D3: tocar de novo em Editar não troca a versão de base.

const MUDOU = /Esta reserva mudou desde que você abriu\. Seu texto continua aqui/;
const versaoEnviada = (m: MundoF03, n: number) => (m.corpos(EDITAR).at(n) as { versao: number }).versao;

test('D3: reserva em edição, mudada por outra pessoa e relida pela tela: tocar de novo em Editar e salvar mostra o conflito, também na segunda vez, e não grava por cima', async ({
  page,
}) => {
  const m = await abrirReservas(page);
  const aberta = m.porId('voo')!.versao;
  await editarReserva(page, 'voo');
  await expect(page.getByTestId('campo-titulo')).toHaveValue('Voo');
  m.mudarPorOutra('voo', { titulo: 'Voo da Bia', localizador: 'BIA001' });
  const lidas = m.contar(LISTA);
  await page.getByTestId('atualizar').click();
  await expect.poll(() => m.contar(LISTA)).toBeGreaterThan(lidas);
  await esperarLeitura(page);
  await expect(page.getByTestId('form-reserva')).toBeVisible();
  // Com o formulário no painel, tocar de novo é na reserva da lista.
  await page.getByTestId('abrir-reserva-voo').click();
  await expect(page.getByTestId('form-reserva')).toBeVisible();
  await page.getByTestId('campo-detalhes').fill('Corredor');
  await page.getByTestId('salvar-reserva').click();
  await expect(page.getByText(MUDOU)).toBeVisible();
  expect(versaoEnviada(m, 0), 'a versão de quando o formulário abriu').toBe(aberta);
  await esperarLeitura(page);

  // Depois do conflito, Editar de novo também não passa por cima.
  await page.getByTestId('abrir-reserva-voo').click();
  await semPergunta(page);
  await page.getByTestId('campo-detalhes').fill('Janela');
  await page.getByTestId('salvar-reserva').click();
  await expect.poll(() => m.contar(EDITAR)).toBe(2);
  await expect(page.getByText(MUDOU)).toBeVisible();
  expect(versaoEnviada(m, 1)).toBe(aberta);
  await expect(page.getByTestId('campo-detalhes')).toHaveValue('Janela');
  expect(m.porId('voo')).toMatchObject({ titulo: 'Voo da Bia', localizador: 'BIA001', detalhes: null });
});

// ---------------------------------------------------------------------------------------------------------------------
// D2: sair da viagem com a ordem do Roteiro ainda sendo gravada.

const NOVA = 'cafe museu jantar praca';
const comSerra = (m: MundoF10) =>
  void m.viagem({ id: 'v2', nome: 'Serra', criador: m.pessoas.get('ana')!, dataInicio: D(20), dataFim: D(22) });
const NAO_SALVO = /Não foi salvo: ordem dos lugares no Roteiro, na viagem Praia\. \S/;
const SEM_RESPOSTA = 'Sem resposta do servidor. Confira se foi salvo: ordem dos lugares no Roteiro, na viagem Praia.';

/** Move o café duas vezes em `dia`: a primeira gravação fica presa, e a segunda, na fila. */
async function moverDuasVezes(page: Page, m: MundoF10, dia: string, nova = NOVA) {
  const soltar = m.segurar(GRAVAR_ORDEM);
  for (let i = 0; i < 2; i++) await subir(page, 'cafe', dia).click();
  await naOrdem(page, dia, nova);
  await expect.poll(() => m.contar(GRAVAR_ORDEM), 'a primeira gravação chegou ao servidor').toBe(1);
  return soltar;
}
async function irASerra(page: Page) {
  await escolherViagem(page, 'v2');
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Serra');
  await esperarLeitura(page);
}
/** Volta à Praia, que abre na Visão geral (PR 4a), e toca no Roteiro. */
async function reabrirORoteiro(page: Page) {
  await escolherViagem(page, 'v1');
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
  await page.getByTestId('aba-roteiro').click();
}
/** Um aviso só: o texto uma vez na tela, e nenhuma outra mensagem de erro desde a saída. */
async function umAviso(page: Page, texto: RegExp | string) {
  await expect(erro(page)).toBeVisible();
  await expect(erro(page)).toContainText(texto);
  await page.waitForTimeout(400); // um segundo aviso, se houvesse, já teria aparecido
  await expect(erro(page)).toHaveCount(1);
  expect((await page.locator('body').innerText()).split('ordem dos lugares no Roteiro').length - 1).toBe(1);
  expect((await vistos(page)).mensagens.filter((x) => x.startsWith('erro:'))).toHaveLength(1);
}
const semAviso = async (page: Page) => {
  await page.waitForTimeout(400);
  await expect(erro(page)).toHaveCount(0);
  expect((await vistos(page)).mensagens.filter((x) => x.startsWith('erro:'))).toEqual([]);
};

test.describe('D2 no computador', () => {
  test.beforeEach(async ({ page }, info) => {
    if (info.project.name === 'desktop') await page.setViewportSize({ width: 1280, height: 1600 });
  });

  for (const quando of ['antes de reabrir', 'com o Roteiro já reaberto'] as const)
    test(`D2: duas mudanças, sair para outra viagem, e a gravação responde ${quando}: o Roteiro mostra a ordem nova sem recarregar, sem aviso`, async ({
      page,
    }) => {
      const { m } = await abrirRoteiro(page, { mais: comSerra });
      await vigiarTela(page);
      const soltar = await moverDuasVezes(page, m, D(8));
      await irASerra(page);
      const gravada = () => expect.poll(() => m.ordens.v1?.[D(8)]?.itens.join(' '), 'gravada').toBe(NOVA);
      if (quando === 'antes de reabrir') {
        soltar();
        await gravada();
      }
      await reabrirORoteiro(page);
      await esperarLeitura(page);
      if (quando !== 'antes de reabrir') {
        soltar();
        await gravada();
      }
      await naOrdem(page, D(8), NOVA);
      await esperarLeitura(page);
      await naOrdem(page, D(8), NOVA);
      await semAviso(page);
      expect(m.ordens.v1![D(8)]!.rev, 'cada mudança gravada uma vez').toBe(2);
    });

  test('D2: recusada (409) depois de sair, com duas mudanças na fila: um aviso só, na outra viagem, com o nome da Praia; a segunda não sai', async ({
    page,
  }) => {
    const { m } = await abrirRoteiro(page, { mais: comSerra });
    await vigiarTela(page);
    const soltar = await moverDuasVezes(page, m, D(8));
    await irASerra(page);
    m.ordens.v1 = { [D(8)]: { itens: ['museu', 'praca', 'jantar', 'cafe'], rev: 1 } };
    soltar();
    await umAviso(page, NAO_SALVO);
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Serra');
    expect(await m.contarEnviadosDepois(GRAVAR_ORDEM)).toBe(1);
    expect(m.ordens.v1[D(8)]).toEqual({ itens: ['museu', 'praca', 'jantar', 'cafe'], rev: 1 });
  });

  test('D2: sem internet depois de voltar à lista de viagens, com duas mudanças na fila: um aviso só, na lista, que pede para conferir', async ({
    page,
  }) => {
    const { m } = await abrirLugares(page, {
      caminho: '/admin',
      mais: (m, v) => {
        cenaF12(m, v);
        comSerra(m);
      },
    });
    await escolherViagem(page, 'v1');
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await page.getByTestId('aba-roteiro').click();
    await naOrdem(page, D(8), 'museu jantar cafe praca');
    await esperarLeitura(page);
    await vigiarTela(page);
    const soltar = await moverDuasVezes(page, m, D(8));
    // Uma entrada a mais que antes: a Visão geral fica entre a lista e o Roteiro.
    await page.goBack();
    await expect(page).toHaveURL(/\/viagens\/v1$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/admin$/);
    await esperarLeitura(page);
    m.regra(GRAVAR_ORDEM, SEM_REDE, 'resposta', 9);
    m.regra(LER_ORDEM, SEM_REDE, 'resposta', 9);
    soltar();
    await umAviso(page, SEM_RESPOSTA);
    expect(m.ordens.v1?.[D(8)]).toBeUndefined();
  });

  test('D2: a resposta se perde depois de sair, mas gravou: nenhum aviso, e o Roteiro mostra a ordem nova', async ({
    page,
  }) => {
    const { m } = await abrirRoteiro(page, { mais: comSerra });
    await vigiarTela(page);
    m.perder(GRAVAR_ORDEM);
    const soltar = await moverDuasVezes(page, m, D(8));
    await irASerra(page);
    soltar();
    await expect.poll(() => m.ordens.v1?.[D(8)]?.itens.join(' ')).toBe(NOVA);
    await esperarLeitura(page);
    await semAviso(page);
    await reabrirORoteiro(page);
    await naOrdem(page, D(8), NOVA);
    await semAviso(page);
  });

  test('D34 (P638): duas mudanças na fila, a resposta da primeira se perde, mas gravou, com a pessoa em Lugares: "Salvando…" some quando a segunda termina', async ({
    page,
  }) => {
    const { m } = await abrirRoteiro(page);
    await vigiarTela(page);
    m.perder(GRAVAR_ORDEM);
    const soltar = await moverDuasVezes(page, m, D(8));
    await page.getByTestId('aba-lugares').click();
    await expect(page).toHaveURL(/\/lugares$/);
    await expect(page.getByTestId('salvando-fora')).toBeVisible();
    soltar();
    await expect.poll(() => m.ordens.v1?.[D(8)]?.itens.join(' '), 'as duas gravadas').toBe(NOVA);
    await expect(page.getByTestId('salvando-fora')).toHaveCount(0);
    await semAviso(page);
    await expect(page.getByTestId('salvando-fora'), 'e não volta').toHaveCount(0);
  });

  // Sem sair da viagem: só outra seção dela.
  test('D2: ir para outra seção da mesma viagem antes da resposta, que grava: nenhum aviso; de volta ao Roteiro, a ordem nova', async ({
    page,
  }) => {
    const { m } = await abrirRoteiro(page);
    await vigiarTela(page);
    const soltar = await moverDuasVezes(page, m, D(8));
    await page.getByTestId('aba-reservas').click();
    await expect(page).toHaveURL(/\/reservas$/);
    await esperarLeitura(page);
    soltar();
    await expect.poll(() => m.ordens.v1?.[D(8)]?.rev, 'as duas gravadas').toBe(2);
    await semAviso(page);
    await page.getByTestId('aba-roteiro').click();
    await naOrdem(page, D(8), NOVA);
    await esperarLeitura(page);
    await naOrdem(page, D(8), NOVA);
    await semAviso(page);
    expect(m.ordens.v1![D(8)]!.itens.join(' ')).toBe(NOVA);
  });

  test('D2: ir para outra seção da mesma viagem antes da resposta, que falha: um aviso só, nessa seção; de volta ao Roteiro, a ordem gravada', async ({
    page,
  }) => {
    const { m } = await abrirRoteiro(page);
    await vigiarTela(page);
    const soltar = await moverDuasVezes(page, m, D(8));
    await page.getByTestId('aba-reservas').click();
    await expect(page).toHaveURL(/\/reservas$/);
    await esperarLeitura(page);
    m.ordens.v1 = { [D(8)]: { itens: ['museu', 'praca', 'jantar', 'cafe'], rev: 1 } };
    soltar();
    await umAviso(page, NAO_SALVO);
    await expect(page).toHaveURL(/\/reservas$/);
    expect(await m.contarEnviadosDepois(GRAVAR_ORDEM)).toBe(1);
    await page.getByTestId('aba-roteiro').click();
    await naOrdem(page, D(8), 'museu praca jantar cafe');
    expect(m.ordens.v1[D(8)]).toEqual({ itens: ['museu', 'praca', 'jantar', 'cafe'], rev: 1 });
  });

  for (const [depois, quando] of [
    ['ana', 'na entrada'],
    ['caio', 'depois do login'],
  ] as const)
    test(`D2: Sair com a ordem sendo gravada, que falha ${quando}: nenhum aviso na entrada nem com ${depois === 'ana' ? 'a mesma conta' : 'outra conta'}, e a fila para`, async ({
      page,
    }) => {
      const api = contarPedidosApi(page);
      const { m } = await abrirRoteiro(page, { mais: comSerra });
      const quem: Pessoa = depois === 'ana' ? m.pessoas.get('ana')! : m.pessoa('Caio', 'caio');
      await passkeySimulado(page, m, () => quem);
      await api.esperarSemPedidos();
      await page.reload();
      await naOrdem(page, D(8), 'museu jantar cafe praca');
      await esperarLeitura(page);
      await vigiarTela(page);
      // Fora da simulação, para a falha valer também com outra conta conectada.
      const presos: Route[] = [];
      await page.route(`**/api${IPHONE}/ordem/*`, (r) => void presos.push(r));
      for (let i = 0; i < 2; i++) await subir(page, 'cafe', D(8)).click();
      await expect.poll(() => presos.length).toBe(1);
      await irASerra(page);
      await abrirConta(page);
      await page.getByTestId('sair').click();
      await expect(page.getByTestId('status')).toHaveText('Sem sessão');
      const falhar = () =>
        // Se o app cancelou o pedido ao sair, não há a quem responder.
        presos[0]!.fulfill({ status: 403, json: { erro: 'sem_permissao' } }).catch(() => undefined);
      if (quando === 'na entrada') {
        await falhar();
        await semAviso(page);
      }
      await page.getByTestId('entrar').click();
      await expect(page.getByTestId('status')).toHaveText(`Conectado como ${quem.nome}`);
      if (quando === 'depois do login') await falhar();
      await semAviso(page);
      await expect(page.locator('body')).not.toContainText(/Não foi salvo|Sem resposta do servidor|ordem dos lugares/);
      expect(presos, 'a segunda mudança não sai').toHaveLength(1);
    });
});

// ---------- iPhone ----------

const NOVA_IPHONE = 'cafe museu teatro praca';
/** O Roteiro do /admin, no iPhone, com a viagem da F12; volta com ela lida. */
async function abrirAdminNoIphone(page: Page) {
  const { m } = await abrirRoteiroNoIphone(page, {
    mais: (m) =>
      void m.viagem({ id: 'v2', nome: 'Serra', criador: m.pessoas.get('ana')!, dataInicio: J(25), dataFim: J(28) }),
  });
  await page.goto(ROTEIRO);
  await naOrdem(page, J(15), 'museu teatro cafe praca');
  await esperarLeitura(page);
  await vigiarTela(page);
  return m;
}
async function voltarAoIphone(page: Page) {
  await page.getByTestId('voltar-ao-iphone').click();
  await expect(page).not.toHaveURL(/\/admin/);
}

for (const quando of ['na lista de viagens, antes de reabrir', 'com o Roteiro já reaberto'] as const)
  test(`D2 ${NO_IPHONE}: mudar a ordem no /admin, voltar ao iPhone, e a gravação responde ${quando}: o Roteiro mostra a ordem nova sem recarregar`, async ({
    page,
  }) => {
    const m = await abrirAdminNoIphone(page);
    const soltar = await moverDuasVezes(page, m, J(15), NOVA_IPHONE);
    await voltarAoIphone(page);
    const naLista = quando !== 'com o Roteiro já reaberto';
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await esperarLeitura(page);
    if (naLista) await voltarALista(page);
    soltar();
    await expect.poll(() => m.ordens.v1?.[J(15)]?.itens.join(' '), 'gravada').toBe(NOVA_IPHONE);
    if (naLista) await page.getByTestId('viagem-v1').click();
    await naOrdem(page, J(15), NOVA_IPHONE);
    await esperarLeitura(page);
    await naOrdem(page, J(15), NOVA_IPHONE);
    await semAviso(page);
  });

test(`D2 ${NO_IPHONE}: recusada depois de voltar ao iPhone, com a pessoa na lista de viagens: um aviso só, com o nome da viagem`, async ({
  page,
}) => {
  const m = await abrirAdminNoIphone(page);
  const soltar = await moverDuasVezes(page, m, J(15), NOVA_IPHONE);
  await voltarAoIphone(page);
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
  await esperarLeitura(page);
  await voltarALista(page);
  m.ordens.v1 = { [J(15)]: { itens: ['praca', 'museu', 'cafe', 'teatro'], rev: 1 } };
  soltar();
  await umAviso(page, NAO_SALVO);
  expect(await m.contarEnviadosDepois(GRAVAR_ORDEM)).toBe(1);
});
