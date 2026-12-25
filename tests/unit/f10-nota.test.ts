import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import type { Resposta } from './aparelho';
import { entrarPor, type Pessoa } from './f14-apoio';
import { cenario, emLotes, estado, exigir, pessoa, tirar, V, type Cenario } from './f03-apoio';

// F10, PR 6, pela API: gravar, mudar e apagar a nota do lugar, com permissões, conflito, limites e pedidos simultâneos, e a
// exclusão do lugar que leva a nota em conta. A função pura: tests/scripts/f10-nota.test.ts; tela: tests/e2e/f10-nota*.
// Lugares, notas e identificadores inventados. A viagem do cenário vai de 10 a 20/01/2027.

vi.setConfig({ testTimeout: 60_000 });

type Corpo = Record<string, unknown>;
interface Item {
  id: string;
  nome: string;
  dias: string[];
  nota: string | null;
  podeEditar: boolean;
}
const D12 = '2027-01-12';
const FAMILIA = '👨‍👩‍👧‍👦';
let proximo = 0x5000;
const link = () =>
  `https://www.google.com/maps/place/Museu/@12.3,-45.6,17z/data=!4m6!3m5!1s0x${(proximo++).toString(16)}:0x6!8m2!3d12.3456!4d-45.6789`;

const L = (viagem: string, id?: string) => `${V(viagem)}/lugares${id ? `/${id}` : ''}`;
const N = (viagem: string, id: string) => `${L(viagem, id)}/nota`;
const pedirNota = (p: Pessoa, viagem: string, id: string, corpo: unknown) => p.pedir('PUT', N(viagem, id), corpo);
const gravar = (p: Pessoa, viagem: string, id: string, nota: string, antes: string | null = null) =>
  pedirNota(p, viagem, id, { nota, antes });
const excluir = (p: Pessoa, viagem: string, id: string, corpo?: unknown) => p.pedir('DELETE', L(viagem, id), corpo);
async function novo(p: Pessoa, viagem: string, extra: Corpo = {}): Promise<string> {
  const r = await p.pedir('POST', L(viagem), { mapsLink: link(), nome: 'Museu', ...extra });
  exigir(r, 201);
  return r.json!.id as string;
}
async function item(p: Pessoa, viagem: string, id: string): Promise<Item | undefined> {
  const r = await p.pedir('GET', L(viagem));
  exigir(r, 200);
  return (r.json as unknown as Item[]).find((l) => l.id === id);
}
const nota = async (c: Cenario, id: string) => (await item(c.criador, c.viagem, id))?.nota;
/** Gravou, e a resposta traz só a nota gravada. */
function gravou(r: Resposta, esperada: string | null, rotulo = '') {
  exigir(r, 200, undefined, rotulo);
  expect(r.json, rotulo).toEqual({ nota: esperada });
}
function mudou(r: Resposta, atual: string | null, rotulo = '') {
  expect(r.status, `${rotulo} ${r.texto.slice(0, 200)}`).toBe(409);
  expect(r.json, rotulo).toEqual({ erro: 'nota_mudou', nota: atual });
}

const tabela = async (sql: string) => (await env.DB.prepare(sql).all()).results;
const banco = async () => ({
  ...(await estado()),
  lugar: await tabela('SELECT * FROM lugar ORDER BY id'),
  lugar_dia: await tabela('SELECT * FROM lugar_dia ORDER BY lugar_id, dia'),
});
/** Executa sem mudar o banco. */
async function nada(fn: () => Promise<Resposta>, rotulo = ''): Promise<Resposta> {
  const antes = await banco();
  const r = await fn();
  expect(await banco(), `${rotulo} mudou o banco (resposta ${r.status})`).toEqual(antes);
  return r;
}
const recusa = async (fn: () => Promise<Resposta>, status: number, erro: string, rotulo = '') =>
  exigir(await nada(fn, rotulo), status, erro, rotulo);
