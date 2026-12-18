import type { Browser } from '@playwright/test';
import { type Ambiente, gravarPedidos, PERCURSOS } from './f14-conta-esperada-apoio';
import { aceitar, convidar, copiarPasskeys, criarViagem, pessoaNova, usoDo } from './f14-convite-apoio';
import { aspas, autenticadorVirtual, expect, nomeUnico, sql, TEM_BANCO, test } from './helpers';
import { abrirConta } from './f16-navegar';

// F14, C28 (P64), na tela, com o servidor e o banco de verdade (Chromium com passkey virtual).
// Duas abas no mesmo contexto: a aba A mostra a Ana; a aba B sai e entra com o passkey da Bia. Sem recarregar a aba A,
// listar, abrir, sair da viagem e participar por convite não gravam nada como Bia, não mostram dados da Bia sob o nome
// da Ana, e a aba A passa a mostrar a Bia. Os percursos estão em f14-conta-esperada-apoio.ts.

test.skip(!TEM_BANCO, 'lê o banco local dos testes');
test.describe.configure({ timeout: 120_000 });

async function montar(browser: Browser, comConvite: boolean) {
  const bia = await pessoaNova(browser, 'Bia');
  const ana = await pessoaNova(browser, 'Ana');
  const nomes = { praia: nomeUnico('Praia da Ana'), serra: nomeUnico('Serra da Bia'), juntas: nomeUnico('Juntas') };
  const serra = { id: await criarViagem(bia.page, nomes.serra), nome: nomes.serra };
  const juntas = { id: await criarViagem(bia.page, nomes.juntas), nome: nomes.juntas };
  expect((await aceitar(ana.page, (await convidar(bia.page, juntas.id)).token)).status).toBe(200);
  const praia = { id: await criarViagem(ana.page, nomes.praia), nome: nomes.praia };
  const fechar = [bia, ana];
  let festa: Ambiente['festa'];
  let conviteDaBia: Ambiente['conviteDaBia'];
  let token = '';
  if (comConvite) {
    const dono = await pessoaNova(browser, 'Rosa');
    fechar.push(dono);
    const nome = nomeUnico('Festa da Rosa');
    const id = await criarViagem(dono.page, nome);
    const c = await convidar(dono.page, id);
    token = c.token;
    festa = { id, nome, dono: dono.nome, caminho: c.caminho };
    conviteDaBia = { caminho: (await convidar(bia.page, serra.id)).caminho };
  }
  // A aba B, no mesmo contexto da Ana, só com o passkey da Bia.
  const abaB = await ana.ctx.newPage();
  const autB = await autenticadorVirtual(abaB);
  await copiarPasskeys(bia.aut, autB);
  const ids = [praia.id, serra.id, juntas.id, ...(festa ? [festa.id] : [])].map(aspas).join(', ');
  const a: Ambiente = {
    abaA: ana.page,
    ana: { id: ana.id, nome: ana.nome },
    bia: { id: bia.id, nome: bia.nome },
    praia,
    serra,
    juntas,
    festa,
    conviteDaBia,
    async trocar() {
      await abaB.goto('/');
      await expect(abaB.getByTestId('status')).toHaveText(`Conectado como ${ana.nome}`);
      await abrirConta(abaB);
      await abaB.getByTestId('sair').click();
      await expect(abaB.getByTestId('status')).toHaveText('Sem sessão');
      await abaB.getByTestId('entrar').click();
      await expect(abaB.getByTestId('status')).toHaveText(`Conectado como ${bia.nome}`);
    },
    async estado() {
      return {
        viagens: await sql(`SELECT * FROM viagem WHERE id IN (${ids}) ORDER BY id`),
        membros: await sql(`SELECT * FROM membro WHERE viagem_id IN (${ids}) ORDER BY viagem_id, user_id`),
        convites: await sql(
          `SELECT id, usado_em, usado_por, viagem_id FROM convite WHERE viagem_id IN (${ids}) ORDER BY id`,
        ),
        criadas: await sql(
          `SELECT criador_id, COUNT(*) AS n FROM viagem WHERE criador_id IN (${aspas(ana.id)}, ${aspas(bia.id)}) GROUP BY criador_id ORDER BY criador_id`,
        ),
        convite: token ? await usoDo(token) : null,
        nomes: await sql(`SELECT id, name FROM "user" WHERE id IN (${aspas(ana.id)}, ${aspas(bia.id)}) ORDER BY id`),
      };
    },
    pedidos: gravarPedidos(ana.ctx, ana.page),
  };
  return { a, fechar: async () => Promise.all(fechar.map((g) => g.ctx.close())) };
}

test.describe('C28: conta trocada em outra aba (servidor de verdade)', () => {
  for (const [rotulo, percorrer, comConvite] of PERCURSOS)
    test(`C28: ${rotulo}`, async ({ browser }) => {
      const { a, fechar } = await montar(browser, !!comConvite);
      try {
        await percorrer(a);
      } finally {
        // Não esconde a falha do teste se o contexto já foi fechado (tempo esgotado).
        await fechar().catch(() => undefined);
      }
    });
});
