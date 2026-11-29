# @vnstudio/editor-sdk

API das Editor Extensions dos plugins ([Plugin SDK §10](../../docs/specs/03-plugin-sdk-specification.md)), publicada no npm com a tag `sdk-editor-v<versão>` ([spec 09 §1](../../docs/specs/09-repositories-and-code-layout.md)).

Pontos de entrada:

| Import | O que traz |
|---|---|
| `@vnstudio/editor-sdk` | `PluginContext` (§10.3), `ProjectEdit`, `NodeInspector`, `VNError`, `SDK_VERSION` e os tipos de dados do projeto (de [`@vnstudio/plugin-schema`](../plugin-schema/README.md)) |
| `@vnstudio/editor-sdk/bridge` | protocolo `postMessage` (§10.1): `BridgePeer`, mapa método → capacidade (`PLUGIN_METHODS`) |
| `@vnstudio/editor-sdk/client` | lado do plugin: `connectExtension` monta o `PluginContext` sobre a bridge (`dist/client.bundle.js` é a versão de um arquivo só, que o Studio injeta no iframe) |
| `@vnstudio/editor-sdk/testing` | `createTestHost`: Studio de mentira ligado pela mesma bridge, para testar a extensão sem o Studio |

O host (iframe `sandbox="allow-scripts"`, permissão por mensagem, `FORBIDDEN_PATH`/`CONFLICT` nas edições, inspetores de nó e `migrateConfig`) fica no Studio: `studio/src/extensions/`.

```bash
npm ci                                   # na raiz do repositório (workspace npm)
npm run build -w @vnstudio/editor-sdk    # gera dist/
```
