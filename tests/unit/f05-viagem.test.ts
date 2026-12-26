import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exigir, pessoa } from './f03-apoio';
import type { Pessoa } from './f14-apoio';
import {
  apagar,
  cena,
  comEnv,
  comNoMeio,
  corpo,
  dupla,
  emCadaPonto,
  lancar,
  nadaMuda,
  noBanco,
  postar,
  sair,
} from './f05-apoio';

// F05, PR 1, G15b, pela API: a viagem com dívida aberta da criadora não é excluída, em nenhuma ordem; sem ela, tudo sai
// junto. A tela do /admin: tests/e2e/f05-admin.spec.ts.

vi.setConfig({ testTimeout: 60_000 });
beforeEach(async () => {
  await env.DB.prepare('DELETE FROM cotacao').run();
});

const recusada = async (p: Pessoa, viagem: string, rotulo = '') =>
  exigir(await nadaMuda(() => p.excluir(viagem), rotulo), 409, 'ha_saldo_aberto', rotulo);
const semNada = async (viagem: string) => {
  const { results } = await env.DB.prepare(
    'SELECT g.id FROM gasto g WHERE g.viagem_id = ? UNION ALL SELECT p.gasto_id FROM gasto_parte p LEFT JOIN gasto g ON g.id = p.gasto_id WHERE g.id IS NULL',
  )
    .bind(viagem)
    .all();
  expect(results).toEqual([]);
};

describe('G15b: a trava', () => {
  it('G15b: a criadora deve, ou alguém deve a ela: 409, nada apagado; excluído o gasto, a viagem sai com tudo', async () => {
    for (const credora of [true, false]) {
      const { viagem, ana, beto } = await dupla();
      const [paga, outro] = credora ? [ana, beto] : [beto, ana];
      const g = await lancar(ana, viagem, [outro], { pagador: paga.id, valor: 1 });
      await sair(viagem, beto);
      await recusada(ana, viagem, credora ? 'credora' : 'devedora');
      if (!credora) continue;
      exigir(await apagar(ana, viagem, g.id, g.rev), 204);
      exigir(await ana.excluir(viagem), 204);
      await semNada(viagem);
    }
  });

  it('G15b: quite com cada um: pode excluir, e os gastos de todos somem', async () => {
    const { viagem, ana, beto, caio, duda } = await cena();
    await lancar(ana, viagem, [ana, beto], { valor: 1000 });
    await lancar(beto, viagem, [ana, beto], { valor: 1000 });
    await lancar(ana, viagem, [ana]);
    // Caio e Duda se devem: a criadora não vê, e não trava.
    await lancar(caio, viagem, [caio, duda]);
    await sair(viagem, beto, caio, duda);
    expect(await noBanco(viagem)).toHaveLength(4);
    exigir(await ana.excluir(viagem), 204);
    await semNada(viagem);
  });

  it('G15b: dívida em círculo não passa: ninguém tem saldo na soma, mas cada par está aberto', async () => {
    const { viagem, ana, beto, caio, duda } = await cena();
    await lancar(ana, viagem, [beto]);
    await lancar(beto, viagem, [caio]);
    await lancar(caio, viagem, [ana]);
    await sair(viagem, beto, caio, duda);
    await recusada(ana, viagem);
  });

  it('G15b: por 1 centavo de diferença num par já trava', async () => {
    const { viagem, ana, beto } = await dupla();
    await lancar(ana, viagem, [beto], { valor: 1000 });
    await lancar(beto, viagem, [ana], { valor: 1001 });
    await sair(viagem, beto);
    await recusada(ana, viagem);
  });

  it('G15b: a dívida que trava é a da criadora de agora', async () => {
    const { viagem, ana, beto, caio, duda } = await cena();
    await lancar(ana, viagem, [ana, beto]);
    exigir(await ana.transferir(viagem, caio.id), 200);
    await sair(viagem, ana, beto, duda);
    exigir(await caio.excluir(viagem), 204);
    await semNada(viagem);
  });

  it('G15b: quem não pode excluir a viagem recebe o mesmo de antes, sem saber da dívida', async () => {
    const { viagem, ana, beto } = await dupla();
    await lancar(ana, viagem, [ana, beto]);
    exigir(await nadaMuda(() => beto.excluir(viagem)), 403, 'sem_permissao');
    exigir(await nadaMuda(() => ana.excluir(viagem)), 409, 'ha_outros_membros');
    await sair(viagem, beto);
    exigir(await nadaMuda(() => beto.excluir(viagem)), 404, 'nao_encontrado');
    const estranho = await pessoa('Estranho');
    exigir(await nadaMuda(() => estranho.excluir(viagem)), 404, 'nao_encontrado');
  });
});

