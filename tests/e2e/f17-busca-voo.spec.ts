import type { Page, Route, TestInfo } from '@playwright/test';
import { CRIAR, simularF03, type MundoF03 } from './f03-tela-apoio';
import { recuperacaoSimulada } from './f16-apoio';
import { abrirReserva } from './f16-navegar';
import { expect, test } from './helpers';

// F17, PR 2, telas com a API simulada (iphone-pro (WebKit) e desktop (Chromium)): o que só existe na tela e não está em f17-busca-voo.passkey.spec.ts
// (de ponta a ponta): a mensagem de cada erro da busca (C13, sem internet), o cartão do Pacífico (-1) e a atribuição
// no detalhe de voo com número (C15), no iPhone e no computador. O formulário é só do computador (desktop).
// GET /api/voos é respondido aqui, no formato da spec ({voos, fonte} ou {erro}).

test.use({ serviceWorkers: 'block' });

const IPHONE = '/viagens/v1/reservas';
const ADMIN = '/admin/viagens/v1/reservas';
const INICIO = { local: '2027-03-10T22:00', fuso: 'America/Sao_Paulo' };
const PREENCHER_A_MAO = 'Você pode preencher à mão';

function cena(m: MundoF03) {
  const ana = m.pessoa('Ana', 'ana');
  const v = m.viagem({ id: 'v1', nome: 'Londres', criador: ana, dataInicio: '2027-03-10', dataFim: '2027-03-20' });
  const r = (id: string, tipo: string, o: Record<string, unknown> = {}) =>
    m.reserva(v, ana, { id, tipo, titulo: `Título ${id}`, inicio: INICIO, ...o });
  r('voo', 'voo', { empresa: 'Linhas Exemplo', numero: 'AB 1234', origem: 'GRU', destino: 'LHR' });
  r('semnumero', 'voo', { empresa: 'Linhas Exemplo', origem: 'GIG' });
  r('trem', 'trem', { empresa: 'Eurostar', numero: '9014', origem: 'St Pancras' });
  m.entrarComo(ana);
}

type RespostaVoos = { status: number; json: unknown } | 'sem-internet';
/** Responde GET /api/voos com a próxima resposta da fila (a última se repete). */
async function simularVoos(page: Page, fila: RespostaVoos[]) {
  const pedidos: URL[] = [];
  await page.route(
    (url) => url.pathname === '/api/voos',
    async (rota: Route) => {
      pedidos.push(new URL(rota.request().url()));
      const r = fila.length > 1 ? fila.shift()! : fila[0]!;
      if (r === 'sem-internet') return rota.abort('internetdisconnected');
      return rota.fulfill({ status: r.status, json: r.json });
    },
  );
  return pedidos;
}

async function abrir(page: Page, caminho: string) {
  const m = await simularF03(page, cena);
  await recuperacaoSimulada(page, true);
  await page.goto(caminho);
  await expect(page.getByTestId('reserva-voo')).toBeVisible();
  return m;
}
const campo = (page: Page, nome: string) => page.getByTestId(`campo-${nome}`);
const cartoes = (page: Page) => page.locator('[data-testid^="voo-encontrado-"]');
async function novoVoo(page: Page, numero: string) {
  await page.getByTestId('nova-reserva').click();
  await campo(page, 'tipo').selectOption('voo');
  await campo(page, 'numero').fill(numero);
  await campo(page, 'inicio-data').fill('2027-03-10');
}
const soComputador = (info: TestInfo) =>
  test.skip(info.project.name !== 'desktop', 'cadastro de reserva é só no computador (F16)');
const erro = (status: number, codigo: string) => ({ status, json: { erro: codigo } });

