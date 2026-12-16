import { type Desk, LoredeskError, parseActorId } from "@loredesk/core";

export const ACTOR_HEADER = "x-loredesk-actor";
export const DEFAULT_LOCAL_ACTOR = "human:local";

export type AuthMode = "local" | "token";

export interface ResolveHttpActorOptions {
  authMode?: AuthMode;
  defaultActor?: string;
}

const IPV4_LOOPBACK_RE =
  /^127\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

/**
 * Returns true only for loopback hostnames/addresses (`127.0.0.0/8`, `::1`, `localhost`).
 * Non-loopback bindings (`0.0.0.0`, `::`, LAN IPs, hostnames) return false and automatically enforce token mode.
 */
export function isLoopbackHost(host: string): boolean {
  const normalized = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (normalized === "localhost" || normalized === "::1" || normalized === "0:0:0:0:0:0:0:1") {
    return true;
  }
  if (IPV4_LOOPBACK_RE.test(normalized)) {
    return true;
  }
  if (normalized.startsWith("::ffff:")) {
    return IPV4_LOOPBACK_RE.test(normalized.slice("::ffff:".length));
  }
  return false;
}

/**
 * Returns true for unspecified bind-all addresses (`0.0.0.0`, `::`, `[::]`),
 * which listen on all interfaces and are not directly reachable client URLs.
 */
export function isUnspecifiedHost(host: string): boolean {
  const normalized = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  return (
    normalized === "0.0.0.0" ||
    normalized === "::" ||
    normalized === "0:0:0:0:0:0:0:0" ||
    normalized === "::ffff:0.0.0.0"
  );
}

/**
 * Resolves the effective HTTP auth mode for a server.
 * Local mode is permitted ONLY on loopback hosts when token mode is not explicitly required.
 */
export function resolveAuthMode(options: {
  host?: string;
  requireToken?: boolean;
  authMode?: AuthMode;
}): AuthMode {
  if (options.requireToken) return "token";
  if (options.host !== undefined && !isLoopbackHost(options.host)) return "token";
  return options.authMode ?? "local";
}

/**
 * Resolves the calling actor from HTTP headers (shared by REST and `/mcp`):
 * 1. `Authorization: Bearer <token>` always wins in both modes (ignoring `X-Loredesk-Actor`).
 *    Malformed or unknown tokens fail with `UNAUTHORIZED` (HTTP 401).
 * 2. In `"token"` mode: missing `Authorization` fails with `UNAUTHORIZED` (HTTP 401);
 *    `X-Loredesk-Actor` is ignored and there is no fallback to `human:local`.
 * 3. In `"local"` mode: `X-Loredesk-Actor` sets the actor; otherwise falls back to `defaultActor` (`human:local`).
 */
export async function resolveHttpActor(
  request: Request,
  desk: Desk,
  options: string | ResolveHttpActorOptions = {},
): Promise<string> {
  const authMode: AuthMode = typeof options === "string" ? "local" : (options.authMode ?? "local");
  const defaultActor =
    typeof options === "string" ? options : (options.defaultActor ?? DEFAULT_LOCAL_ACTOR);

  const auth = request.headers.get("authorization");
  if (auth !== null && auth.trim() !== "") {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (!match?.[1]) {
      throw new LoredeskError("UNAUTHORIZED", "Authorization header must use Bearer token");
    }
    const actor = await desk.actors.resolveToken(match[1].trim());
    if (!actor) {
      throw new LoredeskError("UNAUTHORIZED", "Invalid bearer token");
    }
    return actor;
  }

  if (authMode === "token") {
    throw new LoredeskError(
      "UNAUTHORIZED",
      "Bearer token required. Pass 'Authorization: Bearer <token>' (run 'loredesk connect <actor> --url <base>' on the desk host).",
    );
  }

  const headerActor = request.headers.get(ACTOR_HEADER);
  if (headerActor !== null && headerActor.trim() !== "") {
    return parseActorId(headerActor.trim()).id;
  }

  // ASSUMPTION: in local loopback mode, requests without Authorization or X-Loredesk-Actor
  // act as defaultActor ('human:local') so curl and the local web UI work without headers.
  return parseActorId(defaultActor).id;
}
