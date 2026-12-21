import type { Page } from '@playwright/test';
import { expect, test } from './helpers';
import {
  ACEITAR,
  caminhoDo,
  cenaConvite,
  CONSULTAR,
  CONVITE_INVALIDO_403,
  OPCOES,
  VERIFICAR,
  type Cena,
} from './f14-convite-simulado';
import { abrirConta, abrirLista } from './f16-navegar';

// F14, entrada por convite de viagem, nos perfis WebKit (iphone-pro, iphone-pro-max, desktop), com a API simulada.
// O servidor de verdade: f14-convite.passkey.spec.ts.

test.use({ serviceWorkers: 'block' });

const ERRO_CONVITE = 'Convite inválido ou expirado.';
const JA_PARTICIPA = 'Você já participa desta viagem.';
const SEM_CONEXAO = 'Sem conexão';
const MUITAS = 'Muitas tentativas. Espere um minuto.';
const MUITAS_429 = { status: 429, json: { erro: 'muitas_tentativas' } };

async function verConvite(page: Page, s: Cena) {
  await expect(page.getByTestId('convite-viagem')).toBeVisible();
  await expect(page.getByTestId('convite-viagem')).toContainText(s.v.nome);
  await expect(page.getByTestId('convidado-por')).toContainText(s.dono.nome);
  await expect(page.getByTestId('participar')).toBeVisible();
}
async function naViagem(page: Page, s: Cena) {
  await expect(page).toHaveURL(new RegExp(`/viagens/${s.v.id}$`));
  await expect(page.getByTestId('titulo-viagem')).toHaveText(s.v.nome);
}
const tokenNaUrl = (page: Page) => new URL(page.url()).searchParams.get('convite');

/** Navegação dentro do app já aberto (o que o voltar/avançar do navegador dispara). */
const irNoApp = (page: Page, caminho: string) =>
  page.evaluate((c) => {
    history.pushState(null, '', c);
    dispatchEvent(new PopStateEvent('popstate', { state: null }));
  }, caminho);

