import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import { camposDoTipo, linkDeTelefone, normalizarNumeroDoVoo, rotulosDoTipo } from '../../src/shared/transporte';
import {
  cenario,
  criarReserva,
  editarReserva,
  exigir,
  linkDoLugar,
  lista,
  nadaMuda,
  reservaValida,
  V,
  type Cenario,
} from './f03-apoio';

// F17, PR 1, sem tela: a regra por tipo (src/shared/transporte.ts) e a API (C2 a C7, GET).
// Telas: tests/e2e/f17-transporte.spec.ts. Empresas e telefones inventados.

vi.setConfig({ testTimeout: 60_000 });

const LINK = linkDoLugar('Hotel do Farol', 12.3456, -45.6789);
const TIPOS = ['voo', 'trem', 'onibus', 'traslado', 'hospedagem', 'evento', 'atracao', 'restaurante', 'outro'];
const COM_LINK = ['hospedagem', 'restaurante', 'atracao', 'evento'];
/** Campos da tabela "Regra por tipo" da spec. */
const CAMPOS: Record<string, string[]> = {
  voo: ['empresa', 'numero'],
  trem: ['empresa', 'numero'],
  onibus: ['empresa', 'numero'],
  traslado: ['empresa', 'telefone'],
};
const TELEFONE = '+44 20 7946 0958';

const criar = (c: Cenario, extra: Record<string, unknown>) =>
  c.autor.pedir('POST', `${V(c.viagem)}/reservas`, reservaValida(extra));
const editar = (c: Cenario, id: string, corpo: Record<string, unknown>) => editarReserva(c.autor, c.viagem, id, corpo);
const item = async (c: Cenario, id: string) => (await lista(c.outro, c.viagem)).find((r) => r.id === id)!;
const transporte = async (c: Cenario, id: string) => {
  const i = await item(c, id);
  return { empresa: i.empresa, numero: i.numero, telefone: i.telefone };
};
const noBanco = (id: string) =>
  env.DB.prepare('SELECT tipo, empresa, numero, telefone FROM reserva WHERE id = ?')
    .bind(id)
    .first<Record<string, unknown>>();
/** Corpo válido para o tipo (com o link onde a F08 o exige). */
const doTipo = (tipo: string, extra: Record<string, unknown> = {}) => ({
  tipo,
  ...(COM_LINK.includes(tipo) && { mapsLink: LINK }),
  ...extra,
});

