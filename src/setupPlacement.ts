import { boardPanGutter } from './camera';
import type { CardData } from './types';

type Bounds = { x: number; y: number; w: number; h: number };

function freePosition(area: Bounds, occupied: Bounds[], w: number, h: number, gap: number) {
  let y = area.y;
  while (y + h <= area.y + area.h) {
    const row = occupied.filter(box => y < box.y + box.h + gap && y + h + gap > box.y);
    let x = area.x;
    for (const box of row) {
      if (x + w + gap <= box.x) break;
      x = Math.max(x, box.x + box.w + gap);
    }
    if (x + w <= area.x + area.w) return { x, y };
    if (!row.length) break;
    y = Math.min(...row.map(box => box.y + box.h + gap));
  }
}

// Keep the existing layout intact. Fill the visible area before expanding into the camera gutters.
export function placeNewCards(board: HTMLElement | null, existing: CardData[], added: CardData[],
  bounds: (card: CardData) => Bounds) {
  const view = board?.getBoundingClientRect();
  const canvas = board?.querySelector('.boardCanvas')?.getBoundingClientRect();
  const width = board?.clientWidth || 1200, height = board?.clientHeight || 800;
  const visible = {
    x: Math.round((view?.left ?? 0) - (canvas?.left ?? 0)) + 28,
    y: Math.round((view?.top ?? 0) - (canvas?.top ?? 0)) + 76,
    w: width - 48, h: height - 96,
  };
  const gutter = boardPanGutter(width, height);
  const world = { x: -gutter.x, y: -gutter.y, w: width + 2 * gutter.x, h: height + 2 * gutter.y };
  const nearby = { ...visible, w: width + gutter.x - visible.x, h: height + gutter.y - visible.y };
  const occupied = existing.map(bounds);
  return added.map((card, index) => {
    const {w,h} = bounds(card);
    occupied.sort((a, b) => a.x - b.x);
    const offset = (index % 8) * 16;
    const pos = freePosition(visible, occupied, w, h, 48)
      ?? freePosition(nearby, occupied, w, h, 24)
      ?? freePosition(world, occupied, w, h, 8)
      ?? { x: visible.x + offset, y: visible.y + offset };
    occupied.push({...pos, w, h});
    return {...card, ...pos};
  });
}
