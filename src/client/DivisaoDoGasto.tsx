// Quem divide o gasto e quanto cabe a cada um (F05, PR 5): por igual ou por valores. Só desenha: as contas são de
// DialogoGasto.tsx.
import type { KeyboardEvent, ReactNode } from 'react';
import type { Moeda } from '../shared/gasto';
import { textos } from '../shared/textos';
import { dinheiro } from './gastos';
import { Botao } from './ui';

const t = textos.gastos;
const tf = t.form;

interface Linha {
  id: string;
  /** Com "(você)", se for quem usa. */
  nome: string;
  marcada: boolean;
  /** Saiu da viagem com a folha aberta. */
  saiu: boolean;
}

interface Props {
  linhas: Linha[];
  /** null: uma pessoa só, sem o que escolher. */
  modo: 'igual' | 'valores' | null;
  /** O que está em cada campo, na moeda paga; null: por igual, ou com as partes já gravadas. */
  campos: Record<string, string> | null;
  moeda: Moeda;
  /** Quanto cabe a cada um, na moeda do grupo; null enquanto a divisão não fecha. */
  partes: Record<string, number> | null;
  moedaTotal: Moeda;
  /** Quem está em branco e divide o resto. */
  resto: string[];
  /** Os campos que não valem, ou o que recebe o foco se a divisão não fecha. */
  confira: string[];
  /** A pessoa tentou salvar, e o erro está embaixo. */
  idDoErro: string | null;
  somenteLeitura: boolean;
  ocupado: boolean;
  aoMudarModo: (porValores: boolean) => void;
  aoMarcar: (id: string) => void;
  aoDigitar: (id: string, texto: string) => void;
  aoTeclar?: (e: KeyboardEvent<HTMLInputElement>) => void;
  /** Embaixo da lista: a situação, os botões e o erro. */
  children: ReactNode;
}

export function DivisaoDoGasto({
  linhas,
  modo,
  campos,
  moeda,
  partes,
  moedaTotal,
  resto,
  confira,
  idDoErro,
  somenteLeitura,
  ocupado,
  aoMudarModo,
  aoMarcar,
  aoDigitar,
  aoTeclar,
  children,
}: Props) {
  const parteDe = (id: string) =>
    partes &&
    Object.hasOwn(partes, id) && (
      <>
        <span data-testid={`gasto-parte-final-${id}`}>{dinheiro(partes[id]!, moedaTotal)}</span>
        {resto.includes(id) && ` ${tf.doResto}`}
      </>
    );
  return (
    <div data-campo="divisao" className="pilha-curta divisao-do-gasto">
      {modo && (
        <div role="group" aria-label={tf.comoDividir} className="filtros moedas">
          {(['igual', 'valores'] as const).map((m) => (
            <button
              key={m}
              type="button"
              tabIndex={0}
              data-testid={`divisao-${m}`}
              aria-pressed={m === modo}
              aria-disabled={ocupado || undefined}
              onClick={() => !ocupado && aoMudarModo(m === 'valores')}
            >
              {m === 'igual' ? tf.porIgual : tf.porValores}
            </button>
          ))}
        </div>
      )}
      <div className="grupo pessoas-do-gasto">
        {linhas.map(({ id, nome, marcada, saiu }) => {
          const comCampo = campos !== null && marcada;
          return (
            <div key={id} className="linha-da-divisao">
              <div className="quem-divide">
                <label className="opcao">
                  <input
                    type="checkbox"
                    data-testid={`gasto-pessoa-${id}`}
                    data-saiu={saiu || undefined}
                    checked={marcada}
                    aria-disabled={ocupado || undefined}
                    onChange={() => !ocupado && aoMarcar(id)}
                  />
                  <span>{nome}</span>
                </label>
                {comCampo && <span className="leve parte-final">{parteDe(id)}</span>}
              </div>
              {comCampo ? (
                <span className="campo parte-digitada">
                  <span aria-hidden="true">{t.simbolos[moeda].trim()}</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder={tf.emBranco}
                    data-testid={`gasto-parte-${id}`}
                    data-confira={confira.includes(id) || undefined}
                    aria-label={tf.parteDe(nome, t.moedas[moeda])}
                    aria-invalid={idDoErro !== null && confira.includes(id)}
                    aria-describedby={idDoErro ?? undefined}
                    // A parte de quem saiu fica como está até a pessoa o desmarcar.
                    readOnly={somenteLeitura || saiu}
                    value={campos[id] ?? ''}
                    onChange={(e) => aoDigitar(id, e.target.value)}
                    onKeyDown={aoTeclar}
                  />
                </span>
              ) : (
                <span className="leve parte-final">{parteDe(id)}</span>
              )}
            </div>
          );
        })}
      </div>
      {children}
    </div>
  );
}

/** Um botão embaixo da lista. */
export const BotaoDaDivisao = ({
  testid,
  ocupado,
  aoTocar,
  children,
  ...resto
}: {
  testid: string;
  ocupado: boolean;
  aoTocar: () => void;
  children: ReactNode;
  'data-confira'?: boolean;
}) => (
  <Botao {...resto} tipo="suave" curto className="self-start" data-testid={testid} ocupado={ocupado} onClick={aoTocar}>
    {children}
  </Botao>
);
