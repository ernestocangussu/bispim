import type { Page } from '@playwright/test';
import { LISTA, simularF03, type MundoF03 } from './f03-tela-apoio';
import { SEM_REDE, VIAGENS, viagemGet } from './f14-tela-apoio';
import { AGORA, alcancavel, descoberto, irEVoltar, recuperacaoSimulada, rolagem } from './f16-apoio';
import { contrastes } from './f16-contraste';
import { esperarLeitura, esperarParada } from './f16-navegar';
import { semFundo } from './f20-fundo';
import { expect, test } from './helpers';

// F16, PR 2c: a aba Roteiro do iPhone (C13 a C18, C34 na capa padrão, C41, B2, B6, B7, B9), um caso de cada na tela. As
// contas, caso a caso e em três fusos: tests/scripts/f16-dias.test.ts e f16-datas.test.ts. Endereços e histórico:
// f16-abas.spec.ts. Contraste, toque e letra grande das outras telas: f16-visual.spec.ts. API simulada, nos três perfis.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });

const SP = 'America/Sao_Paulo';
const LON = 'Europe/London';
const em = (local: string, fuso = SP) => ({ local, fuso });

/**
 * "Hoje" é ter, 15/06/2027, 12:00. Ana, Bruno e Cris na Praia, de 12 a 21/06: voo na antevéspera, hotel de 12 a 18, e um
 * traslado depois do fim. Hoje: um voo só do Bruno às 13:00 e o museu do grupo às 14:15.
 */
function cena(m: MundoF03) {
  const ana = m.pessoa('Ana', 'ana');
  const bruno = m.pessoa('Bruno', 'bruno');
  const cris = m.pessoa('Cris', 'cris');
  const praia = m.viagem({
    id: 'praia',
    nome: 'Praia',
    criador: ana,
    outros: [bruno, cris],
    dataInicio: '2027-06-12',
    dataFim: '2027-06-21',
  });
  const r = (id: string, tipo: string, titulo: string, inicio: string, fim?: string, mais = {}) =>
    m.reserva(praia, ana, { id, tipo, titulo, inicio: em(inicio), ...(fim ? { fim: em(fim) } : {}), ...mais });
  r('ida', 'voo', 'Ida do grupo', '2027-06-10T22:00');
  r('hotel', 'hospedagem', 'Pousada do Sol', '2027-06-12T15:00', '2027-06-18T11:00');
  r('trilha', 'evento', 'Trilha', '2027-06-13T09:00');
  r('cafe', 'restaurante', 'Café da manhã', '2027-06-15T08:00');
  r('dobruno', 'voo', 'Voo só do Bruno', '2027-06-15T13:00', undefined, { pessoas: ['bruno'] });
  r('museu', 'atracao', 'Museu', '2027-06-15T14:15', undefined, { origem: 'Centro' });
  r('jantar', 'restaurante', 'Jantar', '2027-06-16T19:00');
  for (let i = 1; i <= 4; i++) r(`p${i}`, 'evento', `Passeio ${i}`, `2027-06-17T1${i}:00`);
  r('traslado', 'traslado', 'Traslado de volta', '2027-06-23T09:00');
  m.entrarComo(ana);
  return { ana, bruno, cris, praia, r };
}
const DIAS = ['10', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '23'].map((d) => `2027-06-${d}`);

async function abrir(
  page: Page,
  {
    preparo = (m) => void cena(m),
    agora = AGORA,
    caminho = '/viagens/praia',
    temCodigo = true,
  }: {
    preparo?: (m: MundoF03) => void;
    agora?: Date;
    caminho?: string;
    temCodigo?: boolean;
  } = {},
) {
  await page.clock.install({ time: agora });
  const m = await simularF03(page, preparo);
  await recuperacaoSimulada(page, temCodigo);
  await page.goto(caminho);
  await expect(page.getByTestId('titulo-viagem')).toBeAttached();
  await esperarLeitura(page);
  return m;
}
const roteiro = (page: Page) => page.getByTestId('roteiro');
const dia = (page: Page, d: string) => page.getByTestId(`dia-${d}`);
const faixa = (page: Page, d: string) => page.getByTestId(`faixa-${d}`);
/** Datas dos elementos `prefixo-AAAA-MM-DD`, na ordem da tela. */
const datas = (page: Page, prefixo: 'dia' | 'faixa') =>
  page
    .locator(`[data-testid^="${prefixo}-2"]`)
    .evaluateAll((es, n) => es.map((e) => (e as HTMLElement).dataset.testid!.slice(n)), prefixo.length + 1);
const marcado = (page: Page) =>
  page
    .locator('[data-testid^="faixa-"][aria-current="true"]')
    .evaluateAll((es) => es.map((e) => (e as HTMLElement).dataset.testid!.slice('faixa-'.length)));
/** Quanto o título do dia está abaixo da faixa presa (negativo: já passou por baixo dela). */
const abaixoDaFaixa = (page: Page, d: string) =>
  dia(page, d).evaluate((e) => {
    let f: Element | null = document.querySelector('[data-testid^="faixa-"]');
    while (f && !['sticky', 'fixed'].includes(getComputedStyle(f).position)) f = f.parentElement;
    if (!f) throw new Error('a faixa não fica presa');
    const t = e.querySelector('h1, h2, h3, h4')!.getBoundingClientRect();
    return { topo: t.top - f.getBoundingClientRect().bottom, base: t.bottom - f.getBoundingClientRect().bottom };
  });
/** Rola `px` a partir de onde está. */
const rolarMais = async (page: Page, px: number) => rolagem(page, (await rolagem(page)) + px);
const TUDO = /./;

