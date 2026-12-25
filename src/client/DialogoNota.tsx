import { useId, useLayoutEffect, useRef, useState } from 'react';
import { conferirNota } from '../shared/lugar';
import { textos } from '../shared/textos';
import type { Lugar } from './api';
import { Camada } from './camadas';
import { antesDeDescartar, useTextoAberto, type FaseDoTexto, type TextoAberto } from './guarda';
import { restamNaNota } from './lugares';
import { Botao, ErroDoCampo } from './ui';

const t = textos.lugares.nota;
const PARTE = 'nota';
/** O contador só aparece perto do fim. */
const AVISAR_COM = 100;

/** Como terminou o salvamento, no que o diálogo precisa saber. As outras falhas aparecem na mensagem de erro geral. */
export type FimDaNota =
  | 'salva'
  /** Outra pessoa gravou antes: a nota de agora (null: apagada). */
  | { atual: string | null }
  /** A recusa é do que está escrito. */
  | { noCampo: string };

interface Props {
  /** O lugar como estava ao abrir: uma releitura não muda o texto nem a nota de partida. */
  lugar: Lugar;
  /** Alguém excluiu o lugar: sem Salvar, com o texto à vista para copiar. */
  sumiu: boolean;
  ocupado: boolean;
  continuaEm: TextoAberto['continuaEm'];
  /** Grava `nota` se a do banco ainda é `antes`. */
  aoSalvar: (nota: string | null, antes: string | null, responder: (fim: FimDaNota) => void) => Promise<void>;
  aoFechar: () => void;
  aoLimparErro: () => void;
}

/** Escrever, mudar ou apagar a nota de um lugar (F10, PR 6). O texto só sai da tela salvo ou descartado pela pessoa. */
export function DialogoNota({ lugar, sumiu, ocupado, continuaEm, aoSalvar, aoFechar, aoLimparErro }: Props) {
  const id = useId();
  const [inicial] = useState(lugar.nota ?? '');
  const [texto, setTexto] = useState(inicial);
  const [erro, setErro] = useState<string | null>(null);
  const [conflito, setConflito] = useState<{ atual: string | null } | null>(null);
  const raiz = useRef<HTMLDivElement>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  const aviso = useRef<HTMLDivElement>(null);
  const fase = useRef<FaseDoTexto>('aberto');
  useTextoAberto(
    { parte: PARTE, onde: t.onde(lugar.nome), fase, continuaEm, descartar: aoFechar, alterado: texto !== inicial },
    raiz,
    ocupado,
  );

  // A nota da outra pessoa entra acima do campo: com o corpo rolado, ela ficaria fora da vista.
  useLayoutEffect(() => {
    if (conflito) aviso.current?.scrollIntoView({ block: 'start' });
  }, [conflito]);

  const fechar = () => antesDeDescartar(aoFechar, PARTE);

  function recusar(mensagem: string) {
    setErro(mensagem);
    campo.current?.focus();
  }

  async function salvar() {
    if (ocupado) return;
    const conferida = conferirNota(texto);
    if ('problema' in conferida) {
      // A mensagem fica no campo.
      aoLimparErro();
      recusar(conferida.problema === 'longoDemais' ? textos.errosApi.nota_longa : textos.errosApi.nota_invalida);
      return;
    }
    setErro(null);
    fase.current = 'salvando';
    await aoSalvar(conferida.nota, conflito ? conflito.atual : inicial || null, (fim) => {
      if (fim === 'salva') fase.current = 'resolvido';
      else if ('atual' in fim) setConflito(fim);
      else recusar(fim.noCampo);
    });
    if (fase.current === 'salvando') fase.current = 'aberto';
  }

  const restam = restamNaNota(texto);
  const contador = restam === null ? t.muitoLonga : restam <= AVISAR_COM ? t.restam(restam) : null;

  return (
    <Camada
      tipo="folha"
      titulo={t.dialogo(lugar.nome)}
      testid="dialogo-nota"
      travada={ocupado}
      foraFecha={false}
      aoFechar={fechar}
      pe={
        <>
          <Botao tipo="suave" data-testid="cancelar" ocupado={ocupado} onClick={fechar}>
            {sumiu ? textos.botoes.fechar : textos.botoes.cancelar}
          </Botao>
          {!sumiu && (
            <Botao data-testid="salvar-nota" ocupado={ocupado} onClick={() => void salvar()}>
              {t.salvar}
            </Botao>
          )}
        </>
      }
    >
      <div ref={raiz} className="pilha-curta">
        {sumiu ? (
          <p role="alert" data-testid="nota-sem-lugar" className="erro-do-campo">
            {t.lugarSumiu}
          </p>
        ) : (
          conflito && (
            <div ref={aviso} className="pilha-curta">
              <p role="alert" data-testid="nota-mudou" className="erro-do-campo">
                {conflito.atual === null ? t.apagaram : t.mudaram}
              </p>
              {conflito.atual !== null && (
                <p data-testid="nota-atual" className="cartao nota-lugar">
                  {conflito.atual}
                </p>
              )}
            </div>
          )
        )}
        <div>
          <label className="campo">
            <span>{t.campo}</span>
            <textarea
              ref={campo}
              data-testid="lugar-nota"
              data-foco-inicial
              value={texto}
              readOnly={ocupado}
              rows={6}
              aria-invalid={erro !== null}
              aria-describedby={`${id}-restam ${id}-erro`}
              onChange={(e) => {
                setTexto(e.target.value);
                setErro(null);
              }}
            />
          </label>
          <p id={`${id}-restam`} data-testid={contador ? 'nota-restam' : undefined} className="mini nota-restam">
            {contador}
          </p>
          <ErroDoCampo id={`${id}-erro`} testid="erro-lugar-nota" mensagem={erro} />
        </div>
      </div>
    </Camada>
  );
}
