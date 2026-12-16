import { parseActorId } from "../ids.js";
import type { Storage } from "../storage/types.js";
import type {
  ProjectState,
  TaskFields,
  TaskRef,
  TaskRollup,
  TaskState,
  TaskStateName,
} from "../tasks/types.js";

// The projects and tasks tables are projections of the versioned concept state
// (plus lease columns and the derived ready flag). Only ChangeService calls the
// writers in this file.

export interface TaskRow {
  concept_id: string;
  project_id: string | null;
  state: TaskStateName;
  assignee: string | null;
  created_by: string;
  kind: string;
  parent_id: string | null;
  blocks: string | null;
  priority: number;
  due_at: string | null;
  remind_at: string | null;
  recur: string | null;
  refs: string;
  ready: number;
  lease_owner: string | null;
  lease_until: string | null;
  result: string | null;
}

interface ProjectRow {
  concept_id: string;
  state: ProjectState["state"];
  owner: string | null;
  kinds: string;
}

export interface Lease {
  owner: string;
  until: string;
}

export async function ensureActor(tx: Storage, actor: string, at: string): Promise<void> {
  const ref = parseActorId(actor);
  // Local single-user mode: actors are created on first use.
  await tx.run("INSERT OR IGNORE INTO actors (id, kind, name, created_at) VALUES (?, ?, ?, ?)", [
    ref.id,
    ref.kind,
    ref.slug,
    at,
  ]);
}

export async function loadTaskRow(db: Storage, id: string): Promise<TaskRow | undefined> {
  return db.get<TaskRow>("SELECT * FROM tasks WHERE concept_id = ?", [id]);
}

export async function loadDependencies(_db: Storage, _id: string): Promise<string[]> {
  // task_deps arrives with dependencies (T2.6).
  return [];
}

export function taskStateFromRow(row: TaskRow, dependsOn: string[]): TaskState {
  const task: TaskState = {
    kind: row.kind,
    state: row.state,
    created_by: row.created_by,
    depends_on: dependsOn,
    priority: row.priority,
    refs: JSON.parse(row.refs) as TaskRef[],
  };
  if (row.assignee !== null) task.assignee = row.assignee;
  if (row.project_id !== null) task.project = row.project_id;
  if (row.parent_id !== null) task.parent = row.parent_id;
  if (row.blocks !== null) task.blocks = row.blocks;
  if (row.due_at !== null) task.due = row.due_at;
  if (row.remind_at !== null) task.remind_at = row.remind_at;
  if (row.recur !== null) task.recur = row.recur;
  if (row.result !== null) task.result = row.result;
  return task;
}

export async function loadStructured(
  db: Storage,
  id: string,
): Promise<{ project?: ProjectState; task?: TaskState }> {
  const out: { project?: ProjectState; task?: TaskState } = {};
  const project = await db.get<ProjectRow>("SELECT * FROM projects WHERE concept_id = ?", [id]);
  if (project) {
    out.project = { state: project.state, kinds: JSON.parse(project.kinds) as string[] };
    if (project.owner !== null) out.project.owner = project.owner;
  }
  const task = await loadTaskRow(db, id);
  if (task) out.task = taskStateFromRow(task, await loadDependencies(db, id));
  return out;
}

/** A claim whose lease ran out (or was lost in a revert) counts as open. */
export function leaseLive(row: Pick<TaskRow, "state" | "lease_until">, now: string): boolean {
  return row.state === "claimed" && row.lease_until !== null && row.lease_until > now;
}

/** Computes child state counts and percent done; undefined when there are no children. */
export function computeTaskRollup(states: readonly TaskStateName[]): TaskRollup | undefined {
  if (states.length === 0) return undefined;
  const by_state: Record<TaskStateName, number> = {
    open: 0,
    claimed: 0,
    blocked: 0,
    done: 0,
    cancelled: 0,
  };
  for (const state of states) by_state[state]++;
  const active = states.length - by_state.cancelled;
  // ASSUMPTION: when every child is cancelled (0 non-cancelled), percent_done is 100
  // because no work remains and the parent auto-completes.
  const percent_done = active === 0 ? 100 : Math.round((by_state.done / active) * 100);
  return { total: states.length, by_state, percent_done };
}

