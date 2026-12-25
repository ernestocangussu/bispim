import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import type { Resposta } from './aparelho';
import { comGatilho, instante, RECUSAR, type Pessoa } from './f14-apoio';
import { cenario, emLotes, estado, exigir, pessoa, tirar, V, type Cenario } from './f03-apoio';

// F10, PR 1, pela API: as quatro rotas de lugares (gravação, recusas, permissões, limites e pedidos simultâneos) e o
// banco (migração 0009 e exclusão em cascata). Chave do lugar e grupos da lista: tests/scripts/f10-lugares.test.ts; tela:
// tests/e2e/f10-*.spec.ts. Lugares, identificadores e coordenadas inventados. A viagem do cenário vai de 10 a 20/01/2027.

vi.setConfig({ testTimeout: 60_000 });

const NOME = 'Museu do Farol';
const PINO = { lat: 12.3456, lng: -45.6789 };
const TEXTO = 'Museu do Farol, Rua Exemplo 1, Exemploň 6, Portugal';
const DIA = (n: number) => `2027-01-${String(n).padStart(2, '0')}`;
const [D11, D12, D13, D14, D18] = [11, 12, 13, 14, 18].map(DIA) as [string, string, string, string, string];

let proximo = 0x1000;
/** Identificador ainda não usado, curto (inventado). */
const idNovo = () => `0x${(proximo++).toString(16)}:0x1`;
const barra = (id = idNovo(), pino = PINO) =>
  `https://www.google.com/maps/place/Museu+do+Farol/@12.3476,-45.6809,17z/data=!3m1!4b1!4m6!3m5!1s${id}!8m2!3d${pino.lat}!4d${pino.lng}!16s%2Fg%2F1?entry=ttu`;
const compartilhar = (id = idNovo(), texto = TEXTO) =>
  `https://maps.google.com/?q=${encodeURIComponent(texto).replaceAll('%20', '+')}&ftid=${id}`;

type Corpo = Record<string, unknown>;
interface Item {
  id: string;
  nome: string;
  mapsLink: string;
  ponto: unknown;
  lugarMaps: string | null;
  dias: string[];
  criadoPor: { id: string; nome: string; ativo: boolean };
  podeEditar: boolean;
  podeExcluir: boolean;
}
const L = (viagem: string, id?: string) => `${V(viagem)}/lugares${id ? `/${id}` : ''}`;
const valido = (extra: Corpo = {}): Corpo => ({ mapsLink: barra(), nome: NOME, ...extra });
const criar = (p: Pessoa, viagem: string, extra: Corpo = {}) => p.pedir('POST', L(viagem), valido(extra));
const editar = (p: Pessoa, viagem: string, id: string, corpo: unknown) => p.pedir('PATCH', L(viagem, id), corpo);
const excluir = (p: Pessoa, viagem: string, id: string) => p.pedir('DELETE', L(viagem, id));
async function novo(p: Pessoa, viagem: string, extra: Corpo = {}): Promise<string> {
  const r = await criar(p, viagem, extra);
  if (r.status !== 201) throw new Error(`criar lugar: ${r.status} ${r.texto}`);
  return r.json!.id as string;
}
async function lista(p: Pessoa, viagem: string): Promise<Item[]> {
  const r = await p.pedir('GET', L(viagem));
  if (r.status !== 200) throw new Error(`listar lugares: ${r.status} ${r.texto}`);
  return r.json as unknown as Item[];
}
const item = async (p: Pessoa, viagem: string, id: string) => (await lista(p, viagem)).find((l) => l.id === id)!;
const dias = async (c: Cenario, id: string) => (await item(c.criador, c.viagem, id)).dias;

const tabela = async (sql: string) => (await env.DB.prepare(sql).all()).results;
const banco = async () => ({
  ...(await estado()),
  lugar: await tabela('SELECT * FROM lugar ORDER BY id'),
  lugar_dia: await tabela('SELECT * FROM lugar_dia ORDER BY lugar_id, dia'),
});
/** Pedido recusado com este código, sem mudar o banco nem o KV. */
async function recusa(fn: () => Promise<Resposta>, status: number, erro: string, rotulo = '') {
  const antes = await banco();
  const r = await fn();
  exigir(r, status, erro, rotulo);
  expect(await banco(), `${rotulo} (${erro}) mudou o banco`).toEqual(antes);
}
/** Lugares direto no banco, para chegar perto do limite. */
const encher = (viagem: string, quem: string, n: number) =>
  emLotes(
    Array.from({ length: n }, () => {
      const id = crypto.randomUUID();
      return env.DB.prepare(
        `INSERT INTO lugar (id, viagem_id, criado_por, nome, maps_link, lat, lng, chave_maps, criado_em, atualizado_em)
         VALUES (?, ?, ?, 'Cheio', 'https://maps.google.com/?q=0,0', 0, 0, ?, 1, 1)`,
      ).bind(id, viagem, quem, `cheio-${id}`);
    }),
  );

