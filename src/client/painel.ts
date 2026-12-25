// Onde o painel da reserva fica no computador. As mesmas medidas estão em styles.css (`.painel`).

/** Em rem: a lista, o espaço e o painel. */
const LISTA = 27;
const ESPACO = 1.5;
const PAINEL = 26;

/** O painel cabe ao lado da lista? Senão, ele a cobre. `larguraUtilPx`: a do meio da tela, sem as margens. */
export function painelAoLado(larguraUtilPx: number, remPx: number): boolean {
  if (![larguraUtilPx, remPx].every((v) => Number.isFinite(v) && v >= 0)) return false;
  return larguraUtilPx >= (LISTA + ESPACO + PAINEL) * remPx;
}
