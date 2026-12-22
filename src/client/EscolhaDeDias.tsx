import { useRef, useState } from 'react';
import { DIAS_POR_LUGAR_MAX } from '../shared/lugar';
import { textos } from '../shared/textos';
import { diaPorExtenso, diaPorExtensoComAno, formatarData } from './datas';
import { diasDaViagem, foraDaViagem, type Periodo } from './lugares';
import { Botao, Campo, seletorDe, useFoco } from './ui';

const t = textos.lugares.escolha;

interface Props {
  viagem: Periodo;
  escolhidos: string[];
  /** Dias que o lugar já tem: continuam na lista mesmo fora das datas da viagem. */
  doLugar?: string[];
  testid?: string;
  /** Recebe a lista nova, em ordem. */
  aoMudar: (dias: string[]) => void;
}

/**
 * Os dias de um lugar: uma caixa por dia da viagem ou, numa viagem longa, um campo de data com a lista dos escolhidos.
 */
export function EscolhaDeDias({ viagem, escolhidos, doLugar = [], testid, aoMudar }: Props) {
  const raiz = useRef<HTMLFieldSetElement>(null);
  const pedirFoco = useFoco(raiz);
  const [data, setData] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const daViagem = diasDaViagem(viagem);
  const cheio = escolhidos.length >= DIAS_POR_LUGAR_MAX;
  const por = (dia: string) => aoMudar([...new Set([...escolhidos, dia])].sort());
  const tirar = (dia: string) => aoMudar(escolhidos.filter((d) => d !== dia));
  const nomeDo = (dia: string, nome: string) => (foraDaViagem(dia, viagem) ? t.foraDaViagem(nome) : nome);

  function acrescentar() {
    const problema = !data
      ? t.semData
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
      {daViagem ? (
        <div className="dias-da-viagem">
          {[...new Set([...daViagem, ...doLugar, ...escolhidos])].sort().map((dia) => {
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
                  onChange={(e) => (e.target.checked ? por(dia) : tirar(dia))}
                />
                <span>{nomeDo(dia, diaPorExtenso(dia))}</span>
              </label>
            );
          })}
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
                  extras={{ min: viagem.dataInicio, max: viagem.dataFim, 'aria-invalid': erro !== null }}
                />
                <Botao tipo="suave" curto data-testid="acrescentar-dia" onClick={acrescentar}>
                  {t.acrescentar}
                </Botao>
              </div>
              {erro && (
                <div className="notas-do-campo">
                  <p role="alert" data-testid="erro-lugar-dia" className="erro-do-campo">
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
