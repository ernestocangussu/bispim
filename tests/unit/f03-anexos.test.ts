import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { conta, entrarPor } from './f14-apoio';
import {
  A,
  anexar,
  baixar,
  bruto,
  bytesAleatorios,
  bytesGrandes,
  cenario,
  chavesD1,
  chavesKV,
  criarReserva,
  emLotes,
  enviar,
  envCom,
  estado,
  exigir,
  hash,
  kvCom,
  linhaAnexo,
  linhaReserva,
  lista,
  MIB,
  nadaMuda,
  pessoa,
  R,
  semOrfaoNovo,
  V,
  viaApp,
} from './f03-apoio';

// F03 pela API: anexos (envio, download, limites, exclusão, falhas do KV pela costura de src/worker/arquivos.ts).

vi.setConfig({ testTimeout: 120_000 });
afterEach(() => vi.restoreAllMocks());

const TIPOS: [string, string, string][] = [
  ['bilhete.pdf', 'pdf', 'application/pdf'],
  ['foto.jpg', 'jpeg', 'image/jpeg'],
  ['foto.jpeg', 'jpeg', 'image/jpeg'],
  ['mapa.png', 'png', 'image/png'],
  ['tela.webp', 'webp', 'image/webp'],
  ['iphone.heic', 'heic', 'image/heic'],
  ['cartao.pkpass', 'pkpass', 'application/vnd.apple.pkpass'],
  ['MAIUSCULA.PDF', 'pdf', 'application/pdf'],
  ['Misto.JpEg', 'jpeg', 'image/jpeg'],
];

