"use client";

/* eslint-disable @next/next/no-img-element -- Approved capture posters must remain byte-identical and source-selective. */

import { useEffect, useRef } from "react";
import { ProjectMediaLink } from "@/components/media/ProjectMediaLink";
import type { Locale, PortfolioCopy } from "@/content/portfolio";
import { greenhouseStageMedia, type GreenhouseStageId, type ResponsiveVideoVariant } from "@/content/projects";

type Props = { copy: PortfolioCopy["greenhouse"]; locale: Locale };
type StageState = "idle" | "prepared" | "loading" | "playing" | "ended" | "fallback" | "static";

const mobileQuery = "(max-width: 700px), (max-width: 900px) and (orientation: portrait)";
const reducedMotionQuery = "(prefers-reduced-motion: reduce)";
const stageIds = greenhouseStageMedia.map((stage) => stage.id);

function collectMountedRefs<T>(refs: Array<T | null>, expectedCount: number) {
  const mounted: T[] = [];
  for (let index = 0; index < expectedCount; index += 1) {
    const ref = refs[index];
    if (!ref) return null;
    mounted.push(ref);
  }
  return mounted;
}

function stageVariant(index: number, mobile: boolean): ResponsiveVideoVariant | null {
  const stage = greenhouseStageMedia[index];
  if (stage.id === "place") return stage.media.variants[mobile ? "mobile" : "desktop"];
  return mobile ? null : stage.media.variants.desktop;
}

