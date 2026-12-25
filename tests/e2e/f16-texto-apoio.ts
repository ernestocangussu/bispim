import type { Page } from '@playwright/test';
import { linkDoLugar, simularF03, type MundoF03 } from './f03-tela-apoio';
import { recuperacaoSimulada } from './f16-apoio';
import { abrirBarra, editarReserva, escolherViagem, esperarLeitura } from './f16-navegar';
import { expect } from './helpers';

// F16, PR 3b: a cena e as peças dos testes do texto não salvo de uma reserva no /admin. API simulada; tudo inventado.

export const RESERVAS = '/admin/viagens/v1/reservas';
export const SAIR = /^POST \/api\/auth\/sign-out$/;
export const LINK = linkDoLugar('Hotel Exemplo', 12.3456, -45.6789);
export const TEXTO = 'Texto que não pode sumir';

/**
 * Viagens Praia (v1, da Ana, com a Bia) e Serra (v2, da Ana). Na Praia, da Ana: `voo`, `carro` (traslado, para as duas) e
 * `hotel`. Quem está conectada é a Ana.
 */
export async function simularTexto(page: Page, mais?: (m: MundoF03) => void): Promise<MundoF03> {
  const m = await simularF03(page, (m) => {
    const ana = m.pessoa('Ana', 'ana');
    const bia = m.pessoa('Bia', 'bia');
    const v = m.viagem({ id: 'v1', nome: 'Praia', criador: ana, outros: [bia] });
    m.viagem({ id: 'v2', nome: 'Serra', criador: ana });
    const em = (local: string) => ({ local, fuso: 'Europe/London' });
    m.reserva(v, ana, {
      id: 'voo',
      titulo: 'Voo',
      inicio: em('2027-01-12T10:00'),
      empresa: 'Aérea Exemplo',
      numero: 'EX 100',
    });
    m.reserva(v, ana, {
      id: 'carro',
      tipo: 'traslado',
      titulo: 'Carro',
      inicio: em('2027-01-13T10:00'),
      fim: em('2027-01-13T11:00'),
      empresa: 'Carros Exemplo',
      telefone: '+44 20 0000 0000',
      pessoas: ['ana', 'bia'],
    });
    m.reserva(v, ana, {
      id: 'hotel',
      tipo: 'hospedagem',
      titulo: 'Hotel',
      inicio: em('2027-01-14T15:00'),
      mapsLink: LINK,
      // O app preenche o local vazio com o nome do link: sem isto, devolver o link não devolveria o formulário ao inicial.
      origem: 'Hotel Exemplo',
    });
    m.entrarComo(ana);
    mais?.(m);
  });
  await recuperacaoSimulada(page, true);
  return m;
}

export const campo = (page: Page, nome: string) => page.getByTestId(`campo-${nome}`);
export const formulario = (page: Page) => page.getByTestId('form-reserva');
export const pergunta = (page: Page) =>
  page.locator('dialog[open]').filter({ hasText: 'Descartar o que você digitou?' });
export const naViagem = (page: Page, nome: string) => expect(page.getByTestId('titulo-viagem')).toHaveText(nome);
export const noCaminho = (page: Page, caminho: string) =>
  expect.poll(() => new URL(page.url()).pathname, { message: 'endereço' }).toBe(caminho);

/** Entra na Praia pela lista, dentro do app, e vai a Reservas: a lista fica duas entradas atrás, com a Visão geral no meio. */
export async function entrarPelaLista(page: Page): Promise<void> {
  await page.goto('/admin');
  await escolherViagem(page, 'v1');
  await naViagem(page, 'Praia');
  await abrirBarra(page);
  await page.getByTestId('aba-reservas').click();
  await noCaminho(page, RESERVAS);
}

/** Abre o formulário (de uma reserva nova ou da que tem o id) e digita nas notas, que ficam com o foco. */
export async function digitarEm(page: Page, qual: string): Promise<void> {
  // Com o detalhe já aberto numa tela estreita, ele fica no lugar da lista e de Nova reserva.
  await expect(
    page.getByTestId('nova-reserva').or(page.getByTestId('fechar-detalhe')).filter({ visible: true }).first(),
  ).toBeVisible();
  await esperarLeitura(page);
  if (qual === 'nova') await page.getByTestId('nova-reserva').click();
  else await editarReserva(page, qual);
  await expect(formulario(page)).toBeVisible();
  await campo(page, 'detalhes').click();
  await page.keyboard.type(TEXTO);
  await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
}

/** A pergunta está na tela, uma só, com o nome do que está aberto, os dois botões e o foco em "Continuar editando". */
export async function perguntou(page: Page, onde: string): Promise<void> {
  await expect(pergunta(page)).toBeVisible();
  await expect(pergunta(page)).toHaveCount(1);
  await expect(pergunta(page)).toContainText(`Você ainda não salvou o que está ${onde}.`);
  await expect(page.getByTestId('confirmar')).toHaveText('Descartar');
  await expect(page.getByTestId('cancelar')).toHaveText('Continuar editando');
  await expect(page.getByTestId('cancelar')).toBeFocused();
}
/** Nenhuma pergunta, nem depois de um tempo para ela aparecer. */
export async function semPergunta(page: Page): Promise<void> {
  await page.waitForTimeout(300);
  await expect(pergunta(page)).toHaveCount(0);
}
/** "Continuar editando": fecha tudo por cima e devolve o texto e o foco. */
export async function continuar(page: Page): Promise<void> {
  await page.getByTestId('cancelar').click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
  await expect(campo(page, 'detalhes')).toBeFocused();
}

/** Recusa todo aviso do navegador ao sair da página ("beforeunload") e conta quantos apareceram. */
export function recusarAvisos(page: Page): { vistos: number } {
  const avisos = { vistos: 0 };
  page.on('dialog', (d) => {
    if (d.type() === 'beforeunload') avisos.vistos++;
    void d.dismiss();
  });
  return avisos;
}
