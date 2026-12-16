import type { ApiClient } from "../lib/api.js";

export interface LocalGraphPanelProps {
  api: ApiClient;
  conceptId: string;
  onNavigate: (conceptId: string) => void;
}

export function LocalGraphPanel({ conceptId }: LocalGraphPanelProps) {
  return (
    <div class="card stack">
      <strong>Local graph</strong>
      <div class="muted" style={{ fontSize: "12px" }}>
        Neighborhood for <span class="mono">{conceptId}</span>
      </div>
    </div>
  );
}
