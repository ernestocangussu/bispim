import type { Page } from '@playwright/test';
import { corDaPagina, pagina, pdf, visor } from './f16-anexos-apoio';
import { expect } from './helpers';
import { jbig2 } from './i14-apoio';

// I14, PR 2: PDFs inventados, página a página, para o que falta numa página (K5) e para o que o leitor pede à parte (K11).

/** Tamanho da página, em pontos. */
const [LARGURA, ALTURA] = [595, 842];
type Objeto = string | Buffer;
const juntar = (...partes: Objeto[]) =>
  Buffer.concat(partes.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : p)));
const fluxo = (dicionario: string, dados: Objeto) => {
  const d = juntar(dados);
  return juntar(`<<${dicionario}/Length ${d.length}>>stream\n`, d, '\nendstream');
};

/** O quadrado vermelho em JPEG 2000 de `pdf({ jp2: true })`: o objeto inteiro. */
function imagemJp2(): Buffer {
  const b = pdf({ jp2: true });
  const inicio = b.indexOf('4 0 obj\n') + '4 0 obj\n'.length;
  return b.subarray(inicio, b.indexOf('\nendobj', inicio));
}
const CINZA_SOLIDO = Buffer.alloc(64 * 64, 0x80);

/** O que uma página pode ter, além do texto e do quadro colorido; cada peça precisa de um arquivo que o leitor pede à parte. */
export type Peca =
  /** Imagem vermelha em JPEG 2000, no pé da página. */
  | 'jp2'
  /** Imagem preta em JBIG2, no pé. */
  | 'jbig2'
  /** JBIG2 usada como molde (ImageMask): pinta de azul o que é preto. */
  | 'molde'
  /** O mesmo molde, desenhado por um formulário (Form XObject), como quando um programa embrulha a página digitalizada. */
  | 'moldeNoFormulario'
  /** O mesmo molde, como o desenho de uma letra Type3. */
  | 'moldeNaLetra'
  /** Imagem cinza comum, cuja transparência (SMask) é uma JPEG 2000. */
  | 'transparencia'
  /** Linha em Times, letra não embutida que a primeira página não usa. */
  | 'fonte';
const NO_PE = (nome: string) => `q 200 0 0 200 60 60 cm ${nome} Do Q`;
const PECAS: Record<Peca, string> = {
  jp2: NO_PE('/Jp2'),
  jbig2: NO_PE('/Jbig2'),
  molde: `0 0 1 rg ${NO_PE('/Molde')}`,
  moldeNoFormulario: '/Formulario Do',
  moldeNaLetra: 'BT 0 0 1 rg /Desenhada 200 Tf 60 60 Td (a) Tj ET',
  transparencia: NO_PE('/Transparencia'),
  fonte: 'BT 0 g /Times 30 Tf 60 610 Td (Linha em outra letra) Tj ET',
};
const padrao = (n: number) => {
  const cor = corDaPagina(n).map((c) => (c / 255).toFixed(4));
  return `BT 0 g /F 40 Tf 60 700 Td (Pagina ${n}) Tj ET ${cor.join(' ')} rg 100 360 395 200 re f`;
};
/** A função PostScript devolve as três cores a partir de um número só. */
const funcao = (corpo: string) => fluxo('/FunctionType 4/Domain[0 1]/Range[0 1 0 1 0 1]', corpo);

