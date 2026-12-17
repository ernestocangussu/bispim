import { useEffect, useState } from 'react';
import { Block, Button } from 'konsta/react';
import { textos } from '../shared/textos';
import { buscarSituacao, gerarCodigo, type Situacao } from './recuperacao';

interface Props {
  usuarioId: string;
  ocupado: boolean;
  /** Executa a ação, mostra o erro dela e relê a sessão. */
  executar: (acao: () => Promise<void>) => Promise<boolean>;
  mostrarErro: (mensagem: string | null) => void;
}

const formatoData = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long', timeStyle: 'short' });

/** Código de recuperação de quem está conectado: aviso, gerar, copiar e compartilhar. */
export function CodigoDaConta({ usuarioId, ocupado, executar, mostrarErro }: Props) {
  // null enquanto não se sabe (carregando ou sem internet): nesse caso não avisa.
  const [situacao, setSituacao] = useState<Situacao | null>(null);
  const [avisoFechado, setAvisoFechado] = useState(false);
  // Só na memória desta tela: some ao esconder, sair ou trocar de conta.
  const [codigo, setCodigo] = useState<string | null>(null);
  const [gerou, setGerou] = useState(false);
  const [copiado, setCopiado] = useState(false);

  useEffect(() => {
    let ativo = true;
    buscarSituacao()
      .then((s) => {
        if (ativo) setSituacao(s);
      })
      .catch(() => {
        // Sem a situação, a tela segue útil: gerar continua disponível.
      });
    return () => {
      ativo = false;
    };
  }, []);

  const temCodigo = gerou || (situacao?.temCodigo ?? null);

  function gerar() {
    void executar(async () => {
      const novo = await gerarCodigo(usuarioId);
      setCodigo(novo);
      setGerou(true);
      setCopiado(false);
    });
  }

  // Direto no toque: o iPhone só libera a área de transferência e o compartilhar a partir dele.
  async function copiar(texto: string) {
    setCopiado(false);
    mostrarErro(null);
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(true);
    } catch {
      mostrarErro(textos.erros.naoCopiou);
    }
  }

  async function compartilhar(texto: string) {
    mostrarErro(null);
    try {
      await navigator.share({ text: texto });
    } catch (erro) {
      // Fechar o menu de compartilhar não é erro.
      if (erro instanceof Error && erro.name === 'AbortError') return;
      mostrarErro(textos.erros.naoCompartilhou);
    }
  }

  return (
    <>
      {situacao?.recuperadaEm != null && (
        <Block>
          <p data-testid="recuperada-em" className="text-base">
            {textos.codigo.recuperadaEm(formatoData.format(situacao.recuperadaEm))}
            {temCodigo === false && ` ${textos.codigo.gereOutro}`}
          </p>
        </Block>
      )}

      {temCodigo === false && !avisoFechado && (
        <Block strong inset>
          <p data-testid="avisar-codigo" className="text-base font-semibold">
            {textos.codigo.aviso}
          </p>
          <Button clear large rounded data-testid="fechar-aviso" onClick={() => setAvisoFechado(true)}>
            {textos.codigo.fecharAviso}
          </Button>
        </Block>
      )}

      {codigo !== null && (
        <Block strong inset className="space-y-3">
          <p data-testid="codigo" className="text-center font-mono text-xl select-all">
            {codigo}
          </p>
          <p className="text-base">{textos.codigo.orientacao}</p>
          <Button large rounded data-testid="copiar-codigo" disabled={ocupado} onClick={() => void copiar(codigo)}>
            {copiado ? textos.codigo.copiado : textos.codigo.copiar}
          </Button>
          {typeof navigator.share === 'function' && (
            <Button
              large
              rounded
              tonal
              data-testid="compartilhar-codigo"
              disabled={ocupado}
              onClick={() => void compartilhar(codigo)}
            >
              {textos.codigo.compartilhar}
            </Button>
          )}
          <Button large rounded clear data-testid="codigo-guardado" onClick={() => setCodigo(null)}>
            {textos.codigo.guardado}
          </Button>
        </Block>
      )}

      <Block className="space-y-3">
        {temCodigo !== false && <p className="text-base">{textos.codigo.anteriorPerdeValor}</p>}
        <Button large rounded tonal data-testid="gerar-codigo" disabled={ocupado} onClick={gerar}>
          {textos.codigo.gerar}
        </Button>
      </Block>
    </>
  );
}
