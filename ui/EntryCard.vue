<script setup lang="ts">
import { vHint } from "./tooltips.ts";
import MeaningSummary from "./MeaningSummary.vue";
import SearchSnippets from "./SearchSnippets.vue";
import { useWorkbench } from "./application.ts";
import { MarkedText } from "./highlights.ts";
import type { Card } from "./list-rows.ts";

const props = defineProps<{ card: Card; rootId?: string; derived?: boolean }>();
const { actions, state } = useWorkbench();
function activate(event: MouseEvent) {
  const target = event.target instanceof Element && event.target.closest<HTMLElement>("[data-entry-tag-index]");
  if (target) {
    event.stopPropagation();
    event.preventDefault();
    actions.applyTagFilter(props.card.entry, target.dataset.entryTagValue || "");
  } else {
    void actions.switchToEntry(props.card.entry.id, { rootId: props.rootId ?? "" });
  }
}
</script>

<template>
  <button type="button" :class="[
    derived ? 'derived-entry-row' : 'entry-card',
    { active: state.selectedEntryId === card.entry.id, 'root-card': !derived && rootId,
      'compact-entry-card': !derived && card.compact, 'body-only-entry-card': !derived && !card.compact && !card.footer },
  ]" :data-entry-id="card.entry.id" :data-root-id="rootId"
    :aria-current="state.selectedEntryId === card.entry.id ? 'true' : undefined"
    @click="activate" @contextmenu.stop.prevent="actions.showEntryContextMenu($event, card.entry, { rootId: rootId || '' })">
    <component :is="derived ? 'span' : 'div'" :class="derived ? 'derived-entry-line' : 'entry-card-header'">
      <strong><MarkedText :value="card.lemma" /></strong>
      <small v-if="card.subtitle.length"><template v-for="(text, i) of card.subtitle">{{ i ? ' · ' : '' }}<MarkedText :value="text" /></template></small>
      <span v-if="derived && card.meanings.length" class="derived-entry-meaning"><MeaningSummary :items="card.meanings" /></span>
    </component>
    <div v-if="!derived" class="entry-card-body">
      <p v-if="card.meanings.length"><MeaningSummary :items="card.meanings" /></p>
      <SearchSnippets :items="card.hints" />
    </div>
    <SearchSnippets v-else :items="card.hints" />
    <div v-if="card.footer" class="entry-card-footer">
      <div v-if="card.chips.length || card.hiddenTitle" class="chip-row">
        <span v-for="chip in card.chips" :key="chip.tag" :class="chip.classes"
          :data-entry-tag-index="card.filterByTag ? chip.index : undefined"
          :data-entry-tag-value="card.filterByTag ? chip.tag : undefined"
          data-app-tooltip="always" data-app-tooltip-wrap="true" data-app-tooltip-variant="tag-info"
          v-hint="chip.tooltip" :aria-label="chip.text">
          <span class="chip-label"><MarkedText :value="chip.label" /><small v-if="chip.rawLabel" class="tag-identity-raw">{{ chip.rawLabel }}</small></span>
        </span>
        <span v-if="card.hiddenTitle" class="chip ellipsis-chip" data-app-tooltip="always" data-app-tooltip-wrap="true"
          data-app-tooltip-variant="chip-list" v-hint="card.hiddenTooltip" tabindex="0" :aria-label="card.hiddenTitle">...</span>
      </div>
      <div v-if="card.badges.length" class="entry-quality-issues" :aria-label="card.issuesLabel">
        <span v-for="issue in card.badges" :key="issue.id" class="entry-quality-issue" :class="issue.severity">
          <span class="entry-quality-issue-label">{{ issue.title }}</span>
          <span class="entry-quality-issue-tooltip" role="tooltip">
            <strong>{{ issue.title }}</strong>
            <small>{{ issue.info }}</small>
            <span>{{ issue.detail || issue.title }}</span>
          </span>
        </span>
      </div>
    </div>
  </button>
</template>
