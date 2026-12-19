import { useLayoutEffect, type ReactNode } from 'react';
import { textosAmbienteTeste } from '../shared/textos';

// Só entra no build do ambiente de teste (ver main.tsx). Estilos no próprio elemento, e não em classes do
// Tailwind, para o CSS de produção também não mudar.

/**
 * Coloca o app acima de uma faixa fixa no pé da tela. A faixa ocupa um espaço só dela, em vez de flutuar:
 * o app rola dentro da área que sobra, e nenhum controle passa por baixo. No pé, o topo da tela
 * (área da câmera) fica igual ao da produção.
 */
export function ComFaixaTeste({ children }: { children: ReactNode }) {
  // O Konsta dá ao app a altura mínima da tela inteira, o que o faria passar por baixo da faixa.
  // Folha criada por script: a política de segurança (public/_headers) bloqueia <style> na página.
  useLayoutEffect(() => {
    const folha = new CSSStyleSheet();
    // As folhas se abrem sobre a página inteira; `--faixa` as deixa acima desta.
    folha.replaceSync('.k-app { min-height: 0; } :root { --faixa: calc(26px + env(safe-area-inset-bottom)); }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, folha];
    return () => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((f) => f !== folha);
    };
  }, []);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        // A área segura fica fora da faixa. Fundo igual ao das telas do app (theme-color).
        paddingBottom: 'env(safe-area-inset-bottom)',
        background: 'var(--bg)',
      }}
    >
      <div style={{ flex: '1 1 0', minHeight: 0, position: 'relative' }}>{children}</div>
      <p
        data-testid="faixa-teste"
        style={{
          flex: 'none',
          margin: '0 env(safe-area-inset-right) 0 env(safe-area-inset-left)',
          padding: '4px 16px',
          background: '#ffcc00',
          color: '#000000',
          fontSize: '13px',
          fontWeight: 600,
          lineHeight: '18px',
          textAlign: 'center',
        }}
      >
        {textosAmbienteTeste.faixa}
      </p>
    </div>
  );
}
