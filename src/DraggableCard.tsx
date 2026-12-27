import * as React from 'react';
import { animate, motion, useDragControls, useMotionValue, useReducedMotion, useSpring } from 'framer-motion';
import type { CardData, Mode } from './types';
import { clamp } from './utils';
import { CardPreview } from './CardPreview';

const ROTATION_MAX = 2; // degrees
const RESIZE_EDGE_BAND_PX = 12;
const RESIZE_EDGE_BAND_MIN_PX = 6;
const DRAG_SCROLL_EDGE_PX = 64;
const DRAG_SCROLL_SPEED_PX_PER_SEC = 900;

export type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export interface ResizeStartPayload {
  pointerId: number;
  clientX: number;
  clientY: number;
  edge: ResizeEdge;
}

function detectResizeEdge(localX: number, localY: number, width: number, height: number): ResizeEdge | null {
  if (width <= 0 || height <= 0) return null;
  const edgeBand = Math.max(
    RESIZE_EDGE_BAND_MIN_PX,
    Math.min(RESIZE_EDGE_BAND_PX, Math.floor(Math.min(width, height) / 4))
  );
  const nearLeft = localX <= edgeBand;
  const nearRight = localX >= width - edgeBand;
  const nearTop = localY <= edgeBand;
  const nearBottom = localY >= height - edgeBand;

  if (nearTop && nearLeft) return 'nw';
  if (nearTop && nearRight) return 'ne';
  if (nearBottom && nearLeft) return 'sw';
  if (nearBottom && nearRight) return 'se';
  if (nearTop) return 'n';
  if (nearBottom) return 's';
  if (nearLeft) return 'w';
  if (nearRight) return 'e';
  return null;
}

export function cardLabel(card: CardData) {
  return (card.kind === 'text' && card.meta.frontText?.trim()) || card.meta.name || `${card.kind} card`;
}

export interface DraggableCardProps {
  card: CardData;
  cardW: number;
  cardH: number;
  liftedCardW?: number;
  liftedCardH?: number;
  mode: Mode;
  isSelected?: boolean;
  dragEnabled: boolean;
  coordinateScale?: number;
  dragConstraintsRef: React.RefObject<HTMLElement>;
  fixedCanvas?: { canvasW: number; canvasH: number };
  scrollContainerRef?: React.RefObject<HTMLElement>;
  onBringToFront: (id: string) => void;
  onMoveEnd: (id: string, newX: number, newY: number, dropPoint?: { x: number; y: number }) => boolean | void;
  onResizeStart?: (id: string, pointer: ResizeStartPayload) => void;
  onSelectCard?: (id: string, options?: { toggle?: boolean }) => void;
  onKeyboardMove?: (id: string, direction: 'left' | 'right' | 'up' | 'down', detach?: boolean) => void;
  onKeyboardStack?: (cardId: string) => void;
  markedForStack?: boolean;
  keyboardDescriptionId?: string;
  locationLabel?: string;
  onDragTraceStart?: (id: string, x: number, y: number) => void;
  onDragTraceSample?: (id: string, x: number, y: number, dragPoint: { x: number; y: number }) => void;
  onOpenPreview?: (id: string) => void;
  onDragCancel?: () => void;
}

