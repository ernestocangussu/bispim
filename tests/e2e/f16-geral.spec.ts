import type { Page } from '@playwright/test';
import { LISTA } from './f03-tela-apoio';
import { ate, campoLink, campoNome, barra, J, LER, LER_ORDEM, type MundoF10 } from './f10-apoio';
import { doDia, esperarNavegar } from './f12-apoio';
import { SEM_REDE, type ViagemSim } from './f14-tela-apoio';
import { irEVoltar, rolagem } from './f16-apoio';
import { abrirGeral, datasDe, diaGeral, geral, GERAL, proximas, RESERVAS, reservar } from './f16-geral-apoio';
import { abrirEdicao, abrirOpcoes, esperarLeitura, fecharCamada } from './f16-navegar';
import { campo, continuar, digitarEm, formulario, noCaminho, perguntou, semPergunta, TEXTO } from './f16-texto-apoio';
import { expect, test } from './helpers';

// F16, PR 4a (E1, E3 a E10, E12, B6 e B7): a Visão geral da viagem no computador, com a API simulada. As contas (noites,
// próximas, fora das datas e textos): tests/scripts/f16-visao-geral.test.ts. Endereço de cada seção, recarregar, voltar e
// avançar (E2): f12-roteiro.spec.ts (C11); "Voltar" ao iPhone (E2): f10-editar-iphone.spec.ts (C43). Largura e contraste
// (E11, B9): f16-geral-largura.spec.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo', viewport: { width: 1280, height: 820 } });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'a Visão geral só existe no computador');
});

const painel = (page: Page) => page.getByTestId('painel-reserva');
const aResolver = (page: Page) => page.getByTestId('a-resolver');
const noites = (page: Page) => page.getByTestId('noites-sem-hospedagem');
const fora = (page: Page) => page.getByTestId('reservas-fora');
const contagem = (page: Page) => page.getByTestId('contagem');
const TRES_NOITES = /^Ninguém tem hospedagem em 3 noites, a partir de .*18.*$/;
/** Nada que a tela só pode dizer depois de ler. */
const AFIRMA = /nenhuma reserva|ninguém tem hospedagem|fora das datas|nada marcado/i;

/** Marca a página: se ela recarregar, a marca some. */
const marcar = (page: Page) => page.evaluate(() => void ((window as unknown as { mesma: boolean }).mesma = true));
const semRecarregar = async (page: Page) =>
  expect(await page.evaluate(() => (window as unknown as { mesma?: boolean }).mesma), 'não recarregou').toBe(true);

const titulo = (page: Page, dia: string) => doDia(page, dia).getByRole('heading', { level: 3 }).first();
/** O salto chegou: o Roteiro na tela, com o foco no título do dia. */
async function saltou(page: Page, dia: string) {
  await noCaminho(page, `${GERAL}/roteiro`);
  await expect(titulo(page, dia)).toBeFocused();
  await expect(titulo(page, dia)).toBeInViewport({ ratio: 1 });
}
const topoDe = (page: Page, dia: string) => titulo(page, dia).evaluate((e) => e.getBoundingClientRect().top);
/** A reserva aberta no painel, em Reservas. */
async function abriuReserva(page: Page, id: string, texto: string) {
  await expect.poll(() => new URL(page.url()).pathname + new URL(page.url()).search).toBe(`${RESERVAS}?reserva=${id}`);
  await expect(painel(page)).toContainText(texto);
  await expect(page.getByTestId('fechar-detalhe')).toBeVisible();
}

// ---------------------------------------------------------------------------------------------------------------------
test('E1: a capa, "A resolver", dia a dia, próximas e grupo, nesta ordem; a seção marcada e as opções ao alcance', async ({
  page,
}) => {
  await abrirGeral(page);
  const ordem = await geral(page).evaluate((s) =>
    [...s.querySelectorAll<HTMLElement>('[data-testid]')]
      .map((e) => e.dataset.testid!.replace(/^dia-geral-.*/, 'dia-geral'))
      .filter((id) => ['capa-viagem', 'a-resolver', 'dia-geral', 'proximas-reservas', 'grupo-geral'].includes(id))
      .filter((id, i, todos) => id !== todos[i - 1]),
  );
  expect(ordem).toEqual(['capa-viagem', 'a-resolver', 'dia-geral', 'proximas-reservas', 'grupo-geral']);
  const capa = page.getByTestId('capa-viagem');
  await expect(capa.getByTestId('titulo-viagem')).toHaveText('Praia');
  await expect(page.getByTestId('titulo-viagem'), 'um nome só na página').toHaveCount(1);
  await expect(capa).toContainText('12 a 21 de junho de 2027');
  await expect(capa.getByTestId('contagem')).toHaveText(/^Dia\s*4\s*de\s*10$/);
  await expect(capa, 'com duas pessoas, sem "+n"').not.toContainText(/\+\d/);
  for (const nome of ['Ana', 'Bia']) await expect(page.getByTestId('grupo-geral')).toContainText(nome);
  await expect(page.getByTestId('aba-geral')).toHaveText('Visão geral');
  await expect(page.getByTestId('aba-geral')).toHaveAttribute('aria-current', 'page');
  await abrirOpcoes(page);
  await expect(page.getByTestId('editar-viagem')).toBeVisible();
});

