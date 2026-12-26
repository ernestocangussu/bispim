import type { Page } from '@playwright/test';
import {
  abrirDias,
  abrirLugares,
  ate,
  caixa,
  D,
  dialogoDias,
  GRAVAR_ORDEM,
  LER_ORDEM,
  teclaTab,
  VISITAR,
} from './f10-apoio';
import { LISTA } from './f03-tela-apoio';
import {
  abrirRoteiro,
  alca,
  arrastar,
  descer,
  doDia,
  naOrdem,
  noRoteiro,
  roteiro,
  ROTEIRO,
  SEM_SECAO,
  subir,
} from './f12-apoio';
import { passkeySimulado } from './f14-correcoes-apoio';
import { irEVoltar } from './f16-apoio';
import { abrirReserva, contarPedidosApi, esperarAcaoAcabar, esperarLeitura } from './f16-navegar';
import { expect, test } from './helpers';

// F12, PR 1, telas do computador com a API simulada (perfil desktop, Chromium): os caminhos principais e o que só existe na tela (arrastar,
// botões, foco, anúncio, fila e mensagens). Regra da ordem: tests/scripts/f12-ordem.test.ts; API: tests/unit/f12-ordem.test.ts;
// 899 px: f12-largura.spec.ts; de ponta a ponta com a API de verdade: f12-roteiro.passkey.spec.ts.

test.use({ serviceWorkers: 'block', viewport: { width: 1280, height: 1600 } });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'mudar a ordem, no PR 1, só existe no computador');
});

const DIA = D(8);
const erro = (page: Page) => page.getByTestId('erro');
const anuncio = (page: Page) => page.getByTestId('posicao-anunciada');
const INICIAL = 'museu jantar cafe praca';

test.describe('Ver o dia', () => {
  test('C1: reservas e lugares juntos; sem ordem gravada, reservas primeiro, por hora; dia só com reservas, só com lugares e fora da viagem', async ({
    page,
  }) => {
    await abrirRoteiro(page);
    await naOrdem(page, D(7), 'hotel');
    await naOrdem(page, DIA, INICIAL);
    await naOrdem(page, D(9), 'trem cafe');
    await naOrdem(page, D(12), 'mirante');
    // A hospedagem de várias noites fica no topo do dia, fora da lista.
    const topo = roteiro(page).getByTestId(`hospedagem-${DIA}`);
    await expect(topo).toContainText('Hotel Exemplo');
    const [a, b] = [await topo.boundingBox(), await noRoteiro(page, 'museu', DIA).boundingBox()];
    expect(a!.y).toBeLessThan(b!.y);
  });

  test('C3/C6: com a ordem gravada, as reservas continuam por hora; outro membro vê a mesma ordem, sem alça nem botões', async ({
    page,
  }) => {
    const { m } = await abrirRoteiro(page, {
      eu: 'bia',
      mais: (m) => {
        m.ordens.v1 = { [DIA]: { itens: ['praca', 'jantar', 'sumiu', 'cafe', 'museu'], rev: 4 } };
      },
    });
    await naOrdem(page, DIA, 'praca museu jantar cafe');
    await expect(
      page.locator('[data-testid^="mover-"], [data-testid^="subir-"], [data-testid^="descer-"]'),
    ).toHaveCount(0);
    await expect(roteiro(page)).not.toContainText(/arraste/i);
    await expect(roteiro(page).locator('[draggable="true"]')).toHaveCount(0);
    expect(await m.contarEnviadosDepois(GRAVAR_ORDEM)).toBe(0);
  });

  test('Interface: a leitura da ordem falha ao abrir: avisa, e tentar de novo mostra a ordem gravada', async ({
    page,
  }) => {
    await abrirRoteiro(page, {
      mais: (m) => {
        m.ordens.v1 = { [DIA]: { itens: ['cafe', 'museu'], rev: 1 } };
        m.regra(LER_ORDEM, null);
      },
    });
    await page.getByTestId('carregar-roteiro').click();
    await naOrdem(page, DIA, 'cafe museu jantar praca');
    await expect(page.getByTestId('carregar-roteiro')).toHaveCount(0);
  });
});

