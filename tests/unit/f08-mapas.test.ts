import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import {
  cenario,
  COM_LINK_OBRIGATORIO,
  criarReserva,
  DATA,
  exigir,
  linkDoLugar,
  lista,
  nadaMuda,
  R,
  reservaValida,
  tirar,
  V,
  type Cenario,
} from './f03-apoio';

// F08, PR 1, pela API: o link do Google Maps na reserva (gravação, erros, troca de tipo, permissões e reserva antiga).
// A leitura do link, caso a caso: tests/scripts/f08-rota-maps.test.ts. Lugares e coordenadas inventados.

vi.setConfig({ testTimeout: 60_000 });

const LINK = linkDoLugar('Museu do Farol', 12.3456, -45.6789);
const PINO = { lat: 12.3456, lng: -45.6789 };
const SEM_LINK = ['voo', 'trem', 'onibus', 'traslado'];
const criar = (c: Cenario, extra: Record<string, unknown>) =>
  c.autor.pedir('POST', `${V(c.viagem)}/reservas`, reservaValida(extra));
const editar = (c: Cenario, id: string, corpo: Record<string, unknown>) =>
  c.autor.pedir('PATCH', R(c.viagem, id), corpo);
const noBanco = (id: string) =>
  env.DB.prepare('SELECT maps_link, lat, lng FROM reserva WHERE id = ?').bind(id).first<Record<string, unknown>>();
const item = async (c: Cenario, id: string) => (await lista(c.outro, c.viagem)).find((r) => r.id === id)!;
const VAZIO = { maps_link: null, lat: null, lng: null };

it('Interface: reserva ganha maps_link (text), lat e lng (real), nulas', async () => {
  const { results } = await env.DB.prepare(
    `SELECT name, lower(type) AS tipo, "notnull" AS obrigatoria FROM pragma_table_info('reserva')
     WHERE name IN ('maps_link', 'lat', 'lng') ORDER BY name`,
  ).all();
  expect(results).toEqual([
    { name: 'lat', tipo: 'real', obrigatoria: 0 },
    { name: 'lng', tipo: 'real', obrigatoria: 0 },
    { name: 'maps_link', tipo: 'text', obrigatoria: 0 },
  ]);
});

describe('C1, C2: regra por tipo', () => {
  it('C1: hospedagem, restaurante, atração e evento sem link (ausente, vazio ou null) → link_obrigatorio, nada gravado', async () => {
    const c = await cenario();
    for (const tipo of COM_LINK_OBRIGATORIO)
      for (const extra of [{}, { mapsLink: '' }, { mapsLink: null }]) {
        const rotulo = `${tipo} ${JSON.stringify(extra)}`;
        exigir(await nadaMuda(() => criar(c, { tipo, ...extra }), rotulo), 400, 'link_obrigatorio', rotulo);
      }
  });

  it('C2: voo, trem, ônibus e traslado são salvos sem link; com link → link_nao_usado, nada gravado', async () => {
    const c = await cenario();
    for (const tipo of SEM_LINK) {
      exigir(await nadaMuda(() => criar(c, { tipo, mapsLink: LINK }), tipo), 400, 'link_nao_usado', tipo);
      const id = await criarReserva(c.autor, c.viagem, { tipo, mapsLink: null });
      expect(await item(c, id), tipo).toMatchObject({ mapsLink: null, ponto: null });
    }
  });

  it('Regra por tipo: "outro" é salvo sem link e com link', async () => {
    const c = await cenario();
    const sem = await criarReserva(c.autor, c.viagem, { tipo: 'outro' });
    expect(await item(c, sem)).toMatchObject({ mapsLink: null, ponto: null });
    const com = await criarReserva(c.autor, c.viagem, { tipo: 'outro', mapsLink: LINK });
    expect(await item(c, com)).toMatchObject({ mapsLink: LINK, ponto: PINO });
    exigir(await editar(c, com, { mapsLink: null }), 200);
    expect(await noBanco(com)).toEqual(VAZIO);
  });
});

