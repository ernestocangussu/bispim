import type { Page } from '@playwright/test';
import { irEVoltar } from './f16-apoio';
import { abrirConta } from './f16-navegar';
import {
  abrirApp,
  ANEXO,
  API,
  banco,
  comCasa,
  comInternet,
  conteudo,
  DE_ANA,
  em,
  errosDoApp,
  EU,
  guardados,
  guardarTudo,
  LEITOR,
  leitorInteiro,
  nadaNoBanco,
  nadaSemInternet,
  PAGINA,
  passou,
  RESERVAS,
  SAIR,
  semInternet,
  sha256,
  tudoSemInternet,
  verGuardados,
  VIAGENS,
  type Montagem,
  type Rede,
} from './f20-apoio';
import { semFundo } from './f20-fundo';
import { expect, test } from './helpers';

// F20, PR 2: o que fica no iPhone, quando é baixado e quando é apagado. O app e o service worker de verdade, com a API simulada
// e a rede cortada num servidor do próprio teste (f20-apoio.ts). As contas (viagens, ordem, resumo), sem tela:
// tests/unit/f20-guardados.test.ts. Consultar: f20-consultar.spec.ts. Sair, outra conta e a chave: f20-conta.spec.ts.

test.use({ timezoneId: 'America/Sao_Paulo' });
test.describe.configure({ timeout: 90_000 });
// Só o iPhone guarda anexos; o que o computador não faz (C21) está no fim, nos dois perfis.
const soNoIphone = () => test.skip(test.info().project.name === 'desktop', 'só no iPhone');

/** Pedidos do arquivo `id`. */
const doArquivo = (id: string) => new RegExp(`^GET /api/.*/anexos/${id}$`);
const BYTES = Buffer.from('%PDF-1.7 inventado');
/** O resumo, na folha da conta. */
const naConta = (page: Page) => page.getByTestId('folha').getByTestId('resumo-guardados');
const todos = (x: Montagem) => Object.values(x.ids);

test('C6: sem nenhum toque, um por vez e pela data mais próxima, ficam no iPhone os anexos das viagens atuais e futuras; a de ontem entra, a de anteontem não; reabrir não baixa de novo', async ({
  context,
  baseURL,
}) => {
  soNoIphone();
  const extra: Record<string, string> = {};
  await comCasa(
    context,
    baseURL!,
    async (x) => {
      // Cada resposta fica presa até ser solta: dá para ver se sai mais de um pedido ao mesmo tempo.
      x.c.rede([ANEXO, 'presa']);
      await abrirApp(x);
      const ordem = [x.ids.bilhete, x.ids.mapa, x.ids.cartao, extra.ontem!];
      for (let n = 1; n <= ordem.length; n++) {
        await expect.poll(() => x.c.contar(ANEXO), { timeout: 15_000 }).toBe(n);
        await passou(400);
        expect(x.c.contar(ANEXO), 'um por vez').toBe(n);
        x.c.soltar();
      }
      await guardados(x.parada, [...todos(x), extra.ontem!]);
      const pedidos = x.c.pedidos.filter((p) => ANEXO.test(p.chave)).map((p) => p.chave.split('/').at(-1));
      expect(pedidos).toEqual(ordem);

      const b = await banco(x.parada);
      expect(b.viagens.map((v) => v.id).sort()).toEqual(['lisboa', 'ontem', 'serra']);
      for (const [nome, bytes] of Object.entries(x.bytes))
        expect(b.anexos[x.ids[nome as keyof typeof x.ids]], `${nome}: os mesmos bytes`).toBe(sha256(bytes));
      // Também as reservas sem anexo.
      expect(b.viagens.find((v) => v.id === 'serra')!.reservas.map((r) => r.id)).toEqual(['farol', 'pousada']);

      // Cada anexo é baixado uma vez por aparelho.
      x.c.rede();
      const de = x.c.pedidos.length;
      await abrirApp(x);
      await expect
        .poll(() => x.c.contar(VIAGENS, de), { message: 'a leitura de fundo', timeout: 15_000 })
        .toBeGreaterThan(1);
      await passou(1000);
      expect(x.c.contar(ANEXO, de)).toBe(0);
    },
    ({ m, ana, farol }) => {
      for (const [id, dataFim] of [
        ['ontem', '2026-12-19'],
        ['anteontem', '2026-12-18'],
      ] as const) {
        const v = m.viagem({ id, nome: `Viagem ${id}`, criador: ana, dataInicio: '2026-12-10', dataFim });
        const r = m.reserva(v, ana, { id: `r-${id}`, tipo: 'evento', titulo: id, inicio: em('2026-12-15T10:00') });
        extra[id] = m.anexo(r, ana, `${id}.pdf`, BYTES).id;
      }
      extra.passe = m.anexo(farol, ana, 'passe.pkpass').id;
    },
  );
});
for (const [nome, falha] of [
  ['a conexão cai no meio dos bytes', 'meio'],
  ['a resposta acaba antes da hora, sem erro', 'curta'],
  ['a conexão cai no pedido', 'cai'],
] as const)
  test(`C9: ${nome}: o arquivo não aparece como guardado, os prontos continuam, e o próximo uso baixa só o que falta`, async ({
    context,
    baseURL,
  }) => {
    soNoIphone();
    await comCasa(context, baseURL!, async (x) => {
      x.c.rede([doArquivo(x.ids.mapa), falha]);
      let page = await abrirApp(x);
      await expect.poll(() => x.c.contar(doArquivo(x.ids.mapa)), { timeout: 15_000 }).toBeGreaterThan(0);
      await passou(1500);
      const prontos = Object.keys((await banco(x.parada)).anexos);
      expect(prontos).toContain(x.ids.bilhete);
      expect(prontos).not.toContain(x.ids.mapa);
      await page.close();

      await semInternet(x);
      page = await abrirApp(x);
      await verGuardados(page);
      await expect(page.getByTestId(`no-iphone-${x.ids.bilhete}`)).toBeVisible();
      await expect(page.getByTestId(`guardado-anexo-${x.ids.mapa}`)).toBeVisible();
      await expect(page.getByTestId(`no-iphone-${x.ids.mapa}`)).toHaveCount(0);
      await expect(page.getByTestId('resumo-guardados').first()).not.toContainText(/tudo pronto/i);
      await page.close();

      await comInternet(x);
      const de = x.c.pedidos.length;
      await abrirApp(x);
      await guardados(x.parada, todos(x));
      expect(x.c.contar(doArquivo(x.ids.bilhete), de), 'o pronto não é baixado de novo').toBe(0);
    });
  });

