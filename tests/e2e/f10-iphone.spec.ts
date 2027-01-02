import type { Locator, Page } from '@playwright/test';
import { LISTA } from './f03-tela-apoio';
import { passkeySimulado } from './f14-correcoes-apoio';
import { SEM_REDE, VIAGENS, viagemGet } from './f14-tela-apoio';
import { abrirIphone, bloco, cartao, IPHONE, IPHONE_LUGARES, J, LER, VISITAR, type MundoF10 } from './f10-apoio';
import { alcancavel, descoberto, irEVoltar, rolagem } from './f16-apoio';
import { contarPedidosApi, esperarLeitura } from './f16-navegar';
import { semFundo } from './f20-fundo';
import { expect, test } from './helpers';

// F10, PR 2 (C15 a C20): os lugares no Roteiro e na aba Lugares do iPhone, com a API simulada. Em que dia cada lugar entra,
// caso a caso: tests/scripts/f16-dias.test.ts. As quatro abas nas duas larguras (C17): f10-iphone-largura.spec.ts.
// Contraste, toque e letra grande: estados "F10: iPhone" de f16-estados.ts, em f16-visual.spec.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });

const roteiro = (page: Page) => page.getByTestId('roteiro');
const dia = (page: Page, d: string) => page.getByTestId(`dia-${d}`);
const doDia = (page: Page, d: string) => page.getByTestId(`lugares-do-dia-${d}`);
const reserva = (dentro: Page | Locator, id: string) => dentro.getByTestId(`reserva-${id}`);
const aba = (page: Page, a: string) => page.getByTestId(`aba-${a}`);
const NADA = 'Nada marcado neste dia.';
/** Ids dos lugares de uma lista, na ordem da tela. */
const lugaresEm = (dentro: Locator, sufixo: string) =>
  dentro
    .locator(`[data-testid^="lugar-"][data-testid$="-${sufixo}"]`)
    .evaluateAll(
      (es, n) => es.map((e) => (e as HTMLElement).dataset.testid!.slice('lugar-'.length, -n)),
      sufixo.length + 1,
    );
/** Datas dos elementos `prefixo-AAAA-MM-DD`, na ordem da tela. */
const datas = (page: Page, prefixo: string) =>
  page
    .locator(`[data-testid^="${prefixo}-2"]`)
    .evaluateAll((es, n) => es.map((e) => (e as HTMLElement).dataset.testid!.slice(n)), prefixo.length + 1);
/** Quantos pontos a faixa desenha no dia. */
const pontos = (page: Page, d: string) =>
  page.getByTestId(`faixa-${d}`).evaluate(
    (e) =>
      [...e.querySelectorAll('*')].filter((x) => {
        const [r, c] = [x.getBoundingClientRect(), getComputedStyle(x)];
        const cor = c.backgroundColor;
        return (
          r.width > 0 && r.width < 12 && !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(cor) && c.visibility !== 'hidden'
        );
      }).length,
  );
const desatualizada = (page: Page) =>
  page.getByRole('status').filter({ hasText: 'A tela pode estar desatualizada.', visible: true });