test('E1: outro membro vê o mesmo, com sair, e sem editar nem excluir; com 6 pessoas, 4 avatares e "+2"', async ({
  page,
}) => {
  await abrirGeral(page, {
    eu: 'bia',
    mais: (m, v) => ['Caio', 'Davi', 'Eva', 'Fábio'].forEach((n) => v.ativos.push(m.pessoa(n).id)),
  });
  await expect(noites(page)).toHaveText(TRES_NOITES);
  const capa = page.getByTestId('capa-viagem');
  await expect(capa.getByText('+2', { exact: true })).toBeVisible();
  await expect(capa.getByText(/^[A-Z]$/).filter({ visible: true })).toHaveCount(4);
  await abrirOpcoes(page);
  await expect(page.getByTestId('sair-viagem')).toBeVisible();
  for (const id of ['editar-viagem', 'excluir-viagem']) await expect(page.getByTestId(id)).toHaveCount(0);
});

test('Interface: criar uma viagem abre a Visão geral dela', async ({ page }) => {
  await abrirGeral(page, { caminho: `${GERAL}/grupo` });
  await page.getByTestId('nova-viagem').click();
  await page.getByTestId('campo-nome-viagem').fill('Serra');
  await page.getByTestId('campo-inicio').fill(J(25));
  await page.getByTestId('campo-fim').fill(J(28));
  await page.getByTestId('salvar-viagem').click();
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Serra');
  await expect(page).toHaveURL(/\/admin\/viagens\/[^/]+$/);
  await expect(geral(page)).toBeVisible();
  await expect(contagem(page)).toHaveText(/^Faltam\s*10\s*dias$/);
});

test('Restrição: abrir a viagem não pede nada além do que Reservas pede; a ordem do dia e os transportes não são lidos', async ({
  page,
}) => {
  const pedidos: string[] = [];
  page.on('request', (r) => {
    const { pathname } = new URL(r.url());
    if (pathname.startsWith('/api/')) pedidos.push(`${r.method()} ${pathname}`);
  });
  await abrirGeral(page);
  await page.waitForTimeout(500); // um pedido atrasado, se houvesse, já teria saído
  const naGeral = pedidos.splice(0).sort();
  await page.goto(RESERVAS);
  await expect(page.getByTestId('nova-reserva')).toBeVisible();
  await esperarLeitura(page);
  await page.waitForTimeout(500);
  const emReservas = pedidos.splice(0).sort();
  expect(emReservas.length).toBeGreaterThan(3);
  expect(naGeral).toEqual(emReservas);
  expect(naGeral.filter((p) => /\/(ordem|trechos)/.test(p))).toEqual([]);
});

// ---------------------------------------------------------------------------------------------------------------------
test('E3: um botão por dia, com o dia, até 2 ícones, "+n", os lugares, a marca da noite, hoje destacado e o nome lido', async ({
  page,
}) => {
  await abrirGeral(page);
  expect(await datasDe(page, 'dia-geral')).toEqual([12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 23].map(J));
  expect(await datasDe(page, 'noite-aberta')).toEqual([18, 19, 20].map(J));

  // Ícones fora da marca da noite; o dos lugares acompanha a quantidade.
  const icones = (d: number) =>
    diaGeral(page, J(d)).evaluate(
      (e) => [...e.querySelectorAll('svg')].filter((s) => !s.closest('[data-testid^="noite-aberta-"]')).length,
    );
  for (const [d, semana, tipos, resto, lugares] of [
    [12, 'sáb', 1, '', ''],
    [13, 'dom', 0, '', ''],
    [15, 'ter', 2, '', '1'],
    [17, 'qui', 2, '+2', '2'],
    [18, 'sex', 0, '', ''],
    [23, 'qua', 1, '', '1'],
  ] as const) {
    await expect(diaGeral(page, J(d)), `${d}`).toHaveText(
      new RegExp(`^${semana}\\s*${d}\\s*${resto && '\\' + resto}\\s*${lugares}$`),
    );
    expect(await icones(d), `${d}: ícones`).toBe(tipos + (lugares ? 1 : 0));
  }

  const nome = (d: number, texto: RegExp) => expect(diaGeral(page, J(d)), `${d}`).toHaveAccessibleName(texto);
  await nome(15, /^terça-feira, 15 de junho.*hoje.*2 reservas.*1 lugar\b/i);
  await nome(16, /^quarta-feira, 16 de junho.*2 reservas/i);
  await nome(17, /^quinta-feira, 17 de junho.*4 reservas.*2 lugares/i);
  await nome(19, /^sábado, 19 de junho.*ninguém tem hospedagem/i);
  for (const d of [12, 16, 17, 21]) await expect(diaGeral(page, J(d))).not.toHaveAccessibleName(/hospedagem nes|hoje/i);

  // Hoje: só ele marcado, e com uma cor que os outros não têm.
  const hoje = geral(page).locator('[data-testid^="dia-geral-"][aria-current]');
  await expect(hoje).toHaveCount(1);
  await expect(hoje).toHaveAttribute('data-testid', `dia-geral-${J(15)}`);
  const fundoDoNumero = (d: number) =>
    diaGeral(page, J(d))
      .getByText(String(d), { exact: true })
      .evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(await fundoDoNumero(15)).not.toBe(await fundoDoNumero(16));
});

