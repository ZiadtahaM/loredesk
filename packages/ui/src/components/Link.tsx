import type { ComponentChildren, CSSProperties, TargetedMouseEvent } from "preact";
import { navigateTo } from "../lib/router.js";

export interface LinkProps {
  href: string;
  class?: string;
  style?: CSSProperties;
  title?: string;
  onClick?: (event: TargetedMouseEvent<HTMLAnchorElement>) => void;
  children?: ComponentChildren;
}

export function Link({ href, class: className, style, title, onClick, children }: LinkProps) {
  const handleClick = (event: TargetedMouseEvent<HTMLAnchorElement>) => {
    if (onClick) onClick(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    if (href.startsWith("/") && !href.startsWith("//")) {
      event.preventDefault();
      navigateTo(href);
    }
  };

  return (
    <a href={href} class={className} style={style} title={title} onClick={handleClick}>
      {children}
    </a>
  );
}
