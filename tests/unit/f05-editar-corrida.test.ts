import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exigir } from './f03-apoio';
import type { Pessoa } from './f14-apoio';
import {
  apagar,
  cena,
  coerente,
  comEnv,
  comNoMeio,
  corpo,
  corpoDe,
  dupla,
  editar,
  emCadaPonto,
  type Gasto,
  historicoInteiro,
  lancar,
  mudar,
  noBanco,
  postar,
  sair,
  umGasto,
  voltar,
} from './f05-apoio';
import { divida, outroAparelho } from './f05-acertos-apoio';

// F05, PR 3, pela API: editar, excluir e restaurar com outro pedido no meio, em cada ida ao banco (G26, G29, G3, G15b). Uma só
// mudança vale por `rev`, e o banco fica coerente: gasto, partes e versões.

vi.setConfig({ testTimeout: 60_000 });
beforeEach(async () => {
  await env.DB.prepare('DELETE FROM cotacao').run();
});

/** £10,00 da Ana, que o Beto pagou: os dois podem mudar. */
async function dosDois() {
  const c = await dupla();
  return { ...c, gasto: await lancar(c.ana, c.viagem, [c.ana, c.beto], { pagador: c.beto.id }) };
}
const daAna = (g: Gasto, ana: Pessoa) => corpoDe(g, { descricao: 'Da Ana', valor: 101, total: 101, pessoas: [ana.id] });
const doBeto = (g: Gasto) => corpoDe(g, { descricao: 'Do Beto', valor: 9999, total: 9999 });

/** O que o banco guarda é uma das duas edições, inteira. */
async function umaInteira(ana: Pessoa, viagem: string, id: string, rotulo: string) {
  const g = await umGasto(ana, viagem, id);
  const esperado = g.descricao === 'Da Ana' ? [101, 1] : g.descricao === 'Do Beto' ? [9999, 2] : [1000, 2];
  expect([g.total, Object.keys(g.partes).length], rotulo).toEqual(esperado);
  await coerente(ana, viagem, rotulo);
  return g;
}

describe('G26: duas edições da mesma versão', () => {
  it('G26: ao mesmo tempo: uma vale, a outra recebe 409 com o gasto de agora, e fica uma versão', async () => {
    for (let i = 0; i < 12; i++) {
      const { viagem, ana, beto, gasto } = await dosDois();
      const pedir = [
        () => mudar(ana, viagem, gasto.id, daAna(gasto, ana)),
        () => mudar(beto, viagem, gasto.id, doBeto(gasto)),
      ];
      if (i % 2) pedir.reverse();
      const rs = await Promise.all(pedir.map((f) => f()));
      expect(rs.map((r) => r.status).sort(), `rodada ${i}`).toEqual([200, 409]);
      const g = await umaInteira(ana, viagem, gasto.id, `rodada ${i}`);
      expect(rs.find((r) => r.status === 200)!.json).toEqual({ gasto: g });
      expect(rs.find((r) => r.status === 409)!.json).toEqual({ erro: 'gasto_mudou', gasto: g });
      expect(await historicoInteiro(gasto.id)).toEqual(['editou']);
    }
  });

  it('G26: uma em cada ponto do meio da outra: nunca valem as duas, nem o total de uma com as partes da outra', async () => {
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto, gasto } = await dosDois();
      let meio = 0;
      const { e, idas } = comNoMeio(
        n,
        async () => void (meio = (await mudar(beto, viagem, gasto.id, doBeto(gasto))).status),
      );
      const r = await comEnv(ana, e, () => mudar(ana, viagem, gasto.id, daAna(gasto, ana)));
      const g = await umaInteira(ana, viagem, gasto.id, `ponto ${n}`);
      if (meio) expect([meio, r.status].sort(), `ponto ${n}: ${r.texto}`).toEqual([200, 409]);
      if (r.status === 409) expect(r.json, `ponto ${n}`).toEqual({ erro: 'gasto_mudou', gasto: g });
      expect(await historicoInteiro(gasto.id, `ponto ${n}`)).toEqual(['editou']);
      return idas();
    });
  });

  it('G26: a mesma edição ao mesmo tempo, ou em cada ponto do meio dela: 200 nas duas, uma versão', async () => {
    for (let i = 0; i < 6; i++) {
      const { viagem, ana, gasto } = await dosDois();
      const c = daAna(gasto, ana);
      const rs = await Promise.all([1, 2, 3].map(() => mudar(ana, viagem, gasto.id, c)));
      expect(rs.map((r) => r.status)).toEqual([200, 200, 200]);
      expect(await historicoInteiro(gasto.id)).toEqual(['editou']);
    }
    await emCadaPonto(async (n) => {
      const { viagem, ana, gasto } = await dosDois();
      const c = daAna(gasto, ana);
      const outro = await outroAparelho(ana);
      const { e, idas } = comNoMeio(n, async () => exigir(await mudar(outro, viagem, gasto.id, c), 200));
      exigir(await comEnv(ana, e, () => mudar(ana, viagem, gasto.id, c)), 200, undefined, `ponto ${n}`);
      expect(await historicoInteiro(gasto.id, `ponto ${n}`)).toEqual(['editou']);
      await umaInteira(ana, viagem, gasto.id, `ponto ${n}`);
      return idas();
    });
  });
});

