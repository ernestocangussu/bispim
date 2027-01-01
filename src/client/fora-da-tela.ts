// O que continua depois de a pessoa sair da tela em que começou (F16, PR 3e): o salvamento ainda em curso e as falhas que
// ela precisa ver. As falhas ficam à vista em qualquer tela até serem fechadas. Tudo é da sessão: acaba junto com ela.
import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { sinalDaSessao } from './api';
import { useLocal } from './rota';

/**
 * O que começa agora continua a avisar depois de a pessoa sair da tela? Só o que começa no `/admin`, mesmo que ela volte ao
 * iPhone antes do fim. Para valer também no iPhone, basta devolver `true`.
 */
export const avisaDepoisDeSair = () => window.location.pathname.startsWith('/admin');

const ouvintes = new Set<() => void>();
const avisarTelas = () => ouvintes.forEach((f) => f());
function assinar(f: () => void) {
  ouvintes.add(f);
  return () => ouvintes.delete(f);
}

// ---- Falhas ----

interface Falha {
  /** Falhas com a mesma chave são uma frase só, com todos os nomes. */
  chave: string;
  nomes: string[];
  frase: (nomes: string[]) => string;
}

const NENHUMA: readonly Falha[] = [];
let falhas = NENHUMA;
/** A sessão das falhas guardadas. */
let daSessao: AbortSignal | null = null;

export function fecharFalhas() {
  falhas = NENHUMA;
  avisarTelas();
}

/** Mostra a falha até a pessoa fechá-la. `nome`: o que falhou, se a frase lista vários. */
export function guardarFalha(chave: string, frase: Falha['frase'], nome?: string) {
  const sinal = sinalDaSessao();
  if (daSessao !== sinal) {
    daSessao = sinal;
    sinal.addEventListener('abort', fecharFalhas, { once: true });
  }
  const nomes = nome === undefined ? [] : [nome];
  const igual = falhas.find((f) => f.chave === chave);
  falhas = igual
    ? falhas.map((f) => (f === igual ? { ...f, nomes: [...new Set([...f.nomes, ...nomes])] } : f))
    : [...falhas, { chave, nomes, frase }];
  avisarTelas();
}

export const useFalhas = (): string[] =>
  useSyncExternalStore(assinar, () => falhas).map(({ frase, nomes }) => frase(nomes));

// ---- Salvamentos ----

interface Salvamento {
  /** A seção de onde se salva está à vista: é ela que mostra que está salvando. */
  aVista: () => boolean;
}

let salvamentos: readonly Salvamento[] = [];

/** Um salvamento começou. Devolve como dizer que terminou. */
export function comecarSalvamento(aVista: () => boolean): () => void {
  const este: Salvamento = { aVista };
  const sinal = sinalDaSessao();
  const terminar = () => {
    sinal.removeEventListener('abort', terminar);
    if (!salvamentos.includes(este)) return;
    salvamentos = salvamentos.filter((s) => s !== este);
    avisarTelas();
  };
  salvamentos = [...salvamentos, este];
  sinal.addEventListener('abort', terminar);
  avisarTelas();
  return terminar;
}

/** Há um salvamento em curso numa tela de que a pessoa já saiu? */
export function useSalvandoFora(): boolean {
  const atuais = useSyncExternalStore(assinar, () => salvamentos);
  const local = useLocal();
  const [fora, setFora] = useState(false);
  // Depois do desenho: só aí a seção deixada saiu da página, ou ficou escondida.
  useLayoutEffect(() => setFora(atuais.some((s) => !s.aVista())), [atuais, local]);
  return fora;
}
