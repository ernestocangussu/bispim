import type { Browser, BrowserContext, Page } from '@playwright/test';
import { autenticadorVirtual, contextoNovo, criarConta, expect, nomeUnico, TEM_BANCO, test } from './helpers';
import {
  abrirConta,
  abrirEdicao,
  abrirLista,
  abrirMembro,
  abrirOpcoes,
  abrirSairDaViagem,
  contarPedidosApi,
  fecharCamada,
  irParaGrupo,
} from './f16-navegar';
import { linkDoLugar } from './f03-tela-apoio';

// F14, telas, no Chromium com o servidor de verdade (banco local, passkey virtual). A API em si está em tests/unit/f14-*.
// Aqui: os percursos principais pela tela, com duas ou três pessoas de verdade, em contextos separados.

test.skip(!TEM_BANCO, 'precisa do banco local dos testes (convites do reservatório)');

interface Pessoa {
  nome: string;
  ctx: BrowserContext;
  page: Page;
  id: string;
}

/** Conta nova, conectada, num contexto próprio (um "aparelho"). */
async function pessoaNova(browser: Browser, base: string, opcoes: { fuso?: string } = {}): Promise<Pessoa> {
  const ctx = opcoes.fuso ? await browser.newContext({ timezoneId: opcoes.fuso }) : (await contextoNovo(browser)).ctx;
  const page = await ctx.newPage();
  await autenticadorVirtual(page);
  await page.goto('/');
  const nome = nomeUnico(base);
  await criarConta(page, nome);
  const id = (await api(page, 'GET', '/api/me')).json.id as string;
  return { nome, ctx, page, id };
}

interface Resposta {
  status: number;
  json: Record<string, unknown> & { id?: string };
}
/** Chamada à API feita pela página (com o cookie e a origem do app). */
async function api(page: Page, metodo: string, caminho: string, corpo?: unknown): Promise<Resposta> {
  return page.evaluate(
    async ([metodo, caminho, corpo]) => {
      const headers: Record<string, string> = corpo === undefined ? {} : { 'content-type': 'application/json' };
      // F14, P64/P69: viagens, pessoas, aceitar, consultar e PATCH /api/me levam X-Conta com a conta da sessão (lida em GET /api/me).
      if (
        /^[A-Z]+ \/api\/(viagens|pessoas)(\/|$)|^[A-Z]+ \/api\/convites\/(aceitar|consultar)$|^PATCH \/api\/me$/.test(
          `${metodo as string} ${caminho as string}`,
        )
      ) {
        const eu = await fetch('/api/me', { credentials: 'include' });
        if (eu.ok) headers['X-Conta'] = ((await eu.json()) as { id: string }).id;
      }
      const r = await fetch(caminho as string, {
        method: metodo as string,
        credentials: 'include',
        headers,
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
      });
      const t = await r.text();
      return { status: r.status, json: t ? JSON.parse(t) : {} };
    },
    [metodo, caminho, corpo] as const,
  );
}

async function criarViagemPelaTela(page: Page, nome: string, ini = '2027-03-01', fim = '2027-03-05'): Promise<string> {
  await page.goto('/admin/nova');
  await page.getByTestId('campo-nome-viagem').fill(nome);
  await page.getByTestId('campo-inicio').fill(ini);
  await page.getByTestId('campo-fim').fill(fim);
  await page.getByTestId('salvar-viagem').click();
  await expect(page.getByTestId('titulo-viagem')).toHaveText(nome);
  return new URL(page.url()).pathname.split('/').at(-1)!;
}

/** Convida pela tela e devolve o token do link mostrado. */
async function convidarPelaTela(page: Page): Promise<string> {
  await irParaGrupo(page);
  await page.getByTestId('convidar').click();
  const link = (await page.getByTestId('link-convite').innerText()).trim();
  await page.getByTestId('fechar-link').click();
  return new URL(link).searchParams.get('convite')!;
}

/** Faz `quem` entrar na viagem de `dono` (o convite sai da tela; o aceite, da API: a tela de participar é de outro PR). */
async function entrarNaViagem(dono: Page, viagem: string, quem: Page): Promise<void> {
  await dono.goto(`/admin/viagens/${viagem}`);
  const token = await convidarPelaTela(dono);
  const r = await api(quem, 'POST', '/api/convites/aceitar', { token });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
}

