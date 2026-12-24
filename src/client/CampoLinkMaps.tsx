// Campo do link do Google Maps, igual em todo formulário que o usa: confere o link, troca o link curto pelo longo e põe
// o nome do lugar no campo do nome (F08). O estado fica no hook, e não no componente: ele continua valendo enquanto o
// formulário esconde o campo.
import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { cortarTexto } from '../shared/reserva';
import { lerLinkCurto, lerLinkDoMaps, type regraDoLink } from '../shared/rota-maps';
import { textos } from '../shared/textos';
import { lerLinkLongo } from './api';
import { Icone } from './icones';

const t = textos.reservas.form;

/** Link curto digitado: só é lido depois deste tempo sem mudança no campo (F08, PR 2, C21). Colado, é lido na hora. */
const ESPERA_DO_LINK_MS = 400;

/** Recusas da API que são do campo do link: a mensagem fica nele, e não no erro geral. */
const RECUSAS_DO_LINK = [
  'link_obrigatorio',
  'link_invalido',
  'link_curto',
  'link_sem_lugar',
  'link_nao_usado',
] as const satisfies readonly (keyof typeof textos.errosApi)[];
type RecusaDoLink = (typeof RECUSAS_DO_LINK)[number];

type RegraDoLink = ReturnType<typeof regraDoLink>;

/** Nome do lugar no link, no tamanho do campo do nome: vazio se o link só tem o ponto; null se o link não serve.
 * No lugar escolhido na busca (F08, PR 2), o nome é o trecho antes da primeira vírgula. */
function nomeNoLink(link: string, max: number): string | null {
  const lido = lerLinkDoMaps(link);
  return 'erro' in lido ? null : cortarTexto(lido.nome ?? '', max);
}

interface Opcoes {
  /** Conta que a tela mostra (vai no `X-Conta` da leitura do link curto). */
  conta: string;
  /** Link com que o formulário abre. */
  inicial: string;
  regra: RegraDoLink;
  /** Campo que recebe o nome do lugar: o texto de agora, o tamanho máximo e como mudá-lo. */
  nome: string;
  nomeMax: number;
  aoLerNome: (nome: string) => void;
  /** Mensagem do campo obrigatório vazio, se a das reservas não serve. */
  avisoSemLink?: string;
}

/** O que valia no campo quando o formulário foi enviado, para tratar a resposta da API. */
export interface EnvioDoLink {
  /** O link ou a regra mudou depois do envio. */
  mudou: () => boolean;
  /** Mostra a recusa no campo, com o foco nele. false: não é do link, ou não cabe no campo, e vale o erro geral. */
  recusar: (codigo: string | null) => boolean;
}

export interface LinkMaps {
  /** O campo como está, mesmo com um link que não serve ou com a regra que o esconde. */
  texto: string;
  /** Link a gravar, aparado; null se está vazio ou se a regra não usa link. */
  link: string | null;
  /** Falta ler o link curto: não dá para salvar. */
  faltaLer: boolean;
  /** O link não pode ser salvo como está. */
  temProblema: boolean;
  focar: () => void;
  /** Ao tentar salvar: passa a cobrar o link obrigatório e tira a recusa anterior. */
  cobrar: () => void;
  registrarEnvio: () => EnvioDoLink;
  /** O formulário trocou o que decide a regra (o tipo da reserva), mesmo que a regra nova seja igual. */
  trocarRegra: (nova: RegraDoLink) => void;
  /** Só para o `CampoLinkMaps`. */
  campo: {
    ref: RefObject<HTMLInputElement | null>;
    texto: string;
    regra: RegraDoLink;
    lido: ReturnType<typeof lerLinkDoMaps> | null;
    erro: string | null;
    lendo: boolean;
    mudar: (novo: string, colado: boolean) => void;
  };
}

