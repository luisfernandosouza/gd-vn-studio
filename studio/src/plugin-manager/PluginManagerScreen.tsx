import { useEffect, useState } from 'react';
import type { DocumentStore } from '../document';
import type { ProjectFs } from '../project-manager/fs';
import type { PluginManagerIo } from './io';
import { nativePluginIo } from './native-io';
import { PluginManager } from './PluginManager';

/** Liga o Plugin Manager ao disco e à rede do app (o cache fica na pasta do usuário, então a leitura é assíncrona). */
export function PluginManagerScreen({ store, fs, root, pickFiles }: { store: DocumentStore; fs: ProjectFs; root: string; pickFiles?: (title: string) => Promise<string[] | null> }) {
  const [io, setIo] = useState<PluginManagerIo | null>(null);
  useEffect(() => {
    let live = true;
    void nativePluginIo(fs).then((v) => live && setIo(v));
    return () => {
      live = false;
    };
  }, [fs]);
  if (!io) return null;
  return <PluginManager store={store} io={io} root={root} pickFiles={pickFiles} />;
}
