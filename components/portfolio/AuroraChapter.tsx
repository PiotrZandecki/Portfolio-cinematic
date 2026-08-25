"use client";

import { useEffect, useRef } from "react";
import { ProjectMediaLink } from "@/components/media/ProjectMediaLink";
import type { Locale, PortfolioCopy } from "@/content/portfolio";
import { auroraStageMedia, type ResponsiveVideoVariant } from "@/content/projects";

type Props = { copy: PortfolioCopy["aurora"]; locale: Locale };
type StageState = "idle" | "prepared" | "loading" | "playing" | "ended" | "fallback" | "static";

const mobileQuery = "(max-width: 700px), (max-width: 900px) and (orientation: portrait)";
const reducedMotionQuery = "(prefers-reduced-motion: reduce)";
const stageIds = auroraStageMedia.map((stage) => stage.id);

function collectMountedRefs<T>(refs: Array<T | null>, expectedCount: number) {
  const mounted: T[] = [];
  for (let index = 0; index < expectedCount; index += 1) {
    const ref = refs[index];
    if (!ref) return null;
    mounted.push(ref);
  }
  return mounted;
}

export function AuroraChapter({ copy, locale }: Props) {
  const rootRef = useRef<HTMLElement>(null);
  const titleRef = useRef<HTMLElement>(null);
  const stageRefs = useRef<Array<HTMLElement | null>>([]);
  const mediaRefs = useRef<Array<HTMLElement | null>>([]);
  const videoRefs = useRef<Array<HTMLVideoElement | null>>([]);

  useEffect(() => {
    const root = rootRef.current;
    const title = titleRef.current;
    const stages = collectMountedRefs(stageRefs.current, auroraStageMedia.length);
    const figures = collectMountedRefs(mediaRefs.current, auroraStageMedia.length);
    const videos = collectMountedRefs(videoRefs.current, auroraStageMedia.length);
    if (!root || !title || !stages || !figures || !videos) return;

    const mobile = window.matchMedia(mobileQuery);
    const reducedMotion = window.matchMedia(reducedMotionQuery);
    const activeSources = auroraStageMedia.map(() => "");
    const attempts = auroraStageMedia.map(() => 0);
    const completed = auroraStageMedia.map(() => false);
    const videoFrameCallbacks = new Map<HTMLVideoElement, number>();
    const playbackFrames = new Set<number>();
    const metadataCleanups = new Set<() => void>();
    let activeIndex = -1;
    let frame = 0;
    let pausedForVisibility = false;
    let disposed = false;

    const setStageState = (index: number, state: StageState) => {
      const figure = figures[index];
      const stage = stages[index];
      if (disposed || !figure?.isConnected || !stage?.isConnected) return;
      figure.dataset.mediaState = state;
      stage.dataset.stageState = state;
    };

    const currentVariant = (index: number): ResponsiveVideoVariant => {
      const variant = auroraStageMedia[index].media.variants[mobile.matches ? "mobile" : "desktop"];
      if (!disposed && figures[index]?.isConnected) figures[index].dataset.mediaVariant = mobile.matches ? "mobile" : "desktop";
      return variant;
    };

    const cancelFirstFrameReveal = (video: HTMLVideoElement) => {
      const callback = videoFrameCallbacks.get(video);
      if (callback !== undefined && "cancelVideoFrameCallback" in video) video.cancelVideoFrameCallback(callback);
      videoFrameCallbacks.delete(video);
    };

    const clearSource = (index: number, state: StageState = "idle") => {
      const video = videos[index];
      attempts[index] += 1;
      cancelFirstFrameReveal(video);
      activeSources[index] = "";
      completed[index] = false;
      if (video?.isConnected) {
        video.pause();
        video.removeAttribute("src");
        video.preload = "none";
        video.load();
      }
      setStageState(index, state);
    };

    const ensureSource = (index: number) => {
      if (disposed || reducedMotion.matches) return false;
      const video = videos[index];
      const variant = currentVariant(index);
      if (!video?.isConnected || activeSources[index] === variant.src) return false;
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

    const pauseStage = (index: number) => {
      const video = videos[index];
      attempts[index] += 1;
      cancelFirstFrameReveal(video);
      if (!video?.isConnected) return;
      video.pause();
      setStageState(index, completed[index] ? "ended" : activeSources[index] ? "prepared" : "idle");
    };

    const revealFirstFrame = (index: number, attempt: number) => {
      const video = videos[index];
      const reveal = () => {
        videoFrameCallbacks.delete(video);
        if (!disposed && attempt === attempts[index] && activeIndex === index && video.isConnected) {
          setStageState(index, "playing");
        }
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
      if (disposed || reducedMotion.matches || activeIndex !== index) return;
      ensureSource(index);
      const video = videos[index];
      if (!video?.isConnected || !activeSources[index]) return;
      const attempt = ++attempts[index];
      video.playbackRate = 1;
      videos.forEach((candidate, candidateIndex) => {
        if (candidateIndex !== index && candidate?.isConnected && !candidate.paused) candidate.pause();
      });
      setStageState(index, "loading");

      const begin = () => {
        if (disposed || attempt !== attempts[index] || activeIndex !== index || document.hidden || !video.isConnected) return;
        if (restart) {
          completed[index] = false;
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
      if (disposed || reducedMotion.matches) return;
      const desired = new Set<number>();
      if (activeIndex >= 0) {
        desired.add(activeIndex);
        if (activeIndex + 1 < stages.length) desired.add(activeIndex + 1);
      } else {
        stages.forEach((stage, index) => {
          const bounds = stage.getBoundingClientRect();
          if (completed[index] && bounds.bottom > -window.innerHeight * 0.65 && bounds.top < window.innerHeight * 1.2) {
            desired.add(index);
          }
        });
        const upcoming = stages.findIndex((stage) => {
          const bounds = stage.getBoundingClientRect();
          return bounds.bottom > 0 && bounds.top > -window.innerHeight * 0.35 && bounds.top < window.innerHeight * 1.45;
        });
        if (upcoming >= 0) desired.add(upcoming);
      }

      videos.forEach((_, index) => {
        if (desired.has(index)) ensureSource(index);
        else if (activeSources[index]) clearSource(index);
      });
    };

    const setActiveStage = (requestedIndex: number) => {
      const nextIndex = requestedIndex >= 0 && requestedIndex < stages.length ? requestedIndex : -1;
      if (nextIndex === activeIndex) return;
      const previousIndex = activeIndex;
      activeIndex = nextIndex;
      root.dataset.activeStage = nextIndex >= 0 ? stageIds[nextIndex] : "none";
      stages.forEach((stage, index) => { stage.dataset.stageOwned = String(index === nextIndex); });
      if (previousIndex >= 0) pauseStage(previousIndex);
      videos.forEach((video, index) => {
        if (index !== nextIndex && video?.isConnected && !video.paused) video.pause();
      });
      syncPreparedSources();
      if (nextIndex >= 0) playStage(nextIndex, true);
    };

    const update = () => {
      if (disposed) return;
      frame = 0;
      const viewportHeight = window.innerHeight;
      const titleBounds = title.getBoundingClientRect();
      const titleProgress = Math.min(Math.max((viewportHeight - titleBounds.top) / (viewportHeight * 0.88), 0), 1);
      root.style.setProperty("--aurora-title-progress", titleProgress.toFixed(4));

      if (reducedMotion.matches) return;
      const ownershipY = viewportHeight * 0.52;
      let candidate = stages.findIndex((stage) => {
        const bounds = stage.getBoundingClientRect();
        return bounds.top <= ownershipY && bounds.bottom >= ownershipY;
      });

      if (activeIndex >= 0) {
        const activeBounds = stages[activeIndex].getBoundingClientRect();
        if (activeBounds.top < viewportHeight * 0.78 && activeBounds.bottom > viewportHeight * 0.22) candidate = activeIndex;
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
      activeIndex = -1;
      root.dataset.activeStage = "none";
      stages.forEach((stage) => { stage.dataset.stageOwned = "false"; });
      if (reducedMotion.matches) {
        root.dataset.reducedMotion = "true";
        root.style.setProperty("--aurora-title-progress", "1");
        videos.forEach((_, index) => {
          currentVariant(index);
          clearSource(index, "static");
        });
      } else {
        root.dataset.reducedMotion = "false";
        videos.forEach((_, index) => {
          currentVariant(index);
          setStageState(index, "idle");
        });
        requestUpdate();
      }
    };

    const handleResponsiveChange = () => {
      if (disposed) return;
      activeIndex = -1;
      pausedForVisibility = false;
      root.dataset.activeStage = "none";
      stages.forEach((stage) => { stage.dataset.stageOwned = "false"; });
      videos.forEach((_, index) => {
        currentVariant(index);
        clearSource(index, reducedMotion.matches ? "static" : "idle");
      });
      requestUpdate();
    };

    const handleVisibility = () => {
      if (disposed || activeIndex < 0 || reducedMotion.matches) return;
      const video = videos[activeIndex];
      if (!video?.isConnected) return;
      if (document.hidden) {
        pausedForVisibility = !video.paused && !completed[activeIndex];
        if (pausedForVisibility) video.pause();
        return;
      }
      if (!pausedForVisibility || completed[activeIndex]) return;
      pausedForVisibility = false;
      playStage(activeIndex, false);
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
      videos.forEach((video) => {
        video.pause();
        video.removeAttribute("src");
        video.load();
      });
    };
  }, []);

  return (
    <section
      ref={rootRef}
      className="aurora"
      aria-labelledby="aurora-title"
      data-active-stage="none"
      data-reduced-motion="false"
    >
      <div className="aurora__threshold" aria-hidden="true"><span /></div>

      <header ref={titleRef} className="aurora__title-card">
        <p>{copy.chapter} / {copy.category}</p>
        <h2 id="aurora-title">{copy.title}</h2>
        <ul aria-label="AURORA project qualities">
          {copy.descriptor.map((item) => <li key={item}>{item}</li>)}
        </ul>
      </header>

      <div className="aurora__stages">
        {auroraStageMedia.map((stage, index) => {
          const stageCopy = copy.stages[stage.id];
          return (
            <div key={stage.id} className={"aurora__stage-group aurora__stage-group--" + stage.id}>
              <article
                ref={(node) => { stageRefs.current[index] = node; }}
                className="aurora-stage"
                data-aurora-stage={stage.id}
                data-stage-state="idle"
                data-stage-owned="false"
                aria-labelledby={"aurora-" + stage.id + "-title"}
              >
                <div className="aurora-stage__plane">
                  <header className="aurora-stage__identity">
                    <p>{stageCopy.order} / {stageCopy.eyebrow}</p>
                    <h3 id={"aurora-" + stage.id + "-title"}>{stageCopy.title}</h3>
                    <p>{stageCopy.description}</p>
                  </header>
                  <figure
                    ref={(node) => { mediaRefs.current[index] = node; }}
                    className="aurora-media"
                    data-media-state="idle"
                    data-media-variant="desktop"
                  >
                    <picture className="aurora-media__fallback">
                      <source media={mobileQuery} srcSet={stage.media.variants.mobile.poster} type="image/webp" />
                      <img src={stage.media.variants.desktop.poster} alt="" loading="lazy" decoding="async" />
                    </picture>
                    <video
                      ref={(node) => { videoRefs.current[index] = node; }}
                      className="aurora-media__video"
                      data-aurora-video={stage.id}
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
                    <ProjectMediaLink target={stage.target} locale={locale} />
                  </figure>
                </div>
              </article>
              {index === 0 ? <div className="aurora__stage-transition" aria-hidden="true"><span /></div> : null}
            </div>
          );
        })}
      </div>

      <footer className="aurora-finale" data-main-work-finale>
        <p>{copy.finaleMarker}</p>
        <h3>{copy.finaleCopy}</h3>
        <span>{copy.developerBridge}</span>
      </footer>
    </section>
  );
}
