import type { TargetedEvent } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import { Link } from "../components/Link.js";
import { Markdown } from "../components/Markdown.js";
import type { ApiClient } from "../lib/api.js";
import { ApiError } from "../lib/api.js";
import { formatShortDate, isValidActorId, priorityLabel } from "../lib/format.js";
import { conceptHref, tasksHref } from "../lib/router.js";
import type { Concept, TaskListItem, TaskStateName } from "../lib/types.js";

export interface ProjectDetailPageProps {
  api: ApiClient;
  projectId: string;
}

const STATE_ORDER: readonly TaskStateName[] = ["open", "claimed", "blocked", "done", "cancelled"];

export function ProjectDetailPage({ api, projectId }: ProjectDetailPageProps) {
  const [project, setProject] = useState<Concept | null>(null);
  const [tasks, setTasks] = useState<TaskListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showNewTask, setShowNewTask] = useState(false);
  const [taskTitle, setTaskTitle] = useState("");
  const [taskBody, setTaskBody] = useState("");
  const [taskAssignee, setTaskAssignee] = useState("");
  const [taskKind, setTaskKind] = useState("");
  const [taskPriority, setTaskPriority] = useState<0 | 1 | 2 | 3>(2);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [conceptRes, tasksRes] = await Promise.all([
        api.readConcept(projectId, { with_backlinks: true }),
        api.listTasks({ project: projectId, limit: 500 }),
      ]);
      setProject(conceptRes);
      setTasks(tasksRes.tasks);
      const kinds = conceptRes.project?.kinds ?? ["task"];
      setTaskKind((prev) => (prev && kinds.includes(prev) ? prev : (kinds.at(-1) ?? "task")));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [api, projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreateTask = async (e: TargetedEvent<HTMLFormElement>) => {
    e.preventDefault();
    setCreateError(null);
    const assignee = taskAssignee.trim();
    if (assignee !== "" && !isValidActorId(assignee)) {
      setCreateError("Assignee must be a valid actor id like human:patryk or agent:sales");
      return;
    }
    setCreating(true);
    try {
      await api.createTask({
        title: taskTitle.trim(),
        body: taskBody,
        project: projectId,
        ...(taskKind ? { kind: taskKind } : {}),
        ...(assignee !== "" ? { assignee } : {}),
        priority: taskPriority,
      });
      setTaskTitle("");
      setTaskBody("");
      setTaskAssignee("");
      setShowNewTask(false);
      await load();
    } catch (err: unknown) {
      setCreateError(err instanceof ApiError ? `[${err.code}] ${err.message}` : String(err));
    } finally {
      setCreating(false);
    }
  };

  if (loading) return <div class="card muted">Loading project...</div>;
  if (error || !project) {
    return (
      <div class="stack">
        <div class="banner banner-error">{error ?? `Project ${projectId} not found`}</div>
        <Link href="/projects">← Back to projects</Link>
      </div>
    );
  }

  const kinds = project.project?.kinds ?? ["task"];
  const byState = new Map<TaskStateName, TaskListItem[]>();
  for (const state of STATE_ORDER) byState.set(state, []);
  for (const task of tasks) {
    byState.get(task.state)?.push(task);
  }

  return (
    <div class="stack">
      <div class="page-header">
        <div>
          <div style={{ fontSize: "12px", marginBottom: "4px" }}>
            <Link href="/projects">Projects</Link> / <span class="mono">{project.id}</span>
          </div>
          <h1 class="page-title">{project.title ?? project.id}</h1>
          <div class="row" style={{ marginTop: "6px" }}>
            {project.project && (
              <span class={`badge badge-${project.project.state}`}>{project.project.state}</span>
            )}
            {project.project?.owner && (
              <span class="badge badge-neutral mono">owner: {project.project.owner}</span>
            )}
            <span class="badge badge-neutral mono">kinds: {kinds.join(" → ")}</span>
          </div>
        </div>
        <div class="row">
          <button type="button" class="btn btn-primary" onClick={() => setShowNewTask((v) => !v)}>
            {showNewTask ? "Cancel" : "+ Add task"}
          </button>
          <Link href={conceptHref(project.id)} class="btn">
            Open as concept
          </Link>
        </div>
      </div>

      {/* Goal */}
      <div class="card">
        <Markdown source={project.body} conceptId={project.id} />
      </div>

      {/* Add task form */}
      {showNewTask && (
        <form class="card stack" onSubmit={handleCreateTask}>
          <strong>New task in {project.title ?? project.id}</strong>
          {createError && <div class="banner banner-error">{createError}</div>}
          <div class="grid-2">
            <div class="field">
              <label for="pt-title">Title</label>
              <input
                id="pt-title"
                class="input"
                value={taskTitle}
                onInput={(e) => setTaskTitle(e.currentTarget.value)}
                required
              />
            </div>
            <div class="field">
              <label for="pt-assignee">Assignee (optional)</label>
              <input
                id="pt-assignee"
                class="input mono"
                placeholder="human:patryk or agent:sales"
                value={taskAssignee}
                onInput={(e) => setTaskAssignee(e.currentTarget.value)}
              />
            </div>
          </div>
          <div class="grid-2">
            <div class="field">
              <label for="pt-kind">Kind</label>
              <select
                id="pt-kind"
                class="select mono"
                value={taskKind}
                onChange={(e) => setTaskKind(e.currentTarget.value)}
              >
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </div>
            <div class="field">
              <label for="pt-priority">Priority</label>
              <select
                id="pt-priority"
                class="select"
                value={taskPriority}
                onChange={(e) => setTaskPriority(Number(e.currentTarget.value) as 0 | 1 | 2 | 3)}
              >
                <option value={0}>P0 Urgent</option>
                <option value={1}>P1 High</option>
                <option value={2}>P2 Normal</option>
                <option value={3}>P3 Low</option>
              </select>
            </div>
          </div>
          <div class="field">
            <label for="pt-body">Details (Markdown)</label>
            <textarea
              id="pt-body"
              class="textarea"
              value={taskBody}
              onInput={(e) => setTaskBody(e.currentTarget.value)}
            />
          </div>
          <div class="row">
            <button type="submit" class="btn btn-primary" disabled={creating}>
              {creating ? "Creating..." : "Create task"}
            </button>
          </div>
        </form>
      )}

      {/* Tasks by state */}
      <div class="project-states-grid">
        {STATE_ORDER.map((state) => {
          const list = byState.get(state) ?? [];
          return (
            <div key={state} class="state-column" data-state={state}>
              <div class="state-column-header">
                <span>{state}</span>
                <span class={`badge badge-${state}`}>{list.length}</span>
              </div>
              <div class="stack" style={{ gap: "8px" }}>
                {list.length === 0 ? (
                  <div class="muted" style={{ fontSize: "12px", padding: "4px 2px" }}>
                    None
                  </div>
                ) : (
                  list.map((t) => (
                    <div key={t.id} class="card" style={{ padding: "10px" }}>
                      <div style={{ fontWeight: 600, fontSize: "13px", marginBottom: "4px" }}>
                        <Link href={tasksHref(t.id)}>{t.title ?? t.id}</Link>
                      </div>
                      <div class="row" style={{ fontSize: "11px" }}>
                        <span class={`badge badge-p${t.priority}`}>
                          {priorityLabel(t.priority)}
                        </span>
                        <span class="badge badge-neutral mono">{t.kind}</span>
                        {t.assignee && <span class="mono muted">{t.assignee}</span>}
                        {!t.ready && <span class="badge badge-warn">waiting</span>}
                      </div>
                      {t.children && (
                        <div class="muted" style={{ fontSize: "11px", marginTop: "4px" }}>
                          Children: {t.children.by_state.done}/{t.children.total} (
                          {t.children.percent_done}%)
                        </div>
                      )}
                      {t.due && (
                        <div class="muted" style={{ fontSize: "11px", marginTop: "4px" }}>
                          Due {formatShortDate(t.due)}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
