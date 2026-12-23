import { randomBytes } from 'node:crypto';
import type { Page } from '@playwright/test';
import {
  ERRO_CADASTRO,
  ERRO_CONVITE,
  JA_PARTICIPA,
  SEM_CONEXAO,
  abrirLink,
  aceitar,
  aparelho,
  api,
  ativos,
  cadastrarPelaApi,
  convidar,
  copiarPasskeys,
  criarViagem,
  gravarRespostas,
  linhasDe,
  membros,
  naViagem,
  pessoaNova,
  usoDo,
  usuariosComNome,
  verConvite,
  vigiarToken,
  type Gente,
} from './f14-convite-apoio';
import {
  aspas,
  autenticadorVirtual,
  credenciais,
  ESCREVE_BANCO,
  expect,
  gerarConvite,
  hashesDoToken,
  me,
  NOME_FALHA_PASSKEY,
  NOME_FALHA_SESSAO,
  nomeUnico,
  sql,
  TEM_BANCO,
  test,
  trocarIp,
} from './helpers';
import { abrirConta, abrirLista } from './f16-navegar';

// F14, entrada por convite de viagem, pela tela, no Chromium com o servidor e o banco de verdade.
// Testes de caixa-preta escritos pela spec (C5–C8, C11, C13, C15, C24, B1, B2, B5 e "O que muda na F02").
// As variações de tela com a API simulada (iphone-pro (WebKit) e desktop (Chromium)) estão em f14-convite.spec.ts.

test.skip(!TEM_BANCO, 'lê o banco local dos testes');
test.describe.configure({ timeout: 120_000 });

const fechar = async (...gente: { ctx: { close(): Promise<void> } }[]) => {
  for (const g of gente) await g.ctx.close();
};

/** Viagem de `dono` com um convite dele. */
async function viagemComConvite(dono: Gente, base = 'Praia') {
  const nome = nomeUnico(base);
  const id = await criarViagem(dono.page, nome);
  const convite = await convidar(dono.page, id);
  return { id, nome, convite };
}

/** Dá tempo para a tela terminar o que faz sozinha (a página nunca fica sem rede ativa: networkidle não serve). */
const assentar = (page: Page) => page.waitForTimeout(1000);

/**
 * Sem sessão: abre o link e, se a tela oferecer o cadastro, tenta criar a conta. Devolve o texto do erro.
 * (A spec não diz se a recusa vem na abertura, pela consulta, ou ao criar a conta; as duas leituras são aceitas.)
 */
async function cadastroRecusado(page: Page, caminho: string, nome: string): Promise<{ erro: string; tentou: boolean }> {
  await page.goto('about:blank');
  await abrirLink(page, caminho);
  await assentar(page);
  let tentou = false;
  if (await page.getByTestId('criar-conta').isVisible()) {
    tentou = true;
    await page.getByTestId('campo-nome').fill(nome);
    await page.getByTestId('criar-conta').click();
  }
  await expect(page.getByTestId('erro')).toBeVisible();
  await expect(page.getByTestId('participar')).toHaveCount(0);
  return { erro: (await page.getByTestId('erro').innerText()).trim(), tentou };
}

test.describe('C5: pessoa sem conta', () => {
  test('C5: cria a conta pelo link e já sai dentro da viagem, sem outro toque; convite gasto por ela', async ({
    browser,
  }) => {
    const dono = await pessoaNova(browser, 'Dono');
    const v = await viagemComConvite(dono);
    const x = await aparelho(browser);
    await abrirLink(x.page, v.convite.caminho);
    await expect(x.page.getByTestId('status')).toHaveText('Sem sessão');
    const nome = nomeUnico('Nova');
    await x.page.getByTestId('campo-nome').fill(nome);
    await x.page.getByTestId('criar-conta').click();
    await naViagem(x.page, v.id, v.nome);
    const [u] = await usuariosComNome(nome);
    expect(u, 'conta criada').toBeDefined();
    expect(await linhasDe(v.id, u!.id)).toEqual([{ user_id: u!.id, saiu_em: null }]);
    expect((await usoDo(v.convite.token))!.usado_por).toBe(u!.id);
    expect((await ativos(v.id)).length).toBe(2);
    await fechar(dono, x);
  });
});

