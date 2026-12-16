import type Graph from "graphology";
import { useEffect, useRef, useState } from "preact/hooks";
import type Sigma from "sigma";
import type { SDFShape } from "sigma/rendering";
import {
  type LabelCandidate,
  placeGraphLabels,
  type SigmaEdgeAttributes,
  type SigmaNodeAttributes,
} from "../lib/graph-layout.js";

/**
 * Custom WebGL2 SDF shape for orphan nodes: renders a crisp 8-dash ring in the
 * node's folder color with zero extra draw calls.
 */
function sdfOrphanRing(): SDFShape {
  return {
    name: "orphan",
    glsl: `
float sdf_orphan(vec2 uv, float size) {
  float r = length(uv);
  float ring = abs(r - size * 0.72) - size * 0.24;
  float angle = atan(uv.y, uv.x) + 3.14159265;
  float seg = 0.78539816;
  float dash = (abs(mod(angle, seg) - seg * 0.5) - seg * 0.30) * max(r, size * 0.35);
  return max(ring, dash);
}
`,
    uniforms: [],
  };
}

interface CustomNodeState {
  isHoverNeighbor: boolean;
}

interface CustomGraphState {
  dimUnmatched: boolean;
  isDark: boolean;
  selectiveLabels: boolean;
  monoLabels: boolean;
}

type LoredeskSigma = Sigma<
  SigmaNodeAttributes,
  SigmaEdgeAttributes,
  Record<string, unknown>,
  CustomNodeState,
  Record<string, never>,
  CustomGraphState
>;

export interface SigmaCameraController {
  zoomIn(): void;
  zoomOut(): void;
  reset(): void;
  focusNode(nodeId: string): void;
  getSigma(): LoredeskSigma | null;
}

export interface SigmaGraphProps {
  graph: Graph<SigmaNodeAttributes, SigmaEdgeAttributes>;
  /** Keep camera steady across graph updates (e.g., during as_of replay). */
  preserveCamera?: boolean;
  /** Render node labels by default (true for Local graph, auto-threshold for Explore). */
  renderLabels?: boolean;
  labelRenderedSizeThreshold?: number;
  /** When true, only render labels for nodes with `showLabel: true`, plus hovered/selected nodes and their neighbors. */
  selectiveLabels?: boolean;
  /** Render node labels in monospace font positioned below nodes (Explore graph style). */
  monoLabels?: boolean;
  selectedNodeId?: string | null;
  highlightQuery?: string;
  /** Dim nodes/edges outside the highlighted selection/search set (default true). */
  dimUnmatched?: boolean;
  /** Dark theme flag for readable node labels, backdrops, and edges. */
  isDark?: boolean;
  onClickNode?: (nodeId: string) => void;
  onDoubleClickNode?: (nodeId: string) => void;
  onClickStage?: () => void;
  onControllerReady?: (controller: SigmaCameraController | null) => void;
}

const MONO_FONT_FAMILY =
  '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

