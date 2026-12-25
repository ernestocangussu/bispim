import { randomUUID } from 'node:crypto';
import type { Locator, Page, Request } from '@playwright/test';
import { linkDoLugar, lidoDe, MundoF03, type LidoDoLink } from './f03-tela-apoio';
import { ERRO_404, SEM_REDE, type Pessoa, type Resp, type ViagemSim } from './f14-tela-apoio';
import type { Estado } from './f14-estados';
import { AGORA, recuperacaoSimulada } from './f16-apoio';
import { esperarLeitura, esperarParada } from './f16-navegar';
import { expect } from './helpers';

// F10, telas: a API de lugares simulada com estado, por cima da da F03. Segue a seção "API (PR 1)" da spec, sem usar o
// código do app; f10-contrato.passkey.spec.ts compara as respostas daqui com as do servidor de verdade (C14).
// Lugares, identificadores e coordenadas inventados.

export interface LugarSim {
  id: string;
  viagemId: string;
  criadoPor: string;
  nome: string;
  mapsLink: string;
  ponto: { lat: number; lng: number } | null;
  lugarMaps: string | null;
  chave: string;
  dias: string[];
  /** PR 3: o que a busca achou; nulos até ela achar. */
  pontoAproximado: { lat: number; lng: number } | null;
  tipoLugar: TipoSim | null;
  /** PR 4: o horário cru, como veio da ficha. */
  horario: string | null;
  /** PR 6: a nota do lugar. */
  nota: string | null;
}
export type TipoSim = 'museu' | 'restaurante' | 'cafe' | 'loja' | 'hotel' | 'parque' | 'atracao';
export const TIPOS_LUGAR: TipoSim[] = ['museu', 'restaurante', 'cafe', 'loja', 'hotel', 'parque', 'atracao'];

export const LUGARES_MAX = 300;
const erro = (status: number, codigo: string): Resp => ({ status, json: { erro: codigo } });

/** O link copiado pode vir com `!` e `:` codificados. */
const aberto = (link: string) => link.replace(/%21/gi, '!').replace(/%3A/gi, ':');
/** Chave do lugar pela spec: último `!1s` do link, `ftid` ou o ponto com 5 casas; `0x0:0x0` não conta. */
export function chaveSim(link: string, lido: LidoDoLink): string {
  const ids = [
    ...aberto(link).matchAll(/!1s(0x[0-9a-f]+:0x[0-9a-f]+)/gi),
    ...aberto(link).matchAll(/ftid=(0x[0-9a-f]+:0x\w+)/gi),
  ];
  const daBarra = ids.filter((m) => m[0].startsWith('!')).at(-1)?.[1];
  const doCompartilhar = ids.find((m) => !m[0].startsWith('!'))?.[1];
  const id = [daBarra, doCompartilhar].find((x) => x && x !== '0x0:0x0');
  return id?.toLowerCase() ?? `${lido.ponto!.lat.toFixed(5)},${lido.ponto!.lng.toFixed(5)}`;
}
/** PR 6: a nota pela spec: sem \r e sem espaços nas pontas, até 1.000 caracteres e 5.000 unidades; nunca corta. */
export const NOTA_MAX = 1000;
export const SOMA_NOTAS_MAX = 60_000;
function notaSim(bruto: string): { nota: string | null } | { problema: string } {
  if (bruto.includes('\0')) return { problema: 'nota_invalida' };
  const t = bruto.replace(/\r\n?/g, '\n').trim();
  const n = [...new Intl.Segmenter('pt', { granularity: 'grapheme' }).segment(t)].length;
  if (n > NOTA_MAX || t.length > 5000) return { problema: 'nota_longa' };
  return { nota: t || null };
}
/** O tamanho como o banco conta: pontos de código. */
const tamanho = (nota: string | null) => [...(nota ?? '')].length;
const textoOuNull = (x: unknown): x is string | null => x === null || typeof x === 'string';
const existe = (d: unknown): d is string =>
  typeof d === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(d) &&
  !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) &&
  new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

export class MundoF10 extends MundoF03 {
  lugares: LugarSim[] = [];
  /** F12: a ordem de cada dia, por viagem. */
  ordens: Record<string, Record<string, { itens: string[]; rev: number }>> = {};
  /** Link curto → link longo; fora da lista, 503. */
  links: Record<string, string> = {};

