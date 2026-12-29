import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exigir, pessoa } from './f03-apoio';
import { entrarPor, type Pessoa } from './f14-apoio';
import {
  apagar,
  cambio,
  cena,
  coerente,
  comEnv,
  comNoMeio,
  corpo,
  cotacoes,
  dia,
  dupla,
  emCadaPonto,
  G,
  type Gasto,
  gravarCotacao,
  lancar,
  ler,
  type Moeda,
  nadaMuda,
  noBanco,
  postar,
  sair,
  umGasto,
  voltar,
} from './f05-apoio';

// F05, PR 1, pela API: lançar, ler e excluir (G2 a G7, G8b, G9, G10, G11, B4 a B6), com as ordens e corridas do dinheiro.
// Cotação: f05-cotacao.test.ts; quem vê o quê: f05-privacidade.test.ts; excluir a viagem: f05-viagem.test.ts.

vi.setConfig({ testTimeout: 60_000 });

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM cotacao').run();
});
afterEach(() => void vi.restoreAllMocks());

const UUID_FORA = '00000000-0000-4000-8000-000000000000';

describe('Lançar', () => {
  it('Interface: 201 com o gasto inteiro; a lista traz o mesmo, com moeda, pessoas e acertos vazios', async () => {
    const { viagem, ana, beto, caio, duda } = await cena();
    const antes = Date.now();
    const c = corpo(ana, [ana, beto], { valor: 1001, descricao: '  Café inventado ' });
    const r = await postar(ana, viagem, c);
    exigir(r, 201);
    expect(Object.keys(r.json!)).toEqual(['gasto']);
    const g = r.json!.gasto as Gasto;
    const { partes, criadoEm, ...resto } = g;
    expect(resto).toEqual({
      id: c.id,
      criadoPor: ana.id,
      pagador: ana.id,
      descricao: 'Café inventado',
      dia: dia(),
      moeda: 'GBP',
      valor: 1001,
      moedaTotal: 'GBP',
      total: 1001,
      taxaDia: null,
      informado: false,
      rev: g.rev,
      excluido: null,
      editado: false,
    });
    expect(Number.isInteger(g.rev)).toBe(true);
    expect(criadoEm).toBeGreaterThanOrEqual(antes - 1000);
    expect(criadoEm).toBeLessThanOrEqual(Date.now() + 1000);
    expect(Object.keys(partes).sort()).toEqual([ana.id, beto.id].sort());
    expect(Object.values(partes).sort()).toEqual([500, 501]);
    const l = await ler(beto, viagem);
    expect({ ...l, pessoas: [] }).toEqual({ moeda: 'GBP', pessoas: [], gastos: [g], acertos: [], tirados: [] });
    expect([...l.pessoas].sort((a, b) => a.nome.localeCompare(b.nome))).toEqual(
      [ana, beto, caio, duda].map((p) => ({ id: p.id, nome: p.nome, ativo: true })),
    );
  });

  it('G6: £100,00 para 3 e £0,01 para 4, gravados; a soma é sempre o total', async () => {
    const { viagem, ana, beto, caio, duda } = await cena();
    const tres = await lancar(ana, viagem, [ana, beto, caio], { valor: 10_000 });
    expect(Object.values(tres.partes).sort()).toEqual([3333, 3333, 3334]);
    const um = await lancar(ana, viagem, [ana, beto, caio, duda], { valor: 1 });
    expect(Object.values(um.partes).reduce((a, b) => a + b, 0)).toBe(1);
    // A pessoa com zero continua envolvida e vê o gasto.
    for (const p of [ana, beto, caio, duda]) expect((await ler(p, viagem)).gastos.map((g) => g.id)).toContain(um.id);
    await lancar(ana, viagem, [ana, beto, caio], { valor: 99_999_999 });
    await coerente(ana, viagem);
  });

  it('Interface: a lista vai do dia mais novo ao mais antigo e, no mesmo dia, do último lançado ao primeiro', async () => {
    const { viagem, ana, beto } = await dupla();
    const ids: string[] = [];
    for (const d of [-3, 0, -200, 0, -3]) {
      ids.push((await lancar(ana, viagem, [ana, beto], { dia: dia(d) })).id);
      await new Promise((ok) => setTimeout(ok, 5));
    }
    const ordem = [3, 1, 4, 0, 2].map((i) => ids[i]);
    expect((await ler(ana, viagem)).gastos.map((g) => g.id)).toEqual(ordem);
  });

  it('G7: quem pagou pode ficar fora da divisão; quem lança pode ser só o pagador ou só um dos que dividem', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const fora = await lancar(ana, viagem, [beto, caio], { valor: 901 });
    expect(Object.keys(fora.partes).sort()).toEqual([beto.id, caio.id].sort());
    const deBeto = await lancar(ana, viagem, [ana], { pagador: beto.id });
    expect(deBeto).toMatchObject({ criadoPor: ana.id, pagador: beto.id, partes: { [ana.id]: 1000 } });
    expect((await ler(ana, viagem)).moeda, 'um gasto dividido fixa a moeda').toBe('GBP');
  });

  it('G7: sem ninguém, ou sem quem lança: 400, nada gravado', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const casos: [string, Record<string, unknown>][] = [
      ['sem_pessoas', { pessoas: [] }],
      ['voce_nao_esta_no_gasto', { pagador: beto.id, pessoas: [beto.id] }],
      ['voce_nao_esta_no_gasto', { pagador: beto.id, pessoas: [beto.id, caio.id] }],
    ];
    for (const [erro, extra] of casos)
      exigir(await nadaMuda(() => postar(ana, viagem, corpo(ana, [ana, beto], extra)), erro), 400, erro);
  });

  it('Interface, B6: valor, descrição, dia e corpo inválidos: 400 com o motivo, nada gravado', async () => {
    const { viagem, ana, beto } = await dupla();
    const falta = (k: string) => {
      const c: Record<string, unknown> = corpo(ana, [ana, beto]);
      delete c[k];
      return c;
    };
    const com = (extra: Record<string, unknown>) => ({ ...corpo(ana, [ana, beto]), ...extra });
    const casos: [string, unknown][] = [
      ...[0, -1, -1000, 1.5, 100_000_000].map((valor): [string, unknown] => [
        'valor_invalido',
        com({ valor, total: valor }),
      ]),
      ...['', '   ', 'a'.repeat(81)].map((descricao): [string, unknown] => ['descricao_invalida', com({ descricao })]),
      ...['2027-02-31', '01/02/2027', '', dia(2), dia(-2 * 366 - 2)].map((d): [string, unknown] => [
        'dia_invalido',
        com({ dia: d }),
      ]),
      ...['id', 'moeda', 'valor', 'pagador', 'pessoas', 'total', 'informado'].map((k): [string, unknown] => [
        'corpo_invalido',
        falta(k),
      ]),
      // A spec não diz qual dos dois motivos vale quando o campo falta: aqui, o do próprio campo.
      ['descricao_invalida', falta('descricao')],
      ['dia_invalido', falta('dia')],
      ...[
        { id: 'nao-e-uuid' },
        { moeda: 'USD' },
        { moeda: 'gbp' },
        { moedaGrupo: 'USD' },
        { valor: '1000' },
        { pessoas: ana.id },
        { pessoas: [ana.id, 7] },
        { informado: 'sim' },
      ].map((x): [string, unknown] => ['corpo_invalido', com(x)]),
      ...['{', '[]', 'null', '"x"', ''].map((x): [string, unknown] => ['corpo_invalido', x]),
    ];
    for (const [erro, c] of casos) {
      const rotulo = `${erro}: ${JSON.stringify(c).slice(0, 300)}`;
      const r = await nadaMuda(() => postar(ana, viagem, c), rotulo);
      expect.soft([r.status, r.json], rotulo).toEqual([400, { erro }]);
    }
  });

  it('Interface: pessoa repetida nunca conta em dobro', async () => {
    const { viagem, ana, beto } = await dupla();
    const r = await postar(ana, viagem, corpo(ana, [ana, beto, beto]));
    if (r.status === 201) expect((r.json!.gasto as Gasto).partes).toEqual({ [ana.id]: 500, [beto.id]: 500 });
    else exigir(r, 400);
    await coerente(ana, viagem);
  });

  it('B4 e B3: o dia vai de dois anos atrás até amanhã em UTC, antes ou depois da viagem', async () => {
    const { viagem, ana, beto } = await dupla();
    for (const d of [-729, -200, -1, 0, 1]) await lancar(ana, viagem, [ana, beto], { dia: dia(d) });
  });

  it('B5: viagem de uma pessoa só: lança, vê e exclui', async () => {
    const ana = await pessoa('Ana');
    const viagem = await ana.criarViagem();
    const g = await lancar(ana, viagem, [ana]);
    expect(await ler(ana, viagem)).toEqual({
      moeda: null,
      pessoas: [{ id: ana.id, nome: 'Ana', ativo: true }],
      gastos: [g],
      acertos: [],
      tirados: [],
    });
    exigir(await apagar(ana, viagem, g.id, g.rev), 204);
  });
});

