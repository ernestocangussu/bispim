import { useEffect, useLayoutEffect, useRef } from 'react';
import { textos } from '../shared/textos';
import { cancelarEnvios, useEnvio } from './envios';
import { Botao, focoPerdido, useMensagens } from './ui';

const te = textos.envio;

/**
 * O envio de anexos, à vista em qualquer tela do `/admin`: no pé da barra lateral ou, na tela estreita, no pé da tela, num
 * espaço só dele.
 */
export function EnvioEmCurso() {
  const envio = useEnvio();
  const acabou = envio === null;
  const cancelou = useRef(false);
  // O botão tocado some com a fila: a página recebe o foco.
  useLayoutEffect(() => {
    if (!acabou || !cancelou.current) return;
    cancelou.current = false;
    if (focoPerdido()) document.querySelector('main')?.focus({ preventScroll: true });
  }, [acabou]);
  if (envio === null) return null;
  return (
    <section data-testid="envio-em-curso" aria-label={te.titulo} className="envio">
      <div role="status" className="envio-texto">
        <p className="envio-nome">{envio.cancelando ? te.cancelando : te.enviando(envio.nome)}</p>
        {!envio.cancelando && <p className="mini">{te.faltam(envio.faltam)}</p>}
      </div>
      <progress aria-hidden="true" max={envio.total || 1} value={envio.enviados} />
      <Botao
        tipo="suave"
        curto
        data-testid="cancelar-envio"
        ocupado={envio.cancelando}
        onClick={() => {
          cancelou.current = true;
          void cancelarEnvios();
        }}
      >
        {te.cancelar}
      </Botao>
    </section>
  );
}

/** Um arquivo solto fora de uma reserva não abre no lugar do app, e a tela diz onde soltá-lo (P388). */
export function useSoltarFora() {
  const { erro } = useMensagens();
  useEffect(() => {
    const deArquivos = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const aoPassar = (e: DragEvent) => {
      if (deArquivos(e)) e.preventDefault();
    };
    const aoSoltar = (e: DragEvent) => {
      // A reserva que recebeu os arquivos já cuidou deles.
      if (!deArquivos(e) || e.defaultPrevented) return;
      e.preventDefault();
      erro(te.solteNaReserva);
    };
    window.addEventListener('dragover', aoPassar);
    window.addEventListener('drop', aoSoltar);
    return () => {
      window.removeEventListener('dragover', aoPassar);
      window.removeEventListener('drop', aoSoltar);
    };
  }, [erro]);
}
