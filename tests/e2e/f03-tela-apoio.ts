import { createHash, randomUUID } from 'node:crypto';
import type { Page, Request } from '@playwright/test';
import { ERRO_404, idRuim, Mundo, type Pessoa, type Resp, type ViagemSim } from './f14-tela-apoio';

// F03, telas: a API de reservas e anexos simulada com estado, por cima da API simulada da F14 (o WebKit do Playwright
// não simula passkey). Segue a seção "API" da spec da F03 (e, nos campos de transporte, a da F17). O servidor de verdade está em f03-anexos.passkey.spec.ts e,
// pela API, em tests/unit/f03-*.

export interface Ponta {
  local: string;
  fuso: string;
}
export interface AnexoSim {
  id: string;
  nome: string;
  tipo: string;
  tamanho: number;
  bytes: Buffer;
  enviadoPor: string;
}
export interface ReservaSim {
  id: string;
  viagemId: string;
  criadoPor: string;
  tipo: string;
  titulo: string;
  inicio: Ponta & { utc: number };
  fim: (Ponta & { utc: number }) | null;
  origem: string | null;
  destino: string | null;
  localizador: string | null;
  detalhes: string | null;
  /** F08: o link do Google Maps e o pino lido dele. */
  mapsLink: string | null;
  ponto: { lat: number; lng: number } | null;
  /** F08, PR 2: nome e endereço do lugar da busca (link sem coordenadas); com ele, `ponto` é null. */
  lugarMaps: string | null;
  /** F10, PR 3: o ponto que a busca achou; null até ela achar. */
  pontoAproximado: { lat: number; lng: number } | null;
  /** F17, PR 1: campos de transporte. */
  empresa: string | null;
  numero: string | null;
  telefone: string | null;
  pessoas: string[];
  anexos: AnexoSim[];
  /** F17, PR 3: a versão (o `atualizado_em`); o PATCH só grava com a versão atual. */
  versao: number;
}

export const TIPOS_RESERVA = [
  'voo',
  'trem',
  'onibus',
  'traslado',
  'hospedagem',
  'evento',
  'atracao',
  'restaurante',
  'outro',
] as const;
export const CONTENT_TYPE: Record<string, string> = {
  pdf: 'application/pdf',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  pkpass: 'application/vnd.apple.pkpass',
};
const EXTENSAO: Record<string, string> = {
  pdf: 'pdf',
  jpg: 'jpeg',
  jpeg: 'jpeg',
  png: 'png',
  webp: 'webp',
  heic: 'heic',
  pkpass: 'pkpass',
};
export const MIB = 1024 * 1024;

/** Deslocamento (ms) do fuso no instante `t`. */
function deslocamento(fuso: string, t: number): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: fuso,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(t)
      .map((x) => [x.type, x.value]),
  );
  return Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!) - t;
}

/** Conversão independente da do app: AAAA-MM-DD(THH:MM) no fuso → ms UTC; null = inválido. */
export function utcDe(local: string, fuso: string): number | 'hora_inexistente' | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(local);
  if (!m) return null;
  try {
    new Intl.DateTimeFormat('en', { timeZone: fuso });
  } catch {
    return null;
  }
  const [a, me, d, h = '00', mi = '00'] = m.slice(1);
  const alvo = Date.UTC(+a!, +me! - 1, +d!, +h, +mi);
  const x = new Date(alvo);
  if (x.getUTCFullYear() !== +a! || x.getUTCMonth() !== +me! - 1 || x.getUTCDate() !== +d! || +h > 23 || +mi > 59)
    return null;
  // As duas leituras possíveis; a primeira (a menor) que bate com o relógio local.
  const candidatos = [alvo - deslocamento(fuso, alvo - 36e5 * 14), alvo - deslocamento(fuso, alvo + 36e5 * 14)]
    .filter((t) => t + deslocamento(fuso, t) === alvo)
    .sort((p, q) => p - q);
  return candidatos[0] ?? 'hora_inexistente';
}

/**
 * I09: o que está fora da viagem. Pela spec, e não pelo código do app. Início num dia da viagem; fim até o último dia, ou
 * até o dia seguinte no transporte. Com `gravada`, a data que já estava fora e não mudou de dia não conta.
 */