test('E3: reservas do mesmo tipo no mesmo dia: nenhuma some da conta', async ({ page }) => {
  await abrirGeral(page, {
    mais: (m, v) => {
      for (let i = 1; i <= 5; i++) reservar(m, v)(`p${i}`, 'evento', `Passeio ${i}`, `${J(19)}T1${i}:00`);
    },
  });
  await expect(diaGeral(page, J(19))).toHaveAccessibleName(/5 reservas/);
  // Até 2 ícones, e "+n" para as outras: ícones mais n dão as cinco.
  const [icones, mais] = await diaGeral(page, J(19)).evaluate((e) => [
    [...e.querySelectorAll('svg')].filter((s) => !s.closest('[data-testid^="noite-aberta-"]')).length,
    Number(/\+(\d+)/.exec(e.textContent)?.[1] ?? 0),
  ]);
  expect(icones).toBeLessThanOrEqual(2);
  expect(icones! + mais!).toBe(5);
});

// P445: o dia no meio de uma hospedagem (depois da entrada e antes da saída, pelas datas locais). Só o nome lido muda.
const nomeDe = async (page: Page, d: number) =>
  (await diaGeral(page, J(d)).getAttribute('aria-label')) ?? (await diaGeral(page, J(d)).innerText());
/** Os títulos ditos como "hospedagem: {título}" no nome do dia, entre os da lista, um por vez que aparecem. */
const hospedagensLidas = async (page: Page, d: number, titulos: string[]) => {
  const nome = await nomeDe(page, d);
  const lidas = titulos.flatMap((x) =>
    Array<string>(nome.split(new RegExp(`hospedagem: ${x}`, 'i')).length - 1).fill(x),
  );
  // Nenhuma a mais, com título fora da lista.
  expect(nome.match(/hospedagem: /gi)?.length ?? 0, `${d}: "${nome}"`).toBe(lidas.length);
  return lidas;
};
const HOTEL = 'Hotel Exemplo';

test('E3 (P445): dia no meio de uma hospedagem, sem mais nada: o nome diz a hospedagem, e não "nada marcado"; na tela, nada muda', async ({
  page,
}) => {
  await abrirGeral(page);
  for (const [d, semana, extenso] of [
    [13, 'dom', 'domingo, 13 de junho'],
    [14, 'seg', 'segunda-feira, 14 de junho'],
  ] as const) {
    await expect(diaGeral(page, J(d))).toHaveText(new RegExp(`^${semana}\\s*${d}$`));
    await expect(diaGeral(page, J(d)).locator('svg'), `${d}: ícones`).toHaveCount(0);
    await expect(diaGeral(page, J(d))).toHaveAccessibleName(new RegExp(`^${extenso}.*hospedagem: ${HOTEL}`, 'i'));
    await expect(diaGeral(page, J(d))).not.toHaveAccessibleName(/nada marcado/i);
    expect(await hospedagensLidas(page, d, [HOTEL])).toEqual([HOTEL]);
  }
});

test('E3 (P445): dia do meio com reservas ou lugar: o nome diz os dois; os ícones e o "+n" não mudam', async ({
  page,
}) => {
  await abrirGeral(page, { mais: (m) => void m.lugarPorId('farol')!.dias.push(J(14)) });
  for (const [d, texto, icones, diz] of [
    [14, /^seg\s*14\s*1$/, 1, [/1 lugar\b/]],
    [15, /^ter\s*15\s*1$/, 3, [/hoje/, /2 reservas/, /1 lugar\b/]],
    [16, /^qua\s*16$/, 2, [/2 reservas/]],
    [17, /^qui\s*17\s*\+2\s*2$/, 3, [/4 reservas/, /2 lugares/]],
  ] as const) {
    await expect(diaGeral(page, J(d))).toHaveText(texto);
    await expect(diaGeral(page, J(d)).locator('svg'), `${d}: ícones`).toHaveCount(icones);
    for (const x of diz) await expect(diaGeral(page, J(d))).toHaveAccessibleName(x);
    await expect(diaGeral(page, J(d))).not.toHaveAccessibleName(/nada marcado/i);
    expect(await hospedagensLidas(page, d, [HOTEL]), `${d}`).toEqual([HOTEL]);
  }
});

test('E3 (P445): duas hospedagens no mesmo dia: uma vez cada; no dia em que a segunda entra ou sai, só a primeira', async ({
  page,
}) => {
  await abrirGeral(page, {
    mais: (m, v) => void reservar(m, v)('casa', 'hospedagem', 'Casa Azul', `${J(13)}T15:00`, `${J(16)}T11:00`),
  });
  const lidas = (d: number) => hospedagensLidas(page, d, [HOTEL, 'Casa Azul']);
  for (const d of [14, 15]) expect(await lidas(d), `${d}`).toEqual([HOTEL, 'Casa Azul']);
  for (const d of [13, 16]) expect(await lidas(d), `${d}`).toEqual([HOTEL]);
  await expect(diaGeral(page, J(13))).toHaveAccessibleName(/1 reserva\b/);
  await expect(diaGeral(page, J(14)).locator('svg')).toHaveCount(0);
});

