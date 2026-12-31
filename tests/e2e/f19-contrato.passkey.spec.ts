import { randomUUID } from 'node:crypto';
import { contas, type Quem } from './f05-contrato-apoio';
import { ALCANCES, MundoF19, type Alcance } from './f19-apoio';
import { respostaDe } from './f14-correcoes-apoio';
import { esperarLeitura } from './f16-navegar';
import { expect, TEM_BANCO, test } from './helpers';

// F19, PR 1: a tela contra o servidor de verdade (wrangler dev), e o simulado dos testes de tela (f19-apoio.ts) contra o mesmo
// servidor. Chromium com passkey virtual.

test.skip(!TEM_BANCO, 'precisa do servidor local');
test.describe.configure({ timeout: 120_000 });

test('C2 a C6, C9 e C10: na tela, com o servidor de verdade e duas pessoas', async ({ browser }) => {
  const { paginas, nomes, viagem } = await contas(browser);
  const [ana, beto] = [paginas.Ana, paginas.Beto];
  const marcar = (p: typeof ana, texto: string) => p.getByRole('checkbox', { name: new RegExp(texto) });
  const adicionar = async (p: typeof ana, a: Alcance, texto: string) => {
    await p.getByTestId(`adicionar-${a}`).click();
    await p.getByTestId(`texto-novo-${a}`).fill(texto);
    await p.getByTestId(`salvar-novo-${a}`).click();
    await expect(marcar(p, texto)).toBeVisible();
    await p.getByTestId(`fechar-novo-${a}`).click();
  };
  /**
   * Toca e só volta com as marcas destes itens gravadas (200): a tela mostra a marca antes da resposta, e `esperarLeitura`
   * não conta escritas. A espera é registrada antes do toque, para a resposta não passar antes dela.
   */
  const gravando = async (p: typeof ana, textos: string[], tocar: () => Promise<void>) => {
    const caminhos: string[] = [];
    for (const t of textos) {
      const id = (await marcar(p, t).getAttribute('data-testid'))!.replace('marcar-', '');
      caminhos.push(`/checklist/${id}/marca`);
    }
    const [respostas] = await Promise.all([
      Promise.all(caminhos.map((c) => p.waitForResponse(respostaDe('PUT', new RegExp(`${c}$`))))),
      tocar(),
    ]);
    expect(respostas.map((r) => r.status())).toEqual(textos.map(() => 200));
  };
  await ana.goto(`/viagens/${viagem}/checklist`);
  await adicionar(ana, 'cada', 'Passaporte inventado');
  await adicionar(ana, 'grupo', 'Seguro inventado');
  await adicionar(ana, 'eu', 'Remédio inventado');
  const tres = ['Passaporte', 'Seguro', 'Remédio'];
  await gravando(ana, tres, async () => {
    for (const t of tres) await marcar(ana, t).click();
  });
  await esperarLeitura(ana);

  await beto.goto(`/viagens/${viagem}/checklist`);
  await expect(marcar(beto, 'Passaporte')).not.toBeChecked();
  await expect(marcar(beto, 'Seguro')).toBeChecked();
  await expect(marcar(beto, 'Seguro')).toHaveAccessibleName(new RegExp(nomes.Ana));
  await esperarLeitura(beto);
  await expect(beto.locator('body')).not.toContainText('Remédio');
  await expect(beto.locator('[data-testid^="opcoes-item-"]')).toHaveCount(0);
  await gravando(beto, ['Passaporte', 'Seguro'], async () => {
    await marcar(beto, 'Passaporte').click();
    await marcar(beto, 'Seguro').click();
    await beto.getByTestId('confirmar').click();
  });
  await expect(marcar(beto, 'Seguro')).not.toBeChecked();

  await ana.reload();
  await expect(marcar(ana, 'Remédio')).toBeChecked();
  await expect(marcar(ana, 'Seguro')).not.toBeChecked();
  await ana.getByRole('button', { name: /Opções de Passaporte/ }).click();
  await ana.getByTestId('texto-item').fill('Passaporte válido');
  await ana.getByTestId('salvar-item').click();
  await expect(marcar(ana, 'Passaporte válido')).toBeChecked();
  await ana.getByRole('button', { name: /Opções de Passaporte/ }).click();
  await ana.getByTestId('excluir-item').click();
  await expect(ana.getByRole('alertdialog')).toContainText('2 pessoas');
  const [excluido] = await Promise.all([
    ana.waitForResponse(respostaDe('DELETE', /\/checklist\/[^/]+$/)),
    ana.getByTestId('confirmar').click(),
  ]);
  expect(excluido.status()).toBe(204);
  await expect(marcar(ana, 'Passaporte')).toHaveCount(0);
  await beto.reload();
  await expect(marcar(beto, 'Seguro')).toBeVisible();
  await expect(marcar(beto, 'Passaporte')).toHaveCount(0);
});

