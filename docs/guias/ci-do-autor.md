# Exportar o jogo na CI (GitHub Actions)

O assistente de exportação do Studio e o comando `vnstudio build` usam o mesmo motor (Build System §11). Este guia mostra como rodar o `vnstudio build` no GitHub Actions para gerar o jogo a cada tag, sem abrir o Studio. O workflow de exemplo é [`docs/exemplos/ci/vnstudio-build.yml`](../exemplos/ci/vnstudio-build.yml): copie para `.github/workflows/` do repositório **do seu jogo**.

## O que copiar

Dois arquivos, para o repositório **do seu jogo**:

| Arquivo deste repositório | Onde fica no seu |
|---|---|
| [`docs/exemplos/ci/vnstudio-build.yml`](../exemplos/ci/vnstudio-build.yml) | `.github/workflows/build.yml` |
| [`docs/exemplos/ci/build-jogo.sh`](../exemplos/ci/build-jogo.sh) | `.github/vnstudio/build-jogo.sh` |

## O que o workflow faz

1. Baixa o seu jogo e, ao lado, o repositório `gd-vn-studio` numa versão fixa (`VNSTUDIO_REF`, uma tag como `studio-v1.0.3`). O `vnstudio build` precisa do template do runtime, que está nesse repositório; **o pacote npm `@vnstudio/cli` sozinho não traz o template**, então o exemplo roda a CLI de dentro do checkout.
2. Instala Node 22 e Python, compila a CLI e gera as cópias de presets e fontes do runtime (o que o `build-jogo.sh` faz).
3. Baixa o Godot e os templates de exportação da versão que o runtime fixa (hoje `4.7.2-stable`), com cache.
4. Roda `vnstudio validate --export` (sai com código 1 se houver erro).
5. Roda `vnstudio build --platform windows,linux,web --json`, com a chave de saves vinda de um segredo.
6. Anexa as entregas e o manifesto de build ao resultado do workflow.

A CI deste repositório roda o mesmo `build-jogo.sh` sobre um projeto de teste (workflow [`exemplo-ci-do-autor.yml`](../../.github/workflows/exemplo-ci-do-autor.yml)), inclusive o caso sem chave (B017).

## A chave de saves (`VNSTUDIO_SAVE_KEY`)

A chave de saves garante que os saves dos jogadores continuem válidos depois de cada atualização do jogo (BS §8.1). **A CLI nunca cria uma chave nova sozinha quando o projeto já tem `build.protection.save_key_id`**: sem a chave, o build para com `B017` (código de saída 2) em vez de invalidar os saves de todo mundo.

A CLI lê a chave de `VNSTUDIO_SAVE_KEY`: os 32 bytes da chave em base64. O caminho sem surpresas é gerar a chave antes do primeiro build de release e usar a mesma nas duas pontas:

1. Gere a chave: `openssl rand -base64 32`. Guarde o valor num gerenciador de senhas.
2. Cadastre o valor em **Settings → Secrets and variables → Actions → New repository secret**, com o nome `VNSTUDIO_SAVE_KEY`.
3. Nos builds feitos no seu computador pela CLI, exporte a mesma variável (`VNSTUDIO_SAVE_KEY`), para o jogo sair com a mesma chave.
4. Nunca coloque a chave no repositório nem no log. O workflow só a passa por `env:` do passo de exportação.

> **Limite desta versão.** Não há comando que imprima a chave de um projeto cujo primeiro release já saiu pelo assistente do Studio (ela fica no cofre do sistema e só viaja em `.vnkey` cifrado com senha, para outro Studio ou outra CLI com cofre: `vnstudio save-key export` e `import`). Para esse caso, importe o `.vnkey` num runner que tenha o cofre do sistema, ou use um runner seu (self-hosted) com o cofre configurado.

Se o segredo faltar ou for de outra chave (a impressão digital em `save_key_id` não confere), o build termina com `B017`.

## Assinatura de código (opcional)

Sem certificado, o Windows e o macOS saem sem assinatura, com o aviso `B010`. Para assinar na CI use as variáveis `VNSTUDIO_SIGN_<PLATAFORMA>_*` (Build System §3.3), também como segredos, por exemplo `VNSTUDIO_SIGN_WINDOWS_CERT` e `VNSTUDIO_SIGN_WINDOWS_PASSWORD`. Assinar para macOS exige um runner macOS; este exemplo roda só em Linux e por isso não inclui `macos` em `PLATFORMS`.

## Plugins que não vêm do índice oficial

O `vnstudio build` para com `B019` num plugin local (embutido no jogo, pacote em `vendor/` ou do GitHub) que ninguém confirmou na máquina que roda o build (Plugin SDK §4.3). Na CI não há confirmação: se você confia no código desses plugins, acrescente `--trust-plugins` ao comando em `build-jogo.sh`. Não use a opção para exportar um projeto de outra pessoa sem ler o código.

## Códigos de saída

| Código | Significado |
|---|---|
| 0 | Todas as plataformas geradas (pode haver avisos) |
| 1 | Erro de validação do projeto ou do lock, ou asset ilegível |
| 2 | Pré-requisito ou dependência ausente (inclui `B017`: chave de saves) |
| 3 | Falha em ao menos uma plataforma |
| 4 | Erro interno |

O workflow para no primeiro código diferente de 0 e o motivo aparece no log do passo.

## Plugins privados do GitHub

Plugins `github:` de repositórios privados precisam de um token: cadastre o segredo `VNSTUDIO_GITHUB_TOKEN` (leitura do repositório do plugin). Plugins do índice oficial não precisam de nada.
