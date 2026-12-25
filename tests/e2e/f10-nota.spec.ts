import type { Page } from '@playwright/test';
import {
  abrirIphone,
  abrirLugares,
  abrirMenu,
  APAGAR,
  cartao,
  D,
  ENDERECO,
  ESCRITA,
  GRAVAR_NOTA,
  IPHONE,
  IPHONE_LUGARES,
  J,
  LER,
  semCamada,
  VISITAR,
  type MundoF10,
} from './f10-apoio';
import {
  abrirNota,
  campoNota,
  continuarEditando,
  dialogoNota,
  NOTA,
  notaNoCartao,
  salvarNota,
  textoVisto,
} from './f10-nota-apoio';
import { SEM_REDE } from './f14-tela-apoio';
import { irEVoltar } from './f16-apoio';
import { abrirBarra, esperarLeitura } from './f16-navegar';
import { pergunta, recusarAvisos } from './f16-texto-apoio';
import { expect, test } from './helpers';

// F10, PR 6: a nota do lugar na tela, com a API simulada: os caminhos principais e o que só existe na tela (fechar, foco,
// mensagens, o texto que não pode sumir). Permissão, conflito, limites e contagem: tests/unit/f10-nota.test.ts e
// tests/scripts/f10-nota.test.ts; larguras: f10-nota-largura.spec.ts; simulado contra a API: f10-contrato.passkey.spec.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });

const soNoComputador = () =>
  test.skip(test.info().project.name !== 'desktop', 'igual nos dois motores: só no computador');
const soNoIphone = () => test.skip(test.info().project.name !== 'iphone-pro', 'as abas do iPhone');
const fechou = (page: Page) => expect(campoNota(page)).toHaveCount(0);
const farol = (m: MundoF10) => m.lugarPorId('farol')!;
/** Sai do app por mais de 60 s e volta: a tela relê os lugares. Pede `page.clock.install()` antes de abrir. */
async function reler(page: Page, m: MundoF10) {
  const lidas = m.contarEnviados(LER);
  await irEVoltar(page, () => page.clock.fastForward(61_000));
  await expect.poll(() => m.contarEnviados(LER), 'releu').toBeGreaterThan(lidas);
  await esperarLeitura(page);
}
const abrirFarol = async (page: Page, nota?: string, eu: 'ana' | 'bia' = 'ana') => {
  const r = await abrirLugares(page, { eu, mais: (m) => void (nota && (farol(m).nota = nota)) });
  await esperarLeitura(page);
  return r;
};

test('C60: membro que não criou nem o lugar nem a viagem escreve, muda e apaga a nota; ela aparece em todos os dias, continua ao recarregar, e o foco volta ao menu', async ({
  page,
}) => {
  const { m } = await abrirFarol(page, undefined, 'bia');
  await expect(page.locator('[data-testid^="nota-lugar-"]')).toHaveCount(0);
  await abrirMenu(page, 'cafe', D(8));
  await expect(page.getByTestId('editar-nota')).toHaveText('Escrever nota');
  await page.getByTestId('editar-nota').click();
  await expect(campoNota(page)).toBeFocused();
  await expect(campoNota(page)).toHaveValue('');
  // Enter quebra a linha, e não salva.
  for (const [i, linha] of NOTA.split('\n').entries()) {
    if (i) await page.keyboard.press('Enter');
    await page.keyboard.type(linha);
  }
  await expect(campoNota(page)).toHaveValue(NOTA);
  expect(await m.contarEnviadosDepois(GRAVAR_NOTA)).toBe(0);
  await salvarNota(page).click();
  await semCamada(page);
  await expect(page.getByTestId('aviso')).toContainText('Nota salva.');
  await expect(page.getByTestId(`opcoes-lugar-cafe-${D(8)}`)).toBeFocused();
  expect(m.corpos(GRAVAR_NOTA)).toEqual([{ nota: NOTA, antes: null }]);
  for (const vez of ['ao salvar', 'ao recarregar']) {
    for (const d of [D(8), D(9)]) {
      await expect(notaNoCartao(page, 'cafe', d), vez).toBeVisible();
      expect(await textoVisto(page, 'cafe', d), vez).toBe(NOTA);
    }
    await expect(page.locator('[data-testid^="nota-lugar-"]'), 'só no lugar dela').toHaveCount(2);
    if (vez === 'ao salvar') await page.reload();
  }
  await esperarLeitura(page);

  await abrirMenu(page, 'cafe', D(9));
  await expect(page.getByTestId('editar-nota')).toHaveText('Editar nota');
  await page.getByTestId('editar-nota').click();
  await expect(campoNota(page)).toHaveValue(NOTA);
  await campoNota(page).fill('fecha às 17h');
  await salvarNota(page).click();
  await semCamada(page);
  await expect(notaNoCartao(page, 'cafe', D(8))).toHaveText('fecha às 17h');
  await esperarLeitura(page);

  // Salvar vazio apaga.
  await abrirNota(page, 'cafe', D(8));
  await campoNota(page).fill('');
  await salvarNota(page).click();
  await semCamada(page);
  await expect(page.locator('[data-testid^="nota-lugar-"]')).toHaveCount(0);
  expect(m.lugarPorId('cafe')).toMatchObject({ nota: null, nome: 'Café & Pão', dias: [D(8), D(9)] });
});

