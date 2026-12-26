import type { Page } from '@playwright/test';
import { J, LER, type MundoF10 } from './f10-apoio';
import { LISTA } from './f03-tela-apoio';
import { alturasDosControles, conferirDentroDaTela, SEM_REDE, type ViagemSim } from './f14-tela-apoio';
import { contrastes } from './f16-contraste';
import { abrirGeral, diaGeral, geral } from './f16-geral-apoio';
import { esperarLeitura } from './f16-navegar';
import { expect, test } from './helpers';

// F16, PR 4a: o que depende da largura e das cores na Visão geral do computador: 899 px (E11), faixa longa (E3), nome e
// grupo no limite (B9) e contraste nos dois temas, com a foto padrão, com uma toda branca e sem a foto (E11).

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo', viewport: { width: 899, height: 1600 } });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'a Visão geral só existe no computador');
});

const FOTO = /\/assets\/[^/]*\.webp$/;
/** Um ponto branco: a capa o estica até cobrir tudo. */
const BRANCA = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAG7buVgAAAABJRU5ErkJggg==',
  'base64',
);
const NOMES = {
  curto: 'Praia',
  longo: 'Viagem de fim de ano com toda a família pelo litoral em 2027',
  largo: 'W'.repeat(60),
};
/** 20 pessoas: a Ana, a Bia e mais 18, com nomes no limite. */
const vinte = (m: MundoF10, v: ViagemSim) => {
  for (const l of 'CDEFGHIJKLMNOPQRST') v.ativos.push(m.pessoa(l + 'm'.repeat(59)).id);
};

/**
 * A página não rolou para o lado, nem pode rolar. Quem rola no computador é a área central (`main.meio`), e não o
 * documento (P451): lê a posição dela e de tudo em volta e depois tenta empurrar cada uma para o lado.
 */
async function naoRolouDeLado(page: Page): Promise<void> {
  const medidas = await page.locator('main.meio').evaluate((meio) => {
    const lidas = [{ quem: 'janela', posicao: scrollX, empurrada: 0 }];
    for (let e: Element | null = meio; e; e = e.parentElement) {
      const posicao = e.scrollLeft;
      e.scrollLeft = posicao + 500;
      lidas.push({ quem: e === meio ? 'meio' : e.tagName, posicao, empurrada: e.scrollLeft - posicao });
      e.scrollLeft = posicao;
    }
    return lidas;
  });
  expect(medidas.map((x) => x.quem)).toEqual(expect.arrayContaining(['meio', 'BODY', 'HTML']));
  expect(
    medidas.filter((x) => x.posicao !== 0 || x.empurrada !== 0),
    'só a faixa rola para o lado, nunca a página',
  ).toEqual([]);
}

