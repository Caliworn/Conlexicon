import type { Page } from "@playwright/test";
import type { TestServer } from "../test-server.mts";

export type Target = "base" | "vue";
export interface Measurement {
  action: string;
  ms?: number | null;
  [detail: string]: unknown;
}

export interface Experiment {
  app: TestServer;
  page: Page;
  go(): Promise<void>;
  stable(page: Page): Promise<void>;
  settle(page: Page): Promise<void>;
  emit(measurement: Measurement): void;
  entryCount: number;
  output: string;
  kind: Target;
  assets: string[];
  workers: Set<string>;
  cycles: number;
}