/** Lugares já com nota, direto no banco, para chegar perto do teto. Devolve os ids. */
async function encher(viagem: string, quem: string, notas: string[]): Promise<string[]> {
  const ids = notas.map(() => crypto.randomUUID());
  await emLotes(
    notas.map((n, i) =>
      env.DB.prepare(
        `INSERT INTO lugar (id, viagem_id, criado_por, nome, maps_link, lat, lng, chave_maps, criado_em, atualizado_em, nota)
         VALUES (?, ?, ?, 'Cheio', 'https://maps.google.com/?q=0,0', 0, 0, ?, 1, 1, ?)`,
      ).bind(ids[i]!, viagem, quem, `cheio-${ids[i]}`, n),
    ),
  );
  return ids;
}
const somada = async (viagem: string) =>
  Number((await tabela(`SELECT coalesce(sum(length(nota)), 0) AS n FROM lugar WHERE viagem_id = '${viagem}'`))[0]!.n);

describe('C60: quem escreve', () => {
  it('C60: qualquer membro escreve, muda e apaga a nota do lugar de outro; todos a leem; nome, dias e o resto não mudam', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem, { dias: [D12, '2027-01-13'] });
    expect((await item(c.outro, c.viagem, id))!.nota).toBeNull();
    await env.DB.prepare(
      "UPDATE lugar SET osm_lat = 1.5, osm_lng = 2.5, osm_estado = 'achou', osm_em = 7, osm_tentativas = 2, osm_ref = 'W9', horario = '24/7', ficha_em = 8 WHERE id = ?",
    )
      .bind(id)
      .run();
    const resto = async () => {
      const { nota: _, atualizado_em: __, ...x } = (await tabela(`SELECT * FROM lugar WHERE id = '${id}'`))[0]!;
      return [x, await tabela(`SELECT * FROM lugar_dia WHERE lugar_id = '${id}' ORDER BY dia`)];
    };
    const antes = await resto();
    let vista: string | null = null;
    for (const [p, texto] of [
      [c.outro, 'comprar o ingresso antes'],
      [c.autor, 'levar casaco\nfecha às 18h'],
      [c.criador, 'a entrada é pelos fundos'],
      [c.outro, ''],
      [c.autor, 'de novo'],
    ] as const) {
      const esperada: string | null = texto || null;
      gravou(await gravar(p, c.viagem, id, texto, vista), esperada, texto);
      vista = esperada;
      for (const q of [c.criador, c.autor, c.outro]) expect((await item(q, c.viagem, id))!.nota).toBe(esperada);
      expect(await resto(), texto).toEqual(antes);
    }
  });

  it('C60: nome e dias continuam só do criador, também para quem escreveu a nota', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    gravou(await gravar(c.outro, c.viagem, id, 'minha nota'), 'minha nota');
    expect((await item(c.outro, c.viagem, id))!.podeEditar).toBe(false);
    for (const corpo of [{ nome: 'X' }, { dias: [D12] }])
      await recusa(() => c.outro.pedir('PATCH', L(c.viagem, id), corpo), 403, 'sem_permissao');
    await recusa(() => excluir(c.outro, c.viagem, id, { nota: 'minha nota' }), 403, 'sem_permissao');
  });

  it('Borda: a nota de quem saiu fica; quem entra depois a lê e pode mudá-la', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    gravou(await gravar(c.ex, c.viagem, id, 'do ex'), 'do ex');
    await tirar(c);
    const depois = await entrarPor(c.criador, c.viagem, await pessoa('Depois'));
    expect((await item(depois, c.viagem, id))!.nota).toBe('do ex');
    gravou(await gravar(depois, c.viagem, id, 'nova', 'do ex'), 'nova');
  });
});