type DatasSim = Pick<ReservaSim, 'tipo' | 'inicio' | 'fim'>;
export function foraDaViagemSim(
  v: Pick<ViagemSim, 'dataInicio' | 'dataFim'>,
  nova: DatasSim,
  gravada?: DatasSim,
): 'inicio_fora_da_viagem' | 'fim_fora_da_viagem' | null {
  const dia = (p: Ponta | null | undefined) => p?.local.slice(0, 10) ?? null;
  const limite = (tipo: string) =>
    ['voo', 'trem', 'onibus', 'traslado'].includes(tipo)
      ? new Date(Date.parse(`${v.dataFim}T00:00:00Z`) + 864e5).toISOString().slice(0, 10)
      : v.dataFim;
  const ini = dia(nova.inicio)!;
  if ((ini < v.dataInicio || ini > v.dataFim) && dia(gravada?.inicio) !== ini) return 'inicio_fora_da_viagem';
  const fim = dia(nova.fim);
  if (fim === null || fim <= limite(nova.tipo)) return null;
  return gravada && dia(gravada.fim) === fim && fim > limite(gravada.tipo) ? null : 'fim_fora_da_viagem';
}

const erro = (status: number, codigo: string): Resp => ({ status, json: { erro: codigo } });
const OPCIONAIS = ['origem', 'destino', 'localizador', 'detalhes'] as const;
const MAX: Record<(typeof OPCIONAIS)[number], number> = { origem: 120, destino: 120, localizador: 40, detalhes: 2000 };
/** F17, "Regra por tipo": campos de transporte por tipo e limites. Pela spec, e não pelo código do app. */
const TRANSPORTE = ['empresa', 'numero', 'telefone'] as const;
type CampoTransporte = (typeof TRANSPORTE)[number];
const MAX_TRANSPORTE: Record<CampoTransporte, number> = { empresa: 80, numero: 20, telefone: 30 };
export function camposDoTipoSim(tipo: string): CampoTransporte[] {
  if (tipo === 'voo' || tipo === 'trem' || tipo === 'onibus') return ['empresa', 'numero'];
  if (tipo === 'traslado') return ['empresa', 'telefone'];
  return [];
}
/** Telefone: dígitos, espaço, +, (, ), - e .; o + só no começo; de 6 a 15 dígitos (F17, linkDeTelefone). */
function telefoneValido(t: string): boolean {
  if (!/^\+?[\d\s().-]+$/.test(t.trim())) return false;
  const n = t.replace(/\D/g, '').length;
  return n >= 6 && n <= 15;
}
const CAMPOS = new Set(['tipo', 'titulo', 'inicio', 'fim', 'pessoas', 'mapsLink', ...OPCIONAIS, ...TRANSPORTE]);

/** F08, "Regra por tipo". Pela spec, e não pelo código do app. */
export const COM_LINK_OBRIGATORIO = ['hospedagem', 'restaurante', 'atracao', 'evento'];
export const SEM_LINK = ['voo', 'trem', 'onibus', 'traslado'];
/** Link da barra de endereço do Google Maps, com o centro da tela (`@`) longe do pino (`!3d…!4d…`). */
export const linkDoLugar = (nome: string, lat: number, lng: number) =>
  `https://www.google.com/maps/place/${encodeURIComponent(nome).replaceAll('%20', '+')}/@${lat + 0.002},${lng - 0.002},17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d${lat}!4d${lng}!16s%2Fg%2F1?entry=ttu`;
export type LidoDoLink = Pick<ReservaSim, 'ponto' | 'lugarMaps'>;
/** Leitura do servidor simulado, independente da do app: só o que os testes de tela usam. */
export function lidoDe(link: string): LidoDoLink | string {
  if (/^https:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps)\//.test(link)) return 'link_curto';
  // F08, PR 2: o link longo do botão Compartilhar (maps.google.com?q=…), de pino solto ou de lugar da busca (com ftid).
  if (/^https:\/\/maps\.google\.com\/?\?/.test(link)) {
    const p = new URL(link).searchParams;
    const texto = p.get('q')?.trim() ?? '';
    const [, lat, lng] = /^(-?[\d.]+),(-?[\d.]+)$/.exec(texto) ?? [];
    if (lat && lng) return { ponto: { lat: +lat, lng: +lng }, lugarMaps: null };
    return texto && p.get('ftid') ? { ponto: null, lugarMaps: texto } : 'link_sem_lugar';
  }
  if (!/^https:\/\/(www\.|maps\.)?google\.com(\.br)?\/maps/.test(link)) return 'link_invalido';
  const pino = [...link.matchAll(/!3d(-?[\d.]+)!4d(-?[\d.]+)/g)].at(-1);
  return pino && !link.includes('/maps/dir/')
    ? { ponto: { lat: +pino[1]!, lng: +pino[2]! }, lugarMaps: null }
    : 'link_sem_lugar';
}

