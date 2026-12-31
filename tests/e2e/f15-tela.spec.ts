import type { Page } from '@playwright/test';
import {
  CODIGO_INVALIDO,
  CODIGO_LARGO,
  ESTADOS_F15,
  irParaCodigo,
  irParaRecuperar,
  NOME_LARGO,
  OPCOES_DE_CADASTRO,
  respostaPerdida,
  simular,
  VERIFICAR_CADASTRO,
} from './f15-apoio';
import { expect, test } from './helpers';
import { conferirFaixa, ORIGEM_TESTE, TEM_SERVIDOR_TESTE } from './i01-apoio';
import { abrirConta, esperarParada } from './f16-navegar';

// F15 nos perfis iphone-pro (WebKit) e desktop (Chromium), com a API simulada: textos, medidas e mensagens.
// O fluxo de verdade, com passkey e banco, está em f15-recuperacao.passkey.spec.ts (Chromium) e em tests/unit.

// Um service worker poderia atender as requisições sem passar pelo page.route.
test.use({ serviceWorkers: 'block' });

const INVALIDO = 'Código inválido ou vencido.';
const OUTRA_CONTA = { status: 403, json: { code: 'OUTRA_CONTA', message: 'OUTRA_CONTA' } };

test.describe('Telas: medidas', () => {
  for (const estado of ESTADOS_F15) {
    test(`${estado.nome}: botões com 44 px, nada cortado e nada fora da tela`, async ({ page }) => {
      await estado.abrir(page);
      await esperarParada(page);
      const { width } = page.viewportSize()!;
      const alturas = await page
        .locator('button:visible, [role="button"]:visible, input:visible')
        .evaluateAll((els) =>
          els.map((e) => [(e as HTMLElement).dataset.testid ?? '', e.getBoundingClientRect().height] as const),
        );
      expect(alturas.length).toBeGreaterThanOrEqual(estado.controles.length);
      for (const [id, h] of alturas) expect(h, id).toBeGreaterThanOrEqual(44);

      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      for (const id of [...estado.textos, ...estado.controles]) {
        const e = page.getByTestId(id);
        if (id === 'status') {
          // Só para o leitor de tela: recortado por inteiro, não há o que ver. O Chromium dá a ele proporção visível 0, e o
          // WebKit, 1. Confere que está lá, com o texto, e recortado: se voltar a ser visto, o teste falha.
          await expect(e).toHaveAttribute('role', 'status');
          await expect(e).toHaveText(/^(Sem sessão|Conectado como .+)$/);
          const recorte = await e.evaluate((x) => {
            const c = getComputedStyle(x);
            return `${c.clipPath} | ${c.clip} | ${c.position}`;
          });
          expect(recorte, 'status recortado').toMatch(/inset\(50%\)|rect\(0px, 0px, 0px, 0px\)/);
        } else {
          await e.scrollIntoViewIfNeeded();
          await expect(e, id).toBeInViewport({ ratio: 1 });
        }
        // As letras, e não só a caixa, ficam dentro da tela; e nada é cortado com reticências.
        const letras = await e.evaluate((x) => {
          const r = document.createRange();
          r.selectNodeContents(x);
          const rs = [...r.getClientRects()];
          return {
            esquerda: Math.min(...rs.map((b) => b.left)),
            direita: Math.max(...rs.map((b) => b.right)),
            cortado: x.tagName !== 'INPUT' && x.scrollWidth > x.clientWidth + 1 && x.clientWidth > 0,
          };
        });
        expect.soft(letras.cortado, `${id} cortado`).toBe(false);
        if (id !== 'campo-codigo') {
          expect.soft(letras.esquerda, id).toBeGreaterThanOrEqual(0);
          expect.soft(letras.direita, id).toBeLessThanOrEqual(width + 0.5);
        }
      }
    });

    test(`8788, ${estado.nome}: a faixa de teste não cobre controle, em pé e baixa`, async ({ page }) => {
      test.skip(!TEM_SERVIDOR_TESTE, 'com BASE_URL o servidor da 8788 não sobe');
      await estado.abrir(page, ORIGEM_TESTE);
      const { width, height } = page.viewportSize()!;
      for (const tela of [
        { width, height },
        { width, height: 400 },
      ]) {
        await page.setViewportSize(tela);
        await conferirFaixa(page, estado.controles);
      }
    });
  }

  test('o código inteiro aparece e pode ser selecionado com o dedo', async ({ page }) => {
    await ESTADOS_F15.find((e) => e.textos.includes('codigo'))!.abrir(page);
    const c = page.getByTestId('codigo');
    await expect(c).toHaveText(CODIGO_LARGO);
    const selecao = await c.evaluate((e) => {
      const s = getComputedStyle(e) as CSSStyleDeclaration & { webkitUserSelect?: string };
      return s.webkitUserSelect || s.userSelect;
    });
    expect(selecao).not.toBe('none');
  });
});