describe('G15b: o gasto que entra no mesmo instante', () => {
  /** Se o gasto entrou, a viagem fica e o gasto está nela; se a viagem saiu, o gasto não entrou nem deixou resto. */
  async function conferir(viagem: string, gasto: number, excluir: number, rotulo: string) {
    const existe = !!(await env.DB.prepare('SELECT 1 FROM viagem WHERE id = ?').bind(viagem).first());
    expect(existe, `${rotulo}: a viagem, com resposta ${excluir}`).toBe(excluir !== 204);
    expect([201, 404], `${rotulo}: o gasto`).toContain(gasto);
    if (gasto === 201) {
      expect(excluir, `${rotulo}: o gasto entrou, e a dívida está aberta`).toBe(409);
      expect(await noBanco(viagem), rotulo).toHaveLength(1);
    } else await semNada(viagem);
  }

  it('G15b: o gasto e a saída de quem o lançou, em cada ponto do meio da exclusão', async () => {
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto } = await dupla();
      let gasto = 0;
      const { e, idas } = comNoMeio(n, async () => {
        gasto = (await postar(beto, viagem, corpo(beto, [ana, beto]))).status;
        if (gasto === 201) await sair(viagem, beto);
      });
      const r = await comEnv(ana, e, () => ana.excluir(viagem));
      if (gasto) await conferir(viagem, gasto, r.status, `ponto ${n}`);
      return idas();
    });
  });

  it('G15b: a saída e a exclusão da viagem, em cada ponto do meio do lançamento', async () => {
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto } = await dupla();
      let excluir = 0;
      // Beto lança por um aparelho e sai por outro.
      const outro = await pessoa('Aparelho');
      outro.id = beto.id;
      outro.cookies.clear();
      for (const [k, v] of beto.cookies) outro.cookies.set(k, v);
      const { e, idas } = comNoMeio(n, async () => {
        await sair(viagem, outro);
        excluir = (await ana.excluir(viagem)).status;
      });
      const r = await comEnv(beto, e, () => postar(beto, viagem, corpo(beto, [ana, beto])));
      expect(r.status, `ponto ${n}: ${r.texto}`).toBeLessThan(500);
      if (excluir) await conferir(viagem, r.status, excluir, `ponto ${n}`);
      return idas();
    });
  });

  it('G15b: os três pedidos soltos ao mesmo tempo, em toda ordem de saída', async () => {
    for (let i = 0; i < 18; i++) {
      const { viagem, ana, beto } = await dupla();
      const s: Record<string, number> = {};
      const pedidos = [
        async () => void (s.gasto = (await postar(beto, viagem, corpo(beto, [ana, beto]))).status),
        async () => void (s.sair = (await beto.sair(viagem)).status),
        async () => void (s.excluir = (await ana.excluir(viagem)).status),
      ];
      const ordem = [
        [0, 1, 2],
        [0, 2, 1],
        [1, 0, 2],
        [1, 2, 0],
        [2, 0, 1],
        [2, 1, 0],
      ][i % 6]!;
      await Promise.all(ordem.map((k) => pedidos[k]!()));
      await conferir(viagem, s.gasto!, s.excluir!, `rodada ${i}: ${JSON.stringify(s)}`);
    }
  });

  it('G15b: a exclusão do gasto no meio da exclusão da viagem não deixa nada pela metade', async () => {
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto } = await dupla();
      const g = await lancar(ana, viagem, [ana, beto]);
      await sair(viagem, beto);
      const { e, idas } = comNoMeio(n, async () => exigir(await apagar(ana, viagem, g.id, g.rev), 204));
      const r = await comEnv(ana, e, () => ana.excluir(viagem));
      expect([204, 409], `ponto ${n}: ${r.texto}`).toContain(r.status);
      if (r.status === 204) await semNada(viagem);
      else expect((await ana.abrir(viagem)).status).toBe(200);
      return idas();
    });
  });
});
