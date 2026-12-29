import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exigir, pessoa } from './f03-apoio';
import { entrarPor, type Pessoa } from './f14-apoio';
import {
  apagar,
  cambio,
  cena,
  coerente,
  corpoDe,
  dia,
  dupla,
  editar,
  type Gasto,
  gravarCotacao,
  historicoInteiro,
  lancar,
  ler,
  mudar,
  nadaMuda,
  sair,
  umGasto,
  versoes,
  versoesNoBanco,
  voltar,
} from './f05-apoio';
import { acertar, divida } from './f05-acertos-apoio';

// F05, PR 3, pela API: corrigir um gasto (G24, G25, G26, G28) e restaurar (G29): conversão, moeda do grupo, quem pode, ordem
// das recusas, repetição e limites. Histórico e quem foi tirado: f05-versoes.test.ts; corridas: f05-editar-corrida.test.ts.

vi.setConfig({ testTimeout: 60_000 });

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM cotacao').run();
});
afterEach(() => void vi.restoreAllMocks());

const UUID_FORA = '00000000-0000-4000-8000-000000000000';
/** €50,00 num grupo em libra. */
const EURO = { moeda: 'EUR', valor: 5000, total: 4186 };
const DIGITADO = { moeda: 'EUR', valor: 5000, total: 4300, informado: true };
const soma = (g: Gasto) => Object.values(g.partes).reduce((a, b) => a + b, 0);

/** Ana lança €50,00 com o Beto: £41,86 pela cotação de hoje, ou o total digitado. */
async function emEuro(extra: Record<string, unknown> = EURO) {
  const c = await dupla();
  await gravarCotacao(dia(), 837_180, 6_123_450, dia(-1));
  return { ...c, gasto: await lancar(c.ana, c.viagem, [c.ana, c.beto], extra) };
}

describe('G24: editar', () => {
  it('G24: quem lançou e quem pagou editam todos os campos; os envolvidos leem o novo; quem lançou e quando não mudam', async () => {
    const { viagem, ana, beto, caio, duda } = await cena();
    for (const quem of [ana, beto]) {
      const g = await lancar(ana, viagem, [ana, beto, caio], { pagador: beto.id });
      const r = await mudar(
        quem,
        viagem,
        g.id,
        corpoDe(g, {
          ...{ descricao: '  Almoço inventado ', dia: dia(-3), valor: 901, total: 901 },
          ...{ pagador: ana.id, pessoas: [ana.id, beto.id, duda.id] },
        }),
      );
      exigir(r, 200);
      expect(Object.keys(r.json!)).toEqual(['gasto']);
      const novo = r.json!.gasto as Gasto;
      const { partes, ...resto } = novo;
      expect(resto).toEqual({
        ...{ id: g.id, criadoPor: ana.id, criadoEm: g.criadoEm, pagador: ana.id, descricao: 'Almoço inventado' },
        ...{ dia: dia(-3), moeda: 'GBP', valor: 901, moedaTotal: 'GBP', total: 901, taxaDia: null, informado: false },
        ...{ rev: g.rev + 1, editado: true, excluido: null },
      });
      expect(Object.keys(partes).sort()).toEqual([ana.id, beto.id, duda.id].sort());
      expect(soma(novo)).toBe(901);
      for (const p of [ana, beto, duda]) expect(await umGasto(p, viagem, g.id)).toEqual(novo);
      expect(await historicoInteiro(g.id)).toEqual(['editou']);
    }
    await coerente(ana, viagem);
  });

  it('G24: o saldo segue a edição, e o acerto já marcado não muda (G21)', async () => {
    const { viagem, ana, beto } = await dupla();
    const g = await lancar(ana, viagem, [ana, beto], { valor: 1000 });
    const a = await acertar(beto, viagem, beto, ana, 500);
    const g2 = await editar(ana, viagem, g, { valor: 1200, total: 1200 });
    expect(await divida(viagem, beto, ana)).toBe(100);
    await editar(ana, viagem, g2, { pagador: beto.id });
    expect(await divida(viagem, beto, ana)).toBe(-1100);
    expect((await ler(ana, viagem)).acertos).toEqual([a]);
  });

  it('G24: outro envolvido recebe 403; ex-membro e estranho, 404; sem sessão, 401; conta trocada, 409; nada muda', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const g = await lancar(ana, viagem, [ana, beto, caio], { pagador: beto.id });
    const morto = await lancar(ana, viagem, [ana, beto, caio], { pagador: beto.id });
    exigir(await apagar(ana, viagem, morto.id, morto.rev), 204);
    const pedidos = (p: Pessoa) => [
      () => mudar(p, viagem, g.id, corpoDe(g, { descricao: 'Outra' })),
      () => voltar(p, viagem, morto.id, 2),
    ];
    for (const pedir of pedidos(caio)) exigir(await nadaMuda(pedir), 403);
    await sair(viagem, beto);
    // O Beto pagou, mas saiu da viagem.
    for (const p of [beto, await pessoa('Estranho')])
      for (const pedir of pedidos(p)) exigir(await nadaMuda(pedir), 404, 'nao_encontrado', p.nome);
    const sem = await pessoa('Sem');
    sem.cookies.clear();
    for (const pedir of pedidos(sem)) exigir(await nadaMuda(pedir), 401, 'sem_sessao');
    for (const [m, fim, c] of [
      ['PUT', '', corpoDe(g)],
      ['POST', '/restaurar', { rev: 1 }],
      ['GET', '/versoes', undefined],
    ] as const) {
      const r = await nadaMuda(() =>
        ana.pedir(m, `/api/viagens/${viagem}/gastos/${g.id}${fim}`, c, { 'X-Conta': beto.id }),
      );
      exigir(r, 409, 'conta_mudou', m);
    }
  });

  it('Esclarecido em 27/12: quem edita precisa continuar no gasto; pode trocar de papel', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const g = await lancar(ana, viagem, [ana, beto]);
    for (const extra of [
      { pagador: beto.id, pessoas: [beto.id] },
      { pagador: beto.id, pessoas: [beto.id, caio.id] },
    ])
      exigir(
        await nadaMuda(() => mudar(ana, viagem, g.id, corpoDe(g, extra))),
        400,
        'voce_nao_esta_no_gasto',
        JSON.stringify(extra),
      );
    const g2 = await editar(ana, viagem, g, { pessoas: [beto.id] });
    const g3 = await editar(ana, viagem, g2, { pagador: beto.id, pessoas: [ana.id] });
    expect(g3).toMatchObject({ pagador: beto.id, partes: { [ana.id]: 1000 }, criadoPor: ana.id });
  });

  it('Interface: "editado" só depois de um PUT; excluir e restaurar sobem a rev sem marcar', async () => {
    const { viagem, ana, beto } = await dupla();
    const g = await lancar(ana, viagem, [ana, beto]);
    expect(g.editado).toBe(false);
    exigir(await apagar(ana, viagem, g.id, g.rev), 204);
    expect(await umGasto(beto, viagem, g.id)).toMatchObject({ rev: g.rev + 1, editado: false });
    exigir(await voltar(ana, viagem, g.id, g.rev + 1), 200);
    const de = await umGasto(beto, viagem, g.id);
    expect(de).toMatchObject({ rev: g.rev + 2, editado: false });
    expect(await editar(ana, viagem, de, { descricao: 'Outra' })).toMatchObject({ rev: g.rev + 3, editado: true });
    exigir(await apagar(ana, viagem, g.id, g.rev + 3), 204);
    expect(await umGasto(beto, viagem, g.id)).toMatchObject({ rev: g.rev + 4, editado: true });
    expect(await historicoInteiro(g.id)).toEqual(['excluiu', 'restaurou', 'editou', 'excluiu']);
  });
});

