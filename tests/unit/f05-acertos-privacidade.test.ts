import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Resposta } from './aparelho';
import { exigir, pessoa } from './f03-apoio';
import type { Pessoa } from './f14-apoio';
import { cena, comEnv, comNoMeio, dupla, emCadaPonto, G, lancar, ler, nadaMuda, sair } from './f05-apoio';
import { acertar, contas, corpoAcerto, desfazer, marcar, outroAparelho, saldos } from './f05-acertos-apoio';

// F05, PR 2, pela API: ninguém fora do par percebe o acerto (G8), as contas de quem sai (G22) e a trava da viagem (G23).

vi.setConfig({ testTimeout: 60_000 });
beforeEach(async () => {
  await env.DB.prepare('DELETE FROM cotacao').run();
});

/** Tudo o que distingue uma resposta de outra. */
const inteira = (r: Resposta) => ({
  status: r.status,
  texto: r.texto,
  cabecalhos: [...r.cabecalhos].filter(([k]) => !/^(date|x-request-id|cf-ray|server-timing)$/.test(k)).sort(),
});

describe('G8: o acerto alheio', () => {
  it('G8: marcar e desfazer entre dois não muda nada do que os outros leem, nem a criadora; os dois do par veem', async () => {
    const { viagem, ana, beto, caio, duda } = await cena();
    await lancar(ana, viagem, [ana, beto, caio, duda]);
    await lancar(beto, viagem, [caio]);
    const oQueLe = async (p: Pessoa) => [
      (await p.pedir('GET', G(viagem))).texto,
      (await p.abrir(viagem)).texto,
      (await p.pedir('GET', '/api/viagens')).texto,
    ];
    const deFora = async () => [await oQueLe(ana), await oQueLe(duda)];
    const antes = await deFora();
    const a = await acertar(caio, viagem, caio, beto);
    expect(await deFora(), 'marcado').toEqual(antes);
    for (const p of [beto, caio]) expect((await ler(p, viagem)).acertos).toEqual([a]);
    exigir(await desfazer(beto, viagem, a.id), 204);
    expect(await deFora(), 'desfeito').toEqual(antes);
  });

  it('G8: marcar entre dois outros, com a dívida certa ou errada: 404 igual ao de quem não existe, também para a criadora', async () => {
    const { viagem, ana, beto, caio, duda } = await cena();
    await lancar(beto, viagem, [caio]);
    for (const p of [ana, duda]) {
      const nada = inteira(
        await marcar(p, viagem, corpoAcerto({ id: crypto.randomUUID() }, { id: crypto.randomUUID() })),
      );
      expect(nada.status).toBe(404);
      for (const dividaVista of [1000, 5])
        for (const [de, para] of [
          [caio, beto],
          [beto, caio],
        ] as const)
          expect(inteira(await nadaMuda(() => marcar(p, viagem, corpoAcerto(de, para, { dividaVista }))))).toEqual(
            nada,
          );
    }
  });

  it('G8: desfazer o alheio, valendo ou desfeito: igual, em tudo, ao id que não existe', async () => {
    const { viagem, ana, beto, caio, duda } = await cena();
    await lancar(beto, viagem, [caio]);
    const a = await acertar(caio, viagem, caio, beto);
    for (let i = 0; i < 2; i++) {
      for (const p of [ana, duda]) {
        const nada = inteira(await desfazer(p, viagem, crypto.randomUUID()));
        expect(nada.status).toBe(404);
        expect(inteira(await nadaMuda(() => desfazer(p, viagem, a.id)))).toEqual(nada);
      }
      exigir(await desfazer(beto, viagem, a.id), 204);
    }
  });

  it('G8 e Interface: marcar com o id de um acerto alheio, desta ou de outra viagem: 409 acerto_ja_salvo, sem o acerto', async () => {
    const [c, fora] = [await cena(), await dupla()];
    await lancar(c.beto, c.viagem, [c.caio]);
    await lancar(c.ana, c.viagem, [c.beto]);
    await lancar(fora.ana, fora.viagem, [fora.beto]);
    const alheio = await acertar(c.caio, c.viagem, c.caio, c.beto);
    const deFora = await acertar(fora.beto, fora.viagem, fora.beto, fora.ana);
    for (const { id } of [alheio, deFora]) {
      const r = await nadaMuda(() => marcar(c.ana, c.viagem, corpoAcerto(c.beto, c.ana, { id })));
      expect([r.status, r.texto]).toEqual([409, '{"erro":"acerto_ja_salvo"}']);
    }
  });

  it('Esclarecido em 26/12: "pessoas" traz o ex-membro que só está num acerto visível, e só para quem o vê', async () => {
    const { viagem, ana, beto, caio } = await cena();
    await lancar(beto, viagem, [caio]);
    await acertar(caio, viagem, caio, beto);
    await sair(viagem, caio);
    // Sem gasto nenhum: só o acerto prende o Caio à lista.
    await env.DB.prepare('DELETE FROM gasto WHERE viagem_id = ?').bind(viagem).run();
    const lida = await ler(beto, viagem);
    expect(lida.gastos).toEqual([]);
    expect(lida.pessoas).toContainEqual({ id: caio.id, nome: 'Caio', ativo: false });
    expect((await ler(ana, viagem)).pessoas.map((p) => p.nome).sort()).toEqual(['Ana', 'Beto', 'Duda']);
  });
});