// ---------------------------------------------------------------------------------------------------------------------
test('C15: o lugar aparece em cada um dos seus dias, depois das reservas; o sem dia, só na aba Lugares, com os mesmos blocos do computador', async ({
  page,
}) => {
  await abrirIphone(page);
  await expect(doDia(page, J(15))).toContainText('Café & Pão');
  expect(await lugaresEm(doDia(page, J(15)), J(15))).toEqual(['cafe']);
  expect(await lugaresEm(doDia(page, J(17)), J(17))).toEqual(['cafe', 'bar']);
  // Sem ordem gravada; com ela (F12), o lugar fica entre as reservas: f12-iphone.spec.ts.
  const [r, l] = [
    (await reserva(dia(page, J(15)), 'museu').boundingBox())!,
    (await cartao(page, 'cafe', J(15)).boundingBox())!,
  ];
  expect(l.y, 'o lugar depois da reserva').toBeGreaterThanOrEqual(r.y + r.height);
  await expect(roteiro(page)).not.toContainText('Farol Velho');
  // Dia fora da viagem que só tem lugar.
  await expect(dia(page, J(23))).toContainText('Bar da Praia');
  await expect(dia(page, J(23))).not.toContainText(/Dia \d/);

  await aba(page, 'lugares').click();
  await expect(page).toHaveURL(new RegExp(`${IPHONE_LUGARES}$`));
  expect(await lugaresEm(bloco(page, VISITAR), VISITAR)).toEqual(['farol']);
  for (const [d, quais] of [
    [J(15), ['cafe']],
    [J(17), ['cafe', 'bar']],
    [J(23), ['bar2']],
  ] as const)
    expect(await lugaresEm(bloco(page, d), d), d).toEqual(quais);
  expect(await datas(page, 'lugares'), 'só os dias com lugar, em ordem').toEqual([J(15), J(17), J(23)]);
  const ys = [];
  for (const b of [VISITAR, J(15), J(17), J(23)]) ys.push((await bloco(page, b).boundingBox())!.y);
  expect(ys, '"Para visitar" primeiro').toEqual([...ys].sort((a, b) => a - b));
  await expect(bloco(page, J(23)), 'como no computador').toContainText('Fora das datas da viagem');
});

test('C16: dia só com lugares não diz "Nada marcado" e fica marcado na faixa, uma vez; o dia vazio continua dizendo', async ({
  page,
}) => {
  await abrirIphone(page);
  for (const d of [J(15), J(17), J(23)]) {
    await expect(dia(page, d), d).not.toContainText(NADA);
    expect(await pontos(page, d), `faixa ${d}`).toBe(1);
  }
  for (const d of [J(18), J(20)]) {
    await expect(dia(page, d), d).toContainText(NADA);
    await expect(doDia(page, d), d).toHaveCount(0);
    expect(await pontos(page, d), `faixa ${d}`).toBe(0);
  }
});

for (const semDia of [false, true])
  test(`C16: viagem só com lugares${semDia ? ', nenhum com dia,' : ''} mostra o Roteiro, e não a tela vazia`, async ({
    page,
  }) => {
    await abrirIphone(page, {
      mais: (m) => {
        m.reservas = [];
        if (semDia) m.lugares = m.lugares.filter((l) => l.id === 'farol');
      },
    });
    await expect(dia(page, J(18))).toContainText(NADA);
    await expect(page.getByTestId(`faixa-${J(18)}`)).toBeAttached();
    await expect(roteiro(page)).not.toContainText(/computador/);
    if (!semDia) await expect(cartao(page, 'cafe', J(17))).toContainText('Café & Pão');
  });

for (const [eu, texto] of [
  ['ana', 'Adicionar ou editar'],
  ['bia', 'Adicionar lugar'],
] as const)
  test(`C46: ${eu === 'ana' ? 'criador' : 'outro membro'}: sem nenhum lugar, a aba Lugares diz isso e mostra o botão "${texto}", sem outra ação`, async ({
    page,
  }) => {
    await abrirIphone(page, { eu, caminho: IPHONE_LUGARES, mais: (m) => void (m.lugares = []) });
    await expect(page.getByTestId('sem-lugares')).toContainText('Nenhum lugar ainda.');
    await expect(page.getByTestId('sem-lugares')).not.toContainText(/Cole o link|no computador/);
    await expect(page.getByTestId('novo-lugar')).toHaveCount(0);
    const botao = page.getByTestId('editar-lugares');
    await expect(botao).toHaveText(texto);
    await expect(botao).toHaveAttribute('href', `/admin${IPHONE_LUGARES}`);
    await alcancavel(botao, 'editar-lugares');
  });