test.describe('C6 e B1: pessoa com conta', () => {
  test('C6: conectada, abre o link → vê a viagem e quem convidou; nada é aceito só por abrir; Participar a põe na viagem', async ({
    browser,
  }) => {
    const dono = await pessoaNova(browser, 'Dono');
    const ana = await pessoaNova(browser, 'Ana');
    const v = await viagemComConvite(dono);
    await abrirLink(ana.page, v.convite.caminho);
    await verConvite(ana.page, v.nome, dono.nome);
    await assentar(ana.page);
    await ana.page.waitForTimeout(1000);
    expect(await linhasDe(v.id, ana.id), 'entrou só por abrir').toEqual([]);
    expect(await usoDo(v.convite.token)).toEqual({ usado_em: null, usado_por: null });
    await ana.page.getByTestId('participar').click();
    await naViagem(ana.page, v.id, v.nome);
    expect(await linhasDe(v.id, ana.id)).toEqual([{ user_id: ana.id, saiu_em: null }]);
    expect((await usoDo(v.convite.token))!.usado_por).toBe(ana.id);
    await fechar(dono, ana);
  });

  test('B1/C6: só conectada no app; no "Safari" entra com o passkey, vê o convite, participa; a viagem aparece no app na próxima abertura', async ({
    browser,
  }) => {
    const dono = await pessoaNova(browser, 'Dono');
    const ana = await pessoaNova(browser, 'Ana'); // o app instalado
    const v = await viagemComConvite(dono);
    const safari = await aparelho(browser);
    await copiarPasskeys(ana.aut, safari.aut);
    await abrirLink(safari.page, v.convite.caminho);
    await expect(safari.page.getByTestId('status')).toHaveText('Sem sessão');
    await expect(safari.page.getByTestId('entrar')).toBeVisible();
    await safari.page.getByTestId('entrar').click();
    await verConvite(safari.page, v.nome, dono.nome);
    await assentar(safari.page);
    expect(await linhasDe(v.id, ana.id), 'entrou só por entrar com o passkey').toEqual([]);
    expect((await usoDo(v.convite.token))!.usado_em).toBeNull();
    await safari.page.getByTestId('participar').click();
    await naViagem(safari.page, v.id, v.nome);
    // O app, na próxima abertura.
    await abrirLista(ana.page, true);
    await expect(ana.page.getByTestId(`viagem-${v.id}`)).toContainText(v.nome);
    await fechar(dono, ana, safari);
  });
});

test.describe('C7: o mesmo link, duas pessoas ao mesmo tempo', () => {
  test('C7: duas pessoas com conta tocam Participar juntas → exatamente uma entra; a outra vê o erro do convite', async ({
    browser,
  }) => {
    const dono = await pessoaNova(browser, 'Dono');
    const a = await pessoaNova(browser, 'Ana');
    const b = await pessoaNova(browser, 'Bia');
    const v = await viagemComConvite(dono);
    for (const p of [a, b]) {
      await abrirLink(p.page, v.convite.caminho);
      await verConvite(p.page, v.nome, dono.nome);
    }
    await Promise.all([a, b].map((p) => p.page.getByTestId('participar').click()));
    const estado = async (p: Gente) =>
      /\/viagens\//.test(p.page.url()) ? 'dentro' : (await p.page.getByTestId('erro').isVisible()) ? 'erro' : '…';
    await expect.poll(async () => [await estado(a), await estado(b)].sort()).toEqual(['dentro', 'erro']);
    const perdeu = (await estado(a)) === 'erro' ? a : b;
    await expect(perdeu.page.getByTestId('erro')).toHaveText(ERRO_CONVITE);
    expect((await ativos(v.id)).length).toBe(2);
    expect(await linhasDe(v.id, perdeu.id)).toEqual([]);
    await fechar(dono, a, b);
  });

  test('C7: duas pessoas sem conta criam conta juntas com o mesmo link → no máximo uma conta, e ela está na viagem', async ({
    browser,
  }) => {
    const dono = await pessoaNova(browser, 'Dono');
    const v = await viagemComConvite(dono);
    const xs = [await aparelho(browser), await aparelho(browser)];
    const nomes = [nomeUnico('Xis'), nomeUnico('Ypsilon')];
    for (const [i, x] of xs.entries()) {
      await abrirLink(x.page, v.convite.caminho);
      await x.page.getByTestId('campo-nome').fill(nomes[i]!);
    }
    await Promise.all(xs.map((x) => x.page.getByTestId('criar-conta').click()));
    const estado = async (p: Page) =>
      /\/viagens\//.test(p.url()) ? 'dentro' : (await p.getByTestId('erro').isVisible()) ? 'erro' : '…';
    await expect
      .poll(async () => (await Promise.all(xs.map((x) => estado(x.page)))).sort())
      .toEqual(['dentro', 'erro']);
    const contas = (await Promise.all(nomes.map(usuariosComNome))).flat();
    expect(contas.length).toBe(1);
    expect((await ativos(v.id)).map((m) => m.user_id)).toContain(contas[0]!.id);
    expect((await ativos(v.id)).length).toBe(2);
    await fechar(dono, ...xs);
  });
});

