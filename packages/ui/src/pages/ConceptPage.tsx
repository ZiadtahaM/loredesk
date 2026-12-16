import type { TargetedEvent } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import { DiffView } from "../components/DiffView.js";
import { Link } from "../components/Link.js";
import { LocalGraphPanel } from "../components/LocalGraphPanel.js";
import { Markdown } from "../components/Markdown.js";
import type { ApiClient } from "../lib/api.js";
import { ApiError } from "../lib/api.js";
import { formatTimestamp } from "../lib/format.js";
import { conceptHref, navigateTo, projectHref, tasksHref } from "../lib/router.js";
import type { Concept, ConceptStatus, DiffOutput, HistoryEntry } from "../lib/types.js";

export interface ConceptPageProps {
  api: ApiClient;
  conceptId: string;
  initialEdit?: boolean;
}

type ConceptTab = "view" | "edit" | "history";

export function ConceptPage({ api, conceptId, initialEdit = false }: ConceptPageProps) {
  const [concept, setConcept] = useState<Concept | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tab, setTab] = useState<ConceptTab>(initialEdit ? "edit" : "view");

  // Edit form state
  const [editTitle, setEditTitle] = useState("");
  const [editType, setEditType] = useState("Concept");
  const [editDescription, setEditDescription] = useState("");
  const [editTags, setEditTags] = useState("");
  const [editStatus, setEditStatus] = useState<ConceptStatus>("published");
  const [editBody, setEditBody] = useState("");
  const [editLog, setEditLog] = useState("");
  const [saving, setSaving] = useState(false);

  // History + diff state
  const [revisions, setRevisions] = useState<HistoryEntry[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [diffFrom, setDiffFrom] = useState<number>(1);
  const [diffTo, setDiffTo] = useState<number>(1);
  const [diffResult, setDiffResult] = useState<DiffOutput | null>(null);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [reverting, setReverting] = useState(false);

  const syncEditForm = useCallback((c: Concept) => {
    setEditTitle(c.title ?? "");
    setEditType(c.type);
    setEditDescription(c.description ?? "");
    setEditTags(c.tags.join(", "));
    setEditStatus(c.status);
    setEditBody(c.body);
    setEditLog("");
  }, []);

  const loadConcept = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.readConcept(conceptId, { with_backlinks: true });
      setConcept(data);
      syncEditForm(data);
    } catch (err: unknown) {
      setConcept(null);
      setError(err instanceof ApiError ? `[${err.code}] ${err.message}` : String(err));
    } finally {
      setLoading(false);
    }
  }, [api, conceptId, syncEditForm]);

  useEffect(() => {
    setTab(initialEdit ? "edit" : "view");
    setNotice(null);
    setDiffResult(null);
    setRevisions([]);
    void loadConcept();
  }, [conceptId, initialEdit, loadConcept]);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await api.history(conceptId);
      setRevisions(res.revisions);
      const latest = res.revisions[0]?.version ?? 1;
      const prev = res.revisions[1]?.version ?? latest;
      setDiffFrom(prev);
      setDiffTo(latest);
      if (latest > prev) {
        setLoadingDiff(true);
        try {
          setDiffResult(await api.diff(conceptId, prev, latest));
        } finally {
          setLoadingDiff(false);
        }
      } else {
        setDiffResult(null);
      }
    } catch (err: unknown) {
      setError(err instanceof ApiError ? `[${err.code}] ${err.message}` : String(err));
    } finally {
      setLoadingHistory(false);
    }
  }, [api, conceptId]);

  useEffect(() => {
    if (tab === "history") {
      void loadHistory();
    }
  }, [tab, loadHistory]);

  // Keyboard shortcut: 'e' toggles edit mode when not focused in an input
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "e" && concept) {
        e.preventDefault();
        setTab((prev) => (prev === "edit" ? "view" : "edit"));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [concept]);

  const handleSave = async (e: TargetedEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!concept) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const parsedTags = editTags
        .split(",")
        .map((t) => t.trim())
        .filter((t) => t !== "");
      const res = await api.writeConcept({
        id: concept.id,
        type: editType.trim() || concept.type,
        body: editBody,
        ...(editTitle.trim() ? { title: editTitle.trim() } : {}),
        ...(editDescription.trim() ? { description: editDescription.trim() } : {}),
        tags: parsedTags,
        status: editStatus,
        expected_version: concept.version,
        ...(editLog.trim() ? { log: editLog.trim() } : {}),
      });
      setNotice(
        res.broken_links.length > 0
          ? `Saved v${res.version} (${res.broken_links.length} broken link(s): ${res.broken_links.join(", ")}).`
          : `Saved v${res.version}.`,
      );
      setTab("view");
      await loadConcept();
    } catch (err: unknown) {
      setError(err instanceof ApiError ? `[${err.code}] ${err.message}` : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handlePublishDraft = async () => {
    if (concept?.status !== "draft") return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.writeConcept({
        id: concept.id,
        type: concept.type,
        body: concept.body,
        status: "published",
        expected_version: concept.version,
        log: `publish draft ${concept.id}`,
      });
      setNotice(`Published ${concept.id} as v${res.version}.`);
      await loadConcept();
    } catch (err: unknown) {
      setError(err instanceof ApiError ? `[${err.code}] ${err.message}` : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleRunDiff = async (from: number, to: number) => {
    setDiffFrom(from);
    setDiffTo(to);
    setLoadingDiff(true);
    setError(null);
    try {
      setDiffResult(await api.diff(conceptId, from, to));
    } catch (err: unknown) {
      setError(err instanceof ApiError ? `[${err.code}] ${err.message}` : String(err));
    } finally {
      setLoadingDiff(false);
    }
  };

  const handleRevertVersion = async (version: number) => {
    setReverting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.revert(`${conceptId}@${version}`, `revert ${conceptId} to v${version}`);
      setNotice(
        res.change
          ? `Restored v${version} as change ${res.change}.`
          : `Concept is already identical to v${version}.`,
      );
      await loadConcept();
      await loadHistory();
    } catch (err: unknown) {
      setError(err instanceof ApiError ? `[${err.code}] ${err.message}` : String(err));
    } finally {
      setReverting(false);
    }
  };

  if (loading) return <div class="card muted">Loading {conceptId}...</div>;
  if (!concept) {
    return (
      <div class="stack">
        <div class="banner banner-error">{error ?? `Concept ${conceptId} not found`}</div>
        <Link href="/">← Back to Home</Link>
      </div>
    );
  }

  const extraEntries = Object.entries(concept.extra);

  return (
    <div class="stack">
      <div class="page-header">
        <div>
          <div class="mono muted" style={{ fontSize: "12px", marginBottom: "4px" }}>
            {concept.id}
          </div>
          <h1 class="page-title">{concept.title ?? concept.id}</h1>
          <div class="row" style={{ marginTop: "6px" }}>
            <span class="badge badge-neutral">{concept.type}</span>
            <span class={`badge badge-${concept.status}`}>{concept.status}</span>
            <span class="badge badge-neutral mono">v{concept.version}</span>
            {concept.tags.map((tag) => (
              <span key={tag} class="badge badge-neutral mono">
                #{tag}
              </span>
            ))}
          </div>
        </div>
        <div class="row">
          {concept.status === "draft" && (
            <button
              type="button"
              class="btn btn-success"
              disabled={saving}
              onClick={handlePublishDraft}
            >
              Publish draft
            </button>
          )}
          {concept.task && (
            <Link href={tasksHref(concept.id)} class="btn">
              Open in Tasks
            </Link>
          )}
          {concept.project && (
            <Link href={projectHref(concept.id)} class="btn">
              Open Project
            </Link>
          )}
          <button
            type="button"
            class={`btn${tab === "edit" ? " btn-primary" : ""}`}
            onClick={() => setTab((prev) => (prev === "edit" ? "view" : "edit"))}
          >
            {tab === "edit" ? "Cancel edit" : "Edit"}
          </button>
        </div>
      </div>

      {error && (
        <div class="banner banner-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div class="banner banner-success" role="status">
          {notice}
        </div>
      )}

      <div class="concept-layout">
        {/* Main content column */}
        <div class="card">
          <div class="tabs">
            <button
              type="button"
              class={`tab${tab === "view" ? " active" : ""}`}
              onClick={() => setTab("view")}
            >
              Read
            </button>
            <button
              type="button"
              class={`tab${tab === "edit" ? " active" : ""}`}
              onClick={() => setTab("edit")}
            >
              Edit
            </button>
            <button
              type="button"
              class={`tab${tab === "history" ? " active" : ""}`}
              onClick={() => setTab("history")}
            >
              History ({concept.version})
            </button>
          </div>

          {tab === "view" && (
            <div class="stack">
              {concept.description && (
                <p class="muted" style={{ margin: 0, fontSize: "15px" }}>
                  {concept.description}
                </p>
              )}
              <Markdown source={concept.body} conceptId={concept.id} />
            </div>
          )}

          {tab === "edit" && (
            <form class="stack" onSubmit={handleSave}>
              <div class="grid-2">
                <div class="field">
                  <label for="edit-title">Title</label>
                  <input
                    id="edit-title"
                    class="input"
                    value={editTitle}
                    onInput={(e) => setEditTitle(e.currentTarget.value)}
                  />
                </div>
                <div class="field">
                  <label for="edit-type">Type</label>
                  <input
                    id="edit-type"
                    class="input"
                    value={editType}
                    onInput={(e) => setEditType(e.currentTarget.value)}
                    required
                  />
                </div>
              </div>
              <div class="grid-2">
                <div class="field">
                  <label for="edit-desc">Description</label>
                  <input
                    id="edit-desc"
                    class="input"
                    value={editDescription}
                    onInput={(e) => setEditDescription(e.currentTarget.value)}
                  />
                </div>
                <div class="field">
                  <label for="edit-tags">Tags (comma-separated)</label>
                  <input
                    id="edit-tags"
                    class="input mono"
                    value={editTags}
                    onInput={(e) => setEditTags(e.currentTarget.value)}
                  />
                </div>
              </div>
              <div class="grid-2">
                <div class="field">
                  <label for="edit-status">Status</label>
                  <select
                    id="edit-status"
                    class="select"
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.currentTarget.value as ConceptStatus)}
                  >
                    <option value="published">published</option>
                    <option value="draft">draft</option>
                    <option value="archived">archived</option>
                  </select>
                </div>
                <div class="field">
                  <label for="edit-log">Change note (optional)</label>
                  <input
                    id="edit-log"
                    class="input"
                    placeholder="What changed?"
                    value={editLog}
                    onInput={(e) => setEditLog(e.currentTarget.value)}
                  />
                </div>
              </div>

              <div class="editor-split">
                <div class="field" style={{ marginBottom: 0 }}>
                  <label for="edit-body">Markdown</label>
                  <textarea
                    id="edit-body"
                    class="textarea"
                    style={{ minHeight: "260px" }}
                    value={editBody}
                    onInput={(e) => setEditBody(e.currentTarget.value)}
                  />
                </div>
                <div class="field" style={{ marginBottom: 0 }}>
                  <span class="field-label">Preview</span>
                  <div class="editor-preview">
                    <Markdown source={editBody} conceptId={concept.id} />
                  </div>
                </div>
              </div>

              <div class="row">
                <button type="submit" class="btn btn-primary" disabled={saving}>
                  {saving ? "Saving..." : `Save (v${concept.version + 1})`}
                </button>
                <button
                  type="button"
                  class="btn"
                  onClick={() => {
                    syncEditForm(concept);
                    setTab("view");
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {tab === "history" && (
            <div class="stack">
              {loadingHistory ? (
                <div class="muted">Loading revision history...</div>
              ) : (
                <>
                  {revisions.length > 1 && (
                    <div class="row">
                      <label style={{ fontSize: "12px" }}>
                        Compare{" "}
                        <select
                          class="select"
                          style={{ width: "auto", display: "inline-block" }}
                          value={diffFrom}
                          onChange={(e) => {
                            const v = Number(e.currentTarget.value);
                            void handleRunDiff(v, diffTo);
                          }}
                        >
                          {revisions.map((r) => (
                            <option key={r.version} value={r.version}>
                              v{r.version} ({r.change})
                            </option>
                          ))}
                        </select>
                      </label>
                      <span>→</span>
                      <select
                        class="select"
                        style={{ width: "auto", display: "inline-block" }}
                        value={diffTo}
                        onChange={(e) => {
                          const v = Number(e.currentTarget.value);
                          void handleRunDiff(diffFrom, v);
                        }}
                      >
                        {revisions.map((r) => (
                          <option key={r.version} value={r.version}>
                            v{r.version} ({r.change})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {loadingDiff && <div class="muted">Computing diff...</div>}
                  {diffResult && !loadingDiff && <DiffView diff={diffResult} />}

                  <div>
                    {revisions.map((rev) => (
                      <div key={rev.version} class="list-item">
                        <div class="space-between">
                          <div class="row">
                            <strong class="mono">v{rev.version}</strong>
                            <span class="badge badge-neutral mono">{rev.change}</span>
                            <span class="badge badge-neutral">{rev.kind}</span>
                            {rev.deleted ? (
                              <span class="badge badge-danger">deleted</span>
                            ) : (
                              rev.status && (
                                <span class={`badge badge-${rev.status}`}>{rev.status}</span>
                              )
                            )}
                          </div>
                          <div class="row">
                            {rev.version > 1 && (
                              <button
                                type="button"
                                class="btn btn-sm"
                                onClick={() => void handleRunDiff(rev.version - 1, rev.version)}
                              >
                                Diff
                              </button>
                            )}
                            {!rev.deleted && rev.version !== concept.version && (
                              <button
                                type="button"
                                class="btn btn-sm"
                                disabled={reverting}
                                onClick={() => void handleRevertVersion(rev.version)}
                              >
                                Revert to v{rev.version}
                              </button>
                            )}
                          </div>
                        </div>
                        <div class="space-between muted" style={{ fontSize: "12px" }}>
                          <span>
                            <span class="mono">{rev.actor ?? "system"}</span>
                            {rev.message ? ` — ${rev.message}` : ""}
                          </span>
                          <span>{formatTimestamp(rev.at)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Right side panel: Local Graph, Frontmatter, Backlinks, Outbound links */}
        <div class="stack">
          <LocalGraphPanel
            api={api}
            conceptId={concept.id}
            onNavigate={(id) => navigateTo(conceptHref(id))}
          />

          <div class="card stack">
            <strong>Frontmatter</strong>
            <dl class="frontmatter-dl">
              <dt>type</dt>
              <dd>{concept.type}</dd>
              <dt>status</dt>
              <dd>{concept.status}</dd>
              <dt>version</dt>
              <dd class="mono">{concept.version}</dd>
              {concept.author && (
                <>
                  <dt>author</dt>
                  <dd class="mono">{concept.author}</dd>
                </>
              )}
              <dt>updated</dt>
              <dd>{formatTimestamp(concept.updated_at)}</dd>
              {concept.resource && (
                <>
                  <dt>resource</dt>
                  <dd class="mono">{concept.resource}</dd>
                </>
              )}
              {concept.timestamp && (
                <>
                  <dt>timestamp</dt>
                  <dd class="mono">{concept.timestamp}</dd>
                </>
              )}
              {concept.tags.length > 0 && (
                <>
                  <dt>tags</dt>
                  <dd class="mono">{concept.tags.join(", ")}</dd>
                </>
              )}
              {extraEntries.map(([key, value]) => (
                <>
                  <dt key={`dt-${key}`} class="mono">
                    {key}
                  </dt>
                  <dd key={`dd-${key}`} class="mono">
                    {typeof value === "string" ? value : JSON.stringify(value)}
                  </dd>
                </>
              ))}
            </dl>

            {concept.task && (
              <div style={{ borderTop: "1px solid var(--border)", paddingTop: "10px" }}>
                <div style={{ fontWeight: 600, fontSize: "12px", marginBottom: "6px" }}>Task</div>
                <dl class="frontmatter-dl">
                  <dt>state</dt>
                  <dd>{concept.task.state}</dd>
                  <dt>kind</dt>
                  <dd class="mono">{concept.task.kind}</dd>
                  <dt>assignee</dt>
                  <dd class="mono">{concept.task.assignee ?? "anyone"}</dd>
                  <dt>priority</dt>
                  <dd>{concept.task.priority}</dd>
                  <dt>ready</dt>
                  <dd>{concept.task.ready ? "yes" : "no"}</dd>
                  {concept.task.project && (
                    <>
                      <dt>project</dt>
                      <dd>
                        <Link href={projectHref(concept.task.project)} class="mono">
                          {concept.task.project}
                        </Link>
                      </dd>
                    </>
                  )}
                  {concept.task.blocks && (
                    <>
                      <dt>blocks</dt>
                      <dd>
                        <Link href={conceptHref(concept.task.blocks)} class="mono">
                          {concept.task.blocks}
                        </Link>
                      </dd>
                    </>
                  )}
                </dl>
              </div>
            )}

            {concept.project && (
              <div style={{ borderTop: "1px solid var(--border)", paddingTop: "10px" }}>
                <div style={{ fontWeight: 600, fontSize: "12px", marginBottom: "6px" }}>
                  Project
                </div>
                <dl class="frontmatter-dl">
                  <dt>state</dt>
                  <dd>{concept.project.state}</dd>
                  {concept.project.owner && (
                    <>
                      <dt>owner</dt>
                      <dd class="mono">{concept.project.owner}</dd>
                    </>
                  )}
                  <dt>kinds</dt>
                  <dd class="mono">{concept.project.kinds.join(" → ")}</dd>
                </dl>
              </div>
            )}
          </div>

          <div class="card stack">
            <strong>Backlinks ({concept.backlinks?.length ?? 0})</strong>
            {concept.backlinks && concept.backlinks.length > 0 ? (
              <div class="stack" style={{ gap: "4px" }}>
                {concept.backlinks.map((id) => (
                  <Link key={id} href={conceptHref(id)} class="mono" style={{ fontSize: "12px" }}>
                    ← {id}
                  </Link>
                ))}
              </div>
            ) : (
              <div class="muted" style={{ fontSize: "12px" }}>
                No concepts link here yet.
              </div>
            )}
          </div>

          <div class="card stack">
            <strong>Links ({concept.links.length})</strong>
            {concept.links.length > 0 ? (
              <div class="stack" style={{ gap: "4px" }}>
                {concept.links.map((id) => (
                  <Link key={id} href={conceptHref(id)} class="mono" style={{ fontSize: "12px" }}>
                    → {id}
                  </Link>
                ))}
              </div>
            ) : (
              <div class="muted" style={{ fontSize: "12px" }}>
                No outbound links.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
