import { useLayoutEffect, useRef, useState } from 'react';
import { TIPOS_ARQUIVO, tipoDoArquivo } from '../shared/reserva';
import { textos } from '../shared/textos';
import { baixarAnexo, ErroApi, ErroSemConexao, mensagemDe, servidorResponde, type AnexoReserva } from './api';
import { Icone } from './icones';
import { abrirPdf, carregarLeitor, ErroLeitor, ErroPdfComSenha, largarLeitorPreso } from './leitorPdf';
import { Botao, seletorDe, useFoco, useMensagens, useTrava } from './ui';
import { telaSemConta } from './useReservas';
import { modoDeAbrir } from './visor';
import { VisorAnexo, type ConteudoDoVisor } from './VisorAnexo';

const ta = textos.reservas.anexos;

async function abrirImagem(nome: string, conteudo: Blob): Promise<ConteudoDoVisor> {
  // O tipo vem da lista de aceitos, pela extensão: um SVG com outro nome não é lido como SVG.
  const tipo = tipoDoArquivo(nome);
  const url = URL.createObjectURL(new Blob([conteudo], { type: tipo ? TIPOS_ARQUIVO[tipo].contentType : '' }));
  const imagem = new Image();
  const fechar = () => {
    URL.revokeObjectURL(url);
    imagem.removeAttribute('src');
  };
  imagem.alt = nome;
  imagem.src = url;
  try {
    await imagem.decode();
  } catch (e) {
    fechar();
    throw e;
  }
  return { tipo: 'imagem', nome, imagem, fechar };
}

async function abrirConteudo(nome: string, conteudo: Blob, sinal: AbortSignal): Promise<ConteudoDoVisor> {
  if (modoDeAbrir(nome) === 'imagem') return abrirImagem(nome, conteudo);
  const documento = await abrirPdf(conteudo, document.documentElement.clientWidth, sinal);
  return { tipo: 'pdf', nome, documento, fechar: documento.fechar };
}

/** A lista pode ser longa, e o botão tocado, estar longe do aviso. */
const mostrarInteiro = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest' });

interface Props {
  conta: string;
  viagemId: string;
  reservaId: string;
  anexos: AnexoReserva[];
  /** Quantas vezes seguidas cada anexo respondeu "ainda chegando". Vale também depois de fechar o detalhe. */
  tentativas: Map<string, number>;
  /** O anexo ou a reserva sumiu, ou a permissão mudou: relê a lista. */
  reler: () => Promise<unknown>;
}

