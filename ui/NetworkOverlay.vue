<script setup lang="ts">
import NetworkGraph from "./NetworkGraph.vue";
import { useWorkbench } from "./application.ts";

const { tr, views: { network } } = useWorkbench();
const { visible, scene } = network;
</script>

<template>
  <section class="network-overlay" id="lexicalNetworkOverlay" :hidden="!visible" @click.self="network.close">
    <div class="network-panel" id="lexicalNetworkPanel" :ref="network.bindPanel" role="dialog" aria-modal="true" aria-labelledby="networkTitle" tabindex="-1">
      <div class="network-header">
        <div>
          <p class="eyebrow">{{ tr('lexicalNetwork') }}</p>
          <h2 id="networkTitle">{{ scene?.title }}</h2>
        </div>
        <button class="secondary-button" id="closeLexicalNetworkButton" @click="network.close" data-control-tone="neutral" type="button">{{ tr('closeNetwork') }}</button>
      </div>
      <div class="network-summary-bar" role="group" :aria-label="tr('networkRelationSummary')">
        <div class="network-summary-item source">
          <span>{{ tr('source') }}</span>
          <strong id="networkSourceCount">{{ scene?.sources ?? 0 }}</strong>
        </div>
        <div class="network-summary-item derived">
          <span>{{ tr('derivedEntries') }}</span>
          <strong id="networkDerivedCount">{{ scene?.derived ?? 0 }}</strong>
        </div>
      </div>
      <div class="network-viewport" id="networkViewport" :ref="network.bindViewport" :data-layout="scene?.layout.orientation">
        <NetworkGraph v-if="scene" :scene="scene" />
        <div class="network-status" id="networkStatus" role="status" aria-live="polite"
          :class="{ error: scene?.status === 'error' }" :hidden="scene?.status !== 'loading' && scene?.status !== 'error'">
          {{ scene?.status === "loading" ? tr("lexicalNetworkLoading") : scene?.status === "error" ? tr("lexicalNetworkLoadFailed") : "" }}
        </div>
      </div>
    </div>
  </section>
</template>