describe('C3, C4: o que é gravado', () => {
  it('C3: o servidor grava o pino, e não o centro da tela; o GET devolve mapsLink e ponto; zero é um ponto', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, { tipo: 'hospedagem', mapsLink: LINK });
    expect(await noBanco(id)).toEqual({ maps_link: LINK, ...PINO });
    expect(await item(c, id)).toMatchObject({ mapsLink: LINK, ponto: PINO });
    const novo = linkDoLugar('Praça', -1.5, 2.25);
    exigir(await editar(c, id, { mapsLink: novo }), 200);
    expect(await item(c, id)).toMatchObject({ mapsLink: novo, ponto: { lat: -1.5, lng: 2.25 } });
    // Mudar outro campo mantém o link e o ponto.
    exigir(await editar(c, id, { titulo: 'Outro nome' }), 200);
    expect(await item(c, id)).toMatchObject({ titulo: 'Outro nome', mapsLink: novo, ponto: { lat: -1.5, lng: 2.25 } });
    const zero = await criarReserva(c.autor, c.viagem, { tipo: 'evento', mapsLink: linkDoLugar('Boia', 0, 0) });
    expect((await item(c, zero)).ponto).toEqual({ lat: 0, lng: 0 });
  });

  it('C3/Esclarecimento 5: lat, lng ou ponto enviados pelo navegador → corpo_invalido, nada gravado', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, { tipo: 'hospedagem', mapsLink: LINK });
    for (const extra of [{ lat: 1 }, { lng: 1 }, { ponto: { lat: 1, lng: 1 } }]) {
      const rotulo = JSON.stringify(extra);
      const corpo = { tipo: 'hospedagem', mapsLink: LINK, ...extra };
      exigir(await nadaMuda(() => criar(c, corpo), rotulo), 400, 'corpo_invalido', rotulo);
      exigir(await nadaMuda(() => editar(c, id, extra), rotulo), 400, 'corpo_invalido', `PATCH ${rotulo}`);
    }
  });

  it('C4: link curto, de rota, de lista e de outro site → o erro de cada um, ao criar e ao editar, nada gravado', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, { tipo: 'hospedagem', mapsLink: LINK });
    for (const [mapsLink, erro] of [
      ['https://maps.app.goo.gl/AbCdEf123', 'link_curto'],
      ['https://www.google.com/maps/dir/Praça/Museu/@12.3,-45.6,13z/data=!4m2!4m1!3e0', 'link_sem_lugar'],
      ['https://www.google.com/maps/@12.3,-45.6,12z/data=!4m3!11m2!2sAbCdEf!3e3', 'link_sem_lugar'],
      ['https://exemplo.test/maps/place/Museu/data=!3d12.3456!4d-45.6789', 'link_invalido'],
    ] as const) {
      const novo = () => criar(c, { tipo: 'atracao', mapsLink });
      exigir(await nadaMuda(novo, mapsLink), 400, erro, mapsLink);
      exigir(await nadaMuda(() => editar(c, id, { mapsLink }), mapsLink), 400, erro, `PATCH ${mapsLink}`);
    }
    const numero = () => criar(c, { tipo: 'atracao', mapsLink: 12 });
    exigir(await nadaMuda(numero, 'link que não é texto'), 400);
  });

  it('Borda: local com 120 caracteres, com acentos, é gravado inteiro ao lado do link', async () => {
    const c = await cenario();
    const origem = 'ã'.repeat(120);
    const id = await criarReserva(c.autor, c.viagem, { tipo: 'restaurante', mapsLink: LINK, origem });
    expect(await item(c, id)).toMatchObject({ origem, ponto: PINO });
  });
});