describe('Banco: migração 0009', () => {
  it('Interface: colunas, tipos e obrigatoriedade de lugar e lugar_dia', async () => {
    const colunas = (t: string) =>
      tabela(`SELECT name, lower(type) AS tipo, "notnull" AS n, pk FROM pragma_table_info('${t}') ORDER BY name`);
    const c = (name: string, tipo: string, n = 1, pk = 0) => ({ name, tipo, n, pk });
    expect(await colunas('lugar')).toEqual([
      c('atualizado_em', 'integer'),
      c('chave_maps', 'text'),
      c('criado_em', 'integer'),
      c('criado_por', 'text'),
      // PR 4 (0014): a ficha do lugar, com o horário.
      c('ficha_em', 'integer', 0),
      c('ficha_tentativas', 'integer'),
      c('ficha_tentou_em', 'integer', 0),
      c('horario', 'text', 0),
      c('id', 'text', 1, 1),
      c('lat', 'real', 0),
      c('lng', 'real', 0),
      c('maps_link', 'text'),
      c('maps_lugar', 'text', 0),
      c('nome', 'text'),
      // PR 6 (0015): a nota do lugar, nula quando não há.
      c('nota', 'text', 0),
      // PR 3 (0010): o ponto aproximado e o tipo achados pela busca.
      c('osm_em', 'integer', 0),
      c('osm_estado', 'text', 0),
      c('osm_lat', 'real', 0),
      c('osm_lng', 'real', 0),
      c('osm_ref', 'text', 0),
      c('osm_tentativas', 'integer'),
      c('osm_tipo', 'text', 0),
      c('osm_wikidata', 'text', 0),
      c('viagem_id', 'text'),
    ]);
    expect((await colunas('lugar_dia')).map((x) => [x.name, x.tipo, Number(x.pk) > 0])).toEqual([
      ['dia', 'text', true],
      ['lugar_id', 'text', true],
    ]);
  });

  it('Interface: índice único por viagem e chave, índice por quem criou, e chaves estrangeiras em cascata', async () => {
    const indices = await tabela(`SELECT name, "unique" AS u FROM pragma_index_list('lugar')`);
    const achados = [];
    for (const i of indices)
      achados.push([
        i.u,
        (await tabela(`SELECT name FROM pragma_index_info('${String(i.name)}') ORDER BY seqno`)).map((x) => x.name),
      ]);
    expect(achados).toContainEqual([1, ['viagem_id', 'chave_maps']]);
    expect(achados).toContainEqual([0, ['criado_por']]);
    const fk = (t: string) =>
      tabela(`SELECT "table" AS para, "from" AS de, upper(on_delete) AS ao FROM pragma_foreign_key_list('${t}')`);
    expect(await fk('lugar')).toContainEqual({ para: 'viagem', de: 'viagem_id', ao: 'CASCADE' });
    expect((await fk('lugar')).map((x) => [x.de, x.para])).toContainEqual(['criado_por', 'user']);
    expect(await fk('lugar_dia')).toEqual([{ para: 'lugar', de: 'lugar_id', ao: 'CASCADE' }]);
  });
});

