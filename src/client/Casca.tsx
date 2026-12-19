import { useLayoutEffect, useState, type ReactNode, type RefObject } from 'react';
import { Page } from 'konsta/react';
import { textos } from '../shared/textos';
import { Admin } from './Admin';
import { AvisoDoCodigo, useCodigo } from './CodigoDaConta';
import { Mensagens } from './camadas';
import type { Usuario } from './conta';
import { DetalheViagem } from './DetalheViagem';
import { Icone } from './icones';
import { Inicio } from './Inicio';
import { useLocal, type Rota } from './rota';
import { SuaConta } from './SuaConta';
import { Avatar, BotaoRedondo, Link, useMensagens } from './ui';

interface Props {
  usuario: Usuario;
  rota: Rota;
  principal: RefObject<HTMLElement | null>;
  /** Uma ação de conta (sair, gerar código) está em curso. */
  ocupado: boolean;
  executar: (acao: () => Promise<void>) => Promise<boolean>;
  aoSair: () => void;
  aoTrocarNome: (nome: string) => void;
  /** O app ainda pode abrir sozinho a viagem atual ou a próxima? */
  podeAbrir: () => boolean;
  aoDecidirAbertura: () => void;
  /** A tela do convite, que vem antes de qualquer outra. */
  children?: ReactNode;
}

const noop = () => {};

/**
 * O app com alguém conectado: no iPhone (`/`) ou no computador (`/admin`), com a conta no avatar. Use `key` com a
 * conta: nada de uma fica na tela da outra.
 */
export function Casca(props: Props) {
  const { usuario, rota, principal, ocupado, executar, children: convite } = props;
  const { erro, aviso } = useMensagens();
  const codigo = useCodigo();
  const [contaAberta, setContaAberta] = useState(false);

  const admin = rota.tipo === 'admin' || rota.tipo === 'admin-nova' || rota.tipo === 'admin-viagem';

  // A moldura continua a mesma de uma tela para outra, e guardaria a rolagem da anterior.
  const { caminho } = useLocal();
  useLayoutEffect(() => {
    principal.current?.closest('.k-page, .meio')?.scrollTo(0, 0);
  }, [caminho, principal]);

  function abrirConta() {
    // O que estava na tela não é sobre a conta: não vai junto para a folha.
    erro(null);
    aviso(null);
    setContaAberta(true);
  }

  const rotuloDaConta = codigo.falta ? textos.conta.abrirSemCodigo : textos.conta.titulo;
  const avatar = (
    <>
      <Avatar pessoa={usuario} />
      {codigo.falta && <span className="ponto" />}
    </>
  );

  const folha = contaAberta && (
    <SuaConta
      usuario={usuario}
      codigo={codigo}
      ocupado={ocupado}
      executar={executar}
      noComputador={admin}
      aoSair={props.aoSair}
      aoTrocarNome={props.aoTrocarNome}
      aoFechar={() => setContaAberta(false)}
    />
  );

  if (admin && !convite) {
    return (
      <>
        <Admin
          rota={rota}
          usuario={usuario}
          principal={principal}
          conta={{ avatar, rotulo: rotuloDaConta, abrir: abrirConta }}
        />
        {folha}
      </>
    );
  }

  return (
    <>
      <Page>
        <header className="topo">
          {rota.tipo === 'viagem' && !convite ? (
            <Link para="/" className="pilula vidro">
              <Icone nome="chevron-left" />
              {textos.viagens.voltar}
            </Link>
          ) : (
            <span className="marca">{textos.app.titulo}</span>
          )}
          <BotaoRedondo rotulo={rotuloDaConta} data-testid="abrir-conta" className="vidro" onClick={abrirConta}>
            {avatar}
          </BotaoRedondo>
        </header>
        <main ref={principal} tabIndex={-1} className="coluna">
          <Mensagens />
          {convite || (
            <>
              <AvisoDoCodigo codigo={codigo} comData={!contaAberta} aoAbrirConta={abrirConta} />
              {rota.tipo === 'viagem' ? (
                <DetalheViagem key={rota.id} id={rota.id} admin={false} usuario={usuario} aoMudar={noop} />
              ) : (
                <Inicio usuario={usuario} podeAbrir={props.podeAbrir} aoDecidirAbertura={props.aoDecidirAbertura} />
              )}
            </>
          )}
        </main>
      </Page>
      {folha}
    </>
  );
}
