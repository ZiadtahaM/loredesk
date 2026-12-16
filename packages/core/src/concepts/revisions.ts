import type { Storage } from "../storage/types.js";
import type { ConceptState } from "./types.js";

/** Fixed key order and no undefined values, so equal states serialise identically. */
export function canonicalState(state: ConceptState): ConceptState {
  const out: ConceptState = {
    type: state.type,
    tags: [...state.tags],
    extra: state.extra,
    status: state.status,
    body: state.body,
  };
  if (state.title !== undefined) out.title = state.title;
  if (state.description !== undefined) out.description = state.description;
  if (state.resource !== undefined) out.resource = state.resource;
  if (state.timestamp !== undefined) out.timestamp = state.timestamp;
  return out;
}

export function sameState(a: ConceptState, b: ConceptState): boolean {
  return JSON.stringify(canonicalState(a)) === JSON.stringify(canonicalState(b));
}

/** Appends one revision. `null` is a tombstone: deletes are revisions too. */
export async function appendRevision(
  tx: Storage,
  conceptId: string,
  version: number,
  changeId: number,
  state: ConceptState | null,
): Promise<void> {
  await tx.run(
    "INSERT INTO concept_revisions (concept_id, version, change_id, snapshot) VALUES (?, ?, ?, ?)",
    [conceptId, version, changeId, state === null ? null : JSON.stringify(canonicalState(state))],
  );
}

/** undefined: no such revision; null: tombstone. */
export async function loadRevisionState(
  tx: Storage,
  conceptId: string,
  version: number,
): Promise<ConceptState | null | undefined> {
  const row = await tx.get<{ snapshot: string | null }>(
    "SELECT snapshot FROM concept_revisions WHERE concept_id = ? AND version = ?",
    [conceptId, version],
  );
  if (!row) return undefined;
  return row.snapshot === null ? null : (JSON.parse(row.snapshot) as ConceptState);
}
