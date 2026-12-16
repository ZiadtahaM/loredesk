import type { PhrasingContent, Root, RootContent } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { ComponentChildren } from "preact";
import type { DiffOutput } from "../lib/types.js";

export interface DiffViewProps {
  diff: DiffOutput;
  compact?: boolean;
  /** Optional cap on displayed compact diff rows, with a footer link to view the rest. */
  maxLines?: number;
  onShowFullDiff?: () => void;
}

export interface CompactDiffRow {
  kind: "add" | "del" | "context" | "ellipsis";
  text: string;
}

const DIFF_HEADER_PREFIXES = ["Index:", "===", "+++", "---", "\\ No newline"];

/**
 * Strips leading Markdown block markers (heading hashes, list bullets/numbers, blockquote markers)
 * from a single diff line for clean compact display.
 */
export function stripCompactMarkdownPrefix(line: string): string {
  let text = line.trimStart();
  text = text.replace(/^#{1,6}\s+/, "");
  text = text.replace(/^>\s*/, "");
  text = text.replace(/^(?:[-*+]|\d+[.)])\s+/, "");
  return text;
}

function renderCompactPhrasing(nodes: readonly PhrasingContent[]): ComponentChildren[] {
  return nodes.map((node, idx) => {
    const key = `${node.type}-${idx}`;
    switch (node.type) {
      case "text":
        return node.value;
      case "strong":
        return <strong key={key}>{renderCompactPhrasing(node.children)}</strong>;
      case "emphasis":
        return <em key={key}>{renderCompactPhrasing(node.children)}</em>;
      case "inlineCode":
        return (
          <code key={key} class="diff-inline-code">
            {node.value}
          </code>
        );
      case "link":
        return <span key={key}>{renderCompactPhrasing(node.children)}</span>;
      case "image":
        return node.alt ?? "";
      case "break":
        return " ";
      case "html":
        return node.value;
      default:
        return null;
    }
  });
}

function renderCompactBlocks(nodes: readonly RootContent[]): ComponentChildren[] {
  const out: ComponentChildren[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (!node) continue;
    if (node.type === "paragraph" || node.type === "heading") {
      out.push(...renderCompactPhrasing(node.children));
    } else if (node.type === "blockquote") {
      out.push(...renderCompactBlocks(node.children));
    } else if (node.type === "list") {
      for (const item of node.children) {
        out.push(...renderCompactBlocks(item.children as RootContent[]));
      }
    } else if (node.type === "code" || node.type === "html") {
      out.push(node.value);
    }
  }
  return out;
}

/**
 * Renders a single compact diff line with leading Markdown list/heading markers stripped
 * and inline Markdown emphasis (**bold**, *italic*, `code`, [text](link) -> text) formatted.
 */
export function renderCompactDiffContent(rawLine: string): ComponentChildren {
  const cleaned = stripCompactMarkdownPrefix(rawLine);
  if (cleaned === "") return " ";
  const tree: Root = fromMarkdown(cleaned);
  const rendered = renderCompactBlocks(tree.children);
  return rendered.length > 0 ? rendered : cleaned;
}

/**
 * Extracts changed lines plus `contextLines` (default 1) of surrounding context
 * from a unified diff patch, collapsing skipped unchanged runs and inter-hunk
 * gaps into single `"⋯"` ellipsis rows.
 */
export function buildCompactDiffLines(patch: string, contextLines = 1): CompactDiffRow[] {
  if (patch === "") return [];
  const rawLines = patch.split("\n");
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }

  const hunks: string[][] = [];
  let current: string[] | null = null;
  for (const line of rawLines) {
    if (DIFF_HEADER_PREFIXES.some((prefix) => line.startsWith(prefix))) {
      continue;
    }
    if (line.startsWith("@@")) {
      if (current && current.length > 0) hunks.push(current);
      current = [];
      continue;
    }
    if (!current) current = [];
    current.push(line);
  }
  if (current && current.length > 0) hunks.push(current);

  const out: CompactDiffRow[] = [];
  const pushEllipsis = () => {
    if (out.length === 0 || out[out.length - 1]?.kind !== "ellipsis") {
      out.push({ kind: "ellipsis", text: "⋯" });
    }
  };

  for (let h = 0; h < hunks.length; h++) {
    const hunk = hunks[h];
    if (!hunk) continue;
    if (h > 0 && out.length > 0) {
      pushEllipsis();
    }

    const isChanged = hunk.map((l) => l.startsWith("+") || l.startsWith("-"));
    const keep = new Array<boolean>(hunk.length).fill(false);
    for (let i = 0; i < hunk.length; i++) {
      if (!isChanged[i]) continue;
      const start = Math.max(0, i - contextLines);
      const end = Math.min(hunk.length - 1, i + contextLines);
      for (let j = start; j <= end; j++) {
        keep[j] = true;
      }
    }

    let skipping = false;
    for (let i = 0; i < hunk.length; i++) {
      const line = hunk[i] ?? "";
      if (keep[i]) {
        if (skipping) {
          pushEllipsis();
          skipping = false;
        }
        const kind: CompactDiffRow["kind"] = line.startsWith("+")
          ? "add"
          : line.startsWith("-")
            ? "del"
            : "context";
        out.push({ kind, text: line });
      } else {
        skipping = true;
      }
    }
    if (skipping && out.length > 0) {
      pushEllipsis();
    }
  }

  return out;
}

