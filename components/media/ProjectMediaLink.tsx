"use client";

import type { MouseEvent } from "react";
import type { ProjectExternalTarget, ProjectLinkLocale } from "@/content/projects";

type Props = {
  target: ProjectExternalTarget;
  locale: ProjectLinkLocale;
  className?: string;
};

const cue: Record<ProjectLinkLocale, string> = {
  en: "VIEW LIVE ↗",
  pl: "OTWÓRZ PROJEKT ↗",
};

function openWithForegroundAttempt(event: MouseEvent<HTMLAnchorElement>) {
  if (
    event.button !== 0
    || event.metaKey
    || event.ctrlKey
    || event.shiftKey
    || event.altKey
  ) return;

  const tab = window.open("", "_blank");
  if (!tab) return;

  event.preventDefault();
  try { tab.opener = null; } catch { /* The anchor already has a safe rel fallback. */ }
  try { tab.location.replace(event.currentTarget.href); } catch {
    try { tab.location.href = event.currentTarget.href; } catch { /* Leave the isolated blank tab open. */ }
  }
  try { tab.focus(); } catch { /* Browser foreground policy is authoritative. */ }
}

function LinkSurface({
  href,
  label,
  locale,
  className,
  variant,
}: {
  href: string;
  label: string;
  locale: ProjectLinkLocale;
  className?: string;
  variant?: "desktop" | "mobile";
}) {
  return (
    <a
      className={[
        "project-media-link",
        variant ? `project-media-link--${variant}` : "",
        className,
      ].filter(Boolean).join(" ")}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      data-project-media-link="true"
      data-project-link-variant={variant}
      onClick={openWithForegroundAttempt}
    >
      <span className="project-media-link__cue" aria-hidden="true">{cue[locale]}</span>
    </a>
  );
}

export function ProjectMediaLink({ target, locale, className }: Props) {
  if (target.mobileHref) {
    return (
      <>
        <LinkSurface
          href={target.href}
          label={target.labels[locale]}
          locale={locale}
          className={className}
          variant="desktop"
        />
        <LinkSurface
          href={target.mobileHref}
          label={target.labels[locale]}
          locale={locale}
          className={className}
          variant="mobile"
        />
      </>
    );
  }

  return <LinkSurface href={target.href} label={target.labels[locale]} locale={locale} className={className} />;
}