describe('C1 a C4: adicionar', () => {
  it('C1: link da barra, sem dias → 201 {id}; fica em "Para visitar" com o ponto do pino; todos os membros veem', async () => {
    const c = await cenario();
    const link = barra();
    const r = await criar(c.criador, c.viagem, { mapsLink: link });
    exigir(r, 201);
    expect(Object.keys(r.json!)).toEqual(['id']);
    const id = r.json!.id as string;
    const esperado = {
      id,
      nome: NOME,
      mapsLink: link,
      ponto: PINO,
      lugarMaps: null,
      // PR 3: nulos até a busca achar (aqui ela está desligada, sem chave).
      pontoAproximado: null,
      tipoLugar: null,
      // PR 4: nulo até a ficha chegar.
      horario: null,
      // PR 6: nula até alguém escrever.
      nota: null,
      dias: [],
      criadoPor: { id: c.criador.id, nome: 'Criador', ativo: true },
      podeEditar: true,
      podeExcluir: true,
    };
    expect(await lista(c.criador, c.viagem)).toEqual([esperado]);
    expect(await lista(c.outro, c.viagem)).toEqual([{ ...esperado, podeEditar: false, podeExcluir: false }]);
  });

  it('C2: link do Compartilhar → lugarMaps com o nome e o endereço, e ponto null; no banco, um ou outro', async () => {
    const c = await cenario();
    const link = compartilhar();
    const id = await novo(c.criador, c.viagem, { mapsLink: link });
    expect(await item(c.criador, c.viagem, id)).toMatchObject({ mapsLink: link, lugarMaps: TEXTO, ponto: null });
    const daBarra = await novo(c.criador, c.viagem);
    expect(await tabela('SELECT id, lat, lng, maps_lugar FROM lugar WHERE nome = ' + `'${NOME}'`)).toEqual(
      expect.arrayContaining([
        { id, lat: null, lng: null, maps_lugar: TEXTO },
        { id: daBarra, ...PINO, maps_lugar: null },
      ]),
    );
  });

  it('C3: o criador adiciona com dias, em qualquer ordem → voltam em ordem; dias: [] é o mesmo que não mandar', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem, { dias: [D18, D11, D13] });
    expect(await dias(c, id)).toEqual([D11, D13, D18]);
    // O primeiro e o último dia da viagem valem.
    expect(await dias(c, await novo(c.criador, c.viagem, { dias: [DIA(20), DIA(10)] }))).toEqual([DIA(10), DIA(20)]);
    for (const p of [c.criador, c.outro]) expect(await dias(c, await novo(p, c.viagem, { dias: [] }))).toEqual([]);
  });

  it('C3: PATCH troca a lista inteira; repetir dá o mesmo; [] volta a "Para visitar"; o que não foi mandado não muda', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    for (const lista of [[D12, D13], [D12, D13], [D14, D12], [], []]) {
      const r = await editar(c.criador, c.viagem, id, { dias: lista });
      exigir(r, 200);
      expect(r.json).toEqual({ ok: true });
      expect(await item(c.criador, c.viagem, id)).toMatchObject({ nome: NOME, ponto: PINO, dias: [...lista].sort() });
    }
    exigir(await editar(c.criador, c.viagem, id, { dias: [D12] }), 200);
    exigir(await editar(c.criador, c.viagem, id, { nome: 'Outro nome' }), 200);
    expect(await item(c.criador, c.viagem, id)).toMatchObject({ nome: 'Outro nome', dias: [D12] });
    exigir(await editar(c.criador, c.viagem, id, { nome: 'Os dois', dias: [D13] }), 200);
    expect(await item(c.criador, c.viagem, id)).toMatchObject({ nome: 'Os dois', dias: [D13] });
  });

  it('C3 (Interface): o PATCH nunca apaga nem regrava um dia que continua na lista', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem, { dias: [D12, D13] });
    // AFTER: só dispara se a linha entrou ou saiu de fato (um INSERT que não faz nada, por já existir, é permitido).
    for (const evento of ['DELETE', 'INSERT']) {
      const linha = evento === 'DELETE' ? 'OLD' : 'NEW';
      const r = await comGatilho(`AFTER ${evento} ON lugar_dia WHEN ${linha}.dia = '${D12}' ${RECUSAR}`, () =>
        editar(c.criador, c.viagem, id, { dias: evento === 'DELETE' ? [D12, D14] : [D12, D18] }),
      );
      exigir(r, 200, undefined, evento);
    }
    expect(await dias(c, id)).toEqual([D12, D18]);
  });

  it('Desenho C: falha no meio da gravação → nada fica pela metade, ao adicionar e ao editar', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem, { dias: [D12] });
    const antes = await banco();
    const falha = (gatilho: string, fn: () => Promise<Resposta>) =>
      comGatilho(`${gatilho} ${RECUSAR}`, () => fn().catch(() => null));
    const rs = [
      await falha('BEFORE INSERT ON lugar_dia', () => criar(c.criador, c.viagem, { dias: [D13] })),
      await falha('BEFORE UPDATE ON lugar', () => editar(c.criador, c.viagem, id, { nome: 'X', dias: [D13] })),
    ];
    for (const r of rs) if (r) expect(r.status).toBeGreaterThanOrEqual(500);
    expect(await banco()).toEqual(antes);
  });

  it('C4: sem nome, só espaços ou mais de 120 caracteres → nome_invalido, ao adicionar e ao renomear', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    for (const nome of ['', '   ', 'x'.repeat(121)]) {
      await recusa(() => criar(c.criador, c.viagem, { nome }), 400, 'nome_invalido', `POST ${nome.length}`);
      await recusa(() => editar(c.criador, c.viagem, id, { nome }), 400, 'nome_invalido', `PATCH ${nome.length}`);
    }
    const semNome = { mapsLink: 'https://maps.google.com/?q=1.5,2.5' };
    await recusa(() => c.criador.pedir('POST', L(c.viagem), semNome), 400, 'nome_invalido', 'pino solto sem nome');
  });

  it('Borda: nome com 120 caracteres, emoji, acento e & é gravado como veio, sem os espaços das pontas', async () => {
    const c = await cenario();
    for (const nome of ['ã'.repeat(120), 'Café & Bar São João 🍷 nº #1 <b>'])
      expect((await item(c.outro, c.viagem, await novo(c.criador, c.viagem, { nome: `  ${nome} ` }))).nome).toBe(nome);
  });
});

