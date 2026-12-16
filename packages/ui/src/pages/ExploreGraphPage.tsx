import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Link } from "../components/Link.js";
import { type SigmaCameraController, SigmaGraph } from "../components/SigmaGraph.js";
import type { ApiClient } from "../lib/api.js";
import { folderLabel, formatTimestamp } from "../lib/format.js";
import { buildExploreGraph, buildFolderColorMap, folderColor } from "../lib/graph-layout.js";
import { conceptHref, navigateTo } from "../lib/router.js";
import type { ChangeSummary, GraphNode, GraphOutput } from "../lib/types.js";

export interface ExploreGraphPageProps {
  api: ApiClient;
  initialLimit?: number;
  initialAsOf?: string;
}

const DEFAULT_LIMIT = 2000;

export function ExploreGraphPage({ api, initialLimit, initialAsOf }: ExploreGraphPageProps) {
  const [limit, setLimit] = useState<number>(initialLimit ?? DEFAULT_LIMIT);
  const [selectedFolders, setSelectedFolders] = useState<string[]>([]);
  const [selectedTypes, setSelectedTypes] = useState<string[]>([]);
  const [hideOrphans, setHideOrphans] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [searchText, setSearchText] = useState("");

  // Timeline & as_of replay state
  const [timeline, setTimeline] = useState<ChangeSummary[]>([]);
  const [asOfIndex, setAsOfIndex] = useState<number | null>(null); // null = live latest
  const [playing, setPlaying] = useState(false);
  const [playSpeedMs, setPlaySpeedMs] = useState<number>(1000);

  // Graph data
  const [data, setData] = useState<GraphOutput | null>(null);
  const [stableFolders, setStableFolders] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const controllerRef = useRef<SigmaCameraController | null>(null);
  const requestIdRef = useRef(0);

  // Load full change history via cursor pagination for the as_of time slider (oldest first)
  useEffect(() => {
    let alive = true;
    const loadAllChanges = async () => {
      try {
        const collected: ChangeSummary[] = [];
        let before: string | undefined;
        // Safety cap prevents infinite loops on malformed cursors (500 * 200 = 100k changes)
        for (let page = 0; page < 500; page++) {
          const res = await api.listChanges({
            limit: 200,
            ...(before !== undefined ? { before } : {}),
          });
          if (!alive) return;
          collected.push(...res.changes);
          if (!res.next_cursor || res.next_cursor === before || res.changes.length === 0) {
            break;
          }
          before = res.next_cursor;
        }
        if (!alive) return;
        const chronological = [...collected].reverse();
        setTimeline(chronological);
        if (initialAsOf) {
          const idx = chronological.findIndex((c) => c.id === initialAsOf);
          if (idx >= 0) setAsOfIndex(idx);
        }
      } catch {
        if (alive) setTimeline([]);
      }
    };
    void loadAllChanges();
    return () => {
      alive = false;
    };
  }, [api, initialAsOf]);

  const activeChange: ChangeSummary | undefined =
    asOfIndex !== null ? timeline[asOfIndex] : undefined;
  const activeAsOf: string | undefined =
    activeChange?.id ?? (asOfIndex === null ? initialAsOf : undefined);

  const loadGraph = useCallback(async () => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await api.graph({
        ...(activeAsOf ? { as_of: activeAsOf } : {}),
        ...(selectedFolders.length > 0 ? { folders: selectedFolders } : {}),
        ...(selectedTypes.length > 0 ? { types: selectedTypes } : {}),
        ...(includeArchived ? { include_archived: true } : {}),
        limit,
      });
      if (reqId !== requestIdRef.current) return;
      setData(res);
      setStableFolders((prev) => {
        const merged = new Set([...prev, ...res.folders]);
        return [...merged].sort();
      });
    } catch (err: unknown) {
      if (reqId !== requestIdRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (reqId === requestIdRef.current) setLoading(false);
    }
  }, [api, activeAsOf, selectedFolders, selectedTypes, includeArchived, limit]);

  useEffect(() => {
    void loadGraph();
  }, [loadGraph]);

  // Playback timer for the as_of time slider
  useEffect(() => {
    if (!playing || timeline.length === 0) return;
    if (asOfIndex !== null && asOfIndex >= timeline.length - 1) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => {
      setAsOfIndex((prev) => {
        if (prev === null) return 0;
        const next = prev + 1;
        if (next >= timeline.length) {
          setPlaying(false);
          return timeline.length - 1;
        }
        return next;
      });
    }, playSpeedMs);
    return () => clearTimeout(timer);
  }, [playing, timeline.length, asOfIndex, playSpeedMs]);

  const handleTogglePlay = useCallback(() => {
    if (timeline.length === 0) return;
    if (playing) {
      setPlaying(false);
      return;
    }
    if (asOfIndex === null || asOfIndex >= timeline.length - 1) {
      setAsOfIndex(0);
    }
    setPlaying(true);
  }, [playing, asOfIndex, timeline.length]);

  // Keyboard shortcuts on Explore: Space play/pause, +/- zoom, 0 reset
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")
      ) {
        return;
      }
      if (e.key === " ") {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        controllerRef.current?.zoomIn();
      } else if (e.key === "-") {
        e.preventDefault();
        controllerRef.current?.zoomOut();
      } else if (e.key === "0") {
        e.preventDefault();
        controllerRef.current?.reset();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleTogglePlay]);

  const graph = useMemo(() => {
    if (!data) return null;
    return buildExploreGraph(data, { hideOrphans, stableFolders });
  }, [data, hideOrphans, stableFolders]);

  const folderColorMap = useMemo(() => {
    const all = stableFolders.length > 0 ? stableFolders : (data?.folders ?? []);
    return buildFolderColorMap([...all, ...(data?.folders ?? [])]);
  }, [stableFolders, data]);

  const selectedNode: GraphNode | undefined = useMemo(() => {
    if (!data || !selectedNodeId) return undefined;
    return data.nodes.find((n) => n.id === selectedNodeId);
  }, [data, selectedNodeId]);

  const orphanCount = useMemo(() => (data ? data.nodes.filter((n) => n.orphan).length : 0), [data]);

  const toggleFolder = (folder: string) => {
    setSelectedFolders((prev) =>
      prev.includes(folder) ? prev.filter((f) => f !== folder) : [...prev, folder],
    );
  };

  const toggleType = (type: string) => {
    setSelectedTypes((prev) =>
      prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type],
    );
  };

  const handleFindSubmit = (e: Event) => {
    e.preventDefault();
    const q = searchText.trim().toLowerCase();
    if (!q || !data) return;
    const hit = data.nodes.find(
      (n) => n.id.toLowerCase().includes(q) || (n.title ?? "").toLowerCase().includes(q),
    );
    if (hit) {
      setSelectedNodeId(hit.id);
      controllerRef.current?.focusNode(hit.id);
    }
  };

  const sliderValue = asOfIndex === null ? Math.max(0, timeline.length - 1) : asOfIndex;

  return (
    <div class="explore-shell">
      {/* Left sidebar: stats, legend, filters */}
      <aside class="explore-sidebar">
        <div class="space-between">
          <strong style={{ fontSize: "15px" }}>Explore Graph</strong>
          {loading && (
            <span class="muted" style={{ fontSize: "11px" }}>
              Loading...
            </span>
          )}
        </div>

        {error && <div class="banner banner-error">{error}</div>}

        <div class="card" style={{ padding: "10px" }}>
          <div class="space-between" style={{ fontSize: "12px" }}>
            <span class="muted">Nodes</span>
            <strong class="mono" data-testid="explore-node-count">
              {graph ? graph.order.toLocaleString() : "0"}
              {data?.truncated ? ` / ${data.total_nodes.toLocaleString()}` : ""}
            </strong>
          </div>
          <div class="space-between" style={{ fontSize: "12px", marginTop: "4px" }}>
            <span class="muted">Links</span>
            <strong class="mono" data-testid="explore-edge-count">
              {graph ? graph.size.toLocaleString() : "0"}
            </strong>
          </div>
          <div class="space-between" style={{ fontSize: "12px", marginTop: "4px" }}>
            <span class="muted">Orphans</span>
            <span class="mono">{orphanCount.toLocaleString()}</span>
          </div>
        </div>

        {data?.truncated && (
          <div class="banner banner-warn stack" style={{ gap: "6px" }}>
            <div>
              Showing <strong>{data.nodes.length.toLocaleString()}</strong> of{" "}
              <strong>{data.total_nodes.toLocaleString()}</strong> nodes (truncated at cap).
            </div>
            {limit < Math.min(10_000, data.total_nodes) && (
              <button
                type="button"
                class="btn btn-sm"
                onClick={() => setLimit(Math.min(10_000, Math.max(5000, data.total_nodes)))}
              >
                Load up to {Math.min(10_000, Math.max(5000, data.total_nodes)).toLocaleString()}{" "}
                nodes
              </button>
            )}
          </div>
        )}

        {/* Search node in graph */}
        <form class="stack" style={{ gap: "6px" }} onSubmit={handleFindSubmit}>
          <label for="explore-node-search" class="field-label">
            Locate node
          </label>
          <div class="row" style={{ gap: "4px", flexWrap: "nowrap" }}>
            <input
              id="explore-node-search"
              type="search"
              class="input"
              placeholder="Filter or jump to id..."
              value={searchText}
              onInput={(e) => setSearchText(e.currentTarget.value)}
            />
            <button type="submit" class="btn btn-sm">
              Go
            </button>
          </div>
        </form>

        {/* Legend */}
        <div class="stack" style={{ gap: "4px", fontSize: "12px" }}>
          <span class="field-label">Visual encoding</span>
          <div class="row muted">
            <span class="swatch" style={{ background: "#4f46e5" }} />
            <span>Color = folder · Size = salience</span>
          </div>
          <div class="row muted">
            <span class="swatch swatch-orphan" />
            <span>Dashed ring = orphan (0 links)</span>
          </div>
          <div class="muted">Line width = link weight</div>
        </div>

        {/* Display toggles */}
        <div class="stack" style={{ gap: "6px", fontSize: "12px" }}>
          <label class="row" style={{ cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={hideOrphans}
              onChange={(e) => setHideOrphans(e.currentTarget.checked)}
            />
            Hide orphans
          </label>
          <label class="row" style={{ cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => setIncludeArchived(e.currentTarget.checked)}
            />
            Include archived
          </label>
        </div>

        {/* Folder filters */}
        <div class="stack" style={{ gap: "6px" }}>
          <div class="space-between">
            <span class="field-label">Folders</span>
            {selectedFolders.length > 0 && (
              <button type="button" class="btn btn-sm" onClick={() => setSelectedFolders([])}>
                Clear
              </button>
            )}
          </div>
          <div class="row" style={{ gap: "5px" }}>
            {(data?.folders ?? []).map((folder) => {
              const active = selectedFolders.includes(folder);
              return (
                <button
                  key={folder}
                  type="button"
                  class={`filter-pill${active ? " active" : ""}`}
                  onClick={() => toggleFolder(folder)}
                >
                  <span
                    class="swatch"
                    style={{ background: folderColorMap.get(folder) ?? folderColor(folder) }}
                  />
                  <span class="mono">{folderLabel(folder)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Type filters */}
        <div class="stack" style={{ gap: "6px" }}>
          <div class="space-between">
            <span class="field-label">Types</span>
            {selectedTypes.length > 0 && (
              <button type="button" class="btn btn-sm" onClick={() => setSelectedTypes([])}>
                Clear
              </button>
            )}
          </div>
          <div class="row" style={{ gap: "5px" }}>
            {(data?.types ?? []).map((type) => {
              const active = selectedTypes.includes(type);
              return (
                <button
                  key={type}
                  type="button"
                  class={`filter-pill${active ? " active" : ""}`}
                  onClick={() => toggleType(type)}
                >
                  {type}
                </button>
              );
            })}
          </div>
        </div>
      </aside>

      {/* Main WebGL canvas + inspector + as_of time slider */}
      <div class="explore-stage">
        <div class="explore-canvas-wrap">
          {graph ? (
            <SigmaGraph
              graph={graph}
              preserveCamera={asOfIndex !== null}
              renderLabels={graph.order <= 600}
              labelRenderedSizeThreshold={graph.order > 250 ? 10 : 6}
              selectedNodeId={selectedNodeId}
              highlightQuery={searchText}
              onClickNode={(nodeId) => setSelectedNodeId(nodeId)}
              onDoubleClickNode={(nodeId) => navigateTo(conceptHref(nodeId))}
              onClickStage={() => setSelectedNodeId(null)}
              onControllerReady={(ctrl) => {
                controllerRef.current = ctrl;
              }}
            />
          ) : (
            <div class="muted" style={{ padding: "20px" }}>
              Loading desk graph...
            </div>
          )}

          {/* Camera toolbar */}
          <div class="explore-toolbar">
            <button
              type="button"
              class="btn btn-sm"
              title="Zoom in (+)"
              onClick={() => controllerRef.current?.zoomIn()}
            >
              +
            </button>
            <button
              type="button"
              class="btn btn-sm"
              title="Zoom out (-)"
              onClick={() => controllerRef.current?.zoomOut()}
            >
              −
            </button>
            <button
              type="button"
              class="btn btn-sm"
              title="Reset view (0)"
              onClick={() => controllerRef.current?.reset()}
            >
              Reset
            </button>
          </div>

          {/* Node inspector */}
          {selectedNode && (
            <div class="explore-inspector stack" style={{ gap: "8px" }}>
              <div class="space-between">
                <strong style={{ fontSize: "14px" }}>
                  {selectedNode.title ?? selectedNode.id}
                </strong>
                <button type="button" class="btn btn-sm" onClick={() => setSelectedNodeId(null)}>
                  ×
                </button>
              </div>
              <div class="mono muted" style={{ fontSize: "12px" }}>
                {selectedNode.id}
              </div>
              <div class="row" style={{ gap: "5px" }}>
                <span class="badge badge-neutral">{selectedNode.type}</span>
                <span class={`badge badge-${selectedNode.status}`}>{selectedNode.status}</span>
                {selectedNode.orphan && <span class="badge badge-warn">orphan</span>}
              </div>
              <dl class="frontmatter-dl">
                <dt>folder</dt>
                <dd class="mono">{folderLabel(selectedNode.folder)}</dd>
                <dt>salience</dt>
                <dd class="mono">{selectedNode.salience.toFixed(2)}</dd>
                <dt>reads</dt>
                <dd class="mono">{selectedNode.reads}</dd>
                <dt>links</dt>
                <dd class="mono">{selectedNode.degree}</dd>
              </dl>
              <Link href={conceptHref(selectedNode.id)} class="btn btn-primary btn-sm">
                Open concept →
              </Link>
            </div>
          )}
        </div>

        {/* Time-travel as_of replay bar */}
        <div class="timeline-bar" data-testid="explore-timeline">
          <button
            type="button"
            class={`btn btn-sm${playing ? " btn-primary" : ""}`}
            disabled={timeline.length === 0}
            onClick={handleTogglePlay}
          >
            {playing ? "Pause" : "Play"}
          </button>

          <select
            aria-label="Replay speed"
            class="select"
            style={{ width: "auto", flexShrink: 0 }}
            value={String(playSpeedMs)}
            onChange={(e) => setPlaySpeedMs(Number(e.currentTarget.value))}
          >
            <option value="1000">1×</option>
            <option value="500">2×</option>
            <option value="220">4×</option>
          </select>

          <input
            type="range"
            aria-label="History timeline (as_of)"
            min={0}
            max={Math.max(0, timeline.length - 1)}
            value={sliderValue}
            disabled={timeline.length <= 1}
            onInput={(e) => {
              setPlaying(false);
              setAsOfIndex(Number(e.currentTarget.value));
            }}
          />

          <div style={{ minWidth: "240px", fontSize: "12px" }}>
            {activeChange ? (
              <div>
                <span class="badge badge-info mono">{activeChange.id}</span>{" "}
                <span class="muted">{formatTimestamp(activeChange.at)}</span>
                <div
                  class="muted"
                  style={{
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    maxWidth: "260px",
                  }}
                >
                  {activeChange.actor ? `${activeChange.actor}: ` : ""}
                  {activeChange.message ?? activeChange.kind}
                </div>
              </div>
            ) : (
              <div>
                <span class="badge badge-published">Live (latest)</span>{" "}
                <span class="muted">
                  {timeline.length > 0 ? `${timeline.length} change(s)` : "No history"}
                </span>
              </div>
            )}
          </div>

          {asOfIndex !== null && (
            <button
              type="button"
              class="btn btn-sm"
              onClick={() => {
                setPlaying(false);
                setAsOfIndex(null);
              }}
            >
              Latest
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
