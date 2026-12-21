import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import {
  cenario,
  criarReserva,
  estado,
  exigir,
  linkDoLugar,
  lista,
  nadaMuda,
  R,
  versaoGravada,
  type Cenario,
} from './f03-apoio';

// F17, PR 3 (P171), sem tela: edição sem sobrescrever a de outra pessoa (C17, C18, C19 e a seção API do PR 3).
// "Ana" é o autor da reserva e "Bia" é a criadora da viagem: as duas podem editar (F03). Telas: tests/e2e/f17-edicao.spec.ts.

vi.setConfig({ testTimeout: 60_000 });

const LINK_ANA = linkDoLugar('Hotel da Ana', 12.3456, -45.6789);
const LINK_BIA = linkDoLugar('Hotel da Bia', -23.5, -46.6);

const ana = (c: Cenario) => c.autor;
const bia = (c: Cenario) => c.criador;
const patch = (p: Cenario['autor'], c: Cenario, id: string, corpo: unknown) => p.pedir('PATCH', R(c.viagem, id), corpo);
/** A versão que a pessoa vê ao abrir a reserva (GET da lista). */
async function versaoLida(p: Cenario['autor'], c: Cenario, id: string): Promise<unknown> {
  return (await lista(p, c.viagem)).find((i) => i.id === id)!.versao;
}
const reservaNoBanco = (id: string) =>
  env.DB.prepare('SELECT * FROM reserva WHERE id = ?').bind(id).first<Record<string, unknown>>();
const pessoasNoBanco = async (id: string) =>
  (
    await env.DB.prepare('SELECT user_id FROM reserva_pessoa WHERE reserva_id = ? ORDER BY user_id')
      .bind(id)
      .all<{ user_id: string }>()
  ).results.map((r) => r.user_id);

