import '../settings/settings.css';
import { useEffect, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { isTauri } from '@tauri-apps/api/core';
import type { ProjectFs } from '../project-manager/fs';
import { historySize } from '../history/points';
import { UI_LOCALES, useI18n, useT } from '../i18n';
import { Section } from '../settings/fields';
import { pckTemplatesDir, setPckTemplatesDir } from './prefs';
import { nativeSigningIo, type NewSigningProfile, type SigningIo, type SigningProfileEntry } from './signing-io';

const formatSize = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

export interface PreferencesProps {
  /** Projeto aberto, se houver: só ele tem histórico para medir. */
  project?: { fs: ProjectFs; root: string };
  signing?: SigningIo;
  pickFolder?: (title: string) => Promise<string | null>;
  pickFile?: (title: string) => Promise<string | null>;
}

async function nativePick(title: string, directory: boolean): Promise<string | null> {
  if (!isTauri()) return null;
  const picked = await open({ title, directory, multiple: false, ...(directory ? {} : { filters: [{ name: 'PKCS#12', extensions: ['pfx', 'p12'] }] }) });
  return typeof picked === 'string' ? picked : null;
}

const EMPTY: NewSigningProfile = { name: '', platform: 'windows' };

/**
 * Preferências do Studio, por máquina e fora do projeto (Req §7.1 passo 4, §8; BS §8.4): idioma da interface, pasta dos
 * templates com criptografia do PCK, espaço do histórico do projeto aberto e perfis de assinatura de código.
 */
export function PreferencesScreen({ project, signing = nativeSigningIo, pickFolder = (t) => nativePick(t, true), pickFile = (t) => nativePick(t, false) }: PreferencesProps) {
  const t = useT();
  const locale = useI18n((s) => s.locale);
  const setLocale = useI18n((s) => s.setLocale);
  const [pck, setPck] = useState<string | null>(() => pckTemplatesDir());
  const [size, setSize] = useState<number | null>(null);
  const [profiles, setProfiles] = useState<SigningProfileEntry[] | null>(null);
  const [form, setForm] = useState<NewSigningProfile | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!project) return;
    let live = true;
    void historySize(project.fs, project.root).then((n) => live && setSize(n), () => live && setSize(null));
    return () => {
      live = false;
    };
  }, [project]);

  useEffect(() => {
    let live = true;
    signing.list().then(
      (list) => live && setProfiles(list),
      (e: Error) => live && setMessage({ kind: 'error', text: t('studio/prefs/error', { detail: e.message }) }),
    );
    return () => {
      live = false;
    };
    // `t` muda com o idioma, mas a lista de perfis não.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signing, reload]);

  const run = async (fn: () => Promise<void>, ok: string) => {
    try {
      await fn();
      setMessage({ kind: 'ok', text: ok });
      setReload((n) => n + 1);
    } catch (e) {
      setMessage({ kind: 'error', text: t('studio/prefs/error', { detail: (e as Error).message }) });
    }
  };

  const edit = (patch: Partial<NewSigningProfile>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const valid = !!form && /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/.test(form.name) && (form.platform === 'windows' ? !!form.cert : !!form.identity);

  return (
    <section className="project-settings" aria-labelledby="prefs-title">
      <h2 id="prefs-title">{t('studio/prefs/title')}</h2>
      <p className="ps-desc">{t('studio/prefs/intro')}</p>

      <Section title={t('studio/language/label')}>
        <select aria-label={t('studio/language/label')} value={locale} onChange={(e) => setLocale(e.target.value as typeof locale)}>
          {UI_LOCALES.map((l) => (
            <option key={l.code} value={l.code} lang={l.code}>
              {l.name}
            </option>
          ))}
        </select>
      </Section>

      <Section title={t('studio/prefs/pck_title')} description={t('studio/prefs/pck_desc')}>
        <p>{pck ? <code>{pck}</code> : t('studio/prefs/pck_none')}</p>
        <div>
          <button
            type="button"
            onClick={() =>
              void pickFolder(t('studio/prefs/pck_pick')).then((dir) => {
                if (dir) {
                  setPckTemplatesDir(dir);
                  setPck(dir);
                }
              })
            }
          >
            {t('studio/prefs/choose_folder')}
          </button>{' '}
          {pck && (
            <button
              type="button"
              onClick={() => {
                setPckTemplatesDir(null);
                setPck(null);
              }}
            >
              {t('studio/prefs/clear')}
            </button>
          )}
        </div>
      </Section>

      <Section title={t('studio/prefs/history_title')}>
        <p role="status">{!project ? t('studio/prefs/history_none') : size === null ? '' : t('studio/prefs/history_size', { size: formatSize(size) })}</p>
      </Section>

      <Section title={t('studio/prefs/sign_title')} description={t('studio/prefs/sign_desc')}>
        {profiles === null ? (
          <p>{t('studio/savekey/only_app')}</p>
        ) : profiles.length === 0 ? (
          <p>{t('studio/prefs/sign_none')}</p>
        ) : (
          <ul>
            {profiles.map((p) => (
              <li key={p.name}>
                {p.name} ({p.platform === 'windows' ? 'Windows' : 'macOS'}){' '}
                <button type="button" aria-label={`${t('studio/prefs/sign_remove')} ${p.name}`} onClick={() => void run(() => signing.remove(p.name), t('studio/prefs/sign_removed', { name: p.name }))}>
                  {t('studio/prefs/sign_remove')}
                </button>
              </li>
            ))}
          </ul>
        )}
        {profiles !== null && !form && (
          <button type="button" onClick={() => setForm(EMPTY)}>
            {t('studio/prefs/sign_add')}
          </button>
        )}
        {form && (
          <form
            className="ps-field"
            onSubmit={(e) => {
              e.preventDefault();
              if (!valid) return;
              const saved = form;
              void run(() => signing.save(saved), t('studio/prefs/sign_saved', { name: saved.name })).then(() => setForm(null));
            }}
          >
            <label>
              {t('studio/prefs/sign_name')}
              <input type="text" value={form.name} onChange={(e) => edit({ name: e.target.value })} />
            </label>
            <label>
              {t('studio/prefs/sign_platform')}
              <select value={form.platform} onChange={(e) => edit({ platform: e.target.value as 'windows' | 'macos' })}>
                <option value="windows">Windows</option>
                <option value="macos">macOS</option>
              </select>
            </label>
            {form.platform === 'windows' ? (
              <>
                <div>
                  <label>
                    {t('studio/prefs/sign_cert')}
                    <input type="text" value={form.cert ?? ''} onChange={(e) => edit({ cert: e.target.value })} />
                  </label>
                  <button type="button" onClick={() => void pickFile(t('studio/prefs/sign_cert')).then((f) => f && edit({ cert: f }))}>
                    {t('studio/prefs/choose_file')}
                  </button>
                </div>
                <label>
                  {t('studio/prefs/sign_password')}
                  <input type="password" autoComplete="off" value={form.password ?? ''} onChange={(e) => edit({ password: e.target.value })} />
                </label>
                <label>
                  {t('studio/prefs/sign_timestamp')}
                  <input type="text" value={form.timestampUrl ?? ''} onChange={(e) => edit({ timestampUrl: e.target.value })} />
                </label>
              </>
            ) : (
              <>
                <label>
                  {t('studio/prefs/sign_identity')}
                  <input type="text" value={form.identity ?? ''} onChange={(e) => edit({ identity: e.target.value })} />
                </label>
                <label>
                  {t('studio/prefs/sign_apple_id')}
                  <input type="text" value={form.appleId ?? ''} onChange={(e) => edit({ appleId: e.target.value })} />
                </label>
                <label>
                  {t('studio/prefs/sign_team_id')}
                  <input type="text" value={form.teamId ?? ''} onChange={(e) => edit({ teamId: e.target.value })} />
                </label>
                <label>
                  {t('studio/prefs/sign_notary')}
                  <input type="password" autoComplete="off" value={form.notaryPassword ?? ''} onChange={(e) => edit({ notaryPassword: e.target.value })} />
                </label>
              </>
            )}
            <div>
              <button type="submit" disabled={!valid}>
                {t('studio/prefs/sign_save')}
              </button>{' '}
              <button type="button" onClick={() => setForm(null)}>
                {t('studio/savekey/cancel')}
              </button>
            </div>
          </form>
        )}
      </Section>
      {message && <p role={message.kind === 'error' ? 'alert' : 'status'}>{message.text}</p>}
    </section>
  );
}