test.describe('Sem sessão', () => {
  test('perdi-acesso "Perdi meu passkey" → campo-codigo → "Recuperar a conta de {nome}"; voltar volta', async ({
    page,
  }) => {
    const s = await simular(page);
    await page.goto('/');
    await expect(page.getByTestId('perdi-acesso')).toHaveText('Perdi meu passkey');
    for (const id of ['campo-codigo', 'recuperar', 'gerar-codigo', 'avisar-codigo', 'recuperada-em'])
      await expect(page.getByTestId(id), id).toHaveCount(0);
    await page.getByTestId('perdi-acesso').click();
    await page.getByTestId('voltar').click();
    await expect(page.getByTestId('entrar')).toBeVisible();
    await page.getByTestId('perdi-acesso').click();
    await irParaRecuperar(page, 'abcd efgh jkmn pqrs');
    expect(s.recebidos['/api/recuperacao/consultar']).toHaveLength(1);
    await expect(page.getByTestId('recuperar-nome')).toHaveText(`Recuperar a conta de ${NOME_LARGO}`);
    await expect(page.getByTestId('recuperar')).toBeVisible();
    await page.getByTestId('voltar').click();
    await expect(page.getByTestId('recuperar')).toHaveCount(0);
  });

  /** Falha na consulta e na recuperação, com a mesma mensagem esperada. */
  for (const [rotulo, consulta, opcoes, mensagem] of [
    [
      'C10/B5: código inválido',
      { status: 404, json: { erro: 'codigo_invalido' } },
      { status: 403, json: { code: 'CODIGO_INVALIDO', message: 'CODIGO_INVALIDO' } },
      INVALIDO,
    ],
    [
      'C10: limite de tentativas',
      { status: 429, json: { erro: 'muitas_tentativas' } },
      { status: 429, json: { erro: 'muitas_tentativas' } },
      'Muitas tentativas. Espere um minuto.',
    ],
    ['B4: sem internet', null, null, 'Sem conexão'],
  ] as const)
    test(`${rotulo} → "${mensagem}" ao continuar e ao recuperar; depois dá para tentar de novo`, async ({ page }) => {
      const s = await simular(page);
      await irParaCodigo(page);
      s.respostas['/api/recuperacao/consultar'] = consulta;
      await page.getByTestId('campo-codigo').fill(CODIGO_LARGO);
      await page.getByTestId('continuar-codigo').click();
      await expect(page.getByTestId('erro')).toHaveText(mensagem);
      delete s.respostas['/api/recuperacao/consultar'];
      await irParaRecuperar(page);
      await expect(page.getByTestId('erro')).toHaveCount(0);
      s.respostas['/api/auth/passkey/generate-register-options'] = opcoes;
      await page.getByTestId('recuperar').click();
      await expect(page.getByTestId('erro')).toHaveText(mensagem);
      await expect(page.getByTestId('status')).toHaveText('Sem sessão');
      // B6: qualquer falha que não seja cancelar oferece entrar.
      await expect(page.getByTestId('entrar')).toBeVisible();
    });

  test('B6: a resposta da recuperação se perde → "Sem conexão" e entrar; repetir com o código já usado → volta ao campo, com entrar', async ({
    page,
  }) => {
    const s = await simular(page, {}, 'aceito');
    await irParaCodigo(page);
    await irParaRecuperar(page);
    await expect(page.getByTestId('entrar')).toHaveCount(0);
    await respostaPerdida(page, s);
    await expect(page.getByTestId('entrar')).toBeVisible();
    s.respostas[OPCOES_DE_CADASTRO] = CODIGO_INVALIDO;
    await page.getByTestId('recuperar').click();
    await expect(page.getByTestId('campo-codigo')).toBeVisible();
    await expect(page.getByTestId('erro')).toHaveText(INVALIDO);
    await expect(page.getByTestId('entrar')).toBeVisible();
  });

  test('B6/I14 L8: a recuperação dá certo e a internet cai antes de a tela reler a sessão → "Não deu para conferir a sua conta", e Tentar de novo leva à conta, sem outro passkey', async ({
    page,
  }) => {
    const s = await simular(page, {}, 'aceito');
    await irParaCodigo(page);
    await irParaRecuperar(page);
    s.respostas[VERIFICAR_CADASTRO] = { status: 200, json: {} };
    s.respostas['/api/auth/passkey/verify-authentication'] = { status: 200, json: {} };
    s.conectado = true;
    s.respostas['/api/me'] = null;
    // A verificação responde 200; quem falha é a releitura da sessão.
    const verificou = page.waitForResponse((r) => r.url().endsWith(VERIFICAR_CADASTRO) && r.status() === 200);
    const releituraCaiu = page.waitForEvent('requestfailed', (r) => r.url().endsWith('/api/me'));
    await page.getByTestId('recuperar').click();
    await verificou;
    await releituraCaiu;
    await expect(page.getByTestId('erro')).toHaveText('Sem conexão');
    await expect(page.getByTestId('sessao-sem-resposta')).toBeVisible();
    await expect(page.getByTestId('entrar')).toHaveCount(0);
    delete s.respostas['/api/me'];
    await page.getByTestId('conferir-sessao').click();
    await expect(page.getByTestId('status')).toHaveText(`Conectado como ${NOME_LARGO}`);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    expect(s.recebidos['/api/auth/passkey/generate-authenticate-options'], 'nenhum passkey a mais').toBeUndefined();
    expect(s.recebidos[VERIFICAR_CADASTRO]).toHaveLength(1);
  });

  for (const [rotulo, resposta] of [
    ['erro 500', { status: 500, json: { code: 'ERRO_INTERNO', message: 'ERRO_INTERNO' } }],
    ['código usado no meio', CODIGO_INVALIDO],
  ] as const)
    test(`B6: a verificação responde ${rotulo} → erro, e entrar visível`, async ({ page }) => {
      const s = await simular(page, {}, 'aceito');
      await irParaCodigo(page);
      await irParaRecuperar(page);
      s.respostas[VERIFICAR_CADASTRO] = resposta;
      await page.getByTestId('recuperar').click();
      await expect(page.getByTestId('erro')).toBeVisible();
      await expect(page.getByTestId('entrar')).toBeVisible();
    });

  test('C2: entrar com o passkey de outra conta, com sessão aberta em outra aba → avisa para sair, e a tela passa a mostrar a sessão', async ({
    page,
  }) => {
    const s = await simular(page, {}, 'aceito');
    await page.goto('/');
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    s.conectado = true;
    s.respostas['/api/auth/passkey/verify-authentication'] = OUTRA_CONTA;
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('erro')).toHaveText('Você já está conectado. Saia para entrar em outra conta.');
    await expect(page.getByTestId('status')).toHaveText(`Conectado como ${NOME_LARGO}`);
    await expect(page.getByTestId('entrar')).toHaveCount(0);
    await abrirConta(page);
    await page.getByTestId('sair').click();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });

  test('C8: cancelar o passkey → "Cancelado"; B1: passkey antigo no aparelho → sugere entrar, com o botão', async ({
    page,
    browser,
  }) => {
    await simular(page, {}, 'NotAllowedError');
    await irParaCodigo(page);
    await irParaRecuperar(page);
    await page.getByTestId('recuperar').click();
    await expect(page.getByTestId('erro')).toHaveText('Cancelado');
    await expect(page.getByTestId('recuperar')).toBeVisible();
    await expect(page.getByTestId('entrar'), 'B6: cancelar não oferece entrar').toHaveCount(0);

    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    const outra = await ctx.newPage();
    await simular(outra, {}, 'InvalidStateError');
    await irParaCodigo(outra);
    await irParaRecuperar(outra);
    await outra.getByTestId('recuperar').click();
    await expect(outra.getByTestId('erro')).toHaveText(
      'Este aparelho ainda tem o seu passkey. Use Entrar com passkey.',
    );
    await expect(outra.getByTestId('entrar')).toBeVisible();
    await ctx.close();
  });
});

