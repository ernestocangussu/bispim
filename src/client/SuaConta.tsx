import { useState } from 'react';
import { textos } from '../shared/textos';
import { Camada, Confirmacao } from './camadas';
import { CodigoNaTela, RecuperadaEm, type CodigoDaConta } from './CodigoDaConta';
import type { Usuario } from './conta';
import { ChaveGuardar } from './TelaGuardados';
import { MeuNome } from './MeuNome';
import { anotarEntrada } from './guardar-anexos';
import { gerarCodigo } from './recuperacao';
import { Avatar, Botao, Link, useLargo } from './ui';

interface Props {
  usuario: Usuario;
  codigo: CodigoDaConta;
  ocupado: boolean;
  /** A ação terminou, e a sessão está sendo relida: a folha já pode ser fechada; os botões esperam. */
  relendo: boolean;
  /** Executa a ação, mostra o erro dela e relê a sessão. */
  executar: (acao: () => Promise<void>) => Promise<boolean>;
  noComputador: boolean;
  aoSair: () => void;
  aoTrocarNome: (conta: string, nome: string) => void;
  aoFechar: () => void;
}

/** Folha "Sua conta", aberta pelo avatar: nome, código de recuperação e Sair. */
export function SuaConta(props: Props) {
  const { usuario, codigo, ocupado, executar, aoFechar } = props;
  const largo = useLargo();
  // Só na memória desta folha. Com ele na tela, a folha mostra só o código: nada que o faça sumir sem perguntar.
  const [gerado, setGerado] = useState<string | null>(null);
  const [perguntando, setPerguntando] = useState(false);

  function gerar() {
    void executar(async () => {
      setGerado(await gerarCodigo(usuario.id, anotarEntrada));
      codigo.marcarGerado();
    });
  }

  return (
    <Camada
      tipo="folha"
      titulo={gerado === null ? textos.conta.titulo : textos.codigo.titulo}
      testid="folha"
      alca={!props.noComputador}
      travada={ocupado && !props.relendo}
      pergunta={gerado !== null}
      aoFechar={() => (gerado === null ? aoFechar() : setPerguntando(true))}
    >
      {gerado !== null ? (
        <CodigoNaTela codigo={gerado} ocupado={ocupado} aoGuardar={aoFechar} />
      ) : (
        <div className="pilha">
          <section className="cartao linha-conta">
            <Avatar pessoa={usuario} />
            <MeuNome usuario={usuario} aoTrocar={props.aoTrocarNome} />
          </section>

          <section className="cartao pilha-curta">
            <h3 className="font-semibold">{textos.codigo.titulo}</h3>
            <RecuperadaEm codigo={codigo} />
            <p className="leve">{codigo.falta ? textos.codigo.paraQue : textos.codigo.anteriorPerdeValor}</p>
            <Botao tipo="suave" data-testid="gerar-codigo" disabled={ocupado} onClick={gerar}>
              {textos.codigo.gerar}
            </Botao>
          </section>

          {!props.noComputador && largo && (
            // A conta é a mesma nas duas cascas, e a folha continuaria aberta por cima da tela nova.
            <Link
              para="/admin"
              data-testid="planejar-no-computador"
              className="bt bt-suave bt-largo"
              ocupado={ocupado}
              aoNavegar={aoFechar}
            >
              {textos.conta.planejar}
            </Link>
          )}
          <Botao tipo="perigo" icone="log-out" data-testid="sair" disabled={ocupado} onClick={props.aoSair}>
            {textos.botoes.sair}
          </Botao>

          {/* Do aparelho, e não da conta. Por último: o resumo cresce, e não pode tirar Sair da tela. */}
          {!props.noComputador && <ChaveGuardar conta={usuario.id} />}
        </div>
      )}
      {perguntando && (
        <Confirmacao
          titulo={textos.codigo.confirmarFechar}
          texto={textos.codigo.efeitoFechar}
          rotulo={textos.codigo.botaoFechar}
          ocupado={ocupado && !props.relendo}
          aoConfirmar={aoFechar}
          aoCancelar={() => setPerguntando(false)}
        />
      )}
    </Camada>
  );
}
