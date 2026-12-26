import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exigir, pessoa } from './f03-apoio';
import { entrarPor, instante, type Pessoa } from './f14-apoio';
import {
  type Acerto,
  apagar,
  cena,
  coerente,
  corpo,
  dia,
  dupla,
  type Gasto,
  lancar,
  ler,
  nadaMuda,
  postar,
  sair,
} from './f05-apoio';
import {
  AC,
  acertar,
  acertosNoBanco,
  corpoAcerto,
  desfazer,
  divida,
  marcar,
  repetirAcerto,
  saldos,
} from './f05-acertos-apoio';

// F05, PR 2, pela API: marcar como pago e desfazer (G17, G18, G20, G21, G22), com validação, permissão, reenvio e limite.
// Corridas: f05-acertos-corrida.test.ts; quem vê o quê, contas e excluir a viagem: f05-acertos-privacidade.test.ts.

vi.setConfig({ testTimeout: 60_000 });
beforeEach(async () => {
  await env.DB.prepare('DELETE FROM cotacao').run();
});

/** Beto deve £10,00 à Ana. */
async function devendo() {
  const c = await dupla();
  const gasto = await lancar(c.ana, c.viagem, [c.beto]);
  return { ...c, gasto };
}

describe('Marcar como pago', () => {
  it('Interface: 201 com o acerto inteiro, para quem deve e para quem recebe; os dois leem o mesmo, e o par fica quite', async () => {
    for (const lado of ['ana', 'beto'] as const) {
      const c = await devendo();
      const [antes, enviado] = [Date.now(), corpoAcerto(c.beto, c.ana)];
      const r = await marcar(c[lado], c.viagem, enviado);
      exigir(r, 201);
      expect(Object.keys(r.json!)).toEqual(['acerto']);
      const a = r.json!.acerto as Acerto;
      expect(a).toEqual({
        ...{ id: enviado.id, de: c.beto.id, para: c.ana.id, moeda: 'GBP', valor: 1000, dia: dia() },
        ...{ criadoPor: c[lado].id, criadoEm: a.criadoEm, cancelado: null },
      });
      expect(a.criadoEm).toBeGreaterThanOrEqual(antes - 1000);
      expect(a.criadoEm).toBeLessThanOrEqual(Date.now() + 1000);
      for (const p of [c.ana, c.beto]) {
        expect((await ler(p, c.viagem)).acertos).toEqual([a]);
        expect(await saldos(p, c.viagem)).toEqual({});
      }
    }
  });

  it('G18: a menor deixa o resto, a maior inverte a dívida, e cada acerto novo confere a dívida de agora', async () => {
    const { viagem, ana, beto } = await devendo();
    await acertar(beto, viagem, beto, ana, 400, 1000);
    expect(await divida(viagem, beto, ana)).toBe(600);
    await acertar(ana, viagem, beto, ana, 1000, 600);
    expect(await divida(viagem, beto, ana)).toBe(-400);
    exigir(await nadaMuda(() => marcar(beto, viagem, corpoAcerto(beto, ana, { dividaVista: 400 }))), 409);
    await acertar(ana, viagem, ana, beto, 400);
    expect(await divida(viagem, beto, ana)).toBe(0);
    await coerente(ana, viagem);
  });

  it('G18: a dívida pode passar do valor máximo de um acerto; paga-se em partes', async () => {
    const { viagem, ana, beto } = await dupla();
    const max = 99_999_999;
    for (let i = 0; i < 2; i++) await lancar(ana, viagem, [beto], { valor: max, total: max });
    const c = corpoAcerto(beto, ana, { valor: max + 1, dividaVista: 2 * max });
    exigir(await nadaMuda(() => marcar(beto, viagem, c)), 400, 'valor_invalido');
    await acertar(beto, viagem, beto, ana, max, 2 * max);
    await acertar(beto, viagem, beto, ana, max);
    expect(await saldos(ana, viagem)).toEqual({});
  });

  it('G19: dívida vista diferente, ao contrário ou já paga: 409 saldo_mudou com a de agora, nada gravado', async () => {
    const { viagem, ana, beto } = await devendo();
    const recusado = async (c: object, certa: number) => {
      for (const p of [ana, beto]) {
        const r = await nadaMuda(() => marcar(p, viagem, c));
        expect([r.status, r.json]).toEqual([409, { erro: 'saldo_mudou', divida: certa, moeda: 'GBP' }]);
      }
    };
    for (const dividaVista of [1, 999, 1001, 2000]) await recusado(corpoAcerto(beto, ana, { dividaVista }), 1000);
    await recusado(corpoAcerto(ana, beto), -1000);
    await acertar(ana, viagem, beto, ana);
    await recusado(corpoAcerto(beto, ana), 0);
  });

  it('Interface: valor e dívida fora do intervalo: 400 valor_invalido; nada gravado', async () => {
    const { viagem, ana, beto } = await devendo();
    for (const campo of ['valor', 'dividaVista'])
      for (const x of [0, -1, 1.5, '1000', null, undefined, ...(campo === 'valor' ? [100_000_000] : [])]) {
        const r = await nadaMuda(() => marcar(beto, viagem, corpoAcerto(beto, ana, { [campo]: x })));
        exigir(r, 400, 'valor_invalido', `${campo}: ${JSON.stringify(x)}`);
      }
  });

  it('P481: moedaVista ausente ou fora da lista, e corpo malformado: 400 corpo_invalido; nada gravado', async () => {
    const { viagem, ana, beto } = await devendo();
    for (const x of [undefined, null, 'USD', 'gbp', '', 1]) {
      const r = await nadaMuda(() => marcar(beto, viagem, corpoAcerto(beto, ana, { moedaVista: x })));
      exigir(r, 400, 'corpo_invalido', JSON.stringify(x));
    }
    for (const c of [
      '{',
      '[]',
      'null',
      undefined,
      corpoAcerto(beto, ana, { id: 'abc' }),
      corpoAcerto(beto, ana, { id: 7 }),
    ])
      exigir(await nadaMuda(() => marcar(beto, viagem, c)), 400, 'corpo_invalido', JSON.stringify(c));
  });

  it('P481: o mesmo número de dívida em outra moeda: 409 com a moeda nova; sem moeda nenhuma, moeda nula; nada gravado', async () => {
    const { viagem, ana, beto, gasto } = await devendo();
    for (const moedaVista of ['EUR', 'BRL']) {
      const r = await nadaMuda(() => marcar(beto, viagem, corpoAcerto(beto, ana, { moedaVista })));
      expect([r.status, r.json]).toEqual([409, { erro: 'saldo_mudou', divida: 1000, moeda: 'GBP' }]);
    }
    exigir(await apagar(ana, viagem, gasto.id, gasto.rev), 204);
    const semMoeda = await nadaMuda(() => marcar(beto, viagem, corpoAcerto(beto, ana)));
    expect([semMoeda.status, semMoeda.json]).toEqual([409, { erro: 'saldo_mudou', divida: 0, moeda: null }]);
    await lancar(ana, viagem, [beto], { moeda: 'EUR', moedaGrupo: 'EUR' });
    const r = await nadaMuda(() => marcar(beto, viagem, corpoAcerto(beto, ana)));
    expect([r.status, r.json]).toEqual([409, { erro: 'saldo_mudou', divida: 1000, moeda: 'EUR' }]);
    const certo = await marcar(beto, viagem, corpoAcerto(beto, ana, { moedaVista: 'EUR' }));
    exigir(certo, 201);
    expect(certo.json!.acerto).toMatchObject({ moeda: 'EUR', valor: 1000 });
  });
});

