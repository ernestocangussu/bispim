import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// I14, PR 1: o limite de tempo das leituras, sem tela e com relógio simulado (L1, L2, L5 e a parte do pedido de L12 a L14).
// O `fetch` é falso, mas a resposta e o corpo são de verdade; cancelado, falha com `AbortError`, como no WebKit.

// Caminho numa variável: o tsconfig destes testes não aceita o código da tela, e o TypeScript não o segue assim.
type Funcao = (...args: unknown[]) => Promise<unknown>;
const importar = async (nome: string) => {
  const caminho = `../../src/client/${nome}`;
  return (await import(/* @vite-ignore */ caminho)) as Record<string, Funcao> & Record<string, unknown>;
};
// O módulo do código de recuperação lê o endereço da página ao carregar.
vi.stubGlobal('window', {
  addEventListener: () => {},
  location: { hash: '', href: 'http://localhost/', pathname: '/' },
});
vi.stubGlobal('location', {
  hash: '',
  href: 'http://localhost/',
  pathname: '/',
  search: '',
  origin: 'http://localhost',
});
const api = await importar('api');
const conta = await importar('conta');
const recuperacao = await importar('recuperacao');
vi.unstubAllGlobals();

const TOKEN = 'A'.repeat(43);
const CODIGO = 'WWWW-MMMM-WWWW-MMMM';
const S = 1000;

/** O que o servidor faz: quando manda o cabeçalho e cada pedaço do corpo (ms desde o pedido); sem `fim`, o corpo trava. */
interface Plano {
  cabecalho?: number;
  pedacos?: [ms: number, bytes: string][];
  fim?: number;
  tipo?: string;
}
let pedidos: { chave: string; sinal: AbortSignal | undefined }[] = [];

function servidor(plano: Plano | 'sem rede'): void {
  vi.stubGlobal('fetch', (alvo: string, opcoes: RequestInit = {}) => {
    const sinal = opcoes.signal ?? undefined;
    pedidos.push({ chave: `${opcoes.method ?? 'GET'} ${alvo}`, sinal });
    if (plano === 'sem rede') return Promise.reject(new TypeError('Load failed'));
    const cancelado = () => new DOMException('Fetch is aborted', 'AbortError');
    return new Promise<Response>((responder, rejeitar) => {
      if (sinal?.aborted) return rejeitar(cancelado());
      sinal?.addEventListener('abort', () => rejeitar(cancelado()));
      if (plano.cabecalho === undefined) return;
      const corpo = new ReadableStream<Uint8Array>({
        start(c) {
          let acabou = false;
          sinal?.addEventListener('abort', () => {
            if (!acabou) c.error(cancelado());
            acabou = true;
          });
          for (const [ms, bytes] of plano.pedacos ?? [])
            setTimeout(() => !acabou && c.enqueue(new TextEncoder().encode(bytes)), ms);
          if (plano.fim !== undefined)
            setTimeout(() => {
              if (!acabou) c.close();
              acabou = true;
            }, plano.fim);
        },
      });
      const headers = { 'content-type': plano.tipo ?? 'application/json' };
      setTimeout(() => responder(new Response(corpo, { status: 200, headers })), plano.cabecalho);
    });
  });
}
/** Resposta inteira aos `ms`. */
const inteira = (ms: number, corpo = '{}'): Plano => ({ cabecalho: ms, pedacos: [[ms, corpo]], fim: ms });

/** Acompanha a promessa sem esperar por ela. */
function seguir(promessa: Promise<unknown>) {
  const r: { estado: 'pendente' | 'certo' | 'erro'; valor?: unknown } = { estado: 'pendente' };
  promessa.then(
    (valor) => Object.assign(r, { estado: 'certo', valor }),
    (valor) => Object.assign(r, { estado: 'erro', valor }),
  );
  return r;
}
const passar = (ms: number) => vi.advanceTimersByTimeAsync(ms);

function semConexao(r: ReturnType<typeof seguir>, onde: string): void {
  expect(r.estado, onde).toBe('erro');
  expect((r.valor as Error).message, onde).toBe('Sem conexão');
}
const daApi = (r: ReturnType<typeof seguir>, onde: string) =>
  expect(r.valor, onde).toBeInstanceOf(api.ErroSemConexao as unknown as new () => Error);

