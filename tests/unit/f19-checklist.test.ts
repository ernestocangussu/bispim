import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import { exigir, pessoa } from './f03-apoio';
import { comEnv, comNoMeio, emCadaPonto } from './f05-apoio';
import { entrarPor, instante } from './f14-apoio';
import {
  adicionar,
  apagar,
  C,
  cena,
  desmarcar,
  encherItens,
  estado,
  ler,
  LIMITE,
  marcar,
  marcasNoBanco,
  mudar,
  nadaMuda,
  novo,
  pedirMarca,
  postar,
  sair,
  um,
  type Alcance,
} from './f19-apoio';

// F19, PR 1, pela API: C2 a C5, C8, C9, C15 e C20. Quem não pode ver (C6 e C7): f19-privacidade.test.ts.

vi.setConfig({ testTimeout: 60_000 });
const ALCANCES: Alcance[] = ['cada', 'grupo', 'eu'];

describe('Adicionar e ler', () => {
  it('C2: cada alcance entra na lista, na ordem de criação, com a forma da Interface', async () => {
    const { viagem, ana, beto } = await cena();
    const ids: string[] = [];
    for (const [a, t] of [
      ['grupo', 'Seguro'],
      ['cada', 'Passaporte'],
      ['eu', 'Remédio'],
      ['cada', 'Autorização'],
    ] as const) {
      ids.push(await adicionar(beto, viagem, a, t));
      await instante();
    }
    const base = { marcas: [], feitoPor: null, podeEditar: true };
    expect(await ler(beto, viagem)).toEqual([
      { id: ids[0], texto: 'Seguro', alcance: 'grupo', ...base },
      { id: ids[1], texto: 'Passaporte', alcance: 'cada', ...base },
      { id: ids[2], texto: 'Remédio', alcance: 'eu', ...base },
      { id: ids[3], texto: 'Autorização', alcance: 'cada', ...base },
    ]);
    expect((await ler(ana, viagem)).map((i) => i.texto)).toEqual(['Seguro', 'Passaporte', 'Autorização']);
  });

  it('C2: o texto é aparado; vazio, longo demais, com NUL ou que não é texto: 400, nada gravado', async () => {
    const { viagem, beto } = await cena();
    const id = await adicionar(beto, viagem, 'cada', '  Carta \n\n de   motorista ');
    expect((await um(beto, viagem, id)).texto).toBe('Carta de motorista');
    const familia = '👨‍👩‍👧‍👦';
    await adicionar(beto, viagem, 'cada', familia.repeat(40) + 'a'.repeat(80));
    for (const t of ['', '   \n ', 'a'.repeat(121), familia.repeat(40) + 'a'.repeat(81), 'a\0b']) {
      const r = await nadaMuda(() => postar(beto, viagem, novo('cada', t)));
      expect([r.status, r.json?.erro], JSON.stringify(t.slice(0, 20))).toEqual([400, 'texto_invalido']);
    }
    for (const t of [null, 7, ['a'], undefined])
      exigir(await nadaMuda(() => postar(beto, viagem, { ...novo('cada'), texto: t })), 400);
  });

  it('Interface: id que não é UUID, alcance desconhecido ou corpo que não é objeto: 400 corpo_invalido', async () => {
    const { viagem, beto } = await cena();
    for (const corpo of [
      { ...novo('cada'), id: 'abc' },
      { ...novo('cada'), id: undefined },
      { ...novo('cada'), alcance: 'todos' },
      { ...novo('cada'), alcance: undefined },
      [],
      'nada',
    ]) {
      const r = await nadaMuda(() => postar(beto, viagem, corpo));
      expect([r.status, r.json?.erro], JSON.stringify(corpo)).toEqual([400, 'corpo_invalido']);
    }
  });

  it('C15: repetido igual pela mesma pessoa: 200 com o id, sem duplicar', async () => {
    const { viagem, beto } = await cena();
    for (const a of ALCANCES) {
      const corpo = novo(a, 'Adaptador');
      exigir(await postar(beto, viagem, corpo), 201);
      const r = await nadaMuda(() => postar(beto, viagem, corpo));
      expect([r.status, r.json]).toEqual([200, { id: corpo.id }]);
    }
    expect(await ler(beto, viagem)).toHaveLength(3);
  });

  it('C15: dois envios iguais ao mesmo tempo gravam um só', async () => {
    const { viagem, beto } = await cena();
    const corpo = novo('cada');
    const rs = await Promise.all([postar(beto, viagem, corpo), postar(beto, viagem, corpo)]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(await ler(beto, viagem)).toHaveLength(1);
  });

  it('Interface e borda: o mesmo id com outro texto, alcance, autor ou viagem: 409 item_ja_salvo, sem o gravado', async () => {
    const { viagem, ana, beto } = await cena();
    const outra = await beto.criarViagem('Serra');
    for (const a of ALCANCES) {
      const corpo = novo(a, 'Segredo inventado');
      exigir(await postar(beto, viagem, corpo), 201);
      for (const [p, v, c] of [
        [beto, viagem, { ...corpo, texto: 'Outro' }],
        [beto, viagem, { ...corpo, alcance: a === 'eu' ? 'cada' : 'eu' }],
        [ana, viagem, corpo],
        [beto, outra, corpo],
      ] as const) {
        const r = await nadaMuda(() => postar(p, v, c));
        expect([r.status, r.texto]).toEqual([409, '{"erro":"item_ja_salvo"}']);
      }
    }
    expect(await ler(beto, outra)).toEqual([]);
  });

  it('Borda: numa viagem encerrada e numa de uma pessoa só, tudo funciona', async () => {
    const p = await pessoa('Solo');
    const viagem = await p.criarViagem('Passada', '2020-01-01', '2020-01-05');
    const ids: string[] = [];
    for (const a of ALCANCES) {
      ids.push(await adicionar(p, viagem, a));
      await instante();
    }
    for (const id of ids) await marcar(p, viagem, id);
    expect((await ler(p, viagem)).map((i) => [i.marcas, i.feitoPor?.id ?? null])).toEqual([
      [[p.id], null],
      [[], p.id],
      [[p.id], null],
    ]);
  });

  it('Interface: excluir a viagem apaga os itens e as marcas', async () => {
    const p = await pessoa('Solo');
    const viagem = await p.criarViagem();
    const ids: string[] = [];
    for (const a of ALCANCES) ids.push(await adicionar(p, viagem, a));
    for (const id of ids) await marcar(p, viagem, id);
    exigir(await p.excluir(viagem), 204);
    const e = await estado();
    expect(e.item.filter((i) => ids.includes(i.id as string))).toEqual([]);
    expect(e.marca.filter((m) => ids.includes(m.item_id as string))).toEqual([]);
  });
});

describe('C3: "Cada um"', () => {
  it('C3: a marca de um não muda a do outro; marcar ou desmarcar de novo não tem efeito', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const id = await adicionar(ana, viagem, 'cada');
    await marcar(ana, viagem, id);
    await marcar(beto, viagem, id);
    exigir(await nadaMuda(() => pedirMarca(beto, viagem, id, { marcada: true })), 200);
    for (const p of [ana, beto, caio]) {
      const i = await um(p, viagem, id);
      expect([[...i.marcas].sort(), i.feitoPor]).toEqual([[ana.id, beto.id].sort(), null]);
    }
    exigir(await desmarcar(beto, viagem, id), 200);
    exigir(await nadaMuda(() => desmarcar(beto, viagem, id)), 200);
    expect((await um(caio, viagem, id)).marcas).toEqual([ana.id]);
  });

  it('C3: "de" com o id de outra pessoa não tira a marca dela', async () => {
    const { viagem, ana, beto } = await cena();
    const id = await adicionar(ana, viagem, 'cada');
    await marcar(ana, viagem, id);
    await nadaMuda(() => desmarcar(beto, viagem, id, ana.id));
  });

  it('C3: quem entra depois falta; quem sai deixa de contar; quem volta recupera a marca', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const id = await adicionar(ana, viagem, 'cada');
    for (const p of [ana, beto, caio]) await marcar(p, viagem, id);
    const duda = await entrarPor(ana, viagem, await pessoa('Duda'));
    expect((await um(duda, viagem, id)).marcas).not.toContain(duda.id);
    await sair(viagem, beto);
    expect([...(await um(ana, viagem, id)).marcas].sort()).toEqual([ana.id, caio.id].sort());
    await instante();
    await entrarPor(ana, viagem, beto);
    for (const p of [ana, beto])
      expect([...(await um(p, viagem, id)).marcas].sort()).toEqual([ana.id, beto.id, caio.id].sort());
  });

  it('Interface: marcada que não é booleano: 400, nada gravado', async () => {
    const { viagem, ana } = await cena();
    for (const a of ALCANCES) {
      const id = await adicionar(ana, viagem, a);
      for (const corpo of [{}, { marcada: 'sim' }, { marcada: 1 }, { marcada: null }, []])
        exigir(await nadaMuda(() => pedirMarca(ana, viagem, id, corpo)), 400);
    }
  });
});