describe('C61: quem não escreve', () => {
  it('C61: ex-membro, inclusive o que adicionou o lugar, e estranho → 404; sem sessão → 401; nada é gravado', async () => {
    const c = await cenario();
    const id = await novo(c.ex, c.viagem);
    gravou(await gravar(c.ex, c.viagem, id, 'do ex'), 'do ex');
    await tirar(c);
    for (const [quem, p, status, erro] of [
      ['ex', c.ex, 404, 'nao_encontrado'],
      ['estranho', c.estranho, 404, 'nao_encontrado'],
      ['sem sessão', c.sem, 401, 'sem_sessao'],
    ] as const) {
      await recusa(() => gravar(p, c.viagem, id, 'x', 'do ex'), status, erro, `${quem} escreve`);
      await recusa(() => gravar(p, c.viagem, id, '', 'do ex'), status, erro, `${quem} apaga`);
      // A mesma nota e a nota errada: a resposta não conta o que está gravado.
      await recusa(() => gravar(p, c.viagem, id, 'do ex', 'do ex'), status, erro, `${quem} repete`);
      await recusa(() => gravar(p, c.viagem, id, 'x', null), status, erro, `${quem} com a nota errada`);
      await recusa(() => excluir(p, c.viagem, id, { nota: 'do ex' }), status, erro, `${quem} exclui`);
      await recusa(() => excluir(p, c.viagem, id, { nota: null }), status, erro, `${quem} exclui, nota errada`);
    }
  });

  it('C61: lugar de outra viagem pelo endereço desta, lugar e viagem que não existem → 404', async () => {
    const c = await cenario();
    const outra = await c.criador.criarViagem('Outra');
    const alheio = await novo(c.criador, outra);
    const meu = await novo(c.criador, c.viagem);
    for (const p of [c.criador, c.outro])
      for (const id of [alheio, crypto.randomUUID()])
        await recusa(() => gravar(p, c.viagem, id, 'x'), 404, 'nao_encontrado', id);
    await recusa(() => gravar(c.outro, outra, alheio, 'x'), 404, 'nao_encontrado', 'quem não é da outra');
    await recusa(() => gravar(c.criador, crypto.randomUUID(), meu, 'x'), 404, 'nao_encontrado', 'viagem');
  });

  it('API: outra conta no X-Conta → 409 conta_mudou; outra origem → 403; a resposta não fica em cache', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    const corpo = { nota: 'x', antes: null };
    const com = (h: Record<string, string | null>) => () => c.criador.pedir('PUT', N(c.viagem, id), corpo, h);
    for (const conta of [c.outro.id, null]) await recusa(com({ 'X-Conta': conta }), 409, 'conta_mudou');
    expect((await nada(com({ Origin: 'https://exemplo.test' }))).status).toBe(403);
    const r = await com({})();
    gravou(r, 'x');
    expect(r.cabecalhos.get('Cache-Control') ?? '').toContain('no-store');
  });
});

