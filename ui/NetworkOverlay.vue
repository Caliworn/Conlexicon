<script setup lang="ts">
import { vHint } from "./tooltips.ts";
import { useWorkbench } from "./application.ts";

const { actions, tr, views: { network } } = useWorkbench();
const { visible, scene } = network;
function retire(node: Element) {
  node.setAttribute("data-network-active", "false");
  node.setAttribute("tabindex", "-1");
  node.setAttribute("aria-hidden", "true");
  actions.hideAppTooltip();
}
</script>

<template>
  <section class="network-overlay" id="lexicalNetworkOverlay" :hidden="!visible" @click.self="network.close">
    <div class="network-panel" id="lexicalNetworkPanel" :ref="network.bindPanel" role="dialog" aria-modal="true" aria-labelledby="networkTitle" tabindex="-1">
      <div class="network-header">
        <div>
          <p class="eyebrow" data-i18n="lexicalNetwork">{{ tr('lexicalNetwork') }}</p>
          <h2 id="networkTitle">{{ scene?.title }}</h2>
        </div>
        <button class="secondary-button" id="closeLexicalNetworkButton" @click="network.close" data-control-tone="neutral" type="button" data-i18n="closeNetwork">{{ tr('closeNetwork') }}</button>
      </div>
      <div class="network-summary-bar" role="group" data-i18n-aria-label="networkRelationSummary" aria-label="网络关系统计">
        <div class="network-summary-item source">
          <span data-i18n="source">{{ tr('source') }}</span>
          <strong id="networkSourceCount">{{ scene?.sources ?? 0 }}</strong>
        </div>
        <div class="network-summary-item derived">
          <span data-i18n="derivedEntries">{{ tr('derivedEntries') }}</span>
          <strong id="networkDerivedCount">{{ scene?.derived ?? 0 }}</strong>
        </div>
      </div>
      <div class="network-viewport" id="networkViewport" :ref="network.bindViewport" :data-layout="scene?.layout.orientation">
        <svg class="network-svg" id="networkSvg" v-if="scene" :viewBox="'0 0 ' + scene.layout.width + ' ' + scene.layout.height"
          :style="{ height: scene.layout.height + 'px', '--network-center': scene.center }" role="group" aria-labelledby="networkTitle">
          <defs>
            <marker id="networkArrow" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto" markerUnits="strokeWidth">
              <path d="M0,0 L8,4.5 L0,9 Z"></path>
            </marker>
          </defs>
          <g class="network-section-layer" id="networkSections">
            <text v-for="label in scene.layout.sectionLabels" :key="label.role"
              class="network-section-label" :class="label.role" :x="label.x" :y="label.y">{{ tr(label.labelKey) }}</text>
          </g>
          <TransitionGroup tag="g" name="network-motion" class="network-edge-layer" id="networkEdges" appear>
            <path v-for="edge in scene.edges" :key="edge.key" class="network-edge" marker-end="url(#networkArrow)"
              data-network-active="true" :d="edge.path"></path>
          </TransitionGroup>
          <TransitionGroup tag="g" name="network-motion" class="network-node-layer" id="networkNodes"
            @before-leave="retire" appear>
            <g v-for="node in scene.nodes" :key="node.id" class="network-svg-node" :class="node.role"
              :transform="'translate(' + node.box.x + ' ' + node.box.y + ')'" tabindex="0" role="button"
              data-network-active="true" :data-entry-id="node.id" :aria-label="node.label"
              data-app-tooltip="always" data-app-tooltip-wrap="true" data-app-tooltip-variant="rich"
              v-hint="node.tooltip" @click="network.navigate(node.id)"
              @keydown.enter.prevent="network.navigate(node.id)" @keydown.space.prevent="network.navigate(node.id)">
              <rect rx="10" ry="10" :x="-node.box.width / 2" :y="-node.box.height / 2"
                :width="node.box.width" :height="node.box.height"></rect>
              <text class="network-node-lemma" text-anchor="middle" :y="node.lemmaY">{{ node.lemma }}</text>
              <text class="network-node-pronunciation" text-anchor="middle" :y="node.pronunciationY">{{ node.pronunciation }}</text>
              <text class="network-node-part" text-anchor="middle" :y="node.partY">{{ node.part }}</text>
            </g>
          </TransitionGroup>
        </svg>
        <div class="network-status" id="networkStatus" role="status" aria-live="polite"
          :class="{ error: scene?.status === 'error' }" :hidden="scene?.status !== 'loading' && scene?.status !== 'error'">
          {{ scene?.status === "loading" ? tr("lexicalNetworkLoading") : scene?.status === "error" ? tr("lexicalNetworkLoadFailed") : "" }}
        </div>
      </div>
    </div>
  </section>
</template>