describe('C5: links recusados', () => {
  it('C5: sem link, link curto, de rota, de lista e de outro site → o erro de cada um, nada gravado', async () => {
    const c = await cenario();
    for (const [mapsLink, erro] of [
      [undefined, 'link_obrigatorio'],
      [null, 'link_obrigatorio'],
      ['', 'link_obrigatorio'],
      ['https://maps.app.goo.gl/AbCdEf123', 'link_curto'],
      ['https://www.google.com/maps/dir/Praça/Museu/@12.3,-45.6,13z/data=!4m2!4m1!3e0', 'link_sem_lugar'],
      ['https://www.google.com/maps/@12.3,-45.6,12z/data=!4m3!11m2!2sAbCdEf!3e3', 'link_sem_lugar'],
      ['https://exemplo.test/maps/place/Museu/data=!3d12.3456!4d-45.6789', 'link_invalido'],
      ['Museu do Farol', 'link_invalido'],
    ] as const)
      await recusa(() => criar(c.criador, c.viagem, { mapsLink }), 400, erro, String(mapsLink));
  });
});

describe('C6: o mesmo lugar duas vezes', () => {
  it('C6: por links diferentes com o mesmo identificador, codificado ou não, e por qualquer membro → lugar_repetido', async () => {
    const c = await cenario();
    const link = barra('0xab12:0xcd34');
    await novo(c.criador, c.viagem, { mapsLink: link, dias: [D12] });
    const inicio = link.indexOf('data=');
    const codificado = link.slice(0, inicio) + link.slice(inicio).replaceAll('!', '%21').replaceAll(':', '%3A');
    for (const mapsLink of [
      link,
      codificado,
      barra('0xAB12:0xCD34', { lat: 1.5, lng: 2.5 }),
      compartilhar('0xab12:0xcd34'),
      compartilhar('0xAb12%3A0xCd34'),
    ])
      for (const p of [c.criador, c.outro])
        await recusa(() => criar(p, c.viagem, { mapsLink, nome: 'Outro' }), 409, 'lugar_repetido', mapsLink);
  });

  it('C6: em outra viagem é aceito; excluído, pode voltar', async () => {
    const c = await cenario();
    const mapsLink = barra();
    const id = await novo(c.criador, c.viagem, { mapsLink });
    const outra = await c.criador.criarViagem('Outra');
    await novo(c.criador, outra, { mapsLink });
    exigir(await excluir(c.criador, c.viagem, id), 204);
    await novo(c.criador, c.viagem, { mapsLink });
  });

  it('C6: pedidos ao mesmo tempo → um 201, os outros 409 lugar_repetido, um só gravado', async () => {
    const c = await cenario();
    for (let rodada = 0; rodada < 5; rodada++) {
      const mapsLink = barra();
      const rs = await Promise.all(
        [c.criador, c.autor, c.outro, c.criador].map((p) => criar(p, c.viagem, { mapsLink })),
      );
      expect(rs.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
      for (const r of rs.filter((x) => x.status === 409)) expect(r.json).toEqual({ erro: 'lugar_repetido' });
      expect(await lista(c.criador, c.viagem)).toHaveLength(rodada + 1);
    }
  });

  it('Borda: mesmo nome com outro identificador é aceito; 0x0:0x0 não conta como identificador', async () => {
    const c = await cenario();
    await novo(c.criador, c.viagem);
    await novo(c.criador, c.viagem);
    await novo(c.criador, c.viagem, { mapsLink: barra('0x0:0x0', { lat: 1.5, lng: 2.5 }) });
    await novo(c.criador, c.viagem, { mapsLink: barra('0x0:0x0', { lat: 3.5, lng: 4.5 }) });
    expect(await lista(c.criador, c.viagem)).toHaveLength(4);
  });

  it('Borda: pinos soltos iguais em 5 casas são o mesmo lugar; o pino solto de um lugar com identificador, não', async () => {
    const c = await cenario();
    const q = (p: string) => ({ mapsLink: `https://maps.google.com/?q=${p}` });
    await novo(c.criador, c.viagem, q('38.6915837,-9.2159774'));
    await recusa(() => criar(c.criador, c.viagem, q('38.6915837,-9.2159770')), 409, 'lugar_repetido');
    await novo(c.criador, c.viagem);
    await novo(c.criador, c.viagem, q('12.3456,-45.6789'));
  });
});

describe('C7: dias', () => {
  it('C7: dia que não existe, em outro formato, repetido ou mais de 60 → dia_invalido, nada gravado', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    const muitos = Array.from({ length: 61 }, (_, i) => new Date(Date.UTC(2027, 0, 10 + i)).toISOString().slice(0, 10));
    for (const dias of [['2027-02-30'], [D12, '2027-13-01'], ['12/01/2027'], ['2027-1-12'], [''], [D12, D12], muitos]) {
      const rotulo = JSON.stringify(dias).slice(0, 60);
      await recusa(() => criar(c.criador, c.viagem, { dias }), 400, 'dia_invalido', `POST ${rotulo}`);
      await recusa(() => editar(c.criador, c.viagem, id, { dias }), 400, 'dia_invalido', `PATCH ${rotulo}`);
    }
  });

  it('C7: 60 dias numa viagem longa são aceitos, ao adicionar e ao mudar', async () => {
    const c = await cenario();
    const viagem = await c.criador.criarViagem('Longa', '2027-01-01', '2027-06-30');
    const de = (mes: number) =>
      Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(2027, mes, 1 + i)).toISOString().slice(0, 10));
    const id = await novo(c.criador, viagem, { dias: de(0) });
    expect((await item(c.criador, viagem, id)).dias).toEqual(de(0));
    exigir(await editar(c.criador, viagem, id, { dias: de(3) }), 200);
    expect((await item(c.criador, viagem, id)).dias).toEqual(de(3));
  });

  it('C7: dia antes, depois ou só um deles fora da viagem → dia_fora_da_viagem, nada gravado (nem o nome)', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem, { dias: [D12] });
    for (const dias of [['2027-01-09'], ['2027-01-21'], [D13, '2027-01-21'], ['2028-01-12']]) {
      const rotulo = dias.join();
      await recusa(() => criar(c.criador, c.viagem, { dias }), 400, 'dia_fora_da_viagem', `POST ${rotulo}`);
      const corpo = { nome: 'Novo', dias };
      await recusa(() => editar(c.criador, c.viagem, id, corpo), 400, 'dia_fora_da_viagem', `PATCH ${rotulo}`);
    }
  });

  it('C7: a viagem encurta → o lugar e os dias ficam; dá para renomear, manter, acrescentar e tirar; o dia tirado não volta', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem, { dias: [D12, D18] });
    exigir(await c.criador.editar(c.viagem, { dataFim: DIA(15) }), 200);
    expect(await dias(c, id)).toEqual([D12, D18]);
    exigir(await editar(c.criador, c.viagem, id, { nome: 'Outro' }), 200);
    exigir(await editar(c.criador, c.viagem, id, { dias: [D12, D13, D18] }), 200);
    expect(await dias(c, id)).toEqual([D12, D13, D18]);
    exigir(await editar(c.criador, c.viagem, id, { dias: [D13] }), 200);
    const volta = () => editar(c.criador, c.viagem, id, { dias: [D13, D18] });
    await recusa(volta, 400, 'dia_fora_da_viagem', 'o dia tirado');
    expect(await item(c.criador, c.viagem, id)).toMatchObject({ nome: 'Outro', dias: [D13] });
  });
});

