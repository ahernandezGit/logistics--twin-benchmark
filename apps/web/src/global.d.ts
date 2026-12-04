import type { BenchmarkReport, LeakTestReport } from '@ltb/core';

export interface LtbAutomationState {
  status: 'idle' | 'running' | 'done' | 'error';
  task: 'benchmark' | 'leak' | 'explore';
  report: BenchmarkReport | null;
  leakReport: LeakTestReport | null;
  error: string | null;
}

declare global {
  interface Window {
    __LTB__: LtbAutomationState;
  }
}

export {};
