import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import { localParaUtc } from '../../src/shared/reserva';
import { entrarPor } from './f14-apoio';
import {
  cenario,
  COM_LINK_OBRIGATORIO,
  criarReserva,
  editarReserva,
  exigir,
  linkDoLugar,
  lista,
  nadaMuda,
  pessoa,
  R,
  reservaValida,
  tirar,
  V,
  versaoGravada,
} from './f03-apoio';

// F03 pela API: reservas (criar, listar, editar), datas e fusos, esquema. Anexos em f03-anexos; permissões em
// f03-permissoes.

vi.setConfig({ testTimeout: 60_000 });

const linha = (id: string) =>
  env.DB.prepare('SELECT * FROM reserva WHERE id = ?').bind(id).first<Record<string, unknown>>();

describe('Interface: esquema', () => {
  const fks = async (t: string) =>
    (
      await env.DB.prepare(`PRAGMA foreign_key_list("${t}")`).all<{
        from: string;
        table: string;
        to: string;
        on_delete: string;
      }>()
    ).results
      .map((f) => `${f.from} → ${f.table}.${f.to} ${f.on_delete}`)
      .sort();

  it('chaves estrangeiras de reserva, reserva_pessoa e anexo', async () => {
    expect(await fks('reserva')).toEqual(['criado_por → user.id NO ACTION', 'viagem_id → viagem.id CASCADE']);
    expect(await fks('reserva_pessoa')).toEqual(['reserva_id → reserva.id CASCADE', 'user_id → user.id NO ACTION']);
    expect(await fks('anexo')).toEqual([
      'enviado_por → user.id NO ACTION',
      'reserva_id → reserva.id CASCADE',
      'viagem_id → viagem.id CASCADE',
    ]);
  });

  it('índices: reserva (viagem_id, inicio_utc) e criado_por; reserva_pessoa PK e user_id; anexo reserva_id, viagem_id e chave única', async () => {
    const indices = async (t: string) => {
      const lista = (
        await env.DB.prepare(`SELECT name, "unique" AS u FROM pragma_index_list('${t}')`).all<{
          name: string;
          u: number;
        }>()
      ).results;
      const r: { colunas: string[]; unico: boolean }[] = [];
      for (const i of lista) {
        const cols = (
          await env.DB.prepare(`SELECT name FROM pragma_index_info('${i.name}') ORDER BY seqno`).all<{
            name: string;
          }>()
        ).results.map((c) => c.name);
        r.push({ colunas: cols, unico: i.u === 1 });
      }
      return r;
    };
    const comeca = (ix: { colunas: string[] }[], cols: string[]) =>
      ix.some((i) => cols.every((c, k) => i.colunas[k] === c));
    const reserva = await indices('reserva');
    expect(comeca(reserva, ['viagem_id', 'inicio_utc']), 'reserva (viagem_id, inicio_utc)').toBe(true);
    expect(comeca(reserva, ['criado_por']), 'reserva.criado_por').toBe(true);
    const rp = await indices('reserva_pessoa');
    expect(comeca(rp, ['user_id']), 'reserva_pessoa.user_id').toBe(true);
    const pk = (
      await env.DB.prepare("SELECT name FROM pragma_table_info('reserva_pessoa') WHERE pk > 0 ORDER BY pk").all<{
        name: string;
      }>()
    ).results.map((x) => x.name);
    expect(pk).toEqual(['reserva_id', 'user_id']);
    const anexo = await indices('anexo');
    expect(comeca(anexo, ['reserva_id']), 'anexo.reserva_id').toBe(true);
    expect(comeca(anexo, ['viagem_id']), 'anexo.viagem_id').toBe(true);
    expect(
      anexo.some((i) => i.unico && i.colunas.length === 1 && i.colunas[0] === 'chave'),
      'anexo.chave única',
    ).toBe(true);
  });
});