  /** Lugar pronto no estado (sem passar pela API). */
  lugar(
    v: ViagemSim,
    autor: Pessoa,
    o: {
      id?: string;
      nome?: string;
      mapsLink?: string;
      dias?: string[];
      tipoLugar?: TipoSim;
      pontoAproximado?: { lat: number; lng: number };
      horario?: string;
      nota?: string;
    } = {},
  ) {
    const mapsLink = o.mapsLink ?? barra(`0x${(this.lugares.length + 0x100).toString(16)}:0x9`);
    const lido = lidoDe(aberto(mapsLink)) as LidoDoLink;
    const l: LugarSim = {
      id: o.id ?? randomUUID(),
      viagemId: v.id,
      criadoPor: autor.id,
      nome: o.nome ?? 'Museu do Farol',
      mapsLink,
      ...lido,
      chave: chaveSim(mapsLink, lido),
      dias: [...(o.dias ?? [])].sort(),
      pontoAproximado: o.pontoAproximado ?? null,
      tipoLugar: o.tipoLugar ?? null,
      horario: o.horario ?? null,
      nota: o.nota ?? null,
    };
    this.lugares.push(l);
    return l;
  }
  lugarPorId(id: string): LugarSim | undefined {
    return this.lugares.find((l) => l.id === id);
  }

  /** F12, PR 1: ler as ordens da viagem e gravar a de um dia, pela tabela "API" da spec: 400, 404, 403, 409. */
  private responderOrdem(viagemId: string, dia: string | undefined, corpo: unknown): Resp {
    if (!this.eu) return erro(401, 'sem_sessao');
    const c = corpo as { itens: string[]; rev: number };
    if (dia) {
      if (typeof c !== 'object' || c === null || Array.isArray(c)) return erro(400, 'corpo_invalido');
      if (Object.keys(c).sort().join() !== 'itens,rev') return erro(400, 'corpo_invalido');
      if (!Number.isInteger(c.rev) || c.rev < 0) return erro(400, 'corpo_invalido');
      if (!Array.isArray(c.itens) || c.itens.length > 500 || new Set(c.itens).size !== c.itens.length)
        return erro(400, 'corpo_invalido');
      if (c.itens.some((id) => typeof id !== 'string' || id === '' || id.length > 64))
        return erro(400, 'corpo_invalido');
      if (!existe(dia)) return erro(400, 'dia_invalido');
    }
    const v = this.viagemPorId(viagemId);
    if (!v || !v.ativos.includes(this.eu.id)) return ERRO_404;
    const daViagem = (this.ordens[v.id] ??= {});
    if (!dia) return { status: 200, json: structuredClone(daViagem) };
    if (v.criadorId !== this.eu.id) return erro(403, 'sem_permissao');
    const atual = daViagem[dia];
    if (atual && JSON.stringify(atual.itens) === JSON.stringify(c.itens))
      return { status: 200, json: { ok: true, rev: atual.rev } };
    if (c.rev !== (atual?.rev ?? 0)) return erro(409, 'ordem_mudou');
    daViagem[dia] = { itens: [...c.itens], rev: c.rev + 1 };
    return { status: 200, json: { ok: true, rev: c.rev + 1 } };
  }

  /** PR 6: gravar a nota de um lugar: 400, 404, nota_mudou, limite_de_notas. */
  private responderNota(viagemId: string, lugarId: string, corpo: unknown): Resp {
    if (!this.eu) return erro(401, 'sem_sessao');
    const c = corpo as { nota: string; antes: string | null };
    if (typeof c !== 'object' || c === null || Array.isArray(c)) return erro(400, 'corpo_invalido');
    if (JSON.stringify(c).length > 80_000 || Object.keys(c).sort().join() !== 'antes,nota')
      return erro(400, 'corpo_invalido');
    if (typeof c.nota !== 'string' || !textoOuNull(c.antes)) return erro(400, 'corpo_invalido');
    const nova = notaSim(c.nota);
    if ('problema' in nova) return erro(400, nova.problema);
    const v = this.viagemPorId(viagemId);
    const l = this.lugares.find((x) => x.id === lugarId && x.viagemId === viagemId);
    if (!v || !v.ativos.includes(this.eu.id) || !l) return ERRO_404;
    if (l.nota === nova.nota) return { status: 200, json: nova };
    if (l.nota !== c.antes) return { status: 409, json: { erro: 'nota_mudou', nota: l.nota } };
    const cresce = tamanho(nova.nota) - tamanho(l.nota);
    const soma = this.lugares.filter((x) => x.viagemId === viagemId).reduce((n, x) => n + tamanho(x.nota), 0);
    if (cresce > 0 && soma + cresce > SOMA_NOTAS_MAX) return erro(409, 'limite_de_notas');
    l.nota = nova.nota;
    return { status: 200, json: nova };
  }