test.describe('Sem sessão', () => {
  test('C15: convite de viagem sem sessão → cadastro da F02 (nome, criar conta, entrar), sem nome da viagem nem de quem convidou', async ({
    page,
  }) => {
    const s = await cenaConvite(page, { conectada: false });
    await page.goto(caminhoDo(s.c));
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await expect(page.getByTestId('campo-nome')).toBeVisible();
    await expect(page.getByTestId('criar-conta')).toBeVisible();
    await expect(page.getByTestId('entrar')).toBeVisible();
    // Sem sessão a tela pode nem consultar; se consultar, manda só o token.
    for (const corpo of s.cs.corpos(CONSULTAR)) expect(corpo).toEqual({ token: s.c.token });
    await expect(page.getByTestId('participar')).toHaveCount(0);
    const tela = await page.locator('body').innerText();
    expect(tela).not.toContain(s.v.nome);
    expect(tela).not.toContain(s.dono.nome);
  });

  test('C5: criar conta pelo link → abre /viagens/:id sem outro toque', async ({ page }) => {
    const s = await cenaConvite(page, { conectada: false });
    await page.goto(caminhoDo(s.c));
    await page.getByTestId('campo-nome').fill('Nova Pessoa');
    await page.getByTestId('criar-conta').click();
    await naViagem(page, s);
    expect(s.v.ativos).toHaveLength(2);
    expect(JSON.parse(new URLSearchParams(s.cs.corpos(OPCOES)[0] as string).get('context')!)).toEqual({
      nome: 'Nova Pessoa',
      convite: s.c.token,
    });
  });

  test('C13 (entrada falhou): a tela tenta entrar sozinha; depois mostra fora-da-viagem com participar, que conclui', async ({
    page,
  }) => {
    const s = await cenaConvite(page, { conectada: false });
    s.cs.falhaEntrada = true;
    s.cs.responder(ACEITAR, { status: 500, json: { erro: 'interno' } });
    await page.goto(caminhoDo(s.c));
    await page.getByTestId('campo-nome').fill('Nova Pessoa');
    await page.getByTestId('criar-conta').click();
    await expect(page.getByTestId('fora-da-viagem')).toBeVisible();
    expect(await s.cs.contarEnviadosDepois(ACEITAR), 'a tela tentou entrar sozinha').toBe(1);
    expect(s.cs.corpos(ACEITAR)[0]).toEqual({ token: s.c.token });
    await expect(page.getByTestId('participar')).toBeVisible();
    await page.getByTestId('participar').click();
    await naViagem(page, s);
    expect(s.v.ativos).toHaveLength(2);
  });

  test('C24: cadastro recusado (CONVITE_INVALIDO) → erro do convite, ja-tem-conta junto de entrar; sem sessão', async ({
    page,
  }) => {
    const s = await cenaConvite(page, { conectada: false });
    s.cs.responder(OPCOES, CONVITE_INVALIDO_403);
    await page.goto(caminhoDo(s.c));
    await page.getByTestId('campo-nome').fill('Nova Pessoa');
    await page.getByTestId('criar-conta').click();
    await expect(page.getByTestId('erro')).toHaveText(ERRO_CONVITE);
    await expect(page.getByTestId('ja-tem-conta')).toBeVisible();
    await expect(page.getByTestId('entrar')).toBeVisible();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    expect(await s.cs.contarEnviadosDepois(VERIFICAR)).toBe(0);
  });

  test('C6/B1: sem sessão, entrar com o passkey → vê a viagem e quem convidou; só entra ao tocar Participar', async ({
    page,
  }) => {
    const s = await cenaConvite(page, { conectada: false });
    await page.goto(caminhoDo(s.c));
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await page.getByTestId('entrar').click();
    await verConvite(page, s);
    await page.waitForTimeout(500);
    expect(s.cs.contarEnviados(ACEITAR), 'aceito sem tocar').toBe(0);
    await page.getByTestId('participar').click();
    await naViagem(page, s);
    expect(s.cs.corpos(ACEITAR)).toEqual([{ token: s.c.token }]);
    expect(await s.cs.contarEnviadosDepois(ACEITAR), 'o token sai uma vez').toBe(1);
  });

  test('ordem: troca de conta com a consulta da conta anterior atrasada → a tela fica com a conta nova', async ({
    page,
  }) => {
    const s = await cenaConvite(page);
    const bia = s.m.pessoa('Bia Souza');
    s.v.ativos.push(bia.id); // Bia já participa; Ana não
    const liberar = s.cs.segurar(CONSULTAR);
    await page.goto(caminhoDo(s.c));
    await expect.poll(() => s.cs.contar(CONSULTAR)).toBe(1);
    await abrirConta(page);
    await page.getByTestId('sair').click();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    s.cs.quemEntra = bia;
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('ja-participa')).toHaveText(JA_PARTICIPA);
    liberar(); // chega a resposta da consulta da Ana (jaParticipa: false, com Participar)
    await page.waitForTimeout(500);
    await expect(page.getByTestId('ja-participa')).toHaveText(JA_PARTICIPA);
    await expect(page.getByTestId('participar')).toHaveCount(0);
    await expect(page.getByTestId('status')).toHaveText(`Conectado como ${bia.nome}`);
  });
});