test('E3 (P445): o dia do meio sai das datas locais da hospedagem, e não das do computador', async ({ page }) => {
  // Em São Paulo, a entrada é ainda no dia 18 e a saída, no dia 20.
  await abrirGeral(page, {
    mais: (m, v) =>
      void reservar(m, v)('longe', 'hospedagem', 'Casa Longe', `${J(19)}T08:00`, `${J(21)}T10:00`, {
        fuso: 'Pacific/Auckland',
      }),
  });
  expect(await hospedagensLidas(page, 20, ['Casa Longe'])).toEqual(['Casa Longe']);
  for (const d of [19, 21]) expect(await hospedagensLidas(page, d, ['Casa Longe']), `${d}`).toEqual([]);
});

test('E3 (P445): na entrada, na saída e depois de uma hospedagem sem fim, o nome não diz a mais; dia livre continua "nada marcado"', async ({
  page,
}) => {
  await abrirGeral(page, {
    mais: (m, v) => void reservar(m, v)('semfim', 'hospedagem', 'Pousada', `${J(19)}T15:00`),
  });
  // 12: entrada do hotel; 18: saída; 19: entrada na pousada sem fim; 20 e 21: livres.
  for (const d of [12, 18, 19, 20, 21]) expect(await hospedagensLidas(page, d, [HOTEL, 'Pousada']), `${d}`).toEqual([]);
  for (const d of [12, 19]) await expect(diaGeral(page, J(d))).toHaveAccessibleName(/1 reserva\b/);
  for (const d of [20, 21]) await expect(diaGeral(page, J(d))).toHaveAccessibleName(/nada marcado/i);
});

test('B6: mais de 60 dias: a faixa mostra só os dias com algo, e hoje; as noites são contadas em todos', async ({
  page,
}) => {
  await abrirGeral(page, {
    mais: (m, v) => {
      // De 12/06 a 10/09: 91 dias.
      v.dataFim = '2027-09-10';
      m.reservas = m.reservas.filter((r) => ['hotel', 'voo'].includes(r.id));
      m.lugares = m.lugares.filter((l) => l.id === 'bar2');
    },
  });
  // Entrada e saída do hotel, hoje, o voo e o lugar.
  const dias = await datasDe(page, 'dia-geral');
  for (const d of [12, 15, 17, 23]) expect(dias).toContain(J(d));
  for (const d of [20, 21, 25]) expect(dias).not.toContain(J(d));
  expect(dias.every((d) => d <= J(23))).toBe(true);
  await expect(contagem(page)).toHaveText(/^Dia\s*4\s*de\s*91$/);
  // 90 noites, menos as 6 do hotel; as que já passaram estão entre elas.
  await expect(noites(page)).toHaveText(/^Ninguém tem hospedagem em 84 noites, a partir de .*18/);
});

test('B6 e E6: em viagem longa, a primeira noite aberta pode ser de um dia que o Roteiro não mostra: tocar leva a um dia dele, com o foco', async ({
  page,
}) => {
  await abrirGeral(page, {
    mais: (m, v) => {
      v.dataFim = '2027-09-10';
      m.reservas = m.reservas.filter((r) => r.id === 'voo');
      m.lugares = [];
      reservar(m, v)('noturno', 'voo', 'Voo noturno', `${J(15)}T22:00`, `${J(16)}T11:00`);
    },
  });
  expect(await datasDe(page, 'dia-geral')).not.toContain(J(16));
  await expect(noites(page)).toHaveText(/a partir de .*16/);
  await noites(page).click();
  await noCaminho(page, `${GERAL}/roteiro`);
  await expect(page.getByTestId('roteiro').locator('h3:focus')).toBeInViewport();
});

// ---------------------------------------------------------------------------------------------------------------------
test('E4: um dia do meio fica no alto do Roteiro, com o foco no título; o endereço não o guarda; recarregar abre no começo', async ({
  page,
}) => {
  await abrirGeral(page);
  await diaGeral(page, J(16)).click();
  await saltou(page, J(16));
  await expect.poll(() => topoDe(page, J(16)), 'no alto').toBeLessThan(160);
  expect(await topoDe(page, J(16))).toBeGreaterThanOrEqual(0);
  expect(await rolagem(page)).toBeGreaterThan(0);
  expect(page.url()).toMatch(/\/roteiro$/);
  await esperarLeitura(page);
  await page.reload();
  await expect(titulo(page, J(12))).toBeInViewport();
  await esperarLeitura(page);
  await page.waitForTimeout(300);
  expect(await rolagem(page), 'recarregado, no começo').toBe(0);
  await expect(titulo(page, J(16))).not.toBeFocused();
});