export function useLinkMaps({ conta, inicial, regra, nome, nomeMax, aoLerNome, avisoSemLink }: Opcoes): LinkMaps {
  // A regra e o nome de agora, para a resposta do link curto, que chega depois deste desenho.
  const regraAtual = useRef(regra);
  regraAtual.current = regra;
  const nomeAtual = useRef(nome);
  nomeAtual.current = nome;
  const [texto, setTexto] = useState(inicial);
  // Salvar sem o link obrigatório cobra o campo; antes disso, um formulário em branco não mostra erro.
  const [cobrado, setCobrado] = useState(false);
  // Recusa da API para o link e a regra enviados: some quando um dos dois muda.
  const [recusa, setRecusa] = useState<RecusaDoLink | null>(null);
  // Conta as mudanças de link e de regra: os campos continuam livres enquanto a resposta não chega.
  const mudancas = useRef(0);
  const campo = useRef<HTMLInputElement>(null);
  // Nome que o link pôs no campo do nome: trocar o link o troca também, se a pessoa não mexeu nele.
  const nomeDoLink = useRef(nomeNoLink(texto, nomeMax));
  // Link curto lido com uma regra que não usa link (C22): o nome só é preenchido na volta a uma que usa.
  const nomePendente = useRef(false);
  // Link curto (F08, PR 2): o servidor o troca pelo link longo. Só a resposta do texto atual do campo vale.
  // 'esperando': a pessoa ainda pode estar digitando, e o pedido não saiu.
  const [leituraAberta, setLeituraAberta] = useState<'esperando' | 'lendo' | null>(null);
  const [ilegivel, setIlegivel] = useState(false);
  const leitura = useRef(0);
  const espera = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Formulário fechado: a leitura em espera não sai, e a resposta que faltava é descartada.
  useEffect(
    () => () => {
      clearTimeout(espera.current);
      leitura.current += 1;
    },
    [],
  );

  const limpo = regra === 'nao_usa' ? '' : texto.trim();
  const lido = limpo ? lerLinkDoMaps(limpo) : null;
  const problema = lido ? ('erro' in lido ? lido.erro : null) : regra === 'obrigatorio' ? 'link_obrigatorio' : null;
  // Até o link curto ser lido, não dá para salvar e o campo não mostra erro; se a leitura falhou, vale a mensagem dela.
  const faltaLer = leituraAberta !== null && regra !== 'nao_usa';
  const codigoDoErro = faltaLer
    ? null
    : ilegivel
      ? 'link_curto_indisponivel'
      : problema && (lido || cobrado)
        ? problema
        : recusa;

  function esquecerRecusa() {
    mudancas.current++;
    setRecusa(null);
  }

  /** Preenche o campo do nome com o do link, se estiver vazio ou ainda for o nome do link anterior. */
  function preencherNome(link: string) {
    const novo = nomeNoLink(link, nomeMax);
    const atual = nomeAtual.current;
    if (novo === null || (atual.trim() && atual !== nomeDoLink.current)) return;
    nomeDoLink.current = novo;
    nomeAtual.current = novo;
    aoLerNome(novo);
  }

  function mudar(novo: string, colado: boolean) {
    esquecerRecusa();
    setTexto(novo);
    setIlegivel(false);
    // Qualquer mudança no campo cancela a espera e descarta a resposta de uma leitura anterior.
    clearTimeout(espera.current);
    leitura.current += 1;
    const curto = novo.trim();
    if (!lerLinkCurto(curto)) {
      setLeituraAberta(null);
      preencherNome(novo);
      return;
    }
    if (colado) {
      seguir(curto);
      return;
    }
    setLeituraAberta('esperando');
    espera.current = setTimeout(() => seguir(curto), ESPERA_DO_LINK_MS);
  }

  /** Pede ao servidor o link longo do link curto que está no campo. */
  function seguir(curto: string) {
    const desta = leitura.current;
    setLeituraAberta('lendo');
    lerLinkLongo(conta, curto).then(
      ({ link }) => {
        if (desta !== leitura.current) return;
        setLeituraAberta(null);
        // O campo passa a mostrar o link longo, lido como um colado da barra do navegador.
        setTexto(link);
        if (regraAtual.current === 'nao_usa') {
          // C22: a pessoa trocou para um voo, por exemplo: o nome do lugar não é a partida dele.
          nomePendente.current = true;
          return;
        }
        esquecerRecusa();
        preencherNome(link);
      },
      () => {
        if (desta !== leitura.current) return;
        setLeituraAberta(null);
        setIlegivel(true);
        campo.current?.focus();
      },
    );
  }

  return {
    texto,
    link: limpo || null,
    faltaLer,
    temProblema: problema !== null,
    focar: () => campo.current?.focus(),
    cobrar: () => {
      setCobrado(true);
      setRecusa(null);
    },
    registrarEnvio: () => {
      const enviadas = mudancas.current;
      const mudou = () => mudancas.current !== enviadas;
      return {
        mudou,
        recusar: (codigo) => {
          const doLink = RECUSAS_DO_LINK.find((c) => c === codigo);
          // Sem o campo na tela, ou com o link ou a regra já trocados, a mensagem no campo não valeria.
          if (!doLink || !campo.current || mudou()) return false;
          setRecusa(doLink);
          campo.current.focus();
          return true;
        },
      };
    },
    trocarRegra: (nova) => {
      esquecerRecusa();
      if (nomePendente.current && nova !== 'nao_usa') {
        nomePendente.current = false;
        preencherNome(texto);
      }
    },
    campo: {
      ref: campo,
      texto,
      regra,
      lido,
      erro:
        codigoDoErro === 'link_obrigatorio' && avisoSemLink
          ? avisoSemLink
          : codigoDoErro && textos.errosApi[codigoDoErro],
      lendo: faltaLer && leituraAberta === 'lendo',
      mudar,
    },
  };
}

