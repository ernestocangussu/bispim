import { applyD1Migrations, env } from 'cloudflare:test';
import { expect, it } from 'vitest';
import { Aparelho } from './aparelho';
import { consulta, criarConvite } from './helpers';

// Migrações 0002 em diante sobre um banco que já tem contas. As contas são criadas pelo app, com passkeys de verdade;
// depois o esquema volta ao da 0001 (as migrações seguintes só acrescentam tabelas e colunas) e elas são aplicadas de
// novo. As tabelas da F03 (0004) também saem, para que nenhuma migração precise ser reaplicável sobre si mesma.

const TABELAS = ['user', 'session', 'account', 'verification', 'passkey', 'convite'];
async function dados() {
  const r: Record<string, unknown[]> = {};
  for (const t of TABELAS) r[t] = (await env.DB.prepare(`SELECT * FROM "${t}" ORDER BY id`).all()).results;
  return r;
}
const esquema = async () =>
  (
    await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE name LIKE 'recuperacao%' OR name IN ('viagem', 'membro', 'reserva', 'reserva_pessoa', 'anexo')",
    ).all<{ name: string }>()
  ).results;

it('migrações 0002 a 0004: preservam usuários, passkeys, sessões e convites; as contas antigas entram, geram código e recuperam, e o convite antigo ainda cria conta', async () => {
  const nome0002 = env.TEST_MIGRATIONS.map((m) => m.name).find((n) => n.startsWith('0002'));
  expect(nome0002).toBeDefined();
  const ana = new Aparelho();
  const idAna = await ana.criarConta('Ana');
  const bruno = new Aparelho();
  const idBruno = await bruno.criarConta('Bruno 🇧🇷');

  const conviteLivre = await criarConvite();

  // Volta ao esquema da 0001.
  for (const c of [
    // F19 (0020): as marcas e os itens do checklist, que apontam para a viagem.
    'DROP TABLE checklist_marca',
    'DROP TABLE checklist_item',
    // F16, PR 4b (0019): a capa, que aponta para a viagem.
    'DROP TABLE capa',
    // F05, PR 3 (0018): as versões, que apontam para o gasto.
    'DROP TABLE gasto_versao',
    // F05, PR 2 (0017): os acertos, que apontam para a viagem.
    'DROP TABLE acerto',
    // F05 (0016): os gastos e as partes, que apontam para a viagem, e a cotação; `moeda_gastos` sai com a viagem.
    'DROP TABLE gasto_parte',
    'DROP TABLE gasto',
    'DROP TABLE cotacao',
    // F10, PR 3 (0010): a fila da busca do ponto; as colunas osm_* saem com as tabelas delas.
    'DROP TABLE busca_osm',
    // F12: a ordem de cada dia, que aponta para a viagem.
    'DROP TABLE ordem_dia',
    // F12, PR 3b (0013): os tempos de transporte, que apontam para a viagem, e o contador de pedidos.
    'DROP TABLE trecho',
    'DROP TABLE uso_transitous',
    // F10 (0009): lugares e os dias deles, que apontam para a viagem.
    'DROP TABLE lugar_dia',
    'DROP TABLE lugar',
    // F17 (0007): tabelas da busca de voo.
    'DROP TABLE voo_busca',
    'DROP TABLE voo_cota',
    'DROP TABLE anexo',
    'DROP TABLE reserva_pessoa',
    'DROP TABLE reserva',
    'DROP INDEX convite_viagem_id_idx',
    'DROP INDEX convite_usado_por_idx',
    'DROP INDEX convite_criado_por_idx',
    'ALTER TABLE convite DROP COLUMN viagem_id',
    'ALTER TABLE convite DROP COLUMN criado_por',
    'DROP TABLE membro',
    'DROP TABLE viagem',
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
  const conviteNovo = antes.convite!.map((c) => ({ ...(c as object), viagem_id: null, criado_por: null }));
  expect(depois).toEqual({ ...antes, user: comColunaNova, convite: conviteNovo });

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

  const carla = new Aparelho();
  expect((await carla.opcoesCom(consulta('Carla', conviteLivre))).status).toBe(200);
  expect((await carla.verificar()).status).toBe(200);
  expect((await carla.eu()).nome).toBe('Carla');
});
