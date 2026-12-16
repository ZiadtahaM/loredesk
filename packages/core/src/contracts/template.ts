import { z } from "zod";
import { isValidConceptId, parseActorId } from "../ids.js";

export const TEMPLATE_MANIFEST_FILE = "loredesk.template.json";

export const TemplateActorSchema = z.object({
  id: z.string().refine(
    (value) => {
      try {
        parseActorId(value);
        return true;
      } catch {
        return false;
      }
    },
    { message: "Invalid actor id (expected 'agent:<slug>' or 'human:<slug>')" },
  ),
  name: z.string().min(1),
});

export const TemplateSampleTaskSchema = z.object({
  id: z.string().refine(isValidConceptId, { message: "Invalid task concept id" }),
  title: z.string().min(1),
});

export const TemplateRecommendedFlagsSchema = z
  .object({
    agent_writes: z.enum(["draft", "published"]).optional(),
    require_token: z.boolean().optional(),
  })
  .catchall(z.union([z.string(), z.boolean(), z.number()]));

export const TemplateManifestSchema = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9-_]*$/, "Invalid template name"),
  title: z.string().min(1),
  description: z.string().min(1),
  project_kinds: z.array(z.string().min(1)).min(1),
  sample_tasks: z.array(TemplateSampleTaskSchema),
  suggested_actors: z.array(TemplateActorSchema),
  recommended_flags: TemplateRecommendedFlagsSchema.default({}),
});

export type TemplateActor = z.infer<typeof TemplateActorSchema>;
export type TemplateSampleTask = z.infer<typeof TemplateSampleTaskSchema>;
export type TemplateRecommendedFlags = z.infer<typeof TemplateRecommendedFlagsSchema>;
export type TemplateManifest = z.infer<typeof TemplateManifestSchema>;

/** Validates a parsed `loredesk.template.json` object against TemplateManifestSchema. */
export function parseTemplateManifest(input: unknown): TemplateManifest {
  return TemplateManifestSchema.parse(input);
}
