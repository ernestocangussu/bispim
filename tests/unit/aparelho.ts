import { SELF } from 'cloudflare:test';
import { base64url, consulta, criarConvite, ip, lerCookie, ORIGEM, setCookies } from './helpers';

/**
 * Aparelho de mentira para os testes de API: guarda cookies como o navegador (nome, caminho e remoção) e faz a
 * cerimônia WebAuthn de verdade (chave P-256, atestado "none"). O servidor confere tudo, sem nada forjado no banco.
 */

type Bytes = Uint8Array<ArrayBuffer>;
const utf8 = (s: string): Bytes => new Uint8Array(new TextEncoder().encode(s));
const juntar = (...partes: ArrayLike<number>[]): Bytes => {
  const r = new Uint8Array(partes.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of partes) {
    r.set(p, i);
    i += p.length;
  }
  return r;
};
const sha256 = async (b: Bytes): Promise<Bytes> => new Uint8Array(await crypto.subtle.digest('SHA-256', b));

// CBOR: só o que o atestado e a chave COSE usam.
const cabeca = (tipo: number, n: number) =>
  n < 24 ? [(tipo << 5) | n] : n < 256 ? [(tipo << 5) | 24, n] : [(tipo << 5) | 25, n >> 8, n & 255];
const inteiro = (n: number) => (n >= 0 ? cabeca(0, n) : cabeca(1, -1 - n));
const binario = (b: Bytes) => juntar(cabeca(2, b.length), b);
const texto = (s: string) => juntar(cabeca(3, s.length), utf8(s));
const mapa = (pares: [ArrayLike<number>, ArrayLike<number>][]) => juntar(cabeca(5, pares.length), ...pares.flat());

/** Assinatura r||s (WebCrypto) para DER (WebAuthn). */
function der(bruta: Bytes): Bytes {
  const numero = (b: Bytes) => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    const v = b.slice(i);
    const corpo = v[0]! & 0x80 ? juntar([0], v) : v;
    return juntar([2, corpo.length], corpo);
  };
  const corpo = juntar(numero(bruta.slice(0, 32)), numero(bruta.slice(32)));
  return juntar([0x30, corpo.length], corpo);
}

const RP_ID = new URL(ORIGEM).hostname;
// UP, UV, BE e BS: presença, verificação do usuário e passkey sincronizado.
const FLAGS = 0x01 | 0x04 | 0x08 | 0x10;

export interface Passkey {
  id: string;
  chave: CryptoKeyPair;
}

export interface Resposta {
  status: number;
  texto: string;
  /** Corpo como JSON; null se não for JSON. */
  json: Record<string, unknown> | null;
  cookies: string[];
  cabecalhos: Headers;
}

/** Linhas Set-Cookie que entregam uma sessão (a remoção, com valor vazio, não conta). */
export const cookiesDeSessao = (r: Resposta) => r.cookies.filter((c) => /session_(token|data)=[^;]/.test(c));

export const CONTEXTO_RECUPERACAO = { recuperacao: true };

/** Pedidos ("MÉTODO /caminho") que conferem a conta esperada (F14, P64; `consultar` com sessão, P69): levam `X-Conta`. */
export const ROTA_COM_CONTA =
  /^[A-Z]+ \/api\/(viagens|pessoas)(\/|$)|^[A-Z]+ \/api\/convites\/(aceitar|consultar)$|^PATCH \/api\/me$/;

export class Aparelho {
  ip = ip();
  /**
   * Conta que a "tela" deste aparelho mostra (F14, P64): a última lida em `GET /api/me`. Vai no `X-Conta` das
   * rotas de ROTA_COM_CONTA; `cabecalhos` em `pedir` pode trocá-lo ou tirá-lo (`null`).
   */
  contaMostrada = '';
  /** Valor do `X-Conta` mandado por padrão (vazio = não manda). */
  contaEsperada(): string {
    return this.contaMostrada;
  }
  /** Quem atende os pedidos; trocável para testar outra configuração do Worker. */
  enviar: (endereco: string, init: RequestInit) => Promise<Response> = (endereco, init) => SELF.fetch(endereco, init);
  readonly cookies = new Map<string, { valor: string; caminho: string }>();
  /** O último é o usado por `entrar`. */
  readonly passkeys: Passkey[] = [];
  #opcoes: { challenge: string } | null = null;

