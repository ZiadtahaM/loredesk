import type { ConceptStatus } from "../frontmatter.js";

/** Content of one concept revision: OKF fields, Loredesk status and the body. */
export interface ConceptState {
  type: string;
  title?: string;
  description?: string;
  resource?: string;
  tags: string[];
  timestamp?: string;
  extra: Record<string, unknown>;
  status: ConceptStatus;
  body: string;
}

/** README `read` output (task/project fields arrive with M2). */
export interface Concept {
  id: string;
  type: string;
  title?: string;
  description?: string;
  resource?: string;
  tags: string[];
  timestamp?: string;
  extra: Record<string, unknown>;
  body: string;
  status: ConceptStatus;
  author?: string;
  version: number;
  updated_at: string;
  links: string[];
  backlinks?: string[];
}

/** README `write` input. */
export interface WriteInput {
  id: string;
  type: string;
  body: string;
  title?: string;
  description?: string;
  resource?: string;
  tags?: string[];
  extra?: Record<string, unknown>;
  status?: ConceptStatus;
  /** Omit to create; required to update. */
  expected_version?: number;
  /** One-line change note for log.md. */
  log?: string;
}

/** README `write` output, plus the change id the write created (or reused on a no-op). */
export interface WriteResult {
  id: string;
  version: number;
  status: ConceptStatus;
  broken_links: string[];
  change: string;
}

export interface ReadInput {
  ids: string[];
  with_backlinks?: boolean;
  /** Change id (c-193), tag name or ISO date. */
  as_of?: string;
}

export interface ReadResult {
  concepts: Concept[];
  missing: string[];
}
