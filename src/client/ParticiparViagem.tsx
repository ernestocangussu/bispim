import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Block, BlockTitle } from 'konsta/react';
import { textos } from '../shared/textos';
import { aceitarConvite, consultarConvite, ErroApi, mensagemDe, type ConviteDeViagem } from './api';
import { buscarUsuario, type Usuario } from './conta';
import { Botao, useMensagens, useTrava } from './ui';

interface Props {
  /** Só vive na memória e na URL: não vai para log nem armazenamento. */
  token: string;
  usuario: Usuario;
  /** A conta acabou de nascer por este convite: entra sem outro toque. */
  contaNova: boolean;
  /** Uma ação de conta (sair) está em curso. */
  ocupado: boolean;
  aoEntrar: (viagemId: string) => void;
  /** Convite do terminal: com sessão, é ignorado. */
  aoIgnorar: () => void;
  /** O convite não vale para esta conta. */
  aoRecusar: () => void;
  /**
   * A API respondeu 409 conta_mudou (P64, P69): o App relê a conta e refaz a tela. O convite sai, para não ser
   * consultado de novo nem oferecido à outra conta sem a pessoa abrir o link outra vez (sem repetir a ação).
   */
  aoMudarConta: () => void;
  /** A sessão do navegador já é de outra conta, ou acabou. */
  aoMudarSessao: (usuario: Usuario | null) => void;
  aoFechar: () => void;
}

/**
 * Convite na URL, com sessão: mostra a viagem e espera o toque em "Participar". Use `key` com a conta e o token:
 * ao trocar um deles, a tela recomeça, e a resposta de uma consulta antiga é descartada.
 */
export function ParticiparViagem(props: Props) {
  const { token, usuario, contaNova, aoFechar } = props;
  const { erro } = useMensagens();
  const { ocupado: trabalhando, rodar } = useTrava();
  const [convite, setConvite] = useState<ConviteDeViagem | null>(null);
  const [falhou, setFalhou] = useState(false);
  const vivo = useRef(true);
  // O pai passa funções novas a cada desenho; elas não devem refazer a consulta.
  const acoes = useRef(props);
  useEffect(() => {
    acoes.current = props;
  });

  const aoFalhar = useCallback(
    (e: unknown) => {
      // Sessão que acabou (401) ou conta trocada em outra aba (409, P64): quem trata é o App, que sabe se a pessoa
      // tocou em Sair (aí não é erro) e refaz a tela com a conta conectada.
      if (!vivo.current) return;
      if (e instanceof ErroApi && e.codigo === 'conta_mudou') {
        acoes.current.aoMudarConta();
        return;
      }
      if (e instanceof ErroApi && e.status === 401) return;
      if (e instanceof ErroApi && e.codigo === 'convite_invalido') {
        acoes.current.aoRecusar();
        return;
      }
      setFalhou(true);
      erro(mensagemDe(e));
    },
    [erro],
  );

  const consultar = useCallback(async () => {
    try {
      // A conta que a tela mostra vai no X-Conta (P69): se a sessão for de outra, o App refaz a tela com ela.
      const lido = await consultarConvite(usuario.id, token);
      if (!vivo.current) return;
      if (lido === null) acoes.current.aoIgnorar();
      else setConvite(lido);
    } catch (e) {
      aoFalhar(e);
    }
  }, [token, usuario.id, aoFalhar]);

  /** Repetir é seguro: se a entrada já valeu, a resposta é a mesma viagem. */
  const participar = useCallback(async () => {
    try {
      // Outra aba pode ter trocado a conta: quem entra é a pessoa que a tela mostra.
      const atual = await buscarUsuario();
      if (!vivo.current) return;
      if (atual?.id !== usuario.id) {
        acoes.current.aoMudarSessao(atual);
        return;
      }
      const { viagemId } = await aceitarConvite(usuario.id, token);
      if (vivo.current) acoes.current.aoEntrar(viagemId);
    } catch (e) {
      if (vivo.current && e instanceof ErroApi && e.codigo === 'ja_participa') {
        // Entrou por outro convite com esta tela aberta. Sem os dados na tela, a consulta os traz.
        if (convite) setConvite({ ...convite, jaParticipa: true });
        else await consultar();
        return;
      }
      aoFalhar(e);
    }
  }, [token, usuario.id, convite, consultar, aoFalhar]);

  // useLayoutEffect: a limpeza roda no mesmo commit que tira a tela. No useEffect ela vem depois do desenho, e uma
  // falha que chegasse nesse intervalo ainda mostrava mensagem (P114).
  useLayoutEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
    };
  }, []);

  // O pedido continua no useEffect: antes disso, o App ainda não registrou o ouvinte da sessão.
  useEffect(() => {
    void rodar(contaNova ? participar : consultar);
    // Só ao abrir: a `key` recomeça a tela quando a conta ou o convite mudam.
  }, []);

  function tocar(acao: () => Promise<void>) {
    void rodar(async () => {
      erro(null);
      await acao();
    });
  }

  const ocupado = trabalhando || props.ocupado;
  const semConvite = convite === null;
  const naoConfirmou = contaNova && falhou && !convite?.jaParticipa;

  return (
    <>
      {(convite || naoConfirmou) && <BlockTitle>{textos.participar.titulo}</BlockTitle>}
      {convite && (
        <Block className="space-y-2">
          <h1 data-testid="convite-viagem" className="text-2xl font-semibold break-words">
            {convite.viagem}
          </h1>
          <p data-testid="convidado-por" className="text-base break-words">
            {textos.participar.convidadoPor(convite.convidadoPor)}
          </p>
          {convite.jaParticipa && (
            <p data-testid="ja-participa" role="status" className="text-base font-semibold">
              {textos.errosApi.ja_participa}
            </p>
          )}
        </Block>
      )}
      {naoConfirmou && (
        <Block>
          <p data-testid="fora-da-viagem" role="status" className="text-base font-semibold">
            {textos.participar.naoConfirmada}
          </p>
        </Block>
      )}
      {semConvite && !falhou && (
        <Block>
          <p className="text-base">{textos.viagens.carregando}</p>
        </Block>
      )}

      <Block className="space-y-3">
        {(convite ? !convite.jaParticipa : naoConfirmou) && (
          <Botao large rounded data-testid="participar" ocupado={ocupado} onClick={() => tocar(participar)}>
            {textos.participar.botao}
          </Botao>
        )}
        {semConvite && falhou && !contaNova && (
          <Botao large rounded data-testid="consultar-de-novo" ocupado={ocupado} onClick={() => tocar(consultar)}>
            {textos.viagens.tentarDeNovo}
          </Botao>
        )}
        {(convite || falhou) && (
          <Botao large rounded tonal data-testid="fechar-convite" ocupado={ocupado} onClick={aoFechar}>
            {convite?.jaParticipa ? textos.participar.verViagens : textos.participar.agoraNao}
          </Botao>
        )}
      </Block>
    </>
  );
}