test('C10: anexo excluído, reserva excluída e pessoa removida da viagem somem na leitura seguinte; o resto fica, sem baixar de novo', async ({
  context,
  baseURL,
}) => {
  soNoIphone();
  await comCasa(context, baseURL!, async (x) => {
    await (await guardarTudo(x)).close();
    const de = x.c.pedidos.length;
    const reabrir = async () => (await abrirApp(x)).waitForTimeout(100);

    x.farol.anexos = x.farol.anexos.filter((a) => a.id !== x.ids.mapa);
    await reabrir();
    await guardados(x.parada, [x.ids.bilhete, x.ids.cartao], 'anexo excluído');

    x.m.reservas = x.m.reservas.filter((r) => r !== x.farol);
    await reabrir();
    await guardados(x.parada, [x.ids.cartao], 'reserva excluída');
    const serra = (await banco(x.parada)).viagens.find((v) => v.id === 'serra')!;
    expect(serra.reservas.map((r) => r.id)).toEqual(['pousada']);

    x.lisboa.ativos = ['bia'];
    x.lisboa.criadorId = 'bia';
    await reabrir();
    await guardados(x.parada, [], 'pessoa removida da viagem');
    expect((await banco(x.parada)).viagens.map((v) => v.id)).toEqual(['serra']);
    expect(x.c.contar(ANEXO, de)).toBe(0);
  });
});