describe('G26 e G29: editar, excluir e restaurar um no meio do outro', () => {
  it('G26: a exclusão em cada ponto do meio da edição: ou edita e a exclusão recusa, ou exclui e a edição mostra o excluído', async () => {
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto, gasto } = await dosDois();
      let meio = 0;
      const { e, idas } = comNoMeio(
        n,
        async () => void (meio = (await apagar(beto, viagem, gasto.id, gasto.rev)).status),
      );
      const r = await comEnv(ana, e, () => mudar(ana, viagem, gasto.id, daAna(gasto, ana)));
      const g = await umaInteira(ana, viagem, gasto.id, `ponto ${n}`);
      if (meio === 204) expect(r.json, `ponto ${n}`).toEqual({ erro: 'gasto_mudou', gasto: g });
      else exigir(r, 200, undefined, `ponto ${n}`);
      expect(g.excluido !== null, `ponto ${n}`).toBe(meio === 204);
      expect(await historicoInteiro(gasto.id, `ponto ${n}`)).toHaveLength(1);
      return idas();
    });
  });

  it('G26: a edição em cada ponto do meio da exclusão: nunca some uma edição que quem excluiu não viu', async () => {
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto, gasto } = await dosDois();
      let meio = 0;
      const { e, idas } = comNoMeio(
        n,
        async () => void (meio = (await mudar(beto, viagem, gasto.id, doBeto(gasto))).status),
      );
      const r = await comEnv(ana, e, () => apagar(ana, viagem, gasto.id, gasto.rev));
      const g = await umaInteira(ana, viagem, gasto.id, `ponto ${n}`);
      if (meio === 200) exigir({ ...r, json: { erro: r.json?.erro } }, 409, 'gasto_mudou', `ponto ${n}`);
      else exigir(r, 204, undefined, `ponto ${n}`);
      expect(g.excluido !== null, `ponto ${n}`).toBe(r.status === 204);
      expect(await historicoInteiro(gasto.id, `ponto ${n}`)).toHaveLength(1);
      return idas();
    });
  });

  it('G29: os dois restaurando, um em cada ponto do meio do outro: uma versão, e o outro vê o gasto de volta', async () => {
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto, gasto } = await dosDois();
      exigir(await apagar(ana, viagem, gasto.id, gasto.rev), 204);
      let meio = 0;
      const { e, idas } = comNoMeio(
        n,
        async () => void (meio = (await voltar(beto, viagem, gasto.id, gasto.rev + 1)).status),
      );
      const r = await comEnv(ana, e, () => voltar(ana, viagem, gasto.id, gasto.rev + 1));
      if (meio) expect([meio, r.status].sort(), `ponto ${n}: ${r.texto}`).toEqual([200, 409]);
      expect(await umGasto(ana, viagem, gasto.id), `ponto ${n}`).toEqual({ ...gasto, rev: gasto.rev + 2 });
      expect(await historicoInteiro(gasto.id, `ponto ${n}`)).toEqual(['excluiu', 'restaurou']);
      return idas();
    });
  });
});

