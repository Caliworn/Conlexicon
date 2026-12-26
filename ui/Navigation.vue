<script setup lang="ts">
import { useWorkbench } from "./application.ts";
import { labels } from "../app/core/page-registry.ts";

const { actions, tr, state, screen, views: { appearance, shell } } = useWorkbench();
const { ui } = shell;
const { current, busy, pickerBusy, opened, label } = appearance;
</script>

<template>
  <header class="mobile-app-bar" id="mobileAppBar" :hidden="!ui.mobile" :ref="shell.bar">
    <button class="mobile-app-bar-button" id="mobileNavButton" data-control-tone="neutral" data-control-disclosure type="button" aria-controls="appNav"
      :aria-expanded="ui.drawer === 'nav'" data-app-tooltip="always" :ref="shell.navButton"
      :aria-label="tr(ui.drawer === 'nav' ? 'closeToolNavigation' : 'openToolNavigation')" @click="shell.toggle('nav')">
      <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 7h16M4 12h16M4 17h16"></path>
      </svg>
    </button>
    <span class="mobile-app-bar-title" id="mobileCurrentViewLabel">{{ tr(labels[state.activeView]) }}</span>
    <div class="mobile-app-bar-actions">
      <button class="mobile-app-bar-button" id="mobileEntryListButton" data-control-tone="neutral" data-control-disclosure type="button" aria-controls="entryBrowser"
        :aria-expanded="ui.drawer === 'entries'" data-app-tooltip="always" :ref="shell.listButton"
        :hidden="state.activeView !== 'editor'" :disabled="!screen.online || !screen.hasDictionary"
        :aria-label="tr(ui.drawer === 'entries' ? 'closeEntryList' : 'openEntryList')" @click="shell.toggle('entries')">
        <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M8 6h12M8 12h12M8 18h12"></path>
          <path d="M4 6h.01M4 12h.01M4 18h.01"></path>
        </svg>
      </button>
      <button class="mobile-app-bar-button mobile-new-entry-button" data-control-tone="accent" data-control-emphasis="outline" id="mobileNewEntryButton"
        :hidden="state.activeView !== 'editor'" :disabled="!screen.online || !screen.hasDictionary" type="button" data-app-tooltip="always" :aria-label="screen.newEntryLabel" :aria-description="screen.shiftHint"
        :data-app-tooltip-label="screen.newEntryLabel + ' · ' + screen.shiftHint" data-app-tooltip-wrap="true" @click="actions.newEntry">
        <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 5v14M5 12h14"></path>
        </svg>
      </button>
    </div>
  </header>
  <aside class="dictionary-panel app-nav" id="appNav" :ref="shell.nav" :data-nav-state="ui.nav"
    :hidden="ui.mobile && ui.drawer !== 'nav'" :aria-label="tr('toolNavigation')">
    <div class="brand-row">
      <div class="brand-copy">
        <p class="eyebrow" id="brandEyebrow" :hidden="screen.language === 'en'">Conlexicon</p>
        <h1>{{ screen.language === "en" ? "CONLEXICON" : tr("appTitle") }}</h1>
      </div>
      <div class="brand-actions">
        <button class="icon-button nav-collapse-button" id="navCollapseButton" data-control-tone="neutral" data-control-disclosure type="button" aria-controls="appNav" :hidden="!ui.wide"
          :aria-expanded="ui.nav === 'expanded'" :aria-label="tr(ui.nav === 'rail' ? 'expandNavigation' : 'collapseNavigation')"
          @click="shell.collapse">
          <svg class="nav-icon nav-collapse-icon" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="2"></rect>
            <path d="M9 4v16"></path>
            <path class="nav-collapse-arrow" d="m15 8-4 4 4 4"></path>
          </svg>
        </button>
      </div>
    </div>

    <nav class="tool-list" :hidden="!screen.online" :aria-label="tr('toolNavigation')" @scroll="actions.hideAppTooltip">
      <button v-for="view in screen.order" :key="view" class="tool-button" :class="{ active: state.activeView === view }"
        type="button" :data-view="view" :aria-label="tr(labels[view])" @click="actions.showView(view)">
        <span class="tool-icon" aria-hidden="true">
          <template v-if="view === 'editor'"><svg class="nav-icon" viewBox="0 0 24 24"><path d="M12 20h9"></path><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z"></path></svg></template>
          <template v-if="view === 'docs'"><svg class="nav-icon" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"></path><path d="M14 2v6h6M8 13h8M8 17h6"></path></svg></template>
          <template v-if="view === 'corpus'"><svg class="nav-icon" viewBox="0 0 24 24"><path d="m12 2 9 5-9 5-9-5Z"></path><path d="m3 12 9 5 9-5M3 17l9 5 9-5"></path></svg></template>
          <template v-if="view === 'analysis'"><svg class="nav-icon" viewBox="0 0 24 24"><path d="M4 19V9M10 19V5M16 19v-7M22 19V3"></path></svg></template>
          <template v-if="view === 'quality'"><svg class="nav-icon" viewBox="0 0 24 24"><path d="M12 3 3 7v6c0 5 4 8 9 8s9-3 9-8V7Z"></path><path d="M12 8v5"></path><path d="M12 17h.01"></path></svg></template>
          <template v-if="view === 'ipa'"><svg class="nav-icon" viewBox="0 0 24 24"><path d="M3 10v4M7 7v10M11 4v16M15 8v8M19 6v12M23 10v4"></path></svg></template>
          <template v-if="view === 'tags'"><svg class="nav-icon" viewBox="0 0 24 24"><path d="M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4Z"></path><circle cx="7.5" cy="7.5" r="1"></circle></svg></template>
          <template v-if="view === 'morphology-functions'"><svg class="nav-icon" viewBox="0 0 24 24"><path d="M4 6h6M4 18h6M14 4v16M14 8h6M14 16h6"></path><circle cx="10" cy="6" r="1"></circle><circle cx="10" cy="18" r="1"></circle></svg></template>
          <template v-if="view === 'morphology-tables'"><svg class="nav-icon" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"></rect><path d="M3 10h18M9 4v16M15 4v16"></path></svg></template>
          <template v-if="view === 'settings'"><svg class="nav-icon" viewBox="0 0 24 24"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"></path></svg></template>
          <template v-if="view === 'manager'"><svg class="nav-icon" viewBox="0 0 24 24"><path d="M8 7h11m0 0-3-3m3 3-3 3M16 17H5m0 0 3 3m-3-3 3-3"></path></svg></template>
        </span>
        <span class="tool-label">{{ tr(labels[view]) }}</span>
      </button>
    </nav>

    <div class="panel-actions utility-actions">
      <button class="secondary-button utility-button skin-toggle-button" id="skinToggleButton" data-control-tone="neutral" data-control-disclosure type="button" aria-haspopup="menu" aria-controls="skinPickerMenu" :ref="appearance.trigger"
        :aria-expanded="Boolean(opened)" :disabled="pickerBusy" :aria-label="label" @click="appearance.toggle">
        <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.65-.75 1.65-1.69 0-.44-.18-.84-.44-1.13-.29-.29-.44-.65-.44-1.13a1.64 1.64 0 0 1 1.67-1.67h2c3.05 0 5.55-2.5 5.55-5.55C21.97 6.01 17.46 2 12 2Z"></path><circle cx="13.5" cy="6.5" r="1.1" fill="currentColor" stroke="none"></circle><circle cx="17.5" cy="10.5" r="1.1" fill="currentColor" stroke="none"></circle><circle cx="8.5" cy="7.5" r="1.1" fill="currentColor" stroke="none"></circle><circle cx="6.5" cy="12.5" r="1.1" fill="currentColor" stroke="none"></circle></svg>
        <span class="utility-label" id="skinToggleLabel">{{ tr('appearance') }}</span>
      </button>
      <button class="secondary-button utility-button theme-toggle-button" id="themeToggleButton" data-control-tone="neutral" type="button" :data-theme-state="current.uiTheme" :aria-pressed="current.uiTheme === 'dark'" :aria-label="tr('darkMode')"
        :aria-busy="busy.has('uiTheme')" @click="appearance.theme">
        <svg class="nav-icon theme-toggle-icon" viewBox="0 0 24 24" aria-hidden="true">
          <g class="theme-toggle-glyph theme-toggle-sun">
            <circle cx="12" cy="12" r="4"></circle>
            <path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.65 17.65l1.42 1.42M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.65 6.35l1.42-1.42"></path>
          </g>
          <g class="theme-toggle-glyph theme-toggle-moon">
            <path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8Z"></path>
          </g>
        </svg>
        <span class="utility-label" id="themeToggleLabel">{{ tr('darkMode') }}</span>
      </button>
      <button class="secondary-button utility-button language-toggle" id="languageToggleButton" data-control-tone="neutral" type="button" :disabled="busy.has('uiLanguage')"
        :aria-label="screen.language === 'zh' ? 'English' : '中文'" @click="appearance.language">{{ screen.language === 'zh' ? 'EN' : '中' }}</button>
    </div>
  </aside>

  <div class="mobile-drawer-backdrop" id="mobileDrawerBackdrop" :hidden="!ui.drawer" @click="shell.close(true)"></div>
</template>