export function DiffView({ diff, compact = false, maxLines, onShowFullDiff }: DiffViewProps) {
  const allLines = diff.patch === "" ? [] : diff.patch.split("\n");
  const rawCompactRows = compact ? buildCompactDiffLines(diff.patch, 1) : [];

  // Trim leading/trailing ellipsis and blank-only context lines in compact cards so the
  // card opens cleanly on the first real change without a stray blank header band.
  let start = 0;
  while (
    start < rawCompactRows.length &&
    (rawCompactRows[start]?.kind === "ellipsis" ||
      (rawCompactRows[start]?.kind === "context" && rawCompactRows[start]?.text.trim() === ""))
  ) {
    start++;
  }
  let end = rawCompactRows.length;
  while (
    end > start &&
    (rawCompactRows[end - 1]?.kind === "ellipsis" ||
      (rawCompactRows[end - 1]?.kind === "context" && rawCompactRows[end - 1]?.text.trim() === ""))
  ) {
    end--;
  }
  const trimmedCompactRows = rawCompactRows.slice(start, end);

  let compactRows = trimmedCompactRows;
  let hiddenCount = 0;
  if (compact && maxLines !== undefined && trimmedCompactRows.length > maxLines) {
    let sliceEnd = maxLines;
    while (sliceEnd > 1 && trimmedCompactRows[sliceEnd - 1]?.kind === "ellipsis") {
      sliceEnd--;
    }
    compactRows = trimmedCompactRows.slice(0, sliceEnd);
    hiddenCount = trimmedCompactRows
      .slice(sliceEnd)
      .filter((r) => r.kind === "add" || r.kind === "del").length;
    if (hiddenCount === 0) {
      hiddenCount = trimmedCompactRows.length - sliceEnd;
    }
  }

  return (
    <div class={`diff-view${compact ? " diff-compact" : ""}`}>
      {!compact && (
        <div class="diff-header">
          <strong>
            Diff v{diff.from} → v{diff.to}
          </strong>
        </div>
      )}

      {diff.frontmatter.length > 0 && (
        <div class="diff-frontmatter">
          {!compact && <div class="diff-section-title">Frontmatter changes</div>}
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

      {compact ? (
        compactRows.length > 0 ? (
          <>
            <div class="diff-compact-body">
              {compactRows.map((row, idx) => {
                if (row.kind === "ellipsis") {
                  return (
                    <div key={idx} class="diff-line diff-ellipsis">
                      ···
                    </div>
                  );
                }
                let cls = "diff-line";
                if (row.kind === "add") cls += " diff-add";
                else if (row.kind === "del") cls += " diff-del";

                const hasSign = row.kind === "add" || row.kind === "del";
                const sign = hasSign ? row.text.slice(0, 1) : "";
                const rawContent = hasSign
                  ? row.text.slice(1)
                  : row.text.startsWith(" ")
                    ? row.text.slice(1)
                    : row.text;

                return (
                  <div key={idx} class={cls}>
                    <span class="diff-gutter" aria-hidden="true">
                      {sign}
                    </span>
                    <span class="diff-text">{renderCompactDiffContent(rawContent)}</span>
                  </div>
                );
              })}
            </div>
            {hiddenCount > 0 &&
              (onShowFullDiff ? (
                <button type="button" class="diff-more-btn" onClick={onShowFullDiff}>
                  +{hiddenCount} more {hiddenCount === 1 ? "line" : "lines"} · View full diff
                </button>
              ) : (
                <div class="diff-more-static">
                  +{hiddenCount} more {hiddenCount === 1 ? "line" : "lines"}
                </div>
              ))}
          </>
        ) : (
          diff.frontmatter.length === 0 && (
            <p class="muted" style={{ margin: "8px 10px", fontSize: "12px" }}>
              No differences between these versions.
            </p>
          )
        )
      ) : allLines.length > 0 ? (
        <pre class="diff-patch">
          {allLines.map((line, idx) => {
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
        diff.frontmatter.length === 0 && (
          <p class="muted" style={{ margin: "10px 12px", fontSize: "12px" }}>
            No differences between these versions.
          </p>
        )
      )}
    </div>
  );
}
