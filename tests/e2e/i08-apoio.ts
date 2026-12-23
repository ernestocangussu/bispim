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

interface Gravado {
  /** O alto da folha aberta, a cada quadro e a cada mudança na página. */
  topos: number[];
  /** As durações de animação em curso, na folha ou no fundo escurecido. */
  duracoes: number[];
  /** As animações que movem a folha. */
  animacoes: {
    duracao: number;
    /** O alto da folha em cinco momentos da animação, do começo ao fim. */
    percurso: number[];
    /** Quanto ela durou, em ms, desde o toque ou a tecla que a pediu. Se chegou ao fim, não é menos que `duracao`. */
    viveu: number;
  }[];
}

/**
 * Anota por onde a folha passa. O navegador lento pode não desenhar nenhum quadro nos 0,3 s da animação (P309): por isso
 * a medida vem também de cada mudança na página, e o percurso, da própria animação, levada a cada momento e devolvida.
 */
export async function gravar(page: Page): Promise<() => Promise<Gravado>> {
  await page.evaluate(() => {
    const w = window as unknown as { __i08: Gravado & { olhar: () => void } };
    const g: typeof w.__i08 = { topos: [], duracoes: [], animacoes: [], olhar };
    const vistas = new Set<Animation>();
    const seguidas = new Map<Animation, { desde: number; nota: Gravado['animacoes'][number] }>();
    let pedido: number | null = null;
    w.__i08 = g;
    function olhar() {
      const e = document.querySelector('dialog[open] > :first-child');
      const emCurso = document.getAnimations();
      const agora = performance.now();
      for (const [a, { desde, nota }] of seguidas) {
        nota.viveu = a.playState === 'finished' ? Math.max(agora - desde, nota.duracao) : agora - desde;
        if (!emCurso.includes(a)) seguidas.delete(a);
      }
      if (!e) return;
      const alto = () => e.getBoundingClientRect().top;
      g.topos.push(alto());
      for (const a of emCurso) {
        const efeito = a.effect as KeyframeEffect | null;
        const ms = Number(efeito?.getComputedTiming().activeDuration);
        if (!(ms > 1) || (efeito?.target !== e && efeito?.target !== e.parentElement)) continue;
        g.duracoes.push(ms);
        const fim = Number(efeito.getComputedTiming().endTime);
        if (vistas.has(a) || a.playState !== 'running' || !Number.isFinite(fim)) continue;
        vistas.add(a);
        const antes = a.currentTime ?? 0;
        const percurso = [0.1, 0.25, 0.5, 0.75, 0.99].map((parte) => {
          a.currentTime = fim * parte;
          return alto();
        });
        a.currentTime = antes;
        // A do fundo escurecido não move a folha.
        if (percurso.every((y) => y === percurso[0])) continue;
        const nota = { duracao: fim, percurso, viveu: 0 };
        g.animacoes.push(nota);
        seguidas.set(a, { desde: pedido ?? agora, nota });
      }
    }
    // Antes de o app ouvir: a demora dele não encurta o tempo medido.
    for (const tipo of ['click', 'keydown', 'touchend'])
      window.addEventListener(tipo, () => (pedido = performance.now()), { capture: true });
    const mudancas = new MutationObserver(() => {
      if (w.__i08 === g) olhar();
      else mudancas.disconnect();
    });
    mudancas.observe(document, { attributes: true, childList: true, subtree: true });
    const quadro = () => {
      if (w.__i08 !== g) return;
      olhar();
      requestAnimationFrame(quadro);
    };
    quadro();
  });
  return () =>
    page.evaluate(() => {
      const g = (window as unknown as { __i08: Gravado & { olhar: () => void } }).__i08;
      g.olhar();
      return { topos: g.topos, duracoes: g.duracoes, animacoes: g.animacoes };
    });
}

/** A última animação que moveu a folha; sem nenhuma, um percurso vazio. */
export const ultima = (g: Gravado) => g.animacoes.at(-1) ?? { duracao: Infinity, percurso: [], viveu: 0 };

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