test.describe('Mover', () => {
  test('C2: arrastar pela alça para antes, entre e depois das reservas: muda na hora, grava a lista inteira e permanece depois de recarregar', async ({
    page,
  }) => {
    const { m } = await abrirRoteiro(page);
    for (const [ateItem, ordem] of [
      ['museu', 'cafe museu jantar praca'],
      ['museu', 'museu cafe jantar praca'],
      ['praca', 'museu jantar praca cafe'],
      ['jantar', 'museu cafe jantar praca'],
    ] as const) {
      await arrastar(page, 'cafe', DIA, ateItem);
      await naOrdem(page, DIA, ordem);
      await expect.poll(() => m.ordens.v1?.[DIA]?.itens.join(' ')).toBe(ordem);
      await esperarLeitura(page);
      await page.reload();
      await naOrdem(page, DIA, ordem);
    }
    expect(m.corpos(GRAVAR_ORDEM).map((c) => (c as { rev: number }).rev)).toEqual([0, 1, 2, 3]);
    await expect(erro(page)).toHaveCount(0);
  });

  test('C2/C5: pelos botões, de uma em uma posição, até as pontas; permanece depois de recarregar, e o outro dia do mesmo lugar não muda', async ({
    page,
  }) => {
    const { m } = await abrirRoteiro(page);
    for (const ordem of ['museu cafe jantar praca', 'cafe museu jantar praca']) {
      await subir(page, 'cafe', DIA).click();
      await naOrdem(page, DIA, ordem);
    }
    // Na ponta, o botão não faz nada.
    await expect(subir(page, 'cafe', DIA)).toHaveAttribute('aria-disabled', 'true');
    await subir(page, 'cafe', DIA).click({ force: true });
    await descer(page, 'praca', DIA).click({ force: true });
    await expect.poll(() => m.ordens.v1?.[DIA]).toEqual({ itens: ['cafe', 'museu', 'jantar', 'praca'], rev: 2 });
    expect(await m.contarEnviadosDepois(GRAVAR_ORDEM)).toBe(2);
    await naOrdem(page, D(9), 'trem cafe');
    await subir(page, 'cafe', D(9)).click();
    await naOrdem(page, D(9), 'cafe trem');
    await expect.poll(() => m.ordens.v1?.[D(9)]).toEqual({ itens: ['cafe', 'trem'], rev: 1 });
    await page.reload();
    await naOrdem(page, DIA, 'cafe museu jantar praca');
    await naOrdem(page, D(9), 'cafe trem');
  });

  test('Interface: as reservas não têm alça nem botões; soltar em outro dia ou fora da lista não muda nada', async ({
    page,
  }) => {
    const { m } = await abrirRoteiro(page);
    for (const id of ['museu', 'jantar'])
      for (const x of ['mover', 'subir', 'descer'])
        await expect(roteiro(page).getByTestId(`${x}-${id}-${DIA}`)).toHaveCount(0);
    await alca(page, 'cafe', DIA).dragTo(noRoteiro(page, 'trem', D(9)));
    await alca(page, 'cafe', DIA).dragTo(page.getByTestId('titulo-viagem'));
    await naOrdem(page, DIA, INICIAL);
    await naOrdem(page, D(9), 'trem cafe');
    expect(await m.contarEnviadosDepois(GRAVAR_ORDEM)).toBe(0);
    // Controle: o mesmo gesto, no próprio dia, grava.
    await arrastar(page, 'cafe', DIA, 'museu');
    await naOrdem(page, DIA, 'cafe museu jantar praca');
  });

  test('Interface: Esc cancela o arrastar', async ({ page }) => {
    const { m } = await abrirRoteiro(page);
    const [de, para] = [await alca(page, 'cafe', DIA).boundingBox(), await noRoteiro(page, 'museu', DIA).boundingBox()];
    const meio = (r: NonNullable<typeof de>) => [r.x + r.width / 2, r.y + r.height / 2] as const;
    for (const esc of [true, false]) {
      await page.mouse.move(...meio(de!));
      await page.mouse.down();
      await page.mouse.move(meio(para!)[0], meio(para!)[1] + 30, { steps: 4 });
      await page.mouse.move(...meio(para!), { steps: 4 });
      if (esc) await page.keyboard.press('Escape');
      await page.mouse.up();
      if (esc) {
        await naOrdem(page, DIA, INICIAL);
        expect(await m.contarEnviadosDepois(GRAVAR_ORDEM)).toBe(0);
      }
    }
    // Controle: sem o Esc, o mesmo gesto move.
    await naOrdem(page, DIA, 'cafe museu jantar praca');
  });

  test('C4: excluir uma reserva e dar um dia a um lugar, nas outras seções: os outros ficam na ordem, e o novo entra no fim', async ({
    page,
  }) => {
    const { m } = await abrirRoteiro(page, {
      mais: (m) => {
        m.ordens.v1 = { [DIA]: { itens: ['praca', 'museu', 'cafe', 'jantar'], rev: 1 } };
      },
    });
    await naOrdem(page, DIA, 'praca museu cafe jantar');
    await page.getByTestId('aba-reservas').click();
    await abrirReserva(page, 'museu');
    await page.getByTestId('excluir-reserva-museu').click();
    await page.getByTestId('confirmar').click();
    await esperarAcaoAcabar(page);
    await page.getByTestId('aba-roteiro').click();
    await naOrdem(page, DIA, 'praca cafe jantar');
    await page.getByTestId('aba-lugares').click();
    await abrirDias(page, 'farol', VISITAR);
    await caixa(dialogoDias(page), DIA).check();
    await page.getByTestId('salvar-dias').click();
    await expect(dialogoDias(page)).toHaveCount(0);
    await page.getByTestId('aba-roteiro').click();
    await naOrdem(page, DIA, 'praca cafe jantar farol');
    // O próximo movimento parte do que está na tela.
    await subir(page, 'farol', DIA).click();
    await naOrdem(page, DIA, 'praca cafe farol jantar');
    await expect
      .poll(() => m.ordens.v1?.[DIA]?.itens.filter((x) => x !== 'museu'))
      .toEqual(['praca', 'cafe', 'farol', 'jantar']);
  });

  test('C6: depois de transferir a viagem, a alça e os botões somem', async ({ page }) => {
    await abrirRoteiro(page);
    await expect(alca(page, 'cafe', DIA)).toBeVisible();
    await page.getByTestId('aba-grupo').click();
    await page.getByTestId('transferir-bia').click();
    await page.getByTestId('confirmar').click();
    await esperarAcaoAcabar(page);
    await page.getByTestId('aba-roteiro').click();
    await naOrdem(page, DIA, INICIAL);
    await expect(
      page.locator('[data-testid^="mover-"], [data-testid^="subir-"], [data-testid^="descer-"]'),
    ).toHaveCount(0);
  });
});

