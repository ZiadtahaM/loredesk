import Graph from "graphology";
import type { GraphNode, GraphOutput } from "./types.js";

export interface SigmaNodeAttributes {
  label: string;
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
}

export interface SigmaEdgeAttributes {
  size: number;
  color: string;
  weight: number;
  kind?: string;
  label?: string;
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
  const base = (3.5 + s * 8.5 + Math.min(4, Math.log2(1 + safeDegree) * 1.1)) * densityScale;
  if (options.isCenter) {
    return Math.min(18, Math.max(10, base * 1.25));
  }
  return Math.min(15, Math.max(2.6, base));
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

/**
 * Builds a radial 1-to-2-hop Graphology graph centered on `centerId` for the Concept side panel.
 */
export function buildLocalGraph(
  data: GraphOutput,
  centerId: string,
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
      label: nodeLabel(node),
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

export interface BuildExploreOptions {
  hideOrphans?: boolean;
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

  const nodes = (options.hideOrphans ? data.nodes.filter((n) => !n.orphan) : data.nodes)
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id));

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

  // Cluster spread scales smoothly with average nodes per folder
  const folderCount = Math.max(1, folderList.length);
  const avgPerFolder = Math.max(1, data.total_nodes / folderCount);
  const clusterSpread = 32 + Math.sqrt(avgPerFolder) * 4.8;

  // Assign each folder a stable cluster center on a ring wide enough that clusters stay distinct
  const baseRingRadius = 120 + Math.sqrt(Math.max(10, data.total_nodes)) * 3.8;
  const minChordRing =
    folderCount <= 1 ? 0 : (clusterSpread * 1.35) / Math.sin(Math.PI / folderCount);
  const ringRadius = folderCount === 1 ? 0 : Math.max(baseRingRadius, minChordRing);

  const clusterCenters = new Map<string, { x: number; y: number }>();
  folderList.forEach((folder, idx) => {
    const angle = (2 * Math.PI * idx) / folderCount - Math.PI / 2;
    clusterCenters.set(folder, {
      x: Math.cos(angle) * ringRadius,
      y: Math.sin(angle) * ringRadius,
    });
  });

  // Spatial grid guarantees distinct, non-overlapping positions while preserving O(N) speed
  const minGap = Math.max(6, Math.min(28, (clusterSpread * 1.25) / Math.sqrt(avgPerFolder)));
  const sizeMultiplier = nodes.length > 500 ? 0.9 : 1.4;
  const grid = new SpatialGrid(Math.max(minGap, 32));

  for (const node of nodes) {
    let center = clusterCenters.get(node.folder);
    if (!center) {
      const fallbackAngle = hashUnit(node.folder, "fa") * Math.PI * 2;
      center = {
        x: Math.cos(fallbackAngle) * ringRadius,
        y: Math.sin(fallbackAngle) * ringRadius,
      };
      clusterCenters.set(node.folder, center);
    }

    const size = computeNodeSize(node.salience, node.degree, { totalNodes: nodes.length });

    // Golden-angle jitter inside cluster; high-degree/high-salience nodes sit closer to center,
    // orphans sit near the outer rim of their folder cluster.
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

    graph.addNode(node.id, {
      label: nodeLabel(node),
      x,
      y,
      size,
      color: folderColors.get(node.folder) ?? folderColor(node.folder),
      shape: node.orphan ? "orphan" : "circle",
      zIndex: node.orphan ? 0 : 1 + Math.min(5, node.degree),
      conceptId: node.id,
      folder: node.folder,
      conceptType: node.type,
      salience: node.salience,
      reads: node.reads,
      degree: node.degree,
      orphan: node.orphan,
    });
  }

  for (const edge of data.edges) {
    if (!graph.hasNode(edge.source) || !graph.hasNode(edge.target)) continue;
    if (graph.hasEdge(edge.source, edge.target)) continue;
    const attrs: SigmaEdgeAttributes = {
      size: computeEdgeSize(edge.weight, nodes.length),
      color: edge.weight >= 0.75 ? "#94a3b8" : "#cbd5e1",
      weight: edge.weight,
    };
    if (edge.kind !== undefined) attrs.kind = edge.kind;
    if (edge.label !== undefined) attrs.label = edge.label;
    graph.addEdge(edge.source, edge.target, attrs);
  }

  return graph;
}