test.describe('C64: fechar', () => {
  /** Entra em Lugares pelo Roteiro, para o voltar ter para onde ir dentro do app. */
  const entrar = async (page: Page) => {
    const { m } = await abrirLugares(page, {
      caminho: ENDERECO.replace('/lugares', ''),
      mais: (m) => (farol(m).nota = NOTA),
    });
    await expect(page.getByTestId('titulo-viagem')).toBeVisible();
    await esperarLeitura(page);
    await abrirBarra(page);
    await page.getByTestId('aba-lugares').click();
    await expect(cartao(page, 'farol', VISITAR)).toBeVisible();
    await semCamada(page);
    await esperarLeitura(page);
    return m;
  };
  const JEITOS: Record<string, (page: Page) => Promise<unknown>> = {
    Cancelar: (page) => dialogoNota(page).getByTestId('cancelar').click(),
    X: (page) => dialogoNota(page).getByTestId('fechar-folha').click(),
    Esc: (page) => page.keyboard.press('Escape'),
    voltar: (page) => page.evaluate(() => history.back()),
  };
  const noEndereco = (page: Page) => expect(page).toHaveURL(new RegExp(`${ENDERECO}$`));

  for (const [jeito, fechar] of Object.entries(JEITOS)) {
    test(`C64: ${jeito}, com o texto mudado: pergunta; "Continuar editando" mantém o texto; "Descartar" fecha sem gravar`, async ({
      page,
    }) => {
      const m = await entrar(page);
      await abrirNota(page, 'farol', VISITAR);
      const texto = `${NOTA}\nmais uma`;
      await campoNota(page).fill(texto);
      for (const vez of [1, 2]) {
        await fechar(page);
        await expect(pergunta(page), `vez ${vez}`).toBeVisible();
        await continuarEditando(page, texto);
        await noEndereco(page);
      }
      await fechar(page);
      await pergunta(page).getByTestId('confirmar').click();
      await fechou(page);
      await semCamada(page);
      expect(await m.contarEnviadosDepois(GRAVAR_NOTA)).toBe(0);
      expect(farol(m).nota).toBe(NOTA);
    });

    test(`C64: ${jeito}, sem mudança ou com o texto devolvido: fecha direto, sem pergunta`, async ({ page }) => {
      const m = await entrar(page);
      for (const devolvido of [false, true]) {
        // O voltar pode ter saído de Lugares.
        if (!page.url().endsWith(ENDERECO)) {
          await abrirBarra(page);
          await page.getByTestId('aba-lugares').click();
          await semCamada(page);
        }
        await abrirNota(page, 'farol', VISITAR);
        if (devolvido) {
          await campoNota(page).fill('outra');
          await campoNota(page).fill(NOTA);
        }
        await fechar(page);
        await fechou(page);
        await page.waitForTimeout(300);
        await expect(pergunta(page)).toHaveCount(0);
        await esperarLeitura(page);
      }
      expect(await m.contarEnviadosDepois(GRAVAR_NOTA)).toBe(0);
    });
  }

  test('C64: durante o salvamento nada fecha o diálogo nem troca a tela; com a resposta, conclui', async ({ page }) => {
    const m = await entrar(page);
    await abrirNota(page, 'farol', VISITAR);
    await campoNota(page).fill('nova');
    const soltar = m.segurar(GRAVAR_NOTA);
    await salvarNota(page).click();
    await expect.poll(() => m.contar(GRAVAR_NOTA), 'o pedido chegou').toBe(1);
    const tentar: Record<string, () => Promise<unknown>> = {
      // Desligado ou não, o botão não pode fechar.
      Cancelar: () => dialogoNota(page).getByTestId('cancelar').dispatchEvent('click'),
      X: () => dialogoNota(page).getByTestId('fechar-folha').dispatchEvent('click'),
      Esc: () => page.keyboard.press('Escape'),
      'Esc de novo': () => page.keyboard.press('Escape'),
      voltar: () => page.evaluate(() => history.back()),
      'voltar de novo': () => page.evaluate(() => history.back()),
      'Salvar de novo': () => salvarNota(page).dispatchEvent('click'),
    };
    for (const [nome, fazer] of Object.entries(tentar)) {
      if (nome === 'X' && (await dialogoNota(page).getByTestId('fechar-folha').count()) === 0) continue;
      await fazer();
      await page.waitForTimeout(250);
      await expect(campoNota(page), nome).toBeVisible();
      await expect(campoNota(page), nome).toHaveValue('nova');
      await expect(pergunta(page), nome).toHaveCount(0);
      await noEndereco(page);
    }
    soltar();
    await fechou(page);
    await semCamada(page);
    await expect(notaNoCartao(page, 'farol', VISITAR)).toHaveText('nova');
    await noEndereco(page);
    expect(await m.contarEnviadosDepois(GRAVAR_NOTA), 'um pedido só').toBe(1);
  });

  test('Interface: recarregar com o texto mudado mostra o aviso do navegador; sem mudança, não', async ({ page }) => {
    const avisos = recusarAvisos(page);
    await entrar(page);
    await abrirNota(page, 'farol', VISITAR);
    await campoNota(page).press('End');
    await page.keyboard.type(' e mais');
    const texto = await campoNota(page).inputValue();
    await page.evaluate(() => void setTimeout(() => location.reload(), 0));
    await expect.poll(() => avisos.vistos).toBe(1);
    await expect(campoNota(page)).toHaveValue(texto);
    await campoNota(page).fill(NOTA);
    await page.evaluate(() => {
      (window as unknown as { __marca: boolean }).__marca = true;
      setTimeout(() => location.reload(), 0);
    });
    await expect
      .poll(() => page.evaluate(() => !!(window as unknown as { __marca?: boolean }).__marca).catch(() => true))
      .toBe(false);
    expect(avisos.vistos).toBe(1);
  });
});

