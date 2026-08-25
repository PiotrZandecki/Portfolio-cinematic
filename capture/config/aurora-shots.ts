import { viewportPresets, type ViewportPreset } from "./capture-shots.ts";

export type AuroraShotId =
  | "aurora-arrival-desktop"
  | "aurora-service-desktop"
  | "aurora-arrival-mobile"
  | "aurora-service-mobile";

type AuroraShotBase = {
  id: AuroraShotId;
  route: string;
  expectedTitle: "Aurora Beauty Studio | Premium Beauty Studio";
  viewport: ViewportPreset;
  mobile: boolean;
  outputDirectory: "arrival" | "service";
  durationRangeSeconds: readonly [number, number];
  openingHoldFrames: number;
  closingHoldFrames: number;
};

export type AuroraArrivalShot = AuroraShotBase & {
  captureType: "deterministic";
  destination: "signature-section" | "hero-treatment-image";
  targetViewportOffset: 96;
  compositionalOffsetPx: 0;
  travelFrameCount: number;
};

export type AuroraServiceShot = AuroraShotBase & {
  captureType: "hybrid";
  startHeadingViewportOffset: 96;
  targetViewportOffset: 96 | 72;
  compositionalOffsetPx: 0;
  locationTransitionFrames: 42;
  travelFrameCount: number;
  serviceTransitionFrames: 42;
  serviceValue: "brows-lashes";
};

export type AuroraShot = AuroraArrivalShot | AuroraServiceShot;

const auroraBaseUrl = "https://aurora.zandeckidev.pl";
const expectedTitle = "Aurora Beauty Studio | Premium Beauty Studio" as const;

export const auroraShots = [
  {
    id: "aurora-arrival-desktop",
    captureType: "deterministic",
    route: `${auroraBaseUrl}/`,
    expectedTitle,
    viewport: viewportPresets.desktopCinematic,
    mobile: false,
    outputDirectory: "arrival",
    durationRangeSeconds: [5.35, 5.45],
    openingHoldFrames: 48,
    closingHoldFrames: 48,
    destination: "signature-section",
    targetViewportOffset: 96,
    compositionalOffsetPx: 0,
    travelFrameCount: 228,
  },
  {
    id: "aurora-service-desktop",
    captureType: "hybrid",
    route: `${auroraBaseUrl}/booking`,
    expectedTitle,
    viewport: viewportPresets.desktopCinematic,
    mobile: false,
    outputDirectory: "service",
    durationRangeSeconds: [5.15, 5.25],
    openingHoldFrames: 48,
    closingHoldFrames: 54,
    startHeadingViewportOffset: 96,
    targetViewportOffset: 96,
    compositionalOffsetPx: 0,
    locationTransitionFrames: 42,
    travelFrameCount: 126,
    serviceTransitionFrames: 42,
    serviceValue: "brows-lashes",
  },
  {
    id: "aurora-arrival-mobile",
    captureType: "deterministic",
    route: `${auroraBaseUrl}/`,
    expectedTitle,
    viewport: viewportPresets.mobile,
    mobile: true,
    outputDirectory: "arrival",
    durationRangeSeconds: [4.65, 4.75],
    openingHoldFrames: 48,
    closingHoldFrames: 48,
    destination: "hero-treatment-image",
    targetViewportOffset: 96,
    compositionalOffsetPx: 0,
    travelFrameCount: 186,
  },
  {
    id: "aurora-service-mobile",
    captureType: "hybrid",
    route: `${auroraBaseUrl}/booking`,
    expectedTitle,
    viewport: viewportPresets.mobile,
    mobile: true,
    outputDirectory: "service",
    durationRangeSeconds: [5.75, 5.85],
    openingHoldFrames: 42,
    closingHoldFrames: 48,
    startHeadingViewportOffset: 96,
    targetViewportOffset: 72,
    compositionalOffsetPx: 0,
    locationTransitionFrames: 42,
    travelFrameCount: 174,
    serviceTransitionFrames: 42,
    serviceValue: "brows-lashes",
  },
] as const satisfies readonly AuroraShot[];

export const auroraShotIds = auroraShots.map((shot) => shot.id);

export function getAuroraShot(id: string): AuroraShot | undefined {
  return auroraShots.find((shot) => shot.id === id);
}
