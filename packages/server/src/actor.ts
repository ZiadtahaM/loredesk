import { type Desk, LoredeskError, parseActorId } from "@loredesk/core";

export const ACTOR_HEADER = "x-loredesk-actor";
export const DEFAULT_LOCAL_ACTOR = "human:local";

/**
 * Resolves the calling actor from HTTP headers:
 * 1. `Authorization: Bearer <token>` (looked up against actors.token_hash)
 * 2. `X-Loredesk-Actor: <actor id>` (local mode)
 * 3. `defaultActor` (defaults to `human:local` in local mode)
 */
export async function resolveHttpActor(
  request: Request,
  desk: Desk,
  defaultActor: string = DEFAULT_LOCAL_ACTOR,
): Promise<string> {
  const auth = request.headers.get("authorization");
  if (auth !== null && auth.trim() !== "") {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (!match?.[1]) {
      throw new LoredeskError("FORBIDDEN", "Authorization header must use Bearer token");
    }
    const actor = await desk.actors.resolveToken(match[1].trim());
    if (!actor) {
      throw new LoredeskError("FORBIDDEN", "Invalid bearer token");
    }
    return actor;
  }

  const headerActor = request.headers.get(ACTOR_HEADER);
  if (headerActor !== null && headerActor.trim() !== "") {
    return parseActorId(headerActor.trim()).id;
  }

  // ASSUMPTION: in local mode, requests without Authorization or X-Loredesk-Actor
  // act as defaultActor ('human:local') so curl and the local web UI work without headers.
  return parseActorId(defaultActor).id;
}