test.describe('C7: falhas, resposta perdida e outra aba', () => {
  for (const [nome, resp] of [
    ['sem rede', null],
    ['erro do servidor', { status: 500, json: { erro: 'interno' } }],
    ['sem permissão (transferida em outro lugar)', { status: 403, json: { erro: 'sem_permissao' } }],
  ] as const)
    test(`C7: ${nome}: a posição muda na hora e volta, com mensagem; nada fica gravado`, async ({ page }) => {
      const { m } = await abrirRoteiro(page);
      m.regra(GRAVAR_ORDEM, resp);
      const liberar = m.segurar(GRAVAR_ORDEM);
      await arrastar(page, 'cafe', DIA, 'museu');
      await naOrdem(page, DIA, 'cafe museu jantar praca');
      await expect(erro(page)).toHaveCount(0);
      liberar();
      await expect(erro(page)).toBeVisible();
      await expect(erro(page)).not.toHaveText('');
      await naOrdem(page, DIA, INICIAL);
      expect(m.ordens.v1?.[DIA]).toBeUndefined();
      await page.reload();
      await naOrdem(page, DIA, INICIAL);
    });

  test('C7: resposta perdida, com a rede de volta: a posição fica, sem mensagem, e o próximo movimento grava', async ({
    page,
  }) => {
    const { m } = await abrirRoteiro(page);
    m.perder(GRAVAR_ORDEM);
    await subir(page, 'cafe', DIA).click();
    await expect.poll(() => m.ordens.v1?.[DIA]?.rev).toBe(1);
    await subir(page, 'cafe', DIA).click();
    await expect.poll(() => m.ordens.v1?.[DIA]).toEqual({ itens: ['cafe', 'museu', 'jantar', 'praca'], rev: 2 });
    await naOrdem(page, DIA, 'cafe museu jantar praca');
    await expect(erro(page)).toHaveCount(0);
  });

  test('C7: resposta perdida e a releitura também falha: a posição volta com mensagem; repetir o movimento dá o mesmo resultado', async ({
    page,
  }) => {
    const { m } = await abrirRoteiro(page);
    m.perder(GRAVAR_ORDEM);
    m.regra(LER_ORDEM, null, 'resposta', 9);
    await subir(page, 'cafe', DIA).click();
    await expect(erro(page)).toBeVisible();
    await naOrdem(page, DIA, INICIAL);
    m.religar();
    await subir(page, 'cafe', DIA).click();
    await naOrdem(page, DIA, 'museu cafe jantar praca');
    expect(await m.contarEnviadosDepois(GRAVAR_ORDEM)).toBe(2);
    expect(m.ordens.v1?.[DIA]).toEqual({ itens: ['museu', 'cafe', 'jantar', 'praca'], rev: 1 });
    await page.reload();
    await naOrdem(page, DIA, 'museu cafe jantar praca');
  });

  test('C7: 409: outra aba mudou o dia: nada é sobrescrito, a tela relê, avisa, e a fila é descartada', async ({
    page,
  }) => {
    const { m } = await abrirRoteiro(page);
    const liberar = m.segurar(GRAVAR_ORDEM);
    for (let i = 0; i < 2; i++) await subir(page, 'cafe', DIA).click();
    await naOrdem(page, DIA, 'cafe museu jantar praca');
    m.ordens.v1 = { [DIA]: { itens: ['museu', 'praca', 'jantar', 'cafe'], rev: 1 } };
    liberar();
    await naOrdem(page, DIA, 'museu praca jantar cafe');
    await expect(erro(page)).toContainText(/mudou/i);
    expect(await m.contarEnviadosDepois(GRAVAR_ORDEM), 'o segundo movimento não sai').toBe(1);
    expect(m.ordens.v1[DIA]).toEqual({ itens: ['museu', 'praca', 'jantar', 'cafe'], rev: 1 });
    // O próximo movimento usa a rev relida.
    await subir(page, 'cafe', DIA).click();
    await expect.poll(() => m.ordens.v1![DIA]).toEqual({ itens: ['museu', 'praca', 'cafe', 'jantar'], rev: 2 });
  });

  test('Interface: movimentos seguidos gravam um por vez, cada um com a rev do anterior; o último vale', async ({
    page,
  }) => {
    const { m } = await abrirRoteiro(page);
    const liberar = m.segurar(GRAVAR_ORDEM);
    await subir(page, 'cafe', DIA).click();
    await subir(page, 'cafe', DIA).click();
    await subir(page, 'praca', DIA).click();
    await naOrdem(page, DIA, 'cafe museu praca jantar');
    expect(await m.contarEnviadosDepois(GRAVAR_ORDEM), 'um pedido por vez').toBe(1);
    liberar();
    await expect.poll(() => m.ordens.v1?.[DIA]).toEqual({ itens: ['cafe', 'museu', 'praca', 'jantar'], rev: 3 });
    expect(
      (m.corpos(GRAVAR_ORDEM) as { itens: string[]; rev: number }[]).map((c) => [c.rev, c.itens.join(' ')]),
    ).toEqual([
      [0, 'museu cafe jantar praca'],
      [1, 'cafe museu jantar praca'],
      [2, 'cafe museu praca jantar'],
    ]);
    await naOrdem(page, DIA, 'cafe museu praca jantar');
  });

  test('C7: o primeiro de vários movimentos falha: todos voltam, com mensagem, e nenhum outro é enviado', async ({
    page,
  }) => {
    const { m } = await abrirRoteiro(page);
    m.regra(GRAVAR_ORDEM, { status: 500, json: { erro: 'interno' } });
    const liberar = m.segurar(GRAVAR_ORDEM);
    for (let i = 0; i < 2; i++) await subir(page, 'cafe', DIA).click();
    liberar();
    await expect(erro(page)).toBeVisible();
    await naOrdem(page, DIA, INICIAL);
    expect(await m.contarEnviadosDepois(GRAVAR_ORDEM)).toBe(1);
    expect(m.ordens.v1?.[DIA]).toBeUndefined();
  });

  test('C7: uma leitura antiga que chega depois do movimento não traz a posição de volta', async ({ page }) => {
    const { m } = await abrirRoteiro(page);
    let soltar!: () => void;
    const espera = new Promise<void>((ok) => (soltar = ok));
    let velhas = 0;
    let entregues = 0;
    await page.route('**/api/viagens/v1/ordem', async (r) => {
      if (velhas++) return r.fallback();
      const json = structuredClone(m.ordens.v1 ?? {});
      await espera;
      await r.fulfill({ json });
      entregues++;
    });
    await page.getByTestId('atualizar').click();
    await expect.poll(() => velhas).toBe(1);
    await subir(page, 'cafe', DIA).click();
    await expect.poll(() => m.ordens.v1?.[DIA]?.rev).toBe(1);
    soltar();
    await expect.poll(() => entregues).toBe(1);
    await page.waitForTimeout(300);
    await naOrdem(page, DIA, 'museu cafe jantar praca');
    // E o próximo movimento parte dela, com a rev certa.
    await subir(page, 'cafe', DIA).click();
    await expect.poll(() => m.ordens.v1?.[DIA]).toEqual({ itens: ['cafe', 'museu', 'jantar', 'praca'], rev: 2 });
    await expect(erro(page)).toHaveCount(0);
  });

  test('Interface: relê a ordem como as reservas: em Atualizar e ao voltar ao app depois de 60 s; mudança de outro aparelho aparece', async ({
    page,
  }) => {
    await page.clock.install({ time: new Date(`${DIA}T12:00:00Z`) });
    const { m } = await abrirRoteiro(page);
    m.ordens.v1 = { [DIA]: { itens: ['cafe', 'museu', 'jantar', 'praca'], rev: 1 } };
    await page.getByTestId('atualizar').click();
    await naOrdem(page, DIA, 'cafe museu jantar praca');
    await esperarLeitura(page);
    const lidas = () => [LISTA, LER_ORDEM].map((c) => m.contarEnviados(c));
    const [reservas, ordem] = lidas() as [number, number];
    const fora = (s: number) => irEVoltar(page, () => page.clock.fastForward(s * 1000));
    m.ordens.v1 = { [DIA]: { itens: ['museu', 'praca', 'jantar', 'cafe'], rev: 2 } };
    // Antes de 60 s da última leitura, voltar não relê (C38 da F16).
    await fora(30);
    await m.contarEnviadosDepois(LER_ORDEM);
    expect(lidas(), 'antes de 60 s').toEqual([reservas, ordem]);
    await naOrdem(page, DIA, 'cafe museu jantar praca');
    await fora(31);
    await naOrdem(page, DIA, 'museu praca jantar cafe');
    await m.contarEnviadosDepois(LER_ORDEM);
    expect(lidas(), 'depois de 60 s: uma leitura de cada').toEqual([reservas + 1, ordem + 1]);
    // O próximo movimento usa a rev relida.
    await subir(page, 'cafe', DIA).click();
    await expect.poll(() => m.ordens.v1![DIA]).toEqual({ itens: ['museu', 'praca', 'cafe', 'jantar'], rev: 3 });
  });

  const SEGREDOS = /Museu|Jantar|Café & Pão|Praça Velha|Hotel Exemplo/;

  test('C7: 401: a sessão vence antes de gravar: vai à entrada, sem nada da viagem, e a fila não sai; a mesma conta volta ao Roteiro com a ordem gravada', async ({
    page,
  }) => {
    const api = contarPedidosApi(page);
    const { m } = await abrirRoteiro(page);
    await passkeySimulado(page, m, () => m.pessoas.get('ana')!);
    await page.reload();
    await naOrdem(page, DIA, INICIAL);
    await api.esperarSemPedidos();
    const liberar = m.segurar(GRAVAR_ORDEM);
    for (let i = 0; i < 2; i++) await subir(page, 'cafe', DIA).click();
    await naOrdem(page, DIA, 'cafe museu jantar praca');
    m.eu = null;
    liberar();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await expect(page.locator('body')).not.toContainText(SEGREDOS);
    expect(await m.contarEnviadosDepois(GRAVAR_ORDEM), 'o segundo movimento não sai').toBe(1);
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
    await expect(page).toHaveURL(new RegExp(`${ROTEIRO}$`));
    await naOrdem(page, DIA, INICIAL);
    expect(await m.contarEnviadosDepois(GRAVAR_ORDEM), 'nem depois de entrar').toBe(1);
    expect(m.ordens.v1?.[DIA]).toBeUndefined();
  });

  test('C6/C7: 404: a pessoa saiu da viagem em outro lugar antes de gravar: a viagem sai da tela, com mensagem, e a fila não sai', async ({
    page,
  }) => {
    const { m, v } = await abrirRoteiro(page);
    const liberar = m.segurar(GRAVAR_ORDEM);
    for (let i = 0; i < 2; i++) await subir(page, 'cafe', DIA).click();
    await naOrdem(page, DIA, 'cafe museu jantar praca');
    Object.assign(v, { criadorId: 'bia', ativos: ['bia'] });
    liberar();
    await expect(page).toHaveURL(/\/admin$/);
    await expect(erro(page)).toBeVisible();
    await expect(erro(page)).not.toHaveText('');
    await expect(page.locator('body')).not.toContainText(SEGREDOS);
    expect(await m.contarEnviadosDepois(GRAVAR_ORDEM), 'o segundo movimento não sai').toBe(1);
    expect(m.ordens.v1?.[DIA]).toBeUndefined();
  });

  /** Dois movimentos em 8/02 e um em 9/02, com a primeira gravação presa. */
  const filaDeDoisDias = async (page: Page) => {
    const { m } = await abrirRoteiro(page);
    const liberar = m.segurar(GRAVAR_ORDEM);
    await subir(page, 'cafe', DIA).click();
    await subir(page, 'cafe', D(9)).click();
    await subir(page, 'praca', DIA).click();
    await naOrdem(page, DIA, 'museu cafe praca jantar');
    await naOrdem(page, D(9), 'cafe trem');
    expect(await m.contarEnviadosDepois(GRAVAR_ORDEM), 'um pedido por vez').toBe(1);
    return { m, liberar };
  };

  test('Interface: fila com dois dias: grava um por vez, na ordem dos movimentos, cada dia com a sua rev', async ({
    page,
  }) => {
    const { m, liberar } = await filaDeDoisDias(page);
    liberar();
    await expect
      .poll(() => m.ordens.v1)
      .toEqual({
        [DIA]: { itens: ['museu', 'cafe', 'praca', 'jantar'], rev: 2 },
        [D(9)]: { itens: ['cafe', 'trem'], rev: 1 },
      });
    expect(
      (m.corpos(GRAVAR_ORDEM) as { itens: string[]; rev: number }[]).map((c) => [c.rev, c.itens.join(' ')]),
    ).toEqual([
      [0, 'museu cafe jantar praca'],
      [0, 'cafe trem'],
      [1, 'museu cafe praca jantar'],
    ]);
    await naOrdem(page, DIA, 'museu cafe praca jantar');
    await naOrdem(page, D(9), 'cafe trem');
    await expect(erro(page)).toHaveCount(0);
  });

  test('C7: 409 com dois dias na fila: a fila inteira é descartada, e os dois dias mostram o gravado', async ({
    page,
  }) => {
    const { m, liberar } = await filaDeDoisDias(page);
    const gravado = { [DIA]: { itens: ['praca', 'museu', 'jantar', 'cafe'], rev: 1 } };
    m.ordens.v1 = structuredClone(gravado);
    liberar();
    await naOrdem(page, DIA, 'praca museu jantar cafe');
    await naOrdem(page, D(9), 'trem cafe');
    await expect(erro(page)).toContainText(/mudou/i);
    // P336: a mensagem conta também o que aconteceu com os outros movimentos.
    await expect(erro(page)).toContainText(/ainda não.*desfeit|desfeit.*ainda não/is);
    expect(await m.contarEnviadosDepois(GRAVAR_ORDEM)).toBe(1);
    expect(m.ordens.v1).toEqual(gravado);
  });
});