  override responder(metodo: string, caminho: string, corpo: unknown, req?: Request): Resp {
    if (caminho === '/api/maps/link-longo' && this.eu) {
      const link = this.links[String((corpo as { link?: unknown } | null)?.link).trim()];
      return link ? { status: 200, json: { link } } : erro(503, 'link_curto_indisponivel');
    }
    const o = /^\/api\/viagens\/([^/]+)\/ordem(?:\/([^/]+))?$/.exec(caminho);
    if (o && (o[2] ? metodo === 'PUT' : metodo === 'GET')) return this.responderOrdem(o[1]!, o[2], corpo);
    const n = /^\/api\/viagens\/([^/]+)\/lugares\/([^/]+)\/nota$/.exec(caminho);
    if (n && metodo === 'PUT') return this.responderNota(n[1]!, n[2]!, corpo);
    const m = /^\/api\/viagens\/([^/]+)\/lugares(?:\/([^/]+))?$/.exec(caminho);
    if (!m) return super.responder(metodo, caminho, corpo, req);
    const eu = this.eu;
    if (!eu) return erro(401, 'sem_sessao');
    const [, viagemId, lugarId] = m;

    // 400 que só depende do corpo: corpo_invalido, link, nome, dia.
    const c = corpo as Record<string, unknown>;
    let lido: LidoDoLink | undefined;
    if (metodo === 'POST' || metodo === 'PATCH') {
      const campos = metodo === 'POST' ? ['mapsLink', 'nome', 'dias'] : ['nome', 'dias'];
      if (typeof c !== 'object' || c === null || Array.isArray(c)) return erro(400, 'corpo_invalido');
      if (Object.keys(c).some((k) => !campos.includes(k))) return erro(400, 'corpo_invalido');
      if ('dias' in c && !Array.isArray(c.dias)) return erro(400, 'corpo_invalido');
      if (metodo === 'PATCH' && !('nome' in c) && !('dias' in c)) return erro(400, 'corpo_invalido');
      if (metodo === 'POST') {
        if (c.mapsLink && typeof c.mapsLink !== 'string') return erro(400, 'corpo_invalido');
        if (!c.mapsLink) return erro(400, 'link_obrigatorio');
        const r = lidoDe(aberto(c.mapsLink as string));
        if (typeof r === 'string') return erro(400, r);
        lido = r;
      }
      if (metodo === 'POST' || 'nome' in c) {
        const t = typeof c.nome === 'string' ? c.nome.trim() : '';
        const n = [...new Intl.Segmenter('pt', { granularity: 'grapheme' }).segment(t)].length;
        if (n < 1 || n > 120) return erro(400, 'nome_invalido');
      }
      const dias = (c.dias ?? []) as unknown[];
      if (dias.length > 60 || !dias.every(existe) || new Set(dias).size !== dias.length)
        return erro(400, 'dia_invalido');
    }
    // PR 6: o corpo do DELETE é opcional; se vem, é {nota}.
    const comNota = metodo === 'DELETE' && corpo !== null && corpo !== undefined;
    if (comNota && (typeof c !== 'object' || Object.keys(c).join() !== 'nota' || !textoOuNull(c.nota)))
      return erro(400, 'corpo_invalido');

    const v = this.viagemPorId(viagemId!);
    if (!v || !v.ativos.includes(eu.id)) return ERRO_404;
    const criador = v.criadorId === eu.id;
    const daViagem = this.lugares.filter((l) => l.viagemId === v.id);
    const podeExcluir = (l: LugarSim) => criador || (l.criadoPor === eu.id && l.dias.length === 0);
    const foraDaViagem = (dias: string[], tinha: string[] = []) =>
      dias.some((d) => !tinha.includes(d) && (d < v.dataInicio || d > v.dataFim));

    if (!lugarId) {
      if (metodo === 'GET')
        return {
          status: 200,
          json: daViagem.map((l) => ({
            id: l.id,
            nome: l.nome,
            mapsLink: l.mapsLink,
            ponto: l.ponto,
            lugarMaps: l.lugarMaps,
            pontoAproximado: l.pontoAproximado,
            tipoLugar: l.tipoLugar,
            horario: l.horario,
            nota: l.nota,
            dias: l.dias,
            criadoPor: {
              id: l.criadoPor,
              nome: this.pessoas.get(l.criadoPor)?.nome ?? 'Alguém',
              ativo: v.ativos.includes(l.criadoPor),
            },
            podeEditar: criador,
            podeExcluir: podeExcluir(l),
          })),
        };
      if (metodo !== 'POST') return ERRO_404;
      const dias = (c.dias ?? []) as string[];
      if (dias.length > 0 && !criador) return erro(403, 'sem_permissao');
      if (foraDaViagem(dias)) return erro(400, 'dia_fora_da_viagem');
      const mapsLink = c.mapsLink as string;
      if (daViagem.some((l) => l.chave === chaveSim(mapsLink, lido!))) return erro(409, 'lugar_repetido');
      if (daViagem.length >= LUGARES_MAX) return erro(409, 'limite_de_lugares');
      return { status: 201, json: { id: this.lugar(v, eu, { nome: (c.nome as string).trim(), mapsLink, dias }).id } };
    }

    const l = daViagem.find((x) => x.id === lugarId);
    if (!l || (metodo !== 'PATCH' && metodo !== 'DELETE')) return ERRO_404;
    if (metodo === 'DELETE') {
      if (!podeExcluir(l)) return erro(403, 'sem_permissao');
      if (comNota && c.nota !== l.nota) return { status: 409, json: { erro: 'nota_mudou', nota: l.nota } };
      this.lugares = this.lugares.filter((x) => x !== l);
      return { status: 204 };
    }
    if (!criador) return erro(403, 'sem_permissao');
    if ('dias' in c) {
      if (foraDaViagem(c.dias as string[], l.dias)) return erro(400, 'dia_fora_da_viagem');
      l.dias = [...(c.dias as string[])].sort();
    }
    if ('nome' in c) l.nome = (c.nome as string).trim();
    return { status: 200, json: { ok: true } };
  }
}

