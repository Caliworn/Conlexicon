#!/usr/bin/env node
import { runChecks } from "./business-checks.mts";

runChecks("all").catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
