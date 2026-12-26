<script setup lang="ts">
import EditorView from "./views/EditorView.vue";
import DictionaryManagerView from "./views/DictionaryManagerView.vue";
import AnalysisView from "./views/AnalysisView.vue";
import QualityView from "./views/QualityView.vue";
import SettingsView from "./views/SettingsView.vue";
import DocsView from "./views/DocsView.vue";
import CorpusView from "./views/CorpusView.vue";
import MorphologyFunctionsView from "./views/MorphologyFunctionsView.vue";
import MorphologyTablesView from "./views/MorphologyTablesView.vue";
import TagsView from "./views/TagsView.vue";
import IpaView from "./views/IpaView.vue";
import Navigation from "./Navigation.vue";
import NetworkOverlay from "./NetworkOverlay.vue";
import QuickEntry from "./QuickEntry.vue";
import Overlays from "./Overlays.vue";
import { provide, onMounted, onBeforeUnmount } from "vue";
import { application, createApplication } from "./application.ts";

// The workspace and all its DOM references belong to this root component.
// Let Vue release them with the component, including on an early unmount.
const workspace = createApplication();
provide(application, workspace);
onMounted(() => {
  workspace.connect();
  void workspace.start();
});
onBeforeUnmount(workspace.dispose);

const { actions, tr, screen, views: { shell } } = workspace;
const { ui } = shell;
</script>

<template>
  <p v-if="screen.starting" class="app-connecting" role="status">{{ tr("connecting") }}</p>
  <div class="app-shell" id="appShell" :data-nav-state="ui.nav"
    :data-browser-state="ui.drawer === 'entries' ? 'drawer' : 'expanded'"
    :data-nav-drawer="ui.drawer === 'nav' ? 'open' : 'closed'"
    :data-browser-drawer="ui.drawer === 'entries' ? 'open' : 'closed'" @transitionend="actions.onAppShellTransitionend">
    <Navigation />
    <main class="workspace" :ref="shell.workspace" @scroll.passive="actions.onWorkspaceScroll">
      <EditorView />
      <DictionaryManagerView />
      <AnalysisView />
      <QualityView />
      <SettingsView />
      <DocsView />
      <CorpusView />
      <MorphologyFunctionsView />
      <MorphologyTablesView />
      <TagsView />
      <IpaView />
    </main>
  </div>

  <!-- The skins grant acrylic to the last visible body layer. Keep these
       before shared dialogs so a confirmation can cover quick entry. -->
  <Teleport to="body">
    <NetworkOverlay />
    <QuickEntry />
  </Teleport>
  <Overlays />
</template>