describe('G24: a conversão ao editar', () => {
  it('G24: mudar descrição, pagador ou pessoas mantém a conversão, mesmo com a cotação trocada ou apagada; o total tem de ser o gravado', async () => {
    const { viagem, ana, beto, gasto } = await emEuro();
    const pedidos = cambio();
    let g = gasto;
    await env.DB.prepare('DELETE FROM cotacao').run();
    for (const extra of [{ descricao: 'Outra coisa' }, { pagador: beto.id }, { pessoas: [beto.id] }]) {
      g = await editar(ana, viagem, g, { ...extra, ...('pessoas' in extra ? { pagador: ana.id } : {}) });
      expect(g).toMatchObject({ total: 4186, taxaDia: dia(-1), informado: false, moeda: 'EUR', valor: 5000 });
      expect(soma(g)).toBe(4186);
    }
    await gravarCotacao(dia(), 900_000);
    const r = await nadaMuda(() => mudar(ana, viagem, g.id, corpoDe(g, { descricao: 'Mais uma', total: 4500 })));
    expect([r.status, r.json]).toEqual([409, { erro: 'total_mudou', total: 4186, taxaDia: dia(-1) }]);
    expect(await editar(ana, viagem, g, { descricao: 'Mais uma' })).toMatchObject({ total: 4186, taxaDia: dia(-1) });
    expect(pedidos).toEqual([]);
  });

  it('G24: mudar valor, moeda ou dia refaz a conta pela cotação gravada do dia; total errado, total_mudou com o certo', async () => {
    const { viagem, ana, gasto } = await emEuro();
    await gravarCotacao(dia(-2), 850_000, 6_123_450, dia(-3));
    const pedidos = cambio();
    let g = gasto;
    for (const [extra, total, taxaDia] of [
      [{ valor: 10_000 }, 8372, dia(-1)],
      [{ dia: dia(-2) }, 8500, dia(-3)],
      [{ moeda: 'BRL' }, 1388, dia(-3)],
      // Na moeda do grupo não há conversão.
      [{ moeda: 'GBP' }, 10_000, null],
    ] as const) {
      const c = corpoDe(g, { ...extra, total: total + 1 });
      const r = await nadaMuda(() => mudar(ana, viagem, g.id, c), JSON.stringify(extra));
      expect([r.status, r.json]).toEqual([409, { erro: 'total_mudou', total, taxaDia }]);
      g = await editar(ana, viagem, g, { ...extra, total });
      expect(g).toMatchObject({ total, taxaDia, informado: false, moedaTotal: 'GBP' });
      expect(soma(g)).toBe(total);
    }
    expect(pedidos, 'o PUT nunca chama o serviço').toEqual([]);
  });

  it('G24 e G5: mudar para um dia sem cotação: sem_cotacao, nada muda; com o valor digitado, entra', async () => {
    const { viagem, ana, gasto } = await emEuro();
    const c = corpoDe(gasto, { dia: dia(-5) });
    exigir(await nadaMuda(() => mudar(ana, viagem, gasto.id, c)), 409, 'sem_cotacao');
    expect(await editar(ana, viagem, gasto, { dia: dia(-5), total: 4100, informado: true })).toMatchObject({
      ...{ dia: dia(-5), total: 4100, informado: true, taxaDia: null },
    });
  });

  it('G24, Esclarecido em 27/12: com o total digitado, vale o do pedido: igual, corrigido ou com o valor mudado', async () => {
    const { viagem, ana, gasto } = await emEuro(DIGITADO);
    let g = gasto;
    for (const extra of [
      { descricao: 'Outra' },
      { total: 4310 },
      { valor: 6000, total: 5000 },
      { dia: dia(-7) },
      { moeda: 'BRL', total: 900 },
    ]) {
      const total = extra.total ?? g.total;
      g = await editar(ana, viagem, g, extra);
      expect(g, JSON.stringify(extra)).toMatchObject({ ...extra, total, informado: true, taxaDia: null });
      expect(soma(g)).toBe(total);
    }
  });

  it('G24, Esclarecido em 27/12: trocar a cotação por um valor digitado, e o digitado pela cotação', async () => {
    const { viagem, ana, gasto } = await emEuro();
    // Só o total muda: valor, moeda e dia são os gravados.
    const digitado = await editar(ana, viagem, gasto, { total: 4300, informado: true });
    expect(digitado).toMatchObject({ total: 4300, informado: true, taxaDia: null });
    // De volta à cotação: a conta é a do POST, e não o total digitado.
    const r = await nadaMuda(() => mudar(ana, viagem, gasto.id, corpoDe(digitado, { informado: false })));
    expect([r.status, r.json]).toEqual([409, { erro: 'total_mudou', total: 4186, taxaDia: dia(-1) }]);
    expect(await editar(ana, viagem, digitado, { informado: false, total: 4186 })).toMatchObject({
      ...{ total: 4186, informado: false, taxaDia: dia(-1) },
    });
  });

  it('G25: gasto só meu que passa a ser dividido é convertido pela cotação do dia dele, e não pela de hoje', async () => {
    const { viagem, ana, beto } = await dupla();
    await gravarCotacao(dia(), 837_180);
    await gravarCotacao(dia(-9), 850_000, 6_123_450, dia(-10));
    await lancar(beto, viagem, [ana, beto]);
    const so = await lancar(ana, viagem, [ana], { moeda: 'EUR', valor: 5000, dia: dia(-9), moedaGrupo: null });
    const dividir = { pessoas: [ana.id, beto.id], moedaGrupo: 'GBP' };
    const r = await nadaMuda(() => mudar(ana, viagem, so.id, corpoDe(so, { ...dividir, total: 4186 })));
    expect([r.status, r.json]).toEqual([409, { erro: 'total_mudou', total: 4250, taxaDia: dia(-10) }]);
    expect(await editar(ana, viagem, so, { ...dividir, total: 4250 })).toMatchObject({
      ...{ moedaTotal: 'GBP', total: 4250, taxaDia: dia(-10), partes: { [ana.id]: 2125, [beto.id]: 2125 } },
    });
    expect(await umGasto(beto, viagem, so.id), 'o Beto passa a ver').toBeDefined();
  });

  it('Esclarecido em 27/12: dividido que passa a ser só meu perde a conversão, calculada ou digitada', async () => {
    for (const extra of [EURO, DIGITADO]) {
      await env.DB.prepare('DELETE FROM cotacao').run();
      const { viagem, ana, gasto } = await emEuro(extra);
      const r = await mudar(
        ana,
        viagem,
        gasto.id,
        corpoDe(gasto, { pessoas: [ana.id], moedaGrupo: null, total: 5000, informado: false }),
      );
      exigir(r, 200);
      expect(r.json!.gasto).toMatchObject({
        ...{ moedaTotal: 'EUR', valor: 5000, total: 5000, taxaDia: null, informado: false },
        partes: { [ana.id]: 5000 },
      });
      expect(await coerente(ana, viagem), 'a moeda do grupo ficou livre').toBeNull();
    }
  });
});

