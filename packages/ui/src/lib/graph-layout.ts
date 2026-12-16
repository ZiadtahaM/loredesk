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
];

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

/** Returns a stable hex color for a top-level folder name. */
export function folderColor(folder: string): string {
  if (folder === "") return "#64748b"; // slate for root concepts
  const index = hashString(folder) % FOLDER_PALETTE.length;
  return FOLDER_PALETTE[index] ?? "#4f46e5";
}

function clamp01(value: number): number {
  if (Number.isNaN(value)) return 0.5;
  return Math.max(0, Math.min(1, value));
}

/**
 * Node visual radius driven by salience (primary) with subtle degree differentiation.
 * Larger graphs scale radii slightly down so 5,000 nodes stay crisp without overlapping blobs.
 */
export function computeNodeSize(
  salience: number,
  degree: number,
  options: { isCenter?: boolean; totalNodes?: number } = {},
): number {
  const s = clamp01(salience);
  const densityScale =
    options.totalNodes !== undefined && options.totalNodes > 1000
      ? 0.62
      : options.totalNodes !== undefined && options.totalNodes > 300
        ? 0.8
        : 1;
  const base = (3.5 + s * 9.5 + Math.min(4, Math.log2(1 + degree) * 1.1)) * densityScale;
  return options.isCenter ? Math.max(11, base * 1.35) : Math.max(2.6, base);
}

/** Edge stroke thickness driven directly by link weight (0..1). */
export function computeEdgeSize(weight: number, totalNodes = 0): number {
  const w = clamp01(weight);
  const scale = totalNodes > 1000 ? 0.65 : 1;
  return Math.max(0.5, (0.6 + w * 3.4) * scale);
}

function nodeLabel(node: GraphNode): string {
  return node.title && node.title.trim() !== "" ? node.title : node.id;
}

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
  const ring2 = data.nodes
    .filter((n) => (dist.get(n.id) ?? 99) >= 2)
    .sort((a, b) => a.folder.localeCompare(b.folder) || a.id.localeCompare(b.id));

  const angles = new Map<string, number>();
  const positions = new Map<string, { x: number; y: number }>();
  positions.set(centerId, { x: 0, y: 0 });

  ring1.forEach((node, idx) => {
    const angle = (2 * Math.PI * idx) / Math.max(1, ring1.length) - Math.PI / 2;
    angles.set(node.id, angle);
    positions.set(node.id, { x: Math.cos(angle) * 1.0, y: Math.sin(angle) * 1.0 });
  });

  // Group ring-2 nodes near their ring-1 parent angle to reduce crossings
  const byParent = new Map<string, GraphNode[]>();
  for (const node of ring2) {
    const p = parent.get(node.id) ?? centerId;
    let group = byParent.get(p);
    if (!group) {
      group = [];
      byParent.set(p, group);
    }
    group.push(node);
  }
  for (const [pId, group] of byParent) {
    const baseAngle = angles.get(pId) ?? 0;
    const spread = Math.min(Math.PI * 0.7, group.length * 0.28);
    group.forEach((node, idx) => {
      const offset = group.length === 1 ? 0 : (idx / (group.length - 1) - 0.5) * spread;
      const angle = baseAngle + offset;
      positions.set(node.id, { x: Math.cos(angle) * 2.1, y: Math.sin(angle) * 2.1 });
    });
  }

  for (const node of data.nodes) {
    const isCenter = node.id === centerId;
    const pos = positions.get(node.id) ?? {
      x: (hashUnit(node.id, "lx") - 0.5) * 2,
      y: (hashUnit(node.id, "ly") - 0.5) * 2,
    };
    graph.addNode(node.id, {
      label: nodeLabel(node),
      x: pos.x,
      y: pos.y,
      size: computeNodeSize(node.salience, node.degree, {
        isCenter,
        totalNodes: data.nodes.length,
      }),
      color: isCenter ? "#1e1b4b" : folderColor(node.folder),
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

/**
 * Builds a fast, deterministic folder-clustered Graphology graph for Explore.
 * O(N + E): computes 5,000 node positions in a few milliseconds and keeps every node's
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

  const nodes = options.hideOrphans ? data.nodes.filter((n) => !n.orphan) : data.nodes;
  const folderList = [
    ...(options.stableFolders && options.stableFolders.length > 0
      ? options.stableFolders
      : data.folders),
  ].sort();

  // Assign each folder a stable cluster center on a golden ring
  const folderCount = Math.max(1, folderList.length);
  const ringRadius = folderCount === 1 ? 0 : 120 + Math.sqrt(Math.max(10, data.total_nodes)) * 3.8;
  const clusterCenters = new Map<string, { x: number; y: number }>();
  folderList.forEach((folder, idx) => {
    const angle = (2 * Math.PI * idx) / folderCount - Math.PI / 2;
    clusterCenters.set(folder, {
      x: Math.cos(angle) * ringRadius,
      y: Math.sin(angle) * ringRadius,
    });
  });

  // Cluster spread scales smoothly with average nodes per folder
  const avgPerFolder = Math.max(1, data.total_nodes / folderCount);
  const clusterSpread = 32 + Math.sqrt(avgPerFolder) * 4.8;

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

    // Golden-angle jitter inside cluster; high-degree/high-salience nodes sit closer to center,
    // orphans sit near the outer rim of their folder cluster.
    const angle = hashUnit(node.id, "ang") * Math.PI * 2;
    const rawR = Math.sqrt(hashUnit(node.id, "rad"));
    const radialFactor = node.orphan
      ? 0.72 + rawR * 0.42
      : Math.max(
          0.08,
          (rawR * (1 - clamp01(node.salience) * 0.25)) / (1 + Math.log1p(node.degree) * 0.18),
        );
    const r = radialFactor * clusterSpread;

    graph.addNode(node.id, {
      label: nodeLabel(node),
      x: center.x + Math.cos(angle) * r,
      y: center.y + Math.sin(angle) * r,
      size: computeNodeSize(node.salience, node.degree, { totalNodes: nodes.length }),
      color: folderColor(node.folder),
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
