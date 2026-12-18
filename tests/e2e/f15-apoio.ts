import type { Page } from '@playwright/test';
import { expect } from './helpers';
import { abrirConta } from './f16-navegar';

/** Caracteres mais largos do alfabeto do código. */
export const CODIGO_LARGO = 'WWWW-MMMM-WWWW-MMMM';
export const NOME_LARGO = 'W'.repeat(40);

export interface Simulada {
  conectado: boolean;
  nome: string;
  temCodigo: boolean;
  recuperadaEm: number | null;
  /** Resposta no lugar da normal, por caminho; null = sem rede. */
  respostas: Record<string, { status: number; json: unknown } | null>;
  /** Corpos recebidos, por caminho. */
  recebidos: Record<string, unknown[]>;
}

/** API simulada das telas da F15. O WebKit do Playwright não simula passkey; o prompt é trocado por `passkey`. */
export async function simular(
  page: Page,
  inicial: Partial<Simulada> = {},
  passkey: 'InvalidStateError' | 'NotAllowedError' | 'aceito' = 'NotAllowedError',
): Promise<Simulada> {
  const s: Simulada = {
    conectado: false,
    nome: NOME_LARGO,
    temCodigo: false,
    recuperadaEm: null,
    respostas: {},
    recebidos: {},
    ...inicial,
  };
  await page.addInitScript((erro) => {
    const w = window as unknown as { PublicKeyCredential?: unknown };
    w.PublicKeyCredential ??= class {};
    const bytes = () => new Uint8Array([1, 2, 3, 4]).buffer;
    // Credencial com os campos que o navegador devolve; quem responde à verificação é a API simulada.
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
    const responder = () =>
      erro === 'aceito' ? Promise.resolve(credencial) : Promise.reject(new DOMException('simulado pelos testes', erro));
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: { create: responder, get: responder },
    });
  }, passkey);
  await page.route('**/api/**', (r) => {
    const { pathname } = new URL(r.request().url());
    (s.recebidos[pathname] ??= []).push(r.request().postDataJSON());
    const fixa = s.respostas[pathname];
    if (fixa === null) return r.abort('internetdisconnected');
    if (fixa) return r.fulfill(fixa);
    switch (pathname) {
      case '/api/me':
        return s.conectado
          ? r.fulfill({ status: 200, json: { id: 'id-de-teste', nome: s.nome } })
          : r.fulfill({ status: 401, json: { erro: 'sem_sessao' } });
      case '/api/viagens':
        return r.fulfill({ status: 200, json: [] });
      case '/api/recuperacao':
        return r.fulfill({
          status: 200,
          json: { temCodigo: s.temCodigo, criadoEm: s.temCodigo ? Date.now() : null, recuperadaEm: s.recuperadaEm },
        });
      case '/api/recuperacao/codigo':
        s.temCodigo = true;
        return r.fulfill({ status: 201, json: { codigo: CODIGO_LARGO } });
      case '/api/recuperacao/consultar':
        return r.fulfill({ status: 200, json: { nome: s.nome } });
      case '/api/auth/passkey/generate-register-options':
        return r.fulfill({
          status: 200,
          json: {
            challenge: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
            rp: { name: 'Bispim', id: 'localhost' },
            user: { id: 'AAAA', name: 'Ana', displayName: 'Ana' },
            pubKeyCredParams: [{ alg: -7, type: 'public-key' }],
            excludeCredentials: [],
          },
        });
      case '/api/auth/passkey/generate-authenticate-options':
        return r.fulfill({
          status: 200,
          json: { challenge: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', rpId: 'localhost', allowCredentials: [] },
        });
      case '/api/auth/sign-out':
        s.conectado = false;
        return r.fulfill({ status: 200, json: { success: true } });
      default:
        return r.abort();
    }
  });
  return s;
}

export async function irParaCodigo(page: Page, origem = '') {
  await page.goto(`${origem}/`);
  await page.getByTestId('perdi-acesso').click();
  await expect(page.getByTestId('campo-codigo')).toBeVisible();
}

export async function irParaRecuperar(page: Page, codigo = CODIGO_LARGO) {
  await page.getByTestId('campo-codigo').fill(codigo);
  await page.getByTestId('continuar-codigo').click();
  await expect(page.getByTestId('recuperar-nome')).toBeVisible();
}

export const OPCOES_DE_CADASTRO = '/api/auth/passkey/generate-register-options';
export const VERIFICAR_CADASTRO = '/api/auth/passkey/verify-registration';
export const CODIGO_INVALIDO = { status: 403, json: { code: 'CODIGO_INVALIDO', message: 'CODIGO_INVALIDO' } };

