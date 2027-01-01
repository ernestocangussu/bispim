import type { Locator, Page, Response, Route } from '@playwright/test';
import { barra, J, simularF10, type MundoF10 } from './f10-apoio';
import type { Resp, ViagemSim } from './f14-tela-apoio';
import { BAIXAR, type MundoF03 } from './f03-tela-apoio';
import { vigiarTela } from './f14-correcoes-apoio';
import { COM_LEITOR, comAnexos, pdf, PNG } from './f16-anexos-apoio';
import { AGORA, recuperacaoSimulada } from './f16-apoio';
import { abrirReserva } from './f16-navegar';
import { expect } from './helpers';

// I14, PR 1: a rede que trava, com a API simulada e o relógio da página adiantado (sem espera real). Os prazos, um a um:
// tests/unit/i14-leituras.test.ts.

/** Prazos da spec, com folga para o relógio, que também anda sozinho. */
export const PRAZO_MS = 15_000;
export const PRAZO_DO_TRECHO_MS = 20_000;
export const SEM_PROGRESSO_MS = 20_000;

/** presa: o pedido sai, e nenhuma resposta chega. sem rede: falha na hora. Uma `Resp` responde aquilo. */
type Modo = 'boa' | 'presa' | 'sem rede' | NonNullable<Resp>;

/**
 * Manda nos pedidos que casam com "MÉTODO /caminho"; os outros seguem para a API simulada. Chame depois de instalá-la: a
 * última rota registrada é a primeira a ser tentada. `presos`: os pedidos à espera; `soltar(n)` entrega a resposta do n-ésimo.
 */
export async function rede(page: Page, casa: RegExp, modo: Modo = 'presa') {
  const presos: Route[] = [];
  const r = {
    modo,
    presos,
    pedidos: 0,
    /** A resposta que a API simulada dá agora; não faz nada se a página já desistiu do pedido. */
    soltar: (n: number) => presos[n]!.fallback().catch(() => undefined),
  };
  await page.route('**/api/**', (rota) => {
    const req = rota.request();
    if (!casa.test(`${req.method()} ${new URL(req.url()).pathname}`)) return rota.fallback();
    r.pedidos++;
    if (r.modo === 'boa') return rota.fallback();
    if (r.modo === 'sem rede') return rota.abort('internetdisconnected');
    if (r.modo === 'presa') return void presos.push(rota);
    return rota.fulfill({ status: r.modo.status, json: r.modo.json });
  });
  return r;
}
export type Rede = Awaited<ReturnType<typeof rede>>;

/** Espera o pedido sair e adianta o relógio da página até passar do prazo. */
export async function vencer(page: Page, r: Rede, prazo = PRAZO_MS, pedidos = 1): Promise<void> {
  await expect.poll(() => r.pedidos, 'o pedido saiu').toBeGreaterThanOrEqual(pedidos);
  await page.clock.fastForward(prazo + 200);
}

/**
 * "Hoje" é 15/06/2027, 12:00. Ana e Bia na Praia (v1), de 12 a 21/06: hoje, as reservas `museu` e `teatro`, o lugar `cafe` e,
 * sem dia, `farol`. Instala a API e o relógio, sem abrir a página.
 */
export async function cenaI14(page: Page, mais?: (m: MundoF10, v: ViagemSim) => void): Promise<MundoF10> {
  await page.clock.install({ time: AGORA });
  const m = await simularF10(page, (m) => {
    const [ana, bia] = [m.pessoa('Ana', 'ana'), m.pessoa('Bia', 'bia')];
    const datas = { dataInicio: J(12), dataFim: J(21) };
    const v = m.viagem({ id: 'v1', nome: 'Praia', criador: ana, outros: [bia], ...datas });
    const r = (id: string, titulo: string, hora: string) =>
      m.reserva(v, ana, {
        id,
        tipo: 'evento',
        titulo,
        inicio: { local: `${J(15)}T${hora}`, fuso: 'America/Sao_Paulo' },
      });
    r('museu', 'Museu', '14:15');
    r('teatro', 'Teatro', '20:00');
    m.lugar(v, ana, { id: 'farol', nome: 'Farol Velho', mapsLink: barra('0xa1:0x1', 'Farol Velho') });
    m.lugar(v, ana, { id: 'cafe', nome: 'Café Exemplo', mapsLink: barra('0xa2:0x1', 'Café Exemplo'), dias: [J(15)] });
    m.entrarComo(ana);
    mais?.(m, v);
  });
  await recuperacaoSimulada(page, true);
  return m;
}

