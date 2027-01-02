import type { Page } from '@playwright/test';
import { irParaRecuperar } from './f15-apoio';
import { irEVoltar } from './f16-apoio';
import { abrirConta, esperarParada } from './f16-navegar';
import {
  abrirApp,
  ANEXO,
  API,
  banco,
  CADASTRO,
  comCasa,
  comInternet,
  conteudo,
  CONVITE,
  DE_ANA,
  errosDoApp,
  EU,
  guardados,
  guardarTudo,
  nadaNoBanco,
  nadaSemInternet,
  passou,
  proibidos,
  SAIR,
  semInternet,
  TROCAR_NOME,
  tudoSemInternet,
  verGuardados,
  VIAGENS,
  vigiar,
  type Montagem,
} from './f20-apoio';
import { expect, test } from './helpers';

// F20, PR 2: quem pode ver os guardados (C11 e C12) e a chave "Guardar neste iPhone" (C14 e C14b). O app e o service worker de
// verdade, com a API simulada e a rede mandada por um servidor do próprio teste (f20-apoio.ts). Sessão encerrada (C13):
// f20-consultar.spec.ts. Com passkey e servidor de verdade: f20-guardados.passkey.spec.ts.

test.use({ timezoneId: 'America/Sao_Paulo' });
test.describe.configure({ timeout: 90_000 });
test.beforeEach(({ browserName: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'só no iPhone');
});

async function tocarEmSair(page: Page): Promise<void> {
  await abrirConta(page);
  await page.getByTestId('sair').click();
}

