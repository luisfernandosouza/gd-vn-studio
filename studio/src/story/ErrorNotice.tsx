import { useT } from '../i18n';
import type { FriendlyError } from '../scene-editor/friendly-error';
import { Notice } from '../ui';

/** Erro de uma ação do autor: o que houve em linguagem simples, com o texto técnico recolhido. */
export function ErrorNotice({ error, onClose, className }: { error: FriendlyError; onClose: () => void; className?: string }) {
  const t = useT();
  return (
    <Notice tone="error" className={className} closeLabel={t('studio/scene/err/close')} onClose={onClose}>
      <p>{t(error.key)}</p>
      <details>
        <summary>{t('studio/scene/err/details')}</summary>
        <code>{error.detail}</code>
      </details>
    </Notice>
  );
}
