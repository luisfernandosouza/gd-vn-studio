import type { Json } from './model';

/** Campo com o texto que o jogador lê em cada tipo de item; os outros tipos não têm texto próprio. */
export const textFieldOf = (e: Json): 'text' | 'label' | null => (e.type === 'button' || e.type === 'label' ? 'text' : ['toggle', 'slider', 'select', 'hotspot'].includes(String(e.type)) ? 'label' : null);
