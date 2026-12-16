import type { Clock } from "../clock.js";
import { LoredeskError } from "../errors.js";
import type { ConceptStatus } from "../frontmatter.js";
import { formatChangeId, parseActorId, validateConceptId } from "../ids.js";
import { extractLinks } from "../links.js";
import { indexConcept } from "../search/fts-index.js";
import type { Storage } from "../storage/types.js";
import { appendRevision, sameState } from "./revisions.js";
import type {
  Concept,
  ConceptState,
  ReadInput,
  ReadResult,
  WriteInput,
  WriteResult,
} from "./types.js";

export type ChangeKind = "write" | "import" | "revert" | "sleep" | "task";

interface ConceptRow {
  id: string;
  type: string;
  title: string | null;
  description: string | null;
  resource: string | null;
  tags: string;
  timestamp: string | null;
  extra: string;
  body: string;
  status: ConceptStatus;
  author: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

interface ChangeContext {
  id: number;
  actor: string;
  at: string;
}

export function stateFromRow(row: ConceptRow): ConceptState {
  const state: ConceptState = {
    type: row.type,
    tags: JSON.parse(row.tags) as string[],
    extra: JSON.parse(row.extra) as Record<string, unknown>,
    status: row.status,
    body: row.body,
  };
  if (row.title !== null) state.title = row.title;
  if (row.description !== null) state.description = row.description;
  if (row.resource !== null) state.resource = row.resource;
  if (row.timestamp !== null) state.timestamp = row.timestamp;
  return state;
}

export function conceptFromState(
  id: string,
  state: ConceptState,
  meta: { author: string | null; version: number; updated_at: string },
  links: string[],
): Concept {
  const concept: Concept = {
    id,
    type: state.type,
    tags: state.tags,
    extra: state.extra,
    body: state.body,
    status: state.status,
    version: meta.version,
    updated_at: meta.updated_at,
    links,
  };
  if (state.title !== undefined) concept.title = state.title;
  if (state.description !== undefined) concept.description = state.description;
  if (state.resource !== undefined) concept.resource = state.resource;
  if (state.timestamp !== undefined) concept.timestamp = state.timestamp;
  if (meta.author !== null) concept.author = meta.author;
  return concept;
}

function uniqueInOrder(values: Iterable<string>): string[] {
  return [...new Set(values)];
}

/**
 * The only writer of concepts, concept_revisions, changes, links, the FTS index
 * and events. Every mutation is one transaction that records a change.
 */
export class ChangeService {
  readonly #storage: Storage;
  readonly #clock: Clock;

  constructor(options: { storage: Storage; clock: Clock }) {
    this.#storage = options.storage;
    this.#clock = options.clock;
  }

  /** Create (no expected_version) or update (expected_version = current) a concept. */
  async write(actor: string, input: WriteInput): Promise<WriteResult> {
    // Input shapes are validated by the zod contracts; core checks domain rules.
    validateConceptId(input.id);
    parseActorId(actor);
    return this.#storage.transaction(async (tx) => {
      const current = await getRow(tx, input.id);
      if (current && input.expected_version !== current.version) {
        throw new LoredeskError(
          "VERSION_CONFLICT",
          input.expected_version === undefined
            ? `${input.id} already exists; pass expected_version to update it`
            : `${input.id} is at version ${current.version}, not ${input.expected_version}`,
          { id: input.id, current_version: current.version },
        );
      }
      if (!current && input.expected_version !== undefined) {
        // ASSUMPTION: updating a concept that does not exist (never created or deleted)
        // is a conflict, not an implicit create: the caller's view is stale.
        throw new LoredeskError("VERSION_CONFLICT", `${input.id} does not exist`, {
          id: input.id,
          current_version: null,
        });
      }
      const previous = current ? stateFromRow(current) : undefined;
      // ASSUMPTION: on update, omitted optional fields keep their current values
      // (patch semantics); type and body are always given. New concepts are published.
      const next: ConceptState = {
        type: input.type,
        tags: input.tags ?? previous?.tags ?? [],
        extra: input.extra ?? previous?.extra ?? {},
        status: input.status ?? previous?.status ?? "published",
        body: input.body,
      };
      for (const key of ["title", "description", "resource"] as const) {
        const value = input[key] ?? previous?.[key];
        if (value !== undefined) next[key] = value;
      }
      if (previous?.timestamp !== undefined) next.timestamp = previous.timestamp;

      if (current && previous && sameState(previous, next)) {
        // ASSUMPTION: a write that changes nothing creates no change and no version.
        const change = await tx.get<{ change_id: number }>(
          "SELECT change_id FROM concept_revisions WHERE concept_id = ? AND version = ?",
          [input.id, current.version],
        );
        return {
          id: input.id,
          version: current.version,
          status: current.status,
          broken_links: await brokenLinks(tx, input.id),
          change: formatChangeId(change?.change_id ?? 0),
        };
      }

      const change = await openChange(tx, this.#clock, actor, "write", input.log ?? null, null);
      const version = await putConcept(tx, change, input.id, next, current);
      return {
        id: input.id,
        version,
        status: next.status,
        broken_links: await brokenLinks(tx, input.id),
        change: formatChangeId(change.id),
      };
    });
  }

