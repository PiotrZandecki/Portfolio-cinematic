"use client";

import { useEffect, useRef } from "react";
import type { MediaSource, ProjectMedia, ProjectVideoMedia } from "@/content/projects";

type Props = {
  media: ProjectMedia;
  className?: string;
  priority?: boolean;
};

const breakpointQuery = {
  desktop: "(min-width: 701px)",
  mobile: "(max-width: 700px)",
} as const;

const emberMediaEvent = "portfolio:ember-media-phase";

type EmberMediaPhase = "idle" | "preload" | "play" | "static";

function sourceMedia(source: MediaSource) {
  return source.breakpoint ? breakpointQuery[source.breakpoint] : undefined;
}

function isEmberMediaPhase(value: string | undefined): value is EmberMediaPhase {
  return value === "idle" || value === "preload" || value === "play" || value === "static";
}

function ResponsiveVideoFrame({ media, className, priority }: { media: ProjectVideoMedia; className?: string; priority: boolean }) {
  const figureRef = useRef<HTMLElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const figure = figureRef.current;
    const video = videoRef.current;
    const scene = figure?.closest<HTMLElement>(".opening-sequence");
    if (!figure || !video || !scene) return;

    const mobile = window.matchMedia(breakpointQuery.mobile);
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let phase: EmberMediaPhase = isEmberMediaPhase(scene.dataset.emberMediaPhase)
      ? scene.dataset.emberMediaPhase
      : reducedMotion.matches
        ? "static"
        : "idle";
    let activeSource = "";
    let playAttempt = 0;
    let ended = false;
    let pausedForVisibility = false;

    const setMediaState = (state: "idle" | "prepared" | "loading" | "playing" | "ended" | "fallback" | "static") => {
      figure.dataset.mediaState = state;
    };

    const activeVariant = () => {
      const key = mobile.matches ? "mobile" : "desktop";
      figure.dataset.mediaVariant = key;
      return media.variants[key];
    };

    const clearVideoSource = () => {
      playAttempt += 1;
      video.pause();
      video.removeAttribute("src");
      activeSource = "";
      video.load();
    };

    const ensureActiveSource = () => {
      const variant = activeVariant();
      if (activeSource === variant.src) return false;
      playAttempt += 1;
      video.pause();
      video.src = variant.src;
      video.preload = "auto";
      video.load();
      activeSource = variant.src;
      ended = false;
      return true;
    };

    const revealFirstFrame = (attempt: number) => {
      const reveal = () => {
        if (attempt !== playAttempt || phase !== "play") return;
        setMediaState("playing");
      };
      if ("requestVideoFrameCallback" in video) video.requestVideoFrameCallback(reveal);
      else window.requestAnimationFrame(reveal);
    };

    const playFromOwnership = (restart: boolean) => {
      ensureActiveSource();
      const attempt = ++playAttempt;
      ended = false;
      video.playbackRate = 1;
      if (restart) {
        try { video.currentTime = 0; } catch { /* Metadata may still be loading; zero is already the default. */ }
      }
      setMediaState("loading");
      void video.play().then(() => revealFirstFrame(attempt)).catch(() => {
        if (attempt === playAttempt) setMediaState("fallback");
      });
    };

    const applyPhase = (nextPhase: EmberMediaPhase) => {
      const previousPhase = phase;
      phase = nextPhase;

      if (reducedMotion.matches || nextPhase === "static") {
        clearVideoSource();
        setMediaState("static");
        return;
      }

      activeVariant();
      if (nextPhase === "idle") {
        playAttempt += 1;
        video.pause();
        ended = false;
        try { video.currentTime = 0; } catch { /* No source has loaded yet. */ }
        setMediaState("idle");
        return;
      }

      if (nextPhase === "preload") {
        ensureActiveSource();
        playAttempt += 1;
        video.pause();
        ended = false;
        try { video.currentTime = 0; } catch { /* Metadata may still be loading. */ }
        setMediaState("prepared");
        return;
      }

      if (previousPhase !== "play") playFromOwnership(true);
    };

    const handlePhase = (event: Event) => {
      const nextPhase = (event as CustomEvent<{ phase?: string }>).detail?.phase;
      if (isEmberMediaPhase(nextPhase)) applyPhase(nextPhase);
    };

    const handleResponsiveChange = () => {
      const sourceChanged = activeSource !== activeVariant().src;
      if (!sourceChanged || phase === "idle" || phase === "static" || reducedMotion.matches) return;
      if (phase === "preload") applyPhase("preload");
      if (phase === "play") playFromOwnership(true);
    };

    const handleMotionChange = () => {
      const scenePhase = scene.dataset.emberMediaPhase;
      applyPhase(reducedMotion.matches ? "static" : isEmberMediaPhase(scenePhase) ? scenePhase : "idle");
    };

    const handleVisibility = () => {
      if (document.hidden) {
        pausedForVisibility = phase === "play" && !ended && !video.paused;
        if (pausedForVisibility) video.pause();
        return;
      }
      if (!pausedForVisibility || phase !== "play" || ended) return;
      pausedForVisibility = false;
      void video.play().catch(() => setMediaState("fallback"));
    };

    const handleEnded = () => {
      ended = true;
      setMediaState("ended");
    };

    const handleError = () => {
      if (video.currentSrc) setMediaState("fallback");
    };

    scene.addEventListener(emberMediaEvent, handlePhase);
    mobile.addEventListener("change", handleResponsiveChange);
    reducedMotion.addEventListener("change", handleMotionChange);
    document.addEventListener("visibilitychange", handleVisibility);
    video.addEventListener("ended", handleEnded);
    video.addEventListener("error", handleError);
    applyPhase(phase);

    return () => {
      playAttempt += 1;
      video.pause();
      scene.removeEventListener(emberMediaEvent, handlePhase);
      mobile.removeEventListener("change", handleResponsiveChange);
      reducedMotion.removeEventListener("change", handleMotionChange);
      document.removeEventListener("visibilitychange", handleVisibility);
      video.removeEventListener("ended", handleEnded);
      video.removeEventListener("error", handleError);
    };
  }, [media]);

  return (
    <figure
      ref={figureRef}
      className={["project-media", className].filter(Boolean).join(" ")}
      data-media-state="idle"
      aria-hidden="true"
    >
      <picture className="project-media__fallback">
        <source media={breakpointQuery.mobile} srcSet={media.variants.mobile.poster} type="image/webp" />
        <img
          src={media.variants.desktop.poster}
          alt=""
          loading={priority ? "eager" : "lazy"}
          decoding="async"
        />
      </picture>
      <video
        ref={videoRef}
        className="project-media__video"
        muted
        playsInline
        controls={false}
        loop={false}
        autoPlay={false}
        preload="none"
        tabIndex={-1}
        aria-hidden="true"
        disablePictureInPicture
      />
    </figure>
  );
}

export function ProjectMediaFrame({ media, className, priority = false }: Props) {
  if (media.kind === "image") {
    const fallback = media.sources.at(-1);
    if (!fallback) return null;

    return (
      <picture className={className}>
        {media.sources.slice(0, -1).map((source) => (
          <source key={source.src} srcSet={source.src} type={source.type} media={sourceMedia(source)} />
        ))}
        <img src={fallback.src} alt={media.alt} loading={priority ? "eager" : "lazy"} decoding="async" />
      </picture>
    );
  }

  return <ResponsiveVideoFrame media={media} className={className} priority={priority} />;
}
