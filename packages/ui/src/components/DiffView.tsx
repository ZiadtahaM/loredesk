import type { DiffOutput } from "../lib/types.js";

export interface DiffViewProps {
  diff: DiffOutput;
}

export function DiffView({ diff }: DiffViewProps) {
  const lines = diff.patch === "" ? [] : diff.patch.split("\n");

  return (
    <div class="diff-view">
      <div class="diff-header">
        <strong>
          Diff v{diff.from} → v{diff.to}
        </strong>
      </div>

      {diff.frontmatter.length > 0 && (
        <div class="diff-frontmatter">
          <div class="diff-section-title">Frontmatter changes</div>
          <table class="diff-fm-table">
            <thead>
              <tr>
                <th>Field</th>
                <th>Before (v{diff.from})</th>
                <th>After (v{diff.to})</th>
              </tr>
            </thead>
            <tbody>
              {diff.frontmatter.map((change) => (
                <tr key={change.field}>
                  <td class="mono">{change.field}</td>
                  <td class="diff-del mono">
                    {change.from === undefined ? "—" : JSON.stringify(change.from)}
                  </td>
                  <td class="diff-add mono">
                    {change.to === undefined ? "—" : JSON.stringify(change.to)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {lines.length > 0 ? (
        <pre class="diff-patch">
          {lines.map((line, idx) => {
            let cls = "diff-line";
            if (line.startsWith("+++") || line.startsWith("---")) cls += " diff-meta";
            else if (line.startsWith("@@")) cls += " diff-hunk";
            else if (line.startsWith("+")) cls += " diff-add";
            else if (line.startsWith("-")) cls += " diff-del";
            return (
              <div key={idx} class={cls}>
                {line || " "}
              </div>
            );
          })}
        </pre>
      ) : (
        diff.frontmatter.length === 0 && <p class="muted">No differences between these versions.</p>
      )}
    </div>
  );
}