test.describe('C62: outra pessoa mudou a nota', () => {
  test('C62: mostra a nota atual, mantém o texto, e o próximo Salvar parte da nota mostrada', async ({ page }) => {
    const { m } = await abrirFarol(page, 'antiga');
    await abrirNota(page, 'farol', VISITAR);
    await campoNota(page).fill('o meu texto');
    farol(m).nota = 'da Bia\nem duas linhas';
    await salvarNota(page).click();
    await expect(page.getByTestId('nota-mudou')).toHaveText(
      'Outra pessoa mudou esta nota. Junte os textos, ou salve para ficar só o seu.',
    );
    await expect(page.getByTestId('nota-atual')).toBeVisible();
    expect(await page.getByTestId('nota-atual').innerText()).toBe('da Bia\nem duas linhas');
    await expect(campoNota(page)).toHaveValue('o meu texto');
    const [atual, campo] = [await page.getByTestId('nota-atual').boundingBox(), await campoNota(page).boundingBox()];
    expect(atual!.y + atual!.height, 'a nota atual fica acima do campo').toBeLessThanOrEqual(campo!.y);
    // Mudou de novo antes de salvar.
    farol(m).nota = 'da Bia, corrigida';
    await salvarNota(page).click();
    await expect(page.getByTestId('nota-atual')).toHaveText('da Bia, corrigida');
    await expect(campoNota(page)).toHaveValue('o meu texto');
    await campoNota(page).fill('da Bia, corrigida, e o meu texto');
    await salvarNota(page).click();
    await semCamada(page);
    expect(farol(m).nota).toBe('da Bia, corrigida, e o meu texto');
    expect(m.corpos(GRAVAR_NOTA).map((c) => (c as { antes: unknown }).antes)).toEqual([
      'antiga',
      'da Bia\nem duas linhas',
      'da Bia, corrigida',
    ]);
  });

  test('C62: outra pessoa apagou a nota: diz isso, sem nota atual, e Salvar põe o texto', async ({ page }) => {
    soNoComputador();
    const { m } = await abrirFarol(page, 'antiga');
    await abrirNota(page, 'farol', VISITAR);
    await campoNota(page).fill('o meu texto');
    farol(m).nota = null;
    await salvarNota(page).click();
    await expect(page.getByTestId('nota-mudou')).toHaveText(
      'Outra pessoa apagou esta nota. Salve para pôr o seu texto.',
    );
    await expect(page.getByTestId('nota-atual')).toHaveCount(0);
    await expect(campoNota(page)).toHaveValue('o meu texto');
    await salvarNota(page).click();
    await semCamada(page);
    expect(farol(m).nota).toBe('o meu texto');
  });

  test('C62: ao apagar, a outra pessoa tinha mudado: nada é apagado antes de um novo Salvar', async ({ page }) => {
    soNoComputador();
    const { m } = await abrirFarol(page, 'antiga');
    await abrirNota(page, 'farol', VISITAR);
    await campoNota(page).fill('');
    farol(m).nota = 'da Bia';
    await salvarNota(page).click();
    await expect(page.getByTestId('nota-atual')).toHaveText('da Bia');
    expect(farol(m).nota).toBe('da Bia');
    await salvarNota(page).click();
    await semCamada(page);
    expect(farol(m).nota).toBeNull();
  });

  test('Interface: a releitura com o diálogo aberto não mexe no texto nem no `antes`', async ({ page }) => {
    soNoComputador();
    await page.clock.install();
    const { m } = await abrirFarol(page, 'antiga');
    await abrirNota(page, 'farol', VISITAR);
    await campoNota(page).fill('o meu texto');
    farol(m).nota = 'da Bia';
    await reler(page, m);
    await expect(campoNota(page)).toHaveValue('o meu texto');
    await salvarNota(page).click();
    await expect(page.getByTestId('nota-atual')).toHaveText('da Bia');
    expect(m.corpos(GRAVAR_NOTA)).toEqual([{ nota: 'o meu texto', antes: 'antiga' }]);
    expect(farol(m).nota).toBe('da Bia');
  });
});

