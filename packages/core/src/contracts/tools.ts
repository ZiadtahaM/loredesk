import { z } from "zod";
import { MAX_INBOX_LIMIT } from "../tasks/inbox-service.js";
import { MAX_LEASE_SECONDS } from "../tasks/task-service.js";
import {
  ConceptSchema,
  ConceptStatusSchema,
  InboxEventSchema,
  OrientSectionSchema,
  RecentChangeSchema,
  ScratchKeySummarySchema,
  ScratchOpSchema,
  ScratchUsageSchema,
  SearchHitSchema,
  TaskFieldsSchema,
  TaskRefSchema,
  TaskStateNameSchema,
  TaskSummarySchema,
} from "./common.js";

// --- 1. orient ---

export const OrientInputSchema = z.object({});

export const OrientOutputSchema = z.object({
  actor: z.string(),
  sections: z.array(OrientSectionSchema),
  my_open_tasks: z.array(TaskSummarySchema),
  inbox_cursor: z.number().int().nonnegative(),
  recent_changes: z.array(RecentChangeSchema),
});

// --- 2. search ---

export const SearchInputSchema = z.object({
  query: z.string().describe("Full-text search query"),
  type: z.string().optional().describe("Filter by OKF concept type"),
  tags: z.array(z.string()).optional().describe("Require all listed tags"),
  under: z.string().optional().describe("Limit to concepts under a folder prefix"),
  include_drafts: z.boolean().optional().describe("Include draft concepts (default false)"),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .describe("Max hits to return (default 10, max 50)"),
  as_of: z
    .string()
    .optional()
    .describe("Read history as of a change id (c-193), tag name, or ISO date"),
});

export const SearchOutputSchema = z.object({
  hits: z.array(SearchHitSchema),
});

// --- 3. read ---

export const ReadInputSchema = z.object({
  ids: z.array(z.string()).max(20).describe("Concept ids to read (max 20)"),
  with_backlinks: z.boolean().optional().describe("Include inbound link ids for each concept"),
  as_of: z
    .string()
    .optional()
    .describe("Read history as of a change id (c-193), tag name, or ISO date"),
});

export const ReadOutputSchema = z.object({
  concepts: z.array(ConceptSchema),
  missing: z.array(z.string()),
});

// --- 4. write ---

export const WriteInputSchema = z.object({
  id: z.string().describe("Concept id (lowercase path without .md, e.g. 'company/pricing')"),
  type: z.string().min(1).describe("OKF concept type (required by OKF)"),
  body: z.string().describe("Markdown body"),
  title: z.string().optional().describe("Concept title"),
  description: z.string().optional().describe("Short one-line summary"),
  resource: z.string().optional().describe("External URI associated with the concept"),
  tags: z.array(z.string()).optional().describe("Tags for categorisation"),
  extra: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("Additional OKF frontmatter keys preserved verbatim"),
  status: ConceptStatusSchema.optional().describe("Concept status: draft, published, or archived"),
  expected_version: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("Omit to create; required current version to update"),
  log: z.string().optional().describe("One-line change note for log.md"),
});

export const WriteOutputSchema = z.object({
  id: z.string(),
  version: z.number().int().min(1),
  status: ConceptStatusSchema,
  broken_links: z.array(z.string()),
});

// --- 5. project_create ---

export const ProjectCreateInputSchema = z.object({
  slug: z.string().describe("Project slug; creates concept id projects/<slug>"),
  title: z.string().describe("Project title"),
  goal: z.string().describe("Markdown body describing the project goal"),
  owner: z.string().optional().describe("Owner actor id (agent:* or human:*)"),
  tags: z.array(z.string()).optional().describe("Project tags"),
  kinds: z
    .array(z.string())
    .optional()
    .describe("Ordered task hierarchy, highest rank first (default ['task'])"),
});

export const ProjectCreateOutputSchema = z.object({
  id: z.string(),
  version: z.number().int().min(1),
});

// --- 6. task_create ---

