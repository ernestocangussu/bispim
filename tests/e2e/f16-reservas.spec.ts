import type { Page } from '@playwright/test';
import { LISTA, simularF03, TIPOS_RESERVA, type MundoF03, type Ponta } from './f03-tela-apoio';
import { LER, LER_ORDEM } from './f10-apoio';
import { LER_TEMPOS } from './f12-trechos-apoio';
import { vigiarTela, vistos } from './f14-correcoes-apoio';
import { SEM_REDE, VIAGENS } from './f14-tela-apoio';
import { descoberto, irEVoltar, recuperacaoSimulada, rolagem } from './f16-apoio';
import { abrirConta, abrirReserva, esperarLeitura, esperarParada, irParaGrupo } from './f16-navegar';
import { semFundo } from './f20-fundo';
import { expect, test } from './helpers';

// F16, PR 2a: aba Reservas do iPhone (C14, C19, C20, C22, B4) e a lista de anexos (abrir: f16-anexos.spec.ts). API simulada, nos três perfis.
// Os tipos de cada filtro, caso a caso: tests/scripts/f16-filtros.test.ts. Endereços e abas: f16-abas.spec.ts.

test.use({ serviceWorkers: 'block' });

const SP = 'America/Sao_Paulo';
/** Todo pedido à API, contado pelo que a página enviou (I01, P193). */
const API = /^\w+ \/api\//;
const VOO = {
  inicio: { local: '2027-01-14T22:00', fuso: SP },
  fim: { local: '2027-01-15T11:00', fuso: 'Europe/Lisbon' },
};