describe('C62: duas gravações a partir da mesma nota', () => {
  it('C62: em sequência: a segunda recebe nota_mudou com a atual e nada muda; com a atual no `antes`, grava', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    gravou(await gravar(c.autor, c.viagem, id, 'da Autor'), 'da Autor');
    mudou(await nada(() => gravar(c.outro, c.viagem, id, 'do Outro')), 'da Autor', 'escrever');
    mudou(await nada(() => gravar(c.outro, c.viagem, id, '', 'outra coisa')), 'da Autor', 'apagar');
    gravou(await gravar(c.outro, c.viagem, id, 'os dois', 'da Autor'), 'os dois');
    // Apagada por outra pessoa: a atual é null.
    gravou(await gravar(c.autor, c.viagem, id, '', 'os dois'), null);
    mudou(await nada(() => gravar(c.outro, c.viagem, id, 'mais', 'os dois')), null, 'mudar a apagada');
  });

  it('C62: a comparação é exata: maiúsculas, espaço no meio e acento contam', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    gravou(await gravar(c.autor, c.viagem, id, 'Café às 9'), 'Café às 9');
    for (const antes of ['café às 9', 'Café  às 9', 'Cafe às 9', 'Café às 9 ', 'Cafe\u0301 às 9'])
      mudou(await nada(() => gravar(c.outro, c.viagem, id, 'x', antes)), 'Café às 9', antes);
  });

  for (const [caso, base, a, b] of [
    ['escrever e escrever', null, 'texto A', 'texto B'],
    ['mudar e mudar', 'antiga', 'texto A', 'texto B'],
    ['mudar e apagar', 'antiga', 'texto A', ''],
  ] as const)
    it(`C62: juntas (${caso}): uma vale, e a outra recebe nota_mudou com a que valeu`, async () => {
      const c = await cenario();
      for (let i = 0; i < 6; i++) {
        const id = await novo(c.criador, c.viagem);
        if (base) gravou(await gravar(c.criador, c.viagem, id, base), base);
        const pares = [
          [c.autor, a],
          [c.outro, b],
        ] as const;
        const ordem = i % 2 ? [pares[1], pares[0]] : [...pares];
        const rs = await Promise.all(ordem.map(([p, t]) => gravar(p, c.viagem, id, t, base)));
        expect(rs.map((r) => r.status).sort(), `rodada ${i}`).toEqual([200, 409]);
        const venceu = ordem[rs.findIndex((r) => r.status === 200)]![1] || null;
        gravou(
          rs.find((r) => r.status === 200)!,
          venceu,
        );
        mudou(
          rs.find((r) => r.status === 409)!,
          venceu,
          `rodada ${i}`,
        );
        expect(await nota(c, id)).toBe(venceu);
      }
    });

  it('C62: juntas com o mesmo texto: as duas dão 200', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    for (const r of await Promise.all([c.autor, c.outro].map((p) => gravar(p, c.viagem, id, 'igual'))))
      gravou(r, 'igual');
  });

  it('Borda: A → B → A entre a leitura e a gravação: aceita', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    gravou(await gravar(c.autor, c.viagem, id, 'A'), 'A');
    gravou(await gravar(c.autor, c.viagem, id, 'B', 'A'), 'B');
    gravou(await gravar(c.autor, c.viagem, id, 'A', 'B'), 'A');
    gravou(await gravar(c.outro, c.viagem, id, 'C', 'A'), 'C');
  });
});

describe('C63: repetir o pedido', () => {
  it('C63: o mesmo pedido de novo dá 200 e a mesma nota, ao escrever, mudar e apagar', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    for (const [texto, antes] of [
      ['uma', null],
      ['duas  \r\n linhas ', 'uma'],
      ['', 'duas  \n linhas'],
    ] as const)
      for (const vez of [1, 2, 3])
        gravou(
          await gravar(c.outro, c.viagem, id, texto, antes),
          texto ? texto.replace('\r', '').trim() : null,
          `${vez}`,
        );
  });
});

describe('C65: tamanho e limpeza', () => {
  it('C65: 1.000 caracteres são gravados inteiros e 1.001 dão nota_longa; emoji composto conta 1', async () => {
    const c = await cenario();
    let vista: string | null = null;
    const id = await novo(c.criador, c.viagem);
    for (const t of ['a'.repeat(1000), '🍷'.repeat(1000), FAMILIA.repeat(400) + 'a'.repeat(600)]) {
      gravou(await gravar(c.outro, c.viagem, id, t, vista), t);
      expect(await nota(c, id)).toBe(t);
      vista = t;
    }
    for (const t of ['a'.repeat(1001), `${'a'.repeat(500)}\r\n${'b'.repeat(500)}`, FAMILIA.repeat(1000)])
      await recusa(() => gravar(c.outro, c.viagem, id, t, vista), 400, 'nota_longa', t.slice(0, 12));
  });

  it('C65: \\r\\n vira \\n, as pontas saem, e só espaços vira sem nota (null no banco, nunca vazio)', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    gravou(await gravar(c.outro, c.viagem, id, ' \n um\r\n\r\ndois\r três \n '), 'um\n\ndois\n três');
    gravou(await gravar(c.outro, c.viagem, id, ' \r\n\t ', 'um\n\ndois\n três'), null);
    expect(await tabela(`SELECT nota FROM lugar WHERE id = '${id}'`)).toEqual([{ nota: null }]);
  });

  it('Interface: NUL → nota_invalida; HTML, link, aspas e SQL ficam como texto (C69)', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    await recusa(() => gravar(c.outro, c.viagem, id, 'a\0b'), 400, 'nota_invalida');
    const t = `<img src=x onerror=alert(1)> 'x'); DROP TABLE lugar; -- "&amp;" https://exemplo.test/?a=1&b=2`;
    gravou(await gravar(c.outro, c.viagem, id, t), t);
    expect(await nota(c, id)).toBe(t);
  });
});

