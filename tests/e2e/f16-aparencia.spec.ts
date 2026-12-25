import type { Locator, Page } from '@playwright/test';
import { simularF03, type MundoF03 } from './f03-tela-apoio';
import { simularF14 } from './f14-tela-apoio';
import { AGORA, DATAS, larguraDaAlca, recuperacaoSimulada } from './f16-apoio';
import { abrirConta, abrirReserva, esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F16, "Aparência do 2a, mais perto do protótipo": um teste por item, nos caminhos principais. Os textos de data e de
// duração, caso a caso: tests/scripts/f16-datas.test.ts. API simulada, nos três perfis.

test.use({ serviceWorkers: 'block' });

const LIS = 'Europe/Lisbon';

/** Ana criou a Praia, com Bia e Cris. Dois voos (o primeiro completo), um hotel e um museu sem fim. */
function cena(m: MundoF03) {
  const ana = m.pessoa('Ana', 'ana');
  const bia = m.pessoa('Bia', 'bia');
  const cris = m.pessoa('Cris', 'cris');
  const praia = m.viagem({ id: 'praia', nome: 'Praia', criador: ana, outros: [bia, cris] });
  const ida = m.reserva(praia, bia, {
    id: 'ida',
    titulo: 'Ida do grupo',
    tipo: 'voo',
    inicio: { local: '2027-01-14T22:00', fuso: 'America/Sao_Paulo' },
    fim: { local: '2027-01-15T11:00', fuso: LIS },
    origem: 'Aeroporto A',
    destino: 'Aeroporto B',
  });
  m.anexo(ida, bia, 'bilhete.pdf', Buffer.alloc(200 * 1024));
  m.anexo(ida, bia, 'mapa.png', Buffer.alloc(3 * 1024 * 1024));
  m.reserva(praia, ana, {
    id: 'volta',
    titulo: 'Volta',
    tipo: 'voo',
    inicio: { local: '2027-01-19T22:00', fuso: LIS },
  });
  m.reserva(praia, ana, {
    id: 'hotel',
    titulo: 'Pousada',
    tipo: 'hospedagem',
    inicio: { local: '2027-01-15T15:00', fuso: LIS },
    fim: { local: '2027-01-19T11:00', fuso: LIS },
  });
  m.reserva(praia, ana, {
    id: 'museu',
    titulo: 'Museu',
    tipo: 'atracao',
    inicio: { local: '2027-01-16T10:00', fuso: LIS },
  });
  m.entrarComo(ana);
  return { ana, bia, cris, praia };
}
async function abrir(page: Page, caminho: string, preparo: (m: MundoF03) => void = (m) => void cena(m)) {
  const m = await simularF03(page, preparo);
  await recuperacaoSimulada(page, true);
  await page.goto(caminho);
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
  return m;
}
const caixa = async (alvo: Locator) => {
  await expect(alvo).toBeVisible();
  return (await alvo.boundingBox())!;
};
const linha = (page: Page, id: string) => page.getByTestId(`reserva-${id}`);
const detalhe = (page: Page) => page.getByTestId('detalhe-reserva');
const folha = (page: Page) => page.getByTestId('folha');
/** A alça, no iPhone; em tela larga a folha é uma caixa no meio da tela, sem alça. */
async function comAlca(page: Page, alvo: Locator, onde: string) {
  const alca = await larguraDaAlca(alvo);
  if (page.viewportSize()!.width >= 900) return expect(alca, `${onde}: sem alça em tela larga`).toBe(0);
  expect(alca, `${onde}: largura da alça`).toBeGreaterThanOrEqual(24);
  expect(alca, `${onde}: largura da alça`).toBeLessThanOrEqual(90);
}
const desenhos = (alvo: Locator) => alvo.locator('svg:visible');

// ---------------------------------------------------------------------------------------------------------------------
test('Aparência 1: cada aba tem o título grande e o período por extenso; o nome da viagem à vista fica só no topo', async ({
  page,
}) => {
  await abrir(page, '/viagens/praia');
  for (const [aba, nome] of [
    ['reservas', 'Reservas'],
    ['grupo', 'Grupo'],
  ] as const) {
    await page.getByTestId(`aba-${aba}`).click();
    const grande = page.getByRole('heading', { name: nome, exact: true });
    const periodo = page.getByText('10 a 20 de janeiro de 2027', { exact: true }).filter({ visible: true });
    await expect(periodo).toHaveCount(1);
    expect((await caixa(periodo)).y, `${aba}: o período abaixo do título`).toBeGreaterThan((await caixa(grande)).y);
    expect(
      await grande.evaluate((e) => parseFloat(getComputedStyle(e).fontSize)),
      `${aba}: tamanho do título`,
    ).toBeGreaterThanOrEqual(28);
    // `titulo-viagem` continua como título, para o leitor de tela, sem ocupar lugar na tela.
    await expect(page.getByRole('heading', { name: 'Praia', exact: true })).toHaveCount(1);
    const aVista = await page.getByTestId('titulo-viagem').evaluate((e) => {
      const r = e.getBoundingClientRect();
      if (r.width <= 2 || r.height <= 2) return false;
      // Com recorte (clip), a caixa tem tamanho, mas nenhum ponto dela é o título.
      return [0.1, 0.3, 0.5, 0.7, 0.9].some(
        (f) => document.elementFromPoint(r.left + r.width * f, r.top + r.height / 2) === e,
      );
    });
    expect(aVista, `${aba}: titulo-viagem à vista`).toBe(false);
    await expect(page.getByTestId('trocar-viagem')).toContainText('Praia');
  }
});

test('Aparência: no computador, o nome da viagem continua à vista, e os anexos, por extenso no painel', async ({
  page,
}) => {
  await abrir(page, '/admin/viagens/praia/reservas');
  expect((await caixa(page.getByTestId('titulo-viagem'))).height).toBeGreaterThan(16);
  await expect(await abrirReserva(page, 'ida')).toContainText('bilhete.pdf');
  await expect(page.getByText('10 a 20 de janeiro de 2027', { exact: true })).toHaveCount(0);
});

// ---------------------------------------------------------------------------------------------------------------------
test('Aparência 2: um bloco por tipo, com as linhas juntas; na linha, ícone, título, dia, horário, trajeto, clipe e seta', async ({
  page,
}) => {
  await abrir(page, '/viagens/praia/reservas');
  // As duas do mesmo tipo: mesma lista, encostadas (um fio entre elas). Outro tipo: outro bloco.
  const lista = page.locator('ul').filter({ has: linha(page, 'ida') });
  await expect(lista.locator('li')).toHaveCount(2);
  await expect(lista.locator('li').nth(1)).toHaveAttribute('data-testid', 'reserva-volta');
  const [ida, volta, hotel] = [
    await caixa(linha(page, 'ida')),
    await caixa(linha(page, 'volta')),
    await caixa(linha(page, 'hotel')),
  ];
  expect(Math.abs(volta.y - (ida.y + ida.height)), 'espaço entre linhas do mesmo bloco').toBeLessThanOrEqual(2);
  expect(hotel.y - (volta.y + volta.height), 'espaço entre blocos').toBeGreaterThan(16);

  for (const t of ['Ida do grupo', 'qui, 14 de jan', /Aeroporto A\s*→\s*Aeroporto B/])
    await expect(linha(page, 'ida')).toContainText(t);
  const titulo = await caixa(linha(page, 'ida').getByText('Ida do grupo', { exact: true }));
  const [primeiro, ultimo] = [desenhos(linha(page, 'ida')).first(), desenhos(linha(page, 'ida')).last()];
  const icone = await caixa(primeiro);
  expect(icone.x + icone.width, 'ícone do tipo à esquerda do título').toBeLessThanOrEqual(titulo.x);
  // À direita, na ordem: clipe e seta.
  const clipe = linha(page, 'ida').locator('[role="img"]');
  await expect(clipe).toHaveAccessibleName('2 anexos');
  await expect(clipe).toHaveText('2');
  const c = await caixa(clipe);
  expect(c.x, 'clipe à direita do título').toBeGreaterThanOrEqual(titulo.x + titulo.width);
  const desenhosDaIda = await desenhos(linha(page, 'ida')).evaluateAll((es) =>
    Math.max(...es.map((e) => e.getBoundingClientRect().left)),
  );
  expect(desenhosDaIda, 'seta à direita do clipe').toBeGreaterThanOrEqual(c.x + c.width);
  expect(desenhosDaIda).toBeLessThan(page.viewportSize()!.width);
  await expect(ultimo).toBeVisible();
  // Sem anexo, sem clipe; o título pesa mais que o resto da linha.
  await expect(linha(page, 'volta').locator('[role="img"]')).toHaveCount(0);
  const peso = (l: Locator) => l.evaluate((e) => Number(getComputedStyle(e).fontWeight));
  expect(await peso(linha(page, 'ida').getByText('Ida do grupo', { exact: true }))).toBeGreaterThan(
    await peso(linha(page, 'ida').getByText('qui, 14 de jan', { exact: true })),
  );
});

test('Aparência 2: no iphone-pro, a 4ª reserva aparece na primeira tela com título, dia e horário acima da barra', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'iphone-pro', 'a meta da spec é deste aparelho');
  await abrir(page, '/viagens/praia/reservas', (m) => {
    const { ana, praia } = cena(m);
    m.reservas = [];
    // A composição das imagens aceitas: 2 voos, 1 traslado e 1 hospedagem, todos com trajeto.
    (['voo', 'voo', 'traslado', 'hospedagem'] as const).forEach((tipo, i) =>
      m.reserva(praia, ana, {
        id: `c${i}`,
        titulo: `Reserva ${i}`,
        tipo,
        inicio: { local: `2027-01-1${i}T10:00`, fuso: LIS },
        fim: { local: `2027-01-1${i}T12:00`, fuso: LIS },
        origem: 'Partida',
        destino: 'Chegada',
      }),
    );
  });
  // O trajeto da 4ª pode ficar atrás da barra ("Como ficou").
  const barra = await caixa(page.getByRole('navigation').filter({ has: page.getByTestId('aba-reservas') }));
  const vidro = await caixa(page.getByTestId('aba-reservas'));
  expect(barra.y).toBeLessThanOrEqual(vidro.y);
  for (const alvo of [
    linha(page, 'c3').getByText('Reserva 3', { exact: true }),
    linha(page, 'c3').getByText('qua, 13 de jan', { exact: true }),
    page.getByTestId('horario-c3'),
  ]) {
    const b = await caixa(alvo);
    expect(b.y + b.height, await alvo.innerText()).toBeLessThanOrEqual(vidro.y);
  }
});

