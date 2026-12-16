import Graph from "graphology";
import type { GraphNode, GraphOutput } from "./types.js";

export interface SigmaNodeAttributes {
  label: string;
  title?: string;
  showLabel?: boolean;
  /** Numeric priority score from the active size metric for label collision ordering. */
  metricScore?: number;
  x: number;
  y: number;
  size: number;
  color: string;
  shape: "circle" | "orphan";
  zIndex: number;
  conceptId: string;
  folder: string;
  conceptType: string;
  salience: number;
  reads: number;
  degree: number;
  orphan: boolean;
  isCenter?: boolean;
  isHub?: boolean;
}

export interface LabelCandidate {
  id: string;
  label: string;
  /** Viewport X coordinate in CSS pixels. */
  x: number;
  /** Viewport Y coordinate in CSS pixels. */
  y: number;
  /** Rendered node radius in CSS pixels (including any selection/hover ring). */
  nodeRadius: number;
  /** Measured label text width in CSS pixels. */
  textWidth: number;
  /** Label text height in CSS pixels. */
  textHeight: number;
  /** Higher value wins collisions (e.g. hovered > selected > neighbors > cluster hubs). */
  priority: number;
  /** Whether to try alternate slots (above/right/left) when the default below slot collides. */
  allowOffset?: boolean;
  /** Always place even if colliding (reserved for the actively hovered node). */
  force?: boolean;
  /** Whether the label should render in bold/accented weight (selected or hovered). */
  emphasized?: boolean;
  /** Render in muted-but-readable text ink instead of primary ink (e.g. non-neighbor cluster hubs). */
  muted?: boolean;
  /** Opacity multiplier (default 1). */
  opacity?: number;
}

export interface PlacedLabel {
  id: string;
  label: string;
  /** Center X of the label text in CSS pixels. */
  textX: number;
  /** Baseline/middle Y of the label text in CSS pixels. */
  textY: number;
  /** Bounding box of the label including halo padding in CSS pixels. */
  box: { left: number; top: number; right: number; bottom: number };
  emphasized: boolean;
  muted: boolean;
  force: boolean;
  opacity: number;
}

export interface NodeObstacle {
  id: string;
  x: number;
  y: number;
  radius: number;
}

export interface PlaceLabelsOptions {
  viewportWidth: number;
  viewportHeight: number;
  /** Minimum margin from viewport edges. */
  edgePadding?: { left: number; right: number; top: number; bottom: number };
  /** Extra horizontal/vertical clearance between placed label boxes. */
  gapX?: number;
  gapY?: number;
  /** Horizontal/vertical padding around text for its halo box. */
  padX?: number;
  padY?: number;
  /** Node circles that labels belonging to other nodes should avoid overlapping. */
  nodeObstacles?: readonly NodeObstacle[];
}

function boxIntersectsCircle(
  box: { left: number; top: number; right: number; bottom: number },
  cx: number,
  cy: number,
  radius: number,
): boolean {
  const nearestX = Math.max(box.left, Math.min(cx, box.right));
  const nearestY = Math.max(box.top, Math.min(cy, box.bottom));
  const dx = cx - nearestX;
  const dy = cy - nearestY;
  return dx * dx + dy * dy < radius * radius;
}

function boxesIntersect(
  a: { left: number; top: number; right: number; bottom: number },
  b: { left: number; top: number; right: number; bottom: number },
  gapX: number,
  gapY: number,
): boolean {
  return !(
    a.right + gapX <= b.left ||
    b.right + gapX <= a.left ||
    a.bottom + gapY <= b.top ||
    b.bottom + gapY <= a.top
  );
}

/**
 * Greedy priority-ordered label placement with exact AABB collision avoidance.
 * Labels default to centered below their node; high-priority labels (`allowOffset: true`)
 * fall back to above / right / left slots before skipping so important hub and neighbor
 * labels stay readable without ever overlapping.
 */