  /** Reads concepts by id. Unknown or deleted ids are listed in `missing`. */
  async read(input: ReadInput): Promise<ReadResult> {
    const ids = uniqueInOrder(input.ids);
    const concepts: Concept[] = [];
    const missing: string[] = [];
    for (const id of ids) {
      const row = await getRow(this.#storage, id);
      if (!row) {
        missing.push(id);
        continue;
      }
      const links = await this.#storage.all<{ dst: string }>(
        "SELECT dst FROM links WHERE src = ? ORDER BY rowid",
        [id],
      );
      const concept = conceptFromState(
        id,
        stateFromRow(row),
        row,
        uniqueInOrder(links.map((l) => l.dst)),
      );
      if (input.with_backlinks) {
        const back = await this.#storage.all<{ src: string }>(
          "SELECT DISTINCT src FROM links WHERE dst = ? ORDER BY src",
          [id],
        );
        concept.backlinks = back.map((b) => b.src);
      }
      concepts.push(concept);
    }
    return { concepts, missing };
  }
}

async function getRow(db: Storage, id: string): Promise<ConceptRow | undefined> {
  return db.get<ConceptRow>("SELECT * FROM concepts WHERE id = ?", [id]);
}

async function ensureActor(tx: Storage, actor: string, at: string): Promise<void> {
  const ref = parseActorId(actor);
  // Local single-user mode: actors are created on first use.
  await tx.run("INSERT OR IGNORE INTO actors (id, kind, name, created_at) VALUES (?, ?, ?, ?)", [
    ref.id,
    ref.kind,
    ref.slug,
    at,
  ]);
}

export async function openChange(
  tx: Storage,
  clock: Clock,
  actor: string,
  kind: ChangeKind,
  message: string | null,
  reverts: number | null,
): Promise<ChangeContext> {
  const at = clock.now();
  await ensureActor(tx, actor, at);
  const { lastInsertRowid } = await tx.run(
    "INSERT INTO changes (at, actor, kind, message, reverts) VALUES (?, ?, ?, ?, ?)",
    [at, actor, kind, message, reverts],
  );
  return { id: lastInsertRowid, actor, at };
}

async function appendEvent(
  tx: Storage,
  change: ChangeContext,
  kind: string,
  conceptId: string | null,
  payload: Record<string, unknown>,
): Promise<void> {
  await tx.run("INSERT INTO events (at, actor, kind, concept_id, payload) VALUES (?, ?, ?, ?, ?)", [
    change.at,
    change.actor,
    kind,
    conceptId,
    JSON.stringify(payload),
  ]);
}

/**
 * Writes one concept state (or a tombstone) inside an open change: revision,
 * concepts row, links, FTS and events. Returns the new version.
 */
export async function putConcept(
  tx: Storage,
  change: ChangeContext,
  id: string,
  next: ConceptState | null,
  current: ConceptRow | undefined,
): Promise<number> {
  let version: number;
  if (current) version = current.version + 1;
  else {
    const max = await tx.get<{ v: number | null }>(
      "SELECT MAX(version) AS v FROM concept_revisions WHERE concept_id = ?",
      [id],
    );
    version = (max?.v ?? 0) + 1;
  }
  await appendRevision(tx, id, version, change.id, next);

  if (next === null) {
    await tx.run("DELETE FROM concepts WHERE id = ?", [id]); // links cascade
    await indexConcept(tx, id, null);
    await appendEvent(tx, change, "concept.written", id, {
      change: formatChangeId(change.id),
      version,
      deleted: true,
    });
    return version;
  }

  await tx.run(
    `INSERT INTO concepts (id, type, title, description, resource, tags, timestamp, extra, body,
       status, author, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET type = excluded.type, title = excluded.title,
       description = excluded.description, resource = excluded.resource, tags = excluded.tags,
       timestamp = excluded.timestamp, extra = excluded.extra, body = excluded.body,
       status = excluded.status, author = excluded.author, version = excluded.version,
       updated_at = excluded.updated_at`,
    [
      id,
      next.type,
      next.title ?? null,
      next.description ?? null,
      next.resource ?? null,
      JSON.stringify(next.tags),
      next.timestamp ?? null,
      JSON.stringify(next.extra),
      next.body,
      next.status,
      change.actor,
      version,
      change.at,
      change.at,
    ],
  );

  await tx.run("DELETE FROM links WHERE src = ?", [id]);
  for (const link of extractLinks(next.body, id)) {
    await tx.run("INSERT OR IGNORE INTO links (src, dst, label) VALUES (?, ?, ?)", [
      id,
      link.dst,
      link.label,
    ]);
  }
  await indexConcept(tx, id, next);

  await appendEvent(tx, change, "concept.written", id, {
    change: formatChangeId(change.id),
    version,
    status: next.status,
  });
  if (current && current.status !== next.status) {
    await appendEvent(tx, change, "concept.status_changed", id, {
      change: formatChangeId(change.id),
      from: current.status,
      to: next.status,
    });
  }
  return version;
}

async function brokenLinks(tx: Storage, id: string): Promise<string[]> {
  const rows = await tx.all<{ dst: string }>(
    `SELECT DISTINCT l.dst FROM links l LEFT JOIN concepts c ON c.id = l.dst
     WHERE l.src = ? AND c.id IS NULL ORDER BY l.rowid`,
    [id],
  );
  return rows.map((r) => r.dst);
}
