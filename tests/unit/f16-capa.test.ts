import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { conta, entrarPor, type Pessoa } from './f14-apoio';
import {
  bruto,
  bytesAleatorios,
  cenario,
  chavesKV,
  envCom,
  exigir,
  kvCom,
  pessoa,
  tirar,
  V,
  viaApp,
  type Env,
  type RespostaBruta,
} from './f03-apoio';

// F16, PR 4b, pela API: a capa com o mapa da cidade (M2, M10 a M12, M17, B3, B4, B6 e a seção Interface). As funções puras
// estão em tests/scripts/f16-capa.test.ts; a tela, em tests/e2e/f16-capa*.spec.ts. A Geoapify falsa é um espião no fetch,
// que recusa qualquer outro endereço. Cidades e coordenadas inventadas.

vi.setConfig({ testTimeout: 60_000 });

const CHAVE = 'chave-falsa-geoapify-vitest';
const SEM_LIMITE = { limit: () => Promise.resolve({ success: true }) };
/** Com a busca ligada e sem o limite por minuto, que tem o teste dele. */
const LIVRE = { ...env, GEOAPIFY_KEY: CHAVE, LIMITE_CAPA: SEM_LIMITE } as unknown as Env;

beforeEach(() => void geoapify());
afterEach(() => vi.restoreAllMocks());

// ---------- Geoapify falsa ----------
const cidade = (city: string, extra: Record<string, unknown> = {}) => ({
  result_type: 'city',
  city,
  state: 'Região Norte',
  country: 'País Inventado',
  lat: 12.5,
  lon: -45.25,
  ...extra,
});
function geoapify(responder: (sinal: AbortSignal | null) => unknown = () => ({ results: [cidade('Vila Exemplo')] })) {
  const pedidos: URL[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (entrada, init) => {
    const req = entrada instanceof Request ? entrada : null;
    const url = new URL(req ? req.url : String(entrada));
    if (url.origin !== 'http://geoapify.falso.test') throw new Error(`pedido para fora: ${url.origin}`);
    pedidos.push(url);
    const r = await responder(init?.signal ?? req?.signal ?? null);
    return r instanceof Response ? r : Response.json(r);
  });
  return pedidos;
}

// ---------- Pedidos ----------
const id = () => crypto.randomUUID();
/** WebP de mentira: cabeçalho certo e o resto aleatório. */
function webp(total = 900, declarado = total - 8): Uint8Array<ArrayBuffer> {
  const b = new Uint8Array(total);
  b.set(bytesAleatorios(Math.min(total, 65_536)));
  b.set(new TextEncoder().encode('RIFF'));
  new DataView(b.buffer).setUint32(4, declarado, true);
  b.set(new TextEncoder().encode('WEBPVP8 '), 8);
  return b;
}
const DADOS = { cidade: 'Vila Exemplo', lat: 12.5, lng: -45.25, larguraKm: 13 };
const capaUrl = (viagem: string, capa: string) => `${V(viagem)}/capa/${capa}`;

interface Envio {
  dados: unknown;
  claro: Uint8Array<ArrayBuffer>;
  escuro: Uint8Array<ArrayBuffer>;
}
const envio = (anterior: string | null = null, extra: Record<string, unknown> = {}): Envio => ({
  dados: { ...DADOS, anterior, ...extra },
  claro: webp(),
  escuro: webp(700),
});
function formulario(e: Envio): FormData {
  const f = new FormData();
  f.append('dados', typeof e.dados === 'string' ? e.dados : JSON.stringify(e.dados));
  f.append('claro', new Blob([e.claro], { type: 'image/webp' }), 'claro.webp');
  f.append('escuro', new Blob([e.escuro], { type: 'image/webp' }), 'escuro.webp');
  return f;
}
async function mandar(p: Pessoa, caminho: string, f: FormData): Promise<RespostaBruta> {
  const r = new Response(f);
  const tipo = r.headers.get('Content-Type')!;
  return bruto(p, 'PUT', caminho, new Uint8Array(await r.arrayBuffer()), { 'Content-Type': tipo });
}
const por = (p: Pessoa, viagem: string, capa: string, e: Envio) => mandar(p, capaUrl(viagem, capa), formulario(e));
const imagem = (p: Pessoa, viagem: string, capa: string, tema: string) =>
  bruto(p, 'GET', `${capaUrl(viagem, capa)}/${tema}`);
const remover = (p: Pessoa, viagem: string, capa: string) => bruto(p, 'DELETE', capaUrl(viagem, capa));
const buscar = (p: Pessoa, viagem: string, texto: unknown) => p.pedir('POST', `${V(viagem)}/capa/cidades`, { texto });
const capaDe = async (p: Pessoa, viagem: string) => (await p.abrir(viagem)).json!.capa;

