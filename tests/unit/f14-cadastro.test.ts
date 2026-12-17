import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import { cookiesDeSessao, type Resposta } from './aparelho';
import {
  ativosNoBanco,
  comGatilho,
  conta,
  encher,
  entrarPor,
  exigir,
  foto,
  instante,
  linhaConvite,
  membrosNoBanco,
  Pessoa,
  RECUSAR,
  semMudar,
} from './f14-apoio';
import { contarUsuarios, criarConvite } from './helpers';

// F14: cadastro por convite de viagem (C5, C13, C24) e convite do terminal (C18), com passkeys de verdade.

vi.setConfig({ testTimeout: 30_000 });

const INVALIDO = { code: 'CONVITE_INVALIDO' };
function recusado(r: Resposta) {
  expect(r.status, r.texto).toBe(403);
  expect(r.json).toMatchObject(INVALIDO);
  expect(cookiesDeSessao(r)).toEqual([]);
}

async function viagemComConvite() {
  const criador = await conta('Criador');
  const viagem = await criador.criarViagem('Praia');
  return { criador, viagem, convite: await criador.convidar(viagem) };
}
async function cadastrar(nome: string, token: string): Promise<{ p: Pessoa; r: Resposta }> {
  const p = new Pessoa();
  const o = await p.opcoesPorConvite(nome, token);
  if (o.status !== 200) throw new Error(`opções: ${o.status} ${o.texto}`);
  const r = await p.verificar();
  p.id = (await p.eu()).id ?? '';
  return { p, r };
}
/** Conta criada, com o convite reservado, cuja entrada na viagem falhou. */
async function entradaFalhou() {
  const v = await viagemComConvite();
  const { p, r } = await comGatilho(`BEFORE INSERT ON membro ${RECUSAR}`, () => cadastrar('Ana', v.convite.token));
  return { ...v, ana: p, r };
}

describe('C5: pessoa sem conta', () => {
  it('C5: cria a conta pelo link e já está na viagem; o convite é gasto e não serve a mais ninguém', async () => {
    const { criador, viagem, convite } = await viagemComConvite();
    const { p: ana, r } = await cadastrar('Ana', convite.token);
    expect(r.status, r.texto).toBe(200);
    expect(await ana.listar()).toEqual([expect.objectContaining({ id: viagem, papel: 'membro', membros: 2 })]);
    expect((await criador.abrir(viagem)).json!.membros).toContainEqual({ id: ana.id, nome: 'Ana', papel: 'membro' });
    expect(await linhaConvite(convite.id)).toMatchObject({ usado_por: ana.id, usado_em: expect.any(Number) });
    expect(await criador.pendentes(viagem)).toEqual([]);

    recusado(await semMudar(() => new Pessoa().opcoesPorConvite('Bruno', convite.token)));
    // Repetir depois da resposta perdida é seguro.
    const de_novo = await semMudar(() => ana.aceitar(convite.token));
    expect([de_novo.status, de_novo.json]).toEqual([200, { viagemId: viagem }]);
  });

  it('C5/C15: o token não aparece em nenhuma tabela, nem durante o cadastro', async () => {
    const { convite } = await viagemComConvite();
    const ana = new Pessoa();
    await ana.opcoesPorConvite('Ana', convite.token);
    const { results } = await env.DB.prepare('SELECT * FROM verification').all();
    expect(results.length, 'controle: o desafio está gravado').toBeGreaterThan(0);
    expect(JSON.stringify([results, await foto()])).not.toContain(convite.token);
  });
});