describe('Conversão no lançamento', () => {
  const euro = (ana: Pessoa, pessoas: Pessoa[], extra: Record<string, unknown> = {}) =>
    corpo(ana, pessoas, { moeda: 'EUR', valor: 5000, total: 4186, ...extra });

  it('G2: €50,00 a 0,83718 num grupo em libra vira £41,86, com o dia da taxa; o POST nunca chama o serviço', async () => {
    const { viagem, ana, beto } = await dupla();
    await gravarCotacao(dia(), 837_180, 6_123_450, dia(-2));
    const pedidos = cambio();
    const r = await postar(ana, viagem, euro(ana, [ana, beto]));
    exigir(r, 201);
    expect(r.json!.gasto).toMatchObject({
      moeda: 'EUR',
      valor: 5000,
      moedaTotal: 'GBP',
      total: 4186,
      taxaDia: dia(-2),
      informado: false,
      partes: { [ana.id]: 2093, [beto.id]: 2093 },
    });
    expect(pedidos).toEqual([]);
  });

  it('G2: total diferente do que o servidor calcula: 409 total_mudou com o certo, nada gravado; confirmando, entra', async () => {
    const { viagem, ana, beto } = await dupla();
    await gravarCotacao(dia(), 837_180, 6_123_450, dia(-1));
    for (const total of [4185, 4187, 5000]) {
      const r = await nadaMuda(() => postar(ana, viagem, euro(ana, [ana, beto], { total })));
      expect([r.status, r.json]).toEqual([409, { erro: 'total_mudou', total: 4186, taxaDia: dia(-1) }]);
    }
    // Sem conversão, a conta do servidor é o próprio valor.
    const r = await nadaMuda(() => postar(ana, viagem, corpo(ana, [ana, beto], { total: 999 })));
    expect([r.status, r.json]).toEqual([409, { erro: 'total_mudou', total: 1000, taxaDia: null }]);
    expect((await ler(ana, viagem)).moeda, 'a recusa não fixa a moeda').toBeNull();
    exigir(await postar(ana, viagem, euro(ana, [ana, beto])), 201);
  });

  it('G5: sem cotação gravada: 409 sem_cotacao, sem chamar o serviço; G4: com o valor informado, entra', async () => {
    const { viagem, ana, beto } = await dupla();
    await gravarCotacao(dia(-1));
    const pedidos = cambio();
    exigir(await nadaMuda(() => postar(ana, viagem, euro(ana, [ana, beto]))), 409, 'sem_cotacao');
    const g = await lancar(ana, viagem, [ana, beto], { moeda: 'EUR', valor: 5000, total: 4300, informado: true });
    expect(g).toMatchObject({ total: 4300, moedaTotal: 'GBP', taxaDia: null, informado: true });
    expect(Object.values(g.partes)).toEqual([2150, 2150]);
    expect(pedidos).toEqual([]);
  });

  it('G4: com cotação gravada, o valor informado vale no lugar da conta', async () => {
    const { viagem, ana, beto } = await dupla();
    await gravarCotacao(dia());
    const g = await lancar(ana, viagem, [ana, beto], { moeda: 'EUR', valor: 5000, total: 4300, informado: true });
    expect(g).toMatchObject({ total: 4300, taxaDia: null, informado: true });
  });

  it('G4: sem conversão, "informado" não faz o total ser diferente do valor pago', async () => {
    const { viagem, ana, beto } = await dupla();
    const r = await postar(ana, viagem, corpo(ana, [ana, beto], { total: 5, informado: true }));
    if (r.status === 201) expect(r.json!.gasto).toMatchObject({ valor: 1000, total: 1000 });
    else expect(r.status).toBeGreaterThanOrEqual(400);
  });

  it('G5: conversão que dá zero, calculada ou informada, e total informado fora dos limites: recusados, nada gravado', async () => {
    const { viagem, ana, beto } = await dupla();
    await gravarCotacao(dia());
    const real = { moeda: 'BRL', valor: 1 };
    for (const extra of [
      { ...real, total: 0 },
      { ...real, total: 1 },
      { ...real, total: 0, informado: true },
      { ...real, total: -1, informado: true },
      { ...real, total: 1.5, informado: true },
      { ...real, total: 100_000_000, informado: true },
    ]) {
      const rotulo = JSON.stringify(extra);
      const r = await nadaMuda(() => postar(ana, viagem, corpo(ana, [ana, beto], extra)), rotulo);
      expect.soft([r.status, r.json], rotulo).toEqual([400, { erro: 'valor_invalido' }]);
    }
  });

  it('G5: conversão acima do valor máximo é recusada, nada gravado', async () => {
    const { viagem, ana, beto } = await dupla();
    await gravarCotacao(dia());
    const c = corpo(ana, [ana, beto], { valor: 99_999_999, moedaGrupo: 'BRL', total: 99_999_999 });
    const r = await nadaMuda(() => postar(ana, viagem, c));
    expect(r.status, r.texto).toBeGreaterThanOrEqual(400);
    expect(r.status, r.texto).toBeLessThan(500);
  });

  it('B2: a cotação gravada de um dia vale para todos os gastos dele, em qualquer viagem', async () => {
    const [a, b] = [await dupla(), await dupla()];
    await gravarCotacao(dia(-1), 900_000, 6_000_000, dia(-3));
    for (const c of [a, a, b])
      expect(
        await lancar(c.ana, c.viagem, [c.ana, c.beto], { moeda: 'EUR', valor: 100, total: 90, dia: dia(-1) }),
      ).toMatchObject({ total: 90, taxaDia: dia(-3) });
  });
});

