import { expect, test, type Locator, type Page } from '@playwright/test';
import { simularF03, type MundoF03 } from './f03-tela-apoio';
import { recuperacaoSimulada } from './f16-apoio';

// F16, PR 2b: arquivos gerados (nenhum é de verdade) e peças para abrir anexos no iPhone.

const b64 = (s: string) => Buffer.from(s, 'base64');
/** Imagens de uma cor só: 64 × 48 no PNG e no HEIC, 64 × 64 no JPEG. */
export const PNG = b64(
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAAAwCAIAAAAuKetIAAAAZ0lEQVR4nNXOQREAIAzAsFIh8y8FWYjgsWsU5NwZyiRO4iRO4iRO4iRO4iRO4iRO4iRO4iRO4iRO4iRO4iRO4iRO4iRO4iRO4iRO4iRO4iRO4iRO4iRO4iRO4iRO4iRO4iRO4twO/HqvFwFk8Pd6vAAAAABJRU5ErkJggg==',
);
export const JPG = b64(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCABAAEADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDGooorzT7YKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA/9k=',
);
export const HEIC = b64(
  'AAAAJGZ0eXBoZWljAAAAAG1pZjFNaVBybWlhZk1pSEJoZWljAAABhm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAOZpcHJwAAAAxWlwY28AAAATY29scm5jbHgAAgACAAaAAAAADGNsbGkAywBAAAAAFGlzcGUAAAAAAAAAQAAAADAAAAAJaXJvdAAAAAAQcGl4aQAAAAADCAgIAAAAcWh2Y0MBA3AAAACwAAAAAAAe8AD8/fj4AAALA6AAAQAXQAEMAf//A3AAAAMAsAAAAwAAAwAecCShAAEAI0IBAQNwAAADALAAAAMAAAMAHqAUIEHBjE4h7kWVTcCAgYAgogABAAlEAcBhcshAUyQAAAAZaXBtYQAAAAAAAAABAAEGgQIDBYaEAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAAboAAAAwAAAAAW1kYXQAAAAAAAAAQAAAACwoAa+i+kaBfP/9iT//8cfsvuY6PsNrRPgMK+9GZ//fEU/p/9A+bgcJmptUfg==',
);
/**
 * Se este navegador abre HEIC, perguntado a ele, e não pelo nome do motor: o WebKit do Mac abre, o do Linux (CI) não. A resposta
 * fica anotada no teste. Chame com a página já aberta.
 */
export async function abreHeic(page: Page): Promise<boolean> {
  const sabe = await page.evaluate(
    async (bytes) => {
      const i = new Image();
      i.src = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'image/heic' }));
      return i.decode().then(
        () => i.naturalWidth === 64,
        () => false,
      );
    },
    [...HEIC],
  );
  test.info().annotations.push({ type: 'HEIC', description: sabe ? 'o navegador abre' : 'o navegador não abre' });
  return sabe;
}
/** Quadrado 64 × 64 vermelho em JPEG 2000: o navegador não abre sozinho, só o leitor de PDF. */
const JP2 = b64(
  'AAAADGpQICANCocKAAAAFGZ0eXBqcDIgAAAAAGpwMiAAAAAtanAyaAAAABZpaGRyAAAAQAAAAEAAAwcHAAAAAAAPY29scgEAAAAAABAAAAC6anAyY/9P/1EALwAAAAAAQAAAAEAAAAAAAAAAAAAAAEAAAABAAAAAAAAAAAAAAwcBAQcBAQcBAf9SAAwAAAABAAUEBAAB/1wAE0BASEhQSEhQSEhQSEhQSEhQ/2QAJQABQ3JlYXRlZCBieSBPcGVuSlBFRyB2ZXJzaW9uIDIuNS40/5AACgAAAAAAMwAB/5PPtBQB1PtUf8+0EAiFn1PPtBAIhZ9TgICAgICAgICAgICAgICA/9k=',
);

/** Cor do quadro da página `n` (de 1 em diante): diferente em cada uma, para saber qual página está desenhada. */
export const corDaPagina = (n: number) => [(n * 67) % 200, (n * 131) % 200, (n * 29) % 200] as const;