describe('Moeda do grupo e acerto (Desenho 1)', () => {
  it('Esclarecido em 26/12: o acerto valendo trava a moeda, mesmo sem gasto dividido; desfeito, ela fica livre', async () => {
    const { viagem, ana, beto, gasto } = await devendo();
    const a = await acertar(beto, viagem, beto, ana);
    exigir(await apagar(ana, viagem, gasto.id, gasto.rev), 204);
    expect(await coerente(ana, viagem)).toBe('GBP');
    const euro = { moeda: 'EUR', moedaGrupo: 'EUR' };
    const r = await nadaMuda(() => postar(ana, viagem, corpo(ana, [ana, beto], euro)));
    expect([r.status, r.json]).toEqual([409, { erro: 'moeda_do_grupo_mudou', moeda: 'GBP' }]);
    exigir(await desfazer(ana, viagem, a.id), 204);
    expect(await coerente(ana, viagem)).toBeNull();
    await lancar(ana, viagem, [ana, beto], euro);
    expect(await coerente(ana, viagem)).toBe('EUR');
  });
});

describe('Reenvio', () => {
  it('G18: o mesmo pedido: 200 com o mesmo acerto, uma linha, mesmo com a dívida mudada, a pessoa fora ou o acerto desfeito', async () => {
    const { viagem, ana, beto } = await devendo();
    const c = corpoAcerto(beto, ana);
    const primeiro = await marcar(ana, viagem, c);
    exigir(primeiro, 201);
    const deNovo = async (rotulo: string, extra: object = {}) => {
      const r = await nadaMuda(() => marcar(ana, viagem, { ...c, ...extra }), rotulo);
      exigir(r, 200, undefined, rotulo);
      return r.json;
    };
    expect(await deNovo('logo depois')).toEqual(primeiro.json);
    await lancar(ana, viagem, [beto], { valor: 70 });
    expect(await deNovo('dívida mudada')).toEqual(primeiro.json);
    expect(await deNovo('dívida e moeda não são reconferidas', { dividaVista: 5, moedaVista: 'BRL' })).toEqual(
      primeiro.json,
    );
    // Do outro lado do par, com o mesmo conteúdo: pela letra da spec, é o mesmo pedido.
    const doBeto = await nadaMuda(() => marcar(beto, viagem, c));
    exigir(doBeto, 200);
    expect(doBeto.json).toEqual(primeiro.json);
    await sair(viagem, beto);
    expect(await deNovo('a outra pessoa saiu')).toEqual(primeiro.json);
    exigir(await desfazer(ana, viagem, c.id), 204);
    expect(await deNovo('desfeito')).toEqual({
      acerto: {
        ...(primeiro.json!.acerto as Acerto),
        cancelado: { por: ana.id, em: expect.any(Number) as unknown as number },
      },
    });
    expect(await acertosNoBanco(viagem)).toHaveLength(1);
  });

  it('G18: o mesmo id com outro valor, sentido ou pessoa: 409 acerto_ja_salvo com o gravado, valendo ou desfeito', async () => {
    const { viagem, ana, beto, caio } = await cena();
    await lancar(ana, viagem, [beto]);
    await lancar(ana, viagem, [caio]);
    const a = await acertar(beto, viagem, beto, ana, 700, 1000);
    const conferir = async (gravado: Acerto) => {
      for (const [p, extra] of [
        [beto, { valor: 300, dividaVista: 300 }],
        [beto, { valor: 1000, dividaVista: 1000 }],
        [ana, { valor: 700, de: ana.id, para: beto.id }],
        [ana, { valor: 700, de: caio.id }],
      ] as const) {
        const r = await nadaMuda(() => marcar(p, viagem, corpoAcerto(beto, ana, { id: a.id, ...extra })));
        expect([r.status, r.json], JSON.stringify(extra)).toEqual([409, { erro: 'acerto_ja_salvo', acerto: gravado }]);
      }
    };
    await conferir(a);
    exigir(await desfazer(beto, viagem, a.id), 204);
    await conferir((await ler(beto, viagem)).acertos[0]!);
  });
});

