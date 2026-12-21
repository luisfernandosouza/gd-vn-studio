import type { PluginManifest } from '@vnstudio/plugin-schema';
import { useEffect, useState } from 'react';
import type { DocumentStore } from '../document';
import type { ProjectFs } from '../project-manager/fs';
import { readPluginManifests } from './manifests';
import { nativePluginIo } from './native-io';
import { usePluginRevision } from './revision';

/**
 * Manifestos dos plugins do projeto, por id do plugin (F2.2, #238), para seletores de atividade, formulários de
 * `params_schema` e o Plugin Manager. Recarrega quando `plugins.json`, o lock ou o cache mudam; um plugin sem manifesto à mão fica de fora.
 */
export function usePluginManifests(store: DocumentStore | null, fs: ProjectFs | undefined, root: string | undefined): ReadonlyMap<string, PluginManifest> {
  const [manifests, setManifests] = useState<ReadonlyMap<string, PluginManifest>>(new Map());
  const plugins = store ? JSON.stringify(store.getState().doc.plugins) : '';
  const revision = usePluginRevision((s) => s.revision);
  useEffect(() => {
    if (!store || !fs || !root) return;
    let alive = true;
    void nativePluginIo(fs)
      .then((io) => readPluginManifests(io, root, store.getState().doc))
      .then((m) => alive && setManifests(m))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [store, fs, root, plugins, revision]);
  return manifests;
}