export class MundoF03 extends Mundo {
  reservas: ReservaSim[] = [];

  /** Reserva pronta no estado (sem passar pela API). */
  reserva(
    v: ViagemSim,
    autor: Pessoa,
    o: Partial<Omit<ReservaSim, 'inicio' | 'fim'>> & { inicio: Ponta; fim?: Ponta },
  ) {
    const ponta = (p: Ponta) => ({ ...p, utc: utcDe(p.local, p.fuso) as number });
    const lido = o.mapsLink ? (lidoDe(o.mapsLink) as LidoDoLink) : null;
    const r: ReservaSim = {
      id: o.id ?? randomUUID(),
      viagemId: v.id,
      criadoPor: autor.id,
      tipo: o.tipo ?? 'voo',
      titulo: o.titulo ?? 'Reserva',
      inicio: ponta(o.inicio),
      fim: o.fim ? ponta(o.fim) : null,
      origem: o.origem ?? null,
      destino: o.destino ?? null,
      localizador: o.localizador ?? null,
      detalhes: o.detalhes ?? null,
      mapsLink: o.mapsLink ?? null,
      ponto: o.ponto ?? lido?.ponto ?? null,
      lugarMaps: o.lugarMaps ?? lido?.lugarMaps ?? null,
      pontoAproximado: o.pontoAproximado ?? null,
      empresa: o.empresa ?? null,
      numero: o.numero ?? null,
      telefone: o.telefone ?? null,
      pessoas: o.pessoas ?? [],
      anexos: o.anexos ?? [],
      versao: o.versao ?? 1_000,
    };
    this.reservas.push(r);
    return r;
  }

  /** F17, PR 3: outra pessoa salvou a reserva agora (muda os campos e a versão, sem passar pela tela). */
  mudarPorOutra(id: string, campos: Partial<Omit<ReservaSim, 'id' | 'versao'>>): ReservaSim {
    const r = this.porId(id)!;
    Object.assign(r, campos);
    r.versao = this.proximaVersao(r);
    return r;
  }

  /** Sempre maior que a anterior, mesmo no mesmo milissegundo (F17, PR 3). */
  private proximaVersao(r: ReservaSim): number {
    return Math.max(Date.now(), r.versao + 1);
  }

  anexo(r: ReservaSim, autor: Pessoa, nome: string, bytes: Buffer | string = 'conteúdo'): AnexoSim {
    const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    const a = {
      id: randomUUID(),
      nome,
      tipo: EXTENSAO[nome.split('.').pop()!.toLowerCase()]!,
      tamanho: b.length,
      bytes: b,
      enviadoPor: autor.id,
    };
    r.anexos.push(a);
    return a;
  }

  porId(id: string): ReservaSim | undefined {
    return this.reservas.find((r) => r.id === id);
  }

  private podeEditar(v: ViagemSim, r: ReservaSim, eu: string): boolean {
    return v.criadorId === eu || (r.criadoPor === eu && v.ativos.includes(eu));
  }

  private item(v: ViagemSim, r: ReservaSim, eu: string) {
    const quem = (id: string) => ({ id, nome: this.pessoas.get(id)?.nome ?? 'Alguém', ativo: v.ativos.includes(id) });
    return {
      id: r.id,
      tipo: r.tipo,
      titulo: r.titulo,
      inicio: r.inicio,
      fim: r.fim,
      origem: r.origem,
      destino: r.destino,
      localizador: r.localizador,
      detalhes: r.detalhes,
      mapsLink: r.mapsLink,
      ponto: r.ponto,
      lugarMaps: r.lugarMaps,
      pontoAproximado: r.pontoAproximado,
      empresa: r.empresa ?? null,
      numero: r.numero ?? null,
      telefone: r.telefone ?? null,
      pessoas: r.pessoas.map(quem),
      criadoPor: quem(r.criadoPor),
      podeEditar: this.podeEditar(v, r, eu),
      anexos: r.anexos.map(({ id, nome, tipo, tamanho }) => ({ id, nome, tipo, tamanho })),
      versao: r.versao,
    };
  }

