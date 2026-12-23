// Regra do arrasto da folha, sem tela: onde ela fica e se fecha ao soltar. Quem lê o toque é folha.ts.

/** Quanto a folha cede, no máximo, para cima e com uma ação em curso. */
const CEDE_ACIMA = 16;
const CEDE_TRAVADA = 48;

/** Parte da altura que, arrastada, fecha a folha. */
const PARTE_QUE_FECHA = 0.4;
/** Deslize rápido: velocidade (px/ms) e distância mínimas. */
const VELOCIDADE_QUE_FECHA = 0.5;
const DESLIZE_MINIMO = 24;

/** Começa junto com o dedo e cede cada vez menos, sem chegar a `limite`. */
const resistir = (d: number, limite: number) => (d * limite) / (d + limite);

/** Onde a folha fica, em px (positivo = para baixo), para o dedo que andou `dy` desde que o arrasto começou. */
export function posicaoDaFolha(dy: number, travada: boolean): number {
  if (dy < 0) return -resistir(-dy, CEDE_ACIMA);
  return travada ? resistir(dy, CEDE_TRAVADA) : dy;
}

/** O inverso: quanto o dedo teria andado para a folha estar em `posicao`. Serve para pegá-la no meio da volta. */
export function dedoNaPosicao(posicao: number, travada: boolean): number {
  const desfazer = (p: number, limite: number) => (p * limite) / Math.max(limite - p, 1);
  if (posicao < 0) return -desfazer(-posicao, CEDE_ACIMA);
  return travada ? desfazer(posicao, CEDE_TRAVADA) : posicao;
}

/** Ao soltar: fecha? `velocidade` em px/ms, positiva para baixo. */
export function fechaAoSoltar(p: { dy: number; velocidade: number; altura: number; travada: boolean }): boolean {
  if (p.travada || p.velocidade < 0) return false;
  if (p.dy > p.altura * PARTE_QUE_FECHA) return true;
  return p.velocidade > VELOCIDADE_QUE_FECHA && p.dy >= DESLIZE_MINIMO;
}
