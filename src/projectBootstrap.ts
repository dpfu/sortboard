import type { Handoff } from './study/Handoff';
import { persistListProjects, persistGetActiveProjectId, persistSetActiveProjectId, persistGetHandoff, type PersistedProjectV1 } from './persist';

type ProjectBootstrapResult = {
  handoff: Handoff | null;
  projects: PersistedProjectV1[];
  activeProjectId: string | null;
  firstVisit: boolean;
};

let projectBootstrapPromise: Promise<ProjectBootstrapResult> | null = null;

export function bootstrapProjectsOnce() {
  if (!projectBootstrapPromise) {
    projectBootstrapPromise = (async () => {
      const listed = await persistListProjects();
      const firstVisit = listed.length === 0;

      const handoff = await persistGetHandoff();
      if (handoff && !listed.some(p => p.id === handoff.projectId && p.study)) throw new Error('Missing handover study.');
      let active = handoff?.projectId ?? await persistGetActiveProjectId();
      if (!active || !listed.some((p) => p.id === active)) {
        active = listed[0]?.id || null;
        if (active) {
          await persistSetActiveProjectId(active);
        }
      }

      return { projects: listed, activeProjectId: active, firstVisit, handoff };
    })().finally(() => {
      projectBootstrapPromise = null;
    });
  }

  return projectBootstrapPromise;
}
