#!/usr/bin/env node
// Run the installed Vue checker on negative examples under the same options
// as the production project. No expected-error annotations or ambient .vue shim.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const scratch = path.join(root, ".tmp");
fs.mkdirSync(scratch, { recursive: true });
const folder = fs.mkdtempSync(path.join(scratch, "vue-check-"));
const put = (name, source) => fs.writeFileSync(path.join(folder, name), source);
const command = createRequire(import.meta.url).resolve("vue-tsc/bin/vue-tsc.js");
const cases = {
  Template: ['{{ entry.missing }}', /Property 'missing' does not exist/],
  Prop: ['<Input :count="entry.lemma" />', /Type 'string' is not assignable to type 'number'/],
  Event: ['<Input :count="2" @pick="(id: number) => id" />', /Type .*not assignable to type .*string/],
  Unknown: ['<Input :count="2" :misspelled="true" />', /misspelled.*does not exist/],
  Null: ['{{ entry.note.length }}', /possibly 'null'/],
  Valid: ['<Input :count="entry.lemma.length" @pick="id => id.toUpperCase()" />{{ entry.note?.length }}', null],
};

try {
  put("tsconfig.json", JSON.stringify({
    extends: "../../tsconfig.vue.json",
    files: ["Input.vue", ...Object.keys(cases).map(name => name + ".vue")],
    include: [],
  }));
  put("Input.vue", `<script setup lang="ts">
defineProps<{ count: number }>();
const emit = defineEmits<{ pick: [id: string] }>();
</script>
<template><button @click="emit('pick', 'example')">{{ count }}</button></template>`);
  for (const [name, [markup]] of Object.entries(cases)) {
    put(name + ".vue", `<script setup lang="ts">
import Input from "./Input.vue";
defineProps<{ entry: { lemma: string; note: string | null } }>();
</script>
<template><Input :count="1" />${markup}</template>`);
  }

  const check = spawnSync(process.execPath, [command, "-p", folder, "--noEmit", "--pretty", "false"], {
    cwd: root, encoding: "utf8", timeout: 120_000,
  });
  if (check.error) throw check.error;
  const output = check.stdout + check.stderr;
  assert.equal(check.status, 2, output);
  const errors = output.split(/\r?\n/).filter(line => line.includes("error TS"));
  for (const [name, [, failure]] of Object.entries(cases)) {
    const found = errors.filter(line => line.includes(name + ".vue("));
    assert.equal(found.length, failure ? 1 : 0, output);
    if (failure) assert.match(found[0], failure, output);
  }
  assert.equal(errors.length, Object.values(cases).filter(([, error]) => error).length, output);
  console.log("Vue SFC checks rejected all five invalid bindings and accepted the valid component.");
} finally {
  fs.rmSync(folder, { recursive: true, force: true });
}
