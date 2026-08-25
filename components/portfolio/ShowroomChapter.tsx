"use client";

import { useEffect, useRef } from "react";
import { ProjectMediaLink } from "@/components/media/ProjectMediaLink";
import type { Locale, PortfolioCopy } from "@/content/portfolio";
import { showroomStageMedia } from "@/content/projects";

type Props = { copy: PortfolioCopy["showroom"]; locale: Locale };
type StageState = "idle" | "prepared" | "loading" | "playing" | "ended" | "fallback" | "static";

const mobileQuery = "(max-width: 700px), (max-width: 900px) and (orientation: portrait)";
const reducedMotionQuery = "(prefers-reduced-motion: reduce)";
const editorialCutMs = Math.round((8 / 60) * 1_000);

function collectMountedRefs<T>(refs: Array<T | null>, expectedCount: number) {
  const mounted: T[] = [];
  for (let index = 0; index < expectedCount; index += 1) {
    const ref = refs[index];
    if (!ref) return null;
    mounted.push(ref);
  }
  return mounted;
}

export function ShowroomChapter({ copy, locale }: Props) {
  const rootRef = useRef<HTMLElement>(null);
  const titleRef = useRef<HTMLElement>(null);
  const stageRefs = useRef<Array<HTMLElement | null>>([]);
  const mediaRefs = useRef<Array<HTMLElement | null>>([]);
  const videoRefs = useRef<Array<HTMLVideoElement | null>>([]);

  useEffect(() => {
    const root = rootRef.current;
    const title = titleRef.current;
    const stages = collectMountedRefs(stageRefs.current, showroomStageMedia.length);
    const figures = collectMountedRefs(mediaRefs.current, showroomStageMedia.length);
    const videos = collectMountedRefs(videoRefs.current, showroomStageMedia.length);
    if (!root || !title || !stages || !figures || !videos) return;

    const mobile = window.matchMedia(mobileQuery);
    const reducedMotion = window.matchMedia(reducedMotionQuery);
    const activeSources = showroomStageMedia.map(() => "");
    const attempts = showroomStageMedia.map(() => 0);
    const completed = showroomStageMedia.map(() => false);
    let activeIndex = -1;
    let frame = 0;
    let titleTimer = 0;
    let titleStarted = false;
    let pausedForVisibility = false;
    let disposed = false;
    const playbackFrames = new Set<number>();
    const metadataCleanups = new Set<() => void>();

    const setStageState = (index: number, state: StageState) => {
      figures[index].dataset.mediaState = state;
      stages[index].dataset.stageState = state;
    };

    const currentVariant = (index: number) => {
      const variant = mobile.matches ? "mobile" : "desktop";
      figures[index].dataset.mediaVariant = variant;
      return showroomStageMedia[index].media.variants[variant];
    };

    const clearSource = (index: number, state: StageState = "idle") => {
      const video = videos[index];
      attempts[index] += 1;
      activeSources[index] = "";
      completed[index] = false;
      video.pause();
      video.removeAttribute("src");
      video.preload = "none";
      video.load();
      setStageState(index, state);
    };

    const ensureSource = (index: number) => {
      const video = videos[index];
      const variant = currentVariant(index);
      if (activeSources[index] === variant.src) return false;
      attempts[index] += 1;
      video.pause();
      video.src = variant.src;
      video.preload = "auto";
      video.load();
      activeSources[index] = variant.src;
      completed[index] = false;
      setStageState(index, "prepared");
      return true;
    };

    const pauseAndReset = (index: number) => {
      const video = videos[index];
      attempts[index] += 1;
      video.pause();
      completed[index] = false;
      try { video.currentTime = 0; } catch { /* The source may not have metadata yet. */ }
      if (activeSources[index]) setStageState(index, "prepared");
    };

    const playStage = (index: number, restart: boolean) => {
      ensureSource(index);
      const video = videos[index];
      const attempt = ++attempts[index];
      completed[index] = false;
      video.playbackRate = 1;
      setStageState(index, "loading");

      const begin = () => {
        if (disposed || attempt !== attempts[index] || activeIndex !== index || document.hidden) return;
        if (restart) {
          try { video.currentTime = 0; } catch { /* Metadata is still settling. */ }
        }
        void video.play().then(() => {
          if (disposed) return;
          const playbackFrame = window.requestAnimationFrame(() => {
            playbackFrames.delete(playbackFrame);
            if (!disposed && attempt === attempts[index] && activeIndex === index) setStageState(index, "playing");
          });
          playbackFrames.add(playbackFrame);
        }).catch(() => {
          if (!disposed && attempt === attempts[index]) setStageState(index, "fallback");
        });
      };

      if (video.readyState >= 1) begin();
      else {
        const handleLoadedMetadata = () => {
          metadataCleanups.delete(removeLoadedMetadata);
          begin();
        };
        const removeLoadedMetadata = () => video.removeEventListener("loadedmetadata", handleLoadedMetadata);
        metadataCleanups.add(removeLoadedMetadata);
        video.addEventListener("loadedmetadata", handleLoadedMetadata, { once: true });
      }
    };

    const syncPreparedSources = () => {
      if (reducedMotion.matches) return;
      const rootBounds = root.getBoundingClientRect();
      const firstBounds = stages[0].getBoundingClientRect();
      const desired = new Set<number>();
      if (activeIndex >= 0) {
        desired.add(activeIndex);
        if (activeIndex + 1 < stages.length) desired.add(activeIndex + 1);
      } else if (rootBounds.top < window.innerHeight * 1.4 && firstBounds.top > -window.innerHeight * 0.75) {
        desired.add(0);
      }

      videos.forEach((_, index) => {
        if (desired.has(index)) ensureSource(index);
        else if (activeSources[index]) clearSource(index);
      });
    };

    const setActiveStage = (nextIndex: number) => {
      if (nextIndex === activeIndex) return;
      const previousIndex = activeIndex;
      activeIndex = nextIndex;
      root.dataset.activeStage = nextIndex >= 0 ? showroomStageMedia[nextIndex].id : "none";
      stages.forEach((stage, index) => { stage.dataset.stageOwned = String(index === nextIndex); });
      if (previousIndex >= 0) pauseAndReset(previousIndex);
      videos.forEach((video, index) => {
        if (index !== nextIndex && !video.paused) video.pause();
      });
      syncPreparedSources();
      if (nextIndex >= 0) playStage(nextIndex, true);
    };

    const startTitleCut = () => {
      if (titleStarted || reducedMotion.matches) return;
      titleStarted = true;
      root.dataset.titleState = "black";
      titleTimer = window.setTimeout(() => {
        if (!disposed) root.dataset.titleState = "ready";
      }, editorialCutMs);
    };

    const update = () => {
      if (disposed) return;
      frame = 0;
      if (reducedMotion.matches) return;
      const viewportHeight = window.innerHeight;
      const titleBounds = title.getBoundingClientRect();
      if (titleBounds.top < viewportHeight * 0.82 && titleBounds.bottom > 0) startTitleCut();

      const ownershipY = viewportHeight * 0.5;
      let candidate = stages.findIndex((stage) => {
        const bounds = stage.getBoundingClientRect();
        return bounds.top <= ownershipY && bounds.bottom >= ownershipY;
      });
      if (activeIndex >= 0) {
        const activeBounds = stages[activeIndex].getBoundingClientRect();
        if (activeBounds.top < viewportHeight * 0.7 && activeBounds.bottom > viewportHeight * 0.3) candidate = activeIndex;
      }
      setActiveStage(candidate);
      syncPreparedSources();
    };

    const requestUpdate = () => {
      if (disposed) return;
      if (!frame) frame = window.requestAnimationFrame(update);
    };

    const applyMotionPreference = () => {
      if (disposed) return;
      if (reducedMotion.matches) {
        activeIndex = -1;
        root.dataset.reducedMotion = "true";
        root.dataset.activeStage = "none";
        root.dataset.titleState = "ready";
        videos.forEach((_, index) => clearSource(index, "static"));
        stages.forEach((stage) => { stage.dataset.stageOwned = "false"; });
      } else {
        root.dataset.reducedMotion = "false";
        if (!titleStarted) root.dataset.titleState = "waiting";
        videos.forEach((_, index) => setStageState(index, "idle"));
        requestUpdate();
      }
    };

    const handleResponsiveChange = () => {
      if (disposed || reducedMotion.matches) return;
      const playingIndex = activeIndex;
      videos.forEach((_, index) => {
        if (activeSources[index]) clearSource(index);
      });
      syncPreparedSources();
      if (playingIndex >= 0) playStage(playingIndex, true);
      requestUpdate();
    };

    const handleVisibility = () => {
      if (disposed || activeIndex < 0 || reducedMotion.matches) return;
      const video = videos[activeIndex];
      if (document.hidden) {
        pausedForVisibility = !video.paused && !completed[activeIndex];
        if (pausedForVisibility) video.pause();
      } else if (pausedForVisibility && !completed[activeIndex]) {
        pausedForVisibility = false;
        playStage(activeIndex, false);
      }
    };

    const mediaCleanups = videos.map((video, index) => {
      const handleEnded = () => {
        if (disposed) return;
        completed[index] = true;
        if (activeIndex === index) setStageState(index, "ended");
      };
      const handleError = () => {
        if (disposed) return;
        if (activeSources[index]) setStageState(index, "fallback");
      };
      video.addEventListener("ended", handleEnded);
      video.addEventListener("error", handleError);
      return () => {
        video.removeEventListener("ended", handleEnded);
        video.removeEventListener("error", handleError);
      };
    });

    window.addEventListener("scroll", requestUpdate, { passive: true });
    window.addEventListener("resize", requestUpdate);
    mobile.addEventListener("change", handleResponsiveChange);
    reducedMotion.addEventListener("change", applyMotionPreference);
    document.addEventListener("visibilitychange", handleVisibility);
    applyMotionPreference();
    window.cancelAnimationFrame(frame);
    frame = 0;
    update();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frame);
      playbackFrames.forEach((playbackFrame) => window.cancelAnimationFrame(playbackFrame));
      playbackFrames.clear();
      window.clearTimeout(titleTimer);
      window.removeEventListener("scroll", requestUpdate);
      window.removeEventListener("resize", requestUpdate);
      mobile.removeEventListener("change", handleResponsiveChange);
      reducedMotion.removeEventListener("change", applyMotionPreference);
      document.removeEventListener("visibilitychange", handleVisibility);
      metadataCleanups.forEach((cleanup) => cleanup());
      metadataCleanups.clear();
      mediaCleanups.forEach((cleanup) => cleanup());
      videos.forEach((video) => video.pause());
    };
  }, []);

  return (
    <section
      ref={rootRef}
      className="showroom"
      aria-labelledby="showroom-title"
      data-title-state="waiting"
      data-active-stage="none"
    >
      <div className="showroom__entry-cut" aria-hidden="true" />
      <header ref={titleRef} className="showroom__title-card">
        <div className="showroom__title-content">
          <p className="showroom__chapter"><span>{copy.chapter}</span><span>{copy.projectLabel}</span></p>
          <h2 id="showroom-title">{copy.title}</h2>
          <ul aria-label="Showroom range">
            {copy.descriptor.map((line) => <li key={line}>{line}</li>)}
          </ul>
        </div>
      </header>

      <div className="showroom__stages">
        {showroomStageMedia.map((stage, index) => {
          const concept = copy.concepts[stage.id];
          return (
            <div key={stage.id} className="showroom__stage-group">
              <article
                ref={(node) => { stageRefs.current[index] = node; }}
                className="showroom-stage"
                data-showroom-stage={stage.id}
                data-stage-state="idle"
                data-stage-owned="false"
                aria-labelledby={`showroom-${stage.id}-title`}
              >
                <div className="showroom-stage__plane">
                  <figure
                    ref={(node) => { mediaRefs.current[index] = node; }}
                    className="showroom-media"
                    data-media-state="idle"
                    aria-hidden="true"
                  >
                    <picture className="showroom-media__fallback">
                      <source media={mobileQuery} srcSet={stage.media.variants.mobile.poster} type="image/webp" />
                      <img src={stage.media.variants.desktop.poster} alt="" loading="lazy" decoding="async" />
                    </picture>
                    <video
                      ref={(node) => { videoRefs.current[index] = node; }}
                      className="showroom-media__video"
                      data-showroom-video={stage.id}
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
                  <header className="showroom-stage__identity">
                    <p>{concept.order} / {concept.title}</p>
                    <p>{concept.discipline}</p>
                    <h3 id={`showroom-${stage.id}-title`}>{concept.title}</h3>
                  </header>
                  <ProjectMediaLink target={stage.target} locale={locale} />
                </div>
              </article>
              {index < showroomStageMedia.length - 1 ? <div className="showroom__stage-cut" aria-hidden="true" /> : null}
            </div>
          );
        })}
      </div>

      <footer className="showroom__ending">
        <p>{copy.title}</p>
        <p>{copy.ending}</p>
        <span aria-hidden="true">02</span>
      </footer>
    </section>
  );
}
