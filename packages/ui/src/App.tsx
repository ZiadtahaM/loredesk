import type { TargetedEvent } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Link } from "./components/Link.js";
import { createApiClient } from "./lib/api.js";
import { isValidActorId } from "./lib/format.js";
import { navigateTo, parseRoute, type Route } from "./lib/router.js";
import type { ActorSummary, OrientOutput } from "./lib/types.js";
import { ConceptPage } from "./pages/ConceptPage.js";
import { ExploreGraphPage } from "./pages/ExploreGraphPage.js";
import { HomePage } from "./pages/HomePage.js";
import { MyTasksPage } from "./pages/MyTasksPage.js";
import { ProjectDetailPage } from "./pages/ProjectDetailPage.js";
import { ProjectsPage } from "./pages/ProjectsPage.js";

const ACTOR_STORAGE_KEY = "loredesk.actor";
const DEFAULT_ACTOR = "human:local";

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

export function App() {
  const [route, setRoute] = useState<Route>(() =>
    parseRoute(window.location.pathname, window.location.search),
  );
  const [actor, setActor] = useState<string>(resolveInitialActor);
  const [actorInput, setActorInput] = useState<string>(actor);
  const [actors, setActors] = useState<ActorSummary[]>([]);
  const [openTaskCount, setOpenTaskCount] = useState<number>(0);
  const [globalSearch, setGlobalSearch] = useState("");
  const [showShortcuts, setShowShortcuts] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const gPrefixRef = useRef<number>(0);

  const api = useMemo(() => createApiClient(actor), [actor]);

  useEffect(() => {
    const sync = () => setRoute(parseRoute(window.location.pathname, window.location.search));
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  const refreshShell = useCallback(() => {
    api
      .orient()
      .then((res) => setOpenTaskCount(res.my_open_tasks.length))
      .catch(() => {});
    api
      .listActors()
      .then((res) => setActors(res.actors))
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
      setActor(trimmed);
      setActorInput(trimmed);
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

  const isExplore = route.page === "graph";

  return (
    <div class="shell">
      <header class="topbar">
        <Link href="/" class="brand">
          <span class="brand-mark">L</span>
          <span>Loredesk</span>
        </Link>

        <nav class="nav" aria-label="Primary navigation">
          <Link href="/" class={`nav-link${route.page === "home" ? " active" : ""}`}>
            Home
          </Link>
          <Link href="/tasks" class={`nav-link${route.page === "tasks" ? " active" : ""}`}>
            My tasks
            {openTaskCount > 0 && <span class="nav-badge">{openTaskCount}</span>}
          </Link>
          <Link
            href="/projects"
            class={`nav-link${route.page === "projects" || route.page === "project" ? " active" : ""}`}
          >
            Projects
          </Link>
          <Link href="/graph" class={`nav-link${route.page === "graph" ? " active" : ""}`}>
            Explore
          </Link>
        </nav>

        <form class="topbar-search" onSubmit={handleGlobalSearchSubmit}>
          <input
            ref={searchInputRef}
            type="search"
            placeholder="Search desk..."
            aria-label="Global search"
            value={globalSearch}
            onInput={(e) => setGlobalSearch(e.currentTarget.value)}
          />
          <span class="kbd-hint">/</span>
        </form>

        <div class="actor-control">
          <label for="actor-switcher">Actor:</label>
          <input
            id="actor-switcher"
            list="shell-actors-list"
            value={actorInput}
            aria-label="Current actor"
            onInput={(e) => {
              const val = e.currentTarget.value;
              setActorInput(val);
              if (isValidActorId(val)) applyActor(val);
            }}
            onBlur={() => {
              if (isValidActorId(actorInput)) applyActor(actorInput);
              else setActorInput(actor);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && isValidActorId(actorInput)) {
                applyActor(actorInput);
                e.currentTarget.blur();
              }
            }}
          />
          <datalist id="shell-actors-list">
            <option value="human:local" />
            {actors.map((a) => (
              <option key={a.id} value={a.id} />
            ))}
          </datalist>
        </div>

        <button
          type="button"
          class="btn btn-sm"
          title="Keyboard shortcuts (?)"
          onClick={() => setShowShortcuts((v) => !v)}
        >
          ?
        </button>
      </header>

      <main class={isExplore ? "main full-bleed" : "main"}>
        {route.page === "home" && (
          <HomePage
            api={api}
            initialQuery={route.query}
            initialFolder={route.folder}
            onOrientLoaded={handleOrientLoaded}
          />
        )}
        {route.page === "concept" && (
          <ConceptPage api={api} conceptId={route.id} initialEdit={route.edit} />
        )}
        {route.page === "tasks" && (
          <MyTasksPage
            api={api}
            {...(route.selected !== undefined ? { selectedId: route.selected } : {})}
            onTasksChanged={refreshShell}
          />
        )}
        {route.page === "projects" && <ProjectsPage api={api} />}
        {route.page === "project" && <ProjectDetailPage api={api} projectId={route.id} />}
        {route.page === "graph" && (
          <ExploreGraphPage
            api={api}
            {...(route.limit !== undefined ? { initialLimit: route.limit } : {})}
            {...(route.asOf !== undefined ? { initialAsOf: route.asOf } : {})}
          />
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
              <dd>Go to Home</dd>
              <dt class="mono">g t</dt>
              <dd>Go to My tasks</dd>
              <dt class="mono">g p</dt>
              <dd>Go to Projects</dd>
              <dt class="mono">g e</dt>
              <dd>Go to Explore graph</dd>
              <dt class="mono">e</dt>
              <dd>Toggle Edit mode on Concept page</dd>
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
