// Regras do visor de anexos do iPhone: só cálculo, sem React nem pdf.js.
import { tipoDoArquivo } from '../shared/reserva';

/** Como o iPhone abre um anexo, pela extensão do nome. */
export function modoDeAbrir(nome: string): 'imagem' | 'pdf' | 'nao_abre' {
  const tipo = tipoDoArquivo(nome);
  if (tipo === null || tipo === 'pkpass') return 'nao_abre';
  return tipo === 'pdf' ? 'pdf' : 'imagem';
}

// Tetos do canvas no iPhone: acima deles, o desenho sai em branco ou a página recarrega por falta de memória.
const LADO_MAX = 4096;
const PIXELS_MAX = 16_000_000;

/** Pixels do desenho de uma página de `larguraPt` × `alturaPt` numa tela com `larguraCss` de largura. */
export function tamanhoDoDesenho(
  larguraPt: number,
  alturaPt: number,
  larguraCss: number,
  densidade: number,
): { largura: number; altura: number } {
  if (![larguraPt, alturaPt, larguraCss].every((m) => Number.isFinite(m) && m > 0)) return { largura: 1, altura: 1 };
  const largura = larguraCss * Math.min(3, Math.max(2, densidade || 2));
  const altura = largura * (alturaPt / larguraPt);
  const reducao = Math.min(1, LADO_MAX / largura, LADO_MAX / altura, Math.sqrt(PIXELS_MAX / largura / altura));
  const inteiros = (arredondar: (n: number) => number) => ({
    largura: Math.min(LADO_MAX, Math.max(1, arredondar(largura * reducao) || 1)),
    altura: Math.min(LADO_MAX, Math.max(1, arredondar(altura * reducao) || 1)),
  });
  const perto = inteiros(Math.round);
  // O arredondamento para cima pode passar do teto por uma linha de pixels.
  return perto.largura * perto.altura <= PIXELS_MAX ? perto : inteiros(Math.floor);
}