export const TaskCreateInputSchema = z.object({
  title: z.string().describe("Task title"),
  body: z.string().describe("What needs doing, with relative Markdown links to context"),
  assignee: z
    .string()
    .optional()
    .describe("Assignee actor id ('agent:*' or 'human:*'); omit for anyone"),
  project: z.string().optional().describe("Project concept id (projects/<slug>)"),
  kind: z.string().optional().describe("Task kind from the project's hierarchy"),
  parent: z.string().optional().describe("Parent task id (its kind must rank higher)"),
  depends_on: z
    .array(z.string())
    .optional()
    .describe("Task ids that must finish before this task is ready"),
  blocks: z
    .string()
    .optional()
    .describe("Task id waiting for this task's answer (goes to blocked)"),
  refs: z.array(TaskRefSchema).optional().describe("External references (PR, branch, commit, doc)"),
  priority: z
    .number()
    .int()
    .min(0)
    .max(3)
    .optional()
    .describe("Priority: 0 urgent, 1 high, 2 normal, 3 low"),
  due: z.string().optional().describe("Due date (ISO 8601 date or timestamp)"),
  tags: z.array(z.string()).optional().describe("Task tags"),
  remind_at: z.string().optional().describe("Reminder timestamp (v0.2)"),
  recur: z.string().optional().describe("RRULE recurrence specification (v0.2)"),
});

export const TaskCreateOutputSchema = z.object({
  id: z.string(),
  state: z.literal("open"),
  ready: z.boolean(),
  blocked_parent: z.string().optional(),
});

// --- 7. task_claim ---

export const TaskClaimInputSchema = z.object({
  id: z.string().optional().describe("Explicit task id; omit to claim the next best ready task"),
  project: z.string().optional().describe("Limit queue selection to one project"),
  kind: z.string().optional().describe("Limit queue selection to one task kind (e.g. 'task')"),
  lease_seconds: z
    .number()
    .int()
    .min(1)
    .max(MAX_LEASE_SECONDS)
    .optional()
    .describe("Lease duration in seconds (default 900, max 7200)"),
});

export const TaskClaimOutputSchema = z.object({
  task: ConceptSchema.extend({ task: TaskFieldsSchema }),
  context: z.array(ConceptSchema),
  scratch: z.record(z.string(), z.unknown()),
});

// --- 8. task_update ---

export const TaskUpdateInputSchema = z.object({
  id: z.string().describe("Task concept id"),
  state: z
    .enum(["open", "done", "cancelled"])
    .optional()
    .describe("Target state ('open' releases a claimed task)"),
  result: z
    .string()
    .optional()
    .describe("Markdown outcome or answer (required when state = 'done')"),
  comment: z.string().optional().describe("Comment appended as a task.commented event"),
  reassign: z.string().optional().describe("New assignee actor id"),
  parent: z.string().nullable().optional().describe("New parent task id, or null to detach"),
  depends_on_add: z.array(z.string()).optional().describe("Task ids to add as dependencies"),
  depends_on_remove: z
    .array(z.string())
    .optional()
    .describe("Task ids to remove from dependencies"),
  refs_add: z.array(TaskRefSchema).optional().describe("External references to append"),
  extend_lease_seconds: z
    .number()
    .int()
    .min(1)
    .max(MAX_LEASE_SECONDS)
    .optional()
    .describe("Seconds to extend the active lease (capped at 7200s from now)"),
});

export const TaskUpdateOutputSchema = z.object({
  id: z.string(),
  state: TaskStateNameSchema,
  unblocked_parent: z.string().optional(),
});

// --- 9. inbox ---

export const InboxInputSchema = z.object({
  since: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe("Event cursor from orient or a previous inbox call"),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_INBOX_LIMIT)
    .optional()
    .describe("Maximum events to return (default 50, max 200)"),
});

export const InboxOutputSchema = z.object({
  events: z.array(InboxEventSchema),
  next_cursor: z.number().int().nonnegative(),
});

// --- 10. scratch ---

export const ScratchInputSchema = z.object({
  op: ScratchOpSchema.describe("Operation: get, set, list, or delete"),
  key: z.string().optional().describe("Entry key (required for get, set, delete)"),
  value: z.unknown().optional().describe("JSON-serialisable value (required for set)"),
  ttl: z
    .string()
    .optional()
    .describe("Duration such as '2d', '12h', '30m' (agent scope only; default 7d)"),
  task: z.string().optional().describe("Task id to switch from agent scope to task scope"),
});

export const ScratchOutputSchema = z.object({
  key: z.string().optional(),
  value: z.unknown().optional(),
  expires_at: z.string().optional(),
  keys: z.array(ScratchKeySummarySchema).optional(),
  usage: ScratchUsageSchema,
});

// --- Tool registry & MCP JSON Schema generation ---

