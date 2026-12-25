import { writeFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { linkDoLugar, simularF03, type MundoF03 } from './f03-tela-apoio';
import { recuperacaoSimulada } from './f16-apoio';
import { esperarLeitura, esperarParada } from './f16-navegar';
import { RESERVAS } from './f16-texto-apoio';
import { expect, test } from './helpers';

// F16, PR 3d: a cena e as peças dos testes do painel da reserva no /admin. API simulada; tudo inventado.

export const NOTAS = Array.from({ length: 40 }, (_, i) => `Linha ${i + 1} das notas.`).join('\n');
const dois = (n: number) => String(n).padStart(2, '0');

/**
 * A viagem Praia (v1), da Ana, com a Bia, e a Serra (v2). Na Praia, 24 reservas em 8 dias, 3 por dia, na ordem da lista:
 * `r01` a `r24`. `r11` e `r12` têm notas compridas. `r10` tem todos os campos e dois anexos. `r12` é da Bia; o resto, da
 * Ana. `r14` tem link do Maps. `solta` é a única do dia 19, e `fora` fica depois do fim da viagem. Conectada: a Ana, ou `eu`.
 */
export async function abrirLista(
  page: Page,
  o: { eu?: 'ana' | 'bia'; largura?: number; altura?: number; caminho?: string; mais?: (m: MundoF03) => void } = {},
): Promise<MundoF03> {
  await page.setViewportSize({ width: o.largura ?? 1280, height: o.altura ?? 800 });
  const m = await simularF03(page, (m) => {
    const ana = m.pessoa('Ana', 'ana');
    const bia = m.pessoa('Bia', 'bia');
    const v = m.viagem({ id: 'v1', nome: 'Praia', criador: ana, outros: [bia] });
    m.viagem({ id: 'v2', nome: 'Serra', criador: ana, outros: [bia] });
    const em = (local: string) => ({ local, fuso: 'Europe/London' });
    for (let i = 1; i <= 24; i++) {
      const dia = 10 + Math.floor((i - 1) / 3);
      const base = {
        id: `r${dois(i)}`,
        titulo: `Reserva ${dois(i)}`,
        inicio: em(`2027-01-${dia}T${dois(9 + ((i - 1) % 3) * 4)}:00`),
      };
      if (i === 10) {
        const r = m.reserva(v, ana, {
          ...base,
          tipo: 'trem',
          fim: em(`2027-01-${dia}T11:30`),
          origem: 'Estação Norte',
          destino: 'Estação Sul',
          localizador: 'ABC123',
          detalhes: 'Vagão silencioso',
          empresa: 'Trens Exemplo',
          numero: 'TX 42',
          pessoas: ['bia'],
        });
        m.anexo(r, ana, 'bilhete.pdf', Buffer.from('%PDF-1.4 bilhete'));
        m.anexo(r, ana, 'mapa.png', Buffer.from('mapa'));
      } else if (i === 14)
        m.reserva(v, ana, {
          ...base,
          tipo: 'hospedagem',
          origem: 'Hotel Exemplo',
          mapsLink: linkDoLugar('Hotel Exemplo', 12.3456, -45.6789),
        });
      else
        m.reserva(v, i === 12 ? bia : ana, {
          ...base,
          tipo: 'outro',
          detalhes: i === 11 || i === 12 ? NOTAS : null,
        });
    }
    m.reserva(v, ana, { id: 'solta', tipo: 'outro', titulo: 'Reserva solta', inicio: em('2027-01-19T10:00') });
    m.reserva(v, ana, { id: 'fora', tipo: 'outro', titulo: 'Reserva fora', inicio: em('2027-01-25T10:00') });
    m.entrarComo(o.eu === 'bia' ? bia : ana);
    o.mais?.(m);
  });
  await recuperacaoSimulada(page, true);
  await page.goto(o.caminho ?? RESERVAS);
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
  await esperarLeitura(page);
  return m;
}

export const painel = (page: Page) => page.getByTestId('painel-reserva');
export const linha = (page: Page, id: string) => page.getByTestId(`reserva-${id}`);
export const aberta = (page: Page) => new URL(page.url()).searchParams.get('reserva');

/** Altura da reserva na janela: é a medida da rolagem (esclarecimento 1 do 3d). */
export async function altura(page: Page, id: string): Promise<number> {
  await esperarParada(page);
  return linha(page, id).evaluate((e) => e.getBoundingClientRect().top);
}
/** Rola a lista até a reserva ficar no meio da janela e devolve a altura dela. */
export async function rolarAte(page: Page, id: string): Promise<number> {
  await linha(page, id).evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
  return altura(page, id);
}
export async function naMesmaAltura(page: Page, id: string, esperada: number, quando: string): Promise<void> {
  await expect
    .poll(async () => Math.abs((await altura(page, id)) - esperada), `${id} na mesma altura ${quando} (diferença)`)
    .toBeLessThanOrEqual(2);
}

/** O conteúdo do painel que rola: posição depois de ir até `para` (ou só a atual). Lança erro se nada rola. */
export async function rolagemDoPainel(page: Page, para?: number): Promise<number> {
  return painel(page).evaluate((p, para) => {
    const cadeia: Element[] = [p, ...p.querySelectorAll('*')];
    for (let e = p.parentElement; e; e = e.parentElement) cadeia.push(e);
    const rola = (e: Element) => e === document.scrollingElement || /auto|scroll/.test(getComputedStyle(e).overflowY);
    const area = cadeia.find((e) => rola(e) && e.scrollHeight > e.clientHeight + 20);
    if (!area) throw new Error('nada rola no painel');
    if (para !== undefined) area.scrollTop = Math.min(para, area.scrollHeight);
    return Math.round(area.scrollTop);
  }, para);
}

/** Letra a 200% ou normal, pela raiz, como nos outros testes de letra. */
export async function letra(page: Page, porcento: 100 | 200): Promise<void> {
  await page.evaluate(
    (px) => document.documentElement.style.setProperty('font-size', `${px}px`, 'important'),
    (16 * porcento) / 100,
  );
  // A largura útil é lida de novo quando a janela muda, como quando a pessoa muda a letra no navegador.
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
}

export const arquivo = (name: string) => ({
  name,
  mimeType: name.endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream',
  buffer: Buffer.from(`%PDF-1.4 ${name}`),
});
/** Solta arquivos do disco no meio do alvo, com o mouse do navegador (só no Chromium). */
export async function soltarArquivos(page: Page, alvo: Locator, ...nomes: string[]): Promise<void> {
  const files = nomes.map((n) => {
    const caminho = test.info().outputPath(n);
    writeFileSync(caminho, `%PDF-1.4 ${n}`);
    return caminho;
  });
  await alvo.scrollIntoViewIfNeeded();
  const r = (await alvo.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const data = { items: [], files, dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const)
    await cdp.send('Input.dispatchDragEvent', { type, x: r.x + r.width / 2, y: r.y + r.height / 2, data });
  await cdp.detach();
}
export const nomesDe = (m: MundoF03, id: string) => m.porId(id)!.anexos.map((a) => a.nome);
