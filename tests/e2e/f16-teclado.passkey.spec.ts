import type { Page } from '@playwright/test';
import { simularF03, type MundoF03 } from './f03-tela-apoio';
import { CODIGO, recuperacaoSimulada } from './f16-apoio';
import { esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F16, C12: o computador só com o teclado, com 1280 px e com 899 px (barra lateral atrás de um botão). API simulada.
// Só no Chromium: o WebKit do Playwright, como o Safari, não passa por links com Tab. Nenhum clique neste arquivo.

test.use({ serviceWorkers: 'block' });

/** Rótulo do elemento com foco; confere que ele aparece, tem indicador de foco e não está coberto. */
async function foco(page: Page): Promise<string> {
  // A barra lateral e as folhas entram deslizando (250 ms): no meio do caminho, o controle ainda está fora da tela.
  await esperarParada(page);
  const f = await page.evaluate(() => {
    const e = document.activeElement as HTMLElement | null;
    if (!e || e === document.body || e === document.documentElement) return null;
    e.scrollIntoView({ block: 'nearest' });
    const r = e.getBoundingClientRect();
    const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const c = getComputedStyle(e);
    return {
      id: e.dataset.testid ?? e.getAttribute('aria-label') ?? e.textContent?.trim() ?? e.tagName,
      coberto: !(topo && (e === topo || e.contains(topo) || topo.contains(e))),
      marcado:
        (c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) > 0) || (c.boxShadow !== 'none' && !!c.boxShadow),
      // No ícone do calendário, o foco está numa parte interna do campo, com indicador próprio do navegador.
      interno: e.matches('input[type=date], input[type=time]') && !e.matches(':focus'),
      tocavel: e.matches('button, a[href], input, select, textarea'),
    };
  });
  if (!f) return 'body';
  if (f.tocavel) {
    expect.soft(f.coberto, `${f.id}: com foco e coberto`).toBe(false);
    if (!f.interno) expect.soft(f.marcado, `${f.id}: sem indicador de foco`).toBe(true);
  }
  return f.id;
}
async function ate(page: Page, id: string, limite = 70): Promise<void> {
  for (let i = 0; i < limite; i++) {
    if ((await foco(page)) === id) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`o Tab não chegou em ${id}; parou em ${await foco(page)}`);
}
const acionar = async (page: Page, id: string, tecla: 'Enter' | 'Space' = 'Enter') => {
  await ate(page, id);
  await page.keyboard.press(tecla);
};