// F16: editar e excluir ficam no menu `opcoes-viagem`, que só existe em /admin.
const EDICAO = [
  'nova-viagem',
  'campo-nome-viagem',
  'campo-inicio',
  'campo-fim',
  'salvar-viagem',
  'excluir-viagem',
  'opcoes-viagem',
  'editar-viagem',
];

test.describe('C1, C2, C16, B3, B6: criar e ver a viagem', () => {
  test('C1/C16/B6: criar em /admin → lista com criador e 1 membro; / e /viagens/:id não oferecem editar', async ({
    browser,
  }) => {
    const ana = await pessoaNova(browser, 'Ana');
    await ana.page.goto('/');
    await expect(ana.page.getByTestId('sem-viagens')).toBeVisible();
    for (const id of EDICAO) await expect(ana.page.getByTestId(id), id).toHaveCount(0);

    const nome = 'São João 🇧🇷 café';
    const id = await criarViagemPelaTela(ana.page, nome, '2027-03-01', '2027-03-01');
    await expect(ana.page.getByTestId('aviso')).toBeVisible();
    await expect(ana.page.getByTestId(`viagem-${id}`)).toContainText(nome);
    await expect(ana.page.getByTestId(`viagem-${id}`)).toContainText('criador');
    await irParaGrupo(ana.page);
    await expect(ana.page.getByTestId('lista-membros').locator('li')).toHaveCount(1);

    await abrirLista(ana.page, true);
    await expect(ana.page.getByTestId(`viagem-${id}`)).toContainText(nome);
    await expect(ana.page.getByTestId(`viagem-${id}`)).toContainText('criador');
    for (const x of EDICAO) await expect(ana.page.getByTestId(x), x).toHaveCount(0);
    await ana.page.getByTestId(`viagem-${id}`).click();
    await expect(ana.page.getByTestId('titulo-viagem')).toHaveText(nome);
    for (const x of EDICAO) await expect(ana.page.getByTestId(x), x).toHaveCount(0);

    // O servidor guardou o nome e as datas como foram digitados.
    const v = await api(ana.page, 'GET', `/api/viagens/${id}`);
    expect(v.json).toMatchObject({ nome, dataInicio: '2027-03-01', dataFim: '2027-03-01', papel: 'criador' });
    await ana.ctx.close();
  });

  test('C2: dados inválidos na tela → erro, e nada é gravado no servidor', async ({ browser }) => {
    const ana = await pessoaNova(browser, 'Ana');
    await ana.page.goto('/admin/nova');
    await ana.page.getByTestId('campo-nome-viagem').fill('Lisboa');
    await ana.page.getByTestId('campo-inicio').fill('2027-03-10');
    await ana.page.getByTestId('campo-fim').fill('2027-03-01');
    await ana.page.getByTestId('salvar-viagem').click();
    await expect(ana.page.getByTestId('erro-viagem-fim')).toBeVisible();
    await ana.page.getByTestId('campo-nome-viagem').fill('a'.repeat(61));
    await ana.page.getByTestId('campo-fim').fill('2027-03-12');
    await ana.page.getByTestId('salvar-viagem').click();
    await expect(ana.page.getByTestId('erro')).toBeVisible();
    expect((await api(ana.page, 'GET', '/api/viagens')).json).toEqual([]);
    await ana.ctx.close();
  });

  test('B3: as datas aparecem iguais em aparelhos de fusos opostos', async ({ browser }) => {
    const ana = await pessoaNova(browser, 'Ana', { fuso: 'Pacific/Kiritimati' });
    const id = await criarViagemPelaTela(ana.page, 'Fuso', '2027-03-01', '2027-03-01');
    await abrirEdicao(ana.page);
    await expect(ana.page.getByTestId('campo-inicio')).toHaveValue('2027-03-01');
    const estado = await ana.ctx.storageState();
    const outro = await browser.newContext({ timezoneId: 'Pacific/Pago_Pago', storageState: estado });
    const pagina = await outro.newPage();
    await pagina.goto(`/admin/viagens/${id}`);
    await expect(pagina.getByTestId('titulo-viagem')).toHaveText('Fuso');
    await abrirEdicao(pagina);
    await expect(pagina.getByTestId('campo-inicio')).toHaveValue('2027-03-01');
    await expect(pagina.getByTestId('campo-fim')).toHaveValue('2027-03-01');
    await outro.close();
    await ana.ctx.close();
  });

  test('Editar em /admin: salvar muda nome e opção; desligar "membros convidam" tira o convidar do membro', async ({
    browser,
  }) => {
    const ana = await pessoaNova(browser, 'Ana');
    const bia = await pessoaNova(browser, 'Bia');
    const id = await criarViagemPelaTela(ana.page, 'Praia');
    await entrarNaViagem(ana.page, id, bia.page);
    await bia.page.goto(`/viagens/${id}`);
    await irParaGrupo(bia.page);
    await expect(bia.page.getByTestId('convidar')).toBeVisible();
    await ana.page.goto(`/admin/viagens/${id}`);
    await abrirEdicao(ana.page);
    await ana.page.getByTestId('campo-nome-viagem').fill('Praia 🌴');
    await ana.page.getByTestId('campo-membros-convidam').uncheck();
    await ana.page.getByTestId('salvar-viagem').click();
    await expect(ana.page.getByTestId('titulo-viagem')).toHaveText('Praia 🌴');
    await bia.page.reload();
    await expect(bia.page.getByTestId('titulo-viagem')).toHaveText('Praia 🌴');
    await expect(bia.page.getByTestId('convidar')).toHaveCount(0);
    await ana.ctx.close();
    await bia.ctx.close();
  });
});

