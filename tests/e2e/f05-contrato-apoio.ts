import type { Page } from '@playwright/test';
import { autenticadorVirtual, contextoNovo, criarConta, expect, nomeUnico } from './helpers';

// F05, contratos: as contas de verdade que f05-contrato (PR 1) e f05-acertos-contrato (PR 2) usam.

const buscar = (page: Page, conta: string | null, metodo: string, caminho: string, corpo?: unknown) =>
  page.evaluate(
    async ({ conta, metodo, caminho, corpo }) => {
      const r = await fetch(caminho, {
        method: metodo,
        headers: { ...(conta ? { 'X-Conta': conta } : {}), ...(corpo ? { 'content-type': 'application/json' } : {}) },
        body: corpo,
      });
      const t = await r.text();
      return { status: r.status, corpo: t ? (JSON.parse(t) as unknown) : null };
    },
    { conta, metodo, caminho, corpo: corpo === undefined ? null : JSON.stringify(corpo) },
  );

export const NOMES = ['Ana', 'Beto', 'Caio'] as const;
export type Quem = (typeof NOMES)[number];
/** Três contas; a Ana cria a viagem, e o Beto entra. O Caio fica de fora. */
export async function contas(browser: Parameters<typeof contextoNovo>[0]) {
  const paginas = {} as Record<Quem, Page>;
  const ids = {} as Record<Quem, string>;
  const nomes = {} as Record<Quem, string>;
  for (const quem of NOMES) {
    const { page } = await contextoNovo(browser);
    await page.setViewportSize({ width: 393, height: 852 });
    await autenticadorVirtual(page);
    await page.goto('/');
    nomes[quem] = nomeUnico(quem);
    await criarConta(page, nomes[quem]);
    ids[quem] = ((await buscar(page, null, 'GET', '/api/me')).corpo as { id: string }).id;
    paginas[quem] = page;
  }
  const pedir = (quem: Quem, metodo: string, caminho: string, corpo?: unknown) =>
    buscar(paginas[quem], ids[quem], metodo, caminho, corpo);
  const hoje = new Date().toISOString().slice(0, 10);
  const criada = await pedir('Ana', 'POST', '/api/viagens', { nome: 'Praia', dataInicio: hoje, dataFim: hoje });
  const viagem = (criada.corpo as { id: string }).id;
  const convite = await pedir('Ana', 'POST', `/api/viagens/${viagem}/convites`);
  const token = new URL((convite.corpo as { link: string }).link).searchParams.get('convite');
  expect((await pedir('Beto', 'POST', '/api/convites/aceitar', { token })).status).toBe(200);
  return { paginas, ids, nomes, pedir, viagem };
}
