import type { Page } from '@playwright/test';
import { abrirIphone, abrirLugares, barra, D, GRAVAR_ORDEM, J, type MundoF10 } from './f10-apoio';
import type { Estado } from './f14-estados';
import type { ViagemSim } from './f14-tela-apoio';
import { esperarLeitura } from './f16-navegar';
import { expect } from './helpers';

// F12, PRs 1 e 2: o Roteiro no computador e no iPhone, com a API simulada (as rotas da ordem estão em MundoF10). Tudo
// inventado.

/** O endereço da viagem, sem seção: abre na Visão geral (F16, PR 4a, E1). O Roteiro fica em `ROTEIRO`. */
export const SEM_SECAO = '/admin/viagens/v1';
export const ROTEIRO = `${SEM_SECAO}/roteiro`;
const LONDRES = 'Europe/London';

/**
 * A viagem v1 de `abrirLugares` (da Ana, de 7 a 10/02/2027, com a Bia), com:
 * - 7/02: só a hospedagem `hotel`, até o dia 10;
 * - 8/02: reservas `museu` (10:00) e `jantar` (20:00); lugares `cafe` (também em 9/02) e `praca`;
 * - 9/02: reserva `trem` (09:00) e o lugar `cafe`;
 * - 12/02, fora da viagem: só o lugar `mirante`.
 */
export function cenaF12(m: MundoF10, v: ViagemSim) {
  const ana = m.pessoas.get('ana')!;
  const reserva = (id: string, titulo: string, local: string) =>
    m.reserva(v, ana, { id, tipo: 'outro', titulo, inicio: { local, fuso: LONDRES } });
  m.reserva(v, ana, {
    id: 'hotel',
    tipo: 'hospedagem',
    titulo: 'Hotel Exemplo',
    inicio: { local: `${D(7)}T15:00`, fuso: LONDRES },
    fim: { local: `${D(10)}T11:00`, fuso: LONDRES },
    mapsLink: barra('0x0:0x0', 'Hotel'),
  });
  reserva('jantar', 'Jantar', `${D(8)}T20:00`);
  reserva('museu', 'Museu', `${D(8)}T10:00`);
  reserva('trem', 'Trem', `${D(9)}T09:00`);
  m.lugar(v, ana, { id: 'praca', nome: 'Praça Velha', mapsLink: barra('0xc1:0x1', 'Praça'), dias: [D(8)] });
  m.lugar(v, ana, { id: 'mirante', nome: 'Mirante', mapsLink: barra('0xc2:0x1', 'Mirante'), dias: [D(12)] });
}

export async function abrirRoteiro(
  page: Page,
  o: { eu?: 'ana' | 'bia'; caminho?: string; mais?: (m: MundoF10, v: ViagemSim) => void } = {},
) {
  const r = await abrirLugares(page, {
    ...o,
    caminho: o.caminho ?? ROTEIRO,
    mais: (m, v) => {
      cenaF12(m, v);
      o.mais?.(m, v);
    },
  });
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
  await esperarLeitura(page);
  return r;
}

export const roteiro = (page: Page) => page.getByTestId('roteiro');
export const doDia = (page: Page, dia: string) => roteiro(page).getByTestId(`dia-${dia}`);
export const noRoteiro = (page: Page, id: string, dia: string) =>
  doDia(page, dia).locator(`[data-testid="reserva-${id}"], [data-testid="lugar-${id}-${dia}"]`);
export const alca = (page: Page, id: string, dia: string) => page.getByTestId(`mover-${id}-${dia}`);
export const subir = (page: Page, id: string, dia: string) => page.getByTestId(`subir-${id}-${dia}`);
export const descer = (page: Page, id: string, dia: string) => page.getByTestId(`descer-${id}-${dia}`);

/** Espera os itens do dia, reservas e lugares, ficarem nesta ordem ("museu cafe jantar"). */
export const naOrdem = (page: Page, dia: string, ids: string) =>
  expect
    .poll(
      () =>
        doDia(page, dia)
          .locator('[data-testid^="reserva-"], [data-testid^="lugar-"]')
          .evaluateAll((es) =>
            es
              .map((e) => (e as HTMLElement).dataset.testid!)
              .map((id) => id.replace(/^(reserva|lugar)-/, '').replace(/-\d{4}-\d{2}-\d{2}$/, ''))
              .join(' '),
          ),
      { message: `ordem de ${dia}` },
    )
    .toBe(ids);

/**
 * Para o teste que prende uma leitura e, por isso, não espera `abrindo` acabar: espera só a primeira navegação confirmar.
 * Ler a página antes disso falha com "Execution context was destroyed". Se `abrindo` falhar antes, o erro dele sai aqui.
 */
export async function esperarNavegar(page: Page, abrindo: Promise<unknown>): Promise<void> {
  await Promise.race([abrindo, page.waitForURL(/^http/, { waitUntil: 'commit' })]);
}

