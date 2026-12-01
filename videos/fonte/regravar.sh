#!/usr/bin/env bash
# Regrava o vídeo das vendedoras de uma vez: telas (gravar.cjs) + voz e MP4 (montar.py). Rode na raiz do repositório:
#   bash videos/fonte/regravar.sh                  # grava só o que ainda não existe (id + versão)
#   bash videos/fonte/regravar.sh --nova-versao    # regrava TODOS os capítulos em arquivos novos (-v3, -v4...); os antigos ficam
# Precisa de: node 18+ com playwright (NODE_PATH), ffmpeg, python3 com playwright e piper-tts (pip install piper-tts).
# Variáveis: SC9_QUADROS (pasta das telas, padrão /tmp/sc9-quadros), SC9_VOZ_DIR (pasta da voz, padrão /tmp/sc9-vozes; baixa ~60 MB na 1ª vez, fora do repositório).
# Só usa dados de exemplo, num servidor local temporário. Nunca aponta para produção. Depois: assistir, node --test tests/*.test.cjs, commit e PR.
set -euo pipefail
cd "$(dirname "$0")/../.."
QUADROS="${SC9_QUADROS:-/tmp/sc9-quadros}"
VOZ_DIR="${SC9_VOZ_DIR:-/tmp/sc9-vozes}"
if [ ! -f "$VOZ_DIR/pt_BR-faber-medium.onnx" ]; then
  mkdir -p "$VOZ_DIR"
  (cd "$VOZ_DIR" && python3 -m piper.download_voices pt_BR-faber-medium)
fi
rm -rf "$QUADROS"
NODE_PATH="${NODE_PATH:-$(npm root -g)}" node videos/fonte/gravar.cjs "$QUADROS"
python3 videos/fonte/montar.py "$QUADROS" --voz "$VOZ_DIR/pt_BR-faber-medium.onnx" "$@"
echo "Pronto. Assista os MP4 novos em videos/, rode: node --test tests/*.test.cjs"