test('E4: o último dia fica à vista, o mais alto que a página permite, com o foco no título', async ({ page }) => {
  await abrirGeral(page);
  await diaGeral(page, J(23)).click();
  await saltou(page, J(23));
  await expect
    .poll(async () => {
      const [topo, agora] = [await topoDe(page, J(23)), await rolagem(page)];
      const fim = await rolagem(page, Infinity);
      await rolagem(page, agora);
      return topo < 160 || fim - agora <= 2;
    }, 'no alto, ou no fim da página')
    .toBe(true);
});

test('E4: com a ordem do Roteiro demorando, o salto espera os dias e acontece uma vez só', async ({ page }) => {
  const { m } = await abrirGeral(page);
  const soltar = m.segurar(LER_ORDEM);
  await diaGeral(page, J(16)).click();
  await expect.poll(() => m.contar(LER_ORDEM)).toBe(1);
  await page.waitForTimeout(400);
  await expect(titulo(page, J(16)), 'os dias esperam a ordem').toHaveCount(0);
  soltar();
  await saltou(page, J(16));
  await expect.poll(() => topoDe(page, J(16))).toBeLessThan(160);
  await esperarLeitura(page);

  // A pessoa rola de volta e a tela relê, ao voltar ao app: não salta de novo.
  await rolagem(page, 0);
  const lidas = m.contar(LER_ORDEM);
  await irEVoltar(page, () => page.clock.fastForward(61_000));
  await expect.poll(() => m.contar(LER_ORDEM)).toBeGreaterThan(lidas);
  await esperarLeitura(page);
  await page.waitForTimeout(300);
  await expect(titulo(page, J(12))).toBeInViewport();
  // Nem ao sair da seção e voltar por ela.
  await page.getByTestId('aba-grupo').click();
  await expect(page.getByTestId('lista-membros')).toBeVisible();
  await esperarLeitura(page);
  await page.getByTestId('aba-roteiro').click();
  await expect(titulo(page, J(12))).toBeInViewport();
  await esperarLeitura(page);
  await page.waitForTimeout(300);
  await expect(titulo(page, J(12))).toBeInViewport();
  await expect(titulo(page, J(16))).not.toBeFocused();
});

test('E4: a leitura da ordem falha: vale a mensagem do Roteiro, e tentar de novo mostra os dias', async ({ page }) => {
  const { m } = await abrirGeral(page);
  m.regra(LER_ORDEM, SEM_REDE, 'resposta', 99);
  await diaGeral(page, J(16)).click();
  await noCaminho(page, `${GERAL}/roteiro`);
  await expect(page.getByTestId('carregar-roteiro')).toBeVisible();
  await expect(geral(page)).toBeHidden();
  m.religar();
  await page.getByTestId('carregar-roteiro').click();
  await expect(titulo(page, J(16))).toBeAttached();
  await expect(page.getByTestId('carregar-roteiro')).toHaveCount(0);
});

// ---------------------------------------------------------------------------------------------------------------------
test('E5: as 4 próximas, com título, dia, hora local com a sigla e para quem; tocar abre o painel; voltar, a Visão geral', async ({
  page,
}) => {
  await abrirGeral(page);
  expect(await proximas(page)).toEqual(['feira', 'museu', 'cha', 'jantar']);
  const p = (id: string) => page.getByTestId(`proxima-${id}`);
  await expect(p('feira')).toContainText(/Feira.*15 de jun.*Dia todo/s);
  await expect(p('museu')).toContainText(/Museu.*15 de jun.*14:15 BRT/s);
  await expect(p('cha')).toContainText(/Chá.*16 de jun.*10:00 (BST|GMT\+1).*Bia/s);
  await expect(p('jantar')).toContainText(/Jantar.*16 de jun.*19:00 BRT/s);
  for (const id of ['feira', 'museu', 'jantar']) await expect(p(id), 'do grupo todo').not.toContainText(/Para|Ana|Bia/);
  await p('cha').click();
  await abriuReserva(page, 'cha', 'Chá');
  await esperarLeitura(page);
  await page.goBack();
  await noCaminho(page, GERAL);
  await expect(geral(page)).toBeVisible();
  await expect(painel(page)).toBeHidden();
});

test('E5: há reservas, e nenhuma pela frente: diz isso, e não que não há reserva', async ({ page }) => {
  await abrirGeral(page, { mais: (m) => void (m.reservas = m.reservas.filter((r) => r.id === 'hotel')) });
  await expect(page.getByTestId('proximas-reservas')).toContainText('Nenhuma reserva pela frente.');
  await expect(geral(page)).not.toContainText('Nenhuma reserva ainda');
  expect(await proximas(page)).toEqual([]);
});

