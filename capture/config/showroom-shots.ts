import { viewportPresets, type ViewportPreset } from "./capture-shots.ts";

export type ShowroomCaptureType = "deterministic" | "deterministic-interaction" | "hybrid" | "realtime";

type ShowroomShotBase = {
  id: string;
  concept: "roastery" | "northline" | "velocity";
  captureType: ShowroomCaptureType;
  route: string;
  expectedTitle: string;
  viewport: ViewportPreset;
  mobile: boolean;
  outputName: string;
  durationRangeSeconds: readonly [number, number];
  openingHoldFrames: number;
  closingHoldFrames: number;
  reusePosterFromOutputName?: string;
};

export type ShowroomScrollShot = ShowroomShotBase & {
  captureType: "deterministic" | "hybrid";
  startSelector?: "#atmosphere";
  startViewportOffset?: number;
  targetSelector: "#story" | "#overview" | "#atmosphere figure:first-of-type" | "#story > [class*=\"storyLayout\"]";
  targetViewportOffset: number;
  scrollFrameCount: number;
  baselineOutputName?: string;
  baselineEndpointExtensionVh?: number;
  endpointExtensionVh?: number;
  baselineEndpointExtensionPx?: number;
  endpointExtensionPx?: number;
  posterFrame?: "opening";
};

export type ShowroomRealtimeShot = ShowroomShotBase & {
  captureType: "realtime";
  targetSelector: "#precision";
  targetViewportOffset: number;
  initialRangeValue: number;
  finalRangeValue: number;
  interactionDurationMs: number;
  framingLabelSelector?: "[class*=\"comparisonLabel\"]";
  framingFrameSelector?: "[class*=\"comparisonFrame\"]";
};

export type ShowroomDeterministicInteractionShot = ShowroomShotBase & {
  captureType: "deterministic-interaction";
  targetSelector: "#precision";
  targetViewportOffset: 0;
  initialRangeValue: number;
  finalRangeValue: number;
  interactionStartFrame: number;
  interactionFrameCount: number;
  cameraFrameCount: number;
  framingLabelSelector: "[class*=\"comparisonLabel\"]";
  framingFrameSelector: "[class*=\"comparisonFrame\"]";
  resultSelector: "[class*=\"precisionStats\"]";
  cameraStartViewportOffset: number;
  cameraEndBottomInset: number;
};

export type ShowroomShot = ShowroomScrollShot | ShowroomRealtimeShot | ShowroomDeterministicInteractionShot;

const showroomBaseUrl = "https://showroom.zandeckidev.pl";

export const showroomShots = [
  {
    id: "showroom-roastery-desktop",
    concept: "roastery",
    captureType: "deterministic",
    route: `${showroomBaseUrl}/concepts/roastery`,
    expectedTitle: "The Roastery — Hospitality Concept | Z-TECH Showroom",
    viewport: viewportPresets.desktopCinematic,
    mobile: false,
    outputName: "showroom-roastery-desktop",
    durationRangeSeconds: [3.5, 4.5],
    openingHoldFrames: 45,
    startSelector: "#atmosphere",
    startViewportOffset: 104,
    targetSelector: "#atmosphere figure:first-of-type",
    targetViewportOffset: 104,
    scrollFrameCount: 150,
    closingHoldFrames: 45,
  },
  {
    id: "showroom-roastery-mobile",
    concept: "roastery",
    captureType: "deterministic",
    route: `${showroomBaseUrl}/concepts/roastery`,
    expectedTitle: "The Roastery — Hospitality Concept | Z-TECH Showroom",
    viewport: viewportPresets.mobile,
    mobile: true,
    outputName: "showroom-roastery-mobile",
    durationRangeSeconds: [3, 4],
    openingHoldFrames: 45,
    targetSelector: "#story",
    targetViewportOffset: 72,
    scrollFrameCount: 120,
    closingHoldFrames: 45,
  },
  {
    id: "showroom-northline-desktop",
    concept: "northline",
    captureType: "hybrid",
    route: `${showroomBaseUrl}/concepts/northline`,
    expectedTitle: "Northline — Construction Concept | Z-TECH Showroom",
    viewport: viewportPresets.desktopCinematic,
    mobile: false,
    outputName: "showroom-northline-desktop",
    durationRangeSeconds: [3, 4],
    openingHoldFrames: 60,
    targetSelector: "#overview",
    targetViewportOffset: 96,
    scrollFrameCount: 105,
    closingHoldFrames: 45,
  },
  {
    id: "showroom-northline-mobile",
    concept: "northline",
    captureType: "hybrid",
    route: `${showroomBaseUrl}/concepts/northline`,
    expectedTitle: "Northline — Construction Concept | Z-TECH Showroom",
    viewport: viewportPresets.mobile,
    mobile: true,
    outputName: "showroom-northline-mobile",
    durationRangeSeconds: [3, 3.8],
    openingHoldFrames: 66,
    targetSelector: "#overview",
    targetViewportOffset: 72,
    scrollFrameCount: 96,
    closingHoldFrames: 42,
  },
  {
    id: "showroom-velocity-desktop",
    concept: "velocity",
    captureType: "realtime",
    route: `${showroomBaseUrl}/concepts/velocity`,
    expectedTitle: "Velocity — Automotive Concept | Z-TECH Showroom",
    viewport: viewportPresets.desktopCinematic,
    mobile: false,
    outputName: "showroom-velocity-desktop",
    durationRangeSeconds: [2.8, 3.5],
    openingHoldFrames: 48,
    targetSelector: "#precision",
    targetViewportOffset: 84,
    initialRangeValue: 58,
    finalRangeValue: 76,
    interactionDurationMs: 900,
    closingHoldFrames: 72,
  },
  {
    id: "showroom-velocity-mobile",
    concept: "velocity",
    captureType: "realtime",
    route: `${showroomBaseUrl}/concepts/velocity`,
    expectedTitle: "Velocity — Automotive Concept | Z-TECH Showroom",
    viewport: viewportPresets.mobile,
    mobile: true,
    outputName: "showroom-velocity-mobile",
    durationRangeSeconds: [3, 4],
    openingHoldFrames: 54,
    targetSelector: "#precision",
    targetViewportOffset: 64,
    initialRangeValue: 58,
    finalRangeValue: 76,
    interactionDurationMs: 900,
    closingHoldFrames: 78,
  },
] as const satisfies readonly ShowroomShot[];

