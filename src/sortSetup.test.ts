import { describe, expect, it } from 'vitest';
import type { CardData, CategoryWidgetData } from './types';
import { createClosedWorkflow, getClosedCategoryWidgets, buildNormalDistributionBuckets } from './workflow';
import { closedSortIssue, sortSetupIssue } from './sortSetup';
import { anchorAt } from './study/layout';
import { createTestProject } from './testFixtures/project';

const closed = createClosedWorkflow(1200, 800);
const target = getClosedCategoryWidgets(closed, closed.stages[0].id)[0];
const category = (capacity: number, ...allowedTags: string[]): CategoryWidgetData =>
  ({ ...target, capacityMode: 'limited', capacity, allowedTags });
const sample = createTestProject().board.cards[0];
const card = (...tags: string[]): CardData => ({ ...sample, meta: { ...sample.meta, tags } });

describe('Closed sort feasibility', () => {
  it('reports the card that has no matching category', () => {
    expect(closedSortIssue([card('b')], [category(1, 'a')])).toContain(sample.meta.name);
    expect(closedSortIssue([card()], [category(1, 'a')])).toMatch(/No category/);
  });
  it('recognizes competing constraints despite spare places elsewhere', () => {
    expect(closedSortIssue([card('a'), card('a')], [category(1, 'a'), category(2, 'b')])).toMatch(/matching places/);
  });
  it('can move flexible cards through multiple categories to free a place', () => {
    const categories = [category(1, 'a'), category(1, 'b'), category(1, 'c')];
    expect(closedSortIssue([card('a', 'b'), card('b', 'c'), card(' A ')], categories)).toBeNull();
    expect(closedSortIssue([card('a'), card('b'), card('c')], categories)).toBeNull();
  });
  it('retains the total capacity warning and supports unrestricted categories', () => {
    expect(closedSortIssue([card(), card()], [category(1)])).toMatch(/1 place for 2 cards/);
    expect(sortSetupIssue([card(), card('other')], closed, 'closed')).toBeNull();
  });
  it('agrees with exhaustive placement for three categories and all triples of tag sets', () => {
    const tags = ['a', 'b', 'c'];
    const categories = tags.map(tag => category(1, tag));
    const choices = Array.from({ length: 8 }, (_, mask) => tags.filter((_, n) => mask & (1 << n)));
    for (const a of choices) for (const b of choices) for (const c of choices) {
      const possible = a.some(x => b.some(y => x !== y && c.some(z => z !== y && z !== x)));
      expect(closedSortIssue([card(...a), card(...b), card(...c)], categories) === null).toBe(possible);
    }
  });
});

describe('Q-Sort labels', () => {
  const anchors = { disagree: 'left', undecided: 'center', agree: 'right' };
  it.each(Array.from({ length: 13 }, (_, i) => i + 3))('keeps %i positions symmetric with at most one center', count => {
    const buckets = buildNormalDistributionBuckets(24, count);
    const values = buckets.map(b => Number(b.label));
    expect(new Set(values).size).toBe(count);
    expect(values.filter(v => v === 0)).toHaveLength(count % 2);
    expect(values.every((v, i) => v === -values[count - i - 1])).toBe(true);
    expect(buckets.reduce((sum, b) => sum + b.capacity, 0)).toBe(24);
    const labels = buckets.map((_, i) => anchorAt(anchors, i, count)).filter(Boolean);
    expect(labels).toEqual(count % 2 ? ['left', 'center', 'right'] : ['left', 'right']);
  });
});
