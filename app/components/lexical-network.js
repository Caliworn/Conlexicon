// The lexical network: the overlay that draws the open entry with its sources on one side and
// its derived entries on the other, and moves to a neighbour when one is chosen. Closing it
// leaves the entry page on the entry it last showed. The relations come from the shell's
// entry relation cache; app.js passes in what it needs through init() before anything here
// runs.
import { t } from "../core/i18n.js";
import { appOverlays } from "../core/overlays.ts";

export const LexicalNetwork = (() => {
  let shell;
  const dom = {};

  function init(shellApi) {
    shell = shellApi;
    dom.openButton = document.querySelector("#openLexicalNetworkButton");
    dom.detailPanel = document.querySelector("#entryDetailPanel");
    dom.overlay = document.querySelector("#lexicalNetworkOverlay");
    dom.panel = document.querySelector("#lexicalNetworkPanel");
    dom.closeButton = document.querySelector("#closeLexicalNetworkButton");
    dom.title = document.querySelector("#networkTitle");
    dom.viewport = document.querySelector("#networkViewport");
    dom.svg = document.querySelector("#networkSvg");
    dom.sections = document.querySelector("#networkSections");
    dom.edges = document.querySelector("#networkEdges");
    dom.nodes = document.querySelector("#networkNodes");
    dom.status = document.querySelector("#networkStatus");
    dom.sourceCount = document.querySelector("#networkSourceCount");
    dom.derivedCount = document.querySelector("#networkDerivedCount");
    dom.openButton.addEventListener("click", openLexicalNetwork);
    dom.closeButton.addEventListener("click", closeLexicalNetwork);
    dom.overlay.addEventListener("click", (event) => {
      if (event.target === dom.overlay) {
        closeLexicalNetwork();
      }
    });
  }

  let networkEntryId = "";
  // Set while the lexical network is open.
  let networkLayer = null;
  let networkPreviousFocusId = "";
  let networkLayoutFrame = 0;
  const networkNodeElements = new Map();
  const networkEdgeElements = new Map();
  let networkScene = {
    focusEntryId: "",
    nodes: new Map(),
    edges: new Map(),
    positions: new Map(),
  };

  async function openLexicalNetwork() {
    const ready = await shell.closePendingEditsForPageSwitch();
    if (!ready) {
      return;
    }

    const entry = shell.selectedEntry();
    if (!entry) {
      return;
    }
    resetLexicalNetworkScene();
    networkEntryId = entry.id;
    networkPreviousFocusId = "";
    // Two quick clicks both get past the await above; the second must not stack another layer.
    networkLayer ||= appOverlays.open({
      element: dom.panel,
      trapFocus: true,
      shortcuts: { newEntry: "swallow", app: "pass", pageSave: "pass" },
      onEscape: closeLexicalNetwork,
    });
    shell.setDisplayMode();
    shell.loadRelations(networkEntryId);
    renderLexicalNetwork();
    window.requestAnimationFrame(() => dom.panel.focus());
  }

  async function closeLexicalNetwork() {
    const target = networkEntryId;
    const options = shell.prepareRootModeEntryNavigation(target);
    shell.selectEntryForDisplay(target);
    closeLexicalNetworkLayer();
    resetLexicalNetworkScene();
    const detail = shell.loadSelectedDetail();
    shell.renderEditorEntrySelection();
    shell.scheduleEntryCardScroll(target, options);

    // The trigger is inside the inert previous detail. Keep a keyboard
    // destination outside it until the new detail is ready. A later choice
    // of focus, another overlay or a changed selection takes precedence.
    if (!shell.selectedEntry()) {
      dom.detailPanel.focus({ preventScroll: true });
      const result = await detail;
      if (result?.status !== "success" || result.entry !== shell.selectedEntry()
        || document.activeElement !== dom.detailPanel || appOverlays.top()) return;
    }
    dom.openButton.focus();
  }

  function closeLexicalNetworkLayer() {
    networkLayer.close();
    networkLayer = null;
  }

  function navigateLexicalNetwork(entryId) {
    if (!entryId || entryId === networkEntryId) {
      return;
    }
    networkPreviousFocusId = networkEntryId;
    networkEntryId = entryId;
    shell.loadRelations(entryId);
    renderLexicalNetwork();
  }

  function renderLexicalNetwork() {
    dom.overlay.hidden = !networkLayer;
    if (!networkLayer) {
      return;
    }

    const dictionary = shell.activeDictionary();
    const entry = networkScene.nodes.get(networkEntryId)?.entry
      || shell.selectedEntry();
    if (!dictionary || !entry) {
      dom.overlay.hidden = true;
      closeLexicalNetworkLayer();
      resetLexicalNetworkScene();
      return;
    }

    networkEntryId = entry.id;
    dom.title.textContent = entry.lemma;
    const relation = lexicalNetworkRelationForEntry(entry.id);
    renderLexicalNetworkScene(entry, relation);
  }

  const NETWORK_SVG_NS = "http://www.w3.org/2000/svg";
  const NETWORK_TRANSITION_MS = 300;

  function resetLexicalNetworkScene() {
    if (networkLayoutFrame) {
      window.cancelAnimationFrame(networkLayoutFrame);
      networkLayoutFrame = 0;
    }
    shell.hideAppTooltip();
    networkNodeElements.clear();
    networkEdgeElements.clear();
    if (dom.nodes) {
      dom.nodes.replaceChildren();
    }
    if (dom.sections) {
      dom.sections.replaceChildren();
    }
    if (dom.edges) {
      dom.edges.replaceChildren();
    }
    networkScene = {
      focusEntryId: "",
      nodes: new Map(),
      edges: new Map(),
      positions: new Map(),
    };
  }

  function createNetworkSvgElement(name, attributes = {}) {
    const element = document.createElementNS(NETWORK_SVG_NS, name);
    Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, String(value)));
    return element;
  }

  function renderLexicalNetworkScene(focusEntry, relation) {
    const nextScene = buildLexicalNetworkScene(focusEntry, relation);
    const layout = layoutLexicalNetworkScene(nextScene);
    nextScene.positions = layout.positions;
    nextScene.layout = layout;

    dom.viewport.dataset.layout = layout.orientation;
    dom.svg.setAttribute("viewBox", `0 0 ${layout.width} ${layout.height}`);
    dom.svg.style.height = `${layout.height}px`;
    const sourceCount = [...nextScene.nodes.values()].filter((node) => node.role === "source").length;
    const derivedCount = [...nextScene.nodes.values()].filter((node) => node.role === "derived").length;
    dom.sourceCount.textContent = String(sourceCount);
    dom.derivedCount.textContent = String(derivedCount);
    renderLexicalNetworkStatus(relation.status);
    updateLexicalNetworkSectionLabels(layout);
    updateLexicalNetworkEdges(nextScene);
    updateLexicalNetworkNodes(nextScene);
    networkScene = nextScene;
  }

  function buildLexicalNetworkScene(focusEntry, relation) {
    const nodes = new Map();
    const edges = new Map();
    const addNode = (entry, role) => {
      if (!entry?.id) {
        return;
      }
      const previous = nodes.get(entry.id);
      nodes.set(entry.id, {
        id: entry.id,
        entry,
        role: entry.id === focusEntry.id ? "focus" : previous?.role || role,
      });
    };
    const addEdge = (fromEntry, toEntry) => {
      if (!fromEntry?.id || !toEntry?.id || fromEntry.id === toEntry.id) {
        return;
      }
      const key = `${fromEntry.id}\u0000${toEntry.id}`;
      edges.set(key, { key, fromId: fromEntry.id, toId: toEntry.id });
    };

    addNode(focusEntry, "focus");
    if (relation.status === "success") {
      relation.sources.forEach((source) => {
        addNode(source, "source");
        addEdge(source, focusEntry);
      });
      relation.derivedEntries.forEach((derived) => {
        addNode(derived, "derived");
        addEdge(focusEntry, derived);
      });
    } else {
      const previousFocus = networkScene.nodes.get(networkPreviousFocusId);
      const oldToNewKey = `${networkPreviousFocusId}\u0000${focusEntry.id}`;
      const newToOldKey = `${focusEntry.id}\u0000${networkPreviousFocusId}`;
      if (previousFocus && networkScene.edges.has(oldToNewKey)) {
        addNode(previousFocus.entry, "source");
        addEdge(previousFocus.entry, focusEntry);
      } else if (previousFocus && networkScene.edges.has(newToOldKey)) {
        addNode(previousFocus.entry, "derived");
        addEdge(focusEntry, previousFocus.entry);
      }
    }

    return {
      focusEntryId: focusEntry.id,
      nodes,
      edges,
      positions: new Map(),
    };
  }

  function layoutLexicalNetworkScene(scene) {
    const viewportWidth = Math.max(300, Math.floor(dom.viewport.clientWidth || 960));
    const sources = [...scene.nodes.values()].filter((node) => node.role === "source");
    const derived = [...scene.nodes.values()].filter((node) => node.role === "derived");
    const positions = new Map();
    if (viewportWidth < 720) {
      const width = viewportWidth;
      const nodeWidth = Math.min(280, width - 40);
      const nodeHeight = 84;
      const focusHeight = 124;
      const gap = 18;
      const sectionLabels = [];
      let cursorY = 16;
      const addSectionLabel = (role, labelKey) => {
        sectionLabels.push({ role, labelKey, x: 20, y: cursorY + 15 });
        cursorY += 34;
      };
      const addNodeList = (nodes) => {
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
    const sideY = (items, index) => {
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

  function updateLexicalNetworkSectionLabels(layout) {
    const labels = (layout.sectionLabels || []).map((section) => {
      const text = createNetworkSvgElement("text", {
        class: `network-section-label ${section.role}`,
        x: section.x,
        y: section.y,
      });
      text.textContent = t(section.labelKey);
      return text;
    });
    dom.sections.replaceChildren(...labels);
  }

  function renderLexicalNetworkStatus(status) {
    dom.status.classList.toggle("error", status === "error");
    if (status === "loading") {
      dom.status.textContent = t("lexicalNetworkLoading");
      dom.status.hidden = false;
      return;
    }
    if (status === "error") {
      dom.status.textContent = t("lexicalNetworkLoadFailed");
      dom.status.hidden = false;
      return;
    }
    dom.status.textContent = "";
    dom.status.hidden = true;
  }

  function networkNodeTransform(position) {
    return `translate(${position.x} ${position.y})`;
  }

  function networkTruncatedLabel(value, width, fontSize = 16) {
    const text = String(value || "");
    const limit = Math.max(8, Math.floor(width / (fontSize * 0.62)));
    return text.length > limit ? `${text.slice(0, Math.max(1, limit - 1))}…` : text;
  }

  function createLexicalNetworkNodeElement(node, initialPosition) {
    const group = createNetworkSvgElement("g", {
      class: `network-svg-node ${node.role}`,
      transform: networkNodeTransform(initialPosition),
      tabindex: "0",
      role: "button",
    });
    const rect = createNetworkSvgElement("rect", { rx: "10", ry: "10" });
    const lemma = createNetworkSvgElement("text", { class: "network-node-lemma", "text-anchor": "middle" });
    const pronunciation = createNetworkSvgElement("text", { class: "network-node-pronunciation", "text-anchor": "middle" });
    const part = createNetworkSvgElement("text", { class: "network-node-part", "text-anchor": "middle" });
    group.append(rect, lemma, pronunciation, part);
    group.addEventListener("click", () => navigateLexicalNetwork(node.id));
    group.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        navigateLexicalNetwork(node.id);
      }
    });
    dom.nodes.append(group);
    return group;
  }

  function updateLexicalNetworkNodeElement(group, node, position) {
    group.dataset.networkActive = "true";
    group.dataset.entryId = node.id;
    group.dataset.appTooltip = "always";
    group.dataset.appTooltipWrap = "true";
    group.dataset.appTooltipVariant = "rich";
    group.dataset.appTooltipHtml = shell.entrySummaryTooltipHtml(node.entry);
    const pronunciationText = String(node.entry.pronunciation || "");
    const partText = shell.entryPartText(node.entry);
    group.setAttribute("aria-label", [node.entry.lemma, pronunciationText, partText].filter(Boolean).join(", "));
    group.classList.toggle("focus", node.role === "focus");
    group.classList.toggle("source", node.role === "source");
    group.classList.toggle("derived", node.role === "derived");
    const rect = group.querySelector("rect");
    rect.setAttribute("x", String(-position.width / 2));
    rect.setAttribute("y", String(-position.height / 2));
    rect.setAttribute("width", String(position.width));
    rect.setAttribute("height", String(position.height));
    const lemma = group.querySelector(".network-node-lemma");
    lemma.textContent = networkTruncatedLabel(node.entry.lemma, position.width - 28, node.role === "focus" ? 24 : 16);
    const pronunciation = group.querySelector(".network-node-pronunciation");
    const part = group.querySelector(".network-node-part");
    pronunciation.textContent = networkTruncatedLabel(pronunciationText, position.width - 28, 12);
    part.textContent = networkTruncatedLabel(partText, position.width - 28, 12);
    const metadataCount = Number(Boolean(pronunciationText)) + Number(Boolean(partText));
    if (metadataCount === 2) {
      lemma.setAttribute("y", node.role === "focus" ? "-20" : "-17");
      pronunciation.setAttribute("y", node.role === "focus" ? "10" : "8");
      part.setAttribute("y", node.role === "focus" ? "32" : "28");
    } else if (metadataCount === 1) {
      lemma.setAttribute("y", node.role === "focus" ? "-10" : "-8");
      const metadataY = node.role === "focus" ? "24" : "21";
      pronunciation.setAttribute("y", metadataY);
      part.setAttribute("y", metadataY);
    } else {
      lemma.setAttribute("y", "5");
      pronunciation.setAttribute("y", "0");
      part.setAttribute("y", "0");
    }
  }

  function updateLexicalNetworkNodes(scene) {
    const oldPositions = networkScene.positions;
    scene.nodes.forEach((node, id) => {
      const position = scene.positions.get(id);
      let group = networkNodeElements.get(id);
      if (!group) {
        const origin = oldPositions.get(id)
          || oldPositions.get(networkScene.focusEntryId)
          || scene.positions.get(scene.focusEntryId)
          || position;
        group = createLexicalNetworkNodeElement(node, origin);
        group.style.opacity = "0";
        networkNodeElements.set(id, group);
      }
      updateLexicalNetworkNodeElement(group, node, position);
      window.requestAnimationFrame(() => {
        if (group.dataset.networkActive !== "true") {
          return;
        }
        group.style.opacity = "1";
        group.setAttribute("transform", networkNodeTransform(position));
      });
    });

    [...networkNodeElements.entries()].forEach(([id, group]) => {
      if (scene.nodes.has(id)) {
        return;
      }
      if (shell.activeAppTooltipTarget() === group) {
        shell.hideAppTooltip();
      }
      group.dataset.networkActive = "false";
      group.style.opacity = "0";
      const focusPosition = scene.positions.get(scene.focusEntryId);
      if (focusPosition) {
        group.setAttribute("transform", networkNodeTransform(focusPosition));
      }
      window.setTimeout(() => {
        if (group.dataset.networkActive === "false") {
          group.remove();
          networkNodeElements.delete(id);
        }
      }, NETWORK_TRANSITION_MS);
    });
  }

  function networkEdgePath(from, to, orientation) {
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

  function updateLexicalNetworkEdges(scene) {
    scene.edges.forEach((edge, key) => {
      const from = scene.positions.get(edge.fromId);
      const to = scene.positions.get(edge.toId);
      if (!from || !to) {
        return;
      }
      let path = networkEdgeElements.get(key);
      if (!path) {
        path = createNetworkSvgElement("path", {
          class: "network-edge",
          "marker-end": "url(#networkArrow)",
        });
        path.style.opacity = "0";
        const origin = networkScene.positions.get(edge.fromId)
          || networkScene.positions.get(networkScene.focusEntryId)
          || from;
        path.setAttribute("d", networkEdgePath(origin, origin, scene.layout.orientation));
        dom.edges.append(path);
        networkEdgeElements.set(key, path);
      }
      path.dataset.networkActive = "true";
      const nextPath = networkEdgePath(from, to, scene.layout.orientation);
      window.requestAnimationFrame(() => {
        if (path.dataset.networkActive !== "true") {
          return;
        }
        path.style.opacity = "1";
        path.setAttribute("d", nextPath);
      });
    });

    [...networkEdgeElements.entries()].forEach(([key, path]) => {
      if (scene.edges.has(key)) {
        return;
      }
      path.dataset.networkActive = "false";
      path.style.opacity = "0";
      window.setTimeout(() => {
        if (path.dataset.networkActive === "false") {
          path.remove();
          networkEdgeElements.delete(key);
        }
      }, NETWORK_TRANSITION_MS);
    });
  }

  function scheduleLexicalNetworkLayout() {
    if (!networkLayer || networkLayoutFrame) {
      return;
    }
    networkLayoutFrame = window.requestAnimationFrame(() => {
      networkLayoutFrame = 0;
      renderLexicalNetwork();
    });
  }

  function lexicalNetworkRelationForEntry(entryId) {
    const relationState = shell.relationState(entryId);
    if (relationState.status !== "success") {
      return { status: relationState.status, sources: [], derivedEntries: [] };
    }
    return { status: "success", ...apiLexicalNetworkRelation(relationState.relation) };
  }

  function apiLexicalNetworkRelation(relation) {
    return {
      sources: relation.sources.map((source) => source.matchedEntry).filter(Boolean),
      derivedEntries: relation.derivedEntries,
    };
  }

  // Relations load after the first render; the open network redraws when its entry's arrive.
  function relationLoaded(entryId) {
    if (networkLayer && networkEntryId === entryId) {
      renderLexicalNetwork();
    }
  }

  return {
    init,
    render: renderLexicalNetwork,
    scheduleLayout: scheduleLexicalNetworkLayout,
    relationLoaded,
  };
})();