export interface OpcoesPdf {
  paginas?: number;
  /** Protegido: nenhuma senha abre. */
  senha?: boolean;
  /** Com uma imagem JPEG 2000 vermelha no pé da página. */
  jp2?: boolean;
  /** Com script ao abrir, link que cobre a página inteira e um campo de formulário. */
  ativo?: boolean;
}

/** PDF A4 com letra Helvetica não embutida ("Pagina n") e, no meio, um quadro com a cor da página. */
export function pdf({ paginas = 1, senha, jp2, ativo }: OpcoesPdf = {}): Buffer {
  const objs: Buffer[] = [];
  const add = (...partes: (string | Buffer)[]) =>
    objs.push(Buffer.concat(partes.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : p))));
  add(''); // 1: catálogo
  add(''); // 2: páginas
  add('<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>');
  add(
    `<</Type/XObject/Subtype/Image/Width 64/Height 64/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/JPXDecode/Length ${JP2.length}>>stream\n`,
    JP2,
    '\nendstream',
  );
  add("<</S/JavaScript/JS(app.alert\\('x'\\);this.submitForm\\('https://exemplo.invalid/js'\\);)>>");
  add('<</Type/Annot/Subtype/Link/Rect[0 0 595 842]/Border[0 0 0]/A<</S/URI/URI(https://exemplo.invalid/link)>>>>');
  add('<</Type/Annot/Subtype/Widget/FT/Tx/T(campo)/V(valor)/Rect[60 100 300 140]/F 4>>');
  const kids: number[] = [];
  for (let n = 1; n <= paginas; n++) {
    const cor = corDaPagina(n).map((c) => (c / 255).toFixed(4));
    let c = `BT /F 40 Tf 60 700 Td (Pagina ${n}) Tj ET ${cor.join(' ')} rg 100 360 395 200 re f`;
    if (jp2) c += ' q 200 0 0 200 60 60 cm /I Do Q';
    add(`<</Length ${c.length}>>stream\n${c}\nendstream`);
    add(
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F 3 0 R>>/XObject<</I 4 0 R>>>>` +
        `/Contents ${objs.length} 0 R${ativo ? '/Annots[6 0 R 7 0 R]' : ''}>>`,
    );
    kids.push(objs.length);
  }
  objs[0] = Buffer.from(`<</Type/Catalog/Pages 2 0 R${ativo ? '/OpenAction 5 0 R/AcroForm<</Fields[7 0 R]>>' : ''}>>`);
  objs[1] = Buffer.from(`<</Type/Pages/Count ${paginas}/Kids[${kids.map((k) => `${k} 0 R`).join(' ')}]>>`);
  let saida = Buffer.from('%PDF-1.7\n');
  const posicoes: number[] = [];
  objs.forEach((o, i) => {
    posicoes.push(saida.length);
    saida = Buffer.concat([saida, Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from('\nendobj\n')]);
  });
  const chave = '00'.repeat(16);
  const protecao = senha
    ? `/ID[<${chave}><${chave}>]/Encrypt<</Filter/Standard/V 1/R 2/P -4/O<${'a1'.repeat(32)}>/U<${'b2'.repeat(32)}>>>`
    : '';
  const tabela = posicoes.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('');
  return Buffer.concat([
    saida,
    Buffer.from(
      `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${tabela}trailer<</Size ${objs.length + 1}/Root 1 0 R${protecao}>>\n` +
        `startxref\n${saida.length}\n%%EOF`,
    ),
  ]);
}

/** Ana e Bia na Praia, com o voo e os anexos dados, já no detalhe do voo. */
export async function comAnexos(page: Page, arquivos: Record<string, Buffer>) {
  const ids: Record<string, string> = {};
  const m = await simularF03(page, (m: MundoF03) => {
    const ana = m.pessoa('Ana', 'ana');
    const bia = m.pessoa('Bia', 'bia');
    // Longe de hoje: com a viagem em andamento, o Roteiro guarda os dias que passaram, e o voo sairia da tela.
    const datas = { dataInicio: '2031-01-10', dataFim: '2031-01-20' };
    const v = m.viagem({ id: 'praia', nome: 'Praia', criador: ana, outros: [bia], ...datas });
    const r = m.reserva(v, ana, {
      id: 'voo',
      tipo: 'voo',
      titulo: 'Ida do grupo',
      inicio: { local: '2031-01-14T22:00', fuso: 'America/Sao_Paulo' },
    });
    for (const [nome, bytes] of Object.entries(arquivos)) ids[nome] = m.anexo(r, ana, nome, bytes).id;
    m.entrarComo(ana);
  });
  await recuperacaoSimulada(page, true);
  const saude = { ok: true };
  await page.route('**/api/health', (r) =>
    saude.ok ? r.fulfill({ status: 200, json: { ok: true } }) : r.abort('internetdisconnected'),
  );
  await page.goto('/viagens/praia');
  await abrirDetalhe(page);
  await page.waitForLoadState('networkidle');
  // Some se a página recarregar.
  await page.evaluate(() => void ((window as unknown as { __mesma: boolean }).__mesma = true));
  return { m, saude, ids, botao: (nome: string) => page.getByTestId(`abrir-anexo-${ids[nome]}`) };
}
export async function abrirDetalhe(page: Page): Promise<void> {
  await page.getByTestId('abrir-reserva-voo').click();
  await expect(detalhe(page)).toBeVisible();
}
export const detalhe = (page: Page) => page.getByTestId('detalhe-reserva');
export const visor = (page: Page) => page.getByTestId('visor-anexo');
export const pagina = (page: Page, n: number) => page.getByTestId(`pagina-pdf-${n}`);
export const semRecarregar = (page: Page) =>
  page.evaluate(() => (window as unknown as { __mesma?: boolean }).__mesma === true);

export interface Desenho {
  largura: number;
  altura: number;
  /** Pontos escuros no alto da página, onde está o texto. */
  texto: number;
  /** Cor no meio do quadro e no meio da imagem do pé da página. */
  quadro: number[];
  pe: number[];
}
/** O que está desenhado na página, lido dos pixels; null se ela não está desenhada. */
export const desenho = (alvo: Locator): Promise<Desenho | null> =>
  alvo.evaluate((e) => {
    const c = e instanceof HTMLCanvasElement ? e : e.querySelector('canvas');
    if (!c || c.width < 2 || c.height < 2) return null;
    const x = c.getContext('2d')!;
    const cor = (fx: number, fy: number) =>
      [...x.getImageData(Math.floor(c.width * fx), Math.floor(c.height * fy), 1, 1).data].slice(0, 4);
    const alto = x.getImageData(0, 0, c.width, Math.floor(c.height * 0.25)).data;
    let texto = 0;
    for (let i = 0; i < alto.length; i += 4)
      if (alto[i + 3]! > 200 && alto[i]! < 100 && alto[i + 1]! < 100 && alto[i + 2]! < 100) texto++;
    return { largura: c.width, altura: c.height, texto, quadro: cor(0.5, 0.45), pe: cor(160 / 595, 1 - 160 / 842) };
  });

export function pareceCom(cor: number[], esperada: readonly number[], onde: string): void {
  for (let i = 0; i < 3; i++) expect(Math.abs(cor[i]! - esperada[i]!), `${onde}: ${cor} ≈ ${esperada}`).toBeLessThan(8);
}
/** Para o que depende de baixar o leitor de PDF, na primeira abertura: numa máquina lenta, ele passa dos 5 s padrão. */
export const COM_LEITOR = { timeout: 20_000 };
/** Espera o visor de `nome` abrir. O de PDF só aparece com a primeira página pronta. */
export const visorAberto = (page: Page, nome: string) =>
  expect(visor(page), `visor de ${nome}`).toBeVisible(nome.endsWith('.pdf') ? COM_LEITOR : {});

/** Espera o PDF abrir e a página `n` ficar desenhada, e confere que é ela mesma, com texto. */
export async function paginaDesenhada(page: Page, n: number): Promise<Desenho> {
  await visorAberto(page, 'x.pdf');
  await expect.poll(() => desenho(pagina(page, n)), `página ${n} desenhada`).not.toBeNull();
  await expect
    .poll(async () => (await desenho(pagina(page, n)))?.texto ?? 0, `texto da página ${n}`)
    .toBeGreaterThan(300);
  const d = (await desenho(pagina(page, n)))!;
  pareceCom(d.quadro, corDaPagina(n), `página ${n}`);
  return d;
}
