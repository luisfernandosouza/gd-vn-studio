import type { CSSProperties, ReactNode } from 'react';
import type { LogicalDocument } from '../document';
import { useT } from '../i18n';
import { MediaImage } from '../media';
import { assetsOf } from '../assets/model';
import { viewAsset } from '../stream-mode/model';
import type { GalleryView } from './gallery-view';
import { selectTexts, type LayoutOptions } from './layout';
import { stripMarkup, type Measure } from './measure';
import type { Json } from './model';
import { elementName } from './names';
import { paddingOf, resolveStyle, styleNameOf, type FontRef } from './theme-style';
import { useAssetUrl } from './use-asset-url';
import type { CanvasMeasure } from './use-measure';
import { skinCss, textCss, type ViewState } from './view-state';

export interface ElementViewProps {
  doc: LogicalDocument;
  el: Json;
  state: ViewState;
  font: FontRef | undefined;
  measure: CanvasMeasure;
  stream: boolean;
  gallery?: GalleryView;
  text: (e: Json, field: 'text' | 'label' | 'tooltip') => string;
  runtimeText?: LayoutOptions['runtimeText'];
  /** Estado mostrado de uma camada de cenário. */
  layerState?: string;
}

const IMAGE_TYPES = ['image', 'background', 'sprite'];

/**
 * O desenho de um elemento, em pixels da resolução base e com o tema do jogo: é a mesma caixa, a mesma fonte e a mesma
 * arte que o runtime usa. O tamanho vem de `layout.ts`; aqui só se pinta dentro dele.
 */
export function ElementView({ doc, el, state, font, measure, stream, gallery, text, runtimeText, layerState }: ElementViewProps) {
  const t = useT();
  const urlFor = useAssetUrl(doc);
  const id = String(el.id);
  const type = String(el.type);
  const style = resolveStyle(doc, styleNameOf(el));
  const [l, top, r, b] = paddingOf(style);
  const line = (ref: FontRef | undefined, m: Measure = measure): CSSProperties => (ref ? { fontFamily: measure.family(ref.asset), fontSize: ref.size, lineHeight: `${m.lineHeight(ref)}px` } : {});
  const face = line(font);
  const box = (content: ReactNode, justify: CSSProperties['justifyContent'] = 'center'): ReactNode => (
    <>
      <span className="me-skin" style={skinCss(doc, el, state, urlFor)} />
      <span className="me-face" style={{ ...face, ...textCss(doc, styleNameOf(el), state), padding: `${top}px ${r}px ${b}px ${l}px`, justifyContent: justify }}>
        {content}
      </span>
    </>
  );
  const caption = (label: string): ReactNode => (
    <span className="me-control-label" style={{ ...line(font), ...textCss(doc, 'label', 'normal') }}>
      {label}
    </span>
  );

  switch (type) {
    case 'button': {
      const icon = typeof el.icon === 'string' && el.icon ? el.icon : null;
      const label = stripMarkup(text(el, 'text'));
      const shown = icon && style?.icon_position === 'only' ? '' : label || (icon ? '' : stripMarkup(text(el, 'tooltip')) || id);
      return box(
        <>
          {icon && (
            <span className={`me-button-icon${style?.icon_position === 'top' ? ' me-icon-top' : ''}`} style={el.size ? { height: '100%', aspectRatio: '1' } : iconSize(measure, icon)}>
              <AssetImage doc={doc} assetId={icon} stream={stream} />
            </span>
          )}
          {shown && <span className="me-text">{shown}</span>}
        </>,
      );
    }
    case 'label':
      return (
        <span className="me-label-text" style={{ ...face, ...textCss(doc, styleNameOf(el), state), textAlign: (el.align as CSSProperties['textAlign']) ?? 'left', whiteSpace: el.size ? 'pre-wrap' : 'pre' }}>
          {stripMarkup(text(el, 'text'))}
        </span>
      );
    case 'image':
      return <AssetImage doc={doc} assetId={String(el.asset || '')} stream={stream} />;
    case 'layer': {
      const swap = ((el.states ?? {}) as Record<string, Json>)[layerState ?? ''] ?? {};
      if (swap.visible === false) return null;
      return (
        <span className={`me-image${Array.isArray(el.position) ? '' : ' me-cover'}`} style={{ opacity: Number(swap.opacity ?? el.opacity ?? 1) }}>
          <AssetImage doc={doc} assetId={String(swap.asset ?? el.asset ?? '')} stream={stream} />
        </span>
      );
    }
    case 'hotspot':
      return <span className="me-hotspot-name">{stripMarkup(text(el, 'label')) || elementName(el, t)}</span>;
    case 'slider': {
      const label = stripMarkup(text(el, 'label'));
      return (
        <span className="me-control">
          {label && caption(label)}
          <span className="me-slider" style={{ ['--me-skin' as string]: String(skinCss(doc, el, state, urlFor).background ?? '#0008') }} />
        </span>
      );
    }
    case 'toggle':
      return box(
        <>
          <span className="me-text">{stripMarkup(text(el, 'label'))}</span>
          <span className="me-switch" />
        </>,
        'space-between',
      );
    case 'select': {
      const label = stripMarkup(text(el, 'label'));
      return (
        <span className="me-control">
          {label && caption(label)}
          <span className="me-select">
            {box(
              <>
                <span className="me-text">{selectTexts(doc, el, runtimeText)[0] ?? ''}</span>
                <span className="me-arrow">▾</span>
              </>,
              'space-between',
            )}
          </span>
        </span>
      );
    }
    case 'slot_grid':
      return <Cells doc={doc} el={el} state={state} count={Number(el.columns ?? 3) * Number(el.rows ?? 2)} columns={Number(el.columns ?? 3)} gap={16} face={face} label={(i) => `${i + 1}. ${runtimeText?.('runtime/slot/empty', 'Empty') ?? ''}`} />;
    case 'gallery_grid': {
      const source = String(el.source ?? 'images');
      return (
        <>
          <Cells doc={doc} el={el} state={state} count={Number(el.columns ?? 4)} columns={Number(el.columns ?? 4)} gap={12} face={face} label={() => '???'} />
          <span className="me-note">{gallery ? t(gallery.unlockAll ? 'studio/menu/gallery_unlocked' : 'studio/menu/gallery_locked', { source }) : source}</span>
        </>
      );
    }
    default:
      return (
        <span className="me-list" style={{ ...face, ...textCss(doc, 'label', 'normal') }}>
          {String(el.empty_text ?? t(`studio/menu/el_${type}`))}
        </span>
      );
  }
}