export function GreenhouseChapter({ copy, locale }: Props) {
  const rootRef = useRef<HTMLElement>(null);
  const titleRef = useRef<HTMLElement>(null);
  const stageRefs = useRef<Array<HTMLElement | null>>([]);
  const mediaRefs = useRef<Array<HTMLElement | null>>([]);
  const videoRefs = useRef<Array<HTMLVideoElement | null>>([]);
  const galleryPosterRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    const title = titleRef.current;
    const stages = collectMountedRefs(stageRefs.current, greenhouseStageMedia.length);
    const figures = collectMountedRefs(mediaRefs.current, greenhouseStageMedia.length);
    const videos = collectMountedRefs(videoRefs.current, greenhouseStageMedia.length);
    const galleryPoster = galleryPosterRef.current;
    if (!root || !title || !stages || !figures || !videos || !galleryPoster) return;

    const mobile = window.matchMedia(mobileQuery);
    const reducedMotion = window.matchMedia(reducedMotionQuery);
    const activeSources = greenhouseStageMedia.map(() => "");
    const attempts = greenhouseStageMedia.map(() => 0);
    const completed = greenhouseStageMedia.map(() => false);
    let activeIndex = -1;
    let frame = 0;
    let pausedForVisibility = false;
    let disposed = false;
    const playbackFrames = new Set<number>();
    const videoFrameCallbacks = new Map<HTMLVideoElement, number>();
    const metadataCleanups = new Set<() => void>();

    const availableIndexes = () => mobile.matches ? [0] : [0, 1];

    const setStageState = (index: number, state: StageState) => {
      const figure = figures[index];
      const stage = stages[index];
      if (disposed || !figure || !stage) return;
      figure.dataset.mediaState = state;
      stage.dataset.stageState = state;
    };

    const syncGalleryPoster = () => {
      const poster = greenhouseStageMedia[1].media.variants.desktop.poster;
      if (mobile.matches) {
        galleryPoster.removeAttribute("src");
        galleryPoster.removeAttribute("srcset");
        return;
      }
      if (galleryPoster.getAttribute("src") !== poster) galleryPoster.src = poster;
    };

    const currentVariant = (index: number) => {
      const variant = stageVariant(index, mobile.matches);
      figures[index].dataset.mediaVariant = variant ? (mobile.matches ? "mobile" : "desktop") : "none";
      return variant;
    };

    const cancelFirstFrameReveal = (video: HTMLVideoElement) => {
      const callback = videoFrameCallbacks.get(video);
      if (callback === undefined || !("cancelVideoFrameCallback" in video)) return;
      video.cancelVideoFrameCallback(callback);
      videoFrameCallbacks.delete(video);
    };

    const clearSource = (index: number, state: StageState = "idle") => {
      const video = videos[index];
      attempts[index] += 1;
      cancelFirstFrameReveal(video);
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
      if (!variant) {
        if (activeSources[index]) clearSource(index);
        return false;
      }
      if (activeSources[index] === variant.src) return false;
      attempts[index] += 1;
      cancelFirstFrameReveal(video);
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
      cancelFirstFrameReveal(video);
      video.pause();
      completed[index] = false;
      try { video.currentTime = 0; } catch { /* The source may not have metadata yet. */ }
      if (activeSources[index]) setStageState(index, "prepared");
    };

    const revealFirstFrame = (index: number, attempt: number) => {
      const video = videos[index];
      const reveal = () => {
        videoFrameCallbacks.delete(video);
        if (!disposed && attempt === attempts[index] && activeIndex === index) setStageState(index, "playing");
      };
      if ("requestVideoFrameCallback" in video) {
        const callback = video.requestVideoFrameCallback(reveal);
        videoFrameCallbacks.set(video, callback);
      } else {
        const playbackFrame = window.requestAnimationFrame(() => {
          playbackFrames.delete(playbackFrame);
          reveal();
        });
        playbackFrames.add(playbackFrame);
      }
    };

    const playStage = (index: number, restart: boolean) => {
      if (!availableIndexes().includes(index)) return;
      ensureSource(index);
      const video = videos[index];
      if (!activeSources[index]) return;
      const attempt = ++attempts[index];
      completed[index] = false;
      video.playbackRate = 1;
      videos.forEach((candidate, candidateIndex) => {
        if (candidateIndex !== index && !candidate.paused) candidate.pause();
      });
      setStageState(index, "loading");

      const begin = () => {
        if (disposed || attempt !== attempts[index] || activeIndex !== index || document.hidden) return;
        if (restart) {
          try { video.currentTime = 0; } catch { /* Metadata is still settling. */ }
        }
        void video.play().then(() => revealFirstFrame(index, attempt)).catch(() => {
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
      syncGalleryPoster();
      if (reducedMotion.matches) return;
      const desired = new Set<number>();
      const available = availableIndexes();
      if (activeIndex >= 0 && available.includes(activeIndex)) {
        desired.add(activeIndex);
        const activePosition = available.indexOf(activeIndex);
        const nextIndex = available[activePosition + 1];
        if (nextIndex !== undefined) desired.add(nextIndex);
      } else {
        const upcoming = available.find((index) => {
          const bounds = stages[index].getBoundingClientRect();
          return bounds.top > -window.innerHeight * 0.8 && bounds.top < window.innerHeight * 1.55;
        });
        if (upcoming !== undefined) desired.add(upcoming);
      }

      videos.forEach((_, index) => {
        if (desired.has(index)) ensureSource(index);
        else if (activeSources[index]) clearSource(index);
      });
    };

    const setActiveStage = (requestedIndex: number) => {
      const nextIndex = availableIndexes().includes(requestedIndex) ? requestedIndex : -1;
      if (nextIndex === activeIndex) return;
      const previousIndex = activeIndex;
      activeIndex = nextIndex;
      root.dataset.activeStage = nextIndex >= 0 ? stageIds[nextIndex] : "none";
      stages.forEach((stage, index) => { stage.dataset.stageOwned = String(index === nextIndex); });
      if (previousIndex >= 0) pauseAndReset(previousIndex);
      videos.forEach((video, index) => {
        if (index !== nextIndex && !video.paused) video.pause();
      });
      syncPreparedSources();
      if (nextIndex >= 0) playStage(nextIndex, true);
    };

    const update = () => {
      if (disposed) return;
      frame = 0;
      const viewportHeight = window.innerHeight;
      const titleBounds = title.getBoundingClientRect();
      const titleProgress = Math.min(Math.max((viewportHeight - titleBounds.top) / (viewportHeight * 0.92), 0), 1);
      root.style.setProperty("--greenhouse-title-progress", titleProgress.toFixed(4));

      if (reducedMotion.matches) return;
      const ownershipY = viewportHeight * 0.5;
      let candidate = availableIndexes().find((index) => {
        const bounds = stages[index].getBoundingClientRect();
        return bounds.top <= ownershipY && bounds.bottom >= ownershipY;
      }) ?? -1;

      if (activeIndex >= 0) {
        const activeBounds = stages[activeIndex].getBoundingClientRect();
        if (activeBounds.top < viewportHeight * 0.72 && activeBounds.bottom > viewportHeight * 0.28) {
          candidate = activeIndex;
        }
      }
      setActiveStage(candidate);
      syncPreparedSources();
    };

    const requestUpdate = () => {
      if (disposed || frame) return;
      frame = window.requestAnimationFrame(update);
    };

    const applyMotionPreference = () => {
      if (disposed) return;
      if (reducedMotion.matches) {
        activeIndex = -1;
        root.dataset.reducedMotion = "true";
        root.dataset.activeStage = "none";
        root.style.setProperty("--greenhouse-title-progress", "1");
        syncGalleryPoster();
        videos.forEach((_, index) => clearSource(index, "static"));
        stages.forEach((stage) => { stage.dataset.stageOwned = "false"; });
      } else {
        root.dataset.reducedMotion = "false";
        videos.forEach((_, index) => setStageState(index, "idle"));
        requestUpdate();
      }
    };

    const handleResponsiveChange = () => {
      if (disposed) return;
      const previousIndex = activeIndex;
      activeIndex = -1;
      root.dataset.activeStage = "none";
      stages.forEach((stage) => { stage.dataset.stageOwned = "false"; });
      videos.forEach((_, index) => clearSource(index, reducedMotion.matches ? "static" : "idle"));
      syncGalleryPoster();
      if (!reducedMotion.matches && previousIndex === 0) {
        activeIndex = 0;
        root.dataset.activeStage = "place";
        stages[0].dataset.stageOwned = "true";
        syncPreparedSources();
        playStage(0, true);
      }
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
        if (!disposed && activeSources[index]) setStageState(index, "fallback");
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
    syncGalleryPoster();
    applyMotionPreference();
    window.cancelAnimationFrame(frame);
    frame = 0;
    update();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frame);
      playbackFrames.forEach((playbackFrame) => window.cancelAnimationFrame(playbackFrame));
      playbackFrames.clear();
      videoFrameCallbacks.forEach((callback, video) => {
        if ("cancelVideoFrameCallback" in video) video.cancelVideoFrameCallback(callback);
      });
      videoFrameCallbacks.clear();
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
      className="greenhouse"
      aria-labelledby="greenhouse-title"
      data-active-stage="none"
      data-reduced-motion="false"
    >
      <div className="greenhouse__threshold" aria-hidden="true">
        <span />
      </div>

      <header ref={titleRef} className="greenhouse__title-card">
        <div className="greenhouse__title-light" aria-hidden="true" />
        <div className="greenhouse__title-content">
          <p className="greenhouse__chapter">{copy.chapter} / {copy.location}</p>
          <h2 id="greenhouse-title">{copy.title}</h2>
          <p className="greenhouse__property-label">{copy.propertyLabel}</p>
          <ul aria-label="GREENHOUSE project qualities">
            {copy.descriptor.map((line) => <li key={line}>{line}</li>)}
          </ul>
          <ul className="greenhouse__properties" aria-label="GREENHOUSE properties">
            <li>Fern House</li>
            <li>Olive House</li>
          </ul>
        </div>
      </header>

      <div className="greenhouse__stages">
        {greenhouseStageMedia.map((stage, index) => {
          const concept = copy.concepts[stage.id as GreenhouseStageId];
          const place = stage.id === "place";
          return (
            <div key={stage.id} className={"greenhouse__stage-group greenhouse__stage-group--" + stage.id}>
              <article
                ref={(node) => { stageRefs.current[index] = node; }}
                className="greenhouse-stage"
                data-greenhouse-stage={stage.id}
                data-stage-state="idle"
                data-stage-owned="false"
                aria-labelledby={"greenhouse-" + stage.id + "-title"}
              >
                <div className="greenhouse-stage__plane">
                  <figure
                    ref={(node) => { mediaRefs.current[index] = node; }}
                    className="greenhouse-media"
                    data-media-state="idle"
                    aria-hidden="true"
                  >
                    <picture className="greenhouse-media__fallback">
                      {place ? (
                        <>
                          <source media={mobileQuery} srcSet={greenhouseStageMedia[0].media.variants.mobile.poster} type="image/webp" />
                          <img src={greenhouseStageMedia[0].media.variants.desktop.poster} alt="" loading="lazy" decoding="async" />
                        </>
                      ) : (
                        <img ref={galleryPosterRef} alt="" loading="lazy" decoding="async" />
                      )}
                    </picture>
                    <video
                      ref={(node) => { videoRefs.current[index] = node; }}
                      className="greenhouse-media__video"
                      data-greenhouse-video={stage.id}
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

                  <header className="greenhouse-stage__identity">
                    <p>{concept.order} / {concept.title}</p>
                    <p>{concept.context}</p>
                    <h3 id={"greenhouse-" + stage.id + "-title"}>{concept.title}</h3>
                  </header>
                  <ProjectMediaLink target={stage.target} locale={locale} />
                </div>
              </article>
              {place ? <div className="greenhouse__stage-transition" aria-hidden="true"><span /></div> : null}
            </div>
          );
        })}
      </div>

      <footer className="greenhouse__ending">
        <div>
          <p>{copy.title}</p>
          <p>{copy.ending}</p>
        </div>
        <span className="greenhouse__ending-light" aria-hidden="true" />
      </footer>
    </section>
  );
}
