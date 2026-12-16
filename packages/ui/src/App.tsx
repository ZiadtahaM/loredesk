import type { TargetedEvent } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  IconGraph,
  IconHistory,
  IconInbox,
  IconKnowledge,
  IconLogOut,
  IconMoon,
  IconProjects,
  IconSearch,
  IconSun,
  LoredeskLogo,
} from "./components/Icons.js";
import { Link } from "./components/Link.js";
import { TokenLoginScreen } from "./components/TokenLoginScreen.js";
import { ApiError, createApiClient } from "./lib/api.js";
import {
  actorDisplayName,
  actorInitials,
  deriveDeskName,
  isValidActorId,
  stripActorPrefix,
} from "./lib/format.js";
import { navigateTo, parseRoute, type Route } from "./lib/router.js";
import type { ActorSummary, OrientOutput, TaskListItem } from "./lib/types.js";
import { ConceptPage } from "./pages/ConceptPage.js";
import { ExploreGraphPage } from "./pages/ExploreGraphPage.js";
import { HistoryPage } from "./pages/HistoryPage.js";
import { HomePage } from "./pages/HomePage.js";
import { MyTasksPage } from "./pages/MyTasksPage.js";
import { ProjectDetailPage } from "./pages/ProjectDetailPage.js";
import { ProjectsPage } from "./pages/ProjectsPage.js";

const ACTOR_STORAGE_KEY = "loredesk.actor";
const THEME_STORAGE_KEY = "loredesk.theme";
const TOKEN_STORAGE_KEY = "loredesk.token";
const DEFAULT_ACTOR = "human:local";

type ThemeMode = "light" | "dark";

type AuthState =
  | { status: "checking" }
  | { status: "error"; message: string }
  | { status: "local"; deskName: string }
  | { status: "token_prompt"; deskName: string; error?: string }
  | {
      status: "token_ready";
      deskName: string;
      token: string;
      actor: string;
      openTaskCount: number;
    };

function readSessionToken(): string | null {
  try {
    const raw = window.sessionStorage.getItem(TOKEN_STORAGE_KEY)?.trim();
    return raw ? raw : null;
  } catch {
    return null;
  }
}