test('C10: falha de rede, 5xx, página de Wi-Fi e 503 só do anexo não apagam nada', async ({ context, baseURL }) => {
  soNoIphone();
  await comCasa(context, baseURL!, async (x) => {
    await (await guardarTudo(x)).close();
    const antes = await conteudo(x.parada);
    // P706: o último item é o pedido que falha na leitura de fundo, a que poderia apagar; a da tela faz um pedido igual antes
    // dela. Sem a conta (null), não há leitura de fundo.
    const casos: [string, [RegExp, Rede][], RegExp | null][] = [
      ['a rede cai', [[/./, 'cai']], null],
      ['500 em toda a API', [[API, 500]], null],
      ['503 nas viagens', [[VIAGENS, 503]], VIAGENS],
      ['500 nas reservas', [[RESERVAS, 500]], RESERVAS],
      ['a lista de viagens cai no meio', [[VIAGENS, 'meio']], VIAGENS],
      ['as reservas caem no meio', [[RESERVAS, 'meio']], RESERVAS],
      ['página de Wi-Fi no lugar da API', [[API, 'portal']], null],
    ];
    for (const [nome, regras, fundo] of casos) {
      x.c.rede(...regras);
      const de = x.c.pedidos.length;
      const page = await abrirApp(x);
      if (fundo) {
        await expect
          .poll(() => x.c.contar(fundo, de), { message: `${nome}: a leitura de fundo saiu`, timeout: 15_000 })
          .toBeGreaterThan(1);
        await passou(1000);
      } else await passou(4500);
      expect(await conteudo(x.parada), nome).toEqual(antes);
      await page.close();
    }
    // Um anexo novo cujo arquivo responde 503.
    const novo = x.m.anexo(x.pousada, x.ana, 'voucher.pdf', BYTES).id;
    x.c.rede([ANEXO, 503]);
    const page = await abrirApp(x);
    await expect.poll(() => x.c.contar(doArquivo(novo)), { timeout: 15_000 }).toBeGreaterThan(0);
    await passou(1000);
    expect((await conteudo(x.parada)).anexos, '503 do anexo').toEqual(antes.anexos);
    await page.close();
    x.c.rede();
    await abrirApp(x);
    await guardados(x.parada, [...todos(x), novo], 'depois, com a rede boa');
  });
});

test('C15: o resumo só diz "pronto" com todos os arquivos e o leitor; o .pkpass aparece à parte, como arquivo que o app não abre', async ({
  context,
  baseURL,
}) => {
  soNoIphone();
  let passe = '';
  await comCasa(
    context,
    baseURL!,
    async (x) => {
      x.c.rede([LEITOR, 'cai'], [doArquivo(x.ids.cartao), 503]);
      let page = await abrirApp(x);
      await guardados(x.parada, [x.ids.bilhete, x.ids.mapa]);
      await abrirConta(page);
      await expect(naConta(page)).toContainText('2 de 3');
      await expect(naConta(page)).not.toContainText(/tudo pronto/i);
      await page.close();

      // P672: com todos os arquivos e sem o leitor, avisa e não diz que está pronto.
      x.c.rede([LEITOR, 'cai']);
      page = await abrirApp(x);
      await guardados(x.parada, todos(x));
      await abrirConta(page);
      await expect(naConta(page)).toContainText(/leitor/i);
      await expect(naConta(page)).not.toContainText(/tudo pronto/i);
      await page.close();

      x.c.rede();
      page = await abrirApp(x);
      await leitorInteiro(x.parada);
      await abrirConta(page);
      await expect(naConta(page)).toContainText(/tudo pronto/i);
      await expect(page.getByTestId('folha')).toContainText(/1 arquivo \.pkpass.*não o abre/i);
      expect(x.c.contar(doArquivo(passe))).toBe(0);
      await page.close();

      // O mesmo sem internet, na tela dos guardados.
      await semInternet(x);
      page = await abrirApp(x);
      await verGuardados(page);
      await expect(page.getByTestId('tela-guardados').getByTestId('resumo-guardados')).toContainText(/tudo pronto/i);
      await expect(page.getByTestId('tela-guardados')).toContainText('passe.pkpass');
      await expect(page.getByTestId(`no-iphone-${passe}`)).toHaveCount(0);
    },
    ({ m, ana, farol }) => {
      passe = m.anexo(farol, ana, 'passe.pkpass').id;
    },
  );
});
test('C16: sem espaço: para de baixar, mantém os prontos e diz quantos faltam; com espaço, o próximo uso completa', async ({
  context,
  baseURL,
}) => {
  soNoIphone();
  await comCasa(context, baseURL!, async (x) => {
    // Cabe só o primeiro arquivo. Como no navegador, a gravação falha com QuotaExceededError.
    await x.ctx.addInitScript(() => {
      const w = window as unknown as { __cota: number };
      w.__cota = localStorage.getItem('__comEspaco') ? Infinity : 1;
      const original = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (valor: unknown, chave?: IDBValidKey) {
        if (valor && typeof valor === 'object' && 'bytes' in valor && w.__cota-- <= 0)
          throw new DOMException('sem espaço', 'QuotaExceededError');
        return chave === undefined ? original.call(this, valor) : original.call(this, valor, chave);
      };
    });
    const page = await abrirApp(x);
    await expect.poll(() => x.c.contar(doArquivo(x.ids.mapa)), { timeout: 15_000 }).toBe(1);
    await passou(1500);
    expect(Object.keys((await banco(x.parada)).anexos)).toEqual([x.ids.bilhete]);
    expect(x.c.contar(doArquivo(x.ids.cartao)), 'parou').toBe(0);
    await abrirConta(page);
    await expect(naConta(page)).toContainText(/faltam 2/i);
    await expect(naConta(page)).toContainText(/espaço/i);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    await x.parada.evaluate(() => localStorage.setItem('__comEspaco', '1'));
    await page.close();
    await abrirApp(x);
    await guardados(x.parada, todos(x));
  });
});

