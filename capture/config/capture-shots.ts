export type ViewportPreset = {
  width: number;
  height: number;
};

export type CaptureAction =
  | { type: "hold"; durationMs: number }
  | { type: "scrollBy"; distance: number; durationMs: number }
  | { type: "scrollToElement"; selector: string; viewportOffset: number; durationMs: number };

type CaptureShotBase = {
  id: string;
  project: string;
  url: string;
  viewport: ViewportPreset;
  outputName: string;
  readySelector: string;
  hideSelectors: string[];
  openingStabilizationMs: number;
  posterQuality: number;
  actions: CaptureAction[];
};

export type CaptureShot = CaptureShotBase & (
  | { mode: "prepared" }
  | { mode: "experience"; introSelector: string; introTimeoutMs: number }
);

export const viewportPresets = {
  desktopCinematic: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
} as const satisfies Record<string, ViewportPreset>;

const emberBaseUrl = process.env.EMBER_BASE_URL ?? "https://ember.zandeckidev.pl";

export const captureShots = [
  {
    id: "ember-smoke-desktop",
    project: "ember",
    url: emberBaseUrl,
    viewport: viewportPresets.desktopCinematic,
    outputName: "ember-smoke-desktop",
    mode: "prepared",
    readySelector: "main",
    hideSelectors: [],
    openingStabilizationMs: 500,
    posterQuality: 92,
    actions: [
      { type: "hold", durationMs: 700 },
      { type: "scrollBy", distance: 640, durationMs: 2400 },
      { type: "hold", durationMs: 700 },
    ],
  },
  {
    id: "ember-opening-desktop",
    project: "ember",
    url: emberBaseUrl,
    viewport: viewportPresets.desktopCinematic,
    outputName: "ember-opening-desktop",
    mode: "experience",
    introSelector: "[data-intro-overlay=\"true\"]",
    introTimeoutMs: 7_000,
    readySelector: "main",
    hideSelectors: [".intro__skip"],
    openingStabilizationMs: 0,
    posterQuality: 92,
    actions: [
      { type: "hold", durationMs: 1_000 },
      { type: "scrollToElement", selector: "section#story.manifesto", viewportOffset: 96, durationMs: 5_000 },
      { type: "hold", durationMs: 1_000 },
    ],
  },
  {
    id: "ember-smoke-mobile",
    project: "ember",
    url: emberBaseUrl,
    viewport: viewportPresets.mobile,
    outputName: "ember-smoke-mobile",
    mode: "prepared",
    readySelector: "main",
    hideSelectors: [],
    openingStabilizationMs: 500,
    posterQuality: 92,
    actions: [
      { type: "hold", durationMs: 700 },
      { type: "scrollBy", distance: 480, durationMs: 2400 },
      { type: "hold", durationMs: 700 },
    ],
  },
] as const satisfies readonly CaptureShot[];

export function getCaptureShot(id: string): CaptureShot | undefined {
  return captureShots.find((shot) => shot.id === id);
}