// ---------------------------------------------------------------------------------------------------------------------
test('Aparência 3: o detalhe tem a alça, o título com serifa, início, seta e fim lado a lado, duração e anexos em duas linhas', async ({
  page,
}) => {
  await abrir(page, '/viagens/praia?reserva=ida');
  await expect(detalhe(page)).toBeVisible();
  await esperarParada(page);
  await comAlca(page, detalhe(page), 'detalhe');
  const titulo = detalhe(page).getByText('Ida do grupo', { exact: true });
  expect(await titulo.evaluate((e) => getComputedStyle(e).fontFamily)).toContain('ui-serif');

  const de = (t: string | RegExp) => detalhe(page).getByText(t, { exact: true });
  const [inicio, fim] = [await caixa(de('qui, 14 de jan')), await caixa(de('sex, 15 de jan'))];
  expect(Math.abs(inicio.y - fim.y), 'início e fim na mesma altura').toBeLessThanOrEqual(2);
  expect(inicio.x + inicio.width, 'início à esquerda').toBeLessThan(fim.x);
  const setas = await detalhe(page)
    .locator('svg:visible')
    .evaluateAll(
      (es, { a, b, y }) =>
        es.filter((e) => {
          const r = e.getBoundingClientRect();
          return r.left >= a && r.right <= b && Math.abs(r.top + r.height / 2 - y) < 60;
        }).length,
      { a: inicio.x, b: fim.x + fim.width, y: inicio.y },
    );
  expect(setas, 'seta entre o início e o fim').toBe(1);
  await expect(detalhe(page)).toContainText(/Duração:?\s*10 h/);

  for (const [nome, tamanho] of [
    ['bilhete.pdf', '200 KB'],
    ['mapa.png', '3,0 MB'],
  ] as const) {
    const anexo = detalhe(page).locator('[data-testid^="anexo-"]').filter({ hasText: nome });
    const y = await anexo.evaluate(
      (e, textos) =>
        textos.map((t) => {
          const andar = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
          while (andar.nextNode())
            if (andar.currentNode.textContent!.includes(t)) {
              const f = document.createRange();
              f.selectNodeContents(andar.currentNode);
              const r = f.getBoundingClientRect();
              return [r.top, r.bottom] as const;
            }
          return null;
        }),
      [nome, tamanho],
    );
    expect(y[0], nome).not.toBeNull();
    expect(y[1], `${nome}: tamanho`).not.toBeNull();
    expect(y[1]![0], `${nome}: o tamanho na linha de baixo`).toBeGreaterThanOrEqual(y[0]![1] - 2);
  }
});

