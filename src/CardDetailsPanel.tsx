import * as React from 'react';
import { ArrowDownAZ, ArrowUpToLine, Layers, Play, Shuffle, Trash2, Ungroup, X, ZoomIn } from 'lucide-react';
import {
  TEXT_CARD_COLOR_KEYS,
  type CardData,
  type CardMetadataV1,
  type CategoryWidgetData,
  type StackData,
  type StackSortKey,
  type TextCardColorKey,
} from './types';
import { CardPreview } from './CardPreview';
import { formatDurationLabel } from './media';

export interface StackOption {
  id: string;
  name: string;
  count: number;
}

export interface ClosedContainerOption {
  id: string;
  name: string;
  count: number;
  kind: 'source' | 'target';
}

export type DetailsPanelContext =
  | { kind: 'none' }
  | {
      kind: 'multi';
      selectedCount: number;
      stackOptions: StackOption[];
      sharedStackId?: string | null;
      onArrange?: () => void;
      onCreateStack?: () => void;
      onAddToStack?: (stackId: string) => void;
      onRemoveFromStack?: () => void;
      onDeleteSelectedCards?: () => void;
    }
  | {
      kind: 'stack';
      stack: StackData;
      count: number;
      sortKey: StackSortKey;
      onUpdateName: (name: string) => void;
      onChangeSortKey: (key: StackSortKey) => void;
      onSort: () => void;
      onShuffle: () => void;
      onSplit: () => void;
    }
  | {
      kind: 'closed-target';
      widget: CategoryWidgetData;
      count: number;
      onUpdateName: (name: string) => void;
      onUpdateDescription: (description: string) => void;
      onUpdateCapacityMode: (mode: CategoryWidgetData['capacityMode']) => void;
      onUpdateCapacity: (capacity: number) => void;
      onUpdateAllowedTags: (tags: string[]) => void;
      onUpdateLayout: (layout: CategoryWidgetData['layout']) => void;
      onDelete: () => void;
    }
  | {
      kind: 'pre-sort-widget';
    }
  | {
      kind: 'qsort-widget';
    }
  | {
      kind: 'card';
      card: CardData;
      stack?: StackOption | null;
      stackOptions?: StackOption[];
      closedContainer?: ClosedContainerOption | null;
      onUpdateMeta: (patch: Partial<CardMetadataV1>) => void;
      onBeginMetaEdit?: () => void;
      onEndMetaEdit?: () => void;
      onDeleteCard: () => void;
      onBringToFront: () => void;
      onOpenPreview?: () => void;
      onAddToStack?: (stackId: string) => void;
      onRemoveFromStack?: () => void;
    };

export interface CardDetailsPanelProps {
  context: DetailsPanelContext;
  isDrawer?: boolean;
  floating?: boolean;
  onClose?: () => void;
  onEditQSortDesign?: () => void;
}

function parseTagsInput(value: string) {
  return value
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);
}

// Keep a trailing comma or space while typing the next tag.
function TagInput({ tags, onTags, onBlur, ...props }: React.InputHTMLAttributes<HTMLInputElement> & {
  tags: string[]; onTags: (tags: string[]) => void;
}) {
  const [draft, setDraft] = React.useState<string | null>(null);
  return <input {...props} value={draft ?? tags.join(', ')}
    onChange={event => {
      const text = event.currentTarget.value;
      setDraft(text);
      onTags(parseTagsInput(text));
    }}
    onBlur={event => { setDraft(null); onBlur?.(event); }} />;
}

function formatCardKind(kind: CardData['kind']) {
  if (kind === 'image') return 'Image card';
  if (kind === 'video') return 'Video card';
  return 'Text card';
}

const TEXT_CARD_COLOR_LABELS: Record<TextCardColorKey, string> = {
  slate: 'Slate',
  sand: 'Sand',
  mint: 'Mint',
  sky: 'Sky',
  rose: 'Rose',
  amber: 'Amber',
};

