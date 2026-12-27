#!/usr/bin/env node
require("./business-checks.mts").runChecks("all").catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
