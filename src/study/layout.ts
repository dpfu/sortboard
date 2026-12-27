import * as React from 'react';
import { studyCopy } from './copy';
import type { StudyDefinition } from './model';
import { studyGridWidths } from '../stageSurface';
import type { StudyTextLayout } from '../types';

export function anchorAt(anchors: StudyDefinition['anchors'], index: number, count: number) {
  if (!anchors) return '';
  if (index === 0) return anchors.disagree;
  if (index === count - 1) return anchors.agree;
  return index === (count - 1) / 2 ? anchors.undecided : '';
}

export function displayLabel(label: string) {
  return /^[1-9]\d*$/.test(label) ? '+' + label : label;
}

// Measure once with the board's actual fonts. Replay and resume must use the
// original dimensions even when the new window would wrap text differently.
export function measureStudyText(study: StudyDefinition, prompt: string, viewportWidth: number, preview = false): StudyTextLayout {
  const anchors = studyCopy(study).scale;
  const { width, bucketW } = studyGridWidths(viewportWidth, study.scale.length, preview);
  const probe = document.createElement('div');
  probe.className = 'boardSurface--qsortGrid boardSurface--study';
  probe.lang = study.taskLanguage || 'en';
  probe.style.cssText = 'position:fixed;visibility:hidden;inset:0 auto auto 0;pointer-events:none';
  const heading = document.createElement('h1');
  heading.className = 'studyBoard__prompt';
  heading.style.width = width + 'px';
  heading.textContent = prompt;
  probe.append(heading);
  const headers = study.scale.map((position, i) => {
    const header = document.createElement('div');
    header.className = 'widgetBucket__footer';
    header.style.width = bucketW + 'px';
    header.style.height = 'auto';
    const label = document.createElement('div');
    label.className = 'widgetBucket__label';
    label.textContent = displayLabel(position.label);
    const anchor = document.createElement('div');
    anchor.className = 'studyBoard__anchor';
    anchor.textContent = anchorAt(anchors, i, study.scale.length);
    header.append(label, anchor);
    probe.append(header);
    return header;
  });
  document.body.append(probe);
  try {
    return {
      promptHeight: Math.max(72, heading.offsetHeight + 12),
      headerHeight: Math.max(64, ...headers.map(header => header.offsetHeight + 2)),
    };
  } finally { probe.remove(); }
}

export function useStudyPreviewLayout(study: StudyDefinition | undefined, width: number) {
  const [layout, setLayout] = React.useState<StudyTextLayout>();
  React.useLayoutEffect(() => {
    const next = study && measureStudyText(study, study.rounds[0].prompt, width, true);
    setLayout(prev => prev?.promptHeight === next?.promptHeight && prev?.headerHeight === next?.headerHeight ? prev : next);
  }, [study, width]);
  return layout;
}
