import { useState } from 'react';
import type { DocumentStore, LogicalDocument } from '../document';
import { useT } from '../i18n';
import { AssetThumb } from '../media';
import type { ProjectFs } from '../project-manager/fs';
import { SelectField, TextField } from '../settings/fields';
import { Notice } from '../ui';
import { assetUsages, groupUsages, usageOwner, idForType, removeAsset, renameAssetId, replaceAssetFile, retypeAsset, retypeOptions, validateNewId } from './manage';
import { assetTypeLabel, type AssetRecord, type AssetType } from './model';

/** Gestão do asset aberto (F4.1, #307): miniatura/ouvir, onde é usado, renomear o ID, trocar tipo e arquivo, apagar. */
export function AssetManage({ id, asset, doc, store, fs, root, pickFiles, run, onStatus, onRenamed, onRemoved }: {
  id: string;
  asset: AssetRecord;
  doc: LogicalDocument;
  store: DocumentStore;
  fs: ProjectFs;
  root: string;
  pickFiles?: (title: string) => Promise<string[] | null>;
  run: <A>(fn: () => A) => A | undefined;
  onStatus: (s: { kind: 'ok' | 'error'; text: string } | null) => void;
  onRenamed: (to: string) => void;
  onRemoved: () => void;
}) {
  const t = useT();
  const usages = assetUsages(doc, id);
  const groups = groupUsages(usages);
  const [newId, setNewId] = useState(id);
  const [confirming, setConfirming] = useState(false);
  const [renameToo, setRenameToo] = useState(true);
  const options = retypeOptions(asset.type);
  const [type, setType] = useState<AssetType | ''>('');
  const idError = newId === id ? null : validateNewId(doc, id, newId);

  const replaceFile = async () => {
    const picked = await pickFiles?.(t('studio/assets/pick_replace', { id }));
    const first = picked?.[0];
    if (!first) return;
    try {
      await replaceAssetFile(fs, root, store, id, first);
      onStatus({ kind: 'ok', text: t('studio/assets/replaced', { id }) });
    } catch (e) {
      onStatus({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <fieldset className="ps-section am-manage">
      <legend>{t('studio/assets/manage')}</legend>
      <div className="am-preview">
        <AssetThumb path={asset.path} type={asset.type} alt={id} size={96} playable />
      </div>

      <section aria-label={t('studio/assets/usages')}>
        <h4>{t('studio/assets/usages')}</h4>
        {groups.length === 0 ? (
          <p className="ps-desc">{t('studio/assets/unused')}</p>
        ) : (
          <ul>
            {groups.map((g) => (
              <li key={g.owner}>
                {usageOwner(doc, g.owner)} · {t('studio/assets/uses', { count: g.count })}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="ps-inline">
        <TextField label={t('studio/assets/new_id')} value={newId} hint={t('studio/assets/new_id_hint', { count: usages.length })} onChange={setNewId} />
        <button
          type="button"
          disabled={newId === id || idError !== null}
          onClick={() => {
            if (run(() => store.run(renameAssetId, { id, to: newId })) !== undefined) {
              onRenamed(newId);
              onStatus({ kind: 'ok', text: t('studio/assets/renamed', { id, to: newId }) });
            }
          }}
        >
          {t('studio/assets/rename')}
        </button>
      </div>
      {idError && newId !== id && <Notice tone="warning">{idError}</Notice>}

      {options.length > 0 && (
        <div className="ps-inline">
          <SelectField
            label={t('studio/assets/change_type')}
            value={type}
            options={[{ value: '', label: assetTypeLabel(asset.type) }, ...options.map((o) => ({ value: o, label: assetTypeLabel(o) }))]}
            onChange={(v) => setType(v as AssetType | '')}
          />
          {type && (
            <>
              <label>
                <input type="checkbox" checked={renameToo} onChange={(e) => setRenameToo(e.target.checked)} /> {t('studio/assets/retype_rename', { id: idForType(doc, id, type) })}
              </label>
              <button
                type="button"
                onClick={() => {
                  const target = renameToo ? idForType(doc, id, type) : id;
                  if (run(() => store.run(retypeAsset, { id, type, renameId: renameToo })) !== undefined) {
                    if (target !== id) onRenamed(target);
                    setType('');
                    onStatus({ kind: 'ok', text: t('studio/assets/retyped', { id: target, type: assetTypeLabel(type) }) });
                  }
                }}
              >
                {t('studio/assets/apply_type')}
              </button>
            </>
          )}
        </div>
      )}

      {pickFiles && (
        <div className="ps-inline">
          <button type="button" onClick={() => void replaceFile()}>
            {t('studio/assets/replace_file')}
          </button>
          <span className="ps-desc">{t('studio/assets/replace_hint')}</span>
        </div>
      )}

      {confirming ? (
        <div role="group" aria-label={t('studio/assets/delete_confirm_title')} className="am-confirm">
          <Notice tone={usages.length ? 'error' : 'warning'}>
            {usages.length ? t('studio/assets/delete_used', { id, count: usages.length }) : t('studio/assets/delete_unused', { id })}
          </Notice>
          <button
            type="button"
            onClick={() => {
              if (run(() => store.run(removeAsset, { id })) !== undefined) {
                setConfirming(false);
                onRemoved();
                onStatus({ kind: 'ok', text: t('studio/assets/deleted', { id }) });
              }
            }}
          >
            {usages.length ? t('studio/assets/delete_anyway') : t('studio/assets/delete_yes')}
          </button>
          <button type="button" onClick={() => setConfirming(false)}>
            {t('studio/assets/cancel')}
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setConfirming(true)}>
          {t('studio/assets/delete')}
        </button>
      )}
    </fieldset>
  );
}