// ---------------------------------------------------------------------------------------------------------------------
test('C13/C15/B2: todos os dias, com título por extenso e "Dia n"; o de fora, sem; dia vazio diz que não há nada; hotéis no topo', async ({
  page,
}) => {
  await abrir(page, {
    agora: new Date('2027-06-01T12:00:00-03:00'),
    preparo: (m) => {
      const { r } = cena(m);
      r('casa', 'hospedagem', 'Casa do Bruno', '2027-06-12', '2027-06-14', { pessoas: ['bruno'] });
      r('chale', 'hospedagem', 'Chalé', '2027-06-19T15:00');
    },
  });
  // Antes da viagem: começa no dia mais antigo, sem "dias anteriores" (C16).
  expect(await datas(page, 'dia')).toEqual(DIAS);
  expect(await datas(page, 'faixa')).toEqual(DIAS);
  await expect(page.getByTestId('dias-anteriores')).toHaveCount(0);
  await expect(page.getByTestId('contagem')).toHaveText(/Faltam\s*11\s*dias/);

  const titulo = dia(page, '2027-06-12').getByRole('heading');
  await expect(titulo).toHaveText(/^sábado, 12 de junho$/i);
  expect(await titulo.evaluate((e) => getComputedStyle(e).fontFamily)).toContain('ui-serif');
  await expect(dia(page, '2027-06-12')).toContainText('Dia 1 de 10');
  await expect(dia(page, '2027-06-21')).toContainText('Dia 10 de 10');
  for (const d of ['2027-06-10', '2027-06-23']) await expect(dia(page, d), d).not.toContainText(/Dia \d/);
  await expect(dia(page, '2027-06-10')).toContainText('Ida do grupo');
  await expect(dia(page, '2027-06-23')).toContainText('Traslado de volta');
  await expect(roteiro(page)).not.toContainText('hoje');

  // Vazio, mesmo com hospedagem no topo; e sem hospedagem nenhuma.
  const NADA = 'Nada marcado neste dia.';
  for (const d of ['2027-06-14', '2027-06-18', '2027-06-20']) await expect(dia(page, d), d).toContainText(NADA);
  for (const d of ['2027-06-12', '2027-06-17']) await expect(dia(page, d), d).not.toContainText(NADA);

  // B2: um por linha, na ordem da API; a saída com horário ou, de dia todo, "saída neste dia"; para quem, se não for todos.
  const hospedagem = (d: string) => page.getByTestId(`hospedagem-${d}`).getByRole('listitem');
  await expect(hospedagem('2027-06-12')).toHaveCount(0);
  await expect(hospedagem('2027-06-13')).toHaveText([
    /^Hospedagem: Casa do Bruno\s*Para: Bruno$/,
    /^Hospedagem: Pousada do Sol$/,
  ]);
  await expect(hospedagem('2027-06-14').filter({ hasText: 'Casa do Bruno: saída neste dia' })).toHaveCount(1);
  await expect(hospedagem('2027-06-18')).toContainText('Pousada do Sol: saída às 11:00 BRT');
  await expect(hospedagem('2027-06-19')).toHaveCount(0);
  const [topo, nada] = [
    await hospedagem('2027-06-18').boundingBox(),
    await dia(page, '2027-06-18').getByText(NADA).boundingBox(),
  ];
  expect(topo!.y, 'a hospedagem no topo do dia').toBeLessThan(nada!.y);
  // Só texto, sem toque.
  await expect(hospedagem('2027-06-18').locator('button, a, [role="button"]')).toHaveCount(0);
  // Sem fim: só no dia da entrada.
  await expect(page.getByTestId('reserva-chale')).toContainText('sem data de saída');
  await expect(hospedagem('2027-06-20')).toHaveCount(0);
});