// ---------------------------------------------------------------------------------------------------------------------
test('E6: noites no plural e no singular; tocar leva ao dia; com tudo coberto, a linha some e a outra fica', async ({
  page,
}) => {
  const { m, v } = await abrirGeral(page);
  await expect(noites(page)).toHaveText(TRES_NOITES);
  await noites(page).click();
  await saltou(page, J(18));
  await esperarLeitura(page);

  const outro = reservar(m, v)('hotel2', 'hospedagem', 'Outro hotel', `${J(18)}T15:00`, `${J(20)}T11:00`);
  await page.getByTestId('atualizar').click();
  await esperarLeitura(page);
  await page.getByTestId('aba-geral').click();
  await expect(noites(page)).toHaveText(/^Ninguém tem hospedagem na noite de .*20/);
  expect(await datasDe(page, 'noite-aberta')).toEqual([J(20)]);
  await noites(page).click();
  await saltou(page, J(20));
  await esperarLeitura(page);

  outro.fim = { ...outro.fim!, local: `${J(21)}T11:00`, utc: Date.parse(`${J(21)}T11:00:00-03:00`) };
  await page.getByTestId('atualizar').click();
  await esperarLeitura(page);
  await page.getByTestId('aba-geral').click();
  await expect(noites(page)).toHaveCount(0);
  await expect(fora(page)).toBeVisible();
  expect(await datasDe(page, 'noite-aberta')).toEqual([]);
});

test('E7: fora das datas no singular e no plural; encurtar a viagem refaz a conta sem recarregar; tocar abre a primeira', async ({
  page,
}) => {
  await abrirGeral(page);
  await marcar(page);
  await expect(fora(page)).toHaveText(/^1 reserva fora das datas da viagem$/);
  await abrirEdicao(page);
  await page.getByTestId('campo-fim').fill(J(16));
  await page.getByTestId('salvar-viagem').click();
  // Além da volta: o hotel, que sai no dia 18, e as quatro do dia 17.
  await expect(fora(page)).toHaveText(/^6 reservas fora das datas da viagem$/);
  await expect(contagem(page)).toHaveText(/^Dia\s*4\s*de\s*5$/);
  await expect(noites(page), 'as noites até o dia 15 têm hotel').toHaveCount(0);
  await semRecarregar(page);
  await esperarLeitura(page);
  if (await page.getByTestId('fechar-folha').isVisible()) await fecharCamada(page);
  await fora(page).click();
  await abriuReserva(page, 'hotel', 'Hotel Exemplo');
});

test('E7: sem nenhuma reserva fora, a linha some, e a das noites fica', async ({ page }) => {
  await abrirGeral(page, { mais: (m) => void (m.reservas = m.reservas.filter((r) => r.id !== 'volta')) });
  await expect(noites(page)).toHaveText(TRES_NOITES);
  await expect(fora(page)).toHaveCount(0);
});

for (const [nome, o] of [
  [
    'tudo resolvido',
    {
      mais: (m: MundoF10, v: ViagemSim) => {
        m.reservas = m.reservas.filter((r) => r.id !== 'volta');
        reservar(m, v)('hotel2', 'hospedagem', 'Outro hotel', `${J(18)}T15:00`, `${J(21)}T11:00`);
      },
    },
  ],
  ['viagem encerrada, com reserva fora das datas', { agora: new Date('2027-06-22T12:00:00-03:00') }],
] as const)
  test(`E8: ${nome}: "A resolver" não existe na página`, async ({ page }) => {
    await abrirGeral(page, o);
    await expect(diaGeral(page, J(12))).toBeVisible();
    if ('agora' in o) await expect(contagem(page)).toHaveText('Viagem encerrada');
    for (const alvo of [aResolver(page), noites(page), fora(page)]) await expect(alvo).toHaveCount(0);
    expect(await datasDe(page, 'noite-aberta')).toEqual([]);
  });

// ---------------------------------------------------------------------------------------------------------------------
for (const [quais, pedido] of [
  ['as reservas', LISTA],
  ['os lugares', LER],
] as const) {
  test(`E9: ${quais} demoram: diz que está carregando, sem afirmar nada; depois, mostra tudo`, async ({ page }) => {
    let soltar = () => {};
    const abrindo = abrirGeral(page, { mais: (m) => void (soltar = m.segurar(pedido)) });
    await esperarNavegar(page, abrindo);
    await expect(
      geral(page)
        .getByText(/^Carregando.*…$/)
        .first(),
    ).toBeVisible();
    await page.waitForTimeout(400);
    await expect(geral(page)).not.toContainText(AFIRMA);
    await expect(aResolver(page)).toHaveCount(0);
    await expect(page.getByTestId('carregar-geral')).toHaveCount(0);
    soltar();
    await abrindo;
    await expect(noites(page)).toHaveText(TRES_NOITES);
    await expect(geral(page)).not.toContainText('Carregando');
  });

  test(`E9: ${quais} não carregam: diz isso, com carregar-geral, sem afirmar nada; tentar de novo mostra tudo`, async ({
    page,
  }) => {
    const { m } = await abrirGeral(page, { mais: (m) => m.regra(pedido, SEM_REDE, 'resposta', 99) });
    const tentar = page.getByTestId('carregar-geral');
    await expect(tentar).toBeVisible();
    await expect(geral(page)).toContainText(/não (foi possível carregar|carreg)|sem conexão/i);
    await expect(geral(page)).not.toContainText(AFIRMA);
    await expect(aResolver(page)).toHaveCount(0);
    expect(await datasDe(page, 'noite-aberta')).toEqual([]);
    // Falha de novo: continua dizendo.
    await tentar.click();
    await esperarLeitura(page);
    await expect(tentar).toBeVisible();
    await expect(geral(page)).not.toContainText(AFIRMA);
    m.religar();
    await tentar.click();
    await expect(noites(page)).toHaveText(TRES_NOITES);
    await expect(tentar).toHaveCount(0);
  });

  test(`E9: ${quais} não são relidos: o que estava fica, com o aviso de desatualizado, que some quando dá certo`, async ({
    page,
  }) => {
    const { m } = await abrirGeral(page);
    m.regra(pedido, SEM_REDE, 'resposta', 99);
    await page.getByTestId('atualizar').click();
    await esperarLeitura(page);
    const aviso = page.getByText(/desatualizad/i).filter({ visible: true });
    await expect(aviso.first()).toBeVisible();
    await expect(noites(page)).toHaveText(TRES_NOITES);
    expect(await proximas(page)).toHaveLength(4);
    await expect(diaGeral(page, J(17))).toHaveAccessibleName(/2 lugares/);
    m.religar();
    await page.getByTestId('atualizar').click();
    await expect(aviso).toHaveCount(0);
  });
}

