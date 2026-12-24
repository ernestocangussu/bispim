// Busca do voo pelo código e pela data de início (F17), no formulário de reserva do computador. Nada é gravado aqui:
// "Usar estes dados" só preenche o formulário, que continua editável até Salvar.
import { useRef, useState } from 'react';
import { diasEntre } from '../shared/reserva';
import { textos } from '../shared/textos';
import { normalizarNumeroDoVoo, SITE_AERODATABOX, type PontaDoVoo, type VooEncontrado } from '../shared/transporte';
import { buscarVoo, ErroApi, mensagemDe } from './api';
import { Botao } from './ui';

const tv = textos.reservas.form.voo;

type CodigoDeErro = keyof typeof tv.erros;

/** Sigla do aeroporto, ou o nome se não houver sigla. */
export const siglaDaPonta = (p: PontaDoVoo) => p.iata ?? p.aeroporto;

/** "AB 1234 · GRU 22:00 → LHR 13:40 +1": o resumo do cartão. */
export function resumoDoVoo(v: VooEncontrado): string {
  const ponta = (p: PontaDoVoo) => (p.local ? `${siglaDaPonta(p)} ${p.local.slice(11, 16)}` : siglaDaPonta(p));
  let trajeto = ponta(v.partida);
  if (v.chegada) {
    trajeto += ` → ${ponta(v.chegada)}`;
    if (v.partida.local && v.chegada.local) {
      const dias = diasEntre(v.partida.local, v.chegada.local);
      if (dias !== 0) trajeto += ` ${dias > 0 ? '+' : ''}${dias}`;
    }
  }
  return `${v.numero} · ${trajeto}`;
}

/** Atribuição exigida pelos termos da AeroDataBox: link visível, sem `noreferrer`. */
export function AtribuicaoDoVoo() {
  return (
    <p className="mini" data-testid="atribuicao-voo">
      {`${tv.atribuicao} `}
      <a href={SITE_AERODATABOX} target="_blank" rel="noopener">
        {tv.aeroDataBox}
      </a>
    </p>
  );
}

interface Props {
  conta: string;
  /** Texto do campo do número, como está. */
  numero: string;
  /** Data de início (`AAAA-MM-DD`), ou vazia. */
  data: string;
  /** Por que a data não serve para esta viagem (I09); null: serve. */
  foraDaViagem: string | null;
  /** A reserva está sendo salva: os campos não mudam. */
  travada: boolean;
  aoUsar: (voo: VooEncontrado, data: string) => void;
}

export function BuscaDeVoo({ conta, numero, data, foraDaViagem, travada, aoUsar }: Props) {
  const [buscando, setBuscando] = useState(false);
  const [achados, setAchados] = useState<{ voos: VooEncontrado[]; data: string } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [usado, setUsado] = useState(false);
  // Só a resposta da última busca vale.
  const ultima = useRef(0);

  async function buscar() {
    const pedido = ++ultima.current;
    setAchados(null);
    setUsado(false);
    const normalizado = normalizarNumeroDoVoo(numero);
    if (!normalizado) {
      setErro(comSaida(numero.trim() ? tv.erros.numero_invalido : tv.semNumero));
      return;
    }
    if (!data) {
      setErro(comSaida(tv.semData));
      return;
    }
    // Sem gastar uma busca. À mão, a data também não valeria.
    if (foraDaViagem) {
      setErro(foraDaViagem);
      return;
    }
    setErro(null);
    setBuscando(true);
    try {
      const resposta = await buscarVoo(conta, normalizado, data);
      if (pedido !== ultima.current) return;
      setAchados({ voos: resposta.voos, data });
    } catch (e) {
      if (pedido !== ultima.current) return;
      setErro(comSaida(mensagemDoErro(e)));
    } finally {
      if (pedido === ultima.current) setBuscando(false);
    }
  }

  return (
    <div className="pilha-curta">
      <div className="acoes">
        <Botao tipo="suave" curto data-testid="buscar-voo" ocupado={buscando} onClick={() => void buscar()}>
          {buscando ? tv.buscando : tv.buscar}
        </Botao>
      </div>
      {erro && (
        <p role="alert" data-testid="erro-busca-voo" className="erro-do-campo">
          {erro}
        </p>
      )}
      {achados && achados.voos.length > 0 && (
        <div className="pilha-curta">
          {achados.voos.length > 1 && <p className="mini">{tv.escolha}</p>}
          {achados.voos.map((v, n) => (
            <div key={n} className="cartao acoes" data-testid={`voo-encontrado-${n}`}>
              <span>{resumoDoVoo(v)}</span>
              <Botao
                tipo="suave"
                curto
                data-testid={`usar-voo-${n}`}
                ocupado={travada}
                onClick={() => {
                  aoUsar(v, achados.data);
                  setUsado(true);
                }}
              >
                {tv.usar}
              </Botao>
            </div>
          ))}
          {usado && (
            <p role="status" className="mini">
              {tv.usado}
            </p>
          )}
          <AtribuicaoDoVoo />
        </div>
      )}
    </div>
  );
}

const comSaida = (mensagem: string) => `${mensagem} ${tv.preencherAMao}`;

function mensagemDoErro(e: unknown): string {
  if (e instanceof ErroApi) {
    // O 429 chega sem o corpo lido; nesta rota ele é sempre o limite de buscas.
    if (e.status === 429) return tv.erros.muitas_buscas;
    if (e.codigo && Object.hasOwn(tv.erros, e.codigo)) return tv.erros[e.codigo as CodigoDeErro];
    if (e.status >= 500) return tv.erros.busca_indisponivel;
  }
  return mensagemDe(e);
}