test.describe(() => {
  test.use({ timezoneId: 'Pacific/Auckland' });
  test('C14/B4: o cartão no Roteiro, com o aparelho em Auckland: hora local com a sigla primeiro, +1, título, trajeto, para quem, anexos; sem a data', async ({
    page,
  }) => {
    await abrir(page, {
      agora: new Date('2027-01-01T12:00:00Z'),
      preparo: (m) => {
        const { ana, praia } = cena(m);
        Object.assign(praia, { dataInicio: '2027-01-14', dataFim: '2027-01-16' });
        m.reservas = [];
        const voo = m.reserva(praia, ana, {
          id: 'voo',
          tipo: 'voo',
          titulo: 'Ida do grupo',
          inicio: em('2027-01-14T22:00'),
          fim: em('2027-01-15T11:00', LON),
          origem: 'Aeroporto A',
          destino: 'Aeroporto B',
          pessoas: ['ana', 'bruno'],
        });
        m.anexo(voo, ana, 'a.pdf');
        m.anexo(voo, ana, 'b.pdf');
        // Em UTC, o dia todo de São Paulo começa depois do passeio em Auckland: mesmo assim vem primeiro no dia.
        m.reserva(praia, ana, {
          id: 'cedo',
          tipo: 'evento',
          titulo: 'Passeio',
          inicio: em('2027-01-14T08:00', 'Pacific/Auckland'),
        });
        m.reserva(praia, ana, {
          id: 'feira',
          tipo: 'evento',
          titulo: 'Feira',
          inicio: em('2027-01-14'),
          fim: em('2027-01-14'),
        });
      },
    });
    const ids = await dia(page, '2027-01-14')
      .locator('[data-testid^="reserva-"]')
      .evaluateAll((es) => es.map((e) => (e as HTMLElement).dataset.testid));
    expect(ids).toEqual(['reserva-feira', 'reserva-cedo', 'reserva-voo']);
    const voo = page.getByTestId('reserva-voo');
    await expect(page.getByTestId('horario-voo')).toHaveText(/^22:00 BRT\s*→\s*11:00 GMT\s*\+1$/);
    await expect(page.getByTestId('horario-feira')).toHaveText('Dia todo');
    await expect(page.getByTestId('horario-cedo')).toHaveText(/^08:00 (NZDT|GMT\+13)$/);
    await expect(voo).toContainText(/22:00 BRT.*Ida do grupo.*Aeroporto A\s*→\s*Aeroporto B/s);
    await expect(page.getByTestId('para-quem-voo')).toContainText(/Ana.*Bruno/);
    await expect(page.getByTestId('para-quem-voo')).not.toContainText('Cris');
    await expect(page.getByTestId('para-quem-cedo')).toHaveCount(0);
    await expect(voo).toContainText(/2( anexos)?/);
    await expect(voo.getByRole('img', { name: '2 anexos' }).or(voo.getByText('2 anexos')).first()).toBeVisible();
    await expect(page.getByTestId('reserva-cedo')).not.toContainText('anexo');
    // A data já está no título do dia.
    for (const id of ids) await expect(page.getByTestId(id!)).not.toContainText(/de jan/);
    // O detalhe é o mesmo das Reservas.
    await page.getByTestId('abrir-reserva-voo').click();
    await expect(page.getByTestId('detalhe-reserva')).toContainText('qui, 14 de jan');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test('C16: durante a viagem começa em hoje; "Ver 4 dias anteriores" mostra os outros, some, e eles ficam até sair da viagem', async ({
  page,
}) => {
  await abrir(page);
  await expect(page.getByTestId('contagem')).toHaveText(/Dia\s*4\s*de\s*10/);
  expect(await datas(page, 'dia')).toEqual(DIAS.slice(4));
  expect(await datas(page, 'faixa'), 'a faixa mostra todos').toEqual(DIAS);
  await expect(dia(page, '2027-06-15')).toContainText(/Dia 4 de 10.*hoje/s);
  // Conta também o de antes do início da viagem (10/06).
  await expect(page.getByTestId('dias-anteriores')).toHaveText('Ver 4 dias anteriores');
  await page.getByTestId('dias-anteriores').click();
  await expect(page.getByTestId('dias-anteriores')).toHaveCount(0);
  expect(await datas(page, 'dia')).toEqual(DIAS);
  // Ponto só nos dias em que começa uma reserva.
  const pontos = (d: string) =>
    faixa(page, d).evaluate(
      (e) =>
        [...e.querySelectorAll('*')].filter((x) => {
          const [r, c] = [x.getBoundingClientRect(), getComputedStyle(x)];
          const cor = c.backgroundColor;
          return (
            r.width > 0 && r.width < 12 && !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(cor) && c.visibility !== 'hidden'
          );
        }).length,
    );
  for (const d of ['10', '12', '13', '15', '16', '17', '23']) expect(await pontos(`2027-06-${d}`), d).toBe(1);
  for (const d of ['14', '18', '19', '20', '21']) expect(await pontos(`2027-06-${d}`), d).toBe(0);
  // Outra viagem e de volta: fecham.
  await page.getByTestId('trocar-viagem').click();
  await page.getByTestId('ver-todas').click();
  await page.getByTestId('viagem-praia').click();
  await expect(page.getByTestId('dias-anteriores')).toHaveText('Ver 4 dias anteriores');
});

test('C16, item 5: no singular: "Falta 1 dia" na véspera e "Ver 1 dia anterior" no primeiro dia', async ({ page }) => {
  await abrir(page, { agora: new Date('2027-06-11T23:50:00-03:00') });
  await expect(page.getByTestId('contagem')).toHaveText(/^Falta\s*1\s*dia$/);
  await expect(page.getByTestId('dias-anteriores')).toHaveCount(0);
  await page.clock.fastForward(11 * 60_000);
  await expect(page.getByTestId('contagem')).toHaveText(/^Dia\s*1\s*de\s*10$/);
  await expect(page.getByTestId('dias-anteriores')).toHaveText('Ver 1 dia anterior');
});

test('C16/B9: depois da viagem, o app abre na lista; dentro dela, "Viagem encerrada", desde o dia mais antigo, e "A seguir" com o traslado de hoje', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2027-06-22T12:00:00-03:00') });
  await simularF03(page, (m) => {
    cena(m);
    m.porId('traslado')!.inicio = { ...em('2027-06-22T18:30'), utc: Date.parse('2027-06-22T18:30:00-03:00') };
  });
  await recuperacaoSimulada(page, true);
  await page.goto('/');
  await expect(page.getByTestId('lista-viagens')).toBeVisible();
  await page.getByTestId('viagem-praia').click();
  await expect(page.getByTestId('contagem')).toHaveText('Viagem encerrada');
  await expect(page.getByTestId('a-seguir')).toContainText(/A seguir, em 6 h 30 min.*Traslado de volta/s);
  await expect(page.getByTestId('dias-anteriores')).toHaveCount(0);
  expect((await datas(page, 'dia'))[0]).toBe('2027-06-10');
  expect(await marcado(page)).toEqual(['2027-06-10']);
});

// ---------------------------------------------------------------------------------------------------------------------
test('C17: tocar num dia da faixa leva a ele, mesmo entre os anteriores; ao rolar, ela marca o dia à vista e fica presa abaixo do topo', async ({
  page,
}) => {
  await abrir(page);
  expect(await marcado(page), 'começa em hoje').toEqual(['2027-06-15']);
  // Um dia anterior, ainda fechado.
  await faixa(page, '2027-06-13').click();
  await expect(page.getByTestId('dias-anteriores')).toHaveCount(0);
  await expect.poll(() => marcado(page)).toEqual(['2027-06-13']);
  const noAlto = async (d: string) => {
    await expect
      .poll(async () => {
        const { topo } = await abaixoDaFaixa(page, d);
        return topo >= -1 && topo < 60;
      }, `${d} logo abaixo da faixa`)
      .toBe(true);
    await descoberto(dia(page, d).getByRole('heading'), `título de ${d}`);
  };
  await noAlto('2027-06-13');
  await faixa(page, '2027-06-16').click();
  await expect.poll(() => marcado(page)).toEqual(['2027-06-16']);
  await noAlto('2027-06-16');

  // Rolar: o dia à vista é o último cujo título passou da faixa.
  await esperarParada(page);
  await rolarMais(page, (await abaixoDaFaixa(page, '2027-06-17')).base + 10);
  await expect.poll(() => marcado(page)).toEqual(['2027-06-17']);
  await rolarMais(page, (await abaixoDaFaixa(page, '2027-06-17')).topo - 60);
  await expect.poll(() => marcado(page), 'com o título do 17 ainda abaixo').toEqual(['2027-06-16']);
  // Presa: abaixo do topo, alcançável, e o marcado dentro da tela.
  for (const id of ['trocar-viagem', 'abrir-conta', 'faixa-2027-06-16']) await alcancavel(page.getByTestId(id), id);
  const [topo, f] = [
    (await page.getByTestId('trocar-viagem').boundingBox())!,
    (await faixa(page, '2027-06-16').boundingBox())!,
  ];
  expect(f.y).toBeGreaterThanOrEqual(topo.y + topo.height);

  // O último dia não chega ao alto: fica marcado até a próxima rolagem.
  await faixa(page, '2027-06-23').click();
  await expect.poll(() => marcado(page)).toEqual(['2027-06-23']);
  await esperarParada(page);
  await page.waitForTimeout(700);
  expect(await marcado(page)).toEqual(['2027-06-23']);
  await expect(dia(page, '2027-06-23').getByRole('heading')).toBeInViewport();
  expect((await abaixoDaFaixa(page, '2027-06-23')).topo, 'o caso do fim da página').toBeGreaterThan(60);
  await alcancavel(faixa(page, '2027-06-23'), 'o marcado, trazido à vista na faixa');
  await rolarMais(page, -300);
  await expect.poll(() => marcado(page)).not.toEqual(['2027-06-23']);
});

// ---------------------------------------------------------------------------------------------------------------------
test('C18: "A seguir" ignora o voo só do Bruno, diz quanto falta, muda na virada do minuto e quando o horário passa, sem pedido', async ({
  page,
}) => {
  await semFundo(page);
  const m = await abrir(page);
  const a = page.getByTestId('a-seguir');
  await expect(a).toContainText(/A seguir, em 2 h 15 min.*Museu/s);
  await expect(a).toContainText('14:15 BRT');
  await expect(a).toContainText('Centro');
  await expect(a, 'hoje: sem a data').not.toContainText(/de jun/);
  await expect(dia(page, '2027-06-15'), 'o do Bruno continua no dia').toContainText('Voo só do Bruno');
  await page.waitForLoadState('networkidle');
  const pedidos = m.contarEnviados(TUDO);
  expect(pedidos).toBeGreaterThan(0);
  const as = (h: string) => new Date(`2027-06-15T${h}-03:00`);
  await page.clock.pauseAt(as('12:00:50'));
  await expect(a).toContainText('em 2 h 15 min');
  await page.clock.runFor(11_000);
  await expect(a, 'na virada do minuto').toContainText('em 2 h 14 min');
  await page.clock.pauseAt(as('14:14:50'));
  await expect(a).toContainText(/em 1 min.*Museu/s);
  await page.clock.runFor(11_000);
  await expect(a).toContainText(/em 1 dia e 4 h.*Jantar/s);
  await expect(a, 'outro dia: com a data').toContainText('qua, 16 de jun');
  expect(m.contarEnviados(TUDO), 'nenhum pedido').toBe(pedidos);

  await a.click();
  await expect(page.getByTestId('detalhe-reserva')).toContainText('Jantar');
  await expect(page).toHaveURL(/\/viagens\/praia\?reserva=jantar$/);
});

for (const abertos of [false, true])
  test(`C16: à meia-noite, sem pedido: "Dia 5 de 10", hoje é o 16, e o 15 ${abertos ? 'continua na lista, com os anteriores abertos' : 'vai para os anteriores'}`, async ({
    page,
  }) => {
    await semFundo(page);
    const m = await abrir(page, { agora: new Date('2027-06-15T23:50:00-03:00') });
    if (abertos) await page.getByTestId('dias-anteriores').click();
    await page.waitForLoadState('networkidle');
    const pedidos = m.contarEnviados(TUDO);
    expect(pedidos).toBeGreaterThan(0);
    await page.clock.pauseAt(new Date('2027-06-15T23:59:50-03:00'));
    await expect(page.getByTestId('contagem')).toHaveText(/Dia\s*4\s*de\s*10/);
    await page.clock.runFor(11_000);
    await expect(page.getByTestId('contagem')).toHaveText(/Dia\s*5\s*de\s*10/);
    await expect(dia(page, '2027-06-16')).toContainText('hoje');
    if (abertos) {
      await expect(page.getByTestId('dias-anteriores')).toHaveCount(0);
      expect(await datas(page, 'dia')).toEqual(DIAS);
      await expect(dia(page, '2027-06-15')).not.toContainText('hoje');
    } else {
      await expect(page.getByTestId('dias-anteriores')).toHaveText('Ver 5 dias anteriores');
      expect(await datas(page, 'dia')).toEqual(DIAS.slice(5));
    }
    expect(m.contarEnviados(TUDO), 'nenhum pedido').toBe(pedidos);
  });

test('C18/C38: voltar ao app depois de parado refaz as contas na hora: antes de 60 s, sem pedido; no dia seguinte, antes de a releitura chegar', async ({
  page,
}) => {
  await semFundo(page);
  const m = await abrir(page, { agora: new Date('2027-06-15T12:00:20-03:00') });
  const a = page.getByTestId('a-seguir');
  await page.waitForLoadState('networkidle');
  // Parado de verdade: o relógio do aparelho anda, mas nenhum temporizador da página dispara. Só o visibilitychange.
  await page.clock.pauseAt(new Date('2027-06-15T12:00:45-03:00'));
  const mudar = (estado: 'hidden' | 'visible') =>
    page.evaluate((estado) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => estado });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => estado === 'hidden' });
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    }, estado);
  const pararAte = async (quando: string) => {
    await mudar('hidden');
    await page.clock.setSystemTime(new Date(quando));
  };
  const pedidos = m.contarEnviados(TUDO);
  await pararAte('2027-06-15T12:01:10-03:00');
  await page.waitForTimeout(300);
  await expect(a, 'parado: nada muda').toContainText('em 2 h 15 min');
  await mudar('visible');
  await expect(a).toContainText('em 2 h 14 min');
  await page.waitForTimeout(300);
  expect(m.contarEnviados(TUDO), 'antes de 60 s, nenhum pedido').toBe(pedidos);

  await pararAte('2027-06-16T08:00:00-03:00');
  const liberar = m.segurar(/^GET \/api\/viagens\/praia/);
  await mudar('visible');
  await expect(page.getByTestId('contagem')).toHaveText(/Dia\s*5\s*de\s*10/);
  await expect(a).toContainText(/em 11 h.*Jantar/s);
  await expect(page.getByTestId('dias-anteriores')).toHaveText('Ver 5 dias anteriores');
  expect(await marcado(page), 'o dia que saiu da lista não fica marcado').toEqual(['2027-06-16']);
  await expect.poll(() => m.contarEnviados(viagemGet('praia')), 'e relê').toBe(2);
  liberar();
  await expect.poll(() => m.contarEnviados(LISTA), 'e relê as reservas').toBe(2);
  await esperarLeitura(page);
  await expect(page.getByTestId('contagem')).toHaveText(/Dia\s*5\s*de\s*10/);
});