export function placeGraphLabels(
  candidates: readonly LabelCandidate[],
  options: PlaceLabelsOptions,
): PlacedLabel[] {
  const edge = options.edgePadding ?? { left: 8, right: 8, top: 52, bottom: 16 };
  const gapX = options.gapX ?? 8;
  const gapY = options.gapY ?? 6;
  const padX = options.padX ?? 5;
  const padY = options.padY ?? 2;

  const sorted = candidates
    .slice()
    .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));

  const placed: PlacedLabel[] = [];
  const minLeft = edge.left;
  const maxRight = Math.max(minLeft + 40, options.viewportWidth - edge.right);
  const minTop = edge.top;
  const maxBottom = Math.max(minTop + 20, options.viewportHeight - edge.bottom);

  const clampCenterX = (cx: number, halfW: number): number => {
    const lo = minLeft + halfW;
    const hi = maxRight - halfW;
    if (lo > hi) return (minLeft + maxRight) / 2;
    return Math.max(lo, Math.min(hi, cx));
  };

  const makeBox = (cx: number, cy: number, halfW: number, halfH: number) => ({
    left: cx - halfW,
    top: cy - halfH,
    right: cx + halfW,
    bottom: cy + halfH,
  });

  const fitsViewport = (box: { left: number; top: number; right: number; bottom: number }) =>
    box.left >= minLeft - 1 &&
    box.right <= maxRight + 1 &&
    box.top >= minTop - 1 &&
    box.bottom <= maxBottom + 1;

  for (const c of sorted) {
    if (c.label.trim() === "") continue;
    // Skip nodes well outside the visible viewport
    if (
      c.x < -c.textWidth ||
      c.x > options.viewportWidth + c.textWidth ||
      c.y < -40 ||
      c.y > options.viewportHeight + 40
    ) {
      continue;
    }

    const halfW = c.textWidth / 2 + padX;
    const halfH = c.textHeight / 2 + padY;
    const nodeGap = c.nodeRadius + halfH + 5;

    const belowX = clampCenterX(c.x, halfW);
    const belowY = c.y + nodeGap;

    const slots: Array<{ cx: number; cy: number }> = [{ cx: belowX, cy: belowY }];
    const allowOffset = c.allowOffset ?? true;
    if (allowOffset) {
      const aboveY = c.y - nodeGap;
      const rightX = c.x + c.nodeRadius + halfW + 6;
      const leftX = c.x - c.nodeRadius - halfW - 6;
      slots.push(
        { cx: belowX, cy: aboveY },
        { cx: clampCenterX(rightX, halfW), cy: c.y },
        { cx: clampCenterX(leftX, halfW), cy: c.y },
      );
    }

    let chosen: { cx: number; cy: number; box: PlacedLabel["box"] } | null = null;
    const obstacles = options.nodeObstacles ?? [];
    for (const slot of slots) {
      const box = makeBox(slot.cx, slot.cy, halfW, halfH);
      if (!c.force && !fitsViewport(box)) continue;
      // Guard against viewport clamping pushing a right/left label back over its own node circle
      if (boxIntersectsCircle(box, c.x, c.y, c.nodeRadius + 2)) continue;
      let hit = false;
      for (const other of placed) {
        if (boxesIntersect(box, other.box, gapX, gapY)) {
          hit = true;
          break;
        }
      }
      if (!hit && obstacles.length > 0) {
        for (const obs of obstacles) {
          if (obs.id === c.id) continue;
          if (boxIntersectsCircle(box, obs.x, obs.y, obs.radius + 4)) {
            hit = true;
            break;
          }
        }
      }
      if (!hit) {
        chosen = { cx: slot.cx, cy: slot.cy, box };
        break;
      }
    }

    if (!chosen && c.force) {
      const clampedY = Math.max(minTop + halfH, Math.min(maxBottom - halfH, belowY));
      const box = makeBox(belowX, clampedY, halfW, halfH);
      chosen = { cx: belowX, cy: clampedY, box };
    }

    if (chosen) {
      placed.push({
        id: c.id,
        label: c.label,
        textX: chosen.cx,
        textY: chosen.cy,
        box: chosen.box,
        emphasized: Boolean(c.emphasized),
        muted: Boolean(c.muted),
        force: Boolean(c.force),
        opacity: c.opacity ?? 1,
      });
    }
  }

  return placed;
}

export interface SigmaEdgeAttributes {
  size: number;
  color: string;
  weight: number;
  kind?: string;
  label?: string;
  crossFolder?: boolean;
}

export const FOLDER_PALETTE: readonly string[] = [
  "#4f46e5", // indigo
  "#0891b2", // cyan
  "#059669", // emerald
  "#d97706", // amber
  "#dc2626", // red
  "#7c3aed", // violet
  "#db2777", // pink
  "#2563eb", // blue
  "#65a30d", // lime
  "#ea580c", // orange
  "#0d9488", // teal
  "#9333ea", // purple
  "#0284c7", // sky
  "#16a34a", // green
  "#ca8a04", // ochre
  "#e11d48", // rose
  "#4338ca", // deep indigo
  "#0f766e", // dark teal
  "#b45309", // burnt amber
  "#c026d3", // fuchsia
];

const ROOT_FOLDER_COLOR = "#64748b";
const GOLDEN_ANGLE_DEG = 137.50776405003785;
const GOLDEN_ANGLE_RAD = Math.PI * (3 - Math.sqrt(5));