test.describe('C63, C65 e C66: o texto fica quando não grava', () => {
  test.beforeEach(soNoComputador);

  test('C63: a resposta se perde depois de gravar: relê e conclui, sem erro', async ({ page }) => {
    const { m } = await abrirFarol(page);
    await abrirNota(page, 'farol', VISITAR);
    await campoNota(page).fill('  nova \n');
    m.perder(GRAVAR_NOTA);
    await salvarNota(page).click();
    await semCamada(page);
    await expect(notaNoCartao(page, 'farol', VISITAR)).toHaveText('nova');
    await expect(page.getByTestId('erro')).toHaveCount(0);
    expect(await m.contarEnviadosDepois(GRAVAR_NOTA)).toBe(1);
  });

  for (const gravou of [true, false])
    test(`C63: ${gravou ? 'grava, mas a resposta e a releitura se perdem' : 'sem rede, nada é gravado'}: mensagem no diálogo e texto no lugar; salvar de novo conclui`, async ({
      page,
    }) => {
      const { m } = await abrirFarol(page, 'antiga');
      await abrirNota(page, 'farol', VISITAR);
      await campoNota(page).fill('nova');
      if (gravou) {
        m.perder(GRAVAR_NOTA);
        m.regra(/^GET \/api\/viagens/, SEM_REDE, 'resposta', 99);
      } else m.regra(GRAVAR_NOTA, SEM_REDE);
      await salvarNota(page).click();
      await expect(dialogoNota(page).getByTestId('erro')).toBeVisible();
      await expect(campoNota(page)).toHaveValue('nova');
      expect(farol(m).nota).toBe(gravou ? 'nova' : 'antiga');
      m.religar();
      await salvarNota(page).click();
      await semCamada(page);
      await expect(notaNoCartao(page, 'farol', VISITAR)).toHaveText('nova');
      await expect(page.getByTestId('erro')).toHaveCount(0);
    });

  test('C65: com 1.001 caracteres Salvar não envia, e a mensagem fica no campo; o contador só nos últimos 100; 1.000 grava inteiro', async ({
    page,
  }) => {
    const { m } = await abrirFarol(page);
    await abrirNota(page, 'farol', VISITAR);
    const restam = page.getByTestId('nota-restam');
    await campoNota(page).fill('a'.repeat(899));
    await expect(restam).toHaveCount(0);
    await campoNota(page).fill('a'.repeat(900));
    await expect(restam).toContainText('100');
    // O emoji de família conta 1.
    await campoNota(page).fill(`${'a'.repeat(989)}👨‍👩‍👧‍👦`);
    await expect(restam).toContainText('10');
    await campoNota(page).fill('a'.repeat(1001));
    await salvarNota(page).click();
    const erro = page.getByTestId('erro-lugar-nota');
    await expect(erro).toBeVisible();
    await expect(campoNota(page)).toBeFocused();
    expect((await campoNota(page).getAttribute('aria-describedby'))?.split(' ')).toContain(
      await erro.getAttribute('id'),
    );
    await expect(campoNota(page), 'nada é cortado').toHaveValue('a'.repeat(1001));
    expect(await m.contarEnviadosDepois(GRAVAR_NOTA)).toBe(0);
    await campoNota(page).fill('a'.repeat(1000));
    await salvarNota(page).click();
    await semCamada(page);
    expect(farol(m).nota).toBe('a'.repeat(1000));
  });

  test('C65: só espaços vira sem nota', async ({ page }) => {
    const { m } = await abrirFarol(page, 'antiga');
    await abrirNota(page, 'farol', VISITAR);
    await campoNota(page).fill('  \n  ');
    await salvarNota(page).click();
    await semCamada(page);
    expect(farol(m).nota).toBeNull();
    await expect(notaNoCartao(page, 'farol', VISITAR)).toHaveCount(0);
  });

  test('C66: limite da viagem: a mensagem aparece no diálogo e o texto fica no campo', async ({ page }) => {
    const { m, v } = await abrirFarol(page);
    for (let i = 0; i < 60; i++) m.lugar(v, m.pessoas.get('bia')!, { id: `n${i}`, nota: 'x'.repeat(1000) });
    await abrirNota(page, 'farol', VISITAR);
    await campoNota(page).fill('não cabe');
    await salvarNota(page).click();
    await expect(dialogoNota(page).getByTestId('erro')).toBeVisible();
    await expect(campoNota(page)).toHaveValue('não cabe');
    expect(farol(m).nota).toBeNull();
  });
});