describe('Interface: corpo e ordem das recusas', () => {
  it('Interface: campo a mais, a menos ou de outro tipo, e o que não é JSON → corpo_invalido', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    for (const corpo of [
      { nota: 'x' },
      { antes: null },
      {},
      { nota: 'x', antes: null, nome: 'Y' },
      { nota: null, antes: null },
      { nota: 1, antes: null },
      { nota: ['x'], antes: null },
      { nota: 'x', antes: 1 },
      { nota: 'x', antes: false },
      [],
      '{',
      'null',
      '"x"',
      undefined,
    ])
      await recusa(() => pedirNota(c.criador, c.viagem, id, corpo), 400, 'corpo_invalido', JSON.stringify(corpo));
  });

  it('Interface: corpo de até 80 mil caracteres é lido (nota_longa); acima, corpo_invalido', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    const sobra = JSON.stringify({ nota: '', antes: null }).length;
    await recusa(() => gravar(c.outro, c.viagem, id, 'a'.repeat(80_000 - sobra)), 400, 'nota_longa', '80.000');
    await recusa(() => gravar(c.outro, c.viagem, id, 'a'.repeat(80_001 - sobra)), 400, 'corpo_invalido', '80.001');
  });

  it('Interface: o limite do corpo é em caracteres, e não em bytes: 45 mil letras acentuadas → nota_longa', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    await recusa(() => gravar(c.outro, c.viagem, id, 'ã'.repeat(45_000)), 400, 'nota_longa');
  });

  it('Interface: 400 → 404 → nota_mudou → limite_de_notas', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    gravou(await gravar(c.criador, c.viagem, id, 'atual'), 'atual');
    await encher(
      c.viagem,
      c.criador.id,
      Array.from({ length: 60 }, () => 'x'.repeat(1000)),
    );
    for (const p of [c.estranho, c.outro]) {
      await recusa(() => pedirNota(p, c.viagem, id, { nota: 'x' }), 400, 'corpo_invalido');
      await recusa(() => gravar(p, c.viagem, id, 'a'.repeat(1001)), 400, 'nota_longa');
      await recusa(() => gravar(p, c.viagem, id, '\0'), 400, 'nota_invalida');
    }
    await recusa(() => gravar(c.estranho, c.viagem, id, 'maior que a atual'), 404, 'nao_encontrado');
    mudou(await nada(() => gravar(c.outro, c.viagem, id, 'maior que a atual', null)), 'atual');
    await recusa(() => gravar(c.outro, c.viagem, id, 'maior que a atual', 'atual'), 409, 'limite_de_notas');
  });

  it('Interface: `nota` no POST ou no PATCH de um lugar → corpo_invalido', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    for (const nota of ['x', '', null]) {
      const corpo = { nome: 'Y', nota };
      await recusa(() => c.criador.pedir('PATCH', L(c.viagem, id), corpo), 400, 'corpo_invalido', 'PATCH');
      await recusa(() => c.criador.pedir('PATCH', L(c.viagem, id), { nota }), 400, 'corpo_invalido', 'PATCH só nota');
      const post = { ...corpo, mapsLink: link() };
      await recusa(() => c.criador.pedir('POST', L(c.viagem), post), 400, 'corpo_invalido', 'POST');
    }
  });
});

