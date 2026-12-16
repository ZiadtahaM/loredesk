import type { ApiClient } from "../lib/api.js";

export interface ExploreGraphPageProps {
  api: ApiClient;
  initialLimit?: number;
  initialAsOf?: string;
}

export function ExploreGraphPage(_props: ExploreGraphPageProps) {
  return (
    <div class="main">
      <div class="card">Explore graph loading...</div>
    </div>
  );
}