function DraggableCardComponent({
  card,
  cardW,
  cardH,
  liftedCardW,
  liftedCardH,
  mode,
  isSelected,
  dragEnabled,
  coordinateScale = 1,
  dragConstraintsRef,
  fixedCanvas,
  scrollContainerRef,
  onBringToFront,
  onMoveEnd,
  onResizeStart,
  onSelectCard,
  onKeyboardMove,
  onKeyboardStack,
  markedForStack,
  keyboardDescriptionId,
  locationLabel,
  onDragTraceStart,
  onDragTraceSample,
  onOpenPreview,
  onDragCancel,
}: DraggableCardProps) {
  const x = useMotionValue(card.x);
  const y = useMotionValue(card.y);
  const rawRotate = useMotionValue(0);
  const springRotate = useSpring(rawRotate, { stiffness: 800, damping: 55 });
  const prefersReducedMotion = useReducedMotion();
  const rotate = prefersReducedMotion ? rawRotate : springRotate;
  const dragControls = useDragControls();
  const [isDragging, setIsDragging] = React.useState(false);
  const dragScroll = React.useRef<{ anchorX: number; anchorY: number; pointerX: number; pointerY: number; frame?: number } | null>(null);
  const pointerAnchor = React.useRef({ x: 0.5, y: 0.5 });
  const stopDragScroll = React.useCallback(() => {
    if (dragScroll.current?.frame != null) cancelAnimationFrame(dragScroll.current.frame);
    dragScroll.current = null;
  }, []);
  React.useEffect(() => stopDragScroll, [stopDragScroll]);
  const scrollPosition = () => {
    const drag = dragScroll.current;
    const rect = dragConstraintsRef.current?.getBoundingClientRect();
    if (!drag || !rect) return null;
    const point = { x: (drag.pointerX - rect.left) / coordinateScale, y: (drag.pointerY - rect.top) / coordinateScale };
    return { x: point.x - cardW * drag.anchorX, y: point.y - cardH * drag.anchorY, point };
  };
  const followScroll = () => {
    const position = scrollPosition();
    if (!position) return;
    x.set(position.x); y.set(position.y);
    onDragTraceSample?.(card.id, position.x, position.y, position.point);
  };
  const followScrollRef = React.useRef(followScroll);
  followScrollRef.current = followScroll;
  React.useLayoutEffect(() => {
    // Q-Sort enlarges a lifted preview; keep the same grip within that image.
    if (dragScroll.current) followScrollRef.current();
  }, [cardW, cardH]);
  const canResize = mode === 'setup' && !!isSelected && !!onResizeStart;
  const liftScale = Math.max(
    1,
    Math.min(
      (liftedCardW || cardW) / Math.max(1, cardW),
      (liftedCardH || cardH) / Math.max(1, cardH)
    )
  );
  const [resizeHotEdge, setResizeHotEdge] = React.useState<ResizeEdge | null>(null);
  const isKeyboardInteractive = mode === 'setup' ? !!onSelectCard : mode === 'sort' && !!onKeyboardMove;
  const cardRef = React.useRef<HTMLDivElement>(null);
  const keyboardMove = React.useRef(false);
  React.useEffect(() => {
    if (!canResize) {
      setResizeHotEdge(null);
    }
  }, [canResize]);

  const getResizeEdgeFromEvent = React.useCallback(
    (e: React.PointerEvent) => {
      if (!canResize) return null;
      const rect = e.currentTarget.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;
      return detectResizeEdge(localX, localY, rect.width, rect.height);
    },
    [canResize]
  );

  const updateResizeHotEdge = React.useCallback(
    (e: React.PointerEvent) => {
      const next = getResizeEdgeFromEvent(e);
      setResizeHotEdge(next);
    },
    [getResizeEdgeFromEvent]
  );

  const handlePointerDown = React.useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      const resizeEdge = !e.shiftKey ? getResizeEdgeFromEvent(e) : null;
      if (resizeEdge) {
        e.preventDefault();
        e.stopPropagation();
        e.nativeEvent.stopImmediatePropagation();
        onBringToFront(card.id);
        onResizeStart?.(card.id, {
          pointerId: e.pointerId,
          clientX: e.clientX,
          clientY: e.clientY,
          edge: resizeEdge,
        });
        return;
      }
      // Keep default focus behavior, but lift card to top.
      // (Avoid preventDefault here; it can interfere with pointer capture in some browsers.)
      if (e.shiftKey) {
        onSelectCard?.(card.id, { toggle: true });
      } else if (!isSelected) {
        onSelectCard?.(card.id, { toggle: false });
      }
      onBringToFront(card.id);
      if (!dragEnabled) return;
      if (e.shiftKey) return;
      const rect = e.currentTarget.getBoundingClientRect();
      pointerAnchor.current = { x: clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1),
        y: clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0, 1) };
      if (e.isTrusted) e.currentTarget.setPointerCapture(e.pointerId);
      dragControls.start(e);
    },
    [card.id, dragControls, dragEnabled, getResizeEdgeFromEvent, isSelected, onBringToFront, onResizeStart, onSelectCard]
  );

  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      // Let nested controls, such as the video preview button, handle their own keys.
      if (event.target !== event.currentTarget) return;

      if (event.key === 'Enter' && event.shiftKey && onKeyboardStack) {
        event.preventDefault();
        if (!event.repeat) onKeyboardStack(card.id);
        return;
      }

      if (event.key === 'Enter' && onOpenPreview && (mode !== 'setup' || event.altKey)) {
        event.preventDefault(); onOpenPreview?.(card.id); return;
      }

      if (mode === 'setup' && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        onSelectCard?.(card.id, { toggle: event.shiftKey });
        onBringToFront(card.id);
        return;
      }

      if (mode !== 'sort' || !onKeyboardMove) return;
      const direction =
        event.key === 'ArrowLeft'
          ? 'left'
          : event.key === 'ArrowRight'
            ? 'right'
            : event.key === 'ArrowUp'
              ? 'up'
              : event.key === 'ArrowDown'
                ? 'down'
                : null;
      if (!direction) return;
      event.preventDefault();
      keyboardMove.current = true;
      if (event.shiftKey && card.stackId) onKeyboardMove(card.id, direction, true);
      else onKeyboardMove(card.id, direction);
    },
    [card.id, card.stackId, mode, onBringToFront, onKeyboardMove, onKeyboardStack, onOpenPreview, onSelectCard]
  );

  const handleClick = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (mode !== 'setup' || !onSelectCard) return;
      // Pointer activation already ran through onPointerDown. A zero-detail click
      // is the synthetic activation exposed by assistive technology.
      if (event.detail !== 0) return;
      onSelectCard(card.id, { toggle: event.shiftKey });
      onBringToFront(card.id);
    },
    [card.id, mode, onBringToFront, onSelectCard]
  );

  return (
    <motion.div
      className={`card ${mode === 'setup' ? 'card--setup' : 'card--sort'} ${dragEnabled ? 'card--draggable' : 'card--static'} ${isSelected ? 'isSelected' : ''} ${isDragging ? 'isDragging' : ''} ${
        resizeHotEdge && canResize ? 'isResizeHot' : ''
      } ${
        resizeHotEdge && canResize ? `isResizeHot--${resizeHotEdge}` : ''
      }`}
      ref={cardRef}
      data-testid={`card-${card.id}`}
      data-marked-for-stack={markedForStack || undefined}
      onBlur={() => { keyboardMove.current = false; }}
      onAnimationComplete={() => {
        // A spring can settle outside the view long after the keydown frame.
        if (!keyboardMove.current || document.activeElement !== cardRef.current) return;
        keyboardMove.current = false;
        cardRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }}
      role={mode === 'setup' && isKeyboardInteractive ? 'button' : mode === 'sort' && isKeyboardInteractive ? 'group' : undefined}
      aria-roledescription={mode === 'sort' && isKeyboardInteractive ? 'movable card' : undefined}
      tabIndex={isKeyboardInteractive ? 0 : -1}
      aria-label={`Card: ${cardLabel(card)}${locationLabel ? `. Current area: ${locationLabel}` : ''}`}
      aria-describedby={isKeyboardInteractive ? keyboardDescriptionId : undefined}
      aria-pressed={mode === 'setup' ? !!isSelected : undefined}
      style={{ x, y, zIndex: card.z, rotate, width: cardW, height: cardH }}
      drag={dragEnabled}
      dragControls={dragControls}
      dragListener={false}
      // Measured constraints can reset transforms on fullscreen resize. Only
      // the zoomable Open board needs the live dimensions of its camera frame.
      dragConstraints={fixedCanvas ? {
        left: 0, top: 0, right: fixedCanvas.canvasW - cardW, bottom: fixedCanvas.canvasH - cardH,
      } : dragConstraintsRef}
      dragMomentum={false}
      dragElastic={0.10}
      // State-driven position. While dragging, Framer temporarily takes over.
      // Give drag controls a starting position before the first motion value exists.
      initial={{ x: card.x, y: card.y }}
      animate={{ x: card.x, y: card.y }}
      transition={{ type: 'spring', stiffness: 520, damping: 40, mass: 0.7 }}
      whileDrag={{ scale: liftScale * 1.03, boxShadow: 'var(--shadow-lift)' }}
      onPointerDown={handlePointerDown}
      onDragStartCapture={event => event.preventDefault()}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      onPointerMove={updateResizeHotEdge}
      onPointerEnter={updateResizeHotEdge}
      onPointerLeave={() => setResizeHotEdge(null)}
      onPointerCancel={() => { stopDragScroll(); setResizeHotEdge(null); setIsDragging(false); }}
      onDrag={(e, info) => {
        if (dragScroll.current) {
          dragScroll.current.pointerX = (e as PointerEvent).clientX;
          dragScroll.current.pointerY = (e as PointerEvent).clientY;
          followScroll();
          return;
        }
        // Very subtle rotation driven by recent horizontal movement.
        const next = prefersReducedMotion ? 0 : clamp(info.delta.x * 0.35, -ROTATION_MAX, ROTATION_MAX);
        rawRotate.set(next);

        const nextX = card.x + info.offset.x / coordinateScale;
        const nextY = card.y + info.offset.y / coordinateScale;
        onDragTraceSample?.(card.id, nextX, nextY, {
          x: nextX + cardW / 2,
          y: nextY + cardH / 2,
        });
      }}
      onDragStart={e => {
        setIsDragging(true);
        rawRotate.set(0);
        onDragTraceStart?.(card.id, card.x, card.y);
        const container = scrollContainerRef?.current;
        if (!container) return;
        stopDragScroll();
        const toolbarHeight = liftedCardW ? 0 : parseFloat(getComputedStyle(container).getPropertyValue('--toolbar-height')) || 0;
        const pointer = e as PointerEvent;
        const drag = { anchorX: pointerAnchor.current.x, anchorY: pointerAnchor.current.y,
          pointerX: pointer.clientX, pointerY: pointer.clientY, frame: 0 };
        dragScroll.current = drag;
        let lastTime = performance.now();
        let edgeSince: number | null = null;
        let previousLeft = container.scrollLeft;
        let previousTop = container.scrollTop;
        const tick = (time: number) => {
          if (dragScroll.current !== drag) return;
          // Keep the edge speed at low frame rates, but bound jumps after a stalled tab.
          const dt = clamp(time - lastTime, 0, 100) / 1000;
          lastTime = time;
          const rect = container.getBoundingClientRect();
          const velocity = (point: number, start: number, end: number) => {
            const band = DRAG_SCROLL_EDGE_PX;
            return point < start + band ? -DRAG_SCROLL_SPEED_PX_PER_SEC * clamp((start + band - point) / band, 0, 1)
              : point > end - band ? DRAG_SCROLL_SPEED_PX_PER_SEC * clamp((point - end + band) / band, 0, 1) : 0;
          };
          const vx = velocity(drag.pointerX, rect.left, rect.right);
          const vy = velocity(drag.pointerY, rect.top + toolbarHeight, rect.bottom);
          if (vx || vy) edgeSince ??= time;
          else edgeSince = null;
          // Briefly passing the edge on a normal drop must not nudge the board.
          if (edgeSince != null && time - edgeSince >= 150) {
            container.scrollLeft += vx * dt;
            container.scrollTop += vy * dt;
          }
          if (container.scrollLeft !== previousLeft || container.scrollTop !== previousTop) followScrollRef.current();
          previousLeft = container.scrollLeft;
          previousTop = container.scrollTop;
          drag.frame = requestAnimationFrame(tick);
        };
        drag.frame = requestAnimationFrame(tick);
      }}
      onDragEnd={(e, info) => {
        setIsDragging(false);
        rawRotate.set(0);
        if (e.type === 'pointercancel') {
          stopDragScroll();
          onDragCancel?.();
          x.set(card.x);
          y.set(card.y);
          return;
        }
        if (dragScroll.current) {
          dragScroll.current.pointerX = (e as PointerEvent).clientX;
          dragScroll.current.pointerY = (e as PointerEvent).clientY;
        }
        const scrolled = scrollPosition();
        stopDragScroll();
        const nextX = scrolled?.x ?? card.x + info.offset.x / coordinateScale;
        const nextY = scrolled?.y ?? card.y + info.offset.y / coordinateScale;
        const moved = onMoveEnd(card.id, nextX, nextY, scrolled?.point ?? {
          x: nextX + cardW / 2,
          y: nextY + cardH / 2,
        });
        // Rejected and unchanged drops keep the same React coordinates. Motion
        // therefore needs an explicit return from its temporary drag position.
        if (moved === false) {
          const transition = prefersReducedMotion
            ? { duration: 0 }
            : { type: 'spring' as const, stiffness: 520, damping: 40, mass: 0.7 };
          animate(x, card.x, transition);
          animate(y, card.y, transition);
        }
      }}
      onDoubleClick={() => onOpenPreview?.(card.id)}
    >
      <div className="card__surface">
        <CardPreview card={card} onOpenPreview={onOpenPreview}
          showPreviewButton={mode !== 'setup' && (card.kind !== 'image' || !liftedCardW || Math.min(cardW, cardH) >= 80)} />

        {mode === 'setup' ? (
          <div className="card__chrome">
            <div className="card__meta">
              <span className="card__tag">{card.meta.name}</span>
            </div>
          </div>
        ) : null}
      </div>
    </motion.div>
  );
}

// The replay timeline already interpolates each frame. Render its coordinates
// directly, without drag springs or an extra animation on the initial result.
function BoardCard(props: DraggableCardProps) {
  if (props.mode !== 'end') return <DraggableCardComponent {...props} />;
  const { card, cardW, cardH, locationLabel, onOpenPreview } = props;
  const label = cardLabel(card);
  return <div className="card card--sort card--static" data-testid={`card-${card.id}`} tabIndex={-1}
    aria-label={`Card: ${label}${locationLabel ? `. Current area: ${locationLabel}` : ''}`}
    style={{ transform: `translate(${card.x}px, ${card.y}px)`, zIndex: card.z, width: cardW, height: cardH }}
    onDoubleClick={() => onOpenPreview?.(card.id)}>
    <div className="card__surface"><CardPreview card={card} onOpenPreview={onOpenPreview} showPreviewButton /></div>
  </div>;
}

export const DraggableCard = React.memo(BoardCard);
DraggableCard.displayName = 'DraggableCard';
