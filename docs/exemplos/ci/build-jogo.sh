#!/usr/bin/env bash
# Valida e exporta um jogo com `vnstudio build` na CI (Build System §11). Usado pelo workflow de exemplo
# `vnstudio-build.yml` (copie os dois para o repositório do jogo) e pela CI do próprio gd-vn-studio, que roda este
# mesmo script sobre um projeto de teste (`.github/workflows/exemplo-ci-do-autor.yml`).
#
# Uso:   bash build-jogo.sh <pasta-do-projeto> <pasta-de-saida>
# Variáveis:
#   VNSTUDIO_TOOLING   (obrigatória) checkout do repositório gd-vn-studio, que traz a CLI e o template do runtime
#   PLATFORMS          plataformas, separadas por vírgula (padrão: windows,linux,web)
#   GODOT_VERSION      versão do Godot que o runtime fixa (padrão: 4.7.2-stable)
#   VNSTUDIO_SAVE_KEY  chave de saves em base64 (segredo); obrigatória se o projeto já tem build.protection.save_key_id
set -euo pipefail

project="${1:?uso: build-jogo.sh <pasta-do-projeto> <pasta-de-saida>}"
out="${2:?uso: build-jogo.sh <pasta-do-projeto> <pasta-de-saida>}"
tooling="${VNSTUDIO_TOOLING:?defina VNSTUDIO_TOOLING com o checkout do gd-vn-studio}"
platforms="${PLATFORMS:-windows,linux,web}"
godot_version="${GODOT_VERSION:-4.7.2-stable}"
vnstudio=(node "$tooling/cli/dist/bin/vnstudio.js")

echo "::group::Prepara a CLI (a partir do gd-vn-studio)"
# O `vnstudio build` acha o template do runtime subindo a partir da própria pasta: por isso a CLI roda de dentro do
# checkout do gd-vn-studio (que tem runtime/ e sdk/runtime/ ao lado de cli/), e não do pacote npm.
python3 -m pip install -q fonttools==4.60.1 'jsonschema>=4.18'
python3 "$tooling/docs/specs/tools/sync_generated_copies.py" runtime
(cd "$tooling" && npm ci --no-audit --no-fund && npm run build -w @vnstudio/cli)
echo "::endgroup::"

if ! command -v godot >/dev/null || ! godot --headless --version | grep -q "^${godot_version%-stable}"; then
  echo "::group::Baixa o Godot ${godot_version} e os templates de exportação (BS §3.1)"
  base="https://github.com/godotengine/godot/releases/download/${godot_version}"
  tmp="$(mktemp -d)"
  mkdir -p ~/.cache/godot-bin ~/.local/share/godot/export_templates
  curl -fsSL --retry 3 -o "$tmp/godot.zip" "$base/Godot_v${godot_version}_linux.x86_64.zip"
  unzip -q -o "$tmp/godot.zip" -d ~/.cache/godot-bin
  if [ ! -d ~/.local/share/godot/export_templates/"${godot_version/-/.}" ]; then
    curl -fsSL --retry 3 -o "$tmp/templates.tpz" "$base/Godot_v${godot_version}_export_templates.tpz"
    mkdir -p "$tmp/tpl"
    unzip -q "$tmp/templates.tpz" -d "$tmp/tpl"
    mv "$tmp/tpl/templates" ~/.local/share/godot/export_templates/"${godot_version/-/.}"
  fi
  install -m 755 ~/.cache/godot-bin/"Godot_v${godot_version}_linux.x86_64" /usr/local/bin/godot 2>/dev/null \
    || sudo install -m 755 ~/.cache/godot-bin/"Godot_v${godot_version}_linux.x86_64" /usr/local/bin/godot
  rm -rf "$tmp"
  echo "::endgroup::"
fi
godot --headless --version

echo "::group::Valida o projeto com as regras de exportação"
"${vnstudio[@]}" validate --export "$project"
echo "::endgroup::"

echo "::group::Exporta (${platforms})"
mkdir -p "$out"
"${vnstudio[@]}" build "$project" --platform "$platforms" --out "$out" --json > "$out/build-manifest.stdout.json"
echo "::endgroup::"
echo "Entregas em $out:"
ls -l "$out"
