// Releitura ao voltar ao app ou à janela (F16, C38), para o que outra pessoa mudou aparecer sozinho.
import { useEffect, useLayoutEffect, useRef } from 'react';

const IDADE_MAX_MS = 60_000;

/**
 * Chama `reler` quando a pessoa volta ao app ou à janela e a última leitura (`lidaEm`, em ms; null: nada lido ainda)
 * tem mais de 60 s. Voltar dispara mais de um evento; uma leitura em curso responde por todos.
 */
export function useReleitura(lidaEm: number | null, reler: () => Promise<unknown>) {
  const atual = useRef({ lidaEm, reler });
  // useLayoutEffect: no useEffect, a tela já mostrava a leitura nova, e quem voltasse ao app nesse intervalo não relia (P146).
  useLayoutEffect(() => {
    atual.current = { lidaEm, reler };
  });
  useEffect(() => {
    let lendo = false;
    const aoVoltar = () => {
      const { lidaEm: quando, reler: ler } = atual.current;
      if (lendo || document.visibilityState !== 'visible') return;
      if (quando === null || Date.now() - quando <= IDADE_MAX_MS) return;
      lendo = true;
      void ler().finally(() => {
        lendo = false;
      });
    };
    document.addEventListener('visibilitychange', aoVoltar);
    window.addEventListener('focus', aoVoltar);
    window.addEventListener('pageshow', aoVoltar);
    return () => {
      document.removeEventListener('visibilitychange', aoVoltar);
      window.removeEventListener('focus', aoVoltar);
      window.removeEventListener('pageshow', aoVoltar);
    };
  }, []);
}