/** Os anexos de uma reserva no iPhone: cada um abre dentro do app, por cima do detalhe. Nada deles fica guardado. */
export function AnexosNoIphone({ conta, viagemId, reservaId, anexos, tentativas, reler }: Props) {
  const { erro, aviso } = useMensagens();
  const { ocupado, rodar } = useTrava();
  const pedirFoco = useFoco();
  const [abrindo, setAbrindo] = useState<string | null>(null);
  const [visor, setVisor] = useState<{ id: string; conteudo: ConteudoDoVisor } | null>(null);
  const [appMudou, setAppMudou] = useState(false);
  const abertura = useRef<AbortController | null>(null);
  const aberto = useRef<ConteudoDoVisor | null>(null);

  // O detalhe fechou, a conta mudou ou a sessão acabou: cancela o que estava abrindo e libera o que estava na tela.
  useLayoutEffect(
    () => () => {
      abertura.current?.abort();
      aberto.current?.fechar();
      aberto.current = null;
    },
    [],
  );

  function fecharVisor() {
    if (!visor) return;
    aberto.current?.fechar();
    aberto.current = null;
    setVisor(null);
    pedirFoco([seletorDe(`abrir-anexo-${visor.id}`)], true);
  }

  async function explicar(e: unknown, a: AnexoReserva, sinal: AbortSignal) {
    if (sinal.aborted || telaSemConta(e)) return;
    if (e instanceof ErroApi && e.codigo === 'anexo_indisponivel') {
      // A linha existe, o arquivo ainda não chegou a este local do KV. Da terceira vez em diante, avisa a perda.
      const n = (tentativas.get(a.id) ?? 0) + 1;
      tentativas.set(a.id, n);
      erro(n >= 3 ? ta.indisponivel : ta.chegando);
      return;
    }
    // Outro resultado: a contagem de tentativas iguais recomeça.
    tentativas.delete(a.id);
    if (e instanceof ErroLeitor) {
      const atualizado = await servidorResponde();
      if (sinal.aborted) return;
      if (atualizado) setAppMudou(true);
      else erro(mensagemDe(new ErroSemConexao()));
    } else if (e instanceof ErroApi || e instanceof ErroSemConexao) {
      erro(mensagemDe(e));
      if (e instanceof ErroApi && (e.status === 403 || e.status === 404)) await reler();
    } else erro(e instanceof ErroPdfComSenha ? ta.comSenha : ta.naoAbriu);
  }

  function abrir(a: AnexoReserva) {
    void rodar(async () => {
      erro(null);
      aviso(null);
      setAppMudou(false);
      const modo = modoDeAbrir(a.nome);
      if (modo === 'nao_abre') {
        erro(ta.aindaNaoAbre);
        return;
      }
      const controle = new AbortController();
      abertura.current = controle;
      setAbrindo(a.id);
      const download = new AbortController();
      controle.signal.addEventListener('abort', () => download.abort(controle.signal.reason));
      try {
        // Ao lado do arquivo, para ganhar tempo. Travado, a espera acaba já: pedi-lo de novo depois do arquivo dobraria o
        // prazo. Outra falha aparece em `abrirPdf`, que tenta de novo.
        if (modo === 'pdf')
          carregarLeitor().catch((e: unknown) => {
            if (e instanceof ErroSemConexao) download.abort(e);
          });
        const arquivo = await baixarAnexo(conta, viagemId, reservaId, a.id, download.signal);
        download.signal.throwIfAborted();
        tentativas.delete(a.id);
        const conteudo = await abrirConteudo(a.nome, arquivo, controle.signal);
        if (controle.signal.aborted) {
          conteudo.fechar();
          return;
        }
        aberto.current = conteudo;
        setVisor({ id: a.id, conteudo });
      } catch (e) {
        // A rede que travou o arquivo pode ter travado o leitor, pedido junto.
        if (e instanceof ErroSemConexao) largarLeitorPreso();
        await explicar(e, a, controle.signal);
      } finally {
        setAbrindo(null);
      }
    });
  }

  if (anexos.length === 0 && !visor) return <p>{ta.nenhum}</p>;
  return (
    <>
      {appMudou && (
        <div ref={mostrarInteiro} role="status" className="app-mudou">
          <p>{ta.appAtualizado}</p>
          <Botao tipo="cheio" curto data-testid="recarregar-app" onClick={() => window.location.reload()}>
            {ta.recarregar}
          </Botao>
        </div>
      )}
      <ul className="arquivos">
        {anexos.map((a) => (
          <li key={a.id} data-testid={`anexo-${a.id}`}>
            <Icone nome="file-text" />
            <p>
              {a.nome} <span className="mini block">{ta.tamanho(a.tamanho)}</span>
            </p>
            <Botao
              tipo="suave"
              curto
              data-testid={`abrir-anexo-${a.id}`}
              aria-label={abrindo === a.id ? ta.abrindoO(a.nome) : ta.abrirO(a.nome)}
              ocupado={ocupado}
              onClick={() => abrir(a)}
            >
              {abrindo === a.id ? ta.abrindo : ta.abrir}
            </Botao>
          </li>
        ))}
      </ul>
      {visor && <VisorAnexo conteudo={visor.conteudo} aoFechar={fecharVisor} />}
    </>
  );
}
