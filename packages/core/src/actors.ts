import { createHash, randomBytes } from "node:crypto";
import type { Clock } from "./clock.js";
import { type ActorKind, parseActorId } from "./ids.js";
import type { Storage } from "./storage/types.js";

export interface ActorRecord {
  id: string;
  kind: ActorKind;
  name: string;
  has_token: boolean;
  created_at: string;
}

export interface AddActorOptions {
  name?: string;
  /** Generate and store a new bearer token hash; the plaintext token is returned once. */
  withToken?: boolean;
}

export interface AddActorResult extends ActorRecord {
  /** Plaintext bearer token (only returned when withToken is true). */
  token?: string;
}

/** Hashes a bearer token using SHA-256 hex (never store plaintext tokens). */
export function hashActorToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Generates a random opaque bearer token prefixed with `ld_`. */
export function generateActorToken(): string {
  return `ld_${randomBytes(24).toString("base64url")}`;
}

/**
 * Manages actor registration and bearer token lookup.
 */
export class ActorService {
  readonly #storage: Storage;
  readonly #clock: Clock;

  constructor(options: { storage: Storage; clock: Clock }) {
    this.#storage = options.storage;
    this.#clock = options.clock;
  }

  /**
   * Registers an actor (or updates its name / rotates its token if it already exists).
   */
  async addActor(id: string, options: AddActorOptions = {}): Promise<AddActorResult> {
    const ref = parseActorId(id);
    const name = options.name ?? ref.slug;
    const now = this.#clock.now();
    const token = options.withToken ? generateActorToken() : undefined;
    const tokenHash = token !== undefined ? hashActorToken(token) : null;

    return this.#storage.transaction(async (tx) => {
      const existing = await tx.get<{
        id: string;
        kind: ActorKind;
        name: string;
        token_hash: string | null;
        created_at: string;
      }>("SELECT id, kind, name, token_hash, created_at FROM actors WHERE id = ?", [ref.id]);

      if (!existing) {
        await tx.run(
          "INSERT INTO actors (id, kind, name, token_hash, created_at) VALUES (?, ?, ?, ?, ?)",
          [ref.id, ref.kind, name, tokenHash, now],
        );
        const result: AddActorResult = {
          id: ref.id,
          kind: ref.kind,
          name,
          has_token: tokenHash !== null,
          created_at: now,
        };
        if (token !== undefined) result.token = token;
        return result;
      }

      const nextName = options.name ?? existing.name;
      const nextTokenHash = tokenHash ?? existing.token_hash;
      await tx.run("UPDATE actors SET name = ?, token_hash = ? WHERE id = ?", [
        nextName,
        nextTokenHash,
        ref.id,
      ]);
      const result: AddActorResult = {
        id: existing.id,
        kind: existing.kind,
        name: nextName,
        has_token: nextTokenHash !== null,
        created_at: existing.created_at,
      };
      if (token !== undefined) result.token = token;
      return result;
    });
  }

  /** Resolves a plaintext bearer token to its actor id, or undefined if unknown. */
  async resolveToken(token: string): Promise<string | undefined> {
    if (token.trim() === "") return undefined;
    const hash = hashActorToken(token);
    const row = await this.#storage.get<{ id: string }>(
      "SELECT id FROM actors WHERE token_hash = ?",
      [hash],
    );
    return row?.id;
  }

  /** Lists all registered actors, ordered by id. */
  async listActors(): Promise<ActorRecord[]> {
    const rows = await this.#storage.all<{
      id: string;
      kind: ActorKind;
      name: string;
      token_hash: string | null;
      created_at: string;
    }>("SELECT id, kind, name, token_hash, created_at FROM actors ORDER BY id");
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      name: row.name,
      has_token: row.token_hash !== null,
      created_at: row.created_at,
    }));
  }
}
