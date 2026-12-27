import * as React from 'react';
import { Play, ZoomIn } from 'lucide-react';
import type { CardData } from './types';
import { formatDurationLabel } from './media';

export interface CardPreviewProps {
  card: CardData;
  onOpenPreview?: (cardId: string) => void;
  showPreviewButton?: boolean;
}

export function CardPreview({ card, onOpenPreview, showPreviewButton = true }: CardPreviewProps) {
  const durationLabel = React.useMemo(() => formatDurationLabel(card.meta.durationSec), [card.meta.durationSec]);
  const isVideo = card.kind === 'video';
  const isImage = card.kind === 'image';
  const isText = card.kind === 'text';
  const previewLabel = card.meta.name || 'video';
  const textRef = React.useRef<HTMLSpanElement>(null);
  const [clipped, setClipped] = React.useState(false);

  React.useLayoutEffect(() => {
    const text = textRef.current;
    const frame = text?.parentElement;
    if (!isText || !text || !frame || !onOpenPreview) return;
    const measure = () => setClipped(text.offsetTop < 0 || text.offsetTop + text.offsetHeight > frame.clientHeight);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    observer.observe(text);
    return () => observer.disconnect();
  }, [isText, onOpenPreview]);

  return (
    <div className="cardPreview">
      {isImage && card.src ? <img className="cardPreview__img" src={card.src} alt="" decoding="async" draggable={false} /> : null}

      {(isImage || isText) && onOpenPreview && showPreviewButton ? <button
        className={isText && clipped ? 'cardPreview__fullText' : 'cardPreview__imageInspect'}
        type="button" aria-label={`${isText ? 'Full text of' : 'Enlarge'} ${card.meta.name || card.kind}`} title={isText ? 'Read full text' : 'Enlarge image'}
        onPointerDown={event => event.stopPropagation()}
        onClick={event => { event.preventDefault(); event.stopPropagation(); onOpenPreview(card.id); }}>
        {isText && clipped ? 'Full text' : <ZoomIn />}
      </button> : null}

      {isVideo ? (
        <>
          {card.posterSrc ? (
            <img className="cardPreview__img cardPreview__img--video" src={card.posterSrc} alt="" decoding="async" draggable={false} />
          ) : (
            <div className="cardPreview__videoFallback" aria-hidden>
              <span>{card.meta.name || 'Video'}</span>
            </div>
          )}
          <div className="cardPreview__videoShade" aria-hidden />
          <div className="cardPreview__videoMeta" aria-hidden>
            <span className="cardPreview__pill">Video</span>
            {durationLabel ? <span className="cardPreview__pill">{durationLabel}</span> : null}
          </div>
          {onOpenPreview && showPreviewButton ? (
            <button
              className="cardPreview__previewBtn"
              type="button"
              aria-label={`Preview ${previewLabel}`}
              title="Preview video"
              onPointerDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onOpenPreview(card.id);
              }}
            >
              <span className="cardPreview__previewGlyph" aria-hidden>
                <Play />
              </span>
            </button>
          ) : null}
        </>
      ) : null}

      {isText ? (
        <div className={`cardPreview__text cardPreview__text--${card.meta.color || 'slate'}`}>
          <span ref={textRef}>{card.meta.frontText || card.meta.name}</span>
          {clipped && onOpenPreview && !showPreviewButton ? <span className="cardPreview__clipped" aria-hidden>Full text</span> : null}
        </div>
      ) : null}
    </div>
  );
}
