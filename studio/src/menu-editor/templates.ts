import type { Json } from './model';

/**
 * Modelos de tela (UI Spec §10.2): pontos de partida para o autor. Cada um é uma tela completa, sem
 * `id` nem `kind` (o comando de criar põe os dois) e sem asset de arte, só o que o preset já traz.
 */
export interface ScreenTemplate {
  id: 'classic' | 'bottom_bar' | 'diegetic' | 'blank';
  label: string;
  description: string;
  build: () => Json;
}

const btn = (id: string, text: string, actions: Json[], extra: Json = {}): Json => ({ id, type: 'button', text, actions, ...extra });

export const SCREEN_TEMPLATES: readonly ScreenTemplate[] = [
  { id: 'blank', label: 'Em branco', description: 'Tela vazia.', build: () => ({ elements: [] }) },
  {
    id: 'classic',
    label: 'Clássico',
    description: 'Coluna de botões à esquerda.',
    build: () => ({
      focus_start: 'btn_new_game',
      elements: [
        {
          id: 'menu',
          type: 'container',
          position: [0.2, 0.6],
          layout: 'column',
          spacing: 14,
          children: [
            btn('btn_new_game', 'Novo jogo', [{ do: 'new_game' }]),
            btn('btn_load', 'Carregar', [{ do: 'open_screen', screen: 'load' }]),
            btn('btn_settings', 'Configurações', [{ do: 'open_screen', screen: 'settings' }]),
            btn('btn_quit', 'Sair', [{ do: 'quit', confirm: true }]),
          ],
        },
      ],
    }),
  },
  {
    id: 'bottom_bar',
    label: 'Barra inferior',
    description: 'Botões em linha no rodapé, cenário ocupando a tela toda.',
    build: () => ({
      focus_start: 'btn_new_game',
      elements: [
        {
          id: 'menu',
          type: 'container',
          position: [0.5, 0.9],
          layout: 'row',
          spacing: 24,
          children: [
            btn('btn_new_game', 'Novo jogo', [{ do: 'new_game' }]),
            btn('btn_load', 'Carregar', [{ do: 'open_screen', screen: 'load' }]),
            btn('btn_settings', 'Configurações', [{ do: 'open_screen', screen: 'settings' }]),
            btn('btn_quit', 'Sair', [{ do: 'quit', confirm: true }]),
          ],
        },
      ],
    }),
  },
  {
    id: 'diegetic',
    label: 'Menu diegético',
    description: 'Sem botões visíveis: os objetos do cenário são o menu.',
    build: () => ({
      focus_start: 'door',
      elements: [
        { id: 'door', type: 'hotspot', area: { rect: [0.1, 0.3, 0.15, 0.5] }, label: 'Novo jogo', cursor: 'use', highlight: 'glow', actions: [{ do: 'new_game' }] },
        { id: 'diary', type: 'hotspot', area: { rect: [0.35, 0.6, 0.12, 0.1] }, label: 'Carregar', cursor: 'use', highlight: 'glow', actions: [{ do: 'open_screen', screen: 'load' }] },
        { id: 'radio', type: 'hotspot', area: { rect: [0.6, 0.55, 0.12, 0.1] }, label: 'Configurações', cursor: 'use', highlight: 'glow', actions: [{ do: 'open_screen', screen: 'settings' }] },
        { id: 'window', type: 'hotspot', area: { rect: [0.78, 0.25, 0.15, 0.3] }, label: 'Sair', cursor: 'use', highlight: 'glow', actions: [{ do: 'quit', confirm: true }] },
      ],
    }),
  },
];

export const templateById = (id: string): ScreenTemplate | undefined => SCREEN_TEMPLATES.find((t) => t.id === id);