describe('Moeda do grupo ao editar', () => {
  it('Esclarecido em 27/12: o próprio gasto dividido conta na trava: nem o único troca a moeda do grupo', async () => {
    const { viagem, ana, beto } = await dupla();
    const g = await lancar(ana, viagem, [ana, beto]);
    const c = corpoDe(g, { moeda: 'EUR', moedaGrupo: 'EUR' });
    const r = await nadaMuda(() => mudar(ana, viagem, g.id, c));
    expect([r.status, r.json]).toEqual([409, { erro: 'moeda_do_grupo_mudou', moeda: 'GBP' }]);
  });

  it('G3 e G25: gasto só meu que vira o primeiro dividido fixa a moeda escolhida', async () => {
    const { viagem, ana, beto } = await dupla();
    const so = await lancar(ana, viagem, [ana], { moeda: 'EUR', moedaGrupo: null });
    const dividir = { pessoas: [ana.id, beto.id] };
    exigir(await nadaMuda(() => mudar(ana, viagem, so.id, corpoDe(so, { ...dividir, moedaGrupo: null }))), 400);
    await editar(ana, viagem, so, { ...dividir, moedaGrupo: 'EUR' });
    expect(await coerente(beto, viagem)).toBe('EUR');
  });

  it('G25: gasto só meu que passa a dividido numa moeda que não é a do grupo: 409 com a certa', async () => {
    const { viagem, ana, beto } = await dupla();
    await lancar(beto, viagem, [ana, beto]);
    const so = await lancar(ana, viagem, [ana], { moeda: 'EUR', moedaGrupo: null });
    const c = corpoDe(so, { pessoas: [ana.id, beto.id], moedaGrupo: 'EUR' });
    const r = await nadaMuda(() => mudar(ana, viagem, so.id, c));
    expect([r.status, r.json]).toEqual([409, { erro: 'moeda_do_grupo_mudou', moeda: 'GBP' }]);
  });
});