export async function simularF10(page: Page, preparo?: (m: MundoF10) => void): Promise<MundoF10> {
  const m = new MundoF10();
  preparo?.(m);
  m.ouvir(page);
  await page.route('**/api/**', (r) => m.tratar(r));
  return m;
}

// ---------- Links ----------

/** Link da barra de endereço, com identificador (inventado e curto) e pino. */
export const barra = (id: string, nome = 'Museu do Farol', lat = 12.3456, lng = -45.6789) =>
  linkDoLugar(nome, lat, lng).replace('0x0:0x0', id);
/** Link longo do botão Compartilhar. */
export const compartilhar = (id: string, texto: string) =>
  `https://maps.google.com/?q=${encodeURIComponent(texto).replaceAll('%20', '+')}&ftid=${id}`;
export const PINO_SOLTO = 'https://maps.google.com/?q=12.3456,-45.6789';

// ---------- Pedidos ----------

export const LER = /^GET \/api\/viagens\/[^/]+\/lugares$/;
export const ADICIONAR = /^POST \/api\/viagens\/[^/]+\/lugares$/;
export const MUDAR = /^PATCH \/api\/viagens\/[^/]+\/lugares\/[^/]+$/;
export const APAGAR = /^DELETE \/api\/viagens\/[^/]+\/lugares\/[^/]+$/;
/** F12: ler as ordens e gravar a de um dia. */
export const LER_ORDEM = /^GET \/api\/viagens\/[^/]+\/ordem$/;
export const GRAVAR_ORDEM = /^PUT \/api\/viagens\/[^/]+\/ordem\/[^/]+$/;
/** PR 6: gravar a nota de um lugar. */
export const GRAVAR_NOTA = /^PUT \/api\/viagens\/[^/]+\/lugares\/[^/]+\/nota$/;
export const ESCRITA = /^(POST|PATCH|DELETE|PUT) \/api\/viagens\/[^/]+\/lugares/;

// ---------- Cena ----------

export const ENDERECO = '/admin/viagens/v1/lugares';
export const D = (n: number) => `2027-02-${String(n).padStart(2, '0')}`;
export const VISITAR = 'para-visitar';

/**
 * A viagem v1 é da Ana, de 7 a 10/02/2027, com a Bia. Lugares: `farol` (da Ana, sem dia), `cafe` (da Ana, em 8 e 9/02) e
 * `bar` (da Bia, sem dia). Quem está conectada: `eu`.
 */