test.describe('C8: link sem valor', () => {
  test(
    'C8: usado, vencido, cancelado e de quem não pode mais convidar → a mesma mensagem, sem Participar nem nome da viagem; com e sem sessão',
    { tag: ESCREVE_BANCO },
    async ({ browser }) => {
      const dono = await pessoaNova(browser, 'Dono');
      const bia = await pessoaNova(browser, 'Bia');
      const outra = await pessoaNova(browser, 'Outra');
      const cris = await pessoaNova(browser, 'Cris');
      const nome = nomeUnico('Segredo');
      const id = await criarViagem(dono.page, nome);
      expect((await aceitar(bia.page, (await convidar(dono.page, id)).token)).status).toBe(200);

      const usado = await convidar(dono.page, id);
      expect((await aceitar(outra.page, usado.token)).status).toBe(200);
      const vencido = await convidar(dono.page, id);
      await sql(
        `UPDATE convite SET expira_em = ${Date.now() - 60_000} WHERE token_hash IN (${hashesDoToken(vencido.token).map(aspas).join(', ')})`,
      );
      const cancelado = await convidar(dono.page, id);
      expect((await api(dono.page, 'DELETE', `/api/viagens/${id}/convites/${cancelado.id}`)).status).toBe(204);
      const semDireito = await convidar(bia.page, id);
      expect((await api(dono.page, 'DELETE', `/api/viagens/${id}/membros/${bia.id}`)).status).toBe(204);
      const desconhecido = `/?convite=${randomBytes(32).toString('base64url')}`;

      const casos = {
        usado: usado.caminho,
        vencido: vencido.caminho,
        cancelado: cancelado.caminho,
        'sem direito': semDireito.caminho,
        desconhecido,
      };
      const antes = await membros(id);

      // Com sessão.
      const comSessao: Record<string, string> = {};
      for (const [rotulo, caminho] of Object.entries(casos)) {
        await cris.page.goto('about:blank');
        await abrirLink(cris.page, caminho);
        await expect(cris.page.getByTestId('erro'), rotulo).toBeVisible();
        await expect(cris.page.getByTestId('participar'), rotulo).toHaveCount(0);
        await expect(cris.page.getByTestId('ja-participa'), rotulo).toHaveCount(0);
        expect(await cris.page.locator('body').innerText(), rotulo).not.toContain(nome);
        expect(await cris.page.locator('body').innerText(), rotulo).not.toContain(dono.nome);
        comSessao[rotulo] = (await cris.page.getByTestId('erro').innerText()).trim();
      }
      expect(new Set(Object.values(comSessao)).size, JSON.stringify(comSessao)).toBe(1);
      expect.soft(comSessao.usado, 'texto da F02').toBe(ERRO_CONVITE);

      // Sem sessão.
      const x = await aparelho(browser);
      const semSessao: Record<string, string> = {};
      for (const [rotulo, caminho] of Object.entries(casos)) {
        await trocarIp(x.page);
        const n = nomeUnico('Ninguem');
        const r = await cadastroRecusado(x.page, caminho, n);
        semSessao[rotulo] = r.erro;
        expect(await usuariosComNome(n), rotulo).toEqual([]);
      }
      expect(new Set(Object.values(semSessao)).size, JSON.stringify(semSessao)).toBe(1);
      expect(Object.values(semSessao)[0]).toBe(ERRO_CONVITE);
      expect(await membros(id)).toEqual(antes);
      await fechar(dono, bia, outra, cris, x);
    },
  );
});

test.describe('C11: ex-membro', () => {
  test('C11: convite criado depois da saída → volta, sem linha duplicada; convites de antes (livre e o que ele usou) → erro', async ({
    browser,
  }) => {
    const dono = await pessoaNova(browser, 'Dono');
    const bia = await pessoaNova(browser, 'Bia');
    const v = await viagemComConvite(dono);
    const antigoLivre = await convidar(dono.page, v.id);
    expect((await aceitar(bia.page, v.convite.token)).status).toBe(200);
    expect((await api(dono.page, 'DELETE', `/api/viagens/${v.id}/membros/${bia.id}`)).status).toBe(204);
    await bia.page.waitForTimeout(20);
    const novo = await convidar(dono.page, v.id);

    for (const [rotulo, c] of [
      ['livre, de antes da saída', antigoLivre],
      ['o que ela usou para entrar', v.convite],
    ] as const) {
      await bia.page.goto('about:blank');
      await abrirLink(bia.page, c.caminho);
      await expect(bia.page.getByTestId('erro'), rotulo).toHaveText(ERRO_CONVITE);
      await expect(bia.page.getByTestId('participar'), rotulo).toHaveCount(0);
    }
    expect((await linhasDe(v.id, bia.id))[0]!.saiu_em).not.toBeNull();
    expect((await usoDo(antigoLivre.token))!.usado_em).toBeNull();

    await bia.page.goto('about:blank');
    await abrirLink(bia.page, novo.caminho);
    await verConvite(bia.page, v.nome, dono.nome);
    await bia.page.getByTestId('participar').click();
    await naViagem(bia.page, v.id, v.nome);
    expect(await linhasDe(v.id, bia.id)).toEqual([{ user_id: bia.id, saiu_em: null }]);
    await fechar(dono, bia);
  });
});