function writeSessionToken(token: string): void {
  try {
    window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

function clearSessionToken(): void {
  try {
    window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

function resolveInitialActor(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get("as")?.trim();
    if (fromQuery && isValidActorId(fromQuery)) {
      window.localStorage.setItem(ACTOR_STORAGE_KEY, fromQuery);
      return fromQuery;
    }
    const stored = window.localStorage.getItem(ACTOR_STORAGE_KEY)?.trim();
    if (stored && isValidActorId(stored)) return stored;
  } catch {
    // Ignore storage errors in restricted contexts
  }
  return DEFAULT_ACTOR;
}

function resolveInitialTheme(): ThemeMode {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get("theme")?.trim().toLowerCase();
    if (fromQuery === "dark" || fromQuery === "light") {
      return fromQuery;
    }
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY)?.trim().toLowerCase();
    if (stored === "dark" || stored === "light") return stored;
  } catch {
    // Ignore storage errors in restricted contexts
  }
  return "light";
}

interface AgentStatusInfo {
  actor: ActorSummary;
  status: "blocked" | "working" | "idle";
  label: string;
}

function deriveAgentStatuses(
  actors: ActorSummary[],
  tasks: TaskListItem[],
  currentActor: string,
): AgentStatusInfo[] {
  const agents = actors.filter((a) => a.kind === "agent");
  return agents.map((agent) => {
    const blockedOnYou = tasks.some(
      (t) =>
        t.created_by === agent.id &&
        t.assignee === currentActor &&
        (t.state === "open" || t.state === "claimed" || t.state === "blocked"),
    );
    if (blockedOnYou) {
      return { actor: agent, status: "blocked", label: "blocked on you" };
    }
    const working = tasks.some(
      (t) => t.state === "claimed" && (t.lease_owner === agent.id || t.assignee === agent.id),
    );
    if (working) {
      return { actor: agent, status: "working", label: "working" };
    }
    return { actor: agent, status: "idle", label: "idle" };
  });
}

interface DeskShellProps {
  authMode: "local" | "token";
  deskName: string;
  token?: string;
  tokenActor?: string;
  initialOpenTaskCount?: number;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onUnauthorized?: (err: ApiError) => void;
  onSignOut?: () => void;
}

function DeskShell({
  authMode,
  deskName,
  token,
  tokenActor,
  initialOpenTaskCount = 0,
  theme,
  onToggleTheme,
  onUnauthorized,
  onSignOut,
}: DeskShellProps) {
  const [route, setRoute] = useState<Route>(() =>
    parseRoute(window.location.pathname, window.location.search),
  );
  const [localActor, setLocalActor] = useState<string>(resolveInitialActor);
  const [actorInput, setActorInput] = useState<string>(localActor);
  const [showActorPopover, setShowActorPopover] = useState(false);

  const [actors, setActors] = useState<ActorSummary[]>([]);
  const [shellTasks, setShellTasks] = useState<TaskListItem[]>([]);
  const [openTaskCount, setOpenTaskCount] = useState<number>(initialOpenTaskCount);

  const [globalSearch, setGlobalSearch] = useState("");
  const [showShortcuts, setShowShortcuts] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const actorFooterRef = useRef<HTMLDivElement>(null);
  const gPrefixRef = useRef<number>(0);

  const actor = authMode === "token" ? (tokenActor ?? "") : localActor;

  const api = useMemo(() => {
    if (authMode === "token") {
      return createApiClient({
        actor,
        ...(token !== undefined ? { token } : {}),
        ...(onUnauthorized !== undefined ? { onUnauthorized } : {}),
      });
    }
    return createApiClient({ actor: localActor });
  }, [authMode, actor, localActor, token, onUnauthorized]);

  useEffect(() => {
    const sync = () => setRoute(parseRoute(window.location.pathname, window.location.search));
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  // Close actor popover on outside click
  useEffect(() => {
    if (!showActorPopover) return;
    const onDocClick = (e: MouseEvent) => {
      if (actorFooterRef.current && !actorFooterRef.current.contains(e.target as Node)) {
        setShowActorPopover(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [showActorPopover]);

  const refreshShell = useCallback(() => {
    api
      .orient()
      .then((res) => setOpenTaskCount(res.my_open_tasks.length))
      .catch(() => {});
    api
      .listActors()
      .then((res) => setActors(res.actors))
      .catch(() => {});
    api
      .listTasks({ limit: 200 })
      .then((res) => setShellTasks(res.tasks))
      .catch(() => {});
  }, [api]);

  useEffect(() => {
    refreshShell();
  }, [refreshShell]);

  const handleOrientLoaded = useCallback((orient: OrientOutput) => {
    setOpenTaskCount(orient.my_open_tasks.length);
  }, []);

  // Global keyboard shortcuts: /, g h, g t, g p, g e, ?, Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const inInput =
        target !== null &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (e.key === "Escape") {
        setShowShortcuts(false);
        setShowActorPopover(false);
        if (inInput && target) target.blur();
        return;
      }
      if (inInput) return;

      if (e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }
      if (e.key === "?") {
        e.preventDefault();
        setShowShortcuts((v) => !v);
        return;
      }

      const now = Date.now();
      if (e.key === "g") {
        gPrefixRef.current = now;
        return;
      }
      if (now - gPrefixRef.current < 800) {
        gPrefixRef.current = 0;
        if (e.key === "h") {
          e.preventDefault();
          navigateTo("/");
        } else if (e.key === "t") {
          e.preventDefault();
          navigateTo("/tasks");
        } else if (e.key === "p") {
          e.preventDefault();
          navigateTo("/projects");
        } else if (e.key === "e") {
          e.preventDefault();
          navigateTo("/graph");
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const applyActor = (value: string) => {
    const trimmed = value.trim();
    if (isValidActorId(trimmed)) {
      setLocalActor(trimmed);
      setActorInput(trimmed);
      setShowActorPopover(false);
      try {
        window.localStorage.setItem(ACTOR_STORAGE_KEY, trimmed);
      } catch {
        // Ignore
      }
    }
  };

  const handleGlobalSearchSubmit = (e: TargetedEvent<HTMLFormElement>) => {
    e.preventDefault();
    const q = globalSearch.trim();
    navigateTo(q ? `/?q=${encodeURIComponent(q)}` : "/");
  };

  const agentStatuses = useMemo(
    () => deriveAgentStatuses(actors, shellTasks, actor),
    [actors, shellTasks, actor],
  );

  const currentActorRecord = actors.find((a) => a.id === actor);
  const currentDisplayName = actorDisplayName(actor, currentActorRecord?.name);
  const currentInitials = actorInitials(actor, currentActorRecord?.name);

  const isDark = theme === "dark";

  return (
    <div class="shell">
      <aside class="sidebar" aria-label="Sidebar">
        <Link href="/" class="sidebar-brand">
          <LoredeskLogo size={26} variant={isDark ? "indigo" : "ink"} />
          <span class="sidebar-brand-text">
            <span class="sidebar-desk-name">{deskName}</span>
            <span class="sidebar-desk-sub">Loredesk · {authMode}</span>
          </span>
        </Link>

        <form class="sidebar-search" onSubmit={handleGlobalSearchSubmit}>
          <div class="sidebar-search-inner">
            <span class="sidebar-search-icon">
              <IconSearch size={13} />
            </span>
            <input
              ref={searchInputRef}
              type="search"
              placeholder="Search knowledge"
              aria-label="Global search"
              value={globalSearch}
              onInput={(e) => setGlobalSearch(e.currentTarget.value)}
            />
            <span class="kbd-hint">/</span>
          </div>
        </form>

        <nav class="sidebar-nav" aria-label="Primary navigation">
          <Link href="/tasks" class={`sidebar-nav-link${route.page === "tasks" ? " active" : ""}`}>
            <span class="sidebar-nav-icon">
              <IconInbox />
            </span>
            <span class="sidebar-nav-label">My tasks</span>
            {openTaskCount > 0 && <span class="nav-badge">{openTaskCount}</span>}
          </Link>

          <Link
            href="/"
            class={`sidebar-nav-link${route.page === "home" || route.page === "concept" ? " active" : ""}`}
          >
            <span class="sidebar-nav-icon">
              <IconKnowledge />
            </span>
            <span class="sidebar-nav-label">Knowledge</span>
          </Link>

          <Link href="/graph" class={`sidebar-nav-link${route.page === "graph" ? " active" : ""}`}>
            <span class="sidebar-nav-icon">
              <IconGraph />
            </span>
            <span class="sidebar-nav-label">Graph</span>
          </Link>

          <Link
            href="/projects"
            class={`sidebar-nav-link${route.page === "projects" || route.page === "project" ? " active" : ""}`}
          >
            <span class="sidebar-nav-icon">
              <IconProjects />
            </span>
            <span class="sidebar-nav-label">Projects</span>
          </Link>

          <Link
            href="/history"
            class={`sidebar-nav-link${route.page === "history" ? " active" : ""}`}
          >
            <span class="sidebar-nav-icon">
              <IconHistory />
            </span>
            <span class="sidebar-nav-label">History</span>
          </Link>
        </nav>

        {agentStatuses.length > 0 && (
          <div class="sidebar-section">
            <div class="sidebar-section-title">Agents</div>
            <div class="sidebar-agents-list">
              {agentStatuses.map(({ actor: ag, status, label }) => (
                <div key={ag.id} class="sidebar-agent-row" title={`${ag.id} — ${label}`}>
                  <span class="sidebar-agent-left">
                    <span class={`agent-dot agent-dot-${status}`} />
                    <span class="sidebar-agent-name">{stripActorPrefix(ag.id)}</span>
                  </span>
                  <span class="sidebar-agent-status">{label}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div class="sidebar-footer" ref={actorFooterRef}>
          {authMode === "local" && showActorPopover && (
            <div class="actor-popover" role="dialog" aria-label="Switch acting actor">
              <div class="field-label">Acting as</div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (isValidActorId(actorInput)) applyActor(actorInput);
                }}
              >
                <input
                  id="actor-switcher"
                  class="input mono"
                  style={{ fontSize: "12px", padding: "5px 8px" }}
                  value={actorInput}
                  aria-label="Current actor"
                  placeholder="human:local"
                  onInput={(e) => setActorInput(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && isValidActorId(actorInput)) {
                      e.preventDefault();
                      applyActor(actorInput);
                    }
                  }}
                />
              </form>
              <div class="actor-popover-list">
                {!actors.some((a) => a.id === DEFAULT_ACTOR) && (
                  <button
                    type="button"
                    class={`actor-option-btn${actor === DEFAULT_ACTOR ? " active" : ""}`}
                    onClick={() => applyActor(DEFAULT_ACTOR)}
                  >
                    <strong>Local</strong>
                    <span class="mono muted" style={{ fontSize: "10.5px" }}>
                      {DEFAULT_ACTOR}
                    </span>
                  </button>
                )}
                {actors.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    class={`actor-option-btn${actor === a.id ? " active" : ""}`}
                    onClick={() => applyActor(a.id)}
                  >
                    <strong>{actorDisplayName(a.id, a.name)}</strong>
                    <span class="mono muted" style={{ fontSize: "10.5px" }}>
                      {a.id}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div class="sidebar-actor-row">
            {authMode === "local" ? (
              <button
                type="button"
                class="sidebar-actor-btn"
                title="Switch acting actor"
                onClick={() => {
                  setActorInput(actor);
                  setShowActorPopover((v) => !v);
                }}
              >
                <span class="actor-avatar">{currentInitials}</span>
                <span class="actor-meta">
                  <span class="actor-name">{currentDisplayName}</span>
                  <span class="actor-id-sub">{actor}</span>
                </span>
              </button>
            ) : (
              <div
                class="sidebar-actor-static"
                title={`Authenticated as ${actor} via Bearer token`}
              >
                <span class="actor-avatar">{currentInitials}</span>
                <span class="actor-meta">
                  <span class="actor-name">{currentDisplayName}</span>
                  <span class="actor-id-sub">{actor}</span>
                </span>
              </div>
            )}

            <button
              type="button"
              class="sidebar-icon-btn"
              title={isDark ? "Light theme" : "Dark theme"}
              aria-label={isDark ? "Light theme" : "Dark theme"}
              onClick={onToggleTheme}
            >
              {isDark ? <IconSun /> : <IconMoon />}
            </button>

            <button
              type="button"
              class="sidebar-icon-btn"
              title="Keyboard shortcuts (?)"
              aria-label="Keyboard shortcuts"
              onClick={() => setShowShortcuts((v) => !v)}
            >
              ?
            </button>
          </div>

          {authMode === "token" && onSignOut && (
            <button
              type="button"
              class="sidebar-signout-btn"
              title="Sign out or switch actor token"
              onClick={onSignOut}
            >
              <IconLogOut size={13} />
              <span>Sign out</span>
            </button>
          )}
        </div>
      </aside>

      <main class="shell-main">
        {route.page === "home" && (
          <HomePage
            api={api}
            deskName={deskName}
            initialQuery={route.query}
            initialFolder={route.folder}
            onOrientLoaded={handleOrientLoaded}
          />
        )}
        {route.page === "concept" && (
          <ConceptPage
            api={api}
            conceptId={route.id}
            initialEdit={route.edit}
            {...(route.asOf !== undefined ? { initialAsOf: route.asOf } : {})}
            isDark={isDark}
          />
        )}
        {route.page === "tasks" && (
          <MyTasksPage
            api={api}
            deskName={deskName}
            {...(route.selected !== undefined ? { selectedId: route.selected } : {})}
            onTasksChanged={refreshShell}
          />
        )}
        {route.page === "projects" && <ProjectsPage api={api} deskName={deskName} />}
        {route.page === "project" && (
          <ProjectDetailPage api={api} projectId={route.id} onTasksChanged={refreshShell} />
        )}
        {route.page === "graph" && (
          <ExploreGraphPage
            api={api}
            isDark={isDark}
            {...(route.limit !== undefined ? { initialLimit: route.limit } : {})}
            {...(route.asOf !== undefined ? { initialAsOf: route.asOf } : {})}
            {...(route.center !== undefined ? { initialCenter: route.center } : {})}
            {...(route.depth !== undefined ? { initialDepth: route.depth } : {})}
            {...(route.select !== undefined ? { initialSelect: route.select } : {})}
          />
        )}
        {route.page === "history" && (
          <HistoryPage api={api} deskName={deskName} onDeskChanged={refreshShell} />
        )}
      </main>

      {showShortcuts && (
        <div class="modal-backdrop">
          <div class="modal stack" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
            <div class="space-between">
              <strong>Keyboard shortcuts</strong>
              <button type="button" class="btn btn-sm" onClick={() => setShowShortcuts(false)}>
                Close
              </button>
            </div>
            <dl class="frontmatter-dl" style={{ fontSize: "13px" }}>
              <dt class="mono">/</dt>
              <dd>Focus search</dd>
              <dt class="mono">g h</dt>
              <dd>Go to Knowledge</dd>
              <dt class="mono">g t</dt>
              <dd>Go to My tasks</dd>
              <dt class="mono">g p</dt>
              <dd>Go to Projects</dd>
              <dt class="mono">g e</dt>
              <dd>Go to Graph</dd>
              <dt class="mono">e</dt>
              <dd>Toggle Edit mode on Concept page</dd>
              <dt class="mono">⌘↵</dt>
              <dd>Submit answer on My tasks</dd>
              <dt class="mono">?</dt>
              <dd>Show / hide this help</dd>
              <dt class="mono">Esc</dt>
              <dd>Close dialog / blur input</dd>
            </dl>
          </div>
        </div>
      )}
    </div>
  );
}

export function App() {
  const [theme, setTheme] = useState<ThemeMode>(resolveInitialTheme);
  const [authState, setAuthState] = useState<AuthState>({ status: "checking" });
  const [verifyingToken, setVerifyingToken] = useState(false);
  const initSeqRef = useRef(0);

  // Apply data-theme attribute on <html>
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: ThemeMode = prev === "dark" ? "light" : "dark";
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

  const checkHealthAndSession = useCallback(async () => {
    const seq = ++initSeqRef.current;
    setAuthState({ status: "checking" });
    try {
      const health = await createApiClient({}).health();
      if (initSeqRef.current !== seq) return;
      const deskName = deriveDeskName(health.db);
      if (health.auth !== "token") {
        setAuthState({ status: "local", deskName });
        return;
      }

      const savedToken = readSessionToken();
      if (!savedToken) {
        setAuthState({ status: "token_prompt", deskName });
        return;
      }

      try {
        const orient = await createApiClient({ token: savedToken }).orient();
        if (initSeqRef.current !== seq) return;
        setAuthState({
          status: "token_ready",
          deskName,
          token: savedToken,
          actor: orient.actor,
          openTaskCount: orient.my_open_tasks.length,
        });
      } catch (err: unknown) {
        if (initSeqRef.current !== seq) return;
        clearSessionToken();
        const message =
          err instanceof ApiError && (err.status === 401 || err.code === "UNAUTHORIZED")
            ? "Unauthorized: your saved token is invalid or revoked. Enter a valid actor token."
            : err instanceof Error
              ? err.message
              : "Could not verify saved token.";
        setAuthState({ status: "token_prompt", deskName, error: message });
      }
    } catch (err: unknown) {
      if (initSeqRef.current !== seq) return;
      setAuthState({
        status: "error",
        message: err instanceof Error ? err.message : "Could not reach Loredesk server.",
      });
    }
  }, []);

  useEffect(() => {
    void checkHealthAndSession();
    return () => {
      initSeqRef.current += 1;
    };
  }, [checkHealthAndSession]);

  const handleTokenSubmit = useCallback(
    async (rawToken: string) => {
      const token = rawToken.trim();
      if (!token) return;
      const deskName =
        authState.status === "token_prompt" || authState.status === "token_ready"
          ? authState.deskName
          : "Loredesk";
      setVerifyingToken(true);
      try {
        const orient = await createApiClient({ token }).orient();
        writeSessionToken(token);
        setAuthState({
          status: "token_ready",
          deskName,
          token,
          actor: orient.actor,
          openTaskCount: orient.my_open_tasks.length,
        });
      } catch (err: unknown) {
        clearSessionToken();
        const message =
          err instanceof ApiError && (err.status === 401 || err.code === "UNAUTHORIZED")
            ? `Unauthorized: ${err.message}. Check your actor token and try again.`
            : err instanceof Error
              ? err.message
              : "Could not verify token.";
        setAuthState({ status: "token_prompt", deskName, error: message });
      } finally {
        setVerifyingToken(false);
      }
    },
    [authState],
  );

  const handleUnauthorized = useCallback((failedToken: string, err: ApiError) => {
    setAuthState((prev) => {
      if (prev.status !== "token_ready" || prev.token !== failedToken) {
        return prev;
      }
      clearSessionToken();
      return {
        status: "token_prompt",
        deskName: prev.deskName,
        error: `Unauthorized: ${err.message}. Enter a valid actor token.`,
      };
    });
  }, []);

  const handleSignOut = useCallback(() => {
    clearSessionToken();
    setAuthState((prev) => ({
      status: "token_prompt",
      deskName:
        prev.status === "token_ready" || prev.status === "token_prompt"
          ? prev.deskName
          : "Loredesk",
    }));
  }, []);

  const isDark = theme === "dark";

  if (authState.status === "checking") {
    return (
      <div class="auth-gate">
        <div class="auth-loading" role="status" aria-live="polite">
          <LoredeskLogo size={28} variant={isDark ? "indigo" : "ink"} />
          <span class="muted">Connecting to Loredesk…</span>
        </div>
      </div>
    );
  }

  if (authState.status === "error") {
    return (
      <div class="auth-gate">
        <div class="auth-card card stack" style={{ gap: "14px" }}>
          <div class="auth-brand">
            <LoredeskLogo size={32} variant={isDark ? "indigo" : "ink"} />
            <div class="auth-brand-text">
              <span class="auth-desk-name">Loredesk</span>
              <span class="auth-desk-sub">Connection error</span>
            </div>
          </div>
          <div class="banner banner-error" role="alert">
            {authState.message}
          </div>
          <button
            type="button"
            class="btn btn-primary btn-block"
            onClick={() => void checkHealthAndSession()}
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (authState.status === "token_prompt") {
    return (
      <TokenLoginScreen
        deskName={authState.deskName}
        error={authState.error ?? null}
        submitting={verifyingToken}
        isDark={isDark}
        onToggleTheme={toggleTheme}
        onSubmit={(token) => void handleTokenSubmit(token)}
      />
    );
  }

  if (authState.status === "token_ready") {
    const activeToken = authState.token;
    return (
      <DeskShell
        authMode="token"
        deskName={authState.deskName}
        token={activeToken}
        tokenActor={authState.actor}
        initialOpenTaskCount={authState.openTaskCount}
        theme={theme}
        onToggleTheme={toggleTheme}
        onUnauthorized={(err) => handleUnauthorized(activeToken, err)}
        onSignOut={handleSignOut}
      />
    );
  }

  return (
    <DeskShell
      authMode="local"
      deskName={authState.deskName}
      theme={theme}
      onToggleTheme={toggleTheme}
    />
  );
}
