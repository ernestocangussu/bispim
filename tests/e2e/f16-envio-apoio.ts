import { writeFileSync } from 'node:fs';
import type { Page, Request, Route } from '@playwright/test';
import { simularF03, type MundoF03 } from './f03-tela-apoio';
import { passkeySimulado } from './f14-correcoes-apoio';
import type { Resp } from './f14-tela-apoio';
import { recuperacaoSimulada } from './f16-apoio';
import { abrirConta, abrirReserva, escolherViagem, esperarLeitura } from './f16-navegar';
import { expect, test } from './helpers';

// F16, PR 3e: a fila de envio de anexos no /admin. A API é simulada, e cada envio fica preso, um a um, até o teste dizer
// como ele termina. Tudo inventado.

export const RESERVAS = '/admin/viagens/v1/reservas';
export const SAIR = /^POST \/api\/auth\/sign-out$/;
export const erro = (page: Page) => page.getByTestId('erro');
export const faixa = (page: Page) => page.getByTestId('envio-em-curso');
export const arquivo = (name: string) => ({
  name,
  mimeType: 'application/pdf',
  buffer: Buffer.from(`%PDF-1.4 ${name}`),
});

/**
 * Como um envio termina. `perde`: o servidor grava, e a resposta não chega. `some`: o arquivo sai inteiro, a resposta não
 * chega, e nada é gravado. `rede`: a conexão cai com o arquivo pela metade. Um status: recusado, sem gravar. `html`: um 502
 * que não veio do app. `500` e `500 que gravou`: o erro interno do app, que não diz se gravou.
 */
export type Fim = 'grava' | 'perde' | 'some' | 'rede' | 'html' | '500' | '500 que gravou' | Exclude<Resp, null>;
export interface Envio {
  nome: string;
  viagem: string;
  reserva: string;
  conta: string | null;
  /** Quem estava na sessão do servidor quando o pedido chegou. */
  sessao: string | null;
  estado: 'preso' | 'respondido' | 'interrompido';
  rota: Route;
}

/** Tamanho dos arquivos escolhidos que não têm o conteúdo de `arquivo`, pelo nome. */
export const tamanhos = new Map<string, number>();

/** Os envios que chegaram ao servidor, na ordem. */
export class Envios {
  todos: Envio[] = [];
  /** O maior número de envios abertos ao mesmo tempo. */
  juntos = 0;

  constructor(
    private page: Page,
    private m: MundoF03,
  ) {}

  async instalar(): Promise<this> {
    const interromper = (r: Request) => {
      const e = this.todos.find((x) => x.rota.request() === r);
      if (e?.estado === 'preso') e.estado = 'interrompido';
    };
    this.page.on('requestfailed', interromper);
    await this.page.route('**/anexos?*', (rota) => {
      const r = rota.request();
      if (r.method() !== 'POST') return rota.fallback();
      const u = new URL(r.url());
      const [, viagem, reserva] = /viagens\/([^/]+)\/reservas\/([^/]+)\//.exec(u.pathname)!;
      this.todos.push({
        nome: u.searchParams.get('nome')!,
        viagem: viagem!,
        reserva: reserva!,
        conta: r.headers()['x-conta'] ?? null,
        sessao: this.m.eu?.id ?? null,
        estado: 'preso',
        rota,
      });
      this.juntos = Math.max(this.juntos, this.presos().length);
    });
    return this;
  }
  presos = () => this.todos.filter((e) => e.estado === 'preso');
  nomes = () => this.todos.map((e) => e.nome);

