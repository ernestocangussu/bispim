// O relógio das contas do Roteiro (F16, C18): a tela as refaz sem pedir nada ao servidor.
import { useEffect, useState } from 'react';

const MINUTO_MS = 60_000;

/** O instante de agora (ms), renovado na virada de cada minuto e ao voltar ao app, que pode ter ficado parado. */
export function useAgora(): number {
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => {
    let espera = 0;
    const renovar = () => {
      window.clearTimeout(espera);
      const t = Date.now();
      setAgora(t);
      espera = window.setTimeout(renovar, MINUTO_MS - (t % MINUTO_MS));
    };
    const aoVoltar = () => {
      if (document.visibilityState === 'visible') renovar();
    };
    renovar();
    document.addEventListener('visibilitychange', aoVoltar);
    window.addEventListener('focus', aoVoltar);
    window.addEventListener('pageshow', aoVoltar);
    return () => {
      window.clearTimeout(espera);
      document.removeEventListener('visibilitychange', aoVoltar);
      window.removeEventListener('focus', aoVoltar);
      window.removeEventListener('pageshow', aoVoltar);
    };
  }, []);
  return agora;
}
