import { expect, it } from 'vitest';
import { makeCard } from './testFixtures/card';
import { boardPanGutter } from './camera';
import { placeNewCards } from './setupPlacement';

it('keeps large Open imports reachable within the camera gutters without covering other cards', () => {
  const size = {w: 240, h: 300};
  const cards = Array.from({length: 60}, (_, i) => makeCard(String(i)));
  const existing = {...makeCard('existing'), x: 28, y: 76};
  const gutter = boardPanGutter(1200, 800);
  const placed = placeNewCards(null, [existing], cards, card => ({...size,x:card.x,y:card.y}));
  expect(placed.map(card => card.id)).toEqual(cards.map(card => card.id));
  placed.forEach(({x, y}, i) => {
    expect(x).toBeGreaterThanOrEqual(-gutter.x);
    expect(y).toBeGreaterThanOrEqual(-gutter.y);
    expect(x + size.w).toBeLessThanOrEqual(1200 + gutter.x);
    expect(y + size.h).toBeLessThanOrEqual(800 + gutter.y);
    expect([existing, ...placed.slice(0, i)].some(other =>
      Math.abs(other.x - x) < size.w && Math.abs(other.y - y) < size.h)).toBe(false);
  });
});