/** README TaskFields for the current state: adds ready, lease and roll-up. */
export async function currentTaskFields(
  db: Storage,
  id: string,
  task: TaskState,
  now: string,
): Promise<TaskFields> {
  const row = await loadTaskRow(db, id);
  const fields: TaskFields = { ...task, ready: row ? row.ready === 1 : true };
  if (row && row.state === "claimed") {
    if (leaseLive(row, now) && row.lease_owner !== null && row.lease_until !== null) {
      fields.lease_owner = row.lease_owner;
      fields.lease_until = row.lease_until;
    } else {
      fields.state = "open"; // expiry check on every read path
    }
  }
  const childRows = await db.all<Pick<TaskRow, "state" | "lease_until">>(
    "SELECT state, lease_until FROM tasks WHERE parent_id = ?",
    [id],
  );
  const rollup = computeTaskRollup(
    childRows.map((c) => (c.state === "claimed" && !leaseLive(c, now) ? "open" : c.state)),
  );
  if (rollup) fields.children = rollup;
  return fields;
}

export async function syncProject(
  tx: Storage,
  id: string,
  project: ProjectState | undefined,
  at: string,
): Promise<void> {
  if (!project) {
    await tx.run("DELETE FROM projects WHERE concept_id = ?", [id]);
    return;
  }
  if (project.owner !== undefined) await ensureActor(tx, project.owner, at);
  await tx.run(
    `INSERT INTO projects (concept_id, state, owner, kinds) VALUES (?, ?, ?, ?)
     ON CONFLICT(concept_id) DO UPDATE SET state = excluded.state, owner = excluded.owner,
       kinds = excluded.kinds`,
    [id, project.state, project.owner ?? null, JSON.stringify(project.kinds)],
  );
}

/**
 * Writes the tasks row for a task state. lease: undefined keeps the current
 * lease, null clears it. A task that is not claimed never holds a lease.
 */
export async function syncTask(
  tx: Storage,
  id: string,
  task: TaskState | undefined,
  lease: Lease | null | undefined,
  at: string,
): Promise<void> {
  if (!task) {
    await tx.run("DELETE FROM tasks WHERE concept_id = ?", [id]);
    return;
  }
  await ensureActor(tx, task.created_by, at);
  if (task.assignee !== undefined) await ensureActor(tx, task.assignee, at);
  const existing = await loadTaskRow(tx, id);
  let owner: string | null = null;
  let until: string | null = null;
  if (task.state === "claimed") {
    if (lease) {
      owner = lease.owner;
      until = lease.until;
    } else if (lease === undefined && existing) {
      owner = existing.lease_owner;
      until = existing.lease_until;
    }
  }
  if (owner !== null) await ensureActor(tx, owner, at);
  await tx.run(
    `INSERT INTO tasks (concept_id, project_id, state, assignee, created_by, kind, parent_id, blocks,
       priority, due_at, remind_at, recur, refs, lease_owner, lease_until, result)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(concept_id) DO UPDATE SET project_id = excluded.project_id, state = excluded.state,
       assignee = excluded.assignee, created_by = excluded.created_by, kind = excluded.kind,
       parent_id = excluded.parent_id, blocks = excluded.blocks, priority = excluded.priority,
       due_at = excluded.due_at, remind_at = excluded.remind_at, recur = excluded.recur,
       refs = excluded.refs, lease_owner = excluded.lease_owner, lease_until = excluded.lease_until,
       result = excluded.result`,
    [
      id,
      task.project ?? null,
      task.state,
      task.assignee ?? null,
      task.created_by,
      task.kind,
      task.parent ?? null,
      task.blocks ?? null,
      task.priority,
      task.due ?? null,
      task.remind_at ?? null,
      task.recur ?? null,
      JSON.stringify(task.refs),
      owner,
      until,
      task.result ?? null,
    ],
  );
}

/** Lease changes are operational: they do not create a revision. */
export async function setLease(
  tx: Storage,
  id: string,
  lease: Lease | null,
  at: string,
): Promise<void> {
  if (lease) await ensureActor(tx, lease.owner, at);
  await tx.run("UPDATE tasks SET lease_owner = ?, lease_until = ? WHERE concept_id = ?", [
    lease?.owner ?? null,
    lease?.until ?? null,
    id,
  ]);
}