// ---------------------------------------------------------------------------------------------------------------------
/** Conteúdo que faz as quatro abas rolarem. */
const cheia = (m: MundoF10) => {
  const v = m.viagemPorId('v1')!;
  const ana = m.pessoas.get('ana')!;
  for (let i = 0; i < 14; i++) v.ativos.push(m.pessoa(`Pessoa ${i}`, `p${i}`).id);
  for (let i = 0; i < 20; i++) {
    const n = String(i).padStart(2, '0');
    m.reserva(v, ana, {
      id: `r${i}`,
      tipo: 'evento',
      titulo: `Passeio ${i}`,
      inicio: { local: `${J(18)}T10:${n}`, fuso: 'America/Sao_Paulo' },
    });
    m.lugar(v, ana, { id: `l${i}`, nome: `Lugar ${i}`, dias: [J(19)] });
  }
};

test('C17/C41: Lugares fica entre Reservas e Gastos, com endereço próprio; cada aba mantém a rolagem, sem reler nada', async ({
  page,
}) => {
  await semFundo(page);
  const { m } = await abrirIphone(page, { mais: cheia });
  expect(await page.locator('[data-testid^="aba-"]').evaluateAll((es) => es.map((e) => e.dataset.testid))).toEqual([
    'aba-roteiro',
    'aba-reservas',
    'aba-lugares',
    'aba-gastos',
    'aba-grupo',
  ]);
  const ABAS = [
    ['roteiro', IPHONE, 900],
    ['reservas', `${IPHONE}/reservas`, 700],
    ['lugares', IPHONE_LUGARES, 500],
    ['grupo', `${IPHONE}/grupo`, 200],
  ] as const;
  const ir = async (a: string, caminho: string) => {
    await aba(page, a).click();
    await expect(page).toHaveURL(new RegExp(`${caminho}$`));
    await expect(aba(page, a)).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('[data-testid^="aba-"][aria-current="page"]')).toHaveCount(1);
    await esperarLeitura(page);
  };
  const lidas = [LISTA, LER, VIAGENS].map((c) => m.contarEnviados(c));
  for (const [a, caminho, y] of ABAS) {
    await ir(a, caminho);
    expect(await rolagem(page, y), a).toBe(y);
    await page.waitForTimeout(200);
  }
  for (const [a, caminho, y] of ABAS) {
    await ir(a, caminho);
    await expect.poll(() => rolagem(page), `rolagem de ${a}`).toBe(y);
  }
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${IPHONE_LUGARES}$`));
  await expect.poll(() => rolagem(page), 'Lugares, pelo voltar').toBe(500);
  await page.waitForTimeout(300);
  expect([LISTA, LER, VIAGENS].map((c) => m.contarEnviados(c))).toEqual(lidas);

  // Link direto e recarregar mostram a aba Lugares.
  await page.reload();
  await expect(cartao(page, 'farol', VISITAR)).toBeVisible();
  await expect(aba(page, 'lugares')).toHaveAttribute('aria-current', 'page');
});

// ---------------------------------------------------------------------------------------------------------------------
for (const [onde, caminho, casos] of [
  [
    'Roteiro',
    IPHONE,
    [
      ['cafe', J(15), 'Café & Pão, Rua Exemplo 1'],
      ['bar', J(17), '1.5,2.5'],
      ['bar2', J(23), '3.5,4.5'],
    ],
  ],
  [
    'Lugares',
    IPHONE_LUGARES,
    [
      ['farol', VISITAR, '12.3456,-45.6789'],
      ['cafe', J(17), 'Café & Pão, Rua Exemplo 1'],
      ['bar', J(17), '1.5,2.5'],
      ['bar2', J(23), '3.5,4.5'],
    ],
  ],
] as const)
  test(`C18: ${onde}: "Como chegar" e "Ver no Google Maps" abrem o lugar certo, também com nomes iguais; voltar encontra a mesma aba`, async ({
    page,
  }) => {
    // Nada sai de verdade: o que for ao Google recebe uma página vazia.
    const fora: { url: string; referer: string | undefined }[] = [];
    await page.context().route(/^https?:\/\/(?!localhost[:/])/, (r) => {
      fora.push({ url: r.request().url(), referer: r.request().headers().referer });
      return r.fulfill({ status: 200, contentType: 'text/html', body: '<title>Mapa</title>' });
    });
    const { m } = await abrirIphone(page, { caminho });
    await page.waitForTimeout(300);
    expect(fora, 'antes do toque').toEqual([]);
    for (const [id, b, destino] of casos) {
      const c = cartao(page, id, b);
      const rota = new URL((await c.getByTestId('como-chegar').getAttribute('href'))!);
      expect(rota.origin + rota.pathname, id).toBe('https://www.google.com/maps/dir/');
      expect(rota.searchParams.get('destination'), id).toBe(destino);
      await expect(c.getByTestId('ver-no-maps'), id).toHaveAttribute('href', m.lugarPorId(id)!.mapsLink);
    }
    const [id, b] = casos[1];
    await cartao(page, id, b).scrollIntoViewIfNeeded();
    const y = await rolagem(page);
    for (const alvo of ['como-chegar', 'ver-no-maps']) {
      const link = cartao(page, id, b).getByTestId(alvo);
      await alcancavel(link, alvo);
      const href = (await link.getAttribute('href'))!;
      const [nova] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
      await nova.waitForLoadState();
      expect(fora.at(-1), alvo).toEqual({ url: new URL(href).href, referer: undefined });
      expect(await nova.evaluate(() => [document.referrer, window.opener])).toEqual(['', null]);
      await nova.close();
      await irEVoltar(page, () => page.clock.fastForward(5000));
      expect(new URL(page.url()).pathname, `${alvo}: a mesma aba`).toBe(caminho);
      await expect(link).toBeVisible();
      expect(await rolagem(page), `${alvo}: a mesma rolagem`).toBe(y);
    }
  });

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C19: releitura', () => {
  test.beforeEach(({ page }) => semFundo(page));

  const fora = (page: Page, segundos: number, fazer: () => void = () => undefined) =>
    irEVoltar(page, async () => {
      fazer();
      await page.clock.fastForward(segundos * 1000);
    });
  /** No computador: o Farol ganha o dia 18, o Bar sai da viagem e o Café muda de nome. */
  const mudar = (m: MundoF10) => {
    m.lugarPorId('farol')!.dias = [J(18)];
    m.lugarPorId('cafe')!.nome = 'Padaria';
    m.lugares = m.lugares.filter((l) => l.id !== 'bar');
  };
  const conferirMudanca = async (page: Page) => {
    await aba(page, 'roteiro').click();
    await expect(doDia(page, J(18))).toContainText('Farol Velho');
    await expect(dia(page, J(18))).not.toContainText(NADA);
    expect(await lugaresEm(doDia(page, J(17)), J(17))).toEqual(['cafe']);
    await expect(doDia(page, J(17))).toContainText('Padaria');
    await aba(page, 'lugares').click();
    await expect(cartao(page, 'farol', J(18))).toBeVisible();
    await expect(cartao(page, 'farol', VISITAR)).toHaveCount(0);
    await expect(cartao(page, 'bar', J(17))).toHaveCount(0);
  };

  for (const [onde, caminho] of [
    ['Roteiro', IPHONE],
    ['Lugares', IPHONE_LUGARES],
  ] as const) {
    test(`C19: ${onde}: voltar ao app antes de 60 s não pede nada; depois, a mudança feita no computador aparece`, async ({
      page,
    }) => {
      const api = contarPedidosApi(page);
      const { m } = await abrirIphone(page, { caminho });
      // F12: no Roteiro, a leitura dos tempos só sai depois das outras.
      await api.esperarSemPedidos();
      const n = m.contarEnviados(/./);
      await fora(page, 30, () => mudar(m));
      expect(await m.contarEnviadosDepois(/./), 'antes de 60 s').toBe(n);
      await fora(page, 40);
      await expect.poll(() => m.contarEnviados(LER)).toBe(2);
      await esperarLeitura(page);
      await conferirMudanca(page);
      expect(
        [LER, LISTA, viagemGet('v1')].map((c) => m.contarEnviados(c)),
        'uma releitura de cada',
      ).toEqual([2, 2, 2]);
    });

    test(`C19: ${onde}: atualizar mostra a mudança na hora`, async ({ page }) => {
      const { m } = await abrirIphone(page, { caminho });
      mudar(m);
      await page.getByTestId('atualizar').click();
      await expect.poll(() => m.contarEnviados(LER)).toBe(2);
      await esperarLeitura(page);
      await conferirMudanca(page);
    });

    test(`C19: ${onde}: a releitura só dos lugares falha: reservas e lugares ficam na tela, com o aviso; carregar de novo o tira`, async ({
      page,
    }) => {
      const { m } = await abrirIphone(page, { caminho });
      await fora(page, 61, () => {
        mudar(m);
        m.regra(LER, SEM_REDE);
      });
      await expect(desatualizada(page)).toBeVisible();
      await esperarLeitura(page);
      await expect(cartao(page, 'cafe', J(17)), 'o que estava na tela fica').toContainText('Café & Pão');
      if (onde === 'Roteiro') await expect(reserva(dia(page, J(15)), 'museu')).toBeVisible();
      await page.getByTestId('carregar-lugares').filter({ visible: true }).click();
      await expect(cartao(page, 'cafe', J(17))).toContainText('Padaria');
      await expect(desatualizada(page)).toHaveCount(0);
      await aba(page, 'reservas').click();
      await expect(reserva(page, 'museu')).toBeVisible();
    });

    test(`C19: ${onde}: a primeira leitura só dos lugares falha: as reservas aparecem, nada diz que não há lugares, e dá para tentar de novo`, async ({
      page,
    }) => {
      await abrirIphone(page, { caminho, mais: (m) => m.regra(LER, SEM_REDE) });
      const denovo = page.getByTestId('carregar-lugares').filter({ visible: true });
      await expect(denovo).toBeVisible();
      await expect(page.getByTestId('sem-lugares')).toHaveCount(0);
      if (onde === 'Roteiro') {
        await expect(reserva(dia(page, J(15)), 'museu')).toBeVisible();
        await expect(roteiro(page), 'não se sabe se o dia tem lugar').not.toContainText(NADA);
      }
      await aba(page, 'reservas').click();
      await expect(reserva(page, 'museu')).toBeVisible();
      await page.goBack();
      await denovo.click();
      await expect(cartao(page, 'cafe', J(17))).toBeVisible();
      await expect(page.getByTestId('carregar-lugares')).toHaveCount(0);
    });
  }

  test('C19/C38: removida da viagem com Lugares aberta → a lista, com a mensagem, sem nenhum lugar na tela', async ({
    page,
  }) => {
    const { v } = await abrirIphone(page, { caminho: IPHONE_LUGARES, eu: 'bia' });
    await fora(page, 61, () => void (v.ativos = ['ana']));
    await expect(page).toHaveURL(/:\d+\/$/);
    await descoberto(page.getByTestId('erro'), 'mensagem de quem foi removido');
    await expect(page.locator('body')).not.toContainText(/Farol Velho|Café & Pão|Bar da Praia/);
  });
});

for (const outra of [true, false])
  test(`C19: a sessão vence com Lugares aberta e entra ${outra ? 'outra conta: nenhum lugar da anterior na tela' : 'a mesma conta: volta à aba Lugares'}`, async ({
    page,
  }) => {
    const api = contarPedidosApi(page);
    const { m } = await abrirIphone(page, {
      caminho: IPHONE_LUGARES,
      mais: (m) => void m.pessoa('Caio', 'caio'),
      antes: (m) => passkeySimulado(page, m, () => m.pessoas.get(outra ? 'caio' : 'ana')!),
    });
    await api.esperarSemPedidos();
    m.eu = null;
    await page.getByTestId('atualizar').click();
    await expect(page.getByTestId('entrar')).toBeVisible();
    const SEGREDOS = /Farol Velho|Café & Pão|Bar da Praia/;
    await expect(page.locator('body')).not.toContainText(SEGREDOS);
    const lidas = m.contarEnviados(LER);
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('status')).toHaveText(`Conectado como ${outra ? 'Caio' : 'Ana'}`);
    if (outra) {
      await expect(page).toHaveURL(/:\d+\/$/);
      expect(await m.contarEnviadosDepois(LER), 'nenhum pedido dos lugares da outra conta').toBe(lidas);
      await expect(page.locator('body')).not.toContainText(SEGREDOS);
    } else {
      await expect(cartao(page, 'farol', VISITAR)).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`${IPHONE_LUGARES}$`));
    }
  });

// ---------------------------------------------------------------------------------------------------------------------
for (const eu of ['ana', 'bia'] as const)
  test(`C20/C47: ${eu === 'ana' ? 'quem criou a viagem' : 'outro membro'}: nem no Roteiro nem em Lugares há adicionar, mudar o dia, renomear ou excluir; em Lugares, só o botão que abre o /admin`, async ({
    page,
  }) => {
    const { m } = await abrirIphone(page, { eu });
    for (const [onde, dentro] of [
      ['roteiro', roteiro(page)],
      ['lugares', page.locator('body')],
    ] as const) {
      await aba(page, onde).click();
      await expect(cartao(page, 'bar', J(17))).toBeVisible();
      await expect(
        page.locator(
          ['novo-lugar', 'form-lugar', 'renomear-lugar', 'excluir-lugar', 'dialogo-dias', 'dialogo-nome', 'lugar-dias']
            .map((id) => `[data-testid="${id}"]`)
            .concat(['escolher-dias-', 'opcoes-lugar-', 'dia-opcao-'].map((id) => `[data-testid^="${id}"]`))
            .join(),
        ),
        onde,
      ).toHaveCount(0);
      const controles = await dentro
        .locator('button:visible, a:visible, [role="button"]:visible, [role="menuitem"]:visible')
        .evaluateAll((es) =>
          es.map((e) => ({
            id: (e as HTMLElement).dataset.testid,
            href: e.getAttribute('href'),
            nome: `${e.getAttribute('aria-label') ?? ''} ${e.textContent ?? ''}`.trim(),
          })),
        );
      // C47: a única ação de edição é o link para o /admin, uma vez, e só na aba Lugares.
      expect(
        controles.filter(
          (c) =>
            c.id === 'editar-lugares' ||
            c.href?.startsWith('/admin') ||
            /\b(adicionar|novo lugar|mudar|escolher|renomear|editar|excluir|apagar|tirar)\b/i.test(c.nome),
        ),
        onde,
      ).toEqual(
        onde === 'lugares'
          ? [
              {
                id: 'editar-lugares',
                href: `/admin${IPHONE_LUGARES}`,
                nome: eu === 'ana' ? 'Adicionar ou editar' : 'Adicionar lugar',
              },
            ]
          : [],
      );
      await expect(dentro.locator('input:visible, select:visible, textarea:visible'), onde).toHaveCount(0);
      // Em cada lugar, só os dois links, também nos que a própria pessoa adicionou.
      for (const d of [J(15), J(17), J(23)])
        for (const l of await page.locator(`[data-testid^="lugar-"][data-testid$="-${d}"]`).all()) {
          const ids = await l
            .locator('button, a, [role="button"], [tabindex]')
            .evaluateAll((es) => es.map((e) => (e as HTMLElement).dataset.testid ?? e.outerHTML).sort());
          expect(ids).toEqual(['como-chegar', 'ver-no-maps']);
          await expect(l.getByTestId('ver-no-maps')).toContainText(/Ver no Google Maps/);
        }
    }
    expect(await m.contarEnviadosDepois(/^(POST|PATCH|DELETE) /)).toBe(0);
  });
