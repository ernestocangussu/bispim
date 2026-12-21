import { randomBytes } from 'node:crypto';
import type { Page, Route } from '@playwright/test';
import { simularF14, type Mundo, type Pessoa, type Resp, type ViagemSim } from './f14-tela-apoio';

// F14, entrada por convite, com a API simulada (WebKit não simula passkey). Segue a tabela "API" da spec:
// `consultar`, `aceitar` (na ordem da spec) e o cadastro da F02 com convite de viagem (desenho D).
// Viagens, membros e sessão vêm do Mundo de f14-tela-apoio.ts.

export interface ConviteM {
  token: string;
  viagem: ViagemSim | null; // null = convite do terminal
  autor: Pessoa | null;
  estado: 'livre' | 'gasto' | 'invalido';
  usadoPor?: string;
}

type Modo = { tipo: 'resposta'; resp: Resp } | { tipo: 'perder' } | { tipo: 'segurar'; abrir: Promise<void> };

const OPCOES_CADASTRO = {
  challenge: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  rp: { name: 'Bispim', id: 'localhost' },
  user: { id: 'AAAA', name: 'Nova', displayName: 'Nova' },
  pubKeyCredParams: [{ alg: -7, type: 'public-key' }],
  excludeCredentials: [],
};
const OPCOES_ENTRAR = {
  challenge: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  rpId: 'localhost',
  allowCredentials: [],
};
export const CONVITE_INVALIDO_403 = { status: 403, json: { code: 'CONVITE_INVALIDO', message: 'CONVITE_INVALIDO' } };

export class Convites {
  lista = new Map<string, ConviteM>();
  /** Chamadas a /api/convites/* e /api/auth/*, com o corpo (ou a busca, no GET). */
  chamadas: { caminho: string; corpo: unknown }[] = [];
  /** Quem entra ao usar o passkey em "entrar". */
  quemEntra: Pessoa | null = null;
  /** Desenho D: a entrada na viagem, depois do cadastro, falha (a conta fica). */
  falhaEntrada = false;
  private pendente: { nome: string; token: string } | null = null;
  private regras: { caminho: string; modo: Modo; vezes: number }[] = [];

  constructor(public m: Mundo) {}

  novo(viagem: ViagemSim | null, autor: Pessoa | null, estado: ConviteM['estado'] = 'livre'): ConviteM {
    const c: ConviteM = { token: randomBytes(32).toString('base64url'), viagem, autor, estado };
    this.lista.set(c.token, c);
    return c;
  }