export const showroomCorrectionShots = [
  {
    id: "showroom-roastery-desktop-v2",
    concept: "roastery",
    captureType: "deterministic",
    route: `${showroomBaseUrl}/concepts/roastery`,
    expectedTitle: "The Roastery — Hospitality Concept | Z-TECH Showroom",
    viewport: viewportPresets.desktopCinematic,
    mobile: false,
    outputName: "showroom-roastery-desktop-v2",
    durationRangeSeconds: [4, 5],
    openingHoldFrames: 54,
    targetSelector: "#story",
    targetViewportOffset: 72,
    scrollFrameCount: 180,
    closingHoldFrames: 54,
    posterFrame: "opening",
  },
  {
    id: "showroom-roastery-mobile-v2",
    concept: "roastery",
    captureType: "deterministic",
    route: `${showroomBaseUrl}/concepts/roastery`,
    expectedTitle: "The Roastery — Hospitality Concept | Z-TECH Showroom",
    viewport: viewportPresets.mobile,
    mobile: true,
    outputName: "showroom-roastery-mobile-v2",
    durationRangeSeconds: [3.8, 4.3],
    openingHoldFrames: 45,
    targetSelector: "#story > [class*=\"storyLayout\"]",
    targetViewportOffset: 72,
    scrollFrameCount: 150,
    closingHoldFrames: 45,
  },
  {
    id: "showroom-velocity-desktop-v2",
    concept: "velocity",
    captureType: "realtime",
    route: `${showroomBaseUrl}/concepts/velocity`,
    expectedTitle: "Velocity — Automotive Concept | Z-TECH Showroom",
    viewport: viewportPresets.desktopCinematic,
    mobile: false,
    outputName: "showroom-velocity-desktop-v2",
    durationRangeSeconds: [3, 4],
    openingHoldFrames: 60,
    targetSelector: "#precision",
    targetViewportOffset: 0,
    initialRangeValue: 58,
    finalRangeValue: 76,
    interactionDurationMs: 900,
    closingHoldFrames: 78,
    framingLabelSelector: "[class*=\"comparisonLabel\"]",
    framingFrameSelector: "[class*=\"comparisonFrame\"]",
  },
  {
    id: "showroom-velocity-mobile-v2",
    concept: "velocity",
    captureType: "realtime",
    route: `${showroomBaseUrl}/concepts/velocity`,
    expectedTitle: "Velocity — Automotive Concept | Z-TECH Showroom",
    viewport: viewportPresets.mobile,
    mobile: true,
    outputName: "showroom-velocity-mobile-v2",
    durationRangeSeconds: [3.5, 4.5],
    openingHoldFrames: 66,
    targetSelector: "#precision",
    targetViewportOffset: 0,
    initialRangeValue: 58,
    finalRangeValue: 76,
    interactionDurationMs: 1_000,
    closingHoldFrames: 84,
    framingLabelSelector: "[class*=\"comparisonLabel\"]",
    framingFrameSelector: "[class*=\"comparisonFrame\"]",
  },
] as const satisfies readonly ShowroomShot[];