describe('C6, C7: editar', () => {
  it('C6: reserva antiga de tipo obrigatório, sem link: continua na lista; editar só o título exige o link; com ele, salva', async () => {
    const c = await cenario();
    const id = crypto.randomUUID();
    // Como as gravadas antes da F08: direto no banco, sem as colunas novas.
    await env.DB.prepare(
      `INSERT INTO reserva (id, viagem_id, criado_por, tipo, titulo, inicio_local, inicio_fuso, inicio_utc, origem, criado_em, atualizado_em)
       VALUES (?, ?, ?, 'hospedagem', 'Antiga', ?, ?, ?, 'Rua do Farol, 1', 1, 1)`,
    )
      .bind(id, c.viagem, c.autor.id, DATA.local, DATA.fuso, Date.UTC(2027, 0, 12, 10))
      .run();
    expect(await item(c, id)).toMatchObject({
      titulo: 'Antiga',
      origem: 'Rua do Farol, 1',
      mapsLink: null,
      ponto: null,
    });
    const so = () => editar(c, id, { titulo: 'Nova' });
    exigir(await nadaMuda(so, 'só o título'), 400, 'link_obrigatorio');
    exigir(await editar(c, id, { titulo: 'Nova', mapsLink: LINK }), 200);
    expect(await item(c, id)).toMatchObject({ titulo: 'Nova', mapsLink: LINK, ponto: PINO });
  });

  it('C6: tirar o link de um tipo obrigatório, ou trocar para um deles sem link → link_obrigatorio, nada gravado', async () => {
    const c = await cenario();
    const hotel = await criarReserva(c.autor, c.viagem, { tipo: 'hospedagem', mapsLink: LINK });
    for (const mapsLink of [null, ''])
      exigir(await nadaMuda(() => editar(c, hotel, { mapsLink })), 400, 'link_obrigatorio', `mapsLink ${mapsLink}`);
    const voo = await criarReserva(c.autor, c.viagem);
    exigir(await nadaMuda(() => editar(c, voo, { tipo: 'evento' })), 400, 'link_obrigatorio', 'voo → evento');
    exigir(await editar(c, voo, { tipo: 'evento', mapsLink: LINK }), 200);
    expect((await item(c, voo)).ponto).toEqual(PINO);
  });

  it('C1/C4/P166: na mesma edição, pessoas mudadas e link recusado → nada gravado, nem as pessoas', async () => {
    const c = await cenario();
    const hotel = await criarReserva(c.autor, c.viagem, { tipo: 'hospedagem', mapsLink: LINK, pessoas: [c.autor.id] });
    const voo = await criarReserva(c.autor, c.viagem, { pessoas: [c.autor.id] });
    const pessoas = [c.outro.id, c.criador.id];
    for (const [id, corpo, erro] of [
      [hotel, { mapsLink: 'https://maps.app.goo.gl/AbCdEf123' }, 'link_curto'],
      [hotel, { mapsLink: null }, 'link_obrigatorio'],
      [voo, { tipo: 'evento' }, 'link_obrigatorio'],
      [voo, { mapsLink: LINK }, 'link_nao_usado'],
    ] as const) {
      const rotulo = JSON.stringify(corpo);
      exigir(await nadaMuda(() => editar(c, id, { ...corpo, pessoas }), rotulo), 400, erro, rotulo);
    }
    // Controle: a mesma lista, sem link recusado, é gravada.
    exigir(await editar(c, hotel, { pessoas }), 200);
    expect((await item(c, hotel)).pessoas.map((p) => p.id).sort()).toEqual([...pessoas].sort());
  });

  it('C7: trocar para um tipo que não usa link apaga link e coordenadas; trocar entre os que usam mantém', async () => {
    const c = await cenario();
    for (const tipo of SEM_LINK) {
      const id = await criarReserva(c.autor, c.viagem, { tipo: 'hospedagem', mapsLink: LINK });
      exigir(await editar(c, id, { tipo: 'outro' }), 200);
      expect(await noBanco(id), 'hospedagem → outro').toEqual({ maps_link: LINK, ...PINO });
      exigir(await editar(c, id, { tipo }), 200, undefined, tipo);
      expect(await noBanco(id), tipo).toEqual(VAZIO);
      expect(await item(c, id), tipo).toMatchObject({ tipo, mapsLink: null, ponto: null });
    }
  });
});

it('Borda: permissões: outro membro não troca o link (403); o ex-membro não lê nem troca (404), nem na própria reserva', async () => {
  const c = await cenario();
  const doEx = await criarReserva(c.ex, c.viagem, { tipo: 'hospedagem', mapsLink: LINK });
  await tirar(c);
  const novo = { mapsLink: linkDoLugar('Praça', 1.5, 2.5) };
  exigir(await nadaMuda(() => c.outro.pedir('PATCH', R(c.viagem, doEx), novo)), 403, 'sem_permissao');
  exigir(await nadaMuda(() => c.ex.pedir('PATCH', R(c.viagem, doEx), novo)), 404);
  const leitura = await c.ex.pedir('GET', `${V(c.viagem)}/reservas`);
  exigir(leitura, 404);
  expect(leitura.texto).not.toContain('12.3456');
  exigir(await c.criador.pedir('PATCH', R(c.viagem, doEx), novo), 200);
  expect((await item(c, doEx)).ponto).toEqual({ lat: 1.5, lng: 2.5 });
});
