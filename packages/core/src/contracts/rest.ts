import { z } from "zod";
import { DEFAULT_GRAPH_LIMIT, MAX_GRAPH_LIMIT, MAX_LOCAL_DEPTH } from "../graph/graph-service.js";
import {
  ConceptStatusSchema,
  ProjectStateNameSchema,
  TaskRollupSchema,
  TaskStateNameSchema,
} from "./common.js";
import { TaskUpdateInputSchema, WriteInputSchema } from "./tools.js";

/** PUT /api/v1/concepts/{id} request body (id comes from URL path; expected_version may also come from If-Match). */
export const RestWriteBodySchema = WriteInputSchema.omit({ id: true });

/** PATCH /api/v1/tasks/{id} request body (id comes from URL path). */
export const RestTaskUpdateBodySchema = TaskUpdateInputSchema.omit({ id: true });

export const HistoryEntrySchema = z.object({
  version: z.number().int().min(1),
  change: z.string(),
  at: z.string(),
  actor: z.string().optional(),
  kind: z.string(),
  message: z.string().optional(),
  deleted: z.boolean(),
  status: ConceptStatusSchema.optional(),
  title: z.string().optional(),
});

export const ConceptHistoryOutputSchema = z.object({
  id: z.string(),
  revisions: z.array(HistoryEntrySchema),
});

export const FieldChangeSchema = z.object({
  field: z.string(),
  from: z.unknown().optional(),
  to: z.unknown().optional(),
});

export const DiffOutputSchema = z.object({
  id: z.string(),
  from: z.number().int().min(1),
  to: z.number().int().min(1),
  frontmatter: z.array(FieldChangeSchema),
  patch: z.string(),
});

export const ChangeKindSchema = z.enum(["write", "import", "revert", "sleep", "task"]);

export const ChangeSummarySchema = z.object({
  id: z.string(),
  at: z.string(),
  actor: z.string().optional(),
  kind: ChangeKindSchema,
  message: z.string().optional(),
  reverts: z.string().optional(),
});