describe('G22: GET /membros/:userId/contas', () => {
  it('G22: verdadeiro só com par aberto com outro que não a criadora; segue acerto, desfazer e quem saiu; só o booleano no corpo', async () => {
    const { viagem, ana, beto, caio, duda } = await cena();
    const conferir = async (certo: Record<string, boolean>, rotulo: string) => {
      for (const p of [beto, caio, duda]) {
        if (!(p.nome in certo)) continue;
        const r = await nadaMuda(() => contas(ana, viagem, p.id));
        expect([r.status, r.texto], `${rotulo}: ${p.nome}`).toEqual([200, `{"abertasComOutros":${certo[p.nome]}}`]);
      }
    };
    await conferir({ Beto: false, Caio: false, Duda: false }, 'sem gastos');
    await lancar(ana, viagem, [ana, beto]);
    await lancar(duda, viagem, [duda]);
    await conferir({ Beto: false, Caio: false, Duda: false }, 'só com a criadora, e um só seu');
    await lancar(beto, viagem, [caio]);
    await conferir({ Beto: true, Caio: true, Duda: false }, 'Caio deve a Beto');
    const a = await acertar(caio, viagem, caio, beto);
    await conferir({ Beto: false, Caio: false, Duda: false }, 'acertado');
    exigir(await desfazer(caio, viagem, a.id), 204);
    await conferir({ Beto: true, Caio: true, Duda: false }, 'desfeito');
    await sair(viagem, caio);
    await conferir({ Beto: true, Duda: false }, 'com quem saiu');
  });

  it('G22: dívida em círculo conta, mesmo com a soma de cada um em zero', async () => {
    const { viagem, ana, beto, caio, duda } = await cena();
    await lancar(beto, viagem, [caio]);
    await lancar(caio, viagem, [duda]);
    await lancar(duda, viagem, [beto]);
    for (const p of [beto, caio, duda])
      expect((await contas(ana, viagem, p.id)).json).toEqual({ abertasComOutros: true });
  });

  it('G22: quem não é a criadora, sobre si mesma, sobre quem saiu, de fora ou inexistente: 404', async () => {
    const { viagem, ana, beto, caio, duda } = await cena();
    await lancar(beto, viagem, [caio]);
    await sair(viagem, duda);
    const estranho = await pessoa('Estranho');
    for (const [p, id] of [
      [beto, caio.id],
      [beto, beto.id],
      [beto, ana.id],
      [ana, ana.id],
      [ana, duda.id],
      [ana, estranho.id],
      [ana, crypto.randomUUID()],
      [duda, beto.id],
      [estranho, beto.id],
    ] as const)
      exigir(await contas(p, viagem, id), 404, 'nao_encontrado', `${p.nome} sobre ${id}`);
  });

  it('G22: sair e remover com par aberto não impede, e a dívida continua para o outro lado', async () => {
    const { viagem, ana, beto, caio } = await cena();
    await lancar(ana, viagem, [beto, caio]);
    exigir(await beto.sair(viagem), 204);
    exigir(await ana.remover(viagem, caio.id), 204);
    expect(await saldos(ana, viagem)).toEqual({ [beto.id]: 500, [caio.id]: 500 });
  });
});