test.describe('C13: falhas no cadastro por convite de viagem', () => {
  for (const [rotulo, prefixo] of [
    ['o passkey', NOME_FALHA_PASSKEY],
    ['a sessão', NOME_FALHA_SESSAO],
  ] as const) {
    test(`C13: erro ao gravar ${rotulo} → sem usuário, sem participação, convite livre; o mesmo link depois cria a conta dentro da viagem`, async ({
      browser,
    }) => {
      const dono = await pessoaNova(browser, 'Dono');
      const v = await viagemComConvite(dono);
      const x = await aparelho(browser);
      await abrirLink(x.page, v.convite.caminho);
      const nome = nomeUnico(prefixo);
      await x.page.getByTestId('campo-nome').fill(nome);
      await x.page.getByTestId('criar-conta').click();
      await expect(x.page.getByTestId('erro')).toHaveText(ERRO_CADASTRO);
      await expect(x.page.getByTestId('status')).toHaveText('Sem sessão');
      expect((await me(x.page)).status).toBe(401);
      await expect.poll(() => usuariosComNome(nome), { message: 'sobrou usuário' }).toEqual([]);
      expect(await usoDo(v.convite.token)).toEqual({ usado_em: null, usado_por: null });
      expect((await ativos(v.id)).length).toBe(1);
      expect((await membros(v.id)).length).toBe(1);
      // A tela continua com o convite: o mesmo link cria a conta, já dentro da viagem.
      await trocarIp(x.page);
      const bom = nomeUnico('Ana');
      await x.page.getByTestId('campo-nome').fill(bom);
      await x.page.getByTestId('criar-conta').click();
      await naViagem(x.page, v.id, v.nome);
      expect((await ativos(v.id)).length).toBe(2);
      await fechar(dono, x);
    });
  }

  test(
    'C13: falha só na entrada → conta válida, fora da viagem (fora-da-viagem com participar); reabrir o link conclui; participar ali também',
    { tag: ESCREVE_BANCO },
    async ({ browser }) => {
      const PREFIXO = 'Falha entrada';
      const dono = await pessoaNova(browser, 'Dono');
      const v = await viagemComConvite(dono);
      const c2 = await convidar(dono.page, v.id);
      const xs = [await aparelho(browser), await aparelho(browser)];
      const nomes = [nomeUnico(PREFIXO), nomeUnico(PREFIXO)];
      await sql(
        `CREATE TRIGGER IF NOT EXISTS teste_falha_membro BEFORE INSERT ON membro WHEN (SELECT name FROM "user" WHERE id = NEW.user_id) LIKE ${aspas(`${PREFIXO} %`)} BEGIN SELECT RAISE(ABORT, 'falha simulada pelos testes (C13 F14)'); END`,
      );
      try {
        for (const [i, c] of [v.convite, c2].entries()) {
          const x = xs[i]!;
          await abrirLink(x.page, c.caminho);
          await x.page.getByTestId('campo-nome').fill(nomes[i]!);
          await x.page.getByTestId('criar-conta').click();
          await expect(x.page.getByTestId('fora-da-viagem')).toBeVisible();
          await expect(x.page.getByTestId('participar')).toBeVisible();
          const r = await me(x.page);
          expect(r.status, 'a conta fica, com sessão').toBe(200);
          const id = (r.corpo as { id: string }).id;
          expect(await linhasDe(v.id, id)).toEqual([]);
          expect((await usoDo(c.token))!.usado_por, 'convite reservado por ela').toBe(id);
        }
      } finally {
        await sql('DROP TRIGGER IF EXISTS teste_falha_membro');
      }
      // Primeira: reabre o link.
      await xs[0]!.page.goto('about:blank');
      await abrirLink(xs[0]!.page, v.convite.caminho);
      await expect(xs[0]!.page.getByTestId('participar')).toBeVisible();
      await expect(
        xs[0]!.page.getByTestId('convite-viagem').or(xs[0]!.page.getByTestId('fora-da-viagem')).first(),
      ).toContainText(v.nome);
      await xs[0]!.page.getByTestId('participar').click();
      await naViagem(xs[0]!.page, v.id, v.nome);
      // Segunda: toca participar na própria tela fora-da-viagem.
      await xs[1]!.page.getByTestId('participar').click();
      await naViagem(xs[1]!.page, v.id, v.nome);
      expect((await ativos(v.id)).length).toBe(3);
      await fechar(dono, ...xs);
    },
  );
});

test.describe('C15: sem sessão, nada da viagem', () => {
  test('C15: sem sessão, nem a tela nem as respostas que ela pede trazem o nome da viagem ou de pessoas', async ({
    browser,
  }) => {
    const dono = await pessoaNova(browser, 'Dono');
    const bia = await pessoaNova(browser, 'Bia');
    const v = await viagemComConvite(dono, 'Segredo');
    expect((await aceitar(bia.page, (await convidar(dono.page, v.id)).token)).status).toBe(200);
    const x = await aparelho(browser);
    const gravadas = gravarRespostas(x.page);
    await abrirLink(x.page, v.convite.caminho);
    await assentar(x.page);
    await x.page.getByTestId('campo-nome').fill('Zé');
    await x.page.waitForTimeout(500);
    gravadas.ligado = false;
    const tela = await x.page.locator('body').innerText();
    for (const nome of [v.nome, dono.nome, bia.nome]) {
      expect(tela, 'tela').not.toContain(nome);
      for (const r of gravadas.corpos) expect(r, 'resposta').not.toContain(nome);
    }
    const consulta = gravadas.corpos.filter((r) => r.startsWith('POST /api/convites/consultar'));
    // A tela pode não consultar sem sessão; se consultar, a resposta só diz se é de viagem.
    for (const r of consulta) expect(r).toBe('POST /api/convites/consultar 200 {"deViagem":true}');
    await fechar(dono, bia, x);
  });

  test('C15: com o convite na tela, sair → o nome da viagem e de quem convidou somem da tela', async ({ browser }) => {
    const dono = await pessoaNova(browser, 'Dono');
    const ana = await pessoaNova(browser, 'Ana');
    const v = await viagemComConvite(dono, 'Segredo');
    await abrirLink(ana.page, v.convite.caminho);
    await verConvite(ana.page, v.nome, dono.nome);
    // Sai em outra aba, do mesmo aparelho.
    const aba = await ana.ctx.newPage();
    await aba.goto('/');
    await abrirConta(aba);
    await aba.getByTestId('sair').click();
    await expect(aba.getByTestId('status')).toHaveText('Sem sessão');
    await ana.page.getByTestId('participar').click();
    await expect
      .poll(
        async () => {
          const t = await ana.page.locator('body').innerText();
          return t.includes(v.nome) || t.includes(dono.nome) || t.includes(ana.nome);
        },
        { message: 'a tela ainda mostra a viagem ou a conta que saiu' },
      )
      .toBe(false);
    expect(await linhasDe(v.id, ana.id)).toEqual([]);
    expect((await usoDo(v.convite.token))!.usado_em).toBeNull();
    await fechar(dono, ana);
  });
});