test.describe('C11: Sair', () => {
  test('C11: a saída normal: escondido logo após o toque, antes da resposta; depois dela, nada no banco, nem o nome da conta', async ({
    context,
    baseURL,
  }) => {
    await comCasa(context, baseURL!, async (x) => {
      const page = await guardarTudo(x);
      x.c.rede([SAIR, 'presa'], [/./, 'cai']);
      await tocarEmSair(page);
      await expect.poll(() => x.c.contar(SAIR)).toBe(1);
      // Outra abertura do app, com a saída ainda sem resposta.
      const outra = await abrirApp(x);
      await expect(outra.getByText('Sem conexão').first()).toBeVisible();
      await passou(5000);
      await expect(outra.getByTestId('abrir-guardados')).toHaveCount(0);
      await expect(outra.locator('body')).not.toContainText(DE_ANA);
      await outra.close();
      await expect(page.getByTestId('abrir-guardados')).toHaveCount(0);
      await expect(page.getByTestId('tela-guardados')).toHaveCount(0);

      x.c.rede();
      x.c.soltar();
      await expect(page.getByTestId('status')).toHaveText('Sem sessão');
      await expect(page.locator('body')).not.toContainText(DE_ANA);
      await nadaNoBanco(x.parada);
      expect(JSON.stringify((await banco(x.parada)).dono ?? {})).not.toContain('Ana');
      await page.close();
      await nadaSemInternet(x, 'depois de sair');
      expect(errosDoApp(x)).toEqual([]);
    });
  });

  test('C11: a resposta de Sair se perde e a rede some: continua escondido, também ao reabrir; com internet, o banco é limpo', async ({
    context,
    baseURL,
  }) => {
    await comCasa(context, baseURL!, async (x) => {
      const page = await guardarTudo(x);
      x.c.rede([SAIR, 'perdida'], [/./, 'cai']);
      await tocarEmSair(page);
      await expect.poll(() => x.c.contar(SAIR)).toBe(1);
      expect(x.m.eu, 'premissa: o servidor encerrou a sessão').toBeNull();
      await passou(1500);
      await expect(page.getByTestId('abrir-guardados')).toHaveCount(0);
      await page.close();
      await nadaSemInternet(x, 'reabrir');
      await comInternet(x);
      const outra = await abrirApp(x);
      await expect(outra.getByTestId('entrar')).toBeVisible();
      await passou(1500);
      await expect(outra.getByTestId('abrir-guardados'), 'na entrada').toHaveCount(0);
      await expect(outra.locator('body')).not.toContainText(DE_ANA);
      await nadaNoBanco(x.parada);
      await outra.close();
      await nadaSemInternet(x, 'no fim');
    });
  });

  for (const [nome, falha] of [
    ['500', 500],
    ['429', 429],
    ['o pedido não chega ao servidor', 'cai'],
  ] as const)
    // Desde o PR 3a (C25), sem resposta o app não sabe se a saída valeu: volta sozinho em até 45 s. Recusada, volta na hora.
    test(`C11 e C25: Sair falha (${nome}) e a sessão continua: tudo volta ${falha === 'cai' ? 'sozinho, em até 45 s' : 'na hora'}, sem baixar de novo`, async ({
      context,
      baseURL,
    }) => {
      await comCasa(context, baseURL!, async (x) => {
        const page = await guardarTudo(x);
        const antes = await conteudo(x.parada);
        const de = x.c.pedidos.length;
        x.c.rede([SAIR, falha]);
        const toque = Date.now();
        await tocarEmSair(page);
        await expect.poll(() => x.c.contar(SAIR)).toBe(1);
        await expect(page.getByTestId('erro')).toBeVisible();
        await expect(page.getByTestId('status')).toHaveText('Conectado como Ana Exemplo');
        await expect
          .poll(async () => (await banco(x.parada)).dono, {
            message: 'sem a marca de saída',
            timeout: falha === 'cai' ? 45_000 - (Date.now() - toque) : 5_000,
          })
          .toMatchObject({
            conta: 'ana',
            saida: null,
          });
        expect(await conteudo(x.parada)).toEqual(antes);
        await page.close();
        await tudoSemInternet(x, nome);
        expect(x.c.contar(ANEXO, de)).toBe(0);
      });
    });

  for (const [nome, falha] of [
    ['500', 500],
    ['429', 429],
  ] as const)
    test(`C11: Sair falha (${nome}) e a rede some em seguida: fica escondido; com internet e a mesma conta, tudo volta`, async ({
      context,
      baseURL,
    }) => {
      await comCasa(context, baseURL!, async (x) => {
        const page = await guardarTudo(x);
        const antes = await conteudo(x.parada);
        x.c.rede([SAIR, falha], [/./, 'cai']);
        await tocarEmSair(page);
        await expect(page.getByTestId('erro')).toBeVisible();
        await passou(1500);
        await page.close();
        await nadaSemInternet(x, 'sem saber da sessão');
        await comInternet(x);
        const de = x.c.pedidos.length;
        const outra = await abrirApp(x);
        await expect.poll(async () => (await banco(x.parada)).dono?.saida, { timeout: 15_000 }).toBeNull();
        expect(await conteudo(x.parada)).toEqual(antes);
        await outra.close();
        await tudoSemInternet(x, nome);
        expect(x.c.contar(ANEXO, de)).toBe(0);
      });
    });

  for (const [nome, saida] of [
    ['com a saída certa', 'boa'],
    ['com a resposta de Sair perdida', 'perdida'],
  ] as const)
    test(`C11: o download a caminho durante a saída não volta a gravar, ${nome}`, async ({ context, baseURL }) => {
      await comCasa(context, baseURL!, async (x) => {
        x.c.rede([ANEXO, 'presa']);
        const page = await abrirApp(x);
        await expect.poll(() => x.c.contar(ANEXO), { timeout: 15_000 }).toBe(1);
        x.c.rede([SAIR, saida]);
        await tocarEmSair(page);
        await expect.poll(() => x.c.contar(SAIR)).toBe(1);
        // O arquivo estava pronto no servidor antes da saída: chega com a sessão de antes.
        x.m.entrarComo(x.ana);
        x.c.soltar();
        x.m.entrarComo(null);
        await expect(page.getByTestId('entrar')).toBeVisible();
        await passou(2000);
        await nadaNoBanco(x.parada);
        expect(x.c.contar(ANEXO), 'nenhum outro é pedido').toBe(1);
        await page.close();
        await nadaSemInternet(x, nome);
      });
    });

  test('C11: duas abas: sair numa apaga e esconde também para a outra, que estava baixando e não volta a gravar', async ({
    context,
    baseURL,
  }) => {
    await comCasa(context, baseURL!, async (x) => {
      const sai = await abrirApp(x);
      await expect(sai.getByTestId('titulo-viagem')).toBeVisible();
      const baixa = await abrirApp(x);
      await expect(baixa.getByTestId('titulo-viagem')).toBeVisible();
      await guardados(x.parada, Object.values(x.ids));
      await passou(1500);
      // Um anexo novo, que a outra aba começa a baixar.
      x.m.anexo(x.pousada, x.ana, 'voucher.pdf', Buffer.from('%PDF-1.7 inventado'));
      x.c.rede([ANEXO, 'presa']);
      const de = x.c.pedidos.length;
      await baixa.getByTestId('atualizar').click();
      await expect.poll(() => x.c.contar(ANEXO, de), { timeout: 15_000 }).toBe(1);

      x.c.rede();
      await tocarEmSair(sai);
      await expect(sai.getByTestId('status')).toHaveText('Sem sessão');
      await nadaNoBanco(x.parada);
      x.m.entrarComo(x.ana);
      x.c.soltar();
      x.m.entrarComo(null);
      await passou(2000);
      await nadaNoBanco(x.parada, 'depois de chegar o arquivo da outra aba');
      await irEVoltar(baixa, () => passou(200));
      await baixa
        .getByTestId('atualizar')
        .click({ timeout: 2000 })
        .catch(() => undefined);
      await expect(baixa.getByTestId('entrar')).toBeVisible();
      await expect(baixa.getByTestId('abrir-guardados')).toHaveCount(0);
      await nadaNoBanco(x.parada, 'no fim');
      await Promise.all([sai.close(), baixa.close()]);
      await nadaSemInternet(x, 'duas abas');
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C12: outra conta', () => {
  /** O vigia esquece o que viu até o servidor aceitar a entrada: até ali, a tela ainda é a da conta anterior. */
  const anotarDesdeAEntrada = (x: Montagem) =>
    x.ctx.addInitScript(() => {
      const w = window as unknown as { __proibidos: string[] };
      const original = window.fetch;
      window.fetch = async (...a: Parameters<typeof fetch>) => {
        const r = await original(...a);
        const url = a[0] instanceof Request ? a[0].url : String(a[0]);
        // Um quadro de folga: a resposta acabou de chegar, e a tela ainda é a pintada antes dela.
        if (/\/verify-(authentication|registration)/.test(url) && r.ok)
          requestAnimationFrame(() => requestAnimationFrame(() => (w.__proibidos.length = 0)));
        return r;
      };
    });

  /** Ana com tudo guardado e a sessão encerrada; a entrada está aberta, e a Bia vai entrar. */
  async function biaVaiEntrar(x: Montagem, caminho = '/'): Promise<Page> {
    await (await guardarTudo(x)).close();
    x.m.entrarComo(null);
    x.c.quemEntra = () => x.bia;
    // O vigia começa a anotar quando o servidor aceita a entrada: até ali, a tela é a de quem saiu, com os guardados da Ana.
    await vigiar(x.ctx, DE_ANA);
    await anotarDesdeAEntrada(x);
    const page = await abrirApp(x, caminho);
    await expect(page.getByTestId('abrir-guardados')).toBeVisible();
    expect(await proibidos(page), 'controle: o vigia vê o nome da Ana na entrada').toContain('Ana Exemplo');
    return page;
  }

  test('C12: a Bia entra no iPhone da Ana: nunca vê nada dela, nem por um instante; no banco, só o que é da Bia', async ({
    context,
    baseURL,
  }) => {
    await comCasa(context, baseURL!, async (x) => {
      const daBia = x.m.reserva(x.m.viagemPorId('ilha')!, x.bia, {
        id: 'barco',
        tipo: 'evento',
        titulo: 'Barco da Bia',
        inicio: { local: '2027-01-12T09:00', fuso: 'America/Sao_Paulo' },
      });
      const anexo = x.m.anexo(daBia, x.bia, 'barco.pdf', x.bytes.cartao).id;
      const page = await biaVaiEntrar(x);
      await page.getByTestId('entrar').click();
      await expect(page.getByTestId('status')).toHaveText('Conectado como Bia Exemplo');
      await guardados(x.parada, [anexo]);
      expect(await proibidos(page)).toEqual([]);
      const b = await banco(x.parada);
      expect(b.dono).toMatchObject({ conta: 'bia', nome: 'Bia Exemplo', saida: null });
      expect(b.viagens.map((v) => v.id)).toEqual(['ilha']);
      await page.close();
      await semInternet(x);
      const outra = await abrirApp(x);
      await verGuardados(outra);
      await expect(outra.getByTestId('guardado-reserva-barco')).toBeVisible();
      await expect(outra.locator('body')).not.toContainText(DE_ANA);
    });
  });

  /** A Bia entra, o servidor aceita, e as leituras que dizem quem ela é ficam presas. */
  async function entraSemResposta(x: Montagem): Promise<Page> {
    const page = await biaVaiEntrar(x);
    x.c.rede([EU, 'presa'], [VIAGENS, 'presa']);
    await page.getByTestId('entrar').click();
    await expect.poll(() => x.m.eu?.id).toBe('bia');
    await expect.poll(() => x.c.contar(EU), 'a conta foi pedida').toBeGreaterThan(0);
    await passou(3000);
    return page;
  }

  test('C12: a Bia entra e a conta demora a responder: enquanto isso, nada da Ana na tela', async ({
    context,
    baseURL,
  }) => {
    await comCasa(context, baseURL!, async (x) => {
      const page = await entraSemResposta(x);
      expect(await proibidos(page)).toEqual([]);
      await expect(page.getByTestId('abrir-guardados')).toHaveCount(0);
    });
  });

  test('C12: a Bia entra, a conta não responde e ela fecha o app: ao reabrir sem internet, nada da Ana; com internet, só o que é da Bia', async ({
    context,
    baseURL,
  }) => {
    await comCasa(context, baseURL!, async (x) => {
      await (await entraSemResposta(x)).close();
      await nadaSemInternet(x, 'sem saber quem é');
      await comInternet(x);
      const outra = await abrirApp(x);
      await expect(outra.getByTestId('titulo-viagem')).toHaveText('Ilha da Bia');
      await expect
        .poll(async () => (await banco(x.parada)).viagens.map((v) => v.id), { timeout: 15_000 })
        .toEqual(['ilha']);
      expect((await banco(x.parada)).anexos).toEqual({});
      expect(await proibidos(outra)).toEqual([]);
    });
  });

  // P684: os outros dois caminhos de entrada, com a mesma demora.
  for (const [nome, caminho, entrar] of [
    [
      'cria conta por convite',
      `/?convite=${CONVITE}`,
      async (page: Page) => {
        await page.getByTestId('campo-nome').fill('Bia Exemplo');
        await page.getByTestId('criar-conta').click();
      },
    ],
    [
      'recupera a conta dela',
      '/',
      async (page: Page) => {
        await page.getByTestId('perdi-acesso').click();
        await irParaRecuperar(page);
        await expect(page.getByTestId('recuperar-nome')).toContainText('Bia Exemplo');
        await page.getByTestId('recuperar').click();
      },
    ],
  ] as const)
    test(`C12: a Bia ${nome} e a conta demora a responder: nada da Ana na tela, nem ao fechar e reabrir sem internet; com internet, só o que é da Bia`, async ({
      context,
      baseURL,
    }) => {
      await comCasa(context, baseURL!, async (x) => {
        const page = await biaVaiEntrar(x, caminho);
        x.c.rede([EU, 'presa'], [VIAGENS, 'presa']);
        const de = x.c.pedidos.length;
        await entrar(page);
        await expect.poll(() => x.c.contar(CADASTRO, de), 'o servidor aceitou').toBe(1);
        await expect.poll(() => x.m.eu?.id).toBe('bia');
        await expect.poll(() => x.c.contar(EU, de), 'a conta foi pedida').toBeGreaterThan(0);
        await passou(3000);
        expect(await proibidos(page)).toEqual([]);
        await expect(page.getByTestId('abrir-guardados')).toHaveCount(0);
        await page.close();
        await nadaSemInternet(x, 'sem saber quem é');

        await comInternet(x);
        const outra = await abrirApp(x);
        await expect(outra.getByTestId('titulo-viagem')).toHaveText('Ilha da Bia');
        await expect
          .poll(async () => (await banco(x.parada)).viagens.map((v) => v.id), { timeout: 15_000 })
          .toEqual(['ilha']);
        expect((await banco(x.parada)).anexos).toEqual({});
        expect(await proibidos(outra)).toEqual([]);
      });
    });

  test('C12: a conta já é outra quando o app abre, e quando a rede volta com os guardados da Ana abertos: some tudo', async ({
    context,
    baseURL,
  }) => {
    await comCasa(context, baseURL!, async (x) => {
      await (await guardarTudo(x)).close();
      await semInternet(x);
      const aberta = await abrirApp(x);
      await verGuardados(aberta);
      await expect(aberta.getByTestId('guardado-reserva-farol')).toBeVisible();
      x.m.entrarComo(x.bia);
      await vigiar(x.ctx, DE_ANA);
      await comInternet(x);
      // Outra aba abre já com a Bia: o vigia está nela desde antes de carregar.
      const nova = await abrirApp(x);
      await expect(nova.getByTestId('titulo-viagem')).toHaveText('Ilha da Bia');
      expect(await proibidos(nova)).toEqual([]);
      await expect
        .poll(async () => (await banco(x.parada)).viagens.map((v) => v.id), { timeout: 15_000 })
        .toEqual(['ilha']);
      expect((await banco(x.parada)).anexos).toEqual({});
      expect(await proibidos(nova)).toEqual([]);
      // A aba antiga, ao voltar a ela.
      await irEVoltar(aberta, () => passou(200));
      await expect(aberta.locator('body')).not.toContainText(DE_ANA, { timeout: 15_000 });
      await expect(aberta.getByTestId('tela-guardados')).toHaveCount(0);
    });
  });

  // P700: a resposta da troca de nome da Ana, atrasada.
  const NOVO = 'Ana Renomeada';

  /** Anota na página quando o app termina de ler a resposta da troca de nome. Instalar antes de abrir o app. */
  const anotarTrocaDeNome = (x: Montagem) =>
    x.ctx.addInitScript(() => {
      const w = window as unknown as { __trocaLida: number };
      w.__trocaLida = 0;
      const original = window.fetch;
      window.fetch = async (...a: Parameters<typeof fetch>) => {
        const r = await original(...a);
        const metodo = a[1]?.method ?? (a[0] instanceof Request ? a[0].method : 'GET');
        if (metodo.toUpperCase() !== 'PATCH' || new URL(r.url).pathname !== '/api/me' || !r.ok) return r;
        for (const ler of ['json', 'text'] as const) {
          const lerDeVerdade = r[ler].bind(r) as () => Promise<unknown>;
          Object.defineProperty(r, ler, {
            value: async () => {
              const corpo = await lerDeVerdade();
              // Dois quadros: o app já recebeu o corpo e a tela já foi pintada com ele.
              requestAnimationFrame(() => requestAnimationFrame(() => w.__trocaLida++));
              return corpo;
            },
          });
        }
        return r;
      };
    });
  const trocaLida = (page: Page) => page.evaluate(() => (window as unknown as { __trocaLida: number }).__trocaLida);

  /** A Ana troca o nome em "Sua conta"; o servidor aceita, e a resposta fica presa. */
  async function trocarNomeSemResposta(x: Montagem, page: Page): Promise<void> {
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana Exemplo');
    x.c.rede([TROCAR_NOME, 'atrasada']);
    await abrirConta(page);
    await page.getByTestId('editar-meu-nome').click();
    await page.getByTestId('campo-meu-nome').fill(NOVO);
    await page.getByTestId('salvar-meu-nome').click();
    await expect.poll(() => x.c.contar(TROCAR_NOME), 'o pedido chegou').toBe(1);
    await expect.poll(() => x.ana.nome, 'o servidor aceitou').toBe(NOVO);
    expect(await trocaLida(page), 'a resposta está presa').toBe(0);
  }

  test('C12 (P700): a resposta da troca de nome da Ana chega depois de a Bia entrar: o nome da Bia fica, na tela e nos guardados', async ({
    context,
    baseURL,
  }) => {
    await comCasa(context, baseURL!, async (x) => {
      const daBia = x.m.reserva(x.m.viagemPorId('ilha')!, x.bia, {
        id: 'barco',
        tipo: 'evento',
        titulo: 'Barco da Bia',
        inicio: { local: '2027-01-12T09:00', fuso: 'America/Sao_Paulo' },
      });
      const anexo = x.m.anexo(daBia, x.bia, 'barco.pdf', x.bytes.cartao).id;
      x.c.quemEntra = () => x.bia;
      await vigiar(x.ctx, new RegExp(`${DE_ANA.source}|${NOVO}`));
      await anotarDesdeAEntrada(x);
      await anotarTrocaDeNome(x);
      const page = await guardarTudo(x);
      await trocarNomeSemResposta(x, page);
      expect(await proibidos(page), 'controle: o vigia vê o nome da Ana').toContain('Ana Exemplo');

      await page.getByTestId('sair').click();
      await page.getByTestId('entrar').click();
      await expect(page.getByTestId('status')).toHaveText('Conectado como Bia Exemplo');
      await guardados(x.parada, [anexo]);
      const dono = async () => {
        const d = (await banco(x.parada)).dono;
        return `${d?.conta}: ${d?.nome}`;
      };
      await expect.poll(dono).toBe('bia: Bia Exemplo');
      expect(await proibidos(page), 'antes da resposta').toEqual([]);
      expect(await trocaLida(page), 'a resposta continua presa').toBe(0);

      x.c.soltar();
      await expect.poll(() => trocaLida(page), 'o app leu a resposta').toBe(1);
      // O banco é relido várias vezes: o nome errado pode ser gravado um pouco depois, ou ser corrigido em seguida.
      const donos = new Set<string>();
      for (let i = 0; i < 40; i++) {
        donos.add(await dono());
        await page.evaluate(() => new Promise((ok) => requestAnimationFrame(ok)));
      }
      // `soft`: as três exigências são conferidas, mesmo que a primeira falhe.
      expect.soft(await proibidos(page), 'na tela, desde a entrada da Bia').toEqual([]);
      await expect.soft(page.getByTestId('status')).toHaveText('Conectado como Bia Exemplo');
      expect.soft([...donos], 'dono dos guardados, desde a resposta').toEqual(['bia: Bia Exemplo']);

      await page.close();
      await semInternet(x);
      const outra = await abrirApp(x);
      await verGuardados(outra);
      await expect(outra.getByTestId('guardado-reserva-barco')).toBeVisible();
      await expect.soft(outra.getByTestId('tela-guardados'), 'sem internet').toContainText('Bia Exemplo');
      await expect.soft(outra.locator('body'), 'sem internet').not.toContainText(NOVO);
    });
  });

  test('C12 (P700): a resposta da troca de nome chega com a Ana ainda na conta: o nome novo aparece na tela e no dono dos guardados', async ({
    context,
    baseURL,
  }) => {
    await comCasa(context, baseURL!, async (x) => {
      await anotarTrocaDeNome(x);
      const page = await guardarTudo(x);
      await trocarNomeSemResposta(x, page);
      x.c.soltar();
      await expect.poll(() => trocaLida(page), 'o app leu a resposta').toBe(1);
      await expect(page.getByTestId('status')).toHaveText(`Conectado como ${NOVO}`);
      await expect
        .poll(async () => (await banco(x.parada)).dono, 'dono dos guardados')
        .toMatchObject({ conta: 'ana', nome: NOVO, saida: null });
    });
  });

  // P709. Nas duas ordens, o servidor encerra a sessão, e o iPhone não fica sabendo.
  for (const [nome, saida] of [
    ['a resposta de Sair se perde e a da troca de nome chega em seguida', 'perdida'],
    ['a resposta da troca de nome chega com a de Sair ainda a caminho, e o app fecha antes dela', 'atrasada'],
  ] as const)
    test(`C11 (P709): ${nome}: ao reabrir sem internet, nada da Ana`, async ({ context, baseURL }) => {
      await comCasa(context, baseURL!, async (x) => {
        await anotarTrocaDeNome(x);
        const page = await guardarTudo(x);
        await trocarNomeSemResposta(x, page);
        // O resto da rede some: o app não tem como saber se a sessão acabou.
        x.c.rede([SAIR, saida], [/./, 'cai']);
        await page.getByTestId('sair').click();
        await expect.poll(() => x.c.contar(SAIR)).toBe(1);
        expect(x.m.eu, 'premissa: o servidor encerrou a sessão').toBeNull();
        const marca = async () => (await banco(x.parada)).dono?.saida ?? null;
        await expect.poll(marca, 'premissa: a saída está marcada').not.toBeNull();
        await passou(1500);
        expect(await trocaLida(page), 'premissa: a resposta do nome continua presa').toBe(0);

        const sairPreso = saida === 'atrasada' ? 1 : 0;
        x.c.soltar(TROCAR_NOME);
        await expect.poll(() => trocaLida(page), 'o app, ainda aberto, leu a resposta do nome').toBe(1);
        await passou(1500);
        expect(x.c.contarPresos(SAIR), 'premissa: a resposta de Sair não saiu junto').toBe(sairPreso);
        // Só vai na mensagem de erro: o que a spec promete é o que aparece ao reabrir.
        const depois = (await marca()) === null ? 'sumiu' : 'continua';
        await page.close();
        await nadaSemInternet(x, `reabrir; a marca de saída ${depois} depois da resposta do nome`);
      });
    });

  test('C12 (P707): duas abas: a Bia entra na segunda, e a resposta da troca de nome da Ana chega à primeira: os guardados da Bia continuam, com o nome dela, e abrem sem internet', async ({
    context,
    baseURL,
  }) => {
    await comCasa(context, baseURL!, async (x) => {
      const daBia = x.m.reserva(x.m.viagemPorId('ilha')!, x.bia, {
        id: 'barco',
        tipo: 'evento',
        titulo: 'Barco da Bia',
        inicio: { local: '2027-01-12T09:00', fuso: 'America/Sao_Paulo' },
      });
      const anexo = x.m.anexo(daBia, x.bia, 'barco.jpg', x.bytes.mapa).id;
      x.c.quemEntra = () => x.bia;
      await anotarTrocaDeNome(x);
      const daAna = await guardarTudo(x);
      await trocarNomeSemResposta(x, daAna);

      const segunda = await abrirApp(x);
      await expect(segunda.getByTestId('titulo-viagem')).toBeVisible();
      await tocarEmSair(segunda);
      await segunda.getByTestId('entrar').click();
      await expect(segunda.getByTestId('status')).toHaveText('Conectado como Bia Exemplo');
      await guardados(x.parada, [anexo]);
      const estado = async () => {
        const b = await banco(x.parada);
        return `${b.dono?.conta}: ${b.dono?.nome}; arquivos: ${Object.keys(b.anexos).join() || 'nenhum'}`;
      };
      const certo = `bia: Bia Exemplo; arquivos: ${anexo}`;
      await expect.poll(estado, 'premissa: tudo da Bia guardado').toBe(certo);
      await expect(daAna.getByTestId('status'), 'premissa: a primeira aba mostra a Ana').toHaveText(
        'Conectado como Ana Exemplo',
      );
      expect(await trocaLida(daAna), 'premissa: a resposta continua presa').toBe(0);

      const de = x.c.pedidos.length;
      x.c.soltar();
      await expect.poll(() => trocaLida(daAna), 'a primeira aba leu a resposta').toBe(1);
      // Relido por 3 s: os guardados podem sumir e ser baixados de novo em seguida.
      const estados = new Set<string>();
      for (const fim = Date.now() + 3000; Date.now() < fim; await passou(50)) estados.add(await estado());
      // `soft`: as exigências são conferidas, mesmo que a primeira falhe.
      expect.soft([...estados], 'guardados, desde a resposta').toEqual([certo]);
      expect.soft(x.c.contar(ANEXO, de), 'nada é baixado de novo').toBe(0);

      await Promise.all([daAna.close(), segunda.close()]);
      await semInternet(x);
      const outra = await abrirApp(x);
      await verGuardados(outra);
      await expect(outra.getByTestId('tela-guardados'), 'sem internet').toContainText('Bia Exemplo');
      await outra.getByTestId(`guardado-anexo-${anexo}`).click();
      const foto = outra.getByTestId('visor-anexo').locator('img');
      await expect(foto).toBeVisible();
      expect(await foto.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(64);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C14 e C14b: a chave "Guardar neste iPhone"', () => {
  const chave = (page: Page) => page.getByTestId('chave-guardar');
  const ligada = (page: Page) =>
    chave(page).evaluate((e) =>
      e instanceof HTMLInputElement ? e.checked : e.getAttribute('aria-checked') === 'true',
    );
  async function confirmacao(page: Page): Promise<void> {
    await expect(page.getByTestId('confirmar')).toBeVisible();
    await expect(page.locator('dialog[open]').last()).toContainText(/internet/i);
    await esperarParada(page);
  }
  /** Desliga sem que nada seja perguntado. */
  async function desligaSemPerguntar(page: Page): Promise<void> {
    await chave(page).click();
    await expect.poll(() => ligada(page)).toBe(false);
    await expect(page.getByTestId('confirmar')).toHaveCount(0);
  }

  test('C14: ligada de início; com internet, desligar apaga tudo sem perguntar, nada é baixado até ligar de novo; ligar traz tudo de volta', async ({
    context,
    baseURL,
  }) => {
    await comCasa(context, baseURL!, async (x) => {
      const page = await guardarTudo(x);
      await abrirConta(page);
      expect(await ligada(page)).toBe(true);
      await desligaSemPerguntar(page);
      await nadaNoBanco(x.parada);
      await page.close();

      const de = x.c.pedidos.length;
      const outra = await abrirApp(x);
      await expect(outra.getByTestId('titulo-viagem')).toBeVisible();
      await passou(5000);
      await irEVoltar(outra, () => passou(200));
      await passou(2000);
      expect(x.c.contar(ANEXO, de)).toBe(0);
      await nadaNoBanco(x.parada);
      await abrirConta(outra);
      expect(await ligada(outra), 'continua desligada ao reabrir').toBe(false);
      await chave(outra).click();
      await guardados(x.parada, Object.values(x.ids), 'ao ligar de novo');
      expect(await ligada(outra)).toBe(true);
      expect(errosDoApp(x)).toEqual([]);
    });
  });

  test('C14: desligar com um download a caminho: o arquivo que chega depois não é guardado', async ({
    context,
    baseURL,
  }) => {
    await comCasa(context, baseURL!, async (x) => {
      x.c.rede([ANEXO, 'presa']);
      const page = await abrirApp(x);
      await expect.poll(() => x.c.contar(ANEXO), { timeout: 15_000 }).toBe(1);
      await abrirConta(page);
      await desligaSemPerguntar(page);
      x.c.rede();
      x.c.soltar();
      await passou(2000);
      await nadaNoBanco(x.parada);
      expect(x.c.contar(ANEXO)).toBe(1);
    });
  });

  for (const [nome, cortar] of [
    ['o iPhone sem rede', semInternet],
    [
      'rede no iPhone, mas a última leitura falhou',
      async (x: Montagem, page: Page) => {
        x.c.rede([API, 500]);
        const de = x.c.pedidos.length;
        await page.getByTestId('atualizar').click();
        await expect.poll(() => x.c.contar(API, de)).toBeGreaterThan(0);
        await expect(page.getByTestId('tela-desatualizada').or(page.getByTestId('erro')).first()).toBeVisible();
      },
    ],
  ] as const)
    test(`C14b: com ${nome}, desligar pergunta; cancelar e Esc não apagam nada, com a chave ligada; confirmar apaga tudo`, async ({
      context,
      baseURL,
    }) => {
      await comCasa(context, baseURL!, async (x) => {
        const page = await guardarTudo(x);
        const antes = await conteudo(x.parada);
        await cortar(x, page);
        await abrirConta(page);
        for (const cancelar of [() => page.getByTestId('cancelar').click(), () => page.keyboard.press('Escape')]) {
          await chave(page).click();
          await confirmacao(page);
          expect(await conteudo(x.parada), 'nada apagado antes de responder').toEqual(antes);
          await cancelar();
          await expect(page.getByTestId('confirmar')).toHaveCount(0);
          await expect(page.getByTestId('sair'), 'a folha da conta continua aberta').toBeVisible();
          await passou(500);
          expect(await ligada(page)).toBe(true);
          expect(await conteudo(x.parada)).toEqual(antes);
          expect((await banco(x.parada)).desligado).toBe(false);
        }
        await chave(page).click();
        await confirmacao(page);
        await page.getByTestId('confirmar').click();
        await expect.poll(() => ligada(page)).toBe(false);
        await nadaNoBanco(x.parada);
        await page.close();
        await nadaSemInternet(x, 'depois de desligar');
        await comInternet(x);
        const de = x.c.pedidos.length;
        const outra = await abrirApp(x);
        await expect(outra.getByTestId('titulo-viagem')).toBeVisible();
        await passou(5000);
        expect(x.c.contar(ANEXO, de), 'nada é baixado até ligar').toBe(0);
        await nadaNoBanco(x.parada);
      });
    });

  test('C14b: sem internet e só com reservas guardadas, sem nenhum arquivo, também pergunta; sem nada guardado, não', async ({
    context,
    baseURL,
  }) => {
    await comCasa(
      context,
      baseURL!,
      async (x) => {
        const page = await abrirApp(x);
        await expect.poll(async () => (await banco(x.parada)).viagens.length, { timeout: 15_000 }).toBe(2);
        expect((await banco(x.parada)).anexos, 'premissa: só reservas').toEqual({});
        await semInternet(x);
        await abrirConta(page);
        await chave(page).click();
        await confirmacao(page);
        await page.getByTestId('cancelar').click();
        expect(await ligada(page)).toBe(true);
        expect((await banco(x.parada)).viagens).toHaveLength(2);
        await chave(page).click();
        await page.getByTestId('confirmar').click();
        await nadaNoBanco(x.parada);

        // Ligada de novo, ainda sem internet: não há nada guardado, e desligar não pergunta.
        await expect.poll(() => ligada(page)).toBe(false);
        await chave(page).click();
        await expect.poll(() => ligada(page)).toBe(true);
        await desligaSemPerguntar(page);
      },
      ({ farol, voo }) => {
        farol.anexos = [];
        voo.anexos = [];
      },
    );
  });
});
