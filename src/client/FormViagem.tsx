import { useState, type FormEvent } from 'react';
import { List } from 'konsta/react';
import { conferirNome } from '../shared/nome';
import { textos } from '../shared/textos';
import { dataValida, NOME_VIAGEM_MAX } from '../shared/viagem';
import type { DadosViagem } from './api';
import { Botao, Campo, useMensagens } from './ui';

export type DadosDoForm = DadosViagem & { membrosConvidam: boolean };

/** Dados prontos para enviar, ou a mensagem do que está errado. */
export function validarViagem(nome: string, dataInicio: string, dataFim: string): DadosViagem | string {
  const conferido = conferirNome(nome, NOME_VIAGEM_MAX);
  if ('problema' in conferido) {
    const { problema } = conferido;
    return problema === 'longoDemais' ? textos.nomeViagem.longoDemais(NOME_VIAGEM_MAX) : textos.nomeViagem[problema];
  }
  if (!dataValida(dataInicio) || !dataValida(dataFim)) return textos.formViagem.datasInvalidas;
  if (dataFim < dataInicio) return textos.formViagem.fimAntes;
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

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (ocupado) return;
    const dados = validarViagem(nome, dataInicio, dataFim);
    if (typeof dados === 'string') {
      erro(dados);
      return;
    }
    erro(null);
    aoSalvar({ ...dados, membrosConvidam });
  }

  return (
    <form noValidate onSubmit={enviar} className="space-y-3">
      <List strong inset>
        <Campo rotulo={textos.formViagem.nome} valor={nome} aoMudar={setNome} testid="campo-nome-viagem" />
        <Campo
          rotulo={textos.formViagem.inicio}
          valor={dataInicio}
          aoMudar={setDataInicio}
          testid="campo-inicio"
          tipo="date"
        />
        <Campo rotulo={textos.formViagem.fim} valor={dataFim} aoMudar={setDataFim} testid="campo-fim" tipo="date" />
      </List>
      {comOpcao && (
        <label className="mx-4 flex min-h-11 items-center gap-3 text-base">
          <input
            type="checkbox"
            data-testid="campo-membros-convidam"
            checked={membrosConvidam}
            onChange={(e) => setMembrosConvidam(e.target.checked)}
            className="size-6"
          />
          {textos.formViagem.membrosConvidam}
        </label>
      )}
      <div className="px-4">
        <Botao large rounded type="submit" data-testid="salvar-viagem" ocupado={ocupado}>
          {rotuloSalvar}
        </Botao>
      </div>
    </form>
  );
}
