import type { Page } from '@playwright/test';
import { LISTA, type MundoF03 } from './f03-tela-apoio';
import { SEM_REDE, type Resp } from './f14-tela-apoio';
import {
  abrir,
  anexar,
  type Envios,
  erro,
  faixa,
  fecharPainel,
  type Fim,
  irA,
  irAViagem,
  nomesDe,
  SAIR,
  soltarNoMeio,
  tocarEmSair,
} from './f16-envio-apoio';
import { abrirReserva, editarReserva, esperarLeitura } from './f16-navegar';
import { recusarAvisos } from './f16-texto-apoio';
import { expect, test } from './helpers';

// F16, PR 3e, D32 e D33, no que toca a conta (P387): Sair, sessão vencida e conta trocada em outra aba, com envio em curso,
// com fila e com falha guardada. Nenhum arquivo vai depois da troca, nenhum nome aparece a quem entra, e nada volta.

test.use({ serviceWorkers: 'block' });

const SEGREDO = /um\.pdf|dois\.pdf|tres\.pdf|quatro\.pdf|novo\.pdf|Não foi (salvo|enviado)|Confira se/;
const conectado = (page: Page, nome: string) => expect(page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
const naEntrada = async (page: Page) => {
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  await expect(page.getByTestId('entrar')).toBeVisible();
};

/**
 * Daqui em diante, anota todo nome de arquivo ou aviso que passar pela tela, mesmo por um instante. Com `so`, conta desde o
 * instante em que a tela diz que essa pessoa está conectada.
 */
async function vigiarSegredos(page: Page, so = ''): Promise<void> {
  await page.evaluate(
    ([fonte, so]) => {
      const w = window as unknown as { __segredos: string[] };
      w.__segredos = [];
      const conferir = () => {
        if (so && !document.querySelector('[data-testid="status"]')?.textContent?.includes(so)) return;
        const achado = new RegExp(fonte!).exec(document.body.textContent ?? '');
        if (achado) w.__segredos.push(achado[0]);
        for (const id of ['envio-em-curso', 'fechar-falhas', 'salvando-fora'])
          if (document.querySelector(`[data-testid="${id}"]`)) w.__segredos.push(id);
      };
      conferir();
      new MutationObserver(conferir).observe(document.documentElement, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    },
    [SEGREDO.source, so] as const,
  );
}
const segredos = (page: Page) => page.evaluate(() => (window as unknown as { __segredos: string[] }).__segredos);

/** Nada do envio na tela agora, nem desde que a vigia começou. */
async function nadaNaTela(page: Page): Promise<void> {
  await expect(faixa(page)).toHaveCount(0);
  await expect(erro(page).filter({ hasText: SEGREDO })).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(SEGREDO);
  expect(await segredos(page), 'passou pela tela').toEqual([]);
}

/** Entra pela tela de entrada e confere que nada do envio aparece, nem ao navegar, nem ao recarregar; e que nada é enviado. */
async function entrarLimpo(page: Page, envios: Envios, nome: 'Ana' | 'Bia', depoisDeEntrar?: () => Promise<void>) {
  const antes = envios.todos.length;
  const avisos = recusarAvisos(page);
  await vigiarSegredos(page);
  await page.getByTestId('entrar').click();
  await conectado(page, nome);
  await depoisDeEntrar?.();
  await envios.nadaMais(antes);
  await nadaNaTela(page);
  // A Ana pode voltar à viagem em que estava; a Bia cai na lista. As duas são membros da Praia.
  await irAViagem(page, 'v1', 'Praia');
  await irA(page, 'lugares');
  await esperarLeitura(page);
  await envios.nadaMais(antes);
  await nadaNaTela(page);
  await page.reload();
  await conectado(page, nome);
  await envios.nadaMais(antes);
  await expect(page.locator('body')).not.toContainText(SEGREDO);
  expect(avisos.vistos, 'nenhum aviso do navegador ao recarregar').toBe(0);
}

/**
 * Falha guardada (um.pdf), envio em curso (dois.pdf) e fila (tres.pdf na mesma reserva, quatro.pdf em outra viagem). Termina
 * na Serra.
 */
async function comTudo(page: Page, envios: Envios) {
  await anexar(page, 'hotel', 'um.pdf', 'dois.pdf', 'tres.pdf');
  await envios.terminar('um.pdf', { status: 503, json: { erro: 'falha_ao_guardar' } });
  await envios.chegou('dois.pdf');
  await expect(erro(page)).toContainText('um.pdf');
  await irAViagem(page, 'v2', 'Serra');
  await irA(page, 'reservas');
  await anexar(page, 'chale', 'quatro.pdf');
  await expect(faixa(page)).toContainText('dois.pdf');
  await expect(faixa(page)).toContainText('3');
  await fecharPainel(page);
  await esperarLeitura(page);
}
const gravados = (m: MundoF03) => m.reservas.flatMap((r) => r.anexos.map((a) => `${r.id}:${a.nome}`));

// ---------------------------------------------------------------------------------------------------------------------
// Sair.

for (const [quem, nome] of [
  ['bia', 'Bia'],
  ['ana', 'Ana'],
] as const)
  for (const servidor of ['não gravou', 'já gravou'] as const)
    test(`D32, D33: Sair com envio em curso (o servidor ${servidor}), fila e falha guardada: cancela antes de encerrar a sessão; ${quem === 'ana' ? 'a mesma conta' : 'outra conta'} entra e não vê nem envia nada`, async ({
      page,
    }) => {
      const { m, envios } = await abrir(page, { quem });
      await comTudo(page, envios);
      const emCurso = await envios.chegou('dois.pdf');
      if (servidor === 'já gravou') await envios.gravar(emCurso);
      let abertosNoSair: number | null = null;
      page.on('request', (r) => {
        if (r.url().endsWith('/api/auth/sign-out')) abertosNoSair = envios.presos().length;
      });
      await tocarEmSair(page);
      const pergunta = page.getByRole('alertdialog');
      await expect(pergunta).toHaveCount(1);
      await expect(pergunta).toContainText('Faltam 3 arquivos. Se você sair, eles não serão enviados.');
      await expect(page.getByTestId('confirmar')).toHaveText('Sair mesmo assim');
      expect(m.contar(SAIR), 'só sai depois da resposta').toBe(0);
      const lidas = m.contarEnviados(LISTA);
      await page.getByTestId('confirmar').click();
      await naEntrada(page);
      expect(abertosNoSair, 'o envio parou antes de a sessão acabar').toBe(0);
      expect(emCurso.estado).toBe('interrompido');
      expect(m.contarEnviados(LISTA), 'releu a lista antes de sair, como no D31').toBeGreaterThan(lidas);
      await expect(page.locator('body')).not.toContainText(SEGREDO);
      await entrarLimpo(page, envios, nome);
      expect(envios.nomes()).toEqual(['um.pdf', 'dois.pdf']);
      expect(gravados(m)).toEqual(servidor === 'já gravou' ? ['hotel:dois.pdf'] : []);
    });

test('D32: "Continuar aqui" tem o foco, não envia a saída, e a fila vai até o fim, na ordem', async ({ page }) => {
  const { m, envios } = await abrir(page);
  await anexar(page, 'hotel', 'um.pdf', 'dois.pdf');
  await envios.chegou('um.pdf');
  await tocarEmSair(page);
  await expect(page.getByTestId('cancelar')).toHaveText('Continuar aqui');
  await expect(page.getByTestId('cancelar')).toBeFocused();
  // O envio anda com a pergunta aberta.
  await envios.terminar('um.pdf');
  await envios.chegou('dois.pdf');
  await page.getByTestId('cancelar').click();
  await envios.terminar('dois.pdf');
  await expect.poll(() => nomesDe(m, 'hotel')).toEqual(['um.pdf', 'dois.pdf']);
  await expect(faixa(page)).toHaveCount(0);
  expect(m.contar(SAIR)).toBe(0);
  await conectado(page, 'Ana');
});

test('D32: o último arquivo termina com a pergunta de Sair aberta: sair vale, sem aviso de não enviado', async ({
  page,
}) => {
  const { m, envios } = await abrir(page, { quem: 'bia' });
  await anexar(page, 'hotel', 'um.pdf');
  await envios.chegou('um.pdf');
  await tocarEmSair(page);
  await expect(page.getByTestId('confirmar')).toBeVisible();
  await envios.terminar('um.pdf');
  await expect.poll(() => nomesDe(m, 'hotel')).toEqual(['um.pdf']);
  await esperarLeitura(page);
  if (await page.getByTestId('confirmar').isVisible()) await page.getByTestId('confirmar').click();
  else await tocarEmSair(page);
  await naEntrada(page);
  await entrarLimpo(page, envios, 'Bia');
});

test('D32: Sair com a falha guardada e nenhum envio não pergunta, e a falha não passa para a outra conta', async ({
  page,
}) => {
  const { envios } = await abrir(page, { quem: 'bia' });
  await anexar(page, 'hotel', 'um.pdf');
  await envios.terminar('um.pdf', { status: 503, json: { erro: 'falha_ao_guardar' } });
  await expect(erro(page)).toContainText('um.pdf');
  await expect(faixa(page)).toHaveCount(0);
  await tocarEmSair(page);
  await naEntrada(page);
  await entrarLimpo(page, envios, 'Bia');
});

test('D32: Sair com texto não salvo e envio: uma pergunta só, com as duas informações; confirmar sai sem outra', async ({
  page,
}) => {
  const { m, envios } = await abrir(page, { quem: 'bia' });
  await anexar(page, 'hotel', 'um.pdf', 'dois.pdf');
  await envios.chegou('um.pdf');
  await editarReserva(page, 'voo');
  await page.getByTestId('campo-detalhes').fill('Texto que não pode sumir');
  await tocarEmSair(page);
  const pergunta = page.getByRole('alertdialog');
  await expect(pergunta).toHaveCount(1);
  await expect(pergunta).toContainText('Faltam 2 arquivos');
  await expect(pergunta).toContainText('o que está em Voo');
  await page.getByTestId('cancelar').click();
  await expect(page.getByTestId('campo-detalhes')).toHaveValue('Texto que não pode sumir');
  await envios.chegou('um.pdf');
  await tocarEmSair(page);
  await page.getByTestId('confirmar').click();
  await naEntrada(page);
  expect(m.contar(SAIR)).toBe(1);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('Texto que não pode sumir');
  await entrarLimpo(page, envios, 'Bia');
  expect(gravados(m)).toEqual([]);
});

const FALHAS: [string, Resp][] = [
  ['sem internet', SEM_REDE],
  ['erro 500', { status: 500, json: { erro: 'interno' } }],
];
for (const [falha, resp] of FALHAS)
  test(`D32: Sair que falha (${falha}) depois do cancelamento: a conta continua, diz quais não foram enviados, e nenhum envio volta; Sair de novo não deixa nada para a outra conta`, async ({
    page,
  }) => {
    const { m, envios } = await abrir(page, { quem: 'bia' });
    await comTudo(page, envios);
    m.regra(SAIR, resp);
    await tocarEmSair(page);
    await page.getByTestId('confirmar').click();
    await expect.poll(() => m.contar(SAIR)).toBe(1);
    await expect(page.locator('dialog[open]').getByRole('alertdialog')).toHaveCount(0);
    await conectado(page, 'Ana');
    await envios.nadaMais(2);
    await expect(faixa(page)).toHaveCount(0);
    if (await page.getByTestId('fechar-folha').isVisible()) await page.getByTestId('fechar-folha').click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    for (const nome of ['um.pdf', 'dois.pdf', 'tres.pdf', 'quatro.pdf']) await expect(erro(page)).toContainText(nome);
    await tocarEmSair(page);
    await naEntrada(page);
    expect(m.contar(SAIR), 'sem envio, a segunda vez não pergunta').toBe(2);
    await entrarLimpo(page, envios, 'Bia');
  });

test('D32: Sair com a resposta perdida depois do cancelamento (a sessão acabou no servidor): vai à entrada, sem nomes, e a outra conta não vê nada', async ({
  page,
}) => {
  const { m, envios } = await abrir(page, { quem: 'bia' });
  await comTudo(page, envios);
  m.perder(SAIR);
  await tocarEmSair(page);
  await page.getByTestId('confirmar').click();
  await naEntrada(page);
  await expect(page.locator('body')).not.toContainText(SEGREDO);
  await entrarLimpo(page, envios, 'Bia');
});

test('D32 (P641): Sair espera o cancelamento acabar: com a releitura da lista presa, nenhuma saída; solta, uma só', async ({
  page,
}) => {
  const { m, envios } = await abrir(page, { quem: 'bia' });
  await comTudo(page, envios);
  const lidas = m.contarEnviados(LISTA);
  const soltar = m.segurar(LISTA);
  await tocarEmSair(page);
  await page.getByTestId('confirmar').click();
  await expect.poll(() => m.contarEnviados(LISTA), 'a releitura saiu').toBeGreaterThan(lidas);
  expect(await m.contarEnviadosDepois(SAIR), 'a saída espera').toBe(0);
  await conectado(page, 'Ana');
  soltar();
  await naEntrada(page);
  expect(m.contarEnviados(SAIR)).toBe(1);
  await entrarLimpo(page, envios, 'Bia');
});

test('D32: a releitura da lista falha no Sair: sai assim mesmo, sem nada para a outra conta', async ({ page }) => {
  const { m, envios } = await abrir(page, { quem: 'bia' });
  await comTudo(page, envios);
  m.regra(LISTA, SEM_REDE, 'resposta', 9);
  await tocarEmSair(page);
  await page.getByTestId('confirmar').click();
  await naEntrada(page);
  m.religar();
  await entrarLimpo(page, envios, 'Bia');
});

test('D32: arquivo solto com a saída a caminho não é enviado, nem aparece para a outra conta', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'soltar com o mouse só existe no Chromium');
  const { m, envios } = await abrir(page, { quem: 'bia' });
  await anexar(page, 'hotel', 'um.pdf');
  await envios.chegou('um.pdf');
  const soltar = m.segurar(SAIR);
  await tocarEmSair(page);
  await page.getByTestId('confirmar').click();
  await expect.poll(() => m.contar(SAIR)).toBe(1);
  await soltarNoMeio(page, 'reserva-hotel', 'novo.pdf');
  await envios.nadaMais(1);
  soltar();
  await naEntrada(page);
  await entrarLimpo(page, envios, 'Bia');
  expect(gravados(m)).toEqual([]);
});

