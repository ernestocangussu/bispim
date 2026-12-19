import { describe, expect, it } from 'vitest';

// F16, PR 2b: funções de src/client/visor.ts (seção "Funções" dos esclarecimentos do 2b).

// Caminho numa variável: o tsconfig dos testes de scripts não aceita o código da tela, e o TypeScript não o segue assim.
const CAMINHO = new URL('../../src/client/visor.ts', import.meta.url).href;
const { modoDeAbrir, tamanhoDoDesenho } = (await import(CAMINHO)) as {
  modoDeAbrir(nome: string): 'imagem' | 'pdf' | 'nao_abre';
  tamanhoDoDesenho(
    larguraPt: number,
    alturaPt: number,
    larguraCss: number,
    densidade: number,
  ): { largura: number; altura: number };
};

describe('modoDeAbrir', () => {
  it.each([
    ['bilhete.pdf', 'pdf'],
    ['BILHETE.PDF', 'pdf'],
    ['ida.volta.jpg.pdf', 'pdf'],
    ['Cartão de embarque (ida).pdf', 'pdf'],
    ['foto.jpg', 'imagem'],
    ['foto.jpeg', 'imagem'],
    ['foto.JPG', 'imagem'],
    ['foto.png', 'imagem'],
    ['foto.webp', 'imagem'],
    ['foto.heic', 'imagem'],
    ['IMG_0001.HEIC', 'imagem'],
    ['passe.pkpass', 'nao_abre'],
    ['passe.PKPASS', 'nao_abre'],
    ['bilhete.pdf.pkpass', 'nao_abre'],
    ['pagina.html', 'nao_abre'],
    ['desenho.svg', 'nao_abre'],
    ['planilha.xlsx', 'nao_abre'],
    ['sem-extensao', 'nao_abre'],
    ['pdf', 'nao_abre'],
    ['ponto.', 'nao_abre'],
    ['', 'nao_abre'],
    ['x.constructor', 'nao_abre'],
    ['x.__proto__', 'nao_abre'],
  ])('%s → %s', (nome, modo) => expect(modoDeAbrir(nome)).toBe(modo));
});

describe('tamanhoDoDesenho', () => {
  const LADO = 4096;
  const AREA = 16_000_000;

  it.each([
    ['A4 no iPhone 15 Pro', 595, 842, 393, 3, 1179, 1668],
    ['densidade 2', 600, 800, 400, 2, 800, 1067],
    ['densidade quebrada entre 2 e 3', 100, 100, 400, 2.5, 1000, 1000],
    ['densidade 1 sobe para 2', 100, 100, 400, 1, 800, 800],
    ['densidade 4 desce para 3', 100, 100, 400, 4, 1200, 1200],
    ['deitada', 842, 595, 393, 3, 1179, 833],
  ])('%s', (_, lp, ap, css, d, largura, altura) => {
    const r = tamanhoDoDesenho(lp, ap, css, d);
    expect(r.largura).toBe(largura);
    // A spec não diz para que lado arredondar.
    expect(Math.abs(r.altura - altura)).toBeLessThanOrEqual(1);
  });

  it('nunca passa de 4096 por lado nem de 16 milhões, com números inteiros e a proporção da página', () => {
    let noLimiteDoLado = 0;
    let noLimiteDaArea = 0;
    for (const [lp, ap] of [
      [595, 842],
      [842, 595],
      [100, 100],
      [99, 101],
      [226, 2000],
      [2000, 226],
      [4096, 3906],
      [14400, 14400],
    ] as const)
      for (const css of [1, 320, 393, 440, 956, 1333.3, 1365, 1366, 2000, 5000])
        for (const d of [1, 2, 2.625, 3, 5]) {
          const { largura, altura } = tamanhoDoDesenho(lp, ap, css, d);
          const caso = `${lp}x${ap} css ${css} dens ${d} → ${largura}x${altura}`;
          expect(Number.isInteger(largura) && Number.isInteger(altura), caso).toBe(true);
          expect(Math.min(largura, altura), caso).toBeGreaterThanOrEqual(1);
          expect(Math.max(largura, altura), caso).toBeLessThanOrEqual(LADO);
          expect(largura * altura, caso).toBeLessThanOrEqual(AREA);
          // Cada lado fica a no máximo 1 ponto da proporção exata.
          const erro = Math.min(Math.abs(altura - (largura * ap) / lp), Math.abs(largura - (altura * lp) / ap));
          expect(erro, caso).toBeLessThanOrEqual(1);
          const pedida = css * Math.min(3, Math.max(2, d));
          const livre = pedida <= LADO && (pedida * ap) / lp <= LADO && (pedida * pedida * ap) / lp <= AREA;
          if (livre) expect(Math.abs(largura - pedida), caso).toBeLessThanOrEqual(1);
          else if (Math.max(largura, altura) >= LADO - 2) noLimiteDoLado++;
          else {
            // Reduz só o necessário.
            expect(largura * altura, caso).toBeGreaterThan(AREA * 0.99);
            noLimiteDaArea++;
          }
        }
    expect(noLimiteDoLado).toBeGreaterThan(0);
    expect(noLimiteDaArea).toBeGreaterThan(0);
  });

  it('página muito comprida: o lado curto não chega a zero', () => {
    expect(tamanhoDoDesenho(1, 100_000, 393, 3)).toEqual({ largura: 1, altura: LADO });
    expect(tamanhoDoDesenho(100_000, 1, 393, 3)).toEqual({ largura: 1179, altura: 1 });
  });

  it('medida da página ou da tela zero, negativa ou não finita → 1 × 1', () => {
    for (const ruim of [0, -0, -5, NaN, Infinity, -Infinity])
      for (let i = 0; i < 3; i++) {
        const a: [number, number, number, number] = [595, 842, 393, 3];
        a[i] = ruim;
        expect(tamanhoDoDesenho(...a), String(a)).toEqual({ largura: 1, altura: 1 });
      }
  });

  it('densidade zero, negativa ou NaN conta como 2', () => {
    const com2 = tamanhoDoDesenho(595, 842, 393, 2);
    expect(com2.largura).toBe(786);
    for (const d of [0, -0, -5, NaN]) expect(tamanhoDoDesenho(595, 842, 393, d), String(d)).toEqual(com2);
  });
});
