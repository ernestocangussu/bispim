import type { Page, Route } from '@playwright/test';
import { api, criarViagem, pessoaNova } from './f14-convite-apoio';
import { abrirConta, contarPedidosApi } from './f16-navegar';
import { PNG } from './f16-anexos-apoio';
import { banco, guardados, passou, verGuardados } from './f20-apoio';
import { expect, TEM_BANCO, test } from './helpers';

// F20, PR 3a: gerar o código de recuperação com passkey abre sessão nova e conta como entrada (interpretação do dev, na spec).
// API, passkey e service worker de verdade; só o primeiro pedido do código é recusado aqui, como numa sessão com mais de 5 min
// (F15, C2). Só no Chromium, o único perfil com passkey virtual.

test.skip(!TEM_BANCO, 'precisa do banco local dos testes');
test.describe.configure({ timeout: 120_000 });

const lerFronteira = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ em: number; saindo: boolean }>((ok, erro) => {
        const r = indexedDB.open('bispim-guardados');
        r.onerror = () => erro(new Error(String(r.error)));
        r.onsuccess = () => {
          const g = r.result.transaction('dono').objectStore('dono').get('fronteira');
          g.onsuccess = () => {
            r.result.close();
            ok(g.result as { em: number; saindo: boolean });
          };
        };
      }),
  );

test('C23 e C27: gerar o código com passkey conta como entrada: os guardados continuam, e a lista pedida antes, que chega depois, não apaga o anexo novo', async ({
  browser,
}) => {
  const ana = await pessoaNova(browser, 'Ana');
  const { page, ctx } = ana;
  const datas = { dataInicio: '2027-01-10', dataFim: '2027-01-20' };
  const viagem = await criarViagem(page, 'Praia Secreta', datas);
  const r = await api(page, 'POST', `/api/viagens/${viagem}/reservas`, {
    tipo: 'voo',
    titulo: 'Voo Secreto',
    inicio: { local: '2027-01-12T10:00', fuso: 'America/Sao_Paulo' },
  });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  const enviar = (nome: string) =>
    page.evaluate(
      async ([caminho, conta, bytes]) => {
        const r = await fetch(caminho, {
          method: 'POST',
          headers: { 'content-type': 'image/png', 'X-Conta': conta },
          body: new Uint8Array(bytes),
        });
        if (r.status !== 201) throw new Error(`${r.status} ${await r.text()}`);
        return ((await r.json()) as { id: string }).id;
      },
      [`/api/viagens/${viagem}/reservas/${r.json.id as string}/anexos?nome=${nome}`, ana.id, [...PNG]] as const,
    );
  const velho = await enviar('mapa.png');
  const baixados: string[] = [];
  ctx.on('request', (p) => void (/\/anexos\/[^/?]+$/.test(p.url()) && baixados.push(p.url().split('/').at(-1)!)));
  await page.goto('/');
  await guardados(page, [velho]);
  const antes = await lerFronteira(page);

  // A aba 2 pede a lista de reservas; o servidor responde, e a resposta fica a caminho.
  const dois = await ctx.newPage();
  const { esperarSemPedidos } = contarPedidosApi(dois);
  await dois.goto('/');
  await expect(dois.getByTestId('titulo-viagem')).toBeVisible();
  await passou(4000); // a leitura de fundo sai 3 s depois
  await esperarSemPedidos(500);
  let soltar = () => {};
  const solta = new Promise<void>((ok) => (soltar = ok));
  let presas = 0;
  await dois.route(`**/api/viagens/${viagem}/reservas`, async (rota: Route) => {
    const resposta = await rota.fetch();
    presas++;
    await solta;
    await rota.fulfill({ response: resposta });
  });
  await dois.getByTestId('atualizar').click();
  await expect.poll(() => presas, 'a lista velha está a caminho').toBeGreaterThan(0);

  // Na aba 1, gera o código com o passkey.
  let recusas = 0;
  await page.route('**/api/recuperacao/codigo', (rota) =>
    recusas++ === 0 ? rota.fulfill({ status: 403, json: { erro: 'confirme_passkey' } }) : rota.continue(),
  );
  await abrirConta(page);
  const entrada = page.waitForResponse((q) => q.url().endsWith('/verify-authentication'));
  await page.getByTestId('gerar-codigo').click();
  expect((await entrada).status(), 'premissa: o passkey abriu uma sessão').toBe(200);
  await expect(page.getByTestId('codigo')).toBeVisible();
  const depois = await lerFronteira(page);
  expect(depois.em, 'conta como entrada').toBeGreaterThan(antes?.em ?? 0);
  expect(depois.saindo).toBe(false);
  expect((await banco(page)).dono).toMatchObject({ conta: ana.id, saida: null });
  expect(Object.keys((await banco(page)).anexos)).toEqual([velho]);

  // Um anexo novo, guardado pela aba 1; depois chega a lista velha, sem ele.
  await page.getByTestId('codigo-guardado').click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  const novo = await enviar('foto.png');
  await page.getByTestId('atualizar').click();
  await guardados(page, [velho, novo]);
  const pedidos = baixados.length;
  soltar();
  const vistos = new Set<string>();
  for (const fim = Date.now() + 3000; Date.now() < fim; await passou(100))
    vistos.add(
      Object.keys((await banco(page)).anexos)
        .sort()
        .join(),
    );
  expect([...vistos], 'a lista velha não apaga nada').toEqual([[velho, novo].sort().join()]);
  expect(baixados.slice(pedidos), 'nada é baixado de novo').toEqual([]);

  await ctx.setOffline(true);
  const semRede = await ctx.newPage();
  await semRede.goto('/');
  await verGuardados(semRede);
  await expect(semRede.getByTestId('tela-guardados')).toContainText('Voo Secreto');
  await ctx.close();
});
