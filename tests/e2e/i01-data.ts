import type { Browser } from '@playwright/test';

// I01 (P189, C27, C28): o `Date` do navegador dos testes começa numa data fixa e anda no ritmo do relógio real. Assim a
// suíte não depende do dia em que roda. O servidor e o Node seguem com a hora real.
//   E2E_HOJE_DO_MAC=2027-01-21T09:00:00-03:00  simula o relógio do Mac naquele dia, por baixo da data fixa. Serve só
//     para provar que a data do Mac não importa (C27); com CI definida, é recusada (P198).
//   E2E_SEM_DATA_FIXA=1  desliga a data fixa. Serve só para o controle do C27 (com E2E_HOJE_DO_MAC, os testes da
//     medição têm de falhar); com CI definida, é recusada (P198).
// Se o teste instala o `page.clock` (antes ou depois de abrir a página), o relógio dele vale sozinho: o deslocamento
// some, inclusive o do E2E_HOJE_DO_MAC, porque o `page.clock` mede o tempo pelo relógio do Node, que é o real.

/** O "hoje" do navegador quando o contexto nasce: o dia em que a suíte inteira passa com o relógio real. */
export const DATA_FIXA = '2026-12-20T12:00:00-03:00';
export const DATA_FIXA_MS = Date.parse(DATA_FIXA);

const ISO_COM_FUSO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|([+-])(\d{2}):(\d{2}))$/;

/** Lê E2E_HOJE_DO_MAC: um instante ISO 8601 com fuso (Z ou ±hh:mm), em ms; vazia, null. Outro valor é erro. */
export function lerHojeDoMac(valor: string | undefined): number | null {
  if (!valor) return null;
  const erro = () =>
    new Error(
      'E2E_HOJE_DO_MAC só aceita um instante ISO 8601 com fuso, como 2027-01-21T09:00:00-03:00. Nenhum teste foi executado.',
    );
  const m = ISO_COM_FUSO.exec(valor);
  if (!m) throw erro();
  const [, ano, mes, dia, hora, minuto, segundo = '0', fracao = '0', z, sinal, fh, fm] = m;
  const ms = Date.parse(valor);
  if (Number.isNaN(ms) || Number(fh ?? 0) > 23 || Number(fm ?? 0) > 59) throw erro();
  // Date.parse aceita alguns dias que não existem (31/04); a data de volta, no mesmo fuso, tem de ser a mesma.
  const fuso = z === 'Z' ? 0 : (sinal === '-' ? -1 : 1) * (Number(fh) * 60 + Number(fm)) * 60_000;
  const local = new Date(ms + fuso);
  const partes = [
    local.getUTCFullYear(),
    local.getUTCMonth() + 1,
    local.getUTCDate(),
    local.getUTCHours(),
    local.getUTCMinutes(),
    local.getUTCSeconds(),
    local.getUTCMilliseconds(),
  ];
  const esperado = [ano, mes, dia, hora, minuto, segundo, fracao.padEnd(3, '0')].map(Number);
  if (partes.some((p, i) => p !== esperado[i])) throw erro();
  return ms;
}

/** Lê E2E_SEM_DATA_FIXA: vazia, falso; "1", verdadeiro. Outro valor é erro. */
export function lerSemDataFixa(valor: string | undefined): boolean {
  if (!valor) return false;
  if (valor !== '1') throw new Error('E2E_SEM_DATA_FIXA só aceita 1 (ou vazia). Nenhum teste foi executado.');
  return true;
}

/** Confere as duas variáveis. Chame ao carregar a configuração: um valor inválido para a suíte antes de qualquer teste. */
export function prepararData(env: Record<string, string | undefined>): void {
  lerHojeDoMac(env.E2E_HOJE_DO_MAC);
  lerSemDataFixa(env.E2E_SEM_DATA_FIXA);
  // P198: as duas servem só para provas no Mac; no CI, a suíte roda sempre com a data fixa e o relógio de verdade.
  const usadas = ['E2E_HOJE_DO_MAC', 'E2E_SEM_DATA_FIXA'].filter((nome) => env[nome]);
  if (env.CI && usadas.length)
    throw new Error(`${usadas.join(' e ')} não vale no CI (CI definida). Nenhum teste foi executado.`);
}