test('D32: nas telas do iPhone, com o envio começado no /admin, Sair também pergunta e cancela antes', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'iphone-pro', 'o caminho do iPhone');
  const { m, envios } = await abrir(page, { quem: 'bia' });
  await anexar(page, 'hotel', 'um.pdf', 'dois.pdf');
  await envios.chegou('um.pdf');
  await fecharPainel(page);
  await page.getByTestId('voltar-ao-iphone').click();
  await expect(page).not.toHaveURL(/\/admin/);
  await esperarLeitura(page);
  await envios.chegou('um.pdf');
  await tocarEmSair(page);
  await expect(page.getByRole('alertdialog')).toContainText(
    'Faltam 2 arquivos. Se você sair, eles não serão enviados.',
  );
  expect(m.contar(SAIR)).toBe(0);
  await page.getByTestId('confirmar').click();
  await naEntrada(page);
  await vigiarSegredos(page);
  await page.getByTestId('entrar').click();
  await conectado(page, 'Bia');
  await envios.nadaMais(1);
  await nadaNaTela(page);
  expect(gravados(m)).toEqual([]);
});

// ---------------------------------------------------------------------------------------------------------------------
// Sessão vencida.

for (const [quem, nome] of [
  ['bia', 'Bia'],
  ['ana', 'Ana'],
] as const)
  test(`D33: a sessão vence, e o próprio envio descobre (401): esvazia a fila; ${quem === 'ana' ? 'a mesma conta' : 'outra conta'} entra e nada volta`, async ({
    page,
  }) => {
    const { m, envios } = await abrir(page, { quem });
    await comTudo(page, envios);
    m.eu = null;
    await envios.terminar('dois.pdf');
    await naEntrada(page);
    await expect(page.locator('body')).toContainText('Sua sessão acabou');
    await expect(page.locator('body')).not.toContainText(SEGREDO);
    await entrarLimpo(page, envios, nome);
    expect(envios.nomes()).toEqual(['um.pdf', 'dois.pdf']);
    expect(gravados(m)).toEqual([]);
  });

