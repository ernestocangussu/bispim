import type { Page } from '@playwright/test';
import { abrirIphone, J, type MundoF10 } from './f10-apoio';
import type { ViagemSim } from './f14-tela-apoio';

// F16, PR 4a: a cena da Visão geral do computador, com a API simulada. Tudo inventado.

export const GERAL = '/admin/viagens/v1';
export const RESERVAS = `${GERAL}/reservas`;
const SP = 'America/Sao_Paulo';

/** Cria reservas da Ana na viagem, com a hora de São Paulo (ou `fuso`). */
export const reservar =
  (m: MundoF10, v: ViagemSim) =>
  (
    id: string,
    tipo: string,
    titulo: string,
    inicio: string,
    fim?: string,
    { fuso = SP, ...mais }: { fuso?: string; pessoas?: string[] } = {},
  ) =>
    m.reserva(v, m.pessoas.get('ana')!, {
      id,
      tipo,
      titulo,
      inicio: { local: inicio, fuso },
      ...(fim ? { fim: { local: fim, fuso } } : {}),
      ...mais,
    });

/**
 * Por cima da viagem de `abrirIphone` (de 12 a 21/06/2027, da Ana, com a Bia; "hoje" é ter, 15/06, 12:00 em São Paulo):
 * - 12 a 18/06: `hotel`; ficam sem hospedagem as noites de 18, 19 e 20;
 * - 15/06: `feira`, de dia todo, e o `museu` das 14:15; um lugar;
 * - 16/06: `cha`, só da Bia, às 10:00 de Londres, e o `jantar`;
 * - 17/06: `voo`, `trem`, `almoco` e `show`; dois lugares;
 * - 23/06, fora da viagem: `volta` e um lugar.
 */
export function cenaGeral(m: MundoF10, v: ViagemSim) {
  const r = reservar(m, v);
  r('hotel', 'hospedagem', 'Hotel Exemplo', `${J(12)}T15:00`, `${J(18)}T11:00`);
  r('feira', 'evento', 'Feira', J(15));
  r('cha', 'restaurante', 'Chá', `${J(16)}T10:00`, undefined, { fuso: 'Europe/London', pessoas: ['bia'] });
  r('voo', 'voo', 'Voo', `${J(17)}T09:00`);
  r('trem', 'trem', 'Trem', `${J(17)}T10:00`);
  r('almoco', 'restaurante', 'Almoço', `${J(17)}T12:00`);
  r('show', 'evento', 'Show', `${J(17)}T20:00`);
  r('volta', 'traslado', 'Traslado de volta', `${J(23)}T09:00`);
}

/** Abre a Visão geral (ou `caminho`) da cena, no instante `agora`. */
export function abrirGeral(
  page: Page,
  o: {
    eu?: 'ana' | 'bia';
    caminho?: string;
    nome?: string;
    agora?: Date;
    mais?: (m: MundoF10, v: ViagemSim) => void;
  } = {},
) {
  return abrirIphone(page, {
    caminho: o.caminho ?? GERAL,
    ...(o.eu ? { eu: o.eu } : {}),
    ...(o.nome ? { nome: o.nome } : {}),
    mais: (m, v) => {
      cenaGeral(m, v);
      o.mais?.(m, v);
    },
    antes: async () => {
      if (o.agora) await page.clock.setSystemTime(o.agora);
    },
  });
}

export const geral = (page: Page) => page.getByTestId('secao-geral');
export const diaGeral = (page: Page, dia: string) => page.getByTestId(`dia-geral-${dia}`);
/** As datas dos elementos `{prefixo}-AAAA-MM-DD`, na ordem da tela. */
export const datasDe = (page: Page, prefixo: 'dia-geral' | 'noite-aberta') =>
  geral(page)
    .locator(`[data-testid^="${prefixo}-2"]`)
    .evaluateAll((es, n) => es.map((e) => (e as HTMLElement).dataset.testid!.slice(n)), prefixo.length + 1);
/** Os ids das próximas reservas, na ordem da tela. */
export const proximas = (page: Page) =>
  geral(page)
    .locator('[data-testid^="proxima-"]')
    .evaluateAll((es) => es.map((e) => (e as HTMLElement).dataset.testid!.slice('proxima-'.length)));
