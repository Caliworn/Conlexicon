import type { EntryDetail, EntrySummary } from "../lib/api-contract.mts";

export type NetworkEntry = EntryDetail | EntrySummary;
export interface GraphNode {
  id: string;
  entry: NetworkEntry;
  role: "focus" | "source" | "derived";
}
export interface Graph {
  nodes: Map<string, GraphNode>;
  focusEntryId: string;
  edges: Map<string, { from: string; to: string }>;
}
interface Box { x: number; y: number; width: number; height: number }
interface Label { role: string; labelKey: string; x: number; y: number }

// Keep the old network's coordinates and spacing independent of DOM and rendering.
export function layoutScene(scene: Graph, viewport: number) {
  const viewportWidth = Math.max(300, Math.floor(viewport || 960));
  const sources = [...scene.nodes.values()].filter((node) => node.role === "source");
  const derived = [...scene.nodes.values()].filter((node) => node.role === "derived");
  const positions = new Map<string, Box>();
  if (viewportWidth < 720) {
    const width = viewportWidth;
    const nodeWidth = Math.min(280, width - 40);
    const nodeHeight = 84;
    const focusHeight = 124;
    const gap = 18;
    const sectionLabels: Label[] = [];
    let cursorY = 16;
    const addSectionLabel = (role: string, labelKey: string) => {
      sectionLabels.push({ role, labelKey, x: 20, y: cursorY + 15 });
      cursorY += 34;
    };
    const addNodeList = (nodes: GraphNode[]) => {
      nodes.forEach((node, index) => {
        positions.set(node.id, { x: width / 2, y: cursorY + nodeHeight / 2, width: nodeWidth, height: nodeHeight });
        cursorY += nodeHeight + (index < nodes.length - 1 ? gap : 0);
      });
    };
    if (sources.length) {
      addSectionLabel("source", "source");
      addNodeList(sources);
      cursorY += 18;
    }
    addSectionLabel("focus", "networkCurrentEntry");
    positions.set(scene.focusEntryId, { x: width / 2, y: cursorY + focusHeight / 2, width: nodeWidth, height: focusHeight });
    cursorY += focusHeight;
    if (derived.length) {
      cursorY += 18;
      addSectionLabel("derived", "derivedEntries");
      addNodeList(derived);
    }
    return {
      orientation: "vertical",
      width,
      height: Math.max(420, cursorY + 28),
      sectionLabels,
      positions,
    };
  }

  const width = viewportWidth;
  const nodeWidth = Math.min(230, Math.max(168, (width - 210) / 3));
  const nodeHeight = 84;
  const focusWidth = Math.min(250, nodeWidth + 22);
  const focusHeight = 124;
  const maxSideCount = Math.max(1, sources.length, derived.length);
  const height = Math.max(520, maxSideCount * 104 + 120);
  const sideTop = 58;
  const sideBottom = height - 58;
  const sideY = (items: GraphNode[], index: number) => {
    if (items.length <= 1) {
      return height / 2;
    }
    return sideTop + ((sideBottom - sideTop) * index) / (items.length - 1);
  };
  const leftX = 34 + nodeWidth / 2;
  const rightX = width - 34 - nodeWidth / 2;
  sources.forEach((node, index) => {
    positions.set(node.id, { x: leftX, y: sideY(sources, index), width: nodeWidth, height: nodeHeight });
  });
  derived.forEach((node, index) => {
    positions.set(node.id, { x: rightX, y: sideY(derived, index), width: nodeWidth, height: nodeHeight });
  });
  positions.set(scene.focusEntryId, { x: width / 2, y: height / 2, width: focusWidth, height: focusHeight });
  return { orientation: "horizontal", width, height, sectionLabels: [], positions };
}

export function edgePath(from: Box, to: Box, orientation: string) {
  if (orientation === "vertical") {
    const startX = from.x;
    const startY = from.y + from.height / 2;
    const endX = to.x;
    const endY = to.y - to.height / 2;
    const middleY = startY + (endY - startY) / 2;
    return `M ${startX} ${startY} C ${startX} ${middleY}, ${endX} ${middleY}, ${endX} ${endY}`;
  }
  const direction = to.x >= from.x ? 1 : -1;
  const startX = from.x + direction * from.width / 2;
  const startY = from.y;
  const endX = to.x - direction * to.width / 2;
  const endY = to.y;
  const middleX = startX + (endX - startX) / 2;
  return `M ${startX} ${startY} C ${middleX} ${startY}, ${middleX} ${endY}, ${endX} ${endY}`;
}
