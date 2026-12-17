import { env } from 'cloudflare:test';
import { expect, it, vi } from 'vitest';
import type { Resposta } from './aparelho';
import { conta, type Convite, lerConvite, type Pessoa } from './f14-apoio';

// F14, C3, C7, C9, C10 e C11 em qualquer ordem: sequências sorteadas com semente fixa, pela API, contra um modelo das
// regras da spec. Um passo em cada quatro são duas ações ao mesmo tempo: o resultado precisa ser o de uma das ordens.

vi.setConfig({ testTimeout: 60_000 });

const SEMENTE = 20261217;
const SEQUENCIAS = 12;
const PASSOS = 40;
const PESSOAS = 5; // a pessoa 0 cria a viagem

interface ConviteModelo {
  chave: number;
  autor: number;
  criado: number;
  /** Quem gastou ou reservou. */
  por: number | null;
  /** Alguém entrou na viagem por ele. */
  entrou: boolean;
}
interface Estado {
  criador: number;
  convidam: boolean;
  /** Ausente = nunca participou; null = ativo; número = quando saiu. */
  membros: Map<number, number | null>;
  convites: ConviteModelo[];
}
type Acao =
  | { tipo: 'convidar'; quem: number; chave: number }
  | { tipo: 'cancelar' | 'aceitar'; quem: number; chave: number }
  | { tipo: 'cancelarTodos'; quem: number }
  | { tipo: 'remover' | 'transferir'; quem: number; alvo: number }
  | { tipo: 'opcao'; quem: number; valor: boolean };

const copiar = (e: Estado): Estado => ({
  ...e,
  membros: new Map(e.membros),
  convites: e.convites.map((c) => ({ ...c })),
});
const ativo = (e: Estado, p: number) => e.membros.get(p) === null;
const podeConvidar = (e: Estado, p: number) => ativo(e, p) && (p === e.criador || e.convidam);
/** Apaga os pendentes de quem não pode convidar agora. */
const limpar = (e: Estado) => void (e.convites = e.convites.filter((c) => c.entrou || podeConvidar(e, c.autor)));

/** Instante do passo, posterior a tudo o que já está gravado; depois do passo, `acertarHorarios` põe o valor real. */
const AGORA = Number.MAX_SAFE_INTEGER;

/** As regras da spec. Muda o estado e devolve o status esperado. */
function aplicar(e: Estado, a: Acao, t: number): number {
  const { quem } = a;
  if (a.tipo === 'aceitar') {
    const c = e.convites.find((x) => x.chave === a.chave);
    if (!c) return 404;
    if (c.por === quem && ativo(e, quem)) return 200;
    if (c.entrou || (c.por !== null && c.por !== quem)) return 404;
    if (ativo(e, quem)) return 409;
    const saiu = e.membros.get(quem);
    if (!podeConvidar(e, c.autor) || (saiu !== undefined && c.criado <= saiu!)) return 404;
    c.por = quem;
    c.entrou = true;
    e.membros.set(quem, null);
    return 200;
  }
  if (!ativo(e, quem)) return 404;
  const souCriador = quem === e.criador;
  switch (a.tipo) {
    case 'convidar':
      if (!podeConvidar(e, quem)) return 403;
      if (e.convites.filter((c) => !c.entrou).length >= 10) return 409;
      e.convites.push({ chave: a.chave, autor: quem, criado: t, por: null, entrou: false });
      return 201;
    case 'cancelar': {
      const c = e.convites.find((x) => x.chave === a.chave);
      if (!c || c.entrou || !(souCriador || c.autor === quem)) return 404;
      e.convites = e.convites.filter((x) => x !== c);
      return 204;
    }
    case 'cancelarTodos':
      if (!souCriador) return 403;
      e.convites = e.convites.filter((c) => c.entrou);
      return 204;
    case 'remover':
      if (a.alvo !== quem && !souCriador) return 403;
      if (a.alvo === e.criador) return 409;
      if (ativo(e, a.alvo)) e.membros.set(a.alvo, t);
      limpar(e);
      return 204;
    case 'transferir':
      if (!souCriador) return 403;
      if (!ativo(e, a.alvo)) return 409;
      e.criador = a.alvo;
      limpar(e);
      return 200;
    case 'opcao':
      if (!souCriador) return 403;
      e.convidam = a.valor;
      limpar(e);
      return 200;
  }
}

/** mulberry32: sorteio pequeno e repetível. */
function sorteador(semente: number) {
  let s = semente;
  const prox = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { prox, ate: (n: number) => Math.floor(prox() * n) };
}