test.describe('C24: o cadastro é barrado antes de criar a conta', () => {
  test('C24: viagem com uma vaga e dois cadastros ao mesmo tempo → no máximo 20; com 20, o cadastro é recusado sem conta e sem gastar o convite', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const dono = await pessoaNova(browser, 'Dono');
    const v = await viagemComConvite(dono, 'Cheia');
    const enchedor = await aparelho(browser);
    // Cerimônia pela API numa página do mesmo endereço, sem o app rodando (o app pede passkey sozinho).
    await enchedor.page.goto('/api/health');
    for (let i = 0; i < 18; i++) {
      const c = i === 0 ? v.convite : await convidar(dono.page, v.id);
      // O autenticador virtual recusa depois de alguns passkeys guardados: um aparelho "limpo" por conta.
      await enchedor.aut.cdp.send('WebAuthn.clearCredentials', { authenticatorId: enchedor.aut.id });
      const r = await cadastrarPelaApi(enchedor.page, nomeUnico('Membro'), c.token).catch((e: Error) => ({
        status: -1,
        corpo: e.message.slice(0, 200),
      }));
      expect(r.status, `cadastro ${i}: ${r.corpo}`).toBe(200);
    }
    await expect.poll(async () => (await ativos(v.id)).length).toBe(19);
    const [cx, cy, cz] = [
      await convidar(dono.page, v.id),
      await convidar(dono.page, v.id),
      await convidar(dono.page, v.id),
    ];

    // Uma vaga, duas pessoas tocam criar-conta juntas.
    const xs = [await aparelho(browser), await aparelho(browser)];
    for (const [i, c] of [cx, cy].entries()) {
      await abrirLink(xs[i]!.page, c.caminho);
      await xs[i]!.page.getByTestId('campo-nome').fill(nomeUnico('Vaga'));
    }
    await Promise.all(xs.map((x) => x.page.getByTestId('criar-conta').click()));
    const estado = async (p: Page) =>
      /\/viagens\//.test(p.url())
        ? 'dentro'
        : (await p.getByTestId('fora-da-viagem').isVisible()) || (await p.getByTestId('erro').isVisible())
          ? 'fora'
          : '…';
    await expect
      .poll(async () => (await Promise.all(xs.map((x) => estado(x.page)))).sort())
      .toEqual(['dentro', 'fora']);
    expect((await ativos(v.id)).length).toBe(20);

    // Cheia: o cadastro é recusado antes de criar a conta.
    const z = await aparelho(browser);
    const gravadas = gravarRespostas(z.page);
    await abrirLink(z.page, cz.caminho);
    await expect(z.page.getByTestId('status')).toHaveText('Sem sessão');
    const nome = nomeUnico('Atrasada');
    await z.page.getByTestId('campo-nome').fill(nome);
    await z.page.getByTestId('criar-conta').click();
    await expect(z.page.getByTestId('erro')).toHaveText(ERRO_CONVITE);
    await expect(z.page.getByTestId('ja-tem-conta')).toBeVisible();
    await expect(z.page.getByTestId('entrar')).toBeVisible();
    await expect(z.page.getByTestId('status')).toHaveText('Sem sessão');
    gravadas.ligado = false;
    expect(await usuariosComNome(nome)).toEqual([]);
    expect(await usoDo(cz.token)).toEqual({ usado_em: null, usado_por: null });
    expect((await ativos(v.id)).length).toBe(20);
    for (const r of gravadas.corpos) {
      expect(r, 'C15').not.toContain(v.nome);
      expect(r, 'C15').not.toContain(dono.nome);
    }
    await fechar(dono, enchedor, ...xs, z);
  });

  test('C24: convite de quem perdeu o direito (opção desligada; pessoa removida) → cadastro recusado, sem conta', async ({
    browser,
  }) => {
    const dono = await pessoaNova(browser, 'Dono');
    const bia = await pessoaNova(browser, 'Bia');
    const v = await viagemComConvite(dono);
    expect((await aceitar(bia.page, v.convite.token)).status).toBe(200);
    const x = await aparelho(browser);

    const c1 = await convidar(bia.page, v.id);
    expect((await api(dono.page, 'PATCH', `/api/viagens/${v.id}`, { membrosConvidam: false })).status).toBe(200);
    const n1 = nomeUnico('Ninguem');
    expect((await cadastroRecusado(x.page, c1.caminho, n1)).erro).toBe(ERRO_CONVITE);
    expect(await usuariosComNome(n1)).toEqual([]);

    expect((await api(dono.page, 'PATCH', `/api/viagens/${v.id}`, { membrosConvidam: true })).status).toBe(200);
    const c2 = await convidar(bia.page, v.id);
    expect((await api(dono.page, 'DELETE', `/api/viagens/${v.id}/membros/${bia.id}`)).status).toBe(204);
    await trocarIp(x.page);
    const n2 = nomeUnico('Ninguem');
    const r2 = await cadastroRecusado(x.page, c2.caminho, n2);
    expect(r2.erro).toBe(ERRO_CONVITE);
    if (r2.tentou) await expect(x.page.getByTestId('ja-tem-conta')).toBeVisible();
    expect(await usuariosComNome(n2)).toEqual([]);
    expect((await ativos(v.id)).length).toBe(1);
    await fechar(dono, bia, x);
  });
});