/** Viagem de um criador, com uma capa pronta. */
async function comCapa(e: Env = LIVRE) {
  const criador = await pessoa('Criador', e);
  const viagem = await criador.criarViagem();
  const [capa, enviado] = [id(), envio()];
  exigir(await por(criador, viagem, capa, enviado), 200);
  return { criador, viagem, capa, enviado };
}

/** A tabela inteira e tudo o que está no KV, com os bytes. */
async function guardado() {
  const linhas = (await env.DB.prepare('SELECT * FROM capa ORDER BY viagem_id').all()).results;
  const kv: Record<string, string> = {};
  for (const k of await chavesKV()) {
    const b = await env.ANEXOS.get(k, 'arrayBuffer');
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', b!));
    kv[k] = [...h].join();
  }
  return { linhas, kv };
}
/** Faz o pedido e confere o status, o erro e que nada mudou na tabela nem no KV, byte a byte. */
async function recusa(
  fn: () => Promise<{ status: number; texto: string; json: unknown }>,
  s: number,
  erro: string,
  rotulo: string,
) {
  const antes = await guardado();
  exigir(await fn(), s, erro, rotulo);
  expect(await guardado(), `${rotulo}: banco e KV`).toEqual(antes);
}
/** As duas imagens lidas são as enviadas. */
async function temImagens(p: Pessoa, viagem: string, capa: string, e: Envio) {
  for (const tema of ['claro', 'escuro'] as const) {
    const r = await imagem(p, viagem, capa, tema);
    expect(r.status, tema).toBe(200);
    expect(r.bytes, tema).toEqual(e[tema]);
  }
}
const novasNoKV = async (antes: string[]) => (await chavesKV()).filter((k) => !antes.includes(k));