/** Ana criou a Praia, com Bia e Cris. Uma reserva completa (voo) e uma só com o obrigatório (museu). */
function cena(m: MundoF03) {
  const ana = m.pessoa('Ana', 'ana');
  const bia = m.pessoa('Bia', 'bia');
  const cris = m.pessoa('Cris', 'cris');
  const praia = m.viagem({ id: 'praia', nome: 'Praia', criador: ana, outros: [bia, cris] });
  const voo = m.reserva(praia, bia, {
    id: 'voo',
    titulo: 'Ida do grupo',
    tipo: 'voo',
    ...VOO,
    origem: 'Aeroporto A',
    destino: 'Aeroporto B',
    localizador: 'QWE789',
    detalhes: 'Despachar a mala\nAssento 12A',
    pessoas: ['ana', 'bia'],
  });
  m.anexo(voo, bia, 'bilhete.pdf', Buffer.alloc(200 * 1024));
  m.anexo(voo, bia, 'mapa.png', Buffer.alloc(3 * 1024 * 1024));
  m.reserva(praia, ana, {
    id: 'museu',
    titulo: 'Museu',
    tipo: 'atracao',
    inicio: { local: '2027-01-16T10:00', fuso: 'Europe/Lisbon' },
  });
  m.entrarComo(ana);
  return { ana, bia, cris, praia };
}
async function abrir(
  page: Page,
  preparo: (m: MundoF03) => void = (m) => void cena(m),
  caminho = '/viagens/praia/reservas',
) {
  const m = await simularF03(page, preparo);
  await recuperacaoSimulada(page, true);
  await page.goto(caminho);
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
  await esperarLeitura(page);
  return m;
}
const detalhe = (page: Page) => page.getByTestId('detalhe-reserva');
const cartao = (page: Page, id: string) => page.getByTestId(`reserva-${id}`);
/** Ids dos cartões à vista, na ordem da tela. */
const naTela = (page: Page) =>
  page
    .getByTestId('reservas')
    .locator('li[data-testid^="reserva-"]')
    .evaluateAll((es) => es.map((e) => (e as HTMLElement).dataset.testid!.slice('reserva-'.length)));

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C14: o cartão', () => {
  for (const zona of ['America/Sao_Paulo', 'Pacific/Auckland', 'Pacific/Pago_Pago'])
    test.describe(() => {
      test.use({ timezoneId: zona });
      test(`C14/B4: aparelho em ${zona}: tipo, dia e hora locais com a sigla, +1, título, trajeto, para quem e anexos`, async ({
        page,
      }) => {
        // [id, tipo, pontas, o que o horário diz, o dia local do início]
        const CASOS: [string, string, string, { inicio: Ponta; fim?: Ponta }, string, string][] = [
          ['ida', 'voo', 'Voo', VOO, '22:00 BRT → 11:00 WET +1', 'qui, 14 de jan'],
          [
            'trem',
            'trem',
            'Trem',
            {
              inicio: { local: '2027-01-17T23:30', fuso: 'Europe/Paris' },
              fim: { local: '2027-01-18T00:20', fuso: 'Europe/Paris' },
            },
            '23:30 CET → 00:20 CET +1',
            'dom, 17 de jan',
          ],
          [
            'jantar',
            'restaurante',
            'Restaurante',
            {
              inicio: { local: '2027-01-18T20:00', fuso: 'Europe/London' },
              fim: { local: '2027-01-18T22:00', fuso: 'Europe/London' },
            },
            '20:00 GMT → 22:00 GMT',
            'seg, 18 de jan',
          ],
          [
            'cedo',
            'atracao',
            'Atração',
            { inicio: { local: '2027-01-19T00:10', fuso: 'Asia/Tokyo' } },
            '00:10 GMT+9',
            'ter, 19 de jan',
          ],
          [
            'hotel',
            'hospedagem',
            'Hospedagem',
            {
              inicio: { local: '2027-01-15T15:00', fuso: 'Europe/Lisbon' },
              fim: { local: '2027-01-19T11:00', fuso: 'Europe/Lisbon' },
            },
            '15:00 WET → 11:00 WET +4',
            'sex, 15 de jan',
          ],
          // B4/P111: início e fim de dia todo no mesmo dia dizem "Dia todo" uma vez só.
          [
            'feira',
            'evento',
            'Evento',
            {
              inicio: { local: '2027-01-20', fuso: 'Europe/London' },
              fim: { local: '2027-01-20', fuso: 'Europe/London' },
            },
            'Dia todo',
            'qua, 20 de jan',
          ],
          [
            'livre',
            'outro',
            'Outro',
            { inicio: { local: '2027-01-21', fuso: 'Pacific/Auckland' } },
            'Dia todo',
            'qui, 21 de jan',
          ],
        ];
        await abrir(page, (m) => {
          const { ana, praia } = cena(m);
          m.reservas = [];
          for (const [id, tipo, , pontas] of CASOS)
            m.reserva(praia, ana, { id, tipo, titulo: `Título ${id}`, ...pontas });
          Object.assign(m.porId('ida')!, { origem: 'Aeroporto A', destino: 'Aeroporto B', pessoas: ['ana', 'bia'] });
          m.porId('jantar')!.pessoas = ['cris'];
          m.anexo(m.porId('ida')!, ana, 'a.pdf');
          m.anexo(m.porId('ida')!, ana, 'b.pdf');
          m.anexo(m.porId('trem')!, ana, 'c.pdf');
        });
        for (const [id, , rotulo, , horario, dia] of CASOS) {
          await expect(page.getByTestId(`horario-${id}`), id).toHaveText(horario);
          // O tipo está no título do bloco, e não escrito de novo na linha (aparência do 2a, item 2).
          const bloco = page
            .getByTestId('reservas')
            .locator('section')
            .filter({ has: cartao(page, id) });
          await expect(bloco.getByRole('heading', { name: rotulo, exact: true }), id).toBeVisible();
          await expect(cartao(page, id), id).not.toContainText(rotulo);
          await expect(cartao(page, id), id).toContainText(dia);
          await expect(cartao(page, id), id).toContainText(`Título ${id}`);
        }
        await expect(cartao(page, 'ida')).toContainText(/Aeroporto A\s*→\s*Aeroporto B/);
        // Para quem: só quando não é o grupo todo.
        await expect(page.getByTestId('para-quem-ida')).toContainText(/Ana.*Bia/);
        await expect(page.getByTestId('para-quem-ida')).not.toContainText('Cris');
        await expect(page.getByTestId('para-quem-jantar')).toContainText('Cris');
        for (const id of ['trem', 'hotel', 'feira'])
          await expect(page.getByTestId(`para-quem-${id}`), id).toHaveCount(0);
        // Número de anexos.
        for (const [id, rotulo, n] of [
          ['ida', '2 anexos', '2'],
          ['trem', '1 anexo', '1'],
        ] as const) {
          const clipe = cartao(page, id).locator('[role="img"]');
          await expect(clipe, id).toHaveAccessibleName(rotulo);
          await expect(clipe, id).toHaveText(n);
          await expect(clipe, id).toBeVisible();
        }
        await expect(cartao(page, 'hotel').locator('[role="img"]')).toHaveCount(0);
        // O detalhe diz os mesmos horários.
        await page.getByTestId('abrir-reserva-ida').click();
        for (const t of ['22:00 BRT', 'qui, 14 de jan', '11:00 WET', 'sex, 15 de jan'])
          await expect(detalhe(page)).toContainText(t);
        await page.getByTestId('fechar-detalhe').click();
        await expect(detalhe(page)).toHaveCount(0);
        await page.getByTestId('abrir-reserva-feira').click();
        await expect(detalhe(page)).toContainText('qua, 20 de jan');
        expect(
          (await detalhe(page).innerText()).match(/Dia todo/g),
          'B4: "Dia todo" uma vez só no detalhe',
        ).toHaveLength(1);
      });
    });

  test('C14: ex-membro em "para quem" aparece como tal (F03, esclarecimento 4)', async ({ page }) => {
    await abrir(page, (m) => {
      cena(m).praia.ativos = ['ana', 'cris'];
    });
    await expect(page.getByTestId('para-quem-voo')).toContainText('Bia (saiu da viagem)');
    await page.getByTestId('abrir-reserva-voo').click();
    await expect(detalhe(page)).toContainText('Bia (saiu da viagem)');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C19: filtros na tela', () => {
  const FILTROS = ['todas', 'transporte', 'hospedagem', 'passeios'];
  const marcado = async (page: Page, qual: string) => {
    for (const f of FILTROS)
      await expect(page.getByTestId(`filtro-${f}`), f).toHaveAttribute('aria-pressed', String(f === qual));
  };

  test('C19: começa em Todas; cada filtro mostra os seus tipos; somados dão todas; nenhum pedido novo', async ({
    page,
  }) => {
    const m = await abrir(page, (m) => {
      const { ana, praia } = cena(m);
      m.reservas = [];
      for (const tipo of [...TIPOS_RESERVA].reverse())
        m.reserva(praia, ana, {
          id: tipo,
          tipo,
          titulo: `Um ${tipo}`,
          inicio: { local: '2027-01-12T10:00', fuso: SP },
        });
    });
    await marcado(page, 'todas');
    const pedidos = m.contarEnviados(API);
    expect(await naTela(page)).toEqual([...TIPOS_RESERVA]);
    const somados: string[] = [];
    for (const [f, tipos] of [
      ['transporte', ['voo', 'trem', 'onibus', 'traslado']],
      ['hospedagem', ['hospedagem']],
      ['passeios', ['evento', 'atracao', 'restaurante', 'outro']],
    ] as const) {
      await page.getByTestId(`filtro-${f}`).click();
      await marcado(page, f);
      await expect.poll(() => naTela(page), f).toEqual([...tipos]);
      somados.push(...tipos);
    }
    expect(somados.sort()).toEqual([...TIPOS_RESERVA].sort());
    await page.getByTestId('filtro-todas').click();
    await expect.poll(() => naTela(page)).toEqual([...TIPOS_RESERVA]);
    expect(await m.contarEnviadosDepois(API), 'filtrar não pede nada ao servidor').toBe(pedidos);
  });

  test('C19: o filtro escolhido continua depois de abrir e fechar o detalhe, trocar de aba e reler', async ({
    page,
  }) => {
    const m = await abrir(page);
    await page.getByTestId('filtro-transporte').click();
    await expect.poll(() => naTela(page)).toEqual(['voo']);
    await page.getByTestId('abrir-reserva-voo').click();
    await page.goBack();
    await expect(detalhe(page)).toHaveCount(0);
    await irParaGrupo(page);
    await page.getByTestId('aba-reservas').click();
    const lidas = m.contar(LISTA);
    await page.getByTestId('atualizar').click();
    await expect.poll(() => m.contar(LISTA)).toBeGreaterThan(lidas);
    await marcado(page, 'transporte');
    expect(await naTela(page)).toEqual(['voo']);
  });

  test('Esclarecimento 3: filtro sem resultado diz que não há nada desse tipo; os filtros continuam', async ({
    page,
  }) => {
    await abrir(page);
    await page.getByTestId('filtro-hospedagem').click();
    expect(await naTela(page)).toEqual([]);
    await expect(page.getByTestId('reservas')).toContainText(/(nada|nenhum).*tipo/i);
    await page.getByTestId('filtro-todas').click();
    await expect.poll(() => naTela(page)).toEqual(['voo', 'museu']);
  });

  test('Esclarecimento 3: viagem sem reservas diz que elas são criadas no computador, sem filtros', async ({
    page,
  }) => {
    await abrir(page, (m) => {
      cena(m);
      m.reservas = [];
    });
    await expect(page.getByTestId('reservas')).toContainText(/computador/i);
    for (const f of FILTROS) await expect(page.getByTestId(`filtro-${f}`), f).toHaveCount(0);
  });

  test('A lista de reservas falha ao abrir → mensagem, e não "sem reservas"; atualizar traz as reservas', async ({
    page,
  }) => {
    await semFundo(page);
    const m = await abrir(page, (m) => {
      cena(m);
      m.regra(LISTA, SEM_REDE);
    });
    const falha = 'Não foi possível carregar as reservas';
    await expect(page.getByTestId('reservas')).toContainText(falha);
    await expect(page.getByTestId('reservas')).not.toContainText(/computador/i);
    await page.getByTestId('atualizar').click();
    await expect(cartao(page, 'voo')).toBeVisible();
    await expect(page.getByTestId('reservas')).not.toContainText(falha);
    expect(await m.contarEnviadosDepois(LISTA)).toBe(2);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C20: o detalhe', () => {
  test('C20: mostra todos os campos preenchidos, e quem cadastrou', async ({ page }) => {
    await abrir(page);
    await page.getByTestId('abrir-reserva-voo').click();
    await expect(detalhe(page)).toBeVisible();
    await expect(detalhe(page)).toHaveJSProperty('tagName', 'DIALOG');
    for (const t of [
      'Voo',
      'Ida do grupo',
      /Aeroporto A\s*→\s*Aeroporto B/,
      'QWE789',
      '22:00 BRT',
      'qui, 14 de jan',
      '11:00 WET',
      'sex, 15 de jan',
      'bilhete.pdf',
      'mapa.png',
      /Para quem\s*Ana\s*(,|e)\s*Bia/,
      'Despachar a mala',
      'Assento 12A',
      /Cadastrada por\s*Bia/,
    ])
      await expect(detalhe(page)).toContainText(t);
    // Os detalhes mantêm a quebra de linha.
    expect(await detalhe(page).innerText()).toMatch(/Despachar a mala\s*\n\s*Assento 12A/);
  });

  test('C20: o que não foi preenchido não aparece: sem localizador, trajeto, fim, detalhes nem anexos', async ({
    page,
  }) => {
    await abrir(page);
    await page.getByTestId('abrir-reserva-museu').click();
    await expect(detalhe(page)).toContainText('Museu');
    await expect(detalhe(page)).toContainText('10:00 WET');
    await expect(detalhe(page)).toContainText(/Cadastrada por\s*Ana/);
    await expect(page.getByTestId('copiar-localizador')).toHaveCount(0);
    await expect(detalhe(page)).not.toContainText(/Localizador|→|null|undefined|Fim|Detalhes/);
  });

  test('C20: Copiar põe o localizador na área de transferência e confirma', async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __copiado?: string };
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: (t: string) => {
            w.__copiado = t;
            return Promise.resolve();
          },
        },
      });
    });
    await abrir(page);
    await page.getByTestId('abrir-reserva-voo').click();
    await expect(page.getByTestId('copiar-localizador')).toContainText('Copiar');
    await page.getByTestId('copiar-localizador').click();
    await expect(detalhe(page)).toContainText(/Copiado/i);
    expect(await page.evaluate(() => (window as unknown as { __copiado?: string }).__copiado)).toBe('QWE789');
    await expect(detalhe(page)).toBeVisible();
  });

  test('C20/C37/C7: copiar falha → mensagem descoberta no detalhe, sem "Copiado"; se falha depois de fechar, nenhuma', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __falhar: () => void };
      const rejeitar: (() => void)[] = [];
      w.__falhar = () => rejeitar.splice(0).forEach((f) => f());
      const writeText = () =>
        new Promise<void>((_, nao) => rejeitar.push(() => nao(new DOMException('simulado', 'NotAllowedError'))));
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    });
    const falhar = () => page.evaluate(() => (window as unknown as { __falhar: () => void }).__falhar());
    await abrir(page);
    await page.getByTestId('abrir-reserva-voo').click();
    await page.getByTestId('copiar-localizador').click();
    await falhar();
    await expect(page.getByTestId('erro')).toHaveCount(1);
    await descoberto(page.getByTestId('erro'), 'erro de copiar');
    await expect(detalhe(page)).not.toContainText(/Copiado/i);
    await expect(detalhe(page)).toContainText('QWE789');
    await page.getByTestId('copiar-localizador').click();
    await page.getByTestId('fechar-detalhe').click();
    await expect(detalhe(page)).toHaveCount(0);
    await vigiarTela(page);
    await falhar();
    await page.waitForTimeout(400);
    expect((await vistos(page)).mensagens.filter((t) => t.startsWith('erro'))).toEqual([]);
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });

  for (const [como, fechar] of [
    ['voltar', (page: Page) => page.goBack()],
    ['X', (page: Page) => page.getByTestId('fechar-detalhe').click()],
    ['Esc', (page: Page) => page.keyboard.press('Escape')],
  ] as const)
    test(`C20: ${como} fecha só o detalhe e mantém a aba e a rolagem; o foco volta ao cartão`, async ({ page }) => {
      const m = await abrir(
        page,
        (m) => {
          const { ana, praia } = cena(m);
          for (let i = 0; i < 25; i++)
            m.reserva(praia, ana, {
              id: `p${i}`,
              tipo: 'evento',
              titulo: `Passeio ${i}`,
              inicio: { local: '2027-01-12T10:00', fuso: SP },
            });
        },
        '/viagens/praia/reservas',
      );
      const alvo = page.getByTestId('abrir-reserva-p18');
      await alvo.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      const antes = await rolagem(page);
      expect(antes, 'a página rolou').toBeGreaterThan(200);
      const pedidos = m.contarEnviados(API);
      await alvo.click();
      await expect(detalhe(page)).toContainText('Passeio 18');
      await expect(page).toHaveURL(/\/viagens\/praia\/reservas\?reserva=p18$/);
      await fechar(page);
      await expect(detalhe(page)).toHaveCount(0);
      await expect(page).toHaveURL(/\/viagens\/praia\/reservas$/);
      await expect(page.getByTestId('aba-reservas')).toHaveAttribute('aria-current', 'page');
      await expect.poll(() => rolagem(page)).toBe(antes);
      await expect(alvo).toBeInViewport();
      await expect(alvo).toBeFocused();
      expect(await m.contarEnviadosDepois(API), 'abrir e fechar não pede nada').toBe(pedidos);
    });

  test('Diálogos: com o detalhe aberto o foco fica preso nele, e o que está atrás não recebe toque', async ({
    page,
  }) => {
    await abrir(page);
    await page.getByTestId('abrir-reserva-voo').click();
    await expect(detalhe(page)).toBeVisible();
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="detalhe-reserva"]'))).toBe(true);
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      const fora = await page.evaluate(() => {
        const e = document.activeElement;
        return !!e && e !== document.body && !e.closest('[data-testid="detalhe-reserva"]');
      });
      expect(fora, `Tab ${i + 1}`).toBe(false);
    }
    await expect(page.getByTestId('aba-grupo').click({ timeout: 800 })).rejects.toThrow();
    await expect(page).toHaveURL(/\?reserva=voo$/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C22 e a lista de anexos', () => {
  const ESCRITA = [
    'nova-reserva',
    'salvar-reserva',
    'campo-titulo',
    'nova-viagem',
    'opcoes-viagem',
    'editar-viagem',
    'excluir-viagem',
    'trocar-capa',
    'visor-anexo',
  ];
  const PREFIXOS = ['editar-reserva-', 'excluir-reserva-', 'anexar-', 'apagar-anexo-', 'baixar-anexo-'];
  const nadaDeEscrita = async (page: Page, onde: string) => {
    for (const id of ESCRITA) await expect(page.getByTestId(id), `${onde}: ${id}`).toHaveCount(0);
    for (const p of PREFIXOS) await expect(page.locator(`[data-testid^="${p}"]`), `${onde}: ${p}`).toHaveCount(0);
    // E por texto, caso um controle tenha outro nome.
    const controles = await page
      .locator('button:visible, a:visible, input:visible, [role="button"]:visible')
      .evaluateAll((es) => es.map((e) => `${e.getAttribute('aria-label') ?? ''} ${e.textContent ?? ''}`.trim()));
    expect(
      controles.filter((t) => /nova reserva|\b(criar|editar|excluir|anexar|apagar|baixar|abrir arquivo)\b/i.test(t)),
      onde,
    ).toEqual([]);
    await expect(page.locator('input[type="file"]'), onde).toHaveCount(0);
  };

  for (const quem of ['criadora', 'autora da reserva'] as const)
    test(`C22: ${quem}: nem na aba, nem no detalhe, nem no Grupo há criar, editar, excluir, anexar ou apagar`, async ({
      page,
    }) => {
      const m = await abrir(page, (m) => {
        const { bia } = cena(m);
        if (quem !== 'criadora') m.entrarComo(bia);
      });
      await expect(cartao(page, 'voo')).toBeVisible();
      await nadaDeEscrita(page, 'Reservas');
      await page.getByTestId('abrir-reserva-voo').click();
      await expect(detalhe(page)).toBeVisible();
      await nadaDeEscrita(page, 'detalhe');
      await page.getByTestId('fechar-detalhe').click();
      await expect(detalhe(page)).toHaveCount(0);
      await irParaGrupo(page);
      await nadaDeEscrita(page, 'Grupo');
      expect(await m.contarEnviadosDepois(/^(POST|PATCH|DELETE) /)).toBe(0);
    });

  test('Anexos: nome, tamanho e Abrir, sem o aviso do computador; tocar na linha, fora do botão, não abre, não baixa e não pede nada', async ({
    page,
  }) => {
    const m = await abrir(page);
    await page.getByTestId('abrir-reserva-voo').click();
    const anexos = m.porId('voo')!.anexos;
    await expect(page.getByTestId(`anexo-${anexos[0]!.id}`)).toContainText(/bilhete\.pdf\s*200 KB/);
    await expect(page.getByTestId(`anexo-${anexos[1]!.id}`)).toContainText(/mapa\.png\s*3(,0)? MB/);
    await expect(detalhe(page)).not.toContainText(/computador/i);
    let baixou = 0;
    page.on('download', () => baixou++);
    page.context().on('page', () => baixou++);
    const pedidos = m.contarEnviados(API);
    for (const a of anexos) {
      const linha = page.getByTestId(`anexo-${a.id}`);
      // O único controle da linha é o Abrir (o que ele faz: f16-anexos.spec.ts).
      await expect(linha.locator('button, a, [role="button"], [tabindex]')).toHaveCount(1);
      await expect(linha.getByTestId(`abrir-anexo-${a.id}`)).toBeVisible();
      await linha.getByText(a.nome).click();
    }
    await page.waitForTimeout(400);
    expect(baixou).toBe(0);
    expect(m.contarEnviados(API), 'nenhum pedido').toBe(pedidos);
    await expect(page.getByTestId('visor-anexo')).toHaveCount(0);
    await expect(detalhe(page)).toBeVisible();
    await expect(page).toHaveURL(/\/viagens\/praia\/reservas\?reserva=voo$/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C38, C37: releitura com as telas novas', () => {
  const comRelogio = async (page: Page, caminho = '/viagens/praia/reservas') => {
    await page.clock.install({ time: new Date('2027-01-11T12:00:00-03:00') });
    return abrir(page, undefined, caminho);
  };
  const fora = (page: Page, segundos: number, fazer: () => void) =>
    irEVoltar(page, async () => {
      fazer();
      await page.clock.fastForward(segundos * 1000);
    });

  test('C38: com o detalhe aberto, a mudança feita em outro aparelho aparece nele, sem fechá-lo', async ({ page }) => {
    const m = await comRelogio(page);
    await page.getByTestId('abrir-reserva-voo').click();
    await fora(page, 61, () => void (m.porId('voo')!.localizador = 'NOVO42'));
    await expect(detalhe(page)).toContainText('NOVO42');
    await expect(page).toHaveURL(/\?reserva=voo$/);
  });

  test('C38/B5: a reserva aberta foi excluída por outra pessoa → o detalhe sai, com a mensagem, e o endereço é limpo', async ({
    page,
  }) => {
    const m = await comRelogio(page);
    await page.getByTestId('abrir-reserva-voo').click();
    await expect(detalhe(page)).toBeVisible();
    await fora(page, 61, () => void (m.reservas = m.reservas.filter((r) => r.id !== 'voo')));
    await expect(detalhe(page)).toHaveCount(0);
    await descoberto(page.getByTestId('erro'), 'mensagem');
    await expect(page).toHaveURL(/\/viagens\/praia\/reservas$/);
    await expect(cartao(page, 'museu')).toBeVisible();
    await expect(cartao(page, 'voo')).toHaveCount(0);
    await expect(page.locator('dialog[open]')).toHaveCount(0);
  });

  test('C38/C37: removida da viagem com o detalhe aberto → lista, com a mensagem descoberta', async ({ page }) => {
    const m = await comRelogio(page);
    await page.getByTestId('abrir-reserva-voo').click();
    await fora(page, 61, () => void Object.assign(m.viagemPorId('praia')!, { criadorId: 'bia', ativos: ['bia'] }));
    await expect(page).toHaveURL(/:\d+\/$/);
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await descoberto(page.getByTestId('erro'), 'mensagem de quem foi removido');
    await expect(page.locator('body')).not.toContainText(/Ida do grupo|QWE789/);
  });

  test('C38: a releitura falha → tela desatualizada, com as reservas e a hora de antes', async ({ page }) => {
    const m = await comRelogio(page);
    const hora = await page.getByText(/Atualizado às \d{2}:\d{2}/).innerText();
    await fora(page, 120, () => m.regra(/^GET \/api\/viagens/, SEM_REDE, 'resposta', 99));
    await expect(page.getByTestId('tela-desatualizada')).toBeVisible();
    await expect(cartao(page, 'voo')).toBeVisible();
    await expect(page.getByText(/Atualizado às \d{2}:\d{2}/)).toHaveText(hora);
  });

  test('C38: atualizar relê a viagem e as reservas também na aba Grupo, e as Reservas mostram a mudança', async ({
    page,
  }) => {
    const m = await comRelogio(page, '/viagens/praia/grupo');
    const bia = m.pessoas.get('bia')!;
    bia.nome = 'Beatriz';
    m.porId('museu')!.titulo = 'Museu novo';
    await page.getByTestId('atualizar').click();
    await expect(page.getByTestId('membro-bia')).toContainText('Beatriz');
    await page.getByTestId('aba-reservas').click();
    await expect(cartao(page, 'museu')).toContainText('Museu novo');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test('Restrições: ao abrir, o iPhone pede conta, código, lista, viagem, reservas, lugares, a ordem dos dias, os tempos de transporte gravados e o checklist, uma vez cada; convites, só no Grupo', async ({
  page,
}) => {
  await semFundo(page);
  const pedidos: string[] = [];
  page.on('request', (r) => {
    const { pathname } = new URL(r.url());
    if (pathname.startsWith('/api/')) pedidos.push(`${r.method()} ${pathname}`);
  });
  await page.clock.setFixedTime(new Date('2027-01-11T12:00:00-03:00'));
  const m = await abrir(page, undefined, '/');
  await expect(cartao(page, 'voo')).toBeVisible();
  await page.waitForTimeout(500);
  expect([...pedidos].sort()).toEqual(
    [
      '/api/me',
      '/api/recuperacao',
      '/api/viagens',
      '/api/viagens/praia',
      '/api/viagens/praia/checklist',
      '/api/viagens/praia/lugares',
      '/api/viagens/praia/ordem',
      '/api/viagens/praia/reservas',
      '/api/viagens/praia/trechos',
    ]
      .map((c) => `GET ${c}`)
      .sort(),
  );
  await irParaGrupo(page);
  await expect.poll(() => m.contar(/^GET .*\/convites$/)).toBe(1);
  expect(
    [await m.contarEnviadosDepois(VIAGENS), ...[LISTA, LER, LER_ORDEM, LER_TEMPOS].map((c) => m.contarEnviados(c))],
    'ir ao Grupo não relê a lista, as reservas, os lugares, a ordem nem os tempos',
  ).toEqual([1, 1, 1, 1, 1]);
});

test('Esclarecimento 4: no computador, a seção Reservas não tem os filtros nem a folha do iPhone: por dia, com editar e excluir no painel (F16, PR 3d)', async ({
  page,
}) => {
  await abrir(page, undefined, '/admin/viagens/praia/reservas');
  await expect(cartao(page, 'voo')).toBeVisible();
  await expect(page.getByTestId('dia-2027-01-14')).toBeVisible();
  await expect(page.getByTestId('nova-reserva')).toBeVisible();
  await abrirReserva(page, 'voo');
  for (const id of ['editar-reserva-voo', 'excluir-reserva-voo']) await expect(page.getByTestId(id), id).toBeVisible();
  for (const id of ['filtro-todas', 'detalhe-reserva']) await expect(page.getByTestId(id), id).toHaveCount(0);
});

test('C37: com a conta aberta sobre as Reservas, o erro de trocar o nome fica descoberto', async ({ page }) => {
  const m = await abrir(page);
  m.regra(/^PATCH \/api\/me$/, { status: 500, json: { erro: 'interno' } });
  await abrirConta(page);
  await page.getByTestId('editar-meu-nome').click();
  await page.getByTestId('campo-meu-nome').fill('Aninha');
  await page.getByTestId('salvar-meu-nome').click();
  await esperarParada(page);
  await descoberto(page.getByTestId('erro'), 'erro');
});
