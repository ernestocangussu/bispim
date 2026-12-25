import type { Page } from '@playwright/test';
import { abrirIphone, abrirLugares, barra, D, IPHONE_LUGARES, J, type LugarSim, type MundoF10 } from './f10-apoio';
import { abrirRoteiro } from './f12-apoio';
import { esperarLeitura } from './f16-navegar';

// F10, PR 4: as quatro telas em que o horário do lugar aparece. Lugares e horários inventados.

/** Fecha às terças. */
export const TERCA_FECHADA = 'We-Mo 09:30-18:30; Dec 25 off; PH off';

export interface Tela {
  nome: string;
  computador: boolean;
  /** Dois dias da viagem e um fora dela: uma terça, um dia em que o museu abre e outro, fora da viagem. */
  terca: string;
  aberto: string;
  fora: string;
  abrir(page: Page, mais: (m: MundoF10, lugar: Novo) => void): Promise<MundoF10>;
}
/** Põe um lugar da Ana na viagem, com este horário e estes dias. */
export type Novo = (id: string, horario: string | null, dias: string[], extra?: Partial<LugarSim>) => void;

const novo =
  (m: MundoF10): Novo =>
  (id, horario, dias, extra) => {
    const l = m.lugar(m.viagemPorId('v1')!, m.pessoas.get('ana')!, {
      id,
      nome: `Lugar ${id}`,
      mapsLink: barra(`0x${(m.lugares.length + 0x700).toString(16)}:0x7`),
      dias,
    });
    Object.assign(l, { horario, ...extra });
  };
/** Só os lugares do teste. */
const preparar = (mais: (m: MundoF10, lugar: Novo) => void) => (m: MundoF10) => {
  m.lugares = [];
  mais(m, novo(m));
};

// 9/02/2027 e 15/06/2027 são terças; 8/02 é segunda; 17/06, quinta; 12/02, sexta; 23/06, quarta.
const NO_COMPUTADOR = { computador: true, terca: D(9), aberto: D(8), fora: D(12) };
const NO_IPHONE = { computador: false, terca: J(15), aberto: J(17), fora: J(23) };
export const TELAS: Tela[] = [
  {
    nome: 'iPhone, Roteiro',
    ...NO_IPHONE,
    abrir: async (page, mais) => (await abrirIphone(page, { mais: preparar(mais) })).m,
  },
  {
    nome: 'iPhone, Lugares',
    ...NO_IPHONE,
    abrir: async (page, mais) => (await abrirIphone(page, { caminho: IPHONE_LUGARES, mais: preparar(mais) })).m,
  },
  {
    nome: 'computador, Roteiro',
    ...NO_COMPUTADOR,
    abrir: async (page, mais) => (await abrirRoteiro(page, { mais: preparar(mais) })).m,
  },
  {
    nome: 'computador, Lugares',
    ...NO_COMPUTADOR,
    async abrir(page, mais) {
      const { m } = await abrirLugares(page, { vazia: true, mais: preparar(mais) });
      await esperarLeitura(page);
      return m;
    },
  },
];
