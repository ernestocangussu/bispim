import type { Page } from '@playwright/test';
import { sha256 } from './f03-tela-apoio';
import { abreHeic, comAnexos, detalhe, HEIC, JPG, paginaDesenhada, pdf, visor, visorAberto } from './f16-anexos-apoio';
import { descoberto } from './f16-apoio';
import { contarPedidosApi, esperarParada } from './f16-navegar';
import {
  abrirApp,
  comCasa,
  comInternet,
  errosDoApp,
  guardarTudo,
  PRONTO,
  semInternet,
  verGuardados,
  VIAGENS,
} from './f20-apoio';
import {
  botaoCompartilhar,
  chamadas,
  erroAoCompartilhar,
  menus,
  rejeitarPendente,
  responder,
  simularMenu,
  type Aceita,
} from './f20-compartilhar-apoio';
import { semFundo } from './f20-fundo';
import { expect, test } from './helpers';

// F20, PR 3b: "Salvar ou compartilhar" no anexo aberto (C22 e C32). O menu do aparelho é simulado: que ele abre de verdade, e que
// o arquivo salvo abre fora do app, só a verificação no iPhone prova. Tamanho e lugar do botão: f20-compartilhar-largura.spec.ts.

test.use({ timezoneId: 'America/Sao_Paulo' });

/** O nome tem espaço, acento e parênteses: chega ao menu como está no anexo. */
const PDF = 'Cartão de embarque (ida).pdf';

/** Pedidos da página à rede, sem os endereços que são da própria memória (`blob:`, `data:`). */
function anotarPedidos(page: Page): string[] {
  const pedidos: string[] = [];
  page.on('request', (r) => {
    if (!/^(blob|data):/.test(r.url())) pedidos.push(`${r.method()} ${r.url()}`);
  });
  return pedidos;
}
const fechar = async (page: Page) => {
  await page.getByTestId('fechar-visor').click();
  await expect(visor(page)).toHaveCount(0);
};

/** Com o anexo já aberto: um toque, um menu, com o arquivo certo e sem nenhum pedido. */
async function compartilha(
  page: Page,
  pedidos: string[],
  esperado: { nome: string; tipo: string; bytes: Buffer },
  onde: string,
): Promise<void> {
  const antes = (await chamadas(page)).length;
  const de = pedidos.length;
  await botaoCompartilhar(page).click();
  await menus(page, antes + 1, `${onde}: um menu`);
  await page.waitForTimeout(500); // tempo de um segundo menu, de um pedido ou de um erro
  const feitas = (await chamadas(page)).slice(antes);
  expect(feitas, onde).toEqual([
    {
      campos: ['files'],
      arquivos: [{ nome: esperado.nome, tipo: esperado.tipo, sha: sha256(esperado.bytes) }],
      toqueValia: feitas[0]!.toqueValia === null ? null : true,
    },
  ]);
  expect(pedidos.slice(de), `${onde}: nenhum pedido`).toEqual([]);
  await expect(erroAoCompartilhar(page), onde).toHaveCount(0);
  await expect(visor(page), `${onde}: o anexo continua aberto`).toBeVisible();
}