test('C17: sem internet, a viagem que acabou ontem continua; a que acabou anteontem some da tela e do banco; sem nenhuma, o botão some', async ({
  context,
  baseURL,
}) => {
  soNoIphone();
  await comCasa(context, baseURL!, async (x) => {
    await (await guardarTudo(x)).close();
    await semInternet(x);
    // A Serra Azul acaba em 28/12/2026; Lisboa Antiga, em 10/02/2027.
    for (const [dia, viagens] of [
      ['2026-12-29T23:30:00-03:00', ['lisboa', 'serra']],
      ['2026-12-30T00:30:00-03:00', ['lisboa']],
      ['2027-02-12T09:00:00-03:00', []],
    ] as const) {
      await x.ctx.clock.setFixedTime(new Date(dia));
      const page = await abrirApp(x);
      await expect(page.getByTestId('erro').or(page.getByText('Sem conexão')).first()).toBeVisible();
      if (viagens.length > 0) {
        await verGuardados(page);
        await expect(page.getByTestId('guardado-reserva-voo')).toBeVisible();
        await expect(page.getByTestId('guardado-reserva-farol')).toHaveCount(
          (viagens as readonly string[]).includes('serra') ? 1 : 0,
        );
      } else {
        await page.waitForTimeout(3000);
        await expect(page.getByTestId('abrir-guardados')).toHaveCount(0);
      }
      await expect.poll(async () => (await banco(x.parada)).viagens.map((v) => v.id).sort(), dia).toEqual(viagens);
      await guardados(
        x.parada,
        viagens.length === 2 ? todos(x) : viagens.length === 1 ? [x.ids.cartao] : [],
        `arquivos em ${dia}`,
      );
      await page.close();
    }
  });
});