test('P336: 409 e a releitura também falha: a mensagem diz que os movimentos ainda não gravados foram desfeitos', async ({
  page,
}) => {
  const { m } = await abrirRoteiro(page);
  const liberar = m.segurar(GRAVAR_ORDEM);
  for (let i = 0; i < 2; i++) await subir(page, 'cafe', DIA).click();
  m.ordens.v1 = { [DIA]: { itens: ['museu', 'praca', 'jantar', 'cafe'], rev: 1 } };
  m.regra(LER_ORDEM, null, 'resposta', 9);
  liberar();
  await expect(erro(page)).toContainText(/ainda não.*desfeit|desfeit.*ainda não/is);
  await naOrdem(page, DIA, INICIAL);
  expect(await m.contarEnviadosDepois(GRAVAR_ORDEM), 'o segundo movimento não sai').toBe(1);
});

test.describe('C8: teclado', () => {
  test('C8: da viagem ao movimento, sem o mouse: foco no mesmo botão, também na ponta, e a posição anunciada', async ({
    page,
    browserName,
  }) => {
    const { m } = await abrirRoteiro(page, { caminho: `${SEM_SECAO}/grupo` });
    const tab = teclaTab(browserName);
    await ate(page, 'aba-roteiro', tab);
    await page.keyboard.press('Enter');
    await naOrdem(page, DIA, INICIAL);
    const id = `subir-cafe-${DIA}`;
    await ate(page, id, tab, roteiro(page));
    for (const [tecla, ordem, posicao] of [
      ['Enter', 'museu cafe jantar praca', 2],
      ['Space', 'cafe museu jantar praca', 1],
    ] as const) {
      await page.keyboard.press(tecla);
      await naOrdem(page, DIA, ordem);
      await expect(subir(page, 'cafe', DIA)).toBeFocused();
      await expect(anuncio(page)).toHaveText(`Café & Pão: posição ${posicao} de 4`);
    }
    await page.keyboard.press('Enter');
    await expect(subir(page, 'cafe', DIA)).toBeFocused();
    await ate(page, `descer-cafe-${DIA}`, tab, roteiro(page));
    await page.keyboard.press('Enter');
    await naOrdem(page, DIA, 'museu cafe jantar praca');
    await expect(descer(page, 'cafe', DIA)).toBeFocused();
    await expect(anuncio(page)).toHaveText('Café & Pão: posição 2 de 4');
    expect(await anuncio(page).evaluate((e) => e.getAttribute('aria-live') ?? e.getAttribute('role'))).toMatch(
      /polite|assertive|status|alert/,
    );
    await expect.poll(() => m.ordens.v1?.[DIA]?.rev).toBe(3);
    // Nome acessível: cada botão diz qual lugar move.
    await expect(subir(page, 'cafe', DIA)).toHaveAccessibleName(/Subir.*Café & Pão/);
    await expect(descer(page, 'praca', DIA)).toHaveAccessibleName(/Descer.*Praça Velha/);
  });
});

