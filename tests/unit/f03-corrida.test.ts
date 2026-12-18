import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import {
  bytesAleatorios,
  cenario,
  chavesD1,
  chavesKV,
  criarReserva,
  emLotes,
  enviar,
  envCom,
  kvCom,
  linhaAnexo,
  linhaReserva,
  MIB,
  pessoa,
  semOrfaoNovo,
  type Env,
} from './f03-apoio';

// F03, C11 com a corrida forçada (P85): uma barreira no `put` do KV (costura de src/worker/arquivos.ts) segura cada
// envio até que todos tenham chegado ao KV. Chegar ao `put` quer dizer que o envio passou pela leitura prévia de
// permissão e limites; como nenhum INSERT acontece antes de a barreira abrir, todos passam por ela com a mesma vaga
// livre. Quem decide é a condição do INSERT. Sem a barreira, os pedidos poderiam correr um depois do outro.

vi.setConfig({ testTimeout: 120_000 });

/** Barreira para `n` envios. Falha com mensagem clara se nem todos chegarem ao KV em `limiteMs`. */
function barreira(n: number, limiteMs = 15_000) {
  let chegaram = 0;
  let abrir!: () => void;
  const aberta = new Promise<void>((ok) => (abrir = ok));
  let relogio: ReturnType<typeof setTimeout> | undefined;
  let estourou: Promise<never> | undefined;
  return {
    get chegaram() {
      return chegaram;
    },
    async esperar(): Promise<void> {
      chegaram++;
      if (chegaram >= n) {
        clearTimeout(relogio);
        abrir();
      }
      estourou ??= new Promise<never>((_, nao) => {
        relogio = setTimeout(
          () => nao(new Error(`barreira: só ${chegaram} de ${n} envios chegaram ao KV (a leitura prévia recusou?)`)),
          limiteMs,
        );
      });
      estourou.catch(() => {});
      await Promise.race([aberta, estourou]);
    },
  };
}

async function comBarreira(n: number, extra: Record<string, unknown> = {}) {
  const b = barreira(n);
  const e: Env = envCom(
    kvCom({}, () => b.esperar()),
    extra,
  );
  const c = await cenario(e);
  const reserva = await criarReserva(c.autor, c.viagem);
  return { ...c, reserva, b, e };
}

describe('C11 (P85): limites com a corrida forçada no put do KV', () => {
  it('C11: 10 anexos por reserva, 3 envios presos juntos no KV para a última vaga → 201, 409, 409; sem órfão', async () => {
    const c = await comBarreira(3);
    await emLotes(Array.from({ length: 9 }, () => linhaAnexo(c.viagem, c.reserva, c.autor.id)));
    const antes = await chavesKV();
    const rs = await Promise.all(
      [0, 1, 2].map((i) => enviar(i === 1 ? c.criador : c.autor, c.viagem, c.reserva, `${i}.pdf`, bytesAleatorios(30))),
    );
    expect(c.b.chegaram, 'os 3 envios passaram pela leitura prévia').toBe(3);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    for (const r of rs.filter((x) => x.status === 409)) expect(r.json).toEqual({ erro: 'limite_de_anexos' });
    expect(await chavesD1('reserva_id = ?', c.reserva)).toHaveLength(10);
    await semOrfaoNovo(antes);
    expect((await chavesKV()).length - antes.length).toBe(1);
  });

  it('C11: 300 anexos por viagem, 2 envios presos juntos no KV para a última vaga → 201 e 409; sem órfão', async () => {
    const c = await comBarreira(2);
    const reservas = Array.from({ length: 30 }, () => crypto.randomUUID());
    await emLotes(reservas.map((id) => linhaReserva(c.viagem, c.autor.id, id)));
    // 299 no total com a reserva do cenário vazia: 29 reservas com 10 e uma com 9.
    await emLotes(
      reservas.flatMap((id, k) =>
        Array.from({ length: k === 29 ? 9 : 10 }, () => linhaAnexo(c.viagem, id, c.autor.id)),
      ),
    );
    const antes = await chavesKV();
    const rs = await Promise.all(
      [0, 1].map((i) => enviar(c.autor, c.viagem, c.reserva, `${i}.pdf`, bytesAleatorios(30))),
    );
    expect(c.b.chegaram).toBe(2);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(rs.find((r) => r.status === 409)!.json).toEqual({ erro: 'limite_de_anexos' });
    expect(await chavesD1('viagem_id = ?', c.viagem)).toHaveLength(300);
    await semOrfaoNovo(antes);
    expect((await chavesKV()).length - antes.length).toBe(1);
  });

  it('C11: 200 MiB por viagem, 2 envios presos juntos no KV que só cabem um → 201 e 409 espaco_da_viagem; sem órfão', async () => {
    const c = await comBarreira(2);
    const outra = await criarReserva(c.autor, c.viagem, { titulo: 'Cheia' });
    await linhaAnexo(c.viagem, outra, c.autor.id, 200 * MIB - 100).run();
    const antes = await chavesKV();
    const rs = await Promise.all(
      [0, 1].map((i) => enviar(c.autor, c.viagem, c.reserva, `${i}.pdf`, bytesAleatorios(60))),
    );
    expect(c.b.chegaram).toBe(2);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(rs.find((r) => r.status === 409)!.json).toEqual({ erro: 'espaco_da_viagem' });
    await semOrfaoNovo(antes);
    expect((await chavesKV()).length - antes.length).toBe(1);
  });

  it('C11: ANEXOS_MAX_MB (150), 2 envios presos juntos no KV que só cabem um → 201 e 507 espaco_esgotado; sem órfão', async () => {
    const b = barreira(2);
    const e = envCom(
      kvCom({}, () => b.esperar()),
      { ANEXOS_MAX_MB: 150 },
    );
    const dono = await pessoa('Dono', e);
    const cheia = await dono.criarViagem('Enchimento');
    const rc = await criarReserva(dono, cheia);
    const c = await cenario(e);
    const reserva = await criarReserva(c.autor, c.viagem);
    const { s } = (await env.DB.prepare('SELECT COALESCE(SUM(tamanho), 0) AS s FROM anexo').first<{ s: number }>())!;
    await linhaAnexo(cheia, rc, dono.id, 150 * MIB - s - 100, 'enchimento-corrida').run();
    try {
      const antes = await chavesKV();
      const rs = await Promise.all(
        [0, 1].map((i) => enviar(c.autor, c.viagem, reserva, `${i}.pdf`, bytesAleatorios(60))),
      );
      expect(b.chegaram).toBe(2);
      expect(rs.map((r) => r.status).sort()).toEqual([201, 507]);
      expect(rs.find((r) => r.status === 507)!.json).toEqual({ erro: 'espaco_esgotado' });
      await semOrfaoNovo(antes);
      expect((await chavesKV()).length - antes.length).toBe(1);
    } finally {
      await env.DB.prepare("DELETE FROM anexo WHERE chave = 'enchimento-corrida'").run();
    }
  });
});
