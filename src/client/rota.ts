// Roteador mínimo com a History API. O Worker serve o mesmo app em qualquer caminho.
import { useSyncExternalStore } from 'react';

export type Rota =
  | { tipo: 'inicio' }
  | { tipo: 'viagem'; id: string }
  | { tipo: 'admin' }
  | { tipo: 'admin-nova' }
  | { tipo: 'admin-viagem'; id: string };

/** Onde a pessoa está, mais a mensagem que a navegação deixou para a tela nova. */
export interface Local {
  caminho: string;
  erro: string | null;
  aviso: string | null;
  /** A tela anterior saiu levando o foco consigo: a nova o recebe (no título, ou na página). */
  foco: boolean;
}

export const caminhoDaViagem = (id: string, admin: boolean) =>
  `${admin ? '/admin/viagens' : '/viagens'}/${encodeURIComponent(id)}`;

/** Caminho desconhecido abre o início. */
export function interpretar(caminho: string): Rota {
  const partes = caminho.split('/').filter(Boolean);
  try {
    if (partes.length === 0) return { tipo: 'inicio' };
    if (partes[0] === 'viagens' && partes.length === 2) return { tipo: 'viagem', id: decodeURIComponent(partes[1]!) };
    if (partes[0] === 'admin') {
      if (partes.length === 1) return { tipo: 'admin' };
      if (partes[1] === 'nova' && partes.length === 2) return { tipo: 'admin-nova' };
      if (partes[1] === 'viagens' && partes.length === 3) {
        return { tipo: 'admin-viagem', id: decodeURIComponent(partes[2]!) };
      }
    }
  } catch {
    // %-sequência inválida
  }
  return { tipo: 'inicio' };
}

let local: Local = { caminho: window.location.pathname, erro: null, aviso: null, foco: false };
const ouvintes = new Set<() => void>();

function mudar(proximo: Local) {
  local = proximo;
  ouvintes.forEach((f) => f());
}

window.addEventListener('popstate', () =>
  mudar({ caminho: window.location.pathname, erro: null, aviso: null, foco: false }),
);

export interface OpcoesNavegacao {
  erro?: string;
  aviso?: string;
  /** Não deixa a página anterior no histórico (ex.: viagem que deixou de existir para a pessoa). */
  substituir?: boolean;
  /** O controle com o foco some com a navegação: a tela nova recebe o foco. */
  foco?: boolean;
}

export function navegar(caminho: string, opcoes: OpcoesNavegacao = {}) {
  const igual = caminho === window.location.pathname;
  if (opcoes.substituir || igual) window.history.replaceState(window.history.state, '', caminho);
  else window.history.pushState(null, '', caminho);
  mudar({ caminho, erro: opcoes.erro ?? null, aviso: opcoes.aviso ?? null, foco: opcoes.foco ?? false });
}

function assinar(f: () => void) {
  ouvintes.add(f);
  return () => ouvintes.delete(f);
}

export function useLocal(): Local {
  return useSyncExternalStore(assinar, () => local);
}