describe('C13: falhas no meio do cadastro', () => {
  for (const tabela of ['passkey', 'session'])
    it(`C13: falha ao gravar em ${tabela} → sem usuário, sem participação, convite livre; o mesmo link funciona depois`, async () => {
      const { criador, viagem, convite } = await viagemComConvite();
      const ana = new Pessoa();
      expect((await ana.opcoesPorConvite('Ana', convite.token)).status).toBe(200);
      const r = await semMudar(() => comGatilho(`BEFORE INSERT ON "${tabela}" ${RECUSAR}`, () => ana.verificar()));
      expect(r.status, r.texto).toBeGreaterThanOrEqual(400);
      expect(cookiesDeSessao(r)).toEqual([]);
      expect(await linhaConvite(convite.id)).toMatchObject({ usado_em: null, usado_por: null });
      expect(await criador.pendentes(viagem)).toEqual([convite.id]);
      const { p, r: segunda } = await cadastrar('Ana', convite.token);
      expect(segunda.status).toBe(200);
      expect(await ativosNoBanco(viagem)).toEqual([criador.id, p.id].sort());
    });

  it('C13: falha só na entrada → conta válida, fora da viagem; reabrir o link conclui; ninguém mais usa o link', async () => {
    const { criador, viagem, convite, ana, r } = await entradaFalhou();
    expect(r.status, r.texto).toBe(200);
    expect(cookiesDeSessao(r)).not.toEqual([]);
    expect(r.texto).not.toContain('falha simulada');
    expect(ana.id).not.toBe('');
    expect((await new Pessoa().entrar(ana.passkeys[0])).status).toBe(200);
    expect(await ana.listar()).toEqual([]);
    expect(await membrosNoBanco(viagem)).toHaveLength(1);
    expect(await linhaConvite(convite.id)).toMatchObject({ usado_por: ana.id });
    // Reservado ainda é pendente: aparece na lista.
    expect(await criador.pendentes(viagem)).toEqual([convite.id]);

    const bruno = await conta('Bruno');
    exigir(await semMudar(() => bruno.aceitar(convite.token)), 404, 'convite_invalido');
    exigir(await bruno.olharConvite(convite.token), 404, 'convite_invalido');
    recusado(await semMudar(() => new Pessoa().opcoesPorConvite('Carla', convite.token)));

    expect((await ana.olharConvite(convite.token)).json).toEqual({
      deViagem: true,
      viagem: 'Praia',
      convidadoPor: 'Criador',
      jaParticipa: false,
    });
    const a = await ana.aceitar(convite.token);
    expect([a.status, a.json]).toEqual([200, { viagemId: viagem }]);
    expect(await ativosNoBanco(viagem)).toEqual([criador.id, ana.id].sort());
    expect(await criador.pendentes(viagem)).toEqual([]);
  });

  it('C13: o convite reservado pode ser cancelado, e aí não conclui mais', async () => {
    const { criador, viagem, convite, ana } = await entradaFalhou();
    expect((await criador.cancelar(viagem, convite.id)).status).toBe(204);
    exigir(await semMudar(() => ana.aceitar(convite.token)), 404, 'convite_invalido');
    expect((await ana.eu()).id).toBe(ana.id);
  });

  it('C11/C13: reservado por quem entrou por outro convite não serve para voltar depois de sair', async () => {
    const { criador, viagem, convite, ana } = await entradaFalhou();
    await entrarPor(criador, viagem, ana);
    await instante();
    expect((await ana.sair(viagem)).status).toBe(204);
    exigir(await semMudar(() => ana.aceitar(convite.token)), 404, 'convite_invalido');
    exigir(await ana.abrir(viagem), 404, 'nao_encontrado');
  });

  it('Pendente: reservado por quem entrou por outro convite conta como gasto, e ninguém mais o usa', async () => {
    const { criador, viagem, convite, ana } = await entradaFalhou();
    await entrarPor(criador, viagem, ana);
    expect(await criador.pendentes(viagem)).toEqual([]);
    exigir(await semMudar(() => criador.cancelar(viagem, convite.id)), 404, 'nao_encontrado');
    const outra = await conta('Bia');
    exigir(await semMudar(() => outra.aceitar(convite.token)), 404, 'convite_invalido');
    const nova = await semMudar(() => new Pessoa().opcoesPorConvite('Caio', convite.token));
    expect([nova.status, nova.json!.code]).toEqual([403, 'CONVITE_INVALIDO']);
  });

  it('C12: o reservado conta nos 10, e o cadastro desfeito não fura o limite', async () => {
    const { criador, viagem, convite } = await entradaFalhou();
    for (let i = 1; i < 10; i++) await criador.convidar(viagem);
    exigir(await semMudar(() => criador.pedirConvite(viagem)), 409, 'limite_de_convites', 'com um reservado');
    await criador.cancelar(viagem, convite.id);
    const novo = await criador.convidar(viagem);

    const bia = new Pessoa();
    expect((await bia.opcoesPorConvite('Bia', novo.token)).status).toBe(200);
    await semMudar(() => comGatilho(`BEFORE INSERT ON passkey ${RECUSAR}`, () => bia.verificar()));
    exigir(await semMudar(() => criador.pedirConvite(viagem)), 409, 'limite_de_convites', 'depois de desfeito');
    expect(await criador.pendentes(viagem)).toHaveLength(10);
  });
});