test.describe('Link do dono', () => {
  const semCodigoNaUrl = (page: Page) => expect.poll(() => page.url()).not.toMatch(/recuperar|WWWW/i);

  test('sem sessão: o link leva a "Recuperar a conta de…", e o código sai da URL', async ({ page }) => {
    const s = await simular(page);
    await page.goto(`/#recuperar=${CODIGO_LARGO}`);
    await expect(page.getByTestId('recuperar-nome')).toHaveText(`Recuperar a conta de ${NOME_LARGO}`);
    await semCodigoNaUrl(page);
    expect(JSON.stringify(s.recebidos['/api/recuperacao/consultar'])).toContain(CODIGO_LARGO);
  });

  test('sem sessão, link vencido → "Código inválido ou vencido."', async ({ page }) => {
    const s = await simular(page);
    s.respostas['/api/recuperacao/consultar'] = { status: 404, json: { erro: 'codigo_invalido' } };
    await page.goto(`/#recuperar=${CODIGO_LARGO}`);
    await expect(page.getByTestId('erro')).toHaveText(INVALIDO);
    await semCodigoNaUrl(page);
  });

  for (const aberto of [false, true])
    test(`B2: com sessão, ${aberto ? 'app já aberto' : 'abrindo pelo link'} → "Saia para recuperar outra conta.", e o código sai da URL`, async ({
      page,
    }) => {
      await simular(page, { conectado: true, temCodigo: true });
      if (aberto) {
        await page.goto('/');
        await expect(page.getByTestId('abrir-conta')).toBeVisible();
      }
      await page.goto(`/#recuperar=${CODIGO_LARGO}`);
      await expect(page.getByTestId('erro')).toHaveText('Saia para recuperar outra conta.');
      await abrirConta(page);
      await expect(page.getByTestId('sair')).toBeVisible();
      await expect(page.getByTestId('recuperar')).toHaveCount(0);
      await semCodigoNaUrl(page);
    });
});

