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

export interface SigmaCameraController {
  zoomIn(): void;
  zoomOut(): void;
  reset(): void;
  focusNode(nodeId: string): void;
  getSigma(): Sigma<SigmaNodeAttributes, SigmaEdgeAttributes> | null;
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
  onClickNode,
  onDoubleClickNode,
  onClickStage,
  onControllerReady,
}: SigmaGraphProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const sigmaRef = useRef<Sigma<SigmaNodeAttributes, SigmaEdgeAttributes> | null>(null);
  const latestGraphRef = useRef(graph);
  latestGraphRef.current = graph;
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

  // Lazy-load Sigma WebGL2 bundle once per mounted container, then swap graphs via setGraph().
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let disposed = false;
    let instance: Sigma<SigmaNodeAttributes, SigmaEdgeAttributes> | null = null;

    void Promise.all([import("sigma"), import("sigma/rendering")])
      .then(([sigmaMod, renderingMod]) => {
        if (disposed || !containerRef.current) return;
        const SigmaCtor = sigmaMod.default;
        const { DEFAULT_STYLES } = sigmaMod;
        const { sdfCircle } = renderingMod;
        const initialGraph = latestGraphRef.current;

        instance = new SigmaCtor<SigmaNodeAttributes, SigmaEdgeAttributes>(
          initialGraph,
          containerRef.current,
          {
            primitives: {
              nodes: {
                shapes: [sdfCircle(), sdfOrphanRing()],
              },
            },
            styles: {
              nodes: {
                ...DEFAULT_STYLES.nodes,
                shape: { attribute: "shape", defaultValue: "circle" },
              },
              edges: DEFAULT_STYLES.edges,
            },
            settings: {
              renderLabels,
              labelRenderedSizeThreshold,
              hideEdgesOnMove: initialGraph.order > 1500,
              hideLabelsOnMove: initialGraph.order > 1000,
              antialiasEdges: initialGraph.order <= 1500,
              antialiasNodes: initialGraph.order <= 2500,
              pickingDownSizingRatio: initialGraph.order > 1500 ? 4 : 2,
              allowInvalidContainer: true,
              stagePadding: 28,
            },
          },
        );

        setWebglError(null);
        sigmaRef.current = instance;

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

        const mounted = instance;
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
      controllerReadyRef.current?.(null);
      sigmaRef.current = null;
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
    }
    instance.setSettings({
      renderLabels,
      labelRenderedSizeThreshold,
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

  const prevHighlightedRef = useRef<Set<string>>(new Set());

  // Apply selection & search highlighting via Sigma 4 node state (only touch changed nodes)
  useEffect(() => {
    const instance = sigmaRef.current;
    if (!instance) return;
    const g = instance.getGraph();
    const query = highlightQuery.trim().toLowerCase();

    const nextHighlighted = new Set<string>();
    if (selectedNodeId && g.hasNode(selectedNodeId)) {
      nextHighlighted.add(selectedNodeId);
    }
    if (query !== "") {
      g.forEachNode((node, attrs) => {
        if (node.toLowerCase().includes(query) || attrs.label.toLowerCase().includes(query)) {
          nextHighlighted.add(node);
        }
      });
    }

    const prev = prevHighlightedRef.current;
    let changed = false;
    for (const node of prev) {
      if (!nextHighlighted.has(node) && g.hasNode(node)) {
        instance.setNodeState(node, { isHighlighted: false });
        changed = true;
      }
    }
    for (const node of nextHighlighted) {
      if (!prev.has(node) && g.hasNode(node)) {
        instance.setNodeState(node, { isHighlighted: true });
        changed = true;
      }
    }
    prevHighlightedRef.current = nextHighlighted;
    if (changed) instance.refresh();
  }, [graph, selectedNodeId, highlightQuery, readyTick]);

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