export async function abrirLugares(
  page: Page,
  o: {
    eu?: 'ana' | 'bia';
    vazia?: boolean;
    dataFim?: string;
    caminho?: string;
    mais?: (m: MundoF10, v: ViagemSim) => void;
  } = {},
) {
  const m = await simularF10(page, (m) => {
    const ana = m.pessoa('Ana', 'ana');
    const bia = m.pessoa('Bia', 'bia');
    const v = m.viagem({
      id: 'v1',
      nome: 'Praia',
      criador: ana,
      outros: [bia],
      dataInicio: D(7),
      dataFim: o.dataFim ?? D(10),
    });
    if (!o.vazia) {
      m.lugar(v, ana, { id: 'farol', nome: 'Farol Velho', mapsLink: barra('0xa1:0x1', 'Farol Velho') });
      m.lugar(v, ana, {
        id: 'cafe',
        nome: 'Café & Pão',
        mapsLink: compartilhar('0xa2:0x1', 'Café & Pão, Rua Exemplo 1'),
        dias: [D(8), D(9)],
      });
      m.lugar(v, bia, { id: 'bar', nome: 'Bar da Praia', mapsLink: barra('0xa3:0x1', 'Bar da Praia', 1.5, 2.5) });
    }
    o.mais?.(m, v);
    m.entrarComo(m.pessoas.get(o.eu ?? 'ana')!);
  });
  await recuperacaoSimulada(page, true);
  await page.goto(o.caminho ?? ENDERECO);
  if (!o.caminho) {
    await expect(page.getByTestId('novo-lugar').first()).toBeVisible();
    if (!o.vazia) await expect(cartao(page, 'farol', VISITAR)).toBeVisible();
  }
  return { m, v: m.viagemPorId('v1')! };
}

export const bloco = (page: Page, b: string) => page.getByTestId(`lugares-${b}`);
export const cartao = (page: Page, id: string, b: string) => page.getByTestId(`lugar-${id}-${b}`);
export const campoLink = (page: Page) => page.getByTestId('lugar-maps-link');
export const campoNome = (page: Page) => page.getByTestId('lugar-nome');
export const salvarLugar = (page: Page) => page.getByTestId('salvar-lugar');
export const dialogoDias = (page: Page) => page.getByTestId('dialogo-dias');
/** A caixa de marcar de um dia (o id pode estar nela ou no rótulo), dentro do formulário ou do diálogo. */
export const caixa = (dentro: Locator, dia: string) => {
  const alvo = dentro.getByTestId(`dia-opcao-${dia}`);
  return alvo.and(dentro.locator('input')).or(alvo.locator('input[type=checkbox]'));
};
export async function abrirDias(page: Page, id: string, b: string) {
  await page.getByTestId(`escolher-dias-${id}-${b}`).click();
  await expect(dialogoDias(page)).toBeVisible();
}
export async function abrirMenu(page: Page, id: string, b: string) {
  await page.getByTestId(`opcoes-lugar-${id}-${b}`).click();
  await expect(page.getByTestId('menu')).toBeVisible();
}
/** O que o menu aberto oferece. */
export const itensDoMenu = (page: Page) =>
  page
    .getByTestId('menu')
    .locator('button, a, [role="menuitem"]')
    .evaluateAll((es) => es.map((e) => (e as HTMLElement).dataset.testid ?? e.outerHTML));
export const semCamada = (page: Page) => expect(page.locator('dialog[open]')).toHaveCount(0);

// ---------- Teclado ----------

/** O Tab do Safari no Mac pula botões e links; com Option, passa por todos. No Linux (CI), o Tab simples já passa. */
export const teclaTab = (navegador: string) =>
  navegador === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';

/** Rótulo do elemento com foco; confere que ele tem indicador de foco e não está coberto. */
export async function foco(page: Page): Promise<string> {
  await esperarParada(page);
  const f = await page.evaluate(() => {
    const e = document.activeElement as HTMLElement | null;
    if (!e || e === document.body || e === document.documentElement) return null;
    e.scrollIntoView({ block: 'nearest' });
    const r = e.getBoundingClientRect();
    const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const c = getComputedStyle(e);
    return {
      id: e.dataset.testid ?? e.getAttribute('aria-label') ?? e.textContent?.trim() ?? e.tagName,
      coberto: !(topo && (e === topo || e.contains(topo) || topo.contains(e))),
      marcado:
        (c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) > 0) || (c.boxShadow !== 'none' && !!c.boxShadow),
      interno: e.matches('input[type=date]') && !e.matches(':focus'),
      tocavel: e.matches('button, a[href], input, select, textarea'),
    };
  });
  if (!f) return 'body';
  if (f.tocavel) {
    expect.soft(f.coberto, `${f.id}: com foco e coberto`).toBe(false);
    if (!f.interno) expect.soft(f.marcado, `${f.id}: sem indicador de foco`).toBe(true);
  }
  return f.id;
}
/** Anda com a tecla até o controle; `contexto`: só vale o que está dentro deste elemento. */
export async function ate(page: Page, id: string, tab = 'Tab', contexto?: Locator, limite = 90): Promise<void> {
  const vistos: string[] = [];
  for (let i = 0; i < limite; i++) {
    const atual = await foco(page);
    vistos.push(atual);
    const dentro = !contexto || (await contexto.evaluate((e) => e.contains(document.activeElement)));
    if (atual === id && dentro) return;
    await page.keyboard.press(tab);
  }
  throw new Error(`o ${tab} não chegou em ${id}; passou por ${[...new Set(vistos)].join(', ')}`);
}

