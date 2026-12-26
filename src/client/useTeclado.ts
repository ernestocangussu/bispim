import { useLayoutEffect } from 'react';

/** Menos que isto é a barra do navegador mudando de tamanho, e não o teclado. */
const TECLADO_MIN = 120;

/**
 * Enquanto a folha está aberta, o teclado do iPhone não cobre o pé dela. O Safari não encolhe a página: só a parte visível
 * diminui. As duas medidas vão para `.folha`, em styles.css: quanto o teclado cobre embaixo e quanto a parte visível perdeu
 * ao todo (o Safari também pode empurrar a página para cima).
 */
export function useTeclado() {
  useLayoutEffect(() => {
    const visivel = window.visualViewport;
    if (!visivel) return;
    const raiz = document.documentElement;
    const limpar = () => {
      raiz.style.removeProperty('--teclado');
      raiz.style.removeProperty('--perdeu');
    };
    const medir = () => {
      const perdeu = raiz.clientHeight - visivel.height;
      // Com a tela ampliada pelos dedos, a parte visível é menor sem teclado nenhum.
      if (visivel.scale > 1.01 || perdeu < TECLADO_MIN) {
        limpar();
        return;
      }
      raiz.style.setProperty('--teclado', `${Math.max(0, perdeu - visivel.offsetTop)}px`);
      raiz.style.setProperty('--perdeu', `${perdeu}px`);
    };
    medir();
    visivel.addEventListener('resize', medir);
    visivel.addEventListener('scroll', medir);
    return () => {
      visivel.removeEventListener('resize', medir);
      visivel.removeEventListener('scroll', medir);
      limpar();
    };
  }, []);
}
