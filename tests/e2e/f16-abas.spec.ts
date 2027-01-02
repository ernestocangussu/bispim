import type { Page } from '@playwright/test';
import { LISTA, simularF03, type MundoF03 } from './f03-tela-apoio';
import { irNoApp } from './f14-conta-esperada-apoio';
import { respostaDe, liberarEEsperar, vigiarTela, vistos } from './f14-correcoes-apoio';
import { Mundo, SEM_REDE, VIAGENS, viagemGet } from './f14-tela-apoio';
import { alcancavel, descoberto, recuperacaoSimulada, rolagem } from './f16-apoio';
import {
  abrirConta,
  abrirMembro,
  esperarLeitura,
  esperarParada,
  fecharCamada,
  irParaGrupo,
  voltarALista,
} from './f16-navegar';
import { semFundo } from './f20-fundo';
import { expect, test } from './helpers';

// F16, PRs 2a e 2c: abas Roteiro, Reservas e Grupo (C41), endereços e histórico do `?reserva=`, B5, "Suas viagens" no topo, menu de cada
// pessoa e B6. API simulada, nos três perfis. O conteúdo das abas: f16-roteiro.spec.ts e f16-reservas.spec.ts.

test.use({ serviceWorkers: 'block' });

const DIA = { local: '2027-01-12T10:00', fuso: 'America/Sao_Paulo' };

/** Ana criou a Praia (14 pessoas, `quantas` passeios) e a Serra; Bia criou o Campo, com Ana. */
function cena(m: MundoF03, quantas = 20) {
  const ana = m.pessoa('Ana', 'ana');
  const bia = m.pessoa('Bia', 'bia');
  const outros = Array.from({ length: 12 }, (_, i) => m.pessoa(`Pessoa ${i}`, `p${i}`));
  const praia = m.viagem({ id: 'praia', nome: 'Praia', criador: ana, outros: [bia, ...outros] });
  const serra = m.viagem({ id: 'serra', nome: 'Serra', criador: ana, dataInicio: '2027-03-01', dataFim: '2027-03-05' });
  m.viagem({
    id: 'campo',
    nome: 'Campo',
    criador: bia,
    outros: [ana],
    dataInicio: '2027-04-01',
    dataFim: '2027-04-05',
  });
  for (let i = 1; i <= quantas; i++)
    m.reserva(praia, ana, { id: `r${i}`, tipo: 'evento', titulo: `Passeio ${i}`, inicio: DIA });
  m.reserva(serra, ana, { id: 'daserra', tipo: 'evento', titulo: 'Trilha da Serra', inicio: DIA });
  m.entrarComo(ana);
}
async function montar(page: Page, preparo: (m: MundoF03) => void = (m) => cena(m)) {
  const m = await simularF03(page, preparo);
  await recuperacaoSimulada(page, true);
  return m;
}
const titulo = (page: Page, nome: string) => expect(page.getByTestId('titulo-viagem')).toHaveText(nome);
const detalhe = (page: Page) => page.getByTestId('detalhe-reserva');
const endereco = (page: Page) => {
  const u = new URL(page.url());
  return u.pathname + u.search;
};
const aoEndereco = (page: Page, c: string) => expect.poll(() => endereco(page)).toBe(c);
type Aba = 'roteiro' | 'reservas' | 'grupo';
/**
 * A aba à vista. Entre Roteiro e Reservas, que mostram as mesmas reservas, só a lista da aba à vista existe na página; o
 * Grupo fica escondido, e não ausente (2c, item 2).
 */