interface Props {
  estado: LinkMaps;
  /** `data-testid` de cada parte: dois formulários podem estar montados ao mesmo tempo. */
  testids: { campo: string; erro: string; lendo: string; lido: string };
  /** O formulário está sendo salvo: o campo não aceita digitação. */
  travado?: boolean;
}

export function CampoLinkMaps({ estado, testids, travado = false }: Props) {
  const id = useId();
  const { ref, texto, regra, lido, erro, lendo, mudar } = estado.campo;
  return (
    <div>
      <label className="campo">
        <span>{regra === 'opcional' ? t.mapsLinkOpcional : t.mapsLink}</span>
        <input
          ref={ref}
          type="url"
          data-testid={testids.campo}
          value={texto}
          autoComplete="off"
          readOnly={travado}
          aria-required={regra === 'obrigatorio'}
          aria-invalid={erro !== null}
          aria-busy={lendo || undefined}
          aria-describedby={`${erro ? `${id}-erro ` : ''}${lendo ? `${id}-lendo ` : ''}${id}-ajuda`}
          // onInput, e não onChange: colar o mesmo texto não muda o valor, e o React não chama o onChange.
          onInput={(e) => mudar(e.currentTarget.value, (e.nativeEvent as InputEvent).inputType === 'insertFromPaste')}
        />
      </label>
      <div className="notas-do-campo">
        <p id={`${id}-ajuda`} className="mini">
          {t.mapsLinkAjuda}
        </p>
        {erro && (
          <p id={`${id}-erro`} role="alert" data-testid={testids.erro} className="erro-do-campo">
            {erro}
          </p>
        )}
        {lendo && (
          <p id={`${id}-lendo`} role="status" data-testid={testids.lendo} className="mini">
            {t.lendoLink}
          </p>
        )}
        {lido && !('erro' in lido) && !erro && !lendo && (
          <p role="status" data-testid={testids.lido} className="lugar-lido">
            <Icone nome="check" />
            <span>{lido.nome ? t.lugarLido(lido.nome) : t.pontoLido}</span>
          </p>
        )}
      </div>
    </div>
  );
}
