import type { TargetedEvent } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Link } from "../components/Link.js";
import type { ApiClient } from "../lib/api.js";
import { ApiError } from "../lib/api.js";
import { formatTimestamp, priorityLabel, stripMarkdownSnippet } from "../lib/format.js";
import { conceptHref, navigateTo, tasksHref } from "../lib/router.js";
import type { ConceptListItem, OrientOutput, SearchHit } from "../lib/types.js";

export interface HomePageProps {
  api: ApiClient;
  initialQuery: string;
  initialFolder: string;
  onOrientLoaded?: (orient: OrientOutput) => void;
}

export function HomePage({ api, initialQuery, initialFolder, onOrientLoaded }: HomePageProps) {
  const [orient, setOrient] = useState<OrientOutput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [query, setQuery] = useState(initialQuery);
  const [includeDrafts, setIncludeDrafts] = useState(true);
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [searching, setSearching] = useState(false);

  const [selectedFolder, setSelectedFolder] = useState(initialFolder);
  const [folderConcepts, setFolderConcepts] = useState<ConceptListItem[] | null>(null);
  const [loadingFolder, setLoadingFolder] = useState(false);

  const [showNewConcept, setShowNewConcept] = useState(false);
  const [newId, setNewId] = useState("");
  const [newType, setNewType] = useState("Concept");
  const [newTitle, setNewTitle] = useState("");
  const [newBody, setNewBody] = useState("");
  const [newStatus, setNewStatus] = useState<"published" | "draft">("published");
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    setQuery(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    setSelectedFolder(initialFolder);
  }, [initialFolder]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .orient()
      .then((data) => {
        if (!active) return;
        setOrient(data);
        onOrientLoaded?.(data);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api, onOrientLoaded]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed === "") {
      setHits(null);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      setSearching(true);
      api
        .search({
          query: trimmed,
          include_drafts: includeDrafts,
          ...(selectedFolder ? { under: selectedFolder } : {}),
          limit: 25,
        })
        .then((res) => {
          if (active) setHits(res.hits);
        })
        .catch(() => {
          if (active) setHits([]);
        })
        .finally(() => {
          if (active) setSearching(false);
        });
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api, query, includeDrafts, selectedFolder]);

  useEffect(() => {
    if (!selectedFolder) {
      setFolderConcepts(null);
      return;
    }
    let active = true;
    setLoadingFolder(true);
    api
      .listConcepts({ under: selectedFolder, limit: 100 })
      .then((res) => {
        if (active) setFolderConcepts(res.concepts);
      })
      .catch(() => {
        if (active) setFolderConcepts([]);
      })
      .finally(() => {
        if (active) setLoadingFolder(false);
      });
    return () => {
      active = false;
    };
  }, [api, selectedFolder]);

  const handleCreateConcept = async (e: TargetedEvent<HTMLFormElement>) => {
    e.preventDefault();
    setCreateError(null);
    const id = newId.trim();
    if (!id) {
      setCreateError("Concept ID is required (e.g. company/pricing)");
      return;
    }
    setCreating(true);
    try {
      await api.writeConcept({
        id,
        type: newType.trim() || "Concept",
        ...(newTitle.trim() ? { title: newTitle.trim() } : {}),
        body: newBody,
        status: newStatus,
        log: `create ${id} from UI`,
      });
      navigateTo(conceptHref(id));
    } catch (err: unknown) {
      setCreateError(err instanceof ApiError ? `[${err.code}] ${err.message}` : String(err));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div class="stack">
      <div class="page-header">
        <div>
          <h1 class="page-title">Desk Home</h1>
          <div class="muted">
            Signed in as <span class="mono">{orient?.actor ?? api.actor}</span>
          </div>
        </div>
        <div class="row">
          <button
            type="button"
            class="btn btn-primary"
            onClick={() => setShowNewConcept((v) => !v)}
          >
            {showNewConcept ? "Cancel" : "+ New concept"}
          </button>
          <Link href="/graph" class="btn">
            Explore graph
          </Link>
        </div>
      </div>

      {error && <div class="banner banner-error">{error}</div>}

      {showNewConcept && (
        <form class="card stack" onSubmit={handleCreateConcept}>
          <div class="space-between">
            <strong>New concept</strong>
          </div>
          {createError && <div class="banner banner-error">{createError}</div>}
          <div class="grid-2">
            <div class="field">
              <label for="new-concept-id">Concept ID</label>
              <input
                id="new-concept-id"
                class="input mono"
                placeholder="company/pricing"
                value={newId}
                onInput={(e) => setNewId(e.currentTarget.value)}
                required
              />
            </div>
            <div class="field">
              <label for="new-concept-type">OKF Type</label>
              <input
                id="new-concept-type"
                class="input"
                placeholder="Concept"
                value={newType}
                onInput={(e) => setNewType(e.currentTarget.value)}
                required
              />
            </div>
          </div>
          <div class="grid-2">
            <div class="field">
              <label for="new-concept-title">Title</label>
              <input
                id="new-concept-title"
                class="input"
                placeholder="Pricing policy"
                value={newTitle}
                onInput={(e) => setNewTitle(e.currentTarget.value)}
              />
            </div>
            <div class="field">
              <label for="new-concept-status">Status</label>
              <select
                id="new-concept-status"
                class="select"
                value={newStatus}
                onChange={(e) => setNewStatus(e.currentTarget.value as "published" | "draft")}
              >
                <option value="published">published</option>
                <option value="draft">draft</option>
              </select>
            </div>
          </div>
          <div class="field">
            <label for="new-concept-body">Body (Markdown)</label>
            <textarea
              id="new-concept-body"
              class="textarea"
              placeholder="Write knowledge in Markdown..."
              value={newBody}
              onInput={(e) => setNewBody(e.currentTarget.value)}
            />
          </div>
          <div class="row">
            <button type="submit" class="btn btn-primary" disabled={creating}>
              {creating ? "Saving..." : "Create concept"}
            </button>
          </div>
        </form>
      )}

      {/* Search Box */}
      <div class="card stack">
        <div class="row">
          <input
            type="search"
            class="input"
            placeholder="Search concepts, titles, tags, bodies..."
            aria-label="Search knowledge"
            value={query}
            onInput={(e) => setQuery(e.currentTarget.value)}
            style={{ flex: 1 }}
          />
          <label class="row" style={{ fontSize: "12px", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={includeDrafts}
              onChange={(e) => setIncludeDrafts(e.currentTarget.checked)}
            />
            Include drafts
          </label>
          {selectedFolder && (
            <button type="button" class="btn btn-sm" onClick={() => setSelectedFolder("")}>
              Folder: {selectedFolder}/ ×
            </button>
          )}
        </div>

        {searching && <div class="muted">Searching...</div>}
        {hits !== null && !searching && (
          <div>
            <div class="muted" style={{ fontSize: "12px", marginBottom: "6px" }}>
              {hits.length} result{hits.length === 1 ? "" : "s"} for "{query.trim()}"
            </div>
            {hits.length === 0 ? (
              <div class="muted">No matching concepts.</div>
            ) : (
              <div>
                {hits.map((hit) => (
                  <div key={hit.id} class="list-item">
                    <div class="space-between">
                      <Link href={conceptHref(hit.id)} style={{ fontWeight: 600 }}>
                        {hit.title ?? hit.id}
                      </Link>
                      <span class="badge badge-neutral">{hit.type}</span>
                    </div>
                    <div class="mono muted" style={{ fontSize: "12px" }}>
                      {hit.id}
                    </div>
                    {hit.snippet && (
                      <div style={{ fontSize: "13px", color: "var(--ink-secondary)" }}>
                        {stripMarkdownSnippet(hit.snippet)}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <div class="home-grid">
        {/* Left: Sections from orient + selected folder concepts */}
        <div class="stack">
          <div class="card stack">
            <div class="space-between">
              <strong>Knowledge sections</strong>
              <span class="muted" style={{ fontSize: "12px" }}>
                {orient?.sections.length ?? 0} section
                {(orient?.sections.length ?? 0) === 1 ? "" : "s"}
              </span>
            </div>
            {loading && !orient ? (
              <div class="muted">Loading desk...</div>
            ) : orient && orient.sections.length === 0 ? (
              <div class="muted">
                No sections yet. Import an OKF bundle or create your first concept.
              </div>
            ) : (
              <div class="grid-3">
                {orient?.sections.map((section) => (
                  <button
                    key={section.path}
                    type="button"
                    class={`section-card${selectedFolder === section.path ? " selected" : ""}`}
                    onClick={() =>
                      setSelectedFolder((prev) => (prev === section.path ? "" : section.path))
                    }
                  >
                    <div class="space-between">
                      <span class="mono" style={{ fontWeight: 600 }}>
                        {section.path}/
                      </span>
                      <span class="badge badge-neutral">{section.concepts}</span>
                    </div>
                    {section.description && (
                      <div class="muted" style={{ fontSize: "12px", marginTop: "4px" }}>
                        {section.description}
                      </div>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {selectedFolder && (
            <div class="card stack">
              <div class="space-between">
                <strong>
                  Concepts in <span class="mono">{selectedFolder}/</span>
                </strong>
                <button type="button" class="btn btn-sm" onClick={() => setSelectedFolder("")}>
                  Close
                </button>
              </div>
              {loadingFolder ? (
                <div class="muted">Loading concepts...</div>
              ) : !folderConcepts || folderConcepts.length === 0 ? (
                <div class="muted">No concepts in this section.</div>
              ) : (
                <div>
                  {folderConcepts.map((c) => (
                    <div key={c.id} class="list-item">
                      <div class="space-between">
                        <Link href={conceptHref(c.id)} style={{ fontWeight: 600 }}>
                          {c.title ?? c.id}
                        </Link>
                        <div class="row">
                          <span class="badge badge-neutral">{c.type}</span>
                          <span class={`badge badge-${c.status}`}>{c.status}</span>
                        </div>
                      </div>
                      <div class="space-between muted" style={{ fontSize: "12px" }}>
                        <span class="mono">{c.id}</span>
                        <span>v{c.version}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: My open tasks + Recent changes */}
        <div class="stack">
          <div class="card stack">
            <div class="space-between">
              <strong>My open tasks</strong>
              <Link href="/tasks" style={{ fontSize: "12px" }}>
                Open queue →
              </Link>
            </div>
            {orient && orient.my_open_tasks.length > 0 ? (
              <div>
                {orient.my_open_tasks.slice(0, 6).map((t) => (
                  <div key={t.id} class="list-item">
                    <div class="space-between">
                      <Link href={tasksHref(t.id)} style={{ fontWeight: 600 }}>
                        {t.title ?? t.id}
                      </Link>
                      <div class="row">
                        <span class={`badge badge-p${t.priority}`}>
                          {priorityLabel(t.priority)}
                        </span>
                        <span class={`badge badge-${t.state}`}>{t.state}</span>
                      </div>
                    </div>
                    <div class="mono muted" style={{ fontSize: "12px" }}>
                      {t.id}
                      {t.project ? ` · ${t.project}` : ""}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div class="muted">No open tasks assigned to {orient?.actor ?? api.actor}.</div>
            )}
          </div>

          <div class="card stack">
            <div class="space-between">
              <strong>Recent changes</strong>
              <span class="muted" style={{ fontSize: "12px" }}>
                Latest {orient?.recent_changes.length ?? 0}
              </span>
            </div>
            {orient && orient.recent_changes.length > 0 ? (
              <div>
                {orient.recent_changes.map((ch) => (
                  <div key={ch.id} class="list-item">
                    <div class="space-between">
                      <span style={{ fontWeight: 500 }}>{ch.title || ch.id}</span>
                      <span class="badge badge-neutral mono">{ch.id}</span>
                    </div>
                    <div class="space-between muted" style={{ fontSize: "12px" }}>
                      <span class="mono">{ch.author}</span>
                      <span>{formatTimestamp(ch.at)}</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div class="muted">No changes recorded yet.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