describe('C4 e C5: "Basta um"', () => {
  it('C4: uma marca vale para todos, com quem fez; a segunda pessoa recebe 200, e vale a primeira', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const id = await adicionar(ana, viagem, 'grupo');
    await marcar(beto, viagem, id);
    exigir(await nadaMuda(() => pedirMarca(caio, viagem, id, { marcada: true })), 200);
    for (const p of [ana, beto, caio]) {
      const i = await um(p, viagem, id);
      expect([i.marcas, i.feitoPor]).toEqual([[], { id: beto.id, nome: 'Beto', ativo: true }]);
    }
  });

  it('C4: duas pessoas ao mesmo tempo: as duas recebem 200, e fica uma marca só', async () => {
    const { viagem, ana, beto } = await cena();
    for (let i = 0; i < 5; i++) {
      const id = await adicionar(ana, viagem, 'grupo');
      const rs = await Promise.all([ana, beto].map((p) => pedirMarca(p, viagem, id, { marcada: true })));
      expect(rs.map((r) => r.status)).toEqual([200, 200]);
      expect(await marcasNoBanco(id)).toHaveLength(1);
    }
  });

  it('C4: outra pessoa marca em qualquer ponto do meio do pedido: os dois 200, e fica a dela', async () => {
    const { viagem, ana, beto } = await cena();
    let noMeio = 0;
    await emCadaPonto(async (n) => {
      const id = await adicionar(ana, viagem, 'grupo');
      const { e, idas } = comNoMeio(n, () => marcar(beto, viagem, id));
      exigir(await comEnv(ana, e, () => pedirMarca(ana, viagem, id, { marcada: true })), 200);
      const marcas = await marcasNoBanco(id);
      expect(marcas, `ponto ${n}`).toHaveLength(1);
      if (marcas[0] === beto.id) noMeio++;
      return idas();
    });
    expect(noMeio, 'pontos em que a marca do Beto entrou antes').toBeGreaterThan(0);
  });

  it('C4: qualquer membro desmarca, dizendo quem viu; sem marca, 200; sem "de", 400', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const id = await adicionar(ana, viagem, 'grupo');
    await marcar(beto, viagem, id);
    exigir(await nadaMuda(() => desmarcar(caio, viagem, id)), 400);
    exigir(await desmarcar(caio, viagem, id, beto.id), 200);
    expect((await um(ana, viagem, id)).feitoPor).toBeNull();
    exigir(await nadaMuda(() => desmarcar(caio, viagem, id, beto.id)), 200);
  });

  it('C4: quem fez sai da viagem: continua feito, com o nome, e outra pessoa ainda pode desmarcar', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const id = await adicionar(ana, viagem, 'grupo');
    await marcar(beto, viagem, id);
    await sair(viagem, beto);
    expect((await um(caio, viagem, id)).feitoPor).toEqual({ id: beto.id, nome: 'Beto', ativo: false });
    exigir(await nadaMuda(() => pedirMarca(ana, viagem, id, { marcada: true })), 200);
    exigir(await desmarcar(caio, viagem, id, beto.id), 200);
    expect((await um(ana, viagem, id)).feitoPor).toBeNull();
  });

  it('C5: a marca já é de outra pessoa: 409 marca_mudou, e ela fica', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const id = await adicionar(ana, viagem, 'grupo');
    await marcar(beto, viagem, id);
    for (const de of [ana.id, caio.id]) {
      const r = await nadaMuda(() => desmarcar(ana, viagem, id, de));
      expect([r.status, r.json?.erro]).toEqual([409, 'marca_mudou']);
    }
  });

  it('C5: a marca troca de dono em qualquer ponto do meio do pedido de desmarcar: a nova nunca se perde', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const vistos = new Set<number>();
    await emCadaPonto(async (n) => {
      const id = await adicionar(ana, viagem, 'grupo');
      await marcar(beto, viagem, id);
      let trocou = false;
      const { e, idas } = comNoMeio(n, async () => {
        exigir(await desmarcar(caio, viagem, id, beto.id), 200);
        await marcar(caio, viagem, id);
        trocou = true;
      });
      const r = await comEnv(ana, e, () => desmarcar(ana, viagem, id, beto.id));
      vistos.add(r.status);
      if (trocou) expect(await marcasNoBanco(id), `ponto ${n}, resposta ${r.status}`).toEqual([caio.id]);
      return idas();
    });
    expect([...vistos], 'em algum ponto, 409').toContain(409);
  });
});

