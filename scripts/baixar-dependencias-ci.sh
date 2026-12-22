#!/usr/bin/env bash
# Só para o CI: baixa os pacotes do sistema que o Playwright pede, com prazo, antes da instalação.
# Um espelho lento, mas vivo, não faz o apt trocar sozinho. Aqui, se o prazo estourar, a segunda
# tentativa tira o espelho da Azure da lista. Remover quando o defeito for corrigido na imagem:
# https://github.com/actions/runner-images/issues/14823
#
# Sem `set -e` de propósito: qualquer falha aqui só avisa, e a instalação segue como sem este script.
set -u

PRAZO_1="${PRAZO_PRIMEIRA_S:-90}"
PRAZO_2=180
NAVEGADORES=(chromium webkit)
ESPELHOS=/etc/apt/apt-mirrors.txt
PARCIAIS=(/var/cache/apt/archives/partial /var/lib/apt/lists/partial)
TMP=$(mktemp -d)

# Roda o apt-get até o fim do prazo da tentativa (FIM). O timeout fica dentro do sudo para o sinal chegar ao apt.
apt_com_prazo() {
  local nome=$1 inicio=$SECONDS resta=$((FIM - SECONDS)) codigo
  shift
  # `timeout 0` desligaria o prazo.
  if [ "$resta" -le 0 ]; then
    echo "$nome: o prazo acabou antes de começar."
    return 124
  fi
  sudo timeout -k 10 "$resta" apt-get "$@" </dev/null 2>&1 | tee "$TMP/apt.log"
  codigo=${PIPESTATUS[0]}
  echo "$nome: $((SECONDS - inicio)) s, código $codigo. Arquivos por espelho:"
  grep -oE '^(Get|Hit):[0-9]+ https?://[^/ ]+' "$TMP/apt.log" | awk '{ n[$2]++ } END { for (e in n) print "  " n[e], e }'
  return "$codigo"
}

# Põe em PACOTES o que falta instalar. O --dry-run sai com 1 tanto quando falta pacote quanto quando dá erro:
# só o texto diferencia os dois.
listar_pacotes() {
  local total
  PACOTES=''
  npx playwright install-deps --dry-run "${NAVEGADORES[@]}" </dev/null >"$TMP/lista.txt" 2>"$TMP/lista-erros.txt"
  total=$(sed -nE 's/^Missing system dependencies \(([0-9]+)\):$/\1/p' "$TMP/lista.txt")
  PACOTES=$(sed -nE 's/^  ([a-z0-9][a-z0-9+.:-]*)$/\1/p' "$TMP/lista.txt")
  if [ -n "$total" ] && [ "$(grep -c . <<<"$PACOTES")" = "$total" ]; then
    echo "Pacotes que faltam: $total."
    return 0
  fi
  PACOTES=''
  cat "$TMP/lista.txt" "$TMP/lista-erros.txt"
  echo '::warning::Lista de pacotes do Playwright vazia ou em formato inesperado.'
  return 1
}

# 0: tudo baixado. 1: falhou ou estourou o prazo. 2: sem lista de pacotes.
tentar() {
  FIM=$((SECONDS + $1))
  apt_com_prazo 'Atualização da lista' update || return 1
  listar_pacotes || return 2
  # Sem aspas: um pacote por palavra.
  # shellcheck disable=SC2086
  apt_com_prazo 'Download' install -y --download-only --no-install-recommends $PACOTES || return 1
}

# O apt interrompido solta as travas ao morrer, mas deixa arquivos pela metade. Os .deb completos ficam em outra pasta.
limpar_parciais() {
  sudo find "${PARCIAIS[@]}" -type f -delete
}

echo "Primeira tentativa: prazo de $PRAZO_1 s. Espelhos:"
cat "$ESPELHOS"
tentar "$PRAZO_1"
resultado=$?
if [ "$resultado" = 0 ]; then
  echo 'Pacotes baixados na primeira tentativa, sem trocar de espelho.'
  exit 0
fi
if [ "$resultado" = 2 ]; then
  echo 'Sem lista de pacotes: a instalação segue sem download com prazo.'
  exit 0
fi

limpar_parciais
if cp "$ESPELHOS" "$TMP/espelhos-originais.txt" && grep -q 'azure\.archive\.ubuntu\.com' "$ESPELHOS" &&
  sudo sed -i '/azure\.archive\.ubuntu\.com/d' "$ESPELHOS"; then
  echo "::warning::A primeira tentativa (prazo de $PRAZO_1 s) falhou: trocando do espelho da Azure para o oficial."
else
  echo "::warning::A primeira tentativa (prazo de $PRAZO_1 s) falhou e não havia espelho da Azure para tirar: tentando de novo com a mesma lista."
fi

echo "Segunda tentativa: prazo de $PRAZO_2 s. Espelhos:"
cat "$ESPELHOS"
if tentar "$PRAZO_2"; then
  echo 'Pacotes baixados na segunda tentativa.'
  exit 0
fi

limpar_parciais
if [ -s "$TMP/espelhos-originais.txt" ]; then
  sudo cp "$TMP/espelhos-originais.txt" "$ESPELHOS"
fi
echo '::warning::A segunda tentativa também falhou: a instalação segue com a lista original de espelhos, sem prazo.'
cat "$ESPELHOS"
exit 0
