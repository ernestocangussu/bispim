import type { CDPSession, Locator, Page } from '@playwright/test';
import { simularF03, type MundoF03 } from './f03-tela-apoio';
import { pdf, PNG } from './f16-anexos-apoio';
import { recuperacaoSimulada } from './f16-apoio';
import { abrirConta, esperarLeitura, esperarParada } from './f16-navegar';
import { expect } from './helpers';

// I08: cena, medidas e toques dos testes da folha que se arrasta. A folha se mede pelo primeiro filho do <dialog> (Interface).

const DIA = { local: '2027-01-12T10:00', fuso: 'America/Sao_Paulo' };

/** Ana criou a Praia, com Bia, e a Serra. Na Praia, 20 passeios: r8 cabe na tela e tem anexos; r9 é longo e rola; r10 é um traslado com telefone. */
export async function montar(page: Page, caminho = '/viagens/praia/reservas'): Promise<MundoF03> {
  const m = await simularF03(page, (m) => {
    const ana = m.pessoa('Ana', 'ana');
    const bia = m.pessoa('Bia', 'bia');
    const v = m.viagem({ id: 'praia', nome: 'Praia', criador: ana, outros: [bia] });
    m.viagem({ id: 'serra', nome: 'Serra', criador: ana });
    for (let i = 1; i <= 20; i++)
      m.reserva(v, ana, {
        id: `r${i}`,
        titulo: `Passeio ${i}`,
        tipo: i === 10 ? 'traslado' : 'evento',
        telefone: i === 10 ? '+55 11 5550-0100' : null,
        localizador: 'ABC123',
        detalhes: i === 9 ? 'Linha inventada\n'.repeat(80) : 'Levar água.',
        inicio: DIA,
      });
    m.anexo(m.porId('r8')!, ana, 'bilhete.pdf', pdf({ paginas: 4 }));
    m.anexo(m.porId('r8')!, ana, 'mapa.png', PNG);
    m.entrarComo(ana);
  });
  await recuperacaoSimulada(page);
  await page.goto(caminho);
  await esperarLeitura(page);
  return m;
}

export const detalhe = (page: Page) => page.getByTestId('detalhe-reserva');
export const folha = (page: Page) => page.getByTestId('folha');
export const caixaDe = (alvo: Locator) => alvo.locator('> :first-child');
/** Alto da folha na tela, sem arredondar. */
export const topo = (alvo: Locator) => caixaDe(alvo).evaluate((e) => e.getBoundingClientRect().top);
export const altura = (alvo: Locator) => caixaDe(alvo).evaluate((e) => e.getBoundingClientRect().height);

export async function abrirReserva(page: Page, id: string): Promise<Locator> {
  await page.getByTestId(`abrir-reserva-${id}`).evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await page.getByTestId(`abrir-reserva-${id}`).click();
  await expect(detalhe(page)).toBeVisible();
  await esperarParada(page);
  return detalhe(page);
}

/** As três folhas com alça: como abrir, o X e onde o foco volta. */
export const FOLHAS = [
  {
    nome: 'detalhe da reserva',
    abrir: (p: Page) => abrirReserva(p, 'r8'),
    x: 'fechar-detalhe',
    foco: 'abrir-reserva-r8',
  },
  {
    nome: 'Suas viagens',
    async abrir(p: Page) {
      await p.getByTestId('trocar-viagem').click();
      await expect(folha(p).getByTestId('ver-todas')).toBeVisible();
      await esperarParada(p);
      return folha(p);
    },
    x: 'fechar-folha',
    foco: 'trocar-viagem',
  },
  {
    nome: 'Sua conta',
    async abrir(p: Page) {
      await abrirConta(p);
      return folha(p);
    },
    x: 'fechar-folha',
    foco: 'abrir-conta',
  },
] as const;

/** Endereço, tamanho do histórico e foco, para comparar um jeito de fechar com outro. */
export const estado = (page: Page) =>
  page.evaluate(() => ({
    endereco: location.pathname + location.search,
    historico: history.length,
    foco: document.activeElement?.closest<HTMLElement>('[data-testid]')?.dataset.testid ?? 'perdido',
  }));

export async function sumiu(page: Page): Promise<void> {
  await expect(page.locator('dialog[open]')).toHaveCount(0);
}
/** A folha voltou ao lugar e continua aberta. */
export async function voltou(alvo: Locator, t: number, onde = ''): Promise<void> {
  await expect
    .poll(async () => Math.abs((await topo(alvo)) - t), { message: `${onde}: volta ao lugar` })
    .toBeLessThan(1);
  await esperarParada(alvo.page());
  await expect(alvo, `${onde}: continua aberta`).toBeVisible();
  expect(Math.abs((await topo(alvo)) - t), `${onde}: parada no lugar`).toBeLessThan(1);
}

