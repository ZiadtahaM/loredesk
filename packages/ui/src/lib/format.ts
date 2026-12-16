import type { Content, Root, RootContent } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";

const FRONTMATTER_RE = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;

function collectPlainText(node: Root | RootContent | Content, out: string[]): void {
  switch (node.type) {
    case "text":
    case "inlineCode":
      out.push(node.value);
      return;
    case "code":
      out.push(node.value, " ");
      return;
    case "image":
      if (node.alt) out.push(node.alt);
      return;
    case "break":
      out.push(" ");
      return;
    case "thematicBreak":
    case "html":
    case "definition":
      return;
    default: {
      if ("children" in node && Array.isArray(node.children)) {
        const before = out.length;
        for (const child of node.children) {
          collectPlainText(child as Content, out);
        }
        if (
          out.length > before &&
          (node.type === "paragraph" ||
            node.type === "heading" ||
            node.type === "listItem" ||
            node.type === "blockquote")
        ) {
          out.push(" ");
        }
      }
    }
  }
}

/** Strips YAML frontmatter and Markdown syntax into single-spaced plain text for search snippets. */
export function stripMarkdownSnippet(input: string): string {
  const withoutFrontmatter = input.replace(FRONTMATTER_RE, "");
  const tree = fromMarkdown(withoutFrontmatter);
  const parts: string[] = [];
  collectPlainText(tree, parts);
  return parts.join("").replace(/\s+/g, " ").trim();
}

export function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().replace("T", " ").slice(0, 16)} UTC`;
}

export function formatShortDate(iso: string): string {
  if (iso.length >= 10) return iso.slice(0, 10);
  return iso;
}

export function priorityLabel(priority: number): string {
  switch (priority) {
    case 0:
      return "P0 Urgent";
    case 1:
      return "P1 High";
    case 2:
      return "P2 Normal";
    default:
      return "P3 Low";
  }
}

export function folderLabel(folder: string): string {
  return folder === "" ? "(root)" : folder;
}

export function isValidActorId(value: string): boolean {
  return /^(human|agent):[a-z0-9][a-z0-9-_]*$/.test(value.trim());
}