test.describe('C67: lugar excluído, e excluir um lugar com nota', () => {
  const sumir = (m: MundoF10) => (m.lugares = m.lugares.filter((l) => l.id !== 'farol'));
  /** O diálogo continua, com o texto para copiar e sem Salvar; fechar ainda pergunta. */
  const semLugar = async (page: Page, texto: string) => {
    await expect(page.getByTestId('nota-sem-lugar')).toBeVisible();
    await expect(page.getByTestId('nota-sem-lugar')).toContainText(/não existe mais/);
    await expect(salvarNota(page)).toHaveCount(0);
    await expect(campoNota(page)).toBeVisible();
    await expect(campoNota(page)).toHaveValue(texto);
    await expect(cartao(page, 'farol', VISITAR)).toHaveCount(0);
    await dialogoNota(page).getByTestId('cancelar').click();
    await continuarEditando(page, texto);
    await dialogoNota(page).getByTestId('cancelar').click();
    await pergunta(page).getByTestId('confirmar').click();
    await fechou(page);
    await semCamada(page);
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
  };

  test('C67: o lugar foi excluído, e Salvar recebe 404: o diálogo fica, com o texto e o motivo, sem Salvar', async ({
    page,
  }) => {
    const { m } = await abrirFarol(page, 'antiga');
    await abrirNota(page, 'farol', VISITAR);
    await campoNota(page).fill('texto comprido que não pode sumir');
    sumir(m);
    await salvarNota(page).click();
    await semLugar(page, 'texto comprido que não pode sumir');
  });

  test('C67: a releitura mostra que o lugar foi excluído com o diálogo aberto: o diálogo fica, com o texto e o motivo', async ({
    page,
  }) => {
    soNoComputador();
    await page.clock.install();
    const { m } = await abrirFarol(page, 'antiga');
    await abrirNota(page, 'farol', VISITAR);
    await campoNota(page).fill('texto comprido que não pode sumir');
    sumir(m);
    await reler(page, m);
    await semLugar(page, 'texto comprido que não pode sumir');
  });

  const confirmacao = (page: Page) => page.getByRole('alertdialog');
  const pedirExclusao = async (page: Page) => {
    await abrirMenu(page, 'farol', VISITAR);
    await page.getByTestId('excluir-lugar').click();
    await expect(confirmacao(page)).toBeVisible();
  };

  test('C67: excluir um lugar com nota avisa e a mostra; trocada depois de abrir, nada é apagado antes de uma nova confirmação', async ({
    page,
  }) => {
    const { m } = await abrirFarol(page, NOTA);
    await pedirExclusao(page);
    await expect(confirmacao(page)).toContainText('A nota dele também será apagada.');
    await expect(page.getByTestId('nota-a-apagar')).toBeVisible();
    expect(await page.getByTestId('nota-a-apagar').innerText()).toBe(NOTA);
    farol(m).nota = 'trocada pela Bia';
    await confirmacao(page).getByTestId('confirmar').click();
    await expect(page.getByTestId('nota-a-apagar')).toHaveText('trocada pela Bia');
    await expect(confirmacao(page)).toBeVisible();
    await page.waitForTimeout(300);
    expect(m.lugarPorId('farol'), 'nada foi apagado').toBeDefined();
    expect(m.corpos(APAGAR)).toEqual([{ nota: NOTA }]);
    // Desistir não apaga.
    await confirmacao(page).getByTestId('cancelar').click();
    await semCamada(page);
    await expect(notaNoCartao(page, 'farol', VISITAR)).toHaveText('trocada pela Bia');
    await esperarLeitura(page);
    await pedirExclusao(page);
    await confirmacao(page).getByTestId('confirmar').click();
    await expect(cartao(page, 'farol', VISITAR)).toHaveCount(0);
    await semCamada(page);
    expect(m.corpos(APAGAR)).toEqual([{ nota: NOTA }, { nota: 'trocada pela Bia' }]);
  });

  test('C67: sem nota, a confirmação não fala dela; escrita depois de abrir, nada é apagado antes de confirmar de novo', async ({
    page,
  }) => {
    soNoComputador();
    const { m } = await abrirFarol(page);
    await pedirExclusao(page);
    await expect(confirmacao(page)).not.toContainText(/nota/i);
    await expect(page.getByTestId('nota-a-apagar')).toHaveCount(0);
    farol(m).nota = 'escrita agora';
    await confirmacao(page).getByTestId('confirmar').click();
    await expect(confirmacao(page)).toContainText('A nota dele também será apagada.');
    await expect(page.getByTestId('nota-a-apagar')).toHaveText('escrita agora');
    expect(m.lugarPorId('farol')).toBeDefined();
    await confirmacao(page).getByTestId('confirmar').click();
    await expect(cartao(page, 'farol', VISITAR)).toHaveCount(0);
    expect(m.corpos(APAGAR)).toEqual([{ nota: null }, { nota: 'escrita agora' }]);
  });
});