test('Aparência 3: sem fim ou em hospedagem, o detalhe não mostra duração', async ({ page }) => {
  await abrir(page, '/viagens/praia/reservas');
  for (const [id, texto] of [
    ['museu', 'Museu'],
    ['hotel', 'Pousada'],
  ] as const) {
    await page.getByTestId(`abrir-reserva-${id}`).click();
    await expect(detalhe(page)).toContainText(texto);
    await expect(detalhe(page)).not.toContainText(/Duração|null|undefined/);
    await page.getByTestId('fechar-detalhe').click();
    await expect(detalhe(page)).toHaveCount(0);
  }
});

// ---------------------------------------------------------------------------------------------------------------------
test('Aparência 4: "Suas viagens" é um bloco de linhas com nome e período, as passadas no fim, a aberta marcada; a folha tem a altura do conteúdo', async ({
  page,
}) => {
  await page.clock.setFixedTime(AGORA);
  const PERIODOS = {
    andamento: '10 a 20 de junho de 2027',
    proxima: '1 a 10 de julho de 2027',
    passada: '1 a 10 de maio de 2027',
  };
  const m = await simularF14(page, (m) => {
    const ana = m.pessoa('Ana', 'ana');
    for (const q of ['passada', 'proxima', 'andamento'] as const)
      m.viagem({ id: q, nome: `Viagem ${q}`, criador: ana, ...DATAS[q] });
    m.entrarComo(ana);
  });
  await recuperacaoSimulada(page, true);
  const abrirFolha = async () => {
    await page.goto('/viagens/proxima');
    await page.getByTestId('trocar-viagem').click();
    await expect(page.getByTestId('ver-todas')).toBeVisible();
    await esperarParada(page);
  };
  /** A caixa pintada da folha, e se algo rola dentro dela. */
  const medir = () =>
    folha(page).evaluate((d) => {
      const c = [d, ...d.querySelectorAll('*')].find(
        (e) => !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(getComputedStyle(e).backgroundColor),
      )!;
      const r = c.getBoundingClientRect();
      return {
        altura: r.height,
        fundo: r.bottom,
        rola: [...d.querySelectorAll('*')].some((e) => {
          const o = getComputedStyle(e).overflowY;
          return (o === 'auto' || o === 'scroll') && e.scrollHeight > e.clientHeight + 1;
        }),
      };
    });
  await abrirFolha();
  const linhas = folha(page).locator('[data-testid^="viagem-"]');
  expect(await linhas.evaluateAll((es) => es.map((e) => (e as HTMLElement).dataset.testid))).toEqual([
    'viagem-andamento',
    'viagem-proxima',
    'viagem-passada',
  ]);
  await expect(
    folha(page)
      .locator('ul')
      .filter({ has: page.getByTestId('viagem-andamento') })
      .locator('li'),
    'um bloco só',
  ).toHaveCount(3);
  for (const [q, periodo] of Object.entries(PERIODOS)) {
    const l = folha(page).getByTestId(`viagem-${q}`);
    await expect(l).toContainText(`Viagem ${q}`);
    await expect(l).toContainText(periodo);
    expect((await caixa(l)).height, `${q}: linha compacta`).toBeLessThan(90);
    // O visto só na aberta.
    await expect(desenhos(l), q).toHaveCount(q === 'proxima' ? 1 : 0);
  }
  const fundo = (q: string) =>
    folha(page)
      .getByTestId(`viagem-${q}`)
      .evaluate((e) => {
        const g = new OffscreenCanvas(1, 1).getContext('2d')!;
        g.fillStyle = getComputedStyle(e).backgroundColor;
        g.fillRect(0, 0, 1, 1);
        return [...g.getImageData(0, 0, 1, 1).data];
      });
  const [aberta, outra] = [await fundo('proxima'), await fundo('andamento')];
  expect(aberta, 'fundo da aberta').not.toEqual(outra);
  expect(aberta[3], 'a aberta tem fundo').toBeGreaterThan(0);
  expect(aberta[2], 'azulado').toBeGreaterThan(aberta[0]!);
  await comAlca(page, folha(page), 'Suas viagens');

  const tres = await medir();
  expect(tres.rola, 'nada rola com poucas viagens').toBe(false);
  const alto = page.viewportSize()!.height;
  if (page.viewportSize()!.width < 900) expect(Math.abs(tres.fundo - alto), 'encostada embaixo').toBeLessThanOrEqual(1);
  expect(tres.altura).toBeLessThan(alto * 0.85);
  // Com uma viagem a menos, a folha encolhe.
  m.viagens.splice(
    m.viagens.findIndex((v) => v.id === 'passada'),
    1,
  );
  await abrirFolha();
  await expect(linhas).toHaveCount(2);
  expect((await medir()).altura).toBeLessThan(tres.altura - 30);
});