  /** Espera o envio de `nome` chegar, e ser o único aberto. */
  async chegou(nome: string): Promise<Envio> {
    await expect.poll(() => this.presos().map((e) => e.nome), `${nome} em envio, sozinho`).toEqual([nome]);
    return this.presos()[0]!;
  }
  /**
   * O progresso que a rede daria: com a API simulada, o navegador não o dispara antes da resposta. 1 é o arquivo inteiro.
   * Não faz nada se o envio já acabou.
   */
  async sair(e: Envio, fracao: number): Promise<void> {
    if (e.estado !== 'preso') return;
    await this.page.evaluate(
      ([i, fracao]) => {
        const { __xhrs } = window as unknown as { __xhrs: { xhr: XMLHttpRequest; total: number }[] };
        const { xhr, total } = __xhrs[i]!;
        const avisar = (tipo: string) =>
          xhr.upload.dispatchEvent(
            new ProgressEvent(tipo, { lengthComputable: true, loaded: Math.floor(total * fracao), total }),
          );
        avisar('progress');
        if (fracao === 1) for (const tipo of ['load', 'loadend']) avisar(tipo);
      },
      [this.todos.indexOf(e), fracao] as const,
    );
  }
  /** O servidor recebe o arquivo inteiro e decide, como o de verdade; a resposta ainda não sai. */
  async gravar(e: Envio): Promise<Exclude<Resp, null>> {
    await this.sair(e, 1);
    const r = e.rota.request();
    const { pathname } = new URL(r.url());
    const resp = this.m.contaMudou(r) ?? this.m.responder('POST', pathname, null, r)!;
    // Do disco, e no WebKit, o navegador não entrega o corpo: o tamanho certo é o do arquivo que o teste escolheu.
    const a = this.m.porId(e.reserva)?.anexos.findLast((x) => x.nome === e.nome);
    if (resp.status === 201 && a)
      a.tamanho = (resp.json as { tamanho: number }).tamanho = tamanhos.get(e.nome) ?? arquivo(e.nome).buffer.length;
    return resp;
  }
  /** Responde ao envio preso de `nome`. */
  async terminar(nome: string, fim: Fim = 'grava'): Promise<void> {
    const e = await this.chegou(nome);
    if (fim === 'rede') await this.sair(e, 0.5);
    else await this.sair(e, 1);
    const gravou = fim === 'grava' || fim === 'perde' || fim === '500 que gravou' ? await this.gravar(e) : null;
    e.estado = 'respondido';
    if (fim === 'rede' || fim === 'some' || fim === 'perde') return e.rota.abort('internetdisconnected');
    if (fim === 'html') return e.rota.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad gateway</h1>' });
    const erro500 = { status: 500, json: { erro: 'erro_interno' } };
    const resp = fim === 'grava' ? gravou! : typeof fim === 'string' ? erro500 : fim;
    await e.rota.fulfill({ status: resp.status, json: resp.json });
  }
  /** Nenhum envio novo sai, nem depois de um tempo. */
  async nadaMais(quantos: number): Promise<void> {
    await this.page.waitForTimeout(500);
    expect(this.nomes(), 'nenhum envio a mais').toHaveLength(quantos);
  }
}

/**
 * Praia (v1), da Ana com a Bia: `hotel`, `voo` e `trem`. Serra (v2), da Ana: `chale`. Duna (v3), só da Bia. Ana está conectada; `quem` é quem
 * entra pela tela de entrada.
 */
