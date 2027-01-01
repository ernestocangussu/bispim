import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { textos } from '../shared/textos';
import { ErroApi, listarPessoas, type Pessoa } from './api';
import { Camada, Mensagens } from './camadas';
import type { Usuario } from './conta';
import { DetalheViagem } from './DetalheViagem';
import { EnvioEmCurso, useSoltarFora } from './EnvioEmCurso';
import { aoContinuarEditando, irPara } from './guarda';
import { Icone } from './icones';
import { ListaViagens } from './ListaViagens';
import { NovaViagem } from './NovaViagem';
import { Pessoas } from './Pessoas';
import { caminhoDaSecao, caminhoDaViagem, useLocal, type Rota } from './rota';
import { Botao, BotaoRedondo, Link, useLargo, useTelaDeIphone } from './ui';
import { useViagens } from './useViagens';

interface Props {
  rota: Extract<Rota, { tipo: 'admin' | 'admin-nova' | 'admin-viagem' }>;
  usuario: Usuario;
  principal: RefObject<HTMLElement | null>;
  /** O botão que abre "Sua conta": no pé da barra lateral ou, na tela estreita, no topo. */
  conta: { avatar: ReactNode; rotulo: string; abrir: () => void };
}

/** A mesma seção no iPhone, onde o Roteiro é o endereço da viagem e a Visão geral não existe. */
function caminhoNoIphone({ id, secao }: Extract<Rota, { tipo: 'admin-viagem' }>): string {
  return secao === 'geral' || secao === 'roteiro' ? caminhoDaViagem(id, false) : caminhoDaSecao(id, secao, false);
}

/**
 * `/admin`, no computador: barra lateral com as viagens e, ao lado, a viagem, o formulário ou a página inicial. Abaixo
 * de 900 px, a barra lateral abre por um botão. No iPhone, uma viagem aberta tem no topo o caminho de volta às abas.
 */
export function Admin({ rota, usuario, principal, conta }: Props) {
  const { estado, recarregar } = useViagens(usuario.id);
  const largo = useLargo();
  const comVoltar = useTelaDeIphone() && rota.tipo === 'admin-viagem';
  const local = useLocal();
  const [gavetaAberta, setGavetaAberta] = useState(false);
  // null: ainda não se sabe. A API responde 404 a quem não é o dono: nesse caso a página some, sem erro.
  const [pessoas, setPessoas] = useState<Pessoa[] | null>(null);

  // Escolheu algo na barra lateral estreita: ela sai da frente.
  useEffect(() => setGavetaAberta(false), [local]);
  useEffect(() => aoContinuarEditando(() => setGavetaAberta(false)), []);

  useEffect(() => {
    let ativo = true;
    listarPessoas(usuario.id)
      .then((lista) => ativo && setPessoas(lista))
      .catch((e: unknown) => {
        // 404 é o esperado para quem não é dono; qualquer outra falha também deixa a página escondida.
        if (!(e instanceof ErroApi && e.status === 404)) console.warn('Lista de pessoas indisponível');
      });
    return () => {
      ativo = false;
    };
  }, [usuario.id]);

  // O dono troca o próprio nome em "Sua conta": a lista de Pessoas mostra o novo.
  useEffect(() => {
    setPessoas((lista) => lista && lista.map((p) => (p.id === usuario.id ? { ...p, nome: usuario.nome } : p)));
  }, [usuario.id, usuario.nome]);

  useSoltarFora();

  const navegacao = (
    <nav aria-label={textos.viagens.titulo} className="navegacao">
      <Link para="/admin" className="lado-item" atual={rota.tipo === 'admin' ? 'page' : undefined}>
        <Icone nome="house" />
        {textos.viagens.inicioAdmin}
      </Link>
      <ListaViagens
        estado={estado}
        admin
        aberta={rota.tipo === 'admin-viagem' ? rota : undefined}
        aoTentarDeNovo={() => void recarregar()}
      />
      <Botao tipo="suave" icone="plus" data-testid="nova-viagem" onClick={() => irPara('/admin/nova')}>
        {textos.viagens.novaViagem}
      </Botao>
    </nav>
  );

  return (
    <div className="mesa">
      {largo && (
        <div className="lado vidro">
          <p className="marca">{textos.app.titulo}</p>
          {navegacao}
          <EnvioEmCurso />
          <button
            type="button"
            tabIndex={0}
            data-testid="abrir-conta"
            aria-label={conta.rotulo}
            className="lado-item lado-conta"
            onClick={conta.abrir}
          >
            <span className="com-ponto">{conta.avatar}</span>
            <span>{usuario.nome}</span>
          </button>
        </div>
      )}
      <main ref={principal} tabIndex={-1} className="meio">
        {!largo && (
          <header className="topo">
            {comVoltar && (
              <Link para={caminhoNoIphone(rota)} data-testid="voltar-ao-iphone" className="pilula vidro me-auto" foco>
                <Icone nome="chevron-left" />
                {textos.viagem.voltarAoIphone}
              </Link>
            )}
            <button
              type="button"
              tabIndex={0}
              data-testid="trocar-viagem"
              aria-label={textos.viagens.abrirLista}
              // Ao lado de "Voltar", só o ícone: os dois textos não cabem num iPhone com a letra maior (C45).
              className={`${comVoltar ? 'redondo' : 'pilula'} vidro`}
              onClick={() => setGavetaAberta(true)}
            >
              <Icone nome="menu" />
              {!comVoltar && textos.viagens.titulo}
            </button>
            <BotaoRedondo rotulo={conta.rotulo} data-testid="abrir-conta" className="vidro" onClick={conta.abrir}>
              {conta.avatar}
            </BotaoRedondo>
          </header>
        )}
        <div className="meio-corpo">
          <Mensagens />
          {rota.tipo === 'admin-nova' && <NovaViagem conta={usuario.id} recarregar={recarregar} />}
          {rota.tipo === 'admin-viagem' && (
            <DetalheViagem
              key={rota.id}
              id={rota.id}
              admin
              secao={rota.secao}
              usuario={usuario}
              aoMudar={() => void recarregar()}
            />
          )}
          {rota.tipo === 'admin' && (
            <div className="pilha estreito">
              <p className="leve">{textos.viagens.escolha}</p>
              {pessoas && (
                <Pessoas
                  pessoas={pessoas}
                  meuId={usuario.id}
                  aoTrocar={(id, nome) =>
                    setPessoas((lista) => lista && lista.map((p) => (p.id === id ? { ...p, nome } : p)))
                  }
                />
              )}
            </div>
          )}
        </div>
      </main>
      {!largo && <EnvioEmCurso />}
      {!largo && gavetaAberta && (
        <Camada tipo="lateral" titulo={textos.app.titulo} testid="folha" aoFechar={() => setGavetaAberta(false)}>
          {navegacao}
        </Camada>
      )}
    </div>
  );
}
