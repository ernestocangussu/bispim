import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { LER, LER_ORDEM } from './f10-apoio';
import { naOrdem } from './f12-apoio';
import { abrirTrechos, diaDe, linhas, PEDIR_TEMPO, simularTempos, trecho } from './f12-trechos-apoio';
import { BAIXAR, LISTA } from './f03-tela-apoio';
import { type Mundo, SEM_REDE, VIAGENS, viagemGet } from './f14-tela-apoio';
import { vigiarTela, vistos } from './f14-correcoes-apoio';
import { abrirDetalhe, comAnexos, detalhe, paginaDesenhada, pareceCom, pdf, PNG, visor } from './f16-anexos-apoio';
import { AGORA, irEVoltar } from './f16-apoio';
import { abrirBarra, abrirConta, abrirReserva, fecharCamada, voltarALista } from './f16-navegar';
import { expect, test } from './helpers';
import {
  baixandoNoComputador,
  cenaI14,
  pdfComJbig2,
  PRAZO_DO_TRECHO_MS,
  prenderArquivo,
  rede,
  SEM_PROGRESSO_MS,
  tocarEReceberLeitor,
  vencer,
} from './i14-apoio';

// I14, PR 1, com a rede travada depois de entrar: as telas da viagem (L3, L4), os anexos (L12, L14) e o Roteiro (L15, L16).
// API simulada e relógio adiantado, sem espera real. Os prazos, o corpo que trava no meio e o anexo lento (L13):
// tests/unit/i14-leituras.test.ts. A conta: i14-conta.spec.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });

const CONVITES = /^GET \/api\/viagens\/[^/]+\/convites$/;
const HOJE = '2027-06-15';
const DESATUALIZADA = 'A tela pode estar desatualizada.';

