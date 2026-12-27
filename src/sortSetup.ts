import type { CardData, CategoryWidgetData, SortType, SortWorkflowData } from './types';
import { getClosedCategoryWidgets, getQSortWidget, isWorkflowConfiguredForSorting } from './workflow';
import { acceptsTags } from './widgetSort';

export function countLabel(count: number, singular: string, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function closedSortIssue(cards: CardData[], categories: CategoryWidgetData[]) {
  const limits = categories.map(category => category.capacityMode === 'limited' ? category.capacity ?? 1 : cards.length);
  const total = limits.reduce((sum, limit) => sum + limit, 0);
  if (total < cards.length) {
    return `The categories have ${countLabel(total, 'place')} for ${countLabel(cards.length, 'card')}. Select a category and increase “Max cards”.`;
  }
  if (categories.every(category => !category.allowedTags.length)) return null;
  const choices = cards.map(card => categories.flatMap((category, i) => acceptsTags(category, card) ? [i] : []));
  const blocked = choices.findIndex(list => !list.length);
  if (blocked >= 0) {
    return `No category accepts “${cards[blocked].meta.name}”. Check the card tags or the allowed tags in each category.`;
  }

  // Capacitated bipartite matching. Move a flexible card to another category
  // if that is the only way to leave space for a more restricted card.
  const assigned = categories.map((): number[] => []);
  function place(card: number, visited: Set<number>): boolean {
    for (const i of choices[card]) {
      if (visited.has(i)) continue;
      visited.add(i);
      if (assigned[i].length < limits[i]) {
        assigned[i].push(card);
        return true;
      }
      const index = assigned[i].findIndex(other => place(other, visited));
      if (index >= 0) {
        assigned[i][index] = card;
        return true;
      }
    }
    return false;
  }
  return choices.every((_, i) => place(i, new Set())) ? null :
    'Some cards have too few matching places. Increase “Max cards” in a matching category or change its allowed tags.';
}

export function sortSetupIssue(cards: CardData[], workflow: SortWorkflowData, type: SortType, studyCapacity?: number) {
  if (!cards.length) return 'Add at least one card to begin.';
  if (!isWorkflowConfiguredForSorting(workflow, type)) {
    return type === 'closed' ? 'Add at least one category before starting.' : 'Finish configuring this sort before starting.';
  }
  if (type === 'closed') {
    const stage = workflow.stages.find(s => s.kind === 'closed-sort');
    return closedSortIssue(cards, getClosedCategoryWidgets(workflow, stage?.id));
  }
  if (type === 'qsort') {
    const stage = workflow.stages.find(s => s.kind === 'qsort');
    const capacity = studyCapacity ?? getQSortWidget(workflow, stage?.id)!.buckets.reduce((sum, b) => sum + b.capacity, 0);
    if (studyCapacity === undefined ? capacity < cards.length : capacity !== cards.length) {
      return `The grid has ${countLabel(capacity, 'place')} for ${countLabel(cards.length, 'card')}. Choose “${studyCapacity === undefined ? 'Set up tasks and rounds' : 'Edit Q-Sort design'}”, then “Fit to ${cards.length} cards”.`;
    }
  }
  return null;
}
