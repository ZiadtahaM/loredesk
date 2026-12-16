import { z } from "zod";
import { ConceptStatusSchema } from "./common.js";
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
  limit: z.number().int().min(1).max(200).optional(),
});

export const ListChangesOutputSchema = z.object({
  changes: z.array(ChangeSummarySchema),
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
