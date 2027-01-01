import type { Page } from '@playwright/test';
import { paginaDesenhada, pareceCom } from './f16-anexos-apoio';
import {
  abrirApp,
  ANEXO,
  API,
  banco,
  comCasa,
  comInternet,
  conteudo,
  errosDoApp,
  guardados,
  guardarTudo,
  PAGINA,
  passou,
  RESERVAS,
  semInternet,
  verGuardados,
  VIAGEM,
  VIAGENS,
  type Montagem,
  type Rede,
} from './f20-apoio';
import { expect, test } from './helpers';

// F20, PR 2: consultar o que está guardado (C7, C8 e C13, P674). O app e o service worker de verdade, com a API simulada e a
// rede cortada, presa ou com erro num servidor do próprio teste (f20-apoio.ts).

test.describe.configure({ timeout: 90_000 });
test.beforeEach(({ browserName: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'só no iPhone');
});

/** Marca, pelo relógio da página, quando o botão aparece: o zero é o começo da navegação. */
const marcarBotao = (x: Montagem) =>
  x.ctx.addInitScript(() => {
    const w = window as unknown as { __botao?: number };
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="abrir-guardados"]')) w.__botao ??= performance.now();
    }).observe(document, { subtree: true, childList: true });
  });
/** O botão aparece em até 5 s, contados do começo da navegação. */
async function botaoEm5s(page: Page, onde: string): Promise<void> {
  const botao = page.getByTestId('abrir-guardados').filter({ visible: true }).first();
  await expect(botao, onde).toBeVisible({ timeout: 15_000 });
  const ms = await page.evaluate(() => (window as unknown as { __botao: number }).__botao);
  test.info().annotations.push({ type: 'botão', description: `${onde}: ${Math.round(ms)} ms` });
  expect(ms, `${onde}: até o botão`).toBeLessThanOrEqual(5000);
}
const fecharVisor = async (page: Page) => {
  await page.getByTestId('fechar-visor').click();
  await expect(page.getByTestId('visor-anexo')).toHaveCount(0);
};
/** Abre o PDF (com imagem JPEG 2000, que pede o leitor guardado inteiro) e a foto. */
async function abrePdfEFoto(page: Page, x: Montagem): Promise<void> {
  await page.getByTestId(`guardado-anexo-${x.ids.bilhete}`).click();
  pareceCom((await paginaDesenhada(page, 1)).pe, [220, 30, 30], 'imagem JPEG 2000');
  await fecharVisor(page);
  await page.getByTestId(`guardado-anexo-${x.ids.mapa}`).click();
  const foto = page.getByTestId('visor-anexo').locator('img');
  await expect(foto).toBeVisible();
  expect(await foto.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(64);
  await fecharVisor(page);
}

test.describe('com o iPhone noutro fuso', () => {
  test.use({ timezoneId: 'Asia/Tokyo' });

  test('C7: abrir do zero sem internet: em até 5 s há o botão; as reservas vêm por viagem e data, com localizador, local e horário no fuso do lugar; PDF e foto abrem', async ({
    context,
    baseURL,
  }) => {
    await comCasa(context, baseURL!, async (x) => {
      await marcarBotao(x);
      await (await guardarTudo(x, true)).close();
      await semInternet(x);
      const page = await abrirApp(x);
      await botaoEm5s(page, 'sem internet');
      await verGuardados(page);
      const tela = page.getByTestId('tela-guardados');
      await expect(page.getByTestId('guardados-atualizado')).toContainText(/atualizado em.*\d{2}\/12\/2026/i);

      // Por viagem e data: a ordem dos textos na tela.
      const texto = await tela.innerText();
      const ordem = ['Serra Azul', 'Passeio do Farol', 'Pousada Exemplo', 'Lisboa Antiga', 'Voo de ida'];
      const posicoes = ordem.map((t) => texto.indexOf(t));
      expect(Math.min(...posicoes), 'tudo na tela').toBeGreaterThanOrEqual(0);
      expect(posicoes).toEqual([...posicoes].sort((a, b) => a - b));

      const reserva = (id: string) => page.getByTestId(`guardado-reserva-${id}`);
      for (const t of ['Evento', '10:30', 'Farol Velho', 'QX7ABC', 'bilhete.pdf', 'mapa.jpg'])
        await expect(reserva('farol')).toContainText(t);
      // Dia 22 às 10:30 em São Paulo; em Tóquio, onde está o iPhone, já são 22:30.
      expect(texto.slice(posicoes[0], posicoes[1])).toContain('22/12/2026');
      await expect(reserva('farol')).not.toContainText('22:30');
      for (const t of ['22:15', '11:40', 'Aeroporto Um', 'Aeroporto Dois', 'VOO9ZZ', 'cartao.pdf'])
        await expect(reserva('voo')).toContainText(t);
      // Sem anexo, a reserva também aparece.
      for (const t of ['Rua Inventada, 10', 'POUSO-1']) await expect(reserva('pousada')).toContainText(t);

      await abrePdfEFoto(page, x);
      await page.getByTestId('fechar-folha').click();
      await expect(tela).toHaveCount(0);
      expect(errosDoApp(x)).toEqual([]);
    });
  });
});

test('C7: com sinal ruim (a rede conecta e não responde), o botão vem em até 5 s; aberto do endereço da viagem, também', async ({
  context,
  baseURL,
}) => {
  await comCasa(context, baseURL!, async (x) => {
    await marcarBotao(x);
    await (await guardarTudo(x, true)).close();
    for (const caminho of ['/', '/viagens/serra/reservas']) {
      x.c.rede([/./, 'presa']);
      const page = await abrirApp(x, caminho);
      await botaoEm5s(page, `rede presa, ${caminho}`);
      await verGuardados(page);
      await abrePdfEFoto(page, x);
      await page.close();
    }
  });
});

test('C8: com a conta respondendo e as viagens, a viagem ou as reservas falhando (5xx, rede caída ou presa): o botão em até 5 s, e por ele o PDF e a foto', async ({
  context,
  baseURL,
}) => {
  test.setTimeout(150_000);
  await comCasa(context, baseURL!, async (x) => {
    await marcarBotao(x);
    await (await guardarTudo(x, true)).close();
    const antes = await conteudo(x.parada);
    for (const [nome, casa, caminho] of [
      ['viagens', VIAGENS, '/'],
      ['viagem', VIAGEM, '/viagens/serra'],
      ['reservas', RESERVAS, '/viagens/serra/reservas'],
    ] as const)
      for (const falha of [500, 503, 'cai', 'presa'] satisfies Rede[]) {
        const onde = `${nome}, ${falha}`;
        x.c.rede([casa, falha]);
        const page = await abrirApp(x, caminho);
        await botaoEm5s(page, onde);
        await verGuardados(page);
        await expect(page.getByTestId('guardado-reserva-farol'), onde).toBeVisible();
        if (falha === 'presa' || falha === 500) await abrePdfEFoto(page, x);
        await page.close();
      }
    expect(await conteudo(x.parada), 'nada apagado').toEqual(antes);
    expect(errosDoApp(x)).toEqual([]);
  });
});

test('Regra: com tudo funcionando não há botão, e o anexo guardado abre pela cópia do iPhone, sem baixar de novo', async ({
  context,
  baseURL,
}) => {
  await comCasa(context, baseURL!, async (x) => {
    await (await guardarTudo(x, true)).close();
    const de = x.c.pedidos.length;
    const page = await abrirApp(x, '/viagens/serra/reservas');
    await page.getByTestId('abrir-reserva-farol').click();
    for (const id of [x.ids.bilhete, x.ids.mapa]) {
      await page.getByTestId(`abrir-anexo-${id}`).click();
      await expect(page.getByTestId('visor-anexo')).toBeVisible({ timeout: 15_000 });
      await fecharVisor(page);
    }
    expect(x.c.contar(ANEXO, de)).toBe(0);
    await expect(page.getByTestId('abrir-guardados')).toHaveCount(0);
  });
});

test('P674: 5xx na navegação mostra o app guardado, e não a página de erro; os guardados abrem', async ({
  context,
  baseURL,
}) => {
  await comCasa(context, baseURL!, async (x) => {
    await (await guardarTudo(x)).close();
    for (const status of [500, 503]) {
      x.c.rede([PAGINA, status], [API, status]);
      const page = await abrirApp(x);
      await verGuardados(page);
      await expect(page.locator('body')).not.toContainText('Erro do servidor');
      await page.close();
      // Só a página com erro: o app abre e funciona.
      x.c.rede([PAGINA, status]);
      const outra = await abrirApp(x);
      await expect(outra.getByTestId('titulo-viagem')).toHaveText('Serra Azul');
      await outra.close();
    }
  });
});

test('C13: sessão encerrada: a entrada diz isso e oferece os guardados, com o nome da conta; nada novo é baixado; a mesma conta, ao entrar, só baixa o que falta', async ({
  context,
  baseURL,
}) => {
  await comCasa(context, baseURL!, async (x) => {
    await (await guardarTudo(x, true)).close();
    const antes = await conteudo(x.parada);
    const novo = x.m.anexo(x.pousada, x.ana, 'voucher.pdf', Buffer.from('%PDF-1.7 inventado')).id;
    x.m.entrarComo(null);
    const de = x.c.pedidos.length;
    const page = await abrirApp(x);
    await expect(page.getByTestId('entrar')).toBeVisible();
    await expect(page.locator('body')).toContainText(/sess(ão|ao).*(acabou|encerrada|terminou)/i);
    await expect(page.locator('body')).toContainText('Ana Exemplo');
    await verGuardados(page);
    await expect(page.getByTestId('tela-guardados')).toContainText('Ana Exemplo');
    await abrePdfEFoto(page, x);
    await passou(4000);
    expect(x.c.contar(ANEXO, de), 'nada novo').toBe(0);
    expect(await conteudo(x.parada)).toEqual(antes);
    await page.getByTestId('fechar-folha').click();

    x.c.quemEntra = () => x.ana;
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana Exemplo');
    await guardados(x.parada, [...Object.values(x.ids), novo]);
    const baixados = x.c.pedidos.slice(de).filter((p) => ANEXO.test(p.chave));
    expect(baixados.map((p) => p.chave.split('/').at(-1))).toEqual([novo]);
  });
});

test('C13: a sessão que acaba com o app aberto, também na leitura de fundo, mantém tudo; sem internet, a entrada continua oferecendo', async ({
  context,
  baseURL,
}) => {
  await comCasa(context, baseURL!, async (x) => {
    const page = await guardarTudo(x);
    const antes = await conteudo(x.parada);
    x.m.entrarComo(null);
    await page.getByTestId('atualizar').click();
    await expect(page.getByTestId('entrar')).toBeVisible();
    await verGuardados(page);
    await page.close();
    await semInternet(x);
    const outra = await abrirApp(x);
    await verGuardados(outra);
    await expect(outra.getByTestId('guardado-reserva-voo')).toBeVisible();
    expect(await conteudo(x.parada)).toEqual(antes);
    expect((await banco(x.parada)).dono!.saida).toBeNull();
    await comInternet(x);
  });
});