// ---------------------------------------------------------------------------------------------------------------------
for (const comLugares of [true, false])
  test(`E10: sem reservas, ${comLugares ? 'com' : 'sem'} lugares: capa, ${comLugares ? 'dia a dia, ' : ''}"Nenhuma reserva ainda" com Nova reserva, que abre o formulário, e o grupo`, async ({
    page,
  }) => {
    await abrirGeral(page, {
      mais: (m) => {
        m.reservas = [];
        if (!comLugares) m.lugares = [];
      },
    });
    await expect(page.getByTestId('capa-viagem')).toBeVisible();
    await expect(contagem(page)).toBeVisible();
    await expect(page.getByTestId('grupo-geral')).toContainText('Bia');
    await expect(geral(page)).toContainText('Nenhuma reserva ainda');
    await expect(geral(page)).not.toContainText('Nenhuma reserva pela frente');
    await expect(aResolver(page), 'sem reserva, nenhuma noite a cobrir').toHaveCount(0);
    const dias = await datasDe(page, 'dia-geral');
    if (comLugares) expect(dias).toEqual([12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 23].map(J));
    else expect(dias).toEqual([]);
    await geral(page).getByRole('button', { name: 'Nova reserva' }).click();
    await noCaminho(page, RESERVAS);
    await expect(formulario(page)).toBeVisible();
    await expect(campo(page, 'titulo')).toHaveValue('');
  });

// ---------------------------------------------------------------------------------------------------------------------
// E12.

const semReservas = (m: MundoF10) => void (m.reservas = []);
const PEDIDOS: {
  nome: string;
  /** O que está sendo digitado, e como a pergunta o chama. */
  qual: string;
  onde: string;
  mais?: (m: MundoF10) => void;
  tocar(page: Page): Promise<void>;
  abriu(page: Page): Promise<void>;
}[] = [
  {
    nome: 'uma próxima reserva (E5)',
    qual: 'jantar',
    onde: 'em Jantar',
    tocar: (page) => page.getByTestId('proxima-museu').click(),
    abriu: (page) => abriuReserva(page, 'museu', 'Museu'),
  },
  {
    nome: 'as reservas fora das datas (E7), com uma nova sendo digitada',
    qual: 'nova',
    onde: 'na reserva nova',
    tocar: (page) => fora(page).click(),
    abriu: (page) => abriuReserva(page, 'volta', 'Traslado de volta'),
  },
  {
    nome: 'Nova reserva (E10)',
    qual: 'nova',
    onde: 'na reserva nova',
    mais: semReservas,
    tocar: (page) => geral(page).getByRole('button', { name: 'Nova reserva' }).click(),
    async abriu(page) {
      await noCaminho(page, RESERVAS);
      await expect(formulario(page)).toBeVisible();
      await expect(campo(page, 'detalhes')).toHaveValue('');
    },
  },
];
for (const p of PEDIDOS)
  test(`E12: formulário de reserva alterado, e tocar em ${p.nome}: pergunta; "Continuar editando" leva ao texto, com o foco; "Descartar" abre o que foi tocado`, async ({
    page,
  }) => {
    const { m } = await abrirGeral(page, { caminho: RESERVAS, ...(p.mais ? { mais: p.mais } : {}) });
    await digitarEm(page, p.qual);
    await page.getByTestId('aba-geral').click();
    await expect(geral(page)).toBeVisible();
    await semPergunta(page);

    await p.tocar(page);
    await perguntou(page, p.onde);
    await continuar(page);
    await noCaminho(page, RESERVAS);

    await page.getByTestId('aba-geral').click();
    await expect(geral(page)).toBeVisible();
    await p.tocar(page);
    await perguntou(page, p.onde);
    await page.getByTestId('confirmar').click();
    await p.abriu(page);
    await semPergunta(page);
    await expect(page.locator('body')).not.toContainText(TEXTO);
    expect(await m.contarEnviadosDepois(/^(POST|PATCH) \/api\/viagens\/v1\/reservas/), 'nada gravado').toBe(0);
  });

