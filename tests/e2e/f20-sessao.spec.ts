import type { Page } from '@playwright/test';
import { abrirConta } from './f16-navegar';
import {
  abrirApp,
  ANEXO,
  banco,
  comCasa,
  comInternet,
  conteudo,
  DE_ANA,
  EU,
  guardados,
  guardarTudo,
  nadaNoBanco,
  nadaSemInternet,
  passou,
  proibidos,
  RESERVAS,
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
import { DATA_FIXA } from './i01-data';

// F20, PR 3a: respostas sobre a sessão que chegam depois de Sair ou de outra conta entrar (C23 a C28). O app e o service worker
// de verdade, com a API simulada num servidor do próprio teste (f20-apoio.ts). As horas em volta da carência, sem tela:
// tests/unit/f20-fronteira.test.ts. Sair recusado (500 e 429) e o pedido que não chega, com o relógio real: f20-conta.spec.ts.

test.use({ timezoneId: 'America/Sao_Paulo' });
test.describe.configure({ timeout: 120_000 });
test.beforeEach(({ browserName: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'só no iPhone');
});

/** O botão dos guardados e o que há neles. O nome da conta fica de fora: ele também vem da resposta do servidor. */
const GUARDADOS_DA_ANA = /abrir-guardados|Serra Azul|Lisboa Antiga|Passeio do Farol|Voo de ida|Pousada Exemplo|QX7ABC/;
const todos = (x: Montagem) => Object.values(x.ids);
const dono = async (x: Montagem) => (await banco(x.parada)).dono;
/** A marca que esconde os guardados. */
const marca = async (x: Montagem) => (await dono(x))?.saida ?? null;

/** A chave `fronteira` do banco (Interface, PR 3a), sem criar o banco. */
const fronteira = (x: Montagem) =>
  x.parada.evaluate(async () => {
    if (!(await indexedDB.databases()).some((b) => b.name === 'bispim-guardados')) return null;
    return new Promise<{ em: number; saindo: boolean } | null>((ok, erro) => {
      const r = indexedDB.open('bispim-guardados');
      r.onerror = () => erro(new Error(String(r.error)));
      r.onsuccess = () => {
        const g = r.result.transaction('dono').objectStore('dono').get('fronteira');
        g.onsuccess = () => {
          r.result.close();
          ok((g.result as { em: number; saindo: boolean } | undefined) ?? null);
        };
      };
    });
  });

/** Toca em Sair e espera o pedido chegar ao servidor. */
async function sair(x: Montagem, page: Page): Promise<void> {
  const de = x.c.contar(SAIR);
  await abrirConta(page);
  await page.getByTestId('sair').click();
  await expect.poll(() => x.c.contar(SAIR), 'Sair foi pedido').toBe(de + 1);
}

/** O relógio simulado, igual em todas as abas: anda sozinho, e `adiantar` o empurra. Chame antes de `comCasa`. */
const comRelogio = (ctx: Montagem['ctx']) => ctx.clock.install({ time: new Date(DATA_FIXA) });
const hora = (x: Montagem) => x.parada.evaluate(() => Date.now());
/** Empurra o relógio, 1 s por vez, com uma folga real para as respostas. */
async function adiantar(x: Montagem, ms: number): Promise<void> {
  const fim = (await hora(x)) + ms;
  while ((await hora(x)) < fim) {
    await x.ctx.clock.fastForward(1000);
    await passou(80);
  }
}
/** Empurra o relógio até a marca sair. Devolve quanto passou desde `de`, na hora do aparelho. */
async function ateVoltar(x: Montagem, de: number): Promise<number> {
  while ((await marca(x)) !== null) {
    const ms = (await hora(x)) - de;
    if (ms > 60_000) throw new Error('os guardados não voltaram em 60 s');
    await adiantar(x, 1000);
  }
  return (await hora(x)) - de;
}
const voltarRelogio1h = async (x: Montagem) => x.ctx.clock.setSystemTime((await hora(x)) - 3_600_000);

/** Daqui em diante, nenhum guardado da Ana pode aparecer nestas abas. Exige `vigiar(x.ctx, GUARDADOS_DA_ANA)`. */
async function vigiarDaquiEmDiante(...abas: Page[]): Promise<void> {
  for (const p of abas) {
    await expect(p.getByTestId('abrir-guardados'), 'já escondido').toHaveCount(0);
    await expect(p.locator('body')).not.toContainText(GUARDADOS_DA_ANA);
    await p.evaluate(() => void ((window as unknown as { __proibidos: string[] }).__proibidos.length = 0));
  }
}
async function nadaApareceu(...abas: Page[]): Promise<void> {
  for (const [i, p] of abas.entries()) expect.soft(await proibidos(p), `aba ${i + 1}`).toEqual([]);
}
/** O mesmo, quando os guardados à vista podem ser os da Bia: nem texto nem reserva da Ana. */
async function nadaDaAnaApareceu(...abas: Page[]): Promise<void> {
  const daBia = (t: string) => t === 'abrir-guardados' || /^testid (?!guardado-reserva-(farol|pousada|voo)$)/.test(t);
  for (const [i, p] of abas.entries())
    expect
      .soft(
        (await proibidos(p)).filter((t) => !daBia(t)),
        `aba ${i + 1}`,
      )
      .toEqual([]);
}

/** Uma reserva da Bia, com uma foto. Devolve o id do anexo. */
function barcoDaBia(x: Montagem): string {
  const r = x.m.reserva(x.m.viagemPorId('ilha')!, x.bia, {
    id: 'barco',
    tipo: 'evento',
    titulo: 'Barco da Bia',
    inicio: { local: '2027-01-12T09:00', fuso: 'America/Sao_Paulo' },
  });
  return x.m.anexo(r, x.bia, 'barco.jpg', x.bytes.mapa).id;
}
/** Sem internet, numa página nova: só os guardados da Bia. */
async function soDaBiaSemInternet(x: Montagem): Promise<void> {
  await semInternet(x);
  const page = await abrirApp(x);
  await verGuardados(page);
  await expect(page.getByTestId('guardado-reserva-barco')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(DE_ANA);
  await page.close();
}

const RESPOSTAS = ['Ana', 'sem sessão'] as const;

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C23: a resposta pedida antes chega depois', () => {
  /**
   * A Ana com tudo guardado na aba 1, e a aba 2 abrindo, com `/api/me` já respondido pelo servidor ("Ana" ou "sem sessão"), e a
   * resposta a caminho.
   */
  async function duasAbas(x: Montagem, resposta: (typeof RESPOSTAS)[number]): Promise<[Page, Page]> {
    await vigiar(x.ctx, GUARDADOS_DA_ANA);
    const um = await guardarTudo(x);
    await expect(um.getByTestId('titulo-viagem')).toBeVisible();
    x.m.entrarComo(resposta === 'Ana' ? x.ana : null);
    x.c.rede([EU, 'atrasada']);
    const dois = await abrirApp(x);
    await expect.poll(() => x.c.contarPresos(EU), 'a resposta está a caminho').toBe(1);
    x.m.entrarComo(x.ana);
    x.c.rede();
    return [um, dois];
  }

  for (const resposta of RESPOSTAS)
    for (const estado of ['com a saída ainda sem resposta', 'com a saída completa'] as const)
      test(`C23: duas abas: "${resposta}", pedida antes de Sair, chega ${estado}: nada da Ana em nenhuma aba, nem ao reabrir sem internet`, async ({
        context,
        baseURL,
      }) => {
        await comCasa(context, baseURL!, async (x) => {
          const [um, dois] = await duasAbas(x, resposta);
          const completa = estado === 'com a saída completa';
          x.c.rede([SAIR, completa ? 'boa' : 'atrasada']);
          await sair(x, um);
          if (completa) {
            await expect(um.getByTestId('entrar')).toBeVisible();
            await nadaNoBanco(x.parada);
          } else {
            await expect.poll(() => marca(x), 'premissa: marcada').not.toBeNull();
            expect(Object.keys((await banco(x.parada)).anexos), 'premissa: ainda no banco').toHaveLength(3);
          }
          await vigiarDaquiEmDiante(dois);
          x.c.soltar(EU);
          await expect(dois.getByTestId('entrar'), 'a aba 2 leu a resposta').toBeVisible();
          await passou(2000);
          await nadaApareceu(dois);
          await expect(um.getByTestId('abrir-guardados')).toHaveCount(0);
          await Promise.all([um.close(), dois.close()]);
          await nadaSemInternet(x, 'ao reabrir');
        });
      });

  for (const resposta of RESPOSTAS)
    for (const estado of ['sem o app saber ainda quem entrou', 'com os guardados da Bia prontos'] as const)
      test(`C23: duas abas: "${resposta}", pedida antes de a Bia entrar, chega ${estado}: nada da Ana, e os da Bia ficam`, async ({
        context,
        baseURL,
      }) => {
        await comCasa(context, baseURL!, async (x) => {
          const anexo = barcoDaBia(x);
          const [um, dois] = await duasAbas(x, resposta);
          // A sessão da Ana acaba, sem Sair: a entrada oferece os guardados dela, e é a Bia quem entra.
          x.m.entrarComo(null);
          x.c.quemEntra = () => x.bia;
          await um.getByTestId('atualizar').click();
          await expect(um.getByTestId('abrir-guardados')).toBeVisible();
          const prontos = estado === 'com os guardados da Bia prontos';
          if (!prontos) x.c.rede([EU, 'cai'], [VIAGENS, 'cai']);
          await um.getByTestId('entrar').click();
          await expect.poll(() => x.m.eu?.id).toBe('bia');
          if (prontos) {
            await guardados(x.parada, [anexo]);
            await expect.poll(async () => (await dono(x))?.conta).toBe('bia');
          } else await passou(1500);
          const antes = await banco(x.parada);
          const de = x.c.pedidos.length;
          if (prontos) {
            // Com a conta sem resposta, a aba 2 oferece os guardados: são os da Bia, e ficam abertos quando a resposta chega.
            await verGuardados(dois);
            await expect(dois.getByTestId('guardado-reserva-barco')).toBeVisible();
            for (const p of [um, dois]) {
              await expect(p.locator('body')).not.toContainText(DE_ANA);
              await p.evaluate(() => void ((window as unknown as { __proibidos: string[] }).__proibidos.length = 0));
            }
          } else await vigiarDaquiEmDiante(um, dois);
          x.c.soltar(EU);
          await passou(3000);
          await (prontos ? nadaDaAnaApareceu : nadaApareceu)(um, dois);
          if (prontos) {
            expect(await banco(x.parada), 'os da Bia, como estavam').toEqual(antes);
            expect(x.c.contar(ANEXO, de), 'sem baixar de novo').toBe(0);
          }
          await Promise.all([um.close(), dois.close()]);
          if (prontos) await soDaBiaSemInternet(x);
          else {
            await nadaSemInternet(x, 'ao reabrir');
            // Com internet, a Bia recebe os dela.
            await comInternet(x);
            await abrirApp(x);
            await guardados(x.parada, [anexo], 'os da Bia');
            expect((await banco(x.parada)).viagens.map((v) => v.id)).toEqual(['ilha']);
          }
        });
      });

  // Numa janela só, o app relê a conta sozinho depois de uma saída sem resposta: é essa leitura que fica a caminho.
  for (const resposta of RESPOSTAS)
    for (const depois of ['Sair', 'a Bia entrar'] as const)
      test(`C23: uma aba: "${resposta}", pedida antes de ${depois === 'Sair' ? 'Sair de novo' : depois}, chega depois: nada da Ana, nem ao reabrir sem internet${depois === 'Sair' ? '' : ', e os da Bia ficam'}`, async ({
        context,
        baseURL,
      }) => {
        await comRelogio(context);
        await comCasa(context, baseURL!, async (x) => {
          const anexo = barcoDaBia(x);
          await vigiar(x.ctx, GUARDADOS_DA_ANA);
          const page = await guardarTudo(x);
          x.c.rede([SAIR, 'cai']);
          await sair(x, page);
          await expect(page.getByTestId('erro')).toBeVisible();
          await expect(page.getByTestId('sair')).toBeEnabled();
          if (resposta === 'sem sessão') x.m.entrarComo(null);
          x.c.rede([EU, 'atrasada']);
          for (let s = 0; s < 45 && x.c.contarPresos(EU) === 0; s++) await adiantar(x, 1000);
          expect(x.c.contarPresos(EU), 'premissa: o app releu a conta sozinho').toBeGreaterThan(0);
          expect(await marca(x), 'premissa: ainda escondido').not.toBeNull();

          x.c.rede([SAIR, depois === 'Sair' ? 'atrasada' : 'boa']);
          await sair(x, page);
          if (depois === 'a Bia entrar') {
            await nadaNoBanco(x.parada);
            x.c.quemEntra = () => x.bia;
            await page.getByTestId('entrar').click();
            await guardados(x.parada, [anexo]);
          }
          const antes = await banco(x.parada);
          // A tela pode ainda ser a da viagem, com a saída sem resposta: aqui conta só o acesso aos guardados.
          await expect(page.getByTestId('abrir-guardados')).toHaveCount(0);
          x.c.soltar(EU);
          await passou(2500);
          await expect(page.getByTestId('abrir-guardados')).toHaveCount(0);
          if (depois === 'a Bia entrar') expect(await banco(x.parada)).toEqual(antes);
          await page.close();
          await (depois === 'Sair' ? nadaSemInternet(x, 'ao reabrir') : soDaBiaSemInternet(x));
        });
      });

  test('C23: duas abas: a resposta de Sair da Ana chega depois de a Bia entrar e guardar: os da Bia ficam', async ({
    context,
    baseURL,
  }) => {
    await comCasa(context, baseURL!, async (x) => {
      const anexo = barcoDaBia(x);
      const um = await guardarTudo(x);
      x.c.rede([SAIR, 'atrasada']);
      await sair(x, um);
      await expect.poll(() => x.m.eu).toBeNull();
      x.c.rede();
      x.c.quemEntra = () => x.bia;
      const dois = await abrirApp(x);
      await dois.getByTestId('entrar').click();
      await guardados(x.parada, [anexo]);
      const antes = await banco(x.parada);
      x.c.soltar(SAIR);
      await passou(3000);
      expect(await banco(x.parada)).toEqual(antes);
      await Promise.all([um.close(), dois.close()]);
      await soDaBiaSemInternet(x);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C24: Sair com a resposta perdida, e o servidor encerra a sessão só depois', () => {
  for (const abas of [1, 2] as const)
    test(`C24: ${abas === 1 ? 'uma aba' : 'duas abas'}, com o app aberto: nada reaparece, e o banco é limpo quando o servidor responde que acabou`, async ({
      context,
      baseURL,
    }) => {
      await comRelogio(context);
      await comCasa(context, baseURL!, async (x) => {
        const um = await guardarTudo(x);
        const outras = abas === 2 ? [await abrirApp(x)] : [];
        for (const p of outras) await expect(p.getByTestId('titulo-viagem')).toBeVisible();
        const t = await hora(x);
        x.c.rede([SAIR, 'cai']);
        const de = x.c.pedidos.length;
        await sair(x, um);
        await expect
          .poll(() => x.c.contar(EU, de), 'premissa: o app releu a conta, e a sessão continua')
          .toBeGreaterThan(0);
        if (abas === 2) {
          // A outra aba relê a lista, e mais uma abre e lê a conta: o servidor ainda responde "Ana".
          const eu = x.c.contar(EU);
          await outras[0]!.getByTestId('atualizar').click();
          outras.push(await abrirApp(x));
          await expect.poll(() => x.c.contar(EU)).toBeGreaterThan(eu);
          await expect(outras[1]!.getByTestId('titulo-viagem')).toBeVisible();
        }
        await adiantar(x, 20_000 - ((await hora(x)) - t));
        expect(await marca(x), 'escondido aos 20 s').not.toBeNull();
        x.m.entrarComo(null);
        while ((await hora(x)) - t < 50_000) {
          await adiantar(x, 2000);
          const b = await banco(x.parada);
          expect(b.dono === null || b.dono.saida !== null, 'nunca volta a ficar à vista').toBe(true);
        }
        await nadaNoBanco(x.parada);
        for (const p of [um, ...outras]) {
          await expect(p.getByTestId('abrir-guardados')).toHaveCount(0);
          await p.close();
        }
        await nadaSemInternet(x, 'ao reabrir');
      });
    });

  for (const abas of [1, 2] as const)
    test(`C24: ${abas === 1 ? 'uma aba' : 'duas abas'}: o app fecha e reabre antes de a sessão acabar: a lista lida nesse intervalo não grava nada, e nada reaparece`, async ({
      context,
      baseURL,
    }) => {
      await comCasa(context, baseURL!, async (x) => {
        const um = await guardarTudo(x);
        const dois = abas === 2 ? await abrirApp(x) : null;
        if (dois) await expect(dois.getByTestId('titulo-viagem')).toBeVisible();
        const antes = await conteudo(x.parada);
        x.c.rede([SAIR, 'cai']);
        await sair(x, um);
        await um.close();
        // Um anexo novo: se a lista lida agora valesse, ele seria baixado.
        x.m.anexo(x.pousada, x.ana, 'voucher.pdf', x.bytes.cartao);
        const de = x.c.pedidos.length;
        const reaberta = await abrirApp(x);
        await expect(reaberta.getByTestId('titulo-viagem'), 'premissa: a sessão ainda vale').toBeVisible();
        await expect.poll(() => x.c.contar(RESERVAS, de)).toBeGreaterThan(0);
        await passou(5000);
        expect(x.c.contar(ANEXO, de)).toBe(0);
        expect(await conteudo(x.parada)).toEqual(antes);
        expect(await marca(x)).not.toBeNull();
        await reaberta.close();
        await dois?.close();

        x.m.entrarComo(null);
        await nadaSemInternet(x, 'ao reabrir de novo');
        await comInternet(x);
        const fim = await abrirApp(x);
        await expect(fim.getByTestId('entrar')).toBeVisible();
        await nadaNoBanco(x.parada);
        await expect(fim.getByTestId('abrir-guardados')).toHaveCount(0);
        await expect(fim.locator('body')).not.toContainText(DE_ANA);
      });
    });

  test('C24: a resposta "Ana" pedida aos 20 s e recebida depois dos 30 s: conta a hora do pedido, e nada reaparece', async ({
    context,
    baseURL,
  }) => {
    await comRelogio(context);
    await comCasa(context, baseURL!, async (x) => {
      const page = await guardarTudo(x);
      const t = await hora(x);
      x.c.rede([SAIR, 'cai'], [EU, 'cai']);
      await sair(x, page);
      await adiantar(x, 20_000 - ((await hora(x)) - t));
      await page.close();
      x.c.rede([EU, 'atrasada']);
      const outra = await abrirApp(x);
      await expect.poll(() => x.c.contarPresos(EU)).toBe(1);
      const pedida = (await hora(x)) - t;
      expect(pedida, 'premissa: pedida na carência').toBeLessThan(28_000);
      x.m.entrarComo(null);
      x.c.rede([/./, 'cai']);
      // Passa dos 30 s sem chegar aos 15 s de limite da leitura da conta.
      await adiantar(x, 32_000 - pedida);
      expect(x.c.contarPresos(EU), 'premissa: ainda a caminho').toBe(1);
      x.c.soltar(EU);
      await expect(outra.getByTestId('status'), 'a resposta foi lida').toHaveText('Conectado como Ana Exemplo');
      await passou(1500);
      expect(await marca(x)).not.toBeNull();
      await expect(outra.getByTestId('abrir-guardados')).toHaveCount(0);
      await outra.close();
      await nadaSemInternet(x, 'ao reabrir');
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C25: Sair que não valeu', () => {
  const PRAZO = 45_000;

  test('C25: sem rede no aparelho: tudo volta na hora, sem baixar de novo', async ({ context, baseURL }) => {
    await comCasa(context, baseURL!, async (x) => {
      const page = await guardarTudo(x);
      const antes = await conteudo(x.parada);
      await abrirConta(page);
      await semInternet(x);
      const de = x.c.pedidos.length;
      const t = Date.now();
      await page.getByTestId('sair').click();
      await expect(page.getByTestId('erro')).toBeVisible();
      await expect.poll(() => marca(x), 'sem a marca de saída').toBeNull();
      expect(Date.now() - t, 'na hora').toBeLessThan(5000);
      expect(await conteudo(x.parada)).toEqual(antes);
      await page.close();
      await tudoSemInternet(x, 'sem rede');
      expect(x.c.contar(ANEXO, de)).toBe(0);
    });
  });

  test('C25: o pedido de Sair fica sem resposta até o limite de 20 s: volta sozinho em até 45 s, contados do toque', async ({
    context,
    baseURL,
  }) => {
    await comRelogio(context);
    await comCasa(context, baseURL!, async (x) => {
      const page = await guardarTudo(x);
      const antes = await conteudo(x.parada);
      const de = x.c.pedidos.length;
      await abrirConta(page);
      x.c.rede([SAIR, 'presa']);
      const t = await hora(x);
      await page.getByTestId('sair').click();
      await expect.poll(() => x.c.contar(SAIR, de)).toBe(1);
      await adiantar(x, 18_000 - ((await hora(x)) - t));
      await expect(page.getByTestId('erro'), 'aos 18 s, ainda espera').toHaveCount(0);
      await adiantar(x, 21_500 - ((await hora(x)) - t));
      await expect(page.getByTestId('erro'), 'aos 20 s, desiste').toBeVisible();
      expect(await marca(x), 'escondido até a carência acabar').not.toBeNull();
      expect(await ateVoltar(x, t)).toBeLessThanOrEqual(PRAZO);
      expect(await conteudo(x.parada)).toEqual(antes);
      expect(x.c.contar(ANEXO, de)).toBe(0);
      await page.close();
      await tudoSemInternet(x, 'no fim');
    });
  });

  for (const [nome, fora] of [
    ['logo depois', 2_000],
    ['10 min depois', 600_000],
  ] as const)
    test(`C25: a resposta se perde, o app fecha e reabre com internet ${nome}: volta sozinho em até 45 s, sem baixar de novo`, async ({
      context,
      baseURL,
    }) => {
      await comRelogio(context);
      await comCasa(context, baseURL!, async (x) => {
        const page = await guardarTudo(x);
        const antes = await conteudo(x.parada);
        const de = x.c.pedidos.length;
        x.c.rede([SAIR, 'cai']);
        await sair(x, page);
        await page.close();
        await x.ctx.clock.fastForward(fora);
        expect(await marca(x), 'premissa: escondido').not.toBeNull();
        const t = await hora(x);
        const outra = await abrirApp(x);
        await expect(outra.getByTestId('titulo-viagem')).toBeVisible();
        expect(await ateVoltar(x, t)).toBeLessThanOrEqual(PRAZO);
        expect(await conteudo(x.parada)).toEqual(antes);
        expect(x.c.contar(ANEXO, de)).toBe(0);
        await outra.close();
        await tudoSemInternet(x, nome);
      });
    });

  test('C25 e C24 (interpretação do dev): Sair sem resposta e, antes de 30 s, outro Sair recusado: continua escondido até a carência acabar', async ({
    context,
    baseURL,
  }) => {
    await comRelogio(context);
    await comCasa(context, baseURL!, async (x) => {
      const page = await guardarTudo(x);
      const t = await hora(x);
      x.c.rede([SAIR, 'cai']);
      await sair(x, page);
      await expect(page.getByTestId('erro')).toBeVisible();
      x.c.rede([SAIR, 500]);
      await sair(x, page);
      await adiantar(x, 20_000 - ((await hora(x)) - t));
      expect(await marca(x), 'aos 20 s').not.toBeNull();
      await ateVoltar(x, t);
      await page.close();
      await tudoSemInternet(x, 'no fim');
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C26: primeiro uso, sem nada guardado, duas abas', () => {
  // A última lista da leitura de fundo: as outras já chegaram, e ela completa o que seria gravado.
  const ULTIMA = /^GET \/api\/viagens\/lisboa\/reservas$/;
  for (const [nome, casa, durante] of [
    ['a lista de viagens, pedida antes da saída', VIAGENS, null],
    ['a última lista de reservas, pedida antes da saída', ULTIMA, null],
    ['a última lista de reservas, pedida durante a saída', ULTIMA, 'fundo'],
    ['a lista de reservas da tela, pedida durante a saída', RESERVAS, 'tela'],
  ] as const)
    test(`C26: ${nome}, chega depois dela: nada é gravado`, async ({ context, baseURL }) => {
      await comCasa(context, baseURL!, async (x) => {
        // A aba que sai: a leitura de fundo dela falha, e nada fica guardado.
        const um = await abrirApp(x);
        await expect(um.getByTestId('titulo-viagem')).toBeVisible();
        x.c.rede([VIAGENS, 'cai']);
        await expect.poll(() => x.c.contar(VIAGENS), { timeout: 15_000 }).toBeGreaterThan(1);
        x.c.rede();
        const de = x.c.pedidos.length;
        const dois = await abrirApp(x);
        await expect(dois.getByTestId('titulo-viagem')).toBeVisible();
        await expect.poll(() => x.c.contar(RESERVAS, de), 'a leitura da tela').toBeGreaterThan(0);
        await passou(300);
        if (durante) {
          x.c.rede([SAIR, 'presa'], [casa, 'atrasada']);
          await sair(x, um);
          if (durante === 'tela') await dois.getByTestId('atualizar').click();
        } else x.c.rede([casa, 'atrasada']);
        await expect
          .poll(() => x.c.contarPresos(casa), { message: 'a lista a caminho', timeout: 15_000 })
          .toBeGreaterThan(0);
        const b = await banco(x.parada);
        expect([b.viagens, b.anexos], 'premissa: nada guardado').toEqual([[], {}]);
        x.c.rede();
        if (durante) x.c.soltar(SAIR);
        else await sair(x, um);
        await expect(um.getByTestId('entrar')).toBeVisible();
        expect(await fronteira(x), 'a hora da saída existe mesmo sem nada guardado').toMatchObject({ saindo: false });

        x.c.soltar(casa);
        for (let i = 0; i < 15; i++) {
          const b = await banco(x.parada);
          expect({ viagens: b.viagens, anexos: b.anexos, conta: b.dono?.conta ?? null }).toEqual({
            viagens: [],
            anexos: {},
            conta: null,
          });
          await passou(200);
        }
        expect(x.c.contar(ANEXO)).toBe(0);
        await Promise.all([um.close(), dois.close()]);
        await nadaSemInternet(x, 'ao reabrir');
      });
    });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C27: a sessão vence sem ninguém ter tocado em Sair', () => {
  for (const [nome, pedir, casa] of [
    ['da lista', (page: Page) => page.getByTestId('atualizar').click(), /^GET \/api\/viagens\/serra$/],
    [
      'da troca de nome',
      async (page: Page) => {
        await abrirConta(page);
        await page.getByTestId('editar-meu-nome').click();
        await page.getByTestId('campo-meu-nome').fill('Ana Renomeada');
        await page.getByTestId('salvar-meu-nome').click();
      },
      TROCAR_NOME,
    ],
  ] as const)
    test(`C27: o 401 vem ${nome}, com a conta sem resposta: os guardados continuam à vista, também sem internet`, async ({
      context,
      baseURL,
    }) => {
      await comCasa(context, baseURL!, async (x) => {
        // A Ana entra pela tela: existe a hora da última entrada.
        x.m.entrarComo(null);
        x.c.quemEntra = () => x.ana;
        const page = await abrirApp(x);
        await page.getByTestId('entrar').click();
        await guardados(x.parada, todos(x));
        expect(await fronteira(x), 'premissa').toMatchObject({ saindo: false });
        const antes = await conteudo(x.parada);

        x.m.entrarComo(null);
        x.c.rede([EU, 'presa']);
        const de = x.c.pedidos.length;
        await pedir(page);
        await expect.poll(() => x.c.contar(casa, de), 'o pedido que recebe o 401').toBeGreaterThan(0);
        await expect(page.getByTestId('entrar')).toBeVisible();
        await verGuardados(page);
        await expect(page.getByTestId('guardado-reserva-farol')).toBeVisible();
        await passou(1000);
        expect(await marca(x)).toBeNull();
        expect(await conteudo(x.parada)).toEqual(antes);
        await page.close();
        await tudoSemInternet(x, nome);
      });
    });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C28: o relógio do iPhone volta 1 hora', () => {
  /** A hora gravada não pode continuar no futuro. */
  const fronteiraNoPassado = async (x: Montagem) =>
    expect((await fronteira(x))!.em, 'regravada com a hora de agora').toBeLessThanOrEqual(await hora(x));

  /** A Ana entra pela tela, e tudo fica guardado, também o anexo `novo`, e à vista sem internet. */
  async function anaEntraDeNovo(x: Montagem): Promise<void> {
    const novo = x.m.anexo(x.pousada, x.ana, 'voucher.pdf', x.bytes.cartao).id;
    x.c.quemEntra = () => x.ana;
    await comInternet(x);
    const page = await abrirApp(x);
    await expect(page.getByTestId('entrar')).toBeVisible();
    await expect(page.getByTestId('abrir-guardados')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(DE_ANA);
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana Exemplo');
    await guardados(x.parada, [...todos(x), novo]);
    await fronteiraNoPassado(x);
    await page.close();
    await tudoSemInternet(x, 'a mesma conta');
  }

  for (const [nome, rede] of [
    ['depois de sair', 'boa'],
    ['depois de sair com a resposta perdida', 'perdida'],
  ] as const)
    test(`C28: ${nome}: nada aparece; a mesma conta, ao entrar de novo, guarda e vê tudo`, async ({
      context,
      baseURL,
    }) => {
      await comRelogio(context);
      await comCasa(context, baseURL!, async (x) => {
        const page = await guardarTudo(x);
        x.c.rede([SAIR, rede], [EU, rede === 'boa' ? 'boa' : 'cai']);
        await sair(x, page);
        await (rede === 'boa' ? nadaNoBanco(x.parada) : expect(page.getByTestId('erro')).toBeVisible());
        await page.close();
        await voltarRelogio1h(x);
        await nadaSemInternet(x, nome);
        await anaEntraDeNovo(x);
      });
    });

  test('C28: depois de sair com a resposta perdida e a sessão aberta: volta sozinho, sem esperar a hora que passou', async ({
    context,
    baseURL,
  }) => {
    await comRelogio(context);
    await comCasa(context, baseURL!, async (x) => {
      const page = await guardarTudo(x);
      x.c.rede([SAIR, 'cai']);
      await sair(x, page);
      await page.close();
      await voltarRelogio1h(x);
      const t = await hora(x);
      const outra = await abrirApp(x);
      await expect(outra.getByTestId('titulo-viagem')).toBeVisible();
      await ateVoltar(x, t);
      await outra.close();
      await tudoSemInternet(x, 'no fim');
    });
  });

  test('P722: Sair com a hora gravada no futuro: a marca e a hora de agora vão para o banco, juntas, antes de o pedido partir; com o app fechado aí, nada aparece', async ({
    context,
    baseURL,
  }) => {
    await comRelogio(context);
    // Anota, na ordem, o que fica gravado (ao terminar a transação) e o pedido de Sair, que nunca sai do aparelho.
    await context.addInitScript(() => {
      const w = window as unknown as { __ordem: { o: string; valor?: unknown; em: number }[] };
      w.__ordem = [];
      const transacoes = new WeakMap<IDBTransaction, Record<string, unknown>>();
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (valor: unknown, chave?: IDBValidKey) {
        if (this.name === 'dono') {
          let t = transacoes.get(this.transaction);
          if (!t) {
            const nova: Record<string, unknown> = {};
            t = nova;
            transacoes.set(this.transaction, nova);
            this.transaction.addEventListener('complete', () =>
              w.__ordem.push({ o: 'gravado', valor: nova, em: Date.now() }),
            );
          }
          t[String(chave)] = structuredClone(valor);
        }
        return chave === undefined ? put.call(this, valor) : put.call(this, valor, chave);
      };
      const pedir = window.fetch;
      window.fetch = (alvo, opcoes) => {
        const url = alvo instanceof Request ? alvo.url : String(alvo);
        if (!url.includes('/api/auth/sign-out')) return pedir.call(window, alvo, opcoes);
        w.__ordem.push({ o: 'pedido de Sair', em: Date.now() });
        return new Promise<Response>(() => {});
      };
    });
    await comCasa(context, baseURL!, async (x) => {
      x.m.entrarComo(null);
      x.c.quemEntra = () => x.ana;
      const page = await abrirApp(x);
      await page.getByTestId('entrar').click();
      await guardados(x.parada, todos(x));
      await abrirConta(page);
      await voltarRelogio1h(x);
      // A hora desta página: o relógio simulado de cada aba pode diferir do de outra em uns 100 ms.
      const agora = () => page.evaluate(() => Date.now());
      const toque = await agora();
      expect((await fronteira(x))!.em, 'premissa: a hora gravada está no futuro').toBeGreaterThan(toque + 1_800_000);
      expect(await marca(x), 'premissa: sem marca').toBeNull();
      type Passo = { o: string; valor?: { dono?: { saida: string | null }; fronteira?: { em: number } }; em: number };
      const ordem = () =>
        page.evaluate(() => (window as unknown as { __ordem: unknown[] }).__ordem) as Promise<Passo[]>;
      await page.evaluate(() => void ((window as unknown as { __ordem: unknown[] }).__ordem.length = 0));
      await page.getByTestId('sair').click();
      await expect.poll(async () => (await ordem()).some((p) => p.o === 'pedido de Sair')).toBe(true);

      const passos = await ordem();
      const pedido = passos.findIndex((p) => p.o === 'pedido de Sair');
      const primeira = passos[0]!;
      expect(primeira.o, 'a primeira coisa depois do toque é gravar').toBe('gravado');
      expect(primeira.valor?.dono?.saida, 'já no toque, com a marca').toBeTruthy();
      expect(primeira.valor?.fronteira, 'e com a hora, na mesma transação').toBeTruthy();
      for (const p of passos.slice(0, pedido).filter((p) => p.valor?.fronteira)) {
        expect(p.valor!.fronteira, 'saindo').toMatchObject({ saindo: true });
        expect(p.valor!.fronteira!.em, 'a hora de agora').toBeGreaterThanOrEqual(toque);
        expect(p.valor!.fronteira!.em, 'a hora de agora').toBeLessThanOrEqual(passos[pedido]!.em);
      }
      // O mesmo, lido do banco, com o pedido ainda no aparelho.
      expect(x.c.contar(SAIR), 'o pedido não partiu').toBe(0);
      expect(await marca(x), 'marca no banco').not.toBeNull();
      const f = (await fronteira(x))!;
      expect(f.saindo).toBe(true);
      expect(f.em, 'regravada com a hora de agora').toBeGreaterThanOrEqual(toque);
      expect(f.em, 'regravada com a hora de agora').toBeLessThanOrEqual(await agora());

      await page.close();
      await nadaSemInternet(x, 'o app fechou antes de o pedido partir');
      expect(x.c.contar(SAIR)).toBe(0);
    });
  });

  test('C28: depois de entrar: a mesma conta, com a sessão aberta, continua vendo tudo e guarda o anexo novo', async ({
    context,
    baseURL,
  }) => {
    await comRelogio(context);
    await comCasa(context, baseURL!, async (x) => {
      x.m.entrarComo(null);
      x.c.quemEntra = () => x.ana;
      const page = await abrirApp(x);
      await page.getByTestId('entrar').click();
      await guardados(x.parada, todos(x));
      await page.close();
      await voltarRelogio1h(x);
      expect((await fronteira(x))!.em, 'premissa: a hora da entrada está no futuro').toBeGreaterThan(await hora(x));
      await tudoSemInternet(x, 'sem internet, com o relógio atrasado');
      const novo = x.m.anexo(x.pousada, x.ana, 'voucher.pdf', x.bytes.cartao).id;
      await comInternet(x);
      const outra = await abrirApp(x);
      await guardados(x.parada, [...todos(x), novo]);
      await fronteiraNoPassado(x);
      await outra.close();
      await tudoSemInternet(x, 'no fim');
    });
  });

  test('C28: depois de a Bia entrar, sem o app saber ainda quem é: nada da Ana; a Ana, ao entrar de novo, guarda e vê tudo', async ({
    context,
    baseURL,
  }) => {
    await comRelogio(context);
    await comCasa(context, baseURL!, async (x) => {
      await (await guardarTudo(x)).close();
      x.m.entrarComo(null);
      x.c.quemEntra = () => x.bia;
      const page = await abrirApp(x);
      await expect(page.getByTestId('abrir-guardados')).toBeVisible();
      x.c.rede([EU, 'cai'], [VIAGENS, 'cai']);
      await page.getByTestId('entrar').click();
      await expect.poll(() => x.m.eu?.id).toBe('bia');
      await expect.poll(() => marca(x), 'premissa: escondido').not.toBeNull();
      await page.close();
      await voltarRelogio1h(x);
      await nadaSemInternet(x, 'depois de a Bia entrar');
      // A sessão da Bia acaba sem o app saber: a entrada não oferece nada da Ana a quem chega.
      x.m.entrarComo(null);
      await anaEntraDeNovo(x);
    });
  });
});
