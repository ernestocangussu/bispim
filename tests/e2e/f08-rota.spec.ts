import type { Locator, Page } from '@playwright/test';
import {
  COM_LINK_OBRIGATORIO,
  CRIAR,
  EDITAR,
  linkDoLugar,
  SEM_LINK,
  simularF03,
  type MundoF03,
} from './f03-tela-apoio';
import { recuperacaoSimulada } from './f16-apoio';
import { esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F08, PR 1, telas: o campo do link no computador e "Como chegar" no iPhone e no computador, com a API simulada.
// Leitura do link e link de rota: tests/scripts/f08-rota-maps.test.ts; gravação e permissões: tests/unit/f08-mapas.test.ts.
// Contraste (C10), toque e letra grande em todas as telas: estados "F08" de f16-estados.ts, medidos em f16-visual.spec.ts.

test.use({ serviceWorkers: 'block' });

const LINK = linkDoLugar('Museu do Farol', 12.3456, -45.6789);
const ROTA = 'https://www.google.com/maps/dir/?api=1&destination=';
const IPHONE = '/viagens/v1/reservas';
const ADMIN = '/admin/viagens/v1/reservas';
const INICIO = { local: '2027-01-12T10:00', fuso: 'Europe/Lisbon' };
const NOME_DIFICIL = 'Café & Estação São João, nº #1 + Farol';

/** Ana com uma reserva de cada caso do "Como chegar". */
function cena(m: MundoF03) {
  const ana = m.pessoa('Ana', 'ana');
  const v = m.viagem({ id: 'v1', nome: 'Praia', criador: ana });
  const r = (id: string, tipo: string, o: { origem?: string; mapsLink?: string }) =>
    m.reserva(v, ana, { id, tipo, titulo: `Título ${id}`, inicio: INICIO, ...o });
  r('hotel', 'hospedagem', { origem: 'Pousada do Farol', mapsLink: LINK });
  r('sem-local', 'evento', { mapsLink: LINK });
  r('voo', 'voo', { origem: NOME_DIFICIL });
  r('antiga', 'restaurante', { origem: 'Rua do Farol, 1' });
  r('nada', 'trem', {});
  m.entrarComo(ana);
}

/** Pedidos a qualquer endereço fora do app. Nada sai de verdade: o que for ao Google recebe uma página vazia. */
async function abrir(page: Page, caminho: string) {
  const fora: string[] = [];
  await page
    .context()
    .route(/^https?:\/\/(?!localhost[:/])/, (r) =>
      r.fulfill({ status: 200, contentType: 'text/html', body: '<title>Mapa</title>' }),
    );
  page.context().on('request', (r) => {
    if (/^https?:/.test(r.url()) && new URL(r.url()).hostname !== 'localhost') fora.push(r.url());
  });
  const m = await simularF03(page, cena);
  await recuperacaoSimulada(page, true);
  await page.goto(caminho);
  await expect(page.getByTestId('reserva-hotel')).toBeVisible();
  return { m, fora };
}
async function nova(page: Page, tipo: string) {
  await page.getByTestId('nova-reserva').click();
  await page.getByTestId('campo-tipo').selectOption(tipo);
  await page.getByTestId('campo-titulo').fill('Nova');
  await page.getByTestId('campo-inicio-data').fill('2027-01-15');
}
const campo = (page: Page) => page.getByTestId('campo-maps-link');
const salvar = (page: Page) => page.getByTestId('salvar-reserva').click();

/** A mensagem está no campo: ligada por aria-describedby, com o foco nele, e não no erro geral. Devolve o texto. */
async function erroNoCampo(page: Page): Promise<string> {
  const erro = page.getByTestId('erro-maps-link');
  await expect(erro).toBeVisible();
  await expect(campo(page)).toBeFocused();
  const id = await erro.getAttribute('id');
  expect(id).toBeTruthy();
  expect((await campo(page).getAttribute('aria-describedby'))?.split(/\s+/)).toContain(id);
  await expect(page.getByTestId('erro')).toHaveCount(0);
  return (await erro.innerText()).trim();
}

/** Endereço, aba nova, texto à vista (só "Como chegar", em uma linha) e nome acessível, com o do local. */
async function conferirRota(alvo: Locator, destino: string, nome: string) {
  await expect(alvo).toBeVisible();
  const href = (await alvo.getAttribute('href'))!;
  expect(href.startsWith(ROTA), href).toBe(true);
  expect(new URL(href).searchParams.get('destination')).toBe(destino);
  await expect(alvo).toHaveAttribute('target', '_blank');
  expect((await alvo.getAttribute('rel'))!.split(' ').sort()).toEqual(['noopener', 'noreferrer']);
  expect((await alvo.innerText()).trim()).toBe('Como chegar');
  const linhas = await alvo.evaluate((e) => {
    const f = document.createRange();
    f.selectNodeContents(e);
    const passo = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    const topos = new Set<number>();
    while (passo.nextNode()) {
      f.selectNodeContents(passo.currentNode);
      for (const r of f.getClientRects()) if (r.width > 1) topos.add(Math.round(r.top));
    }
    return topos.size;
  });
  expect(linhas, 'linhas do texto').toBe(1);
  await expect(alvo).toHaveAccessibleName(`Como chegar: ${nome}`);
}

test.describe('Computador: o campo do link', () => {
  test('C1: hospedagem, restaurante, atração e evento sem link → mensagem no campo, com o foco; nada é enviado', async ({
    page,
  }) => {
    const { m } = await abrir(page, ADMIN);
    await nova(page, 'voo');
    for (const tipo of COM_LINK_OBRIGATORIO) {
      await page.getByTestId('campo-tipo').selectOption(tipo);
      await expect(campo(page), tipo).toBeVisible();
      await salvar(page);
      expect(await erroNoCampo(page), tipo).not.toBe('');
      await page.getByTestId('campo-titulo').focus();
    }
    expect(await m.contarEnviadosDepois(CRIAR)).toBe(0);
    await expect(page.getByTestId('form-reserva')).toBeVisible();
  });

  test('C2: o campo some em voo, trem, ônibus e traslado, que salvam sem link; aparece nos outros, com a instrução', async ({
    page,
  }) => {
    const { m } = await abrir(page, ADMIN);
    await nova(page, 'voo');
    for (const tipo of [...COM_LINK_OBRIGATORIO, 'outro']) {
      await page.getByTestId('campo-tipo').selectOption(tipo);
      await expect(campo(page), tipo).toBeVisible();
    }
    await expect(page.getByTestId('form-reserva')).toContainText(
      'Cole o link do lugar no Google Maps: o da barra do navegador ou o do botão Compartilhar',
    );
    for (const tipo of SEM_LINK) {
      await page.getByTestId('campo-tipo').selectOption(tipo);
      await expect(campo(page), tipo).toHaveCount(0);
    }
    await salvar(page);
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(await m.contarEnviadosDepois(CRIAR)).toBe(1);
    expect(m.reservas.find((r) => r.titulo === 'Nova')).toMatchObject({ tipo: 'traslado', mapsLink: null });
  });

  test('C3/C5: colar o link confirma o nome, preenche o local e salva; o cartão novo leva ao pino', async ({
    page,
  }) => {
    const { m } = await abrir(page, ADMIN);
    await nova(page, 'atracao');
    await campo(page).fill(LINK);
    await expect(page.getByTestId('lugar-lido')).toContainText('Museu do Farol');
    await expect(page.getByTestId('campo-origem')).toHaveValue('Museu do Farol');
    await salvar(page);
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(m.corpos(CRIAR)[0]).toMatchObject({ mapsLink: LINK, origem: 'Museu do Farol' });
    const id = m.reservas.find((r) => r.titulo === 'Nova')!.id;
    await conferirRota(
      page.getByTestId(`reserva-${id}`).getByTestId('como-chegar'),
      '12.3456,-45.6789',
      'Museu do Farol',
    );
  });

  test('C4: link curto, de rota, de lista e de outro site → mensagem no campo que diz o que fazer; nada é enviado', async ({
    page,
  }) => {
    const { m } = await abrir(page, ADMIN);
    await nova(page, 'evento');
    for (const link of [
      'https://maps.app.goo.gl/AbCdEf123',
      'https://www.google.com/maps/dir/Praça/Museu/@12.3,-45.6,13z/data=!4m2!4m1!3e0',
      'https://www.google.com/maps/@12.3,-45.6,12z/data=!4m3!11m2!2sAbCdEf!3e3',
      'https://exemplo.test/museu',
    ]) {
      await campo(page).fill(link);
      await salvar(page);
      // O que fazer: abrir o lugar no Google Maps e copiar o endereço da barra.
      expect(await erroNoCampo(page), link).toMatch(/(abra|copie|cole|use).*(Google Maps|barra)/is);
      await expect(page.getByTestId('lugar-lido'), link).toHaveCount(0);
      await page.getByTestId('campo-titulo').focus();
    }
    expect(await m.contarEnviadosDepois(CRIAR)).toBe(0);
  });

  test('C6: editar só o título de uma reserva antiga sem link → o link é exigido no campo; com ele, salva', async ({
    page,
  }) => {
    const { m } = await abrir(page, ADMIN);
    await page.getByTestId('editar-reserva-antiga').click();
    await page.getByTestId('campo-titulo').fill('Jantar');
    await salvar(page);
    await erroNoCampo(page);
    expect(m.porId('antiga')!.titulo).toBe('Título antiga');
    await campo(page).fill(LINK);
    await salvar(page);
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(m.porId('antiga')).toMatchObject({ titulo: 'Jantar', mapsLink: LINK, origem: 'Rua do Farol, 1' });
  });

  test('C7: trocar hospedagem por voo e salvar → sem link nem ponto; "Como chegar" passa a usar o local', async ({
    page,
  }) => {
    const { m } = await abrir(page, ADMIN);
    await page.getByTestId('editar-reserva-hotel').click();
    await expect(campo(page)).toHaveValue(LINK);
    await page.getByTestId('campo-tipo').selectOption('voo');
    await salvar(page);
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(await m.contarEnviadosDepois(EDITAR)).toBe(1);
    expect(m.porId('hotel')).toMatchObject({ tipo: 'voo', mapsLink: null, ponto: null });
    await conferirRota(
      page.getByTestId('reserva-hotel').getByTestId('como-chegar'),
      'Pousada do Farol',
      'Pousada do Farol',
    );
  });

  test('Esclarecimento 1: o servidor recusa um link que a tela aceitou → mensagem no campo, com o foco; some ao mudar o link ou o tipo', async ({
    page,
  }) => {
    const { m } = await abrir(page, ADMIN);
    await nova(page, 'evento');
    await campo(page).fill(LINK);
    const recusar = async (erro: string) => {
      m.regra(CRIAR, { status: 400, json: { erro } });
      await salvar(page);
      expect(await erroNoCampo(page), erro).not.toBe('');
    };
    await recusar('link_sem_lugar');
    await campo(page).fill(linkDoLugar('Praça', 1.5, 2.5));
    await expect(page.getByTestId('erro-maps-link')).toHaveCount(0);
    await recusar('link_nao_usado');
    await page.getByTestId('campo-tipo').selectOption('restaurante');
    await expect(campo(page)).toBeVisible();
    await expect(page.getByTestId('erro-maps-link')).toHaveCount(0);
    expect(m.contar(CRIAR), 'os dois pedidos chegaram ao servidor').toBe(2);
    expect(await m.contarEnviadosDepois(CRIAR), 'nenhum pedido a mais').toBe(2);
  });

  test('C1/C7: com o formulário aberto, outra pessoa tira o link; trocar só o tipo salva de primeira, com o link no pedido', async ({
    page,
  }) => {
    const { m } = await abrir(page, ADMIN);
    await page.getByTestId('editar-reserva-hotel').click();
    await expect(campo(page)).toHaveValue(LINK);
    Object.assign(m.porId('hotel')!, { tipo: 'outro', mapsLink: null, ponto: null });
    await page.getByTestId('campo-tipo').selectOption('evento');
    await salvar(page);
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(await m.contarEnviadosDepois(EDITAR)).toBe(1);
    expect(m.corpos(EDITAR)[0]).toMatchObject({ tipo: 'evento', mapsLink: LINK });
    expect(m.porId('hotel')).toMatchObject({ tipo: 'evento', mapsLink: LINK });
  });

  test('Esclarecimento 3: outro link troca o local que veio do link; o que a pessoa digitou não muda; nome longo é cortado em 120', async ({
    page,
  }) => {
    await abrir(page, ADMIN);
    await nova(page, 'evento');
    const local = page.getByTestId('campo-origem');
    await campo(page).fill(LINK);
    await expect(local).toHaveValue('Museu do Farol');
    const longo = 'Praça '.repeat(30).trim();
    await campo(page).fill(linkDoLugar(longo, 1.5, 2.5));
    await expect(local).toHaveValue(/^(Praça ?){20}$/);
    expect((await local.inputValue()).length).toBeLessThanOrEqual(120);
    await local.fill('Portão 3');
    await campo(page).fill(LINK);
    await expect(page.getByTestId('lugar-lido')).toContainText('Museu do Farol');
    await expect(local).toHaveValue('Portão 3');
  });
});

for (const [onde, caminho] of [
  ['iPhone', IPHONE],
  ['computador', ADMIN],
] as const)
  test.describe(`Como chegar, ${onde}`, () => {
    /** O lugar do "Como chegar" de uma reserva: no iPhone, o detalhe; no computador, o cartão. */
    const em = async (page: Page, id: string) => {
      if (caminho === ADMIN) return page.getByTestId(`reserva-${id}`);
      await page.goto(`${IPHONE}?reserva=${id}`);
      const d = page.getByTestId('detalhe-reserva');
      await expect(d).toContainText(`Título ${id}`);
      return d;
    };

    test(`C5/C6/C8: ${onde}: leva ao ponto; sem ele, ao local pelo nome inteiro; sem os dois, não aparece`, async ({
      page,
    }) => {
      await abrir(page, caminho);
      for (const [id, destino, nome] of [
        ['hotel', '12.3456,-45.6789', 'Pousada do Farol'],
        ['sem-local', '12.3456,-45.6789', 'Título sem-local'],
        ['voo', NOME_DIFICIL, NOME_DIFICIL],
        ['antiga', 'Rua do Farol, 1', 'Rua do Farol, 1'],
      ] as const)
        await conferirRota((await em(page, id)).getByTestId('como-chegar'), destino, nome);
      const nada = await em(page, 'nada');
      await expect(nada).toBeVisible();
      await expect(nada.getByTestId('como-chegar')).toHaveCount(0);
    });

    test(`C9/C10: ${onde}: nada vai ao Google antes do toque; tocar abre a rota em outra aba e a tela fica como estava`, async ({
      page,
    }) => {
      const { fora } = await abrir(page, caminho);
      let lugar = page.getByTestId('reserva-hotel');
      if (caminho === IPHONE) {
        await page.getByTestId('abrir-reserva-hotel').click();
        lugar = page.getByTestId('detalhe-reserva');
      }
      const link = lugar.getByTestId('como-chegar');
      await expect(link).toBeVisible();
      await esperarParada(page);
      const caixa = (await link.boundingBox())!;
      expect(Math.min(caixa.height, caixa.width), 'C10: toque de 44 px').toBeGreaterThanOrEqual(43.99);
      const endereco = page.url();
      const href = await link.getAttribute('href');
      await page.waitForTimeout(500);
      expect(fora, 'pedidos antes do toque').toEqual([]);

      const [aba] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
      await aba.waitForLoadState();
      expect(aba.url()).toBe(href);
      expect(fora.length, 'controle: o pedido do toque é visto').toBeGreaterThan(0);
      expect(await aba.evaluate(() => window.opener === null && document.referrer === '')).toBe(true);
      await aba.close();
      expect(page.url()).toBe(endereco);
      await expect(link).toBeVisible();
    });
  });