test('D32, D33: a sessão vence com a pergunta de Sair aberta: vai à entrada, sem pergunta nem nomes, e a outra conta não vê nada', async ({
  page,
}) => {
  const { m, envios } = await abrir(page, { quem: 'bia' });
  await comTudo(page, envios);
  await tocarEmSair(page);
  await expect(page.getByTestId('confirmar')).toBeVisible();
  m.eu = null;
  await envios.terminar('dois.pdf');
  await naEntrada(page);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(SEGREDO);
  await entrarLimpo(page, envios, 'Bia');
});

for (const [oque, fim] of [
  ['grava', 'grava'],
  ['falha', { status: 503, json: { erro: 'falha_ao_guardar' } }],
  ['se perde', 'rede'],
  ['401', { status: 401, json: { erro: 'sem_sessao' } }],
] as [string, Fim][])
  for (const quando of ['na entrada', 'com a outra conta já conectada'] as const)
    test(`D33: a sessão vence em outra leitura, e a resposta do envio (${oque}) chega ${quando}: nada na tela, e a fila não anda`, async ({
      page,
    }) => {
      const { m, envios } = await abrir(page, { quem: 'bia' });
      await comTudo(page, envios);
      const emCurso = envios.presos()[0]!;
      // O servidor recebeu o arquivo ainda com a sessão da Ana.
      const gravou = fim === 'grava' ? await envios.gravar(emCurso) : null;
      m.eu = null;
      await page.getByTestId('atualizar').click();
      await naEntrada(page);
      await expect(page.locator('body')).not.toContainText(SEGREDO);
      const responder = async () => {
        emCurso.estado = 'respondido';
        // Se o app interrompeu o envio, não há a quem responder.
        await (
          fim === 'rede'
            ? emCurso.rota.abort('internetdisconnected')
            : emCurso.rota.fulfill({
                status: (gravou ?? (fim as { status: number })).status,
                json: (gravou ?? (fim as { json: unknown })).json,
              })
        ).catch(() => undefined);
        await page.waitForTimeout(400);
      };
      if (quando === 'na entrada') {
        await vigiarSegredos(page);
        await responder();
        await nadaNaTela(page);
      }
      await entrarLimpo(page, envios, 'Bia', quando === 'na entrada' ? undefined : responder);
      expect(envios.nomes()).toEqual(['um.pdf', 'dois.pdf']);
      expect(gravados(m)).toEqual(fim === 'grava' ? ['hotel:dois.pdf'] : []);
    });