for (const largura of [1280, 899])
  test.describe(`C12: ${largura} px`, () => {
    test.use({ viewport: { width: largura, height: 800 } });

    const montar = async (page: Page) => {
      const m = await simularF03(page, (m: MundoF03) => {
        const ana = m.pessoa('Ana', 'ana');
        const bia = m.pessoa('Bia', 'bia');
        const v = m.viagem({ id: 'praia', nome: 'Praia', criador: ana, outros: [bia] });
        m.viagem({ id: 'serra', nome: 'Serra', criador: ana });
        m.viagem({ id: 'campo', nome: 'Campo', criador: bia, outros: [ana] });
        m.reserva(v, ana, {
          id: 'r1',
          titulo: 'Museu',
          tipo: 'evento',
          inicio: { local: '2027-01-12T10:00', fuso: 'America/Sao_Paulo' },
        });
        m.entrarComo(ana);
      });
      await recuperacaoSimulada(page);
      return m;
    };
    const barra = async (page: Page) => {
      if (largura < 900) await acionar(page, 'trocar-viagem');
    };
    const titulo = (page: Page, nome: string) => expect(page.getByTestId('titulo-viagem')).toHaveText(nome);
    const fechado = (page: Page) => expect(page.locator('dialog[open]')).toHaveCount(0);

    test(`C12: ${largura} px: viagens, seções, reserva, convite e membros, só com o teclado`, async ({ page }) => {
      const m = await montar(page);
      await page.goto('/admin');
      await expect(page.getByTestId('abrir-conta')).toBeVisible();
      await barra(page);
      await acionar(page, 'viagem-praia');
      await titulo(page, 'Praia');
      await fechado(page);

      // Reserva nova. F16, PR 4a: a viagem abre na Visão geral.
      await barra(page);
      await acionar(page, 'aba-reservas');
      await expect(page).toHaveURL(/\/praia\/reservas$/);
      await fechado(page);
      await acionar(page, 'nova-reserva');
      await ate(page, 'campo-titulo');
      await page.keyboard.type('Jantar');
      // Digitar data varia por navegador (cada parte tem Tab próprio); o valor é posto direto.
      await page.getByTestId('campo-inicio-data').fill('2027-01-13');
      await acionar(page, 'salvar-reserva');
      await expect.poll(() => m.reservas.map((r) => r.titulo)).toContain('Jantar');
      // O painel mostra a reserva criada; quando cobre a lista, fecha antes.
      if (largura < 900) await acionar(page, 'fechar-detalhe');
      await acionar(page, 'abrir-reserva-r1');
      await expect(page).toHaveURL(/[?]reserva=r1$/);
      await acionar(page, 'excluir-reserva-r1');
      await expect(page.getByTestId('cancelar')).toBeFocused();
      await acionar(page, 'confirmar');
      await expect(page.getByTestId('reserva-r1')).toHaveCount(0);
      await fechado(page);

      await barra(page);
      await acionar(page, 'aba-grupo');
      await expect(page).toHaveURL(/\/praia\/grupo$/);
      await fechado(page);
      await acionar(page, 'convidar', 'Space');
      await expect(page.getByTestId('link-convite')).toBeVisible();
      await acionar(page, 'fechar-link');
      await acionar(page, 'remover-bia');
      await expect(page.getByTestId('cancelar')).toBeFocused();
      await page.keyboard.press('Escape');
      await fechado(page);
      expect(await foco(page)).toBe('remover-bia');
      await acionar(page, 'transferir-bia');
      await acionar(page, 'confirmar');
      await expect.poll(() => m.viagemPorId('praia')!.criadorId).toBe('bia');
      await fechado(page);

      await barra(page);
      await acionar(page, 'aba-reservas');
      await expect(page.getByTestId('nova-reserva')).toBeVisible();
    });

    test(`C12: ${largura} px: criar, editar, excluir e sair de viagem, só com o teclado`, async ({ page }) => {
      const m = await montar(page);
      await page.goto('/admin');
      await expect(page.getByTestId('abrir-conta')).toBeVisible();
      await barra(page);
      await acionar(page, 'nova-viagem');
      await ate(page, 'campo-nome-viagem');
      await page.keyboard.type('Lago');
      await page.getByTestId('campo-inicio').fill('2027-03-01');
      await page.getByTestId('campo-fim').fill('2027-03-02');
      await acionar(page, 'salvar-viagem');
      await titulo(page, 'Lago');

      await acionar(page, 'opcoes-viagem');
      await acionar(page, 'editar-viagem');
      await ate(page, 'campo-nome-viagem');
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.type('Lago Azul');
      await acionar(page, 'salvar-viagem');
      await titulo(page, 'Lago Azul');
      await fechado(page);
      await acionar(page, 'opcoes-viagem');
      await acionar(page, 'excluir-viagem');
      await acionar(page, 'confirmar');
      await expect.poll(() => m.viagens.some((v) => v.nome === 'Lago Azul')).toBe(false);
      await fechado(page);

      await barra(page);
      await acionar(page, 'viagem-campo');
      await titulo(page, 'Campo');
      await acionar(page, 'opcoes-viagem');
      await acionar(page, 'sair-viagem');
      await acionar(page, 'confirmar');
      await expect.poll(() => m.viagemPorId('campo')!.ativos).toEqual(['bia']);
      await fechado(page);
    });

    test(`C12: ${largura} px: conta, código de recuperação e Sair, só com o teclado`, async ({ page }) => {
      const m = await montar(page);
      await page.goto('/admin/viagens/praia');
      await titulo(page, 'Praia');
      await acionar(page, 'abrir-conta');
      await acionar(page, 'editar-meu-nome');
      await ate(page, 'campo-meu-nome');
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.type('Aninha');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('status')).toHaveText('Conectado como Aninha');
      await acionar(page, 'gerar-codigo');
      await expect(page.getByTestId('codigo')).toHaveText(CODIGO);
      await acionar(page, 'codigo-guardado');
      await fechado(page);
      expect(await foco(page), 'o foco volta ao avatar').toBe('abrir-conta');
      await page.keyboard.press('Enter');
      await acionar(page, 'sair');
      await expect(page.getByTestId('status')).toHaveText('Sem sessão');
      expect(m.eu).toBeNull();
      await ate(page, 'entrar');
    });
  });