async function naAba(page: Page, qual: Aba) {
  for (const a of ['roteiro', 'reservas', 'grupo'] as const) {
    const aba = expect(page.getByTestId(`aba-${a}`), `aba-${a}`);
    if (a === qual) await aba.toHaveAttribute('aria-current', 'page');
    else await aba.not.toHaveAttribute('aria-current', 'page');
  }
  for (const a of ['roteiro', 'reservas'] as const)
    await expect(page.getByTestId(a), a).toHaveCount(a === qual ? 1 : 0);
  if (qual !== 'grupo') await expect(page.getByTestId(qual)).toBeVisible();
  await expect(page.getByTestId('lista-membros')).toBeVisible({ visible: qual === 'grupo' });
}
const marcar = (page: Page) => page.evaluate(() => void ((window as unknown as { __mesma: boolean }).__mesma = true));
const mesmaPagina = (page: Page) => page.evaluate(() => !!(window as unknown as { __mesma?: boolean }).__mesma);
const historico = (page: Page) => page.evaluate(() => history.length);

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C41: abas', () => {
  for (const [caminho, aba] of [
    ['/viagens/praia', 'roteiro'],
    ['/viagens/praia/reservas', 'reservas'],
    ['/viagens/praia/grupo', 'grupo'],
  ] as const)
    test(`C41: ${caminho}: link direto e recarregar mostram ${aba}`, async ({ page }) => {
      await montar(page);
      await page.goto(caminho);
      for (let i = 0; i < 2; i++) {
        await titulo(page, 'Praia');
        await naAba(page, aba);
        expect(endereco(page)).toBe(caminho);
        if (i === 0) await page.reload();
      }
      // O papel da pessoa fica só no Grupo (esclarecimento 2).
      await expect(page.getByText(/Você é criador/)).toBeVisible({ visible: aba === 'grupo' });
    });

  test('C41: trocar de aba cria uma entrada; voltar e avançar percorrem as abas, sem recarregar nem reler', async ({
    page,
  }) => {
    const m = await montar(page);
    await page.goto('/viagens/praia/reservas');
    await naAba(page, 'reservas');
    await marcar(page);
    const n = await historico(page);
    await page.getByTestId('aba-grupo').click();
    await aoEndereco(page, '/viagens/praia/grupo');
    await naAba(page, 'grupo');
    expect(await historico(page)).toBe(n + 1);
    await page.getByTestId('aba-reservas').click();
    await aoEndereco(page, '/viagens/praia/reservas');
    await naAba(page, 'reservas');
    expect(await historico(page)).toBe(n + 2);
    await page.goBack();
    await naAba(page, 'grupo');
    await page.goBack();
    await naAba(page, 'reservas');
    await page.goForward();
    await naAba(page, 'grupo');
    expect(await mesmaPagina(page)).toBe(true);
    await page.waitForTimeout(300);
    expect(m.contarEnviados(LISTA), 'trocar de aba não relê as reservas').toBe(1);
  });

  test('2c, item 1: em /viagens/:id está o Roteiro; tocar em aba-reservas cria uma entrada, e tocar de novo não cria outra; aba-roteiro leva a /viagens/:id', async ({
    page,
  }) => {
    await montar(page);
    await page.goto('/viagens/praia');
    await naAba(page, 'roteiro');
    const n = await historico(page);
    await page.getByTestId('aba-roteiro').click();
    await naAba(page, 'roteiro');
    expect(await historico(page), 'tocar na aba já aberta').toBe(n);
    await page.getByTestId('aba-reservas').click();
    await aoEndereco(page, '/viagens/praia/reservas');
    await page.getByTestId('aba-reservas').click();
    await naAba(page, 'reservas');
    expect(await historico(page)).toBe(n + 1);
    await page.getByTestId('aba-roteiro').click();
    await aoEndereco(page, '/viagens/praia');
    await naAba(page, 'roteiro');
    await page.goBack();
    await naAba(page, 'reservas');
  });

  test('C41: cada aba mantém a sua rolagem, pela barra e pelo voltar', async ({ page }) => {
    await montar(page);
    await page.goto('/viagens/praia/reservas');
    await expect(page.getByTestId('reserva-r20')).toBeAttached();
    const y = () => rolagem(page);
    const rolarAte = async (alvo: number) => {
      await rolagem(page, alvo);
      await page.waitForTimeout(200);
      return y();
    };
    const nasReservas = await rolarAte(700);
    expect(nasReservas).toBe(700);
    await page.getByTestId('aba-grupo').click();
    await naAba(page, 'grupo');
    const noGrupo = await rolarAte(260);
    expect(noGrupo, 'o Grupo também rola').toBeGreaterThan(100);
    expect(noGrupo).not.toBe(nasReservas);
    await page.getByTestId('aba-reservas').click();
    await naAba(page, 'reservas');
    await expect.poll(y, 'Reservas, pela barra').toBe(nasReservas);
    await page.getByTestId('aba-grupo').click();
    await naAba(page, 'grupo');
    await expect.poll(y, 'Grupo, pela barra').toBe(noGrupo);
    await page.goBack();
    await naAba(page, 'reservas');
    await expect.poll(y, 'Reservas, pelo voltar').toBe(nasReservas);
  });

  for (const aba of ['roteiro', 'reservas', 'grupo'] as const)
    test(`C41: ${aba}: a barra está sempre à vista e, com a página no fim, não cobre o último item`, async ({
      page,
    }) => {
      await montar(page);
      await page.goto(aba === 'roteiro' ? '/viagens/praia' : `/viagens/praia/${aba}`);
      await titulo(page, 'Praia');
      const ultimo = {
        roteiro: page.locator('[data-testid^="dia-2"]').last(),
        reservas: page.getByTestId('abrir-reserva-r20'),
        grupo: page.getByTestId('lista-membros').locator('li').last(),
      }[aba];
      await expect(ultimo).toBeAttached();
      for (const f of [0, 0.5, 1]) {
        await rolagem(page, f === 1 ? Infinity : f * 800);
        for (const a of ['aba-roteiro', 'aba-reservas', 'aba-grupo'])
          await alcancavel(page.getByTestId(a), `${a}, rolagem ${f}`);
      }
      await alcancavel(page.getByTestId('atualizar'), 'atualizar');
      await descoberto(page.getByText(/Atualizado às/), 'hora da leitura');
      const barra = (await page.getByTestId('aba-reservas').boundingBox())!;
      // O último item fica inteiro acima da barra, ou sobe para lá ao rolar.
      const caixa = (await ultimo.boundingBox())!;
      expect(caixa.y + caixa.height, 'fim do último item').toBeLessThanOrEqual(barra.y);
    });

  test('C41: a barra fica embaixo de uma folha aberta, e volta ao fechá-la', async ({ page }) => {
    await montar(page);
    await page.goto('/viagens/praia');
    await titulo(page, 'Praia');
    await abrirConta(page);
    await expect(page.getByTestId('aba-grupo').click({ timeout: 800 })).rejects.toThrow();
    await fecharCamada(page);
    await page.getByTestId('aba-grupo').click();
    await naAba(page, 'grupo');
  });

  test('Esclarecimento 3: trocar de aba não corta o convite que está sendo criado no Grupo', async ({ page }) => {
    const m = await montar(page);
    await page.goto('/viagens/praia/grupo');
    const liberar = m.segurar(/^POST .*\/convites$/);
    await page.getByTestId('convidar').click();
    await expect.poll(() => m.contar(/^POST .*\/convites$/)).toBe(1);
    await page.getByTestId('aba-reservas').click();
    await naAba(page, 'reservas');
    await liberarEEsperar(page, liberar, respostaDe('POST', /\/convites$/));
    await page.getByTestId('aba-grupo').click();
    await expect(page.getByTestId('link-convite')).toBeVisible();
    expect(await m.contarEnviadosDepois(/^POST .*\/convites$/)).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Endereço e histórico do detalhe (?reserva=)', () => {
  test('C20: abrir cria uma entrada; voltar fecha; avançar abre de novo; abrir outra depois funciona', async ({
    page,
  }) => {
    await montar(page);
    await page.goto('/viagens/praia/reservas');
    await page.getByTestId('abrir-reserva-r1').click();
    await expect(detalhe(page)).toContainText('Passeio 1');
    await aoEndereco(page, '/viagens/praia/reservas?reserva=r1');
    await page.goBack();
    await expect(detalhe(page)).toHaveCount(0);
    await aoEndereco(page, '/viagens/praia/reservas');
    await page.goForward();
    await expect(detalhe(page)).toContainText('Passeio 1');
    await page.goBack();
    await page.getByTestId('abrir-reserva-r2').click();
    await expect(detalhe(page)).toContainText('Passeio 2');
    await aoEndereco(page, '/viagens/praia/reservas?reserva=r2');
  });

  test('X depois de abrir pelo app volta: não deixa entrada a mais, e o voltar seguinte sai da aba', async ({
    page,
  }) => {
    await montar(page);
    await page.goto('/viagens/praia/grupo');
    await titulo(page, 'Praia');
    await page.getByTestId('aba-reservas').click();
    for (let i = 0; i < 3; i++) {
      await page.getByTestId('abrir-reserva-r1').click();
      await expect(detalhe(page)).toBeVisible();
      await page.getByTestId('fechar-detalhe').click();
      await expect(detalhe(page)).toHaveCount(0);
      await aoEndereco(page, '/viagens/praia/reservas');
    }
    await page.goBack();
    await aoEndereco(page, '/viagens/praia/grupo');
    await naAba(page, 'grupo');
  });

  for (const aba of ['', '/reservas', '/grupo'] as const)
    for (const como of ['X', 'Esc'])
      test(`Link direto em /viagens/:id${aba}?reserva=: abre o detalhe; ${como} só limpa o endereço, sem sair do app`, async ({
        page,
      }) => {
        await montar(page);
        await page.goto(`/viagens/praia${aba}?reserva=r1`);
        await expect(detalhe(page)).toContainText('Passeio 1');
        await titulo(page, 'Praia');
        const qual = ({ '': 'roteiro', '/reservas': 'reservas', '/grupo': 'grupo' } as const)[aba]!;
        await expect(page.getByTestId(`aba-${qual}`)).toHaveAttribute('aria-current', 'page');
        const n = await historico(page);
        if (como === 'X') await page.getByTestId('fechar-detalhe').click();
        else await page.keyboard.press('Escape');
        await expect(detalhe(page)).toHaveCount(0);
        await aoEndereco(page, `/viagens/praia${aba}`);
        await naAba(page, qual);
        expect(await historico(page)).toBe(n);
        await page.waitForTimeout(300);
        await expect(detalhe(page)).toHaveCount(0);
      });

  test('Recarregar com o detalhe aberto: continua aberto; X só limpa o endereço; voltar segue o histórico', async ({
    page,
  }) => {
    await montar(page);
    await page.goto('/viagens/praia/reservas');
    await page.getByTestId('abrir-reserva-r1').click();
    await expect(detalhe(page)).toBeVisible();
    await page.reload();
    await expect(detalhe(page)).toContainText('Passeio 1');
    await page.getByTestId('fechar-detalhe').click();
    await expect(detalhe(page)).toHaveCount(0);
    await aoEndereco(page, '/viagens/praia/reservas');
    await titulo(page, 'Praia');
    // De novo, agora com voltar: a entrada anterior é a da aba.
    await page.getByTestId('abrir-reserva-r2').click();
    await expect(detalhe(page)).toBeVisible();
    await page.reload();
    await expect(detalhe(page)).toContainText('Passeio 2');
    await page.goBack();
    await expect(detalhe(page)).toHaveCount(0);
    await aoEndereco(page, '/viagens/praia/reservas');
    await naAba(page, 'reservas');
  });

  for (const [rotulo, id] of [
    ['que não existe', 'nao-existe'],
    ['de outra viagem', 'daserra'],
    ['vazia', ''],
  ] as const)
    for (const aba of ['/reservas', '/grupo'])
      test(`B5: ${aba}?reserva= ${rotulo} → a tela sem detalhe, ${id ? 'com a mensagem de não encontrada, ' : ''}e o endereço limpo`, async ({
        page,
      }) => {
        const m = await montar(page);
        await page.goto(`/viagens/praia${aba}?reserva=${id}`);
        await titulo(page, 'Praia');
        await aoEndereco(page, `/viagens/praia${aba}`);
        await expect(page.locator('dialog[open]')).toHaveCount(0);
        await naAba(page, aba === '/grupo' ? 'grupo' : 'reservas');
        if (id) {
          await expect(page.getByTestId('erro')).toContainText(/não encontr/i);
          await descoberto(page.getByTestId('erro'), 'mensagem');
        }
        await expect(page.locator('body')).not.toContainText('Trilha da Serra');
        // Recarregar não repete a mensagem: o endereço já está limpo.
        await page.reload();
        await titulo(page, 'Praia');
        // Com as reservas relidas. No Grupo a lista delas não existe na página (2c, item 2).
        await expect.poll(() => m.contar(LISTA)).toBe(2);
        await esperarLeitura(page);
        if (aba === '/reservas') await expect(page.getByTestId('reserva-r1')).toBeAttached();
        await expect(page.getByTestId('erro')).toHaveCount(0);
      });

  test('?reserva= com a lista de reservas falhando: não diz que a reserva não existe; quando a lista volta, o detalhe abre', async ({
    page,
  }) => {
    await semFundo(page);
    const m = await montar(page);
    m.regra(LISTA, SEM_REDE);
    await page.goto('/viagens/praia/reservas?reserva=r1');
    await titulo(page, 'Praia');
    await expect(page.getByTestId('reservas')).toContainText('Não foi possível carregar as reservas');
    await expect(page.locator('body')).not.toContainText(/não encontr/i);
    await aoEndereco(page, '/viagens/praia/reservas?reserva=r1');
    await page.getByTestId('atualizar').click();
    await expect(detalhe(page)).toContainText('Passeio 1');
  });

  test('Trocar de ?reserva= por navegação mostra a outra, sem empilhar detalhes', async ({ page }) => {
    await montar(page);
    await page.goto('/viagens/praia/reservas?reserva=r1');
    await expect(detalhe(page)).toContainText('Passeio 1');
    await irNoApp(page, '/viagens/praia/reservas?reserva=r2');
    await expect(detalhe(page)).toContainText('Passeio 2');
    await expect(detalhe(page)).toHaveCount(1);
    await expect(page.locator('dialog[open]')).toHaveCount(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Topo: "Suas viagens"', () => {
  const folha = (page: Page) => page.getByTestId('folha');
  const abrirSuas = async (page: Page) => {
    await page.getByTestId('trocar-viagem').click();
    await expect(folha(page)).toContainText('Suas viagens');
  };

  test('O nome da viagem abre a folha com as viagens; tocar noutra abre essa, e voltar traz a anterior', async ({
    page,
  }) => {
    await semFundo(page);
    const m = await montar(page);
    await page.goto('/viagens/praia/grupo');
    await titulo(page, 'Praia');
    await expect(page.getByTestId('trocar-viagem')).toContainText('Praia');
    await abrirSuas(page);
    for (const id of ['praia', 'serra', 'campo']) await expect(folha(page).getByTestId(`viagem-${id}`)).toBeVisible();
    expect(await m.contarEnviadosDepois(VIAGENS), 'usa a lista já lida').toBeLessThanOrEqual(2);
    await folha(page).getByTestId('viagem-serra').click();
    await titulo(page, 'Serra');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await aoEndereco(page, '/viagens/serra');
    await expect(page.getByTestId('trocar-viagem')).toContainText('Serra');
    await naAba(page, 'roteiro');
    await expect(page.getByTestId('reserva-daserra')).toBeVisible();
    await expect(page.getByTestId('reserva-r1')).toHaveCount(0);
    await page.goBack();
    await titulo(page, 'Praia');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await naAba(page, 'grupo');
  });

  test('Esclarecimento 9: tocar na viagem já aberta só fecha a folha: mesma aba, sem entrada nem pedido', async ({
    page,
  }) => {
    const m = await montar(page);
    await page.goto('/viagens/praia/reservas');
    await irParaGrupo(page);
    await naAba(page, 'grupo');
    const lidas = m.contarEnviados(viagemGet('praia'));
    expect(lidas).toBeGreaterThan(0);
    await abrirSuas(page);
    await folha(page).getByTestId('viagem-praia').click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await aoEndereco(page, '/viagens/praia/grupo');
    await naAba(page, 'grupo');
    await page.waitForTimeout(300);
    expect(m.contarEnviados(viagemGet('praia'))).toBe(lidas);
    // O voltar seguinte é o da aba: a folha não deixou entrada.
    await page.goBack();
    await aoEndereco(page, '/viagens/praia/reservas');
  });

  test('"Ver todas" leva a /, com a lista, que não abre a viagem sozinha; voltar traz a viagem', async ({ page }) => {
    await montar(page);
    await page.goto('/viagens/praia');
    await titulo(page, 'Praia');
    await voltarALista(page);
    await page.waitForTimeout(700);
    expect(endereco(page)).toBe('/');
    await expect(page.getByTestId('lista-viagens')).toBeVisible();
    await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await page.goBack();
    await titulo(page, 'Praia');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
  });

  for (const [como, fechar] of [
    ['X', (page: Page) => page.getByTestId('fechar-folha').click()],
    ['Esc', (page: Page) => page.keyboard.press('Escape')],
    ['voltar', (page: Page) => page.goBack()],
  ] as const)
    test(`Diálogos: ${como} fecha "Suas viagens", fica na viagem, e o foco volta ao nome dela`, async ({ page }) => {
      await montar(page);
      await page.goto('/viagens/praia/grupo');
      await titulo(page, 'Praia');
      await abrirSuas(page);
      expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="folha"]'))).toBe(true);
      await fechar(page);
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await aoEndereco(page, '/viagens/praia/grupo');
      await expect(page.getByTestId('trocar-viagem')).toBeFocused();
    });

  test('A conta continua no avatar, nas três abas', async ({ page }) => {
    await montar(page);
    for (const aba of ['', '/reservas', '/grupo']) {
      await page.goto(`/viagens/praia${aba}`);
      await titulo(page, 'Praia');
      await abrirConta(page);
      for (const id of ['editar-meu-nome', 'sair']) await expect(page.getByTestId(id), `${aba}: ${id}`).toBeVisible();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Grupo: menu "…" de cada pessoa', () => {
  const controles = (page: Page) => page.locator('[data-testid^="remover-"], [data-testid^="transferir-"]');

  test('Criadora: cada outra pessoa tem o menu; transferir e remover só existem com ele aberto; ela mesma não tem', async ({
    page,
  }) => {
    await montar(page);
    await page.goto('/viagens/praia/grupo');
    await expect(page.locator('[data-testid^="opcoes-membro-"]')).toHaveCount(13);
    await expect(page.getByTestId('opcoes-membro-ana')).toHaveCount(0);
    await expect(controles(page)).toHaveCount(0);
    await abrirMembro(page, 'bia');
    await expect(page.getByTestId('menu')).toContainText('Bia');
    await expect(controles(page)).toHaveCount(2);
    await expect(page.getByTestId('transferir-bia')).toBeVisible();
    await expect(page.getByTestId('remover-bia')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('menu')).toHaveCount(0);
    await expect(page.getByTestId('opcoes-membro-bia')).toBeFocused();
    await expect(controles(page)).toHaveCount(0);
  });

  test('O menu da última pessoa abre inteiro na tela, com a página rolada até o fim', async ({ page }) => {
    await montar(page);
    await page.goto('/viagens/praia/grupo');
    await expect(page.getByTestId('opcoes-membro-p11')).toBeVisible();
    await rolagem(page, Infinity);
    await abrirMembro(page, 'p11');
    await esperarParada(page);
    for (const id of ['transferir-p11', 'remover-p11']) await alcancavel(page.getByTestId(id), id);
  });

  test('Membro comum não tem o menu de ninguém, e tem sair da viagem só no Grupo', async ({ page }) => {
    await montar(page);
    await page.goto('/viagens/campo/grupo');
    await expect(page.getByTestId('lista-membros').locator('li')).toHaveCount(2);
    await expect(page.locator('[data-testid^="opcoes-membro-"]')).toHaveCount(0);
    await expect(controles(page)).toHaveCount(0);
    await expect(page.getByTestId('sair-viagem')).toBeVisible();
    await page.getByTestId('aba-reservas').click();
    await expect(page.getByTestId('sair-viagem')).toBeHidden();
  });

  test('Remover pelo menu tira a pessoa; transferir muda os papéis e tira os menus', async ({ page }) => {
    const m = await montar(page);
    await page.goto('/viagens/praia/grupo');
    await abrirMembro(page, 'p3');
    await page.getByTestId('remover-p3').click();
    await page.getByTestId('confirmar').click();
    await expect(page.getByTestId('membro-p3')).toHaveCount(0);
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    expect(m.viagemPorId('praia')!.ativos).not.toContain('p3');
    await abrirMembro(page, 'bia');
    await page.getByTestId('transferir-bia').click();
    await page.getByTestId('confirmar').click();
    await expect(page.getByTestId('membro-bia')).toContainText('Criador da viagem');
    await expect(page.getByTestId('membro-ana')).toContainText('Membro');
    await expect(page.locator('[data-testid^="opcoes-membro-"]')).toHaveCount(0);
    await expect(page.getByTestId('sair-viagem')).toBeVisible();
  });

  test('Computador: transferir e remover continuam como botões, sem o menu', async ({ page }) => {
    await montar(page);
    await page.goto('/admin/viagens/praia/grupo');
    await expect(page.getByTestId('transferir-bia')).toBeVisible();
    await expect(page.getByTestId('remover-bia')).toBeVisible();
    await expect(page.locator('[data-testid^="opcoes-membro-"]')).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C39, C6: Sair com as telas novas', () => {
  test('C39: abrir o detalhe, ir ao Grupo e Sair → o endereço vira /, sem ?reserva=; nenhuma mensagem', async ({
    page,
  }) => {
    await montar(page);
    await page.goto('/viagens/praia/reservas?reserva=r1');
    await page.getByTestId('fechar-detalhe').click();
    await expect(detalhe(page)).toHaveCount(0);
    await page.getByTestId('abrir-reserva-r2').click();
    await expect(detalhe(page)).toBeVisible();
    await page.goBack();
    await expect(detalhe(page)).toHaveCount(0);
    await page.getByTestId('aba-grupo').click();
    await naAba(page, 'grupo');
    await vigiarTela(page);
    await abrirConta(page);
    await page.getByTestId('sair').click();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await aoEndereco(page, '/');
    await page.waitForTimeout(300);
    expect((await vistos(page)).mensagens).toEqual([]);
    await expect(page.locator('body')).not.toContainText(/Praia|Passeio/);
    await expect(page.getByTestId('aba-reservas')).toHaveCount(0);
    // Avançar e voltar não trazem a viagem.
    await page.goBack();
    await page.waitForTimeout(400);
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await expect(page.locator('body')).not.toContainText(/Praia|Passeio/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('B6: nomes longos', () => {
  const NOME = 'Viagem de fim de ano com toda a família pelo litoral em 2027'; // 60 caracteres
  const SEM_ESPACO = 'W'.repeat(60);
  const longa = (nome: string) => (m: MundoF03) => {
    cena(m, 2);
    m.viagemPorId('praia')!.nome = nome;
    m.pessoas.get('bia')!.nome = 'M'.repeat(60);
    Object.assign(m.porId('r1')!, {
      titulo: 'T'.repeat(80),
      origem: 'O'.repeat(120),
      destino: 'D'.repeat(120),
      localizador: 'L'.repeat(40),
      pessoas: ['bia', 'p1'],
    });
  };
  /** Retângulos que se cruzam entre os elementos dados. */
  const cruzam = async (page: Page, ids: string[]) => {
    const caixas = await Promise.all(ids.map(async (id) => ({ id, ...(await page.getByTestId(id).boundingBox())! })));
    const ruins: string[] = [];
    caixas.forEach((a, i) =>
      caixas.slice(i + 1).forEach((b) => {
        if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height)
          ruins.push(`${a.id} x ${b.id}`);
      }),
    );
    return ruins;
  };

  for (const nome of [NOME, SEM_ESPACO])
    test(`B6: nome de 60 caracteres (${nome === NOME ? 'com espaços' : 'sem espaços'}): "Suas viagens" mostra inteiro; o topo encurta só depois de 2 linhas e não cobre o avatar`, async ({
      page,
    }) => {
      expect([...nome]).toHaveLength(60);
      await montar(page, longa(nome));
      for (const aba of ['reservas', 'grupo']) {
        await page.goto(`/viagens/praia/${aba}`);
        await titulo(page, nome);
        expect(await cruzam(page, ['trocar-viagem', 'abrir-conta']), aba).toEqual([]);
        for (const id of ['trocar-viagem', 'abrir-conta']) await alcancavel(page.getByTestId(id), `${aba}: ${id}`);
        const topo = await page.getByTestId('trocar-viagem').evaluate((e, nome) => {
          const s = [...e.querySelectorAll('span')].find((x) => x.textContent === nome)!;
          const alturaDaLinha =
            parseFloat(getComputedStyle(s).lineHeight) || parseFloat(getComputedStyle(s).fontSize) * 1.2;
          return {
            linhas: Math.round(s.clientHeight / alturaDaLinha),
            cortado: s.scrollHeight > s.clientHeight + 3 || s.scrollWidth > s.clientWidth + 1,
          };
        }, nome);
        if (topo.cortado) expect(topo.linhas, `${aba}: encurtou antes de 2 linhas`).toBeGreaterThanOrEqual(2);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          page.viewportSize()!.width,
        );
        // O nome inteiro se lê em "Suas viagens" (aparência do 2a, item 1): o título da página é só para o leitor de tela.
        await page.getByTestId('trocar-viagem').click();
        await esperarParada(page);
        const t = await page.getByTestId('viagem-praia').evaluate((e, nome) => {
          const s = [...e.querySelectorAll('*')].find((x) => !x.children.length && x.textContent === nome);
          if (!s) return null;
          const f = document.createRange();
          f.selectNodeContents(s);
          const r = f.getBoundingClientRect();
          let cortado = false;
          for (let x: Element | null = s; x && x !== e.parentElement; x = x.parentElement)
            if (getComputedStyle(x).display !== 'inline')
              cortado ||= x.scrollWidth > x.clientWidth + 1 || x.scrollHeight > x.clientHeight + 3;
          return { cortado, margem: Math.min(r.left, innerWidth - r.right) };
        }, nome);
        expect(t, `${aba}: o nome em "Suas viagens"`).not.toBeNull();
        expect(t!.cortado, `${aba}: nome cortado em "Suas viagens"`).toBe(false);
        expect(t!.margem, `${aba}: nome dentro da tela`).toBeGreaterThanOrEqual(0);
      }
      // Leitor de tela ouve o nome inteiro.
      await expect(page.getByTestId('trocar-viagem')).toHaveAccessibleName(new RegExp(nome));
    });

  test('B6: pessoa com nome longo não cobre o menu dela, nem passa da tela, no Grupo e no detalhe', async ({
    page,
  }) => {
    await montar(page, longa(NOME));
    await page.goto('/viagens/praia/grupo');
    await alcancavel(page.getByTestId('opcoes-membro-bia'), 'menu da Bia');
    await abrirMembro(page, 'bia');
    await esperarParada(page);
    for (const id of ['transferir-bia', 'remover-bia']) await alcancavel(page.getByTestId(id), id);
    await page.keyboard.press('Escape');
    await page.getByTestId('aba-reservas').click();
    await page.getByTestId('abrir-reserva-r1').click();
    await esperarParada(page);
    for (const id of ['fechar-detalhe', 'copiar-localizador']) await alcancavel(page.getByTestId(id), id);
    expect(await detalhe(page).evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(1);
  });
});

test('C41: o Grupo sem rede nos convites avisa, sem tirar os membros; as Reservas seguem', async ({ page }) => {
  const m = await montar(page);
  m.regra(/^GET .*\/convites$/, SEM_REDE, 'resposta', 9);
  await page.goto('/viagens/praia/reservas');
  await expect(page.getByTestId('reserva-r1')).toBeVisible();
  await irParaGrupo(page);
  await expect(
    page
      .getByTestId('tela-desatualizada')
      .or(page.getByText(/Sem conexão/))
      .first(),
  ).toBeVisible();
  await expect(page.getByTestId('membro-bia')).toBeVisible();
  await page.getByTestId('aba-reservas').click();
  await expect(page.getByTestId('reserva-r1')).toBeVisible();
});

test('P182: controle: contarEnviados sem ouvir(page) lança erro, em vez de dizer 0', () => {
  expect(() => new Mundo().contarEnviados(/./)).toThrow(/ouvir/);
});