describe('Moeda do grupo', () => {
  it('G3: o primeiro dividido fixa; outra moeda depois recebe 409 com a certa; excluído o único, escolhe de novo', async () => {
    const { viagem, ana, beto } = await dupla();
    expect((await ler(ana, viagem)).moeda).toBeNull();
    const emEuro = { moeda: 'EUR', moedaGrupo: 'EUR' };
    const g1 = await lancar(ana, viagem, [ana, beto], emEuro);
    const g2 = await lancar(beto, viagem, [ana, beto], emEuro);
    const mudou = await nadaMuda(() => postar(beto, viagem, corpo(beto, [ana, beto])));
    expect([mudou.status, mudou.json]).toEqual([409, { erro: 'moeda_do_grupo_mudou', moeda: 'EUR' }]);
    exigir(await apagar(ana, viagem, g1.id, g1.rev), 204);
    expect(await coerente(ana, viagem), 'ainda há um dividido').toBe('EUR');
    exigir(await apagar(beto, viagem, g2.id, g2.rev), 204);
    expect(await coerente(ana, viagem)).toBeNull();
    await lancar(ana, viagem, [ana, beto]);
    expect(await coerente(ana, viagem)).toBe('GBP');
  });

  it('G8b: gasto só meu não converte, não fixa a moeda e ignora moedaGrupo, nula ou de outra moeda', async () => {
    const { viagem, ana, beto } = await dupla();
    const pedidos = cambio();
    for (const moedaGrupo of [null, 'GBP', 'BRL'])
      expect(await lancar(ana, viagem, [ana], { moeda: 'EUR', moedaGrupo })).toMatchObject({
        moeda: 'EUR',
        moedaTotal: 'EUR',
        total: 1000,
        taxaDia: null,
        partes: { [ana.id]: 1000 },
      });
    expect(await coerente(ana, viagem)).toBeNull();
    await lancar(beto, viagem, [ana, beto]);
    expect(await lancar(ana, viagem, [ana], { moeda: 'BRL', moedaGrupo: null })).toMatchObject({ moedaTotal: 'BRL' });
    expect(await coerente(ana, viagem)).toBe('GBP');
    expect((await ler(beto, viagem)).gastos).toHaveLength(1);
    expect(pedidos).toEqual([]);
  });

  it('G3: gasto dividido sem dizer a moeda do grupo é recusado, nada gravado', async () => {
    const { viagem, ana, beto } = await dupla();
    exigir(await nadaMuda(() => postar(ana, viagem, corpo(ana, [ana, beto], { moedaGrupo: null }))), 400);
  });

  it('G3: dois primeiros ao mesmo tempo, em moedas diferentes: um entra, o outro recebe 409; na mesma, entram os dois', async () => {
    for (let i = 0; i < 12; i++) {
      const { viagem, ana, beto } = await dupla();
      const pedir = (p: Pessoa, moeda: Moeda) => postar(p, viagem, corpo(p, [ana, beto], { moeda, moedaGrupo: moeda }));
      const outra = i % 3 === 2 ? 'GBP' : 'EUR';
      const rs = await Promise.all(
        i % 2 ? [pedir(ana, 'GBP'), pedir(beto, outra)] : [pedir(beto, outra), pedir(ana, 'GBP')],
      );
      const moeda = await coerente(ana, viagem, `rodada ${i}`);
      if (outra === 'GBP') expect(rs.map((r) => r.status)).toEqual([201, 201]);
      else {
        expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
        expect(rs.find((r) => r.status === 409)!.json).toEqual({ erro: 'moeda_do_grupo_mudou', moeda });
      }
    }
  });

  it('G3: o outro primeiro gasto entrando em cada ponto do meio: nunca ficam duas moedas', async () => {
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto } = await dupla();
      let meio = 0;
      const { e, idas } = comNoMeio(n, async () => {
        meio = (await postar(beto, viagem, corpo(beto, [ana, beto], { moeda: 'EUR', moedaGrupo: 'EUR' }))).status;
      });
      const r = await comEnv(ana, e, () => postar(ana, viagem, corpo(ana, [ana, beto])));
      const moeda = await coerente(ana, viagem, `ponto ${n}`);
      if (meio) expect([meio, r.status].sort(), `ponto ${n}: ${r.texto}`).toEqual([201, 409]);
      if (r.status === 409) expect(r.json, `ponto ${n}`).toEqual({ erro: 'moeda_do_grupo_mudou', moeda });
      return idas();
    });
  });

  it('G3: um dividido entrando em cada ponto do meio da exclusão do único: a moeda continua fixa nele', async () => {
    for (const moeda of ['GBP', 'EUR'] as const)
      await emCadaPonto(async (n) => {
        const { viagem, ana, beto } = await dupla();
        const g = await lancar(ana, viagem, [ana, beto]);
        const { e, idas } = comNoMeio(n, async () => {
          await postar(beto, viagem, corpo(beto, [ana, beto], { moeda, moedaGrupo: moeda }));
        });
        exigir(await comEnv(ana, e, () => apagar(ana, viagem, g.id, g.rev)), 204);
        await coerente(ana, viagem, `${moeda}, ponto ${n}`);
        return idas();
      });
  });

  it('G3: a exclusão do único entrando em cada ponto do meio de outro lançamento: nunca ficam duas moedas', async () => {
    for (const moeda of ['GBP', 'EUR'] as const)
      await emCadaPonto(async (n) => {
        const { viagem, ana, beto } = await dupla();
        const g = await lancar(ana, viagem, [ana, beto]);
        const { e, idas } = comNoMeio(n, async () => exigir(await apagar(ana, viagem, g.id, g.rev), 204));
        const r = await comEnv(beto, e, () =>
          postar(beto, viagem, corpo(beto, [ana, beto], { moeda, moedaGrupo: moeda })),
        );
        expect([201, 409], `${moeda}, ponto ${n}: ${r.texto}`).toContain(r.status);
        await coerente(ana, viagem, `${moeda}, ponto ${n}`);
        return idas();
      });
  });
});