function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = s / 100;
  const light = l / 100;
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = light - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) {
    r = c;
    g = x;
  } else if (hue < 120) {
    r = x;
    g = c;
  } else if (hue < 180) {
    g = c;
    b = x;
  } else if (hue < 240) {
    g = x;
    b = c;
  } else if (hue < 300) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }
  const toHex = (v: number) =>
    Math.round((v + m) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function paletteColorAt(index: number): string {
  const preset = FOLDER_PALETTE[index];
  if (preset !== undefined) return preset;
  const overflow = index - FOLDER_PALETTE.length;
  const hue = (overflow * GOLDEN_ANGLE_DEG + 23) % 360;
  return hslToHex(hue, 64, 44);
}

/** Fast deterministic FNV-1a 32-bit hash for stable colors and coordinates. */
export function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Deterministic unit float in [0, 1) derived from a string key and salt. */
function hashUnit(key: string, salt: string): number {
  return (hashString(`${salt}:${key}`) % 1_000_000) / 1_000_000;
}

/**
 * Assigns distinct, deterministic hex colors to every folder in `folders` by sorted index
 * across the 20-color palette, falling back to golden-angle HSL beyond 20 folders.
 */
export function buildFolderColorMap(folders: readonly string[]): Map<string, string> {
  const map = new Map<string, string>([["", ROOT_FOLDER_COLOR]]);
  const sorted = [...new Set(folders.filter((f) => f !== ""))].sort();
  sorted.forEach((folder, idx) => {
    map.set(folder, paletteColorAt(idx));
  });
  return map;
}

/**
 * Returns a stable hex color for a top-level folder name.
 * When `allFolders` is provided, assigns by sorted folder index so distinct folders never collide.
 */
export function folderColor(folder: string, allFolders?: readonly string[]): string {
  if (folder === "") return ROOT_FOLDER_COLOR;
  if (allFolders && allFolders.length > 0) {
    const sorted = [...new Set([...allFolders, folder].filter((f) => f !== ""))].sort();
    const idx = sorted.indexOf(folder);
    return paletteColorAt(Math.max(idx, 0));
  }
  const index = hashString(folder) % FOLDER_PALETTE.length;
  return FOLDER_PALETTE[index] ?? "#4f46e5";
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.max(0, Math.min(1, value));
}

/**
 * Node visual radius (in screen pixels at zoom 1) driven by salience (primary) with subtle degree
 * differentiation. Larger graphs scale radii slightly down so 5,000 nodes stay crisp without blobs.
 */
export function computeNodeSize(
  salience: number,
  degree: number,
  options: { isCenter?: boolean; totalNodes?: number } = {},
): number {
  const s = clamp01(salience);
  const safeDegree = Number.isFinite(degree) && degree > 0 ? degree : 0;
  const densityScale =
    options.totalNodes !== undefined && options.totalNodes > 1000
      ? 0.62
      : options.totalNodes !== undefined && options.totalNodes > 300
        ? 0.8
        : 1;
  const base = (3.6 + s * 7.8 + Math.min(5.5, Math.log2(1 + safeDegree) * 1.45)) * densityScale;
  if (options.isCenter) {
    return Math.min(18, Math.max(10, base * 1.25));
  }
  return Math.min(15.5, Math.max(2.6, base));
}

/** Edge stroke thickness (in screen pixels at zoom 1) driven directly by link weight (0..1). */
export function computeEdgeSize(weight: number, totalNodes = 0): number {
  const w = clamp01(weight);
  const scale = totalNodes > 1000 ? 0.65 : 1;
  return Math.max(0.5, (0.6 + w * 3.0) * scale);
}

function nodeLabel(node: GraphNode): string {
  return node.title && node.title.trim() !== "" ? node.title : node.id;
}

const LOCAL_RING1_RADIUS = 100;
const LOCAL_RING2_RADIUS = 210;
const LOCAL_OUTER_RADIUS = 280;

export interface BuildLocalOptions {
  /** Label nodes by concept id (e.g. "company/pricing") or title (default "title"). */
  labelMode?: "title" | "id";
}

/**
 * Builds a radial 1-to-2-hop Graphology graph centered on `centerId` for the Concept side panel.
 */
export function buildLocalGraph(
  data: GraphOutput,
  centerId: string,
  options: BuildLocalOptions = {},
): Graph<SigmaNodeAttributes, SigmaEdgeAttributes> {
  const graph = new Graph<SigmaNodeAttributes, SigmaEdgeAttributes>({
    type: "directed",
    multi: false,
  });
  const nodeMap = new Map<string, GraphNode>();
  for (const node of data.nodes) nodeMap.set(node.id, node);

  const folderColors = buildFolderColorMap([
    ...data.folders,
    ...data.nodes.map((node) => node.folder),
  ]);

  // Undirected BFS to assign rings (0 = center, 1 = 1-hop, 2 = 2-hop, ...)
  const adj = new Map<string, string[]>();
  for (const edge of data.edges) {
    let a = adj.get(edge.source);
    if (!a) {
      a = [];
      adj.set(edge.source, a);
    }
    a.push(edge.target);
    let b = adj.get(edge.target);
    if (!b) {
      b = [];
      adj.set(edge.target, b);
    }
    b.push(edge.source);
  }

  const dist = new Map<string, number>();
  const parent = new Map<string, string>();
  if (nodeMap.has(centerId)) {
    dist.set(centerId, 0);
    const queue = [centerId];
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      if (cur === undefined) break;
      const d = dist.get(cur) ?? 0;
      for (const next of adj.get(cur) ?? []) {
        if (!dist.has(next) && nodeMap.has(next)) {
          dist.set(next, d + 1);
          parent.set(next, cur);
          queue.push(next);
        }
      }
    }
  }

  const ring1 = data.nodes
    .filter((n) => dist.get(n.id) === 1)
    .sort((a, b) => a.folder.localeCompare(b.folder) || a.id.localeCompare(b.id));
  const ring2Connected = data.nodes
    .filter((n) => {
      const d = dist.get(n.id);
      return d !== undefined && d >= 2;
    })
    .sort((a, b) => a.folder.localeCompare(b.folder) || a.id.localeCompare(b.id));
  const disconnected = data.nodes
    .filter((n) => n.id !== centerId && !dist.has(n.id))
    .sort((a, b) => a.folder.localeCompare(b.folder) || a.id.localeCompare(b.id));

  const angles = new Map<string, number>();
  const positions = new Map<string, { x: number; y: number }>();
  if (nodeMap.has(centerId)) {
    positions.set(centerId, { x: 0, y: 0 });
  }

  // Slight angular offset avoids horizontal colinearity with right-aligned labels
  const startAngle = ring1.length === 2 ? -Math.PI / 5 : -Math.PI / 6;
  ring1.forEach((node, idx) => {
    const angle = startAngle + (2 * Math.PI * idx) / Math.max(1, ring1.length);
    angles.set(node.id, angle);
    positions.set(node.id, {
      x: Math.cos(angle) * LOCAL_RING1_RADIUS,
      y: Math.sin(angle) * LOCAL_RING1_RADIUS,
    });
  });

  // Group ring-2 nodes near their ring-1 parent angle, bounded to that parent's angular sector
  const byParent = new Map<string, GraphNode[]>();
  for (const node of ring2Connected) {
    let ancestor = parent.get(node.id);
    while (ancestor !== undefined && !angles.has(ancestor) && ancestor !== centerId) {
      ancestor = parent.get(ancestor);
    }
    const p = ancestor && angles.has(ancestor) ? ancestor : centerId;
    let group = byParent.get(p);
    if (!group) {
      group = [];
      byParent.set(p, group);
    }
    group.push(node);
  }

  const sectorWidth = (2 * Math.PI) / Math.max(1, ring1.length);
  for (const [pId, group] of byParent) {
    const baseAngle = angles.get(pId) ?? 0;
    const maxSpread = ring1.length <= 1 ? Math.PI * 1.4 : sectorWidth * 0.78;
    const spread = Math.min(maxSpread, Math.max(0, group.length - 1) * 0.34);
    group.forEach((node, idx) => {
      const offset = group.length === 1 ? 0 : (idx / (group.length - 1) - 0.5) * spread;
      const angle = baseAngle + offset;
      positions.set(node.id, {
        x: Math.cos(angle) * LOCAL_RING2_RADIUS,
        y: Math.sin(angle) * LOCAL_RING2_RADIUS,
      });
    });
  }

  // Spread any disconnected nodes on a distinct outer ring so they never overlap
  disconnected.forEach((node, idx) => {
    const angle =
      (2 * Math.PI * idx) / Math.max(1, disconnected.length) +
      Math.PI / Math.max(2, disconnected.length);
    positions.set(node.id, {
      x: Math.cos(angle) * LOCAL_OUTER_RADIUS,
      y: Math.sin(angle) * LOCAL_OUTER_RADIUS,
    });
  });

  for (const node of data.nodes) {
    const isCenter = node.id === centerId;
    const rawPos = positions.get(node.id);
    const x =
      rawPos && Number.isFinite(rawPos.x)
        ? rawPos.x
        : (hashUnit(node.id, "lx") - 0.5) * LOCAL_RING2_RADIUS;
    const y =
      rawPos && Number.isFinite(rawPos.y)
        ? rawPos.y
        : (hashUnit(node.id, "ly") - 0.5) * LOCAL_RING2_RADIUS;
    graph.addNode(node.id, {
      label: options.labelMode === "id" ? node.id : nodeLabel(node),
      ...(node.title ? { title: node.title } : {}),
      showLabel: true,
      x,
      y,
      size: computeNodeSize(node.salience, node.degree, {
        isCenter,
        totalNodes: data.nodes.length,
      }),
      color: isCenter ? "#1e1b4b" : (folderColors.get(node.folder) ?? folderColor(node.folder)),
      shape: node.orphan ? "orphan" : "circle",
      zIndex: isCenter ? 10 : 1,
      conceptId: node.id,
      folder: node.folder,
      conceptType: node.type,
      salience: node.salience,
      reads: node.reads,
      degree: node.degree,
      orphan: node.orphan,
      isCenter,
    });
  }

  for (const edge of data.edges) {
    if (!graph.hasNode(edge.source) || !graph.hasNode(edge.target)) continue;
    if (graph.hasEdge(edge.source, edge.target)) continue;
    const attrs: SigmaEdgeAttributes = {
      size: computeEdgeSize(edge.weight, data.nodes.length),
      color: "#cbd5e1",
      weight: edge.weight,
    };
    if (edge.kind !== undefined) attrs.kind = edge.kind;
    if (edge.label !== undefined) attrs.label = edge.label;
    graph.addEdge(edge.source, edge.target, attrs);
  }

  return graph;
}

