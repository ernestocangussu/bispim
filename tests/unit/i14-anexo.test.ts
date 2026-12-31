import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import {
  baixar,
  bytesAleatorios,
  cenario,
  chavesD1,
  chavesKV,
  criarReserva,
  enviar,
  envCom,
  exigir,
  lista,
  viaApp,
} from './f03-apoio';

// I14, PR 2, pela API: K1 (P541), o envio de anexo em que a resposta do banco se perde. O banco é o de verdade, embrulhado:
// o comando que grava a linha roda (ou não) e, em seguida, a chamada lança erro, como numa conexão que cai.

vi.setConfig({ testTimeout: 60_000 });

const GRAVA_ANEXO = /\binsert\s+(or\s+\w+\s+)?into\s+["`]?anexo["`]?[\s(]/i;
const EXECUTAR = ['run', 'all', 'first', 'raw'];

interface Falha {
  /** O comando roda antes de a resposta se perder. */
  grava: boolean;
  /** Depois da perda, toda consulta falha também. */
  releituraFalha: boolean;
}

/** Banco em que a resposta da gravação do anexo se perde, uma vez. `linhas` são as que havia no banco logo após a perda. */
function bancoQuePerde(f: Falha) {
  const real = env.DB;
  const visto = { perdidas: 0, linhas: [] as string[], consultasDepois: 0 };
  const originais = new WeakMap<object, { st: D1PreparedStatement; sql: string }>();

  async function executar<T>(sqls: string[], rodar: () => Promise<T>): Promise<T> {
    if (visto.perdidas > 0) {
      visto.consultasDepois++;
      if (f.releituraFalha) throw new Error('D1_ERROR: Network connection lost. (simulado, releitura)');
      return rodar();
    }
    if (!sqls.some((s) => GRAVA_ANEXO.test(s))) return rodar();
    const antes = await chavesD1();
    if (f.grava) await rodar();
    visto.linhas = (await chavesD1()).filter((k) => !antes.includes(k));
    visto.perdidas++;
    throw new Error('D1_ERROR: Network connection lost. (simulado)');
  }
  function embrulhar(st: D1PreparedStatement, sql: string): D1PreparedStatement {
    const p = new Proxy(st, {
      get(alvo, nome) {
        const v = Reflect.get(alvo, nome) as unknown;
        if (typeof v !== 'function') return v;
        const chamar = (...a: unknown[]) => (v as (...x: unknown[]) => unknown).apply(alvo, a);
        if (nome === 'bind') return (...a: unknown[]) => embrulhar(chamar(...a) as D1PreparedStatement, sql);
        if (EXECUTAR.includes(String(nome)))
          return (...a: unknown[]) => executar([sql], () => chamar(...a) as Promise<unknown>);
        return chamar;
      },
    });
    originais.set(p, { st, sql });
    return p;
  }
  const banco = new Proxy(real, {
    get(alvo, nome) {
      if (nome === 'prepare') return (sql: string) => embrulhar(alvo.prepare(sql), sql);
      if (nome === 'batch')
        return (sts: D1PreparedStatement[]) => {
          const os = sts.map((s) => originais.get(s) ?? { st: s, sql: '' });
          return executar(
            os.map((o) => o.sql),
            () => alvo.batch(os.map((o) => o.st)),
          );
        };
      const v = Reflect.get(alvo, nome) as unknown;
      return typeof v === 'function' ? (v as (...x: unknown[]) => unknown).bind(alvo) : v;
    },
  });
  return { banco, visto };
}

/** Envia um anexo com a falha e devolve o que ficou no KV e no banco. A viagem e a reserva são criadas sem falha. */
async function enviarComFalha(f: Falha) {
  const c = await cenario();
  const reserva = await criarReserva(c.autor, c.viagem);
  const antes = await chavesKV();
  const { banco, visto } = bancoQuePerde(f);
  const bytes = bytesAleatorios(200);
  const normal = c.autor.enviar;
  c.autor.enviar = viaApp(envCom(env.ANEXOS, { DB: banco }));
  const r = await enviar(c.autor, c.viagem, reserva, 'bilhete.pdf', bytes);
  c.autor.enviar = normal;
  // Montagem: a falha aconteceu uma vez, no comando certo, e a linha estava (ou não) no banco naquele momento.
  expect(visto.perdidas, 'montagem: a resposta da gravação se perdeu').toBe(1);
  expect(visto.linhas, 'montagem: linhas gravadas antes do erro').toHaveLength(f.grava ? 1 : 0);
  const linhas = await chavesD1('reserva_id = ?', reserva);
  const arquivos = (await chavesKV()).filter((k) => !antes.includes(k));
  return { c, reserva, r, bytes, visto, linhas, arquivos };
}

describe('K1 (P541): a resposta do banco se perde no envio de um anexo', () => {
  it('K1: a linha foi gravada → 201, e o anexo aparece na lista e abre', async () => {
    const { c, reserva, r, bytes, visto, linhas, arquivos } = await enviarComFalha({
      grava: true,
      releituraFalha: false,
    });
    expect(linhas, 'a linha continua no banco').toEqual(visto.linhas);
    expect.soft(arquivos, 'o arquivo da linha continua no KV').toEqual(linhas);
    expect.soft(r.status, r.texto).toBe(201);
    const anexos = (await lista(c.outro, c.viagem)).find((i) => i.id === reserva)!.anexos;
    expect(anexos, 'um anexo só na lista').toHaveLength(1);
    expect.soft(r.json, 'a resposta é a do anexo gravado').toMatchObject({ id: anexos[0]!.id });
    const lido = await baixar(c.outro, c.viagem, reserva, anexos[0]!.id);
    expect(lido.status, `o anexo da lista abre: ${lido.texto.slice(0, 100)}`).toBe(200);
    expect(lido.bytes).toEqual(bytes);
  });

  it('K1: a linha não foi gravada → erro, e o arquivo é apagado', async () => {
    const { c, reserva, r, linhas, arquivos } = await enviarComFalha({ grava: false, releituraFalha: false });
    exigir(r, 500, 'erro_interno', 'como antes');
    expect(linhas).toEqual([]);
    expect(arquivos, 'nenhuma sobra no KV').toEqual([]);
    expect((await lista(c.autor, c.viagem)).find((i) => i.id === reserva)!.anexos).toEqual([]);
  });

  for (const grava of [true, false])
    it(`K1: a releitura também falha, com a linha ${grava ? 'gravada' : 'ausente'} → erro, e o arquivo não é apagado`, async () => {
      const { c, reserva, r, bytes, visto, linhas, arquivos } = await enviarComFalha({ grava, releituraFalha: true });
      expect(r.status, r.texto).toBeGreaterThanOrEqual(500);
      expect(linhas).toEqual(visto.linhas);
      expect(arquivos, 'na dúvida, o arquivo fica no KV').toHaveLength(1);
      if (!grava) return;
      expect(arquivos).toEqual(linhas);
      const [anexo] = (await lista(c.outro, c.viagem)).find((i) => i.id === reserva)!.anexos;
      const lido = await baixar(c.outro, c.viagem, reserva, anexo!.id);
      expect(lido.status).toBe(200);
      expect(lido.bytes).toEqual(bytes);
    });
});
