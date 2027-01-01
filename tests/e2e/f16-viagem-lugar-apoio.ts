import type { Page } from '@playwright/test';
import { barra, campoLink, campoNome, D, ENDERECO, salvarLugar, simularF10, type MundoF10 } from './f10-apoio';
import { recuperacaoSimulada } from './f16-apoio';
import { abrirBarra, abrirEdicao, abrirNovaViagem, escolherViagem, esperarLeitura } from './f16-navegar';
import { naViagem, noCaminho, TEXTO } from './f16-texto-apoio';
import { expect } from './helpers';

// F16, PR 3c: a cena e os três formulários (viagem nova, dados da viagem e lugar novo) dos testes do texto não salvo no
// /admin. As peças da pergunta são as de f16-texto-apoio.ts. API simulada; tudo inventado.

export const CRIAR_VIAGEM = /^POST \/api\/viagens$/;
export const EDITAR_VIAGEM = /^PATCH \/api\/viagens\/[^/]+$/;
export const EXCLUIR_VIAGEM = /^DELETE \/api\/viagens\/[^/]+$/;
export const SAIR_DA_VIAGEM = /^DELETE \/api\/viagens\/[^/]+\/membros\/[^/]+$/;
export const GERAL = '/admin/viagens/v1';
export const LINK_LUGAR = barra('0xf1:0x1', 'Mirante');

/**
 * Praia (v1, de 7 a 10/02/2027, da Ana com a Bia), com a reserva `voo` e o lugar `farol`; Serra (v2, só da Ana). Conectada:
 * a Ana. `longa`: a Praia vai até 30/06 e o dia do lugar é um campo de data. `papel`: se a Ana pode excluir a Praia
 * (`sozinha`) ou sair dela (`membro`).
 */
export async function simularViagemLugar(
  page: Page,
  o: { longa?: boolean; papel?: 'sozinha' | 'membro' } = {},
): Promise<MundoF10> {
  const m = await simularF10(page, (m) => {
    const ana = m.pessoa('Ana', 'ana');
    const bia = m.pessoa('Bia', 'bia');
    const v = m.viagem({
      id: 'v1',
      nome: 'Praia',
      criador: ana,
      outros: o.papel === 'sozinha' ? [] : [bia],
      dataInicio: D(7),
      dataFim: o.longa ? '2027-06-30' : D(10),
    });
    if (o.papel === 'membro') v.criadorId = bia.id;
    m.viagem({ id: 'v2', nome: 'Serra', criador: ana, dataInicio: D(20), dataFim: D(22) });
    m.reserva(v, ana, { id: 'voo', titulo: 'Voo', inicio: { local: `${D(8)}T10:00`, fuso: 'Europe/London' } });
    m.lugar(v, ana, { id: 'farol', nome: 'Farol Velho', mapsLink: barra('0xa1:0x1', 'Farol Velho') });
    m.entrarComo(ana);
  });
  await recuperacaoSimulada(page, true);
  return m;
}

export type Qual = 'nova' | 'dados' | 'lugar';
export interface Formulario {
  nome: string;
  /** Como a pergunta o chama. */
  onde: string;
  /** O endereço da tela em que ele abre. */
  caminho: string;
  /** O campo que recebe o texto. */
  campo: string;
  /** Chega à tela pela lista, dentro do app. */
  entrar(page: Page): Promise<void>;
  /** Com a tela aberta, abre o formulário intacto. */
  abrir(page: Page): Promise<void>;
  salvar: string;
  pedido: RegExp;
}
async function entrarNaPraia(page: Page) {
  await page.goto('/admin');
  await escolherViagem(page, 'v1');
  await naViagem(page, 'Praia');
  await esperarLeitura(page);
}
export const FORMULARIOS: Record<Qual, Formulario> = {
  nova: {
    nome: 'viagem nova',
    onde: 'na viagem nova',
    caminho: '/admin/nova',
    campo: 'campo-nome-viagem',
    async entrar(page) {
      await page.goto('/admin');
      await abrirNovaViagem(page);
      await noCaminho(page, '/admin/nova');
    },
    abrir: (page) => expect(page.getByTestId('campo-nome-viagem')).toBeVisible(),
    salvar: 'salvar-viagem',
    pedido: CRIAR_VIAGEM,
  },
  dados: {
    nome: 'dados da viagem',
    onde: 'nos dados da viagem',
    caminho: GERAL,
    campo: 'campo-nome-viagem',
    entrar: entrarNaPraia,
    abrir: abrirEdicao,
    salvar: 'salvar-viagem',
    pedido: EDITAR_VIAGEM,
  },
  lugar: {
    nome: 'lugar novo',
    onde: 'no lugar',
    caminho: ENDERECO,
    campo: 'lugar-nome',
    async entrar(page) {
      await entrarNaPraia(page);
      await abrirBarra(page);
      await page.getByTestId('aba-lugares').click();
      await noCaminho(page, ENDERECO);
      await expect(page.locator('dialog[open]')).toHaveCount(0);
    },
    async abrir(page) {
      await page.getByTestId('novo-lugar').first().click();
      await expect(campoLink(page)).toBeVisible();
    },
    salvar: 'salvar-lugar',
    pedido: /^POST \/api\/viagens\/[^/]+\/lugares$/,
  },
};
export const QUAIS = Object.keys(FORMULARIOS) as Qual[];

/** Abre o formulário e digita no campo de nome, que fica com o foco. */
export async function digitarNo(page: Page, qual: Qual): Promise<void> {
  const f = FORMULARIOS[qual];
  await esperarLeitura(page);
  await f.abrir(page);
  await page.getByTestId(f.campo).fill(TEXTO);
  await expect(page.getByTestId(f.campo)).toBeFocused();
}
/** O mínimo para poder salvar, além do nome. */
export async function completarPara(page: Page, qual: Qual): Promise<void> {
  if (qual === 'lugar') {
    await campoLink(page).fill(LINK_LUGAR);
    await campoNome(page).fill(TEXTO);
  } else if (qual === 'nova') {
    await page.getByTestId('campo-inicio').fill(D(12));
    await page.getByTestId('campo-fim').fill(D(14));
  }
}
export const salvarO = (page: Page, qual: Qual) =>
  (qual === 'lugar' ? salvarLugar(page) : page.getByTestId('salvar-viagem')).click();
export const comTexto = (page: Page, qual: Qual) =>
  expect(page.getByTestId(FORMULARIOS[qual].campo)).toHaveValue(TEXTO);
/** "Continuar editando": a pergunta sai, o formulário fica com o texto e o foco volta ao campo. */
export async function continuarNo(page: Page, qual: Qual): Promise<void> {
  await page.getByTestId('cancelar').click();
  // A folha dos dados da viagem também é um diálogo, e continua aberta.
  await expect(page.locator('dialog[open]')).toHaveCount(qual === 'dados' ? 1 : 0);
  await comTexto(page, qual);
  await expect(page.getByTestId(FORMULARIOS[qual].campo)).toBeFocused();
}
