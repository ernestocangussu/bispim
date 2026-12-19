import type { Page } from '@playwright/test';
import { type Ambiente, comConta, gravarPedidos, PERCURSOS } from './f14-conta-esperada-apoio';
import { caminhoDo, Convites } from './f14-convite-simulado';
import { Mundo, type Pessoa } from './f14-tela-apoio';
import { expect, test } from './helpers';
import { abrirConta } from './f16-navegar';

// F14, C28 (P64), na tela, nos perfis WebKit (iphone-pro, iphone-pro-max, desktop), com a API simulada.
// O Mundo de f14-tela-apoio.ts já confere X-Conta por padrão (P68); a rota a mais na frente repete a regra da spec
// ("Conta esperada": com sessão, X-Conta ausente ou diferente → 409 conta_mudou, sem tocar no estado) de forma
// independente, para este teste não depender do Mundo.
// Duas abas no mesmo contexto: a aba B sai e entra como Bia pela tela (passkey simulado). O servidor de verdade:
// f14-conta-esperada.passkey.spec.ts.

test.use({ serviceWorkers: 'block' });

/** Passkey simulado (o WebKit do Playwright não simula): cria e usa sempre com sucesso. */
const passkeySimulado = () => {
  const w = window as unknown as { PublicKeyCredential?: unknown };
  w.PublicKeyCredential ??= class {};
  const bytes = () => new Uint8Array([1, 2, 3, 4]).buffer;
  const credencial = {
    id: 'AQIDBA',
    rawId: bytes(),
    type: 'public-key',
    authenticatorAttachment: 'platform',
    getClientExtensionResults: () => ({}),
    response: {
      clientDataJSON: bytes(),
      attestationObject: bytes(),
      authenticatorData: bytes(),
      signature: bytes(),
      userHandle: bytes(),
      getTransports: () => ['internal'],
    },
  };
  Object.defineProperty(navigator, 'credentials', {
    configurable: true,
    value: { create: () => Promise.resolve(credencial), get: () => Promise.resolve(credencial) },
  });
};

async function montar(page: Page): Promise<{ a: Ambiente; m: Mundo }> {
  const ctx = page.context();
  const m = new Mundo();
  const ana = m.pessoa('Ana Lima');
  const bia = m.pessoa('Bia Souza');
  const rosa = m.pessoa('Rosa Dias');
  const praia = m.viagem({ id: 'praia', nome: 'Praia da Ana', criador: ana });
  const serra = m.viagem({ id: 'serra', nome: 'Serra da Bia', criador: bia });
  const juntas = m.viagem({ id: 'juntas', nome: 'Viagem Juntas', criador: bia, outros: [ana] });
  const festa = m.viagem({ id: 'festa', nome: 'Festa da Rosa', criador: rosa });
  m.entrarComo(ana);
  const cs = new Convites(m);
  cs.quemEntra = bia;
  const convite = cs.novo(festa, rosa);
  const daBia = cs.novo(serra, bia);

  await ctx.addInitScript(passkeySimulado);
  await ctx.route('**/api/**', (r) => m.tratar(r));
  for (const padrao of ['**/api/convites/**', '**/api/auth/**', '**/api/recuperacao'])
    await ctx.route(padrao, (r) => cs.tratar(r));
  // A regra P64, registrada por último: o Playwright tenta primeiro a última rota.
  await ctx.route('**/api/**', async (rota) => {
    const req = rota.request();
    if (!comConta({ metodo: req.method(), caminho: new URL(req.url()).pathname }) || !m.eu) return rota.fallback();
    const conta = await req.headerValue('x-conta');
    // A sessão pode ter acabado durante a leitura: aí quem responde é o Mundo, com 401.
    const eu = m.eu as Pessoa | null;
    if (eu && conta !== eu.id) return rota.fulfill({ status: 409, json: { erro: 'conta_mudou' } });
    return rota.fallback();
  });

  const a: Ambiente = {
    abaA: page,
    ana,
    bia,
    praia,
    serra,
    juntas,
    festa: { id: festa.id, nome: festa.nome, dono: rosa.nome, caminho: caminhoDo(convite) },
    conviteDaBia: { caminho: caminhoDo(daBia) },
    async trocar() {
      const abaB = await ctx.newPage();
      await abaB.goto('/');
      await expect(abaB.getByTestId('status')).toHaveText(`Conectado como ${ana.nome}`);
      await abrirConta(abaB);
      await abaB.getByTestId('sair').click();
      await expect(abaB.getByTestId('status')).toHaveText('Sem sessão');
      await abaB.getByTestId('entrar').click();
      await expect(abaB.getByTestId('status')).toHaveText(`Conectado como ${bia.nome}`);
    },
    estado: async () =>
      JSON.parse(
        JSON.stringify({
          viagens: m.viagens.map((v) => ({ ...v })),
          convite: { estado: convite.estado, usadoPor: convite.usadoPor ?? null },
          daBia: { estado: daBia.estado, usadoPor: daBia.usadoPor ?? null },
          nomes: [ana.nome, bia.nome],
        }),
      ) as unknown,
    pedidos: gravarPedidos(ctx, page),
  };
  return { a, m };
}

test.describe('C28: conta trocada em outra aba (API simulada com a regra P64)', () => {
  for (const [rotulo, percorrer] of PERCURSOS)
    test(`C28: ${rotulo}`, async ({ page }) => {
      const { a } = await montar(page);
      await percorrer(a);
    });
});