describe('Desfazer', () => {
  it('G20: devolve o saldo, pelos dois lados; o desfeito continua na lista dos dois, com quem desfez', async () => {
    for (const lado of ['ana', 'beto'] as const) {
      const c = await devendo();
      const a = await acertar(c.beto, c.viagem, c.beto, c.ana);
      const antes = Date.now();
      exigir(await desfazer(c[lado], c.viagem, a.id), 204);
      expect(await divida(c.viagem, c.beto, c.ana)).toBe(1000);
      for (const p of [c.ana, c.beto]) {
        const [x, ...resto] = (await ler(p, c.viagem)).acertos;
        expect(resto).toEqual([]);
        expect({ ...x, cancelado: null }).toEqual(a);
        expect(x!.cancelado!.por).toBe(c[lado].id);
        expect(x!.cancelado!.em).toBeGreaterThanOrEqual(antes - 1000);
      }
      // Pode marcar de novo.
      await acertar(c.ana, c.viagem, c.beto, c.ana);
    }
  });

  it('G20: desfazer de novo, por qualquer um dos dois: 204, e fica o primeiro que desfez', async () => {
    const { viagem, ana, beto } = await devendo();
    const a = await acertar(beto, viagem, beto, ana);
    exigir(await desfazer(ana, viagem, a.id), 204);
    await instante();
    for (const p of [beto, ana, beto]) exigir(await nadaMuda(() => desfazer(p, viagem, a.id)), 204);
    expect((await ler(beto, viagem)).acertos[0]!.cancelado!.por).toBe(ana.id);
  });

  it('Interface: id inexistente, malformado ou de outra viagem: 404', async () => {
    const [a, b] = [await devendo(), await devendo()];
    const x = await acertar(b.beto, b.viagem, b.beto, b.ana);
    for (const id of [crypto.randomUUID(), 'abc', x.id])
      exigir(await desfazer(a.ana, a.viagem, id), 404, 'nao_encontrado');
    // A mesma pessoa nas duas viagens, com o acerto procurado na errada.
    await entrarPor(a.ana, a.viagem, b.ana);
    exigir(await nadaMuda(() => desfazer(b.ana, a.viagem, x.id)), 404, 'nao_encontrado');
  });
});