test('E12: ir à Visão geral e voltar, pela barra e pelo navegador, mantém o texto da reserva, sem pergunta', async ({
  page,
}) => {
  await abrirGeral(page, { caminho: RESERVAS });
  await digitarEm(page, 'jantar');
  await page.getByTestId('aba-geral').click();
  await expect(geral(page)).toBeVisible();
  await semPergunta(page);
  await page.getByTestId('aba-reservas').click();
  await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
  await page.getByTestId('aba-geral').click();
  await expect(geral(page)).toBeVisible();
  await page.goBack();
  await expect(campo(page, 'detalhes')).toBeVisible();
  await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
  await semPergunta(page);
});

test('E12: ir à Visão geral, abrir uma reserva dela e voltar a Lugares mantém o texto do lugar, sem pergunta', async ({
  page,
}) => {
  await abrirGeral(page, { caminho: `${GERAL}/lugares` });
  await page.getByTestId('novo-lugar').first().click();
  await campoLink(page).fill(barra('0xe1:0x1', 'Mirante'));
  await campoNome(page).fill('Meu mirante');
  await page.getByTestId('aba-geral').click();
  await expect(geral(page)).toBeVisible();
  await semPergunta(page);
  await page.getByTestId('proxima-museu').click();
  await abriuReserva(page, 'museu', 'Museu');
  await semPergunta(page);
  await page.getByTestId('aba-lugares').click();
  await expect(campoNome(page)).toBeVisible();
  await expect(campoNome(page)).toHaveValue('Meu mirante');
  await expect(campoLink(page)).toHaveValue(barra('0xe1:0x1', 'Mirante'));
});

// ---------------------------------------------------------------------------------------------------------------------
/** O que muda do dia 18 para o 19: a contagem, hoje, as noites que faltam e a próxima de dia todo. */
const no18 = async (page: Page) => {
  await expect(contagem(page)).toHaveText(/^Dia\s*7\s*de\s*10$/);
  await expect(noites(page)).toHaveText(TRES_NOITES);
  await expect(diaGeral(page, J(18))).toHaveAttribute('aria-current', /./);
  expect(await proximas(page)).toEqual(['mercado', 'volta']);
};
const no19 = async (page: Page) => {
  await expect(contagem(page)).toHaveText(/^Dia\s*8\s*de\s*10$/);
  await expect(noites(page)).toHaveText(/^Ninguém tem hospedagem em 2 noites, a partir de .*19/);
  await expect(diaGeral(page, J(19))).toHaveAttribute('aria-current', /./);
  await expect(diaGeral(page, J(18))).not.toHaveAttribute('aria-current', /./);
  expect(await datasDe(page, 'noite-aberta')).toEqual([19, 20].map(J));
  expect(await proximas(page)).toEqual(['volta']);
};
const comMercado = (m: MundoF10, v: ViagemSim) => void reservar(m, v)('mercado', 'evento', 'Mercado', J(18));

test('B7: à meia-noite, a contagem, hoje, as noites e as próximas são refeitas sem recarregar', async ({ page }) => {
  await abrirGeral(page, { agora: new Date('2027-06-18T23:58:00-03:00'), mais: comMercado });
  await marcar(page);
  await no18(page);
  await page.clock.fastForward(3 * 60_000);
  await no19(page);
  await semRecarregar(page);
});

test('B7: ao voltar ao app no dia seguinte, sem nenhum relógio ter andado, também', async ({ page }) => {
  await abrirGeral(page, { agora: new Date('2027-06-18T20:00:00-03:00'), mais: comMercado });
  await marcar(page);
  await no18(page);
  // Só a hora do sistema muda: os temporizadores não disparam, como com o computador dormindo.
  await irEVoltar(page, () => page.clock.setSystemTime(new Date('2027-06-19T08:00:00-03:00')));
  await no19(page);
  await semRecarregar(page);
});

// ---------------------------------------------------------------------------------------------------------------------
test('E11: tudo se alcança pelo teclado, na ordem da tela, e o Enter faz o que o toque faz', async ({ page }) => {
  await abrirGeral(page);
  const id = (e: string) => ate(page, e, 'Tab');
  for (const alvo of [
    'opcoes-viagem',
    'noites-sem-hospedagem',
    'reservas-fora',
    `dia-geral-${J(12)}`,
    `dia-geral-${J(23)}`,
    'proxima-feira',
    'proxima-jantar',
  ])
    await id(alvo);
  // `ate` dá a volta na página se preciso: a ordem é conferida pelo Shift+Tab, uma tecla de cada vez.
  const atras: string[] = [];
  for (let i = 0; i < 4; i++) {
    atras.push(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.testid ?? ''));
    await page.keyboard.press('Shift+Tab');
  }
  expect(atras).toEqual(['proxima-jantar', 'proxima-cha', 'proxima-museu', 'proxima-feira']);
  await id(`dia-geral-${J(16)}`);
  await page.keyboard.press('Enter');
  await saltou(page, J(16));
  await esperarLeitura(page);
  await page.goBack();
  await expect(geral(page)).toBeVisible();
  await id('proxima-museu');
  await page.keyboard.press('Space');
  await abriuReserva(page, 'museu', 'Museu');
});