describe('C8, C9: permissões', () => {
  it('C8: outro membro não muda dias nem nome, nem adiciona com dia → 403; depois da transferência, o direito passa', async () => {
    const c = await cenario();
    const id = await novo(c.autor, c.viagem);
    expect(await item(c.autor, c.viagem, id)).toMatchObject({ podeEditar: false, podeExcluir: true });
    for (const corpo of [{ nome: 'X' }, { dias: [D12] }, { dias: [] }])
      await recusa(() => editar(c.autor, c.viagem, id, corpo), 403, 'sem_permissao', JSON.stringify(corpo));
    await recusa(() => criar(c.autor, c.viagem, { dias: [D12] }), 403, 'sem_permissao', 'POST com dias');

    exigir(await c.criador.transferir(c.viagem, c.autor.id), 200);
    exigir(await editar(c.autor, c.viagem, id, { dias: [D12] }), 200);
    await novo(c.autor, c.viagem, { dias: [D13] });
    expect(await item(c.autor, c.viagem, id)).toMatchObject({ podeEditar: true, podeExcluir: true, dias: [D12] });
    await recusa(() => editar(c.criador, c.viagem, id, { nome: 'X' }), 403, 'sem_permissao', 'criador antigo');
    await recusa(() => excluir(c.criador, c.viagem, id), 403, 'sem_permissao', 'criador antigo exclui');
  });

  it('C9: outro membro exclui o que adicionou só enquanto está sem dia; o de outra pessoa, nunca; o criador, qualquer um', async () => {
    const c = await cenario();
    const meu = await novo(c.autor, c.viagem);
    const doCriador = await novo(c.criador, c.viagem);
    await recusa(() => excluir(c.outro, c.viagem, meu), 403, 'sem_permissao', 'de outro membro');
    await recusa(() => excluir(c.autor, c.viagem, doCriador), 403, 'sem_permissao', 'do criador');
    exigir(await editar(c.criador, c.viagem, meu, { dias: [D12] }), 200);
    expect((await item(c.autor, c.viagem, meu)).podeExcluir).toBe(false);
    await recusa(() => excluir(c.autor, c.viagem, meu), 403, 'sem_permissao', 'ganhou um dia');
    exigir(await editar(c.criador, c.viagem, meu, { dias: [] }), 200);
    const r = await excluir(c.autor, c.viagem, meu);
    expect([r.status, r.texto]).toEqual([204, '']);
    const comDia = await novo(c.autor, c.viagem);
    exigir(await editar(c.criador, c.viagem, comDia, { dias: [D12] }), 200);
    exigir(await excluir(c.criador, c.viagem, comDia), 204);
    expect((await lista(c.criador, c.viagem)).map((l) => l.id)).toEqual([doCriador]);
  });

  it('C9: ex-membro e estranho → 404 nas quatro rotas; sem sessão → 401; os lugares do ex-membro ficam', async () => {
    const c = await cenario();
    const id = await novo(c.ex, c.viagem);
    await tirar(c);
    const rotas = (p: Pessoa) =>
      [
        ['GET', () => p.pedir('GET', L(c.viagem))],
        ['POST', () => criar(p, c.viagem)],
        ['POST com dias', () => criar(p, c.viagem, { dias: [D12] })],
        ['PATCH', () => editar(p, c.viagem, id, { nome: 'X' })],
        ['DELETE', () => excluir(p, c.viagem, id)],
      ] as const;
    for (const [quem, p, status, erro] of [
      ['ex', c.ex, 404, 'nao_encontrado'],
      ['estranho', c.estranho, 404, 'nao_encontrado'],
      ['sem', c.sem, 401, 'sem_sessao'],
    ] as const)
      for (const [nome, fn] of rotas(p)) await recusa(fn, status, erro, `${quem} ${nome}`);
    const l = await item(c.criador, c.viagem, id);
    expect(l.criadoPor).toEqual({ id: c.ex.id, nome: 'Ex', ativo: false });
  });

  it('C9: lugar de outra viagem pelo endereço desta, lugar inexistente e viagem inexistente → 404', async () => {
    const c = await cenario();
    const outra = await c.criador.criarViagem('Outra');
    const alheio = await novo(c.criador, outra);
    for (const id of [alheio, crypto.randomUUID()])
      for (const p of [c.criador, c.outro]) {
        await recusa(() => editar(p, c.viagem, id, { nome: 'X' }), 404, 'nao_encontrado', 'PATCH');
        await recusa(() => editar(p, c.viagem, id, { dias: [DIA(9)] }), 404, 'nao_encontrado', 'PATCH dia fora');
        await recusa(() => excluir(p, c.viagem, id), 404, 'nao_encontrado', 'DELETE');
      }
    await recusa(() => criar(c.criador, crypto.randomUUID()), 404, 'nao_encontrado', 'viagem');
  });

  it('API: outra conta no X-Conta → 409 conta_mudou; origem de fora → recusada; nenhuma resposta fica em cache', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    const rotas = [
      ['GET', L(c.viagem), undefined],
      ['POST', L(c.viagem), valido()],
      ['PATCH', L(c.viagem, id), { nome: 'X' }],
      ['DELETE', L(c.viagem, id), undefined],
    ] as const;
    for (const [metodo, caminho, corpo] of rotas) {
      for (const conta of [c.outro.id, null])
        await recusa(() => c.criador.pedir(metodo, caminho, corpo, { 'X-Conta': conta }), 409, 'conta_mudou', metodo);
      if (metodo !== 'GET') {
        const antes = await banco();
        const r = await c.criador.pedir(metodo, caminho, corpo, { Origin: 'https://exemplo.test' });
        expect(r.status, `${metodo} de outra origem`).toBe(403);
        expect(await banco()).toEqual(antes);
      }
    }
    for (const [metodo, caminho, corpo] of rotas) {
      const r = await c.criador.pedir(metodo, caminho, corpo);
      expect(r.status, metodo).toBeLessThan(300);
      expect(r.cabecalhos.get('Cache-Control') ?? '', metodo).toContain('no-store');
    }
  });

  it('Interface: excluir e pôr um dia ao mesmo tempo → um dos dois vence, nunca um lugar com dia excluído pelo membro', async () => {
    const c = await cenario();
    for (let i = 0; i < 8; i++) {
      const id = await novo(c.autor, c.viagem);
      const pedidos = [
        () => excluir(c.autor, c.viagem, id),
        () => editar(c.criador, c.viagem, id, { dias: [D12], nome: 'Com dia' }),
      ];
      const [a, b] = await Promise.all((i % 2 ? pedidos.reverse() : pedidos).map((f) => f()));
      const [ex, ed] = i % 2 ? [b!, a!] : [a!, b!];
      expect([
        [204, 404],
        [403, 200],
      ]).toContainEqual([ex.status, ed.status]);
      const achado = await item(c.criador, c.viagem, id);
      if (ex.status === 204) expect(achado).toBeUndefined();
      else expect(achado).toMatchObject({ nome: 'Com dia', dias: [D12] });
    }
    expect(await tabela('SELECT * FROM lugar_dia WHERE lugar_id NOT IN (SELECT id FROM lugar)')).toEqual([]);
  });
});