/** Arrasta o lugar pela alça até o meio de outro item do mesmo dia. A página não pode rolar no meio do gesto. */
export async function arrastar(page: Page, id: string, dia: string, ate: string): Promise<void> {
  await noRoteiro(page, ate, dia).scrollIntoViewIfNeeded();
  await alca(page, id, dia).scrollIntoViewIfNeeded();
  await alca(page, id, dia).dragTo(noRoteiro(page, ate, dia));
}

const LONGO =
  'Restaurante e Mirante do Farol Velho da Praia Grande de São João, Sala dos Navegantes & Jardim, com vista';
const nomesLongos = (m: MundoF10, v: ViagemSim) => {
  const ana = m.pessoas.get('ana')!;
  m.porId('museu')!.titulo = 'T'.repeat(80);
  m.lugar(v, ana, {
    id: 'longo',
    nome: LONGO,
    mapsLink: barra('0xc3:0x1'),
    dias: [D(7), D(8), D(9)],
    tipoLugar: 'cafe',
  });
  m.lugar(v, ana, { id: 'largo', nome: 'W'.repeat(120), mapsLink: barra('0xc4:0x1'), dias: [D(8)] });
};

/** O Roteiro do computador medido em contraste, toque, largura e letra grande (f16-visual.spec.ts e f12-largura.spec.ts). */
export const ESTADOS_F12: Estado[] = [
  {
    nome: '/admin, Roteiro com reservas, lugares e nomes longos',
    async abrir(page) {
      await abrirRoteiro(page, { mais: nomesLongos });
      await expect(alca(page, 'largo', D(8))).toBeVisible();
    },
  },
  {
    nome: '/admin, Roteiro depois de uma falha ao gravar',
    async abrir(page) {
      await abrirRoteiro(page, { mais: (m) => m.regra(GRAVAR_ORDEM, { status: 500, json: { erro: 'interno' } }) });
      await subir(page, 'cafe', D(8)).click();
      await expect(page.getByTestId('erro')).toBeVisible();
    },
  },
];

// ---------- iPhone (PR 2) ----------

/**
 * A viagem de `abrirIphone` ("hoje" é 15/06/2027, 12:00), com, em 15/06, as reservas `museu` (14:15) e `teatro` (20:00) e os
 * lugares `cafe` e `praca`; em 17/06, só os lugares `cafe`, `bar` e `praca`; e a hospedagem `hotel`, de 12 a 18/06.
 */
export function abrirRoteiroNoIphone(
  page: Page,
  o: { eu?: 'ana' | 'bia'; mais?: (m: MundoF10, v: ViagemSim) => void } = {},
) {
  return abrirIphone(page, {
    ...o,
    mais: (m, v) => {
      const ana = m.pessoas.get('ana')!;
      const em = (local: string) => ({ local, fuso: 'America/Sao_Paulo' });
      m.reserva(v, ana, {
        id: 'hotel',
        tipo: 'hospedagem',
        titulo: 'Hotel Exemplo',
        inicio: em(`${J(12)}T15:00`),
        fim: em(`${J(18)}T11:00`),
        mapsLink: barra('0x0:0x0', 'Hotel'),
      });
      m.reserva(v, ana, {
        id: 'teatro',
        tipo: 'evento',
        titulo: 'Teatro',
        inicio: em(`${J(15)}T20:00`),
        mapsLink: barra('0x0:0x0', 'Teatro', 5.5, 6.5),
      });
      m.lugar(v, ana, {
        id: 'praca',
        nome: 'Praça Velha',
        mapsLink: barra('0xc1:0x1', 'Praça', 7.5, 8.5),
        dias: [J(15), J(17)],
      });
      o.mais?.(m, v);
    },
  });
}

/** Lugares e reservas alternados em 15/06, com nomes no limite; a ordem esperada na tela. */
export const ALTERNADA = 'longo museu cafe teatro largo praca';
export const NOMES_ALTERNADOS = [LONGO, 'T'.repeat(80), 'Café & Pão', 'Teatro', 'W'.repeat(120), 'Praça Velha'];
export async function abrirAlternadoNoIphone(page: Page) {
  const r = await abrirRoteiroNoIphone(page, {
    mais: (m, v) => {
      const ana = m.pessoas.get('ana')!;
      m.porId('museu')!.titulo = 'T'.repeat(80);
      const dias = [J(15)];
      m.lugar(v, ana, { id: 'longo', nome: LONGO, mapsLink: barra('0xc3:0x1'), dias, tipoLugar: 'cafe' });
      m.lugar(v, ana, { id: 'largo', nome: 'W'.repeat(120), mapsLink: barra('0xc4:0x1'), dias });
      m.ordens.v1 = { [J(15)]: { itens: ALTERNADA.split(' '), rev: 1 } };
    },
  });
  await naOrdem(page, J(15), ALTERNADA);
  return r;
}

/** O Roteiro do iPhone com a ordem gravada, medido em f16-visual.spec.ts. */
export const ESTADOS_F12_IPHONE: Estado[] = [
  {
    nome: 'iPhone, Roteiro com lugares entre as reservas e nomes longos',
    abrir: async (page) => void (await abrirAlternadoNoIphone(page)),
  },
];