/** Anota, a cada quadro, o alto da folha aberta (null: nenhuma aberta) e as durações de animação em curso. */
export async function gravar(page: Page): Promise<() => Promise<{ topos: number[]; duracoes: number[] }>> {
  await page.evaluate(() => {
    const w = window as unknown as { __i08: { topos: number[]; duracoes: number[] } };
    w.__i08 = { topos: [], duracoes: [] };
    const g = w.__i08;
    const olhar = () => {
      if (w.__i08 !== g) return;
      const e = document.querySelector('dialog[open] > :first-child');
      if (e) {
        g.topos.push(e.getBoundingClientRect().top);
        for (const a of document.getAnimations()) {
          const alvo = (a.effect as KeyframeEffect | null)?.target;
          const ms = Number(a.effect?.getComputedTiming().activeDuration);
          if (ms > 1 && (alvo === e || alvo === e.parentElement)) g.duracoes.push(ms);
        }
      }
      requestAnimationFrame(olhar);
    };
    olhar();
  });
  return () => page.evaluate(() => (window as unknown as { __i08: { topos: number[]; duracoes: number[] } }).__i08);
}

const espera = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/**
 * Um dedo de verdade, pelo Chromium (CDP): rola a página, como o de uma pessoa. Cada evento leva a sua hora. No deslize
 * rápido ela é marcada aqui, a 16 ms de distância: sem isso, a velocidade dependeria da demora do Mac ou do CI.
 */
export class Dedo {
  x = 0;
  y = 0;
  private hora = 0;
  private rapido = false;
  constructor(private readonly cdp: CDPSession) {}
  static async em(page: Page): Promise<Dedo> {
    return new Dedo(await page.context().newCDPSession(page));
  }
  evento(
    type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
    pontos: { x: number; y: number; id: number }[],
  ) {
    this.hora = this.rapido ? this.hora + 0.016 : Date.now() / 1000;
    return this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pontos, timestamp: this.hora });
  }
  async desce(x: number, y: number): Promise<void> {
    [this.x, this.y, this.rapido] = [x, y, false];
    await this.evento('touchStart', [{ x, y, id: 1 }]);
  }
  /** Anda devagar, em 10 passos com pausa; ou `rapido`, em passos de 16 ms, até soltar. */
  async anda(dx: number, dy: number, passos = 10, rapido = false): Promise<void> {
    const [x, y] = [this.x, this.y];
    this.rapido = rapido;
    for (let i = 1; i <= passos; i++) {
      [this.x, this.y] = [x + (dx * i) / passos, y + (dy * i) / passos];
      await this.evento('touchMove', [{ x: this.x, y: this.y, id: 1 }]);
      if (!rapido) await espera(8);
    }
  }
  sobe() {
    return this.evento('touchEnd', []);
  }
  /** Para o dedo antes de soltar: a velocidade ao soltar fica zero. */
  async paraESobe(): Promise<void> {
    await espera(150);
    this.rapido = false;
    await this.sobe();
  }
  async toca(alvo: Locator): Promise<void> {
    const [x, y] = await meio(alvo);
    await this.desce(x, y);
    await this.sobe();
  }
}
export async function meio(alvo: Locator): Promise<[number, number]> {
  const b = (await alvo.boundingBox())!;
  return [b.x + b.width / 2, b.y + b.height / 2];
}
/** Um ponto sobre a alça. */
export const naAlca = async (alvo: Locator): Promise<[number, number]> => {
  const b = (await caixaDe(alvo).boundingBox())!;
  return [b.x + b.width / 2, b.y + 9];
};

/** Toque fabricado, para o WebKit (o Playwright não gera toque real nele): não rola nada, só avisa quem ouve. */
export async function toqueFabricado(
  page: Page,
  x: number,
  y: number,
  dys: number[],
  pausaFinal: number,
): Promise<void> {
  await page.evaluate(
    async ({ x, y, dys, pausaFinal }) => {
      const alvo = document.elementFromPoint(x, y)!;
      const manda = (tipo: string, y: number) => {
        const ts = [
          { identifier: 1, target: alvo, clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y },
        ];
        const e = new Event(tipo, { bubbles: true, cancelable: true });
        const ativos = tipo === 'touchend' ? [] : ts;
        Object.assign(e, { touches: ativos, targetTouches: ativos, changedTouches: ts });
        alvo.dispatchEvent(e);
      };
      const espera = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
      manda('touchstart', y);
      for (const dy of dys) {
        await espera(16);
        manda('touchmove', y + dy);
      }
      await espera(pausaFinal);
      manda('touchend', y + (dys.at(-1) ?? 0));
    },
    { x, y, dys, pausaFinal },
  );
}

/** Pelos pixels de um pedaço da tela: a cor média e, em cada canal, o valor mais escuro. */
export async function cor(
  page: Page,
  clip: { x: number; y: number; width: number; height: number },
): Promise<{ media: number[]; minimo: number[] }> {
  const foto = (await page.screenshot({ clip })).toString('base64');
  // Numa página limpa: a CSP do app não deixa ler a imagem.
  const limpa = await page.context().newPage();
  try {
    return await limpa.evaluate(async (foto) => {
      const bytes = Uint8Array.from(atob(foto), (c) => c.charCodeAt(0));
      const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const g = new OffscreenCanvas(img.width, img.height).getContext('2d')!;
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, img.width, img.height).data;
      const soma = [0, 0, 0];
      const minimo = [255, 255, 255];
      for (let i = 0; i < d.length; i++) {
        const canal = i % 4;
        if (canal === 3) continue;
        soma[canal]! += d[i]!;
        minimo[canal] = Math.min(minimo[canal]!, d[i]!);
      }
      return { media: soma.map((s) => s / (d.length / 4)), minimo };
    }, foto);
  } finally {
    await limpa.close();
  }
}