export const ListChangesQuerySchema = z.object({
  actor: z.string().optional(),
  kind: ChangeKindSchema.optional(),
  before: z.string().optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

export const ListChangesOutputSchema = z.object({
  changes: z.array(ChangeSummarySchema),
  next_cursor: z.string().optional(),
});

export const RevertInputSchema = z.object({
  log: z.string().optional(),
});

export const RevertOutputSchema = z.object({
  change: z.string().optional(),
  reverted: z.array(
    z.object({
      id: z.string(),
      version: z.number().int().min(1),
      deleted: z.boolean(),
    }),
  ),
  overwritten: z.array(z.string()),
});

export const TagInputSchema = z.object({
  name: z.string(),
});

export const TagOutputSchema = z.object({
  name: z.string(),
  change: z.string(),
});

// --- Graph (REST / Web UI only, never exposed as an MCP tool) ---

export const GraphQuerySchema = z.object({
  center: z.string().optional(),
  depth: z.number().int().min(1).max(MAX_LOCAL_DEPTH).optional(),
  as_of: z.string().optional(),
  folders: z.array(z.string()).optional(),
  types: z.array(z.string()).optional(),
  include_archived: z.boolean().optional(),
  limit: z.number().int().min(1).max(MAX_GRAPH_LIMIT).optional(),
});

export const GraphNodeSchema = z.object({
  id: z.string(),
  title: z.string().optional(),
  type: z.string(),
  folder: z.string(),
  status: ConceptStatusSchema,
  salience: z.number().min(0).max(1),
  reads: z.number().int().nonnegative(),
  degree: z.number().int().nonnegative(),
  orphan: z.boolean(),
});

export const GraphEdgeSchema = z.object({
  source: z.string(),
  target: z.string(),
  weight: z.number().min(0).max(1),
  kind: z.string().optional(),
  label: z.string().optional(),
});

export const GraphOutputSchema = z.object({
  nodes: z.array(GraphNodeSchema),
  edges: z.array(GraphEdgeSchema),
  truncated: z.boolean(),
  total_nodes: z.number().int().nonnegative(),
  as_of: z.string().optional(),
  folders: z.array(z.string()),
  types: z.array(z.string()),
});

export const GRAPH_DEFAULT_LIMIT = DEFAULT_GRAPH_LIMIT;

// --- Read-only list endpoints for REST / Web UI ---

export const ListConceptsQuerySchema = z.object({
  under: z.string().optional(),
  type: z.string().optional(),
  status: ConceptStatusSchema.optional(),
  include_archived: z.boolean().optional(),
  limit: z.number().int().min(1).max(500).optional(),
});

export const ConceptListItemSchema = z.object({
  id: z.string(),
  type: z.string(),
  title: z.string().optional(),
  description: z.string().optional(),
  tags: z.array(z.string()),
  status: ConceptStatusSchema,
  author: z.string().optional(),
  version: z.number().int().min(1),
  updated_at: z.string(),
});

export const ListConceptsOutputSchema = z.object({
  concepts: z.array(ConceptListItemSchema),
});

export const ProjectTaskCountsSchema = z.object({
  open: z.number().int().nonnegative(),
  claimed: z.number().int().nonnegative(),
  blocked: z.number().int().nonnegative(),
  done: z.number().int().nonnegative(),
  cancelled: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});

export const ProjectSummarySchema = z.object({
  id: z.string(),
  title: z.string().optional(),
  description: z.string().optional(),
  state: ProjectStateNameSchema,
  owner: z.string().optional(),
  kinds: z.array(z.string()),
  updated_at: z.string(),
  task_counts: ProjectTaskCountsSchema,
});

export const ListProjectsOutputSchema = z.object({
  projects: z.array(ProjectSummarySchema),
});

export const ListTasksQuerySchema = z.object({
  project: z.string().optional(),
  assignee: z.string().optional(),
  state: TaskStateNameSchema.optional(),
  kind: z.string().optional(),
  parent: z.string().optional(),
  blocks: z.string().optional(),
  limit: z.number().int().min(1).max(500).optional(),
});

export const TaskListItemSchema = z.object({
  id: z.string(),
  title: z.string().optional(),
  body: z.string(),
  state: TaskStateNameSchema,
  kind: z.string(),
  assignee: z.string().optional(),
  created_by: z.string(),
  project: z.string().optional(),
  parent: z.string().optional(),
  blocks: z.string().optional(),
  depends_on: z.array(z.string()),
  priority: z.number().int().min(0).max(3),
  due: z.string().optional(),
  ready: z.boolean(),
  lease_owner: z.string().optional(),
  lease_until: z.string().optional(),
  result: z.string().optional(),
  updated_at: z.string(),
  children: TaskRollupSchema.optional(),
});

export const ListTasksOutputSchema = z.object({
  tasks: z.array(TaskListItemSchema),
});

export const ListEventsQuerySchema = z.object({
  concept_id: z.string().optional(),
  kind: z.string().optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

export const EventItemSchema = z.object({
  seq: z.number().int().nonnegative(),
  at: z.string(),
  actor: z.string().optional(),
  kind: z.string(),
  concept_id: z.string().optional(),
  payload: z.record(z.string(), z.unknown()),
});

export const ListEventsOutputSchema = z.object({
  events: z.array(EventItemSchema),
});

export const ActorSummarySchema = z.object({
  id: z.string(),
  kind: z.enum(["agent", "human"]),
  name: z.string(),
  has_token: z.boolean(),
  created_at: z.string(),
});

export const ListActorsOutputSchema = z.object({
  actors: z.array(ActorSummarySchema),
});

export type RestWriteBody = z.infer<typeof RestWriteBodySchema>;
export type RestTaskUpdateBody = z.infer<typeof RestTaskUpdateBodySchema>;
export type ConceptHistoryOutput = z.infer<typeof ConceptHistoryOutputSchema>;
export type DiffOutput = z.infer<typeof DiffOutputSchema>;
export type ChangeSummary = z.infer<typeof ChangeSummarySchema>;
export type ListChangesQuery = z.infer<typeof ListChangesQuerySchema>;
export type ListChangesOutput = z.infer<typeof ListChangesOutputSchema>;
export type RevertInput = z.infer<typeof RevertInputSchema>;
export type RevertOutput = z.infer<typeof RevertOutputSchema>;
export type TagInput = z.infer<typeof TagInputSchema>;
export type TagOutput = z.infer<typeof TagOutputSchema>;
export type GraphQueryInput = z.infer<typeof GraphQuerySchema>;
export type GraphNodeOutput = z.infer<typeof GraphNodeSchema>;
export type GraphEdgeOutput = z.infer<typeof GraphEdgeSchema>;
export type GraphOutput = z.infer<typeof GraphOutputSchema>;
export type ListConceptsQuery = z.infer<typeof ListConceptsQuerySchema>;
export type ConceptListItem = z.infer<typeof ConceptListItemSchema>;
export type ListConceptsOutput = z.infer<typeof ListConceptsOutputSchema>;
export type ProjectTaskCounts = z.infer<typeof ProjectTaskCountsSchema>;
export type ProjectSummary = z.infer<typeof ProjectSummarySchema>;
export type ListProjectsOutput = z.infer<typeof ListProjectsOutputSchema>;
export type ListTasksQuery = z.infer<typeof ListTasksQuerySchema>;
export type TaskListItem = z.infer<typeof TaskListItemSchema>;
export type ListTasksOutput = z.infer<typeof ListTasksOutputSchema>;
export type ListEventsQuery = z.infer<typeof ListEventsQuerySchema>;
export type EventItem = z.infer<typeof EventItemSchema>;
export type ListEventsOutput = z.infer<typeof ListEventsOutputSchema>;
export type ActorSummary = z.infer<typeof ActorSummarySchema>;
export type ListActorsOutput = z.infer<typeof ListActorsOutputSchema>;