export interface Relogio {
  /** Hora real do Node agora, em ms. */
  agoraReal: number;
  /** E2E_HOJE_DO_MAC lida, ou null. */
  hojeDoMac: number | null;
  /** Hora real do Node no início da simulação do Mac (o relógio simulado anda a partir daí). */
  inicioReal: number;
  /** E2E_SEM_DATA_FIXA lida. */
  semDataFixa: boolean;
}

/**
 * Quanto somar ao `Date` real do navegador num contexto criado agora, ou null para não mexer no navegador.
 * O Mac simulado está `hojeDoMac - inicioReal` à frente do real. Com a data fixa, o salto é medido pelo relógio do Mac
 * (simulado, se houver) e cancela a simulação: o navegador vê DATA_FIXA + o tempo que passou desde a criação.
 */
export function deslocamento({ agoraReal, hojeDoMac, inicioReal, semDataFixa }: Relogio): number | null {
  const doMac = hojeDoMac === null ? 0 : hojeDoMac - inicioReal;
  if (semDataFixa) return hojeDoMac === null ? null : doMac;
  const agoraDoMac = agoraReal + doMac;
  const salto = DATA_FIXA_MS - agoraDoMac;
  return doMac + salto;
}

/**
 * Script de início de cada página: troca o `Date` por um que soma `desloc` à hora real. Funciona como função
 * (`Date()` devolve texto) e como construtor; `Date.now`, `Date.parse`, `Date.UTC`, `instanceof Date` e o prototype
 * continuam valendo. O deslocamento só vale enquanto `globalThis.Date` for este: quando o `page.clock` instala o dele,
 * este passa a devolver a hora real, que é o que o `page.clock` espera (ele compara com a hora do Node).
 * Roda no navegador: não pode usar nada de fora da função.
 */
export function relogioDoNavegador(desloc: number): void {
  const Real = Date;
  const agora = () => Real.now() + (globalThis.Date === Deslocado ? desloc : 0);
  const Deslocado = function Date(this: unknown, ...args: unknown[]) {
    if (!new.target) return new Real(agora()).toString();
    const d: Date = args.length === 0 ? new Real(agora()) : new (Real as new (...a: unknown[]) => Date)(...args);
    if (new.target !== Deslocado) Object.setPrototypeOf(d, (new.target as { prototype: object }).prototype);
    return d;
  } as unknown as DateConstructor;
  // Estáticos não enumeráveis, como no Date de verdade: o page.clock copia os enumeráveis por cima dos dele.
  for (const nome of Object.getOwnPropertyNames(Real)) {
    if (nome === 'prototype' || nome === 'name' || nome === 'length') continue;
    const d = Object.getOwnPropertyDescriptor(Real, nome)!;
    Object.defineProperty(Deslocado, nome, d);
  }
  Object.defineProperty(Deslocado, 'now', { value: agora, writable: true, configurable: true, enumerable: false });
  Object.defineProperty(Deslocado, 'length', { value: 7, configurable: true });
  Object.defineProperty(Deslocado, 'prototype', { value: Real.prototype, writable: false });
  Object.defineProperty(Real.prototype, 'constructor', {
    value: Deslocado,
    writable: true,
    configurable: true,
    enumerable: false,
  });
  Object.defineProperty(globalThis, 'Date', {
    value: Deslocado,
    writable: true,
    configurable: true,
    enumerable: false,
  });
}

/** Todo contexto novo do navegador nasce com o relógio deslocado. `desloc`: o de agora, ou null para não mexer. */
export function fixarDataDoNavegador(navegador: Browser, desloc: () => number | null): void {
  const original = navegador.newContext.bind(navegador);
  navegador.newContext = async (opcoes) => {
    const ctx = await original(opcoes);
    const d = desloc();
    if (d !== null) await ctx.addInitScript(relogioDoNavegador, d);
    return ctx;
  };
}