beforeEach(() => {
  pedidos = [];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// As leituras da tabela "Prazos": [nome, chamada, prazo].
type Leitura = [nome: string, chamar: () => Promise<unknown>, prazo: number];
const DA_API: Leitura[] = [
  ['viagens', () => api.listarViagens!('ana'), 15 * S],
  ['viagem', () => api.abrirViagem!('ana', 'v1'), 15 * S],
  ['convites', () => api.listarConvites!('ana', 'v1'), 15 * S],
  ['pessoas', () => api.listarPessoas!('ana'), 15 * S],
  ['reservas', () => api.listarReservas!('ana', 'v1'), 15 * S],
  ['lugares', () => api.listarLugares!('ana', 'v1'), 15 * S],
  ['ordem', () => api.lerOrdem!('ana', 'v1'), 15 * S],
  ['tempos gravados', () => api.lerTrechos!('ana', 'v1'), 15 * S],
  ['busca de voo', () => api.buscarVoo!('ana', 'XX123', '2027-06-15'), 15 * S],
  ['link longo do Maps', () => api.lerLinkLongo!('ana', 'https://maps.app.goo.gl/AbCdEf123'), 15 * S],
  ['consulta do convite', () => api.consultarConvite!('ana', TOKEN), 15 * S],
  ['tempo de um trecho', () => api.pedirTrecho!('ana', 'v1', 'a', 'b'), 20 * S],
];
const DA_CONTA: Leitura[] = [
  ['sessão', () => conta.buscarUsuario!(), 15 * S],
  ['opções do passkey para entrar', () => conta.entrar!(), 15 * S],
  ['opções do passkey para criar a conta', () => conta.criarConta!('Ana', TOKEN), 15 * S],
  ['opções do passkey para recuperar', () => recuperacao.recuperarConta!(), 15 * S],
  ['situação do código', () => recuperacao.buscarSituacao!(), 15 * S],
  ['consulta do código de recuperação', () => recuperacao.consultarCodigo!(CODIGO), 15 * S],
];
const LEITURAS = [...DA_API, ...DA_CONTA];

it('Interface: os prazos exportados', () => {
  expect([api.ESPERA_DA_LEITURA_MS, api.ESPERA_DO_TRECHO_MS, api.ESPERA_SEM_PROGRESSO_MS]).toEqual([
    15_000, 20_000, 20_000,
  ]);
});

describe('L1: leitura sem resposta', () => {
  it.each(LEITURAS)(
    'L1: %s: "Sem conexão" no prazo, e não antes; o pedido é interrompido',
    async (nome, chamar, prazo) => {
      servidor({});
      const r = seguir(chamar());
      await passar(prazo - 100);
      expect(pedidos, nome).toHaveLength(1);
      expect(r.estado, `${nome}: antes do prazo`).toBe('pendente');
      await passar(200);
      semConexao(r, nome);
      expect(pedidos[0]!.sinal?.aborted, `${nome}: interrompido`).toBe(true);
      if (DA_API.some(([n]) => n === nome)) daApi(r, nome);
      else expect(r.valor).toBeInstanceOf(conta.ErroConta as unknown as new () => Error);
      // Nada tenta de novo por conta própria.
      await passar(60 * S);
      expect(pedidos, nome).toHaveLength(1);
    },
  );

  it.each(DA_API)('L1: %s: com a resposta 1 s antes do prazo, funciona', async (nome, chamar, prazo) => {
    servidor(inteira(prazo - S, '{"deViagem":true,"viagem":"Praia","convidadoPor":"Bia","jaParticipa":false}'));
    const r = seguir(chamar());
    await passar(prazo - S + 100);
    expect(r.estado, `${nome}: ${String(r.valor)}`).toBe('certo');
    await passar(10 * S);
    expect(pedidos[0]!.sinal?.aborted ?? false, `${nome}: o prazo não corta o que já chegou`).toBe(false);
  });

  it('L1: sessão: com a resposta aos 14 s, funciona', async () => {
    servidor(inteira(14 * S, '{"id":"ana","nome":"Ana"}'));
    const r = seguir(conta.buscarUsuario!());
    await passar(14.1 * S);
    expect(r).toMatchObject({ estado: 'certo', valor: { id: 'ana', nome: 'Ana' } });
  });

  it.each([
    ['consulta do código de recuperação', () => recuperacao.consultarCodigo!(CODIGO), '{"nome":"Ana"}'],
    ['situação do código', () => recuperacao.buscarSituacao!(), '{"temCodigo":true,"criadoEm":1,"recuperadaEm":null}'],
  ] as [string, () => Promise<unknown>, string][])(
    'L1: %s: com a resposta aos 14 s, funciona',
    async (_, chamar, corpo) => {
      servidor(inteira(14 * S, corpo));
      const r = seguir(chamar());
      await passar(14.1 * S);
      expect(r.estado, String(r.valor)).toBe('certo');
    },
  );

  it.each([
    ['gastos', () => api.listarGastos!('ana', 'v1')],
    ['versões do gasto', () => api.lerVersoes!('ana', 'v1', 'g1')],
    ['contas de quem sai', () => api.lerContasDoMembro!('ana', 'v1', 'bia')],
    ['cotação', () => api.lerCotacao!('ana', 'v1', '2027-06-15')],
  ])('L1: %s: continua com os 10 s que já tinha', async (nome, chamar) => {
    servidor({});
    const r = seguir(chamar());
    await passar(9.9 * S);
    expect(r.estado).toBe('pendente');
    await passar(200);
    semConexao(r, nome);
  });

  it('L11: a consulta do convite usada no cadastro desiste aos 15 s, sem erro que o interrompa', async () => {
    servidor({});
    const r = seguir(api.conviteEhDeViagem!(TOKEN));
    await passar(14.9 * S);
    expect(r.estado).toBe('pendente');
    await passar(200);
    expect(r).toEqual({ estado: 'certo', valor: null });
  });

  it('L1: sem rede: falha na hora, sem esperar o prazo', async () => {
    servidor('sem rede');
    const rs = LEITURAS.map(([nome, chamar]) => [nome, seguir(chamar())] as const);
    await passar(1);
    for (const [nome, r] of rs) semConexao(r, nome);
  });
});

describe('L2: a resposta começa e trava no meio do corpo', () => {
  it.each(LEITURAS)('L2: %s: "Sem conexão" no prazo, e não o erro genérico', async (nome, chamar, prazo) => {
    servidor({
      cabecalho: S,
      pedacos: [
        [S, '{"id":"a'],
        [prazo - 2 * S, 'na"'],
      ],
    });
    const r = seguir(chamar());
    await passar(prazo - 100);
    expect(r.estado, `${nome}: antes do prazo`).toBe('pendente');
    await passar(200);
    semConexao(r, nome);
    if (DA_API.some(([n]) => n === nome)) daApi(r, nome);
  });

  it('L2: nos gastos, que já tinham prazo de 10 s, também', async () => {
    servidor({ cabecalho: S, pedacos: [[S, '{"moeda":']] });
    const r = seguir(api.listarGastos!('ana', 'v1'));
    await passar(9.9 * S);
    expect(r.estado).toBe('pendente');
    await passar(200);
    semConexao(r, 'gastos');
    daApi(r, 'gastos');
  });

  it('Interface: corpo completo que não é JSON continua com o erro genérico', async () => {
    servidor(inteira(S, '<html>portal do hotel</html>'));
    const r = seguir(api.listarViagens!('ana'));
    await passar(2 * S);
    expect(r.estado).toBe('erro');
    expect(r.valor).not.toBeInstanceOf(api.ErroSemConexao as unknown as new () => Error);
    expect((r.valor as Error).message).not.toBe('Sem conexão');
  });
});

describe('L5: nenhuma gravação ganha prazo novo', () => {
  const GRAVACOES: [nome: string, chamar: () => Promise<unknown>][] = [
    ['criar viagem', () => api.criarViagem!('ana', { nome: 'Praia' })],
    ['editar viagem', () => api.editarViagem!('ana', 'v1', { nome: 'Praia' })],
    ['excluir viagem', () => api.excluirViagem!('ana', 'v1')],
    ['criar convite', () => api.criarConvite!('ana', 'v1')],
    ['cancelar convite', () => api.cancelarConvite!('ana', 'v1', 'c1')],
    ['cancelar todos os convites', () => api.cancelarTodosConvites!('ana', 'v1')],
    ['aceitar convite', () => api.aceitarConvite!('ana', TOKEN)],
    ['remover membro', () => api.removerMembro!('ana', 'v1', 'bia')],
    ['transferir', () => api.transferirViagem!('ana', 'v1', 'bia')],
    ['trocar o meu nome', () => api.trocarMeuNome!('ana', 'Ana B')],
    ['trocar o nome da pessoa', () => api.trocarNomeDaPessoa!('ana', 'bia', 'Bia B')],
    ['criar reserva', () => api.criarReserva!('ana', 'v1', {})],
    ['editar reserva', () => api.editarReserva!('ana', 'v1', 'r1', {}, 1)],
    ['excluir reserva', () => api.excluirReserva!('ana', 'v1', 'r1')],
    ['apagar anexo', () => api.apagarAnexo!('ana', 'v1', 'r1', 'x1')],
    ['criar lugar', () => api.criarLugar!('ana', 'v1', {})],
    ['editar lugar', () => api.editarLugar!('ana', 'v1', 'l1', {})],
    ['gravar nota', () => api.gravarNota!('ana', 'v1', 'l1', 'nota', 1)],
    ['excluir lugar', () => api.excluirLugar!('ana', 'v1', 'l1', 1)],
    ['gravar ordem', () => api.gravarOrdem!('ana', 'v1', '2027-06-15', ['a'], 1)],
    ['tirar capa', () => api.tirarCapa!('ana', 'v1', 1)],
    ['gerar código', () => recuperacao.gerarCodigo!('ana')],
  ];

  it.each(GRAVACOES)('L5: %s: a resposta que leva 2 min ainda vale', async (nome, chamar) => {
    servidor(inteira(120 * S));
    const r = seguir(chamar());
    await passar(119 * S);
    expect(pedidos, nome).toHaveLength(1);
    expect(pedidos[0]!.chave, `${nome}: é gravação`).toMatch(/^(POST|PUT|PATCH|DELETE) /);
    expect(r.estado, `${nome}: ${String(r.valor)}`).toBe('pendente');
    expect(pedidos[0]!.sinal?.aborted ?? false, nome).toBe(false);
    await passar(2 * S);
    expect(r.estado, `${nome}: ${String(r.valor)}`).toBe('certo');
  });

  // F20, PR 3a: Sair passou a ter limite de 20 s; vencido, vale como resposta perdida.
  it('L5: sair: a resposta aos 19 s vale; sem ela, aos 20 s o pedido é interrompido, sem dar para saber se a saída valeu', async () => {
    vi.stubGlobal('navigator', { onLine: true });
    servidor(inteira(19 * S));
    const certo = seguir(conta.sair!());
    await passar(19 * S + 100);
    expect(pedidos.map((p) => p.chave)).toEqual(['POST /api/auth/sign-out']);
    expect(certo.estado, String(certo.valor)).toBe('certo');

    servidor({});
    const r = seguir(conta.sair!());
    await passar(20 * S - 100);
    expect(r.estado, 'antes do limite').toBe('pendente');
    expect(pedidos[1]!.sinal?.aborted ?? false).toBe(false);
    await passar(200);
    semConexao(r, 'sair');
    expect(r.valor).toBeInstanceOf(conta.ErroSemResposta as unknown as new () => Error);
    expect(pedidos[1]!.sinal?.aborted, 'o pedido é interrompido').toBe(true);
    expect(pedidos, 'não insiste').toHaveLength(2);
  });

  it.each([
    ['criar gasto', () => api.criarGasto!('ana', 'v1', {}), 10 * S],
    ['editar gasto', () => api.editarGasto!('ana', 'v1', 'g1', {}), 10 * S],
    ['excluir gasto', () => api.excluirGasto!('ana', 'v1', 'g1', 1), 10 * S],
    ['restaurar gasto', () => api.restaurarGasto!('ana', 'v1', 'g1', 1), 10 * S],
    ['marcar acerto', () => api.criarAcerto!('ana', 'v1', {}), 10 * S],
    ['desfazer acerto', () => api.desfazerAcerto!('ana', 'v1', 'a1'), 10 * S],
    ['gravar capa', () => api.gravarCapa!('ana', 'v1', 1, new Blob(['x']), new Blob(['y'])), 30 * S],
  ] as Leitura[])('L5: %s: continua com o prazo que já tinha', async (nome, chamar, prazo) => {
    servidor({});
    const r = seguir(chamar());
    await passar(prazo - 100);
    expect(pedidos, nome).toHaveLength(1);
    expect(r.estado, nome).toBe('pendente');
    await passar(200);
    expect(r.estado, nome).toBe('erro');
  });
});

it('L5: enviar anexo (XMLHttpRequest): sem prazo, e não é cancelado', async () => {
  const xhrs: Falso[] = [];
  class Falso extends EventTarget {
    timeout = 0;
    abortado = false;
    enviado = false;
    upload = new EventTarget();
    constructor() {
      super();
      xhrs.push(this);
    }
    open() {}
    setRequestHeader() {}
    send() {
      this.enviado = true;
    }
    abort() {
      this.abortado = true;
    }
  }
  vi.stubGlobal('XMLHttpRequest', Falso);
  const r = seguir(api.enviarAnexo!('ana', 'v1', 'r1', new File(['x'], 'bilhete.pdf'), () => {}));
  await passar(120 * S);
  expect(r.estado, String(r.valor)).toBe('pendente');
  expect(xhrs).toHaveLength(1);
  expect(xhrs[0]).toMatchObject({ enviado: true, abortado: false, timeout: 0 });
});

describe('Anexo: o pedido', () => {
  const baixar = (sinal?: AbortSignal) => api.baixarAnexo!('ana', 'v1', 'r1', 'x1', sinal);

  it.each([
    ['nenhuma resposta', {}, 20 * S],
    ['só o cabeçalho', { cabecalho: 0 }, 20 * S],
    [
      'trava no meio, depois de 30 s de download',
      {
        cabecalho: S,
        pedacos: [
          [15 * S, '%PDF'],
          [30 * S, '-1.7'],
        ],
      },
      50 * S,
    ],
  ] as [string, Plano, number][])('L12: %s: 20 s sem nenhum byte → "Sem conexão"', async (nome, plano, quando) => {
    servidor(plano);
    const r = seguir(baixar());
    await passar(quando - 100);
    expect(r.estado, `${nome}: antes do prazo`).toBe('pendente');
    await passar(200);
    semConexao(r, nome);
    daApi(r, nome);
    expect(pedidos[0]!.sinal?.aborted, 'o pedido é interrompido').toBe(true);
  });

  it('L13: 5 min no total, com um pedaço a cada 19 s: abre inteiro, com o mesmo tipo', async () => {
    const pedacos = Array.from({ length: 16 }, (_, i): [number, string] => [(i + 1) * 19 * S, `pedaço ${i};`]);
    servidor({ cabecalho: S, pedacos, fim: 16 * 19 * S, tipo: 'application/pdf' });
    const r = seguir(baixar());
    await passar(16 * 19 * S - 100);
    expect(r.estado, String(r.valor)).toBe('pendente');
    await passar(200);
    expect(r.estado, String(r.valor)).toBe('certo');
    const blob = r.valor as Blob;
    expect(blob.type).toBe('application/pdf');
    expect(await blob.text()).toBe(pedacos.map(([, t]) => t).join(''));
  });

  it.each([
    ['antes da resposta', {}],
    ['no meio do corpo', { cabecalho: S, pedacos: [[S, '%PDF']] }],
  ] as [string, Plano][])(
    'L14: cancelar %s: interrompe o pedido na hora e rejeita, sem ser "Sem conexão"',
    async (_, plano) => {
      servidor(plano);
      const c = new AbortController();
      const r = seguir(baixar(c.signal));
      await passar(5 * S);
      expect(r.estado).toBe('pendente');
      c.abort();
      await passar(1);
      expect(r.estado).toBe('erro');
      expect(r.valor, 'o motivo do cancelamento').toBe(c.signal.reason);
      expect(pedidos[0]!.sinal?.aborted).toBe(true);
    },
  );

  it('L14: já cancelado antes de começar: rejeita, sem deixar pedido em curso', async () => {
    servidor({});
    const r = seguir(baixar(AbortSignal.abort()));
    await passar(1);
    expect(r.estado).toBe('erro');
    expect(pedidos.filter((p) => !p.sinal?.aborted)).toEqual([]);
  });
});