/** B6: o passkey é criado, e a resposta da verificação não chega. */
export async function respostaPerdida(page: Page, s: Simulada) {
  s.respostas[VERIFICAR_CADASTRO] = null;
  await page.getByTestId('recuperar').click();
  await expect(page.getByTestId('erro')).toHaveText('Sem conexão');
  expect(s.recebidos[VERIFICAR_CADASTRO]).toHaveLength(1);
}

/** Data fixa, com o texto mais longo que a tela mostra (mês e dia compridos). */
const RECUPERADA_EM = Date.UTC(2026, 8, 23, 15, 45);
const compartilhar = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { __compartilhado?: unknown };
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: (d: unknown) => {
        w.__compartilhado = d;
        return Promise.resolve();
      },
    });
  });

/** Estados novos da tela, com os controles e os demais elementos de cada um. */
export const ESTADOS_F15: {
  nome: string;
  controles: string[];
  textos: string[];
  abrir(page: Page, origem?: string): Promise<void>;
}[] = [
  {
    nome: 'sem sessão, com perdi-acesso',
    controles: ['entrar', 'perdi-acesso'],
    textos: ['status'],
    async abrir(page, origem = '') {
      await simular(page);
      await page.goto(`${origem}/`);
      await expect(page.getByTestId('perdi-acesso')).toBeVisible();
    },
  },
  {
    nome: 'campo do código, com erro',
    controles: ['campo-codigo', 'continuar-codigo', 'voltar'],
    textos: ['status', 'erro'],
    async abrir(page, origem) {
      const s = await simular(page);
      s.respostas['/api/recuperacao/consultar'] = { status: 404, json: { erro: 'codigo_invalido' } };
      await irParaCodigo(page, origem);
      await page.getByTestId('campo-codigo').fill(CODIGO_LARGO);
      await page.getByTestId('continuar-codigo').click();
      await expect(page.getByTestId('erro')).toBeVisible();
    },
  },
  {
    nome: 'recuperar, com o passkey antigo no aparelho e nome de 40 letras W',
    controles: ['recuperar', 'entrar', 'voltar'],
    textos: ['recuperar-nome', 'erro'],
    async abrir(page, origem) {
      await simular(page, {}, 'InvalidStateError');
      await irParaCodigo(page, origem);
      await irParaRecuperar(page);
      await page.getByTestId('recuperar').click();
      await expect(page.getByTestId('erro')).toBeVisible();
    },
  },
  {
    nome: 'de volta ao campo do código depois de uma resposta perdida, com entrar',
    controles: ['campo-codigo', 'continuar-codigo', 'entrar', 'voltar'],
    textos: ['status', 'erro'],
    async abrir(page, origem) {
      const s = await simular(page, {}, 'aceito');
      await irParaCodigo(page, origem);
      await irParaRecuperar(page);
      await respostaPerdida(page, s);
      s.respostas[OPCOES_DE_CADASTRO] = CODIGO_INVALIDO;
      await page.getByTestId('recuperar').click();
      await expect(page.getByTestId('campo-codigo')).toBeVisible();
      await expect(page.getByTestId('erro')).toBeVisible();
    },
  },
  {
    nome: 'conectado sem código, recém-recuperado, com nome de 40 letras W',
    controles: ['fechar-aviso', 'abrir-conta'],
    textos: ['status', 'recuperada-em', 'avisar-codigo'],
    async abrir(page, origem = '') {
      await simular(page, { conectado: true, recuperadaEm: RECUPERADA_EM });
      await page.goto(`${origem}/`);
      await expect(page.getByTestId('avisar-codigo')).toBeVisible();
      await expect(page.getByTestId('recuperada-em')).toBeVisible();
    },
  },
  {
    nome: 'código na tela, com compartilhar e nome de 40 letras W',
    // F16 (esclarecimento 6): com o código na tela, a folha mostra só o código.
    controles: ['copiar-codigo', 'compartilhar-codigo', 'codigo-guardado', 'fechar-folha'],
    textos: ['status', 'codigo'],
    async abrir(page, origem = '') {
      await compartilhar(page);
      await simular(page, { conectado: true, recuperadaEm: RECUPERADA_EM });
      await page.goto(`${origem}/`);
      await abrirConta(page);
      await page.getByTestId('gerar-codigo').click();
      await expect(page.getByTestId('codigo')).toBeVisible();
    },
  },
];