describe('G11: reenvio', () => {
  it('G11: o mesmo POST duas vezes: 201 e 200 com o mesmo gasto, uma linha', async () => {
    const { viagem, ana, beto } = await dupla();
    const c = corpo(ana, [ana, beto]);
    const [a, b] = [await postar(ana, viagem, c), await postar(ana, viagem, c)];
    expect([a.status, b.status]).toEqual([201, 200]);
    expect(b.json).toEqual(a.json);
    // A ordem das pessoas não faz outro pedido.
    exigir(await postar(ana, viagem, { ...c, pessoas: [...c.pessoas].reverse() }), 200);
    expect(await noBanco(viagem)).toHaveLength(1);
  });

  it('G11: o mesmo POST ao mesmo tempo, ou em cada ponto do meio do primeiro: uma linha, e os dois dão certo', async () => {
    for (let i = 0; i < 6; i++) {
      const { viagem, ana, beto } = await dupla();
      const c = corpo(ana, [ana, beto]);
      const rs = await Promise.all([1, 2, 3].map(() => postar(ana, viagem, c)));
      expect(rs.map((r) => r.status).sort()).toEqual([200, 200, 201]);
      expect(await noBanco(viagem)).toHaveLength(1);
    }
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto } = await dupla();
      const c = corpo(ana, [ana, beto]);
      let meio = 0;
      const outro = await pessoa('Aparelho');
      outro.id = ana.id;
      outro.cookies.clear();
      for (const [k, v] of ana.cookies) outro.cookies.set(k, v);
      const { e, idas } = comNoMeio(n, async () => void (meio = (await postar(outro, viagem, c)).status));
      const r = await comEnv(ana, e, () => postar(ana, viagem, c));
      if (meio) expect([meio, r.status].sort(), `ponto ${n}: ${r.texto}`).toEqual([200, 201]);
      expect(await noBanco(viagem), `ponto ${n}`).toHaveLength(1);
      await coerente(ana, viagem, `ponto ${n}`);
      return idas();
    });
  });

  it('G11: reenviado depois de excluído: 200 com quem excluiu, e o gasto continua excluído', async () => {
    const { viagem, ana, beto } = await dupla();
    const c = corpo(ana, [ana, beto], { pagador: beto.id });
    const g = (await postar(ana, viagem, c)).json!.gasto as Gasto;
    exigir(await apagar(beto, viagem, g.id, g.rev), 204);
    // Nem a moeda do grupo, já solta e escolhida de novo, atrapalha.
    await lancar(beto, viagem, [ana, beto], { moeda: 'EUR', moedaGrupo: 'EUR' });
    const r = await nadaMuda(() => postar(ana, viagem, c));
    exigir(r, 200);
    expect(r.json!.gasto).toMatchObject({ id: c.id, excluido: { por: beto.id, em: expect.any(Number) as number } });
  });

  it('G11: o que já valeu continua valendo no reenvio: alguém saiu, a cotação mudou, a viagem encheu', async () => {
    const { viagem, ana, beto } = await dupla();
    await gravarCotacao(dia());
    const c = corpo(ana, [ana, beto], { moeda: 'EUR', valor: 5000, total: 4186 });
    exigir(await postar(ana, viagem, c), 201);
    await sair(viagem, beto);
    await env.DB.prepare('DELETE FROM cotacao').run();
    await encher(viagem, ana, 299);
    exigir(await nadaMuda(() => postar(ana, viagem, c)), 200);
  });

  it('G11: o mesmo id com outro conteúdo: 409 gasto_ja_salvo com o gravado, em cada campo; nada muda', async () => {
    const { viagem, ana, beto, caio } = await cena();
    await gravarCotacao(dia());
    const c = corpo(ana, [ana, beto]);
    const gasto = (await postar(ana, viagem, c)).json!.gasto;
    for (const extra of [
      { descricao: 'Outra coisa' },
      { dia: dia(-1) },
      { valor: 2000, total: 2000 },
      { moeda: 'EUR', total: 837 },
      { pagador: beto.id },
      { pessoas: [ana.id, beto.id, caio.id] },
      { pessoas: [ana.id] },
    ]) {
      const r = await nadaMuda(() => postar(ana, viagem, { ...c, ...extra }), JSON.stringify(extra));
      expect([r.status, r.json], JSON.stringify(extra)).toEqual([409, { erro: 'gasto_ja_salvo', gasto }]);
    }
    // O mesmo id, mandado por outra pessoa do gasto: não é o pedido dela.
    const r = await nadaMuda(() => postar(beto, viagem, c));
    expect([r.status, r.json]).toEqual([409, { erro: 'gasto_ja_salvo', gasto }]);
  });
});