describe('G28: ex-membro', () => {
  it('G28: quem já está no gasto fica, em qualquer papel; tirado, não volta; outro ex-membro não entra', async () => {
    const { viagem, ana, beto, caio, duda } = await cena();
    const g = await lancar(ana, viagem, [ana, beto, duda]);
    await sair(viagem, beto, caio);
    const g2 = await editar(ana, viagem, g, { valor: 900, total: 900 });
    expect(g2.partes).toEqual({ [ana.id]: 300, [beto.id]: 300, [duda.id]: 300 });
    const g3 = await editar(ana, viagem, g2, { pagador: beto.id, pessoas: [ana.id, duda.id] });
    for (const extra of [{ pessoas: [ana.id, caio.id] }, { pagador: caio.id }])
      exigir(
        await nadaMuda(() => mudar(ana, viagem, g.id, corpoDe(g3, extra))),
        409,
        'pessoa_saiu',
        JSON.stringify(extra),
      );
    const g4 = await editar(ana, viagem, g3, { pagador: ana.id });
    exigir(
      await nadaMuda(() => mudar(ana, viagem, g.id, corpoDe(g4, { pessoas: [ana.id, beto.id] }))),
      409,
      'pessoa_saiu',
    );
    await entrarPor(ana, viagem, beto);
    await editar(ana, viagem, g4, { pessoas: [ana.id, beto.id] });
  });
});