describe('C24: cadastro recusado antes de criar a conta', () => {
  const perdas: [string, (c: { criador: Pessoa; autor: Pessoa; viagem: string }) => Promise<unknown>][] = [
    ['viagem cheia', ({ viagem }) => encher(viagem, 20)],
    ['autor removido', ({ criador, autor, viagem }) => criador.remover(viagem, autor.id)],
    ['autor saiu', ({ autor, viagem }) => autor.sair(viagem)],
    ['opção desligada', ({ criador, viagem }) => criador.editar(viagem, { membrosConvidam: false })],
    // Direto no banco: o convite continua lá, e só a conferência do direito o barra.
    [
      'opção desligada, com o convite ainda gravado',
      ({ viagem }) => env.DB.prepare('UPDATE viagem SET membros_convidam = 0 WHERE id = ?').bind(viagem).run(),
    ],
    [
      'autor fora da viagem, com o convite ainda gravado',
      ({ autor, viagem }) =>
        env.DB.prepare('UPDATE membro SET saiu_em = 1 WHERE viagem_id = ? AND user_id = ?')
          .bind(viagem, autor.id)
          .run(),
    ],
  ];
  for (const [rotulo, perder] of perdas)
    it(`C24: ${rotulo} → 403 nas opções, e também entre as opções e a verificação; sem conta e sem gastar`, async () => {
      const criador = await conta('Criador');
      const viagem = await criador.criarViagem();
      const autor = await entrarPor(criador, viagem, await conta('Autor'));
      const { token } = await autor.convidar(viagem);
      const noMeio = new Pessoa();
      expect((await noMeio.opcoesPorConvite('Ana', token)).status).toBe(200);
      await perder({ criador, autor, viagem });
      recusado(await semMudar(() => new Pessoa().opcoesPorConvite('Bia', token), 'opções'));
      recusado(await semMudar(() => noMeio.verificar(), 'verificação'));
      expect((await noMeio.eu()).status).toBe(401);
    });

  it('C24: uma vaga e dois cadastros ao mesmo tempo → só um entra; o outro, com conta, recebe viagem_cheia', async () => {
    for (let rodada = 0; rodada < 4; rodada++) {
      const { criador, viagem, convite } = await viagemComConvite();
      const convites = [convite, await criador.convidar(viagem)];
      await encher(viagem, 19);
      const pessoas = [new Pessoa(), new Pessoa()];
      for (const [i, p] of pessoas.entries())
        expect((await p.opcoesPorConvite(`P${i}`, convites[i]!.token)).status).toBe(200);
      const antes = await contarUsuarios();
      const rs = await Promise.all(pessoas.map((p) => p.verificar()));
      const ativos = await ativosNoBanco(viagem);
      expect(ativos).toHaveLength(20);
      const comConta = rs.filter((r) => r.status === 200).length;
      expect(comConta).toBeGreaterThanOrEqual(1);
      expect(await contarUsuarios()).toBe(antes + comConta);
      for (const [i, p] of pessoas.entries()) {
        if (rs[i]!.status !== 200) {
          recusado(rs[i]!);
          continue;
        }
        const { id } = await p.eu();
        if (ativos.includes(id!)) continue;
        exigir(await semMudar(() => p.aceitar(convites[i]!.token)), 409, 'viagem_cheia');
      }
    }
  });
});

describe('C18: convite do terminal', () => {
  it('C18: cria conta sem viagem; em aceitar é 404; consultar não o trata como de viagem; nada é gasto', async () => {
    const token = await criarConvite();
    const ana = await conta('Ana');
    expect((await new Pessoa().olharConvite(token)).json).toEqual({ deViagem: false });
    exigir(await semMudar(() => ana.aceitar(token)), 404, 'convite_invalido');
    const c = await semMudar(() => ana.olharConvite(token));
    expect([c.status, c.json]).toEqual([200, { deViagem: false }]);
    const { p, r } = await cadastrar('Bruno', token);
    expect(r.status).toBe(200);
    expect(await p.listar()).toEqual([]);
  });
});