// ---------------------------------------------------------------------------------------------------------------------
describe('M2: buscar a cidade', () => {
  it('M2 e B6: 200 com até 5 cidades, homônimos distinguidos; pede só cidades e não grava nada', async () => {
    const pedidos = geoapify(() => ({
      results: [
        cidade('Vila Exemplo'),
        cidade('Vila Exemplo', { lat: 12.6 }),
        cidade('Vila Exemplo', { state: undefined, country: 'Outro País' }),
        cidade('Rua', { result_type: 'street' }),
        ...[1, 2, 3, 4].map((n) => cidade(`Vila ${n}`)),
      ],
    }));
    const criador = await pessoa('Criador', LIVRE);
    const viagem = await criador.criarViagem();
    const antes = await guardado();
    const r = await buscar(criador, viagem, '  Vila Exemplo  ');
    exigir(r, 200);
    expect(Object.keys(r.json!)).toEqual(['cidades']);
    const base = { pais: 'País Inventado', lat: 12.5, lng: -45.25 };
    expect(r.json!.cidades).toEqual([
      { ...base, nome: 'Vila Exemplo', regiao: 'Região Norte' },
      { ...base, nome: 'Vila Exemplo', regiao: null, pais: 'Outro País' },
      ...[1, 2, 3].map((n) => ({ ...base, nome: `Vila ${n}`, regiao: 'Região Norte' })),
    ]);
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]!.searchParams.get('type')).toBe('city');
    expect(pedidos[0]!.searchParams.get('text')).toBe('Vila Exemplo');
    expect(pedidos[0]!.searchParams.get('apiKey')).toBe(CHAVE);
    expect(r.texto).not.toContain(CHAVE);
    expect(await guardado()).toEqual(antes);
  });

  it('M2: nenhuma cidade: 200 com lista vazia', async () => {
    geoapify(() => ({ results: [] }));
    const criador = await pessoa('Criador', LIVRE);
    const r = await buscar(criador, await criador.criarViagem(), 'Xyz');
    exigir(r, 200);
    expect(r.json).toEqual({ cidades: [] });
  });

  it('Interface: texto de 1 a 100 caracteres depois de aparar; fora disso 400, sem chamar a Geoapify', async () => {
    const criador = await pessoa('Criador', LIVRE);
    const viagem = await criador.criarViagem();
    const pedidos = geoapify();
    for (const t of ['', '   ', 'v'.repeat(101), 7, null, ['x']])
      exigir(await buscar(criador, viagem, t), 400, 'corpo_invalido', JSON.stringify(t));
    for (const corpo of ['{', '[]', 'null', '{}'])
      exigir(await criador.pedir('POST', `${V(viagem)}/capa/cidades`, corpo), 400, 'corpo_invalido', corpo);
    expect(pedidos).toEqual([]);
    for (const t of ['v', ` ${'v'.repeat(100)} `]) exigir(await buscar(criador, viagem, t), 200, undefined, t);
  });

  it('Interface: 503 busca_indisponivel sem chave, com erro da Geoapify, sem rede e com resposta que não é JSON', async () => {
    const criador = await pessoa('Criador', LIVRE);
    const viagem = await criador.criarViagem();
    for (const [nome, resposta] of [
      ['500', () => new Response('x', { status: 500 })],
      ['401', () => new Response('{}', { status: 401 })],
      ['429', () => new Response('{}', { status: 429 })],
      ['sem rede', () => Promise.reject(new TypeError('rede'))],
      ['não é JSON', () => new Response('<html>')],
    ] as const) {
      geoapify(resposta);
      exigir(await buscar(criador, viagem, 'Vila'), 503, 'busca_indisponivel', nome);
    }
    const pedidos = geoapify();
    for (const GEOAPIFY_KEY of [undefined, '']) {
      criador.enviar = viaApp({ ...LIVRE, GEOAPIFY_KEY } as unknown as Env);
      exigir(await buscar(criador, viagem, 'Vila'), 503, 'busca_indisponivel', 'sem chave');
    }
    expect(pedidos, 'sem chave, ninguém é chamado').toEqual([]);
  });

  it('Interface: a Geoapify que não responde é abandonada em 5 s, com 503', async () => {
    const criador = await pessoa('Criador', LIVRE);
    const viagem = await criador.criarViagem();
    geoapify(
      (sinal) =>
        new Promise((ok, falha) => {
          setTimeout(() => ok({ results: [] }), 9000);
          sinal?.addEventListener('abort', () => falha(sinal.reason as Error));
        }),
    );
    const inicio = Date.now();
    exigir(await buscar(criador, viagem, 'Vila'), 503, 'busca_indisponivel');
    const ms = Date.now() - inicio;
    expect(ms).toBeGreaterThan(4500);
    expect(ms).toBeLessThan(7000);
  });

  it('Interface: o texto procurado não vai para o log do app, nem quando a busca falha', async () => {
    const ditos: string[] = [];
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const)
      vi.spyOn(console, m).mockImplementation((...a: unknown[]) => {
        ditos.push(a.map((x) => (x instanceof Error ? `${x.message} ${x.stack}` : JSON.stringify(x))).join(' '));
      });
    const criador = await pessoa('Criador', LIVRE);
    const viagem = await criador.criarViagem();
    const segredo = 'Vilasecreta';
    exigir(await buscar(criador, viagem, segredo), 200);
    geoapify(() =>
      Promise.reject(new TypeError(`fetch failed: http://geoapify.falso.test/?text=${segredo}&apiKey=${CHAVE}`)),
    );
    exigir(await buscar(criador, viagem, segredo), 503);
    geoapify(() => new Response(segredo, { status: 500 }));
    exigir(await buscar(criador, viagem, segredo), 503);
    for (const proibido of [segredo, CHAVE]) expect(ditos.filter((d) => d.includes(proibido))).toEqual([]);
  });

  it('Interface: busca e PUT dividem 20 por minuto por pessoa; remover e ler não contam, e outra pessoa não é afetada', async () => {
    const e = { ...env, GEOAPIFY_KEY: CHAVE } as unknown as Env;
    const criador = await pessoa('Criador', e);
    const viagem = await criador.criarViagem();
    const outra = await pessoa('Outra', e);
    const daOutra = await outra.criarViagem();
    // O simulador do limite conta por minuto cheio do relógio.
    const resta = 60_000 - (Date.now() % 60_000);
    if (resta < 15_000) await new Promise((ok) => setTimeout(ok, resta + 100));
    let atual: string | null = null;
    for (let i = 0; i < 10; i++) {
      exigir(await buscar(criador, viagem, 'Vila'), 200, undefined, `busca ${i}`);
      const nova = id();
      exigir(await por(criador, viagem, nova, envio(atual)), 200, undefined, `PUT ${i}`);
      atual = nova;
    }
    await recusa(() => buscar(criador, viagem, 'Vila'), 429, 'muitas_tentativas', 'busca 21');
    await recusa(() => por(criador, viagem, id(), envio(atual)), 429, 'muitas_tentativas', 'PUT 22');
    exigir(await buscar(outra, daOutra, 'Vila'), 200);
    exigir(await imagem(criador, viagem, atual!, 'claro'), 200);
    exigir(await remover(criador, viagem, atual!), 204);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('M4 e M5: guardar e ler', () => {
  it('M4 e M5: PUT 200 {ok}; a viagem ganha `capa` para o criador e o membro, e as imagens voltam iguais; a lista não muda', async () => {
    const c = await cenario(LIVRE);
    expect(await capaDe(c.criador, c.viagem), 'M9: sem capa').toBeNull();
    const listaAntes = await c.criador.listar();
    const antes = await chavesKV();
    const [capa, e] = [id(), envio(null, { larguraKm: 7.5 })];
    const r = await por(c.criador, c.viagem, capa, e);
    exigir(r, 200);
    expect(r.json).toEqual({ ok: true });
    const chaves = await novasNoKV(antes);
    expect(chaves).toHaveLength(2);
    for (const p of [c.criador, c.outro]) {
      const v = await p.abrir(c.viagem);
      expect(v.json!.capa).toEqual({ id: capa, ...DADOS, larguraKm: 7.5 });
      for (const k of chaves) expect(v.texto, 'a chave do KV não sai').not.toContain(k);
      await temImagens(p, c.viagem, capa, e);
    }
    expect(await c.criador.listar()).toEqual(listaAntes);
  });

  it('Interface: a imagem vem como image/webp, com nosniff e no-store', async () => {
    const { criador, viagem, capa } = await comCapa();
    for (const tema of ['claro', 'escuro']) {
      const { cabecalhos } = await imagem(criador, viagem, capa, tema);
      expect(cabecalhos.get('Content-Type')).toBe('image/webp');
      expect(cabecalhos.get('X-Content-Type-Options')).toBe('nosniff');
      expect(cabecalhos.get('Cache-Control')).toContain('no-store');
    }
  });

  it('Interface: imagem de capa que não é a atual ou de tema que não existe: 404; arquivo sumido: 503', async () => {
    const { criador, viagem, capa } = await comCapa();
    const nova = id();
    exigir(await imagem(criador, viagem, id(), 'claro'), 404, 'nao_encontrado', 'id qualquer');
    exigir(await por(criador, viagem, nova, envio(capa)), 200);
    exigir(await imagem(criador, viagem, capa, 'claro'), 404, 'nao_encontrado', 'capa antiga');
    exigir(await imagem(criador, viagem, nova, 'azul'), 404, undefined, 'tema');
    const l = await env.DB.prepare('SELECT chave_escuro FROM capa WHERE id = ?')
      .bind(nova)
      .first<{ chave_escuro: string }>();
    await env.ANEXOS.delete(l!.chave_escuro);
    exigir(await imagem(criador, viagem, nova, 'escuro'), 503, 'capa_indisponivel');
    exigir(await imagem(criador, viagem, nova, 'claro'), 200);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('M10: permissões', () => {
  it('M10: membro comum 403 e quem não é membro 404 em buscar, salvar e remover, sem gravar; ex-membro não lê a imagem', async () => {
    const c = await cenario(LIVRE);
    const [capa, e] = [id(), envio()];
    exigir(await por(c.criador, c.viagem, capa, e), 200);
    await temImagens(c.ex, c.viagem, capa, e);
    await tirar(c);
    const pedidos = geoapify();
    for (const [quem, p, status, erro] of [
      ['membro', c.autor, 403, 'sem_permissao'],
      ['ex-membro', c.ex, 404, 'nao_encontrado'],
      ['estranho', c.estranho, 404, 'nao_encontrado'],
      ['sem sessão', c.sem, 401, 'sem_sessao'],
    ] as const) {
      await recusa(() => buscar(p, c.viagem, 'Vila'), status, erro, `${quem}: buscar`);
      await recusa(() => por(p, c.viagem, id(), envio(capa)), status, erro, `${quem}: salvar`);
      await recusa(() => por(p, c.viagem, capa, envio()), status, erro, `${quem}: repetir o id atual`);
      await recusa(() => remover(p, c.viagem, capa), status, erro, `${quem}: remover`);
      if (status === 403) continue;
      for (const tema of ['claro', 'escuro'])
        exigir(await imagem(p, c.viagem, capa, tema), status, erro, `${quem}: ${tema}`);
    }
    expect(pedidos, 'a Geoapify não é chamada').toEqual([]);
    await temImagens(c.autor, c.viagem, capa, e);
    // Viagem que não existe.
    await recusa(() => por(c.criador, id(), id(), envio()), 404, 'nao_encontrado', 'viagem que não existe');
  });

  it('Interface: sessão de outra conta (`X-Conta`) e outra origem são recusadas, sem gravar', async () => {
    const { criador, viagem, capa } = await comCapa();
    const r = new Response(formulario(envio(capa)));
    const tipo = r.headers.get('Content-Type')!;
    const corpo = new Uint8Array(await r.arrayBuffer());
    const com = (h: Record<string, string | null>) =>
      bruto(criador, 'PUT', capaUrl(viagem, id()), corpo, { 'Content-Type': tipo, ...h });
    await recusa(() => com({ 'X-Conta': id() }), 409, 'conta_mudou', 'outra conta');
    await recusa(() => com({ 'X-Conta': null }), 409, 'conta_mudou', 'sem X-Conta');
    const antes = await guardado();
    for (const Origin of ['https://mal.exemplo.test', null])
      expect((await com({ Origin })).status, String(Origin)).toBe(403);
    const apagar = await bruto(criador, 'DELETE', capaUrl(viagem, capa), null, { Origin: 'https://mal.exemplo.test' });
    expect(apagar.status).toBe(403);
    expect(await guardado()).toEqual(antes);
  });

  it('B3: depois de transferir, quem criou recebe 403, e quem recebeu a viagem salva', async () => {
    const { criador, viagem, capa } = await comCapa();
    const bia = await entrarPor(criador, viagem, await pessoa('Bia', LIVRE));
    exigir(await criador.transferir(viagem, bia.id), 200);
    await recusa(() => por(criador, viagem, id(), envio(capa)), 403, 'sem_permissao', 'antiga criadora');
    exigir(await por(bia, viagem, id(), envio(capa)), 200);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('M11: cada erro do PUT deixa a capa antiga inteira e nenhum arquivo novo', () => {
  it('M11: 413 com imagem acima de 200.000 bytes; as duas com 200.000 exatos passam', async () => {
    const { criador, viagem, capa } = await comCapa();
    for (const tema of ['claro', 'escuro'] as const)
      await recusa(
        () => por(criador, viagem, id(), { ...envio(capa), [tema]: webp(200_001) }),
        413,
        'imagem_grande',
        tema,
      );
    const [nova, e] = [id(), { ...envio(capa), claro: webp(200_000), escuro: webp(200_000) }];
    exigir(await por(criador, viagem, nova, e), 200);
    await temImagens(criador, viagem, nova, e);
  });

  it('M11: 413 com corpo acima de 410.000, sem ler nada dele; 411 sem o tamanho', async () => {
    const { criador, viagem, capa } = await comCapa();
    const r = new Response(formulario(envio(capa)));
    const tipo = r.headers.get('Content-Type')!;
    const bytes = new Uint8Array(await r.arrayBuffer());
    let lidos = 0;
    const fluxo = () =>
      new ReadableStream<Uint8Array>(
        {
          pull(ctl) {
            lidos++;
            ctl.enqueue(bytes);
            ctl.close();
          },
        },
        { highWaterMark: 0 },
      );
    const mandarFluxo = (h: Record<string, string>) =>
      bruto(criador, 'PUT', capaUrl(viagem, id()), fluxo(), { 'Content-Type': tipo, ...h });
    await recusa(() => mandarFluxo({ 'Content-Length': '410001' }), 413, 'imagem_grande', '410.001');
    expect(lidos, 'o corpo não foi lido').toBe(0);
    await recusa(() => mandarFluxo({}), 411, 'tamanho_ausente', 'sem Content-Length');
  });

  it('M11: 400 imagem_invalida: outro tipo de arquivo, vazio, cortado ou com tamanho diferente do declarado', async () => {
    const { criador, viagem, capa } = await comCapa();
    const png = webp(500);
    png.set([0x89, 0x50, 0x4e, 0x47]);
    for (const [nome, b] of [
      ['PNG', png],
      ['vazio', new Uint8Array(0)],
      ['cortado', webp(500, 600)],
      ['com sobra', webp(500, 400)],
    ] as const)
      for (const tema of ['claro', 'escuro'] as const)
        await recusa(
          () => por(criador, viagem, id(), { ...envio(capa), [tema]: b }),
          400,
          'imagem_invalida',
          `${tema}: ${nome}`,
        );
  });

  it('M11: 400 corpo_invalido: dados fora da regra, campo faltando ou a mais e corpo que não é formulário', async () => {
    const { criador, viagem, capa } = await comCapa();
    const tentar = (mudar: (f: FormData) => void) => () => {
      const f = formulario(envio(capa));
      mudar(f);
      return mandar(criador, capaUrl(viagem, id()), f);
    };
    for (const extra of [
      { cidade: '' },
      { cidade: 'V'.repeat(101) },
      { lat: 91 },
      { lng: -181 },
      { larguraKm: 2.9 },
      { larguraKm: 60.1 },
      { outro: 1 },
      { anterior: 7 },
    ])
      await recusa(
        () => por(criador, viagem, id(), envio(capa, extra)),
        400,
        'corpo_invalido',
        JSON.stringify(extra).slice(0, 40),
      );
    await recusa(() => por(criador, viagem, id(), { ...envio(capa), dados: '{' }), 400, 'corpo_invalido', 'não é JSON');
    for (const campo of ['dados', 'claro', 'escuro'])
      await recusa(
        tentar((f) => f.delete(campo)),
        400,
        'corpo_invalido',
        `sem ${campo}`,
      );
    await recusa(
      tentar((f) => f.append('outro', 'x')),
      400,
      'corpo_invalido',
      'campo a mais',
    );
    await recusa(
      tentar((f) => f.append('claro', new Blob([webp()]), 'x')),
      400,
      'corpo_invalido',
      'claro duas vezes',
    );
    await recusa(
      tentar((f) => f.set('claro', 'texto')),
      400,
      'corpo_invalido',
      'claro como texto',
    );
    await recusa(
      () =>
        bruto(criador, 'PUT', capaUrl(viagem, id()), new TextEncoder().encode('{}'), {
          'Content-Type': 'application/json',
        }),
      400,
      'corpo_invalido',
      'JSON',
    );
  });

  it('M11: 400 para capaId que não é UUID ou que já é de outra viagem, que continua com a dela', async () => {
    const a = await comCapa();
    const b = await comCapa();
    for (const ruim of ['x', id().slice(1), id().toUpperCase()])
      await recusa(() => por(a.criador, a.viagem, ruim, envio(a.capa)), 400, 'corpo_invalido', ruim);
    await recusa(() => por(a.criador, a.viagem, b.capa, envio(a.capa)), 400, 'corpo_invalido', 'de outra viagem');
    await temImagens(b.criador, b.viagem, b.capa, b.enviado);
  });

  it('M11: 503 falha_ao_guardar quando o KV recusa a primeira ou a segunda imagem', async () => {
    const { criador, viagem, capa, enviado } = await comCapa();
    for (const [nome, passam] of [
      ['a primeira', 0],
      ['a segunda', 1],
    ] as const) {
      let n = 0;
      const kv = kvCom({}, () => (n++ < passam ? Promise.resolve() : Promise.reject(new Error('KV put() falhou'))));
      criador.enviar = viaApp(envCom(kv, { ...LIVRE, ANEXOS: kv }));
      await recusa(() => por(criador, viagem, id(), envio(capa)), 503, 'falha_ao_guardar', nome);
      expect(n, 'o KV foi chamado').toBeGreaterThan(passam);
    }
    await temImagens(criador, viagem, capa, enviado);
  });

  it('Interface: teto de 200 capas no ambiente: a 200ª entra, a 201ª dá 409, e trocar a que existe não conta', async () => {
    const { criador, viagem, capa } = await comCapa();
    const [na200, na201] = [await criador.criarViagem(), await criador.criarViagem()];
    const dono = await conta('Figurante');
    const agora = Date.now();
    const n = (await env.DB.prepare('SELECT count(*) AS n FROM capa').first<{ n: number }>())!.n;
    const falsas = Array.from({ length: 199 - n }, () => id());
    try {
      for (let i = 0; i < falsas.length; i += 40)
        await env.DB.batch(
          falsas
            .slice(i, i + 40)
            .flatMap((v) => [
              env.DB.prepare(
                "INSERT INTO viagem (id, nome, data_inicio, data_fim, criador_id, criado_em, atualizado_em) VALUES (?, 'Cheia', '2027-01-01', '2027-01-02', ?, ?, ?)",
              ).bind(v, dono.id, agora, agora),
              env.DB.prepare(
                "INSERT INTO capa (viagem_id, id, cidade, lat, lng, largura_km, chave_claro, chave_escuro, criado_em) VALUES (?, ?, 'Vila', 1, 1, 13, ?, ?, ?)",
              ).bind(v, id(), id(), id(), agora),
            ]),
        );
      exigir(await por(criador, na200, id(), envio()), 200, undefined, 'a 200ª');
      await recusa(() => por(criador, na201, id(), envio()), 409, 'limite_de_capas', 'a 201ª');
      exigir(await por(criador, viagem, id(), envio(capa)), 200, undefined, 'trocar');
    } finally {
      await env.DB.prepare('DELETE FROM viagem WHERE criador_id = ?').bind(dono.id).run();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('M12: `anterior` e repetição', () => {
  it('M12: `anterior` diferente da capa atual: 409 capa_mudou; um envio atrasado não traz a capa velha de volta', async () => {
    const criador = await pessoa('Criador', LIVRE);
    const viagem = await criador.criarViagem();
    await recusa(() => por(criador, viagem, id(), envio(id())), 409, 'capa_mudou', 'a tela mostra uma, e não há');
    const [a, b, eA, eB] = [id(), id(), envio(), envio()];
    exigir(await por(criador, viagem, a, eA), 200);
    await recusa(() => por(criador, viagem, id(), envio()), 409, 'capa_mudou', 'a tela mostra a praia');
    exigir(await por(criador, viagem, b, { ...eB, dados: { ...DADOS, anterior: a } }), 200);
    await recusa(() => por(criador, viagem, a, eA), 409, 'capa_mudou', 'o primeiro envio, atrasado');
    await temImagens(criador, viagem, b, eB);
  });

  it('M12: o mesmo PUT duas vezes: 200, uma capa só, sem gravar de novo nem deixar sobras', async () => {
    const antes = await chavesKV();
    const { criador, viagem, capa, enviado } = await comCapa();
    const depois = await guardado();
    exigir(await por(criador, viagem, capa, enviado), 200);
    // Mesmo com outro conteúdo: o id atual não é gravado de novo.
    exigir(await por(criador, viagem, capa, envio(null, { cidade: 'Outra' })), 200);
    expect(await guardado()).toEqual(depois);
    expect(await novasNoKV(antes)).toHaveLength(2);
  });

  it('M12: dois PUT ao mesmo tempo: o mesmo id dá 200 nos dois; ids diferentes, um 200 e um 409; sempre dois arquivos', async () => {
    const criador = await pessoa('Criador', LIVRE);
    const viagem = await criador.criarViagem();
    const antes = await chavesKV();
    const [a, eA] = [id(), envio()];
    const iguais = await Promise.all([por(criador, viagem, a, eA), por(criador, viagem, a, eA)]);
    expect(iguais.map((r) => r.status)).toEqual([200, 200]);
    expect(await novasNoKV(antes)).toHaveLength(2);
    await temImagens(criador, viagem, a, eA);
    const [b, c, eB, eC] = [id(), id(), envio(a), envio(a)];
    const r = await Promise.all([por(criador, viagem, b, eB), por(criador, viagem, c, eC)]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(r.find((x) => x.status === 409)!.json).toEqual({ erro: 'capa_mudou' });
    expect(await novasNoKV(antes)).toHaveLength(2);
    await (r[0]!.status === 200 ? temImagens(criador, viagem, b, eB) : temImagens(criador, viagem, c, eC));
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('M9 e M17: remover e apagar os arquivos', () => {
  it('M9 e M17: remover: 204, a viagem volta à praia e os dois arquivos somem; id que não é o atual: 409', async () => {
    const antes = await chavesKV();
    const { criador, viagem, capa } = await comCapa();
    await recusa(() => remover(criador, viagem, id()), 409, 'capa_mudou', 'outro id');
    exigir(await remover(criador, viagem, capa), 204);
    expect(await capaDe(criador, viagem)).toBeNull();
    expect(await novasNoKV(antes)).toEqual([]);
    exigir(await imagem(criador, viagem, capa, 'claro'), 404, 'nao_encontrado');
    exigir(await remover(criador, viagem, capa), 409, 'capa_mudou', 'já removida');
    exigir(await por(criador, viagem, id(), envio()), 200, undefined, 'capa nova depois de remover');
  });

  it('M17: trocar apaga os dois arquivos antigos; excluir a viagem apaga os da capa', async () => {
    const antes = await chavesKV();
    const { criador, viagem, capa } = await comCapa();
    const velhos = await novasNoKV(antes);
    exigir(await por(criador, viagem, id(), envio(capa)), 200);
    const novos = await novasNoKV(antes);
    expect(novos).toHaveLength(2);
    expect(novos.filter((k) => velhos.includes(k))).toEqual([]);
    exigir(await criador.excluir(viagem), 204);
    expect(await novasNoKV(antes)).toEqual([]);
    expect(await env.DB.prepare('SELECT 1 FROM capa WHERE viagem_id = ?').bind(viagem).first()).toBeNull();
  });

  it('M17: ao trocar, o KV falha ao apagar os dois arquivos antigos: 200, a capa nova vale inteira, e a falha vai para o log', async () => {
    const ditos: string[] = [];
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const)
      vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void ditos.push(a.map(String).join(' ')));
    const antes = await chavesKV();
    const { criador, viagem, capa } = await comCapa();
    const segunda = id();
    exigir(await por(criador, viagem, segunda, envio(capa)), 200);
    const velhos = await novasNoKV(antes);
    expect(velhos).toHaveLength(2);
    expect(ditos, 'controle: a troca sem falha não vai para o log').toEqual([]);

    const tentados: string[] = [];
    let rejeitados = 0;
    const kv = {
      ...kvCom({}),
      delete: async (k: string) => {
        tentados.push(k);
        await Promise.resolve();
        rejeitados++;
        throw new Error('KV delete() falhou (simulado)');
      },
    } as unknown as KVNamespace;
    criador.enviar = viaApp(envCom(kv, { ...LIVRE, ANEXOS: kv }));
    const [nova, e] = [id(), envio(segunda)];
    const r = await por(criador, viagem, nova, e);
    exigir(r, 200);
    expect(r.json).toEqual({ ok: true });
    // A exclusão pode terminar depois da resposta.
    await vi.waitFor(() => expect([...new Set(tentados)].sort()).toEqual([...velhos].sort()));
    await vi.waitFor(() => expect(rejeitados, 'a exclusão rejeitou').toBe(tentados.length));
    await vi.waitFor(() => expect(ditos.length, 'a falha está no log').toBeGreaterThan(0));

    criador.enviar = viaApp(LIVRE);
    expect(await chavesKV(), 'os antigos continuam lá: a falha foi de verdade').toEqual(expect.arrayContaining(velhos));
    expect(await capaDe(criador, viagem)).toEqual({ id: nova, ...DADOS });
    await temImagens(criador, viagem, nova, e);
    exigir(await imagem(criador, viagem, segunda, 'claro'), 404, 'nao_encontrado', 'a capa antiga');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('B4: o banco falha depois de os arquivos serem guardados', () => {
  /**
   * D1 com falha na gravação da capa. `gravou`: a escrita vale, mas a resposta se perde. `cego`: depois da falha, nenhuma
   * leitura funciona. A escrita é reconhecida pelo SQL, sozinha ou dentro de um `batch`.
   */
  function bancoCom({ gravou, cego }: { gravou: boolean; cego: boolean }) {
    const s = { falhas: 0 };
    const escreve = (q: string) => /^\s*(insert|update|with|replace)\b/i.test(q) && /\bcapa\b/i.test(q);
    const real = new WeakMap<object, { st: D1PreparedStatement; q: string }>();
    const executar = async <T>(qs: string[], fn: () => Promise<T>): Promise<T> => {
      if (s.falhas > 0 && cego) throw new Error('D1_ERROR: banco fora (simulado)');
      if (s.falhas > 0 || !qs.some(escreve)) return fn();
      s.falhas++;
      if (gravou) await fn();
      throw new Error('D1_ERROR: resposta perdida (simulado)');
    };
    const embrulhar = (st: D1PreparedStatement, q: string): D1PreparedStatement => {
      const w = {
        bind: (...a: unknown[]) => embrulhar(st.bind(...a), q),
        run: () => executar([q], () => st.run()),
        all: () => executar([q], () => st.all()),
        first: (...a: []) => executar([q], () => st.first(...a)),
        raw: (...a: []) => executar([q], () => st.raw(...a)),
      } as unknown as D1PreparedStatement;
      real.set(w, { st, q });
      return w;
    };
    const DB = {
      prepare: (q: string) => embrulhar(env.DB.prepare(q), q),
      batch: (l: D1PreparedStatement[]) => {
        const rs = l.map((x) => real.get(x)!);
        return executar(
          rs.map((x) => x.q),
          () => env.DB.batch(rs.map((x) => x.st)),
        );
      },
    } as unknown as D1Database;
    return { DB, s };
  }

  it('B4: a gravação não valeu, e o servidor sabe: 503, a capa antiga inteira e os arquivos novos apagados', async () => {
    const { criador, viagem, capa, enviado } = await comCapa();
    const { DB, s } = bancoCom({ gravou: false, cego: false });
    criador.enviar = viaApp({ ...LIVRE, DB } as Env);
    await recusa(() => por(criador, viagem, id(), envio(capa)), 503, 'falha_ao_guardar', 'não gravou');
    expect(s.falhas, 'a falha aconteceu').toBe(1);
    await temImagens(criador, viagem, capa, enviado);
  });

  it('B4: a gravação valeu, mas a resposta do banco se perdeu: a capa nova fica com as duas imagens', async () => {
    const antes = await chavesKV();
    const { criador, viagem, capa } = await comCapa();
    const { DB, s } = bancoCom({ gravou: true, cego: false });
    criador.enviar = viaApp({ ...LIVRE, DB } as Env);
    const [nova, e] = [id(), envio(capa)];
    exigir(await por(criador, viagem, nova, e), 200);
    expect(s.falhas, 'a falha aconteceu').toBe(1);
    criador.enviar = viaApp(LIVRE);
    expect(await capaDe(criador, viagem)).toMatchObject({ id: nova });
    await temImagens(criador, viagem, nova, e);
    expect(await novasNoKV(antes), 'os antigos saem').toHaveLength(2);
  });

  for (const gravou of [true, false])
    it(`B4: na dúvida (o banco não responde à releitura; a gravação ${gravou ? 'valeu' : 'não valeu'}): 503 e nenhum arquivo apagado`, async () => {
      const { criador, viagem, capa, enviado } = await comCapa();
      const antes = await chavesKV();
      const { DB, s } = bancoCom({ gravou, cego: true });
      criador.enviar = viaApp({ ...LIVRE, DB } as Env);
      const [nova, e] = [id(), envio(capa)];
      exigir(await por(criador, viagem, nova, e), 503, 'falha_ao_guardar');
      expect(s.falhas, 'a falha aconteceu').toBe(1);
      criador.enviar = viaApp(LIVRE);
      expect(await novasNoKV(antes), 'a sobra fica').toHaveLength(2);
      expect(await chavesKV()).toEqual(expect.arrayContaining(antes));
      // Seja qual for a que vale, ela abre inteira.
      await (gravou ? temImagens(criador, viagem, nova, e) : temImagens(criador, viagem, capa, enviado));
    });
});