describe('C1: criar reserva', () => {
  it('C1: reserva válida aparece para todos os membros ativos, com podeEditar certo para cada um', async () => {
    const c = await cenario();
    const r = await c.autor.pedir('POST', `${V(c.viagem)}/reservas`, reservaValida());
    exigir(r, 201);
    expect(Object.keys(r.json!)).toEqual(['id']);
    const id = r.json!.id as string;
    expect(r.cabecalhos.get('Cache-Control') ?? '').toContain('no-store');

    const esperado = {
      id,
      tipo: 'voo',
      titulo: 'Voo de ida',
      inicio: { local: '2027-01-12T10:00', fuso: 'Europe/London', utc: Date.UTC(2027, 0, 12, 10, 0) },
      fim: null,
      origem: null,
      destino: null,
      localizador: null,
      detalhes: null,
      mapsLink: null,
      ponto: null,
      // F08, PR 2: o GET devolve também o lugar da busca do Google Maps.
      lugarMaps: null,
      // F10, PR 3: o ponto aproximado, nulo até a busca achar.
      pontoAproximado: null,
      // F17, PR 1: o GET devolve os campos de transporte, nulos quando não preenchidos.
      empresa: null,
      numero: null,
      telefone: null,
      pessoas: [],
      criadoPor: { id: c.autor.id, nome: 'Autor', ativo: true },
      anexos: [],
      // F17, PR 3: a versão é o atualizado_em gravado.
      versao: await versaoGravada(id),
    };
    for (const [p, pode] of [
      [c.criador, true],
      [c.autor, true],
      [c.outro, false],
      [c.ex, false],
    ] as const) {
      const l = await lista(p, c.viagem);
      expect(l, p.nome).toEqual([{ ...esperado, podeEditar: pode }]);
    }
    const g = await c.outro.pedir('GET', `${V(c.viagem)}/reservas`);
    expect(g.cabecalhos.get('Cache-Control') ?? '').toContain('no-store');
  });

  it('C1: todos os campos e "para quem" gravados e devolvidos; o criador cria com 201; tipos aceitos', async () => {
    const c = await cenario();
    const corpo = {
      tipo: 'hospedagem',
      titulo: 'Hotel  Central',
      inicio: { local: '2027-01-14', fuso: 'Europe/Lisbon' },
      fim: { local: '2027-01-17', fuso: 'Europe/Lisbon' },
      origem: 'Rua Augusta, 1',
      destino: null,
      localizador: 'ABC123',
      detalhes: 'Quarto 12\ncama de casal',
      mapsLink: linkDoLugar('Hotel', 12.3456, -45.6789),
      pessoas: [c.outro.id, c.autor.id],
    };
    const r = await c.criador.pedir('POST', `${V(c.viagem)}/reservas`, corpo);
    exigir(r, 201);
    const [item] = await lista(c.outro, c.viagem);
    expect(item).toMatchObject({
      tipo: 'hospedagem',
      titulo: 'Hotel  Central',
      inicio: { local: '2027-01-14', fuso: 'Europe/Lisbon', utc: Date.UTC(2027, 0, 14) },
      fim: { local: '2027-01-17', fuso: 'Europe/Lisbon', utc: Date.UTC(2027, 0, 17) },
      origem: 'Rua Augusta, 1',
      destino: null,
      localizador: 'ABC123',
      detalhes: 'Quarto 12\ncama de casal',
      criadoPor: { id: c.criador.id, nome: 'Criador', ativo: true },
      podeEditar: false,
    });
    expect([...item!.pessoas].sort((a, b) => a.id.localeCompare(b.id))).toEqual(
      [
        { id: c.outro.id, nome: 'Outro', ativo: true },
        { id: c.autor.id, nome: 'Autor', ativo: true },
      ].sort((a, b) => a.id.localeCompare(b.id)),
    );
    // Espaços nas pontas saem, como no nome da viagem (F14).
    const t = await c.outro.pedir('POST', `${V(c.viagem)}/reservas`, reservaValida({ titulo: '  Trem 🚆 Sintra ' }));
    exigir(t, 201);
    expect((await linha(t.json!.id as string))!.titulo).toBe('Trem 🚆 Sintra');
    for (const tipo of ['voo', 'trem', 'onibus', 'traslado', 'hospedagem', 'evento', 'atracao', 'restaurante', 'outro'])
      exigir(
        await c.outro.pedir(
          'POST',
          `${V(c.viagem)}/reservas`,
          reservaValida({
            tipo,
            ...(COM_LINK_OBRIGATORIO.includes(tipo) && { mapsLink: linkDoLugar('Lugar', 12.3456, -45.6789) }),
          }),
        ),
        201,
        undefined,
        tipo,
      );
  });

  it('Interface: PATCH muda só o que veio, null apaga um opcional, pessoas substitui a lista inteira', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, {
      origem: 'GRU',
      destino: 'LIS',
      localizador: 'XYZ',
      detalhes: 'janela',
      pessoas: [c.autor.id, c.outro.id],
      fim: { local: '2027-01-12T20:00', fuso: 'Europe/Lisbon' },
    });
    const r = await editarReserva(c.autor, c.viagem, id, { destino: null, fim: null, pessoas: [c.criador.id] });
    exigir(r, 200);
    expect(r.json).toEqual({ ok: true });
    const [item] = await lista(c.autor, c.viagem);
    expect(item).toMatchObject({ titulo: 'Voo de ida', origem: 'GRU', destino: null, fim: null, localizador: 'XYZ' });
    expect(item!.pessoas).toEqual([{ id: c.criador.id, nome: 'Criador', ativo: true }]);
    const l = await linha(id);
    expect([l!.fim_local, l!.fim_fuso, l!.fim_utc]).toEqual([null, null, null]);
    exigir(
      await editarReserva(c.autor, c.viagem, id, { inicio: { local: '2027-01-13', fuso: 'America/Sao_Paulo' } }),
      200,
    );
    expect((await linha(id))!.inicio_utc).toBe(Date.UTC(2027, 0, 13, 3));
    exigir(await editarReserva(c.autor, c.viagem, id, { pessoas: [] }), 200);
    expect((await lista(c.autor, c.viagem))[0]!.pessoas).toEqual([]);
  });
});