describe('Recusas', () => {
  it('Interface: corpo, descrição, valor, dia e pessoas inválidos no PUT: 400 com o motivo; no restaurar, rev; nada muda', async () => {
    const { viagem, ana, beto } = await dupla();
    const g = await lancar(ana, viagem, [ana, beto]);
    const com = (extra: Record<string, unknown>) => corpoDe(g, extra);
    const falta = (k: string) => {
      const c: Record<string, unknown> = corpoDe(g);
      delete c[k];
      return c;
    };
    const casos: [string, unknown][] = [
      ...[0, -1, 1.5, 100_000_000].map((valor): [string, unknown] => ['valor_invalido', com({ valor, total: valor })]),
      ...['   ', 'a'.repeat(81)].map((descricao): [string, unknown] => ['descricao_invalida', com({ descricao })]),
      ...['2027-02-31', '', dia(2), dia(-2 * 366 - 2)].map((d): [string, unknown] => ['dia_invalido', com({ dia: d })]),
      ['sem_pessoas', com({ pessoas: [] })],
      ...['rev', 'moeda', 'valor', 'pagador', 'pessoas', 'total', 'informado'].map((k): [string, unknown] => [
        'corpo_invalido',
        falta(k),
      ]),
      ...[{ rev: '1' }, { moeda: 'USD' }, { moedaGrupo: 'USD' }, { valor: '1' }, { pessoas: ana.id }].map(
        (x): [string, unknown] => ['corpo_invalido', com(x)],
      ),
      ...['{', '[]', 'null', ''].map((x): [string, unknown] => ['corpo_invalido', x]),
    ];
    for (const [erro, c] of casos) {
      const rotulo = `${erro}: ${JSON.stringify(c).slice(0, 300)}`;
      const r = await nadaMuda(() => mudar(ana, viagem, g.id, c), rotulo);
      expect.soft([r.status, r.json], rotulo).toEqual([400, { erro }]);
    }
    exigir(await apagar(ana, viagem, g.id, g.rev), 204);
    for (const rev of [undefined, '2', null, 1.5])
      exigir(await nadaMuda(() => voltar(ana, viagem, g.id, rev)), 400, 'corpo_invalido', String(rev));
  });

  it('G5: editar para uma conversão que dá zero, ou acima do máximo: recusado, nada muda', async () => {
    const { viagem, ana, gasto } = await emEuro();
    for (const extra of [
      { moeda: 'BRL', valor: 1, total: 0 },
      { moeda: 'BRL', valor: 1, total: 1 },
      { total: 0, informado: true },
      { total: 100_000_000, informado: true },
    ]) {
      const r = await nadaMuda(() => mudar(ana, viagem, gasto.id, corpoDe(gasto, extra)), JSON.stringify(extra));
      expect([r.status, r.json], JSON.stringify(extra)).toEqual([400, { erro: 'valor_invalido' }]);
    }
  });

  it('Esclarecido em 27/12: a ordem: 404, 403, 400, gasto_mudou, limite_de_mudancas e as outras', async () => {
    const { viagem, ana, beto, caio, duda } = await cena();
    const [g, morto, cheio] = [
      await lancar(ana, viagem, [ana, beto]),
      await lancar(ana, viagem, [ana, beto]),
      await lancar(ana, viagem, [ana, beto]),
    ];
    exigir(await apagar(ana, viagem, morto.id, morto.rev), 204);
    await encherVersoes(cheio.id, 100);
    await sair(viagem, caio);
    const errado = { descricao: '' };
    const saiu = { pessoas: [ana.id, caio.id] };
    const put = (p: Pessoa, x: Gasto, extra: object) => () => mudar(p, viagem, x.id, corpoDe(x, { ...extra }));
    for (const [nome, pedir, status, erro] of [
      ['fora do gasto, corpo inválido', put(duda, g, errado), 404, 'nao_encontrado'],
      ['envolvido, corpo inválido', put(beto, g, errado), 403, undefined],
      ['envolvido, rev velha', put(beto, g, { rev: 99 }), 403, undefined],
      ['corpo inválido e rev velha', put(ana, g, { ...errado, rev: 99 }), 400, 'descricao_invalida'],
      [
        'sem quem edita, e rev velha',
        put(ana, g, { pagador: beto.id, pessoas: [beto.id], rev: 99 }),
        400,
        'voce_nao_esta_no_gasto',
      ],
      ['corpo inválido no excluído', put(ana, morto, errado), 400, 'descricao_invalida'],
      ['rev velha e quem saiu', put(ana, g, { ...saiu, rev: 99 }), 409, 'gasto_mudou'],
      ['rev velha e outra moeda', put(ana, g, { moedaGrupo: 'EUR', rev: 99 }), 409, 'gasto_mudou'],
      ['cheio, rev velha', put(ana, cheio, { rev: 50, descricao: 'Outra' }), 409, 'gasto_mudou'],
      ['cheio, quem saiu', put(ana, cheio, { ...saiu, rev: 101 }), 409, 'limite_de_mudancas'],
      ['cheio, total errado', put(ana, cheio, { total: 7, rev: 101 }), 409, 'limite_de_mudancas'],
      ['restaurar: envolvido, sem rev', () => voltar(beto, viagem, morto.id, undefined), 403, undefined],
      ['restaurar: de fora, sem rev', () => voltar(duda, viagem, morto.id, undefined), 404, 'nao_encontrado'],
    ] as const) {
      const r = await nadaMuda(pedir, nome);
      expect.soft(r.status, `${nome}: ${r.texto.slice(0, 200)}`).toBe(status);
      if (erro) expect.soft(r.json!.erro, nome).toBe(erro);
    }
  });

  it('G26, Interface: gasto_mudou traz o gasto de agora, nas duas rotas, valendo ou excluído', async () => {
    const { viagem, ana, beto } = await dupla();
    const g = await lancar(ana, viagem, [ana, beto], { pagador: beto.id });
    const agora = await editar(beto, viagem, g, { descricao: 'Do Beto', valor: 700, total: 700 });
    const velho = corpoDe(g, { descricao: 'Da Ana' });
    for (const pedir of [() => mudar(ana, viagem, g.id, velho), () => voltar(ana, viagem, g.id, agora.rev)]) {
      const r = await nadaMuda(pedir);
      expect([r.status, r.json]).toEqual([409, { erro: 'gasto_mudou', gasto: agora }]);
    }
    exigir(await apagar(beto, viagem, g.id, agora.rev), 204);
    const morto = await umGasto(ana, viagem, g.id);
    expect(morto).toMatchObject({ rev: agora.rev + 1, excluido: { por: beto.id } });
    for (const pedir of [
      () => mudar(ana, viagem, g.id, velho),
      // Com a rev certa: excluído não se edita.
      () => mudar(ana, viagem, g.id, corpoDe(morto)),
      () => voltar(ana, viagem, g.id, agora.rev),
    ]) {
      const r = await nadaMuda(pedir);
      expect([r.status, r.json]).toEqual([409, { erro: 'gasto_mudou', gasto: morto }]);
    }
  });

  it('Interface: gasto inexistente, malformado ou de outra viagem: 404 em editar, restaurar e versões', async () => {
    const [a, b] = [await dupla(), await dupla()];
    const g = await lancar(b.ana, b.viagem, [b.ana, b.beto]);
    // A mesma pessoa nas duas viagens, com o gasto procurado na errada.
    await entrarPor(a.ana, a.viagem, b.ana);
    for (const id of [g.id, UUID_FORA, 'abc'])
      for (const pedir of [
        () => mudar(b.ana, a.viagem, id, corpoDe(g)),
        () => voltar(b.ana, a.viagem, id, 1),
        () => b.ana.pedir('GET', `/api/viagens/${a.viagem}/gastos/${id}/versoes`),
      ])
        exigir(await nadaMuda(pedir), 404, 'nao_encontrado', id);
  });
});