test('Interface: o servidor simulado dos testes de tela responde como o de verdade', async ({ browser }) => {
  const real = await contas(browser);
  const m = new MundoF19();
  const sim = {
    Ana: m.pessoa('Ana', 'sim-Ana'),
    Beto: m.pessoa('Beto', 'sim-Beto'),
    Caio: m.pessoa('Caio', 'sim-Caio'),
  };
  m.viagem({ id: 'sim-v', criador: sim.Ana, outros: [sim.Beto] });
  /** Troca ids e nomes dos dois mundos pelos mesmos apelidos. */
  const igualar = (x: unknown) => {
    let t = JSON.stringify(x ?? null);
    for (const q of ['Ana', 'Beto', 'Caio'] as const)
      t = t.replaceAll(real.ids[q], `<${q}>`).replaceAll(`sim-${q}`, `<${q}>`).replaceAll(real.nomes[q], q);
    return JSON.parse(t) as unknown;
  };
  const conferir = async (quem: Quem, metodo: string, resto: string, corpo?: (de: (q: Quem) => string) => unknown) => {
    const r = await real.pedir(
      quem,
      metodo,
      `/api/viagens/${real.viagem}/checklist${resto}`,
      corpo?.((q) => real.ids[q]),
    );
    m.entrarComo(sim[quem]);
    const s = m.responder(metodo, `/api/viagens/sim-v/checklist${resto}`, corpo?.((q) => sim[q].id) ?? null)!;
    expect({ status: s.status, corpo: igualar(s.json) }, `${quem}: ${metodo} ${resto}`).toEqual({
      status: r.status,
      corpo: igualar(r.corpo),
    });
  };
  const ids = Object.fromEntries(ALCANCES.map((a) => [a, randomUUID()])) as Record<Alcance, string>;
  for (const a of ALCANCES)
    for (let i = 0; i < 2; i++)
      await conferir('Ana', 'POST', '', () => ({ id: ids[a], texto: `Item ${a}`, alcance: a }));
  await conferir('Beto', 'POST', '', () => ({ id: ids.eu, texto: 'Item eu', alcance: 'eu' }));
  for (const a of ALCANCES) {
    const marca = `/${ids[a]}/marca`;
    for (const q of ['Ana', 'Beto', 'Caio'] as const) {
      await conferir(q, 'PUT', marca, () => ({ marcada: true }));
      await conferir(q, 'GET', '');
    }
    await conferir('Beto', 'PUT', marca, (de) => ({ marcada: false, de: de('Beto') }));
    await conferir('Beto', 'PUT', marca, (de) => ({ marcada: false, de: de('Ana') }));
    await conferir('Ana', 'GET', '');
  }
  for (const a of ALCANCES)
    for (const q of ['Beto', 'Caio', 'Ana'] as const) {
      const item = `/${ids[a]}`;
      await conferir(q, 'PATCH', item, () => ({ texto: 'Texto novo', antes: 'Não é este' }));
      await conferir(q, 'PATCH', item, () => ({ texto: 'Texto novo', antes: `Item ${a}` }));
      await conferir(q, 'DELETE', item);
      await conferir(q, 'GET', '');
    }
});
