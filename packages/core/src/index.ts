export { type Clock, createFakeClock, type FakeClock, systemClock } from "./clock.js";
export {
  conceptAt,
  conceptsAt,
  type HistoricalConcept,
  resolveAsOf,
} from "./concepts/asof.js";
export { type ChangeKind, ChangeService } from "./concepts/change-service.js";
export { SNAPSHOT_EVERY } from "./concepts/revisions.js";
export type {
  Concept,
  ConceptState,
  DeleteInput,
  DeleteResult,
  DiffResult,
  FieldChange,
  HistoryEntry,
  ReadInput,
  ReadResult,
  RevertResult,
  TagResult,
  WriteBatchOptions,
  WriteBatchResult,
  WriteInput,
  WriteResult,
} from "./concepts/types.js";
export { ERROR_CODES, type ErrorCode, isLoredeskError, LoredeskError } from "./errors.js";
export {
  CONCEPT_STATUSES,
  type ConceptDocument,
  type ConceptStatus,
  isConceptStatus,
  MAPPED_KEYS,
  type ParseResult,
  parseConceptFile,
  serializeConceptFile,
} from "./frontmatter.js";
export {
  type ActorKind,
  type ActorRef,
  cryptoRandomBytes,
  formatChangeId,
  generateTaskId,
  isValidConceptId,
  MAX_CONCEPT_ID_LENGTH,
  parseActorId,
  parseChangeId,
  projectId,
  type RandomBytes,
  RESERVED_SEGMENTS,
  validateConceptId,
  validateSlug,
} from "./ids.js";
export { type ExtractedLink, extractLinks, resolveLinkTarget } from "./links.js";
export { foldDiacritics } from "./search/fold.js";
export {
  makeSnippet,
  normalizeText,
  parseQuery,
  reciprocalRankFusion,
  stemPrefix,
  trigramCoverage,
} from "./search/query.js";
export {
  DEFAULT_SEARCH_LIMIT,
  ftsTrigramRetriever,
  ftsWordRetriever,
  MAX_SEARCH_LIMIT,
  memoryRetrievers,
  type RetrievalRequest,
  type Retriever,
  type SearchFilters,
  type SearchHit,
  type SearchInput,
  type SearchResult,
  SearchService,
} from "./search/search-service.js";
export { loadBundledMigrations, type Migration, migrate } from "./storage/migrate.js";
export { type OpenDatabaseOptions, openDatabase } from "./storage/open.js";
export { openSqliteStorage, type SqliteStorageOptions } from "./storage/sqlite.js";
export type { RunResult, SqlValue, Storage } from "./storage/types.js";