export const showroomV3CorrectionShots = [
  {
    id: "showroom-roastery-desktop-v3",
    concept: "roastery",
    captureType: "deterministic",
    route: `${showroomBaseUrl}/concepts/roastery`,
    expectedTitle: "The Roastery — Hospitality Concept | Z-TECH Showroom",
    viewport: viewportPresets.desktopCinematic,
    mobile: false,
    outputName: "showroom-roastery-desktop-v3",
    durationRangeSeconds: [5, 5.4],
    openingHoldFrames: 54,
    targetSelector: "#story",
    targetViewportOffset: 72,
    scrollFrameCount: 198,
    closingHoldFrames: 60,
    posterFrame: "opening",
  },
  {
    id: "showroom-velocity-desktop-v3",
    concept: "velocity",
    captureType: "deterministic-interaction",
    route: `${showroomBaseUrl}/concepts/velocity`,
    expectedTitle: "Velocity — Automotive Concept | Z-TECH Showroom",
    viewport: viewportPresets.desktopCinematic,
    mobile: false,
    outputName: "showroom-velocity-desktop-v3",
    durationRangeSeconds: [4.2, 4.6],
    openingHoldFrames: 36,
    closingHoldFrames: 54,
    targetSelector: "#precision",
    targetViewportOffset: 0,
    initialRangeValue: 58,
    finalRangeValue: 76,
    interactionStartFrame: 61,
    interactionFrameCount: 72,
    cameraFrameCount: 174,
    framingLabelSelector: "[class*=\"comparisonLabel\"]",
    framingFrameSelector: "[class*=\"comparisonFrame\"]",
    resultSelector: "[class*=\"precisionStats\"]",
    cameraStartViewportOffset: 165,
    cameraEndBottomInset: 10,
  },
  {
    id: "showroom-velocity-mobile-v3",
    concept: "velocity",
    captureType: "deterministic-interaction",
    route: `${showroomBaseUrl}/concepts/velocity`,
    expectedTitle: "Velocity — Automotive Concept | Z-TECH Showroom",
    viewport: viewportPresets.mobile,
    mobile: true,
    outputName: "showroom-velocity-mobile-v3",
    durationRangeSeconds: [4.6, 5],
    openingHoldFrames: 42,
    closingHoldFrames: 57,
    targetSelector: "#precision",
    targetViewportOffset: 0,
    initialRangeValue: 58,
    finalRangeValue: 76,
    interactionStartFrame: 64,
    interactionFrameCount: 78,
    cameraFrameCount: 189,
    framingLabelSelector: "[class*=\"comparisonLabel\"]",
    framingFrameSelector: "[class*=\"comparisonFrame\"]",
    resultSelector: "[class*=\"precisionStats\"]",
    cameraStartViewportOffset: 100,
    cameraEndBottomInset: 20,
  },
] as const satisfies readonly ShowroomShot[];

export const showroomV4CorrectionShots = [
  {
    id: "showroom-roastery-desktop-v4",
    concept: "roastery",
    captureType: "deterministic",
    route: `${showroomBaseUrl}/concepts/roastery`,
    expectedTitle: "The Roastery — Hospitality Concept | Z-TECH Showroom",
    viewport: viewportPresets.desktopCinematic,
    mobile: false,
    outputName: "showroom-roastery-desktop-v4",
    durationRangeSeconds: [5.1, 5.3],
    openingHoldFrames: 54,
    targetSelector: "#story",
    targetViewportOffset: 72,
    scrollFrameCount: 204,
    closingHoldFrames: 54,
    posterFrame: "opening",
  },
] as const satisfies readonly ShowroomShot[];

export const showroomEndpointPassShots = [
  {
    id: "showroom-roastery-desktop-v5",
    concept: "roastery",
    captureType: "deterministic",
    route: `${showroomBaseUrl}/concepts/roastery`,
    expectedTitle: "The Roastery — Hospitality Concept | Z-TECH Showroom",
    viewport: viewportPresets.desktopCinematic,
    mobile: false,
    outputName: "showroom-roastery-desktop-v5",
    durationRangeSeconds: [5.45, 5.65],
    openingHoldFrames: 54,
    targetSelector: "#story",
    targetViewportOffset: 72,
    scrollFrameCount: 204,
    endpointExtensionVh: 0.10,
    closingHoldFrames: 54,
    posterFrame: "opening",
    reusePosterFromOutputName: "showroom-roastery-desktop-v4",
  },
  {
    id: "showroom-northline-desktop-v2",
    concept: "northline",
    captureType: "hybrid",
    route: `${showroomBaseUrl}/concepts/northline`,
    expectedTitle: "Northline — Construction Concept | Z-TECH Showroom",
    viewport: viewportPresets.desktopCinematic,
    mobile: false,
    outputName: "showroom-northline-desktop-v2",
    durationRangeSeconds: [3.55, 3.8],
    openingHoldFrames: 60,
    targetSelector: "#overview",
    targetViewportOffset: 96,
    scrollFrameCount: 105,
    endpointExtensionVh: 0.10,
    closingHoldFrames: 45,
    reusePosterFromOutputName: "showroom-northline-desktop",
  },
] as const satisfies readonly ShowroomShot[];

