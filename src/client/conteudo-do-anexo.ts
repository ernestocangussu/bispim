// Abre um anexo para o visor do iPhone: o da reserva e o guardado no aparelho.
import { TIPOS_ARQUIVO, tipoDoArquivo } from '../shared/reserva';
import { abrirPdf } from './leitorPdf';
import { modoDeAbrir } from './visor';
import type { ConteudoDoVisor } from './VisorAnexo';

async function abrirImagem(nome: string, arquivo: File): Promise<ConteudoDoVisor> {
  const url = URL.createObjectURL(arquivo);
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
  return { tipo: 'imagem', nome, arquivo, imagem, fechar };
}

export async function abrirConteudo(nome: string, conteudo: Blob, sinal: AbortSignal): Promise<ConteudoDoVisor> {
  // O tipo vem da lista de aceitos, pela extensão: um SVG com outro nome não é lido como SVG.
  const tipo = tipoDoArquivo(nome);
  const arquivo = new File([conteudo], nome, { type: tipo ? TIPOS_ARQUIVO[tipo].contentType : '' });
  if (modoDeAbrir(nome) === 'imagem') return abrirImagem(nome, arquivo);
  const documento = await abrirPdf(conteudo, document.documentElement.clientWidth, sinal);
  return { tipo: 'pdf', nome, arquivo, documento, fechar: documento.fechar };
}