export type GraphSizeMetric = "salience" | "reads" | "degree";

export interface BuildExploreOptions {
  hideOrphans?: boolean;
  hideDrafts?: boolean;
  hideTasks?: boolean;
  sizeBy?: GraphSizeMetric;
  /** Maximum number of top nodes to label by default (default 12). */
  maxLabels?: number;
  /** Full folder list across the desk/timeline so cluster positions stay stable during as_of replay. */
  stableFolders?: readonly string[];
}

interface PlacedNode {
  x: number;
  y: number;
  size: number;
}

/**
 * Spatial hash grid for O(1) collision checks when separating overlapping node seeds.
 */
class SpatialGrid {
  readonly #cellSize: number;
  readonly #cells = new Map<string, PlacedNode[]>();

  constructor(cellSize: number) {
    this.#cellSize = Math.max(1, cellSize);
  }

  #key(cx: number, cy: number): string {
    return `${cx},${cy}`;
  }

  collides(x: number, y: number, size: number, minGap: number, sizeMultiplier: number): boolean {
    const cx = Math.floor(x / this.#cellSize);
    const cy = Math.floor(y / this.#cellSize);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = this.#cells.get(this.#key(cx + dx, cy + dy));
        if (!bucket) continue;
        for (const other of bucket) {
          const required = Math.max(minGap, (size + other.size) * sizeMultiplier);
          const ox = x - other.x;
          const oy = y - other.y;
          if (ox * ox + oy * oy < required * required) {
            return true;
          }
        }
      }
    }
    return false;
  }

  insert(node: PlacedNode): void {
    const cx = Math.floor(node.x / this.#cellSize);
    const cy = Math.floor(node.y / this.#cellSize);
    const key = this.#key(cx, cy);
    let bucket = this.#cells.get(key);
    if (!bucket) {
      bucket = [];
      this.#cells.set(key, bucket);
    }
    bucket.push(node);
  }
}

/**
 * Builds a fast, deterministic folder-clustered Graphology graph for Explore.
 * O(N + E): computes 5,000 non-overlapping node positions in a few milliseconds and keeps
 * coordinates stable across `as_of` time-slider replay frames.
 */
export function buildExploreGraph(
  data: GraphOutput,
  options: BuildExploreOptions = {},
): Graph<SigmaNodeAttributes, SigmaEdgeAttributes> {
  const graph = new Graph<SigmaNodeAttributes, SigmaEdgeAttributes>({
    type: "directed",
    multi: false,
  });

  const nodes = data.nodes
    .filter((n) => {
      if (options.hideOrphans && n.orphan) return false;
      if (options.hideDrafts && n.status === "draft") return false;
      if (options.hideTasks && (n.folder === "tasks" || n.id.startsWith("tasks/"))) return false;
      return true;
    })
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id));

  const sizeBy = options.sizeBy ?? "salience";
  let maxReads = 1;
  let maxDegree = 1;
  if (sizeBy === "reads" || sizeBy === "degree") {
    for (const n of nodes) {
      if (n.reads > maxReads) maxReads = n.reads;
      if (n.degree > maxDegree) maxDegree = n.degree;
    }
  }

  const folderList = [
    ...new Set(
      options.stableFolders && options.stableFolders.length > 0
        ? options.stableFolders
        : data.folders,
    ),
  ].sort();

  const folderColors = buildFolderColorMap([
    ...folderList,
    ...data.folders,
    ...nodes.map((node) => node.folder),
  ]);

  const metricValue = (n: GraphNode): number => {
    if (sizeBy === "reads") return n.reads;
    if (sizeBy === "degree") return n.degree;
    return n.salience;
  };
  const compareImportance = (a: GraphNode, b: GraphNode): number =>
    metricValue(b) - metricValue(a) ||
    Number(a.orphan) - Number(b.orphan) ||
    b.degree - a.degree ||
    b.reads - a.reads ||
    b.salience - a.salience ||
    a.id.localeCompare(b.id);

  // Pick the most important node in each top-level folder as its cluster hub
  const nodesByFolder = new Map<string, GraphNode[]>();
  for (const node of nodes) {
    let list = nodesByFolder.get(node.folder);
    if (!list) {
      list = [];
      nodesByFolder.set(node.folder, list);
    }
    list.push(node);
  }
  const hubByFolder = new Map<string, string>();
  const hubNodes: GraphNode[] = [];
  for (const [folder, folderNodes] of nodesByFolder) {
    folderNodes.sort(compareImportance);
    const hub = folderNodes[0];
    if (hub) {
      hubByFolder.set(folder, hub.id);
      hubNodes.push(hub);
    }
  }
  hubNodes.sort(compareImportance);

  // Label each cluster hub by default; when maxLabels is explicitly supplied (e.g. single-folder view),
  // fill remaining slots by importance up to maxLabels.
  const hubCap = options.maxLabels ?? 24;
  const labeledIds = new Set<string>(hubNodes.slice(0, hubCap).map((n) => n.id));
  if (options.maxLabels !== undefined && labeledIds.size < options.maxLabels) {
    for (const node of nodes.slice().sort(compareImportance)) {
      if (labeledIds.size >= options.maxLabels) break;
      labeledIds.add(node.id);
    }
  }

  const folderCount = Math.max(1, folderList.length);
  const avgPerFolder = Math.max(1, data.total_nodes / folderCount);
  const runClusterForce = nodes.length <= 400 && data.total_nodes <= 400;

  // When a desk has >= 5 folders including a central "company" folder, place "company" at the
  // hub (0, 0) and distribute the remaining folders on an outer circle; deterministic across replay.
  const centerFolder = folderCount >= 5 && folderList.includes("company") ? "company" : null;
  const outerFolders = centerFolder ? folderList.filter((f) => f !== centerFolder) : folderList;
  const outerCount = outerFolders.length;

  const clusterSpread = runClusterForce
    ? 44 + Math.sqrt(avgPerFolder) * 10
    : 44 + Math.sqrt(avgPerFolder) * 7.5;
  const baseRingRadius = runClusterForce
    ? Math.max(245, Math.min(340, 210 + outerCount * 14))
    : 220 + Math.sqrt(Math.max(10, data.total_nodes)) * 6.5;
  const minChordRing = outerCount <= 1 ? 0 : (clusterSpread * 2.4) / Math.sin(Math.PI / outerCount);
  const centerClearance = centerFolder ? clusterSpread * 2.65 : 0;
  const ringRadius = outerCount === 0 ? 0 : Math.max(baseRingRadius, minChordRing, centerClearance);

  const clusterCenters = new Map<string, { x: number; y: number }>();
  if (centerFolder !== null) {
    clusterCenters.set(centerFolder, { x: 0, y: 0 });
  }
  outerFolders.forEach((folder, idx) => {
    // Rotate by half a sector when outerCount is divisible by 4 so no outer cluster sits on the
    // exact horizontal midline of the center hub (prevents horizontal label collisions across midline).
    const halfStep = outerCount >= 4 && outerCount % 4 === 0 ? Math.PI / outerCount : 0;
    const angle = (2 * Math.PI * idx) / Math.max(1, outerCount) - Math.PI / 2 + halfStep;
    clusterCenters.set(folder, {
      x: Math.cos(angle) * ringRadius * 0.94,
      y: Math.sin(angle) * ringRadius * 1.04,
    });
  });

  const getClusterCenter = (folder: string): { x: number; y: number } => {
    let center = clusterCenters.get(folder);
    if (!center) {
      const fallbackAngle = hashUnit(folder, "fa") * Math.PI * 2;
      center = {
        x: Math.cos(fallbackAngle) * ringRadius,
        y: Math.sin(fallbackAngle) * ringRadius,
      };
      clusterCenters.set(folder, center);
    }
    return center;
  };

  const nodeSizeOf = (node: GraphNode): number => {
    const metricSalience =
      sizeBy === "reads"
        ? Math.log1p(Math.max(0, node.reads)) / Math.log1p(maxReads)
        : sizeBy === "degree"
          ? Math.log1p(Math.max(0, node.degree)) / Math.log1p(maxDegree)
          : node.salience;
    const base = computeNodeSize(metricSalience, sizeBy === "salience" ? node.degree : 0, {
      totalNodes: nodes.length,
    });
    if (!runClusterForce) return base;
    if (node.orphan) return Math.max(4.0, Math.min(5.2, base * 0.56));
    if (hubByFolder.get(node.folder) === node.id) return Math.max(8.5, Math.min(12.5, base * 0.92));
    return Math.max(4.8, Math.min(8.0, base * 0.68));
  };

  const positions = new Map<string, { x: number; y: number; size: number }>();

  if (runClusterForce) {
    // Deterministic seeded positions per folder cluster, followed by cluster-gravity force layout
    const simNodes: Array<{
      id: string;
      folder: string;
      isHub: boolean;
      orphan: boolean;
      size: number;
      cx: number;
      cy: number;
      x: number;
      y: number;
      vx: number;
      vy: number;
      orphanRadius: number;
      maxClusterR: number;
    }> = [];
    const indexById = new Map<string, number>();

    for (const [folder, folderNodes] of [...nodesByFolder.entries()].sort((a, b) =>
      a[0].localeCompare(b[0]),
    )) {
      const center = getClusterCenter(folder);
      const hubId = hubByFolder.get(folder);
      const connectedNonHub = folderNodes.filter((n) => n.id !== hubId && !n.orphan);
      const orphanList = folderNodes.filter((n) => n.id !== hubId && n.orphan);
      const innerR = Math.max(38, 28 + Math.sqrt(Math.max(1, connectedNonHub.length)) * 11);
      const orphanR = innerR + 30 + Math.sqrt(Math.max(1, orphanList.length)) * 8;
      const maxClusterR = Math.max(70, Math.min(126, 42 + Math.sqrt(folderNodes.length) * 19));

      for (const node of folderNodes) {
        const isHub = node.id === hubId;
        const size = nodeSizeOf(node);
        let x = center.x;
        let y = center.y;
        if (!isHub && !node.orphan) {
          const k = connectedNonHub.indexOf(node);
          const count = connectedNonHub.length;
          // Fan connected satellites symmetrically across the upper arc (+y is up in Sigma)
          // so the area directly below each cluster hub stays naturally open for its label.
          const span = Math.min(Math.PI * 1.4, Math.max(0, count - 1) * 0.65);
          const ang = count <= 1 ? Math.PI / 2 : Math.PI / 2 + (k / (count - 1) - 0.5) * span;
          x = center.x + Math.cos(ang) * innerR;
          y = center.y + Math.sin(ang) * innerR;
        } else if (!isHub && node.orphan) {
          const k = orphanList.indexOf(node);
          const count = orphanList.length;
          const ang =
            -Math.PI / 2 + Math.PI / Math.max(2, count) + (2 * Math.PI * k) / Math.max(1, count);
          x = center.x + Math.cos(ang) * orphanR;
          y = center.y + Math.sin(ang) * orphanR;
        }
        indexById.set(node.id, simNodes.length);
        simNodes.push({
          id: node.id,
          folder,
          isHub,
          orphan: node.orphan,
          size,
          cx: center.x,
          cy: center.y,
          x,
          y,
          vx: 0,
          vy: 0,
          orphanRadius: orphanR,
          maxClusterR,
        });
      }
    }

    const simEdges: Array<{ a: number; b: number; weight: number; sameFolder: boolean }> = [];
    const seenEdgePairs = new Set<string>();
    for (const edge of data.edges) {
      const a = indexById.get(edge.source);
      const b = indexById.get(edge.target);
      if (a === undefined || b === undefined || a === b) continue;
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      if (seenEdgePairs.has(key)) continue;
      seenEdgePairs.add(key);
      const na = simNodes[a];
      const nb = simNodes[b];
      if (!na || !nb) continue;
      simEdges.push({
        a,
        b,
        weight: clamp01(edge.weight),
        sameFolder: na.folder === nb.folder,
      });
    }

    const hubIndexByFolder = new Map<string, number>();
    simNodes.forEach((sn, idx) => {
      if (sn.isHub) hubIndexByFolder.set(sn.folder, idx);
    });

    const ITERATIONS = 90;
    for (let iter = 0; iter < ITERATIONS; iter++) {
      const cooling = 1 - (iter / ITERATIONS) * 0.65;

      // 1. Cluster gravity (strong anchor for hubs; tight orbit for cluster members)
      for (const n of simNodes) {
        if (n.isHub) {
          n.vx += (n.cx - n.x) * 0.3;
          n.vy += (n.cy - n.y) * 0.3;
        } else if (n.orphan) {
          const dx = n.x - n.cx;
          const dy = n.y - n.cy;
          const d = Math.hypot(dx, dy) || 1;
          const target = n.orphanRadius;
          const pull = (target - d) * 0.065;
          n.vx += (dx / d) * pull;
          n.vy += (dy / d) * pull;
        } else {
          const hubIdx = hubIndexByFolder.get(n.folder);
          const hub = hubIdx !== undefined ? simNodes[hubIdx] : undefined;
          const tx = hub ? hub.x : n.cx;
          const ty = hub ? hub.y : n.cy;
          n.vx += (tx - n.x) * 0.095;
          n.vy += (ty - n.y) * 0.095;
        }
      }

      // 2. Edge springs: strong intra-folder attraction, gentle cross-folder pull
      for (const e of simEdges) {
        const a = simNodes[e.a];
        const b = simNodes[e.b];
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        if (e.sameFolder) {
          const rest = (a.size + b.size) * 2.1 + 18;
          const f = (dist - rest) * 0.085 * (0.65 + e.weight * 0.35);
          const fx = (dx / dist) * f;
          const fy = (dy / dist) * f;
          a.vx += fx * (a.isHub ? 0.25 : 1);
          a.vy += fy * (a.isHub ? 0.25 : 1);
          b.vx -= fx * (b.isHub ? 0.25 : 1);
          b.vy -= fy * (b.isHub ? 0.25 : 1);
        } else {
          const f = 0.008 * (0.5 + e.weight * 0.5);
          const fx = dx * f;
          const fy = dy * f;
          a.vx += fx * (a.isHub ? 0.15 : 1);
          a.vy += fy * (a.isHub ? 0.15 : 1);
          b.vx -= fx * (b.isHub ? 0.15 : 1);
          b.vy -= fy * (b.isHub ? 0.15 : 1);
        }
      }

      // 3. Pairwise repulsion: keep intra-cluster nodes clear and inter-cluster islands distinct
      for (let i = 0; i < simNodes.length; i++) {
        const a = simNodes[i];
        if (!a) continue;
        for (let j = i + 1; j < simNodes.length; j++) {
          const b = simNodes[j];
          if (!b) continue;
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let dist = Math.hypot(dx, dy);
          if (dist < 0.01) {
            const ang = ((i * 31 + j * 17) % 360) * (Math.PI / 180);
            dx = Math.cos(ang) * 0.5;
            dy = Math.sin(ang) * 0.5;
            dist = 0.5;
          }
          const sameFolder = a.folder === b.folder;
          const minDist = sameFolder ? (a.size + b.size) * 2.2 + 22 : (a.size + b.size) * 2.5 + 40;
          if (dist < minDist) {
            const push = (minDist - dist) * (sameFolder ? 0.34 : 0.42);
            const fx = (dx / dist) * push;
            const fy = (dy / dist) * push;
            a.vx -= fx * (a.isHub ? 0.25 : 0.55);
            a.vy -= fy * (a.isHub ? 0.25 : 0.55);
            b.vx += fx * (b.isHub ? 0.25 : 0.55);
            b.vy += fy * (b.isHub ? 0.25 : 0.55);
          } else if (sameFolder && dist < minDist * 1.75) {
            const rep = ((minDist * minDist) / (dist * dist)) * 0.45;
            const fx = (dx / dist) * rep;
            const fy = (dy / dist) * rep;
            a.vx -= fx * (a.isHub ? 0.15 : 0.5);
            a.vy -= fy * (a.isHub ? 0.15 : 0.5);
            b.vx += fx * (b.isHub ? 0.15 : 0.5);
            b.vy += fy * (b.isHub ? 0.15 : 0.5);
          }
        }
      }

      // 4. Integrate with damping and soft cluster radius containment
      const maxStep = 24 * cooling;
      for (const n of simNodes) {
        n.vx *= 0.72;
        n.vy *= 0.72;
        const speed = Math.hypot(n.vx, n.vy);
        if (speed > maxStep) {
          const s = maxStep / speed;
          n.vx *= s;
          n.vy *= s;
        }
        n.x += n.vx;
        n.y += n.vy;

        const rdx = n.x - n.cx;
        const rdy = n.y - n.cy;
        const rDist = Math.hypot(rdx, rdy);
        const cap = n.isHub ? 14 : n.maxClusterR;
        if (rDist > cap) {
          const pull = cap / rDist;
          n.x = n.cx + rdx * pull;
          n.y = n.cy + rdy * pull;
        }
      }
    }

    // 5. Final exact separation pass so no two nodes can overlap or crowd their rings
    for (let pass = 0; pass < 12; pass++) {
      let moved = false;
      for (let i = 0; i < simNodes.length; i++) {
        const a = simNodes[i];
        if (!a) continue;
        for (let j = i + 1; j < simNodes.length; j++) {
          const b = simNodes[j];
          if (!b) continue;
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let dist = Math.hypot(dx, dy);
          if (dist < 0.01) {
            dx = 1;
            dy = 0;
            dist = 1;
          }
          const req =
            a.folder === b.folder ? (a.size + b.size) * 2.1 + 18 : (a.size + b.size) * 2.4 + 32;
          if (dist < req) {
            const overlap = (req - dist) * 0.52;
            const ux = dx / dist;
            const uy = dy / dist;
            const aWeight = a.isHub && !b.isHub ? 0.15 : !a.isHub && b.isHub ? 0.85 : 0.5;
            const bWeight = 1 - aWeight;
            a.x -= ux * overlap * aWeight;
            a.y -= uy * overlap * aWeight;
            b.x += ux * overlap * bWeight;
            b.y += uy * overlap * bWeight;
            moved = true;
          }
        }
      }
      if (!moved) break;
    }

    for (const sn of simNodes) {
      positions.set(sn.id, { x: sn.x, y: sn.y, size: sn.size });
    }
  } else {
    // Fast O(N) spatial-grid cluster layout for large desks (> 400 nodes) and replay stability
    const minGap = Math.max(8, Math.min(34, (clusterSpread * 1.35) / Math.sqrt(avgPerFolder)));
    const sizeMultiplier = data.total_nodes > 500 ? 1.0 : 1.75;
    const grid = new SpatialGrid(Math.max(minGap, 44));

    for (const node of nodes) {
      const center = getClusterCenter(node.folder);
      const size = nodeSizeOf(node);
      const angle = hashUnit(node.id, "ang") * Math.PI * 2;
      const rawR = Math.sqrt(hashUnit(node.id, "rad"));
      const radialFactor = node.orphan
        ? 0.72 + rawR * 0.42
        : Math.max(
            0.16,
            (rawR * (1 - clamp01(node.salience) * 0.25)) / (1 + Math.log1p(node.degree) * 0.18),
          );
      const r = radialFactor * clusterSpread;

      const seedX = center.x + Math.cos(angle) * r;
      const seedY = center.y + Math.sin(angle) * r;

      let x = seedX;
      let y = seedY;
      if (grid.collides(x, y, size, minGap, sizeMultiplier)) {
        const baseTheta = hashUnit(node.id, "sep") * Math.PI * 2;
        const stepRadius = Math.max(minGap * 0.65, size * 1.4);
        for (let attempt = 1; attempt <= 64; attempt++) {
          const theta = baseTheta + attempt * GOLDEN_ANGLE_RAD;
          const dist = stepRadius * Math.sqrt(attempt);
          const cx = seedX + Math.cos(theta) * dist;
          const cy = seedY + Math.sin(theta) * dist;
          if (!grid.collides(cx, cy, size, minGap, sizeMultiplier)) {
            x = cx;
            y = cy;
            break;
          }
          x = cx;
          y = cy;
        }
      }
      grid.insert({ x, y, size });
      positions.set(node.id, { x, y, size });
    }
  }

  for (const node of nodes) {
    const pos = positions.get(node.id) ?? { x: 0, y: 0, size: nodeSizeOf(node) };
    const isHub = hubByFolder.get(node.folder) === node.id;
    graph.addNode(node.id, {
      label: node.id,
      ...(node.title ? { title: node.title } : {}),
      showLabel: labeledIds.has(node.id),
      metricScore:
        metricValue(node) * 1000 +
        (isHub ? 500 : 0) +
        (node.orphan ? 0 : 100) +
        node.degree * 10 +
        node.reads +
        node.salience,
      x: pos.x,
      y: pos.y,
      size: pos.size,
      color: folderColors.get(node.folder) ?? folderColor(node.folder),
      shape: node.orphan ? "orphan" : "circle",
      zIndex: node.orphan ? 0 : isHub ? 8 : 1 + Math.min(5, node.degree),
      conceptId: node.id,
      folder: node.folder,
      conceptType: node.type,
      salience: node.salience,
      reads: node.reads,
      degree: node.degree,
      orphan: node.orphan,
      isHub,
    });
  }

  for (const edge of data.edges) {
    if (!graph.hasNode(edge.source) || !graph.hasNode(edge.target)) continue;
    if (graph.hasEdge(edge.source, edge.target)) continue;
    const srcFolder = graph.getNodeAttribute(edge.source, "folder");
    const dstFolder = graph.getNodeAttribute(edge.target, "folder");
    const crossFolder = srcFolder !== dstFolder;
    const baseEdgeSize = computeEdgeSize(edge.weight, nodes.length);
    const attrs: SigmaEdgeAttributes = {
      size: crossFolder ? Math.max(0.5, baseEdgeSize * 0.42) : Math.max(0.8, baseEdgeSize * 0.65),
      color: crossFolder ? "#e2e5eb" : edge.weight >= 0.75 ? "#94a3b8" : "#cbd2dc",
      weight: edge.weight,
      crossFolder,
    };
    if (edge.kind !== undefined) attrs.kind = edge.kind;
    if (edge.label !== undefined) attrs.label = edge.label;
    graph.addEdge(edge.source, edge.target, attrs);
  }

  return graph;
}
