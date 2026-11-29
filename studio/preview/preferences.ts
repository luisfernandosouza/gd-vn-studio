import { create } from 'zustand';

/** Porta padrão do depurador remoto do Godot (Plugin SDK §12.3). */
export const DEFAULT_DEBUG_PORT = 6007;

/**
 * Preferências do Studio que o Preview lê (M6-11): modo desenvolvedor (Preview em janela com o depurador
 * remoto do Godot) e "Manter saves do Preview" (PP §1.4). Ficam no `localStorage` do webview.
 */
export interface PreviewPreferences {
  developerMode: boolean;
  debugPort: number;
  keepSaves: boolean;
}

export const DEFAULT_PREFERENCES: PreviewPreferences = { developerMode: false, debugPort: DEFAULT_DEBUG_PORT, keepSaves: false };

const KEY = 'vnstudio.preview.preferences';

export function parsePreferences(raw: unknown): PreviewPreferences {
  const o = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const port = o.debugPort;
  return {
    developerMode: o.developerMode === true,
    debugPort: typeof port === 'number' && Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_DEBUG_PORT,
    keepSaves: o.keepSaves === true,
  };
}

function load(): PreviewPreferences {
  try {
    const text = globalThis.localStorage?.getItem(KEY);
    return parsePreferences(text ? JSON.parse(text) : null);
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export interface PreferencesState extends PreviewPreferences {
  set: (patch: Partial<PreviewPreferences>) => void;
}

export const usePreviewPreferences = create<PreferencesState>()((set, get) => ({
  ...load(),
  set: (patch) => {
    const { developerMode, debugPort, keepSaves } = { ...get(), ...patch };
    const next = parsePreferences({ developerMode, debugPort, keepSaves });
    set(next);
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify(next));
    } catch {
      // sem armazenamento, a preferência vale só nesta execução
    }
  },
}));
