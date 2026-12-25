import type { Page } from '@playwright/test';
import { expect, test } from './helpers';
import { simularF14, type Mundo } from './f14-tela-apoio';
import { abrirConta, abrirEdicao, fecharCamada, irParaGrupo } from './f16-navegar';

// F14, C17 no computador: o /admin inteiro só pelo teclado (Tab, Shift+Tab, Enter, Espaço), com a API simulada.
// Só no Chromium: o WebKit do Playwright, como o Safari, não passa por links com Tab. O mesmo percurso, com o servidor de verdade, está em f14-tela.passkey.spec.ts.

test.use({ serviceWorkers: 'block' });

function cena(m: Mundo, dono = false) {
  const ana = m.pessoa('Ana');
  const bia = m.pessoa('Bia');
  const cris = m.pessoa('Cris');
  const v = m.viagem({ id: 'v1', nome: 'Praia', criador: ana, outros: [bia, cris] });
  m.viagem({ id: 'v2', nome: 'Serra', criador: ana });
  m.convite(v, ana);
  m.convite(v, bia);
  m.dono = dono;
  m.entrarComo(ana);
  return { ana, bia, cris, v };
}

/** Descrição curta do elemento com o foco. */
const focoEm = (page: Page) =>
  page.evaluate(() => {
    const e = document.activeElement as HTMLElement | null;
    if (!e || e === document.body) return 'body';
    return e.dataset.testid ?? e.getAttribute('aria-label') ?? e.textContent?.trim() ?? e.tagName;
  });

/** O foco está dentro da página e visível (não ficou no corpo, nem num elemento que sumiu). */
async function focoUtil(page: Page, onde: string) {
  const info = await page.evaluate(() => {
    const e = document.activeElement as HTMLElement | null;
    if (!e || e === document.body || e === document.documentElement) return { corpo: true, visivel: false };
    const r = e.getBoundingClientRect();
    return { corpo: false, visivel: r.width > 0 && r.height > 0 && e.isConnected, id: e.dataset.testid ?? e.tagName };
  });
  expect.soft(info.corpo, `${onde}: o foco foi para o corpo da página`).toBe(false);
  expect.soft(info.visivel, `${onde}: o foco está num elemento invisível`).toBe(true);
}