/** Gastos só da pessoa, direto no banco. */
async function encher(viagem: string, p: Pessoa, n: number, excluido = false) {
  const modelo = await lancar(p, viagem, [p]);
  if (excluido) exigir(await apagar(p, viagem, modelo.id, modelo.rev), 204);
  const linha = (await noBanco(viagem)).find((g) => g.id === modelo.id)!;
  const cols = Object.keys(linha);
  const ids = Array.from({ length: n - 1 }, () => crypto.randomUUID() as string);
  for (let i = 0; i < ids.length; i += 25)
    await env.DB.batch(
      ids
        .slice(i, i + 25)
        .flatMap((id) => [
          env.DB.prepare(`INSERT INTO gasto (${cols.join()}) VALUES (${cols.map(() => '?').join()})`).bind(
            ...cols.map((c) => (c === 'id' ? id : linha[c])),
          ),
          env.DB.prepare('INSERT INTO gasto_parte (gasto_id, user_id, valor) VALUES (?, ?, 1000)').bind(id, p.id),
        ]),
    );
}

describe('Limite de 300', () => {
  it('Interface, P461: o 301º recebe 409, nada gravado; os excluídos contam: excluir não abre vaga, e restaurar cabe', async () => {
    const { viagem, ana, beto } = await dupla();
    await encher(viagem, ana, 40, true);
    await encher(viagem, ana, 259);
    const rs = await Promise.all([ana, beto].map((p) => postar(p, viagem, corpo(p, [ana, beto]))));
    expect(rs.map((r) => r.status).sort(), 'dois ao mesmo tempo na última vaga').toEqual([201, 409]);
    expect(await noBanco(viagem)).toHaveLength(300);
    exigir(await nadaMuda(() => postar(ana, viagem, corpo(ana, [ana]))), 409, 'limite_de_gastos');
    const g = rs.find((r) => r.status === 201)!.json!.gasto as Gasto;
    const dono = g.criadoPor === ana.id ? ana : beto;
    exigir(await apagar(dono, viagem, g.id, g.rev), 204);
    exigir(await nadaMuda(() => postar(ana, viagem, corpo(ana, [ana]))), 409, 'limite_de_gastos');
    exigir(await voltar(dono, viagem, g.id, g.rev + 1), 200);
    expect((await umGasto(ana, viagem, g.id)).excluido).toBeNull();
    await coerente(ana, viagem);
  });
});