describe('API: corpo e ordem das recusas', () => {
  it('Interface: corpo_invalido em POST e PATCH, nada gravado', async () => {
    const c = await cenario();
    const id = await novo(c.criador, c.viagem);
    for (const extra of [
      { ponto: PINO },
      { lat: 1 },
      { lng: 1 },
      { lugarMaps: 'Museu' },
      { chaveMaps: 'x' },
      { dias: D12 },
      { dias: null },
      { dias: { 0: D12 } },
    ]) {
      const rotulo = JSON.stringify(extra);
      await recusa(() => criar(c.criador, c.viagem, extra), 400, 'corpo_invalido', `POST ${rotulo}`);
      const corpo = { nome: 'X', ...extra };
      await recusa(() => editar(c.criador, c.viagem, id, corpo), 400, 'corpo_invalido', `PATCH ${rotulo}`);
    }
    await recusa(() => editar(c.criador, c.viagem, id, {}), 400, 'corpo_invalido', 'PATCH vazio');
    const comLink = { nome: 'X', mapsLink: barra() };
    await recusa(() => editar(c.criador, c.viagem, id, comLink), 400, 'corpo_invalido', 'PATCH com link');
    for (const corpo of ['{', '[]', 'null', '"x"']) {
      await recusa(() => c.criador.pedir('POST', L(c.viagem), corpo), 400, 'corpo_invalido', `POST ${corpo}`);
      await recusa(() => editar(c.criador, c.viagem, id, corpo), 400, 'corpo_invalido', `PATCH ${corpo}`);
    }
  });

  it('Interface: no corpo, a ordem é corpo_invalido, link, nome, dia', async () => {
    const c = await cenario();
    const ruim = { mapsLink: '', nome: '', dias: ['2027-02-30'] };
    const post = (corpo: Corpo) => () => c.criador.pedir('POST', L(c.viagem), corpo);
    await recusa(post({ ...ruim, ponto: PINO }), 400, 'corpo_invalido');
    await recusa(post({ ...ruim, dias: 'x' }), 400, 'corpo_invalido');
    await recusa(post(ruim), 400, 'link_obrigatorio');
    await recusa(post({ ...ruim, mapsLink: barra() }), 400, 'nome_invalido');
    await recusa(post({ ...ruim, mapsLink: barra(), nome: 'X' }), 400, 'dia_invalido');
  });

  it('Interface: 400 do corpo → 404 → 403 → dia_fora_da_viagem → lugar_repetido → limite_de_lugares', async () => {
    const c = await cenario();
    const mapsLink = barra();
    const id = await novo(c.criador, c.viagem, { mapsLink });
    await encher(c.viagem, c.criador.id, 299);
    const fora = [DIA(9)];
    // Corpo antes do 404 e do 403.
    await recusa(() => criar(c.estranho, c.viagem, { nome: '' }), 400, 'nome_invalido');
    await recusa(() => editar(c.estranho, c.viagem, id, {}), 400, 'corpo_invalido');
    await recusa(() => editar(c.outro, c.viagem, id, { dias: ['2027-02-30'] }), 400, 'dia_invalido');
    // 404 e 403 antes do resto.
    await recusa(() => criar(c.estranho, c.viagem, { mapsLink, dias: fora }), 404, 'nao_encontrado');
    await recusa(() => criar(c.outro, c.viagem, { mapsLink, dias: fora }), 403, 'sem_permissao');
    await recusa(() => editar(c.outro, c.viagem, id, { dias: fora }), 403, 'sem_permissao');
    // Dia fora, repetido, limite.
    await recusa(() => criar(c.criador, c.viagem, { mapsLink, dias: fora }), 400, 'dia_fora_da_viagem');
    await recusa(() => criar(c.criador, c.viagem, { mapsLink, dias: [D12] }), 409, 'lugar_repetido');
    await recusa(() => criar(c.criador, c.viagem, { dias: [D12] }), 409, 'limite_de_lugares');
  });

  it('Interface: a lista vem por criado_em e, no empate, por id', async () => {
    const c = await cenario();
    const ids = [];
    for (let i = 0; i < 4; i++) {
      ids.push(await novo(c.criador, c.viagem, { nome: `L${9 - i}` }));
      await instante();
    }
    expect((await lista(c.criador, c.viagem)).map((l) => l.id)).toEqual(ids);
    await env.DB.prepare('UPDATE lugar SET criado_em = 5 WHERE viagem_id = ?').bind(c.viagem).run();
    expect((await lista(c.criador, c.viagem)).map((l) => l.id)).toEqual([...ids].sort());
  });
});

