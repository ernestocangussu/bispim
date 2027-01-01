import { useId, useLayoutEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { conferirNome } from '../shared/nome';
import { textos } from '../shared/textos';
import { dataValida, NOME_VIAGEM_MAX } from '../shared/viagem';
import { alterado } from './alterado';
import type { DadosViagem } from './api';
import { antesDeDescartar, useFaseDoTexto, useTextoAberto, type TextoAberto } from './guarda';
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

/** Uma data digitada pela metade tem valor vazio: só o campo sabe dela. */
const pelaMetade = (campo: RefObject<HTMLInputElement | null>) => campo.current?.validity.badInput ?? false;

interface Props {
  inicial: DadosDoForm;
  /** A opção `membrosConvidam` só existe ao editar. */
  comOpcao: boolean;
  rotuloSalvar: string;
  ocupado: boolean;
  /** Para perguntar antes de perder o texto. */
  texto: Omit<TextoAberto, 'fase'>;
  /** Por que não dá mais para salvar: sem Salvar, com o texto à vista para copiar. null: dá. */
  impedimento?: string | null;
  /** `gravou`: chame assim que valer; dali em diante, sair não perde nada. */
  aoSalvar: (dados: DadosDoForm, gravou: () => void) => void;
}

/** Criar e editar viagem (só no computador). Enter envia; tudo se alcança com Tab. */
export function FormViagem({ inicial, comOpcao, rotuloSalvar, ocupado, texto, impedimento = null, aoSalvar }: Props) {
  const { erro } = useMensagens();
  const [nome, setNome] = useState(inicial.nome);
  const [dataInicio, setDataInicio] = useState(inicial.dataInicio);
  const [dataFim, setDataFim] = useState(inicial.dataFim);
  const [membrosConvidam, setMembrosConvidam] = useState(inicial.membrosConvidam);
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const campoInicio = useRef<HTMLInputElement>(null);
  const campoFim = useRef<HTMLInputElement>(null);
  const { fase, salvando, comecar } = useFaseDoTexto(ocupado);
  const valores = { nome, dataInicio, dataFim, membrosConvidam };
  const [iniciais] = useState(valores);
  useTextoAberto({ ...texto, fase, alterado: alterado(iniciais, valores) }, form, salvando);

  // A mensagem aparece ao sair de um dos campos de data ou ao salvar, e some assim que as datas ficam certas. Depois
  // disso, só volta numa nova saída: nunca no meio da digitação do ano ("0002").
  const fimAntes = dataInicio !== '' && dataFim !== '' && dataFim < dataInicio;
  const [cobrado, setCobrado] = useState(false);
  if (cobrado && !fimAntes) setCobrado(false);
  // Data pela metade: Salvar a cobra no campo, e a mensagem some quando ele é completado ou apagado. Apagar o que sobrou não
  // muda o valor nem dispara `input`: aí é a tecla que avisa (onKeyUp) ou, sem teclado, a saída do campo.
  const [incompletos, setIncompletos] = useState({ inicio: false, fim: false });
  function aoMexerNasDatas() {
    const fim = campoFim.current;
    // Trocar o `min` apaga, no Chrome, a data pela metade: o novo espera a pessoa completar ou apagar.
    if (fim && !fim.validity.badInput && fim.min !== dataInicio) fim.min = dataInicio;
    const inicio = incompletos.inicio && pelaMetade(campoInicio);
    const doFim = incompletos.fim && pelaMetade(campoFim);
    if (inicio !== incompletos.inicio || doFim !== incompletos.fim) setIncompletos({ inicio, fim: doFim });
  }
  useLayoutEffect(aoMexerNasDatas);
  const aoSair = useAoSairDoCampo(() => {
    setCobrado(fimAntes);
    aoMexerNasDatas();
  });
  const mensagemPelaMetade = textos.reservas.form.pelaMetade;
  const erroDoInicio = incompletos.inicio ? mensagemPelaMetade : null;
  const erroDoFim = incompletos.fim ? mensagemPelaMetade : cobrado && fimAntes ? textos.formViagem.fimAntes : null;

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (ocupado || impedimento !== null) return;
    const achados = { inicio: pelaMetade(campoInicio), fim: pelaMetade(campoFim) };
    setIncompletos(achados);
    if (achados.inicio || achados.fim) {
      erro(null);
      (achados.inicio ? campoInicio : campoFim).current?.focus();
      return;
    }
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
    comecar();
    aoSalvar({ ...dados, membrosConvidam }, () => (fase.current = 'resolvido'));
  }

  return (
    <form ref={form} noValidate onSubmit={enviar} className="pilha">
      <Campo
        rotulo={textos.formViagem.nome}
        valor={nome}
        aoMudar={setNome}
        testid="campo-nome-viagem"
        extras={{ readOnly: salvando }}
      />
      <div className="dois-campos items-start" onKeyUp={aoMexerNasDatas}>
        <div>
          <Campo
            rotulo={textos.formViagem.inicio}
            valor={dataInicio}
            aoMudar={setDataInicio}
            testid="campo-inicio"
            tipo="date"
            extras={{
              ref: campoInicio,
              readOnly: salvando,
              onBlur: aoSair,
              'aria-invalid': erroDoInicio !== null,
              'aria-describedby': erroDoInicio ? `${id}-erro-inicio` : undefined,
            }}
          />
          <ErroDoCampo id={`${id}-erro-inicio`} testid="erro-viagem-inicio" mensagem={erroDoInicio} />
        </div>
        <div>
          <Campo
            rotulo={textos.formViagem.fim}
            valor={dataFim}
            aoMudar={setDataFim}
            testid="campo-fim"
            tipo="date"
            extras={{
              ref: campoFim,
              readOnly: salvando,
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
            aria-disabled={salvando || undefined}
            onChange={(e) => !salvando && setMembrosConvidam(e.target.checked)}
          />
          {textos.formViagem.membrosConvidam}
        </label>
      )}
      {impedimento === null ? (
        <Botao envia data-testid="salvar-viagem" ocupado={ocupado}>
          {rotuloSalvar}
        </Botao>
      ) : (
        <>
          <p role="alert" data-testid="viagem-sem-edicao" className="erro-do-campo">
            {impedimento}
          </p>
          <Botao
            tipo="suave"
            data-testid="cancelar"
            ocupado={ocupado}
            onClick={() => antesDeDescartar(texto.descartar, texto.parte)}
          >
            {textos.botoes.fechar}
          </Botao>
        </>
      )}
    </form>
  );
}