// ---------------------------------------------------------------------------------------------------------------------
for (const largura of [899, 900, 1280])
  test(`E3 e E11: ${largura} px, viagem de 30 dias: só a faixa rola para o lado, até o último dia, também pelo teclado; controles com 44 px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: largura, height: 1000 });
    await abrirGeral(page, { mais: (_, v) => void (v.dataFim = '2027-07-11') });
    const ultimo = diaGeral(page, '2027-07-11');
    await expect(ultimo).toBeAttached();
    await expect(ultimo, 'não cabe').not.toBeInViewport();
    await conferirDentroDaTela(page, `${largura} px`);
    expect((await alturasDosControles(page)).filter((a) => a.altura < 43.99)).toEqual([]);

    // Com a roda para o lado sobre a faixa, como no trackpad.
    await diaGeral(page, J(13)).hover();
    await page.mouse.wheel(5000, 0);
    await expect(ultimo).toBeInViewport({ ratio: 1 });
    await naoRolouDeLado(page);
    // Pelo teclado, o dia com o foco vem para a tela.
    await page.mouse.wheel(-5000, 0);
    await expect(ultimo).not.toBeInViewport();
    await diaGeral(page, J(12)).focus();
    for (let i = 0; i < 29; i++) await page.keyboard.press('Tab');
    await expect(ultimo).toBeFocused();
    await expect(ultimo).toBeInViewport({ ratio: 1 });
    await naoRolouDeLado(page);
  });

// ---------------------------------------------------------------------------------------------------------------------
for (const largura of [899, 900, 1280])
  for (const nome of ['longo', 'largo'] as const)
    test(`B9: ${largura} px, nome ${nome} de 60 caracteres e 20 pessoas: 4 avatares e "+16"; nada cortado nem coberto na capa`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: largura, height: 1000 });
      await abrirGeral(page, {
        nome: NOMES[nome],
        mais: (m, v) => {
          v.nome = NOMES[nome];
          vinte(m, v);
        },
      });
      const capa = page.getByTestId('capa-viagem');
      const mais = capa.getByText('+16', { exact: true });
      await expect(mais).toBeVisible();
      const avatares = capa.getByText(/^[A-Z]$/).filter({ visible: true });
      await expect(avatares).toHaveCount(4);
      const dentro = (await capa.boundingBox())!;
      const caixas = [];
      for (const [id, alvo] of [
        ['nome', capa.getByTestId('titulo-viagem')],
        ['período', capa.getByText('12 a 21 de junho de 2027')],
        ['contagem', capa.getByTestId('contagem')],
        ['primeiro avatar', avatares.first()],
        ['+16', mais],
      ] as const) {
        const c = (await alvo.boundingBox())!;
        expect(c.x, `${id}: esquerda`).toBeGreaterThanOrEqual(dentro.x);
        expect(c.y, `${id}: topo`).toBeGreaterThanOrEqual(dentro.y);
        expect(c.x + c.width, `${id}: direita`).toBeLessThanOrEqual(dentro.x + dentro.width);
        expect(c.y + c.height, `${id}: fim`).toBeLessThanOrEqual(dentro.y + dentro.height);
        caixas.push({ id, ...c });
      }
      for (const [i, p] of caixas.entries())
        for (const q of caixas.slice(i + 1))
          expect(
            p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height,
            `${p.id} x ${q.id}`,
          ).toBe(false);
      expect(
        await page
          .getByTestId('titulo-viagem')
          .evaluate((e) => e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 3),
        'o nome inteiro',
      ).toBe(true);
      await conferirDentroDaTela(page, nome);
    });

// ---------------------------------------------------------------------------------------------------------------------
/** `contrastes` pula o que é enfeite para o leitor de tela; os avatares da capa são texto que se vê, e entram. */
async function medir(page: Page) {
  await page
    .getByTestId('capa-viagem')
    .locator('[aria-hidden="true"]')
    .evaluateAll((es) => es.filter((e) => e.textContent.trim()).forEach((e) => e.removeAttribute('aria-hidden')));
  return contrastes(page);
}
type Medidas = Awaited<ReturnType<typeof medir>>;
const ruins = (ms: Medidas) =>
  ms.filter((x) => x.ratio < x.minimo).map((x) => `${x.o}: ${x.ratio} (mínimo ${x.minimo}) ${x.cor} em ${x.fundo}`);

for (const tema of ['light', 'dark'] as const) {
  const doTema = `tema ${tema === 'light' ? 'claro' : 'escuro'}`;
  for (const foto of ['padrão', 'toda branca', 'que não carrega'] as const)
    test(`E11: ${doTema}, foto ${foto}: nome, datas, contagem, avatares e o resto da tela passam na régua, a 899 e a 1280 px`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: tema });
      let pedidas = 0;
      await page.route(FOTO, (r) => {
        pedidas++;
        if (foto === 'padrão') return r.continue();
        if (foto === 'toda branca') return r.fulfill({ contentType: 'image/png', body: BRANCA });
        return r.abort('internetdisconnected');
      });
      const { v } = await abrirGeral(page, { mais: vinte });
      for (const [nome, largura] of [
        ['curto', 1280],
        ['longo', 899],
      ] as const) {
        await page.setViewportSize({ width: largura, height: 1600 });
        v.nome = NOMES[nome];
        await page.reload();
        await expect(page.getByTestId('titulo-viagem')).toHaveText(NOMES[nome]);
        await esperarLeitura(page);
        await page.waitForLoadState('networkidle');
        expect(pedidas, 'a foto foi pedida').toBeGreaterThan(0);
        const larguraDaFoto = await page
          .getByTestId('capa-viagem')
          .evaluate((e) => e.querySelector('img')?.naturalWidth ?? 0);
        // Controle: a foto na tela é a do teste, e não outra guardada pelo navegador.
        if (foto === 'padrão') expect(larguraDaFoto).toBeGreaterThan(300);
        else expect(larguraDaFoto).toBe(foto === 'toda branca' ? 1 : 0);
        const ms = await medir(page);
        const de = (o: RegExp, dono?: string) => ms.filter((x) => o.test(x.o) && (!dono || x.dono === dono));
        const daCapa = {
          nome: de(/./, 'titulo-viagem'),
          datas: de(/^12 a 21 de junho de 2027$/),
          contagem: de(/./, 'contagem'),
          avatares: de(/^([A-Z]|\+16)$/, 'capa-viagem'),
        };
        for (const [parte, x] of Object.entries(daCapa)) expect(x.length, `${parte}: medido`).toBeGreaterThan(0);
        expect(daCapa.avatares).toHaveLength(5);
        expect(ms.length).toBeGreaterThan(30);
        expect(ruins(ms), `${nome}, ${largura} px`).toEqual([]);
        // O nome e as datas passam no limite do texto comum, como na capa do iPhone (C34).
        expect([...daCapa.nome, ...daCapa.datas].filter((x) => x.ratio < 4.5)).toEqual([]);
      }
    });

  for (const [estado, abrir] of [
    [
      'sem reservas nem lugares',
      async (page: Page) => {
        await abrirGeral(page, {
          mais: (m) => {
            m.reservas = [];
            m.lugares = [];
          },
        });
        await expect(geral(page)).toContainText('Nenhuma reserva ainda');
      },
    ],
    [
      'as leituras falham',
      async (page: Page) => {
        await abrirGeral(page, { mais: (m) => [LISTA, LER].forEach((x) => m.regra(x, SEM_REDE, 'resposta', 99)) });
        await expect(page.getByTestId('carregar-geral')).toBeVisible();
      },
    ],
    [
      'desatualizada',
      async (page: Page) => {
        const { m } = await abrirGeral(page);
        m.regra(LISTA, SEM_REDE, 'resposta', 99);
        await page.getByTestId('atualizar').click();
        await expect(
          page
            .getByText(/desatualizad/i)
            .filter({ visible: true })
            .first(),
        ).toBeVisible();
      },
    ],
  ] as const)
    test(`E11: 899 px, ${doTema}, ${estado}: contraste, 44 px e nada fora da tela`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: tema });
      await abrir(page);
      const ms = await medir(page);
      expect(ms.length).toBeGreaterThan(8);
      expect(ruins(ms)).toEqual([]);
      expect((await alturasDosControles(page)).filter((a) => a.altura < 43.99)).toEqual([]);
      await conferirDentroDaTela(page, estado);
    });
}