// ---------------------------------------------------------------------------------------------------------------------
describe('Interface: regra por tipo (src/shared/transporte.ts)', () => {
  it('C1: camposDoTipo segue a tabela; os outros tipos não usam nenhum', () => {
    for (const tipo of TIPOS)
      expect([...camposDoTipo(tipo as never)].sort(), tipo).toEqual([...(CAMPOS[tipo] ?? [])].sort());
  });

  it('C1: rotulosDoTipo segue a tabela (ônibus: "Rodoviária ou ponto"; outros: Local e Destino)', () => {
    expect(rotulosDoTipo('voo')).toEqual({
      empresa: 'Companhia',
      numero: 'Voo (ex.: AB 1234)',
      origem: 'Aeroporto de partida',
      destino: 'Aeroporto de chegada',
    });
    expect(rotulosDoTipo('trem')).toEqual({
      empresa: 'Empresa',
      numero: 'Número (opcional)',
      origem: 'Estação de partida',
      destino: 'Estação de chegada',
    });
    expect(rotulosDoTipo('onibus')).toEqual({
      empresa: 'Empresa',
      numero: 'Número (opcional)',
      origem: 'Rodoviária ou ponto de partida',
      destino: 'Rodoviária ou ponto de chegada',
    });
    expect(rotulosDoTipo('traslado')).toEqual({
      empresa: 'Empresa ou motorista',
      origem: 'Ponto de encontro',
      destino: 'Destino',
    });
    for (const tipo of ['hospedagem', 'evento', 'atracao', 'restaurante', 'outro']) {
      const r = rotulosDoTipo(tipo as never);
      expect(r, tipo).toEqual({ origem: 'Local', destino: 'Destino' });
      expect(r.empresa, tipo).toBeUndefined();
      expect(r.numero, tipo).toBeUndefined();
    }
  });

  it('normalizarNumeroDoVoo: maiúsculas, sem espaço nem hífen; 2 caracteres (com letra) ou 3 letras, 1 a 4 dígitos e letra opcional', () => {
    const casos: [string, string | null][] = [
      ['ab 1234', 'AB1234'],
      ['TP-1', 'TP1'],
      ['G31234', 'G31234'],
      ['3u 8888', '3U8888'],
      [' tap 12 ', 'TAP12'],
      ['AB1234a', 'AB1234A'],
      ['ab - 12 34', 'AB1234'],
      ['XY987', 'XY987'],
      // Recusados.
      ['', null],
      ['   ', null],
      ['LA', null],
      ['12345', null],
      ['12 345', null],
      ['LA12345', null],
      ['AB1234CD', null],
      ['TA12345', null],
      ['TAPA12', null],
      ['T3P12', null],
      ['AB_1234', null],
      ['AB.1234', null],
      ['AB/1234', null],
      ['A1234', 'A1234'],
    ];
    for (const [entrada, esperado] of casos) expect(normalizarNumeroDoVoo(entrada), entrada).toBe(esperado);
  });

  it('linkDeTelefone: dígitos, espaço, +, (, ), - e .; de 6 a 15 dígitos; tel: com o + inicial e só os dígitos', () => {
    const casos: [string, string | null][] = [
      [TELEFONE, 'tel:+442079460958'],
      ['(11) 98765-4321', 'tel:11987654321'],
      ['+55 (11) 98765-4321', 'tel:+5511987654321'],
      ['11.98765.4321', 'tel:11987654321'],
      ['123456', 'tel:123456'],
      ['+123456789012345', 'tel:+123456789012345'],
      ['  +44 20 7946 0958  ', 'tel:+442079460958'],
      // Recusados.
      ['12345', null],
      ['+1 2-3 4.5', null],
      ['1234567890123456', null],
      ['+44 20 7946 O958', null],
      ['ramal 123456', null],
      ['+44 20 7946 0958 x2', null],
      ['44/20/7946/0958', null],
      ['', null],
      ['   ', null],
      ['+', null],
    ];
    for (const [entrada, esperado] of casos) expect(linkDeTelefone(entrada), entrada).toBe(esperado);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('Interface: banco e GET', () => {
  it('Interface: reserva ganha empresa, numero e telefone (text), nulas', async () => {
    const { results } = await env.DB.prepare(
      `SELECT name, lower(type) AS tipo, "notnull" AS obrigatoria FROM pragma_table_info('reserva')
       WHERE name IN ('empresa', 'numero', 'telefone') ORDER BY name`,
    ).all();
    expect(results).toEqual([
      { name: 'empresa', tipo: 'text', obrigatoria: 0 },
      { name: 'numero', tipo: 'text', obrigatoria: 0 },
      { name: 'telefone', tipo: 'text', obrigatoria: 0 },
    ]);
  });

  it('Interface: GET devolve os três, para todos os membros; o número e o telefone gravam o texto digitado, aparado', async () => {
    const c = await cenario();
    const voo = await criarReserva(c.autor, c.viagem, { empresa: 'LATAM', numero: '  ab 1234 ' });
    const tras = await criarReserva(c.autor, c.viagem, {
      tipo: 'traslado',
      empresa: 'Táxi do Zé',
      telefone: ` ${TELEFONE}  `,
    });
    const nada = await criarReserva(c.autor, c.viagem, { tipo: 'trem' });
    for (const p of [c.criador, c.autor, c.outro, c.ex]) {
      const l = await lista(p, c.viagem);
      const por = (id: string) => l.find((r) => r.id === id)!;
      expect(por(voo), p.nome).toMatchObject({ empresa: 'LATAM', numero: 'ab 1234', telefone: null });
      expect(por(tras), p.nome).toMatchObject({ empresa: 'Táxi do Zé', numero: null, telefone: TELEFONE });
      expect(por(nada), p.nome).toMatchObject({ empresa: null, numero: null, telefone: null });
      for (const id of [voo, tras, nada])
        expect(Object.keys(por(id)), p.nome).toEqual(expect.arrayContaining(['empresa', 'numero', 'telefone']));
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('C2, C3: gravar e devolver', () => {
  it('C2: trem Eurostar 9014 com estações e horários é gravado e devolvido como enviado', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, {
      tipo: 'trem',
      titulo: 'Eurostar para Paris',
      empresa: 'Eurostar',
      numero: '9014',
      origem: 'London St Pancras',
      destino: 'Paris Gare du Nord',
      inicio: { local: '2027-01-15T09:01', fuso: 'Europe/London' },
      fim: { local: '2027-01-15T12:20', fuso: 'Europe/Paris' },
    });
    expect(await item(c, id)).toMatchObject({
      tipo: 'trem',
      empresa: 'Eurostar',
      numero: '9014',
      telefone: null,
      origem: 'London St Pancras',
      destino: 'Paris Gare du Nord',
      inicio: { local: '2027-01-15T09:01', fuso: 'Europe/London', utc: Date.UTC(2027, 0, 15, 9, 1) },
      fim: { local: '2027-01-15T12:20', fuso: 'Europe/Paris', utc: Date.UTC(2027, 0, 15, 11, 20) },
    });
    expect(await noBanco(id)).toEqual({ tipo: 'trem', empresa: 'Eurostar', numero: '9014', telefone: null });
  });

  it('C3: traslado com o telefone "+44 20 7946 0958" grava o texto digitado', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, {
      tipo: 'traslado',
      empresa: 'Motorista Joe',
      telefone: TELEFONE,
    });
    expect(await transporte(c, id)).toEqual({ empresa: 'Motorista Joe', numero: null, telefone: TELEFONE });
    expect(linkDeTelefone((await item(c, id)).telefone as string)).toBe('tel:+442079460958');
  });

  it('Opcionais: cada tipo de transporte é salvo sem nenhum dos campos novos; PATCH com null apaga', async () => {
    const c = await cenario();
    for (const tipo of Object.keys(CAMPOS)) {
      const id = await criarReserva(c.autor, c.viagem, { tipo });
      expect(await transporte(c, id), tipo).toEqual({ empresa: null, numero: null, telefone: null });
    }
    const id = await criarReserva(c.autor, c.viagem, { tipo: 'traslado', empresa: 'Joe', telefone: '123456' });
    exigir(await editar(c, id, { telefone: null }), 200);
    expect(await transporte(c, id)).toEqual({ empresa: 'Joe', numero: null, telefone: null });
    exigir(await editar(c, id, { empresa: null }), 200);
    expect(await noBanco(id)).toMatchObject({ empresa: null, telefone: null });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('C4: telefone inválido', () => {
  const RUINS = ['abc123456', '+44 20 7946 O958', '12345', '+1 (2) 3-4', '1234567890123456', '44/20/7946/0958'];

  it('C4: POST com telefone com letra, com menos de 6 dígitos ou outro inválido → 400 telefone_invalido, nada gravado', async () => {
    const c = await cenario();
    for (const telefone of RUINS)
      exigir(
        await nadaMuda(() => criar(c, { tipo: 'traslado', empresa: 'Joe', telefone }), telefone),
        400,
        'telefone_invalido',
        telefone,
      );
  });

  it('C4: PATCH com telefone inválido → 400 telefone_invalido, o telefone e o resto ficam como estavam', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, { tipo: 'traslado', empresa: 'Joe', telefone: TELEFONE });
    for (const telefone of RUINS)
      exigir(
        await nadaMuda(() => editar(c, id, { titulo: 'Mudou', telefone }), telefone),
        400,
        'telefone_invalido',
        `PATCH ${telefone}`,
      );
    expect(await item(c, id)).toMatchObject({ titulo: 'Voo de ida', telefone: TELEFONE });
  });

  it('C4: 6 e 15 dígitos são aceitos (limites)', async () => {
    const c = await cenario();
    for (const telefone of ['123456', '+123456789012345', '(11) 98765-4321', '11.98765.4321']) {
      const id = await criarReserva(c.autor, c.viagem, { tipo: 'traslado', telefone });
      expect((await item(c, id)).telefone, telefone).toBe(telefone);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('C5: campo que o tipo não usa', () => {
  it('C5: trocar um traslado para hospedagem apaga empresa e telefone ao salvar', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, { tipo: 'traslado', empresa: 'Joe', telefone: TELEFONE });
    exigir(await editar(c, id, { tipo: 'hospedagem', mapsLink: LINK }), 200);
    expect(await noBanco(id)).toEqual({ tipo: 'hospedagem', empresa: null, numero: null, telefone: null });
    expect(await transporte(c, id)).toEqual({ empresa: null, numero: null, telefone: null });
  });

  it('C5: trocar o tipo apaga só o que o tipo novo não usa (trem → traslado: fica a empresa, sai o número; → voo: fica o número)', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, { tipo: 'trem', empresa: 'Eurostar', numero: '9014' });
    exigir(await editar(c, id, { tipo: 'onibus' }), 200);
    expect(await transporte(c, id)).toEqual({ empresa: 'Eurostar', numero: '9014', telefone: null });
    exigir(await editar(c, id, { tipo: 'voo' }), 200);
    expect(await transporte(c, id)).toEqual({ empresa: 'Eurostar', numero: '9014', telefone: null });
    exigir(await editar(c, id, { tipo: 'traslado' }), 200);
    expect(await transporte(c, id)).toEqual({ empresa: 'Eurostar', numero: null, telefone: null });
    // Volta para trem: o número apagado não reaparece.
    exigir(await editar(c, id, { tipo: 'trem' }), 200);
    expect(await transporte(c, id)).toEqual({ empresa: 'Eurostar', numero: null, telefone: null });
  });

  it('C5: telefone num voo → 400 campo_nao_usado, nada gravado (POST e PATCH); o mesmo com cada campo fora do tipo', async () => {
    const c = await cenario();
    exigir(await nadaMuda(() => criar(c, { tipo: 'voo', telefone: TELEFONE })), 400, 'campo_nao_usado', 'voo POST');
    const voo = await criarReserva(c.autor, c.viagem, { empresa: 'LATAM', numero: 'AB 1234' });
    exigir(
      await nadaMuda(() => editar(c, voo, { titulo: 'Mudou', telefone: TELEFONE })),
      400,
      'campo_nao_usado',
      'voo PATCH',
    );
    for (const tipo of TIPOS)
      for (const campo of ['empresa', 'numero', 'telefone']) {
        if (CAMPOS[tipo]?.includes(campo)) continue;
        const valor = campo === 'telefone' ? TELEFONE : 'X 1';
        const rotulo = `${tipo}.${campo}`;
        exigir(
          await nadaMuda(() => criar(c, doTipo(tipo, { [campo]: valor })), rotulo),
          400,
          'campo_nao_usado',
          rotulo,
        );
      }
    // Troca de tipo no mesmo PATCH, levando um campo que o tipo novo não usa.
    exigir(
      await nadaMuda(() => editar(c, voo, { tipo: 'hospedagem', mapsLink: LINK, empresa: 'Hotel' })),
      400,
      'campo_nao_usado',
      'PATCH para hospedagem com empresa',
    );
    expect(await transporte(c, voo)).toEqual({ empresa: 'LATAM', numero: 'AB 1234', telefone: null });
  });

  it('Esclarecimento 3: campo vazio ou null num tipo que não o usa é aceito e conta como apagar', async () => {
    const c = await cenario();
    for (const valor of [null, '']) {
      const id = await criarReserva(c.autor, c.viagem, { telefone: valor, empresa: 'LATAM' });
      expect(await transporte(c, id), JSON.stringify(valor)).toEqual({
        empresa: 'LATAM',
        numero: null,
        telefone: null,
      });
      exigir(await editar(c, id, { telefone: valor }), 200, undefined, `PATCH ${JSON.stringify(valor)}`);
      const h = await criarReserva(c.autor, c.viagem, doTipo('hospedagem', { empresa: valor, numero: valor }));
      expect(await transporte(c, h)).toEqual({ empresa: null, numero: null, telefone: null });
    }
  });

  it('Esclarecimento 3: ordem das recusas: corpo_invalido, campo_nao_usado, texto_longo, telefone_invalido', async () => {
    const c = await cenario();
    const casos: [string, Record<string, unknown>, string][] = [
      ['campo desconhecido junto de campo não usado', { tipo: 'voo', telefone: TELEFONE, preco: 1 }, 'corpo_invalido'],
      ['campo não usado e longo', { tipo: 'voo', telefone: '1'.repeat(31) }, 'campo_nao_usado'],
      ['campo não usado e telefone inválido (POST)', { tipo: 'voo', telefone: 'abc' }, 'campo_nao_usado'],
      ['telefone longo e inválido', { tipo: 'traslado', telefone: 'a'.repeat(31) }, 'texto_longo'],
      [
        'empresa longa e telefone inválido',
        { tipo: 'traslado', empresa: 'a'.repeat(81), telefone: 'abc' },
        'texto_longo',
      ],
    ];
    for (const [rotulo, extra, erro] of casos) exigir(await nadaMuda(() => criar(c, extra), rotulo), 400, erro, rotulo);
    // Tipo que não é texto: 400 (código não fixado na spec).
    for (const valor of [12, true, ['a'], { a: 1 }])
      exigir(
        await nadaMuda(() => criar(c, { tipo: 'traslado', empresa: valor }), String(valor)),
        400,
        undefined,
        `empresa ${JSON.stringify(valor)}`,
      );
  });

  // Corpo inteiro: a ordem vale entre campos diferentes, qualquer que seja a ordem das chaves. Um caso por teste.
  it.each<[string, string, Record<string, unknown>]>([
    [
      'empresa longa e telefone não usado (voo)',
      'campo_nao_usado',
      { tipo: 'voo', empresa: 'a'.repeat(81), telefone: 'x' },
    ],
    [
      'telefone não usado antes da empresa longa (voo)',
      'campo_nao_usado',
      { tipo: 'voo', telefone: 'x', empresa: 'a'.repeat(81) },
    ],
    ['empresa longa e número não texto (voo)', 'corpo_invalido', { tipo: 'voo', empresa: 'a'.repeat(81), numero: 5 }],
    ['número não texto e telefone não usado (voo)', 'corpo_invalido', { tipo: 'voo', telefone: TELEFONE, numero: 5 }],
    [
      'telefone inválido antes da empresa longa (traslado)',
      'texto_longo',
      { tipo: 'traslado', telefone: 'abc', empresa: 'a'.repeat(81) },
    ],
    [
      'telefone inválido e número não usado (traslado)',
      'campo_nao_usado',
      { tipo: 'traslado', telefone: 'abc', numero: '1' },
    ],
    [
      'número longo e telefone não usado (trem)',
      'campo_nao_usado',
      { tipo: 'trem', numero: '1'.repeat(21), telefone: TELEFONE },
    ],
    // Os campos da F03 e da F08, inclusive o link_obrigatorio, vêm antes dos de transporte.
    ['hospedagem sem link e telefone não usado', 'link_obrigatorio', { tipo: 'hospedagem', telefone: TELEFONE }],
  ])('Esclarecimento 3: corpo com mais de um problema no POST: %s → %s', async (rotulo, erro, extra) => {
    const c = await cenario();
    exigir(await nadaMuda(() => criar(c, extra), rotulo), 400, erro, rotulo);
  });

  it('Esclarecimento 3: PATCH sem tipo num voo gravado: telefone malformado → telefone_invalido; bem formado → campo_nao_usado; nada gravado', async () => {
    const c = await cenario();
    const voo = await criarReserva(c.autor, c.viagem, { empresa: 'LATAM' });
    exigir(await nadaMuda(() => editar(c, voo, { telefone: 'abc' })), 400, 'telefone_invalido', 'malformado');
    exigir(await nadaMuda(() => editar(c, voo, { telefone: TELEFONE })), 400, 'campo_nao_usado', 'bem formado');
    exigir(
      await nadaMuda(() => editar(c, voo, { telefone: TELEFONE, empresa: 'a'.repeat(81) })),
      400,
      'texto_longo',
      'bem formado e empresa longa',
    );
    expect(await noBanco(voo)).toEqual({ tipo: 'voo', empresa: 'LATAM', numero: null, telefone: null });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('C6: reserva antiga', () => {
  it('C6: reserva gravada antes da F17 (colunas nulas) abre, edita e salva sem pedir nenhum campo novo', async () => {
    const c = await cenario();
    const ids: Record<string, string> = {};
    for (const tipo of ['voo', 'trem', 'onibus', 'traslado', 'outro']) {
      const id = crypto.randomUUID();
      const agora = Date.now();
      // Linha como a F03 gravava: sem tocar nas colunas novas.
      await env.DB.prepare(
        `INSERT INTO reserva (id, viagem_id, criado_por, tipo, titulo, inicio_local, inicio_fuso, inicio_utc, origem, criado_em, atualizado_em)
         VALUES (?, ?, ?, ?, ?, '2027-01-12T10:00', 'Europe/London', ?, 'Ponto A', ?, ?)`,
      )
        .bind(id, c.viagem, c.autor.id, tipo, `Antiga ${tipo}`, Date.UTC(2027, 0, 12, 10), agora, agora)
        .run();
      ids[tipo] = id;
    }
    for (const [tipo, id] of Object.entries(ids)) {
      expect(await item(c, id), tipo).toMatchObject({
        tipo,
        titulo: `Antiga ${tipo}`,
        empresa: null,
        numero: null,
        telefone: null,
      });
      exigir(await editar(c, id, { titulo: `Editada ${tipo}` }), 200, undefined, tipo);
      expect(await item(c, id), tipo).toMatchObject({ titulo: `Editada ${tipo}`, origem: 'Ponto A', empresa: null });
    }
    // Trocar o tipo de uma antiga, sem mandar nenhum campo novo, também salva.
    exigir(await editar(c, ids.voo!, { tipo: 'traslado' }), 200);
    exigir(await editar(c, ids.trem!, { tipo: 'voo', titulo: 'Voo' }), 200);
    expect(await noBanco(ids.trem!)).toEqual({ tipo: 'voo', empresa: null, numero: null, telefone: null });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('C7: limites de tamanho', () => {
  const a = (n: number) => 'a'.repeat(n);
  /** Telefone válido com `n` caracteres e 15 dígitos (n ≥ 29). */
  const tel = (n: number) => `+${'1-2-3-4-5-6-7-8-9-0-1-2-3-4-5'}`.padEnd(n, '-').slice(0, n);

  it('C7: empresa com 80 caracteres cabe; com 81, texto_longo (POST e PATCH), nada gravado', async () => {
    const c = await cenario();
    for (const tipo of Object.keys(CAMPOS)) {
      const id = await criarReserva(c.autor, c.viagem, { tipo, empresa: a(80) });
      expect((await item(c, id)).empresa, tipo).toBe(a(80));
      exigir(await nadaMuda(() => criar(c, { tipo, empresa: a(81) }), tipo), 400, 'texto_longo', tipo);
      exigir(await nadaMuda(() => editar(c, id, { empresa: a(81) }), tipo), 400, 'texto_longo', `PATCH ${tipo}`);
    }
  });

  it('Interface: número com 20 cabe e com 21 é texto_longo; telefone com 30 cabe e com 31 é texto_longo', async () => {
    const c = await cenario();
    expect(tel(30)).toHaveLength(30);
    expect(tel(31)).toHaveLength(31);
    expect(linkDeTelefone(tel(31)), 'controle: o de 31 é um telefone válido').not.toBeNull();
    const n = await criarReserva(c.autor, c.viagem, { numero: '1'.repeat(20) });
    expect((await item(c, n)).numero).toBe('1'.repeat(20));
    exigir(await nadaMuda(() => criar(c, { numero: '1'.repeat(21) })), 400, 'texto_longo', 'número 21');
    const t = await criarReserva(c.autor, c.viagem, { tipo: 'traslado', telefone: tel(30) });
    expect((await item(c, t)).telefone).toBe(tel(30));
    exigir(await nadaMuda(() => criar(c, { tipo: 'traslado', telefone: tel(31) })), 400, 'texto_longo', 'telefone 31');
    exigir(await nadaMuda(() => editar(c, t, { telefone: tel(31) })), 400, 'texto_longo', 'PATCH telefone 31');
  });
});