// ---------------------------------------------------------------------------------------------------------------------
describe('Interface (PR 3): versao no GET e no PATCH', () => {
  it('Interface: o GET devolve versao, igual ao atualizado_em gravado, a todos os membros', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem);
    const gravada = (await reservaNoBanco(id))!.atualizado_em;
    expect(typeof gravada).toBe('number');
    for (const p of [c.criador, c.autor, c.outro]) expect(await versaoLida(p, c, id), p.nome).toBe(gravada);
  });

  it('Interface: PATCH sem versao → 400 corpo_invalido, nada gravado (mesmo com o resto válido)', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem);
    exigir(await nadaMuda(() => patch(c.autor, c, id, { titulo: 'Sem versão' })), 400, 'corpo_invalido');
    exigir(await nadaMuda(() => patch(c.autor, c, id, {})), 400, 'corpo_invalido', 'corpo vazio');
  });

  it('Interface (dúvida da spec, versao com tipo errado): null, texto e objeto não gravam nada e não respondem 200', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem);
    const v = await versaoGravada(id);
    for (const versao of [null, String(v), { v }, v + 0.5]) {
      const r = await nadaMuda(() => patch(c.autor, c, id, { titulo: 'Tipo errado', versao }), JSON.stringify(versao));
      expect([400, 409], JSON.stringify(versao)).toContain(r.status);
    }
  });

  it('Interface: cada PATCH aceito troca a versao por uma maior; o GET devolve a nova; a versão antiga deixa de servir', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem);
    const v1 = (await versaoLida(c.autor, c, id)) as number;
    exigir(await patch(c.autor, c, id, { titulo: 'Primeira', versao: v1 }), 200);
    const v2 = (await versaoLida(c.autor, c, id)) as number;
    expect(v2).toBeGreaterThan(v1);
    exigir(await patch(c.autor, c, id, { titulo: 'Segunda', versao: v2 }), 200);
    const v3 = (await versaoLida(c.autor, c, id)) as number;
    expect(v3).toBeGreaterThan(v2);
    exigir(await nadaMuda(() => patch(c.autor, c, id, { titulo: 'Velha', versao: v1 })), 409, 'reserva_mudou');
    expect((await lista(c.autor, c.viagem))[0]!.titulo).toBe('Segunda');
  });

  it('Interface: atualizado_em é sempre maior que o anterior, mesmo quando o gravado está no mesmo milissegundo ou à frente do relógio', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem);
    // Versão gravada 10 min à frente do relógio: um "agora" puro daria um número menor (ou igual, no mesmo ms).
    const futuro = Date.now() + 10 * 60_000;
    await env.DB.prepare('UPDATE reserva SET atualizado_em = ? WHERE id = ?').bind(futuro, id).run();
    exigir(await patch(c.autor, c, id, { titulo: 'Depois do futuro', versao: futuro }), 200);
    const nova = (await versaoLida(c.autor, c, id)) as number;
    expect(nova).toBeGreaterThan(futuro);
    // Várias edições seguidas, sem pausa (podem cair no mesmo milissegundo): todas aceitas, versões crescentes.
    let v = nova;
    for (let i = 0; i < 5; i++) {
      exigir(await patch(c.autor, c, id, { titulo: `Seguida ${i}`, versao: v }), 200, undefined, `edição ${i}`);
      const prox = await versaoGravada(id);
      expect(prox, `edição ${i}`).toBeGreaterThan(v);
      v = prox;
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('C17: duas pessoas editam a mesma reserva', () => {
  it('C17: Ana e Bia abrem a mesma reserva; Ana salva; Bia salva → 409 reserva_mudou, nada da Bia gravado (nem pessoas); o GET mostra os dados da Ana', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, {
      titulo: 'Voo original',
      localizador: 'ORIG01',
      detalhes: 'nada',
      pessoas: [c.autor.id],
    });
    const vAna = await versaoLida(ana(c), c, id);
    const vBia = await versaoLida(bia(c), c, id);
    expect(vBia).toBe(vAna);

    exigir(await patch(ana(c), c, id, { titulo: 'Voo da Ana', localizador: 'ANA001', versao: vAna }), 200);
    const depoisDaAna = await estado();

    const r = await patch(bia(c), c, id, {
      titulo: 'Voo da Bia',
      detalhes: 'Assento da Bia',
      pessoas: [c.criador.id, c.outro.id],
      fim: { local: '2027-01-12T20:00', fuso: 'Europe/Lisbon' },
      versao: vBia,
    });
    exigir(r, 409, 'reserva_mudou');
    expect(await estado(), 'nada da Bia gravado').toEqual(depoisDaAna);
    expect(await pessoasNoBanco(id)).toEqual([c.autor.id]);

    const item = (await lista(bia(c), c.viagem)).find((i) => i.id === id)!;
    expect(item).toMatchObject({ titulo: 'Voo da Ana', localizador: 'ANA001', detalhes: 'nada', fim: null });
    expect(item.pessoas.map((p) => p.id)).toEqual([c.autor.id]);

    // Com a versão nova, a Bia salva.
    exigir(await patch(bia(c), c, id, { titulo: 'Voo da Bia', versao: item.versao }), 200);
    expect((await lista(ana(c), c.viagem)).find((i) => i.id === id)).toMatchObject({
      titulo: 'Voo da Bia',
      localizador: 'ANA001',
    });
  });

  it('C17: as duas ao mesmo tempo, com a mesma versão → uma grava inteira, a outra recebe 409 e nada dela fica', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, { pessoas: [c.autor.id] });
    const v = await versaoLida(ana(c), c, id);
    const [a, b] = await Promise.all([
      patch(ana(c), c, id, { titulo: 'Ana', localizador: 'AAA', pessoas: [], versao: v }),
      patch(bia(c), c, id, { titulo: 'Bia', detalhes: 'BBB', pessoas: [c.outro.id], versao: v }),
    ]);
    expect([a!.status, b!.status].sort()).toEqual([200, 409]);
    expect((a!.status === 409 ? a! : b!).json).toEqual({ erro: 'reserva_mudou' });
    const item = (await lista(c.outro, c.viagem)).find((i) => i.id === id)!;
    if (a!.status === 200) {
      expect(item).toMatchObject({ titulo: 'Ana', localizador: 'AAA', detalhes: null });
      expect(item.pessoas).toEqual([]);
    } else {
      expect(item).toMatchObject({ titulo: 'Bia', localizador: null, detalhes: 'BBB' });
      expect(item.pessoas.map((p) => p.id)).toEqual([c.outro.id]);
    }
  });

  it('C17/F03 C3: estranho e ex-membro com versão antiga recebem o mesmo 404 de antes (o 409 não revela a reserva)', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem);
    const v = await versaoLida(ana(c), c, id);
    exigir(await patch(ana(c), c, id, { titulo: 'Nova', versao: v }), 200);
    await c.ex.sair(c.viagem);
    for (const p of [c.estranho, c.ex]) {
      const velha = await nadaMuda(() => patch(p, c, id, { titulo: 'X', versao: v }), p.nome);
      const inexistente = await nadaMuda(
        () => patch(p, c, crypto.randomUUID(), { titulo: 'X', versao: v }),
        `${p.nome} inexistente`,
      );
      expect(velha.status, p.nome).toBe(404);
      expect(velha.texto, p.nome).toBe(inexistente.texto);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('C18: os dois casos do P171', () => {
  it('C18 (a): Bia troca só o tipo depois de a Ana mudar o link → 409; o link (e o pino) da Ana continuam', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, { tipo: 'hospedagem', mapsLink: LINK_BIA });
    const v = await versaoLida(bia(c), c, id);
    exigir(await patch(ana(c), c, id, { mapsLink: LINK_ANA, versao: v }), 200);
    const depoisDaAna = await estado();
    // Só o tipo, e também o tipo com o formulário inteiro (o link antigo que a tela da Bia ainda mostra).
    for (const corpo of [
      { tipo: 'restaurante', versao: v },
      { tipo: 'restaurante', mapsLink: LINK_BIA, titulo: 'Voo de ida', versao: v },
    ])
      exigir(await patch(bia(c), c, id, corpo), 409, 'reserva_mudou', JSON.stringify(Object.keys(corpo)));
    expect(await estado()).toEqual(depoisDaAna);
    expect((await lista(c.outro, c.viagem)).find((i) => i.id === id)).toMatchObject({
      tipo: 'hospedagem',
      mapsLink: LINK_ANA,
      ponto: { lat: 12.3456, lng: -45.6789 },
    });
  });

  it('C18 (b): Ana troca o tipo para voo; Bia muda o link → 409 reserva_mudou, e não link_nao_usado; nada da Bia gravado', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, { tipo: 'hospedagem', mapsLink: LINK_ANA });
    const v = await versaoLida(bia(c), c, id);
    exigir(await patch(ana(c), c, id, { tipo: 'voo', versao: v }), 200);
    const depoisDaAna = await estado();
    exigir(await patch(bia(c), c, id, { mapsLink: LINK_BIA, versao: v }), 409, 'reserva_mudou');
    expect(await estado()).toEqual(depoisDaAna);
    expect((await lista(c.outro, c.viagem)).find((i) => i.id === id)).toMatchObject({
      tipo: 'voo',
      mapsLink: null,
      ponto: null,
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('C19: resposta perdida', () => {
  it('C19 (API): o mesmo PATCH reenviado com a mesma versão → 409 reserva_mudou, e o que ficou gravado é o do primeiro envio', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, { pessoas: [c.autor.id] });
    const v = await versaoLida(ana(c), c, id);
    const corpo = { titulo: 'Salvo uma vez', localizador: 'UMA', pessoas: [c.outro.id], versao: v };
    exigir(await patch(ana(c), c, id, corpo), 200);
    const depois = await estado();
    exigir(await patch(ana(c), c, id, corpo), 409, 'reserva_mudou');
    expect(await estado()).toEqual(depois);
    const item = (await lista(ana(c), c.viagem)).find((i) => i.id === id)!;
    expect(item).toMatchObject({ titulo: 'Salvo uma vez', localizador: 'UMA' });
    expect(item.pessoas.map((p) => p.id)).toEqual([c.outro.id]);
    expect(item.versao).not.toBe(v);
  });
});
