import type { Page, TestInfo } from '@playwright/test';
import { abrirIphone, abrirLugares, barra, compartilhar, D, J, type MundoF10 } from './f10-apoio';
import { ROTEIRO } from './f12-apoio';
import { ERRO_404, type Resp, type ViagemSim } from './f14-tela-apoio';
import { esperarLeitura } from './f16-navegar';

// F12, PR 3a: a cena dos trechos, a mesma no iPhone e no computador. Tudo inventado; 0,01 grau de latitude dá 1,33 km a pé
// (já com o × 1,2), ou "cerca de 20 min".

export type Tela = 'iPhone' | 'computador';
export const telaDe = (info: TestInfo): Tela => (info.project.name === 'desktop' ? 'computador' : 'iPhone');
/** O n-ésimo dia da cena, a partir de 0. No iPhone, "hoje" é o dia 0. */
export const diaDe = (tela: Tela, n: number) => (tela === 'iPhone' ? J(15 + n) : D(7 + n));

export const LNG = -45.6;
export const norte = (lat: number) => ({ lat, lng: LNG });
export const CAFE = 'Café Exemplo, Rua Exemplo 12, 1234 Cidade';
export const MUSEU = 'Museu Exemplo, Rua Exemplo 30, 1234 Cidade';

export interface Cena {
  m: MundoF10;
  /** Lugar com o ponto exato. */
  exato(id: string, nome: string, lat: number, dias: number[]): void;
  /** Lugar só com nome e endereço e, se a busca achou, o ponto aproximado. */
  porTexto(id: string, nome: string, texto: string, dias: number[], lat?: number): void;
  reserva(
    id: string,
    tipo: string,
    inicio: [dia: number, hora: string],
    mais?: Partial<Omit<Parameters<MundoF10['reserva']>[2], 'inicio' | 'fim'>> & { fim?: [dia: number, hora: string] },
  ): void;
  ordem(n: number, ids: string): void;
}

/** Abre o Roteiro da tela só com o que `montar` puser. */
export async function abrirTrechos(page: Page, tela: Tela, montar: (c: Cena) => void): Promise<MundoF10> {
  let proximo = 0x500;
  const id = () => `0x${(proximo++).toString(16)}:0x7`;
  const fuso = tela === 'iPhone' ? 'America/Sao_Paulo' : 'Europe/London';
  const mais = (m: MundoF10, v: ViagemSim) => {
    const ana = m.pessoas.get('ana')!;
    m.reservas = [];
    m.lugares = [];
    const dias = (l: number[]) => l.map((n) => diaDe(tela, n));
    const ponta = ([n, hora]: [number, string]) => ({ local: `${diaDe(tela, n)}T${hora}`, fuso });
    montar({
      m,
      exato: (i, nome, lat, d) =>
        void m.lugar(v, ana, { id: i, nome, mapsLink: barra(id(), nome, lat, LNG), dias: dias(d) }),
      porTexto: (i, nome, texto, d, lat) =>
        void m.lugar(v, ana, {
          id: i,
          nome,
          mapsLink: compartilhar(id(), texto),
          dias: dias(d),
          ...(lat === undefined ? {} : { pontoAproximado: norte(lat) }),
        }),
      reserva: (i, tipo, inicio, { fim, ...resto } = {}) =>
        void m.reserva(v, ana, {
          id: i,
          tipo,
          titulo: i,
          ...resto,
          inicio: ponta(inicio),
          ...(fim ? { fim: ponta(fim) } : {}),
        }),
      ordem: (n, ids) => void ((m.ordens.v1 ??= {})[diaDe(tela, n)] = { itens: ids.split(' '), rev: 1 }),
    });
  };
  const { m } =
    tela === 'iPhone' ? await abrirIphone(page, { mais }) : await abrirLugares(page, { caminho: ROTEIRO, mais });
  await esperarLeitura(page);
  return m;
}

// ---------- Tempo de transporte (PR 3b) ----------

export const LER_TEMPOS = /^GET \/api\/viagens\/[^/]+\/trechos$/;
export const PEDIR_TEMPO = /^POST \/api\/viagens\/[^/]+\/trechos$/;
/** Minutos (null: sem rota), o motivo do 202, ou uma resposta inteira. */
export type TempoSim = number | null | 'trecho' | 'falhou' | 'servico' | { resp: Resp };

/**
 * A API dos tempos por cima da simulação, pela seção "API (3b)" da spec: o `GET` traz os gravados, e cada `POST` grava o que
 * `responder` disser do par ("a>b"). Chame dentro de `montar`, antes de a página abrir.
 */
