import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exigir } from './f03-apoio';
import type { Pessoa } from './f14-apoio';
import {
  type Acerto,
  apagar,
  coerente,
  comEnv,
  comNoMeio,
  corpo,
  dupla,
  emCadaPonto,
  type Gasto,
  lancar,
  ler,
  postar,
} from './f05-apoio';
import { acertar, acertosNoBanco, corpoAcerto, desfazer, divida, marcar, outroAparelho } from './f05-acertos-apoio';

// F05, PR 2, pela API: o acerto com outro pedido no meio, em cada ida ao banco (G19, G18, G20, P481 e a moeda do grupo).

vi.setConfig({ testTimeout: 60_000 });
beforeEach(async () => {
  await env.DB.prepare('DELETE FROM cotacao').run();
});

/** Beto deve £10,00 à Ana. */
async function devendo() {
  const c = await dupla();
  return { ...c, gasto: await lancar(c.ana, c.viagem, [c.beto]) };
}
type Devendo = Awaited<ReturnType<typeof devendo>>;
const EURO = { moeda: 'EUR', moedaGrupo: 'EUR' };

describe('G19: os dois lados marcam o mesmo pagamento', () => {
  it('G19: ao mesmo tempo: um entra, o outro recebe saldo_mudou com zero, e fica um acerto', async () => {
    for (let i = 0; i < 12; i++) {
      const { viagem, ana, beto } = await devendo();
      const quem = i % 2 ? [ana, beto] : [beto, ana];
      const rs = await Promise.all(quem.map((p) => marcar(p, viagem, corpoAcerto(beto, ana))));
      expect(rs.map((r) => r.status).sort(), `rodada ${i}`).toEqual([201, 409]);
      expect(rs.find((r) => r.status === 409)!.json).toEqual({ erro: 'saldo_mudou', divida: 0, moeda: 'GBP' });
      expect(await acertosNoBanco(viagem)).toHaveLength(1);
      expect(await divida(viagem, beto, ana)).toBe(0);
    }
  });

  it('G19: um em cada ponto do meio do outro: nunca entram os dois', async () => {
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto } = await devendo();
      let meio = 0;
      const { e, idas } = comNoMeio(
        n,
        async () => void (meio = (await marcar(ana, viagem, corpoAcerto(beto, ana))).status),
      );
      const r = await comEnv(beto, e, () => marcar(beto, viagem, corpoAcerto(beto, ana)));
      if (meio) expect([meio, r.status].sort(), `ponto ${n}: ${r.texto}`).toEqual([201, 409]);
      expect(await acertosNoBanco(viagem), `ponto ${n}`).toHaveLength(1);
      expect(await divida(viagem, beto, ana)).toBe(0);
      return idas();
    });
  });
});

describe('G19: algo muda antes de confirmar', () => {
  const euroIgual = async ({ viagem, ana, beto, gasto }: Devendo) => {
    exigir(await apagar(ana, viagem, gasto.id, gasto.rev), 204);
    await lancar(ana, viagem, [beto], EURO);
  };
  const CASOS: [string, (c: Devendo) => Promise<unknown>, { divida: number; moeda: string | null }][] = [
    ['um gasto novo', (c) => lancar(c.beto, c.viagem, [c.ana], { valor: 300 }), { divida: 700, moeda: 'GBP' }],
    ['o único gasto excluído', (c) => apagar(c.ana, c.viagem, c.gasto.id, c.gasto.rev), { divida: 0, moeda: null }],
    [
      'um acerto menor do outro lado',
      (c) => acertar(c.ana, c.viagem, c.beto, c.ana, 1, 1000),
      { divida: 999, moeda: 'GBP' },
    ],
    ['P481: o mesmo número em outra moeda', euroIgual, { divida: 1000, moeda: 'EUR' }],
  ];
  for (const [nome, mudar, agora] of CASOS)
    it(`G19: ${nome}, em cada ponto do meio: com a dívida já mudada, 409 e nada gravado`, async () => {
      let recusados = 0;
      await emCadaPonto(async (n) => {
        const c = await devendo();
        const enviado = corpoAcerto(c.beto, c.ana);
        let mudouAntes = false;
        const { e, idas } = comNoMeio(n, async () => {
          const jaGravou = (await acertosNoBanco(c.viagem)).some((a) => a.id === enviado.id);
          if (jaGravou) return;
          await mudar(c);
          mudouAntes = true;
        });
        const r = await comEnv(c.beto, e, () => marcar(c.beto, c.viagem, enviado));
        const gravou = (await acertosNoBanco(c.viagem)).some((a) => a.id === enviado.id);
        expect(gravou, `ponto ${n}: ${r.texto}`).toBe(!mudouAntes);
        if (mudouAntes) {
          recusados++;
          expect([r.status, r.json], `ponto ${n}`).toEqual([409, { erro: 'saldo_mudou', ...agora }]);
        } else exigir(r, 201, undefined, `ponto ${n}`);
        await coerente(c.ana, c.viagem, `ponto ${n}`);
        return idas();
      });
      expect(recusados, 'pontos em que a mudança chegou antes').toBeGreaterThan(0);
    });
});