test.describe('Convidar, membros, C9 e C10', () => {
  test('Convidar: link e aviso só na criação; o convite fica pendente sem link; cancelar o tira', async ({
    browser,
  }) => {
    const ana = await pessoaNova(browser, 'Ana');
    const id = await criarViagemPelaTela(ana.page, 'Praia');
    await irParaGrupo(ana.page);
    await ana.page.getByTestId('convidar').click();
    const link = (await ana.page.getByTestId('link-convite').innerText()).trim();
    expect(link).toMatch(/\?convite=[A-Za-z0-9_-]{43}$/);
    await expect(ana.page.getByText('Vale para uma pessoa, por 7 dias.')).toBeVisible();
    await expect(ana.page.locator('[data-testid^="convite-"]')).toHaveCount(1);
    await ana.page.reload();
    await expect(ana.page.getByTestId('titulo-viagem')).toBeVisible();
    await expect(ana.page.getByTestId('link-convite')).toHaveCount(0);
    await expect(ana.page.locator('body')).not.toContainText(link.split('=')[1]!);
    await expect(ana.page.locator('[data-testid^="convite-"]')).toHaveCount(1);
    const c = ana.page.locator('[data-testid^="cancelar-convite-"]').first();
    await c.click();
    await expect(ana.page.locator('[data-testid^="convite-"]')).toHaveCount(0);
    // O link cancelado já não vale.
    const bia = await pessoaNova(browser, 'Bia');
    const r = await api(bia.page, 'POST', '/api/convites/aceitar', { token: link.split('=')[1] });
    expect([r.status, r.json]).toEqual([404, { erro: 'convite_invalido' }]);
    void id;
    await ana.ctx.close();
    await bia.ctx.close();
  });

  test('Matriz pela tela, com gente de verdade: criador, membro e estranho', async ({ browser }) => {
    const ana = await pessoaNova(browser, 'Ana');
    const bia = await pessoaNova(browser, 'Bia');
    const cris = await pessoaNova(browser, 'Cris');
    const id = await criarViagemPelaTela(ana.page, 'Praia');
    await entrarNaViagem(ana.page, id, bia.page);

    // Criador, em /admin.
    await ana.page.goto(`/admin/viagens/${id}/grupo`);
    await expect(ana.page.getByTestId(`membro-${bia.id}`)).toContainText('membro');
    await expect(ana.page.getByTestId(`remover-${bia.id}`)).toBeVisible();
    await expect(ana.page.getByTestId(`transferir-${bia.id}`)).toBeVisible();
    await abrirOpcoes(ana.page);
    await expect(ana.page.getByTestId('sair-viagem')).toHaveCount(0);
    await expect(ana.page.getByTestId('excluir-viagem')).toHaveCount(0);

    // Membro, em /viagens/:id e em /admin/viagens/:id.
    for (const base of ['/viagens', '/admin/viagens']) {
      await bia.page.goto(`${base}/${id}`);
      await expect(bia.page.getByTestId('titulo-viagem')).toHaveText('Praia');
      await irParaGrupo(bia.page);
      await expect(bia.page.getByTestId('convidar')).toBeVisible();
      await abrirSairDaViagem(bia.page);
      await expect(bia.page.getByTestId('sair-viagem')).toBeVisible();
      for (const x of ['salvar-viagem', 'excluir-viagem', 'editar-viagem', 'campo-nome-viagem'])
        await expect(bia.page.getByTestId(x), `${base} ${x}`).toHaveCount(0);
      await expect(
        bia.page.locator('[data-testid^="remover-"], [data-testid^="transferir-"], [data-testid^="opcoes-membro-"]'),
      ).toHaveCount(0);
    }
    await abrirLista(bia.page, true);
    await expect(bia.page.getByTestId(`viagem-${id}`)).toContainText('membro');

    // Estranho: nada da viagem, e a tela é igual à de um id que não existe.
    // A tela inteira (main) só é lida depois de tudo carregado, inclusive o código da conta (F15): a Cris não tem
    // código, então o aviso `avisar-codigo` só aparece quando a leitura da recuperação terminou (P73).
    const telaCarregada = async (caminho: string, trocar: string) => {
      await cris.page.goto(caminho);
      await expect(cris.page.getByTestId('erro')).toBeVisible();
      await expect(cris.page.getByTestId('sem-viagens')).toBeVisible();
      await expect(cris.page.getByTestId('avisar-codigo')).toBeVisible();
      await abrirConta(cris.page);
      await expect(cris.page.getByTestId('gerar-codigo')).toBeVisible();
      await fecharCamada(cris.page);
      return (await cris.page.locator('main').innerText()).replaceAll(trocar, 'ID');
    };
    const estranho = await telaCarregada(`/viagens/${id}`, id);
    expect(estranho).not.toContain('Praia');
    expect(await telaCarregada('/viagens/id-que-nao-existe', 'id-que-nao-existe')).toBe(estranho);
    for (const p of [ana, bia, cris]) await p.ctx.close();
  });

  test('C9: remover pela tela → a pessoa perde o acesso; os convites dela somem; a confirmação conta os pendentes', async ({
    browser,
  }) => {
    const ana = await pessoaNova(browser, 'Ana');
    const bia = await pessoaNova(browser, 'Bia');
    const id = await criarViagemPelaTela(ana.page, 'Praia');
    await entrarNaViagem(ana.page, id, bia.page);
    // Bia convida pela tela.
    await bia.page.goto(`/viagens/${id}`);
    await irParaGrupo(bia.page);
    const tokenDaBia = await convidarPelaTela(bia.page);
    await expect(bia.page.locator('[data-testid^="convite-"]')).toHaveCount(1);

    await ana.page.goto(`/admin/viagens/${id}/grupo`);
    await expect(ana.page.locator('[data-testid^="convite-"]')).toHaveCount(1);
    await ana.page.getByTestId(`remover-${bia.id}`).click();
    await expect(ana.page.getByTestId('confirmar')).toBeVisible();
    await expect(ana.page.getByTestId('convites-pendentes')).toContainText('1');
    await expect(ana.page.getByTestId('cancelar-convites')).toBeVisible();
    await ana.page.getByTestId('cancelar').click();
    await expect(ana.page.getByTestId(`membro-${bia.id}`)).toBeVisible();
    await ana.page.getByTestId(`remover-${bia.id}`).click();
    await ana.page.getByTestId('confirmar').click();
    await expect(ana.page.getByTestId(`membro-${bia.id}`)).toHaveCount(0);
    await ana.page.reload();
    await expect(ana.page.getByTestId('lista-membros').locator('li')).toHaveCount(1);
    await expect(ana.page.locator('[data-testid^="convite-"]')).toHaveCount(0);

    // Bia, na requisição seguinte, já não vê a viagem; e o link dela não vale mais.
    await bia.page.reload();
    await expect(bia.page.getByTestId('titulo-viagem')).toHaveCount(0);
    await bia.page.goto('/');
    await expect(bia.page.getByTestId('sem-viagens')).toBeVisible();
    const outra = await pessoaNova(browser, 'Cris');
    const r = await api(outra.page, 'POST', '/api/convites/aceitar', { token: tokenDaBia });
    expect([r.status, r.json]).toEqual([404, { erro: 'convite_invalido' }]);
    for (const p of [ana, bia, outra]) await p.ctx.close();
  });

  test('C9: cancelar-convites na remoção cancela os convites dos outros também', async ({ browser }) => {
    const ana = await pessoaNova(browser, 'Ana');
    const bia = await pessoaNova(browser, 'Bia');
    const id = await criarViagemPelaTela(ana.page, 'Praia');
    await entrarNaViagem(ana.page, id, bia.page);
    await ana.page.goto(`/admin/viagens/${id}/grupo`);
    await convidarPelaTela(ana.page);
    await expect(ana.page.locator('[data-testid^="convite-"]')).toHaveCount(1);
    await ana.page.getByTestId(`remover-${bia.id}`).click();
    await ana.page.getByTestId('cancelar-convites').click();
    if (await ana.page.getByTestId('confirmar').isVisible()) await ana.page.getByTestId('confirmar').click();
    await expect(ana.page.getByTestId(`membro-${bia.id}`)).toHaveCount(0);
    await ana.page.reload();
    await expect(ana.page.locator('[data-testid^="convite-"]')).toHaveCount(0);
    for (const p of [ana, bia]) await p.ctx.close();
  });

  test('C10: o criador não sai; transfere pela tela, vira membro, sai; a viagem fica com o novo criador', async ({
    browser,
  }) => {
    const ana = await pessoaNova(browser, 'Ana');
    const bia = await pessoaNova(browser, 'Bia');
    const id = await criarViagemPelaTela(ana.page, 'Praia');
    await entrarNaViagem(ana.page, id, bia.page);
    await ana.page.goto(`/viagens/${id}`);
    await irParaGrupo(ana.page);
    await expect(ana.page.getByTestId('sair-viagem')).toHaveCount(0);
    await ana.page.goto(`/admin/viagens/${id}/grupo`);
    await ana.page.getByTestId(`transferir-${bia.id}`).click();
    await ana.page.getByTestId('confirmar').click();
    await expect(ana.page.getByTestId(`membro-${bia.id}`)).toContainText('criador');
    await expect(ana.page.getByTestId(`membro-${ana.id}`)).toContainText('membro');
    await ana.page.goto(`/viagens/${id}`);
    await irParaGrupo(ana.page);
    await expect(ana.page.getByTestId('sair-viagem')).toBeVisible();
    // Bia agora edita.
    await bia.page.goto(`/admin/viagens/${id}`);
    await abrirEdicao(bia.page);
    await expect(bia.page.getByTestId('salvar-viagem')).toBeVisible();
    await fecharCamada(bia.page);
    await irParaGrupo(bia.page);
    await expect(bia.page.getByTestId(`remover-${ana.id}`)).toBeVisible();
    // Ana sai.
    await abrirSairDaViagem(ana.page);
    await ana.page.getByTestId('sair-viagem').click();
    await ana.page.getByTestId('confirmar').click();
    await expect(ana.page.getByTestId('lista-membros')).toHaveCount(0);
    await ana.page.goto('/');
    await expect(ana.page.getByTestId('sem-viagens')).toBeVisible();
    await bia.page.reload();
    await expect(bia.page.getByTestId('lista-membros').locator('li')).toHaveCount(1);
    for (const p of [ana, bia]) await p.ctx.close();
  });

  test('Excluir: só o único membro; some da lista; o servidor responde 404 depois', async ({ browser }) => {
    const ana = await pessoaNova(browser, 'Ana');
    const bia = await pessoaNova(browser, 'Bia');
    const id = await criarViagemPelaTela(ana.page, 'Praia');
    await abrirOpcoes(ana.page);
    await ana.page.getByTestId('excluir-viagem').click();
    await ana.page.getByTestId('cancelar').click();
    expect((await api(ana.page, 'GET', `/api/viagens/${id}`)).status).toBe(200);
    await entrarNaViagem(ana.page, id, bia.page);
    await ana.page.goto(`/admin/viagens/${id}/grupo`);
    await abrirOpcoes(ana.page);
    await expect(ana.page.getByTestId('excluir-viagem')).toHaveCount(0);
    await fecharCamada(ana.page);
    await ana.page.getByTestId(`remover-${bia.id}`).click();
    await ana.page.getByTestId('confirmar').click();
    await expect(ana.page.getByTestId(`membro-${bia.id}`)).toHaveCount(0);
    await abrirOpcoes(ana.page);
    await ana.page.getByTestId('excluir-viagem').click();
    await ana.page.getByTestId('confirmar').click();
    await expect(ana.page.getByTestId(`viagem-${id}`)).toHaveCount(0);
    expect((await api(ana.page, 'GET', `/api/viagens/${id}`)).status).toBe(404);
    for (const p of [ana, bia]) await p.ctx.close();
  });
});