describe('C8 e C9: editar e excluir', () => {
  it.each(['cada', 'grupo'] as const)(
    'C8: em %s, quem criou e o criador da viagem podem; outro membro recebe 403 e podeEditar falso',
    async (a) => {
      const { viagem, ana, beto, caio } = await cena();
      const id = await adicionar(beto, viagem, a, 'Visto');
      expect(await Promise.all([ana, beto, caio].map(async (p) => (await um(p, viagem, id)).podeEditar))).toEqual([
        true,
        true,
        false,
      ]);
      exigir(await nadaMuda(() => mudar(caio, viagem, id, 'Outro', 'Visto')), 403, 'sem_permissao');
      exigir(await nadaMuda(() => apagar(caio, viagem, id)), 403, 'sem_permissao');
      for (const [p, antes, depois] of [
        [beto, 'Visto', 'Visto novo'],
        [ana, 'Visto novo', 'Visto da Ana'],
      ] as const) {
        const r = await mudar(p, viagem, id, depois, antes);
        expect([r.status, r.json]).toEqual([200, { ok: true }]);
        expect((await um(caio, viagem, id)).texto).toBe(depois);
      }
      exigir(await apagar(ana, viagem, id), 204);
      const segundo = await adicionar(beto, viagem, a);
      exigir(await apagar(beto, viagem, segundo), 204);
      expect(await ler(caio, viagem)).toEqual([]);
    },
  );

  it('C8: transferida a viagem, vale o criador novo, e o antigo perde o poder sobre o item alheio', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const id = await adicionar(beto, viagem, 'cada', 'Visto');
    exigir(await ana.transferir(viagem, caio.id), 200);
    exigir(await nadaMuda(() => apagar(ana, viagem, id)), 403, 'sem_permissao');
    expect((await um(ana, viagem, id)).podeEditar).toBe(false);
    exigir(await mudar(caio, viagem, id, 'Visto novo', 'Visto'), 200);
  });

  it('C8: deixar de ser criador no meio do pedido: nada é gravado depois disso', async () => {
    for (const acao of ['editar', 'excluir'] as const) {
      const vistos = new Set<number>();
      await emCadaPonto(async (n) => {
        const { viagem, ana, beto, caio } = await cena();
        const id = await adicionar(beto, viagem, 'cada', 'Visto');
        let naTroca: unknown;
        const { e, idas } = comNoMeio(n, async () => {
          exigir(await ana.transferir(viagem, caio.id), 200);
          naTroca = (await estado()).item;
        });
        const fora = Object.assign(Object.create(ana) as typeof ana, {});
        const r = await comEnv(fora, e, () =>
          acao === 'editar' ? mudar(fora, viagem, id, 'Novo', 'Visto') : apagar(fora, viagem, id),
        );
        vistos.add(r.status);
        if (naTroca) expect((await estado()).item, `${acao}, ponto ${n}: ${r.status}`).toEqual(naTroca);
        return idas();
      });
      expect([...vistos], acao).toContain(403);
    }
  });

  it('Interface: "eu" é editado e excluído por quem criou; excluir apaga as marcas', async () => {
    const { viagem, beto } = await cena();
    const id = await adicionar(beto, viagem, 'eu', 'Remédio');
    await marcar(beto, viagem, id);
    exigir(await mudar(beto, viagem, id, 'Remédios', 'Remédio'), 200);
    expect(await um(beto, viagem, id)).toMatchObject({ texto: 'Remédios', marcas: [beto.id], podeEditar: true });
    exigir(await apagar(beto, viagem, id), 204);
    expect(await marcasNoBanco(id)).toEqual([]);
    exigir(await nadaMuda(() => apagar(beto, viagem, id)), 404, 'nao_encontrado');
  });

  it('C9: o texto mudou antes: 409 item_mudou com o texto de agora; as marcas continuam depois de editar', async () => {
    const { viagem, ana, beto } = await cena();
    const id = await adicionar(beto, viagem, 'cada', 'Visto');
    await marcar(beto, viagem, id);
    exigir(await mudar(ana, viagem, id, 'Visto da Ana', 'Visto'), 200);
    const r = await nadaMuda(() => mudar(beto, viagem, id, 'Visto do Beto', 'Visto'));
    expect(r.status).toBe(409);
    expect(r.json).toMatchObject({ erro: 'item_mudou', texto: 'Visto da Ana' });
    expect((await um(ana, viagem, id)).marcas).toEqual([beto.id]);
  });

  it('C9 e Desenho: a edição repetida depois de a resposta se perder dá o mesmo resultado', async () => {
    const { viagem, beto } = await cena();
    const id = await adicionar(beto, viagem, 'cada', 'Visto');
    exigir(await mudar(beto, viagem, id, 'Visto novo', 'Visto'), 200);
    exigir(await mudar(beto, viagem, id, 'Visto novo', 'Visto'), 200);
    expect((await um(beto, viagem, id)).texto).toBe('Visto novo');
  });

  it('C9: outra pessoa edita em qualquer ponto do meio do pedido: o texto dela nunca é coberto', async () => {
    const { viagem, ana, beto } = await cena();
    const vistos = new Set<number>();
    await emCadaPonto(async (n) => {
      const id = await adicionar(beto, viagem, 'cada', 'Visto');
      let editou = false;
      const { e, idas } = comNoMeio(n, async () => {
        const r = await mudar(ana, viagem, id, 'Da Ana', 'Visto');
        editou = r.status === 200;
      });
      const r = await comEnv(beto, e, () => mudar(beto, viagem, id, 'Do Beto', 'Visto'));
      vistos.add(r.status);
      if (editou) expect((await um(ana, viagem, id)).texto, `ponto ${n}: ${r.status}`).toBe('Da Ana');
      return idas();
    });
    expect([...vistos]).toContain(409);
  });

  it('C9: texto inválido ou sem "antes": 400, nada gravado', async () => {
    const { viagem, beto } = await cena();
    const id = await adicionar(beto, viagem, 'cada', 'Visto');
    for (const t of ['', '  ', 'a'.repeat(121), 'a\0b', 5])
      exigir(await nadaMuda(() => mudar(beto, viagem, id, t, 'Visto')), 400);
    for (const antes of [undefined, 5]) exigir(await nadaMuda(() => mudar(beto, viagem, id, 'Novo', antes)), 400);
  });

  it('Borda: item excluído em qualquer ponto do meio de marcar: 404 ou 200, sem marca solta', async () => {
    const { viagem, ana, beto } = await cena();
    const vistos = new Set<number>();
    await emCadaPonto(async (n) => {
      const id = await adicionar(ana, viagem, 'cada');
      const { e, idas } = comNoMeio(n, async () => exigir(await apagar(ana, viagem, id), 204));
      const r = await comEnv(beto, e, () => pedirMarca(beto, viagem, id, { marcada: true }));
      vistos.add(r.status);
      expect([200, 404], `ponto ${n}`).toContain(r.status);
      if (idas() >= n) expect(await marcasNoBanco(id), `ponto ${n}`).toEqual([]);
      return idas();
    });
    expect([...vistos]).toContain(404);
  });
});

