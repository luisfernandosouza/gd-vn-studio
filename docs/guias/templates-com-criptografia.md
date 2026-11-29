# Compilar templates de exportação com criptografia do PCK

Guia do Build System §8.4 e §15 item 3. Só vale para quem liga `build.protection.encrypt_pck: true`. É uma opção avançada: o Godot só cifra o PCK com templates compilados **com a chave**, e não dá para distribuir templates prontos, porque a chave estaria dentro deles. Como em todo o §8, isto é ofuscação, não proteção contra quem tem tempo e conhecimento técnico.

> Os comandos abaixo seguem a documentação do Godot ("Encrypting PCK files"). A conferência dos nomes exatos no Godot 4.7.2 é a mesma pendência do Build System §15 item 2.

## 1. Gere a chave

32 bytes aleatórios em hexadecimal (64 caracteres):

```bash
openssl rand -hex 32
```

Guarde a chave no cofre do sistema como `vnstudio/<project_id>/pck-key` (mesmo cofre da chave de saves) ou, na CI, em `VNSTUDIO_PCK_KEY`. Quem compilar os templates precisa da mesma chave. Nunca a grave no projeto nem no Git.

## 2. Compile os templates da versão exata do Godot

Use o código-fonte da versão fixada pelo runtime (`godot` em `project.json`, hoje 4.7.x) e a mesma chave para todas as plataformas e para os dois tipos de template que você for exportar. Em cada plataforma, num ambiente com os pré-requisitos do Godot (SCons, Python 3, compilador):

```bash
export SCRIPT_AES256_ENCRYPTION_KEY=<chave de 64 caracteres hex>

# Linux (na máquina Linux)
scons platform=linuxbsd target=template_release arch=x86_64 production=yes

# Windows (na máquina Windows, com MSVC ou MinGW)
scons platform=windows target=template_release arch=x86_64 production=yes

# macOS (no Mac)
scons platform=macos target=template_release arch=universal production=yes
```

Para Web, `platform=web target=template_release`. Os binários saem em `bin/`. Reúna-os numa pasta com os nomes que o Godot espera de um template (`linux_release.x86_64`, `windows_release_x86_64.exe`, `macos.zip` e assim por diante, como em `~/.local/share/godot/export_templates/<versão>/`) e guarde também o arquivo `version.txt` com a versão exata.

## 3. Aponte a pasta na CLI e no Studio

- Studio: Preferências → Exportação → "Templates com criptografia" (por máquina, não no projeto).
- CLI: `vnstudio stage <projeto> --release --pck-templates <pasta>`.

A versão dos templates é conferida contra a versão fixada do Godot (B012). O Build System liga `encryption/encrypt_pck` e `encryption/encrypt_directory` no preset e passa a chave em `encryption/encryption_key`.

## 4. Erros comuns

| Mensagem | Causa | O que fazer |
|---|---|---|
| B012 "precisa de templates de exportação compilados com a chave" | Falta `--pck-templates` ou a pasta não existe | Siga os passos 2 e 3, ou desligue `encrypt_pck` |
| B012 "falta a chave de criptografia do PCK" | Sem `pck-key` no cofre e sem `VNSTUDIO_PCK_KEY` | Guarde a chave do passo 1 |
| O jogo exportado não abre | Chave do preset diferente da usada na compilação | Recompile com a chave certa; a chave não pode mudar entre templates e preset |

Perder a chave inutiliza os templates e os builds já feitos continuam funcionando, mas novos builds com `encrypt_pck` exigem recompilar tudo com uma chave nova.