/**
 * O caminho inteiro só com o teclado: ir a Lugares, adicionar com um dia, mudar os dias, renomear, excluir e cancelar.
 * Nenhum clique. `tab`: a tecla que passa por todos os controles neste navegador.
 */
export async function percorrerNoTeclado(page: Page, tab: string): Promise<void> {
  const estreita = page.viewportSize()!.width < 900;
  const { m } = await abrirLugares(page, { caminho: '/admin/viagens/v1' });
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
  const acionar = async (id: string, tecla: 'Enter' | 'Space' = 'Enter', contexto?: Locator) => {
    await ate(page, id, tab, contexto);
    await page.keyboard.press(tecla);
  };
  if (estreita) await acionar('trocar-viagem');
  await acionar('aba-lugares');
  await expect(page).toHaveURL(new RegExp(`${ENDERECO}$`));
  await semCamada(page);

  // Adicionar; depois de salvar, o foco volta ao link.
  await acionar('novo-lugar');
  await expect(campoLink(page)).toBeFocused();
  await page.keyboard.insertText(barra('0xf9:0x1', 'Mirante'));
  await expect(campoNome(page)).toHaveValue('Mirante');
  await acionar(`dia-opcao-${D(8)}`, 'Space');
  await expect(caixa(page.getByTestId('form-lugar'), D(8))).toBeChecked();
  await acionar('salvar-lugar');
  await expect.poll(() => m.lugares.find((l) => l.nome === 'Mirante')?.dias).toEqual([D(8)]);
  await expect(campoLink(page)).toBeFocused();
  await expect(campoLink(page)).toHaveValue('');
  await acionar('cancelar-lugar');
  await expect(page.getByTestId('form-lugar')).toHaveCount(0);
  expect(await foco(page), 'depois de cancelar, o foco volta ao botão').toBe('novo-lugar');

  // Os dois links de cada lugar recebem o foco.
  await ate(page, 'como-chegar', tab, cartao(page, 'farol', VISITAR));
  await ate(page, 'ver-no-maps', tab, cartao(page, 'farol', VISITAR));

  // Os dias: Esc não grava e devolve o foco; o foco não sai do diálogo.
  const escolher = `escolher-dias-farol-${VISITAR}`;
  await acionar(escolher);
  await expect(dialogoDias(page)).toBeVisible();
  const passou = new Set<string>();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press(tab);
    passou.add(await foco(page));
  }
  expect(
    [...passou].filter((id) => !/^(dia-opcao-.*|cancelar|salvar-dias|fechar-folha|body|dialogo-dias)$/.test(id)),
    'foco fora do diálogo',
  ).toEqual([]);
  await acionar(`dia-opcao-${D(10)}`, 'Space');
  await page.keyboard.press('Escape');
  await semCamada(page);
  expect(m.lugarPorId('farol')!.dias).toEqual([]);
  expect(await foco(page)).toBe(escolher);
  await page.keyboard.press('Enter');
  await acionar(`dia-opcao-${D(7)}`, 'Space');
  await acionar('salvar-dias');
  await semCamada(page);
  expect(m.lugarPorId('farol')!.dias).toEqual([D(7)]);
  expect(await foco(page), 'o lugar mudou de bloco').toBe(`escolher-dias-farol-${D(7)}`);

  // Renomear, com Enter no campo, e excluir.
  const opcoes = `opcoes-lugar-farol-${D(7)}`;
  await acionar(opcoes);
  await acionar('renomear-lugar');
  await expect(page.getByTestId('lugar-nome-novo')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('Farol Novo');
  await page.keyboard.press('Enter');
  await expect.poll(() => m.lugarPorId('farol')!.nome).toBe('Farol Novo');
  await semCamada(page);
  expect(await foco(page), 'depois de renomear').toBe(opcoes);
  await page.keyboard.press('Enter');
  await acionar('excluir-lugar');
  await expect(page.getByTestId('cancelar')).toBeFocused();
  await acionar('confirmar');
  await expect(cartao(page, 'farol', D(7))).toHaveCount(0);
  await semCamada(page);
  expect(m.lugarPorId('farol')).toBeUndefined();
}

// ---------- Estados para as medidas da régua visual ----------

const LONGO =
  'Restaurante e Mirante do Farol Velho da Praia Grande de São João, Sala dos Navegantes & Jardim, com vista para o mar';
