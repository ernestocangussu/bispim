import type { Browser, Page } from '@playwright/test';
import { paginaDesenhada, pdf } from './f16-anexos-apoio';
import { api, criarViagem, pessoaNova, type Gente } from './f14-convite-apoio';
import { abrirConta, contarPedidosApi } from './f16-navegar';
import { linkDoLugar } from './f03-tela-apoio';
import {
  banco,
  guardados,
  leitorInteiro,
  nadaNoBanco,
  passou,
  proibidos,
  sha256,
  verGuardados,
  vigiar,
} from './f20-apoio';
import { autenticadorVirtual, criarConta, expect, nomeUnico, TEM_BANCO, test } from './helpers';

// F20, PR 2, de ponta a ponta: a API, o login por passkey, os arquivos e o service worker de verdade. Só o caminho principal e a
// troca de conta; as falhas de rede e os outros casos estão em f20-guardar, f20-consultar e f20-conta. Só no Chromium, o único
// perfil com passkey virtual.

test.skip(!TEM_BANCO, 'precisa do banco local dos testes');
test.describe.configure({ timeout: 120_000 });

const BILHETE = pdf({ paginas: 2, jp2: true });
const ANEXO = /\/api\/viagens\/[^/]+\/reservas\/[^/]+\/anexos\/[^/?]+$/;

/** Ana com a viagem "Praia Secreta", uma reserva e um PDF, e o app já com tudo guardado. */
async function anaComTudo(
  browser: Browser,
): Promise<Gente & { anexo: string; baixados: string[]; quieto: () => Promise<void> }> {
  const ana = await pessoaNova(browser, 'Ana');
  const { page } = ana;
  const viagem = await criarViagem(page, 'Praia Secreta', { dataInicio: '2027-01-10', dataFim: '2027-01-20' });
  const r = await api(page, 'POST', `/api/viagens/${viagem}/reservas`, {
    tipo: 'atracao',
    titulo: 'Museu Secreto',
    inicio: { local: '2027-01-12T10:00', fuso: 'America/Sao_Paulo' },
    localizador: 'QX7ABC',
    mapsLink: linkDoLugar('Museu', 12.3456, -45.6789),
  });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  const anexo = await page.evaluate(
    async ([caminho, conta, bytes]) => {
      const r = await fetch(caminho, {
        method: 'POST',
        headers: { 'content-type': 'application/pdf', 'X-Conta': conta },
        body: new Uint8Array(bytes),
      });
      if (r.status !== 201) throw new Error(`${r.status} ${await r.text()}`);
      return ((await r.json()) as { id: string }).id;
    },
    [`/api/viagens/${viagem}/reservas/${r.json.id as string}/anexos?nome=bilhete.pdf`, ana.id, [...BILHETE]] as const,
  );
  const baixados: string[] = [];
  ana.ctx.on('request', (p) => void (p.method() === 'GET' && ANEXO.test(p.url()) && baixados.push(p.url())));
  const { esperarSemPedidos } = contarPedidosApi(page);
  await page.goto('/');
  await guardados(page, [anexo]);
  await leitorInteiro(page);
  return { ...ana, anexo, baixados, quieto: () => esperarSemPedidos(500) };
}
async function sessaoAcaba(a: { ctx: Gente['ctx']; quieto: () => Promise<void> }, page: Page): Promise<void> {
  await a.quieto();
  await a.ctx.clearCookies();
  await page.reload();
  await expect(page.getByTestId('entrar')).toBeVisible();
}

test('C6, C7, C13 e C11: o arquivo de verdade fica guardado uma vez só, com os mesmos bytes; abre sem internet; a sessão que acaba não o apaga; sair apaga', async ({
  browser,
}) => {
  const ana = await anaComTudo(browser);
  const { page, ctx } = ana;
  const b = await banco(page);
  expect(b.anexos[ana.anexo]).toBe(sha256(BILHETE));
  expect(b.dono).toMatchObject({ conta: ana.id, nome: ana.nome, saida: null });
  expect(ana.baixados).toHaveLength(1);

  await ctx.setOffline(true);
  const semRede = await ctx.newPage();
  await semRede.goto('/');
  await verGuardados(semRede);
  await expect(semRede.getByTestId('tela-guardados')).toContainText('Museu Secreto');
  await expect(semRede.getByTestId('tela-guardados')).toContainText('QX7ABC');
  await semRede.getByTestId(`guardado-anexo-${ana.anexo}`).click();
  await paginaDesenhada(semRede, 1);
  await semRede.close();
  await ctx.setOffline(false);

  await sessaoAcaba(ana, page);
  await expect(page.locator('body')).toContainText(ana.nome);
  await verGuardados(page);
  await page.getByTestId('fechar-folha').click();
  await page.getByTestId('entrar').click();
  await expect(page.getByTestId('status')).toHaveText(`Conectado como ${ana.nome}`);
  await passou(5000);
  expect(ana.baixados, 'a mesma conta não baixa de novo').toHaveLength(1);
  await guardados(page, [ana.anexo]);

  await abrirConta(page);
  await page.getByTestId('sair').click();
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  await nadaNoBanco(page);
  await expect(page.getByTestId('abrir-guardados')).toHaveCount(0);
  await ctx.close();
});

test('C12: outra pessoa cria a conta dela no mesmo aparelho, com a sessão anterior encerrada: nada da anterior na tela, no banco nem sem internet', async ({
  browser,
}) => {
  const ana = await anaComTudo(browser);
  const { page, ctx } = ana;
  await sessaoAcaba(ana, page);
  await page.close();

  // O nome da conta anterior pode estar na entrada (C13); o da viagem e o da reserva, não, em nenhum momento.
  await vigiar(ctx, /Praia Secreta|Museu Secreto|QX7ABC/);
  const nova = await ctx.newPage();
  await autenticadorVirtual(nova);
  const bia = nomeUnico('Bia');
  await criarConta(nova, bia);
  await expect(nova.locator('body')).not.toContainText(ana.nome);
  await nadaNoBanco(nova);
  expect(await proibidos(nova)).toEqual([]);
  expect(JSON.stringify((await banco(nova)).dono ?? {})).not.toContain(ana.nome);

  await ctx.setOffline(true);
  const semRede = await ctx.newPage();
  await semRede.goto('/');
  await expect(semRede.getByText('Sem conexão').first()).toBeVisible();
  await passou(5000);
  await expect(semRede.getByTestId('abrir-guardados')).toHaveCount(0);
  await expect(semRede.locator('body')).not.toContainText(ana.nome);
  await ctx.close();
});