const HTML = '<b>negrito</b> <img src="x" onerror="window.__xss=1"> https://exemplo.test/a?b=1&c=2';
const comoTexto = async (page: Page, id: string, b: string) => {
  const nota = notaNoCartao(page, id, b);
  await expect(nota).toHaveText(HTML);
  await expect(nota.locator('b, img, a, script')).toHaveCount(0);
  expect(await nota.evaluate((e) => !!e.closest('a, button')), 'fora de link').toBe(false);
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
};

test('C69: no computador, nota com HTML e link aparece como texto, também na confirmação de excluir', async ({
  page,
}) => {
  soNoComputador();
  await abrirFarol(page, HTML);
  await comoTexto(page, 'farol', VISITAR);
  await abrirMenu(page, 'farol', VISITAR);
  await page.getByTestId('excluir-lugar').click();
  await expect(page.getByTestId('nota-a-apagar')).toHaveText(HTML);
  await expect(page.getByTestId('nota-a-apagar').locator('b, img, a')).toHaveCount(0);
});

for (const [onde, caminho] of [
  ['Roteiro', IPHONE],
  ['Lugares', IPHONE_LUGARES],
] as const)
  test(`C68/C69: iPhone, ${onde}: a nota inteira, com as linhas, fora do link; tocar nela não abre nada; o lugar ainda abre o Google Maps`, async ({
    page,
  }) => {
    soNoIphone();
    const fora: string[] = [];
    await page.context().route(/^https?:\/\/(?!localhost[:/])/, (r) => {
      fora.push(r.request().url());
      return r.fulfill({ status: 200, contentType: 'text/html', body: '<title>Mapa</title>' });
    });
    const longa = `${NOTA}\n\n${'linha comprida que ocupa a largura toda e continua. '.repeat(6).trim()}`;
    const { m } = await abrirIphone(page, {
      caminho,
      eu: 'bia',
      mais: (m) => {
        m.lugarPorId('cafe')!.nota = longa;
        m.lugarPorId('bar')!.nota = HTML;
      },
    });
    for (const d of [J(15), J(17)]) expect(await textoVisto(page, 'cafe', d), d).toBe(longa);
    await expect(notaNoCartao(page, 'bar2', J(23)), 'sem nota, nada').toHaveCount(0);
    await comoTexto(page, 'bar', J(17));

    const nota = notaNoCartao(page, 'cafe', J(15));
    await nota.scrollIntoViewIfNeeded();
    expect(await nota.evaluate((e) => !!e.closest('a, button, [role="button"]')), 'fora do link').toBe(false);
    const selecao = await nota.evaluate((e) => {
      for (let p: Element | null = e; p; p = p.parentElement) {
        const s = getComputedStyle(p);
        const v = s.userSelect || s.webkitUserSelect;
        if (v !== 'auto') return v;
      }
      return 'auto';
    });
    expect(selecao, 'dá para selecionar').not.toBe('none');
    const paginas = page.context().pages().length;
    const caixa = (await nota.boundingBox())!;
    for (const f of [0.1, 0.5, 0.9]) await nota.click({ position: { x: caixa.width * f, y: caixa.height * f } });
    await page.waitForTimeout(300);
    expect(page.context().pages()).toHaveLength(paginas);
    expect(fora).toEqual([]);
    expect(new URL(page.url()).pathname).toBe(caminho);
    await semCamada(page);

    const link = cartao(page, 'cafe', J(15)).getByTestId('ver-no-maps');
    const [nova] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
    await nova.waitForLoadState();
    expect(fora.at(-1)).toBe(new URL(m.lugarPorId('cafe')!.mapsLink).href);
    await nova.close();
    expect(await m.contarEnviadosDepois(ESCRITA), 'só leitura').toBe(0);
  });