function computeFittedCameraState(
  instance: LoredeskSigma,
  graph: Graph<SigmaNodeAttributes, SigmaEdgeAttributes>,
  monoLabels: boolean,
): { x: number; y: number; ratio: number; angle: number } {
  const fallback = { x: 0.5, y: 0.5, ratio: 1, angle: 0 };
  if (graph.order === 0) return fallback;

  const { width, height } = instance.getDimensions();
  if (width < 40 || height < 40) return fallback;

  const baseState = { x: 0.5, y: 0.5, ratio: 1, angle: 0 };
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  graph.forEachNode((_node, attrs) => {
    const pt = instance.graphToViewport({ x: attrs.x, y: attrs.y }, { cameraState: baseState });
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return;
    const r = Math.max(4, attrs.size);
    if (pt.x - r < minX) minX = pt.x - r;
    if (pt.x + r > maxX) maxX = pt.x + r;
    if (pt.y - r < minY) minY = pt.y - r;
    if (pt.y + r > maxY) maxY = pt.y + r;
  });

  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) return fallback;

  // Leave breathing room for labels around outer clusters, search overlay at top, and zoom toolbar
  const padLeft = monoLabels ? 72 : 28;
  const padRight = monoLabels ? 72 : 28;
  const padTop = monoLabels ? 66 : 24;
  const padBottom = monoLabels ? 56 : 28;

  const availW = Math.max(120, width - padLeft - padRight);
  const availH = Math.max(120, height - padTop - padBottom);
  const spanX = Math.max(24, maxX - minX);
  const spanY = Math.max(24, maxY - minY);

  const ratio = Math.max(0.22, Math.min(1.35, Math.max(spanX / availW, spanY / availH)));
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;
  const midFramed = instance.viewportToFramedGraph(
    { x: midX, y: midY },
    { cameraState: baseState },
  );

  const targetX = (padLeft + (width - padRight)) / 2;
  const targetY = (padTop + (height - padBottom)) / 2;
  const dx = targetX - width / 2;
  const dy = targetY - height / 2;
  const shifted = instance.viewportToFramedGraph(
    { x: width / 2 - dx, y: height / 2 - dy },
    { cameraState: { x: midFramed.x, y: midFramed.y, ratio, angle: 0 } },
  );

  if (!Number.isFinite(shifted.x) || !Number.isFinite(shifted.y)) return fallback;
  return { x: shifted.x, y: shifted.y, ratio, angle: 0 };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export function SigmaGraph({
  graph,
  preserveCamera = false,
  renderLabels = true,
  labelRenderedSizeThreshold = 8,
  selectiveLabels = false,
  monoLabels = false,
  selectedNodeId = null,
  highlightQuery = "",
  dimUnmatched = true,
  isDark = false,
  onClickNode,
  onDoubleClickNode,
  onClickStage,
  onControllerReady,
}: SigmaGraphProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const sigmaRef = useRef<LoredeskSigma | null>(null);
  const latestGraphRef = useRef(graph);
  latestGraphRef.current = graph;
  const prevHighlightedRef = useRef<Set<string>>(new Set());
  const prevHighlightedEdgesRef = useRef<Set<string>>(new Set());
  const hoveredNodeRef = useRef<string | null>(null);
  const hoveredNeighborsRef = useRef<Set<string>>(new Set());
  const [readyTick, setReadyTick] = useState(0);
  const [webglError, setWebglError] = useState<string | null>(null);

  const clickNodeRef = useRef(onClickNode);
  clickNodeRef.current = onClickNode;
  const dblClickNodeRef = useRef(onDoubleClickNode);
  dblClickNodeRef.current = onDoubleClickNode;
  const clickStageRef = useRef(onClickStage);
  clickStageRef.current = onClickStage;
  const controllerReadyRef = useRef(onControllerReady);
  controllerReadyRef.current = onControllerReady;
  const dimUnmatchedRef = useRef(dimUnmatched);
  dimUnmatchedRef.current = dimUnmatched;
  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;
  const selectiveLabelsRef = useRef(selectiveLabels);
  selectiveLabelsRef.current = selectiveLabels;
  const monoLabelsRef = useRef(monoLabels);
  monoLabelsRef.current = monoLabels;
  const renderLabelsRef = useRef(renderLabels);
  renderLabelsRef.current = renderLabels;
  const selectedNodeIdRef = useRef(selectedNodeId);
  selectedNodeIdRef.current = selectedNodeId;
  const highlightQueryRef = useRef(highlightQuery);
  highlightQueryRef.current = highlightQuery;

  const drawOverlayRef = useRef<() => void>(() => {});
  drawOverlayRef.current = () => {
    const canvas = overlayRef.current;
    const instance = sigmaRef.current;
    if (!canvas || !instance) return;

    const { width, height } = instance.getDimensions();
    if (width <= 0 || height <= 0) return;

    const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    if (!monoLabelsRef.current) return;

    const g = instance.getGraph();
    const dark = isDarkRef.current;
    const pageBg = dark ? "#111110" : "#ffffff";
    const selId = selectedNodeIdRef.current;
    const hovId = hoveredNodeRef.current;

    // 1. Draw crisp concentric selection / hover ring matching mockup 1
    const drawNodeRing = (nodeId: string, strong: boolean) => {
      if (!g.hasNode(nodeId)) return;
      const attrs = g.getNodeAttributes(nodeId);
      const pt = instance.graphToViewport({ x: attrs.x, y: attrs.y });
      if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return;
      const r = Math.max(4, instance.scaleSize(attrs.size));

      ctx.save();
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, r + 2.5, 0, Math.PI * 2);
      ctx.strokeStyle = pageBg;
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(pt.x, pt.y, r + 4.8, 0, Math.PI * 2);
      ctx.strokeStyle = strong
        ? dark
          ? "#818cf8"
          : attrs.color || "#4f46e5"
        : dark
          ? "rgba(237, 237, 234, 0.55)"
          : "rgba(27, 26, 23, 0.35)";
      ctx.lineWidth = strong ? 2 : 1.5;
      ctx.stroke();
      ctx.restore();
    };

    if (selId && g.hasNode(selId)) drawNodeRing(selId, true);
    if (hovId && hovId !== selId && g.hasNode(hovId)) drawNodeRing(hovId, false);

    if (!renderLabelsRef.current || g.order === 0) return;

    // 2. Build priority-ordered label candidates: hovered > selected > neighbors > search > hubs
    const fontSize = 11.5;
    const lineHeight = 14;
    const regularFont = `500 ${fontSize}px ${MONO_FONT_FAMILY}`;
    const boldFont = `600 ${fontSize}px ${MONO_FONT_FAMILY}`;

    const selectedNeighbors = new Map<string, number>();
    if (selId && g.hasNode(selId)) {
      for (const edge of g.edges(selId)) {
        const edgeAttrs = g.getEdgeAttributes(edge);
        const other = g.opposite(selId, edge);
        if (other && other !== selId) {
          const prevW = selectedNeighbors.get(other) ?? 0;
          if (edgeAttrs.weight > prevW) selectedNeighbors.set(other, edgeAttrs.weight);
        }
      }
    }

    const query = highlightQueryRef.current.trim().toLowerCase();
    const hasHighlight = (selId !== null && g.hasNode(selId)) || query !== "";
    const cameraRatio = instance.getCamera().getState().ratio;
    const showAllOnZoom = !selectiveLabelsRef.current || cameraRatio < 0.72;

    const candidates: LabelCandidate[] = [];
    const nodeObstacles: { id: string; x: number; y: number; radius: number }[] = [];
    g.forEachNode((nodeId, attrs) => {
      const isHovered = hovId === nodeId;
      const isSelected = selId === nodeId;
      const isHoverNeighbor = hoveredNeighborsRef.current.has(nodeId);
      const selectedEdgeWeight = selectedNeighbors.get(nodeId);
      const isSelectedNeighbor = selectedEdgeWeight !== undefined;
      const isSearchMatch =
        query !== "" &&
        (nodeId.toLowerCase().includes(query) ||
          attrs.label.toLowerCase().includes(query) ||
          (attrs.title ?? "").toLowerCase().includes(query));

      const pt = instance.graphToViewport({ x: attrs.x, y: attrs.y });
      if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return;

      const baseRadius = Math.max(4, instance.scaleSize(attrs.size));
      const renderedRadius = baseRadius + (isSelected ? 6 : isHovered ? 5 : 0);
      // Every visible node circle (including its selection/hover ring) is an obstacle for all labels
      nodeObstacles.push({ id: nodeId, x: pt.x, y: pt.y, radius: renderedRadius });

      const include =
        isHovered ||
        isSelected ||
        isHoverNeighbor ||
        isSelectedNeighbor ||
        isSearchMatch ||
        attrs.showLabel ||
        showAllOnZoom;
      if (!include) return;

      const metric = attrs.metricScore ?? attrs.size * 100 + attrs.degree * 10 + attrs.salience;
      let priority = metric;
      const allowOffset = true;
      let force = false;
      let emphasized = false;
      let muted = false;

      if (isHovered) {
        priority = 10_000_000;
        force = true;
        emphasized = true;
      } else if (isSelected) {
        priority = 5_000_000;
        emphasized = true;
      } else if (isHoverNeighbor) {
        priority = 2_000_000 + metric;
      } else if (isSelectedNeighbor) {
        priority = 1_000_000 + selectedEdgeWeight * 10_000 + metric;
      } else if (isSearchMatch) {
        priority = 500_000 + metric;
      } else if (attrs.showLabel) {
        priority = 100_000 + metric;
        if (dimUnmatchedRef.current && hasHighlight) {
          muted = true;
        }
      } else {
        priority = metric;
        if (dimUnmatchedRef.current && hasHighlight) {
          muted = true;
        }
      }

      ctx.font = emphasized ? boldFont : regularFont;
      const textWidth = ctx.measureText(attrs.label).width;

      candidates.push({
        id: nodeId,
        label: attrs.label,
        x: pt.x,
        y: pt.y,
        nodeRadius: renderedRadius,
        textWidth,
        textHeight: lineHeight,
        priority,
        allowOffset,
        force,
        emphasized,
        muted,
        opacity: 1,
      });
    });

    const placed = placeGraphLabels(candidates, {
      viewportWidth: width,
      viewportHeight: height,
      edgePadding: { left: 10, right: 10, top: 54, bottom: 20 },
      gapX: 8,
      gapY: 6,
      padX: 5,
      padY: 2,
      nodeObstacles,
    });

    // Draw lower-priority labels first so emphasized/hovered labels always sit cleanly on top
    const haloFill = dark ? "rgba(17, 17, 16, 0.88)" : "rgba(255, 255, 255, 0.90)";
    const haloStroke = dark ? "rgba(17, 17, 16, 0.96)" : "rgba(255, 255, 255, 0.96)";
    const hoverBorder = dark ? "#3a3a36" : "#d5d4ce";
    const textInk = dark ? "#ededea" : "#1b1a17";
    // Non-neighbor labels stay clearly readable (~75% contrast of normal text) instead of fading out
    const mutedTextInk = dark ? "#b8b8b2" : "#4b4a45";

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    for (let i = placed.length - 1; i >= 0; i--) {
      const item = placed[i];
      if (!item) continue;
      ctx.save();
      ctx.globalAlpha = item.opacity;
      ctx.font = item.emphasized ? boldFont : regularFont;

      const bx = item.box.left;
      const by = item.box.top;
      const bw = item.box.right - item.box.left;
      const bh = item.box.bottom - item.box.top;

      // Subtle background halo pill in page bg colour
      drawRoundedRect(ctx, bx, by, bw, bh, 4);
      ctx.fillStyle = item.force && item.id === hovId ? pageBg : haloFill;
      ctx.fill();

      if (item.id === hovId) {
        ctx.strokeStyle = hoverBorder;
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // Soft halo outline around glyphs for crisp contrast over edges
      ctx.lineJoin = "round";
      ctx.lineWidth = 3;
      ctx.strokeStyle = haloStroke;
      ctx.strokeText(item.label, item.textX, item.textY);

      ctx.fillStyle = item.muted ? mutedTextInk : textInk;
      ctx.fillText(item.label, item.textX, item.textY);
      ctx.restore();
    }
  };

  // Lazy-load Sigma WebGL2 bundle once per mounted container, then swap graphs via setGraph().
  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;
    let disposed = false;
    let instance: LoredeskSigma | null = null;
    let resizeObserver: ResizeObserver | null = null;

    void Promise.all([import("sigma"), import("sigma/rendering")])
      .then(([sigmaMod, renderingMod]) => {
        if (disposed || !hostRef.current) return;
        const SigmaCtor = sigmaMod.default;
        const { DEFAULT_STYLES } = sigmaMod;
        const { sdfCircle } = renderingMod;
        const initialGraph = latestGraphRef.current;

        instance = new SigmaCtor<
          SigmaNodeAttributes,
          SigmaEdgeAttributes,
          Record<string, unknown>,
          CustomNodeState,
          Record<string, never>,
          CustomGraphState
        >(initialGraph, hostRef.current, {
          customNodeState: {
            isHoverNeighbor: false,
          },
          customGraphState: {
            dimUnmatched: dimUnmatchedRef.current,
            isDark: isDarkRef.current,
            selectiveLabels: selectiveLabelsRef.current,
            monoLabels: monoLabelsRef.current,
          },
          primitives: {
            nodes: {
              shapes: [sdfCircle(), sdfOrphanRing()],
            },
          },
          styles: {
            nodes: {
              ...DEFAULT_STYLES.nodes,
              shape: { attribute: "shape", defaultValue: "circle" },
              labelColor: (_attrs, _state, graphState) =>
                graphState.isDark ? "#EDEDEA" : "#1B1A17",
              labelFont: (_attrs, _state, graphState) =>
                graphState.monoLabels
                  ? MONO_FONT_FAMILY
                  : 'Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
              labelSize: (_attrs, _state, graphState) => (graphState.monoLabels ? 11.5 : 12),
              labelPosition: (_attrs, _state, graphState) =>
                graphState.monoLabels ? "below" : "right",
              labelVisibility: (attrs, state, graphState) => {
                if (graphState.monoLabels) return "hidden";
                if (state.isHovered || state.isHighlighted || state.isHoverNeighbor) {
                  return "visible";
                }
                if (graphState.selectiveLabels) {
                  return attrs.showLabel ? "auto" : "hidden";
                }
                return "auto";
              },
              backdropVisibility: (_attrs, state, graphState) =>
                !graphState.monoLabels && state.isHovered ? "visible" : "hidden",
              backdropColor: (_attrs, _state, graphState) =>
                graphState.isDark ? "#1A1A19" : "#FFFFFF",
              backdropBorderColor: (_attrs, _state, graphState) =>
                graphState.isDark ? "#2A2A28" : "#E6E5E1",
              depth: (_attrs, state) =>
                state.isHovered || state.isHighlighted ? "topNodes" : "nodes",
              opacity: (_attrs, state, graphState) =>
                graphState.dimUnmatched &&
                graphState.hasHighlighted &&
                !state.isHighlighted &&
                !state.isHovered
                  ? graphState.isDark
                    ? 0.82
                    : 0.8
                  : 1,
            },
            edges: {
              ...DEFAULT_STYLES.edges,
              size: (attrs, state) =>
                state.isHighlighted ? Math.max(1.75, attrs.size * 1.6) : attrs.size,
              color: (attrs, state, graphState) => {
                if (state.isHighlighted) return graphState.isDark ? "#818cf8" : "#4f46e5";
                if (graphState.isDark) {
                  return attrs.crossFolder
                    ? "#282826"
                    : attrs.weight >= 0.75
                      ? "#4a4a46"
                      : "#3a3a36";
                }
                if (attrs.crossFolder) return "#e2e5eb";
                return attrs.color;
              },
              opacity: (attrs, state, graphState) =>
                graphState.dimUnmatched &&
                graphState.hasHighlighted &&
                !state.isHighlighted &&
                !state.isHovered
                  ? attrs.crossFolder
                    ? 0.55
                    : 0.72
                  : 1,
            },
          },
          settings: {
            renderLabels: monoLabelsRef.current ? false : renderLabels,
            labelRenderedSizeThreshold,
            labelGridCellSize: selectiveLabelsRef.current ? 130 : 100,
            // Node and edge sizes are computed in screen pixels; Sigma 4 defaults to "positions"
            // which scales sizes by graphToViewportRatio and balloons small-coordinate graphs.
            itemSizesReference: "screen",
            // Fit framing to node positions so long labels don't crush the graph into half the canvas.
            autoRescaleContent: "nodes",
            hideEdgesOnMove: initialGraph.order > 1500,
            hideLabelsOnMove: initialGraph.order > 1000,
            antialiasEdges: initialGraph.order <= 1500,
            antialiasNodes: initialGraph.order <= 2500,
            pickingDownSizingRatio: initialGraph.order > 1500 ? 4 : 2,
            allowInvalidContainer: true,
            stagePadding: monoLabelsRef.current ? 32 : 44,
          },
        });

        setWebglError(null);
        sigmaRef.current = instance;
        prevHighlightedRef.current = new Set();
        prevHighlightedEdgesRef.current = new Set();

        const mounted = instance;
        mounted.on("afterRender", () => {
          drawOverlayRef.current();
        });

        if (typeof ResizeObserver !== "undefined") {
          resizeObserver = new ResizeObserver(() => {
            if (!disposed) {
              mounted.resize();
              mounted.scheduleRender();
            }
          });
          resizeObserver.observe(hostRef.current);
        }

        instance.on("clickNode", ({ node }) => {
          clickNodeRef.current?.(node);
        });
        instance.on("enterNode", ({ node }) => {
          hoveredNodeRef.current = node;
          const g = mounted.getGraph();
          for (const prev of hoveredNeighborsRef.current) {
            if (g.hasNode(prev)) mounted.setNodeState(prev, { isHoverNeighbor: false });
          }
          const next = new Set<string>();
          if (g.hasNode(node)) {
            for (const neighbor of g.neighbors(node)) {
              next.add(neighbor);
              mounted.setNodeState(neighbor, { isHoverNeighbor: true });
            }
          }
          hoveredNeighborsRef.current = next;
          mounted.scheduleRender();
        });
        instance.on("leaveNode", () => {
          hoveredNodeRef.current = null;
          const g = mounted.getGraph();
          for (const prev of hoveredNeighborsRef.current) {
            if (g.hasNode(prev)) mounted.setNodeState(prev, { isHoverNeighbor: false });
          }
          hoveredNeighborsRef.current = new Set();
          mounted.scheduleRender();
        });
        instance.on("doubleClickNode", ({ node, preventSigmaDefault }) => {
          if (dblClickNodeRef.current) {
            preventSigmaDefault();
            dblClickNodeRef.current(node);
          }
        });
        instance.on("clickStage", () => {
          clickStageRef.current?.();
        });

        controllerReadyRef.current?.({
          zoomIn: () => {
            void mounted.getCamera().zoomIn({ duration: 200 });
          },
          zoomOut: () => {
            void mounted.getCamera().zoomOut({ duration: 200 });
          },
          reset: () => {
            const fitted = computeFittedCameraState(
              mounted,
              mounted.getGraph(),
              monoLabelsRef.current,
            );
            void mounted.getCamera().animate(fitted, { duration: 250 });
          },
          focusNode: (nodeId: string) => {
            const display = mounted.getNodeDisplayData(nodeId);
            if (!display) return;
            void mounted
              .getCamera()
              .animate({ x: display.x, y: display.y, ratio: 0.35 }, { duration: 300 });
          },
          getSigma: () => sigmaRef.current,
        });

        setReadyTick((t) => t + 1);
      })
      .catch((err: unknown) => {
        if (!disposed) {
          setWebglError(err instanceof Error ? err.message : "WebGL2 context unavailable");
        }
      });

    return () => {
      disposed = true;
      resizeObserver?.disconnect();
      controllerReadyRef.current?.(null);
      sigmaRef.current = null;
      prevHighlightedRef.current = new Set();
      prevHighlightedEdgesRef.current = new Set();
      hoveredNodeRef.current = null;
      hoveredNeighborsRef.current = new Set();
      instance?.kill();
    };
    // Mount once; subsequent graph/style updates run in the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Swap graph cleanly without recreating the WebGL2 context
  useEffect(() => {
    const instance = sigmaRef.current;
    if (!instance) return;
    const prevCamera = preserveCamera ? instance.getCamera().getState() : null;
    if (instance.getGraph() !== graph) {
      instance.setGraph(graph);
      // setGraph resets internal node/edge states, so clear incremental diff caches
      prevHighlightedRef.current = new Set();
      prevHighlightedEdgesRef.current = new Set();
      hoveredNodeRef.current = null;
      hoveredNeighborsRef.current = new Set();
    }
    instance.setSettings({
      renderLabels: monoLabels ? false : renderLabels,
      labelRenderedSizeThreshold,
      labelGridCellSize: selectiveLabels ? 130 : 100,
      itemSizesReference: "screen",
      autoRescaleContent: "nodes",
      hideEdgesOnMove: graph.order > 1500,
      hideLabelsOnMove: graph.order > 1000,
      antialiasEdges: graph.order <= 1500,
      antialiasNodes: graph.order <= 2500,
      pickingDownSizingRatio: graph.order > 1500 ? 4 : 2,
      stagePadding: monoLabels ? 32 : 44,
    });
    instance.refresh();
    if (prevCamera) {
      instance.getCamera().setState(prevCamera);
    } else {
      const fitted = computeFittedCameraState(instance, graph, monoLabels);
      instance.getCamera().setState(fitted);
    }
    instance.scheduleRender();
  }, [
    graph,
    preserveCamera,
    renderLabels,
    labelRenderedSizeThreshold,
    selectiveLabels,
    monoLabels,
    readyTick,
  ]);

  // Apply selection, neighbor & search highlighting via Sigma 4 node/edge state (incremental)
  useEffect(() => {
    const instance = sigmaRef.current;
    if (!instance) return;
    const g = instance.getGraph();
    const query = highlightQuery.trim().toLowerCase();

    instance.setGraphState({ dimUnmatched, isDark, selectiveLabels, monoLabels });

    const nextHighlighted = new Set<string>();
    const nextHighlightedEdges = new Set<string>();
    if (selectedNodeId && g.hasNode(selectedNodeId)) {
      nextHighlighted.add(selectedNodeId);
      for (const neighbor of g.neighbors(selectedNodeId)) {
        nextHighlighted.add(neighbor);
      }
      for (const edge of g.edges(selectedNodeId)) {
        nextHighlightedEdges.add(edge);
      }
    }
    if (query !== "") {
      g.forEachNode((node, attrs) => {
        if (
          node.toLowerCase().includes(query) ||
          attrs.label.toLowerCase().includes(query) ||
          (attrs.title ?? "").toLowerCase().includes(query)
        ) {
          nextHighlighted.add(node);
        }
      });
    }

    const prevNodes = prevHighlightedRef.current;
    let changed = false;
    for (const node of prevNodes) {
      if (!nextHighlighted.has(node) && g.hasNode(node)) {
        instance.setNodeState(node, { isHighlighted: false });
        changed = true;
      }
    }
    for (const node of nextHighlighted) {
      if (!prevNodes.has(node) && g.hasNode(node)) {
        instance.setNodeState(node, { isHighlighted: true });
        changed = true;
      }
    }
    prevHighlightedRef.current = nextHighlighted;

    const prevEdges = prevHighlightedEdgesRef.current;
    for (const edge of prevEdges) {
      if (!nextHighlightedEdges.has(edge) && g.hasEdge(edge)) {
        instance.setEdgeState(edge, { isHighlighted: false });
        changed = true;
      }
    }
    for (const edge of nextHighlightedEdges) {
      if (!prevEdges.has(edge) && g.hasEdge(edge)) {
        instance.setEdgeState(edge, { isHighlighted: true });
        changed = true;
      }
    }
    prevHighlightedEdgesRef.current = nextHighlightedEdges;

    if (changed) {
      instance.refresh();
    } else if (monoLabels) {
      drawOverlayRef.current();
    }
  }, [
    graph,
    selectedNodeId,
    highlightQuery,
    dimUnmatched,
    isDark,
    selectiveLabels,
    monoLabels,
    readyTick,
  ]);

  // Refresh when theme or label mode changes even if selection didn't change
  useEffect(() => {
    const instance = sigmaRef.current;
    if (!instance) return;
    instance.setGraphState({ isDark, selectiveLabels, monoLabels });
    instance.refresh();
    if (monoLabels) drawOverlayRef.current();
  }, [isDark, selectiveLabels, monoLabels, readyTick]);

  if (webglError) {
    return (
      <div class="banner banner-warn" style={{ margin: "12px" }}>
        WebGL graph renderer unavailable ({webglError}). Showing {graph.order}{" "}
        {graph.order === 1 ? "node" : "nodes"} and {graph.size}{" "}
        {graph.size === 1 ? "edge" : "edges"}.
      </div>
    );
  }

  return (
    <div
      data-graph-nodes={graph.order}
      data-graph-edges={graph.size}
      data-sigma-ready={readyTick > 0 ? "true" : "false"}
      style={{ width: "100%", height: "100%", position: "relative" }}
    >
      <div ref={hostRef} style={{ width: "100%", height: "100%", position: "relative" }} />
      <canvas
        ref={overlayRef}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          pointerEvents: "none",
          zIndex: 4,
        }}
      />
    </div>
  );
}
