// Link curto do botão Compartilhar do Google Maps (F08, PR 2): POST /api/maps/link-longo {link}.
// Segue um único redirecionamento do encurtador e devolve o link longo limpo. Não grava nada: salvar a reserva lê o
// link longo como sempre, sem falar com o Google.
import { Hono, type Context } from 'hono';
import { lerLinkCurto, LINK_MAX, linkLongoLimpo, type LinkCurto } from '../shared/rota-maps';
import type { Auth } from './auth';
import { exigirOrigem, exigirSessao, lerCampos, semCache, type ComSessao } from './pedido';

const ESPERA_MS = 5_000;
const REDIRECIONAMENTOS = new Set([301, 302, 303, 307, 308]);
// Folga para um link longo demais ainda receber link_invalido, e não corpo_invalido.
const CORPO_MAX = 4 * LINK_MAX;

/**
 * Endereço do pedido: ENCURTADOR_MAPS_URL + o caminho. Em produção ela é `https://maps.app.goo.gl`, e o `goo.gl/maps`
 * vai para `https://goo.gl`; nos testes, os dois vão para o encurtador falso. null se a variável não é um endereço.
 */
function enderecoDoPedido(env: Env, link: LinkCurto): string | null {
  let base: URL;
  try {
    base = new URL(env.ENCURTADOR_MAPS_URL);
  } catch {
    return null;
  }
  if (link.encurtador === 'goo.gl' && base.hostname === 'maps.app.goo.gl') base.hostname = 'goo.gl';
  return `${base.origin}${base.pathname.replace(/\/+$/, '')}${link.resto}`;
}

/** Um único pedido, sem seguir o redirecionamento nem ler o corpo, com 5 s no máximo. null em qualquer falha. */
async function seguirUmaVez(endereco: string): Promise<string | null> {
  const controle = new AbortController();
  let relogio: ReturnType<typeof setTimeout> | null = null;
  // O prazo vale mesmo que a resposta não atenda ao cancelamento.
  const prazo = new Promise<null>((fim) => {
    relogio = setTimeout(() => {
      controle.abort();
      fim(null);
    }, ESPERA_MS);
  });
  const pedido = async () => {
    try {
      const resposta = await fetch(endereco, { redirect: 'manual', signal: controle.signal });
      // O corpo não interessa: cancelado, a conexão é liberada.
      void resposta.body?.cancel().catch(() => undefined);
      if (!REDIRECIONAMENTOS.has(resposta.status)) return null;
      const location = resposta.headers.get('location');
      return location === null ? null : linkLongoLimpo(location);
    } catch {
      return null;
    }
  };
  try {
    return await Promise.race([pedido(), prazo]);
  } finally {
    if (relogio !== null) clearTimeout(relogio);
  }
}

const indisponivel = (c: Context<ComSessao>) => c.json({ erro: 'link_curto_indisponivel' }, 503);

export function criarRotasMaps(obterAuth: () => Auth) {
  const rotas = new Hono<ComSessao>();

  rotas.post('/link-longo', semCache, exigirOrigem, exigirSessao(obterAuth), async (c) => {
    const corpo = await lerCampos(c.req.raw, ['link'], CORPO_MAX);
    if (!corpo || typeof corpo.link !== 'string') return c.json({ erro: 'corpo_invalido' }, 400);
    const link = lerLinkCurto(corpo.link.trim());
    if (!link) return c.json({ erro: 'link_invalido' }, 400);
    const endereco = enderecoDoPedido(c.env, link);
    if (!endereco) return indisponivel(c);
    const longo = await seguirUmaVez(endereco);
    return longo ? c.json({ link: longo }) : indisponivel(c);
  });

  return rotas;
}
