import { useT } from '../i18n';
import { AssetThumb } from '../media';
import { useEditor } from './context';
import type { AudioChannel } from './inspector-spec';
import { VAR_GROUPS } from './logic';

/** Seletores por nome da F3.4 (#296): o autor escolhe em listas do projeto; o valor cru só aparece quando não há lista. */

const IMAGE = new Set(['image', 'sprite', 'background']);
export type AssetKinds = 'image' | 'audio' | 'any';
const matches = (type: string, kinds: AssetKinds): boolean => kinds === 'any' || (kinds === 'image' ? IMAGE.has(type) : type.startsWith('audio'));

/** Tipos de asset próprios de cada canal: os mesmos que o validador aceita sem o aviso W014. */
const CHANNEL_TYPES: Record<AudioChannel, readonly string[]> = {
  music: ['audio_music'],
  ambient: ['audio_music', 'audio_sfx'],
  sfx: ['audio_sfx'],
  voice: ['audio_voice'],
};

/**
 * Asset do projeto com miniatura (imagem) ou botão de ouvir (áudio). Um valor que não está na lista continua visível e
 * marcado. Com `channel`, os sons de outro tipo ficam num grupo à parte, no fim.
 */
export function AssetPicker({ label, value, kinds, channel, first, onChange }: { label: string; value: string; kinds: AssetKinds; channel?: AudioChannel; /** Tipo que vem primeiro; os outros ficam num grupo à parte. */ first?: string; onChange: (v: string) => void }) {
  const t = useT();
  const ctx = useEditor();
  const all = ctx.assetInfo ?? ctx.assets.map((id) => ({ id, type: 'image', path: id }));
  const list = all.filter((a) => matches(a.type, kinds));
  const known = all.find((a) => a.id === value);
  const orphan = value !== '' && !list.some((a) => a.id === value);
  const own = channel ? CHANNEL_TYPES[channel] : first ? [first] : undefined;
  const others = own ? list.filter((a) => !own.includes(a.type)) : [];
  const option = (a: { id: string }) => (
    <option key={a.id} value={a.id}>
      {a.id}
    </option>
  );
  return (
    <span className="se-picker-row">
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">—</option>
        {orphan && <option value={value}>{t('studio/scene/picker/missing', { name: value })}</option>}
        {(own ? list.filter((a) => own.includes(a.type)) : list).map(option)}
        {others.length > 0 && <optgroup label={t(channel ? 'studio/scene/picker/other_sounds' : 'studio/scene/picker/other_images')}>{others.map(option)}</optgroup>}
      </select>
      {known && <AssetThumb path={known.path} type={known.type} alt={known.id} size={32} playable />}
    </span>
  );
}

/** Expressão do personagem escolhido, com a miniatura do sprite dela; sem personagem escolhido a lista fica vazia. */
export function ExpressionPicker({ label, characterId, value, onChange }: { label: string; characterId: string; value: string; onChange: (v: string) => void }) {
  const t = useT();
  const ctx = useEditor();
  const look = characterId ? ctx.characterLooks?.[characterId] : undefined;
  const names = look?.expressions ?? [];
  const orphan = value !== '' && !names.includes(value);
  const asset = value && look ? ctx.assetInfo?.find((a) => a.id === look.sprites[value]) : undefined;
  return (
    <span className="se-picker-row">
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} disabled={!characterId}>
        <option value="">{look?.defaultExpression ? t('studio/scene/picker/default_expression', { name: look.defaultExpression }) : '—'}</option>
        {orphan && <option value={value}>{t('studio/scene/picker/missing', { name: value })}</option>}
        {names.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
      {asset && <AssetThumb path={asset.path} type={asset.type} alt={asset.id} size={32} />}
    </span>
  );
}

/**
 * Lista fechada do que o projeto declara (finais em `project.json → endings`, eventos em `events`): nenhum id é digitado.
 * Valor que não está mais declarado continua visível e marcado; lista vazia diz onde declarar.
 */
