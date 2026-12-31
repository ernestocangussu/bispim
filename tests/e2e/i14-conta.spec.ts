import type { Page } from '@playwright/test';
import { vigiarTela, vistos } from './f14-correcoes-apoio';
import { ACEITAR, caminhoDo, cenaConvite, CONSULTAR, OPCOES, VERIFICAR } from './f14-convite-simulado';
import { CODIGO_LARGO, irParaCodigo, NOME_LARGO, OPCOES_DE_CADASTRO, simular, VERIFICAR_CADASTRO } from './f15-apoio';
import { AGORA, CODIGO, irEVoltar } from './f16-apoio';
import { abrirConta, fecharCamada } from './f16-navegar';
import { expect, test } from './helpers';
import { cenaI14, rede, vencer, type Rede } from './i14-apoio';

// I14, PR 1, a conta com a rede travada (L6 a L11b): abrir o app, entrar, criar conta, recuperar, gerar código e sair. API
// simulada e relógio adiantado, sem espera real. Medidas, letra e temas da tela nova: i14-largura.spec.ts. Os prazos, um a um:
// tests/unit/i14-leituras.test.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });

const EU = /^GET \/api\/me$/;
const E500 = { status: 500, json: { erro: 'interno' } };
/** As três falhas da spec. */
const FALHAS = [
  ['presa', 'presa'],
  ['sem rede', 'sem rede'],
  ['com erro 500', E500],
] as const;
const ENTRADA = ['entrar', 'criar-conta', 'perdi-acesso', 'campo-codigo', 'recuperar'];

const semResposta = (page: Page) => page.getByTestId('sessao-sem-resposta');
const deNovo = (page: Page) => page.getByTestId('conferir-sessao');

/** A tela nova, com o botão, e nenhum caminho de entrar. */
async function naTelaNova(page: Page, onde = 'sem resposta'): Promise<void> {
  await expect(semResposta(page), onde).toBeVisible();
  await expect(page.getByText('Não deu para conferir a sua conta.'), onde).toBeVisible();
  await expect(deNovo(page), onde).toHaveText('Tentar de novo');
  await expect(page.getByTestId('erro'), onde).toBeVisible();
  await expect(page.getByTestId('status'), onde).toHaveText('Sem resposta');
  for (const id of ENTRADA) await expect(page.getByTestId(id), `${onde}: ${id}`).toHaveCount(0);
}
async function naEntrada(page: Page, onde = 'entrada'): Promise<void> {
  await expect(page.getByTestId('status'), onde).toHaveText('Sem sessão');
  await expect(page.getByTestId('entrar'), onde).toBeVisible();
  await expect(semResposta(page), onde).toHaveCount(0);
}
/** Deixa a leitura da sessão falhar do jeito pedido: presa, só depois do prazo. */
async function falhar(page: Page, r: Rede, pedidos = 1): Promise<void> {
  if (r.modo === 'presa') await vencer(page, r, undefined, pedidos);
  else await expect.poll(() => r.pedidos).toBeGreaterThanOrEqual(pedidos);
}

