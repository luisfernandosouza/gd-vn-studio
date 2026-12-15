import type { PluginManifest } from '@vnstudio/plugin-schema';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useI18n } from '../i18n';
import { PluginConfig } from './PluginConfig';
import { PluginManager } from './PluginManager';
import { hasConfigForm, localizeConfig } from './locale';
import { makeIo, makeStore, netWithFishing, ROOT } from './test-support';

useI18n.setState({ locale: 'pt-BR' });
afterEach(cleanup);

const manifest = {
  manifest_version: 1,
  id: 'seaside.shop',
  namespace: 'shop',
  name: 'Loja',
  version: '1.0.0',
  default_locale: 'en',
  plugin_locales: { 'pt-BR': { 'config/title/title': 'Título da loja', 'config/title/description': 'Aparece no topo' } },
  config_schema: {
    type: 'object',
    properties: {
      title: { type: 'string', title: 'Shop title' },
      tax: { type: 'number', title: 'Tax', minimum: 0, maximum: 1 },
      currency: { type: 'string', format: 'vn-variable', 'vn-variable-type': 'integer', title: 'Moeda' },
      sound: { type: 'string', format: 'vn-asset', 'vn-asset-type': 'audio', title: 'Som' },
    },
  },
} as unknown as PluginManifest;

async function setup() {
  const { net } = await netWithFishing();
  const io = makeIo(net);
  const store = makeStore(io);
  store.applyEdit([
    { op: 'add', path: '/plugins/seaside.shop', value: { source: 'path:vendor/shop', grants: { capabilities: ['runtime:events.emit'] } } },
    { op: 'add', path: '/assets/bell', value: { type: 'audio', path: 'assets/bell.ogg' } },
    { op: 'add', path: '/assets/bg', value: { type: 'image', path: 'assets/bg.png' } },
  ]);
  return { io, store };
}

const configOf = (store: Awaited<ReturnType<typeof setup>>['store']) => (store.getState().doc.plugins['seaside.shop'] as { config?: Record<string, unknown> }).config;

describe('formulário de config_schema (F4.4, #310)', () => {
  it('gera os campos do config_schema com os textos do plugin no idioma do autor e grava em plugins.json', async () => {
    const { store } = await setup();
    render(<PluginConfig store={store} pluginId="seaside.shop" manifest={manifest} />);
    const title = screen.getByLabelText('Título da loja');
    fireEvent.change(title, { target: { value: 'Loja do Porto' } });
    expect(configOf(store)).toEqual({ title: 'Loja do Porto' });
    // permissões e o resto da entrada não mudam
    expect((store.getState().doc.plugins['seaside.shop'] as { grants: unknown }).grants).toEqual({ capabilities: ['runtime:events.emit'] });
    expect(screen.getByText('Aparece no topo')).toBeInTheDocument();
  });

  it('vn-variable e vn-asset viram seletores pelo nome, filtrados pelo tipo, e nunca campos de texto com id', async () => {
    const { store } = await setup();
    render(<PluginConfig store={store} pluginId="seaside.shop" manifest={manifest} />);
    const currency = screen.getByLabelText('Moeda') as HTMLSelectElement;
    expect(currency.tagName).toBe('SELECT');
    expect(within(currency).getByRole('option', { name: 'Dinheiro' })).toBeInTheDocument();
    fireEvent.change(currency, { target: { value: 'global.player_money' } });
    const sound = screen.getByLabelText('Som') as HTMLSelectElement;
    expect([...sound.options].map((o) => o.value)).toEqual(['', 'bell']);
    fireEvent.change(sound, { target: { value: 'bell' } });
    expect(configOf(store)).toEqual({ currency: 'global.player_money', sound: 'bell' });
  });

  it('número fora da faixa não vai para o documento; esvaziar o último campo remove a config; Ctrl+Z desfaz', async () => {
    const { store } = await setup();
    render(<PluginConfig store={store} pluginId="seaside.shop" manifest={manifest} />);
    const tax = screen.getByLabelText('Tax');
    fireEvent.change(tax, { target: { value: '5' } });
    expect(configOf(store)).toBeUndefined();
    fireEvent.change(tax, { target: { value: '0.2' } });
    expect(configOf(store)).toEqual({ tax: 0.2 });
    fireEvent.change(tax, { target: { value: '' } });
    expect(Object.hasOwn(store.getState().doc.plugins['seaside.shop'] as object, 'config')).toBe(false);
    store.undo();
    expect(configOf(store)).toEqual({ tax: 0.2 });
  });

  it('a tela do Plugin Manager mostra "Configurar" só para o plugin que declara config_schema', async () => {
    const { io, store } = await setup();
    store.applyEdit([{ op: 'add', path: '/plugins/seaside.other', value: { source: 'path:vendor/other' } }]);
    render(<PluginManager store={store} io={io} root={ROOT} manifests={new Map([['seaside.shop', manifest]])} />);
    const row = async (id: string): Promise<HTMLElement> => {
      const el = await waitFor(() => {
        const found = document.querySelector(`[data-plugin="${id}"]`) as HTMLElement | null;
        if (!found) throw new Error(`sem linha de ${id}`);
        return found;
      });
      return el;
    };
    const shop = await row('seaside.shop');
    const other = await row('seaside.other');
    expect(shop.querySelector('.plm-config-box')).not.toBeNull();
    expect(other.querySelector('.plm-config-box')).toBeNull();
    expect(within(shop).getByText(/^Configurar /)).toBeInTheDocument();
  });

  it('localizeConfig traduz e hasConfigForm ignora schema sem propriedades', () => {
    const out = localizeConfig(manifest as never, 'pt-BR', manifest.config_schema as never);
    expect(out.properties?.title?.title).toBe('Título da loja');
    expect(out.properties?.tax?.title).toBe('Tax');
    expect(hasConfigForm(manifest as never)).toBe(true);
    expect(hasConfigForm({ config_schema: { type: 'object' } })).toBe(false);
    expect(hasConfigForm(undefined)).toBe(false);
  });
});
