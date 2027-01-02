import type { Page } from '@playwright/test';
import { aumentar, comecoEFimAoRolar, conferir } from './f05-largura-apoio';
import { alcancavel } from './f16-apoio';
import { abrirConta, esperarParada } from './f16-navegar';
import {
  abrirApp,
  banco,
  comCasa,
  comInternet,
  em,
  RESERVAS,
  semInternet,
  verGuardados,
  VIAGENS,
  type Casa,
  type Cenario,
} from './f20-apoio';
import { expect, test } from './helpers';

// F20, PR 2 (C20): a tela dos guardados, os botões que levam a ela e a chave na folha da conta, em 393 e 440 px (iphone-pro e
// iphone-pro-max), claro e escuro, letra a 100% e a 125%: nada cortado, 44 px e contraste. Com nomes no limite.

test.use({ timezoneId: 'America/Sao_Paulo' });
test.describe.configure({ timeout: 90_000 });
test.beforeEach(({ browserName: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'só no iPhone');
});

/** Textos no limite: viagem com 60 letras, título com 80, locais com 120, localizador com 40, nome da conta com 60. */
function nomesLongos({ m, ana, serra, farol, voo }: Cenario, _c: Casa): void {
  ana.nome = 'W'.repeat(60);
  serra.nome = 'Serra Azul '.repeat(5).padEnd(60, 'W').slice(0, 60);
  farol.titulo = 'T'.repeat(80);
  farol.localizador = 'L'.repeat(40);
  farol.origem = 'O'.repeat(120);
  farol.fim = { ...em('2026-12-23T01:30', 'Europe/Lisbon'), utc: farol.inicio.utc + 12 * 36e5 };
  voo.destino = 'Estação Central do Porto Velho do Norte, '.repeat(3).slice(0, 120);
  m.anexo(farol, ana, `${'nome-de-arquivo-comprido-'.repeat(4)}.png`);
  m.anexo(farol, ana, 'passe.pkpass');
}

for (const tema of ['light', 'dark'] as const)
  for (const letra of [100, 125]) {
    const como = `${tema === 'light' ? 'claro' : 'escuro'}, letra a ${letra}%`;
    test(`C20: ${como}: a tela dos guardados, os botões, a chave e a confirmação: nada cortado, 44 px e contraste`, async ({
      context,
      baseURL,
    }) => {
      await comCasa(
        context,
        baseURL!,
        async (x) => {
          const aberta = async (caminho = '/'): Promise<Page> => {
            const page = await abrirApp(x, caminho);
            await page.emulateMedia({ colorScheme: tema });
            return page;
          };
          const crescer = (page: Page) => (letra === 100 ? Promise.resolve() : aumentar(page, letra));
          const botao = (page: Page) => page.getByTestId('abrir-guardados').filter({ visible: true }).first();

          let page = await aberta();
          await expect
            .poll(async () => Object.keys((await banco(x.parada)).anexos).length, { timeout: 25_000 })
            .toBe(4);

          // A folha da conta, com a chave e o resumo; depois, sem internet, a confirmação.
          await abrirConta(page);
          await crescer(page);
          await expect(page.getByTestId('resumo-guardados')).toBeVisible();
          await conferir(page, `${como}: folha da conta`, '[data-testid="folha"]');
          await comecoEFimAoRolar(page.getByTestId('resumo-guardados'), 'o resumo');
          await alcancavel(page.getByTestId('chave-guardar'), 'a chave');
          await comecoEFimAoRolar(page.getByTestId('sair'), 'Sair');
          await semInternet(x);
          await page.getByTestId('chave-guardar').click();
          await expect(page.getByTestId('confirmar')).toBeVisible();
          await conferir(page, `${como}: confirmação`, 'dialog[open]:not(:has(dialog[open]))');
          await page.getByTestId('cancelar').click();
          await page.close();

          // Sem resposta da conta, e a tela dos guardados.
          page = await aberta();
          await expect(botao(page)).toBeVisible({ timeout: 10_000 });
          await crescer(page);
          await conferir(page, `${como}: sem resposta`, 'body');
          await alcancavel(botao(page), 'botão, sem resposta');
          await verGuardados(page);
          await esperarParada(page);
          await conferir(page, `${como}: guardados`, '[data-testid="tela-guardados"]');
          for (const id of ['farol', 'pousada', 'voo'])
            await comecoEFimAoRolar(page.getByTestId(`guardado-reserva-${id}`), id);
          await conferir(page, `${como}: guardados, no fim`, '[data-testid="tela-guardados"]');
          await page.close();

          // Viagens e reservas que não carregam.
          await comInternet(x);
          for (const [nome, casa, caminho] of [
            ['viagens', VIAGENS, '/'],
            ['reservas', RESERVAS, '/viagens/serra/reservas'],
          ] as const) {
            x.c.rede([casa, 500]);
            page = await aberta(caminho);
            await expect(botao(page)).toBeVisible({ timeout: 10_000 });
            await crescer(page);
            await conferir(page, `${como}: ${nome} não carregam`, 'body');
            await alcancavel(botao(page), `botão, ${nome} não carregam`);
            await page.close();
          }

          // A entrada, com a sessão encerrada.
          x.c.rede();
          x.m.entrarComo(null);
          page = await aberta();
          await expect(botao(page)).toBeVisible({ timeout: 10_000 });
          await crescer(page);
          await conferir(page, `${como}: entrada`, 'body');
          // Com o nome no limite e a letra a 125%, o botão fica abaixo da dobra: rola-se até ele.
          await botao(page).scrollIntoViewIfNeeded();
          await alcancavel(botao(page), 'botão, na entrada');
        },
        nomesLongos,
      );
    });
  }
