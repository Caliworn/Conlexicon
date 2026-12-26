<script setup lang="ts">
import { computed } from "vue";
import type { InfoBody } from "../app/core/dialogs.ts";
import { useWorkbench } from "./application.ts";
import { SHORTCUT_HELP_GROUPS, CORPUS_SYNTAX_HELP } from "./help.ts";

defineProps<{ body: InfoBody }>();
const { tr, screen } = useWorkbench();
const help = computed(() => CORPUS_SYNTAX_HELP[screen.language === "zh" ? "zh" : "en"]);
const syntax = ["Lemma", "Replace", "Condition", "Context", "Else", "Spacing"];
function paragraphs(text: string) {
  return text.split(/\n{2,}/).map(line => line.trim()).filter(Boolean);
}
function fragments(text: string) {
  return text.split(/`([^`]+)`/g);
}
</script>

<template>
  <template v-if="'text' in body">
    <p v-for="(paragraph, index) in paragraphs(body.text)" :key="index">
      <template v-for="(line, number) in paragraph.split('\n')" :key="number"><br v-if="number">{{ line }}</template>
    </p>
  </template>
  <div v-else-if="body.topic === 'shortcuts'" class="shortcut-help">
    <p>{{ tr('shortcutHelpIntro') }}</p>
    <section v-for="group in SHORTCUT_HELP_GROUPS" :key="group.title" class="shortcut-help-group">
      <h3>{{ tr(group.title) }}</h3>
      <dl>
        <div v-for="[keys, label] in group.rows" :key="keys"><dt><kbd>{{ keys }}</kbd></dt><dd>{{ tr(label) }}</dd></div>
      </dl>
    </section>
  </div>
  <template v-else-if="body.topic === 'morphology'">
    <p>{{ tr('morphologyRuleMatchingHelp') }}</p>
    <p>{{ tr('morphologySlotAssignmentHelp') }}</p>
    <p>{{ tr('morphologySavedCountsHelp') }}</p>
    <div class="syntax-help">
      <h3>{{ tr('morphologySyntaxTitle') }}</h3>
      <p>{{ tr('morphologySyntaxIntro') }}</p>
      <ul><li v-for="item in syntax" :key="item">{{ tr('morphologySyntax' + item) }}</li></ul>
      <p>{{ tr('morphologySyntaxExamples') }}</p>
    </div>
  </template>
  <div v-else class="syntax-help corpus-syntax-help">
    <p>{{ help.intro }}</p>
    <section v-for="section in help.sections" :key="section.title">
      <h3>{{ section.title }}</h3>
      <ul>
        <li v-for="item in section.items" :key="item">
          <template v-for="(piece, index) in fragments(item)" :key="index">
            <code v-if="index % 2">{{ piece }}</code><template v-else>{{ piece }}</template>
          </template>
        </li>
      </ul>
      <pre v-if="'code' in section && section.code"><code>{{ section.code.join('\n') }}</code></pre>
    </section>
  </div>
</template>
