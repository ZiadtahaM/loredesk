import type { TargetedEvent } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import { Link } from "../components/Link.js";
import { Markdown } from "../components/Markdown.js";
import type { ApiClient } from "../lib/api.js";
import { ApiError } from "../lib/api.js";
import { formatShortDate, formatTimestamp, isValidActorId, priorityLabel } from "../lib/format.js";
import { conceptHref, navigateTo, projectHref, tasksHref } from "../lib/router.js";
import type { ActorSummary, EventItem, TaskListItem } from "../lib/types.js";

export interface MyTasksPageProps {
  api: ApiClient;
  selectedId?: string;
  onTasksChanged?: () => void;
}

type FilterTab = "mine_active" | "mine_done" | "all";

export function MyTasksPage({ api, selectedId, onTasksChanged }: MyTasksPageProps) {
  const [tab, setTab] = useState<FilterTab>("mine_active");
  const [tasks, setTasks] = useState<TaskListItem[]>([]);
  const [actors, setActors] = useState<ActorSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [activeId, setActiveId] = useState<string | undefined>(selectedId);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [answerText, setAnswerText] = useState("");
  const [commentText, setCommentText] = useState("");
  const [reassignTo, setReassignTo] = useState("");
  const [busy, setBusy] = useState(false);

  const loadTasks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [tasksRes, actorsRes] = await Promise.all([
        tab === "all"
          ? api.listTasks({ limit: 200 })
          : api.listTasks({ assignee: api.actor, limit: 200 }),
        api.listActors(),
      ]);
      const filtered =
        tab === "mine_active"
          ? tasksRes.tasks.filter(
              (t) => t.state === "open" || t.state === "claimed" || t.state === "blocked",
            )
          : tab === "mine_done"
            ? tasksRes.tasks.filter((t) => t.state === "done" || t.state === "cancelled")
            : tasksRes.tasks;
      setTasks(filtered);
      setActors(actorsRes.actors);
      setActiveId((prev) => {
        if (prev && filtered.some((t) => t.id === prev)) return prev;
        if (selectedId && filtered.some((t) => t.id === selectedId)) return selectedId;
        return filtered[0]?.id;
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [api, tab, selectedId]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  useEffect(() => {
    if (selectedId) setActiveId(selectedId);
  }, [selectedId]);

  const selectedTask = tasks.find((t) => t.id === activeId);

  useEffect(() => {
    if (!selectedTask) {
      setEvents([]);
      return;
    }
    setReassignTo(selectedTask.assignee ?? "");
    let alive = true;
    api
      .listEvents({ concept_id: selectedTask.id, limit: 50 })
      .then((res) => {
        if (alive) setEvents(res.events);
      })
      .catch(() => {
        if (alive) setEvents([]);
      });
    return () => {
      alive = false;
    };
  }, [api, selectedTask?.id, selectedTask?.updated_at]);

  const selectTask = (id: string) => {
    setActiveId(id);
    setNotice(null);
    setError(null);
    setAnswerText("");
    navigateTo(tasksHref(id), true);
  };

  const formatErr = (err: unknown): string =>
    err instanceof ApiError ? `[${err.code}] ${err.message}` : String(err);

  const isAssignedToOther =
    selectedTask !== undefined &&
    selectedTask.assignee !== undefined &&
    selectedTask.assignee !== api.actor;

  const isClaimedByOther =
    selectedTask !== undefined &&
    selectedTask.state === "claimed" &&
    selectedTask.lease_owner !== undefined &&
    selectedTask.lease_owner !== api.actor;

  const isClaimedByMe =
    selectedTask !== undefined &&
    selectedTask.state === "claimed" &&
    selectedTask.lease_owner === api.actor;

  const isFinished =
    selectedTask !== undefined &&
    (selectedTask.state === "done" || selectedTask.state === "cancelled");

  const canClaim =
    selectedTask !== undefined &&
    selectedTask.state === "open" &&
    selectedTask.ready &&
    !isAssignedToOther;

  const canCompleteOrCancel =
    selectedTask !== undefined && !isFinished && !isAssignedToOther && !isClaimedByOther;

  const handleClaim = async () => {
    if (!selectedTask) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.claimTask({ id: selectedTask.id });
      setNotice(`Claimed ${selectedTask.id}. You can now submit your answer to mark it done.`);
      await loadTasks();
      onTasksChanged?.();
    } catch (err: unknown) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRelease = async () => {
    if (!selectedTask) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.updateTask(selectedTask.id, { state: "open" });
      setNotice(`Released ${selectedTask.id} back to open.`);
      await loadTasks();
      onTasksChanged?.();
    } catch (err: unknown) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAnswerSubmit = async (e: TargetedEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedTask) return;
    const trimmed = answerText.trim();
    if (!trimmed) {
      setError("Please write an answer/result before marking the task done.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      // Rules: transitioning to done requires the task to be claimed first.
      if (selectedTask.state === "open") {
        await api.claimTask({ id: selectedTask.id });
      }
      const res = await api.updateTask(selectedTask.id, {
        state: "done",
        result: trimmed,
      });
      setAnswerText("");
      setNotice(
        res.unblocked_parent
          ? `Completed ${selectedTask.id} and unblocked ${res.unblocked_parent}.`
          : `Completed ${selectedTask.id}.`,
      );
      await loadTasks();
      onTasksChanged?.();
    } catch (err: unknown) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    if (!selectedTask) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.updateTask(selectedTask.id, { state: "cancelled" });
      setNotice(
        res.unblocked_parent
          ? `Cancelled ${selectedTask.id} and unblocked ${res.unblocked_parent}.`
          : `Cancelled ${selectedTask.id}.`,
      );
      await loadTasks();
      onTasksChanged?.();
    } catch (err: unknown) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  };

  const handleComment = async (e: TargetedEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedTask) return;
    const trimmed = commentText.trim();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.updateTask(selectedTask.id, { comment: trimmed });
      setCommentText("");
      setNotice("Comment posted.");
      const ev = await api.listEvents({ concept_id: selectedTask.id, limit: 50 });
      setEvents(ev.events);
    } catch (err: unknown) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  };

  const handleReassign = async (e: TargetedEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedTask) return;
    const target = reassignTo.trim();
    if (!isValidActorId(target)) {
      setError("Assignee must be a valid actor id like human:patryk or agent:sales");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.updateTask(selectedTask.id, { reassign: target });
      setNotice(`Reassigned ${selectedTask.id} to ${target}.`);
      await loadTasks();
      onTasksChanged?.();
    } catch (err: unknown) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  };

  const comments = events.filter((e) => e.kind === "task.commented");

  return (
    <div class="stack">
      <div class="page-header">
        <div>
          <h1 class="page-title">My Tasks</h1>
          <div class="muted">
            Queue for <span class="mono">{api.actor}</span>
          </div>
        </div>
        <div class="row">
          <button
            type="button"
            class={`btn btn-sm${tab === "mine_active" ? " btn-primary" : ""}`}
            onClick={() => setTab("mine_active")}
          >
            My active
          </button>
          <button
            type="button"
            class={`btn btn-sm${tab === "mine_done" ? " btn-primary" : ""}`}
            onClick={() => setTab("mine_done")}
          >
            My completed
          </button>
          <button
            type="button"
            class={`btn btn-sm${tab === "all" ? " btn-primary" : ""}`}
            onClick={() => setTab("all")}
          >
            All desk tasks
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

      <div class="tasks-layout">
        {/* Left column: task list */}
        <div class="stack">
          {loading ? (
            <div class="card muted">Loading tasks...</div>
          ) : tasks.length === 0 ? (
            <div class="card muted">
              {tab === "mine_active"
                ? `No open, claimed, or blocked tasks assigned to ${api.actor}.`
                : "No tasks in this view."}
            </div>
          ) : (
            tasks.map((t) => (
              <button
                key={t.id}
                type="button"
                class={`task-row${selectedTask?.id === t.id ? " selected" : ""}`}
                onClick={() => selectTask(t.id)}
              >
                <div class="space-between" style={{ marginBottom: "4px" }}>
                  <strong style={{ fontSize: "13px" }}>{t.title ?? t.id}</strong>
                  <span class={`badge badge-${t.state}`}>{t.state}</span>
                </div>
                <div class="row muted" style={{ fontSize: "12px" }}>
                  <span class={`badge badge-p${t.priority}`}>{priorityLabel(t.priority)}</span>
                  <span class="mono">{t.kind}</span>
                  {t.assignee && <span class="mono">{t.assignee}</span>}
                  {t.blocks && <span class="badge badge-warn">blocks task</span>}
                  {!t.ready && <span class="badge badge-neutral">waiting</span>}
                </div>
                <div class="mono muted" style={{ fontSize: "11px", marginTop: "4px" }}>
                  {t.id}
                  {t.due ? ` · due ${formatShortDate(t.due)}` : ""}
                </div>
              </button>
            ))
          )}
        </div>

        {/* Right column: selected task detail & actions */}
        <div class="stack">
          {!selectedTask ? (
            <div class="card muted">Select a task to inspect, answer, comment, or reassign.</div>
          ) : (
            <>
              <div class="card stack">
                <div class="space-between">
                  <div>
                    <h2 style={{ margin: "0 0 4px", fontSize: "18px" }}>
                      {selectedTask.title ?? selectedTask.id}
                    </h2>
                    <div class="row muted" style={{ fontSize: "12px" }}>
                      <span class="mono">{selectedTask.id}</span>
                      <span>·</span>
                      <span>
                        created by <span class="mono">{selectedTask.created_by}</span>
                      </span>
                      <span>·</span>
                      <span>updated {formatTimestamp(selectedTask.updated_at)}</span>
                    </div>
                  </div>
                  <div class="row">
                    <span class={`badge badge-p${selectedTask.priority}`}>
                      {priorityLabel(selectedTask.priority)}
                    </span>
                    <span class={`badge badge-${selectedTask.state}`}>{selectedTask.state}</span>
                    <Link href={conceptHref(selectedTask.id)} class="btn btn-sm">
                      Open concept
                    </Link>
                  </div>
                </div>

                <div class="row" style={{ fontSize: "12px" }}>
                  <span class="badge badge-neutral">kind: {selectedTask.kind}</span>
                  <span class="badge badge-neutral mono">
                    assignee: {selectedTask.assignee ?? "anyone"}
                  </span>
                  {selectedTask.project && (
                    <Link href={projectHref(selectedTask.project)} class="badge badge-info mono">
                      {selectedTask.project}
                    </Link>
                  )}
                  {selectedTask.blocks && (
                    <Link href={conceptHref(selectedTask.blocks)} class="badge badge-warn mono">
                      blocks: {selectedTask.blocks}
                    </Link>
                  )}
                  {selectedTask.parent && (
                    <Link href={conceptHref(selectedTask.parent)} class="badge badge-neutral mono">
                      parent: {selectedTask.parent}
                    </Link>
                  )}
                  {selectedTask.due && (
                    <span class="badge badge-neutral">due: {selectedTask.due}</span>
                  )}
                  {selectedTask.lease_owner && selectedTask.lease_until && (
                    <span class="badge badge-claimed mono">
                      lease: {selectedTask.lease_owner} until{" "}
                      {formatTimestamp(selectedTask.lease_until)}
                    </span>
                  )}
                </div>

                <div style={{ borderTop: "1px solid var(--border)", paddingTop: "12px" }}>
                  <Markdown source={selectedTask.body} conceptId={selectedTask.id} />
                </div>

                {selectedTask.result && (
                  <div class="banner banner-success">
                    <strong>Answer / Result:</strong>
                    <div style={{ marginTop: "6px" }}>
                      <Markdown source={selectedTask.result} conceptId={selectedTask.id} />
                    </div>
                  </div>
                )}

                {/* Rule enforcement banners */}
                {!isFinished && isAssignedToOther && (
                  <div class="banner banner-warn">
                    Assigned to <span class="mono">{selectedTask.assignee}</span> — only the
                    assignee can claim, complete, or cancel this task.
                  </div>
                )}
                {!isFinished && !isAssignedToOther && isClaimedByOther && (
                  <div class="banner banner-warn">
                    Currently claimed by <span class="mono">{selectedTask.lease_owner}</span>.
                  </div>
                )}
                {!isFinished && !selectedTask.ready && (
                  <div class="banner banner-warn">
                    Waiting on unfinished dependencies:{" "}
                    {selectedTask.depends_on.map((dep, idx) => (
                      <span key={dep}>
                        {idx > 0 ? ", " : ""}
                        <Link href={conceptHref(dep)} class="mono">
                          {dep}
                        </Link>
                      </span>
                    ))}
                  </div>
                )}

                {/* Claim / Release / Cancel bar */}
                {!isFinished && (
                  <div
                    class="row"
                    style={{ borderTop: "1px solid var(--border)", paddingTop: "12px" }}
                  >
                    {selectedTask.state === "open" && (
                      <button
                        type="button"
                        class="btn btn-primary"
                        disabled={busy || !canClaim}
                        onClick={handleClaim}
                      >
                        Claim task
                      </button>
                    )}
                    {isClaimedByMe && (
                      <button type="button" class="btn" disabled={busy} onClick={handleRelease}>
                        Release claim
                      </button>
                    )}
                    <button
                      type="button"
                      class="btn btn-danger"
                      disabled={busy || !canCompleteOrCancel}
                      onClick={handleCancel}
                    >
                      Cancel task
                    </button>
                  </div>
                )}
              </div>

              {/* Answer form (writes result + done; follows done-only-from-claimed rule) */}
              {!isFinished && (
                <form class="card stack" onSubmit={handleAnswerSubmit}>
                  <div class="space-between">
                    <strong>Answer &amp; complete</strong>
                    <span class="muted" style={{ fontSize: "12px" }}>
                      {isClaimedByMe
                        ? "Claimed by you — ready to mark done"
                        : selectedTask.state === "open"
                          ? "Will claim first, then mark done"
                          : selectedTask.state === "blocked"
                            ? "Blocked — resolve blocking subtasks first"
                            : "Cannot complete"}
                    </span>
                  </div>
                  <div class="field" style={{ marginBottom: 0 }}>
                    <label for="task-answer-input">Result / Answer (Markdown)</label>
                    <textarea
                      id="task-answer-input"
                      class="textarea"
                      placeholder="Write your answer or decision..."
                      value={answerText}
                      disabled={
                        busy ||
                        !canCompleteOrCancel ||
                        selectedTask.state === "blocked" ||
                        !selectedTask.ready
                      }
                      onInput={(e) => setAnswerText(e.currentTarget.value)}
                    />
                  </div>
                  <div class="row">
                    <button
                      type="submit"
                      class="btn btn-success"
                      disabled={
                        busy ||
                        !canCompleteOrCancel ||
                        selectedTask.state === "blocked" ||
                        !selectedTask.ready ||
                        answerText.trim() === ""
                      }
                    >
                      {selectedTask.state === "open"
                        ? "Claim & mark done"
                        : "Submit answer & mark done"}
                    </button>
                  </div>
                </form>
              )}

              {/* Reassign + Comment */}
              <div class="grid-2">
                <form class="card stack" onSubmit={handleReassign}>
                  <strong>Reassign</strong>
                  <div class="field" style={{ marginBottom: 0 }}>
                    <label for="task-reassign-input">New assignee</label>
                    <input
                      id="task-reassign-input"
                      class="input mono"
                      list="loredesk-actors-list"
                      placeholder="human:patryk or agent:sales"
                      value={reassignTo}
                      disabled={busy || isFinished}
                      onInput={(e) => setReassignTo(e.currentTarget.value)}
                    />
                    <datalist id="loredesk-actors-list">
                      {actors.map((a) => (
                        <option key={a.id} value={a.id} />
                      ))}
                    </datalist>
                  </div>
                  <div class="row">
                    <button
                      type="submit"
                      class="btn"
                      disabled={busy || isFinished || reassignTo.trim() === ""}
                    >
                      Reassign
                    </button>
                  </div>
                </form>

                <form class="card stack" onSubmit={handleComment}>
                  <strong>Add comment</strong>
                  <div class="field" style={{ marginBottom: 0 }}>
                    <label for="task-comment-input">Comment</label>
                    <textarea
                      id="task-comment-input"
                      class="textarea"
                      style={{ minHeight: "76px" }}
                      placeholder="Leave a note for the agent or team..."
                      value={commentText}
                      disabled={busy}
                      onInput={(e) => setCommentText(e.currentTarget.value)}
                    />
                  </div>
                  <div class="row">
                    <button type="submit" class="btn" disabled={busy || commentText.trim() === ""}>
                      Post comment
                    </button>
                  </div>
                </form>
              </div>

              {/* Comments & activity */}
              <div class="card stack">
                <strong>Comments ({comments.length})</strong>
                {comments.length === 0 ? (
                  <div class="muted">No comments yet.</div>
                ) : (
                  <div>
                    {comments.map((ev) => (
                      <div key={ev.seq} class="list-item">
                        <div class="space-between muted" style={{ fontSize: "12px" }}>
                          <span class="mono">{ev.actor ?? "system"}</span>
                          <span>{formatTimestamp(ev.at)}</span>
                        </div>
                        <div>{String(ev.payload.comment ?? "")}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