test('Aparência 4: a lista em / não muda: datas com barras, o papel e a quantidade de pessoas', async ({ page }) => {
  await abrir(page, '/viagens/praia');
  await page.getByTestId('trocar-viagem').click();
  await page.getByTestId('ver-todas').click();
  await expect(page.getByTestId('viagem-praia')).toContainText('criador');
  await expect(page.getByTestId('viagem-praia')).toContainText('10/01/2027 a 20/01/2027');
  await expect(page.getByTestId('viagem-praia')).toContainText(/3 pessoas/);
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Aparência 5 e 8: Grupo', () => {
  for (const quem of ['ana', 'bia'] as const)
    test(`Aparência 5: ${quem === 'ana' ? 'criadora' : 'membro'}: "3 pessoas", o papel de cada uma e a frase abaixo da lista`, async ({
      page,
    }) => {
      await abrir(page, '/viagens/praia/grupo', (m) => {
        const c = cena(m);
        m.entrarComo(c[quem]);
      });
      await expect(page.getByRole('heading', { name: '3 pessoas', exact: true })).toBeVisible();
      await expect(page.getByTestId('membro-ana')).toContainText('Criador da viagem');
      for (const id of ['bia', 'cris']) {
        await expect(page.getByTestId(`membro-${id}`)).toContainText('Membro');
        await expect(page.getByTestId(`membro-${id}`)).not.toContainText(/criador/i);
      }
      const lista = await caixa(page.getByTestId('lista-membros'));
      const frase = page.locator('p:visible').filter({ hasText: /^Você é/ });
      await expect(frase).toHaveCount(1);
      await expect(frase).toContainText(quem === 'ana' ? /criador/ : /membro/);
      await expect(frase).toContainText(/convidar/);
      expect((await caixa(frase)).y, 'a frase abaixo da lista').toBeGreaterThanOrEqual(lista.y + lista.height);
    });

  test('Aparência 8: a linha "Convidar alguém" na seção Convites; o link aparece logo abaixo dela, e os pendentes, depois', async ({
    page,
  }) => {
    let pendente = '';
    const m = await abrir(page, '/viagens/praia/grupo', (m) => {
      const { ana, praia } = cena(m);
      pendente = m.convite(praia, ana).id;
    });
    const secao = page.locator('section').filter({ has: page.getByTestId('convidar') });
    await expect(secao.getByRole('heading', { name: 'Convites', exact: true })).toBeVisible();
    const convidar = secao.getByTestId('convidar');
    await expect(convidar).toContainText('Convidar alguém');
    await expect(convidar).toContainText('Um link por pessoa, vale por 7 dias');
    await expect(desenhos(convidar), 'ícone e seta').toHaveCount(2);
    const texto = await caixa(convidar.getByText('Convidar alguém', { exact: true }));
    const [icone, seta] = [await caixa(desenhos(convidar).first()), await caixa(desenhos(convidar).last())];
    expect(icone.x + icone.width, 'ícone antes do texto').toBeLessThanOrEqual(texto.x);
    expect(seta.x, 'seta depois do texto').toBeGreaterThanOrEqual(texto.x + texto.width);
    await expect(secao.getByTestId(`convite-${pendente}`)).toBeVisible();

    await convidar.click();
    const link = secao.getByTestId('link-convite');
    await expect(link).toBeVisible();
    expect(await m.contarEnviadosDepois(/^POST .*\/convites$/)).toBe(1);
    const [l, k, p] = [await caixa(convidar), await caixa(link), await caixa(secao.getByTestId(`convite-${pendente}`))];
    expect(k.y, 'o link abaixo da linha').toBeGreaterThanOrEqual(l.y + l.height);
    expect(p.y, 'os pendentes depois do link').toBeGreaterThanOrEqual(k.y + k.height);
  });

  test('Aparência 8: quem não pode convidar não vê a linha; quem pode, vê', async ({ page }) => {
    const m = await abrir(page, '/viagens/praia/grupo', (m) => {
      const { bia, praia } = cena(m);
      praia.membrosConvidam = false;
      m.entrarComo(bia);
    });
    await expect(page.getByTestId('lista-membros')).toBeVisible();
    await expect(page.getByTestId('convidar')).toHaveCount(0);
    await expect(page.getByText('Convidar alguém')).toHaveCount(0);
    m.viagemPorId('praia')!.membrosConvidam = true;
    await page.reload();
    await expect(page.getByTestId('convidar')).toContainText('Convidar alguém');
  });

  test('Aparência 8: no computador, convidar não vira linha', async ({ page }) => {
    await abrir(page, '/admin/viagens/praia/grupo');
    await expect(page.getByTestId('convidar')).toBeVisible();
    await expect(page.getByTestId('convidar')).not.toContainText(/Convidar alguém|Um link por pessoa/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test('Aparência 6: viagem sem reservas e filtro sem resultado têm ícone, sem borda tracejada', async ({ page }) => {
  const semBordaComIcone = async (onde: string) => {
    const r = await page.getByTestId('reservas').evaluate((e) => {
      const todos = [e, ...e.querySelectorAll('*')].filter((x) => x.getClientRects().length);
      return {
        tracejadas: todos.filter((x) => {
          const c = getComputedStyle(x);
          return c.borderTopStyle === 'dashed' && parseFloat(c.borderTopWidth) > 0;
        }).length,
        icones: todos.filter((x) => x.tagName === 'svg').length,
      };
    });
    expect(r.tracejadas, `${onde}: borda tracejada`).toBe(0);
    expect(r.icones, `${onde}: ícone`).toBe(1);
  };
  const m = await abrir(page, '/viagens/praia/reservas', (m) => {
    cena(m);
    m.reservas = m.reservas.filter((r) => r.tipo === 'voo');
  });
  await page.getByTestId('filtro-hospedagem').click();
  await expect(page.locator('li[data-testid^="reserva-"]')).toHaveCount(0);
  await semBordaComIcone('filtro sem resultado');
  m.reservas = [];
  await page.reload();
  await expect(page.getByTestId('reservas')).toContainText(/computador/);
  await semBordaComIcone('viagem sem reservas');
});

// ---------------------------------------------------------------------------------------------------------------------
test('Aparência 7: "Sua conta" tem a alça no iPhone, e não no computador', async ({ page }) => {
  await abrir(page, '/viagens/praia');
  await abrirConta(page);
  await comAlca(page, folha(page), 'Sua conta');
  await page.goto('/admin/viagens/praia');
  await abrirConta(page);
  expect(await larguraDaAlca(folha(page)), 'no computador').toBe(0);
});