// ---------------------------------------------------------------------------------------------------------------------
test('C41: trocar de aba mantém o filtro, a rolagem e os dias anteriores abertos, sem reler a viagem nem as reservas', async ({
  page,
}) => {
  const m = await abrir(page);
  await page.getByTestId('dias-anteriores').click();
  const y = await rolagem(page, 900);
  expect(y).toBe(900);
  await page.waitForTimeout(200);
  const dias = await datas(page, 'dia');
  const antes = [LISTA, VIAGENS].map((c) => m.contarEnviados(c));
  const daViagem = m.contarEnviados(viagemGet('praia'));
  await page.getByTestId('aba-reservas').click();
  await expect(page.getByTestId('reservas')).toBeVisible();
  await expect(roteiro(page), 'a lista do Roteiro sai da página').toHaveCount(0);
  await page.getByTestId('filtro-transporte').click();
  await page.getByTestId('aba-roteiro').click();
  await expect(page).toHaveURL(/\/viagens\/praia$/);
  await expect(page.getByTestId('reservas')).toHaveCount(0);
  await expect.poll(() => rolagem(page), 'rolagem do Roteiro').toBe(y);
  expect(await datas(page, 'dia')).toEqual(dias);
  await expect(page.getByTestId('dias-anteriores')).toHaveCount(0);
  await page.getByTestId('aba-reservas').click();
  await expect(page.getByTestId('filtro-transporte')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('reserva-ida')).toBeVisible();
  await expect(page.getByTestId('reserva-museu')).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(m.contarEnviados(viagemGet('praia'))).toBe(daViagem);
  // Pelo Grupo também, que só pede os convites e a viagem junto com eles.
  await page.getByTestId('aba-grupo').click();
  await esperarLeitura(page);
  await page.getByTestId('aba-roteiro').click();
  await expect.poll(() => rolagem(page), 'rolagem do Roteiro, vindo do Grupo').toBe(y);
  expect([LISTA, VIAGENS].map((c) => m.contarEnviados(c))).toEqual(antes);
});