// ---------------------------------------------------------------------------------------------------------------------
test.describe('L6: abrir o app', () => {
  for (const [nome, modo] of FALHAS)
    for (const caminho of ['/viagens/v1/lugares', '/admin/viagens/v1/reservas'])
      test(`L6: ${caminho}, com a sessão ${nome}: a tela nova; tentar de novo ainda sem rede continua nela; com a rede boa, abre o endereço pedido`, async ({
        page,
      }) => {
        await cenaI14(page);
        const eu = await rede(page, EU, modo);
        await page.goto(caminho);
        await falhar(page, eu);
        await naTelaNova(page);
        await expect(page.getByTestId('erro')).toHaveText(modo === E500 ? /\S/ : 'Sem conexão');
        await deNovo(page).click();
        await falhar(page, eu, 2);
        await naTelaNova(page, 'segunda tentativa');
        eu.modo = 'boa';
        await deNovo(page).click();
        await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
        await expect(page).toHaveURL(new RegExp(`${caminho}$`));
        await expect(semResposta(page)).toHaveCount(0);
        await expect(page.getByTestId('erro')).toHaveCount(0);
      });

  test('L6: presa por 14 s e respondida: abre a viagem, sem a tela nova', async ({ page }) => {
    await cenaI14(page);
    const eu = await rede(page, EU);
    await page.goto('/viagens/v1');
    await expect.poll(() => eu.pedidos).toBe(1);
    await page.clock.fastForward(14_000);
    await expect(page.getByTestId('status')).toHaveText('Verificando…');
    await expect(semResposta(page)).toHaveCount(0);
    await eu.soltar(0);
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await page.clock.fastForward(10_000);
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await expect(semResposta(page)).toHaveCount(0);
  });

  for (const [nome, modo] of FALHAS)
    test(`L6: com convite e a sessão ${nome}: conectada, tentar de novo mostra o convite, e participar entra na viagem`, async ({
      page,
    }) => {
      await page.clock.install({ time: AGORA });
      const s = await cenaConvite(page);
      const eu = await rede(page, EU, modo);
      await page.goto(caminhoDo(s.c));
      await falhar(page, eu);
      await naTelaNova(page);
      eu.modo = 'boa';
      await deNovo(page).click();
      await expect(page.getByTestId('convite-viagem')).toContainText(s.v.nome);
      await page.getByTestId('participar').click();
      await expect(page.getByTestId('titulo-viagem')).toHaveText(s.v.nome);
      expect(s.cs.contar(ACEITAR)).toBe(1);
    });

  test('L6: com convite, sem conta: tentar de novo leva ao cadastro, e o convite vale', async ({ page }) => {
    await page.clock.install({ time: AGORA });
    const s = await cenaConvite(page, { conectada: false });
    const eu = await rede(page, EU);
    await page.goto(caminhoDo(s.c));
    await vencer(page, eu);
    await naTelaNova(page);
    await expect(page.getByTestId('campo-nome')).toHaveCount(0);
    eu.modo = 'boa';
    await deNovo(page).click();
    await naEntrada(page);
    await page.getByTestId('campo-nome').fill('Nova Pessoa');
    await page.getByTestId('criar-conta').click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText(s.v.nome);
    expect(s.v.ativos).toHaveLength(2);
  });

  for (const [nome, modo] of FALHAS)
    test(`L6: com link de recuperação e a sessão ${nome}: tentar de novo leva a "Recuperar a conta de…", e o código sai do endereço`, async ({
      page,
    }) => {
      await page.clock.install({ time: AGORA });
      const s = await simular(page, {}, 'aceito');
      const eu = await rede(page, EU, modo);
      await page.goto(`/#recuperar=${CODIGO_LARGO}`);
      await falhar(page, eu);
      await naTelaNova(page);
      eu.modo = 'boa';
      await deNovo(page).click();
      await expect(page.getByTestId('recuperar-nome')).toHaveText(`Recuperar a conta de ${NOME_LARGO}`);
      expect(s.recebidos['/api/recuperacao/consultar']).toHaveLength(1);
      await expect.poll(() => page.url()).not.toMatch(/recuperar|WWWW/i);
    });

  test('L6: link de recuperação aberto com a tela nova já à vista: tentar de novo leva a "Recuperar a conta de…"', async ({
    page,
  }) => {
    await page.clock.install({ time: AGORA });
    await simular(page, {}, 'aceito');
    const eu = await rede(page, EU, 'sem rede');
    await page.goto('/');
    await naTelaNova(page);
    await page.goto(`/#recuperar=${CODIGO_LARGO}`);
    eu.modo = 'boa';
    if (await semResposta(page).isVisible()) await deNovo(page).click();
    await expect(page.getByTestId('recuperar-nome')).toHaveText(`Recuperar a conta de ${NOME_LARGO}`);
  });

  test('L6: Tentar de novo não abre duas leituras juntas, e a resposta de uma tentativa vencida, depois da boa, não muda nada', async ({
    page,
  }) => {
    await cenaI14(page);
    const eu = await rede(page, EU);
    await page.goto('/viagens/v1');
    await vencer(page, eu);
    await naTelaNova(page);
    await deNovo(page).click();
    await expect.poll(() => eu.presos.length).toBe(2);
    // O toque direto no elemento passa por cima da espera do Playwright por um botão ligado.
    await deNovo(page).evaluate((b: HTMLElement) => b.click());
    await page.waitForTimeout(300);
    expect(eu.presos.length, 'o segundo toque não pede de novo').toBe(2);
    await expect(semResposta(page), 'a tela não pisca durante a tentativa').toBeVisible();
    await eu.soltar(1);
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await eu.soltar(0);
    await page.clock.fastForward(20_000);
    await page.waitForTimeout(300);
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await expect(semResposta(page)).toHaveCount(0);
  });

  test('L6: sair do app na tela nova e voltar depois de 1 min: ela continua com o botão, e ele funciona', async ({
    page,
  }) => {
    await cenaI14(page);
    const eu = await rede(page, EU);
    await page.goto('/viagens/v1');
    await expect.poll(() => eu.pedidos).toBe(1);
    // O prazo vence com o app em segundo plano.
    await irEVoltar(page, () => page.clock.fastForward(61_000));
    await page.waitForTimeout(300);
    if (eu.pedidos > 1) await vencer(page, eu);
    await naTelaNova(page);
    eu.modo = 'boa';
    await deNovo(page).click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
  });
});

