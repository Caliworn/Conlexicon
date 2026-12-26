<script setup lang="ts">
import { useWorkbench } from "./application.ts";

const { tr } = useWorkbench();
</script>

<template>
  <section class="network-overlay" id="lexicalNetworkOverlay" hidden>
    <div class="network-panel" id="lexicalNetworkPanel" role="dialog" aria-modal="true" aria-labelledby="networkTitle" tabindex="-1">
      <div class="network-header">
        <div>
          <p class="eyebrow" data-i18n="lexicalNetwork">{{ tr('lexicalNetwork') }}</p>
          <h2 id="networkTitle"></h2>
        </div>
        <button class="secondary-button" id="closeLexicalNetworkButton" data-control-tone="neutral" type="button" data-i18n="closeNetwork">{{ tr('closeNetwork') }}</button>
      </div>
      <div class="network-summary-bar" role="group" data-i18n-aria-label="networkRelationSummary" aria-label="网络关系统计">
        <div class="network-summary-item source">
          <span data-i18n="source">{{ tr('source') }}</span>
          <strong id="networkSourceCount">0</strong>
        </div>
        <div class="network-summary-item derived">
          <span data-i18n="derivedEntries">{{ tr('derivedEntries') }}</span>
          <strong id="networkDerivedCount">0</strong>
        </div>
      </div>
      <div class="network-viewport" id="networkViewport">
        <svg class="network-svg" id="networkSvg" role="group" aria-labelledby="networkTitle">
          <defs>
            <marker id="networkArrow" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto" markerUnits="strokeWidth">
              <path d="M0,0 L8,4.5 L0,9 Z"></path>
            </marker>
          </defs>
          <g class="network-section-layer" id="networkSections"></g>
          <g class="network-edge-layer" id="networkEdges"></g>
          <g class="network-node-layer" id="networkNodes"></g>
        </svg>
        <div class="network-status" id="networkStatus" role="status" aria-live="polite" hidden></div>
      </div>
    </div>
  </section>
</template>