describe('G18 e G20: o mesmo pedido em dobro', () => {
  it('G18: o mesmo POST ao mesmo tempo, ou em cada ponto do meio do primeiro: uma linha, e os dois dão certo', async () => {
    const { viagem, ana, beto } = await devendo();
    const c = corpoAcerto(beto, ana);
    const rs = await Promise.all([1, 2, 3].map(() => marcar(beto, viagem, c)));
    expect(rs.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    await emCadaPonto(async (n) => {
      const x = await devendo();
      const enviado = corpoAcerto(x.beto, x.ana);
      const outro = await outroAparelho(x.beto);
      let meio = 0;
      const { e, idas } = comNoMeio(n, async () => void (meio = (await marcar(outro, x.viagem, enviado)).status));
      const r = await comEnv(x.beto, e, () => marcar(x.beto, x.viagem, enviado));
      if (meio) expect([meio, r.status].sort(), `ponto ${n}: ${r.texto}`).toEqual([200, 201]);
      expect(await acertosNoBanco(x.viagem), `ponto ${n}`).toHaveLength(1);
      return idas();
    });
  });

  it('G18: o mesmo id com outro valor em cada ponto do meio: um grava, o outro recebe acerto_ja_salvo com o gravado', async () => {
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto } = await devendo();
      const enviado = corpoAcerto(beto, ana);
      const outro = await outroAparelho(beto);
      let meio: { status: number; json: unknown } | undefined;
      const { e, idas } = comNoMeio(n, async () => void (meio = await marcar(outro, viagem, { ...enviado, valor: 5 })));
      const r = await comEnv(beto, e, () => marcar(beto, viagem, enviado));
      const [gravado, ...resto] = (await ler(ana, viagem)).acertos;
      expect(resto, `ponto ${n}`).toEqual([]);
      if (meio) {
        expect([meio.status, r.status].sort(), `ponto ${n}: ${r.texto}`).toEqual([201, 409]);
        const recusa = meio.status === 409 ? meio.json : r.json;
        expect(recusa, `ponto ${n}`).toEqual({ erro: 'acerto_ja_salvo', acerto: gravado });
      }
      return idas();
    });
  });

  it('G20: os dois desfazendo, um em cada ponto do meio do outro: 204 nos dois, e fica o primeiro', async () => {
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto } = await devendo();
      const a = await acertar(beto, viagem, beto, ana);
      let primeiro: Acerto['cancelado'] = null;
      const { e, idas } = comNoMeio(n, async () => {
        exigir(await desfazer(beto, viagem, a.id), 204);
        primeiro = (await ler(beto, viagem)).acertos[0]!.cancelado;
      });
      exigir(await comEnv(ana, e, () => desfazer(ana, viagem, a.id)), 204, undefined, `ponto ${n}`);
      if (primeiro) expect((await ler(ana, viagem)).acertos[0]!.cancelado, `ponto ${n}`).toEqual(primeiro);
      expect(await divida(viagem, beto, ana)).toBe(1000);
      return idas();
    });
  });
});

describe('A moeda do grupo com acerto no meio (Desenho 1)', () => {
  /** O único gasto já saiu, e só o acerto segura a moeda. */
  async function soAcerto() {
    const c = await devendo();
    const a = await acertar(c.beto, c.viagem, c.beto, c.ana);
    exigir(await apagar(c.ana, c.viagem, c.gasto.id, c.gasto.rev), 204);
    return { ...c, a };
  }
  const euro = (p: Pessoa, c: { viagem: string; ana: Pessoa; beto: Pessoa }) =>
    postar(p, c.viagem, corpo(p, [c.ana, c.beto], EURO));

  it('G3: um acerto em cada ponto do meio da exclusão do único gasto: a moeda fica a do acerto', async () => {
    await emCadaPonto(async (n) => {
      const c = await devendo();
      const { e, idas } = comNoMeio(n, async () => void (await marcar(c.beto, c.viagem, corpoAcerto(c.beto, c.ana))));
      exigir(await comEnv(c.ana, e, () => apagar(c.ana, c.viagem, c.gasto.id, c.gasto.rev)), 204);
      await coerente(c.ana, c.viagem, `ponto ${n}`);
      return idas();
    });
  });

  it('G3: um gasto em euro em cada ponto do meio do desfazer: nunca ficam duas moedas', async () => {
    await emCadaPonto(async (n) => {
      const c = await soAcerto();
      const { e, idas } = comNoMeio(n, async () => void (await euro(c.beto, c)));
      exigir(await comEnv(c.ana, e, () => desfazer(c.ana, c.viagem, c.a.id)), 204);
      await coerente(c.ana, c.viagem, `ponto ${n}`);
      return idas();
    });
  });

  it('G3: o desfazer em cada ponto do meio de um gasto em euro: nunca ficam duas moedas', async () => {
    await emCadaPonto(async (n) => {
      const c = await soAcerto();
      const { e, idas } = comNoMeio(n, async () => exigir(await desfazer(c.ana, c.viagem, c.a.id), 204));
      const r = await comEnv(c.beto, e, () => euro(c.beto, c));
      expect([201, 409], `ponto ${n}: ${r.texto}`).toContain(r.status);
      const moeda = await coerente(c.ana, c.viagem, `ponto ${n}`);
      if (r.status === 201) expect((r.json!.gasto as Gasto).moedaTotal).toBe(moeda);
      return idas();
    });
  });
});