test.describe('B2 e B5', () => {
  test('B2: já participa e abre outro convite da mesma viagem → "Você já participa desta viagem."; o convite não é gasto e serve a outra pessoa', async ({
    browser,
  }) => {
    const dono = await pessoaNova(browser, 'Dono');
    const ana = await pessoaNova(browser, 'Ana');
    const bia = await pessoaNova(browser, 'Bia');
    const v = await viagemComConvite(dono);
    expect((await aceitar(ana.page, (await convidar(dono.page, v.id)).token)).status).toBe(200);
    await abrirLink(ana.page, v.convite.caminho);
    await expect(ana.page.getByTestId('ja-participa')).toHaveText(JA_PARTICIPA);
    await expect(ana.page.getByTestId('participar')).toHaveCount(0);
    await assentar(ana.page);
    expect(await usoDo(v.convite.token)).toEqual({ usado_em: null, usado_por: null });
    expect(await linhasDe(v.id, ana.id)).toEqual([{ user_id: ana.id, saiu_em: null }]);
    // O mesmo link ainda serve.
    await abrirLink(bia.page, v.convite.caminho);
    await verConvite(bia.page, v.nome, dono.nome);
    await bia.page.getByTestId('participar').click();
    await naViagem(bia.page, v.id, v.nome);
    await fechar(dono, ana, bia);
  });

  test('B5: sem internet ao participar → "Sem conexão", nada gravado; o convite continua na tela e funciona de volta', async ({
    browser,
  }) => {
    const dono = await pessoaNova(browser, 'Dono');
    const ana = await pessoaNova(browser, 'Ana');
    const v = await viagemComConvite(dono);
    await abrirLink(ana.page, v.convite.caminho);
    await verConvite(ana.page, v.nome, dono.nome);
    await ana.ctx.setOffline(true);
    await ana.page.getByTestId('participar').click();
    await expect(ana.page.getByTestId('erro')).toHaveText(SEM_CONEXAO);
    await expect(ana.page.getByTestId('participar')).toBeVisible();
    expect(await linhasDe(v.id, ana.id)).toEqual([]);
    expect((await usoDo(v.convite.token))!.usado_em).toBeNull();
    await ana.ctx.setOffline(false);
    await ana.page.getByTestId('participar').click();
    await naViagem(ana.page, v.id, v.nome);
    await fechar(dono, ana);
  });
});

test.describe('Ordens e falhas ao participar', () => {
  test('resposta perdida ao participar → "Sem conexão"; tocar de novo leva à mesma viagem, sem linha duplicada', async ({
    browser,
  }) => {
    const dono = await pessoaNova(browser, 'Dono');
    const ana = await pessoaNova(browser, 'Ana');
    const v = await viagemComConvite(dono);
    await abrirLink(ana.page, v.convite.caminho);
    await verConvite(ana.page, v.nome, dono.nome);
    let perdidas = 0;
    await ana.page.route('**/api/convites/aceitar', async (r) => {
      if (perdidas++ > 0) return r.continue();
      await r.fetch(); // o servidor recebe e grava
      return r.abort('internetdisconnected');
    });
    await ana.page.getByTestId('participar').click();
    await expect(ana.page.getByTestId('erro')).toHaveText(SEM_CONEXAO);
    expect(await linhasDe(v.id, ana.id), 'o servidor gravou').toEqual([{ user_id: ana.id, saiu_em: null }]);
    await expect(ana.page.getByTestId('participar')).toBeVisible();
    await ana.page.getByTestId('participar').click();
    await naViagem(ana.page, v.id, v.nome);
    expect(await linhasDe(v.id, ana.id)).toEqual([{ user_id: ana.id, saiu_em: null }]);
    await fechar(dono, ana);
  });

  test('duplo toque em Participar → entra uma vez, sem erro na tela', async ({ browser }) => {
    const dono = await pessoaNova(browser, 'Dono');
    const ana = await pessoaNova(browser, 'Ana');
    const v = await viagemComConvite(dono);
    await abrirLink(ana.page, v.convite.caminho);
    await verConvite(ana.page, v.nome, dono.nome);
    const erros: string[] = [];
    ana.page.on('response', (r) => {
      if (r.url().includes('/api/convites/aceitar') && r.status() !== 200) erros.push(`${r.status()}`);
    });
    await ana.page.getByTestId('participar').dblclick();
    await naViagem(ana.page, v.id, v.nome);
    await assentar(ana.page);
    await expect(ana.page.getByTestId('erro')).toHaveCount(0);
    expect(erros, 'respostas de aceitar que não foram 200').toEqual([]);
    expect(await linhasDe(v.id, ana.id)).toEqual([{ user_id: ana.id, saiu_em: null }]);
    await fechar(dono, ana);
  });

  test('fechar-convite → a tela sai do convite sem aceitar nem gastar nada', async ({ browser }) => {
    const dono = await pessoaNova(browser, 'Dono');
    const ana = await pessoaNova(browser, 'Ana');
    const v = await viagemComConvite(dono);
    await abrirLink(ana.page, v.convite.caminho);
    await verConvite(ana.page, v.nome, dono.nome);
    await ana.page.getByTestId('fechar-convite').click();
    await expect(ana.page.getByTestId('convite-viagem')).toHaveCount(0);
    await assentar(ana.page);
    expect(await linhasDe(v.id, ana.id)).toEqual([]);
    expect(await usoDo(v.convite.token)).toEqual({ usado_em: null, usado_por: null });
    await fechar(dono, ana);
  });
});