/** Aperta Tab até chegar no testid (no máximo `limite` vezes). */
async function tabAte(page: Page, id: string, limite = 80) {
  for (let i = 0; i < limite; i++) {
    if ((await focoEm(page)) === id) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab não chegou em ${id}; o foco parou em ${await focoEm(page)}`);
}

/** Tudo o que se toca e aparece na tela: testid ou texto. */
const tocaveis = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [role="button"]')]
      .filter((e) => {
        const r = e.getBoundingClientRect();
        return (
          r.width > 0 &&
          r.height > 0 &&
          getComputedStyle(e).visibility !== 'hidden' &&
          !(e as HTMLInputElement).disabled
        );
      })
      .map((e) => e.dataset.testid ?? e.getAttribute('aria-label') ?? e.textContent?.trim() ?? e.tagName),
  );

test.describe('C17: /admin só pelo teclado', () => {
  test('C17: Tab alcança todo controle de /admin e de /admin/viagens/:id, na ordem da tela, e dá a volta', async ({
    page,
  }) => {
    await simularF14(page, (m) => void cena(m, true));
    for (const url of [
      '/admin',
      '/admin/nova',
      '/admin/viagens/v1',
      '/admin/viagens/v1/roteiro',
      '/admin/viagens/v1/reservas',
      '/admin/viagens/v1/grupo',
    ]) {
      await page.goto(url);
      await expect(page.getByTestId('abrir-conta')).toBeVisible();
      await expect(page.getByTestId('lista-viagens').locator('a').first()).toBeVisible();
      const esperados = await tocaveis(page);
      expect(esperados.length).toBeGreaterThan(5);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const alcancados = new Set<string>();
      for (let i = 0; i < esperados.length + 15; i++) {
        await page.keyboard.press('Tab');
        alcancados.add(await focoEm(page));
      }
      const faltam = esperados.filter((e) => !alcancados.has(e));
      expect(faltam, `${url}: controles que o Tab não alcança`).toEqual([]);
    }
  });

  test('C17: Shift+Tab volta pelo mesmo caminho', async ({ page }) => {
    await simularF14(page, (m) => void cena(m));
    await page.goto('/admin/viagens/v1');
    await expect(page.getByTestId('titulo-viagem')).toBeVisible();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const ida: string[] = [];
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      ida.push(await focoEm(page));
    }
    const volta: string[] = [];
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press('Shift+Tab');
      volta.push(await focoEm(page));
    }
    expect(volta).toEqual(ida.slice(0, 5).reverse());
  });

  test('C17: criar viagem só com o teclado: Enter no nome envia o formulário', async ({ page }) => {
    const m = await simularF14(page, (m) => m.entrarComo(m.pessoa('Ana')));
    await page.goto('/admin');
    await tabAte(page, 'nova-viagem');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('campo-nome-viagem')).toBeVisible();
    await tabAte(page, 'campo-nome-viagem');
    await page.keyboard.type('Lisboa');
    await page.keyboard.press('Tab');
    expect(await focoEm(page)).toBe('campo-inicio');
    // Digitar data varia por navegador (cada campo tem partes com Tab próprio); o valor é posto direto.
    await page.getByTestId('campo-inicio').fill('2027-02-01');
    await page.getByTestId('campo-fim').fill('2027-02-03');
    await tabAte(page, 'salvar-viagem');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Lisboa');
    expect(m.viagens).toHaveLength(1);
    await focoUtil(page, 'depois de criar a viagem');
  });

  test('C17: editar só com o teclado: Espaço marca a opção e Enter salva', async ({ page }) => {
    const m = await simularF14(page, (m) => void cena(m));
    await page.goto('/admin/viagens/v1');
    await expect(page.getByTestId('titulo-viagem')).toBeVisible();
    await tabAte(page, 'opcoes-viagem');
    await page.keyboard.press('Enter');
    await tabAte(page, 'editar-viagem', 6);
    await page.keyboard.press('Enter');
    await tabAte(page, 'campo-membros-convidam');
    await page.keyboard.press('Space');
    await expect(page.getByTestId('campo-membros-convidam')).not.toBeChecked();
    await tabAte(page, 'salvar-viagem');
    await page.keyboard.press('Enter');
    await expect.poll(() => m.viagens[0]!.membrosConvidam).toBe(false);
    await expect(page.getByTestId('aviso')).toBeVisible();
  });

  test('C17: convidar só com o teclado; copiar, fechar, e o foco não se perde', async ({ page }) => {
    const m = await simularF14(page, (m) => void cena(m));
    await page.goto('/admin/viagens/v1/grupo');
    await expect(page.getByTestId('titulo-viagem')).toBeVisible();
    await tabAte(page, 'convidar');
    await page.keyboard.press('Space');
    await expect(page.getByTestId('link-convite')).toBeVisible();
    await focoUtil(page, 'depois de gerar o link');
    await tabAte(page, 'copiar-link');
    await page.keyboard.press('Enter');
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __copiado?: string }).__copiado))
      .toContain('?convite=');
    await tabAte(page, 'fechar-link');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('link-convite')).toHaveCount(0);
    await focoUtil(page, 'depois de fechar o link');
    // Cancelar um convite pendente pelo teclado.
    const antes = m.viagens[0]!.convites.length;
    const alvo = m.viagens[0]!.convites[0]!.id;
    await tabAte(page, `cancelar-convite-${alvo}`);
    await page.keyboard.press('Enter');
    await expect.poll(() => m.viagens[0]!.convites.length).toBeLessThan(antes + 1);
    await expect(page.getByTestId(`convite-${alvo}`)).toHaveCount(0);
    await focoUtil(page, 'depois de cancelar um convite');
  });

  test('C17: remover, com o teclado: o foco entra na confirmação; cancelar devolve o foco ao botão; confirmar não o perde', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => void cena(m));
    const [, bia, cris] = [...m.pessoas.values()];
    await page.goto('/admin/viagens/v1/grupo');
    await expect(page.getByTestId('titulo-viagem')).toBeVisible();
    await tabAte(page, `remover-${bia!.id}`);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('confirmar')).toBeVisible();
    // Dentro da confirmação, sem ter que atravessar a página inteira.
    const dentro = await page.evaluate(() => document.activeElement?.closest('[role="alertdialog"]') !== null);
    expect(dentro, 'o foco devia ir para a confirmação').toBe(true);
    await tabAte(page, 'cancelar', 6);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('confirmar')).toHaveCount(0);
    expect
      .soft(await focoEm(page), 'cancelar devolve o foco ao botão que abriu a confirmação')
      .toBe(`remover-${bia!.id}`);
    expect(await m.contarEnviadosDepois(/^DELETE /)).toBe(0);

    // De novo, e agora confirma.
    await tabAte(page, `remover-${bia!.id}`);
    await page.keyboard.press('Enter');
    await tabAte(page, 'confirmar', 6);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId(`membro-${bia!.id}`)).toHaveCount(0);
    await focoUtil(page, 'depois de confirmar a remoção');
    // Dá para seguir pelo teclado até a outra pessoa.
    await tabAte(page, `remover-${cris!.id}`);
    expect(m.viagens[0]!.ativos).not.toContain(bia!.id);
  });

  test('C17: remover com cancelar-convites: alcançável pelo teclado, e o foco não se perde ao cancelar os convites', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => void cena(m));
    const bia = [...m.pessoas.values()][1]!;
    await page.goto('/admin/viagens/v1/grupo');
    await tabAte(page, `remover-${bia.id}`);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('confirmar')).toBeVisible();
    await tabAte(page, 'cancelar-convites', 8);
    await page.keyboard.press('Enter');
    await expect.poll(() => m.viagens[0]!.convites.length).toBe(0);
    await focoUtil(page, 'depois de cancelar os convites, com a confirmação ainda aberta');
  });

  test('C17: remover cancelando os convites, só pelo teclado, termina com a pessoa removida', async ({ page }) => {
    const m = await simularF14(page, (m) => void cena(m));
    const bia = [...m.pessoas.values()][1]!;
    await page.goto('/admin/viagens/v1/grupo');
    await tabAte(page, `remover-${bia.id}`);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('confirmar')).toBeVisible();
    await tabAte(page, 'cancelar-convites', 8);
    await page.keyboard.press('Enter');
    await expect.poll(() => m.viagens[0]!.convites.length).toBe(0);
    await tabAte(page, 'confirmar');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId(`membro-${bia.id}`)).toHaveCount(0);
    expect(m.viagens[0]!.ativos).not.toContain(bia.id);
  });

  test('C17: transferir, com o teclado: foco na confirmação, cancelar devolve ao botão, confirmar não perde o foco', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => void cena(m));
    const bia = [...m.pessoas.values()][1]!;
    await page.goto('/admin/viagens/v1/grupo');
    await expect(page.getByTestId('titulo-viagem')).toBeVisible();
    await tabAte(page, `transferir-${bia.id}`);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('confirmar')).toBeVisible();
    await tabAte(page, 'cancelar', 6);
    await page.keyboard.press('Enter');
    expect.soft(await focoEm(page), 'cancelar devolve o foco ao botão').toBe(`transferir-${bia.id}`);
    await tabAte(page, `transferir-${bia.id}`);
    await page.keyboard.press('Enter');
    await tabAte(page, 'confirmar', 6);
    await page.keyboard.press('Enter');
    await expect.poll(() => m.viagens[0]!.criadorId).toBe(bia.id);
    await expect(page.getByTestId('confirmar')).toHaveCount(0);
    await focoUtil(page, 'depois de transferir');
  });

  test('C17: excluir, com o teclado: cancelar devolve o foco ao botão; confirmar leva a um foco útil', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => {
      const ana = m.pessoa('Ana');
      m.viagem({ id: 'v1', nome: 'Praia', criador: ana });
      m.entrarComo(ana);
    });
    await page.goto('/admin/viagens/v1');
    await expect(page.getByTestId('titulo-viagem')).toBeVisible();
    await tabAte(page, 'opcoes-viagem');
    await page.keyboard.press('Enter');
    await tabAte(page, 'excluir-viagem', 6);
    await page.keyboard.press('Enter');
    await tabAte(page, 'cancelar', 6);
    await page.keyboard.press('Enter');
    // F16: se um menu abriu a confirmação, o foco volta ao botão do menu.
    expect.soft(await focoEm(page), 'cancelar devolve o foco ao botão').toBe('opcoes-viagem');
    await tabAte(page, 'opcoes-viagem');
    await page.keyboard.press('Enter');
    await tabAte(page, 'excluir-viagem', 6);
    await page.keyboard.press('Enter');
    await tabAte(page, 'confirmar', 6);
    await page.keyboard.press('Enter');
    await expect.poll(() => m.viagens.length).toBe(0);
    await expect(page.getByTestId('viagem-v1')).toHaveCount(0);
    await focoUtil(page, 'depois de excluir');
  });

  test('C17: trocar o próprio nome e a página Pessoas, só com o teclado', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      cena(m, true);
    });
    const bia = [...m.pessoas.values()][1]!;
    await page.goto('/admin');
    await expect(page.getByTestId('pessoas')).toBeVisible();
    await tabAte(page, 'abrir-conta');
    await page.keyboard.press('Enter');
    await tabAte(page, 'editar-meu-nome', 6);
    await page.keyboard.press('Enter');
    await tabAte(page, 'campo-meu-nome', 3);
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('Aninha');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('status')).toHaveText('Conectado como Aninha');
    await focoUtil(page, 'depois de trocar o próprio nome');
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await focoUtil(page, 'depois de fechar a conta');
    await tabAte(page, `editar-nome-${bia.id}`);
    await page.keyboard.press('Enter');
    await tabAte(page, `campo-nome-${bia.id}`, 3);
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('Beatriz');
    await tabAte(page, `salvar-nome-${bia.id}`, 4);
    await page.keyboard.press('Enter');
    await expect.poll(() => bia.nome).toBe('Beatriz');
    await focoUtil(page, 'depois de trocar o nome de outra pessoa');
  });

  test('C17: o controle com foco tem indicador visível', async ({ page }) => {
    await simularF14(page, (m) => void cena(m));
    await page.goto('/admin/viagens/v1');
    await expect(page.getByTestId('titulo-viagem')).toBeVisible();
    // F16: Salvar fica na folha de edição; Convidar, na seção Grupo; Sair, na folha da conta.
    const abrir: Record<string, () => Promise<void>> = {
      'salvar-viagem': () => abrirEdicao(page),
      convidar: async () => {
        await fecharCamada(page);
        await irParaGrupo(page);
      },
      sair: () => abrirConta(page),
    };
    for (const id of ['nova-viagem', 'salvar-viagem', 'convidar', 'sair']) {
      await abrir[id]?.();
      await tabAte(page, id);
      const visivel = await page.evaluate(() => {
        const e = document.activeElement as HTMLElement;
        const c = getComputedStyle(e);
        return (
          (c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) > 0) ||
          (c.boxShadow !== 'none' && c.boxShadow !== '')
        );
      });
      expect(visivel, `${id} sem indicador de foco`).toBe(true);
    }
  });
});