describe('C4: dados inválidos → 400, nada gravado', () => {
  const longo = (n: number) => 'a'.repeat(n);
  const casos: [string, Record<string, unknown>, string | undefined][] = [
    ['tipo fora da lista', { tipo: 'barco' }, 'tipo_invalido'],
    ['tipo em maiúsculas', { tipo: 'VOO' }, 'tipo_invalido'],
    ['título vazio', { titulo: '' }, 'titulo_invalido'],
    ['título só de espaços', { titulo: '   ' }, 'titulo_invalido'],
    ['título com 81 caracteres', { titulo: longo(81) }, 'titulo_invalido'],
    ['origem com 121', { origem: longo(121) }, 'texto_longo'],
    ['destino com 121', { destino: longo(121) }, 'texto_longo'],
    ['localizador com 41', { localizador: longo(41) }, 'texto_longo'],
    ['detalhes com 2001', { detalhes: longo(2001) }, 'texto_longo'],
    ['fim antes do início', { fim: { local: '2027-01-12T09:59', fuso: 'Europe/London' } }, 'datas_invalidas'],
    [
      'fim antes do início em UTC, embora depois no relógio local',
      // 10:00 em Londres = 10:00Z; 11:00 em Paris = 10:00Z... 10:30 em Paris = 09:30Z
      { fim: { local: '2027-01-12T10:30', fuso: 'Europe/Paris' } },
      'datas_invalidas',
    ],
    [
      'hora inexistente no início',
      { inicio: { local: '2027-03-28T01:30', fuso: 'Europe/London' } },
      'hora_inexistente',
    ],
    ['campo desconhecido', { preco: 10 }, 'corpo_invalido'],
    // Códigos não fixados pela spec: só o 400.
    ['data que não existe (30/02)', { inicio: { local: '2027-02-30', fuso: 'Europe/London' } }, undefined],
    ['hora 24:00', { inicio: { local: '2027-02-03T24:00', fuso: 'Europe/London' } }, undefined],
    ['data em outro formato', { inicio: { local: '12/01/2027', fuso: 'Europe/London' } }, undefined],
    ['com segundos', { inicio: { local: '2027-01-12T10:00:00', fuso: 'Europe/London' } }, undefined],
    ['fuso que não existe', { inicio: { local: '2027-01-12T10:00', fuso: 'Europa/Lisboa' } }, undefined],
    ['início sem fuso', { inicio: { local: '2027-01-12T10:00' } }, undefined],
    ['sem início', { inicio: undefined }, undefined],
    ['sem título', { titulo: undefined }, undefined],
    ['sem tipo', { tipo: undefined }, undefined],
    ['título que não é texto', { titulo: 12 }, undefined],
    ['fim sem fuso', { fim: { local: '2027-01-13' } }, undefined],
    ['pessoas que não é lista', { pessoas: 'todos' }, undefined],
    ['pessoas com 21 ids', { pessoas: Array.from({ length: 21 }, () => crypto.randomUUID()) }, undefined],
  ];
  it('C4: POST, cada código da seção API', async () => {
    const c = await cenario();
    for (const [rotulo, extra, erro] of casos) {
      const corpo: Record<string, unknown> = { ...reservaValida(), ...extra };
      for (const k of Object.keys(corpo)) if (corpo[k] === undefined) delete corpo[k];
      const r = await nadaMuda(() => c.autor.pedir('POST', `${V(c.viagem)}/reservas`, corpo), rotulo);
      exigir(r, 400, erro, rotulo);
    }
    for (const [rotulo, corpo] of [
      ['JSON quebrado', '{"tipo":'],
      ['lista em vez de objeto', '[]'],
      ['vazio', ''],
    ] as const)
      exigir(
        await nadaMuda(() => c.autor.pedir('POST', `${V(c.viagem)}/reservas`, corpo), rotulo),
        400,
        undefined,
        rotulo,
      );
  });

  it('C4: pessoas_invalidas: id repetido, quem não é membro, ex-membro, estranho', async () => {
    const c = await cenario();
    await tirar(c);
    for (const [rotulo, pessoas] of [
      ['repetido', [c.outro.id, c.outro.id]],
      ['inexistente', [crypto.randomUUID()]],
      ['estranho', [c.estranho.id]],
      ['ex-membro', [c.ex.id]],
      ['um válido e um inválido', [c.outro.id, c.estranho.id]],
    ] as const)
      exigir(
        await nadaMuda(() => c.autor.pedir('POST', `${V(c.viagem)}/reservas`, reservaValida({ pessoas })), rotulo),
        400,
        'pessoas_invalidas',
        rotulo,
      );
  });

  it('C4: os limites exatos são aceitos (80, 120, 40, 2.000 caracteres; fim igual ao início; 20 pessoas)', async () => {
    const criador = await pessoa('Criador');
    const viagem = await criador.criarViagem();
    const ids = [criador.id];
    for (let i = 0; i < 19; i++) ids.push((await entrarPor(criador, viagem, await pessoa(`M${i}`))).id);
    const r = await criador.pedir(
      'POST',
      `${V(viagem)}/reservas`,
      reservaValida({
        titulo: longo(80),
        origem: longo(120),
        destino: longo(120),
        localizador: longo(40),
        detalhes: longo(2000),
        fim: DATA_IGUAL,
        pessoas: ids,
      }),
    );
    exigir(r, 201);
    expect((await lista(criador, viagem))[0]!.pessoas).toHaveLength(20);
  });

  it('C4: PATCH com cada código → 400, nada gravado', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, { fim: { local: '2027-01-12T12:00', fuso: 'Europe/London' } });
    for (const [rotulo, extra, erro] of casos) {
      if (Object.values(extra).includes(undefined)) continue; // ausência é permitida no PATCH
      exigir(await nadaMuda(() => editarReserva(c.autor, c.viagem, id, extra), rotulo), 400, erro, `PATCH ${rotulo}`);
    }
    // Início depois do fim já gravado.
    exigir(
      await nadaMuda(() =>
        editarReserva(c.autor, c.viagem, id, { inicio: { local: '2027-01-12T13:00', fuso: 'Europe/London' } }),
      ),
      400,
      'datas_invalidas',
    );
    for (const campo of ['tipo', 'titulo', 'inicio'])
      exigir(
        await nadaMuda(() => editarReserva(c.autor, c.viagem, id, { [campo]: null }), `${campo} null`),
        400,
        undefined,
        `${campo}: null`,
      );
    exigir(await nadaMuda(() => c.autor.pedir('PATCH', R(c.viagem, id), '{x')), 400, undefined, 'JSON quebrado');
  });
});