test.describe('C20, C22, C23: nomes na tela', () => {
  test('C20: trocar o próprio nome → status, lista de membros dos outros e sessão continuam certos', async ({
    browser,
  }) => {
    const ana = await pessoaNova(browser, 'Ana');
    const bia = await pessoaNova(browser, 'Bia');
    const id = await criarViagemPelaTela(ana.page, 'Praia');
    await entrarNaViagem(ana.page, id, bia.page);
    await bia.page.goto('/');
    await abrirConta(bia.page);
    await bia.page.getByTestId('editar-meu-nome').click();
    const novo = nomeUnico('Beatriz');
    await bia.page.getByTestId('campo-meu-nome').fill(novo);
    await bia.page.getByTestId('salvar-meu-nome').click();
    await expect(bia.page.getByTestId('status')).toHaveText(`Conectado como ${novo}`);
    await ana.page.goto(`/admin/viagens/${id}/grupo`);
    await expect(ana.page.getByTestId(`membro-${bia.id}`)).toContainText(novo);
    await bia.page.reload();
    await expect(bia.page.getByTestId('status')).toHaveText(`Conectado como ${novo}`);
    expect((await api(bia.page, 'GET', '/api/me')).json).toMatchObject({ id: bia.id, nome: novo });
    // O criador não troca o nome de ninguém, e a tela não mostra erro por isso.
    await expect(ana.page.locator('[data-testid^="editar-nome-"]')).toHaveCount(0);
    await expect(ana.page.getByTestId('pessoas')).toHaveCount(0);
    await expect(ana.page.getByTestId('erro')).toHaveCount(0);
    for (const p of [ana, bia]) await p.ctx.close();
  });

  test('C22: sem DONO_ID ninguém é dono: /admin não mostra Pessoas, a API responde 404 e a tela não mostra erro', async ({
    browser,
  }) => {
    const ana = await pessoaNova(browser, 'Ana');
    await ana.page.goto('/admin');
    await abrirConta(ana.page);
    await expect(ana.page.getByTestId('editar-meu-nome')).toBeVisible();
    await fecharCamada(ana.page);
    await expect(ana.page.getByTestId('pessoas')).toHaveCount(0);
    await expect(ana.page.getByTestId('erro')).toHaveCount(0);
    expect((await api(ana.page, 'GET', '/api/pessoas')).status).toBe(404);
    await ana.ctx.close();
  });

  test('C23: nome inválido na tela → erro, e o nome da conta não muda', async ({ browser }) => {
    const ana = await pessoaNova(browser, 'Ana');
    await ana.page.goto('/');
    await abrirConta(ana.page);
    await ana.page.getByTestId('editar-meu-nome').click();
    await ana.page.getByTestId('campo-meu-nome').fill('   ');
    await ana.page.getByTestId('salvar-meu-nome').click();
    await expect(ana.page.getByTestId('erro')).toBeVisible();
    expect((await api(ana.page, 'GET', '/api/me')).json.nome).toBe(ana.nome);
    await ana.ctx.close();
  });
});