describe('C66: 60 mil caracteres somados por viagem', () => {
  const mil = (n: number) => Array.from({ length: n }, () => 'x'.repeat(1000));

  it('C66: chega a 60 mil e não passa; diminuir, trocar pelo mesmo tamanho e repetir continuam possíveis; outra viagem não conta', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    const [cheio] = await encher(c.viagem, c.criador.id, mil(59));
    gravou(await gravar(c.outro, c.viagem, id, 'a'.repeat(999)), 'a'.repeat(999));
    gravou(await gravar(c.outro, c.viagem, id, 'b'.repeat(1000), 'a'.repeat(999)), 'b'.repeat(1000));
    expect(await somada(c.viagem)).toBe(60_000);
    const vazio = await novo(c.criador, c.viagem);
    await recusa(() => gravar(c.outro, c.viagem, vazio, 'z'), 409, 'limite_de_notas');
    // Sem aumentar.
    gravou(await gravar(c.outro, c.viagem, id, 'b'.repeat(1000), 'b'.repeat(1000)), 'b'.repeat(1000), 'repetir');
    gravou(await gravar(c.outro, c.viagem, cheio!, 'y'.repeat(1000), 'x'.repeat(1000)), 'y'.repeat(1000), 'trocar');
    gravou(await gravar(c.outro, c.viagem, cheio!, 'y'.repeat(998), 'y'.repeat(1000)), 'y'.repeat(998), 'diminuir');
    // As duas vagas que sobraram.
    await recusa(() => gravar(c.outro, c.viagem, vazio, 'zzz'), 409, 'limite_de_notas');
    gravou(await gravar(c.outro, c.viagem, vazio, 'zz'), 'zz');
    gravou(await gravar(c.outro, c.viagem, cheio!, '', 'y'.repeat(998)), null, 'apagar');
    const outra = await c.criador.criarViagem('Outra');
    const la = await novo(c.criador, outra);
    gravou(await gravar(c.criador, outra, la, 'k'.repeat(1000)), 'k'.repeat(1000));
  });

  it('C66: já acima do teto, diminuir é aceito, mesmo continuando acima; aumentar, não', async () => {
    const c = await cenario();
    const [um] = await encher(c.viagem, c.criador.id, mil(62));
    gravou(await gravar(c.outro, c.viagem, um!, 'a'.repeat(900), 'x'.repeat(1000)), 'a'.repeat(900));
    await recusa(() => gravar(c.outro, c.viagem, um!, 'a'.repeat(901), 'a'.repeat(900)), 409, 'limite_de_notas');
  });

  it('C66: a soma é a do banco (length): emoji simples conta 1, e o de família, 7', async () => {
    const c = await cenario();
    await encher(c.viagem, c.criador.id, [...mil(59), 'x'.repeat(990)]);
    const id = await novo(c.criador, c.viagem);
    await recusa(() => gravar(c.outro, c.viagem, id, FAMILIA.repeat(2)), 409, 'limite_de_notas');
    gravou(await gravar(c.outro, c.viagem, id, '🍷'.repeat(10)), '🍷'.repeat(10));
    expect(await somada(c.viagem)).toBe(60_000);
  });

  it('C66: duas juntas, em lugares diferentes, e só cabe uma: uma vale, a outra recebe limite_de_notas, e a soma não passa', async () => {
    const c = await cenario();
    await encher(c.viagem, c.criador.id, [...mil(59), 'x'.repeat(500)]);
    for (let i = 0; i < 6; i++) {
      const [a, b] = [await novo(c.criador, c.viagem), await novo(c.criador, c.viagem)];
      const rs = await Promise.all([
        gravar(c.autor, c.viagem, a, 'a'.repeat(300)),
        gravar(c.outro, c.viagem, b, 'b'.repeat(300)),
      ]);
      expect(rs.map((r) => r.status).sort(), `rodada ${i}`).toEqual([200, 409]);
      expect(rs.find((r) => r.status === 409)!.json).toEqual({ erro: 'limite_de_notas' });
      expect(await somada(c.viagem)).toBe(59_800);
      const venceu = rs[0]!.status === 200 ? a : b;
      gravou(await gravar(c.autor, c.viagem, venceu, '', (await nota(c, venceu))!), null);
    }
  });
});