describe('C20: tetos', () => {
  it('C20: 100 do grupo (cada mais grupo): o 101º é recusado; repetir um salvo ainda dá 200; "eu" não conta', async () => {
    const { viagem, ana, beto } = await cena();
    await encherItens(viagem, ana.id, 'cada', 60);
    await encherItens(viagem, beto.id, 'grupo', LIMITE - 61);
    const ultimo = novo('grupo', 'O centésimo');
    exigir(await postar(beto, viagem, ultimo), 201);
    for (const a of ['cada', 'grupo'] as const) {
      const r = await nadaMuda(() => postar(ana, viagem, novo(a)));
      expect([r.status, r.json?.erro], a).toEqual([409, 'limite_de_itens']);
    }
    exigir(await nadaMuda(() => postar(beto, viagem, ultimo)), 200);
    await adicionar(ana, viagem, 'eu');
    exigir(await apagar(beto, viagem, ultimo.id), 204);
    await adicionar(ana, viagem, 'cada');
    expect(await ler(ana, viagem)).toHaveLength(LIMITE + 1);
  });

  it('C20 e C6: 100 de "só eu" são de uma pessoa e de uma viagem: não contam para mais ninguém nem para o grupo', async () => {
    const { viagem, ana, beto } = await cena();
    await encherItens(viagem, beto.id, 'eu', LIMITE);
    const r = await nadaMuda(() => postar(beto, viagem, novo('eu')));
    expect([r.status, r.json?.erro]).toEqual([409, 'limite_de_itens']);
    await adicionar(ana, viagem, 'eu');
    await adicionar(ana, viagem, 'cada');
    await adicionar(beto, viagem, 'grupo');
    await adicionar(beto, await beto.criarViagem('Serra'), 'eu');
  });

  it.each(['cada', 'eu'] as const)('C20: com 99 em %s, dois envios juntos: só um entra', async (a) => {
    const { viagem, ana } = await cena();
    await encherItens(viagem, ana.id, a, LIMITE - 1);
    const rs = await Promise.all([postar(ana, viagem, novo(a)), postar(ana, viagem, novo(a))]);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await ler(ana, viagem)).toHaveLength(LIMITE);
  });

  it('C20: a 100ª vaga é tomada em qualquer ponto do meio do pedido: nunca passa de 100', async () => {
    const vistos = new Set<number>();
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto } = await cena();
      await encherItens(viagem, ana.id, 'cada', LIMITE - 1);
      const { e, idas } = comNoMeio(n, async () => void (await postar(beto, viagem, novo('grupo'))));
      vistos.add((await comEnv(ana, e, () => postar(ana, viagem, novo('cada')))).status);
      expect((await ler(ana, viagem)).length, `ponto ${n}`).toBe(LIMITE);
      return idas();
    });
    expect([...vistos]).toContain(409);
  });
});

it('Interface: a rota do checklist confere o X-Conta, como as outras', async () => {
  const { viagem, ana, beto } = await cena();
  const id = await adicionar(ana, viagem, 'cada');
  for (const [metodo, caminho, corpo] of [
    ['GET', C(viagem), undefined],
    ['POST', C(viagem), novo('cada')],
    ['PUT', `${C(viagem, id)}/marca`, { marcada: true }],
    ['PATCH', C(viagem, id), { texto: 'Novo', antes: 'Passaporte' }],
    ['DELETE', C(viagem, id), undefined],
  ] as const) {
    for (const conta of [beto.id, null])
      exigir(
        await nadaMuda(() => ana.pedir(metodo, caminho, corpo, { 'X-Conta': conta })),
        409,
        'conta_mudou',
        `${metodo} com X-Conta ${conta ? 'de outro' : 'ausente'}`,
      );
    if (metodo !== 'GET') {
      const r = await nadaMuda(() => ana.pedir(metodo, caminho, corpo, { Origin: 'https://outro.exemplo.test' }));
      expect(r.status, `${metodo} de outra origem`).toBe(403);
    }
  }
  expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM checklist_marca WHERE item_id = ?').bind(id).first('n')).toBe(
    0,
  );
});