// ---------------------------------------------------------------------------------------------------------------------
// Conta trocada em outra aba: esta aba ainda é da Ana até um pedido dela ser recusado.

for (const [oque, fim] of [
  ['tinha gravado', 'grava'],
  ['falha', { status: 503, json: { erro: 'falha_ao_guardar' } }],
  ['não chega', 'rede'],
] as [string, Fim][])
  test(`D33: a conta muda em outra aba, e o envio em curso ${oque}: nenhum arquivo seguinte é gravado, a fila esvazia, e a tela da Bia não mostra nada`, async ({
    page,
  }) => {
    const { m, envios } = await abrir(page);
    await comTudo(page, envios);
    const emCurso = envios.presos()[0]!;
    const gravou = fim === 'grava' ? await envios.gravar(emCurso) : null;
    await vigiarSegredos(page, 'Bia');
    m.entrarComo(m.pessoas.get('bia')!);
    if (gravou) {
      emCurso.estado = 'respondido';
      await emCurso.rota.fulfill({ status: gravou.status, json: gravou.json });
    } else await envios.terminar('dois.pdf', fim);
    // O arquivo seguinte, se sair, leva a conta da Ana, e o servidor o recusa.
    await expect
      .poll(async () => {
        for (const e of envios.presos()) {
          expect(e.conta, `${e.nome} com a conta de quem o escolheu`).toBe('ana');
          await envios.terminar(e.nome);
        }
        return page.getByTestId('status').innerText();
      })
      .toBe('Conectado como Bia');
    await esperarLeitura(page);
    const depois = envios.todos.length;
    await envios.nadaMais(depois);
    await nadaNaTela(page);
    expect(depois, 'no máximo um pedido recusado').toBeLessThanOrEqual(3);
    expect(gravados(m)).toEqual(fim === 'grava' ? ['hotel:dois.pdf'] : []);
    await irAViagem(page, 'v1', 'Praia');
    await irA(page, 'lugares');
    await nadaNaTela(page);
  });

