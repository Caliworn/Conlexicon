<script setup lang="ts">
// Keep the marker and the cached static SVG nodes in the graph's lifetime.
// The panel remains mounted between openings, but the graph can be large.
import { activateOnKey } from "../app/core/dom.ts";
import { vHint } from "./tooltips.ts";
import { useWorkbench } from "./application.ts";
import type { NetworkScene } from "./network.ts";

defineProps<{ scene: NetworkScene }>();
const { actions, tr, views: { network } } = useWorkbench();

function retire(node: Element) {
  node.setAttribute("data-network-active", "false");
  node.setAttribute("tabindex", "-1");
  node.setAttribute("aria-hidden", "true");
  actions.hideAppTooltip();
}
</script>

<template>
  <svg class="network-svg" id="networkSvg" :viewBox="'0 0 ' + scene.layout.width + ' ' + scene.layout.height"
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
        @keydown="activateOnKey($event, () => network.navigate(node.id))">
        <rect rx="10" ry="10" :x="-node.box.width / 2" :y="-node.box.height / 2"
          :width="node.box.width" :height="node.box.height"></rect>
        <text class="network-node-lemma" text-anchor="middle" :y="node.lemmaY">{{ node.lemma }}</text>
        <text class="network-node-pronunciation" text-anchor="middle" :y="node.pronunciationY">{{ node.pronunciation }}</text>
        <text class="network-node-part" text-anchor="middle" :y="node.partY">{{ node.part }}</text>
      </g>
    </TransitionGroup>
  </svg>
</template>