export async function abrir(page: Page, { caminho = RESERVAS, quem = 'ana' } = {}) {
  tamanhos.clear();
  const m = await simularF03(page, (m) => {
    const ana = m.pessoa('Ana', 'ana');
    const bia = m.pessoa('Bia', 'bia');
    const v1 = m.viagem({ id: 'v1', nome: 'Praia', criador: ana, outros: [bia] });
    const v2 = m.viagem({ id: 'v2', nome: 'Serra', criador: ana });
    m.viagem({ id: 'v3', nome: 'Duna', criador: bia });
    const em = (local: string) => ({ local, fuso: 'Europe/London' });
    m.reserva(v1, ana, { id: 'hotel', tipo: 'outro', titulo: 'Hotel', inicio: em('2027-01-14T15:00') });
    m.reserva(v1, ana, { id: 'voo', tipo: 'voo', titulo: 'Voo', inicio: em('2027-01-15T09:00') });
    m.reserva(v1, ana, { id: 'trem', tipo: 'outro', titulo: 'Trem', inicio: em('2027-01-16T09:00') });
    m.reserva(v2, ana, { id: 'chale', tipo: 'outro', titulo: 'Chalé', inicio: em('2027-01-12T09:00') });
    m.entrarComo(ana);
  });
  await recuperacaoSimulada(page, true);
  await passkeySimulado(page, m, () => m.pessoas.get(quem)!);
  const envios = await new Envios(page, m).instalar();
  // Os envios da página, na ordem, para `sair`.
  await page.addInitScript(() => {
    const w = window as unknown as { __xhrs: { xhr: XMLHttpRequest; total: number }[] };
    w.__xhrs = [];
    const P = XMLHttpRequest.prototype;
    const original = Object.getOwnPropertyDescriptor(P, 'send')!.value as (c?: unknown) => void;
    P.send = function (this: XMLHttpRequest & { __url?: string }, corpo) {
      if (this.__url?.includes('/anexos?')) w.__xhrs.push({ xhr: this, total: corpo instanceof Blob ? corpo.size : 1 });
      return original.call(this, corpo);
    };
  });
  await page.goto(caminho);
  if (caminho.endsWith('/reservas')) await expect(page.getByTestId('reserva-hotel')).toBeVisible();
  await esperarLeitura(page);
  return { m, envios };
}

/** Escolhe arquivos no campo da reserva, que é aberta no painel. */
export async function anexar(page: Page, id: string, ...nomes: string[]): Promise<void> {
  await abrirReserva(page, id);
  await expect(page.getByTestId(`anexar-${id}`)).toBeEnabled();
  await page.getByTestId(`anexar-${id}`).setInputFiles(nomes.map(arquivo));
}

/** Solta arquivos do disco no meio do alvo, com o mouse do navegador (só no Chromium): não atravessa o que está por cima. */
export async function soltarNoMeio(page: Page, testid: string, ...nomes: string[]): Promise<void> {
  const files = nomes.map((n) => {
    const caminho = test.info().outputPath(n);
    writeFileSync(caminho, arquivo(n).buffer);
    return caminho;
  });
  const alvo = page.getByTestId(testid).first();
  await alvo.scrollIntoViewIfNeeded();
  const r = (await alvo.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const data = { items: [], files, dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const)
    await cdp.send('Input.dispatchDragEvent', { type, x: r.x + r.width / 2, y: r.y + r.height / 2, data });
  await cdp.detach();
}

export const nomesDe = (m: MundoF03, id: string) => m.porId(id)!.anexos.map((a) => a.nome);

/** Fecha o detalhe aberto: numa tela estreita, ele cobre o resto. */
export async function fecharPainel(page: Page): Promise<void> {
  if (await page.getByTestId('fechar-detalhe').isVisible()) await page.getByTestId('fechar-detalhe').click();
}
/** Vai à seção da viagem aberta, também onde a barra lateral abre por um botão. */
export async function irA(page: Page, secao: string): Promise<void> {
  await fecharPainel(page);
  if (await page.getByTestId('trocar-viagem').isVisible()) await page.getByTestId('trocar-viagem').click();
  await page.getByTestId(`aba-${secao}`).click();
  await expect(page).toHaveURL(new RegExp(`/${secao}$`));
  await expect(page.locator('dialog[open]')).toHaveCount(0);
}
export async function irAViagem(page: Page, id: string, nome: string): Promise<void> {
  await fecharPainel(page);
  await escolherViagem(page, id);
  await expect(page.getByTestId('titulo-viagem')).toHaveText(nome);
  await esperarLeitura(page);
}
export async function tocarEmSair(page: Page): Promise<void> {
  await fecharPainel(page);
  await abrirConta(page);
  await page.getByTestId('sair').click();
}