test('D33: a conta muda em outra aba, e uma leitura desta aba descobre com o envio preso: o envio para, e nada aparece para a Bia, nem com a resposta depois', async ({
  page,
}) => {
  const { m, envios } = await abrir(page);
  await comTudo(page, envios);
  const emCurso = envios.presos()[0]!;
  await vigiarSegredos(page, 'Bia');
  m.entrarComo(m.pessoas.get('bia')!);
  await page.getByTestId('atualizar').click();
  await conectado(page, 'Bia');
  await emCurso.rota.fulfill({ status: 503, json: { erro: 'falha_ao_guardar' } }).catch(() => undefined);
  await envios.nadaMais(2);
  await nadaNaTela(page);
  expect(gravados(m)).toEqual([]);
});

test('D33: depois da troca de conta, a Bia anexa na reserva dela um arquivo de mesmo nome: vai uma vez, com a conta dela', async ({
  page,
}) => {
  const { m, envios } = await abrir(page, { quem: 'bia' });
  const bia = m.pessoas.get('bia')!;
  m.reserva(m.viagemPorId('v1')!, bia, {
    id: 'passeio',
    tipo: 'outro',
    titulo: 'Passeio',
    inicio: { local: '2027-01-17T09:00', fuso: 'Europe/London' },
  });
  await page.getByTestId('atualizar').click();
  // Como criadora, a Ana pode anexar na reserva da Bia; o envio dela fica sem resposta, na dúvida.
  await anexar(page, 'passeio', 'um.pdf');
  await envios.chegou('um.pdf');
  await tocarEmSair(page);
  await page.getByTestId('confirmar').click();
  await naEntrada(page);
  await page.getByTestId('entrar').click();
  await conectado(page, 'Bia');
  await irAViagem(page, 'v1', 'Praia');
  await irA(page, 'reservas');
  await anexar(page, 'passeio', 'um.pdf');
  expect((await envios.chegou('um.pdf')).conta).toBe('bia');
  await envios.terminar('um.pdf');
  await expect.poll(() => nomesDe(m, 'passeio')).toEqual(['um.pdf']);
  await expect(await abrirReserva(page, 'passeio')).toContainText('um.pdf');
  await expect(erro(page)).toHaveCount(0);
});

// ---------------------------------------------------------------------------------------------------------------------
// D34 com a conta: "Salvando…" não passa para a entrada.

test('D34: Sair com um salvamento em curso: "Salvando…" não fica na entrada nem para a outra conta', async ({
  page,
}) => {
  const { m, envios } = await abrir(page, { quem: 'bia' });
  const soltar = m.segurar(/^PATCH /);
  await editarReserva(page, 'voo');
  await page.getByTestId('campo-localizador').fill('ABC123');
  await page.getByTestId('salvar-reserva').click();
  await expect.poll(() => m.contar(/^PATCH /)).toBe(1);
  await irA(page, 'lugares');
  await expect(page.getByTestId('salvando-fora')).toBeVisible();
  await tocarEmSair(page);
  if (await page.getByTestId('confirmar').isVisible()) await page.getByTestId('confirmar').click();
  await naEntrada(page);
  await expect(page.getByTestId('salvando-fora')).toHaveCount(0);
  await entrarLimpo(page, envios, 'Bia', () => Promise.resolve(soltar()));
});