test('L7: a sessão responde 401 na abertura: a tela de entrar, sem mensagem', async ({ page }) => {
  const m = await cenaI14(page);
  m.eu = null;
  const eu = await rede(page, EU);
  await page.goto('/viagens/v1');
  await expect.poll(() => eu.pedidos).toBe(1);
  await page.clock.fastForward(14_000);
  await eu.soltar(0);
  await naEntrada(page);
  await expect(page.getByTestId('perdi-acesso')).toBeVisible();
  await expect(page.getByTestId('erro')).toHaveCount(0);
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('L8: a ação deu certo, e só a releitura da sessão falhou', () => {
  for (const [nome, modo] of FALHAS) {
    test(`L8: entrar, com a releitura ${nome}: a tela nova; tentar de novo abre a conta, sem repetir o passkey`, async ({
      page,
    }) => {
      await page.clock.install({ time: AGORA });
      const s = await cenaConvite(page, { conectada: false });
      const eu = await rede(page, EU, 'boa');
      await page.goto('/');
      await naEntrada(page);
      const antes = eu.pedidos;
      eu.modo = modo;
      await page.getByTestId('entrar').click();
      await falhar(page, eu, antes + 1);
      await naTelaNova(page);
      eu.modo = 'boa';
      await deNovo(page).click();
      await expect(page.getByTestId('status')).toHaveText('Conectado como Ana Clara');
      await expect(page.getByTestId('erro')).toHaveCount(0);
      expect(s.cs.contar('/api/auth/passkey/generate-authenticate-options')).toBe(1);
      expect(s.cs.contar('/api/auth/passkey/verify-authentication')).toBe(1);
    });

    test(`L8: criar conta pelo convite, com a releitura ${nome}: tentar de novo abre a conta, já na viagem, sem repetir o passkey`, async ({
      page,
    }) => {
      await page.clock.install({ time: AGORA });
      const s = await cenaConvite(page, { conectada: false });
      const eu = await rede(page, EU, 'boa');
      await page.goto(caminhoDo(s.c));
      await page.getByTestId('campo-nome').fill('Nova Pessoa');
      await naEntrada(page);
      const antes = eu.pedidos;
      eu.modo = modo;
      await page.getByTestId('criar-conta').click();
      await falhar(page, eu, antes + 1);
      await naTelaNova(page);
      eu.modo = 'boa';
      await deNovo(page).click();
      await expect(page.getByTestId('status')).toHaveText('Conectado como Nova Pessoa');
      await expect(page.getByTestId('titulo-viagem')).toHaveText(s.v.nome);
      await expect(page.getByTestId('erro')).toHaveCount(0);
      expect([s.cs.contar(OPCOES), s.cs.contar(VERIFICAR)]).toEqual([1, 1]);
      expect(s.v.ativos).toHaveLength(2);
    });

    test(`L8: recuperar, com a releitura ${nome}: tentar de novo abre a conta, sem repetir o passkey`, async ({
      page,
    }) => {
      await page.clock.install({ time: AGORA });
      const s = await simular(page, {}, 'aceito');
      const eu = await rede(page, EU, 'boa');
      await irParaCodigo(page);
      await page.getByTestId('campo-codigo').fill(CODIGO_LARGO);
      await page.getByTestId('continuar-codigo').click();
      await expect(page.getByTestId('recuperar-nome')).toBeVisible();
      s.respostas[VERIFICAR_CADASTRO] = { status: 200, json: {} };
      s.conectado = true;
      const antes = eu.pedidos;
      eu.modo = modo;
      await page.getByTestId('recuperar').click();
      await falhar(page, eu, antes + 1);
      await naTelaNova(page);
      eu.modo = 'boa';
      await deNovo(page).click();
      await expect(page.getByTestId('status')).toHaveText(`Conectado como ${NOME_LARGO}`);
      await expect(page.getByTestId('erro')).toHaveCount(0);
      expect([s.recebidos[OPCOES_DE_CADASTRO]!.length, s.recebidos[VERIFICAR_CADASTRO]!.length]).toEqual([1, 1]);
    });
  }

  test('L5: a verificação do passkey é gravação: respondida depois de 40 s, a pessoa entra', async ({ page }) => {
    await page.clock.install({ time: AGORA });
    await cenaConvite(page, { conectada: false });
    const verificar = await rede(page, /^POST \/api\/auth\/passkey\/verify-authentication$/);
    await page.goto('/');
    await page.getByTestId('entrar').click();
    await expect.poll(() => verificar.pedidos).toBe(1);
    await page.clock.fastForward(40_000);
    await page.waitForTimeout(300);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    await verificar.soltar(0);
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana Clara');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('L9: gerar código com a releitura que falha', () => {
  const RELEITURAS = /^GET \/api\/(me|recuperacao)$/;
  /** Gera o código com a releitura no modo pedido. */
  async function gerar(page: Page, modo: Rede['modo']) {
    await cenaI14(page);
    await page.goto('/viagens/v1');
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await abrirConta(page);
    await expect(page.getByTestId('gerar-codigo')).toBeEnabled();
    const r = await rede(page, RELEITURAS, modo);
    await vigiarTela(page);
    await page.getByTestId('gerar-codigo').click();
    await expect(page.getByTestId('codigo')).toHaveText(CODIGO);
    await expect.poll(() => r.pedidos, 'houve releitura').toBeGreaterThan(0);
    return r;
  }
  const semErro = async (page: Page) =>
    expect((await vistos(page)).mensagens.filter((t) => t.startsWith('erro'))).toEqual([]);

  for (const [nome, modo] of FALHAS)
    test(`L9: ${nome}: o código fica na tela, sem erro; "Já guardei" funciona, e gerar de novo também`, async ({
      page,
    }) => {
      const r = await gerar(page, modo);
      if (modo === 'presa') await vencer(page, r);
      await page.waitForTimeout(300);
      await expect(page.getByTestId('codigo')).toHaveText(CODIGO);
      await expect(page.getByTestId('titulo-viagem')).toHaveCount(1);
      await expect(page.locator('dialog button[aria-disabled="true"], dialog button:disabled')).toHaveCount(0);
      await semErro(page);
      await expect(semResposta(page)).toHaveCount(0);
      r.modo = 'boa';
      await page.getByTestId('codigo-guardado').click();
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await abrirConta(page);
      await page.getByTestId('gerar-codigo').click();
      const confirmar = page.getByTestId('confirmar');
      await expect(confirmar.or(page.getByTestId('codigo')).first()).toBeVisible();
      if (await confirmar.isVisible()) await confirmar.click();
      await expect(page.getByTestId('codigo')).toHaveText(CODIGO);
      await semErro(page);
    });

  test('L9: fechar e reabrir a folha durante a releitura presa não trava nada', async ({ page }) => {
    const r = await gerar(page, 'presa');
    // A folha pode ficar ocupada durante a releitura; no máximo até o prazo.
    const guardar = page.getByTestId('codigo-guardado');
    await guardar.click();
    await page.waitForTimeout(500);
    if (await page.getByTestId('codigo').count()) {
      await vencer(page, r);
      await guardar.click();
    }
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await abrirConta(page);
    await page.clock.fastForward(15_200);
    await page.waitForTimeout(300);
    await expect(page.locator('dialog button[aria-disabled="true"], dialog button:disabled')).toHaveCount(0);
    await semErro(page);
    await fecharCamada(page);
    await abrirConta(page);
    r.modo = 'boa';
    await page.getByTestId('sair').click();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('L10: sair com a releitura que falha', () => {
  for (const [nome, modo] of FALHAS)
    for (const caminho of ['/viagens/v1/lugares', '/admin/viagens/v1/reservas'])
      test(`L10: ${caminho}, ${nome}: a tela de entrar, sem nada da conta anterior, com o endereço limpo`, async ({
        page,
      }) => {
        const m = await cenaI14(page);
        await page.goto(caminho);
        await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
        await abrirConta(page);
        const eu = await rede(page, EU, modo);
        await page.getByTestId('sair').click();
        await expect.poll(() => m.eu, 'saiu no servidor').toBeNull();
        await expect.poll(() => eu.pedidos, 'a sessão é relida').toBe(1);
        if (modo === 'presa') await vencer(page, eu);
        await naEntrada(page);
        await expect(page.locator('body')).not.toContainText(/Praia|Museu|Farol|Ana|Bia/);
        await expect(page.locator('dialog[open]')).toHaveCount(0);
        await expect(page).toHaveURL(caminho.startsWith('/admin') ? /:\d+\/(admin)?$/ : /:\d+\/$/);
        // Voltar no navegador não traz a conta de volta.
        await page.clock.fastForward(20_000);
        await page.waitForTimeout(300);
        await naEntrada(page, 'depois do prazo');
        await expect(page.locator('body')).not.toContainText(/Praia|Museu|Farol|Bia/);
      });

  test('Bordas: sair da conta com uma leitura presa: nenhum erro aparece depois do prazo', async ({ page }) => {
    await cenaI14(page);
    const reservas = await rede(page, /\/reservas$/);
    await page.goto('/viagens/v1');
    await expect.poll(() => reservas.pedidos).toBe(1);
    await abrirConta(page);
    await vigiarTela(page);
    await page.getByTestId('sair').click();
    await naEntrada(page);
    await page.clock.fastForward(16_000);
    await page.waitForTimeout(400);
    await naEntrada(page);
    expect((await vistos(page)).mensagens).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('L11: criar conta com a consulta do convite presa', () => {
  test('L11: sem a entrada automática na viagem: o cadastro termina em até 15 s depois do passkey, e o convite não se perde', async ({
    page,
  }) => {
    await page.clock.install({ time: AGORA });
    const s = await cenaConvite(page, { conectada: false });
    // Pior caso: nem o cadastro nem a entrada automática depois dele puseram a pessoa na viagem; só o convite leva a ela.
    s.cs.falhaEntrada = true;
    const aceitar = await rede(page, new RegExp(`^POST ${ACEITAR}$`), 'sem rede');
    const consulta = await rede(page, new RegExp(`^POST ${CONSULTAR}$`));
    await page.goto(caminhoDo(s.c));
    await page.getByTestId('campo-nome').fill('Nova Pessoa');
    await page.getByTestId('criar-conta').click();
    await expect.poll(() => s.cs.contar(VERIFICAR)).toBe(1);
    await page.waitForTimeout(300);
    await page.clock.fastForward(15_200);
    await expect(page.getByTestId('status')).toHaveText('Conectado como Nova Pessoa');
    expect([s.cs.contar(OPCOES), s.cs.contar(VERIFICAR)]).toEqual([1, 1]);
    // Vencidas as consultas que ainda restarem, o convite continua ali: com a rede boa, a pessoa entra na viagem.
    consulta.modo = 'boa';
    await page.clock.fastForward(15_200);
    await page.waitForTimeout(300);
    s.cs.falhaEntrada = false;
    expect(new URL(page.url()).searchParams.get('convite'), 'o convite continua no endereço').toBe(s.c.token);
    aceitar.modo = 'boa';
    await page.reload();
    await expect(page.getByTestId('participar')).toBeVisible();
    await page.getByTestId('participar').click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText(s.v.nome);
  });

  test('L11: a entrada automática na viagem funciona: o cadastro termina em até 15 s depois do passkey, e a viagem abre', async ({
    page,
  }) => {
    await page.clock.install({ time: AGORA });
    const s = await cenaConvite(page, { conectada: false });
    // O cadastro não pôs a pessoa na viagem; quem põe é o pedido de aceitar o convite, que o app faz sozinho.
    s.cs.falhaEntrada = true;
    await rede(page, new RegExp(`^POST ${CONSULTAR}$`));
    await page.goto(caminhoDo(s.c));
    await page.getByTestId('campo-nome').fill('Nova Pessoa');
    await page.getByTestId('criar-conta').click();
    await expect.poll(() => s.cs.contar(VERIFICAR)).toBe(1);
    await page.waitForTimeout(300);
    await page.clock.fastForward(15_200);
    await expect(page.getByTestId('status')).toHaveText('Conectado como Nova Pessoa');
    await expect(page.getByTestId('titulo-viagem')).toHaveText(s.v.nome);
    expect(s.cs.contar(ACEITAR), 'entrou sozinha, uma vez').toBe(1);
    expect(s.v.ativos).toHaveLength(2);
    expect([s.cs.contar(OPCOES), s.cs.contar(VERIFICAR)]).toEqual([1, 1]);
    await expect.poll(() => page.url(), 'o convite usado sai do endereço').not.toContain('convite');
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('L11b: consultar o código de recuperação', () => {
  const CONSULTA = /^POST \/api\/recuperacao\/consultar$/;
  const digitar = async (page: Page) => {
    await page.clock.install({ time: AGORA });
    await simular(page, {}, 'aceito');
    const r = await rede(page, CONSULTA);
    await irParaCodigo(page);
    await page.getByTestId('campo-codigo').fill(CODIGO_LARGO);
    await page.getByTestId('continuar-codigo').click();
    await expect.poll(() => r.pedidos).toBe(1);
    return r;
  };

  test('L11b: presa: aos 15 s, "Sem conexão"; o código digitado fica, e Continuar funciona de novo', async ({
    page,
  }) => {
    const r = await digitar(page);
    await page.clock.fastForward(14_000);
    await page.waitForTimeout(200);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    await page.clock.fastForward(1_200);
    await expect(page.getByTestId('erro')).toHaveText('Sem conexão');
    await expect(page.getByTestId('campo-codigo')).toHaveValue(CODIGO_LARGO);
    r.modo = 'boa';
    await page.getByTestId('continuar-codigo').click();
    await expect(page.getByTestId('recuperar-nome')).toHaveText(`Recuperar a conta de ${NOME_LARGO}`);
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });

  test('L11b: com a resposta aos 14 s, funciona', async ({ page }) => {
    const r = await digitar(page);
    await page.clock.fastForward(14_000);
    await r.soltar(0);
    await expect(page.getByTestId('recuperar-nome')).toHaveText(`Recuperar a conta de ${NOME_LARGO}`);
    await page.clock.fastForward(10_000);
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });

  test('L11b: código inválido depois de uma tentativa presa: a mensagem de hoje', async ({ page }) => {
    const r = await digitar(page);
    await vencer(page, r);
    await expect(page.getByTestId('erro')).toHaveText('Sem conexão');
    r.modo = { status: 404, json: { erro: 'codigo_invalido' } };
    await page.getByTestId('continuar-codigo').click();
    await expect(page.getByTestId('erro')).toHaveText('Código inválido ou vencido.');
  });

  test('L11b: pelo link do dono, com a consulta presa: "Sem conexão", com o código no campo, e Continuar funciona', async ({
    page,
  }) => {
    await page.clock.install({ time: AGORA });
    await simular(page, {}, 'aceito');
    const r = await rede(page, CONSULTA);
    await page.goto(`/#recuperar=${CODIGO_LARGO}`);
    await vencer(page, r);
    await expect(page.getByTestId('erro')).toHaveText('Sem conexão');
    await expect(page.getByTestId('campo-codigo')).toHaveValue(CODIGO_LARGO);
    r.modo = 'boa';
    await page.getByTestId('continuar-codigo').click();
    await expect(page.getByTestId('recuperar-nome')).toBeVisible();
  });
});