describe('G21: gasto novo ou excluído depois do acerto', () => {
  it('G21: só a diferença aparece, e o acerto não muda', async () => {
    const { viagem, ana, beto, gasto } = await devendo();
    const a = await acertar(beto, viagem, beto, ana);
    const novo = await lancar(ana, viagem, [ana, beto], { valor: 500 });
    expect(await divida(viagem, beto, ana)).toBe(250);
    exigir(await apagar(ana, viagem, gasto.id, gasto.rev), 204);
    expect(await divida(viagem, beto, ana)).toBe(-750);
    exigir(await apagar(ana, viagem, novo.id, novo.rev), 204);
    expect(await divida(viagem, beto, ana)).toBe(-1000);
    expect((await ler(beto, viagem)).acertos).toEqual([a]);
  });
});

describe('Quem pode', () => {
  it('G22: com quem saiu, o outro lado marca e desfaz, nos dois sentidos; quem saiu recebe 404', async () => {
    for (const betoDeve of [true, false]) {
      const { viagem, ana, beto } = await dupla();
      const [de, para] = betoDeve ? [beto, ana] : [ana, beto];
      await lancar(para, viagem, [de]);
      await sair(viagem, beto);
      exigir(await nadaMuda(() => marcar(beto, viagem, corpoAcerto(de, para))), 404, 'nao_encontrado');
      const a = await acertar(ana, viagem, de, para);
      expect(await saldos(ana, viagem)).toEqual({});
      exigir(await nadaMuda(() => desfazer(beto, viagem, a.id)), 404, 'nao_encontrado');
      exigir(await desfazer(ana, viagem, a.id), 204);
      expect(await saldos(ana, viagem)).toEqual({ [beto.id]: betoDeve ? 1000 : -1000 });
    }
  });

  it('Interface: a outra pessoa nunca foi da viagem, não existe ou é a própria: 404, tudo igual', async () => {
    const { viagem, ana } = await devendo();
    const estranho = await pessoa('Estranho');
    const textos = [];
    for (const id of [estranho.id, crypto.randomUUID(), ana.id])
      for (const [de, para] of [
        [{ id }, ana],
        [ana, { id }],
      ] as const) {
        const r = await nadaMuda(() => marcar(ana, viagem, corpoAcerto(de, para)));
        exigir(r, 404, 'nao_encontrado', id);
        textos.push(r.texto);
      }
    expect(new Set(textos).size).toBe(1);
  });

  it('G10: ex-membro e estranho: 404; sem sessão, 401; conta trocada, 409; nada muda', async () => {
    const { viagem, ana, beto } = await devendo();
    const a = await acertar(beto, viagem, beto, ana, 400, 1000);
    await sair(viagem, beto);
    const rotas = (p: Pessoa) =>
      [
        ['POST', AC(viagem), corpoAcerto(p, ana, { dividaVista: 600 })],
        ['DELETE', AC(viagem, a.id), undefined],
        ['GET', `/api/viagens/${viagem}/membros/${beto.id}/contas`, undefined],
      ] as const;
    for (const p of [beto, await pessoa('Estranho')])
      for (const [m, c, x] of rotas(p))
        exigir(await nadaMuda(() => p.pedir(m, c, x)), 404, 'nao_encontrado', `${m} ${c}`);
    const sem = await pessoa('Sem');
    sem.cookies.clear();
    for (const [m, c, x] of rotas(beto)) {
      exigir(await nadaMuda(() => sem.pedir(m, c, x)), 401, 'sem_sessao', m);
      exigir(await nadaMuda(() => ana.pedir(m, c, x, { 'X-Conta': beto.id })), 409, 'conta_mudou', m);
    }
  });
});

