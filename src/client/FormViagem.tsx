import { useId, useRef, useState, type FormEvent } from 'react';
import { conferirNome } from '../shared/nome';
import { textos } from '../shared/textos';
import { dataValida, NOME_VIAGEM_MAX } from '../shared/viagem';
import type { DadosViagem } from './api';
import { Botao, Campo, ErroDoCampo, useAoSairDoCampo, useMensagens } from './ui';

export type DadosDoForm = DadosViagem & { membrosConvidam: boolean };

/** Dados prontos para enviar, ou a mensagem do que está errado. O fim antes do início é conferido no campo. */
export function validarViagem(nome: string, dataInicio: string, dataFim: string): DadosViagem | string {
  const conferido = conferirNome(nome, NOME_VIAGEM_MAX);
  if ('problema' in conferido) {
    const { problema } = conferido;
    return problema === 'longoDemais' ? textos.nomeViagem.longoDemais(NOME_VIAGEM_MAX) : textos.nomeViagem[problema];
  }
  if (!dataValida(dataInicio) || !dataValida(dataFim)) return textos.formViagem.datasInvalidas;
  return { nome: conferido.nome, dataInicio, dataFim };
}

interface Props {
  inicial: DadosDoForm;
  /** A opção `membrosConvidam` só existe ao editar. */
  comOpcao: boolean;
  rotuloSalvar: string;
  ocupado: boolean;
  aoSalvar: (dados: DadosDoForm) => void;
}

/** Criar e editar viagem (só no computador). Enter envia; tudo se alcança com Tab. */
export function FormViagem({ inicial, comOpcao, rotuloSalvar, ocupado, aoSalvar }: Props) {
  const { erro } = useMensagens();
  const [nome, setNome] = useState(inicial.nome);
  const [dataInicio, setDataInicio] = useState(inicial.dataInicio);
  const [dataFim, setDataFim] = useState(inicial.dataFim);
  const [membrosConvidam, setMembrosConvidam] = useState(inicial.membrosConvidam);
  const id = useId();
  const campoFim = useRef<HTMLInputElement>(null);

  // A mensagem aparece ao sair de um dos campos de data ou ao salvar, e some assim que as datas ficam certas. Depois
  // disso, só volta numa nova saída: nunca no meio da digitação do ano ("0002").
  const fimAntes = dataInicio !== '' && dataFim !== '' && dataFim < dataInicio;
  const [cobrado, setCobrado] = useState(false);
  if (cobrado && !fimAntes) setCobrado(false);
  const aoSair = useAoSairDoCampo(() => setCobrado(fimAntes));
  const erroDoFim = cobrado && fimAntes ? textos.formViagem.fimAntes : null;

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (ocupado) return;
    if (fimAntes) {
      setCobrado(true);
      erro(null);
      campoFim.current?.focus();
      return;
    }
    const dados = validarViagem(nome, dataInicio, dataFim);
    if (typeof dados === 'string') {
      erro(dados);
      return;
    }
    erro(null);
    aoSalvar({ ...dados, membrosConvidam });
  }

  return (
    <form noValidate onSubmit={enviar} className="pilha">
      <Campo rotulo={textos.formViagem.nome} valor={nome} aoMudar={setNome} testid="campo-nome-viagem" />
      <div className="dois-campos items-start">
        <Campo
          rotulo={textos.formViagem.inicio}
          valor={dataInicio}
          aoMudar={setDataInicio}
          testid="campo-inicio"
          tipo="date"
          extras={{ onBlur: aoSair }}
        />
        <div>
          <Campo
            rotulo={textos.formViagem.fim}
            valor={dataFim}
            aoMudar={setDataFim}
            testid="campo-fim"
            tipo="date"
            extras={{
              ref: campoFim,
              min: dataInicio || undefined,
              onBlur: aoSair,
              'aria-invalid': erroDoFim !== null,
              'aria-describedby': erroDoFim ? `${id}-erro-fim` : undefined,
            }}
          />
          <ErroDoCampo id={`${id}-erro-fim`} testid="erro-viagem-fim" mensagem={erroDoFim} />
        </div>
      </div>
      {comOpcao && (
        <label className="opcao">
          <input
            type="checkbox"
            data-testid="campo-membros-convidam"
            checked={membrosConvidam}
            onChange={(e) => setMembrosConvidam(e.target.checked)}
          />
          {textos.formViagem.membrosConvidam}
        </label>
      )}
      <Botao envia data-testid="salvar-viagem" ocupado={ocupado}>
        {rotuloSalvar}
      </Botao>
    </form>
  );
}