// F16, PR 4a: sem seção, a viagem abre na Visão geral (E1); o Roteiro fica em /roteiro.
test.describe('C11 e E2: o endereço de cada seção', () => {
  const atual = async (page: Page, secao: 'geral' | 'roteiro' | 'reservas' | 'lugares' | 'grupo') => {
    const visto = {
      geral: 'secao-geral',
      roteiro: 'roteiro',
      reservas: 'nova-reserva',
      lugares: 'novo-lugar',
      grupo: 'lista-membros',
    };
    for (const [s, id] of Object.entries(visto)) {
      await expect(page.getByTestId(id), `${s} na seção ${secao}`).toBeVisible({ visible: s === secao });
      if (s === secao) await expect(page.getByTestId(`aba-${s}`)).toHaveAttribute('aria-current', 'page');
      else await expect(page.getByTestId(`aba-${s}`)).not.toHaveAttribute('aria-current', /./);
    }
  };

  test('C11 e E1: pela lista e sem seção, a Visão geral; em /roteiro, o Roteiro; por link direto e recarregando, mostra e marca a certa, e o endereço não muda', async ({
    page,
  }) => {
    await abrirLugares(page, { caminho: '/admin', mais: (m) => void m.entrarComo(m.pessoas.get('ana')!) });
    await page.getByTestId('viagem-v1').click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await atual(page, 'geral');
    await expect(page).toHaveURL(new RegExp(`${SEM_SECAO}$`));
    await esperarLeitura(page);
    for (const [caminho, secao] of [
      [SEM_SECAO, 'geral'],
      [ROTEIRO, 'roteiro'],
    ] as const) {
      await page.goto(caminho);
      await atual(page, secao);
      await esperarLeitura(page);
      await page.reload();
      await atual(page, secao);
      await expect(page).toHaveURL(new RegExp(`${caminho}$`));
      await esperarLeitura(page);
    }
    const abas = page.locator('[data-testid^="aba-"]');
    await expect(abas.first()).toHaveAttribute('data-testid', 'aba-geral');
    await expect(abas.nth(1)).toHaveAttribute('data-testid', 'aba-roteiro');
  });

  test('C11: voltar e avançar entre o endereço sem seção e as outras seções mostra a tela certa', async ({ page }) => {
    await abrirRoteiro(page, { caminho: SEM_SECAO });
    const passos = ['reservas', 'lugares', 'grupo', 'roteiro'] as const;
    for (const s of passos) {
      await page.getByTestId(`aba-${s}`).click();
      await atual(page, s);
      await expect(page).toHaveURL(new RegExp(`${SEM_SECAO}/${s}$`));
      await esperarLeitura(page);
    }
    for (const s of ['grupo', 'lugares', 'reservas'] as const) {
      await page.goBack();
      await atual(page, s);
      await esperarLeitura(page);
    }
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${SEM_SECAO}$`));
    await atual(page, 'geral');
    await esperarLeitura(page);
    for (const s of passos) {
      await page.goForward();
      await atual(page, s);
      await esperarLeitura(page);
    }
    await expect(doDia(page, DIA)).toBeVisible();
    await naOrdem(page, DIA, INICIAL);
  });
});
