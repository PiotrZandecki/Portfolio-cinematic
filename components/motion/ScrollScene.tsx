"use client";

import { useEffect, useRef, type ReactNode } from "react";

type EmberMediaPhase = "idle" | "preload" | "play" | "static";

const emberMediaEvent = "portfolio:ember-media-phase";

export function ScrollScene({ children }: { children: ReactNode }) {
  const sceneRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    const hero = scene.querySelector<HTMLElement>(".hero");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let mediaPhase: EmberMediaPhase = "idle";

    const setMediaPhase = (nextPhase: EmberMediaPhase) => {
      if (mediaPhase === nextPhase && scene.dataset.emberMediaPhase === nextPhase) return;
      mediaPhase = nextPhase;
      scene.dataset.emberMediaPhase = nextPhase;
      scene.dispatchEvent(new CustomEvent(emberMediaEvent, { detail: { phase: nextPhase } }));
    };

    const phaseProgress = (progress: number, start: number, end: number) =>
      Math.min(Math.max((progress - start) / (end - start), 0), 1);

    const update = () => {
      frame = 0;
      if (reducedMotion.matches) {
        scene.style.setProperty("--scene-progress", "0");
        scene.style.setProperty("--intrusion-progress", "1");
        scene.style.setProperty("--separation-progress", "0");
        scene.style.setProperty("--retirement-progress", "0");
        scene.style.setProperty("--ownership-progress", "1");
        if (hero) {
          hero.inert = false;
          hero.dataset.retired = "false";
        }
        setMediaPhase("static");
        return;
      }

      const bounds = scene.getBoundingClientRect();
      const distance = Math.max(bounds.height - window.innerHeight, 1);
      const progress = Math.min(Math.max(-bounds.top / distance, 0), 1);
      const intrusion = phaseProgress(progress, 0.18, 0.46);
      const separation = phaseProgress(progress, 0.44, 0.72);
      const retirement = phaseProgress(progress, 0.7, 0.84);
      const ownership = phaseProgress(progress, 0.68, 0.84);
      const heroRetired = progress >= 0.84;

      scene.style.setProperty("--scene-progress", progress.toFixed(4));
      scene.style.setProperty("--intrusion-progress", intrusion.toFixed(4));
      scene.style.setProperty("--separation-progress", separation.toFixed(4));
      scene.style.setProperty("--retirement-progress", retirement.toFixed(4));
      scene.style.setProperty("--ownership-progress", ownership.toFixed(4));
      if (hero) {
        hero.inert = heroRetired;
        hero.dataset.retired = String(heroRetired);
      }

      const nextMediaPhase: EmberMediaPhase = mediaPhase === "play" && progress > 0.68
        ? "play"
        : progress >= 0.84
          ? "play"
          : progress >= 0.22
            ? "preload"
            : "idle";
      setMediaPhase(nextMediaPhase);
    };

    const requestUpdate = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };

    update();
    window.addEventListener("scroll", requestUpdate, { passive: true });
    window.addEventListener("resize", requestUpdate);
    reducedMotion.addEventListener("change", requestUpdate);

    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", requestUpdate);
      window.removeEventListener("resize", requestUpdate);
      reducedMotion.removeEventListener("change", requestUpdate);
    };
  }, []);

  return (
    <div className="opening-sequence" ref={sceneRef}>
      {children}
    </div>
  );
}