describe('Limite de 200', () => {
  it('Interface: o 201º recebe 409 limite_de_acertos, contando os desfeitos; o reenvio de um que já valeu passa', async () => {
    const { viagem, ana, beto } = await devendo();
    const c = corpoAcerto(beto, ana);
    exigir(await marcar(beto, viagem, c), 201);
    exigir(await desfazer(beto, viagem, c.id), 204);
    await repetirAcerto(viagem, c.id, 198);
    const ultimo = await acertar(ana, viagem, beto, ana, 1, 1000);
    expect(await acertosNoBanco(viagem)).toHaveLength(200);
    const cheia = () => marcar(beto, viagem, corpoAcerto(beto, ana, { dividaVista: 999 }));
    exigir(await nadaMuda(cheia), 409, 'limite_de_acertos');
    exigir(await desfazer(ana, viagem, ultimo.id), 204);
    exigir(
      await nadaMuda(() => marcar(beto, viagem, corpoAcerto(beto, ana))),
      409,
      'limite_de_acertos',
      'desfazer não abre vaga',
    );
    exigir(await nadaMuda(() => marcar(beto, viagem, c)), 200);
  });

  it('Interface: dois pares ao mesmo tempo na última vaga: um entra, o outro recebe limite_de_acertos', async () => {
    const { viagem, ana, beto, caio, duda } = await cena();
    await lancar(ana, viagem, [beto]);
    await lancar(caio, viagem, [duda]);
    const a = await acertar(ana, viagem, beto, ana);
    exigir(await desfazer(ana, viagem, a.id), 204);
    await repetirAcerto(viagem, a.id, 198);
    const rs = await Promise.all([
      marcar(beto, viagem, corpoAcerto(beto, ana)),
      marcar(duda, viagem, corpoAcerto(duda, caio)),
    ]);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(rs.find((r) => r.status === 409)!.json).toEqual({ erro: 'limite_de_acertos' });
    expect(await acertosNoBanco(viagem)).toHaveLength(200);
  });
});