/** Quadrado 64 × 64 preto em JBIG2 (uma região genérica em MMR), sem o cabeçalho de arquivo, como o PDF pede. */
export function jbig2(): Buffer {
  const u32 = (...ns: number[]) => Buffer.concat(ns.map((n) => Buffer.from([n >>> 24, n >>> 16, n >>> 8, n])));
  // 1ª linha: modo horizontal, 0 branco e 64 preto. As outras 63: iguais à de cima. Depois, o fim do bloco.
  const bits = '001' + '00110101' + '0000001111' + '0000110111' + '11'.repeat(63) + '000000000001'.repeat(2);
  const mmr = Buffer.from(bits.match(/.{1,8}/g)!.map((b) => parseInt(b.padEnd(8, '0'), 2)));
  const segmento = (n: number, tipo: number, dados: Buffer) =>
    Buffer.concat([u32(n), Buffer.from([tipo, 0, 1]), u32(dados.length), dados]);
  return Buffer.concat([
    segmento(0, 48, Buffer.concat([u32(64, 64, 0, 0), Buffer.from([0, 0, 0])])),
    segmento(1, 38, Buffer.concat([u32(64, 64, 0, 0), Buffer.from([0, 1]), mmr])),
  ]);
}

/** O PDF de `pdf({ jp2: true })` com a imagem do pé em JBIG2, preta. O objeto fica do mesmo tamanho: a tabela continua certa. */
export function pdfComJbig2(): Buffer {
  const base = pdf({ jp2: true });
  const inicio = base.indexOf('4 0 obj\n') + '4 0 obj\n'.length;
  const fim = base.indexOf('\nendobj', inicio);
  const imagem = jbig2();
  const objeto = Buffer.concat([
    Buffer.from(
      `<</Type/XObject/Subtype/Image/Width 64/Height 64/ColorSpace/DeviceGray/BitsPerComponent 1/Filter/JBIG2Decode/Length ${imagem.length}>>stream\n`,
    ),
    imagem,
    Buffer.from('\nendstream'),
  ]);
  if (objeto.length > fim - inicio) throw new Error('a imagem JBIG2 não cabe no lugar da JPEG 2000');
  return Buffer.concat([
    base.subarray(0, inicio),
    objeto,
    Buffer.alloc(fim - inicio - objeto.length, ' '),
    base.subarray(fim),
  ]);
}

/** Segura os arquivos do app (fora de /api/) que casam com `padrao`, até `presa` virar false; os já presos não voltam. */
export async function prenderArquivo(page: Page, padrao: string) {
  const r = { presa: true, pedidos: 0 };
  await page.route(padrao, (rota) => {
    r.pedidos++;
    return r.presa ? undefined : rota.continue();
  });
  return r;
}

/**
 * Toca em `botao` e espera o leitor de PDF chegar, na primeira abertura: a peça que o teste prende só é pedida depois, e o
 * prazo dela não inclui a demora do leitor. Não serve quando é o próprio leitor que está preso.
 */
export async function tocarEReceberLeitor(page: Page, botao: Locator): Promise<void> {
  // O app o pede duas vezes: por fetch, para o cache, e depois pelo import, o que vale aqui.
  const doImport = (r: Response) => r.url().includes('/pdf.min.mjs') && r.request().resourceType() === 'script';
  const chegou = page.waitForResponse(doImport, COM_LEITOR).then((r) => r.finished());
  await Promise.all([chegou, botao.click()]);
}

/**
 * /admin, com o voo aberto e o download de um.pdf preso no servidor. `entregar`: o arquivo que já estava a caminho. `antes`: o
 * que fazer com a tela aberta, antes do download.
 */
export async function baixandoNoComputador(page: Page, antes?: (m: MundoF03) => Promise<void>) {
  await page.clock.install({ time: AGORA });
  const { m, ids } = await comAnexos(page, { 'um.pdf': pdf(), 'mapa.png': PNG });
  m.reserva(m.viagens[0]!, m.eu!, {
    id: 'hotel',
    tipo: 'evento',
    titulo: 'Passeio Exemplo',
    inicio: { local: '2031-01-15T10:00', fuso: 'America/Sao_Paulo' },
  });
  await page.goto('/admin/viagens/praia/reservas');
  await abrirReserva(page, 'voo');
  await antes?.(m);
  const r = await rede(page, BAIXAR);
  const cancelados: string[] = [];
  const salvos: string[] = [];
  page.on('requestfailed', (p) => {
    if (BAIXAR.test(`${p.method()} ${new URL(p.url()).pathname}`)) cancelados.push(p.url());
  });
  page.on('download', (d) => salvos.push(d.suggestedFilename()));
  const baixar = (nome: string) => page.getByTestId(`baixar-${ids[nome]}`);
  await baixar('um.pdf').click();
  await expect.poll(() => r.presos.length).toBe(1);
  await vigiarTela(page);
  const entregar = () =>
    r.presos[0]!.fulfill({ status: 200, contentType: 'application/pdf', body: pdf() }).catch(() => undefined);
  return { m, r, cancelados, salvos, entregar, baixar };
}