test.describe('Com sessão', () => {
  test('sem código: avisar-codigo; fechar esconde; volta na próxima abertura, até gerar o código', async ({ page }) => {
    await simular(page, { conectado: true });
    await page.goto('/');
    await expect(page.getByTestId('avisar-codigo')).toHaveText(/^Guarde um código para não perder sua conta\.?$/);
    await page.getByTestId('fechar-aviso').click();
    await expect(page.getByTestId('avisar-codigo')).toHaveCount(0);
    await abrirConta(page);
    await expect(page.getByTestId('gerar-codigo')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('avisar-codigo')).toBeVisible();
    await abrirConta(page);
    await page.getByTestId('gerar-codigo').click();
    await expect(page.getByTestId('codigo')).toHaveText(CODIGO_LARGO);
    await expect(page.getByTestId('avisar-codigo')).toHaveCount(0);
    await expect(
      page.getByText(
        'Guarde fora deste iPhone, ou com alguém de confiança. Quem tiver este código entra na sua conta.',
      ),
    ).toBeVisible();
    await page.getByTestId('codigo-guardado').click();
    await expect(page.getByTestId('codigo')).toHaveCount(0);
    await page.reload();
    await abrirConta(page);
    await expect(page.getByTestId('gerar-codigo')).toBeVisible();
    await expect(page.getByText('Gerar outro código faz o anterior deixar de valer.')).toBeVisible();
    await expect(page.getByTestId('avisar-codigo')).toHaveCount(0);
    await expect(page.getByTestId('codigo')).toHaveCount(0);
  });

  test('gerar envia a conta que a tela mostra; 409 → "Este passkey é de outra conta. Nada foi gerado."', async ({
    page,
  }) => {
    const s = await simular(page, { conectado: true });
    s.respostas['/api/recuperacao/codigo'] = { status: 409, json: { erro: 'outra_conta' } };
    await page.goto('/');
    await abrirConta(page);
    await page.getByTestId('gerar-codigo').click();
    await expect(page.getByTestId('erro')).toHaveText('Este passkey é de outra conta. Nada foi gerado.');
    await expect(page.getByTestId('codigo')).toHaveCount(0);
    expect(s.recebidos['/api/recuperacao/codigo']).toEqual([{ usuarioId: 'id-de-teste' }]);
  });

  test('C2: ao confirmar, o servidor recusa o passkey de outra conta (403 OUTRA_CONTA) → "Este passkey é de outra conta. Nada foi gerado."', async ({
    page,
  }) => {
    const s = await simular(page, { conectado: true }, 'aceito');
    s.respostas['/api/recuperacao/codigo'] = { status: 403, json: { erro: 'confirme_passkey' } };
    s.respostas['/api/auth/passkey/verify-authentication'] = OUTRA_CONTA;
    await page.goto('/');
    await abrirConta(page);
    await page.getByTestId('gerar-codigo').click();
    await expect(page.getByTestId('erro')).toHaveText('Este passkey é de outra conta. Nada foi gerado.');
    await expect(page.getByTestId('codigo')).toHaveCount(0);
    await expect(page.getByTestId('status')).toHaveText(`Conectado como ${NOME_LARGO}`);
    expect(s.recebidos['/api/recuperacao/codigo'], 'nada é pedido depois da recusa').toHaveLength(1);
  });

  test('B4: sem internet ao gerar → "Sem conexão", sem código', async ({ page }) => {
    const s = await simular(page, { conectado: true });
    await page.goto('/');
    await expect(page.getByTestId('abrir-conta')).toBeVisible();
    s.respostas['/api/recuperacao/codigo'] = null;
    await abrirConta(page);
    await page.getByTestId('gerar-codigo').click();
    await expect(page.getByTestId('erro')).toHaveText('Sem conexão');
    await expect(page.getByTestId('codigo')).toHaveCount(0);
  });

  test('compartilhar-codigo entrega o código; sem o menu do aparelho, o botão não existe', async ({
    page,
    browser,
  }) => {
    await ESTADOS_F15.find((e) => e.controles.includes('compartilhar-codigo'))!.abrir(page);
    await page.getByTestId('compartilhar-codigo').click();
    await expect
      .poll(() => page.evaluate(() => JSON.stringify((window as { __compartilhado?: unknown }).__compartilhado)))
      .toContain(CODIGO_LARGO);

    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    const outra = await ctx.newPage();
    await outra.addInitScript(() =>
      Object.defineProperty(navigator, 'share', { configurable: true, value: undefined }),
    );
    await simular(outra, { conectado: true });
    await outra.goto('/');
    await abrirConta(outra);
    await outra.getByTestId('gerar-codigo').click();
    await expect(outra.getByTestId('copiar-codigo')).toBeVisible();
    await expect(outra.getByTestId('compartilhar-codigo')).toHaveCount(0);
    await ctx.close();
  });

  test('depois de recuperar: recuperada-em mostra a data, e a tela pede um código novo', async ({ page }) => {
    await simular(page, { conectado: true, nome: 'Ana', recuperadaEm: Date.UTC(2026, 8, 23, 15, 45) });
    await page.goto('/');
    await expect(page.getByTestId('recuperada-em')).toContainText('23 de setembro de 2026');
    await expect(page.getByTestId('avisar-codigo')).toBeVisible();
    await abrirConta(page);
    await expect(page.getByTestId('gerar-codigo')).toBeVisible();
  });
});