describe('C67: excluir um lugar com nota', () => {
  it('C67: com a nota que a confirmação mostrou, exclui; com outra, nota_mudou com a atual, e nada é apagado', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem, { dias: [D12] });
    // Escrita depois de a confirmação abrir.
    gravou(await gravar(c.outro, c.viagem, id, 'nova'), 'nova');
    mudou(await nada(() => excluir(c.criador, c.viagem, id, { nota: null })), 'nova', 'escrita');
    gravou(await gravar(c.outro, c.viagem, id, 'trocada', 'nova'), 'trocada');
    mudou(await nada(() => excluir(c.criador, c.viagem, id, { nota: 'nova' })), 'trocada', 'trocada');
    gravou(await gravar(c.outro, c.viagem, id, '', 'trocada'), null);
    mudou(await nada(() => excluir(c.criador, c.viagem, id, { nota: 'trocada' })), null, 'apagada');
    gravou(await gravar(c.outro, c.viagem, id, 'última'), 'última');
    exigir(await excluir(c.criador, c.viagem, id, { nota: 'última' }), 204);
    await recusa(() => excluir(c.criador, c.viagem, id, { nota: 'última' }), 404, 'nao_encontrado', 'de novo');
    await recusa(() => gravar(c.outro, c.viagem, id, 'x', 'última'), 404, 'nao_encontrado', 'escrever no excluído');
  });

  it('C67: sem nota, {nota: null} exclui; sem corpo (app antigo), exclui como hoje, mesmo com nota', async () => {
    const c = await cenario();
    const [a, b, d] = [await novo(c.autor, c.viagem), await novo(c.criador, c.viagem), await novo(c.criador, c.viagem)];
    exigir(await excluir(c.autor, c.viagem, a, { nota: null }), 204);
    gravou(await gravar(c.outro, c.viagem, b, 'com nota'), 'com nota');
    exigir(await excluir(c.criador, c.viagem, b), 204);
    exigir(await excluir(c.criador, c.viagem, d), 204);
  });

  it('Interface: a ordem é 400 → 404 → 403 → nota_mudou', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    gravou(await gravar(c.outro, c.viagem, id, 'atual'), 'atual');
    for (const p of [c.criador, c.outro, c.estranho])
      for (const corpo of [{}, { nota: 1 }, { nota: null, antes: null }, [], '{', 'null'])
        await recusa(() => excluir(p, c.viagem, id, corpo), 400, 'corpo_invalido', JSON.stringify(corpo));
    await recusa(() => excluir(c.estranho, c.viagem, id, { nota: null }), 404, 'nao_encontrado');
    await recusa(() => excluir(c.outro, c.viagem, id, { nota: null }), 403, 'sem_permissao');
    mudou(await nada(() => excluir(c.criador, c.viagem, id, { nota: null })), 'atual');
  });

  it('C67: excluir e escrever juntos: ou a nota entra e nada é apagado, ou o lugar sai e a escrita dá 404', async () => {
    const c = await cenario();
    for (let i = 0; i < 8; i++) {
      const id = await novo(c.criador, c.viagem);
      const pedidos = [
        () => excluir(c.criador, c.viagem, id, { nota: null }),
        () => gravar(c.outro, c.viagem, id, 'da outra pessoa'),
      ];
      const rs = await Promise.all((i % 2 ? [...pedidos].reverse() : pedidos).map((f) => f()));
      const [ex, es] = i % 2 ? [rs[1]!, rs[0]!] : [rs[0]!, rs[1]!];
      const l = await item(c.criador, c.viagem, id);
      if (ex.status === 204) {
        exigir(es, 404, 'nao_encontrado', `rodada ${i}`);
        expect(l).toBeUndefined();
      } else {
        mudou(ex, 'da outra pessoa', `rodada ${i}`);
        gravou(es, 'da outra pessoa');
        expect(l!.nota).toBe('da outra pessoa');
      }
    }
  });
});