describe('G23: excluir a viagem', () => {
  /** Beto deve £10,00 à criadora e já saiu. */
  async function devendo() {
    const c = await dupla();
    await lancar(c.ana, c.viagem, [c.beto]);
    await sair(c.viagem, c.beto);
    return c;
  }
  const sumiu = async (viagem: string) => {
    for (const t of ['acerto', 'gasto'])
      expect((await env.DB.prepare(`SELECT id FROM ${t} WHERE viagem_id = ?`).bind(viagem).all()).results, t).toEqual(
        [],
      );
  };

  it('G23: acertada, sai com tudo; a menor, a maior ou desfeita, volta a travar', async () => {
    const { viagem, ana, beto } = await devendo();
    const travada = async (rotulo: string) =>
      exigir(await nadaMuda(() => ana.excluir(viagem)), 409, 'ha_saldo_aberto', rotulo);
    await travada('sem acerto');
    const menor = await acertar(ana, viagem, beto, ana, 999, 1000);
    await travada('falta 1 centavo');
    exigir(await desfazer(ana, viagem, menor.id), 204);
    const maior = await acertar(ana, viagem, beto, ana, 1001, 1000);
    await travada('1 centavo a mais');
    exigir(await desfazer(ana, viagem, maior.id), 204);
    const certo = await acertar(ana, viagem, beto, ana);
    exigir(await desfazer(ana, viagem, certo.id), 204);
    await travada('desfeito');
    await acertar(ana, viagem, beto, ana);
    exigir(await ana.excluir(viagem), 204);
    await sumiu(viagem);
  });

  it('G23: o desfazer em cada ponto do meio da exclusão: ou a viagem sai inteira, ou fica com a dívida', async () => {
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto } = await devendo();
      const a = await acertar(ana, viagem, beto, ana);
      const outro = await outroAparelho(ana);
      let desfez = 0;
      const { e, idas } = comNoMeio(n, async () => void (desfez = (await desfazer(outro, viagem, a.id)).status));
      const r = await comEnv(ana, e, () => ana.excluir(viagem));
      if (desfez === 204) exigir(r, 409, 'ha_saldo_aberto', `ponto ${n}`);
      else {
        expect([0, 404], `ponto ${n}`).toContain(desfez);
        exigir(r, 204, undefined, `ponto ${n}`);
        await sumiu(viagem);
      }
      return idas();
    });
  });

  it('G23: a exclusão da viagem em cada ponto do meio do desfazer: nunca some uma viagem com dívida aberta', async () => {
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto } = await devendo();
      const a = await acertar(ana, viagem, beto, ana);
      const outro = await outroAparelho(ana);
      let excluir = 0;
      const { e, idas } = comNoMeio(n, async () => void (excluir = (await outro.excluir(viagem)).status));
      const r = await comEnv(ana, e, () => desfazer(ana, viagem, a.id));
      expect([204, 404], `ponto ${n}: ${r.texto}`).toContain(r.status);
      if (excluir === 204) await sumiu(viagem);
      else expect(await saldos(ana, viagem), `ponto ${n}`).toEqual({ [beto.id]: 1000 });
      return idas();
    });
  });
});