/** Versões direto no banco, de `editou`, até o gasto ter `n`; a `rev` sobe junto. */
async function encherVersoes(gasto: string, n: number) {
  const x = (await env.DB.prepare('SELECT * FROM gasto WHERE id = ?').bind(gasto).first<{
    criado_por: string;
    pagador_id: string;
    descricao: string;
    dia: string;
    moeda: string;
    valor: number;
    moeda_total: string;
    total: number;
    rev: number;
  }>())!;
  const { results } = await env.DB.prepare('SELECT user_id, valor FROM gasto_parte WHERE gasto_id = ?')
    .bind(gasto)
    .all<{ user_id: string; valor: number }>();
  const dados = JSON.stringify({
    ...{ pagador: x.pagador_id, descricao: x.descricao, dia: x.dia, moeda: x.moeda },
    ...{ valor: x.valor, moedaTotal: x.moeda_total, total: x.total, taxaDia: null, informado: false },
    partes: Object.fromEntries(results.map((p) => [p.user_id, p.valor])),
  });
  await env.DB.batch([
    ...Array.from({ length: n - (x.rev - 1) }, (_, i) =>
      env.DB.prepare('INSERT INTO gasto_versao (gasto_id, rev, dados, acao, por, em) VALUES (?, ?, ?, ?, ?, ?)').bind(
        ...[gasto, x.rev + i, dados, 'editou', x.criado_por, Date.now() + i],
      ),
    ),
    env.DB.prepare('UPDATE gasto SET rev = ? WHERE id = ?').bind(n + 1, gasto),
  ]);
}

describe('P461: 100 mudanças por gasto', () => {
  it('P461: a 100ª entra e a 101ª recebe limite_de_mudancas; excluir continua livre, e restaurar não', async () => {
    const { viagem, ana, beto } = await dupla();
    const g = await lancar(ana, viagem, [ana, beto]);
    await encherVersoes(g.id, 99);
    const cem = await editar(ana, viagem, { ...g, rev: 100 }, { descricao: 'A centésima' });
    expect(await versoesNoBanco(g.id)).toHaveLength(100);
    exigir(
      await nadaMuda(() => mudar(ana, viagem, g.id, corpoDe(cem, { descricao: 'Mais uma' }))),
      409,
      'limite_de_mudancas',
    );
    // A repetição da que já valeu não é outra mudança.
    exigir(
      await nadaMuda(() => mudar(ana, viagem, g.id, corpoDe({ ...g, rev: 100 }, { descricao: 'A centésima' }))),
      200,
    );
    exigir(await apagar(ana, viagem, g.id, cem.rev), 204);
    expect((await umGasto(beto, viagem, g.id)).excluido).not.toBeNull();
    expect(await versoesNoBanco(g.id)).toHaveLength(101);
    exigir(await nadaMuda(() => voltar(ana, viagem, g.id, cem.rev + 1)), 409, 'limite_de_mudancas');
    // O limite é de cada gasto.
    await editar(ana, viagem, await lancar(ana, viagem, [ana, beto]), { descricao: 'Outro gasto' });
  });
});