/** Texto da mensagem de erro depois de buscar com a resposta dada. */
async function mensagemDe(page: Page, fila: RespostaVoos[], resposta: RespostaVoos) {
  fila.push(resposta);
  fila.shift();
  await page.getByTestId('buscar-voo').click();
  const e = page.getByTestId('erro-busca-voo');
  await expect(e).toBeVisible();
  await expect(cartoes(page)).toHaveCount(0);
  return (await e.innerText()).trim();
}

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C13: erro na busca, no computador', () => {
  test('C13: 503 busca_indisponivel ou sem internet → a busca não está disponível, dá para preencher à mão; o formulário continua usável e salva o que está na tela', async ({
    page,
  }, info) => {
    soComputador(info);
    const m = await abrir(page, ADMIN);
    const fila: RespostaVoos[] = [erro(503, 'busca_indisponivel')];
    await simularVoos(page, fila);
    await novoVoo(page, 'ab 1234');
    const t503 = await mensagemDe(page, fila, erro(503, 'busca_indisponivel'));
    expect(t503).toContain(PREENCHER_A_MAO);
    expect(t503).toMatch(/não está disponível|indisponível/i);
    const semRede = await mensagemDe(page, fila, 'sem-internet');
    expect(semRede).toContain(PREENCHER_A_MAO);

    // O formulário continua usável: preenche à mão e salva.
    await campo(page, 'titulo').fill('Voo à mão');
    await campo(page, 'empresa').fill('Linhas Exemplo');
    await campo(page, 'origem').fill('GRU');
    await campo(page, 'destino').fill('LHR');
    await campo(page, 'inicio-hora').fill('22:00');
    await campo(page, 'inicio-fuso').selectOption('America/Sao_Paulo');
    await page.getByTestId('salvar-reserva').click();
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(m.corpos(CRIAR)).toEqual([
      expect.objectContaining({
        tipo: 'voo',
        titulo: 'Voo à mão',
        empresa: 'Linhas Exemplo',
        numero: 'ab 1234',
        origem: 'GRU',
        destino: 'LHR',
      }),
    ]);
  });

  test('Telas: cada erro tem texto próprio (404, 429, 503), sempre com "Você pode preencher à mão"; depois do erro, buscar de novo mostra o cartão', async ({
    page,
  }, info) => {
    soComputador(info);
    await abrir(page, ADMIN);
    const fila: RespostaVoos[] = [erro(404, 'voo_nao_encontrado')];
    const pedidos = await simularVoos(page, fila);
    await novoVoo(page, 'ab 1234');
    const textos = {
      voo_nao_encontrado: await mensagemDe(page, fila, erro(404, 'voo_nao_encontrado')),
      muitas_buscas: await mensagemDe(page, fila, erro(429, 'muitas_buscas')),
      busca_indisponivel: await mensagemDe(page, fila, erro(503, 'busca_indisponivel')),
    };
    for (const [codigo, t] of Object.entries(textos)) expect(t, codigo).toContain(PREENCHER_A_MAO);
    expect(new Set(Object.values(textos)).size, JSON.stringify(textos)).toBe(3);
    expect(pedidos.at(-1)!.searchParams.get('data')).toBe('2027-03-10');

    fila.push({ status: 200, json: { voos: [VOO_AB], fonte: 'aerodatabox' } });
    fila.shift();
    await page.getByTestId('buscar-voo').click();
    await expect(cartoes(page)).toHaveCount(1);
    await expect(page.getByTestId('erro-busca-voo')).toHaveCount(0);
  });
});

const ponta = (iata: string, aeroporto: string, cidade: string, fuso: string, local: string) => ({
  iata,
  aeroporto,
  cidade,
  fuso,
  local,
});
const VOO_AB = {
  numero: 'AB 1234',
  companhia: 'Linhas Exemplo',
  partida: ponta('GRU', 'São Paulo Guarulhos', 'São Paulo', 'America/Sao_Paulo', '2027-03-10T22:00'),
  chegada: ponta('LHR', 'Londres Heathrow', 'Londres', 'Europe/London', '2027-03-11T13:40'),
};

test.describe('Borda: chegada no dia anterior (Pacífico)', () => {
  test('Borda: o cartão mostra -1 quando chega no dia anterior pelo relógio local; usar preenche as datas como programadas', async ({
    page,
  }, info) => {
    soComputador(info);
    await abrir(page, ADMIN);
    const voo = {
      numero: 'NZ 8',
      companhia: 'Linhas Exemplo',
      partida: ponta('AKL', 'Auckland', 'Auckland', 'Pacific/Auckland', '2027-03-11T00:30'),
      chegada: ponta('HNL', 'Honolulu', 'Honolulu', 'Pacific/Honolulu', '2027-03-10T10:30'),
    };
    await simularVoos(page, [{ status: 200, json: { voos: [voo], fonte: 'aerodatabox' } }]);
    await novoVoo(page, 'nz 8');
    await page.getByTestId('buscar-voo').click();
    await expect(cartoes(page)).toHaveCount(1);
    await expect(cartoes(page).first()).toContainText(/NZ 8\s*·\s*AKL 00:30\s*→\s*HNL 10:30\s*[-−]1/);
    await page.locator('[data-testid^="usar-voo-"]').first().click();
    await expect(campo(page, 'inicio-data')).toHaveValue('2027-03-11');
    await expect(campo(page, 'inicio-fuso')).toHaveValue('Pacific/Auckland');
    await expect(campo(page, 'fim-data')).toHaveValue('2027-03-10');
    await expect(campo(page, 'fim-fuso')).toHaveValue('Pacific/Honolulu');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C15: atribuição no detalhe', () => {
  test('C15: voo com número mostra "Dados de voo: AeroDataBox" com link sem noreferrer; voo sem número e trem não mostram', async ({
    page,
  }, info) => {
    const noIphone = info.project.name !== 'desktop';
    await abrir(page, noIphone ? IPHONE : ADMIN);
    const detalhe = async (id: string) => {
      if (!noIphone) return abrirReserva(page, id);
      await page.goto(`${IPHONE}?reserva=${id}`);
      const d = page.getByTestId('detalhe-reserva');
      await expect(d).toBeVisible();
      return d;
    };
    const d = await detalhe('voo');
    const atribuicao = d.getByTestId('atribuicao-voo');
    await expect(atribuicao).toBeVisible();
    await expect(atribuicao).toContainText('Dados de voo: AeroDataBox');
    const link = d.locator('[data-testid="atribuicao-voo"] a, a[data-testid="atribuicao-voo"]');
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute('href', /^https:\/\/aerodatabox\.com\/?$/);
    const rel = ((await link.getAttribute('rel')) ?? '').toLowerCase().split(/\s+/);
    expect(rel, 'os termos proíbem noreferrer').not.toContain('noreferrer');
    for (const id of ['semnumero', 'trem'])
      await expect((await detalhe(id)).getByTestId('atribuicao-voo'), id).toHaveCount(0);
  });
});