export function simularTempos(m: MundoF10, responder: (par: string, vez: number) => TempoSim) {
  const gravados: Record<string, number | null> = {};
  const pares: string[] = [];
  const ponto = (id: string) => {
    const i = m.lugarPorId(id) ?? m.porId(id);
    const p = i?.ponto ?? i?.pontoAproximado;
    return p && [p.lat, p.lng].map((n) => n.toFixed(4)).join();
  };
  /** A chave do trecho como a API a devolve, com os pontos de agora. */
  const chave = (de: string, para: string) => `${ponto(de)};${ponto(para)}`;
  const antes = m.responder.bind(m);
  m.responder = (metodo, caminho, corpo, req) => {
    const pedido = `${metodo} ${caminho}`;
    const pedindo = PEDIR_TEMPO.test(pedido);
    if (!pedindo && !LER_TEMPOS.test(pedido)) return antes(metodo, caminho, corpo, req);
    // As recusas, na ordem da API de verdade: sessão, corpo, viagem, item, ponto (f10-contrato.passkey.spec.ts, P357).
    const erro = (status: number, codigo: string): Resp => ({ status, json: { erro: codigo } });
    if (!m.eu) return erro(401, 'sem_sessao');
    const { de, para } = (corpo ?? {}) as { de: string; para: string };
    if (pedindo && (typeof de !== 'string' || typeof para !== 'string')) return erro(400, 'corpo_invalido');
    const v = m.viagemPorId(caminho.split('/')[3]!);
    if (!v?.ativos.includes(m.eu.id)) return ERRO_404;
    if (!pedindo) return { status: 200, json: { ...gravados } };
    if ([de, para].some((id) => (m.lugarPorId(id) ?? m.porId(id))?.viagemId !== v.id)) return ERRO_404;
    if (!ponto(de) || !ponto(para)) return erro(400, 'sem_ponto');
    const k = chave(de, para);
    pares.push(`${de}>${para}`);
    if (k in gravados) return { status: 200, json: { chave: k, minutos: gravados[k] } };
    const r = responder(`${de}>${para}`, pares.length);
    if (typeof r === 'string') return { status: 202, json: { estado: 'aguarde', motivo: r } };
    if (typeof r === 'object' && r !== null) return r.resp;
    gravados[k] = r;
    return { status: 200, json: { chave: k, minutos: r } };
  };
  return { gravados, pares, chave };
}

/** Um dia com todos os casos da linha; os ids já estão na ordem do dia. */
export const DIA_CHEIO = 'praca cafe trem farol mirante deque museu longe perto compra feira';
export const diaCheio = (c: Cena) => {
  c.exato('praca', 'Praça Exemplo', 12.3, [0]);
  c.porTexto('cafe', 'Café Exemplo', CAFE, [0], 12.31);
  c.reserva('trem', 'trem', [0, '14:00'], {
    titulo: 'Trem Exemplo',
    origem: 'Estação Exemplo Norte',
    destino: 'Estação Exemplo Sul',
  });
  c.exato('farol', 'Farol Exemplo', 12.5, [0]);
  c.exato('mirante', 'Mirante Exemplo', 12.55, [0]);
  c.exato('deque', 'Deque Exemplo', 12.5505, [0]);
  c.porTexto('museu', 'Museu Exemplo', MUSEU, [0]);
  c.exato('longe', 'Serra Exemplo', 14.5, [0]);
  c.exato('perto', 'Largo Exemplo', 12.55, [0]);
  c.reserva('compra', 'outro', [0, '20:00'], { titulo: 'Compra Exemplo' });
  c.reserva('feira', 'evento', [0, '21:00'], { titulo: 'Feira Exemplo', origem: 'Parque Exemplo' });
  c.ordem(0, DIA_CHEIO);
};

export const trecho = (page: Page, dia: string, n: number) => page.getByTestId(`trecho-${dia}-${n}`);

/** As linhas do dia: posição, texto e [origem, destino, modo] do link (null: sem link). */
export const linhas = (page: Page, dia: string) =>
  page.locator(`[data-testid^="trecho-${dia}-"]`).evaluateAll((es) =>
    es.map((e) => {
      const href = e.getAttribute('href');
      const q = href ? new URL(href).searchParams : null;
      return [
        Number((e as HTMLElement).dataset.testid!.split('-').at(-1)),
        /cerca de [\d,]+ (?:min a pé|min de transporte|km)|Ver rota/.exec(e.textContent)?.[0] ?? e.textContent,
        q && [q.get('origin'), q.get('destination'), q.get('travelmode')],
      ];
    }),
  );
