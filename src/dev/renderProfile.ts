import type { ProfilerOnRenderCallback } from 'react';

export interface RenderSample {
  id: string;
  path: string;
  phase: string;
  actualDuration: number;
  baseDuration: number;
  startTime: number;
  commitTime: number;
}

declare global {
  interface Window {
    __CAMPUS_PROFILE__?: RenderSample[];
  }
}

export const recordRender: ProfilerOnRenderCallback = (
  id,
  phase,
  actualDuration,
  baseDuration,
  startTime,
  commitTime,
) => {
  if (!import.meta.env.DEV) return;
  const samples = window.__CAMPUS_PROFILE__ ?? [];
  samples.push({
    id,
    path: window.location.pathname,
    phase,
    actualDuration,
    baseDuration,
    startTime,
    commitTime,
  });
  if (samples.length > 1000) samples.shift();
  window.__CAMPUS_PROFILE__ = samples;
};