test.describe('Troca de conta com o convite na tela', () => {
  async function trocarEmOutraAba(ana: Gente, para: Gente): Promise<void> {
    const aba = await ana.ctx.newPage();
    const aut = await autenticadorVirtual(aba);
    // Só o passkey da outra conta neste "aparelho".
    for (const credential of await credenciais(para.aut))
      await aut.cdp.send('WebAuthn.addCredential', { authenticatorId: aut.id, credential });
    await aba.goto('/');
    await expect(aba.getByTestId('status')).toHaveText(`Conectado como ${ana.nome}`);
    await abrirConta(aba);
    await aba.getByTestId('sair').click();
    await expect(aba.getByTestId('status')).toHaveText('Sem sessão');
    await aba.getByTestId('entrar').click();
    await expect(aba.getByTestId('status')).toHaveText(`Conectado como ${para.nome}`);
  }

  for (const [rotulo, paraJaParticipa] of [
    ['que já participa', true],
    ['que não participa', false],
  ] as const) {
    test(`outra aba troca para uma conta ${rotulo}; Participar na aba antiga → a tela não fica com a conta anterior, e ela não entra`, async ({
      browser,
    }) => {
      const dono = await pessoaNova(browser, 'Dono');
      const ana = await pessoaNova(browser, 'Ana');
      const outra = await pessoaNova(browser, 'Bia');
      const v = await viagemComConvite(dono);
      if (paraJaParticipa)
        expect((await aceitar(outra.page, (await convidar(dono.page, v.id)).token)).status).toBe(200);
      await abrirLink(ana.page, v.convite.caminho);
      await verConvite(ana.page, v.nome, dono.nome);
      await trocarEmOutraAba(ana, outra);
      await ana.page.getByTestId('participar').click();
      await expect
        .poll(async () => (await ana.page.locator('body').innerText()).includes(ana.nome), {
          message: `a aba antiga ainda mostra ${ana.nome}, mas a sessão é de ${outra.nome}`,
        })
        .toBe(false);
      expect(await linhasDe(v.id, ana.id)).toEqual([]);
      if (paraJaParticipa) expect((await usoDo(v.convite.token))!.usado_em, 'gasto sem ninguém entrar').toBeNull();
      await fechar(dono, ana, outra);
    });
  }

  test('na mesma aba: a conta que já participa vê ja-participa; entrar com outra conta mostra Participar', async ({
    browser,
  }) => {
    const dono = await pessoaNova(browser, 'Dono');
    const ana = await pessoaNova(browser, 'Ana');
    const bia = await pessoaNova(browser, 'Bia');
    const v = await viagemComConvite(dono);
    expect((await aceitar(ana.page, (await convidar(dono.page, v.id)).token)).status).toBe(200);
    await abrirLink(ana.page, v.convite.caminho);
    await expect(ana.page.getByTestId('ja-participa')).toBeVisible();
    // Sai em outra aba e volta a esta; depois entra com a Bia nesta mesma aba.
    const aba = await ana.ctx.newPage();
    await aba.goto('/');
    await abrirConta(aba);
    await aba.getByTestId('sair').click();
    await expect(aba.getByTestId('status')).toHaveText('Sem sessão');
    await aba.close();
    await ana.aut.cdp.send('WebAuthn.clearCredentials', { authenticatorId: ana.aut.id });
    await copiarPasskeys(bia.aut, ana.aut);
    await ana.page.goto('about:blank');
    await abrirLink(ana.page, v.convite.caminho);
    await expect(ana.page.getByTestId('status')).toHaveText('Sem sessão');
    await ana.page.getByTestId('entrar').click();
    await verConvite(ana.page, v.nome, dono.nome);
    await expect(ana.page.getByTestId('ja-participa')).toHaveCount(0);
    await ana.page.getByTestId('participar').click();
    await naViagem(ana.page, v.id, v.nome);
    expect(await linhasDe(v.id, bia.id)).toEqual([{ user_id: bia.id, saiu_em: null }]);
    await fechar(dono, ana, bia);
  });
});

