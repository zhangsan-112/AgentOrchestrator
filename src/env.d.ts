import type { OrchestratorAPI } from '../shared/types';

declare global {
  interface Window {
    orchestrator?: OrchestratorAPI;
  }
}

export {};