describe('G17: sequências sorteadas, com semente fixa', () => {
  function sorteio(semente: number) {
    let s = semente;
    return (ate: number) => {
      s = (Math.imul(s, 1_103_515_245) + 12_345) & 0x7fffffff;
      return Math.floor((s / 0x80000000) * ate);
    };
  }
  for (const semente of [1, 2, 3])
    it(`G17 e G19, semente ${semente}: a dívida que o servidor aceita é a da tela e a da conta à parte; outra dá 409 com a certa; pagar tudo zera`, async () => {
      const n = sorteio(semente);
      const { viagem, ana, beto, caio, duda } = await cena();
      const todos = [ana, beto, caio, duda];
      const gastos: Gasto[] = [];
      const acertos: Acerto[] = [];
      /** Quanto `de` deve a `para`, refeito aqui do que foi aceito, sem `saldosPorPar`. */
      const certa = (de: Pessoa, para: Pessoa) => {
        let d = 0;
        for (const g of gastos) {
          if (g.pagador === para.id) d += g.partes[de.id] ?? 0;
          if (g.pagador === de.id) d -= g.partes[para.id] ?? 0;
        }
        for (const a of acertos) {
          if (a.de === de.id && a.para === para.id) d -= a.valor;
          if (a.de === para.id && a.para === de.id) d += a.valor;
        }
        return d;
      };
      const par = () => {
        const i = n(4);
        return [todos[i]!, todos[(i + 1 + n(3)) % 4]!] as const;
      };
      const pagar = async (a: Pessoa, b: Pessoa, valor?: number) => {
        const d = certa(a, b);
        const [de, para] = d >= 0 ? [a, b] : [b, a];
        const deve = Math.abs(d);
        const quem = n(2) ? de : para;
        expect(await divida(viagem, de, para), 'a tela e a conta à parte').toBe(deve);
        const moeda = (await ler(quem, viagem)).moeda;
        const pedir = (dividaVista: number, x: Pessoa, y: Pessoa) =>
          marcar(quem, viagem, corpoAcerto(x, y, { valor: valor ?? (deve || 1), dividaVista }));
        const errada = await pedir(deve + 1 + n(3), de, para);
        expect([errada.status, errada.json]).toEqual([409, { erro: 'saldo_mudou', divida: deve, moeda }]);
        if (deve === 0) return;
        const invertida = await pedir(deve, para, de);
        expect([invertida.status, invertida.json]).toEqual([409, { erro: 'saldo_mudou', divida: -deve, moeda }]);
        const r = await pedir(deve, de, para);
        exigir(r, 201, undefined, `${deve}`);
        acertos.push(r.json!.acerto as Acerto);
      };
      for (let passo = 0; passo < 40; passo++) {
        const op = n(10);
        if (op < 5 || gastos.length === 0) {
          const sorteados = todos.filter(() => n(2));
          const dividem = sorteados.length ? sorteados : [todos[n(4)]!];
          const g = await lancar(dividem[0]!, viagem, dividem, { pagador: todos[n(4)]!.id, valor: 1 + n(5000) });
          gastos.push(g);
        } else if (op === 5) {
          const [g] = gastos.splice(n(gastos.length), 1);
          exigir(
            await apagar(
              todos.find((p) => p.id === g!.criadoPor)!,
              viagem,
              g!.id,
              g!.rev,
            ),
            204,
          );
        } else if (op === 6 && acertos.length) {
          const [a] = acertos.splice(n(acertos.length), 1);
          const quem = n(2) ? a!.de : a!.para;
          exigir(
            await desfazer(
              todos.find((p) => p.id === quem)!,
              viagem,
              a!.id,
            ),
            204,
          );
        } else await pagar(...par(), n(3) === 0 ? undefined : 1 + n(4000));
        await coerente(ana, viagem, `passo ${passo}`);
      }
      for (let i = 0; i < 4; i++)
        for (let j = i + 1; j < 4; j++) if (certa(todos[i]!, todos[j]!) !== 0) await pagar(todos[i]!, todos[j]!);
      for (const p of todos) expect(await saldos(p, viagem), p.nome).toEqual({});
    });
});

it('Esclarecido em 26/12: a lista vem do mais novo ao mais antigo, com os desfeitos', async () => {
  const { viagem, ana, beto } = await devendo();
  const ids: string[] = [];
  for (const v of [100, 200, 300]) {
    ids.unshift((await acertar(beto, viagem, beto, ana, v, await divida(viagem, beto, ana))).id);
    await instante();
  }
  exigir(await desfazer(ana, viagem, ids[1]!), 204);
  for (const p of [ana, beto]) expect((await ler(p, viagem)).acertos.map((a) => a.id)).toEqual(ids);
});
