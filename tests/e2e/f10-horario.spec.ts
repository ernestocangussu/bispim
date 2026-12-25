import type { Page } from '@playwright/test';
import { abrirDias, abrirLugares, barra, caixa, cartao, D, dialogoDias, semCamada, VISITAR } from './f10-apoio';
import { TELAS, TERCA_FECHADA, type Tela } from './f10-horario-apoio';
import { esperarLeitura } from './f16-navegar';
import { expect, test } from './helpers';

// F10, PR 4, na tela (C55 a C57), com a API simulada: o horário de cada dia nas quatro telas, "fechado" no diálogo dos dias e
// o crédito. A leitura do texto, caso a caso: tests/scripts/f10-horario.test.ts; larguras, letra e temas:
// f10-horario-largura.spec.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });

const pular = (computador: boolean, perfil: string) =>
  test.skip((perfil === 'desktop') !== computador, computador ? 'tela do computador' : 'tela do iPhone');

const FECHADO = 'Fechado neste dia';
const TIPO = 'Tipo e localização: Geoapify, © OpenStreetMap';
const AVISO =
  'Tipo, localização e horário: Geoapify, © OpenStreetMap. Horários podem mudar, principalmente em feriados.';
const credito = (page: Page) => page.getByTestId('credito-osm').filter({ visible: true });
const horario = (page: Page, id: string, b: string) =>
  page.getByTestId(`horario-lugar-${id}-${b}`).filter({ visible: true });
/** Todos os horários na tela: `{id}-{bloco}` → o texto que se vê. */
const horarios = (page: Page) =>
  page.locator('[data-testid^="horario-lugar-"]').evaluateAll((es) =>
    Object.fromEntries(
      es
        .filter((e) => e.getClientRects().length > 0)
        .map((e) => {
          const copia = e.cloneNode(true) as HTMLElement;
          for (const x of copia.querySelectorAll('.so-leitor')) x.remove();
          const texto = copia.textContent.replace(/\s+/g, ' ').trim();
          return [(e as HTMLElement).dataset.testid!.replace('horario-lugar-', ''), texto];
        }),
    ),
  );

for (const tela of TELAS)
  test.describe(tela.nome, () => {
    test.beforeEach(({ page: _ }, info) => pular(tela.computador, info.project.name));

    test('C55: cada dia mostra o horário daquele dia, também fora da viagem; sem dia, sem horário ou sem leitura, nada', async ({
      page,
    }) => {
      const { terca, aberto, fora } = tela;
      const dias = [terca, aberto];
      await tela.abrir(page, (_, lugar) => {
        lugar('museu', TERCA_FECHADA, [terca, aberto, fora]);
        lugar('almoco', 'Mo-Sa 12:00-15:00,18:00-22:00', [aberto]);
        lugar('bar', '18:00-02:00', [aberto]);
        lugar('posto', '24/7', [aberto]);
        lugar('obra', 'closed', dias);
        lugar('sem', null, dias);
        lugar('ilegivel', 'Mo-Su 10:00+', dias);
        lugar('epoca', 'Dec 10:00-12:00', dias);
        lugar('solto', '24/7', []);
      });
      await expect(cartao(page, 'epoca', aberto).filter({ visible: true })).toBeVisible();
      await expect(horario(page, 'museu', aberto)).toBeVisible();
      expect(await horarios(page)).toEqual({
        [`museu-${terca}`]: FECHADO,
        [`museu-${aberto}`]: '9:30–18:30',
        [`museu-${fora}`]: '9:30–18:30',
        [`almoco-${aberto}`]: '12:00–15:00 e 18:00–22:00',
        [`bar-${aberto}`]: '18:00–2:00',
        [`posto-${aberto}`]: 'Aberto 24 horas',
        [`obra-${terca}`]: FECHADO,
        [`obra-${aberto}`]: FECHADO,
      });
      // Dentro da linha do lugar; fechado tem ícone, e não só a cor.
      const linha = cartao(page, 'museu', terca).filter({ visible: true });
      await expect(linha.getByTestId(`horario-lugar-museu-${terca}`).locator('svg')).toBeVisible();
      if (tela.nome.endsWith('Lugares')) await expect(cartao(page, 'solto', VISITAR)).toBeVisible();
    });

    test('C57: o aviso acompanha o horário na tela; sem nenhum horário visível, o crédito de antes, ou nenhum', async ({
      page,
    }) => {
      const m = await tela.abrir(page, (_, lugar) => {
        lugar('museu', TERCA_FECHADA, [tela.aberto], { tipoLugar: 'museu' });
        lugar('solto', '24/7', []);
      });
      const museu = m.lugarPorId('museu')!;
      const reler = async () => {
        await esperarLeitura(page);
        await page.reload();
        await expect(cartao(page, 'museu', museu.dias[0]!).filter({ visible: true })).toBeVisible();
        await esperarLeitura(page);
      };
      await expect(credito(page)).toHaveCount(1);
      await expect(credito(page)).toHaveText(AVISO);
      const links = await credito(page)
        .locator('a')
        .evaluateAll((es) => es.map((e) => e.getAttribute('href')));
      expect(links).toEqual(['https://www.geoapify.com/', 'https://www.openstreetmap.org/copyright']);

      // Horário que não se lê: não aparece, e o aviso também não. O do lugar sem dia não conta.
      museu.horario = 'Mo-Su 10:00+';
      await reler();
      await expect(credito(page)).toHaveText(TIPO);
      museu.tipoLugar = null;
      await reler();
      await expect(credito(page)).toHaveCount(0);

      // Só "Fechado neste dia", e nenhum tipo: também vem do mapa e também pode mudar.
      Object.assign(museu, { horario: TERCA_FECHADA, dias: [tela.terca] });
      await reler();
      await expect(horario(page, 'museu', tela.terca)).toBeVisible();
      await expect(credito(page)).toHaveText(AVISO);
    });
  });

