import type { ChangeService } from "../concepts/change-service.js";
import { LoredeskError } from "../errors.js";
import { parseActorId, projectId } from "../ids.js";
import { DEFAULT_KINDS, type ProjectCreateInput, type ProjectCreateResult } from "./types.js";

const KIND = /^[a-z][a-z0-9_-]*$/;

/** Throws INVALID_KIND unless kinds is a non-empty list of unique slugs. */
export function validateKinds(kinds: readonly string[]): void {
  if (kinds.length === 0 || kinds.length > 10) {
    throw new LoredeskError("INVALID_KIND", "kinds must list 1-10 kinds", { kinds });
  }
  for (const kind of kinds) {
    if (!KIND.test(kind) || kind.length > 40) {
      throw new LoredeskError("INVALID_KIND", `Kind '${kind}' must match [a-z][a-z0-9_-]*`, {
        kinds,
      });
    }
  }
  if (new Set(kinds).size !== kinds.length) {
    throw new LoredeskError("INVALID_KIND", "kinds must be unique", { kinds });
  }
}

/** Projects are concepts of type Project with structured fields in the projects table. */
export class ProjectService {
  readonly #changes: ChangeService;

  constructor(options: { changes: ChangeService }) {
    this.#changes = options.changes;
  }

  async projectCreate(actor: string, input: ProjectCreateInput): Promise<ProjectCreateResult> {
    const id = projectId(input.slug);
    const kinds = input.kinds ?? [...DEFAULT_KINDS];
    validateKinds(kinds);
    if (input.owner !== undefined) parseActorId(input.owner);
    return this.#changes.transact(actor, "task", `create project ${id}`, async (scope) => {
      const existing = await scope.load(id);
      if (existing) {
        // ASSUMPTION: like write without expected_version, creating an existing project conflicts.
        throw new LoredeskError("VERSION_CONFLICT", `${id} already exists`, {
          id,
          current_version: existing.row.version,
        });
      }
      const project: { state: "active"; kinds: string[]; owner?: string } = {
        state: "active",
        kinds,
      };
      if (input.owner !== undefined) project.owner = input.owner;
      const version = await scope.put(id, {
        type: "Project",
        title: input.title,
        tags: input.tags ?? [],
        extra: {},
        status: "published",
        body: input.goal,
        project,
      });
      await scope.event("project.created", id, {
        title: input.title,
        kinds,
        owner: input.owner ?? null,
      });
      return { id, version };
    });
  }
}
