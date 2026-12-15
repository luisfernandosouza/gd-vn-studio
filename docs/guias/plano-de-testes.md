# Plano de testes

Como o projeto é testado, em que plataformas e o que ainda é manual. O que é automático roda na CI (`.github/workflows/`); o que não dá para automatizar tem roteiro manual.

## 1. Camadas de teste

| Camada | O que cobre | Onde roda | Como rodar local |
|---|---|---|---|
| Unidade e componentes do Studio | comandos do documento, editores, i18n (paridade dos 9 idiomas), acessibilidade básica | `studio.yml` | `cd studio && npx tsc -b --noEmit && npx eslint src && npx vitest run` |
| CLI e validador | `vnstudio validate`, `build`, `vnplugin`, regras R/W/P/B | `typescript.yml`, `cli-validate.yml`, `cli-export.yml`, `cli-staging.yml` | `npm test` nas pastas `cli/` e `sdk/` |
| Especificações e schemas | schemas JSON, exemplos, vetores de conformidade | `specs.yml` | ver `docs/specs/README.md` |
| Runtime (Godot) | motor narrativo, variáveis, saves, UI, áudio, agendador, plugins | `runtime-*.yml` (um por módulo) e `runtime-integration.yml` | scripts de `runtime/` com o Godot fixado |
| Preview real | Studio ↔ runtime pelo protocolo do Preview | `studio-preview-real.yml`, `runtime-preview*.yml` | ver `studio/preview/` |
| Plugins | plugin de pesca de referência | `plugin-fishing.yml`, `sdk-runtime.yml` | scripts do plugin |
| Exportação de ponta a ponta | jogo de demonstração exportado | `demo-e2e.yml`, `exemplo-ci-do-autor.yml` | `docs/exemplos/ci/build-jogo.sh` |
| Instaladores | o Studio empacota e abre | `studio-installers.yml` | CI (precisa do Tauri) |
| Higiene | arquivos gerados em dia, nomes, links | `generated-copies.yml`, `repo-hygiene.yml` | `npm run generate` |

Regras: teste novo acompanha toda mudança de comportamento; falha de teste nunca é resolvida desligando o teste; ao corrigir, rode só o que falhou e, no fim, a suíte inteira uma vez.

## 2. Matriz de plataformas

Duas coisas diferentes: onde o **Studio** (o editor) roda e para onde o **jogo** pode ser exportado.

| Plataforma | Studio (editor) | Jogo exportado (`--platform`) | Verificação automática | Verificação manual |
|---|---|---|---|---|
| Windows 10/11 (64 bits) | sim | sim | instalador e testes na CI (`windows-latest`) | [roteiro de aceite 1.1.0](teste-manual-aceite-1-1-0-windows.md) |
| Linux (Ubuntu 24.04, 64 bits) | sim | sim | instalador e testes na CI (`ubuntu-24.04`) | opcional: abrir o demo e exportar |
| Web (navegador moderno) | não | sim | exportação e carga no `demo-e2e.yml` | abrir o jogo exportado em Chrome e Firefox: iniciar, salvar, recarregar, continuar |
| macOS | **sem instalador do Studio por enquanto** | sim (`macos`, spec 05 §7.1) | a exportação para macOS não é verificada em máquina Mac na CI | **pendente:** teste do instalador e do jogo numa máquina real (issue #247) |
| Android | não | **fora do v1** (spec 05 §14; não é aceito em `build.platforms`) | — | — |

O que falta em macOS é o **instalador do Studio** e o teste em máquina real (#247); o suporte do jogo exportado a macOS existe na especificação e na CLI. Esta versão do plano não cobre o build de macOS na CI.

Os 9 idiomas da interface (en, pt-BR, es, fr, it, de, ja, zh-Hans, zh-Hant) são conferidos na CI pelo teste de paridade; a leitura de qualidade da tradução é manual por amostragem (uma tela por idioma antes de cada release).

## 3. O que é manual

1. **Aceite da release** no Windows, pelo roteiro `teste-manual-aceite-1-1-0-windows.md` (instalação, perda de dados, editor de cena, estabilidade, acessibilidade).
2. **Layout real**: larguras e alturas do editor de cena só se medem num navegador de verdade (por exemplo, em 1456×819 o centro do editor ocupa mais de 60% da largura). O jsdom dos testes não mede layout.
3. **Jogo exportado** nas plataformas da matriz que a CI não abre sozinha (Web em dois navegadores; macOS num Mac, quando houver).
4. **Plugins de terceiros**: antes de recomendar um, seguir a [política de revisão](politica-de-revisao-de-plugins.md).

## 4. Critério de pronto para uma release

- CI verde na `main` (todas as linhas da seção 1).
- Roteiro de aceite do Windows preenchido sem falha aberta.
- `CHANGELOG.md` com as mudanças e os avisos de segurança.
- Instaladores baixados da página de release, não de build local.

## 5. Registro

Cada rodada manual guarda a tabela de resultado (passou, falhou, N/A com motivo) numa cópia do roteiro ou numa issue da release.