for (const [como, fechar] of [
  ['X', (page: Page) => page.getByTestId('fechar-detalhe').click()],
  ['voltar', (page: Page) => page.goBack()],
] as const)
  test(`C20 no Roteiro: ${como} fecha o detalhe, volta ao Roteiro na mesma rolagem, com o foco no cartão`, async ({
    page,
  }) => {
    const m = await abrir(page);
    const alvo = page.getByTestId('abrir-reserva-p3');
    await alvo.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(200);
    const y = await rolagem(page);
    expect(y).toBeGreaterThan(200);
    const pedidos = m.contarEnviados(TUDO);
    await alvo.click();
    await expect(page.getByTestId('detalhe-reserva')).toContainText('Passeio 3');
    await expect(page).toHaveURL(/\/viagens\/praia\?reserva=p3$/);
    await fechar(page);
    await expect(page.getByTestId('detalhe-reserva')).toHaveCount(0);
    await expect(page).toHaveURL(/\/viagens\/praia$/);
    await expect(page.getByTestId('aba-roteiro')).toHaveAttribute('aria-current', 'page');
    await expect.poll(() => rolagem(page)).toBe(y);
    await expect(alvo).toBeFocused();
    expect(m.contarEnviados(TUDO)).toBe(pedidos);
  });

/** Onde está o foco: precisa estar num elemento da página, e não perdido no `body`. */
const foco = (page: Page) =>
  page.evaluate(() => {
    const e = document.activeElement as HTMLElement | null;
    if (!e || e === document.body || e === document.documentElement) return 'perdido';
    return e.closest<HTMLElement>('[data-testid]')?.dataset.testid ?? e.tagName;
  });