  /** As próximas `vezes` chamadas a `caminho` recebem `resp` (null = sem rede), sem tocar no estado. */
  responder(caminho: string, resp: Resp, vezes = 1): void {
    this.regras.push({ caminho, modo: { tipo: 'resposta', resp }, vezes });
  }
  /** O servidor aplica, e a resposta não chega. */
  perder(caminho: string, vezes = 1): void {
    this.regras.push({ caminho, modo: { tipo: 'perder' }, vezes });
  }
  /** A resposta (calculada na chegada do pedido) só sai depois de `liberar()`. */
  segurar(caminho: string, vezes = 1): () => void {
    let liberar!: () => void;
    const abrir = new Promise<void>((ok) => (liberar = ok));
    this.regras.push({ caminho, modo: { tipo: 'segurar', abrir }, vezes });
    return liberar;
  }
  contar(caminho: string): number {
    return this.chamadas.filter((c) => c.caminho === caminho).length;
  }
  /**
   * Quantos pedidos a `caminho` a página enviou, tenham chegado ou não (I01, P193). Usa o que o Mundo anotou com `ouvir`
   * (cenaConvite já chama); sem ele, lança erro.
   */
  contarEnviados(caminho: string): number {
    return this.m.contarEnviados(Convites.casaCaminho(caminho));
  }
  /** Espera ESPERA_ENVIADOS_MS e conta o que a página enviou a `caminho`: para conferir que nada, ou nada a mais, saiu. */
  contarEnviadosDepois(caminho: string): Promise<number> {
    return this.m.contarEnviadosDepois(Convites.casaCaminho(caminho));
  }
  /** "MÉTODO /caminho" exatamente, como `contar` compara o caminho. */
  private static casaCaminho(caminho: string): RegExp {
    return new RegExp(`^[A-Z]+ ${caminho.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
  }
  corpos(caminho: string): unknown[] {
    return this.chamadas.filter((c) => c.caminho === caminho).map((c) => c.corpo);
  }

  private valido(c: ConviteM | undefined): c is ConviteM & { viagem: ViagemSim } {
    return !!c && !!c.viagem && c.estado !== 'invalido' && this.m.viagens.includes(c.viagem);
  }

  /** A resposta do servidor simulado; aplica a escrita. */
  calcular(caminho: string, corpo: Record<string, unknown>, busca: URLSearchParams): Resp {
    const eu = this.m.eu;
    const token = typeof corpo.token === 'string' ? corpo.token.trim() : '';
    const c = this.lista.get(token);
    switch (caminho) {
      case '/api/convites/consultar': {
        if (!c) return { status: 404, json: { erro: 'convite_invalido' } };
        if (!c.viagem) return { status: 200, json: { deViagem: false } };
        if (!this.valido(c)) return { status: 404, json: { erro: 'convite_invalido' } };
        if (c.estado === 'gasto' && c.usadoPor !== eu?.id) return { status: 404, json: { erro: 'convite_invalido' } };
        if (!eu) return { status: 200, json: { deViagem: true } };
        return {
          status: 200,
          json: {
            deViagem: true,
            viagem: c.viagem.nome,
            convidadoPor: c.autor!.nome,
            jaParticipa: c.viagem.ativos.includes(eu.id),
          },
        };
      }
      case '/api/convites/aceitar': {
        if (!eu) return { status: 401, json: { erro: 'sem_sessao' } };
        if (!this.valido(c)) return { status: 404, json: { erro: 'convite_invalido' } };
        const v = c.viagem;
        const ativo = v.ativos.includes(eu.id);
        if (c.estado === 'gasto') {
          if (c.usadoPor === eu.id && ativo) return { status: 200, json: { viagemId: v.id } };
          if (c.usadoPor !== eu.id) return { status: 404, json: { erro: 'convite_invalido' } };
        } else if (ativo) return { status: 409, json: { erro: 'ja_participa' } };
        if (v.ativos.length >= 20) return { status: 409, json: { erro: 'viagem_cheia' } };
        v.ativos.push(eu.id);
        c.estado = 'gasto';
        c.usadoPor = eu.id;
        return { status: 200, json: { viagemId: v.id } };
      }
      case '/api/auth/passkey/generate-register-options': {
        if (eu) return { status: 403, json: { code: 'JA_CONECTADO', message: 'JA_CONECTADO' } };
        let ctx: { nome?: string; convite?: string } = {};
        try {
          ctx = JSON.parse(busca.get('context') ?? '{}') as typeof ctx;
        } catch {
          /* inválido */
        }
        const cc = this.lista.get((ctx.convite ?? '').trim());
        const livre = cc && cc.estado === 'livre';
        const temVaga = !cc?.viagem || (this.valido(cc) && cc.viagem.ativos.length < 20);
        if (!livre || !temVaga) return CONVITE_INVALIDO_403;
        this.pendente = { nome: ctx.nome ?? 'Nova', token: cc.token };
        return { status: 200, json: OPCOES_CADASTRO };
      }
      case '/api/auth/passkey/verify-registration': {
        const p = this.pendente;
        if (!p) return CONVITE_INVALIDO_403;
        this.pendente = null;
        const cc = this.lista.get(p.token)!;
        const nova = this.m.pessoa(p.nome);
        this.m.entrarComo(nova);
        cc.estado = 'gasto';
        cc.usadoPor = nova.id;
        if (cc.viagem && !this.falhaEntrada) cc.viagem.ativos.push(nova.id);
        return { status: 200, json: { id: 'passkey' } };
      }
      case '/api/auth/passkey/generate-authenticate-options':
        return { status: 200, json: OPCOES_ENTRAR };
      case '/api/auth/passkey/verify-authentication':
        if (!this.quemEntra) return { status: 401, json: { code: 'PASSKEY_NOT_FOUND' } };
        this.m.entrarComo(this.quemEntra);
        return { status: 200, json: { session: {} } };
      case '/api/auth/sign-out':
        this.m.eu = null;
        return { status: 200, json: { success: true } };
      case '/api/recuperacao':
        return eu
          ? { status: 200, json: { temCodigo: true, criadoEm: Date.now(), recuperadaEm: null } }
          : { status: 401, json: { erro: 'sem_sessao' } };
      default:
        return { status: 404, json: { erro: 'nao_encontrado' } };
    }
  }

  async tratar(rota: Route): Promise<void> {
    const req = rota.request();
    const u = new URL(req.url());
    let corpo: Record<string, unknown> = {};
    try {
      corpo = (req.postDataJSON() as Record<string, unknown>) ?? {};
    } catch {
      /* sem corpo */
    }
    this.chamadas.push({ caminho: u.pathname, corpo: req.method() === 'GET' ? u.search : corpo });
    // aceitar (P64) e consultar com sessão (P69) conferem a conta esperada, como no Mundo.
    const recusa = this.m.contaMudou(req);
    if (recusa) return rota.fulfill({ status: recusa.status, json: recusa.json });
    const i = this.regras.findIndex((r) => r.vezes > 0 && r.caminho === u.pathname);
    const regra = i >= 0 ? this.regras[i]! : undefined;
    if (regra) regra.vezes--;
    if (regra?.modo.tipo === 'resposta') {
      if (!regra.modo.resp) return rota.abort('internetdisconnected');
      return rota.fulfill({ status: regra.modo.resp.status, json: regra.modo.resp.json });
    }
    const r = this.calcular(u.pathname, corpo, u.searchParams);
    if (regra?.modo.tipo === 'perder' || !r) return rota.abort('internetdisconnected');
    if (regra?.modo.tipo === 'segurar') await regra.modo.abrir;
    return rota.fulfill({ status: r.status, json: r.json }).catch(() => undefined);
  }
}

/** Passkey simulado (o WebKit do Playwright não simula): cria e usa sempre com sucesso. */
async function passkeySimulado(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { PublicKeyCredential?: unknown };
    w.PublicKeyCredential ??= class {};
    const bytes = () => new Uint8Array([1, 2, 3, 4]).buffer;
    const credencial = {
      id: 'AQIDBA',
      rawId: bytes(),
      type: 'public-key',
      authenticatorAttachment: 'platform',
      getClientExtensionResults: () => ({}),
      response: {
        clientDataJSON: bytes(),
        attestationObject: bytes(),
        authenticatorData: bytes(),
        signature: bytes(),
        userHandle: bytes(),
        getTransports: () => ['internal'],
      },
    };
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: { create: () => Promise.resolve(credencial), get: () => Promise.resolve(credencial) },
    });
  });
}

export interface Cena {
  m: Mundo;
  cs: Convites;
  dono: Pessoa;
  ana: Pessoa;
  v: ViagemSim;
  c: ConviteM;
}

/**
 * "Dona Rosa" criou a viagem "Praia Secreta" e convidou; Ana é quem abre o link (conectada ou não).
 * Chame antes de abrir a tela.
 */
export async function cenaConvite(page: Page, o: { conectada?: boolean } = {}): Promise<Cena> {
  let dono!: Pessoa;
  let ana!: Pessoa;
  let v!: ViagemSim;
  const m = await simularF14(page, (m) => {
    dono = m.pessoa('Dona Rosa');
    ana = m.pessoa('Ana Clara');
    v = m.viagem({ nome: 'Praia Secreta', criador: dono });
    m.viagem({ nome: 'Serra de Ana', criador: ana });
    m.entrarComo(o.conectada === false ? null : ana);
  });
  const cs = new Convites(m);
  cs.quemEntra = ana;
  await passkeySimulado(page);
  // Registradas depois do '**/api/**' do Mundo: o Playwright tenta primeiro a última rota registrada.
  for (const padrao of ['**/api/convites/**', '**/api/auth/**', '**/api/recuperacao'])
    await page.route(padrao, (r) => cs.tratar(r));
  const c = cs.novo(v, dono);
  return { m, cs, dono, ana, v, c };
}

export const caminhoDo = (c: ConviteM) => `/?${new URLSearchParams({ convite: c.token })}`;
export const CONSULTAR = '/api/convites/consultar';
export const ACEITAR = '/api/convites/aceitar';
export const OPCOES = '/api/auth/passkey/generate-register-options';
export const VERIFICAR = '/api/auth/passkey/verify-registration';
