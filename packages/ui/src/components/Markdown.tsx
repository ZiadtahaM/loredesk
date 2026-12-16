import type { Content, ListItem, PhrasingContent, Root, RootContent } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { ComponentChildren } from "preact";
import { useMemo } from "preact/hooks";
import { conceptHref, resolveMarkdownConceptLink } from "../lib/router.js";
import { Link } from "./Link.js";

export interface MarkdownProps {
  source: string;
  /** Current concept id, used to resolve relative `.md` links. */
  conceptId?: string;
}

function renderPhrasing(
  nodes: readonly PhrasingContent[],
  conceptId?: string,
): ComponentChildren[] {
  return nodes.map((node, index) => {
    const key = `${node.type}-${index}`;
    switch (node.type) {
      case "text":
        return node.value;
      case "inlineCode":
        return <code key={key}>{node.value}</code>;
      case "strong":
        return <strong key={key}>{renderPhrasing(node.children, conceptId)}</strong>;
      case "emphasis":
        return <em key={key}>{renderPhrasing(node.children, conceptId)}</em>;
      case "break":
        return <br key={key} />;
      case "link": {
        const targetConcept = resolveMarkdownConceptLink(node.url, conceptId);
        if (targetConcept) {
          return (
            <Link
              key={key}
              href={conceptHref(targetConcept)}
              class="md-concept-link"
              title={node.title ?? targetConcept}
            >
              {renderPhrasing(node.children, conceptId)}
            </Link>
          );
        }
        const safeUrl =
          node.url.startsWith("http://") ||
          node.url.startsWith("https://") ||
          node.url.startsWith("mailto:") ||
          node.url.startsWith("#")
            ? node.url
            : "#";
        return (
          <a
            key={key}
            href={safeUrl}
            title={node.title ?? undefined}
            target={safeUrl.startsWith("#") ? undefined : "_blank"}
            rel={safeUrl.startsWith("#") ? undefined : "noopener noreferrer"}
          >
            {renderPhrasing(node.children, conceptId)}
          </a>
        );
      }
      case "image": {
        const safeSrc =
          node.url.startsWith("http://") ||
          node.url.startsWith("https://") ||
          node.url.startsWith("/")
            ? node.url
            : "";
        if (!safeSrc) return node.alt ?? "";
        return <img key={key} src={safeSrc} alt={node.alt ?? ""} title={node.title ?? undefined} />;
      }
      case "html":
        return <code key={key}>{node.value}</code>;
      default:
        return null;
    }
  });
}

function renderListItem(item: ListItem, key: string, conceptId?: string): ComponentChildren {
  return <li key={key}>{renderBlocks(item.children as Content[], conceptId)}</li>;
}

function renderBlocks(
  nodes: readonly (RootContent | Content)[],
  conceptId?: string,
): ComponentChildren[] {
  return nodes.map((node, index) => {
    const key = `${node.type}-${index}`;
    switch (node.type) {
      case "heading": {
        const children = renderPhrasing(node.children, conceptId);
        if (node.depth === 1) return <h1 key={key}>{children}</h1>;
        if (node.depth === 2) return <h2 key={key}>{children}</h2>;
        if (node.depth === 3) return <h3 key={key}>{children}</h3>;
        if (node.depth === 4) return <h4 key={key}>{children}</h4>;
        if (node.depth === 5) return <h5 key={key}>{children}</h5>;
        return <h6 key={key}>{children}</h6>;
      }
      case "paragraph":
        return <p key={key}>{renderPhrasing(node.children, conceptId)}</p>;
      case "list":
        if (node.ordered) {
          return (
            <ol key={key} start={node.start ?? 1}>
              {node.children.map((item, idx) => renderListItem(item, `${key}-${idx}`, conceptId))}
            </ol>
          );
        }
        return (
          <ul key={key}>
            {node.children.map((item, idx) => renderListItem(item, `${key}-${idx}`, conceptId))}
          </ul>
        );
      case "blockquote":
        return <blockquote key={key}>{renderBlocks(node.children, conceptId)}</blockquote>;
      case "code":
        return (
          <pre key={key} class="md-code-block">
            <code data-lang={node.lang ?? undefined}>{node.value}</code>
          </pre>
        );
      case "thematicBreak":
        return <hr key={key} />;
      case "html":
        return (
          <pre key={key} class="md-code-block">
            <code>{node.value}</code>
          </pre>
        );
      default:
        return null;
    }
  });
}

export function Markdown({ source, conceptId }: MarkdownProps) {
  const tree = useMemo<Root>(() => fromMarkdown(source), [source]);
  if (source.trim() === "") {
    return <p class="muted">No content.</p>;
  }
  return <div class="markdown">{renderBlocks(tree.children, conceptId)}</div>;
}