describe('Repetição', () => {
  for (const [nome, depois, inverter] of [
    ['logo em seguida', async () => {}, false],
    ['com as pessoas em outra ordem', async () => {}, true],
    ['com a cotação apagada', () => env.DB.prepare('DELETE FROM cotacao').run(), false],
    ['com a pessoa fora da viagem', (viagem: string, beto: Pessoa) => sair(viagem, beto), false],
  ] as const)
    it(`G26: o mesmo PUT de novo, ${nome}: 200 com o mesmo gasto e uma versão só`, async () => {
      const { viagem, ana, beto, gasto } = await emEuro();
      const c = corpoDe(gasto, { descricao: ' Outra ', valor: 10_000, total: 8372 });
      const a = await mudar(ana, viagem, gasto.id, c);
      exigir(a, 200);
      await depois(viagem, beto);
      const pessoas = inverter ? [...c.pessoas].reverse() : c.pessoas;
      const b = await nadaMuda(() => mudar(ana, viagem, gasto.id, { ...c, pessoas }));
      exigir(b, 200);
      expect(b.json).toEqual(a.json);
      expect(await historicoInteiro(gasto.id)).toEqual(['editou']);
    });

  it('G26: não é repetição: outro conteúdo, outra pessoa, ou outra mudança depois', async () => {
    const { viagem, ana, beto } = await dupla();
    const g = await lancar(ana, viagem, [ana, beto], { pagador: beto.id });
    const c = corpoDe(g, { descricao: 'Outra' });
    exigir(await mudar(ana, viagem, g.id, c), 200);
    exigir(await nadaMuda(() => mudar(beto, viagem, g.id, c)), 409, undefined, 'mandado pelo Beto');
    for (const extra of [{ descricao: 'Mais outra' }, { valor: 7, total: 7 }, { pessoas: [ana.id] }, { dia: dia(-1) }])
      exigir(await nadaMuda(() => mudar(ana, viagem, g.id, { ...c, ...extra })), 409, undefined, JSON.stringify(extra));
    const depois = await editar(beto, viagem, await umGasto(beto, viagem, g.id), { valor: 7, total: 7 });
    const r = await nadaMuda(() => mudar(ana, viagem, g.id, c));
    expect([r.status, r.json]).toEqual([409, { erro: 'gasto_mudou', gasto: depois }]);
  });

  it('G26: com a cotação apagada, só o total ou só a descrição diferente do gravado não é repetição: gasto_mudou', async () => {
    const { viagem, ana, gasto } = await emEuro();
    const c = corpoDe(gasto, { descricao: 'Outra', valor: 10_000, total: 8372 });
    const a = await mudar(ana, viagem, gasto.id, c);
    exigir(a, 200);
    await env.DB.prepare('DELETE FROM cotacao').run();
    for (const extra of [{ total: 8373 }, { total: 4186 }, { descricao: 'Mais outra' }]) {
      const r = await nadaMuda(() => mudar(ana, viagem, gasto.id, { ...c, ...extra }), JSON.stringify(extra));
      expect([r.status, r.json], JSON.stringify(extra)).toEqual([409, { erro: 'gasto_mudou', ...a.json }]);
    }
    expect(await historicoInteiro(gasto.id)).toEqual(['editou']);
  });

  for (const [nome, extra, taxaDia] of [
    ['o dia', { dia: dia(-2), total: 4250 }, dia(-3)],
    // 5000 / 6,12345 × 0,83718 = 683,59.
    ['a moeda', { moeda: 'BRL', total: 684 }, dia(-1)],
  ] as const)
    it(`G26: com a cotação apagada, repetir a edição que trocou ${nome}: 200 com o mesmo gasto e uma versão só`, async () => {
      const { viagem, ana, gasto } = await emEuro();
      await gravarCotacao(dia(-2), 850_000, 6_123_450, dia(-3));
      const c = corpoDe(gasto, extra);
      const a = await mudar(ana, viagem, gasto.id, c);
      exigir(a, 200);
      expect(a.json!.gasto).toMatchObject({ ...extra, taxaDia, informado: false });
      await env.DB.prepare('DELETE FROM cotacao').run();
      const b = await nadaMuda(() => mudar(ana, viagem, gasto.id, c));
      exigir(b, 200);
      expect(b.json).toEqual(a.json);
      expect(await historicoInteiro(gasto.id)).toEqual(['editou']);
    });

  it('Esclarecido em 27/12: quem deixou de poder editar pela própria edição também repete com sucesso', async () => {
    const { viagem, ana, beto } = await dupla();
    const g = await lancar(ana, viagem, [ana, beto], { pagador: beto.id });
    // O Beto só podia por ser quem pagou, e passa o papel à Ana.
    const c = corpoDe(g, { pagador: ana.id });
    exigir(await mudar(beto, viagem, g.id, c), 200);
    exigir(await nadaMuda(() => mudar(beto, viagem, g.id, c)), 200);
    exigir(await nadaMuda(() => mudar(beto, viagem, g.id, { ...c, rev: g.rev + 1, descricao: 'Outra' })), 403);
  });

  it('G29: o mesmo restaurar de novo: 200 e uma versão só; de outra pessoa, ou com outra rev, gasto_mudou', async () => {
    const { viagem, ana, beto } = await dupla();
    const g = await lancar(ana, viagem, [ana, beto], { pagador: beto.id });
    exigir(await apagar(beto, viagem, g.id, g.rev), 204);
    const a = await voltar(ana, viagem, g.id, g.rev + 1);
    exigir(a, 200);
    const b = await nadaMuda(() => voltar(ana, viagem, g.id, g.rev + 1));
    expect([b.status, b.json]).toEqual([200, a.json]);
    for (const pedir of [
      () => voltar(beto, viagem, g.id, g.rev + 1),
      () => voltar(ana, viagem, g.id, g.rev + 2),
      () => voltar(ana, viagem, g.id, g.rev),
    ]) {
      const r = await nadaMuda(pedir);
      expect([r.status, r.json]).toEqual([409, { erro: 'gasto_mudou', ...a.json }]);
    }
  });
});