describe('G9: excluir', () => {
  it('G9: quem lançou e quem pagou excluem; outro envolvido recebe 403; o excluído continua à vista e no banco', async () => {
    const { viagem, ana, beto, caio } = await cena();
    for (const quem of [ana, beto]) {
      const g = await lancar(ana, viagem, [ana, beto, caio], { pagador: beto.id });
      exigir(await nadaMuda(() => apagar(caio, viagem, g.id, g.rev)), 403);
      const antes = Date.now();
      exigir(await apagar(quem, viagem, g.id, g.rev), 204);
      for (const p of [ana, beto, caio]) {
        const x = (await ler(p, viagem)).gastos.find((y) => y.id === g.id)!;
        expect(x).toMatchObject({ descricao: g.descricao, total: g.total, partes: g.partes });
        expect(x.excluido!.por).toBe(quem.id);
        expect(x.excluido!.em).toBeGreaterThanOrEqual(antes - 1000);
      }
      expect((await noBanco(viagem)).map((x) => x.id)).toContain(g.id);
    }
  });

  it('Interface: excluir de novo dá 204, com qualquer rev e pelos dois, e guarda quem excluiu primeiro', async () => {
    const { viagem, ana, beto } = await dupla();
    const g = await lancar(ana, viagem, [ana, beto], { pagador: beto.id });
    exigir(await apagar(beto, viagem, g.id, g.rev), 204);
    exigir(await nadaMuda(() => apagar(beto, viagem, g.id, g.rev)), 204);
    exigir(await nadaMuda(() => apagar(ana, viagem, g.id, g.rev)), 204);
    expect((await ler(ana, viagem)).gastos[0]!.excluido!.por).toBe(beto.id);
  });

  it('G9: os dois excluindo ao mesmo tempo, ou um em cada ponto do meio do outro: 204 nos dois, um só autor', async () => {
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto } = await dupla();
      const g = await lancar(ana, viagem, [ana, beto], { pagador: beto.id });
      let em: number | undefined;
      const { e, idas } = comNoMeio(n, async () => {
        exigir(await apagar(beto, viagem, g.id, g.rev), 204);
        em = (await ler(beto, viagem)).gastos[0]!.excluido!.em;
      });
      exigir(await comEnv(ana, e, () => apagar(ana, viagem, g.id, g.rev)), 204, undefined, `ponto ${n}`);
      const x = (await ler(ana, viagem)).gastos[0]!.excluido!;
      if (em !== undefined && x.por === beto.id) expect(x.em, `ponto ${n}`).toBe(em);
      if (em !== undefined) expect(x.por, `ponto ${n}: quem excluiu primeiro`).toBe(beto.id);
      return idas();
    });
  });

  it('Interface: rev diferente da gravada: 409 gasto_mudou; corpo sem rev: 400; nada muda', async () => {
    const { viagem, ana, beto } = await dupla();
    const g = await lancar(ana, viagem, [ana, beto]);
    const r = await nadaMuda(() => apagar(ana, viagem, g.id, g.rev + 1));
    expect([r.status, r.json!.erro]).toEqual([409, 'gasto_mudou']);
    for (const c of [{}, { rev: '1' }, '{', undefined])
      exigir(await nadaMuda(() => ana.pedir('DELETE', G(viagem, g.id), c)), 400, 'corpo_invalido', JSON.stringify(c));
  });

  it('Interface: gasto inexistente, ou de outra viagem: 404', async () => {
    const [a, b] = [await dupla(), await dupla()];
    const g = await lancar(b.ana, b.viagem, [b.ana, b.beto]);
    exigir(await apagar(a.ana, a.viagem, UUID_FORA), 404, 'nao_encontrado');
    // A mesma pessoa nas duas viagens, com o gasto procurado na errada.
    await entrarPor(a.ana, a.viagem, b.ana);
    exigir(await nadaMuda(() => apagar(b.ana, a.viagem, g.id, g.rev)), 404, 'nao_encontrado');
    exigir(await apagar(b.ana, b.viagem, g.id, g.rev), 204);
  });
});