test('B5 no Roteiro: a reserva aberta foi excluída por outra pessoa → o detalhe fecha com a mensagem, na mesma rolagem, sem perder o foco', async ({
  page,
  browserName,
}) => {
  const m = await abrir(page);
  const alvo = page.getByTestId('abrir-reserva-p3');
  await alvo.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(200);
  const y = await rolagem(page);
  expect(y).toBeGreaterThan(200);
  // O cartão logo acima do que vai sumir, à vista.
  const vizinho = page.getByTestId('abrir-reserva-p2');
  await expect(vizinho).toBeInViewport({ ratio: 1 });
  const topoDoVizinho = () => vizinho.evaluate((e) => e.getBoundingClientRect().top);
  const topo = await topoDoVizinho();
  await alvo.click();
  await expect(page.getByTestId('detalhe-reserva')).toContainText('Passeio 3');
  await irEVoltar(page, async () => {
    m.reservas = m.reservas.filter((r) => r.id !== 'p3');
    await page.clock.fastForward(61_000);
  });
  await expect(page.getByTestId('detalhe-reserva')).toHaveCount(0);
  await expect(page.getByTestId('reserva-p3')).toHaveCount(0);
  await expect(page).toHaveURL(/\/viagens\/praia$/);
  await expect(page.getByTestId('erro')).toContainText(/não encontr/i);
  await descoberto(page.getByTestId('erro'), 'mensagem');
  await esperarLeitura(page);
  // Dá tempo a um salto atrasado: a conferência é do estado em que a tela fica.
  await page.waitForTimeout(500);
  // A mensagem entra no alto e empurra o conteúdo. O WebKit mantém a posição da rolagem. O Chromium ancora a rolagem
  // (overflow-anchor): soma a ela a altura da mensagem, e o que a pessoa vê não sai do lugar. A fração de pixel é do
  // arredondamento da rolagem.
  if (browserName === 'chromium')
    expect(Math.abs((await topoDoVizinho()) - topo), 'o que está à vista não sai do lugar').toBeLessThan(1);
  else expect(await rolagem(page), 'rolagem').toBe(y);
  expect(await foco(page), 'foco').not.toBe('perdido');
});

test('À meia-noite com o detalhe de hoje aberto: fechar à 00:01 volta à mesma rolagem, sem perder o foco', async ({
  page,
}) => {
  await abrir(page, { agora: new Date('2027-06-15T23:58:30-03:00') });
  const alvo = page.getByTestId('abrir-reserva-museu');
  await alvo.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(200);
  const y = await rolagem(page);
  expect(y).toBeGreaterThan(200);
  await page.clock.pauseAt(new Date('2027-06-15T23:59:30-03:00'));
  await alvo.click();
  await page.clock.runFor(1_000);
  await expect(page.getByTestId('detalhe-reserva')).toContainText('Museu');
  await page.clock.runFor(60_000);
  await expect(page.getByTestId('contagem')).toHaveText(/Dia\s*5\s*de\s*10/);
  await expect(page.getByTestId('detalhe-reserva'), 'a virada do dia não fecha o detalhe').toContainText('Museu');
  await page.getByTestId('fechar-detalhe').click();
  await page.clock.runFor(2_000);
  await expect(page.getByTestId('detalhe-reserva')).toHaveCount(0);
  expect(await rolagem(page), 'rolagem').toBe(y);
  expect(await foco(page), 'foco').not.toBe('perdido');
});

test('Detalhe aberto por "A seguir", que some porque o horário passou: fechar não rola até o cartão nem perde o foco', async ({
  page,
}) => {
  await abrir(page, {
    agora: new Date('2027-06-15T14:13:30-03:00'),
    preparo: (m) => {
      const { r } = cena(m);
      // Nada depois do museu; e bastante coisa antes dele no dia, para o cartão ficar longe do alto.
      m.reservas = m.reservas.filter((x) => x.inicio.local <= '2027-06-15T14:15' && x.id !== 'dobruno');
      for (let i = 1; i <= 8; i++) r(`m${i}`, 'evento', `Manhã ${i}`, `2027-06-15T09:0${i}`);
    },
  });
  const a = page.getByTestId('a-seguir');
  await page.clock.pauseAt(new Date('2027-06-15T14:14:30-03:00'));
  await expect(a).toContainText(/em 1 min.*Museu/s);
  const y = await rolagem(page, 30);
  expect(y).toBe(30);
  await expect(page.getByTestId('reserva-museu'), 'o cartão fora da vista').not.toBeInViewport();
  await a.click();
  await page.clock.runFor(1_000);
  await expect(page.getByTestId('detalhe-reserva')).toContainText('Museu');
  await page.clock.runFor(60_000);
  await expect(a, 'o horário passou').toHaveCount(0);
  await expect(page.getByTestId('detalhe-reserva')).toContainText('Museu');
  await page.getByTestId('fechar-detalhe').click();
  await page.clock.runFor(2_000);
  await expect(page.getByTestId('detalhe-reserva')).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await rolagem(page), 'rolagem').toBe(y);
  expect(await foco(page), 'foco').not.toBe('perdido');
});