const DATA_IGUAL = { local: '2027-01-12T10:00', fuso: 'Europe/London' };

describe('C6, C7: fusos', () => {
  it('C6: voo GRU 22:00 → LIS 11:00 do dia seguinte grava os locais como digitados, UTC certo, e vem antes das 09:00 de Londres', async () => {
    const c = await cenario();
    const londres = await criarReserva(c.criador, c.viagem, {
      tipo: 'atracao',
      titulo: 'Museu',
      mapsLink: linkDoLugar('Museu', 12.3456, -45.6789),
      inicio: { local: '2027-01-15T09:00', fuso: 'Europe/London' },
    });
    const voo = await criarReserva(c.autor, c.viagem, {
      titulo: 'GRU → LIS',
      inicio: { local: '2027-01-14T22:00', fuso: 'America/Sao_Paulo' },
      fim: { local: '2027-01-15T11:00', fuso: 'Europe/Lisbon' },
    });
    const l = await linha(voo);
    expect(l).toMatchObject({
      inicio_local: '2027-01-14T22:00',
      inicio_fuso: 'America/Sao_Paulo',
      inicio_utc: Date.UTC(2027, 0, 15, 1, 0),
      fim_local: '2027-01-15T11:00',
      fim_fuso: 'Europe/Lisbon',
      fim_utc: Date.UTC(2027, 0, 15, 11, 0),
    });
    expect((await linha(londres))!.inicio_utc).toBe(Date.UTC(2027, 0, 15, 9, 0));
    const ids = (await lista(c.outro, c.viagem)).map((i) => i.id);
    expect(ids).toEqual([voo, londres]);
    const [item] = await lista(c.outro, c.viagem);
    expect(item!.inicio).toEqual({
      local: '2027-01-14T22:00',
      fuso: 'America/Sao_Paulo',
      utc: Date.UTC(2027, 0, 15, 1),
    });
    expect(item!.fim).toEqual({ local: '2027-01-15T11:00', fuso: 'Europe/Lisbon', utc: Date.UTC(2027, 0, 15, 11) });
  });

  it('C6: voo que chega "mais cedo" no relógio local, mas depois em UTC, é válido', async () => {
    const c = await cenario();
    // Lisboa 10:00 (10:00Z) → São Paulo 09:00 (12:00Z)
    const id = await criarReserva(c.autor, c.viagem, {
      inicio: { local: '2027-01-15T10:00', fuso: 'Europe/Lisbon' },
      fim: { local: '2027-01-15T09:00', fuso: 'America/Sao_Paulo' },
    });
    expect((await linha(id))!.fim_utc).toBe(Date.UTC(2027, 0, 15, 12));
  });

  it('C6: localParaUtc (src/shared/reserva.ts) dá o mesmo UTC que o servidor', () => {
    expect(localParaUtc('2027-01-14T22:00', 'America/Sao_Paulo')).toBe(Date.UTC(2027, 0, 15, 1));
    expect(localParaUtc('2027-01-15T11:00', 'Europe/Lisbon')).toBe(Date.UTC(2027, 0, 15, 11));
    expect(localParaUtc('2027-01-15T09:00', 'Europe/London')).toBe(Date.UTC(2027, 0, 15, 9));
    expect(localParaUtc('2027-07-06T09:00', 'Europe/London')).toBe(Date.UTC(2027, 6, 6, 8));
    expect(localParaUtc('2027-07-06T09:00', 'Europe/Paris')).toBe(Date.UTC(2027, 6, 6, 7));
    expect(localParaUtc('2027-01-15', 'Europe/Paris')).toBe(Date.UTC(2027, 0, 14, 23));
    expect(localParaUtc('2027-02-30', 'Europe/Paris')).toBeNull();
    expect(localParaUtc('2027-01-15T10:00', 'Lugar/Nenhum')).toBeNull();
  });

  it('C7: hora inexistente (Londres, 28/03/2027 01:30) → 400 hora_inexistente; hora repetida (31/10/2027 01:30) → a primeira', async () => {
    expect(localParaUtc('2027-03-28T01:30', 'Europe/London')).toBe('hora_inexistente');
    expect(localParaUtc('2027-10-31T01:30', 'Europe/London')).toBe(Date.UTC(2027, 9, 31, 0, 30));
    const c = await cenario(env, { inicio: '2027-01-01', fim: '2027-12-31' }); // cobre as duas trocas de hora (I09)
    exigir(
      await nadaMuda(() =>
        c.autor.pedir(
          'POST',
          `${V(c.viagem)}/reservas`,
          reservaValida({ inicio: { local: '2027-03-28T01:30', fuso: 'Europe/London' } }),
        ),
      ),
      400,
      'hora_inexistente',
    );
    exigir(
      await nadaMuda(() =>
        c.autor.pedir(
          'POST',
          `${V(c.viagem)}/reservas`,
          reservaValida({ fim: { local: '2027-03-28T01:30', fuso: 'Europe/London' } }),
        ),
      ),
      400,
      'hora_inexistente',
      'no fim',
    );
    const id = await criarReserva(c.autor, c.viagem, { inicio: { local: '2027-10-31T01:30', fuso: 'Europe/London' } });
    expect((await linha(id))!.inicio_utc).toBe(Date.UTC(2027, 9, 31, 0, 30));
    // Dia todo num dia sem 00:00 não é o caso em Londres; o salto é à 01:00.
    const dia = await criarReserva(c.autor, c.viagem, { inicio: { local: '2027-03-28', fuso: 'Europe/London' } });
    expect((await linha(dia))!.inicio_utc).toBe(Date.UTC(2027, 2, 28));
  });
});