// ---------------------------------------------------------------------------------------------------------------------
for (const tela of TELAS.filter((t: Tela) => !t.computador))
  test(`C55: ${tela.nome}: tocar no lugar, também no horário, abre o Google Maps; o leitor de tela lê o horário junto do nome`, async ({
    page,
  }, info) => {
    pular(false, info.project.name);
    const fora: string[] = [];
    await page.context().route(/^https?:\/\/(?!localhost[:/])/, (r) => {
      fora.push(r.request().url());
      return r.fulfill({ status: 200, contentType: 'text/html', body: '<title>Mapa</title>' });
    });
    const m = await tela.abrir(page, (_, lugar) => lugar('museu', TERCA_FECHADA, [tela.terca, tela.aberto]));
    for (const [dia, texto] of [
      [tela.terca, /Lugar museu.*Fechado neste dia/s],
      [tela.aberto, /Lugar museu.*9:30.18:30/s],
    ] as const) {
      const link = cartao(page, 'museu', dia).filter({ visible: true }).getByTestId('ver-no-maps');
      await expect(link).toHaveAccessibleName(texto);
      const [aba] = await Promise.all([page.context().waitForEvent('page'), horario(page, 'museu', dia).click()]);
      await aba.waitForLoadState();
      expect(fora.at(-1)).toBe(new URL(m.lugarPorId('museu')!.mapsLink).href);
      await aba.close();
    }
    expect(fora).toHaveLength(2);
  });

