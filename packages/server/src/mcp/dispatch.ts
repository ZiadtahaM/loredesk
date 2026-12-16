import {
  type Desk,
  LoredeskError,
  stripUndefined,
  TOOL_CONTRACTS,
  type ToolName,
} from "@loredesk/core";

function isToolName(name: string): name is ToolName {
  return Object.hasOwn(TOOL_CONTRACTS, name);
}

/**
 * Validates arguments against the shared zod contract and dispatches to core.
 * Kept strictly thin: no domain logic lives here.
 */
export async function callTool(
  desk: Desk,
  actor: string,
  name: string,
  rawArgs: unknown,
): Promise<unknown> {
  if (!isToolName(name)) {
    throw new LoredeskError("NOT_FOUND", `Unknown tool: ${name}`, { tool: name });
  }
  const args = rawArgs ?? {};

  switch (name) {
    case "orient": {
      TOOL_CONTRACTS.orient.input.parse(args);
      return desk.inbox.orient(actor);
    }
    case "search": {
      const input = TOOL_CONTRACTS.search.input.parse(args);
      return desk.search.search(stripUndefined(input));
    }
    case "read": {
      const input = TOOL_CONTRACTS.read.input.parse(args);
      return desk.changes.read(stripUndefined(input));
    }
    case "write": {
      const input = TOOL_CONTRACTS.write.input.parse(args);
      const result = await desk.changes.write(actor, stripUndefined(input));
      return {
        id: result.id,
        version: result.version,
        status: result.status,
        broken_links: result.broken_links,
      };
    }
    case "project_create": {
      const input = TOOL_CONTRACTS.project_create.input.parse(args);
      return desk.projects.projectCreate(actor, stripUndefined(input));
    }
    case "task_create": {
      const input = TOOL_CONTRACTS.task_create.input.parse(args);
      const { refs, ...rest } = input;
      return desk.tasks.taskCreate(actor, {
        ...stripUndefined(rest),
        ...(refs !== undefined ? { refs: refs.map(stripUndefined) } : {}),
      });
    }
    case "task_claim": {
      const input = TOOL_CONTRACTS.task_claim.input.parse(args);
      return desk.tasks.taskClaim(actor, stripUndefined(input));
    }
    case "task_update": {
      const input = TOOL_CONTRACTS.task_update.input.parse(args);
      const { refs_add, ...rest } = input;
      return desk.tasks.taskUpdate(actor, {
        ...stripUndefined(rest),
        ...(refs_add !== undefined ? { refs_add: refs_add.map(stripUndefined) } : {}),
      });
    }
    case "inbox": {
      const input = TOOL_CONTRACTS.inbox.input.parse(args);
      return desk.inbox.inbox(actor, stripUndefined(input));
    }
    case "scratch": {
      const input = TOOL_CONTRACTS.scratch.input.parse(args);
      return desk.scratch.scratch(actor, stripUndefined(input));
    }
  }
}
