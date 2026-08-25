import { viewportPresets, type ViewportPreset } from "./capture-shots.ts";

export type GreenhouseShotId =
  | "greenhouse-place-desktop"
  | "greenhouse-house-switch-desktop"
  | "greenhouse-place-mobile";

type GreenhouseShotBase = {
  id: GreenhouseShotId;
  route: string;
  expectedTitle: string;
  viewport: ViewportPreset;
  mobile: boolean;
  outputDirectory: "place" | "gallery";
  outputName: GreenhouseShotId;
  durationRangeSeconds: readonly [number, number];
  openingHoldFrames: number;
  closingHoldFrames: number;
};

export type GreenhousePlaceShot = GreenhouseShotBase & {
  captureType: "deterministic";
  targetHeading: "Choose your stay" | "Olive House";
  targetViewportOffset: number;
  compositionalOffsetPx: number;
  scrollFrameCount: number;
};

export type GreenhouseGalleryShot = GreenhouseShotBase & {
  captureType: "hybrid";
  preparedLabel: "Filter by house";
  preparedViewportOffset: number;
  initialHouse: "Fern House";
  finalHouse: "Olive House";
  transitionFrameCount: number;
  nativeTransitionDurationMs: number;
};

export type GreenhouseShot = GreenhousePlaceShot | GreenhouseGalleryShot;

const greenhouseBaseUrl = "https://greenhouse.zandeckidev.pl";

export const greenhouseShots = [
  {
    id: "greenhouse-place-desktop",
    captureType: "deterministic",
    route: `${greenhouseBaseUrl}/en/home/`,
    expectedTitle: "Home | Greenhouse House Rental",
    viewport: viewportPresets.desktopCinematic,
    mobile: false,
    outputDirectory: "place",
    outputName: "greenhouse-place-desktop",
    durationRangeSeconds: [5.95, 6.05],
    openingHoldFrames: 54,
    closingHoldFrames: 54,
    targetHeading: "Choose your stay",
    targetViewportOffset: 96,
    compositionalOffsetPx: 0,
    scrollFrameCount: 252,
  },
  {
    id: "greenhouse-house-switch-desktop",
    captureType: "hybrid",
    route: `${greenhouseBaseUrl}/en/gallery/`,
    expectedTitle: "Gallery | Greenhouse House Rental",
    viewport: viewportPresets.desktopCinematic,
    mobile: false,
    outputDirectory: "gallery",
    outputName: "greenhouse-house-switch-desktop",
    durationRangeSeconds: [4.45, 4.55],
    openingHoldFrames: 90,
    closingHoldFrames: 135,
    preparedLabel: "Filter by house",
    preparedViewportOffset: 82,
    initialHouse: "Fern House",
    finalHouse: "Olive House",
    transitionFrameCount: 45,
    nativeTransitionDurationMs: 180,
  },
  {
    id: "greenhouse-place-mobile",
    captureType: "deterministic",
    route: `${greenhouseBaseUrl}/en/houses/`,
    expectedTitle: "Houses | Greenhouse House Rental",
    viewport: viewportPresets.mobile,
    mobile: true,
    outputDirectory: "place",
    outputName: "greenhouse-place-mobile",
    durationRangeSeconds: [6.75, 6.85],
    openingHoldFrames: 54,
    closingHoldFrames: 54,
    targetHeading: "Olive House",
    targetViewportOffset: 72,
    compositionalOffsetPx: -440,
    scrollFrameCount: 300,
  },
] as const satisfies readonly GreenhouseShot[];

export const greenhouseShotIds = greenhouseShots.map((shot) => shot.id);

export function getGreenhouseShot(id: string): GreenhouseShot | undefined {
  return greenhouseShots.find((shot) => shot.id === id);
}
