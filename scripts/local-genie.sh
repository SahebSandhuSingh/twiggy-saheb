#!/usr/bin/env bash
# Optional, pinned Apple Silicon runtime and model. Run from the repository root.
set -euo pipefail
if [[ "$(uname -s)-$(uname -m)" != Darwin-arm64 ]]; then
  echo "This download targets Apple Silicon macOS. Genie can run with GENIE_MODEL=off."
  exit 1
fi
mkdir -p .local
cd .local
verified() {
  [[ -f "$1" ]] && printf '%s  %s\n' "$2" "$1" | shasum -a 256 -c -
}
download() {
  local output=$1 sha=$2 source=$3
  if verified "$output" "$sha"; then return; fi
  curl -fL --retry 2 "$source" -o "$output.part"
  verified "$output.part" "$sha"
  mv "$output.part" "$output"
}
download llama.tar.gz 3b8458cfc42f940fd9d13c442674900f20f5c143701e153ab706698689225bbf \
  https://github.com/ggml-org/llama.cpp/releases/download/b13729/llama-b13729-bin-macos-arm64.tar.gz
if [[ ! -x llama-b13729/llama-server ]]; then
  tar -xzf llama.tar.gz
fi
download qwen3.gguf 9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031 \
  https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/resolve/23749fefcc72300e3a2ad315e1317431b06b590a/Qwen3-0.6B-Q8_0.gguf
echo "Restart Twiggy to use the offline model."