for (const [nome, estragar] of [
  ['não existe', () => Object.defineProperty(window, 'indexedDB', { configurable: true, get: () => undefined })],
  [
    'é recusado',
    () =>
      Object.defineProperty(window, 'indexedDB', {
        configurable: true,
        get: () => {
          throw new DOMException('recusado', 'SecurityError');
        },
      }),
  ],
  [
    'falha ao abrir',
    () => {
      IDBFactory.prototype.open = function () {
        const r = { error: new DOMException('falhou', 'UnknownError') } as unknown as IDBOpenDBRequest;
        setTimeout(() => {
          r.onerror?.(new Event('error'));
        }, 20);
        return Object.assign(r, {
          addEventListener: (t: string, f: () => void) => void (t === 'error' && setTimeout(f, 20)),
        });
      };
    },
  ],
] as const)
  test(`C18: o armazenamento ${nome}: o app funciona como antes, sem erro: abre a viagem e o anexo, a conta e sai`, async ({
    context,
    baseURL,
  }) => {
    soNoIphone();
    await comCasa(context, baseURL!, async (x) => {
      await x.ctx.addInitScript(estragar);
      const page = await abrirApp(x, '/viagens/serra/reservas');
      await page.getByTestId('abrir-reserva-farol').click();
      await page.getByTestId(`abrir-anexo-${x.ids.mapa}`).click();
      await expect(page.getByTestId('visor-anexo').locator('img')).toBeVisible();
      await page.getByTestId('fechar-visor').click();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('detalhe-reserva')).toHaveCount(0);
      // Passa pela hora do download de fundo.
      await passou(4500);
      await abrirConta(page);
      await expect(page.getByTestId('erro')).toHaveCount(0);
      await expect(page.getByTestId('folha')).not.toContainText(/tudo pronto/i);
      await page.getByTestId('sair').click();
      await expect(page.getByTestId('status')).toHaveText('Sem sessão');
      await expect(page.getByTestId('entrar')).toBeVisible();
      await expect(page.getByTestId('erro')).toHaveCount(0);
      expect(errosDoApp(x)).toEqual([]);
      await semInternet(x);
      const outra = await abrirApp(x);
      await expect(outra.getByText('Sem conexão').first()).toBeVisible();
      await outra.waitForTimeout(2500);
      await expect(outra.getByTestId('abrir-guardados')).toHaveCount(0);
      expect(errosDoApp(x)).toEqual([]);
    });
  });

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Quando atualiza e casos de borda', () => {
  test('Interface: a lista da tela que muda e a volta ao app depois de 15 min trazem o anexo novo; voltar antes não relê as outras viagens', async ({
    context,
    baseURL,
  }) => {
    soNoIphone();
    await comCasa(context, baseURL!, async (x) => {
      await x.ctx.clock.install({ time: new Date('2026-12-20T12:00:00-03:00') });
      const page = await guardarTudo(x);
      // Na viagem à vista: ao reler a lista, o anexo novo vem.
      const naTela = x.m.anexo(x.pousada, x.ana, 'voucher.pdf', BYTES).id;
      await page.getByTestId('atualizar').click();
      await expect.poll(() => x.c.contar(doArquivo(naTela)), { timeout: 15_000 }).toBe(1);
      await guardados(x.parada, [...todos(x), naTela]);

      const fora = x.m.anexo(x.voo, x.ana, 'seguro.pdf', BYTES).id;
      const deLisboa = /^GET \/api\/viagens\/lisboa\/reservas$/;
      const antes = x.c.contar(deLisboa);
      await irEVoltar(page, () => page.clock.fastForward('05:00'));
      await passou(1500);
      await page.clock.runFor(4000);
      expect(x.c.contar(deLisboa), 'antes de 15 min').toBe(antes);
      await irEVoltar(page, () => page.clock.fastForward('16:00'));
      await expect
        .poll(
          async () => {
            await page.clock.runFor(1000);
            return Object.keys((await banco(x.parada)).anexos);
          },
          { timeout: 20_000 },
        )
        .toContain(fora);
    });
  });

  test('Borda: app fechado no meio do download: nada pela metade; reabrir retoma. Banco apagado pelo iPhone: baixa tudo de novo, sem erro', async ({
    context,
    baseURL,
  }) => {
    soNoIphone();
    await comCasa(context, baseURL!, async (x) => {
      x.c.rede([doArquivo(x.ids.mapa), 'presa']);
      let page = await abrirApp(x);
      await expect.poll(() => x.c.contar(doArquivo(x.ids.mapa)), { timeout: 15_000 }).toBe(1);
      await page.close();
      expect(Object.keys((await banco(x.parada)).anexos)).toEqual([x.ids.bilhete]);
      x.c.rede();
      page = await abrirApp(x);
      await guardados(x.parada, todos(x));
      await page.close();

      await x.parada.evaluate(
        () =>
          new Promise<void>((ok, erro) => {
            const r = indexedDB.deleteDatabase('bispim-guardados');
            r.onsuccess = () => ok();
            r.onerror = r.onblocked = () => erro(new Error('não apagou'));
          }),
      );
      expect((await banco(x.parada)).viagens, 'premissa: apagado').toEqual([]);
      page = await abrirApp(x);
      await guardados(x.parada, todos(x), 'baixados de novo');
      await expect(page.getByTestId('erro')).toHaveCount(0);
      expect(errosDoApp(x)).toEqual([]);
    });
  });

  test('Controle: o banco criado por semFundo (f20-fundo.ts) tem a versão e as tabelas do app, e nele a chave está desligada', async ({
    context,
    baseURL,
  }) => {
    soNoIphone();
    const esquema = (page: Page) =>
      page.evaluate(
        () =>
          new Promise((ok) => {
            const r = indexedDB.open('bispim-guardados');
            r.onsuccess = () => {
              const db = r.result;
              const t = db.transaction([...db.objectStoreNames]);
              const tabelas = [...db.objectStoreNames].map((nome) => {
                const s = t.objectStore(nome);
                return { nome, chave: s.keyPath, auto: s.autoIncrement, indices: [...s.indexNames] };
              });
              ok({ versao: db.version, tabelas });
              db.close();
            };
          }),
      );
    await comCasa(context, baseURL!, async (x) => {
      await (await guardarTudo(x)).close();
      const doApp = await esquema(x.parada);
      await x.parada.evaluate(() => void indexedDB.deleteDatabase('bispim-guardados'));
      const page = await x.ctx.newPage();
      await semFundo(page);
      const de = x.c.pedidos.length;
      await page.goto(x.c.origem);
      await expect(page.getByTestId('titulo-viagem')).toBeVisible();
      await passou(5000);
      expect(await esquema(x.parada)).toEqual(doApp);
      expect(x.c.contar(ANEXO, de)).toBe(0);
      expect(x.c.contar(VIAGENS, de), 'sem leitura de fundo').toBe(1);
      await abrirConta(page);
      await expect(page.getByTestId('chave-guardar')).not.toBeChecked();
    });
  });

  test('Borda: duas abas ao mesmo tempo guardam tudo, com os bytes certos e sem erro', async ({ context, baseURL }) => {
    soNoIphone();
    await comCasa(context, baseURL!, async (x) => {
      await Promise.all([abrirApp(x), abrirApp(x)]);
      await guardados(x.parada, todos(x));
      await passou(2000);
      const b = await banco(x.parada);
      expect(b.viagens.map((v) => v.id).sort()).toEqual(['lisboa', 'serra']);
      expect(b.anexos[x.ids.bilhete]).toBe(sha256(x.bytes.bilhete));
      expect(errosDoApp(x)).toEqual([]);
    });
  });

  test('Borda: conta sem viagens: sem erro e, sem internet, sem botão; viagem sem reservas não impede as outras', async ({
    context,
    baseURL,
  }) => {
    soNoIphone();
    await comCasa(context, baseURL!, async (x) => {
      const ninguem = x.m.pessoa('Caio Exemplo', 'caio');
      x.m.entrarComo(ninguem);
      let page = await abrirApp(x);
      await expect(page.getByTestId('sem-viagens')).toBeVisible();
      await passou(4500);
      expect(errosDoApp(x)).toEqual([]);
      await page.close();
      await semInternet(x);
      page = await abrirApp(x);
      await expect(page.getByText('Sem conexão').first()).toBeVisible();
      await page.waitForTimeout(2500);
      await expect(page.getByTestId('abrir-guardados')).toHaveCount(0);
      await page.close();

      await comInternet(x);
      const datas = { dataInicio: '2026-12-20', dataFim: '2026-12-22' };
      x.m.viagem({ id: 'vazia', nome: 'Viagem vazia', criador: x.ana, ...datas });
      x.m.entrarComo(x.ana);
      await abrirApp(x);
      await guardados(x.parada, todos(x));
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('O leitor de PDF (P669 a P671)', () => {
  test('P669: com uma tentativa de guardar o leitor em andamento, várias voltas ao app não começam outra', async ({
    context,
    baseURL,
  }) => {
    soNoIphone();
    await comCasa(context, baseURL!, async (x) => {
      // P705: os anexos ficam guardados antes, sem o leitor. Os pedidos presos dele ocupam todas as conexões do navegador com
      // este servidor, e um download na mesma hora mudaria a contagem.
      x.c.rede([LEITOR, 'cai']);
      await (await guardarTudo(x)).close();
      x.c.rede([LEITOR, 'presa']);
      const de = x.c.pedidos.length;
      const page = await abrirApp(x);
      await expect.poll(() => x.c.contar(LEITOR, de), { timeout: 15_000 }).toBeGreaterThan(0);
      // Mede com a contagem parada, e não depois de um tempo fixo.
      let antes = -1;
      let desde = Date.now();
      await expect
        .poll(
          () => {
            const n = x.c.contar(LEITOR, de);
            if (n !== antes) [antes, desde] = [n, Date.now()];
            return Date.now() - desde;
          },
          { message: 'a contagem parou', intervals: [100], timeout: 15_000 },
        )
        .toBeGreaterThan(1500);
      expect(antes, 'um grupo de até 8').toBeLessThanOrEqual(8);
      for (let i = 0; i < 5; i++) await irEVoltar(page, () => page.waitForTimeout(100));
      await passou(4000);
      expect(x.c.contar(LEITOR, de), 'nenhum pedido a mais').toBe(antes);
      expect(x.c.contar(ANEXO, de), 'nem de anexo').toBe(0);
      x.c.rede();
      x.c.soltar();
      await leitorInteiro(x.parada);
    });
  });

  test('P670: sair e entrar de novo com uma tentativa antiga presa: o leitor acaba guardado, sem recarregar', async ({
    context,
    baseURL,
  }) => {
    soNoIphone();
    await comCasa(context, baseURL!, async (x) => {
      x.c.quemEntra = () => x.ana;
      x.c.rede([LEITOR, 'presa']);
      const page = await abrirApp(x);
      await expect.poll(() => x.c.contar(LEITOR), { timeout: 15_000 }).toBeGreaterThan(0);
      await abrirConta(page);
      await page.getByTestId('sair').click();
      await page.getByTestId('entrar').click();
      await expect(page.getByTestId('status')).toHaveText('Conectado como Ana Exemplo');
      x.c.rede();
      // Os pedidos presos nunca são respondidos: a tentativa antiga só acaba pelo prazo dela (uns 20 s).
      await leitorInteiro(x.parada, 50_000);
    });
  });

  test('P671: com a primeira leitura presa, nem o leitor nem os anexos são pedidos; depois dela, vêm', async ({
    context,
    baseURL,
  }) => {
    soNoIphone();
    await comCasa(context, baseURL!, async (x) => {
      for (const [nome, casa] of [
        ['conta', EU],
        ['viagens', VIAGENS],
        ['reservas', RESERVAS],
      ] as const) {
        const de = x.c.pedidos.length;
        x.c.rede([casa, 'presa']);
        const page = await abrirApp(x);
        await expect.poll(() => x.c.contar(casa, de)).toBeGreaterThan(0);
        await passou(6000);
        expect(x.c.contar(LEITOR, de) + x.c.contar(ANEXO, de), `${nome}: nada antes`).toBe(0);
        if (nome === 'reservas') {
          x.c.rede();
          x.c.soltar();
          await guardados(x.parada, todos(x));
          await leitorInteiro(x.parada);
        }
        await page.close();
      }
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test('C21: o /admin não baixa nem guarda anexos, nem o leitor; a mesma conta, no iPhone, guarda', async ({
  context,
  baseURL,
}) => {
  await comCasa(context, baseURL!, async (x) => {
    const page = await abrirApp(x, '/admin/viagens/serra/reservas');
    await expect(page.getByTestId('reserva-farol')).toBeVisible();
    await passou(6000);
    await irEVoltar(page, () => page.waitForTimeout(100));
    await passou(2000);
    expect(x.c.contar(ANEXO) + x.c.contar(LEITOR)).toBe(0);
    expect(x.c.contar(PAGINA), 'controle: a página passou pelo servidor do teste').toBeGreaterThan(0);
    await nadaNoBanco(x.parada);
    expect(errosDoApp(x)).toEqual([]);
    await page.close();
    await guardarTudo(x);
  });
});

for (const [nome, saida] of [
  ['a saída normal', 'boa'],
  ['a resposta de Sair se perde', 'perdida'],
  ['Sair falha (500) e a sessão continua', 500],
] as const)
  test(`C11 e C21: sair pelo /admin, com guardados no mesmo navegador: ${nome}`, async ({ context, baseURL }) => {
    await comCasa(context, baseURL!, async (x) => {
      await (await guardarTudo(x)).close();
      const antes = await conteudo(x.parada);
      const de = x.c.pedidos.length;
      const page = await abrirApp(x, '/admin/viagens/serra/reservas');
      await expect(page.getByTestId('reserva-farol')).toBeVisible();
      await abrirConta(page);

      if (saida === 'boa') {
        // Com a saída a caminho, outra abertura do app no mesmo navegador já não mostra nada.
        x.c.rede([SAIR, 'presa'], [/./, 'cai']);
        await page.getByTestId('sair').click();
        await expect.poll(() => x.c.contar(SAIR, de)).toBe(1);
        const iphone = await abrirApp(x);
        await expect(iphone.getByText('Sem conexão').first()).toBeVisible();
        await passou(5000);
        await expect(iphone.getByTestId('abrir-guardados')).toHaveCount(0);
        await expect(iphone.locator('body')).not.toContainText(DE_ANA);
        await iphone.close();
        x.c.rede();
        x.c.soltar();
      } else {
        x.c.rede([SAIR, saida]);
        await page.getByTestId('sair').click();
        // O Chromium repete sozinho o pedido cuja conexão caiu: o app pede uma vez, e o servidor vê mais.
        await expect.poll(() => x.c.contar(SAIR, de)).toBeGreaterThan(0);
      }

      if (saida === 500) {
        await expect(page.getByTestId('erro')).toBeVisible();
        await expect
          .poll(async () => (await banco(x.parada)).dono, 'sem a marca de saída')
          .toMatchObject({ conta: 'ana', saida: null });
        expect(await conteudo(x.parada)).toEqual(antes);
        await page.close();
        await tudoSemInternet(x, nome);
      } else {
        await expect(page.getByTestId('entrar')).toBeVisible();
        await expect(page.getByTestId('abrir-guardados')).toHaveCount(0);
        await nadaNoBanco(x.parada);
        expect(JSON.stringify((await banco(x.parada)).dono ?? {})).not.toContain('Ana');
        await page.close();
        await nadaSemInternet(x, nome);
      }
      expect(x.c.contar(ANEXO, de), 'nada é baixado').toBe(0);
    });
  });

for (const [nome, falha, confere] of [
  ['429) e a sessão continua: tudo volta', 429, true],
  ['500) e a conferência da conta também: fica escondido, e tudo volta ao abrir com internet', 500, false],
] as const)
  test(`C11 e C21: sair pelo /admin, com guardados no mesmo navegador: Sair falha (${nome}`, async ({
    context,
    baseURL,
  }) => {
    await comCasa(context, baseURL!, async (x) => {
      // Falta o leitor inteiro e um anexo novo: se o /admin guardasse algo, teria o que pedir.
      x.c.rede([LEITOR, 500]);
      await (await guardarTudo(x)).close();
      await passou(500);
      const antes = await conteudo(x.parada);
      const novo = x.m.anexo(x.pousada, x.ana, 'voucher.pdf', BYTES).id;
      x.c.rede();
      const de = x.c.pedidos.length;
      const page = await abrirApp(x, '/admin/viagens/serra/reservas');
      await expect(page.getByTestId('reserva-farol')).toBeVisible();
      await abrirConta(page);

      x.c.rede([SAIR, falha], ...(confere ? [] : [[API, 'cai'] as [RegExp, Rede]]));
      const toque = x.c.pedidos.length;
      await page.getByTestId('sair').click();
      await expect(page.getByTestId('erro')).toBeVisible();
      expect(x.m.eu?.id, 'premissa: a sessão continua').toBe('ana');
      if (confere)
        await expect
          .poll(async () => (await banco(x.parada)).dono, 'sem a marca de saída')
          .toMatchObject({ conta: 'ana', saida: null });
      // Tempo para o /admin pedir o que não deve ou apagar o que não pode.
      await passou(5000);
      const conferencias = x.c.contar(/^GET \/api\//, toque);
      expect(x.c.contar(ANEXO, de) + x.c.contar(LEITOR, de), 'o /admin não pede anexo nem leitor').toBe(0);
      expect(await conteudo(x.parada), 'nada apagado nem acrescentado').toEqual(antes);
      await page.close();

      if (!confere) {
        expect((await banco(x.parada)).dono?.saida, 'a marca de saída fica').toBeTruthy();
        await nadaSemInternet(x, 'sem saber da sessão');
        expect(await conteudo(x.parada), 'escondido, e não apagado').toEqual(antes);
        await comInternet(x);
        const volta = x.c.pedidos.length;
        const iphone = await abrirApp(x);
        await guardados(x.parada, [...todos(x), novo]);
        expect((await banco(x.parada)).dono, 'sem a marca de saída').toMatchObject({ conta: 'ana', saida: null });
        expect((await conteudo(x.parada)).anexos, 'os de antes, com os mesmos bytes').toMatchObject(antes.anexos);
        expect(x.c.contar(ANEXO, volta), 'só o anexo novo é baixado').toBe(1);
        await iphone.close();
      }
      await tudoSemInternet(x, nome);
      if (!confere) expect(conferencias, 'premissa: o /admin tentou conferir a conta').toBeGreaterThan(0);
    });
  });
