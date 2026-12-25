import type { Page } from '@playwright/test';
import { abrirMenu, cartao } from './f10-apoio';
import { pergunta } from './f16-texto-apoio';
import { expect } from './helpers';

// F10, PR 6: peças dos testes da nota do lugar, com a API simulada de f10-apoio.ts. Notas inventadas.

export const NOTA = 'comprar o ingresso antes\nlevar casaco\nfecha às 18h';

export const campoNota = (page: Page) => page.getByTestId('lugar-nota');
/** O diálogo da nota, com o X e os botões; a pergunta de descarte por cima dele não conta. */
export const dialogoNota = (page: Page) => page.locator('dialog[open]').filter({ has: page.getByTestId('lugar-nota') });
export const salvarNota = (page: Page) => page.getByTestId('salvar-nota');
export const notaNoCartao = (page: Page, id: string, b: string) => page.getByTestId(`nota-lugar-${id}-${b}`);

export async function abrirNota(page: Page, id: string, b: string): Promise<void> {
  await abrirMenu(page, id, b);
  await page.getByTestId('editar-nota').click();
  await expect(campoNota(page)).toBeVisible();
  await expect(campoNota(page)).toBeFocused();
}
/** O texto que a pessoa vê, com as quebras de linha. */
export const textoVisto = (page: Page, id: string, b: string) =>
  cartao(page, id, b)
    .getByTestId(`nota-lugar-${id}-${b}`)
    .evaluate((e) => (e as HTMLElement).innerText.replace(/\n+$/, ''));

/** A pergunta de descarte está por cima, uma só; "Continuar editando" volta ao texto. */
export async function continuarEditando(page: Page, texto: string): Promise<void> {
  await expect(pergunta(page)).toHaveCount(1);
  await expect(pergunta(page)).toBeVisible();
  await pergunta(page).getByTestId('cancelar').click();
  await expect(pergunta(page)).toHaveCount(0);
  await expect(campoNota(page)).toBeVisible();
  await expect(campoNota(page)).toHaveValue(texto);
}

const PALAVRA = 'semespaco'.repeat(23).slice(0, 200);
/** 1.000 caracteres, com linhas, uma linha vazia e uma palavra de 200 sem espaço. */
export const NOTA_CHEIA =
  `Entrada pelo portão lateral.\n\n${PALAVRA}\n${'comprar o ingresso antes e levar casaco; '.repeat(30)}`
    .slice(0, 999)
    .concat('.');