function montar(conteudos: string[]): Buffer {
  const jb = jbig2();
  const jp2 = imagemJp2().toString('latin1');
  const [r, g, b] = corDaPagina(1).map((c) => ((2 * c) / 255).toFixed(4));
  const objs: Objeto[] = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '', // 2: páginas
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
    '<</Type/Font/Subtype/Type1/BaseFont/Times-Roman>>',
    imagemJp2(),
    fluxo(
      '/Type/XObject/Subtype/Image/Width 64/Height 64/ColorSpace/DeviceGray/BitsPerComponent 1/Filter/JBIG2Decode',
      jb,
    ),
    fluxo('/Type/XObject/Subtype/Image/Width 64/Height 64/ImageMask true/BitsPerComponent 1/Filter/JBIG2Decode', jb),
    fluxo(
      '/Type/XObject/Subtype/Image/Width 64/Height 64/ColorSpace/DeviceGray/BitsPerComponent 8/SMask 9 0 R',
      CINZA_SOLIDO,
    ),
    Buffer.from(jp2.replace('/DeviceRGB', '/DeviceGray'), 'latin1'),
    // 10 a 12: letra japonesa não embutida, com a tabela de códigos (cMap) por nome.
    '<</Type/Font/Subtype/Type0/BaseFont/HeiseiMin-W3/Encoding/90ms-RKSJ-H/DescendantFonts[11 0 R]>>',
    '<</Type/Font/Subtype/CIDFontType0/BaseFont/HeiseiMin-W3/CIDSystemInfo<</Registry(Adobe)/Ordering(Japan1)/Supplement 2>>/DW 1000/FontDescriptor 12 0 R>>',
    '<</Type/FontDescriptor/FontName/HeiseiMin-W3/Flags 6/FontBBox[-123 -257 1001 910]/ItalicAngle 0/Ascent 709/Descent -241/CapHeight 709/StemV 69>>',
    // 13: a cor do quadro da página 1, com 0,5 de entrada. 14 e 15: metade laranja, metade azul.
    funcao(`{dup ${r} mul exch dup ${g} mul exch ${b} mul}`),
    funcao('{0.5 gt {0.1 0.5 0.9}{0.9 0.5 0.1}ifelse}'),
    '<</ShadingType 2/ColorSpace/DeviceRGB/Coords[20 0 260 0]/Extend[true true]/Function 14 0 R>>',
    // 16: o formulário que desenha o molde.
    fluxo(
      `/Type/XObject/Subtype/Form/BBox[0 0 ${LARGURA} ${ALTURA}]/Resources<</XObject<</Molde 7 0 R>>>>`,
      `0 0 1 rg ${NO_PE('/Molde')}`,
    ),
    // 17 e 18: a letra Type3 cujo "a" é o molde.
    fluxo('', '1000 0 0 0 1000 1000 d1 1000 0 0 1000 0 0 cm /Molde Do'),
    '<</Type/Font/Subtype/Type3/FontBBox[0 0 1000 1000]/FontMatrix[.001 0 0 .001 0 0]/FirstChar 97/LastChar 97/Widths[1000]/Encoding<</Differences[97/a]>>/CharProcs<</a 17 0 R>>/Resources<</XObject<</Molde 7 0 R>>>>>>',
  ];
  const recursos =
    '<</Font<</F 3 0 R/Times 4 0 R/Asiatica 10 0 R/Desenhada 18 0 R>>/XObject<</Jp2 5 0 R/Jbig2 6 0 R/Molde 7 0 R/Transparencia 8 0 R/Formulario 16 0 R>>' +
    '/ColorSpace<</Tinta[/Separation/TintaInventada/DeviceRGB 13 0 R]>>/Shading<</Degrade 15 0 R>>>>';
  const kids = conteudos.map((c) => {
    objs.push(fluxo('', c));
    return objs.push(
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${LARGURA} ${ALTURA}]/Resources${recursos}/Contents ${objs.length} 0 R>>`,
    );
  });
  objs[1] = `<</Type/Pages/Count ${kids.length}/Kids[${kids.map((k) => `${k} 0 R`).join(' ')}]>>`;
  let saida = Buffer.from('%PDF-1.7\n');
  const posicoes = objs.map((o, i) => {
    const p = saida.length;
    saida = juntar(saida, `${i + 1} 0 obj\n`, o, '\nendobj\n');
    return `${String(p).padStart(10, '0')} 00000 n \n`;
  });
  return juntar(
    saida,
    `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${posicoes.join('')}trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${saida.length}\n%%EOF`,
  );
}

/** Uma página por item, como as de `pdf()`, com as peças pedidas. */
export const pdfDe = (...paginas: Peca[][]) =>
  montar(paginas.map((ps, i) => [padrao(i + 1), ...ps.map((p) => PECAS[p])].join(' ')));

/** O texto em japonês na primeira página, numa letra que não vem no arquivo; as outras, se houver, são as de `pdf()`. */
export const pdfComCmap = (paginas = 1) => {
  const cor = corDaPagina(1).map((c) => (c / 255).toFixed(4));
  return montar([
    `BT 0 g /Asiatica 40 Tf 60 700 Td <93FA967B93FA967B> Tj ET ${cor.join(' ')} rg 100 360 395 200 re f`,
    ...Array.from({ length: paginas - 1 }, (_, i) => padrao(i + 2)),
  ]);
};

/** Uma página em que a cor do quadro e o degradê do pé (laranja até a metade, depois azul) saem de funções PostScript. */
export const pdfComPostScript = () =>
  montar([
    'BT 0 g /F 40 Tf 60 700 Td (Pagina 1) Tj ET /Tinta cs 0.5 scn 100 360 395 200 re f q 60 60 200 200 re W n /Degrade sh Q',
  ]);

/** A cor desenhada na página `n`, no ponto (x, y) do PDF, contado do canto de baixo. */
export const corEm = (page: Page, n: number, x: number, y: number) =>
  pagina(page, n)
    .locator('canvas')
    .evaluate(
      (c: HTMLCanvasElement, [fx, fy]) => [
        ...c
          .getContext('2d')!
          .getImageData(Math.floor(c.width * fx!), Math.floor(c.height * fy!), 1, 1)
          .data.slice(0, 3),
      ],
      [x / LARGURA, 1 - y / ALTURA],
    );

export const INCOMPLETA = 'Falta uma parte desta página. Feche e abra de novo.';
export const SEM_IMAGEM = 'Não deu para mostrar esta página. Feche e abra de novo.';
export const incompletas = (page: Page) => visor(page).getByTestId('pagina-incompleta');
export const semImagem = (page: Page) => visor(page).getByTestId('pagina-sem-imagem');

/** De quais páginas são os avisos "Falta uma parte", pelo lugar: cada um embaixo da folha, antes da seguinte, sem cobrir nenhuma. */
export async function paginasIncompletas(page: Page): Promise<number[]> {
  const caixas = await visor(page).evaluate((v) => {
    const de = (sel: string) =>
      [...v.querySelectorAll<HTMLElement>(sel)].map((e) => {
        const r = e.getBoundingClientRect();
        return { id: e.dataset.testid!, topo: r.top, base: r.bottom, altura: r.height };
      });
    return { folhas: de('[data-testid^="pagina-pdf-"]'), avisos: de('[data-testid="pagina-incompleta"]') };
  });
  return caixas.avisos.map((a) => {
    expect(a.altura, 'o aviso ocupa lugar').toBeGreaterThan(10);
    for (const f of caixas.folhas)
      expect(a.topo >= f.base - 0.5 || a.base <= f.topo + 0.5, `o aviso não cobre ${f.id}`).toBe(true);
    const acima = caixas.folhas.filter((f) => f.base <= a.topo + 0.5);
    return Number(acima.at(-1)?.id.replace('pagina-pdf-', '') ?? 0);
  });
}

/** Três páginas, e a última aponta para um objeto que não existe: não há o que desenhar. */
export function pdfComPaginaPerdida(): Buffer {
  const s = pdfDe([], [], []).toString('latin1');
  const trocado = s.replace(/(\/Kids\[\d+ 0 R \d+ 0 R )\d\d( 0 R\])/, '$199$2');
  if (trocado === s) throw new Error('a lista de páginas não foi trocada');
  return Buffer.from(trocado, 'latin1');
}

/**
 * Chame antes de abrir o PDF. A função devolvida, com um PDF aberto, estraga o leitor da página: daí em diante, o desenho de
 * uma página não termina, ou falha.
 */
export function estragarDesenho(page: Page): (modo: 'trava' | 'falha') => Promise<void> {
  let leitor = '';
  page.on('request', (r) => {
    if (r.url().includes('/pdf.min.mjs')) leitor = r.url();
  });
  return (modo) =>
    page.evaluate(
      async ([modo, leitor, b64]) => {
        const lib = (await import(leitor!)) as {
          GlobalWorkerOptions: { workerSrc: string };
          getDocument: (o: object) => { promise: Promise<{ getPage: (n: number) => Promise<object> }> };
        };
        lib.GlobalWorkerOptions.workerSrc ||= leitor!.replace('pdf.min', 'pdf.worker.min');
        const data = Uint8Array.from(atob(b64!), (c) => c.charCodeAt(0));
        const folha = await (await lib.getDocument({ data }).promise).getPage(1);
        (Object.getPrototypeOf(folha) as { render: unknown }).render = () => ({
          promise: modo === 'trava' ? new Promise(() => {}) : Promise.reject(new Error('falha simulada no desenho')),
          cancel() {},
        });
      },
      [modo, leitor, pdfDe([]).toString('base64')],
    );
}
