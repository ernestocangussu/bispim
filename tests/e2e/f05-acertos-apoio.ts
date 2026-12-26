import type { Page } from '@playwright/test';
import { abrirGastos, type Gastos } from './f05-apoio';
import { painel, type Pessoa, type ViagemSim } from './f14-tela-apoio';
import type { MundoF10 } from './f10-apoio';
import { esperarParada } from './f16-navegar';
import { expect } from './helpers';

// F05, PR 2, telas: passos para chegar ao saldo, ao pagamento e às confirmações. Pessoas e valores inventados.

export const par = (page: Page, id: string) => page.getByTestId(`par-${id}`);
export const acerto = (page: Page, id: string) => page.getByTestId(`acerto-${id}`);
export const meuSaldo = (page: Page) => page.getByTestId('meu-saldo');
export const folhaAcerto = (page: Page) => page.getByTestId('dialogo-acerto');
export const semCamada = (page: Page) => expect(page.locator('dialog[open]')).toHaveCount(0);

/** Abre Gastos com a Bia devendo £5,00 à Ana (gasto `g1`), mais o que `mais` puser. */
export const abrirDevendo = (
  page: Page,
  o: {
    eu?: 'ana' | 'bia';
    caminho?: string;
    mais?: (g: Gastos, v: ViagemSim, m: MundoF10, ana: Pessoa) => void;
  } = {},
) =>
  abrirGastos(page, {
    ...o,
    mais: (g, v, m, ana) => {
      g.por(v, { id: 'g1', pessoas: ['ana', 'bia'] });
      o.mais?.(g, v, m, ana);
    },
  });

/** Do alto de Gastos até a folha "Marcar como pago" do par. */
export async function abrirMarcar(page: Page, id: string) {
  await par(page, id).click();
  await expect(page.getByTestId('detalhe-par')).toBeVisible();
  await esperarParada(page);
  await page.getByTestId(`marcar-pago-${id}`).click();
  await expect(folhaAcerto(page)).toBeVisible();
  await esperarParada(page);
}
/** Da folha até a pergunta. */
export async function perguntar(page: Page, valor?: string) {
  if (valor !== undefined) await page.getByTestId('acerto-valor').fill(valor);
  await page.getByTestId('salvar-acerto').click();
  await expect(painel(page)).toBeVisible();
  await esperarParada(page);
}
/** Do acerto na lista até a pergunta de desfazer. */
export async function abrirDesfazer(page: Page, id: string) {
  await acerto(page, id).click();
  await expect(page.getByTestId('detalhe-acerto')).toBeVisible();
  await esperarParada(page);
  await page.getByTestId('desfazer-acerto').click();
  await expect(painel(page)).toBeVisible();
  await esperarParada(page);
}