const iconSize = (measure: Measure, asset: string): CSSProperties => {
  const [width, height] = measure.image(asset) ?? [64, 64];
  return { width, height };
};

/** Cartões de uma grade (saves ou galeria) com o estilo do tema. */
function Cells({ doc, el, state, count, columns, gap, face, label }: { doc: LogicalDocument; el: Json; state: ViewState; count: number; columns: number; gap: number; face: CSSProperties; label: (i: number) => string }) {
  const urlFor = useAssetUrl(doc);
  return (
    <span className="me-cells" style={{ gridTemplateColumns: `repeat(${Math.max(1, columns)}, 1fr)`, gap }}>
      {Array.from({ length: Math.min(99, count) }, (_, i) => (
        <span key={i} className="me-cell" style={{ ...face, ...textCss(doc, styleNameOf(el), state), ...skinCss(doc, el, state, urlFor) }}>
          {label(i)}
        </span>
      ))}
    </span>
  );
}

/** Imagem de um asset; com "Ver como modo stream" ligado, a substituta, ou o espaço neutro se o asset está escondido. */
export function AssetImage({ doc, assetId, stream }: { doc: LogicalDocument; assetId: string; stream: boolean }) {
  const t = useT();
  const v = viewAsset(doc, stream, assetId);
  if (v.id === null) {
    const filter = doc.project.content_filter as Json | undefined;
    return (
      <span className="me-missing" data-stream-view="hidden">
        {String(filter?.placeholder ?? t('studio/menu/image_hidden'))}
      </span>
    );
  }
  const name = (
    <span className="me-missing" data-stream-view={v.changed ? 'replaced' : undefined}>
      {v.id || t('studio/menu/no_image')}
    </span>
  );
  const record = v.id ? assetsOf(doc)[v.id] : undefined;
  if (!record || !IMAGE_TYPES.includes(record.type)) return name;
  return (
    <span className="me-image" data-stream-view={v.changed ? 'replaced' : undefined}>
      <MediaImage path={record.path} alt={v.id} fallback={name} />
    </span>
  );
}
