/**
 * @vnstudio/editor-sdk: API das Editor Extensions dos plugins (Plugin SDK §10).
 *
 * - Este ponto de entrada traz o `PluginContext` (§10.3) e os tipos que um plugin importa.
 * - `@vnstudio/editor-sdk/bridge` traz o protocolo `postMessage` e `@vnstudio/editor-sdk/client` o lado do
 *   plugin; o Studio os usa para montar o host de extensões (M7-04).
 * - `@vnstudio/editor-sdk/testing` traz o host de mentira para os testes do plugin.
 */
export type { Scene, Variable, VariableDefinition, PluginManifest } from '@vnstudio/plugin-schema';
export { SDK_VERSION } from './version';
export type * from './types';
