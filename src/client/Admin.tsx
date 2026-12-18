import { useEffect, useState } from 'react';
import { Block, Button } from 'konsta/react';
import { textos } from '../shared/textos';
import { ErroApi, listarPessoas, type Pessoa } from './api';
import type { Usuario } from './conta';
import { DetalheViagem } from './DetalheViagem';
import { ListaViagens } from './ListaViagens';
import { MeuNome } from './MeuNome';
import { NovaViagem } from './NovaViagem';
import { Pessoas } from './Pessoas';
import { navegar, type Rota } from './rota';
import { Link } from './ui';
import { useViagens } from './useViagens';

interface Props {
  rota: Extract<Rota, { tipo: 'admin' | 'admin-nova' | 'admin-viagem' }>;
  usuario: Usuario;
  aoTrocarNome: (nome: string) => void;
}

/**
 * `/admin`, no computador: barra lateral com as viagens e, ao lado, a viagem, o formulário ou a página inicial.
 * Use `key` com a conta: nada de uma conta fica na tela da outra.
 */
export function Admin({ rota, usuario, aoTrocarNome }: Props) {
  const { estado, recarregar } = useViagens(usuario.id);
  // null: ainda não se sabe. A API responde 404 a quem não é o dono: nesse caso a página some, sem erro.
  const [pessoas, setPessoas] = useState<Pessoa[] | null>(null);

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

  function trocouNome(id: string, nome: string) {
    setPessoas((lista) => lista && lista.map((p) => (p.id === id ? { ...p, nome } : p)));
    if (id === usuario.id) aoTrocarNome(nome);
  }

  return (
    <div className="flex flex-col gap-6 md:flex-row md:items-start">
      <nav aria-label={textos.viagens.titulo} className="space-y-4 md:w-80 md:shrink-0">
        <Link para="/admin" className="inline-flex min-h-11 items-center text-[17px] text-blue-600">
          {textos.viagens.inicioAdmin}
        </Link>
        <Button large rounded data-testid="nova-viagem" onClick={() => navegar('/admin/nova')}>
          {textos.viagens.novaViagem}
        </Button>
        <ListaViagens
          estado={estado}
          admin
          selecionada={rota.tipo === 'admin-viagem' ? rota.id : undefined}
          aoTentarDeNovo={() => void recarregar()}
        />
        {/* O dono que troca o próprio nome vê o novo também em Pessoas. */}
        <MeuNome usuario={usuario} aoTrocar={(nome) => trocouNome(usuario.id, nome)} />
      </nav>

      <div className="min-w-0 flex-1 space-y-4">
        {rota.tipo === 'admin-nova' && <NovaViagem conta={usuario.id} recarregar={recarregar} />}
        {rota.tipo === 'admin-viagem' && (
          <DetalheViagem key={rota.id} id={rota.id} admin usuario={usuario} aoMudar={() => void recarregar()} />
        )}
        {rota.tipo === 'admin' && (
          <>
            <Block>
              <p className="text-base">{textos.viagens.escolha}</p>
            </Block>
            {pessoas && <Pessoas pessoas={pessoas} meuId={usuario.id} aoTrocar={trocouNome} />}
          </>
        )}
      </div>
    </div>
  );
}
