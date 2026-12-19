import type { ReactNode, RefObject } from 'react';
import { Page } from 'konsta/react';
import { textos } from '../shared/textos';
import { Mensagens } from './camadas';

interface Props {
  principal: RefObject<HTMLElement | null>;
  /** Ainda não se sabe se há sessão. */
  carregando: boolean;
  children: ReactNode;
}

/** Tela sem sessão: entrar, criar conta com convite e recuperar a conta. */
export function Entrada({ principal, carregando, children }: Props) {
  return (
    <Page>
      <main ref={principal} tabIndex={-1} className="entrada">
        <header>
          <img src="/icons/icon-192.png" alt="" width="80" height="80" />
          <h1>{textos.app.titulo}</h1>
        </header>
        <Mensagens />
        {carregando ? (
          <p aria-hidden="true" className="leve text-center">
            {textos.status.verificando}
          </p>
        ) : (
          children
        )}
      </main>
    </Page>
  );
}