export function DeclaredPicker({ label, value, options, emptyHint, onChange }: { label: string; value: string; options: { value: string; label: string }[]; emptyHint: string; onChange: (v: string) => void }) {
  const t = useT();
  const orphan = value !== '' && !options.some((o) => o.value === value);
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{options.length === 0 && !orphan ? emptyHint : '—'}</option>
      {orphan && <option value={value}>{t('studio/scene/picker/missing', { name: value })}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Finais declarados do projeto, pelo título. */
export function EndingPicker({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const t = useT();
  const ctx = useEditor();
  return <DeclaredPicker label={label} value={value} options={(ctx.endings ?? []).map((e) => ({ value: e.id, label: e.title === e.id ? e.id : `${e.title} (${e.id})` }))} emptyHint={t('studio/scene/picker/no_endings')} onChange={onChange} />;
}

/** Eventos `story.*` declarados do projeto. */
export function EventPicker({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const t = useT();
  const ctx = useEditor();
  return <DeclaredPicker label={label} value={value} options={(ctx.events ?? []).map((e) => ({ value: e.name, label: e.name }))} emptyHint={t('studio/scene/picker/no_events')} onChange={onChange} />;
}

const CURSORS = ['default', 'look', 'talk', 'use', 'walk'] as const;

/** Cursor da área: os cinco nomes prontos ou uma imagem do projeto. */
export function CursorPicker({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const t = useT();
  const ctx = useEditor();
  const images = (ctx.assetInfo ?? []).filter((a) => IMAGE.has(a.type));
  const known = value === '' || (CURSORS as readonly string[]).includes(value) || images.some((a) => a.id === value);
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">—</option>
      {!known && <option value={value}>{t('studio/scene/picker/missing', { name: value })}</option>}
      <optgroup label={t('studio/scene/picker/cursor_ready')}>
        {CURSORS.map((c) => (
          <option key={c} value={c}>
            {t(`studio/scene/enum/cursor/${c}`)}
          </option>
        ))}
      </optgroup>
      {images.length > 0 && (
        <optgroup label={t('studio/scene/picker/cursor_images')}>
          {images.map((a) => (
            <option key={a.id} value={a.id}>
              {a.id}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}

/** Atividade de plugin pelo nome, agrupada por plugin. Sem plugin com manifesto à mão, volta ao texto `namespace.atividade`. */
export function ActivityPicker({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const t = useT();
  const ctx = useEditor();
  const acts = ctx.activities ?? [];
  if (acts.length === 0) return <input aria-label={label} value={value} placeholder={t('studio/scene/picker/activity_hint')} onChange={(e) => onChange(e.target.value)} />;
  const plugins = [...new Set(acts.map((a) => a.plugin))];
  const orphan = value !== '' && !acts.some((a) => a.value === value);
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">—</option>
      {orphan && <option value={value}>{t('studio/scene/picker/missing', { name: value })}</option>}
      {plugins.map((p) => (
        <optgroup key={p} label={p}>
          {acts
            .filter((a) => a.plugin === p)
            .map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );
}

/** Variável gravável escolhida pelo nome (grupo → nome), no lugar de digitar `global.nome`. */
export function VariablePicker({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const t = useT();
  const ctx = useEditor();
  const vars = ctx.variables.filter((v) => v.writable && (v.type === 'string' || v.type === 'enum'));
  const orphan = value !== '' && !vars.some((v) => v.id === value);
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">—</option>
      {orphan && <option value={value}>{t('studio/scene/picker/missing', { name: value })}</option>}
      {VAR_GROUPS.map((g) => {
        const items = vars.filter((v) => v.group === g);
        return items.length ? (
          <optgroup key={g} label={t(`studio/logic/group/${g}`)}>
            {items.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </optgroup>
        ) : null;
      })}
    </select>
  );
}

/**
 * Evento de uma condição "o evento aconteceu" (Req §3): os eventos `story.*` do projeto e os que os plugins instalados
 * emitem (p. ex. o fim de um minijogo), estes agrupados por plugin.
 */
export function ConditionEventPicker({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const t = useT();
  const ctx = useEditor();
  const story = (ctx.events ?? []).map((e) => e.name);
  const fromPlugins = ctx.pluginEvents ?? [];
  const orphan = value !== '' && !story.includes(value) && !fromPlugins.some((e) => e.name === value);
  const plugins = [...new Set(fromPlugins.map((e) => e.plugin))];
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{story.length + fromPlugins.length === 0 && !orphan ? t('studio/scene/picker/no_events') : '—'}</option>
      {orphan && <option value={value}>{t('studio/scene/picker/missing', { name: value })}</option>}
      {story.length > 0 && (
        <optgroup label={t('studio/scene/picker/story_events')}>
          {story.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </optgroup>
      )}
      {plugins.map((p) => (
        <optgroup key={p} label={p}>
          {fromPlugins
            .filter((e) => e.plugin === p)
            .map((e) => (
              <option key={e.name} value={e.name}>
                {e.name}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );
}