/** Um lugar com o nome no limite (120), em vários dias e com um dia fora da viagem. */
const comNomeLongo = (m: MundoF10, v: ViagemSim) => {
  m.pessoas.get('ana')!.nome = 'Maria Fernanda de Albuquerque Cavalcanti de Souza Figueiredo';
  m.lugar(v, m.pessoas.get('ana')!, {
    id: 'longo',
    nome: LONGO.padEnd(120, 'x').slice(0, 120),
    mapsLink: barra('0xe9:0x1'),
    dias: [D(7), D(8), D(9), D(10), D(12)],
  });
};

/** Um lugar de cada tipo e um sem tipo (`t-{tipo}`, `t-nenhum`), todos nestes dias; o primeiro com o nome longo. */
export const umDeCada = (dias: string[]) => (m: MundoF10, v: ViagemSim) => {
  m.lugares = [];
  for (const [i, tipo] of [...TIPOS_LUGAR, null].entries())
    m.lugar(v, m.pessoas.get('ana')!, {
      id: `t-${tipo ?? 'nenhum'}`,
      nome: i === 0 ? LONGO : tipo ? `Lugar Inventado ${i}` : 'Café Exemplo',
      mapsLink: barra(`0xb${i}:0x5`),
      dias,
      ...(tipo ? { tipoLugar: tipo } : {}),
    });
};

/** As telas de Lugares medidas em contraste, toque, largura e letra grande (f16-visual.spec.ts e f10-largura.spec.ts). */
export const ESTADOS_F10: Estado[] = [
  {
    nome: '/admin, Lugares com nome longo e dia fora da viagem',
    async abrir(page) {
      await abrirLugares(page, { mais: comNomeLongo });
    },
  },
  {
    nome: '/admin, Lugares com um de cada tipo e o crédito',
    async abrir(page) {
      await abrirLugares(page, { vazia: true, mais: umDeCada([D(8)]) });
      await expect(page.getByTestId('credito-osm')).toBeVisible();
    },
  },
  {
    nome: '/admin, Lugares, formulário com o lugar lido e erro no nome',
    async abrir(page) {
      await abrirLugares(page);
      await page.getByTestId('novo-lugar').click();
      await campoLink(page).fill(PINO_SOLTO);
      await caixa(page.getByTestId('form-lugar'), D(8)).check();
      await salvarLugar(page).click();
      await expect(page.getByTestId('erro-lugar-nome')).toBeVisible();
    },
  },
  {
    nome: '/admin, Lugares, diálogo dos dias com nome longo',
    async abrir(page) {
      await abrirLugares(page, { mais: comNomeLongo });
      await abrirDias(page, 'longo', D(7));
    },
  },
  {
    nome: '/admin, Lugares, dias de uma viagem com mais de 60 dias',
    async abrir(page) {
      await abrirLugares(page, { dataFim: '2027-06-30' });
      await abrirDias(page, 'cafe', D(8));
      await expect(page.getByTestId(`dia-escolhido-${D(9)}`)).toBeVisible();
      await page.getByTestId('acrescentar-dia').click();
      await expect(page.getByTestId('erro-lugar-dia')).toBeVisible();
      // O foco sai do campo de data: nele, o WebKit pinta a parte ativa com cores próprias, que a medida não sabe ler.
      await page.getByTestId('acrescentar-dia').focus();
    },
  },
];

// ---------- iPhone (PR 2) ----------

export const J = (n: number) => `2027-06-${String(n).padStart(2, '0')}`;
export const IPHONE = '/viagens/v1';
export const IPHONE_LUGARES = `${IPHONE}/lugares`;

/**
 * "Hoje" é ter, 15/06/2027, 12:00. A viagem v1 é da Ana, de 12 a 21/06, com a Bia. Reservas: `museu` (15/06) e `jantar`
 * (16/06). Lugares: `farol` (sem dia, com o ponto), `cafe` (15 e 17/06, só com nome e endereço), `bar` (da Bia, 17/06) e
 * `bar2` (outra unidade, com o mesmo nome, em 23/06, fora da viagem).
 */