test.describe('Uso real, com o servidor de verdade', () => {
  test('B5: sem internet, criar viagem → "Sem conexão" e nada gravado; com internet de novo, grava', async ({
    browser,
  }) => {
    const ana = await pessoaNova(browser, 'Ana');
    await ana.page.goto('/admin/nova');
    await ana.page.getByTestId('campo-nome-viagem').fill('Lisboa');
    await ana.page.getByTestId('campo-inicio').fill('2027-03-01');
    await ana.page.getByTestId('campo-fim').fill('2027-03-02');
    await ana.ctx.setOffline(true);
    await ana.page.getByTestId('salvar-viagem').click();
    await expect(ana.page.getByTestId('erro')).toHaveText('Sem conexão');
    await ana.ctx.setOffline(false);
    expect((await api(ana.page, 'GET', '/api/viagens')).json).toEqual([]);
    await ana.page.getByTestId('salvar-viagem').click();
    await expect(ana.page.getByTestId('titulo-viagem')).toHaveText('Lisboa');
    expect(((await api(ana.page, 'GET', '/api/viagens')).json as unknown as unknown[]).length).toBe(1);
    await ana.ctx.close();
  });

  test('Sessão que acaba: sem o cookie, a próxima ação não funciona e a viagem some da tela', async ({ browser }) => {
    const ana = await pessoaNova(browser, 'Ana');
    // P213 (I03): espera nenhuma leitura /api/ pendente (reservas, barra lateral) antes de limpar os cookies.
    const pedidos = contarPedidosApi(ana.page);
    await criarViagemPelaTela(ana.page, 'Praia');
    await irParaGrupo(ana.page);
    await pedidos.esperarSemPedidos();
    await ana.ctx.clearCookies();
    await ana.page.getByTestId('convidar').click();
    await expect(ana.page.getByTestId('link-convite')).toHaveCount(0);
    await expect(ana.page.getByTestId('lista-membros')).toHaveCount(0);
    await expect(ana.page.locator('body')).not.toContainText('Praia');
    await ana.ctx.close();
  });

  test('Muda de conta com a tela aberta: a ação responde como a outra conta; a viagem da primeira não aparece', async ({
    browser,
  }) => {
    const ana = await pessoaNova(browser, 'Ana');
    const id = await criarViagemPelaTela(ana.page, 'Praia');
    // Na mesma janela do navegador, outra aba sai e cria outra conta: o cookie é o mesmo para as duas abas.
    await irParaGrupo(ana.page);
    const outraAba = await ana.ctx.newPage();
    await outraAba.goto('/');
    await abrirConta(outraAba);
    await outraAba.getByTestId('sair').click();
    await expect(outraAba.getByTestId('status')).toHaveText('Sem sessão');
    await autenticadorVirtual(outraAba);
    const nome = nomeUnico('Bia');
    await criarConta(outraAba, nome);
    // A aba antiga continua com a viagem de Ana na tela.
    await expect(ana.page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await ana.page.getByTestId('convidar').click();
    await expect(ana.page.getByTestId('link-convite')).toHaveCount(0);
    await expect(ana.page.getByTestId('lista-membros')).toHaveCount(0);
    await expect(ana.page.locator('body')).not.toContainText('Praia');
    expect((await api(outraAba, 'GET', `/api/viagens/${id}`)).status).toBe(404);
    await ana.ctx.close();
  });

  test('Voltar no navegador: da viagem para a lista e de volta; criar e voltar não duplica', async ({ browser }) => {
    const ana = await pessoaNova(browser, 'Ana');
    const id = await criarViagemPelaTela(ana.page, 'Praia');
    await abrirLista(ana.page, true);
    await ana.page.getByTestId(`viagem-${id}`).click();
    await expect(ana.page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await ana.page.goBack();
    await expect(ana.page.getByTestId(`viagem-${id}`)).toBeVisible();
    await ana.page.goForward();
    await expect(ana.page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await ana.page.goBack();
    await ana.page.goBack();
    await ana.page.goForward();
    expect(((await api(ana.page, 'GET', '/api/viagens')).json as unknown as unknown[]).length).toBe(1);
    await ana.ctx.close();
  });

  test('Trocar rápido de viagem em /admin: fica a última escolhida, com os dados dela', async ({ browser }) => {
    const ana = await pessoaNova(browser, 'Ana');
    const a = await criarViagemPelaTela(ana.page, 'Primeira');
    const b = await criarViagemPelaTela(ana.page, 'Segunda');
    await ana.page.goto('/admin');
    for (let i = 0; i < 4; i++) {
      await ana.page.getByTestId(`viagem-${a}`).click();
      await ana.page.getByTestId(`viagem-${b}`).click();
    }
    await expect(ana.page.getByTestId('titulo-viagem')).toHaveText('Segunda');
    await abrirEdicao(ana.page);
    await expect(ana.page.getByTestId('campo-nome-viagem')).toHaveValue('Segunda');
    await ana.page.waitForLoadState('networkidle');
    await expect(ana.page.getByTestId('titulo-viagem')).toHaveText('Segunda');
    await ana.ctx.close();
  });

  test('Depois da transferência, a tela da ex-criadora mostra o nome novo da criadora e já não oferece editar', async ({
    browser,
  }) => {
    const ana = await pessoaNova(browser, 'Ana');
    const bia = await pessoaNova(browser, 'Bia');
    const id = await criarViagemPelaTela(ana.page, 'Praia');
    await entrarNaViagem(ana.page, id, bia.page);
    await ana.page.goto(`/admin/viagens/${id}/grupo`);
    await ana.page.getByTestId('transferir-' + bia.id).click();
    await ana.page.getByTestId('confirmar').click();
    await expect(ana.page.getByTestId(`membro-${bia.id}`)).toContainText('criador');
    // Bia (agora criadora) e Ana, com a tela velha, mexem na mesma hora: Ana recebe 403, e a tela relê.
    await bia.page.goto(`/admin/viagens/${id}`);
    await abrirEdicao(bia.page);
    await bia.page.getByTestId('campo-nome-viagem').fill('Da Bia');
    await bia.page.getByTestId('salvar-viagem').click();
    await expect(bia.page.getByTestId('titulo-viagem')).toHaveText('Da Bia');
    await ana.page.reload();
    await expect(ana.page.getByTestId('titulo-viagem')).toHaveText('Da Bia');
    await abrirOpcoes(ana.page);
    for (const x of ['salvar-viagem', 'editar-viagem']) await expect(ana.page.getByTestId(x), x).toHaveCount(0);
    for (const p of [ana, bia]) await p.ctx.close();
  });
});

// P135: o que os testes acima conferem a partir da lista, aqui a partir da viagem que o app abre sozinho (F16, C1).
test.describe('P135: a partir da viagem aberta sozinha', () => {
  const abriuSozinha = async (page: Page, id: string, nome: string) => {
    await page.goto('/');
    await expect(page.getByTestId('titulo-viagem')).toHaveText(nome);
    await expect(page).toHaveURL(new RegExp(`/viagens/${id}$`));
  };

  test('P135/C1/C16: criar em /admin e abrir o app → a viagem, sem nada de editar nas duas abas; voltar e avançar não a duplicam', async ({
    browser,
  }) => {
    const ana = await pessoaNova(browser, 'Ana');
    const nome = 'São João 🇧🇷 café';
    const id = await criarViagemPelaTela(ana.page, nome, '2027-03-01', '2027-03-01');
    await abriuSozinha(ana.page, id, nome);
    for (const x of EDICAO) await expect(ana.page.getByTestId(x), x).toHaveCount(0);
    await irParaGrupo(ana.page);
    await expect(ana.page.getByTestId('lista-membros').locator('li')).toHaveCount(1);
    await expect(ana.page.getByTestId(`membro-${ana.id}`)).toContainText('Criador da viagem');
    for (const x of EDICAO) await expect(ana.page.getByTestId(x), x).toHaveCount(0);
    // Voltar: da aba para a viagem; avançar, de volta ao Grupo.
    await ana.page.goBack();
    await expect(ana.page.getByTestId('titulo-viagem')).toHaveText(nome);
    await expect(ana.page.getByTestId('roteiro')).toBeVisible();
    await ana.page.goForward();
    await expect(ana.page.getByTestId('lista-membros')).toBeVisible();
    expect(((await api(ana.page, 'GET', '/api/viagens')).json as unknown as unknown[]).length).toBe(1);
    await ana.ctx.close();
  });

  test('P135/Matriz: membro abre o app na viagem → vê as reservas e, no Grupo, convidar e sair, sem controle de criador; a criadora tem o menu dele', async ({
    browser,
  }) => {
    const ana = await pessoaNova(browser, 'Ana');
    const bia = await pessoaNova(browser, 'Bia');
    const id = await criarViagemPelaTela(ana.page, 'Praia');
    await entrarNaViagem(ana.page, id, bia.page);
    const r = await api(ana.page, 'POST', `/api/viagens/${id}/reservas`, {
      tipo: 'evento',
      titulo: 'Passeio do grupo',
      inicio: { local: '2027-03-02T10:00', fuso: 'Europe/London' },
      localizador: 'ABC123',
      mapsLink: linkDoLugar('Passeio', 12.3456, -45.6789),
    });
    expect(r.status).toBe(201);
    await abriuSozinha(bia.page, id, 'Praia');
    await expect(bia.page.getByTestId(`horario-${r.json.id}`)).toHaveText('10:00 GMT');
    await bia.page.getByTestId(`abrir-reserva-${r.json.id}`).click();
    await expect(bia.page.getByTestId('detalhe-reserva')).toContainText('ABC123');
    await bia.page.goBack();
    await expect(bia.page.getByTestId('detalhe-reserva')).toHaveCount(0);
    await irParaGrupo(bia.page);
    await expect(bia.page.getByTestId('convidar')).toBeVisible();
    await expect(bia.page.getByTestId('sair-viagem')).toBeVisible();
    await expect(
      bia.page.locator('[data-testid^="remover-"], [data-testid^="transferir-"], [data-testid^="opcoes-membro-"]'),
    ).toHaveCount(0);
    await abriuSozinha(ana.page, id, 'Praia');
    await abrirMembro(ana.page, bia.id);
    await ana.page.getByTestId(`remover-${bia.id}`).click();
    await ana.page.getByTestId('confirmar').click();
    await expect(ana.page.getByTestId(`membro-${bia.id}`)).toHaveCount(0);
    expect((await api(bia.page, 'GET', `/api/viagens/${id}/reservas`)).status).toBe(404);
    for (const p of [ana, bia]) await p.ctx.close();
  });
});