/** RFC 5987: percent-encoding de UTF-8, inclusive '()* (que o encodeURIComponent deixa passar). */
const rfc5987 = (s: string) =>
  encodeURIComponent(s).replace(/['()*!]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const nomeBaixado = (h: Headers) => {
  const cd = h.get('Content-Disposition') ?? '';
  const m = /filename\*=UTF-8''([^;\s]+)/i.exec(cd);
  return m ? decodeURIComponent(m[1]!) : null;
};

function conferirCabecalhos(h: Headers, contentType: string, rotulo: string) {
  expect(h.get('Content-Type'), rotulo).toBe(contentType);
  expect(h.get('Content-Disposition') ?? '', rotulo).toMatch(/^attachment\s*;/);
  expect(h.get('Content-Security-Policy'), rotulo).toBe("sandbox; default-src 'none'");
  expect(h.get('X-Content-Type-Options'), rotulo).toBe('nosniff');
  expect(h.get('Cache-Control'), rotulo).toBe('private, no-store');
}

async function comReserva(e = env) {
  const c = await cenario(e);
  const reserva = await criarReserva(c.autor, c.viagem);
  return { ...c, reserva };
}

describe('C8: enviar e baixar cada tipo', () => {
  it('C8: PDF, JPEG, PNG, WebP, HEIC e .pkpass (pelo SELF.fetch) → bytes idênticos e cabeçalhos da seção Download', async () => {
    // Pelo SELF.fetch, o caminho real do pedido (Content-Length posto pelo runtime).
    const criador = await conta('Criador');
    const viagem = await criador.criarViagem();
    const membro = await entrarPor(criador, viagem, await conta('Membro'));
    const reserva = await criarReserva(criador, viagem);
    for (const [nome, tipo, mime] of TIPOS) {
      const b = bytesAleatorios(1000 + nome.length);
      // O Content-Type do pedido é ignorado.
      const r = await enviar(criador, viagem, reserva, nome, b, { 'Content-Type': 'text/html' });
      exigir(r, 201, undefined, nome);
      expect(r.json, nome).toEqual({ id: expect.any(String), nome, tipo, tamanho: b.byteLength });
      const id = r.json!.id as string;
      const d = await baixar(membro, viagem, reserva, id);
      exigir(d, 200, undefined, nome);
      expect(await hash(d.bytes), nome).toBe(await hash(b));
      conferirCabecalhos(d.cabecalhos, mime, nome);
      expect(nomeBaixado(d.cabecalhos), nome).toBe(nome);
      const linha = await env.DB.prepare('SELECT tipo, tamanho, nome, enviado_por FROM anexo WHERE id = ?')
        .bind(id)
        .first();
      expect(linha, nome).toEqual({ tipo, tamanho: b.byteLength, nome, enviado_por: criador.id });
    }
    const [item] = await lista(membro, viagem);
    expect(item!.anexos.map((a) => [a.nome, a.tipo])).toEqual(expect.arrayContaining(TIPOS.map(([n, t]) => [n, t])));
    for (const a of item!.anexos) expect(Object.keys(a).sort()).toEqual(['id', 'nome', 'tamanho', 'tipo']);
  });

  it('C8: arquivo de 1 MiB e de 15 MiB exatos (o limite) chegam iguais', async () => {
    const c = await comReserva();
    for (const n of [MIB, 15 * MIB]) {
      const b = bytesGrandes(n);
      const r = await enviar(c.autor, c.viagem, c.reserva, `grande-${n}.pdf`, b);
      exigir(r, 201, undefined, String(n));
      const d = await baixar(c.outro, c.viagem, c.reserva, r.json!.id as string);
      expect(d.bytes.byteLength).toBe(n);
      expect(await hash(d.bytes)).toBe(await hash(b));
    }
  });

  it('Segurança: a chave do KV nunca sai na API', async () => {
    const c = await comReserva();
    const r = await enviar(c.autor, c.viagem, c.reserva, 'x.pdf', bytesAleatorios(10));
    const chaves = await chavesD1();
    const l = await c.outro.pedir('GET', `${V(c.viagem)}/reservas`);
    for (const k of chaves) {
      expect(r.texto).not.toContain(k);
      expect(l.texto).not.toContain(k);
    }
  });
});

describe('C9: tipo de arquivo', () => {
  it('C9: extensão fora da lista (.svg, .html incluídos) → 400 tipo_de_arquivo, nada no D1 nem no KV', async () => {
    const c = await comReserva();
    for (const nome of [
      'x.svg',
      'x.html',
      'x.htm',
      'x.xhtml',
      'x.js',
      'x.exe',
      'x.gif',
      'x.pdf.html',
      'semextensao',
      'x.',
      'pdf',
      'x.pdf ',
      '.pdf.svg',
    ])
      exigir(
        await nadaMuda(() => enviar(c.autor, c.viagem, c.reserva, nome, bytesAleatorios(20)), nome),
        400,
        nome === 'x.pdf ' ? undefined : 'tipo_de_arquivo',
        nome,
      );
  });

  it('C9: HTML renomeado para .pdf é servido como application/pdf, attachment e sandbox', async () => {
    const c = await comReserva();
    const html = new TextEncoder().encode('<html><script>alert(document.cookie)</script></html>');
    const id = await anexar(c.autor, c.viagem, c.reserva, 'pagina.pdf', html);
    const d = await baixar(c.outro, c.viagem, c.reserva, id);
    exigir(d, 200);
    conferirCabecalhos(d.cabecalhos, 'application/pdf', 'html como pdf');
    expect(await hash(d.bytes)).toBe(await hash(html));
  });
});

describe('C10: tamanho', () => {
  it('C10: acima de 15 MiB → 413 arquivo_grande; nada no D1 nem no KV', async () => {
    const c = await comReserva();
    exigir(
      await nadaMuda(() => enviar(c.autor, c.viagem, c.reserva, 'grande.pdf', bytesGrandes(15 * MIB + 1))),
      413,
      'arquivo_grande',
    );
    // Pelo Content-Length, sem esperar o corpo.
    const pouco = new ReadableStream<Uint8Array>({
      start(ctl) {
        ctl.enqueue(bytesAleatorios(10));
        ctl.close();
      },
    });
    exigir(
      await nadaMuda(() =>
        bruto(c.autor, 'POST', `${R(c.viagem, c.reserva)}/anexos?nome=g.pdf`, pouco, {
          'Content-Length': String(16 * MIB),
        }),
      ),
      413,
      'arquivo_grande',
      'Content-Length declarado',
    );
  });

  it('C10: sem Content-Length → 411 tamanho_ausente; nada no D1 nem no KV', async () => {
    const c = await comReserva();
    const fluxo = new ReadableStream<Uint8Array>({
      start(ctl) {
        ctl.enqueue(bytesAleatorios(100));
        ctl.close();
      },
    });
    const r = await nadaMuda(() => bruto(c.autor, 'POST', `${R(c.viagem, c.reserva)}/anexos?nome=s.pdf`, fluxo));
    exigir(r, 411, 'tamanho_ausente');
  });

  it('C10: corpo que termina antes do Content-Length (conexão cortada) → nada no D1 nem no KV', async () => {
    const c = await comReserva();
    const curto = new ReadableStream<Uint8Array>({
      start(ctl) {
        ctl.enqueue(bytesAleatorios(500));
        ctl.close();
      },
    });
    const r1 = await nadaMuda(() =>
      bruto(c.autor, 'POST', `${R(c.viagem, c.reserva)}/anexos?nome=c.pdf`, curto, { 'Content-Length': '1000' }),
    );
    expect(r1.status, r1.texto).not.toBe(201);
    if (r1.json && r1.status === 400) expect(r1.json).toEqual({ erro: 'tamanho_errado' });
    // Mais bytes do que o declarado também não grava (bytes diferentes do Content-Length).
    const longo = new ReadableStream<Uint8Array>({
      start(ctl) {
        ctl.enqueue(bytesAleatorios(1500));
        ctl.close();
      },
    });
    const r2 = await nadaMuda(() =>
      bruto(c.autor, 'POST', `${R(c.viagem, c.reserva)}/anexos?nome=l.pdf`, longo, { 'Content-Length': '1000' }),
    );
    expect(r2.status, r2.texto).not.toBe(201);
  });

  it('B5: sem internet no meio do envio (o fluxo dá erro) → nada gravado', async () => {
    const c = await comReserva();
    let n = 0;
    const cortado = new ReadableStream<Uint8Array>({
      pull(ctl) {
        if (n++ < 3) ctl.enqueue(bytesAleatorios(1000));
        else ctl.error(new Error('conexão perdida'));
      },
    });
    const r = await nadaMuda(() =>
      bruto(c.autor, 'POST', `${R(c.viagem, c.reserva)}/anexos?nome=cortado.pdf`, cortado, {
        'Content-Length': '10000',
      }).catch((e: unknown) => ({ status: 0, texto: String(e), json: null })),
    );
    expect(r.status).not.toBe(201);
  });

  it('B4: arquivo de 0 byte → 400 arquivo_vazio, nada no KV', async () => {
    const c = await comReserva();
    exigir(
      await nadaMuda(() => enviar(c.autor, c.viagem, c.reserva, 'vazio.pdf', new Uint8Array(0))),
      400,
      'arquivo_vazio',
    );
  });
});

describe('C4: nome do arquivo', () => {
  it('C4: nome_de_arquivo_invalido (vazio, ausente, barras, controle, formato Cf como U+202E, acima de 120) → 400, nada gravado', async () => {
    const c = await comReserva();
    const casos = [
      '',
      'a/b.pdf',
      'a\\b.pdf',
      'a\u0000b.pdf',
      'a\nb.pdf',
      'a\u0007.pdf',
      'a\u007f.pdf',
      'fdp.\u202Efdp.pdf',
      'a\u200Bb.pdf',
      'a\u2066b.pdf',
      'a\uFEFFb.pdf',
      `${'a'.repeat(117)}.pdf`,
    ];
    for (const nome of casos)
      exigir(
        await nadaMuda(() => enviar(c.autor, c.viagem, c.reserva, nome, bytesAleatorios(10)), JSON.stringify(nome)),
        400,
        'nome_de_arquivo_invalido',
        JSON.stringify(nome),
      );
    exigir(
      await nadaMuda(() => bruto(c.autor, 'POST', `${R(c.viagem, c.reserva)}/anexos`, bytesAleatorios(10))),
      400,
      undefined,
      'sem ?nome',
    );
    // 120 caracteres é aceito.
    exigir(await enviar(c.autor, c.viagem, c.reserva, `${'a'.repeat(116)}.pdf`, bytesAleatorios(10)), 201);
  });

  it('B3: acento, emoji, espaço e caracteres especiais → salvo e baixado com o mesmo nome; mesmo nome duas vezes é permitido', async () => {
    const c = await comReserva();
    const nomes = [
      'Cartão de embarque São Paulo.pdf',
      'Hotel 🏨 Lisboa.jpg',
      "d'Ávila (cópia)*.png",
      'a%20b;c,"d".pdf',
      '日本語.webp',
    ];
    for (const nome of nomes) {
      const r = await enviar(c.autor, c.viagem, c.reserva, nome, bytesAleatorios(10));
      exigir(r, 201, undefined, nome);
      expect(r.json!.nome).toBe(nome);
      const d = await baixar(c.outro, c.viagem, c.reserva, r.json!.id as string);
      expect(nomeBaixado(d.cabecalhos), nome).toBe(nome);
      expect(d.cabecalhos.get('Content-Disposition'), nome).toContain(`filename*=UTF-8''${rfc5987(nome)}`);
      // Sem quebra de linha nem aspas soltas no cabeçalho.
      expect(d.cabecalhos.get('Content-Disposition'), nome).not.toMatch(/[\r\n]/);
    }
    const a = await enviar(c.autor, c.viagem, c.reserva, 'igual.pdf', bytesAleatorios(10));
    const b = await enviar(c.autor, c.viagem, c.reserva, 'igual.pdf', bytesAleatorios(11));
    exigir(a, 201);
    exigir(b, 201);
    expect(a.json!.id).not.toBe(b.json!.id);
    expect((await lista(c.outro, c.viagem))[0]!.anexos.filter((x) => x.nome === 'igual.pdf')).toHaveLength(2);
  });
});

describe('C11: limites, inclusive com pedidos simultâneos', () => {
  it('C11: 10 anexos por reserva: o 11º → 409 limite_de_anexos, nada no KV', async () => {
    const c = await comReserva();
    for (let i = 0; i < 10; i++) await anexar(c.autor, c.viagem, c.reserva, `${i}.pdf`);
    exigir(
      await nadaMuda(() => enviar(c.autor, c.viagem, c.reserva, '11.pdf', bytesAleatorios(10))),
      409,
      'limite_de_anexos',
    );
  });

  it('C11: 10 anexos por reserva, com 3 envios simultâneos para a última vaga → só um entra, os recusados não ficam no KV', async () => {
    const c = await comReserva();
    await emLotes(Array.from({ length: 9 }, () => linhaAnexo(c.viagem, c.reserva, c.autor.id)));
    const antes = await chavesKV();
    const rs = await Promise.all(
      [0, 1, 2].map((i) => enviar(i === 1 ? c.criador : c.autor, c.viagem, c.reserva, `${i}.pdf`, bytesAleatorios(30))),
    );
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    for (const r of rs.filter((x) => x.status === 409)) expect(r.json).toEqual({ erro: 'limite_de_anexos' });
    expect(await chavesD1('reserva_id = ?', c.reserva)).toHaveLength(10);
    await semOrfaoNovo(antes);
    expect((await chavesKV()).length - antes.length).toBe(1);
  });

  it('C11: 300 anexos por viagem, com 2 envios simultâneos para a última vaga', async () => {
    const c = await cenario();
    const reservas = Array.from({ length: 30 }, () => crypto.randomUUID());
    await emLotes(reservas.map((id) => linhaReserva(c.viagem, c.autor.id, id)));
    await emLotes(
      reservas.flatMap((id, k) =>
        Array.from({ length: k === 29 ? 9 : 10 }, () => linhaAnexo(c.viagem, id, c.autor.id)),
      ),
    );
    const alvo = await criarReserva(c.autor, c.viagem);
    const antes = await chavesKV();
    const rs = await Promise.all([0, 1].map((i) => enviar(c.autor, c.viagem, alvo, `${i}.pdf`, bytesAleatorios(30))));
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(rs.find((r) => r.status === 409)!.json).toEqual({ erro: 'limite_de_anexos' });
    expect(await chavesD1('viagem_id = ?', c.viagem)).toHaveLength(300);
    await semOrfaoNovo(antes);
    exigir(
      await nadaMuda(() => enviar(c.criador, c.viagem, alvo, 'mais.pdf', bytesAleatorios(5))),
      409,
      'limite_de_anexos',
    );
  });

  it('C11: 300 reservas por viagem, com 2 criações simultâneas para a última vaga', async () => {
    const c = await cenario(env, { inicio: '2027-01-10', fim: '2027-02-10' }); // cobre 02/02 (I09)
    await emLotes(Array.from({ length: 299 }, () => linhaReserva(c.viagem, c.autor.id)));
    const rs = await Promise.all(
      [c.autor, c.outro].map((p) =>
        p.pedir('POST', `${V(c.viagem)}/reservas`, {
          tipo: 'outro',
          titulo: 'Última',
          inicio: { local: '2027-02-02', fuso: 'Europe/Paris' },
        }),
      ),
    );
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(rs.find((r) => r.status === 409)!.json).toEqual({ erro: 'limite_de_reservas' });
    const { n } = (await env.DB.prepare('SELECT COUNT(*) AS n FROM reserva WHERE viagem_id = ?')
      .bind(c.viagem)
      .first<{ n: number }>())!;
    expect(n).toBe(300);
    exigir(
      await nadaMuda(() =>
        c.criador.pedir('POST', `${V(c.viagem)}/reservas`, {
          tipo: 'outro',
          titulo: 'X',
          inicio: { local: '2027-02-02', fuso: 'Europe/Paris' },
        }),
      ),
      409,
      'limite_de_reservas',
    );
  });

  it('C11: 200 MiB por viagem, com 2 envios simultâneos que só cabem um → 409 espaco_da_viagem, nada no KV', async () => {
    const c = await comReserva();
    const outra = await criarReserva(c.autor, c.viagem, { titulo: 'Cheia' });
    await linhaAnexo(c.viagem, outra, c.autor.id, 200 * MIB - 100).run();
    const antes = await chavesKV();
    const rs = await Promise.all(
      [0, 1].map((i) => enviar(c.autor, c.viagem, c.reserva, `${i}.pdf`, bytesAleatorios(60))),
    );
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(rs.find((r) => r.status === 409)!.json).toEqual({ erro: 'espaco_da_viagem' });
    await semOrfaoNovo(antes);
    expect((await chavesKV()).length - antes.length).toBe(1);
    // Exatamente até 200 MiB cabe; um byte a mais, não.
    exigir(await enviar(c.autor, c.viagem, c.reserva, 'cabe.pdf', bytesAleatorios(40)), 201, undefined, 'até 200 MiB');
    exigir(
      await nadaMuda(() => enviar(c.autor, c.viagem, c.reserva, 'nao.pdf', bytesAleatorios(1))),
      409,
      'espaco_da_viagem',
    );
  });

  it('C11: soma do ambiente (ANEXOS_MAX_MB = 600 da configuração), com 2 envios simultâneos que só cabem um → 507 espaco_esgotado', async () => {
    const dono = await pessoa('Dono');
    const cheia = await dono.criarViagem('Enchimento');
    const rc = await criarReserva(dono, cheia);
    const { s } = (await env.DB.prepare('SELECT COALESCE(SUM(tamanho), 0) AS s FROM anexo').first<{ s: number }>())!;
    const enchimento = 600 * MIB - s - 100;
    await linhaAnexo(cheia, rc, dono.id, enchimento, 'enchimento-f03').run();
    try {
      const c = await comReserva();
      const antes = await chavesKV();
      const rs = await Promise.all(
        [0, 1].map((i) => enviar(c.autor, c.viagem, c.reserva, `${i}.pdf`, bytesAleatorios(60))),
      );
      expect(rs.map((r) => r.status).sort()).toEqual([201, 507]);
      expect(rs.find((r) => r.status === 507)!.json).toEqual({ erro: 'espaco_esgotado' });
      await semOrfaoNovo(antes);
      exigir(await enviar(c.autor, c.viagem, c.reserva, 'cabe.pdf', bytesAleatorios(40)), 201, undefined, 'até o teto');
      exigir(
        await nadaMuda(() => enviar(c.autor, c.viagem, c.reserva, 'nao.pdf', bytesAleatorios(1))),
        507,
        'espaco_esgotado',
      );
    } finally {
      await env.DB.prepare("DELETE FROM anexo WHERE chave = 'enchimento-f03'").run();
    }
  });

  it('C11: ANEXOS_MAX_MB é lido do Worker (150, como no ambiente de teste)', async () => {
    const e = envCom(env.ANEXOS, { ANEXOS_MAX_MB: 150 });
    const dono = await pessoa('Dono', e);
    const cheia = await dono.criarViagem('Enchimento');
    const rc = await criarReserva(dono, cheia);
    const { s } = (await env.DB.prepare('SELECT COALESCE(SUM(tamanho), 0) AS s FROM anexo').first<{ s: number }>())!;
    await linhaAnexo(cheia, rc, dono.id, 150 * MIB - s - 10, 'enchimento-150').run();
    try {
      const c = await comReserva(e);
      exigir(
        await nadaMuda(() => enviar(c.autor, c.viagem, c.reserva, 'x.pdf', bytesAleatorios(11))),
        507,
        'espaco_esgotado',
      );
      exigir(await enviar(c.autor, c.viagem, c.reserva, 'y.pdf', bytesAleatorios(10)), 201);
    } finally {
      await env.DB.prepare("DELETE FROM anexo WHERE chave = 'enchimento-150'").run();
    }
  });
});

describe('C12: excluir apaga as linhas e as chaves do KV', () => {
  it('C12: excluir anexo e excluir reserva → linhas e chaves somem', async () => {
    const c = await comReserva();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push(await anexar(c.autor, c.viagem, c.reserva, `${i}.pdf`));
    const outra = await criarReserva(c.autor, c.viagem, { pessoas: [c.outro.id] });
    const daOutra = await anexar(c.autor, c.viagem, outra);
    const [chaveOutra] = await chavesD1('id = ?', daOutra);
    const chaves = await chavesD1('reserva_id = ?', c.reserva);

    exigir(await c.autor.pedir('DELETE', A(c.viagem, c.reserva, ids[0]!)), 204);
    expect(await chavesD1('id = ?', ids[0])).toEqual([]);
    expect((await chavesKV()).filter((k) => chaves.includes(k))).toHaveLength(2);
    exigir(await c.autor.pedir('DELETE', A(c.viagem, c.reserva, ids[0]!)), 404, 'nao_encontrado', 'de novo');

    exigir(await c.criador.pedir('DELETE', R(c.viagem, c.reserva)), 204);
    expect(await chavesD1('reserva_id = ?', c.reserva)).toEqual([]);
    const kv = await chavesKV();
    for (const k of chaves) expect(kv).not.toContain(k);
    expect(kv).toContain(chaveOutra);
    expect((await lista(c.outro, c.viagem)).map((i) => i.id)).toEqual([outra]);
    exigir(await c.criador.pedir('DELETE', R(c.viagem, c.reserva)), 404, 'nao_encontrado', 'de novo');
    // "para quem" some com a reserva.
    exigir(await c.criador.pedir('DELETE', R(c.viagem, outra)), 204);
    const { n } = (await env.DB.prepare('SELECT COUNT(*) AS n FROM reserva_pessoa WHERE reserva_id = ?')
      .bind(outra)
      .first<{ n: number }>())!;
    expect(n).toBe(0);
    expect(await chavesKV()).not.toContain(chaveOutra);
  });

  for (const modo of ['erro', 'cota'] as const)
    it(`C12${modo === 'cota' ? '/B9' : ''}: KV ${modo === 'cota' ? 'sem cota de exclusões' : 'falhando'} ao apagar → sucesso, o anexo some da API, o erro vai para o log, as chaves ficam órfãs`, async () => {
      const e = envCom(kvCom({ delete: modo }));
      const c = await comReserva(e);
      const log = [vi.spyOn(console, 'error'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'log')];
      const chamadas = () => log.reduce((n, s) => n + s.mock.calls.length, 0);

      const a1 = await anexar(c.autor, c.viagem, c.reserva);
      const [k1] = await chavesD1('id = ?', a1);
      let antes = chamadas();
      exigir(await c.autor.pedir('DELETE', A(c.viagem, c.reserva, a1)), 204, undefined, 'anexo');
      expect(chamadas(), 'log do anexo').toBeGreaterThan(antes);
      expect((await lista(c.outro, c.viagem))[0]!.anexos).toEqual([]);
      expect(await chavesD1('id = ?', a1)).toEqual([]);
      expect(await chavesKV()).toContain(k1);

      await anexar(c.autor, c.viagem, c.reserva);
      antes = chamadas();
      exigir(await c.autor.pedir('DELETE', R(c.viagem, c.reserva)), 204, undefined, 'reserva');
      expect(chamadas(), 'log da reserva').toBeGreaterThan(antes);
      expect(await lista(c.outro, c.viagem)).toEqual([]);

      const r2 = await criarReserva(c.criador, c.viagem);
      await anexar(c.criador, c.viagem, r2);
      for (const p of [c.autor, c.outro, c.ex]) exigir(await p.sair(c.viagem), 204);
      antes = chamadas();
      exigir(await c.criador.excluir(c.viagem), 204, undefined, 'viagem');
      expect(chamadas(), 'log da viagem').toBeGreaterThan(antes);
      exigir(await c.criador.abrir(c.viagem), 404, 'nao_encontrado');
      const { n } = (await env.DB.prepare('SELECT COUNT(*) AS n FROM anexo WHERE viagem_id = ?')
        .bind(c.viagem)
        .first<{ n: number }>())!;
      expect(n).toBe(0);
    });
});

describe('C13: reserva excluída durante o envio', () => {
  it('C13: exclusão entre a conferência e o INSERT (pela costura, sem depender de tempo) → nada no D1 nem no KV', async () => {
    const ref: { c?: Awaited<ReturnType<typeof comReserva>> } = {};
    let excluiu = 0;
    const e = envCom(
      kvCom({}, async () => {
        excluiu++;
        const c = ref.c!;
        exigir(await c.criador.pedir('DELETE', R(c.viagem, c.reserva)), 204);
      }),
    );
    const c = (ref.c = await comReserva(e));
    c.criador.enviar = viaApp(); // a exclusão vai pelo app normal
    const antes = await chavesKV();
    const r = await enviar(c.autor, c.viagem, c.reserva, 'meio.pdf', bytesAleatorios(2000));
    expect(excluiu, 'o envio chegou a gravar no KV').toBe(1);
    expect(r.status, r.texto).not.toBe(201);
    expect(await chavesD1('reserva_id = ?', c.reserva)).toEqual([]);
    expect(await lista(c.outro, c.viagem)).toEqual([]);
    expect((await chavesKV()).filter((k) => !antes.includes(k))).toEqual([]);
  });

  it('C13: o anexo não aparece em lugar nenhum e a chave não fica no KV', async () => {
    const c = await comReserva();
    const antes = await chavesKV();
    let ctl!: ReadableStreamDefaultController<Uint8Array>;
    const fluxo = new ReadableStream<Uint8Array>({ start: (x) => void (ctl = x) });
    ctl.enqueue(bytesAleatorios(1000));
    const envio = bruto(c.autor, 'POST', `${R(c.viagem, c.reserva)}/anexos?nome=meio.pdf`, fluxo, {
      'Content-Length': '2000',
    });
    await new Promise((ok) => setTimeout(ok, 100));
    exigir(await c.criador.pedir('DELETE', R(c.viagem, c.reserva)), 204);
    ctl.enqueue(bytesAleatorios(1000));
    ctl.close();
    const r = await envio;
    expect(r.status, r.texto).not.toBe(201);
    expect(await chavesD1('reserva_id = ?', c.reserva)).toEqual([]);
    expect(await lista(c.outro, c.viagem)).toEqual([]);
    expect((await chavesKV()).filter((k) => !antes.includes(k))).toEqual([]);
  });

  it('C13: anexo de membro que é removido durante o envio também não fica', async () => {
    const c = await comReserva();
    const antes = await estado();
    let ctl!: ReadableStreamDefaultController<Uint8Array>;
    const fluxo = new ReadableStream<Uint8Array>({ start: (x) => void (ctl = x) });
    ctl.enqueue(bytesAleatorios(1000));
    const envio = bruto(c.autor, 'POST', `${R(c.viagem, c.reserva)}/anexos?nome=meio.pdf`, fluxo, {
      'Content-Length': '2000',
    });
    await new Promise((ok) => setTimeout(ok, 100));
    exigir(await c.criador.remover(c.viagem, c.autor.id), 204);
    ctl.enqueue(bytesAleatorios(1000));
    ctl.close();
    const r = await envio;
    expect(r.status, r.texto).not.toBe(201);
    const depois = await estado();
    expect(depois.anexo).toEqual(antes.anexo);
    expect(depois.kv).toEqual(antes.kv);
  });
});

describe('C14, B6, B8: falhas do KV', () => {
  it('C14: linha no D1 sem a chave no KV → 503 anexo_indisponivel, sem 500', async () => {
    const c = await comReserva();
    const id = await anexar(c.autor, c.viagem, c.reserva);
    const [chave] = await chavesD1('id = ?', id);
    await env.ANEXOS.delete(chave!);
    const r = await baixar(c.outro, c.viagem, c.reserva, id);
    exigir(r, 503, 'anexo_indisponivel');
    // Pela costura: o KV responde "não existe".
    const e = envCom(kvCom({ get: 'nulo' }));
    const id2 = await anexar(c.autor, c.viagem, c.reserva);
    c.outro.enviar = viaApp(e);
    exigir(await baixar(c.outro, c.viagem, c.reserva, id2), 503, 'anexo_indisponivel', 'costura');
    // Pela costura: o KV lança exceção na leitura.
    const eErro = envCom(kvCom({ get: 'erro' }));
    c.outro.enviar = viaApp(eErro);
    exigir(await baixar(c.outro, c.viagem, c.reserva, id2), 503, 'anexo_indisponivel', 'KV lança na leitura');
    c.outro.enviar = viaApp();
    // E continua apagável.
    exigir(await c.autor.pedir('DELETE', A(c.viagem, c.reserva, id)), 204);
  });

  it('B8: anexo apagado enquanto alguém o baixa → 503 anexo_indisponivel', async () => {
    const c = await comReserva();
    const id = await anexar(c.autor, c.viagem, c.reserva);
    const [chave] = await chavesD1('id = ?', id);
    // Entre a leitura no D1 e a do KV, outra pessoa apaga o anexo.
    const e = envCom(
      kvCom({
        get: async () => {
          await env.DB.prepare('DELETE FROM anexo WHERE id = ?').bind(id).run();
          await env.ANEXOS.delete(chave!);
          return null;
        },
      }),
    );
    c.outro.enviar = viaApp(e);
    exigir(await baixar(c.outro, c.viagem, c.reserva, id), 503, 'anexo_indisponivel');
  });

  for (const modo of ['erro', 'cota'] as const)
    it(`B6: ${modo === 'cota' ? 'cota diária do KV esgotada' : 'falha do KV'} ao gravar → 503 falha_ao_guardar, nada no D1`, async () => {
      const e = envCom(kvCom({ put: modo }));
      const c = await comReserva(e);
      exigir(
        await nadaMuda(() => enviar(c.autor, c.viagem, c.reserva, 'x.pdf', bytesAleatorios(100))),
        503,
        'falha_ao_guardar',
      );
    });
});
