import { useId, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { DIAS_POR_LUGAR_MAX } from '../shared/lugar';
import { textos } from '../shared/textos';
import { CreditoOsm } from './CreditoOsm';
import { diaPorExtenso, diaPorExtensoComAno, formatarData } from './datas';
import { diasDaViagem, foraDaViagem, type Periodo } from './lugares';
import { Botao, Campo, seletorDe, useFoco } from './ui';

const t = textos.lugares.escolha;

/** O que o formulário ou o diálogo pede ao salvar. */
export interface AcoesDosDias {
  /** false: há uma data digitada, inteira ou pela metade, e não acrescentada; a mensagem e o foco já estão no campo. */
  conferir: () => boolean;
}

interface Props {
  ref?: Ref<AcoesDosDias>;
  viagem: Periodo;
  escolhidos: string[];
  /** Dias que o lugar já tem: continuam na lista mesmo fora das datas da viagem. */
  doLugar?: string[];
  /** O lugar fecha neste dia: a caixa avisa, e continua dando para marcar. */
  fechaEm?: (dia: string) => boolean;
  testid?: string;
  /** O formulário está sendo salvo: nada muda. */
  travado?: boolean;
  /** Recebe a lista nova, em ordem. */
  aoMudar: (dias: string[]) => void;
  /** A data que está no campo e ainda não foi acrescentada; vazia se não há. */
  aoMudarPendente?: (data: string) => void;
}

/**
 * Os dias de um lugar: uma caixa por dia da viagem ou, numa viagem longa, um campo de data com a lista dos escolhidos.
 */
export function EscolhaDeDias({
  ref,
  viagem,
  escolhidos,
  doLugar = [],
  fechaEm,
  testid,
  travado = false,
  aoMudar,
  aoMudarPendente,
}: Props) {
  const id = useId();
  const raiz = useRef<HTMLFieldSetElement>(null);
  const pedirFoco = useFoco(raiz);
  const [data, setData] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const daViagem = diasDaViagem(viagem);
  /** Uma caixa por dia; null na viagem longa, que não as tem. */
  const caixas = daViagem && [...new Set([...daViagem, ...doLugar, ...escolhidos])].sort();
  const cheio = escolhidos.length >= DIAS_POR_LUGAR_MAX;
  const por = (dia: string) => aoMudar([...new Set([...escolhidos, dia])].sort());
  const tirar = (dia: string) => aoMudar(escolhidos.filter((d) => d !== dia));
  const nomeDo = (dia: string, nome: string) => (foraDaViagem(dia, viagem) ? t.foraDaViagem(nome) : nome);

  // Sem o campo na tela, não há data pendente.
  const pendente = daViagem || cheio ? '' : data;
  const avisarPendente = useRef(aoMudarPendente);
  avisarPendente.current = aoMudarPendente;
  useLayoutEffect(() => avisarPendente.current?.(pendente), [pendente]);

  const campoDaData = () => raiz.current?.querySelector<HTMLInputElement>(seletorDe('lugar-novo-dia'));
  /** O valor de uma data pela metade é vazio: só o campo sabe dela. */
  const pelaMetade = () => campoDaData()?.validity.badInput ?? false;
  /** A data foi completada ou apagada. Apagar o que sobrou não muda o valor: quem avisa é a tecla ou a saída do campo. */
  function reconferir() {
    if (erro === textos.reservas.form.pelaMetade && !pelaMetade()) setErro(null);
  }

  useImperativeHandle(ref, () => ({
    conferir: () => {
      const metade = pelaMetade();
      if (!pendente && !metade) return true;
      setErro(metade ? textos.reservas.form.pelaMetade : t.pendente);
      campoDaData()?.focus();
      return false;
    },
  }));

  function acrescentar() {
    if (travado) return;
    const problema = !data
      ? pelaMetade()
        ? textos.reservas.form.pelaMetade
        : t.semData
      : foraDaViagem(data, viagem) && !doLugar.includes(data)
        ? t.foraDasDatas(formatarData(viagem.dataInicio), formatarData(viagem.dataFim))
        : escolhidos.includes(data)
          ? t.jaEscolhido
          : null;
    setErro(problema);
    if (!problema) {
      por(data);
      setData('');
    }
    // Com 60 dias, o campo sai da tela.
    pedirFoco([seletorDe('lugar-novo-dia'), seletorDe(`tirar-dia-${data}`)], true);
  }

  return (
    <fieldset ref={raiz} data-testid={testid} className="pilha-curta">
      <legend className="font-semibold">{t.dias}</legend>
      {escolhidos.length === 0 && <p className="mini">{t.nenhum}</p>}
      {cheio && (
        <p role="status" data-testid="limite-de-dias" className="mini">
          {t.limite}
        </p>
      )}
      {caixas ? (
        <div className="dias-da-viagem">
          {caixas.map((dia) => {
            const marcado = escolhidos.includes(dia);
            return (
              <label key={dia} className="opcao">
                <input
                  type="checkbox"
                  data-testid={`dia-opcao-${dia}`}
                  checked={marcado}
                  disabled={cheio && !marcado}
                  // O Safari do Mac não leva o Tab a caixas de marcar por padrão.
                  tabIndex={0}
                  aria-disabled={travado || undefined}
                  onChange={(e) => !travado && (e.target.checked ? por(dia) : tirar(dia))}
                />
                <span>{nomeDo(dia, diaPorExtenso(dia))}</span>{' '}
                {fechaEm?.(dia) && <span className="dia-fechado">{t.fechado}</span>}
              </label>
            );
          })}
          {/* "fechado" vem do horário: o aviso de que ele pode mudar vai junto (F10, C57). Dentro da lista, que já rola:
              fora dela, com letra grande, o diálogo inteiro rolaria mais. */}
          {fechaEm && caixas.some(fechaEm) && <CreditoOsm lugares={[]} comHorario />}
        </div>
      ) : (
        <>
          {!cheio && (
            <div>
              <div className="dois-campos">
                <Campo
                  rotulo={t.data}
                  tipo="date"
                  testid="lugar-novo-dia"
                  valor={data}
                  aoMudar={(valor) => {
                    setData(valor);
                    setErro(null);
                  }}
                  aoTeclar={(e) => {
                    // Enter acrescenta o dia, sem enviar o formulário.
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    acrescentar();
                  }}
                  extras={{
                    min: viagem.dataInicio,
                    max: viagem.dataFim,
                    readOnly: travado,
                    onKeyUp: reconferir,
                    onBlur: reconferir,
                    'aria-invalid': erro !== null,
                    'aria-describedby': erro ? `${id}-erro` : undefined,
                  }}
                />
                <Botao tipo="suave" curto data-testid="acrescentar-dia" ocupado={travado} onClick={acrescentar}>
                  {t.acrescentar}
                </Botao>
              </div>
              {erro && (
                <div className="notas-do-campo">
                  <p id={`${id}-erro`} role="alert" data-testid="erro-lugar-dia" className="erro-do-campo">
                    {erro}
                  </p>
                </div>
              )}
            </div>
          )}
          <ul className="dias-da-viagem">
            {escolhidos.map((dia) => {
              const nome = nomeDo(dia, diaPorExtensoComAno(dia));
              return (
                <li key={dia} data-testid={`dia-escolhido-${dia}`} className="dia-escolhido">
                  <span>{nome}</span>
                  <Botao
                    tipo="suave"
                    curto
                    data-testid={`tirar-dia-${dia}`}
                    aria-label={t.tirarO(nome)}
                    ocupado={travado}
                    onClick={() => {
                      tirar(dia);
                      pedirFoco([seletorDe('lugar-novo-dia')], true);
                    }}
                  >
                    {t.tirar}
                  </Botao>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </fieldset>
  );
}
