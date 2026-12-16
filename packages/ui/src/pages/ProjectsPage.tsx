import type { TargetedEvent } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import { Link } from "../components/Link.js";
import type { ApiClient } from "../lib/api.js";
import { ApiError } from "../lib/api.js";
import { formatTimestamp } from "../lib/format.js";
import { navigateTo, projectHref } from "../lib/router.js";
import type { ProjectSummary } from "../lib/types.js";

export interface ProjectsPageProps {
  api: ApiClient;
}

export function ProjectsPage({ api }: ProjectsPageProps) {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [slug, setSlug] = useState("");
  const [title, setTitle] = useState("");
  const [goal, setGoal] = useState("");
  const [kinds, setKinds] = useState("epic, story, task");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listProjects();
      setProjects(res.projects);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: TargetedEvent<HTMLFormElement>) => {
    e.preventDefault();
    setCreateError(null);
    const parsedKinds = kinds
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s !== "");
    setCreating(true);
    try {
      const res = await api.createProject({
        slug: slug.trim(),
        title: title.trim(),
        goal: goal.trim() || title.trim(),
        owner: api.actor,
        ...(parsedKinds.length > 0 ? { kinds: parsedKinds } : {}),
      });
      navigateTo(projectHref(res.id));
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
          <h1 class="page-title">Projects</h1>
          <div class="muted">
            {projects.length} project{projects.length === 1 ? "" : "s"}
          </div>
        </div>
        <button type="button" class="btn btn-primary" onClick={() => setShowCreate((v) => !v)}>
          {showCreate ? "Cancel" : "+ New project"}
        </button>
      </div>

      {error && <div class="banner banner-error">{error}</div>}

      {showCreate && (
        <form class="card stack" onSubmit={handleCreate}>
          <strong>Create project</strong>
          {createError && <div class="banner banner-error">{createError}</div>}
          <div class="grid-2">
            <div class="field">
              <label for="proj-slug">Slug</label>
              <input
                id="proj-slug"
                class="input mono"
                placeholder="acme-q1-deal"
                value={slug}
                onInput={(e) => setSlug(e.currentTarget.value)}
                required
              />
            </div>
            <div class="field">
              <label for="proj-title">Title</label>
              <input
                id="proj-title"
                class="input"
                placeholder="ACME Q1 Deal"
                value={title}
                onInput={(e) => setTitle(e.currentTarget.value)}
                required
              />
            </div>
          </div>
          <div class="field">
            <label for="proj-kinds">Task kinds (highest rank first, comma-separated)</label>
            <input
              id="proj-kinds"
              class="input mono"
              value={kinds}
              onInput={(e) => setKinds(e.currentTarget.value)}
            />
          </div>
          <div class="field">
            <label for="proj-goal">Goal (Markdown)</label>
            <textarea
              id="proj-goal"
              class="textarea"
              placeholder="Describe the project goal..."
              value={goal}
              onInput={(e) => setGoal(e.currentTarget.value)}
            />
          </div>
          <div class="row">
            <button type="submit" class="btn btn-primary" disabled={creating}>
              {creating ? "Creating..." : "Create project"}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div class="card muted">Loading projects...</div>
      ) : projects.length === 0 ? (
        <div class="card muted">No projects yet. Create one above or via an agent.</div>
      ) : (
        <div class="grid-2">
          {projects.map((p) => {
            const activeCount = p.task_counts.total - p.task_counts.cancelled;
            const pct = activeCount > 0 ? Math.round((p.task_counts.done / activeCount) * 100) : 0;
            return (
              <Link
                key={p.id}
                href={projectHref(p.id)}
                class="card stack"
                style={{ color: "inherit", textDecoration: "none" }}
              >
                <div class="space-between">
                  <strong style={{ fontSize: "16px" }}>{p.title ?? p.id}</strong>
                  <span class={`badge badge-${p.state}`}>{p.state}</span>
                </div>
                <div class="space-between muted" style={{ fontSize: "12px" }}>
                  <span class="mono">{p.id}</span>
                  {p.owner && <span class="mono">owner: {p.owner}</span>}
                </div>
                <div class="row" style={{ fontSize: "12px" }}>
                  <span class="muted">Kinds:</span>
                  <span class="mono">{p.kinds.join(" → ")}</span>
                </div>
                <div class="progress-bar">
                  <div class="progress-fill" style={{ width: `${pct}%` }} />
                </div>
                <div class="row" style={{ fontSize: "12px" }}>
                  <span class="badge badge-open">{p.task_counts.open} open</span>
                  <span class="badge badge-claimed">{p.task_counts.claimed} claimed</span>
                  <span class="badge badge-blocked">{p.task_counts.blocked} blocked</span>
                  <span class="badge badge-done">{p.task_counts.done} done</span>
                  {p.task_counts.cancelled > 0 && (
                    <span class="badge badge-cancelled">{p.task_counts.cancelled} cancelled</span>
                  )}
                </div>
                <div class="muted" style={{ fontSize: "11px" }}>
                  Updated {formatTimestamp(p.updated_at)}
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