test.describe('Com sessão', () => {
  test('C6: convite-viagem mostra a viagem e quem convidou; nada é aceito por abrir; Participar envia o token uma vez e abre a viagem', async ({
    page,
  }) => {
    const s = await cenaConvite(page);
    await page.goto(caminhoDo(s.c));
    await verConvite(page, s);
    await page.waitForTimeout(500);
    expect(s.cs.contarEnviados(ACEITAR)).toBe(0);
    await page.getByTestId('participar').click();
    await naViagem(page, s);
    expect(s.cs.corpos(ACEITAR)).toEqual([{ token: s.c.token }]);
    expect(await s.cs.contarEnviadosDepois(ACEITAR), 'o token sai uma vez').toBe(1);
  });

  test('B2: já participa (consulta) → "Você já participa desta viagem.", sem Participar; nada é enviado', async ({
    page,
  }) => {
    const s = await cenaConvite(page);
    s.v.ativos.push(s.ana.id);
    await page.goto(caminhoDo(s.c));
    await expect(page.getByTestId('ja-participa')).toHaveText(JA_PARTICIPA);
    await expect(page.getByTestId('participar')).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(s.cs.contarEnviados(ACEITAR)).toBe(0);
  });

  test('B2: passou a participar entre a consulta e o toque (409 ja_participa) → "Você já participa desta viagem."', async ({
    page,
  }) => {
    const s = await cenaConvite(page);
    await page.goto(caminhoDo(s.c));
    await verConvite(page, s);
    s.v.ativos.push(s.ana.id);
    await page.getByTestId('participar').click();
    await expect(page.getByTestId('ja-participa')).toHaveText(JA_PARTICIPA);
  });

  test('C8: convite inválido na consulta e ao aceitar → a mesma mensagem, sem Participar', async ({ page }) => {
    const s = await cenaConvite(page);
    s.c.estado = 'invalido';
    await page.goto(caminhoDo(s.c));
    await expect(page.getByTestId('erro')).toBeVisible();
    const naConsulta = (await page.getByTestId('erro').innerText()).trim();
    await expect(page.getByTestId('participar')).toHaveCount(0);
    expect(await page.locator('body').innerText()).not.toContain(s.v.nome);

    const c2 = s.cs.novo(s.v, s.dono);
    await page.goto(caminhoDo(c2));
    await verConvite(page, s);
    c2.estado = 'invalido'; // cancelado entre a consulta e o toque
    await page.getByTestId('participar').click();
    await expect(page.getByTestId('erro')).toHaveText(naConsulta);
    expect.soft(naConsulta, 'texto da F02').toBe(ERRO_CONVITE);
    await expect(page).not.toHaveURL(/\/viagens\//);
  });

  test('C24: viagem cheia ao participar (409 viagem_cheia) → erro, e a tela não abre a viagem', async ({ page }) => {
    const s = await cenaConvite(page);
    await page.goto(caminhoDo(s.c));
    await verConvite(page, s);
    s.cs.responder(ACEITAR, { status: 409, json: { erro: 'viagem_cheia' } });
    await page.getByTestId('participar').click();
    await expect(page.getByTestId('erro')).toBeVisible();
    await expect(page).not.toHaveURL(/\/viagens\//);
    await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
  });

  test('O que muda na F02: convite do terminal com sessão → ignorado ("Conectado como"), sem tela de participar', async ({
    page,
  }) => {
    const s = await cenaConvite(page);
    const terminal = s.cs.novo(null, null);
    await page.goto(caminhoDo(terminal));
    await expect(page.getByTestId('status')).toHaveText(`Conectado como ${s.ana.nome}`);
    await page.waitForTimeout(500);
    for (const id of ['convite-viagem', 'participar', 'ja-participa', 'erro', 'campo-nome'])
      await expect(page.getByTestId(id), id).toHaveCount(0);
    expect(s.cs.contarEnviados(ACEITAR)).toBe(0);
  });

  test('fechar-convite → sai da tela do convite sem aceitar', async ({ page }) => {
    const s = await cenaConvite(page);
    await page.goto(caminhoDo(s.c));
    await verConvite(page, s);
    await page.getByTestId('fechar-convite').click();
    await expect(page.getByTestId('convite-viagem')).toHaveCount(0);
    expect(await s.cs.contarEnviadosDepois(ACEITAR)).toBe(0);
  });
});

test.describe('Rede, limite e repetição', () => {
  test('B5: sem internet na consulta → "Sem conexão" e consultar-de-novo; o convite não some: de volta, aparece', async ({
    page,
  }) => {
    const s = await cenaConvite(page);
    s.cs.responder(CONSULTAR, null);
    await page.goto(caminhoDo(s.c));
    await expect(page.getByTestId('erro')).toHaveText(SEM_CONEXAO);
    await expect(page.getByTestId('consultar-de-novo')).toBeVisible();
    await page.getByTestId('consultar-de-novo').click();
    await verConvite(page, s);
    expect(s.cs.corpos(CONSULTAR).at(-1)).toEqual({ token: s.c.token });
  });

  test('B5: sem internet na consulta, a pessoa recarrega a página → o convite continua no link e aparece', async ({
    page,
  }) => {
    const s = await cenaConvite(page);
    s.cs.responder(CONSULTAR, null);
    await page.goto(caminhoDo(s.c));
    await expect(page.getByTestId('erro')).toHaveText(SEM_CONEXAO);
    expect(tokenNaUrl(page), 'o token saiu do link').toBe(s.c.token);
    await page.reload();
    await verConvite(page, s);
  });

  test('B5: sem internet ao participar → "Sem conexão"; Participar continua; de volta, entra', async ({ page }) => {
    const s = await cenaConvite(page);
    await page.goto(caminhoDo(s.c));
    await verConvite(page, s);
    s.cs.responder(ACEITAR, null);
    await page.getByTestId('participar').click();
    await expect(page.getByTestId('erro')).toHaveText(SEM_CONEXAO);
    await expect(page.getByTestId('participar')).toBeVisible();
    expect(s.v.ativos).not.toContain(s.ana.id);
    await page.getByTestId('participar').click();
    await naViagem(page, s);
  });

  test('429 na consulta e ao participar → "Muitas tentativas. Espere um minuto."; o convite continua e funciona depois', async ({
    page,
  }) => {
    const s = await cenaConvite(page);
    s.cs.responder(CONSULTAR, MUITAS_429);
    await page.goto(caminhoDo(s.c));
    await expect(page.getByTestId('erro')).toHaveText(MUITAS);
    await expect(page.getByTestId('consultar-de-novo')).toBeVisible();
    await page.getByTestId('consultar-de-novo').click();
    await verConvite(page, s);
    s.cs.responder(ACEITAR, MUITAS_429);
    await page.getByTestId('participar').click();
    await expect(page.getByTestId('erro')).toHaveText(MUITAS);
    await expect(page.getByTestId('participar')).toBeVisible();
    await page.getByTestId('participar').click();
    await naViagem(page, s);
  });

  test('429 no cadastro com convite de viagem → "Muitas tentativas. Espere um minuto."; o convite continua e cria a conta depois', async ({
    page,
  }) => {
    const s = await cenaConvite(page, { conectada: false });
    s.cs.responder(OPCOES, MUITAS_429);
    await page.goto(caminhoDo(s.c));
    await page.getByTestId('campo-nome').fill('Nova Pessoa');
    await page.getByTestId('criar-conta').click();
    await expect(page.getByTestId('erro')).toHaveText(MUITAS);
    await page.getByTestId('criar-conta').click();
    await naViagem(page, s);
  });

  test('resposta perdida ao participar → "Sem conexão"; tocar de novo leva à mesma viagem', async ({ page }) => {
    const s = await cenaConvite(page);
    await page.goto(caminhoDo(s.c));
    await verConvite(page, s);
    s.cs.perder(ACEITAR);
    await page.getByTestId('participar').click();
    await expect(page.getByTestId('erro')).toHaveText(SEM_CONEXAO);
    expect(s.v.ativos).toContain(s.ana.id);
    await page.getByTestId('participar').click();
    await naViagem(page, s);
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });

  test('duplo toque em Participar (resposta lenta) → abre a viagem, sem erro', async ({ page }) => {
    const s = await cenaConvite(page);
    await page.goto(caminhoDo(s.c));
    await verConvite(page, s);
    const liberar = s.cs.segurar(ACEITAR);
    const botao = page.getByTestId('participar');
    await botao.click();
    await botao.click({ force: true, timeout: 2000 }).catch(() => undefined); // pode já estar desligado ou fora
    liberar();
    await naViagem(page, s);
    await page.waitForTimeout(300);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    expect(s.cs.contar(ACEITAR)).toBeGreaterThanOrEqual(1);
  });
});

test.describe('Link com o app já no ar', () => {
  test('em /, com a lista na tela, abrir o link na mesma aba → tela de participar', async ({ page }) => {
    const s = await cenaConvite(page);
    await abrirLista(page, s.m);
    await expect(page.getByTestId('lista-viagens')).toBeVisible();
    await page.goto(caminhoDo(s.c));
    await verConvite(page, s);
  });

  test('navegação dentro do app (voltar/avançar) para um link de convite → tela de participar', async ({ page }) => {
    const s = await cenaConvite(page);
    await abrirLista(page, s.m);
    await expect(page.getByTestId('lista-viagens')).toBeVisible();
    await irNoApp(page, caminhoDo(s.c));
    await verConvite(page, s);
  });

  // F16 (C1, C3): carregar / abre a viagem sozinho; o link tem de funcionar também a partir dela.
  for (const [como, ir] of [
    ['na mesma aba', (page: Page, c: string) => page.goto(c)],
    ['por navegação dentro do app', irNoApp],
  ] as const)
    test(`F16 C3: com a viagem aberta sozinha, abrir o link ${como} → participar, e entra na viagem do convite`, async ({
      page,
    }) => {
      const s = await cenaConvite(page);
      await page.goto('/');
      await expect(page.getByTestId('titulo-viagem')).toHaveText('Serra de Ana');
      await ir(page, caminhoDo(s.c));
      await verConvite(page, s);
      await page.getByTestId('participar').click();
      await naViagem(page, s);
    });

  test('ordem: a consulta do link antigo responde depois da do link novo → a tela fica com o novo, e Participar usa o token novo', async ({
    page,
  }) => {
    const s = await cenaConvite(page);
    const outra = s.m.viagem({ nome: 'Serra Nova', criador: s.dono });
    const novo = s.cs.novo(outra, s.dono);
    const liberar = s.cs.segurar(CONSULTAR);
    await page.goto(caminhoDo(s.c));
    await expect.poll(() => s.cs.contar(CONSULTAR)).toBe(1);
    await irNoApp(page, caminhoDo(novo));
    await expect(page.getByTestId('convite-viagem')).toContainText('Serra Nova');
    liberar();
    await page.waitForTimeout(500);
    await expect(page.getByTestId('convite-viagem')).toContainText('Serra Nova');
    await expect(page.getByTestId('convite-viagem')).not.toContainText(s.v.nome);
    await page.getByTestId('participar').click();
    await expect(page).toHaveURL(new RegExp(`/viagens/${outra.id}$`));
    expect(s.cs.corpos(ACEITAR)).toEqual([{ token: novo.token }]);
    expect(await s.cs.contarEnviadosDepois(ACEITAR), 'o token antigo não sai').toBe(1);
  });
});

test.describe('O token não vaza', () => {
  test('o token não vai para localStorage, sessionStorage, cookie, título nem console', async ({ page }) => {
    const logs: string[] = [];
    page.on('console', (m) => logs.push(m.text()));
    const s = await cenaConvite(page, { conectada: false });
    // Uma falha de rede no caminho (na verificação: o GET das opções leva o token na busca, por desenho da F02,
    // e o próprio navegador escreve no console o endereço que falhou).
    s.cs.responder(VERIFICAR, null);
    await page.goto(caminhoDo(s.c));
    await page.getByTestId('campo-nome').fill('Nova Pessoa');
    await page.getByTestId('criar-conta').click();
    await expect(page.getByTestId('erro')).toHaveText(SEM_CONEXAO);
    await page.getByTestId('criar-conta').click();
    await naViagem(page, s);
    const lugares = await page.evaluate(() => ({
      titulo: document.title,
      cookie: document.cookie,
      local: JSON.stringify(Object.entries(localStorage)),
      sessao: JSON.stringify(Object.entries(sessionStorage)),
    }));
    for (const [lugar, texto] of Object.entries({ ...lugares, console: logs.join('\n') }))
      expect(texto.includes(s.c.token), `${lugar}: ${texto.slice(0, 400)}`).toBe(false);
  });
});