test.describe('no anexo da reserva', () => {
  test.use({ serviceWorkers: 'block' });
  const ARQUIVOS = { [PDF]: pdf({ paginas: 2 }), 'mapa.jpg': JPG };

  async function montar(page: Page, aceita?: Aceita, arquivos: Record<string, Buffer> = ARQUIVOS) {
    const erros: string[] = [];
    page.on('pageerror', (e) => erros.push(e.message));
    await simularMenu(page.context(), aceita);
    await semFundo(page);
    const api = contarPedidosApi(page);
    const cena = await comAnexos(page, arquivos);
    const abrir = async (nome: string) => {
      await cena.botao(nome).click();
      await visorAberto(page, nome);
      await esperarParada(page);
      await api.esperarSemPedidos(300);
    };
    return { ...cena, erros, abrir };
  }

  for (const internet of [true, false])
    test(`C22: anexo da reserva, ${internet ? 'com' : 'sem'} internet, PDF e foto: um toque abre o menu com o arquivo, o nome e o tipo do anexo, sem pedir nada à rede`, async ({
      page,
      context,
    }) => {
      const { erros, abrir } = await montar(page, 'aceita', { ...ARQUIVOS, 'foto.heic': HEIC });
      // HEIC, a foto do próprio iPhone, entra onde o navegador a abre; onde não abre, a anotação do teste diz.
      const fotos: [string, string, Buffer][] = [['mapa.jpg', 'image/jpeg', JPG]];
      if (await abreHeic(page)) fotos.push(['foto.heic', 'image/heic', HEIC]);
      const pedidos = anotarPedidos(page);
      for (const [nome, tipo, bytes] of [[PDF, 'application/pdf', ARQUIVOS[PDF]!] as const, ...fotos]) {
        await abrir(nome);
        await expect(page.getByRole('button', { name: 'Salvar ou compartilhar', exact: true })).toHaveCount(1);
        if (!internet) await context.setOffline(true);
        await compartilha(page, pedidos, { nome, tipo, bytes }, nome);
        await context.setOffline(false);
        await fechar(page);
      }
      expect(erros).toEqual([]);
    });

  test('C22: cancelar o menu não mostra erro, e o botão continua valendo', async ({ page }) => {
    const { erros, abrir } = await montar(page);
    await abrir('mapa.jpg');
    await responder(page, 'AbortError');
    for (const n of [1, 2]) {
      await botaoCompartilhar(page).click();
      await menus(page, n);
      await page.waitForTimeout(500);
      await expect(erroAoCompartilhar(page)).toHaveCount(0);
      await expect(page.getByTestId('erro')).toHaveCount(0);
      await expect(visor(page)).toBeVisible();
    }
    expect(erros).toEqual([]);
  });

  test('C22: outra falha mostra "Não foi possível compartilhar" por cima do anexo; some no novo toque e ao fechar, e o botão continua valendo', async ({
    page,
  }) => {
    const { erros, abrir } = await montar(page);
    await abrir(PDF);
    await responder(page, 'NotAllowedError');
    await botaoCompartilhar(page).click();
    await expect(erroAoCompartilhar(page)).toHaveCount(1);
    await descoberto(erroAoCompartilhar(page), 'o erro');
    await paginaDesenhada(page, 1);
    await responder(page, 'escolheu');
    await botaoCompartilhar(page).click();
    await menus(page, 2);
    await expect(erroAoCompartilhar(page), 'some no novo toque, com o anexo aberto').toHaveCount(0);
    await fechar(page);
    await expect(erroAoCompartilhar(page)).toHaveCount(0);

    await responder(page, 'NotAllowedError');
    await abrir(PDF);
    await expect(erroAoCompartilhar(page), 'ao reabrir').toHaveCount(0);
    await botaoCompartilhar(page).click();
    await expect(erroAoCompartilhar(page)).toHaveCount(1);
    await fechar(page);
    await expect(erroAoCompartilhar(page), 'sem novo toque, some ao fechar').toHaveCount(0);
    expect(erros).toEqual([]);
  });

  test('C22: com o menu ainda aberto, outro toque não abre um segundo; quando ele fecha, o botão volta a valer', async ({
    page,
  }) => {
    const { erros, abrir } = await montar(page);
    await abrir('mapa.jpg');
    await responder(page, 'pendente');
    // Dois toques na mesma tarefa, antes de a tela se redesenhar, e outro depois.
    await botaoCompartilhar(page).evaluate((b: HTMLElement) => {
      b.click();
      b.click();
    });
    await menus(page, 1);
    await botaoCompartilhar(page).click({ force: true });
    await page.waitForTimeout(500);
    await menus(page, 1, 'com o primeiro aberto');
    await rejeitarPendente(page, 'AbortError');
    await responder(page, 'escolheu');
    await page.waitForTimeout(100);
    await botaoCompartilhar(page).click();
    await menus(page, 2, 'depois de fechar');
    await expect(erroAoCompartilhar(page)).toHaveCount(0);
    expect(erros).toEqual([]);
  });

  test('C22: o menu falha depois de o anexo fechar: nada quebra, e o erro não aparece na tela nem no anexo aberto em seguida', async ({
    page,
  }) => {
    const { erros, abrir } = await montar(page);
    await responder(page, 'pendente');
    for (const reabrir of [false, true]) {
      await abrir('mapa.jpg');
      await botaoCompartilhar(page).click();
      await menus(page, reabrir ? 2 : 1);
      await fechar(page);
      if (reabrir) await abrir(PDF);
      await rejeitarPendente(page, 'NotAllowedError');
      await page.waitForTimeout(500);
      await expect(erroAoCompartilhar(page), reabrir ? 'no outro anexo' : 'na reserva').toHaveCount(0);
      if (!reabrir) await expect(detalhe(page)).toBeVisible();
    }
    // No anexo aberto em seguida, o botão vale.
    await responder(page, 'escolheu');
    await botaoCompartilhar(page).click();
    await menus(page, 3);
    expect((await chamadas(page))[2]!.arquivos[0]!.nome).toBe(PDF);
    expect(erros).toEqual([]);
  });

  for (const aceita of ['sem canShare', 'sem share nem canShare', 'recusa'] as const)
    test(`C32: aparelho ${aceita === 'recusa' ? 'que não aceita o arquivo' : aceita}: sem botão, e o anexo abre, aparece e fecha como antes`, async ({
      page,
    }) => {
      const { erros, abrir, botao } = await montar(page, aceita);
      await abrir(PDF);
      await expect(visor(page)).toContainText(PDF);
      await paginaDesenhada(page, 1);
      await expect(botaoCompartilhar(page)).toHaveCount(0);
      await fechar(page);
      await expect(botao(PDF)).toBeFocused();
      await abrir('mapa.jpg');
      const foto = visor(page).locator('img');
      await expect(foto).toBeVisible();
      expect(await foto.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(64);
      await expect(botaoCompartilhar(page)).toHaveCount(0);
      await fechar(page);
      await menus(page, 0);
      expect(erros).toEqual([]);
    });
});

test.describe('no anexo guardado', () => {
  test.describe.configure({ timeout: 90_000 });
  test.beforeEach(({ browserName: _ }, info) => {
    test.skip(info.project.name === 'desktop', 'só no iPhone');
  });

  for (const internet of [true, false])
    test(`C22: anexo guardado, ${internet ? 'com internet' : 'aberto do zero sem internet'}, PDF e foto: um toque abre o menu com o arquivo, o nome e o tipo do anexo, sem pedir nada à rede`, async ({
      context,
      baseURL,
    }) => {
      await simularMenu(context);
      await comCasa(context, baseURL!, async (x) => {
        await (await guardarTudo(x, true)).close();
        if (internet) {
          // Com a lista de viagens falhando, a tela oferece os guardados.
          await comInternet(x);
          x.c.rede([VIAGENS, 500]);
        } else await semInternet(x);
        const page = await abrirApp(x);
        await expect(page.getByTestId('abrir-guardados').filter({ visible: true }).first()).toBeVisible(PRONTO);
        const api = contarPedidosApi(page);
        const pedidos = anotarPedidos(page);
        await verGuardados(page);
        for (const [id, nome, tipo, bytes] of [
          [x.ids.bilhete, 'bilhete.pdf', 'application/pdf', x.bytes.bilhete],
          [x.ids.mapa, 'mapa.jpg', 'image/jpeg', x.bytes.mapa],
        ] as const) {
          await page.getByTestId(`guardado-anexo-${id}`).click();
          await visorAberto(page, nome);
          await esperarParada(page);
          await api.esperarSemPedidos(300);
          await compartilha(page, pedidos, { nome, tipo, bytes }, nome);
          await fechar(page);
        }
        expect(errosDoApp(x)).toEqual([]);
      });
    });
});
