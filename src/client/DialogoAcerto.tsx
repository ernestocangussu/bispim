import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { Moeda } from '../shared/gasto';
import { textos } from '../shared/textos';
import type { NovoAcerto } from './api';
import { Camada, Confirmacao } from './camadas';
import { dinheiro, fraseDoSaldo, lerValor, passaDoMaximo, valorNoCampo } from './gastos';
import { antesDeDescartar, useTextoAberto, type FaseDoTexto } from './guarda';
import { Botao, Campo, comEnter, ErroDoCampo } from './ui';
import { useTeclado } from './useTeclado';

const t = textos.gastos;
const tp = t.pagamento;
const PARTE = 'acerto';

/** Quem devia, a quem e quanto, na hora em que a folha abriu. Não muda com ela aberta: o servidor confere. */
export interface DividaDoPar {
  de: string;
  para: string;
  divida: number;
  moeda: Moeda;
}

interface Props extends DividaDoPar {
  conta: string;
  /** No `/admin`, Enter no valor faz o mesmo que o botão. */
  noComputador: boolean;
  /** A outra pessoa. */
  nome: string;
  ocupado: boolean;
  /** Passaram os 10 s do salvamento: a pessoa já pode fechar. */
  liberado: boolean;
  espera: string | null;
  aoMarcar: (novo: NovoAcerto) => Promise<void>;
  aoFechar: () => void;
  aoLimparErro: () => void;
}

/** Marcar um pagamento entre duas pessoas (F05, PR 2): abre com o valor da dívida, e pergunta antes de gravar. */
export function DialogoAcerto({
  de,
  para,
  divida,
  moeda,
  conta,
  noComputador,
  nome,
  ocupado,
  liberado,
  espera,
  aoMarcar,
  aoFechar,
  aoLimparErro,
}: Props) {
  const id = useId();
  const raiz = useRef<HTMLDivElement>(null);
  useTeclado();
  // Vai com o pedido: repetir depois de uma resposta perdida não marca duas vezes.
  const [idDoAcerto] = useState(() => crypto.randomUUID() as string);
  const [inicial] = useState(() => valorNoCampo(divida));
  const [texto, setTexto] = useState(inicial);
  const [erro, setErro] = useState<string | null>(null);
  /** O valor na pergunta. */
  const [confirmando, setConfirmando] = useState<number | null>(null);

  const fase = useRef<FaseDoTexto>('aberto');
  const salvando = ocupado && !liberado;
  useLayoutEffect(() => {
    // O salvamento não terminou a tempo: fechar volta a perguntar.
    if (liberado && fase.current === 'salvando') fase.current = 'aberto';
  }, [liberado]);
  const mudou = texto !== inicial;
  useTextoAberto(
    { parte: PARTE, onde: tp.onde, fase, continuaEm: () => false, descartar: aoFechar, alterado: mudou },
    raiz,
    salvando,
  );

  const euPago = de === conta;
  /** O saldo de quem usa, se `de` deve `valor`. */
  const frase = (valor: number) => fraseDoSaldo(euPago ? -valor : valor, nome, moeda);

  function perguntar() {
    if (ocupado) return;
    const valor = lerValor(texto);
    aoLimparErro();
    if (valor === null) {
      setErro(passaDoMaximo(texto) ? t.form.valorAlto : t.form.valorInvalido);
      raiz.current?.querySelector('input')?.focus();
      return;
    }
    setConfirmando(valor);
  }

  async function marcar(valor: number) {
    if (ocupado) return;
    fase.current = 'salvando';
    await aoMarcar({ id: idDoAcerto, de, para, valor, dividaVista: divida, moedaVista: moeda });
    // Se a folha continua aberta, a mensagem dela diz por quê.
    if (fase.current === 'salvando') fase.current = 'aberto';
    setConfirmando(null);
  }

  return (
    <>
      <Camada
        tipo="folha"
        titulo={tp.marcar}
        testid="dialogo-acerto"
        alca
        pergunta={mudou}
        travada={salvando}
        foraFecha={false}
        espera={espera}
        aoFechar={() => antesDeDescartar(aoFechar, PARTE)}
        pe={
          <Botao data-testid="salvar-acerto" ocupado={ocupado} onClick={perguntar}>
            {tp.marcar}
          </Botao>
        }
      >
        <div ref={raiz} className="pilha">
          <p data-testid="acerto-divida" className="titulo-secao">
            {frase(divida)}
          </p>
          <div className="campo-valor">
            <Campo
              rotulo={tp.valor(t.moedas[moeda])}
              valor={texto}
              aoMudar={(novo) => {
                setTexto(novo);
                setErro(null);
              }}
              testid="acerto-valor"
              aoTeclar={noComputador ? comEnter(perguntar) : undefined}
              extras={{
                readOnly: ocupado,
                inputMode: 'decimal',
                placeholder: '0,00',
                'aria-invalid': erro !== null,
                'aria-describedby': erro ? `${id}-erro` : undefined,
              }}
            />
            <ErroDoCampo id={`${id}-erro`} testid="erro-acerto-valor" mensagem={erro} />
          </div>
          <p className="leve">{tp.soRegistra}</p>
        </div>
      </Camada>

      {confirmando !== null && (
        <Confirmacao
          titulo={tp.confirmar(dinheiro(confirmando, moeda))}
          texto={[
            euPago
              ? tp.vocePagou(dinheiro(confirmando, moeda), nome)
              : tp.pagouAVoce(nome, dinheiro(confirmando, moeda)),
            tp.depois(frase(divida - confirmando)),
          ].join(' ')}
          rotulo={tp.botaoMarcar}
          perigo={false}
          ocupado={ocupado}
          liberada={liberado}
          espera={espera}
          aoConfirmar={() => void marcar(confirmando)}
          aoCancelar={() => setConfirmando(null)}
        />
      )}
    </>
  );
}