test.describe('O que muda na F02', () => {
  test('convite do terminal, com sessão → continua ignorado: "Conectado como", sem tela de participar, convite sem uso', async ({
    browser,
  }) => {
    const ana = await pessoaNova(browser, 'Ana');
    const c = await gerarConvite();
    await abrirLink(ana.page, c.caminho);
    await expect(ana.page.getByTestId('status')).toHaveText(`Conectado como ${ana.nome}`);
    await assentar(ana.page);
    await ana.page.waitForTimeout(500);
    for (const id of ['convite-viagem', 'participar', 'ja-participa', 'fora-da-viagem', 'campo-nome', 'criar-conta'])
      await expect(ana.page.getByTestId(id), id).toHaveCount(0);
    expect(await usoDo(c.token)).toEqual({ usado_em: null, usado_por: null });
    await fechar(ana);
  });

  test('convite de viagem, com sessão → aparece a tela de participar (o B1 da F02 vale só para o do terminal)', async ({
    browser,
  }) => {
    const dono = await pessoaNova(browser, 'Dono');
    const ana = await pessoaNova(browser, 'Ana');
    const v = await viagemComConvite(dono);
    await abrirLink(ana.page, v.convite.caminho);
    await verConvite(ana.page, v.nome, dono.nome);
    await expect(ana.page.getByTestId('campo-nome')).toHaveCount(0);
    await fechar(dono, ana);
  });
});

test.describe('O token não vaza', () => {
  test('o token nunca vai para localStorage, sessionStorage, cookie, título ou console (com conta e com conta nova)', async ({
    browser,
  }) => {
    const dono = await pessoaNova(browser, 'Dono');
    const ana = await pessoaNova(browser, 'Ana');
    const v = await viagemComConvite(dono);
    const c2 = await convidar(dono.page, v.id);

    const va = vigiarToken(ana.page);
    await abrirLink(ana.page, v.convite.caminho);
    await verConvite(ana.page, v.nome, dono.nome);
    await va.conferir(v.convite.token, 'convite na tela');
    await ana.ctx.setOffline(true);
    await ana.page.getByTestId('participar').click();
    await expect(ana.page.getByTestId('erro')).toHaveText(SEM_CONEXAO);
    await va.conferir(v.convite.token, 'depois de Sem conexão');
    await ana.ctx.setOffline(false);
    await ana.page.getByTestId('participar').click();
    await naViagem(ana.page, v.id, v.nome);
    await va.conferir(v.convite.token, 'depois de participar');

    const x = await aparelho(browser);
    const vx = vigiarToken(x.page);
    await abrirLink(x.page, c2.caminho);
    await vx.conferir(c2.token, 'sem sessão');
    await x.page.getByTestId('campo-nome').fill(nomeUnico('Nova'));
    await x.page.getByTestId('criar-conta').click();
    await naViagem(x.page, v.id, v.nome);
    await vx.conferir(c2.token, 'conta nova, na viagem');
    await fechar(dono, ana, x);
  });
});

test.describe('F15: link de recuperação junto de convite', () => {
  test('sem sessão: /?convite=…#recuperar=… → recupera a conta certa; o código sai da URL; o convite não é gasto e ninguém entra sem Participar', async ({
    browser,
  }) => {
    const dono = await pessoaNova(browser, 'Dono');
    const ana = await pessoaNova(browser, 'Ana');
    const v = await viagemComConvite(dono);
    await ana.page.goto('/');
    await abrirConta(ana.page);
    await ana.page.getByTestId('gerar-codigo').click();
    await expect(ana.page.getByTestId('codigo')).toHaveText(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/);
    const codigo = (await ana.page.getByTestId('codigo').textContent())!;
    const x = await aparelho(browser);
    await x.page.goto(`${v.convite.caminho}#recuperar=${codigo}`);
    await expect(x.page.getByTestId('recuperar-nome')).toHaveText(`Recuperar a conta de ${ana.nome}`);
    expect(x.page.url()).not.toContain('recuperar=');
    expect(x.page.url()).not.toContain(codigo);
    await x.page.getByTestId('recuperar').click();
    await expect.poll(async () => ((await me(x.page)).corpo as { id?: string } | null)?.id).toBe(ana.id);
    await assentar(x.page);
    expect(await linhasDe(v.id, ana.id)).toEqual([]);
    expect(await usoDo(v.convite.token)).toEqual({ usado_em: null, usado_por: null });
    await fechar(dono, ana, x);
  });

  test('com sessão: /?convite=…#recuperar=… → "Saia para recuperar outra conta."; o código sai da URL; nada é aceito', async ({
    browser,
  }) => {
    const dono = await pessoaNova(browser, 'Dono');
    const bia = await pessoaNova(browser, 'Bia');
    const v = await viagemComConvite(dono);
    const codigo = 'ABCD-EFGH-JKMN-PQRS';
    await bia.page.goto(`${v.convite.caminho}#recuperar=${codigo}`);
    await expect(bia.page.getByTestId('erro')).toHaveText('Saia para recuperar outra conta.');
    expect(bia.page.url()).not.toContain('recuperar=');
    await assentar(bia.page);
    expect(await linhasDe(v.id, bia.id)).toEqual([]);
    expect(await usoDo(v.convite.token)).toEqual({ usado_em: null, usado_por: null });
    await fechar(dono, bia);
  });
});