  async pedir(
    metodo: string,
    caminho: string,
    corpo?: unknown,
    cabecalhos: Record<string, string | null> = {},
  ): Promise<Resposta> {
    const { pathname } = new URL(caminho, ORIGEM);
    const cookie = [...this.cookies]
      .filter(([, c]) => pathname === c.caminho || pathname.startsWith(c.caminho.replace(/\/?$/, '/')))
      .map(([n, c]) => `${n}=${c.valor}`)
      .join('; ');
    const h = new Headers({ Origin: ORIGEM, 'CF-Connecting-IP': this.ip });
    if (cookie) h.set('Cookie', cookie);
    if (corpo !== undefined) h.set('Content-Type', 'application/json');
    if (ROTA_COM_CONTA.test(`${metodo} ${pathname}`) && this.contaEsperada()) h.set('X-Conta', this.contaEsperada());
    for (const [k, v] of Object.entries(cabecalhos)) {
      if (v === null) h.delete(k);
      else h.set(k, v);
    }
    const res = await this.enviar(`${ORIGEM}${caminho}`, {
      method: metodo,
      headers: h,
      ...(corpo === undefined ? {} : { body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo) }),
    });
    const t = await res.text();
    const cookies = setCookies(res);
    for (const c of cookies.map(lerCookie)) {
      if (c.valor === '' || c.atributos.get('max-age') === '0') this.cookies.delete(c.nome);
      else this.cookies.set(c.nome, { valor: c.valor, caminho: String(c.atributos.get('path') ?? '/') });
    }
    let json: Resposta['json'] = null;
    try {
      json = JSON.parse(t) as Resposta['json'];
    } catch {
      // Sem corpo, ou corpo que não é JSON.
    }
    if (metodo === 'GET' && pathname === '/api/me' && res.status === 200 && typeof json?.id === 'string')
      this.contaMostrada = json.id;
    return { status: res.status, texto: t, json, cookies, cabecalhos: res.headers };
  }

  /** Opções de cadastro com a consulta dada ("?context=…"); guarda o desafio. */
  async opcoesCom(q: string): Promise<Resposta> {
    const r = await this.pedir('GET', `/api/auth/passkey/generate-register-options${q}`);
    if (r.status === 200) this.#opcoes = r.json as unknown as { challenge: string };
    return r;
  }

  opcoes(context: unknown = CONTEXTO_RECUPERACAO): Promise<Resposta> {
    return this.opcoesCom(`?${new URLSearchParams({ context: JSON.stringify(context) })}`);
  }

  /** Cria o passkey para as últimas opções pedidas e o envia ao servidor. */
  async verificar(): Promise<Resposta> {
    const chave = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
      'sign',
      'verify',
    ])) as CryptoKeyPair;
    const bruta = new Uint8Array((await crypto.subtle.exportKey('raw', chave.publicKey)) as ArrayBuffer);
    const cose = mapa([
      [inteiro(1), inteiro(2)],
      [inteiro(3), inteiro(-7)],
      [inteiro(-1), inteiro(1)],
      [inteiro(-2), binario(bruta.slice(1, 33))],
      [inteiro(-3), binario(bruta.slice(33, 65))],
    ]);
    const idBruto = crypto.getRandomValues(new Uint8Array(16));
    const id = base64url(idBruto);
    const authData = juntar(
      await sha256(utf8(RP_ID)),
      [FLAGS | 0x40, 0, 0, 0, 0],
      new Uint8Array(16),
      [0, idBruto.length],
      idBruto,
      cose,
    );
    const attestationObject = mapa([
      [texto('fmt'), texto('none')],
      [texto('attStmt'), mapa([])],
      [texto('authData'), binario(authData)],
    ]);
    // Como no aparelho de verdade: o passkey já existe antes da resposta, e fica guardado mesmo se o servidor recusar.
    this.passkeys.push({ id, chave });
    const r = await this.pedir('POST', '/api/auth/passkey/verify-registration', {
      response: {
        id,
        rawId: id,
        type: 'public-key',
        response: {
          clientDataJSON: this.#clientData('webauthn.create', this.#opcoes!.challenge),
          attestationObject: base64url(attestationObject),
          transports: ['internal'],
        },
        clientExtensionResults: {},
      },
      createSession: true,
    });
    return r;
  }

  /** Verificação sem ter pedido opções (corpo vazio): só para conferir o que vem antes do plugin. */
  verificarSemOpcoes(): Promise<Resposta> {
    return this.pedir('POST', '/api/auth/passkey/verify-registration', {});
  }

  #clientData(type: string, challenge: string) {
    return base64url(utf8(JSON.stringify({ type, challenge, origin: ORIGEM, crossOrigin: false })));
  }

  async entrar(passkey: Passkey = this.passkeys.at(-1)!): Promise<Resposta> {
    const o = await this.pedir('GET', '/api/auth/passkey/generate-authenticate-options');
    if (o.status !== 200) return o;
    const clientDataJSON = utf8(
      JSON.stringify({ type: 'webauthn.get', challenge: o.json!.challenge, origin: ORIGEM, crossOrigin: false }),
    );
    const authData = juntar(await sha256(utf8(RP_ID)), [FLAGS, 0, 0, 0, 0]);
    const assinatura = new Uint8Array(
      await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        passkey.chave.privateKey,
        juntar(authData, await sha256(clientDataJSON)),
      ),
    );
    return this.pedir('POST', '/api/auth/passkey/verify-authentication', {
      response: {
        id: passkey.id,
        rawId: passkey.id,
        type: 'public-key',
        response: {
          clientDataJSON: base64url(clientDataJSON),
          authenticatorData: base64url(authData),
          signature: base64url(der(assinatura)),
        },
        clientExtensionResults: {},
      },
    });
  }

  /** Cria conta por convite e devolve o id. */
  async criarConta(nome: string): Promise<string> {
    const o = await this.opcoesCom(consulta(nome, await criarConvite()));
    if (o.status !== 200) throw new Error(`opções: ${o.status} ${o.texto}`);
    const v = await this.verificar();
    if (v.status !== 200) throw new Error(`verificação: ${v.status} ${v.texto}`);
    return (await this.eu()).id!;
  }

  async eu(): Promise<{ status: number; id?: string; nome?: string }> {
    const r = await this.pedir('GET', '/api/me');
    return { status: r.status, ...(r.status === 200 ? r.json : {}) };
  }

  consultar(codigo: unknown, cabecalhos?: Record<string, string | null>): Promise<Resposta> {
    return this.pedir('POST', '/api/recuperacao/consultar', { codigo }, cabecalhos);
  }

  pedirCodigo(usuarioId: unknown, cabecalhos?: Record<string, string | null>): Promise<Resposta> {
    return this.pedir('POST', '/api/recuperacao/codigo', { usuarioId }, cabecalhos);
  }

  async gerarCodigo(usuarioId: string): Promise<string> {
    const r = await this.pedirCodigo(usuarioId);
    if (r.status !== 201) throw new Error(`gerar código: ${r.status} ${r.texto}`);
    return r.json!.codigo as string;
  }

  /** Consulta o código e pede as opções: o próximo `verificar` conclui a recuperação. */
  async preparar(codigo: string): Promise<this> {
    const c = await this.consultar(codigo);
    if (c.status !== 200) throw new Error(`consultar: ${c.status} ${c.texto}`);
    const o = await this.opcoes();
    if (o.status !== 200) throw new Error(`opções: ${o.status} ${o.texto}`);
    return this;
  }

  async recuperar(codigo: string): Promise<Resposta> {
    return (await this.preparar(codigo)).verificar();
  }
}