export async function abrirIphone(
  page: Page,
  o: {
    eu?: 'ana' | 'bia';
    caminho?: string;
    /** O nome da viagem, se `mais` o mudar. */
    nome?: string;
    mais?: (m: MundoF10, v: ViagemSim) => void;
    /** Com a API simulada pronta e antes de abrir a página. */
    antes?: (m: MundoF10) => Promise<void>;
  } = {},
) {
  await page.clock.install({ time: AGORA });
  const m = await simularF10(page, (m) => {
    const ana = m.pessoa('Ana', 'ana');
    const bia = m.pessoa('Bia', 'bia');
    const v = m.viagem({
      id: 'v1',
      nome: 'Praia',
      criador: ana,
      outros: [bia],
      dataInicio: J(12),
      dataFim: J(21),
    });
    const r = (id: string, tipo: string, titulo: string, local: string) =>
      m.reserva(v, ana, { id, tipo, titulo, inicio: { local, fuso: 'America/Sao_Paulo' } });
    r('museu', 'atracao', 'Museu', `${J(15)}T14:15`);
    r('jantar', 'restaurante', 'Jantar', `${J(16)}T19:00`);
    m.lugar(v, ana, { id: 'farol', nome: 'Farol Velho', mapsLink: barra('0xa1:0x1', 'Farol Velho') });
    m.lugar(v, ana, {
      id: 'cafe',
      nome: 'Café & Pão',
      mapsLink: compartilhar('0xa2:0x1', 'Café & Pão, Rua Exemplo 1'),
      dias: [J(15), J(17)],
    });
    m.lugar(v, bia, {
      id: 'bar',
      nome: 'Bar da Praia',
      mapsLink: barra('0xa3:0x1', 'Bar da Praia', 1.5, 2.5),
      dias: [J(17)],
    });
    m.lugar(v, bia, {
      id: 'bar2',
      nome: 'Bar da Praia',
      mapsLink: barra('0xa4:0x1', 'Bar da Praia', 3.5, 4.5),
      dias: [J(23)],
    });
    o.mais?.(m, v);
    m.entrarComo(m.pessoas.get(o.eu ?? 'ana')!);
  });
  await recuperacaoSimulada(page, true);
  await o.antes?.(m);
  await page.goto(o.caminho ?? IPHONE);
  await expect(page.getByTestId('titulo-viagem')).toHaveText(o.nome ?? 'Praia');
  await esperarLeitura(page);
  return { m, v: m.viagemPorId('v1')! };
}

/** Nomes no limite (120), com e sem espaços, no dia de hoje, sem dia e fora da viagem. */
const nomesLongos = (m: MundoF10, v: ViagemSim) => {
  const ana = m.pessoas.get('ana')!;
  const dias = [J(15), J(23)];
  m.lugar(v, ana, { id: 'longo', nome: LONGO.padEnd(120, 'x').slice(0, 120), mapsLink: barra('0xe9:0x1'), dias });
  m.lugar(v, ana, { id: 'largo', nome: 'W'.repeat(120), mapsLink: barra('0xe9:0x2'), dias });
  m.lugar(v, ana, { id: 'solto', nome: LONGO.slice(0, 118), mapsLink: barra('0xe9:0x3') });
};

/** As telas de lugares do iPhone, medidas em f16-visual.spec.ts. */
export const ESTADOS_F10_IPHONE: Estado[] = [
  {
    nome: 'iPhone, Lugares com nomes longos e dia fora da viagem',
    async abrir(page) {
      await abrirIphone(page, { caminho: IPHONE_LUGARES, mais: nomesLongos });
      await expect(cartao(page, 'largo', J(15))).toBeVisible();
    },
  },
  {
    nome: 'iPhone, Roteiro com lugares de nomes longos',
    async abrir(page) {
      await abrirIphone(page, { mais: nomesLongos });
      await expect(cartao(page, 'largo', J(15))).toBeVisible();
    },
  },
  {
    nome: 'iPhone, Lugares com um de cada tipo e o crédito',
    async abrir(page) {
      await abrirIphone(page, { caminho: IPHONE_LUGARES, mais: umDeCada([J(15)]) });
      await expect(page.getByTestId('credito-osm').filter({ visible: true })).toBeVisible();
    },
  },
  {
    nome: 'iPhone, Roteiro com lugares de cada tipo e o crédito',
    async abrir(page) {
      await abrirIphone(page, { mais: umDeCada([J(15)]) });
      await expect(page.getByTestId('credito-osm').filter({ visible: true })).toBeVisible();
    },
  },
  {
    nome: 'iPhone, Lugares sem nenhum lugar',
    async abrir(page) {
      await abrirIphone(page, { caminho: IPHONE_LUGARES, mais: (m) => void (m.lugares = []) });
      await expect(page.getByTestId('sem-lugares')).toBeVisible();
    },
  },
  {
    nome: 'iPhone, Roteiro com a leitura dos lugares falhando',
    async abrir(page) {
      await abrirIphone(page, { mais: (m) => m.regra(LER, SEM_REDE, 'resposta', 99) });
      await expect(page.getByTestId('carregar-lugares')).toBeVisible();
    },
  },
];