for (const caso of ['a data mudada por outra pessoa', 'link direto, com o cartão fora da vista'] as const)
  test(`Fechar o detalhe no Roteiro não muda a rolagem nem perde o foco: ${caso}`, async ({ page }) => {
    const direto = caso.startsWith('link');
    const m = await abrir(page, direto ? { caminho: '/viagens/praia?reserva=p3' } : {});
    const alvo = page.getByTestId('abrir-reserva-p3');
    if (!direto) {
      await alvo.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await page.waitForTimeout(200);
    }
    const y = await rolagem(page);
    if (direto) {
      expect(y).toBe(0);
      await expect(alvo, 'o cartão fora da vista').not.toBeInViewport();
    } else {
      expect(y).toBeGreaterThan(200);
      await alvo.click();
      await expect(page.getByTestId('detalhe-reserva')).toContainText('qui, 17 de jun');
      await irEVoltar(page, async () => {
        m.porId('p3')!.inicio = { ...em('2027-06-20T13:00'), utc: Date.parse('2027-06-20T13:00:00-03:00') };
        await page.clock.fastForward(61_000);
      });
      await expect(page.getByTestId('detalhe-reserva')).toContainText('dom, 20 de jun');
      await expect(dia(page, '2027-06-20')).toContainText('Passeio 3');
    }
    await expect(page.getByTestId('detalhe-reserva')).toContainText('Passeio 3');
    await page.getByTestId('fechar-detalhe').click();
    await expect(page.getByTestId('detalhe-reserva')).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(await rolagem(page), 'rolagem').toBe(y);
    expect(await foco(page), 'foco').not.toBe('perdido');
  });