describe('G10: quem saiu e quem nunca esteve', () => {
  it('G10: ex-membro, mesmo envolvido, e estranho: 404 em todas as rotas, nada muda; sem sessão, 401', async () => {
    const { viagem, ana, beto } = await dupla();
    const g = await lancar(beto, viagem, [ana, beto]);
    await sair(viagem, beto);
    await gravarCotacao(dia());
    const rotas = (p: Pessoa) =>
      [
        ['GET', G(viagem), undefined],
        ['GET', `/api/viagens/${viagem}/cotacao?dia=${dia()}`, undefined],
        ['POST', G(viagem), corpo(p, [p])],
        ['DELETE', G(viagem, g.id), { rev: g.rev }],
      ] as const;
    for (const p of [beto, await pessoa('Estranho')])
      for (const [m, c, x] of rotas(p))
        exigir(await nadaMuda(() => p.pedir(m, c, x)), 404, 'nao_encontrado', `${p.nome} ${m} ${c}`);
    const sem = await pessoa('Sem');
    sem.cookies.clear();
    for (const [m, c, x] of rotas(ana)) exigir(await nadaMuda(() => sem.pedir(m, c, x)), 401, 'sem_sessao', m);
    for (const [m, c, x] of rotas(ana))
      exigir(await nadaMuda(() => ana.pedir(m, c, x, { 'X-Conta': beto.id })), 409, 'conta_mudou', m);
  });

  it('G10: ex-membro como pagador ou na divisão: 409 pessoa_saiu, nada gravado; quem volta pode entrar', async () => {
    const { viagem, ana, beto, caio } = await cena();
    await sair(viagem, beto);
    for (const extra of [
      { pagador: beto.id },
      { pessoas: [ana.id, beto.id] },
      { pessoas: [beto.id] },
      { pessoas: [ana.id, caio.id, beto.id] },
    ])
      exigir(
        await nadaMuda(() => postar(ana, viagem, corpo(ana, [ana, caio], extra))),
        409,
        'pessoa_saiu',
        JSON.stringify(extra),
      );
    await entrarPor(ana, viagem, beto);
    await lancar(ana, viagem, [ana, beto]);
  });

  it('G10: quem nunca foi da viagem, ou id inventado, não entra num gasto, e a resposta não diz se a conta existe', async () => {
    const { viagem, ana } = await dupla();
    const estranho = await pessoa('Estranho');
    const respostas = [];
    for (const id of [estranho.id, UUID_FORA])
      for (const extra of [{ pagador: id }, { pessoas: [ana.id, id] }]) {
        const r = await nadaMuda(() => postar(ana, viagem, corpo(ana, [ana], extra)));
        expect(r.status, r.texto).toBeGreaterThanOrEqual(400);
        expect(r.status, r.texto).toBeLessThan(500);
        respostas.push(`${r.status} ${r.texto}`);
      }
    expect(respostas.slice(0, 2)).toEqual(respostas.slice(2));
  });

  it('Esclarecido em 26/12: a lista só traz o ex-membro que está num gasto visível para quem pede', async () => {
    const { viagem, ana, beto, caio, duda } = await cena();
    await lancar(ana, viagem, [ana, beto]);
    await lancar(ana, viagem, [ana]);
    await sair(viagem, beto, duda);
    const nomes = async (p: Pessoa) =>
      (await ler(p, viagem)).pessoas.map((x) => `${x.nome} ${x.ativo ? 'ativo' : 'saiu'}`).sort();
    expect(await nomes(ana)).toEqual(['Ana ativo', 'Beto saiu', 'Caio ativo']);
    expect(await nomes(caio)).toEqual(['Ana ativo', 'Caio ativo']);
  });
});

it('Interface: cotação nenhuma é gravada por lançar, ler ou excluir', async () => {
  const { viagem, ana, beto } = await dupla();
  const pedidos = cambio();
  const g = await lancar(ana, viagem, [ana, beto]);
  await apagar(ana, viagem, g.id, g.rev);
  await ler(ana, viagem);
  expect([pedidos, await cotacoes()]).toEqual([[], []]);
});