// ---------------------------------------------------------------------------------------------------------------------
test('C56: no diálogo dos dias, "fechado" só nas caixas dos dias em que o lugar fecha, e elas continuam marcáveis', async ({
  page,
}, info) => {
  pular(true, info.project.name);
  const { m } = await abrirLugares(page, {
    vazia: true,
    mais: (m, v) => {
      const ana = m.pessoas.get('ana')!;
      const lugar = (id: string, horario: string | undefined, dias: string[]) =>
        m.lugar(v, ana, { id, nome: `Lugar ${id}`, mapsLink: barra(`0x7${id.length}:0x8`), dias, horario });
      // De domingo, 7, a quarta, 10/02; 16/02, outra terça, e 12/02, sexta, ficam fora da viagem.
      lugar('museu', TERCA_FECHADA, [D(8), D(12), D(16)]);
      lugar('loja-aa', 'Mo,We 10:00-17:00', []);
      lugar('sem', undefined, []);
      lugar('ilegivel', 'Mo-Su 10:00+', []);
    },
  });
  /** Os dias do diálogo que dizem "fechado", pelo que o leitor de tela recebe e pelo que se vê. */
  const fechados = async () => {
    const r: string[] = [];
    for (const c of await dialogoDias(page).locator('input[type=checkbox]').all()) {
      const visto = await c.evaluate((e) => (e as HTMLInputElement).labels?.[0]?.innerText ?? '');
      const dia = await c.evaluate((e) => e.closest<HTMLElement>('[data-testid^="dia-opcao-"]')!.dataset.testid!);
      const nome = /fechado/i.test(visto) ? /fechado/i : /^(?!.*fechado)/i;
      await expect(c, dia).toHaveAccessibleName(nome);
      await expect(c, dia).toBeEnabled();
      if (/fechado/i.test(visto)) r.push(dia.replace('dia-opcao-', ''));
    }
    return r;
  };
  const casos: [string, string, string[]][] = [
    ['loja-aa', VISITAR, [D(7), D(9)]],
    ['sem', VISITAR, []],
    ['ilegivel', VISITAR, []],
    ['museu', D(8), [D(9), D(16)]],
  ];
  for (const [id, b, esperado] of casos) {
    await abrirDias(page, id, b);
    expect(await fechados(), id).toEqual(esperado);
    if (id !== 'museu') {
      await page.keyboard.press('Escape');
      await semCamada(page);
    }
  }
  // Marcar o dia fechado, e tirar o outro, que já estava marcado.
  await expect(caixa(dialogoDias(page), D(16))).toBeChecked();
  await caixa(dialogoDias(page), D(9)).check();
  await caixa(dialogoDias(page), D(16)).uncheck();
  await page.getByTestId('salvar-dias').click();
  await semCamada(page);
  expect(m.lugarPorId('museu')!.dias).toEqual([D(8), D(9), D(12)]);
  await expect(horario(page, 'museu', D(9))).toContainText(FECHADO);
});

// ---------------------------------------------------------------------------------------------------------------------
/** A tela Lugares só com este lugar, em "Para visitar" e sem tipo: o crédito só pode vir do diálogo. */
const soUm = (page: Page, horario: string, dataFim?: string) =>
  abrirLugares(page, {
    vazia: true,
    ...(dataFim ? { dataFim } : {}),
    mais: (m, v) =>
      m.lugar(v, m.pessoas.get('ana')!, {
        id: 'museu',
        nome: 'Museu do Farol',
        mapsLink: barra('0x73:0x8'),
        dias: [],
        horario,
      }),
  });

test('C57 (P432): no diálogo dos dias, com algum "fechado", o aviso aparece no fim da lista, e chega-se a ele rolando', async ({
  page,
}, info) => {
  pular(true, info.project.name);
  // 22 dias: a lista rola.
  await soUm(page, TERCA_FECHADA, D(28));
  await expect(cartao(page, 'museu', VISITAR)).toBeVisible();
  await expect(credito(page), 'atrás, nenhum horário nem tipo').toHaveCount(0);
  await abrirDias(page, 'museu', VISITAR);
  const aviso = dialogoDias(page).getByTestId('credito-osm');
  await expect(aviso).toHaveText(AVISO);
  await expect(aviso).not.toBeInViewport();
  await caixa(dialogoDias(page), D(9)).hover();
  await page.mouse.wheel(0, 5000);
  await expect(aviso).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await semCamada(page);
  await expect(credito(page), 'fechado o diálogo, o aviso sai').toHaveCount(0);
});

test('C57 (P432): no diálogo dos dias, sem nenhum dia fechado na viagem, o aviso não aparece', async ({
  page,
}, info) => {
  pular(true, info.project.name);
  // A viagem vai de domingo a quarta: o lugar só fecha em dias de fora dela.
  await soUm(page, 'Su-We 10:00-17:00');
  await abrirDias(page, 'museu', VISITAR);
  await expect(caixa(dialogoDias(page), D(10))).toBeVisible();
  await expect(dialogoDias(page)).not.toContainText(/fechado|podem mudar/i);
  await expect(page.getByTestId('credito-osm')).toHaveCount(0);
});