  /** Lista na ordem da API: início em UTC, dia todo antes de hora marcada, id. */
  ordenadas(v: ViagemSim): ReservaSim[] {
    return this.reservas
      .filter((r) => r.viagemId === v.id)
      .sort(
        (a, b) =>
          a.inicio.utc - b.inicio.utc ||
          Number(a.inicio.local.includes('T')) - Number(b.inicio.local.includes('T')) ||
          (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      );
  }

  /**
   * O que só depende do corpo de POST/PATCH: sai antes do 404, da permissão e de tudo o que está gravado, inclusive as
   * datas da viagem (P315; a mesma tabela roda na API: `RECUSAS`, em tests/unit/i09-casos.ts). Devolve o erro ou null.
   */
  private corpoRuim(c: Record<string, unknown>, novo: boolean): Resp | null {
    if (typeof c !== 'object' || c === null || Array.isArray(c)) return erro(400, 'corpo_invalido');
    // I15, PR 2: `id` só no POST.
    for (const k of Object.keys(c)) if (!CAMPOS.has(k) && !(novo && k === 'id')) return erro(400, 'corpo_invalido');
    if (novo && idRuim(c)) return erro(400, 'corpo_invalido');
    const tipo = novo || 'tipo' in c ? (c.tipo as string) : null;
    if (tipo !== null && !TIPOS_RESERVA.includes(tipo as never)) return erro(400, 'tipo_invalido');
    if (novo || 'titulo' in c) {
      const t = typeof c.titulo === 'string' ? c.titulo.trim() : '';
      const n = [...new Intl.Segmenter('pt', { granularity: 'grapheme' }).segment(t)].length;
      if (n < 1 || n > 80) return erro(400, 'titulo_invalido');
    }
    const utc: Partial<Record<'inicio' | 'fim', number>> = {};
    for (const k of ['inicio', 'fim'] as const) {
      if (k === 'fim' ? !('fim' in c) || c.fim === null : !novo && !('inicio' in c)) continue;
      const q = c[k] as Ponta | null;
      if (!q || typeof q !== 'object' || typeof q.local !== 'string' || typeof q.fuso !== 'string')
        return erro(400, 'datas_invalidas');
      const u = utcDe(q.local, q.fuso);
      if (u === null) return erro(400, 'datas_invalidas');
      if (u === 'hora_inexistente') return erro(400, 'hora_inexistente');
      utc[k] = u;
    }
    if (utc.inicio !== undefined && utc.fim !== undefined && utc.fim < utc.inicio) return erro(400, 'datas_invalidas');
    for (const k of OPCIONAIS) {
      const val = c[k] ?? null;
      if (val === null) continue;
      if (typeof val !== 'string') return erro(400, 'corpo_invalido');
      if (val.length > MAX[k]) return erro(400, 'texto_longo');
    }
    if ('pessoas' in c) {
      const p = c.pessoas;
      if (!Array.isArray(p) || p.length > 20 || new Set(p).size !== p.length) return erro(400, 'pessoas_invalidas');
      if (p.some((id) => typeof id !== 'string')) return erro(400, 'pessoas_invalidas');
    }
    // Link (F03/F08). Esclarecimento 3 da F17: o link (no POST, inclusive link_obrigatorio) vem antes dos campos de
    // transporte.
    if ('mapsLink' in c && c.mapsLink !== null && typeof c.mapsLink !== 'string') return erro(400, 'corpo_invalido');
    if (tipo && SEM_LINK.includes(tipo) && c.mapsLink) return erro(400, 'link_nao_usado');
    if (novo && !c.mapsLink && COM_LINK_OBRIGATORIO.includes(tipo!)) return erro(400, 'link_obrigatorio');
    const lido = c.mapsLink ? lidoDe(c.mapsLink as string) : null;
    if (typeof lido === 'string') return erro(400, lido);
    // F17: corpo_invalido, campo_nao_usado (com o tipo no pedido), texto_longo, telefone_invalido, nesta ordem.
    for (const k of TRANSPORTE)
      if ((c[k] ?? null) !== null && typeof c[k] !== 'string') return erro(400, 'corpo_invalido');
    const texto = (k: CampoTransporte) => ((c[k] as string | null | undefined) ?? '').trim();
    if (tipo && TRANSPORTE.some((k) => texto(k) && !camposDoTipoSim(tipo).includes(k)))
      return erro(400, 'campo_nao_usado');
    for (const k of TRANSPORTE) if (texto(k).length > MAX_TRANSPORTE[k]) return erro(400, 'texto_longo');
    if (texto('telefone') && !telefoneValido(texto('telefone'))) return erro(400, 'telefone_invalido');
    return null;
  }

  /**
   * Aplica um corpo que passou em `corpoRuim`; devolve o erro que depende do que está gravado, ou null. I09, C12: as
   * datas da viagem vêm logo depois do limite (POST) e do fim antes do início (PATCH), antes das outras.
   */
  private aplicar(v: ViagemSim, r: ReservaSim, c: Record<string, unknown>, novo: boolean): Resp | null {
    const x = structuredClone({ ...r, anexos: [] }) as ReservaSim;
    if ('tipo' in c) x.tipo = c.tipo as string;
    if ('titulo' in c) x.titulo = (c.titulo as string).trim();
    const ponta = ({ local, fuso }: Ponta) => ({ local, fuso, utc: utcDe(local, fuso) as number });
    if ('inicio' in c) x.inicio = ponta(c.inicio as Ponta);
    if ('fim' in c) x.fim = c.fim ? ponta(c.fim as Ponta) : null;
    for (const k of OPCIONAIS) if (k in c) x[k] = (c[k] as string | null | undefined) ?? null;
    if ('mapsLink' in c) x.mapsLink = (c.mapsLink as string | null) || null;

    if (novo && this.reservas.filter((y) => y.viagemId === v.id).length >= 300) return erro(409, 'limite_de_reservas');
    if (x.fim && x.fim.utc < x.inicio.utc) return erro(400, 'datas_invalidas');
    const fora = foraDaViagemSim(v, x, novo ? undefined : r);
    if (fora) return erro(400, fora);

    // O link e o tipo gravados dependem do banco (F17, esclarecimento 3): ficam depois das datas e,
    // como no servidor, antes dos campos de transporte e de "para quem" (P321).
    if (SEM_LINK.includes(x.tipo)) {
      if (c.mapsLink) return erro(400, 'link_nao_usado');
      x.mapsLink = null;
    }
    if (!x.mapsLink && COM_LINK_OBRIGATORIO.includes(x.tipo)) return erro(400, 'link_obrigatorio');
    const lido = x.mapsLink ? lidoDe(x.mapsLink) : { ponto: null, lugarMaps: null };
    if (typeof lido === 'string') return erro(400, lido);

    const usados = camposDoTipoSim(x.tipo);
    for (const k of TRANSPORTE) {
      const t = k in c ? ((c[k] as string | null) ?? '').trim() : '';
      if (t && !usados.includes(k)) return erro(400, 'campo_nao_usado');
      if (k in c) x[k] = t || null;
      if (!usados.includes(k)) x[k] = null;
    }
    if ('pessoas' in c) {
      x.pessoas = c.pessoas as string[];
      if (x.pessoas.some((id) => !v.ativos.includes(id) && !r.pessoas.includes(id)))
        return erro(400, 'pessoas_invalidas');
    }
    Object.assign(x, { ponto: lido.ponto, lugarMaps: lido.lugarMaps });
    Object.assign(r, { ...x, anexos: r.anexos });
    return null;
  }

  override responder(metodo: string, caminho: string, corpo: unknown, req?: Request): Resp {
    const m = /^\/api\/viagens\/([^/]+)\/reservas(?:\/([^/]+)(?:\/anexos(?:\/([^/]+))?)?)?$/.exec(caminho);
    if (!m) return super.responder(metodo, caminho, corpo, req);
    const eu = this.eu;
    if (!eu) return { status: 401, json: { erro: 'sem_sessao' } };
    const [, , reservaId, anexoId] = m;
    const c = (corpo ?? {}) as Record<string, unknown>;
    // O corpo antes do 404 e da permissão (regras gerais da F14). F17, PR 3: PATCH sem `versao` → corpo_invalido.
    const { versao, ...resto } = c;
    if (metodo === 'PATCH' && typeof versao !== 'number') return erro(400, 'corpo_invalido');
    const ruim =
      (metodo === 'POST' && !reservaId) || metodo === 'PATCH'
        ? this.corpoRuim(metodo === 'PATCH' ? resto : c, metodo === 'POST')
        : null;
    if (ruim) return ruim;
    const v = this.viagemPorId(m[1]!);
    if (!v || !v.ativos.includes(eu.id)) return ERRO_404;

    if (!reservaId) {
      if (metodo === 'GET') return { status: 200, json: this.ordenadas(v).map((r) => this.item(v, r, eu.id)) };
      if (metodo !== 'POST') return ERRO_404;
      // I15, D1 e D2: id repetido, de qualquer viagem, não muda nada. Antes do limite: repetir depois da última vaga.
      if (this.porId(c.id as string)) return erro(409, 'ja_salvo');
      const r: ReservaSim = {
        id: (c.id as string | undefined) ?? randomUUID(),
        viagemId: v.id,
        criadoPor: eu.id,
        tipo: '',
        titulo: '',
        inicio: { local: '', fuso: '', utc: 0 },
        fim: null,
        origem: null,
        destino: null,
        localizador: null,
        detalhes: null,
        mapsLink: null,
        ponto: null,
        lugarMaps: null,
        pontoAproximado: null,
        empresa: null,
        numero: null,
        telefone: null,
        pessoas: [],
        anexos: [],
        versao: Date.now(),
      };
      const e = this.aplicar(v, r, c, true);
      if (e) return e;
      this.reservas.push(r);
      return { status: 201, json: { id: r.id } };
    }
    const r = this.porId(reservaId);
    if (!r || r.viagemId !== v.id) return ERRO_404;
    const pode = this.podeEditar(v, r, eu.id);

    if (m[0].endsWith('/anexos') && metodo === 'POST') {
      const u = new URL(req!.url());
      const nome = u.searchParams.get('nome') ?? '';
      // O WebKit do Playwright não entrega ao page.route o corpo de um XHR com File (postDataBuffer() = null). Nesse
      // caso o tamanho vem do Content-Length, e os bytes ficam desconhecidos aqui: os testes os conferem pelo que a
      // página entregou ao XMLHttpRequest (enviadosPelaPagina). O caminho pela rede está em f03-anexos.passkey.spec.ts.
      const lido = req!.postDataBuffer();
      const tamanho = lido ? lido.length : Number(req!.headers()['content-length'] ?? NaN);
      const bytes = lido ?? Buffer.from(`(bytes do envio de ${nome}, não expostos pelo WebKit)`);
      // eslint-disable-next-line no-control-regex
      if (!nome || nome.length > 120 || /[/\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\u200e\u200f]/.test(nome))
        return erro(400, 'nome_de_arquivo_invalido');
      const tipo = EXTENSAO[nome.includes('.') ? nome.split('.').pop()!.toLowerCase() : ''];
      if (!tipo) return erro(400, 'tipo_de_arquivo');
      if (!pode) return erro(403, 'sem_permissao');
      if (tamanho === 0) return erro(400, 'arquivo_vazio');
      if (tamanho > 15 * MIB) return erro(413, 'arquivo_grande');
      if (r.anexos.length >= 10) return erro(409, 'limite_de_anexos');
      const a: AnexoSim = {
        id: randomUUID(),
        nome,
        tipo,
        tamanho: Number.isFinite(tamanho) ? tamanho : bytes.length,
        bytes,
        enviadoPor: eu.id,
      };
      r.anexos.push(a);
      return { status: 201, json: { id: a.id, nome, tipo, tamanho: a.tamanho } };
    }
    if (anexoId) {
      const a = r.anexos.find((x) => x.id === anexoId);
      if (!a) return ERRO_404;
      if (metodo === 'GET')
        return {
          status: 200,
          corpo: a.bytes,
          cabecalhos: {
            'Content-Type': CONTENT_TYPE[a.tipo]!,
            'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(a.nome).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)}`,
            'Content-Security-Policy': "sandbox; default-src 'none'",
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'private, no-store',
          },
        };
      if (metodo !== 'DELETE') return ERRO_404;
      if (!pode) return erro(403, 'sem_permissao');
      r.anexos = r.anexos.filter((x) => x !== a);
      return { status: 204 };
    }
    if (metodo === 'PATCH') {
      // F17, PR 3: versão antiga → 409 reserva_mudou, sem gravar nada. A versão é conferida antes das regras que dependem
      // do que está gravado (C18 b: 409, e não link_nao_usado).
      if (!pode) return erro(403, 'sem_permissao');
      if (versao !== r.versao) return erro(409, 'reserva_mudou');
      const copia = structuredClone({ ...r, anexos: [] }) as ReservaSim;
      const e = this.aplicar(v, copia, resto, false);
      if (e) return e;
      Object.assign(r, { ...copia, anexos: r.anexos, versao: this.proximaVersao(r) });
      return { status: 200, json: { ok: true } };
    }
    if (metodo === 'DELETE') {
      if (!pode) return erro(403, 'sem_permissao');
      this.reservas = this.reservas.filter((x) => x !== r);
      return { status: 204 };
    }
    return ERRO_404;
  }
}

/** Instala a API simulada da F03 (com a da F14). Chame antes de abrir a tela. */
export async function simularF03(page: Page, preparo?: (m: MundoF03) => void): Promise<MundoF03> {
  const m = new MundoF03();
  preparo?.(m);
  m.ouvir(page);
  await page.route('**/api/**', (r) => m.tratar(r));
  // Guarda o que a página entrega ao XMLHttpRequest (o corpo do envio), para conferir os bytes sem depender da rede.
  await page.addInitScript(() => {
    const w = window as unknown as { __envios: { url: string; corpo: unknown }[] };
    w.__envios = [];
    const abrir = XMLHttpRequest.prototype.open;
    const enviar = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (this: XMLHttpRequest & { __url?: string }, ...a: unknown[]) {
      this.__url = String(a[1]);
      return (abrir as (...x: unknown[]) => void).apply(this, a);
    } as typeof XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.send = function (this: XMLHttpRequest & { __url?: string }, corpo) {
      w.__envios.push({ url: this.__url ?? '', corpo });
      return enviar.call(this, corpo);
    };
  });
  return m;
}

/** Envios por XMLHttpRequest feitos pela página: nome (do ?nome=), tamanho e SHA-256 do corpo entregue. */
export function enviadosPelaPagina(page: Page) {
  return page.evaluate(async () => {
    const w = window as unknown as { __envios: { url: string; corpo: unknown }[] };
    const saida: { nome: string | null; tamanho: number; sha: string; tipoDoCorpo: string }[] = [];
    for (const e of w.__envios) {
      const c = e.corpo;
      const buf =
        c instanceof Blob
          ? await c.arrayBuffer()
          : c instanceof ArrayBuffer
            ? c
            : ArrayBuffer.isView(c)
              ? (c.buffer.slice(c.byteOffset, c.byteOffset + c.byteLength) as ArrayBuffer)
              : new TextEncoder().encode(String(c ?? '')).buffer;
      const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))]
        .map((x) => x.toString(16).padStart(2, '0'))
        .join('');
      saida.push({
        nome: new URL(e.url, location.href).searchParams.get('nome'),
        tamanho: buf.byteLength,
        sha,
        tipoDoCorpo: Object.prototype.toString.call(c),
      });
    }
    return saida;
  });
}

export const sha256 = (b: Buffer | Uint8Array) => createHash('sha256').update(b).digest('hex');

/** Padrões dos pedidos, para regras, comportas e contagens. */
export const LISTA = /^GET \/api\/viagens\/[^/]+\/reservas$/;
export const CRIAR = /^POST \/api\/viagens\/[^/]+\/reservas$/;
export const EDITAR = /^PATCH \/api\/viagens\/[^/]+\/reservas\/[^/]+$/;
export const EXCLUIR = /^DELETE \/api\/viagens\/[^/]+\/reservas\/[^/]+$/;
export const ENVIAR = /^POST \/api\/viagens\/[^/]+\/reservas\/[^/]+\/anexos$/;
export const BAIXAR = /^GET \/api\/viagens\/[^/]+\/reservas\/[^/]+\/anexos\/[^/]+$/;
export const APAGAR_ANEXO = /^DELETE \/api\/viagens\/[^/]+\/reservas\/[^/]+\/anexos\/[^/]+$/;