describe('G3: a moeda do grupo com edição e restauração no meio', () => {
  const EURO = { moeda: 'EUR', moedaGrupo: 'EUR' };

  it('G3 e G25: um dividido em euro em cada ponto do meio do só meu que vira dividido em libra: nunca ficam duas moedas', async () => {
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto } = await dupla();
      const so = await lancar(ana, viagem, [ana]);
      let meio = 0;
      const { e, idas } = comNoMeio(
        n,
        async () => void (meio = (await postar(beto, viagem, corpo(beto, [ana, beto], EURO))).status),
      );
      const r = await comEnv(ana, e, () =>
        mudar(ana, viagem, so.id, corpoDe(so, { pessoas: [ana.id, beto.id], moedaGrupo: 'GBP' })),
      );
      const moeda = await coerente(ana, viagem, `ponto ${n}`);
      if (meio) expect([200, 201], `ponto ${n}`).toContain(Math.min(meio, r.status));
      if (meio === 201) expect(r.json, `ponto ${n}`).toEqual({ erro: 'moeda_do_grupo_mudou', moeda });
      await historicoInteiro(so.id, `ponto ${n}`);
      return idas();
    });
  });

  it('G29: um dividido em euro em cada ponto do meio da restauração do único em libra: nunca ficam duas moedas', async () => {
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto } = await dupla();
      const g = await lancar(ana, viagem, [ana, beto]);
      exigir(await apagar(ana, viagem, g.id, g.rev), 204);
      let meio = 0;
      const { e, idas } = comNoMeio(
        n,
        async () => void (meio = (await postar(beto, viagem, corpo(beto, [ana, beto], EURO))).status),
      );
      const r = await comEnv(ana, e, () => voltar(ana, viagem, g.id, g.rev + 1));
      const moeda = await coerente(ana, viagem, `ponto ${n}`);
      if (meio === 201) expect(r.json, `ponto ${n}`).toEqual({ erro: 'moeda_do_grupo_mudou', moeda });
      else exigir(r, 200, undefined, `ponto ${n}`);
      await historicoInteiro(g.id, `ponto ${n}`);
      return idas();
    });
  });

  it('G3: o único dividido virando só meu em cada ponto do meio de outro em euro: nunca ficam duas moedas', async () => {
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto } = await dupla();
      const g = await lancar(ana, viagem, [ana, beto]);
      const { e, idas } = comNoMeio(n, async () => void (await editar(ana, viagem, g, { pessoas: [ana.id] })));
      const r = await comEnv(beto, e, () => postar(beto, viagem, corpo(beto, [ana, beto], EURO)));
      expect([201, 409], `ponto ${n}: ${r.texto}`).toContain(r.status);
      await coerente(ana, viagem, `ponto ${n}`);
      return idas();
    });
  });
});

describe('G28 e G15b: quem sai e a viagem que some', () => {
  it('G28: a pessoa acrescentada sai em cada ponto do meio da edição: ou entrou antes de sair, ou pessoa_saiu e nada muda', async () => {
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto, caio } = await cena();
      const g = await lancar(ana, viagem, [ana, beto]);
      let saiu = false;
      const { e, idas } = comNoMeio(n, async () => {
        await sair(viagem, caio);
        saiu = true;
      });
      const r = await comEnv(ana, e, () => mudar(ana, viagem, g.id, corpoDe(g, { pessoas: [ana.id, caio.id] })));
      if (saiu) exigir(r, 409, 'pessoa_saiu', `ponto ${n}`);
      else exigir(r, 200, undefined, `ponto ${n}`);
      expect(await historicoInteiro(g.id, `ponto ${n}`)).toHaveLength(saiu ? 0 : 1);
      await coerente(ana, viagem, `ponto ${n}`);
      return idas();
    });
  });

  for (const [nome, preparar, agir] of [
    [
      'a restauração',
      async (ana: Pessoa, viagem: string, g: Gasto) => exigir(await apagar(ana, viagem, g.id, g.rev), 204),
      (p: Pessoa, viagem: string, g: Gasto) => voltar(p, viagem, g.id, g.rev + 1),
    ],
    [
      'a edição que abre a dívida',
      async (ana: Pessoa, viagem: string, g: Gasto, beto: Pessoa) => {
        // Quite: o Beto pagou o mesmo tanto.
        await lancar(beto, viagem, [ana, beto]);
        expect(await divida(viagem, beto, ana)).toBe(0);
        void g;
      },
      (p: Pessoa, viagem: string, g: Gasto) => mudar(p, viagem, g.id, corpoDe(g, { valor: 5000, total: 5000 })),
    ],
  ] as const)
    it(`G15b: ${nome} em cada ponto do meio da exclusão da viagem: nunca some uma viagem com dívida aberta`, async () => {
      await emCadaPonto(async (n) => {
        const { viagem, ana, beto } = await dupla();
        const g = await lancar(ana, viagem, [ana, beto]);
        await preparar(ana, viagem, g, beto);
        await sair(viagem, beto);
        const outro = await outroAparelho(ana);
        let meio = 0;
        const { e, idas } = comNoMeio(n, async () => void (meio = (await agir(outro, viagem, g)).status));
        const r = await comEnv(ana, e, () => ana.excluir(viagem));
        if (meio === 200) exigir(r, 409, 'ha_saldo_aberto', `ponto ${n}`);
        else exigir(r, 204, undefined, `ponto ${n}: ${meio}`);
        expect((await noBanco(viagem)).length > 0, `ponto ${n}`).toBe(meio === 200);
        return idas();
      }, 1);
    });
});