describe('B1, B2, B7: ordem, datas fora da viagem e duas edições', () => {
  it('B1: dia todo vem antes das reservas com hora no mesmo dia local, inclusive às 00:00; empate em UTC por id', async () => {
    const c = await cenario();
    const comHora: string[] = [];
    for (let i = 0; i < 5; i++)
      comHora.push(
        await criarReserva(c.autor, c.viagem, { inicio: { local: '2027-01-15T00:00', fuso: 'Europe/London' } }),
      );
    const oito = await criarReserva(c.autor, c.viagem, {
      inicio: { local: '2027-01-15T08:00', fuso: 'Europe/London' },
    });
    const diaTodo = await criarReserva(c.autor, c.viagem, { inicio: { local: '2027-01-15', fuso: 'Europe/London' } });
    const ontem = await criarReserva(c.autor, c.viagem, {
      inicio: { local: '2027-01-14T23:59', fuso: 'Europe/London' },
    });
    const ids = (await lista(c.outro, c.viagem)).map((i) => i.id);
    expect(ids).toEqual([ontem, diaTodo, ...[...comHora].sort(), oito]);
  });

  it('B2 (refeito pela I09): reserva fora das datas da viagem é recusada com inicio_fora_da_viagem, nada gravado', async () => {
    const c = await cenario(); // viagem de 10/01 a 20/01/2027 (P96)
    for (const local of ['2027-01-09T23:00', '2027-01-31T23:00', '2026-12-31', '2027-03-15T10:00'])
      exigir(
        await nadaMuda(() =>
          c.autor.pedir('POST', `${V(c.viagem)}/reservas`, reservaValida({ inicio: { local, fuso: 'Europe/Lisbon' } })),
        ),
        400,
        'inicio_fora_da_viagem',
        local,
      );
    expect(await lista(c.outro, c.viagem)).toHaveLength(0);
  });

  it('P96: as datas do C6 e do B1 (14 e 15/01/2027) ficam dentro da viagem do cenário, e o B2 usa datas fora dela', async () => {
    const c = await cenario();
    const v = await c.outro.pedir('GET', V(c.viagem));
    exigir(v, 200);
    const { dataInicio, dataFim } = v.json as { dataInicio: string; dataFim: string };
    for (const d of ['2027-01-14', '2027-01-15']) {
      expect(d >= dataInicio && d <= dataFim, `${d} dentro de ${dataInicio}..${dataFim}`).toBe(true);
    }
    for (const d of ['2027-01-09', '2027-01-31', '2026-12-31', '2027-03-15']) {
      expect(d < dataInicio || d > dataFim, `${d} fora de ${dataInicio}..${dataFim}`).toBe(true);
    }
  });

  it('B7 (F17 PR 3): duas edições em sequência, cada uma com a versão lida antes, gravam as duas; ao mesmo tempo, com a mesma versão, uma grava inteira e a outra recebe 409 reserva_mudou', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem);
    exigir(await editarReserva(c.autor, c.viagem, id, { titulo: 'Aba 1', localizador: 'AAA' }), 200);
    exigir(await editarReserva(c.criador, c.viagem, id, { titulo: 'Aba 2', localizador: 'BBB' }), 200);
    expect((await lista(c.autor, c.viagem))[0]).toMatchObject({ titulo: 'Aba 2', localizador: 'BBB' });
    // As duas abas leram a mesma versão; nenhuma sobrescreve a outra (antes da F17 PR 3: "a última vence").
    const versao = await versaoGravada(id);
    const [a, b] = await Promise.all([
      editarReserva(c.autor, c.viagem, id, { titulo: 'Aba 3', localizador: 'CCC', versao }),
      editarReserva(c.criador, c.viagem, id, { titulo: 'Aba 4', localizador: 'DDD', versao }),
    ]);
    expect([a!.status, b!.status].sort()).toEqual([200, 409]);
    const perdeu = a!.status === 409 ? a! : b!;
    expect(perdeu.json).toEqual({ erro: 'reserva_mudou' });
    const venceu =
      a!.status === 200 ? { titulo: 'Aba 3', localizador: 'CCC' } : { titulo: 'Aba 4', localizador: 'DDD' };
    const [item] = await lista(c.autor, c.viagem);
    expect({ titulo: item!.titulo, localizador: item!.localizador }).toEqual(venceu);
    expect(await versaoGravada(id)).toBeGreaterThan(versao);
  });
});
