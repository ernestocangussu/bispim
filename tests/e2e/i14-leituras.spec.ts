import type { Page } from '@playwright/test';
import { LER, LER_ORDEM } from './f10-apoio';
import { naOrdem } from './f12-apoio';
import { abrirTrechos, diaDe, linhas, PEDIR_TEMPO, simularTempos, trecho } from './f12-trechos-apoio';
import { BAIXAR, LISTA } from './f03-tela-apoio';
import { VIAGENS, viagemGet } from './f14-tela-apoio';
import { vigiarTela, vistos } from './f14-correcoes-apoio';
import { abrirDetalhe, comAnexos, detalhe, paginaDesenhada, pdf, PNG, visor } from './f16-anexos-apoio';
import { AGORA, irEVoltar } from './f16-apoio';
import { abrirReserva, voltarALista } from './f16-navegar';
import { expect, test } from './helpers';
import { cenaI14, PRAZO_DO_TRECHO_MS, rede, SEM_PROGRESSO_MS, vencer } from './i14-apoio';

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
      // A lista do /admin guarda o "Sem conexão" ao lado da lista boa, como antes da I14.
      if (caminho !== '/admin') await expect(page.getByTestId('erro')).toHaveCount(0);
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

  for (const [parte, padrao] of [
    ['o leitor', '**/pdf.min.mjs*'],
    ['o worker do leitor', '**/pdf.worker.min.mjs*'],
  ] as const)
    test(`L12: iPhone: o PDF chegou, e ${parte} de PDF fica preso: também não trava os outros anexos`, async ({
      page,
    }) => {
      const { botao } = await abrir(page);
      const parado = await botao('um.pdf').innerText();
      let pedidos = 0;
      await page.route(padrao, () => void pedidos++);
      await botao('um.pdf').click();
      await expect.poll(() => pedidos).toBe(1);
      // Folga para o prazo do arquivo e o do leitor, um depois do outro.
      await page.clock.fastForward(2 * SEM_PROGRESSO_MS + 500);
      await expect(botao('um.pdf'), 'o botão volta').toHaveText(parado);
      await botao('mapa.png').click();
      await expect(visor(page).locator('img')).toBeVisible();
    });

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
