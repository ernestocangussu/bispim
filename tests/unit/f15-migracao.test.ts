import { applyD1Migrations, env } from 'cloudflare:test';
import { expect, it } from 'vitest';
import { Aparelho } from './aparelho';

// Migração 0002 sobre um banco que já tem contas. As contas são criadas pelo app, com passkeys de verdade; depois o
// esquema volta ao da 0001 (a 0002 só acrescenta uma tabela e uma coluna) e a 0002 é aplicada de novo sobre elas.

const TABELAS = ['user', 'session', 'account', 'verification', 'passkey', 'convite'];
async function dados() {
  const r: Record<string, unknown[]> = {};
  for (const t of TABELAS) r[t] = (await env.DB.prepare(`SELECT * FROM "${t}" ORDER BY id`).all()).results;
  return r;
}
const esquema = async () =>
  (await env.DB.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'recuperacao%'").all<{ name: string }>())
    .results;

it('migração 0002: preserva usuários, passkeys, sessões e convites; as contas antigas entram, geram código e recuperam', async () => {
  const nome0002 = env.TEST_MIGRATIONS.map((m) => m.name).find((n) => n.startsWith('0002'));
  expect(nome0002).toBeDefined();
  const ana = new Aparelho();
  const idAna = await ana.criarConta('Ana');
  const bruno = new Aparelho();
  const idBruno = await bruno.criarConta('Bruno 🇧🇷');

  // Volta ao esquema da 0001.
  for (const c of [
    'DROP TABLE recuperacao',
    'ALTER TABLE "user" DROP COLUMN recuperada_em',
    `DELETE FROM d1_migrations WHERE name >= '0002'`,
  ])
    await env.DB.prepare(c).run();
  expect(await esquema()).toEqual([]);
  const antes = await dados();
  expect(antes.user!.length).toBeGreaterThanOrEqual(2);
  expect(antes.passkey!.length).toBeGreaterThanOrEqual(2);
  expect(antes.session!.length).toBeGreaterThanOrEqual(2);

  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  expect(await esquema()).not.toEqual([]);
  const depois = await dados();
  const comColunaNova = antes.user!.map((u) => ({ ...(u as object), recuperada_em: null }));
  expect(depois).toEqual({ ...antes, user: comColunaNova });

  // As sessões antigas valem, o passkey antigo entra, e a conta antiga gera código e se recupera.
  expect((await ana.eu()).id).toBe(idAna);
  expect(await bruno.eu()).toEqual({ status: 200, id: idBruno, nome: 'Bruno 🇧🇷' });
  const x = new Aparelho();
  expect((await x.entrar(bruno.passkeys[0])).status).toBe(200);
  expect((await x.eu()).id).toBe(idBruno);
  const novo = new Aparelho();
  expect((await novo.recuperar(await ana.gerarCodigo(idAna))).status).toBe(200);
  expect((await novo.eu()).id).toBe(idAna);
  expect((await x.eu()).id).toBe(idBruno);
});