it(`C3/C7/C9/C10/C11: ${SEQUENCIAS} sequências de ${PASSOS} passos dão o mesmo que o modelo`, async () => {
  const pessoas: Pessoa[] = [];
  for (let i = 0; i < PESSOAS; i++) pessoas.push(await conta(`P${i}`));
  const vistos = new Map<string, number>();

  for (let s = 0; s < SEQUENCIAS; s++) {
    const { prox, ate } = sorteador(SEMENTE + s);
    const viagem = await pessoas[0]!.criarViagem(`S${s}`);
    let e: Estado = { criador: 0, convidam: true, membros: new Map([[0, null]]), convites: [] };
    const reais = new Map<number, Convite>();
    const historia: string[] = [];
    let chaves = 0;

    const sortear = (): Acao => {
      // Na maioria dos passos, gente que pode agir; no resto, qualquer uma.
      const todos = [...pessoas.keys()];
      const entre = (filtro: (p: number) => boolean, chance: number) => {
        const lista = prox() < chance ? todos.filter(filtro) : todos;
        return (lista.length ? lista : todos)[ate((lista.length ? lista : todos).length)]!;
      };
      const quem = prox() < 0.4 ? e.criador : entre((p) => ativo(e, p), 0.6);
      const alvo = entre((p) => ativo(e, p) && p !== e.criador, 0.7);
      const convidado = entre((p) => !ativo(e, p), 0.8);
      // Os convites antigos continuam sendo tentados: são eles que não podem voltar a valer.
      const chave = chaves ? (prox() < 0.5 ? Math.max(0, chaves - 1 - ate(3)) : ate(chaves)) : 0;
      const d = prox();
      if (!chaves || d < 0.22) return { tipo: 'convidar', quem, chave: chaves++ };
      if (d < 0.56) {
        // Quem reservou um convite conclui por ele. Entrar por outro tem teste próprio em f14-cadastro.
        const reservado = e.convites.find((c) => c.por === convidado && !c.entrou);
        return { tipo: 'aceitar', quem: convidado, chave: reservado?.chave ?? chave };
      }
      if (d < 0.61) return { tipo: 'cancelar', quem, chave };
      if (d < 0.62) return { tipo: 'cancelarTodos', quem };
      // Remover quem nunca participou tem teste próprio em f14-viagens.
      if (d < 0.78) return { tipo: 'remover', quem, alvo: prox() < 0.4 || !e.membros.has(alvo) ? quem : alvo };
      if (d < 0.9) return { tipo: 'transferir', quem, alvo };
      return { tipo: 'opcao', quem, valor: prox() < 0.45 };
    };
    const executar = async (a: Acao): Promise<Resposta> => {
      const p = pessoas[a.quem]!;
      switch (a.tipo) {
        case 'convidar': {
          const r = await p.pedirConvite(viagem);
          if (r.status === 201) reais.set(a.chave, lerConvite(r));
          return r;
        }
        case 'aceitar':
          return p.aceitar(reais.get(a.chave)?.token ?? 'A'.repeat(43));
        case 'cancelar':
          return p.cancelar(viagem, reais.get(a.chave)?.id ?? 'nao-existe');
        case 'cancelarTodos':
          return p.pedir('DELETE', `/api/viagens/${viagem}/convites`);
        case 'remover':
          return p.remover(viagem, pessoas[a.alvo]!.id);
        case 'transferir':
          return p.transferir(viagem, pessoas[a.alvo]!.id);
        case 'opcao':
          return p.editar(viagem, { membrosConvidam: a.valor });
      }
    };

    const noModelo = (x: Estado) =>
      JSON.stringify({
        criador: pessoas[x.criador]!.id,
        convidam: x.convidam,
        ativos: [...x.membros.keys()]
          .filter((p) => ativo(x, p))
          .map((p) => pessoas[p]!.id)
          .sort(),
        linhas: x.membros.size,
        pendentes: x.convites
          .filter((c) => !c.entrou)
          .map((c) => reais.get(c.chave)?.id ?? `?${c.chave}`)
          .sort(),
      });
    /** O que o criador vê pela API, mais o criador e o número de linhas de membro lidos do banco. */
    const noApp = async () => {
      const { criador_id, linhas } = (await env.DB.prepare(
        'SELECT criador_id, (SELECT COUNT(*) FROM membro WHERE viagem_id = v.id) AS linhas FROM viagem v WHERE id = ?',
      )
        .bind(viagem)
        .first<{ criador_id: string; linhas: number }>())!;
      const p = pessoas.find((x) => x.id === criador_id)!;
      const [v, pendentes] = await Promise.all([p.abrir(viagem), p.pendentes(viagem)]);
      const membros = (v.json?.membros ?? []) as { id: string; papel: string }[];
      return JSON.stringify({
        criador:
          membros
            .filter((m) => m.papel === 'criador')
            .map((m) => m.id)
            .join() || `fora: ${v.texto}`,
        convidam: v.json?.membrosConvidam,
        ativos: membros.map((m) => m.id).sort(),
        linhas,
        pendentes,
      });
    };

    /** O servidor marca a hora em ms: o modelo usa a mesma, para saber se um convite veio antes ou depois da saída. */
    const acertarHorarios = async () => {
      const [cs, ms] = await env.DB.batch<{ id: string; quando: number | null }>([
        env.DB.prepare('SELECT id, criado_em AS quando FROM convite WHERE viagem_id = ?').bind(viagem),
        env.DB.prepare('SELECT user_id AS id, saiu_em AS quando FROM membro WHERE viagem_id = ?').bind(viagem),
      ]);
      const hora = new Map([...cs!.results, ...ms!.results].map((l) => [l.id, l.quando]));
      for (const c of e.convites) c.criado = hora.get(reais.get(c.chave)!.id)!;
      for (const p of e.membros.keys()) e.membros.set(p, hora.get(pessoas[p]!.id)!);
    };

    for (let i = 0; i < PASSOS; i++) {
      // De vez em quando, um cadastro que reservou o convite e não chegou a entrar: só para quem nunca participou.
      const livre = e.convites.filter((c) => c.por === null).at(-1);
      const novato = [1, 2, 3, 4].find((p) => !e.membros.has(p) && !e.convites.some((c) => c.por === p));
      if (livre && novato !== undefined && prox() < 0.08) {
        await env.DB.prepare('UPDATE convite SET usado_em = ?, usado_por = ? WHERE id = ?')
          .bind(Date.now(), pessoas[novato]!.id, reais.get(livre.chave)!.id)
          .run();
        livre.por = novato;
        historia.push(`reserva ${livre.chave} por ${novato}`);
        continue;
      }

      const acoes = prox() < 0.25 ? [sortear(), sortear()] : [sortear()];
      const rs = await Promise.all(acoes.map(executar));
      const status = rs.map((r) => r.status);
      historia.push(acoes.map((a, j) => `${JSON.stringify(a)} → ${status[j]}`).join('  ||  '));
      acoes.forEach((a, j) => vistos.set(`${a.tipo} ${status[j]}`, (vistos.get(`${a.tipo} ${status[j]}`) ?? 0) + 1));

      const app = await noApp();
      const ordens = acoes.length === 1 ? [[0]] : [[0, 1], [1, 0]]; // prettier-ignore
      const previstos = ordens.map((ordem) => {
        const x = copiar(e);
        const st: number[] = [];
        for (const j of ordem) st[j] = aplicar(x, acoes[j]!, AGORA);
        return { x, st, estado: noModelo(x) };
      });
      // Juntas, as ações podem recusar com outro código (a conferência vem de outro instante); o que conta é quem passou.
      const passou = (st: number[]) => (st.length === 1 ? st : st.map((n) => n < 400)).join();
      const certo = previstos.find((p) => p.estado === app && passou(p.st) === passou(status));
      if (!certo)
        expect
          .soft({ status, app }, `semente ${SEMENTE + s}, passo ${i}:\n${historia.join('\n')}`)
          .toEqual({ status: previstos[0]!.st, app: previstos[0]!.estado });
      if (!certo) return;
      e = certo.x;
      await acertarHorarios();

      // Quem está fora não vê; quem está dentro vê.
      const p = ate(PESSOAS);
      expect((await pessoas[p]!.abrir(viagem)).status, historia.join('\n')).toBe(ativo(e, p) ? 200 : 404);
    }
  }
  // Controle: o sorteio passou pelos desfechos que importam.
  for (const d of [
    'aceitar 200',
    'aceitar 404',
    'aceitar 409',
    'convidar 201',
    'convidar 403',
    'remover 204',
    'remover 409',
    'transferir 200',
    'transferir 409',
    'opcao 200',
    'cancelar 204',
    'cancelar 404',
  ])
    // prettier-ignore
    expect(vistos.get(d) ?? 0, `${d}: ${JSON.stringify([...vistos])}`).toBeGreaterThan(0);
});