export const TOOL_NAMES = [
  "orient",
  "search",
  "read",
  "write",
  "project_create",
  "task_create",
  "task_claim",
  "task_update",
  "inbox",
  "scratch",
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

export interface ToolContract<
  TInput extends z.ZodType = z.ZodType,
  TOutput extends z.ZodType = z.ZodType,
> {
  readonly name: ToolName;
  readonly description: string;
  readonly input: TInput;
  readonly output: TOutput;
}

export const TOOL_CONTRACTS = {
  orient: {
    name: "orient",
    description:
      "Start here. Returns top-level knowledge sections with counts, your open/claimed tasks, inbox cursor, and recent changes.",
    input: OrientInputSchema,
    output: OrientOutputSchema,
  },
  search: {
    name: "search",
    description:
      "Search knowledge concepts (word + trigram lexical fusion). Supports type, tags, folder prefix, drafts, and as_of time travel.",
    input: SearchInputSchema,
    output: SearchOutputSchema,
  },
  read: {
    name: "read",
    description:
      "Read up to 20 concepts by id with optional backlinks and as_of time travel. Missing ids are reported separately.",
    input: ReadInputSchema,
    output: ReadOutputSchema,
  },
  write: {
    name: "write",
    description:
      "Create or update a knowledge concept. Omit expected_version to create; pass current version to update. Use project_create/task_create for projects and tasks.",
    input: WriteInputSchema,
    output: WriteOutputSchema,
  },
  project_create: {
    name: "project_create",
    description:
      "Create a project concept under projects/<slug> with an optional ordered task kind hierarchy.",
    input: ProjectCreateInputSchema,
    output: ProjectCreateOutputSchema,
  },
  task_create: {
    name: "task_create",
    description:
      "Create a task assigned to an agent, human, or anyone. Supports project hierarchy (parent/kind), dependencies (depends_on), and blocking (blocks).",
    input: TaskCreateInputSchema,
    output: TaskCreateOutputSchema,
  },
  task_claim: {
    name: "task_claim",
    description:
      "Atomically claim a specific ready task or the next best ready task in your queue, returning the task, linked context concepts, and your task-scoped scratchpad.",
    input: TaskClaimInputSchema,
    output: TaskClaimOutputSchema,
  },
  task_update: {
    name: "task_update",
    description:
      "Update a task: release (open), complete (done with required result), cancel, comment, reassign, reparent, edit dependencies, add refs, or extend lease.",
    input: TaskUpdateInputSchema,
    output: TaskUpdateOutputSchema,
  },
  inbox: {
    name: "inbox",
    description:
      "Read new events relevant to you (assigned tasks, created tasks, unblocked tasks, comments, expired leases) since a cursor.",
    input: InboxInputSchema,
    output: InboxOutputSchema,
  },
  scratch: {
    name: "scratch",
    description:
      "Private, unversioned short-term memory per actor (agent scope with TTL or task scope returned on task_claim).",
    input: ScratchInputSchema,
    output: ScratchOutputSchema,
  },
} as const satisfies Record<ToolName, ToolContract>;

export type ToolInput<T extends ToolName> = z.infer<(typeof TOOL_CONTRACTS)[T]["input"]>;
export type ToolOutput<T extends ToolName> = z.infer<(typeof TOOL_CONTRACTS)[T]["output"]>;

export interface McpJsonSchema extends Record<string, unknown> {
  type: "object";
  properties?: Record<string, unknown>;
  required?: string[];
}

export interface McpToolDefinition {
  name: ToolName;
  description: string;
  inputSchema: McpJsonSchema;
}

/** Converts a zod object schema into an MCP-compatible JSON Schema (draft 2020-12). */
export function toMcpJsonSchema(schema: z.ZodType): McpJsonSchema {
  const raw = z.toJSONSchema(schema, { target: "draft-2020-12" }) as Record<string, unknown>;
  const { $schema: _ignored, ...rest } = raw;
  return rest as McpJsonSchema;
}

/** Generates the ordered list of all 10 MCP tool definitions and their JSON Schemas. */
export function generateMcpTools(): McpToolDefinition[] {
  return TOOL_NAMES.map((name) => {
    const contract = TOOL_CONTRACTS[name];
    return {
      name: contract.name,
      description: contract.description,
      inputSchema: toMcpJsonSchema(contract.input),
    };
  });
}