describe('C10: limite de 300 lugares por viagem', () => {
  it('C10: três pedidos ao mesmo tempo para a 300ª vaga → um 201 e dois limite_de_lugares; outra viagem não é afetada', async () => {
    const c = await cenario();
    await encher(c.viagem, c.criador.id, 299);
    const rs = await Promise.all([c.criador, c.autor, c.criador].map((p) => criar(p, c.viagem)));
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    for (const r of rs.filter((x) => x.status === 409)) expect(r.json).toEqual({ erro: 'limite_de_lugares' });
    expect(await lista(c.criador, c.viagem)).toHaveLength(300);
    await recusa(() => criar(c.criador, c.viagem), 409, 'limite_de_lugares', 'o 301º');
    await novo(c.criador, await c.criador.criarViagem('Outra'));
    // Com uma vaga de novo, volta a aceitar.
    exigir(await excluir(c.criador, c.viagem, rs.find((r) => r.status === 201)!.json!.id as string), 204);
    await novo(c.criador, c.viagem);
  });
});

describe('C11: repetir o pedido', () => {
  it('C11: reenviar o POST não duplica; repetir o PATCH dá o mesmo; repetir o DELETE → 404; renomear um excluído → 404', async () => {
    const c = await cenario();
    const corpo = valido({ dias: [D12] });
    const r = await c.criador.pedir('POST', L(c.viagem), corpo);
    exigir(r, 201);
    const id = r.json!.id as string;
    await recusa(() => c.criador.pedir('POST', L(c.viagem), corpo), 409, 'lugar_repetido');
    for (let i = 0; i < 2; i++) exigir(await editar(c.criador, c.viagem, id, { nome: 'Novo', dias: [D13] }), 200);
    expect(await item(c.criador, c.viagem, id)).toMatchObject({ nome: 'Novo', dias: [D13] });
    exigir(await excluir(c.criador, c.viagem, id), 204);
    await recusa(() => excluir(c.criador, c.viagem, id), 404, 'nao_encontrado');
    await recusa(() => editar(c.criador, c.viagem, id, { nome: 'Outro' }), 404, 'nao_encontrado');
  });
});

describe('C12: excluir em cascata', () => {
  it('C12: excluir um lugar apaga os dias dele, e só os dele; excluir a viagem apaga os lugares e os dias dela', async () => {
    const dono: Pessoa = await pessoa('Dono');
    const [v1, v2] = [await dono.criarViagem('Um'), await dono.criarViagem('Dois')];
    const a = await novo(dono, v1, { dias: [D12, D13] });
    const b = await novo(dono, v1, { dias: [D12] });
    const fica = await novo(dono, v2, { dias: [D14] });
    const sobra = async () =>
      (await tabela('SELECT lugar_id, dia FROM lugar_dia ORDER BY dia'))
        .filter((x) => [a, b, fica].includes(x.lugar_id as string))
        .map((x) => [x.lugar_id, x.dia]);
    exigir(await excluir(dono, v1, a), 204);
    expect(await sobra()).toEqual([
      [b, D12],
      [fica, D14],
    ]);
    exigir(await dono.excluir(v1), 204);
    expect(await sobra()).toEqual([[fica, D14]]);
    expect(await tabela(`SELECT id FROM lugar WHERE viagem_id = '${v1}'`)).toEqual([]);
    expect((await lista(dono, v2)).map((l) => l.id)).toEqual([fica]);
  });
});
