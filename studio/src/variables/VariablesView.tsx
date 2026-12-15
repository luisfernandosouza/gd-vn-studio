import { useEffect, useState } from 'react';
import type { DocumentStore } from '../document';
import { useI18n } from '../i18n';
import type { ProjectFs } from '../project-manager/fs';
import type { PluginVariables } from './model';
import { nativePluginIo } from '../plugin-manager/native-io';
import { loadPluginVariables } from './plugins';
import { VariableManager } from './VariableManager';

/** O Gerenciador de variáveis com as variáveis dos plugins do projeto carregadas do disco. */
export function VariablesView({ store, fs, root, initialKey }: { store: DocumentStore; fs?: ProjectFs; root: string; initialKey?: string }) {
  const locale = useI18n((s) => s.locale);
  const [plugins, setPlugins] = useState<readonly PluginVariables[]>([]);
  useEffect(() => {
    if (!fs) return;
    let alive = true;
    void nativePluginIo(fs)
      .then((io) => loadPluginVariables(fs, root, store.getState().doc.plugins, locale, io))
      .then((p) => alive && setPlugins(p));
    return () => {
      alive = false;
    };
  }, [fs, root, store, locale]);
  return <VariableManager store={store} plugins={plugins} initialKey={initialKey} />;
}