// ---------------------------------------------------------------------------------------------------------------------
test.describe('L3: leitura presa ao abrir', () => {
  const PELO_TEXTO = 'Tentar de novo';
  /** [tela, endereço, leitura presa, botão que já existe, o que aparece quando a rede volta] */
  const TELAS: [string, string, RegExp, string, string][] = [
    ['lista de viagens', '/', VIAGENS, PELO_TEXTO, 'titulo-viagem'],
    ['viagem', '/viagens/v1', viagemGet('v1'), PELO_TEXTO, 'titulo-viagem'],
    ['Reservas', '/viagens/v1/reservas', LISTA, 'carregar-reservas', 'reserva-museu'],
    ['reservas no Roteiro', '/viagens/v1', LISTA, 'carregar-reservas', 'reserva-museu'],
    ['Lugares', '/viagens/v1/lugares', LER, 'carregar-lugares', `lugar-cafe-${HOJE}`],
    ['lugares no Roteiro', '/viagens/v1', LER, 'carregar-lugares', `lugar-cafe-${HOJE}`],
    ['convites', '/viagens/v1/grupo', CONVITES, PELO_TEXTO, 'lista-membros'],
    ['/admin, lista de viagens', '/admin', VIAGENS, PELO_TEXTO, 'viagem-v1'],
    ['/admin, viagem', '/admin/viagens/v1/reservas', viagemGet('v1'), PELO_TEXTO, 'titulo-viagem'],
    ['/admin, Reservas', '/admin/viagens/v1/reservas', LISTA, 'carregar-reservas', 'reserva-museu'],
    ['/admin, Lugares', '/admin/viagens/v1/lugares', LER, 'carregar-lugares', 'lugar-farol-para-visitar'],
    ['/admin, Roteiro', '/admin/viagens/v1/roteiro', LER_ORDEM, 'carregar-roteiro', `lugar-cafe-${HOJE}`],
    ['/admin, convites', '/admin/viagens/v1/grupo', CONVITES, PELO_TEXTO, 'lista-membros'],
  ];
  for (const [nome, caminho, casa, botao, chega] of TELAS)
    test(`L3: ${nome}: depois do prazo, o botão de repetir; com a rede de volta, ele traz a tela`, async ({
      page,
    }, info) => {
      const doComputador = caminho.startsWith('/admin');
      test.skip(doComputador !== (info.project.name === 'desktop'), 'cada tela no aparelho dela');
      await cenaI14(page);
      const r = await rede(page, casa);
      await page.goto(caminho);
      const repetir = (
        botao === PELO_TEXTO ? page.getByRole('button', { name: PELO_TEXTO }) : page.getByTestId(botao)
      ).filter({ visible: true });
      const conteudo = page.getByTestId(chega).filter({ visible: true }).first();
      await expect.poll(() => r.pedidos).toBe(1);
      await page.clock.fastForward(14_000);
      await expect(repetir, 'antes do prazo').toHaveCount(0);
      await page.clock.fastForward(1_200);
      await expect(repetir).toHaveCount(1);
      await expect(page.getByText(/^Carregando.*…$/).filter({ visible: true })).toHaveCount(0);
      r.modo = 'boa';
      await repetir.click();
      await expect(conteudo).toBeVisible();
      await expect(repetir).toHaveCount(0);
      await expect(page.getByTestId('erro')).toHaveCount(0);
    });

  test('K7: /admin: "Sem conexão" some quando a lista de viagens carrega; o erro da viagem que não abriu fica', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'a tela do computador');
    await cenaI14(page);
    const lista = await rede(page, VIAGENS, 'sem rede');
    const viagem = await rede(page, viagemGet('v1'), 'sem rede');
    const repetir = page.getByRole('button', { name: 'Tentar de novo' }).filter({ visible: true });
    await page.goto('/admin');
    await expect(page.getByTestId('erro')).toHaveText('Sem conexão');
    lista.modo = 'boa';
    await repetir.click();
    await expect(page.getByTestId('viagem-v1')).toBeVisible();
    await expect(page.getByTestId('erro')).toHaveCount(0);

    lista.modo = 'sem rede';
    await page.goto('/admin/viagens/v1/reservas');
    await expect(repetir, 'a lista e a viagem falharam').toHaveCount(2);
    lista.modo = 'boa';
    await repetir.first().click();
    await expect(page.getByTestId('viagem-v1')).toBeVisible();
    await page.waitForTimeout(300); // tempo de o erro sumir, se fosse sumir
    await expect(page.getByTestId('erro'), 'este é o da viagem').toHaveText('Sem conexão');
    viagem.modo = 'boa';
    await repetir.click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });

  test('Bordas: o prazo vence com o app em segundo plano: ao voltar, há botão de repetir, e ele funciona', async ({
    page,
  }) => {
    await cenaI14(page);
    const r = await rede(page, LISTA);
    await page.goto('/viagens/v1/reservas');
    await expect.poll(() => r.pedidos).toBe(1);
    await irEVoltar(page, () => page.clock.fastForward(16_000));
    const repetir = page.getByTestId('carregar-reservas').filter({ visible: true });
    await expect(repetir).toBeVisible();
    r.modo = 'boa';
    await repetir.click();
    await expect(page.getByTestId('reserva-museu').filter({ visible: true })).toBeVisible();
  });

  test('Bordas: sair da viagem antes do prazo: nenhum erro aparece depois na lista', async ({ page }) => {
    await cenaI14(page);
    const r = await rede(page, /\/(reservas|lugares|ordem)$/);
    await page.goto('/viagens/v1');
    await expect.poll(() => r.pedidos).toBeGreaterThanOrEqual(2);
    await voltarALista(page);
    await vigiarTela(page);
    await page.clock.fastForward(16_000);
    await page.waitForTimeout(400);
    expect((await vistos(page)).mensagens).toEqual([]);
    await expect(page.getByTestId('viagem-v1')).toBeVisible();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('L4: releitura presa, com dados na tela', () => {
  for (const [nome, casa] of [
    ['a viagem', viagemGet('v1')],
    ['as reservas', LISTA],
    ['os lugares', LER],
  ] as const)
    test(`L4: ${nome}: os dados ficam, com o aviso de tela desatualizada; a releitura boa tira o aviso`, async ({
      page,
    }, info) => {
      await cenaI14(page);
      const [caminho, id] =
        info.project.name !== 'desktop'
          ? ['/viagens/v1', 'reserva-museu']
          : casa === LER
            ? ['/admin/viagens/v1/lugares', 'lugar-farol-para-visitar']
            : ['/admin/viagens/v1/reservas', 'reserva-museu'];
      await page.goto(caminho);
      const dado = page.getByTestId(id).filter({ visible: true });
      await expect(dado).toBeVisible();
      const r = await rede(page, casa);
      const aviso = page.getByText(DESATUALIZADA).filter({ visible: true });
      await page.getByTestId('atualizar').click();
      await expect.poll(() => r.pedidos).toBe(1);
      await expect(dado, 'durante a espera').toBeVisible();
      await vencer(page, r);
      await expect(aviso.first()).toBeVisible();
      await expect(dado).toBeVisible();
      await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
      r.modo = 'boa';
      const atualizar = page
        .getByTestId('atualizar-viagem')
        .or(page.getByTestId('atualizar'))
        .filter({ visible: true });
      await atualizar.first().click();
      await expect(aviso).toHaveCount(0);
      await expect(dado).toBeVisible();
    });

  test('L4: a lista de viagens, relida ao voltar ao app: a lista fica, com o aviso', async ({ page }) => {
    await cenaI14(page);
    await page.goto('/viagens/v1');
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await voltarALista(page);
    const r = await rede(page, VIAGENS);
    await irEVoltar(page, () => page.clock.fastForward(61_000));
    await vencer(page, r);
    await expect(page.getByTestId('lista-desatualizada')).toBeVisible();
    await expect(page.getByTestId('viagem-v1')).toBeVisible();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('L12 e L14: anexos', () => {
  const abrir = async (page: Page) => {
    await page.clock.install({ time: AGORA });
    return comAnexos(page, { 'um.pdf': pdf(), 'mapa.png': PNG });
  };

  test('L12: iPhone: sem nenhum byte por 20 s: "Sem conexão", o botão volta a "Abrir", e os outros anexos abrem', async ({
    page,
  }) => {
    const { botao } = await abrir(page);
    const parado = await botao('um.pdf').innerText();
    const r = await rede(page, BAIXAR);
    await botao('um.pdf').click();
    await expect.poll(() => r.pedidos).toBe(1);
    await page.clock.fastForward(19_000);
    await expect(botao('um.pdf')).not.toHaveText(parado);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    await page.clock.fastForward(1_200);
    await expect(detalhe(page).getByTestId('erro')).toHaveText('Sem conexão');
    await expect(botao('um.pdf')).toHaveText(parado);
    r.modo = 'boa';
    await botao('mapa.png').click();
    await expect(visor(page).locator('img')).toBeVisible();
    await page.getByTestId('fechar-visor').click();
    await expect(visor(page)).toHaveCount(0);
    await botao('um.pdf').click();
    await paginaDesenhada(page, 1);
  });

  for (const [nome, padrao, umPedido] of [
    ['o leitor', '**/pdf.min.mjs*', true],
    ['o worker do leitor', '**/pdf.worker.min.mjs*', true],
    ['a fonte', '**/standard_fonts/**', false],
  ] as const)
    test(`L12: iPhone: ${nome} de PDF sem nenhum byte por 20 s: "Sem conexão", o botão volta a "Abrir", e os outros anexos abrem, ainda sem ${nome}; com a rede boa, a nova tentativa abre o PDF, e os outros também`, async ({
      page,
    }) => {
      const { botao } = await abrir(page);
      const parado = await botao('um.pdf').innerText();
      const parte = await prenderArquivo(page, padrao);
      if (nome === 'o leitor') await botao('um.pdf').click();
      else await tocarEReceberLeitor(page, botao('um.pdf'));
      if (umPedido) await expect.poll(() => parte.pedidos, 'o arquivo foi pedido, uma vez').toBe(1);
      else await expect.poll(() => parte.pedidos, 'o arquivo foi pedido').toBeGreaterThan(0);
      await page.clock.fastForward(19_000);
      await page.waitForTimeout(200);
      await expect(botao('um.pdf'), 'aos 19 s, ainda espera').not.toHaveText(parado);
      await expect(page.getByTestId('erro')).toHaveCount(0);
      await page.clock.fastForward(1_200);
      await expect(detalhe(page).getByTestId('erro')).toHaveText('Sem conexão');
      await expect(botao('um.pdf')).toHaveText(parado);
      await expect(visor(page)).toHaveCount(0);
      // Depois de mais um prazo inteiro, com o arquivo ainda preso: o botão continua livre, e o outro anexo abre.
      await page.clock.fastForward(SEM_PROGRESSO_MS + 500);
      await expect(botao('um.pdf')).toHaveText(parado);
      await botao('mapa.png').click();
      await expect(visor(page).locator('img')).toBeVisible();
      await page.getByTestId('fechar-visor').click();
      await expect(visor(page)).toHaveCount(0);
      parte.presa = false;
      await botao('um.pdf').click();
      await paginaDesenhada(page, 1);
      await page.getByTestId('fechar-visor').click();
      await expect(visor(page)).toHaveCount(0);
      await expect(page.getByTestId('erro')).toHaveCount(0);
      await botao('mapa.png').click();
      await expect(visor(page).locator('img')).toBeVisible();
    });

  // Sem abrir outro anexo nem deixar passar mais tempo entre o erro e a nova tentativa. O pedido já preso nunca volta.
  for (const [nome, padrao] of [
    ['o leitor', '**/pdf.min.mjs*'],
    ['o worker do leitor', '**/pdf.worker.min.mjs*'],
  ] as const)
    for (const volta of [true, false])
      test(`L12: iPhone: ${nome} de PDF preso, e a nova tentativa logo depois do "Sem conexão": ${volta ? 'com a rede boa, o PDF abre' : 'ainda preso, "Sem conexão" de novo; depois, com a rede boa, o PDF abre'}`, async ({
        page,
      }) => {
        const { botao } = await abrir(page);
        const parado = await botao('um.pdf').innerText();
        const parte = await prenderArquivo(page, padrao);
        const semConexao = async () => {
          await page.clock.fastForward(SEM_PROGRESSO_MS + 200);
          await expect(detalhe(page).getByTestId('erro')).toHaveText('Sem conexão');
          await expect(botao('um.pdf')).toHaveText(parado);
        };
        if (nome === 'o leitor') await botao('um.pdf').click();
        else await tocarEReceberLeitor(page, botao('um.pdf'));
        await expect.poll(() => parte.pedidos, 'o arquivo foi pedido').toBe(1);
        await semConexao();
        if (!volta) {
          await botao('um.pdf').click();
          await expect(botao('um.pdf'), 'tentando de novo').not.toHaveText(parado);
          await expect.poll(() => parte.pedidos, 'a nova tentativa pediu o arquivo').toBeGreaterThan(1);
          await semConexao();
        }
        parte.presa = false;
        await botao('um.pdf').click();
        await paginaDesenhada(page, 1);
        await expect(page.getByTestId('erro')).toHaveCount(0);
      });

  // P567: a imagem do pé da página só aparece com o decodificador, um arquivo que o leitor pede à parte.
  for (const [formato, arquivo, decodificador, cor] of [
    ['JPEG 2000', () => pdf({ jp2: true }), '**/wasm/openjpeg*', [220, 30, 30]],
    ['JBIG2', pdfComJbig2, '**/wasm/jbig2*', [0, 0, 0]],
  ] as const) {
    const abrirCom = async (page: Page) => {
      await page.clock.install({ time: AGORA });
      return comAnexos(page, { 'imagem.pdf': arquivo(), 'mapa.png': PNG });
    };

    test(`L12: controle: com a rede boa, o PDF com ${formato} pede o decodificador e mostra a imagem`, async ({
      page,
    }) => {
      const { botao } = await abrirCom(page);
      const d = await prenderArquivo(page, decodificador);
      d.presa = false;
      await botao('imagem.pdf').click();
      pareceCom((await paginaDesenhada(page, 1)).pe, cor, `imagem ${formato}`);
      expect(d.pedidos, 'o decodificador foi pedido').toBeGreaterThan(0);
    });

    test(`L12: iPhone: PDF com ${formato} e o decodificador sem nenhum byte por 20 s: "Sem conexão", o botão volta a "Abrir", e os outros anexos abrem; com a rede boa, o PDF abre`, async ({
      page,
    }) => {
      const { botao } = await abrirCom(page);
      const parado = await botao('imagem.pdf').innerText();
      const d = await prenderArquivo(page, decodificador);
      await tocarEReceberLeitor(page, botao('imagem.pdf'));
      await expect.poll(() => d.pedidos, 'o decodificador foi pedido').toBeGreaterThan(0);
      await page.clock.fastForward(SEM_PROGRESSO_MS + 200);
      await expect(detalhe(page).getByTestId('erro')).toHaveText('Sem conexão');
      await expect(botao('imagem.pdf')).toHaveText(parado);
      await botao('mapa.png').click();
      await expect(visor(page).locator('img')).toBeVisible();
      await page.getByTestId('fechar-visor').click();
      await expect(visor(page)).toHaveCount(0);
      d.presa = false;
      await botao('imagem.pdf').click();
      pareceCom((await paginaDesenhada(page, 1)).pe, cor, `imagem ${formato}`);
    });
  }

  test('L12: computador: sem nenhum byte por 20 s: "Sem conexão", o botão volta a baixar, e o outro anexo baixa', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'a tela do computador');
    const { ids } = await abrir(page);
    await page.goto('/admin/viagens/praia/reservas');
    await abrirReserva(page, 'voo');
    const baixar = (nome: string) => page.getByTestId(`baixar-${ids[nome]}`);
    const parado = await baixar('um.pdf').innerText();
    const r = await rede(page, BAIXAR);
    await baixar('um.pdf').click();
    await vencer(page, r, SEM_PROGRESSO_MS);
    await expect(page.getByTestId('erro')).toHaveText('Sem conexão');
    await expect(baixar('um.pdf')).toHaveText(parado);
    await expect(baixar('um.pdf')).toBeEnabled();
    r.modo = 'boa';
    for (const nome of ['mapa.png', 'um.pdf']) {
      const [d] = await Promise.all([page.waitForEvent('download'), baixar(nome).click()]);
      expect(d.suggestedFilename()).toBe(nome);
    }
  });

  test('L14: fechar o detalhe durante o download interrompe o pedido, sem erro, nem depois do prazo; e abre de novo', async ({
    page,
  }) => {
    const { botao } = await abrir(page);
    const r = await rede(page, BAIXAR);
    await botao('mapa.png').click();
    await expect.poll(() => r.pedidos).toBe(1);
    await vigiarTela(page);
    const interrompido = page.waitForEvent('requestfailed', (p) => BAIXAR.test(`GET ${new URL(p.url()).pathname}`));
    await page.getByTestId('fechar-detalhe').click();
    await interrompido;
    await expect(detalhe(page)).toHaveCount(0);
    await page.clock.fastForward(SEM_PROGRESSO_MS + 1_000);
    await page.waitForTimeout(400);
    expect((await vistos(page)).mensagens).toEqual([]);
    await expect(visor(page)).toHaveCount(0);
    r.modo = 'boa';
    await abrirDetalhe(page);
    await botao('mapa.png').click();
    await expect(visor(page).locator('img')).toBeVisible();
  });

  for (const [acao, agir] of [
    [
      'fechar o detalhe',
      async (page: Page) => {
        await page.getByTestId('fechar-detalhe').click();
        await expect(page.getByTestId('fechar-detalhe')).toHaveCount(0);
      },
    ],
    ['trocar de reserva', async (page: Page) => void (await abrirReserva(page, 'hotel'))],
    [
      'mudar de seção',
      async (page: Page) => {
        await abrirBarra(page);
        await page.getByTestId('aba-lugares').click();
        await expect(page).toHaveURL(/\/lugares$/);
        await expect(page.getByTestId('painel-reserva')).toHaveCount(0);
      },
    ],
  ] as const)
    test(`L14: computador: ${acao} durante o download não cancela o pedido, e o arquivo é entregue inteiro`, async ({
      page,
    }, info) => {
      test.skip(info.project.name !== 'desktop', 'a tela do computador');
      const { cancelados, salvos, entregar } = await baixandoNoComputador(page);
      await agir(page);
      await page.waitForTimeout(300);
      expect(cancelados, 'o pedido continua').toEqual([]);
      const [d] = await Promise.all([page.waitForEvent('download'), entregar()]);
      expect(d.suggestedFilename()).toBe('um.pdf');
      expect((await readFile(await d.path())).equals(pdf()), 'o arquivo inteiro').toBe(true);
      await page.waitForTimeout(300);
      expect(salvos, 'uma vez só').toEqual(['um.pdf']);
      expect((await vistos(page)).mensagens).toEqual([]);
    });

  for (const [depois, terminar] of [
    ['o arquivo chega depois', (_: Page, entregar: () => Promise<void>) => entregar()],
    ['a rede continua presa até o prazo', (page: Page) => page.clock.fastForward(SEM_PROGRESSO_MS + 1_000)],
  ] as const)
    test(`L14: computador: sair da conta durante o download cancela o pedido (${depois}): nenhum arquivo salvo, nenhum erro na tela de entrar`, async ({
      page,
    }, info) => {
      test.skip(info.project.name !== 'desktop', 'a tela do computador');
      const { cancelados, salvos, entregar } = await baixandoNoComputador(page);
      await abrirConta(page);
      await page.getByTestId('sair').click();
      await expect(page.getByTestId('status')).toHaveText('Sem sessão');
      await page.waitForTimeout(300);
      // `soft`: cada parte da regra aparece no relatório, mesmo que a anterior falhe.
      expect.soft(cancelados, 'o pedido foi cancelado ao sair').toHaveLength(1);
      await terminar(page, entregar);
      await page.waitForTimeout(600);
      expect.soft(salvos, 'arquivos salvos depois de sair').toEqual([]);
      expect.soft((await vistos(page)).mensagens, 'mensagens depois de sair').toEqual([]);
      await expect(page.getByTestId('entrar')).toBeVisible();
      await expect(page.getByTestId('erro')).toHaveCount(0);
    });

  // P574: o app descobre que a sessão acabou, ou que a conta é outra. Para ele, a sessão expirada e a encerrada em outra aba
  // são o mesmo caso: a leitura seguinte volta 401. `daSessao`: as mensagens que não são do download.
  const ACABOU = 'erro: Sua sessão acabou. Entre de novo.';
  const MUDOU =
    'erro: A conta conectada neste navegador mudou em outra aba. Nada foi feito: confira antes de continuar.';
  for (const { caso, terminar, status, daSessao } of [
    {
      caso: 'a sessão expira ou é encerrada em outra aba (a leitura volta 401)',
      terminar: (_: Page, m: Mundo) => m.entrarComo(null),
      status: 'Sem sessão',
      daSessao: [ACABOU],
    },
    {
      // Sem a releitura, que já leva à entrada: i14-sessao.spec.ts (K6).
      caso: 'Sair com a resposta perdida e a releitura da sessão também, e a sessão encerrada no servidor',
      terminar: async (page: Page, m: Mundo) => {
        m.perder(/^POST \/api\/auth\/sign-out$/);
        m.regra(/^GET \/api\/me$/, SEM_REDE);
        await abrirConta(page);
        await page.getByTestId('sair').click();
        // O app só diz que falhou: ele descobre na leitura seguinte.
        await expect(page.getByTestId('erro')).toHaveText('Sem conexão');
        await fecharCamada(page);
      },
      status: 'Sem sessão',
      daSessao: ['erro: Sem conexão', ACABOU],
    },
    {
      caso: 'a conta aberta passa a ser outra (entrou em outra aba)',
      terminar: (_: Page, m: Mundo) => m.entrarComo(m.pessoas.get('bia')!),
      status: 'Conectado como Bia',
      daSessao: [MUDOU],
    },
  ])
    test(`L14: computador: ${caso} durante o download: o pedido é cancelado, nenhum arquivo é salvo, nenhum erro do download aparece`, async ({
      page,
    }, info) => {
      test.skip(info.project.name !== 'desktop', 'a tela do computador');
      const { m, cancelados, salvos, entregar } = await baixandoNoComputador(page);
      await terminar(page, m);
      expect(m.eu?.nome ?? null, 'a sessão no servidor').toBe(status === 'Sem sessão' ? null : 'Bia');
      await page.getByTestId('atualizar').click();
      await expect(page.getByTestId('status'), 'o app descobriu').toHaveText(status);
      if (status === 'Sem sessão') await expect(page.getByTestId('entrar')).toBeVisible();
      await page.waitForTimeout(300);
      // `soft`: cada parte da regra aparece no relatório, mesmo que a anterior falhe.
      expect.soft(cancelados, 'o pedido foi cancelado').toHaveLength(1);
      expect.soft((await vistos(page)).mensagens, 'mensagens até a descoberta').toEqual(daSessao);
      // Recomeça a anotação: o "Sem conexão" da saída perdida esconderia um igual, do download.
      await vigiarTela(page);
      await entregar();
      await page.waitForTimeout(600);
      expect.soft(salvos, 'arquivos salvos depois').toEqual([]);
      await page.clock.fastForward(SEM_PROGRESSO_MS + 1_000);
      await page.waitForTimeout(300);
      const doDownload = (await vistos(page)).mensagens.filter((t) => t !== daSessao.at(-1));
      expect(doDownload, 'mensagens depois da descoberta').toEqual([]);
    });

  /** O download preso continua: solto, entrega o arquivo inteiro, uma vez só, sem erro na tela. */
  const continua = async (
    page: Page,
    { cancelados, salvos, entregar }: Awaited<ReturnType<typeof baixandoNoComputador>>,
  ) => {
    await page.waitForTimeout(300);
    expect(cancelados, 'o pedido continua').toEqual([]);
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
    const [d] = await Promise.all([page.waitForEvent('download'), entregar()]);
    expect(d.suggestedFilename()).toBe('um.pdf');
    expect((await readFile(await d.path())).equals(pdf()), 'o arquivo inteiro').toBe(true);
    await page.waitForTimeout(300);
    expect(salvos, 'uma vez só').toEqual(['um.pdf']);
    expect((await vistos(page)).mensagens.filter((t) => t.startsWith('erro'))).toEqual([]);
  };

  for (const [falha, modo] of [
    ['erro 500', { status: 500, json: { erro: 'interno' } }],
    ['sem rede', 'sem rede'],
    ['prazo vencido', 'presa'],
  ] as const)
    test(`L14: computador: uma leitura que só falha (${falha}) durante o download não o cancela, e o arquivo é entregue inteiro`, async ({
      page,
    }, info) => {
      test.skip(info.project.name !== 'desktop', 'a tela do computador');
      const b = await baixandoNoComputador(page);
      // Todas as leituras, menos o anexo.
      const leituras = await rede(page, /^GET \/api\/(?!.*\/anexos\/)/, modo);
      await page.getByTestId('atualizar').click();
      if (modo === 'presa') await vencer(page, leituras);
      await expect(page.getByTestId('tela-desatualizada'), 'o app soube da falha').toBeVisible();
      await continua(page, b);
    });

  test('L14: computador: a releitura da própria sessão falha (erro 500, ao gerar o código) durante o download: não o cancela, e o arquivo é entregue inteiro', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'a tela do computador');
    const b = await baixandoNoComputador(page);
    const sessao = await rede(page, /^GET \/api\/me$/, { status: 500, json: { erro: 'interno' } });
    await abrirConta(page);
    await page.getByTestId('gerar-codigo').click();
    await expect(page.getByTestId('codigo')).toBeVisible();
    await expect.poll(() => sessao.pedidos, 'a sessão foi relida').toBeGreaterThan(0);
    await continua(page, b);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Roteiro do iPhone', () => {
  const aCaminho = (page: Page) => page.getByTestId('lugares-a-caminho');

  test('L15: só a ordem presa: as reservas aparecem, com "Carregando lugares…"; vencido o prazo, os lugares vão para o fim do dia', async ({
    page,
  }) => {
    // Gravada, a ordem poria o lugar no começo: no fim do dia, é porque ela falhou.
    await cenaI14(page, (m) => {
      m.ordens.v1 = { [HOJE]: { itens: ['cafe', 'museu', 'teatro'], rev: 1 } };
    });
    const r = await rede(page, LER_ORDEM);
    await page.goto('/viagens/v1');
    await naOrdem(page, HOJE, 'museu teatro');
    await expect(aCaminho(page)).toHaveCount(1);
    await expect(aCaminho(page)).toHaveText('Carregando lugares…');
    await page.clock.fastForward(14_000);
    await page.waitForTimeout(200);
    await naOrdem(page, HOJE, 'museu teatro');
    await page.clock.fastForward(1_200);
    await naOrdem(page, HOJE, 'museu teatro cafe');
    await expect(aCaminho(page)).toHaveCount(0);
    await expect(page.locator('[data-testid="erro"], [data-testid^="carregar-"]')).toHaveCount(0);
    // A próxima leitura boa traz a ordem gravada.
    r.modo = 'boa';
    await page.getByTestId('atualizar').click();
    await naOrdem(page, HOJE, 'cafe museu teatro');
  });

  test('L15: com tudo lido, "Carregando lugares…" não aparece', async ({ page }) => {
    await cenaI14(page);
    await page.goto('/viagens/v1');
    await naOrdem(page, HOJE, 'museu teatro cafe');
    await expect(aCaminho(page)).toHaveCount(0);
  });

  test('L16: um trecho preso: aos 20 s o pedido termina, não sai outro nesta abertura e fica a distância, sem mensagem; reabrir o Roteiro pede de novo', async ({
    page,
  }) => {
    const dia = diaDe('iPhone', 0);
    let soltarRede!: () => void;
    const falhas: string[] = [];
    page.on('requestfailed', (p) => {
      const chave = `${p.method()} ${new URL(p.url()).pathname}`;
      if (PEDIR_TEMPO.test(chave)) falhas.push(chave);
    });
    const m = await abrirTrechos(page, 'iPhone', (c) => {
      for (const [i, id] of ['a', 'b', 'c'].entries())
        c.exato(id, `Lugar ${id.toUpperCase()}`, Number((12.3 + i * 0.06).toFixed(2)), [0]);
      c.ordem(0, 'a b c');
      simularTempos(c.m, () => 30);
      soltarRede = c.m.segurar(PEDIR_TEMPO);
    });
    await expect.poll(() => m.contarEnviados(PEDIR_TEMPO)).toBe(1);
    const textos = async () => (await linhas(page, dia)).map((l) => l[1]);
    const km = ['cerca de 8 km', 'cerca de 8 km'];
    await page.clock.fastForward(PRAZO_DO_TRECHO_MS - 1_000);
    await page.waitForTimeout(200);
    expect(falhas, 'aos 19 s, ainda espera').toHaveLength(0);
    await page.clock.fastForward(1_200);
    await expect.poll(() => falhas.length, 'o pedido terminou').toBe(1);
    expect(await textos()).toEqual(km);
    await page.clock.fastForward(30_000);
    expect(await m.contarEnviadosDepois(PEDIR_TEMPO), 'não sai outro').toBe(1);
    expect(await textos()).toEqual(km);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    await expect(page.getByText(/Sem conexão|desatualizada/).filter({ visible: true })).toHaveCount(0);

    soltarRede();
    await page.getByTestId('aba-reservas').click();
    await expect(page).toHaveURL(/\/reservas$/);
    await page.getByTestId('aba-roteiro').click();
    await expect(trecho(page, dia, 0)).toBeVisible();
    await expect.poll(textos).toEqual(['cerca de 30 min de transporte', 'cerca de 30 min de transporte']);
  });
});