export const showroomEndpointPassV2Shots = [
  {
    id: "showroom-roastery-desktop-v6",
    concept: "roastery",
    captureType: "deterministic",
    route: `${showroomBaseUrl}/concepts/roastery`,
    expectedTitle: "The Roastery — Hospitality Concept | Z-TECH Showroom",
    viewport: viewportPresets.desktopCinematic,
    mobile: false,
    outputName: "showroom-roastery-desktop-v6",
    durationRangeSeconds: [5.8, 6],
    openingHoldFrames: 54,
    targetSelector: "#story",
    targetViewportOffset: 72,
    scrollFrameCount: 225,
    baselineEndpointExtensionVh: 0.10,
    endpointExtensionVh: 0.20,
    closingHoldFrames: 54,
    posterFrame: "opening",
    reusePosterFromOutputName: "showroom-roastery-desktop-v4",
  },
  {
    id: "showroom-northline-desktop-v3",
    concept: "northline",
    captureType: "hybrid",
    route: `${showroomBaseUrl}/concepts/northline`,
    expectedTitle: "Northline — Construction Concept | Z-TECH Showroom",
    viewport: viewportPresets.desktopCinematic,
    mobile: false,
    outputName: "showroom-northline-desktop-v3",
    durationRangeSeconds: [3.8, 3.95],
    openingHoldFrames: 60,
    targetSelector: "#overview",
    targetViewportOffset: 96,
    scrollFrameCount: 116,
    baselineEndpointExtensionVh: 0.10,
    endpointExtensionVh: 0.20,
    closingHoldFrames: 45,
    reusePosterFromOutputName: "showroom-northline-desktop",
  },
] as const satisfies readonly ShowroomShot[];

export const showroomFinalEndpointShots = [
  {
    id: "showroom-roastery-desktop-v7",
    concept: "roastery",
    captureType: "deterministic",
    route: `${showroomBaseUrl}/concepts/roastery`,
    expectedTitle: "The Roastery — Hospitality Concept | Z-TECH Showroom",
    viewport: viewportPresets.desktopCinematic,
    mobile: false,
    outputName: "showroom-roastery-desktop-v7",
    durationRangeSeconds: [6.3, 6.45],
    openingHoldFrames: 54,
    targetSelector: "#story",
    targetViewportOffset: 72,
    scrollFrameCount: 246,
    baselineOutputName: "showroom-roastery-desktop-v6",
    baselineEndpointExtensionPx: 180,
    endpointExtensionPx: 300,
    closingHoldFrames: 54,
    posterFrame: "opening",
    reusePosterFromOutputName: "showroom-roastery-desktop-v4",
  },
  {
    id: "showroom-northline-desktop-v4",
    concept: "northline",
    captureType: "hybrid",
    route: `${showroomBaseUrl}/concepts/northline`,
    expectedTitle: "Northline — Construction Concept | Z-TECH Showroom",
    viewport: viewportPresets.desktopCinematic,
    mobile: false,
    outputName: "showroom-northline-desktop-v4",
    durationRangeSeconds: [4.05, 4.2],
    openingHoldFrames: 60,
    targetSelector: "#overview",
    targetViewportOffset: 96,
    scrollFrameCount: 127,
    baselineOutputName: "showroom-northline-desktop-v3",
    baselineEndpointExtensionPx: 180,
    endpointExtensionPx: 300,
    closingHoldFrames: 45,
    reusePosterFromOutputName: "showroom-northline-desktop",
  },
] as const satisfies readonly ShowroomShot[];

const allShowroomShots = [
  ...showroomShots,
  ...showroomCorrectionShots,
  ...showroomV3CorrectionShots,
  ...showroomV4CorrectionShots,
  ...showroomEndpointPassShots,
  ...showroomEndpointPassV2Shots,
  ...showroomFinalEndpointShots,
] as const;

export function getShowroomShot(id: string): ShowroomShot | undefined {
  return allShowroomShots.find((shot) => shot.id === id);
}

export const allShowroomShotIds = allShowroomShots.map((shot) => shot.id);