export function CardDetailsPanel({ context, isDrawer = false, floating = false, onClose, onEditQSortDesign }: CardDetailsPanelProps) {
  const addableStacks =
    context.kind === 'multi' ? context.stackOptions : context.kind === 'card' ? context.stackOptions || [] : [];
  const [targetStackId, setTargetStackId] = React.useState(addableStacks[0]?.id || '');
  const panelRef = React.useRef<HTMLElement | null>(null);
  const closeButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const onCloseRef = React.useRef(onClose);
  const titleId = React.useId();
  onCloseRef.current = onClose;

  React.useEffect(() => {
    if (!isDrawer && !floating) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    const focusableSelector =
      'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const focusTimer = window.requestAnimationFrame(() => {
      if (isDrawer && !panel?.contains(document.activeElement)) closeButtonRef.current?.focus();
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!panel?.contains(document.activeElement)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current?.();
        return;
      }
      if (!isDrawer || event.key !== 'Tab' || !panel) return;
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>(focusableSelector));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      if (isDrawer || panel?.contains(document.activeElement)) previouslyFocused?.focus();
    };
  }, [isDrawer, floating]);

  const stackTarget = addableStacks.some(option => option.id === targetStackId) ? targetStackId : addableStacks[0]?.id;
  const addToStack = (context.kind === 'multi' || context.kind === 'card') && stackTarget && context.onAddToStack ? (
    <div className="detailsPanel__field">
      <label htmlFor={context.kind + '-add-stack'}>Add to stack</label>
      <div className="detailsPanel__inlineRow">
        <select id={context.kind + '-add-stack'} value={stackTarget} onChange={event => setTargetStackId(event.currentTarget.value)}>
          {addableStacks.map(option => <option key={option.id} value={option.id}>{option.name} ({option.count})</option>)}
        </select>
        <button className="btn btn--ghost btn--tiny" type="button" title={`Add to ${addableStacks.find(option => option.id === stackTarget)?.name}`} onClick={() => context.onAddToStack?.(stackTarget)}>Add</button>
      </div>
    </div>
  ) : null;

  const title =
    context.kind === 'stack'
      ? 'Stack'
      : context.kind === 'closed-target'
        ? 'Category'
        : context.kind === 'pre-sort-widget' || context.kind === 'qsort-widget'
          ? context.kind === 'pre-sort-widget'
            ? 'Pre-Sort'
            : 'Q-Sort'
        : context.kind === 'none' || context.kind === 'multi'
          ? 'Details'
          : 'Card';
  const cardMetaEditHandlers = context.kind === 'card'
    ? { onFocus: context.onBeginMetaEdit, onBlur: context.onEndMetaEdit }
    : {};

  return (
    <aside
      ref={panelRef}
      className={`detailsPanel ${isDrawer ? 'detailsPanel--drawer' : ''} ${floating ? 'detailsPanel--floating' : ''}`}
      aria-label={isDrawer ? undefined : title}
      aria-labelledby={isDrawer ? titleId : undefined}
      aria-modal={isDrawer ? true : undefined}
      role={isDrawer ? 'dialog' : undefined}
    >
      <div className="detailsPanel__headerRow">
        <div className="sectionTitle" id={titleId}>{title}</div>
        {isDrawer || floating ? (
          <button ref={closeButtonRef} className="btn btn--ghost btn--icon" type="button" aria-label="Close" title="Close details" onClick={onClose}>
            <X />
          </button>
        ) : null}
      </div>

      {context.kind === 'none' ? (
        <div className="detailsPanel__empty">Select a card or area to edit it.</div>
      ) : null}

      {context.kind === 'multi' ? (
        <>
          <div className="detailsPanel__empty">
            <div>{context.selectedCount} cards selected.</div>
            {context.onArrange && <button className="btn btn--ghost btn--tiny" type="button" onClick={context.onArrange}>
              Arrange selected loose cards
            </button>}
          </div>

          {context.onCreateStack || context.onRemoveFromStack || (context.onAddToStack && context.stackOptions.length > 0) ? (
            <div className="detailsPanel__section">
              <div className="detailsPanel__field">
                <span>Stack actions</span>
                <div className="detailsPanel__inlineActions">
                  {context.onCreateStack ? (
                    <button className="btn btn--ghost btn--tiny" type="button" onClick={context.onCreateStack}>
                      <Layers />Create stack
                    </button>
                  ) : null}
                  {context.onRemoveFromStack && context.sharedStackId ? (
                    <button className="btn btn--ghost btn--tiny" type="button" onClick={context.onRemoveFromStack}>
                      <Ungroup />Remove from stack
                    </button>
                  ) : null}
                </div>
              </div>

              {addToStack}
            </div>
          ) : null}

          <div className="detailsPanel__actions">
            <button
              className="btn btn--ghost btn--tiny btn--dangerSoft"
              type="button"
              onClick={context.onDeleteSelectedCards}
            >
              <Trash2 />Delete selected cards
            </button>
          </div>
        </>
      ) : null}

      {context.kind === 'stack' ? (
        <>
          <div className="detailsPanel__section">
            <div className="detailsPanel__field">
              <label htmlFor="stack-name">Name</label>
              <input id="stack-name" key={context.stack.id + ':' + context.stack.name} defaultValue={context.stack.name}
                onBlur={event => {
                  const input = event.currentTarget;
                  input.value = input.value.trim() || context.stack.name;
                  if (input.value !== context.stack.name) context.onUpdateName(input.value);
                }}
                onKeyDown={event => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                  if (event.key === 'Escape') event.currentTarget.value = context.stack.name;
                }}
              />
            </div>

            <div className="detailsPanel__kv">
              <span>Cards</span>
              <span className="mono">{context.count}</span>
            </div>

            <div className="detailsPanel__field">
              <label htmlFor="stack-sort-key">Sort by</label>
              <select
                id="stack-sort-key"
                value={context.sortKey}
                onChange={(event) => context.onChangeSortKey(event.currentTarget.value as StackSortKey)}
              >
                <option value="name">Name</option>
                <option value="created">Date added</option>
              </select>
            </div>
          </div>

          <div className="detailsPanel__actions">
            <button className="btn btn--ghost btn--tiny" type="button" onClick={context.onSort}>
              <ArrowDownAZ />Sort
            </button>
            <button className="btn btn--ghost btn--tiny" type="button" onClick={context.onShuffle}>
              <Shuffle />Shuffle
            </button>
            <button className="btn btn--ghost btn--tiny" type="button" onClick={context.onSplit}>
              <Ungroup />Split in half
            </button>
          </div>
        </>
      ) : null}

      {context.kind === 'closed-target' ? (
        <>
          <div className="detailsPanel__section">
            <div className="detailsPanel__field">
              <label htmlFor="closed-target-name">Name</label>
              <input
                id="closed-target-name"
                value={context.widget.title}
                onChange={(event) => context.onUpdateName(event.currentTarget.value)}
              />
            </div>

            <div className="detailsPanel__field">
              <label htmlFor="closed-target-description">Description</label>
              <textarea
                id="closed-target-description"
                rows={3}
                value={context.widget.description}
                onChange={(event) => context.onUpdateDescription(event.currentTarget.value)}
              />
            </div>

            <div className="detailsPanel__kv">
              <span>Cards</span>
              <span className="mono">{context.count}</span>
            </div>

            <div className="detailsPanel__field">
              <label htmlFor="closed-target-layout">Initial layout</label>
              <select
                id="closed-target-layout"
                value={context.widget.layout}
                onChange={(event) => context.onUpdateLayout(event.currentTarget.value as CategoryWidgetData['layout'])}
              >
                <option value="stack">Stack</option>
                <option value="fan">Fan</option>
              </select>
            </div>

            <div className="detailsPanel__field">
              <label htmlFor="closed-target-capacity-mode">Capacity</label>
              <select
                id="closed-target-capacity-mode"
                value={context.widget.capacityMode}
                onChange={(event) =>
                  context.onUpdateCapacityMode(event.currentTarget.value as CategoryWidgetData['capacityMode'])
                }
              >
                <option value="unlimited">Unlimited</option>
                <option value="limited">Limited</option>
              </select>
            </div>

            {context.widget.capacityMode === 'limited' ? (
              <div className="detailsPanel__field">
                <label htmlFor="closed-target-capacity">Max cards</label>
                <input
                  id="closed-target-capacity"
                  type="number"
                  min={1}
                  value={context.widget.capacity ?? 1}
                  onChange={(event) => context.onUpdateCapacity(Number(event.currentTarget.value) || 1)}
                />
              </div>
            ) : null}

            <div className="detailsPanel__field">
              <label htmlFor="closed-target-tags">Allowed tags</label>
              <TagInput key={context.widget.id}
                id="closed-target-tags" aria-describedby="closed-tags-help"
                placeholder="Separate tags with commas"
                tags={context.widget.allowedTags}
                onTags={context.onUpdateAllowedTags}
              />
              <span className="hint" id="closed-tags-help">Leave blank to accept all cards. Otherwise, a card needs at least one matching tag.</span>
            </div>
          </div>

          <div className="detailsPanel__actions">
            <button className="btn btn--ghost btn--tiny btn--dangerSoft" type="button" onClick={context.onDelete}>
              <Trash2 />Remove category
            </button>
          </div>
        </>
      ) : null}

      {(context.kind === 'pre-sort-widget' || context.kind === 'qsort-widget') && onEditQSortDesign ? <div className="detailsPanel__section"><button className="btn btn--ghost" onClick={onEditQSortDesign}>Edit Q-Sort design</button></div> : null}

      {context.kind === 'card' ? (
        <>
          <div className="detailsPanel__cardHeader">
            <div className="detailsPanel__thumbWrap">
              <CardPreview card={context.card} showPreviewButton={false} />
            </div>
            <div className="detailsPanel__titleBlock">
              <div className="detailsPanel__title">{context.card.meta.name || '(Unnamed card)'}</div>
              <div className="detailsPanel__kind">{formatCardKind(context.card.kind)}</div>
            </div>
          </div>

          {context.card.kind === 'image' && context.onOpenPreview ? (
            <div className="detailsPanel__section"><button className="btn btn--ghost btn--tiny" type="button" onClick={context.onOpenPreview}><ZoomIn />Enlarge image</button></div>
          ) : null}

          {context.card.kind === 'video' ? (
            <div className="detailsPanel__section">
              <div className="detailsPanel__field">
                <span id="card-video-preview">Video preview</span>
                <div className="detailsPanel__videoFrame">
                  {context.card.src ? (
                    <video
                      className="detailsPanel__video" aria-labelledby="card-video-preview"
                      src={context.card.src}
                      poster={context.card.posterSrc}
                      controls
                      playsInline
                      preload="metadata"
                    />
                  ) : (
                    <div className="detailsPanel__videoEmpty">The video is missing. Check the original file.</div>
                  )}
                </div>
                {context.card.src && context.onOpenPreview ? (
                  <div className="detailsPanel__inlineActions">
                    <button className="btn btn--ghost btn--tiny" type="button" onClick={context.onOpenPreview}>
                      <Play />Open video
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="detailsPanel__section">
            {context.card.kind === 'text' ? (
              <>
                <div className="detailsPanel__field">
                  <label htmlFor="card-meta-front-text">Text on card</label>
                  <textarea rows={4}
                    id="card-meta-front-text" aria-describedby="card-text-help"
                    value={context.card.meta.frontText || ''}
                    {...cardMetaEditHandlers}
                    onChange={(event) => context.onUpdateMeta({ frontText: event.currentTarget.value })}
                  />
                  <span className="hint" id="card-text-help">Leave blank to show the card name.</span>
                  <button type="button" className="btn btn--ghost btn--tiny" onClick={context.onOpenPreview}><ZoomIn />Read full text</button>
                </div>

                <div className="detailsPanel__field">
                  <label htmlFor="card-meta-color">Color</label>
                  <select
                    id="card-meta-color"
                    value={context.card.meta.color || 'slate'}
                    {...cardMetaEditHandlers}
                    onChange={(event) => context.onUpdateMeta({ color: event.currentTarget.value as TextCardColorKey })}
                  >
                    {TEXT_CARD_COLOR_KEYS.map((color) => (
                      <option key={color} value={color}>
                        {TEXT_CARD_COLOR_LABELS[color]}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            ) : null}
            <div className="detailsPanel__field">
              <label htmlFor="card-meta-name">Name</label>
              <input
                id="card-meta-name"
                value={context.card.meta.name}
                {...cardMetaEditHandlers}
                onChange={(event) => context.onUpdateMeta({ name: event.currentTarget.value })}
              />
            </div>

            <div className="detailsPanel__field">
              <label htmlFor="card-meta-notes">Notes</label>
              <textarea
                id="card-meta-notes" aria-describedby="card-notes-help"
                rows={4}
                value={context.card.meta.notes}
                {...cardMetaEditHandlers}
                onChange={(event) => context.onUpdateMeta({ notes: event.currentTarget.value })}
              />
              <span className="hint" id="card-notes-help">Project exports include these notes.</span>
            </div>

            <div className="detailsPanel__field">
              <label htmlFor="card-meta-tags">Tags</label>
              <TagInput key={context.card.id}
                id="card-meta-tags"
                placeholder="Separate tags with commas"
                tags={context.card.meta.tags}
                {...cardMetaEditHandlers}
                onTags={tags => context.onUpdateMeta({ tags })}
              />
            </div>


          </div>

          <div className="detailsPanel__section">
            {context.card.kind === 'video' ? (
              <>
                <div className="detailsPanel__kv">
                  <span>Duration</span>
                  <span>{formatDurationLabel(context.card.meta.durationSec) || 'Unknown'}</span>
                </div>
                {context.card.meta.originalFileName ? (
                  <div className="detailsPanel__kv">
                    <span>File</span>
                    <span>{context.card.meta.originalFileName}</span>
                  </div>
                ) : null}
              </>
            ) : null}
            {context.closedContainer ? (
              <div className="detailsPanel__kv">
                <span>Location</span>
                <span>{`${context.closedContainer.name} (${context.closedContainer.count})`}</span>
              </div>
            ) : (
              <div className="detailsPanel__kv">
                <span>Stack</span>
                <span>{context.stack ? `${context.stack.name} (${context.stack.count})` : 'Not in a stack'}</span>
              </div>
            )}
            {addToStack}
          </div>

          <div className="detailsPanel__actions">
            <button className="btn btn--ghost btn--tiny" type="button" onClick={context.onBringToFront}>
              <ArrowUpToLine />Bring to front
            </button>
            {context.onRemoveFromStack ? (
              <button className="btn btn--ghost btn--tiny" type="button" onClick={context.onRemoveFromStack}>
                <Ungroup />Remove from stack
              </button>
            ) : null}
            <button className="btn btn--ghost btn--tiny btn--dangerSoft" type="button" onClick={context.onDeleteCard}>
              <Trash2 />Delete card
            </button>
          </div>
        </>
      ) : null}
    </aside>
  );
}