test('Releitura em que só as reservas falham: o aviso de tela desatualizada e "A seguir" aparecem, com 8 px ou mais entre eles', async ({
  page,
}) => {
  await semFundo(page);
  const m = await abrir(page);
  m.regra(LISTA, SEM_REDE);
  await irEVoltar(page, () => page.clock.fastForward(61_000));
  // O aviso das reservas, dentro do Roteiro; `tela-desatualizada` é o da viagem, que aqui foi relida.
  const aviso = page
    .getByRole('region', { name: 'Roteiro' })
    .getByRole('status')
    .filter({ hasText: 'A tela pode estar desatualizada.' });
  await expect(aviso).toBeVisible();
  await expect(aviso.getByTestId('carregar-reservas')).toHaveText('Carregar reservas de novo');
  expect(m.contarEnviados(viagemGet('praia')), 'a viagem foi relida').toBe(2);
  expect(m.contarEnviados(LISTA), 'as reservas foram pedidas').toBe(2);
  await esperarLeitura(page);
  await expect(page.getByTestId('a-seguir')).toContainText('Museu');
  await expect(dia(page, '2027-06-15'), 'o que estava na tela fica').toContainText('Museu');
  await esperarParada(page);
  const [a, b] = [(await aviso.boundingBox())!, (await page.getByTestId('a-seguir').boundingBox())!];
  const espaco = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height));
  expect(espaco, `aviso ${JSON.stringify(a)}, a seguir ${JSON.stringify(b)}`).toBeGreaterThanOrEqual(8);
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Capa', () => {
  const FOTO = /\/assets\/[^/]*\.webp$/;
  const capa = (page: Page) => page.getByTestId('capa-viagem');
  const longa = (m: MundoF03) => {
    const { ana, praia } = cena(m);
    praia.nome = 'W'.repeat(60);
    // 20 pessoas, cada uma com uma inicial.
    const outros = [...'BCDEFGHIJKLMNOPQRST'].map((l, i) => m.pessoa(l + 'm'.repeat(59), `x${i}`));
    praia.ativos = [ana.id, ...outros.map((p) => p.id)];
  };

  test('Capa: nome, período, contagem e grupo, só no Roteiro; a foto tem até 100 KB e nenhum metadado', async ({
    page,
  }) => {
    const foto = page.waitForResponse((r) => FOTO.test(r.url()));
    await abrir(page);
    await expect(page.getByTestId('titulo-viagem')).toBeVisible();
    for (const t of ['Praia', '12 a 21 de junho de 2027']) await expect(capa(page)).toContainText(t);
    await expect(capa(page).getByTestId('contagem')).toBeVisible();
    await expect(capa(page)).not.toContainText(/\+\d/);
    const bytes = await (await foto).body();
    expect(bytes.length).toBeLessThanOrEqual(100 * 1024);
    expect(bytes.subarray(8, 12).toString()).toBe('WEBP');
    const partes: string[] = [];
    for (let i = 12; i + 8 <= bytes.length; i += 8 + bytes.readUInt32LE(i + 4) + (bytes.readUInt32LE(i + 4) % 2))
      partes.push(bytes.subarray(i, i + 4).toString());
    expect(partes.filter((x) => ['EXIF', 'XMP '].includes(x))).toEqual([]);
    for (const aba of ['reservas', 'grupo']) {
      await page.getByTestId(`aba-${aba}`).click();
      await expect(capa(page).filter({ visible: true }), aba).toHaveCount(0);
    }
  });

  test('B6/B7: nome de 60 caracteres e 20 pessoas: 4 avatares e "+16"; nada cortado nem coberto', async ({ page }) => {
    await abrir(page, { preparo: longa });
    await expect(capa(page).getByText('+16', { exact: true })).toBeVisible();
    await expect(
      capa(page)
        .getByText(/^[A-Z]$/)
        .filter({ visible: true }),
    ).toHaveCount(4);
    const { width } = page.viewportSize()!;
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const caixas: { id: string; x: number; y: number; width: number; height: number }[] = [];
    for (const id of ['trocar-viagem', 'abrir-conta', 'titulo-viagem', 'contagem']) {
      const c = (await page.getByTestId(id).boundingBox())!;
      expect(c.x, id).toBeGreaterThanOrEqual(0);
      expect(c.x + c.width, id).toBeLessThanOrEqual(width);
      caixas.push({ id, ...c });
    }
    caixas.push({ id: '+16', ...(await capa(page).getByText('+16', { exact: true }).boundingBox())! });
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
  });

  for (const tema of ['light', 'dark'] as const)
    for (const comFoto of [true, false])
      test(`C34: tema ${tema === 'light' ? 'claro' : 'escuro'}, ${comFoto ? 'com a foto' : 'a foto não carrega'}: nome e datas com 4,5:1, com nome curto e de 60 caracteres`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: tema });
        let pedidas = 0;
        await page.route(FOTO, (r) => {
          pedidas++;
          return comFoto ? r.continue() : r.abort('internetdisconnected');
        });
        const m = await abrir(page);
        for (const nome of ['Praia', 'Viagem de fim de ano com toda a família pelo litoral em 2027']) {
          m.viagemPorId('praia')!.nome = nome;
          await page.reload();
          await expect(page.getByTestId('titulo-viagem')).toHaveText(nome);
          await esperarLeitura(page);
          await page.waitForLoadState('networkidle');
          expect(pedidas, 'a foto foi pedida').toBeGreaterThan(0);
          const todas = await contrastes(page);
          const doNome = todas.filter((x) => x.dono === 'titulo-viagem');
          const datasDaCapa = todas.filter((x) => x.o === '12 a 21 de junho de 2027');
          expect(doNome.length, 'linhas do nome medidas').toBeGreaterThanOrEqual(nome === 'Praia' ? 1 : 2);
          expect(datasDaCapa).toHaveLength(1);
          expect(
            [...doNome, ...datasDaCapa].filter((x) => x.ratio < 4.5),
            nome,
          ).toEqual([]);
        }
        // Mesmo sem a foto, o resto da tela funciona.
        await expect(page.getByTestId('a-seguir')).toBeVisible();
      });

  test('Aviso do código logo abaixo da capa; mensagem visível em qualquer rolagem, e tocar num dia da faixa a apaga (C37)', async ({
    page,
  }) => {
    await abrir(page, { temCodigo: false, caminho: '/viagens/praia?reserva=nao-existe' });
    const y = async (id: string) => (await page.getByTestId(id).boundingBox())!.y;
    await expect(page.getByTestId('avisar-codigo')).toBeVisible();
    expect(await y('avisar-codigo')).toBeGreaterThan(await y('contagem'));
    expect(await y('avisar-codigo')).toBeLessThan(await y('a-seguir'));
    await expect(page).toHaveURL(/\/viagens\/praia$/);
    await expect(page.getByTestId('erro')).toContainText(/não encontr/i);
    for (const alto of [0, 500, Infinity]) {
      await rolagem(page, alto);
      await descoberto(page.getByTestId('erro'), `mensagem, rolagem ${alto}`);
    }
    await faixa(page, '2027-06-16').click();
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test('Item 6: viagem sem reservas: capa e a mensagem de vazio das Reservas, sem faixa nem dias', async ({ page }) => {
  await abrir(page, {
    preparo: (m) => {
      cena(m);
      m.reservas = [];
    },
  });
  await expect(page.getByTestId('capa-viagem')).toBeVisible();
  await expect(page.getByTestId('contagem')).toHaveText(/Dia\s*4\s*de\s*10/);
  await expect(roteiro(page)).toContainText(/computador/);
  const vazio = await roteiro(page)
    .locator('p:visible')
    .filter({ hasText: /computador/ })
    .innerText();
  expect(await datas(page, 'dia')).toEqual([]);
  expect(await datas(page, 'faixa')).toEqual([]);
  for (const id of ['a-seguir', 'dias-anteriores', 'carregar-reservas'])
    await expect(page.getByTestId(id), id).toHaveCount(0);
  await page.getByTestId('aba-reservas').click();
  await expect(page.getByTestId('reservas')).toContainText(vazio);
});

test('Item 6: as reservas não carregaram: capa, a mensagem e carregar-reservas, e não o vazio; ele traz o roteiro', async ({
  page,
}) => {
  await semFundo(page);
  const m = await abrir(page, {
    preparo: (m) => {
      cena(m);
      m.regra(LISTA, SEM_REDE);
    },
  });
  await expect(page.getByTestId('capa-viagem')).toBeVisible();
  await expect(roteiro(page)).toContainText('Não foi possível carregar as reservas');
  await expect(roteiro(page)).not.toContainText(/computador|Nada marcado/);
  expect(await datas(page, 'faixa')).toEqual([]);
  await page.getByTestId('carregar-reservas').click();
  await expect(dia(page, '2027-06-15')).toContainText('Museu');
  await expect(roteiro(page)).not.toContainText('Não foi possível');
  expect(m.contarEnviados(LISTA)).toBe(2);
});

// ---------------------------------------------------------------------------------------------------------------------
test('P181: a seção à vista tem aria-busy enquanto lê, inclusive ao reler, e deixa de ter com sucesso ou falha', async ({
  page,
}) => {
  const m = await abrir(page);
  const ocupada = page.locator('[aria-busy="true"]').filter({ visible: true });
  await expect(ocupada).toHaveCount(0);
  for (const [aba, falha] of [
    ['roteiro', false],
    ['reservas', true],
    ['grupo', false],
  ] as const) {
    await page.getByTestId(`aba-${aba}`).click();
    await esperarLeitura(page);
    const casa = aba === 'grupo' ? /^GET .*\/convites$/ : LISTA;
    const liberar = m.segurar(casa);
    if (falha) m.regra(casa, SEM_REDE);
    const n = m.contarEnviados(casa);
    await page.getByTestId('atualizar').click();
    await expect.poll(() => m.contarEnviados(casa), aba).toBe(n + 1);
    await page.waitForTimeout(300);
    await expect(ocupada, `${aba}: lendo`).toHaveCount(1);
    expect(await ocupada.evaluate((e) => e.getBoundingClientRect().height), `${aba}: é a seção`).toBeGreaterThan(200);
    liberar();
    await expect(ocupada, `${aba}: leu`).toHaveCount(0);
  }
});