describe('G29: restaurar', () => {
  it('G29: quem lançou e quem pagou restauram; o gasto, as contas e a moeda voltam ao que eram; ficam as duas ações', async () => {
    const { viagem, ana, beto } = await emEuro();
    for (const quem of [ana, beto]) {
      const g = await lancar(ana, viagem, [ana, beto], { ...EURO, pagador: beto.id });
      const antes = await divida(viagem, ana, beto);
      exigir(await apagar(quem, viagem, g.id, g.rev), 204);
      expect(await divida(viagem, ana, beto)).not.toBe(antes);
      const r = await voltar(quem, viagem, g.id, g.rev + 1);
      exigir(r, 200);
      expect(r.json).toEqual({ gasto: { ...g, rev: g.rev + 2 } });
      expect(await divida(viagem, ana, beto)).toBe(antes);
      expect(await historicoInteiro(g.id)).toEqual(['excluiu', 'restaurou']);
    }
    await coerente(ana, viagem);
  });

  it('G29: um DELETE atrasado não apaga de novo o gasto restaurado; excluir de novo o excluído não guarda versão', async () => {
    const { viagem, ana, beto } = await dupla();
    const g = await lancar(ana, viagem, [ana, beto], { pagador: beto.id });
    exigir(await apagar(ana, viagem, g.id, g.rev), 204);
    for (const p of [ana, beto])
      for (const rev of [g.rev, g.rev + 1]) exigir(await nadaMuda(() => apagar(p, viagem, g.id, rev)), 204);
    expect(await versoesNoBanco(g.id)).toHaveLength(1);
    exigir(await voltar(beto, viagem, g.id, g.rev + 1), 200);
    for (const rev of [g.rev, g.rev + 1]) {
      const r = await nadaMuda(() => apagar(ana, viagem, g.id, rev));
      expect([r.status, r.json!.erro]).toEqual([409, 'gasto_mudou']);
    }
    exigir(await apagar(ana, viagem, g.id, g.rev + 2), 204);
  });

  it('G29: a moeda do grupo mudou: recusado, com a de agora; o só meu volta, e sem moeda vale de novo a do gasto', async () => {
    const { viagem, ana, beto } = await dupla();
    const g = await lancar(ana, viagem, [ana, beto]);
    const so = await lancar(ana, viagem, [ana], { moeda: 'BRL', moedaGrupo: null });
    for (const x of [g, so]) exigir(await apagar(ana, viagem, x.id, x.rev), 204);
    const euro = await lancar(beto, viagem, [ana, beto], { moeda: 'EUR', moedaGrupo: 'EUR' });
    const r = await nadaMuda(() => voltar(ana, viagem, g.id, g.rev + 1));
    expect([r.status, r.json]).toEqual([409, { erro: 'moeda_do_grupo_mudou', moeda: 'EUR' }]);
    exigir(await voltar(ana, viagem, so.id, so.rev + 1), 200);
    expect(await coerente(ana, viagem)).toBe('EUR');
    exigir(await apagar(beto, viagem, euro.id, euro.rev), 204);
    exigir(await voltar(ana, viagem, g.id, g.rev + 1), 200);
    expect(await coerente(ana, viagem)).toBe('GBP');
  });

  it('G29 e G28: volta como estava, com ex-membro no pagador ou na divisão', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const g = await lancar(ana, viagem, [ana, caio], { pagador: beto.id });
    exigir(await apagar(ana, viagem, g.id, g.rev), 204);
    await sair(viagem, beto, caio);
    const r = await voltar(ana, viagem, g.id, g.rev + 1);
    exigir(r, 200);
    expect(r.json!.gasto).toEqual({ ...g, rev: g.rev + 2 });
  });

  it('G29, Esclarecido em 27/12: gasto excluído antes do PR 3, sem versão nem rev nova: a lista diz quem excluiu, e restaura', async () => {
    const { viagem, ana, beto } = await dupla();
    const g = await lancar(ana, viagem, [ana, beto]);
    await env.DB.prepare('UPDATE gasto SET excluido_em = ?, excluido_por = ? WHERE id = ?')
      .bind(Date.now(), ana.id, g.id)
      .run();
    expect(await umGasto(beto, viagem, g.id)).toMatchObject({ rev: g.rev, excluido: { por: ana.id } });
    expect((await versoes(beto, viagem, g.id)).versoes).toEqual([]);
    exigir(await voltar(ana, viagem, g.id, g.rev), 200);
    expect(await umGasto(beto, viagem, g.id)).toEqual({ ...g, rev: g.rev + 1 });
    expect((await versoes(beto, viagem, g.id)).versoes.map((v) => v.acao)).toEqual(['restaurou']);
  });

  it('G29: gasto que nunca foi excluído: gasto_mudou, com ele', async () => {
    const { viagem, ana, beto } = await dupla();
    const g = await lancar(ana, viagem, [ana, beto]);
    const r = await nadaMuda(() => voltar(ana, viagem, g.id, g.rev));
    expect([r.status, r.json]).toEqual([409, { erro: 'gasto_mudou', gasto: g }]);
  });
});

it('Interface: excluir a viagem leva as versões junto', async () => {
  const ana = await pessoa('Ana');
  const viagem = await ana.criarViagem();
  const g = await lancar(ana, viagem, [ana]);
  await editar(ana, viagem, g, { descricao: 'Outra' });
  expect(await versoesNoBanco(g.id)).toHaveLength(1);
  exigir(await ana.excluir(viagem), 204);
  expect(await versoesNoBanco(g.id)).toEqual([]);
});
