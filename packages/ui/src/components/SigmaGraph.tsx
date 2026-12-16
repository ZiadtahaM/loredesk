import type Graph from "graphology";
import { useEffect, useRef, useState } from "preact/hooks";
import type Sigma from "sigma";
import type { SDFShape } from "sigma/rendering";
import type { SigmaEdgeAttributes, SigmaNodeAttributes } from "../lib/graph-layout.js";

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

interface CustomGraphState {
  dimUnmatched: boolean;
}

type LoredeskSigma = Sigma<
  SigmaNodeAttributes,
  SigmaEdgeAttributes,
  Record<string, unknown>,
  Record<string, never>,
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
  selectedNodeId?: string | null;
  highlightQuery?: string;
  /** Dim nodes/edges outside the highlighted selection/search set (default true). */
  dimUnmatched?: boolean;
  onClickNode?: (nodeId: string) => void;
  onDoubleClickNode?: (nodeId: string) => void;
  onClickStage?: () => void;
  onControllerReady?: (controller: SigmaCameraController | null) => void;
}

export function SigmaGraph({
  graph,
  preserveCamera = false,
  renderLabels = true,
  labelRenderedSizeThreshold = 8,
  selectedNodeId = null,
  highlightQuery = "",
  dimUnmatched = true,
  onClickNode,
  onDoubleClickNode,
  onClickStage,
  onControllerReady,
}: SigmaGraphProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const sigmaRef = useRef<LoredeskSigma | null>(null);
  const latestGraphRef = useRef(graph);
  latestGraphRef.current = graph;
  const prevHighlightedRef = useRef<Set<string>>(new Set());
  const prevHighlightedEdgesRef = useRef<Set<string>>(new Set());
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

  // Lazy-load Sigma WebGL2 bundle once per mounted container, then swap graphs via setGraph().
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let disposed = false;
    let instance: LoredeskSigma | null = null;
    let resizeObserver: ResizeObserver | null = null;

    void Promise.all([import("sigma"), import("sigma/rendering")])
      .then(([sigmaMod, renderingMod]) => {
        if (disposed || !containerRef.current) return;
        const SigmaCtor = sigmaMod.default;
        const { DEFAULT_STYLES } = sigmaMod;
        const { sdfCircle } = renderingMod;
        const initialGraph = latestGraphRef.current;

        instance = new SigmaCtor<
          SigmaNodeAttributes,
          SigmaEdgeAttributes,
          Record<string, unknown>,
          Record<string, never>,
          Record<string, never>,
          CustomGraphState
        >(initialGraph, containerRef.current, {
          customGraphState: {
            dimUnmatched: dimUnmatchedRef.current,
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
              depth: (_attrs, state) =>
                state.isHovered || state.isHighlighted ? "topNodes" : "nodes",
              opacity: (_attrs, state, graphState) =>
                graphState.dimUnmatched &&
                graphState.hasHighlighted &&
                !state.isHighlighted &&
                !state.isHovered
                  ? 0.2
                  : 1,
            },
            edges: {
              ...DEFAULT_STYLES.edges,
              color: (attrs, state) => (state.isHighlighted ? "#64748b" : attrs.color),
              opacity: (_attrs, state, graphState) =>
                graphState.dimUnmatched &&
                graphState.hasHighlighted &&
                !state.isHighlighted &&
                !state.isHovered
                  ? 0.15
                  : 1,
            },
          },
          settings: {
            renderLabels,
            labelRenderedSizeThreshold,
            // Node and edge sizes are computed in screen pixels; Sigma 4 defaults to "positions"
            // which scales sizes by graphToViewportRatio and balloons small-coordinate graphs.
            itemSizesReference: "screen",
            autoRescaleContent: renderLabels && initialGraph.order <= 60 ? "labels" : "nodes",
            hideEdgesOnMove: initialGraph.order > 1500,
            hideLabelsOnMove: initialGraph.order > 1000,
            antialiasEdges: initialGraph.order <= 1500,
            antialiasNodes: initialGraph.order <= 2500,
            pickingDownSizingRatio: initialGraph.order > 1500 ? 4 : 2,
            allowInvalidContainer: true,
            stagePadding: 28,
          },
        });

        setWebglError(null);
        sigmaRef.current = instance;
        prevHighlightedRef.current = new Set();
        prevHighlightedEdgesRef.current = new Set();

        const mounted = instance;
        if (typeof ResizeObserver !== "undefined") {
          resizeObserver = new ResizeObserver(() => {
            if (!disposed) {
              mounted.resize();
              mounted.scheduleRender();
            }
          });
          resizeObserver.observe(containerRef.current);
        }

        instance.on("clickNode", ({ node }) => {
          clickNodeRef.current?.(node);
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
            void mounted.getCamera().reset({ duration: 250 });
          },
          focusNode: (nodeId: string) => {
            const display = mounted.getNodeDisplayData(nodeId);
            if (!display) return;
            void mounted
              .getCamera()
              .animate({ x: display.x, y: display.y, ratio: 0.25 }, { duration: 300 });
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
    }
    instance.setSettings({
      renderLabels,
      labelRenderedSizeThreshold,
      itemSizesReference: "screen",
      autoRescaleContent: renderLabels && graph.order <= 60 ? "labels" : "nodes",
      hideEdgesOnMove: graph.order > 1500,
      hideLabelsOnMove: graph.order > 1000,
      antialiasEdges: graph.order <= 1500,
      antialiasNodes: graph.order <= 2500,
      pickingDownSizingRatio: graph.order > 1500 ? 4 : 2,
    });
    if (prevCamera) {
      instance.getCamera().setState(prevCamera);
    } else {
      instance.getCamera().setState({ x: 0.5, y: 0.5, ratio: 1, angle: 0 });
    }
    instance.refresh();
  }, [graph, preserveCamera, renderLabels, labelRenderedSizeThreshold, readyTick]);

  // Apply selection, neighbor & search highlighting via Sigma 4 node/edge state (incremental)
  useEffect(() => {
    const instance = sigmaRef.current;
    if (!instance) return;
    const g = instance.getGraph();
    const query = highlightQuery.trim().toLowerCase();

    instance.setGraphState({ dimUnmatched });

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
        if (node.toLowerCase().includes(query) || attrs.label.toLowerCase().includes(query)) {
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

    if (changed) instance.refresh();
  }, [graph, selectedNodeId, highlightQuery, dimUnmatched, readyTick]);

  if (webglError) {
    return (
      <div class="banner banner-warn" style={{ margin: "12px" }}>
        WebGL graph renderer unavailable ({webglError}). Showing {graph.order} node(s) and{" "}
        {graph.size} edge(s).
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      data-graph-nodes={graph.order}
      data-graph-edges={graph.size}
      data-sigma-ready={readyTick > 0 ? "true" : "false"}
      style={{ width: "100%", height: "100%", position: "relative" }}
    />
  );
}
