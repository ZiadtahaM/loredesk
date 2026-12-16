import type { ComponentChildren } from "preact";
import { Link } from "./Link.js";

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

export interface TopBarProps {
  breadcrumbs: BreadcrumbItem[];
  actions?: ComponentChildren;
}

export function TopBar({ breadcrumbs, actions }: TopBarProps) {
  return (
    <header class="page-topbar">
      <nav class="breadcrumbs" aria-label="Breadcrumb">
        {breadcrumbs.map((crumb, idx) => {
          const isLast = idx === breadcrumbs.length - 1;
          return (
            <span key={`${crumb.label}-${idx}`} class="breadcrumb-seg">
              {idx > 0 && (
                <span class="breadcrumb-sep" aria-hidden="true">
                  /
                </span>
              )}
              {crumb.href && !isLast ? (
                <Link href={crumb.href} class="breadcrumb-link">
                  {crumb.label}
                </Link>
              ) : (
                <span class={isLast ? "breadcrumb-current" : "breadcrumb-muted"}>
                  {crumb.label}
                </span>
              )}
            </span>
          );
        })}
      </nav>
      {actions && <div class="page-topbar-actions">{actions}</div>}
    </header>
  );
}
