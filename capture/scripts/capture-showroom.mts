import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import { access, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import {
  allShowroomShotIds,
  getShowroomShot,
  showroomCorrectionShots,
  showroomShots,
  showroomV3CorrectionShots,
  type ShowroomDeterministicInteractionShot,
  type ShowroomRealtimeShot,
  type ShowroomScrollShot,
  type ShowroomShot,
} from "../config/showroom-shots.ts";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const captureRoot = path.resolve(scriptDirectory, "..");
const showroomOutputRoot = path.join(captureRoot, "output", "showroom");
const showroomBaseUrl = "https://showroom.zandeckidev.pl";
const targetFps = 60;
const frameDurationMs = 1_000 / targetFps;
const expectedConcepts = ["The Roastery", "Northline", "Velocity", "Arden & Cole", "NOVA Systems", "FORM"] as const;
const excludedFrame18Concepts = ["ORBITAL HEALTH", "NOCTURNE", "LEDGER", "COMMON GROUND", "AERA"] as const;
const captureCss = `
  html, body, * { cursor: none !important; }
  [class*="system-module"][class*="skipLink"],
  [class*="system-module"][class*="progressTrack"],
  [class*="concept-system-module"][class*="controls"],
  [class*="route-transition-module"][class*="overlay"] {
    display: none !important;
    visibility: hidden !important;
    opacity: 0 !important;
  }
`;

type RealtimeFrame = {
  data: Buffer;
  timestamp: number;
  viewportWidth: number;
  viewportHeight: number;
};

type IntervalMetrics = {
  deliveredFrameCount: number;
  effectiveAverageFps: number | null;
  medianIntervalMs: number | null;
  p95IntervalMs: number | null;
  maximumIntervalMs: number | null;
  gapsAbove100Ms: number;
};

type SourceGate = {
  url: string;
  status: number;
  title: string;
  identifiesAsZtechShowroom: boolean;
  expectedConcepts: Record<(typeof expectedConcepts)[number], boolean>;
  frame18ConceptsPresent: string[];
  checkedAt: string;
};

function rounded(value: number) {
  return Math.round(value * 100) / 100;
}

function percentile(sortedValues: number[], fraction: number) {
  if (sortedValues.length === 0) return null;
  return rounded(sortedValues[Math.max(Math.ceil(sortedValues.length * fraction) - 1, 0)]);
}

function summarizeRealtimeFrames(frames: RealtimeFrame[]): IntervalMetrics {
  const intervals = frames.slice(1).map((frame, index) => frame.timestamp - frames[index].timestamp);
  const sortedIntervals = [...intervals].sort((left, right) => left - right);
  const timelineMs = frames.length > 1 ? frames.at(-1)!.timestamp - frames[0].timestamp : 0;
  return {
    deliveredFrameCount: frames.length,
    effectiveAverageFps: timelineMs > 0 ? rounded((frames.length - 1) / (timelineMs / 1_000)) : null,
    medianIntervalMs: percentile(sortedIntervals, 0.5),
    p95IntervalMs: percentile(sortedIntervals, 0.95),
    maximumIntervalMs: sortedIntervals.length > 0 ? rounded(sortedIntervals.at(-1)!) : null,
    gapsAbove100Ms: intervals.filter((interval) => interval > 100).length,
  };
}

async function waitForPageAssets(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const visibleImages = [...document.images].filter((image) => {
      const bounds = image.getBoundingClientRect();
      return bounds.bottom >= -window.innerHeight && bounds.top <= window.innerHeight * 2;
    });
    await Promise.all(visibleImages.map((image) => image.complete
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          const finish = () => resolve();
          image.addEventListener("load", finish, { once: true });
          image.addEventListener("error", finish, { once: true });
          window.setTimeout(finish, 5_000);
        })));
  });
}

async function verifySourceGate(browser: Browser): Promise<SourceGate> {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "en-US",
    extraHTTPHeaders: { "Accept-Language": "en-US,en;q=0.9" },
  });
  const page = await context.newPage();
  try {
    const response = await page.goto(showroomBaseUrl, { waitUntil: "networkidle", timeout: 60_000 });
    if (!response || !response.ok()) {
      throw new Error(`Showroom source gate failed with status ${response?.status() ?? "unknown"}: ${showroomBaseUrl}`);
    }
    const source = await page.evaluate(() => ({ title: document.title, text: document.body.innerText }));
    const expectedConceptPresence = Object.fromEntries(
      expectedConcepts.map((concept) => [concept, source.text.includes(concept)]),
    ) as Record<(typeof expectedConcepts)[number], boolean>;
    const frame18ConceptsPresent = excludedFrame18Concepts.filter((concept) => source.text.includes(concept));
    const identifiesAsZtechShowroom = /Z-TECH/i.test(source.text) && /SHOWROOM/i.test(source.text);
    if (!identifiesAsZtechShowroom || Object.values(expectedConceptPresence).some((present) => !present)) {
      throw new Error(`The public source did not pass the Z-TECH Showroom identity gate: ${JSON.stringify({ source, expectedConceptPresence })}`);
    }
    if (frame18ConceptsPresent.length > 0) {
      throw new Error(`FRAME / 18 concept names were found at the selected source: ${frame18ConceptsPresent.join(", ")}`);
    }
    return {
      url: page.url(),
      status: response.status(),
      title: source.title,
      identifiesAsZtechShowroom,
      expectedConcepts: expectedConceptPresence,
      frame18ConceptsPresent: [...frame18ConceptsPresent],
      checkedAt: new Date().toISOString(),
    };
  } finally {
    await context.close();
  }
}

async function findBundledFfmpeg() {
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "ms-playwright") : undefined,
    path.resolve(captureRoot, "..", "node_modules", "playwright-core", ".local-browsers"),
  ].filter((root): root is string => Boolean(root));

  for (const root of roots) {
    const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.startsWith("ffmpeg-")) continue;
      const executable = path.join(root, entry.name, process.platform === "win32" ? "ffmpeg-win64.exe" : "ffmpeg-linux");
      if (await access(executable).then(() => true).catch(() => false)) return executable;
    }
  }
  throw new Error("Playwright's bundled FFmpeg executable was not found.");
}

async function encodeJpegSequence(executable: string, inputFiles: string[], outputPath: string) {
  const argumentsList = [
    "-hide_banner",
    "-loglevel", "warning",
    "-f", "image2pipe",
    "-framerate", String(targetFps),
    "-vcodec", "mjpeg",
    "-i", "pipe:0",
    "-an",
    "-c:v", "libvpx",
    "-deadline", "good",
    "-cpu-used", "2",
    "-crf", "10",
    "-b:v", "8M",
    "-pix_fmt", "yuv420p",
    "-r", String(targetFps),
    "-y",
    outputPath,
  ];

  await new Promise<void>((resolve, reject) => {
    const child = spawn(executable, argumentsList, { shell: false, windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
    let errorOutput = "";
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(error);
    };
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      errorOutput += chunk;
      if (errorOutput.length > 100_000) errorOutput = errorOutput.slice(-100_000);
    });
    child.on("error", fail);
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg exited with code ${code}.\n${errorOutput.slice(-4_000)}`));
    });
    void (async () => {
      try {
        for (const inputFile of inputFiles) {
          const stream = createReadStream(inputFile);
          for await (const chunk of stream) {
            if (!child.stdin.write(chunk)) await once(child.stdin, "drain");
          }
        }
        child.stdin.end();
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EPIPE") return;
        fail(error instanceof Error ? error : new Error(String(error)));
      }
    })();
  });
}

async function readMediaMetadata(executable: string, mediaPath: string) {
  const output = await new Promise<string>((resolve, reject) => {
    const child = spawn(executable, ["-hide_banner", "-i", mediaPath], { shell: false, windowsHide: true });
    let combinedOutput = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      combinedOutput += chunk;
    });
    child.on("error", reject);
    child.on("close", () => resolve(combinedOutput));
  });
  const videoLine = output.split(/\r?\n/).find((line) => line.includes("Video:"));
  const dimensionsMatch = videoLine?.match(/(\d+)x(\d+)/);
  if (!videoLine || !dimensionsMatch) throw new Error(`Unable to parse media dimensions for ${mediaPath}.\n${output.slice(0, 4_000)}`);
  const durationMatch = output.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  const fpsMatch = videoLine.match(/([\d.]+) fps/);
  return {
    container: output.includes("matroska,webm") ? "WebM" : path.extname(mediaPath).slice(1).toUpperCase(),
    codec: videoLine.match(/Video:\s*([^,]+)/)?.[1].trim() ?? "unknown",
    width: Number(dimensionsMatch[1]),
    height: Number(dimensionsMatch[2]),
    fps: fpsMatch ? Number(fpsMatch[1]) : null,
    durationSeconds: durationMatch
      ? Number(durationMatch[1]) * 3_600 + Number(durationMatch[2]) * 60 + Number(durationMatch[3])
      : null,
    audioTrackPresent: /Audio:/.test(output),
  };
}

async function sha256(filePath: string) {
  return createHash("sha256").update(await readFile(filePath)).digest("hex");
}

async function readWebpDimensions(filePath: string) {
  const buffer = await readFile(filePath);
  if (buffer.length < 30 || buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WEBP") {
    throw new Error(`Poster is not a valid WebP file: ${filePath}`);
  }
  const chunkType = buffer.toString("ascii", 12, 16);
  if (chunkType === "VP8X") {
    return {
      format: "WEBP",
      width: buffer.readUIntLE(24, 3) + 1,
      height: buffer.readUIntLE(27, 3) + 1,
    };
  }
  if (chunkType === "VP8L") {
    if (buffer[20] !== 0x2f) throw new Error(`Poster has an invalid VP8L signature: ${filePath}`);
    const dimensions = buffer.readUInt32LE(21);
    return {
      format: "WEBP",
      width: (dimensions & 0x3fff) + 1,
      height: ((dimensions >>> 14) & 0x3fff) + 1,
    };
  }
  if (chunkType === "VP8 ") {
    if (buffer[23] !== 0x9d || buffer[24] !== 0x01 || buffer[25] !== 0x2a) {
      throw new Error(`Poster has an invalid VP8 frame signature: ${filePath}`);
    }
    return {
      format: "WEBP",
      width: buffer.readUInt16LE(26) & 0x3fff,
      height: buffer.readUInt16LE(28) & 0x3fff,
    };
  }
  throw new Error(`Poster uses an unsupported WebP chunk type ${chunkType}: ${filePath}`);
}

function assertTemporaryDirectory(conceptDirectory: string, temporaryDirectory: string, expectedName: string) {
  const resolvedConceptDirectory = path.resolve(conceptDirectory);
  const resolvedTemporaryDirectory = path.resolve(temporaryDirectory);
  if (path.dirname(resolvedTemporaryDirectory) !== resolvedConceptDirectory || path.basename(resolvedTemporaryDirectory) !== expectedName) {
    throw new Error(`Refusing to remove unexpected temporary directory: ${resolvedTemporaryDirectory}`);
  }
}

async function writeRepeatedFrames(
  buffer: Buffer,
  count: number,
  writeFrame: (buffer: Buffer) => Promise<void>,
) {
  for (let index = 0; index < count; index += 1) await writeFrame(buffer);
}

async function calculateTargetY(page: Page, selector: string, viewportOffset: number) {
  return page.locator(selector).evaluate((element, offset) => {
    const bounds = element.getBoundingClientRect();
    const maximumY = Math.max(document.documentElement.scrollHeight - window.innerHeight, 0);
    return Math.min(Math.max(bounds.top + window.scrollY - offset, 0), maximumY);
  }, viewportOffset);
}

async function calculateCenteredRegionY(page: Page, labelSelector: string, frameSelector: string) {
  return page.evaluate(({ labelSelector: label, frameSelector: frame }) => {
    const labelElement = document.querySelector(label);
    const frameElement = document.querySelector(frame);
    if (!labelElement || !frameElement) throw new Error(`Unable to resolve framing region: ${label} + ${frame}`);
    const labelBounds = labelElement.getBoundingClientRect();
    const frameBounds = frameElement.getBoundingClientRect();
    const regionTop = Math.min(labelBounds.top, frameBounds.top) + window.scrollY;
    const regionBottom = Math.max(labelBounds.bottom, frameBounds.bottom) + window.scrollY;
    const regionHeight = regionBottom - regionTop;
    const maximumY = Math.max(document.documentElement.scrollHeight - window.innerHeight, 0);
    const scrollY = Math.min(Math.max(regionTop + regionHeight / 2 - window.innerHeight / 2, 0), maximumY);
    return {
      labelSelector: label,
      frameSelector: frame,
      regionTop,
      regionBottom,
      regionHeight,
      scrollY,
      viewportRegionTop: regionTop - scrollY,
      viewportRegionBottom: regionBottom - scrollY,
      viewportHeight: window.innerHeight,
      fullyVisible: regionTop >= scrollY && regionBottom <= scrollY + window.innerHeight,
    };
  }, { labelSelector, frameSelector });
}

async function calculateCinematicMotionY(page: Page, shot: ShowroomDeterministicInteractionShot) {
  return page.evaluate((parameters) => {
    const labelElement = document.querySelector(parameters.framingLabelSelector);
    const frameElement = document.querySelector(parameters.framingFrameSelector);
    const resultElement = document.querySelector(parameters.resultSelector);
    if (!labelElement || !frameElement || !resultElement) {
      throw new Error(`Unable to resolve cinematic interaction geometry: ${parameters.framingLabelSelector}, ${parameters.framingFrameSelector}, ${parameters.resultSelector}`);
    }
    const absoluteBounds = (element: Element) => {
      const bounds = element.getBoundingClientRect();
      return {
        top: bounds.top + window.scrollY,
        bottom: bounds.bottom + window.scrollY,
        height: bounds.height,
      };
    };
    const label = absoluteBounds(labelElement);
    const frame = absoluteBounds(frameElement);
    const result = absoluteBounds(resultElement);
    const maximumY = Math.max(document.documentElement.scrollHeight - window.innerHeight, 0);
    const clampY = (value: number) => Math.min(Math.max(value, 0), maximumY);
    const startY = clampY(label.top - parameters.cameraStartViewportOffset);
    const endY = clampY(result.bottom - window.innerHeight + parameters.cameraEndBottomInset);
    if (endY <= startY) throw new Error(`Cinematic camera travel must be positive; received ${startY} → ${endY}.`);
    const viewportPosition = (bounds: { top: number; bottom: number }, scrollY: number) => ({
      top: bounds.top - scrollY,
      bottom: bounds.bottom - scrollY,
    });
    return {
      labelSelector: parameters.framingLabelSelector,
      frameSelector: parameters.framingFrameSelector,
      resultSelector: parameters.resultSelector,
      label,
      frame,
      result,
      viewportHeight: window.innerHeight,
      startY,
      endY,
      cameraTravel: endY - startY,
      startViewport: {
        label: viewportPosition(label, startY),
        frame: viewportPosition(frame, startY),
        result: viewportPosition(result, startY),
      },
      endViewport: {
        label: viewportPosition(label, endY),
        frame: viewportPosition(frame, endY),
        result: viewportPosition(result, endY),
      },
    };
  }, shot);
}

async function prepareScrollPosition(
  page: Page,
  selector: string,
  viewportOffset: number,
  startSelector?: string,
  startViewportOffset = 0,
) {
  const targetY = await calculateTargetY(page, selector, viewportOffset);
  await page.evaluate((scrollY) => window.scrollTo({ top: scrollY, left: 0, behavior: "instant" }), targetY);
  await waitForPageAssets(page);
  await page.waitForTimeout(200);
  const startY = startSelector ? await calculateTargetY(page, startSelector, startViewportOffset) : 0;
  await page.evaluate((scrollY) => window.scrollTo({ top: scrollY, left: 0, behavior: "instant" }), startY);
  await waitForPageAssets(page);
  await page.waitForTimeout(150);
  return targetY;
}

async function setRangeValue(page: Page, value: number, finalChange: boolean) {
  return page.locator('input[type="range"]').evaluate((element, parameters) => {
    if (!(element instanceof HTMLInputElement)) throw new Error("The comparison control is not an HTML input element.");
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (!setter) throw new Error("The native range value setter is unavailable.");
    setter.call(element, String(parameters.value));
    element.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    if (parameters.finalChange) element.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    return Number(element.value);
  }, { value, finalChange });
}

async function writeNormalizedRealtimeFrames(
  frames: RealtimeFrame[],
  outputFrameCount: number,
  finalAnchor: Buffer,
  writeFrame: (buffer: Buffer) => Promise<void>,
) {
  if (frames.length === 0) throw new Error("Realtime screencast delivered no frames.");
  if (frames.length === 1) {
    await writeRepeatedFrames(finalAnchor, outputFrameCount, writeFrame);
    return;
  }
  const firstTimestamp = frames[0].timestamp;
  const finalTimestamp = frames.at(-1)!.timestamp;
  const timelineDuration = Math.max(finalTimestamp - firstTimestamp, frameDurationMs);
  let cursor = 0;
  for (let index = 0; index < outputFrameCount; index += 1) {
    const targetTimestamp = firstTimestamp + (index / Math.max(outputFrameCount - 1, 1)) * timelineDuration;
    while (cursor + 1 < frames.length && frames[cursor + 1].timestamp <= targetTimestamp) cursor += 1;
    await writeFrame(index >= outputFrameCount - 3 ? finalAnchor : frames[cursor].data);
  }
}

async function captureRealtimeHold(
  page: Page,
  shot: ShowroomScrollShot,
  realtimeSegmentPath: string,
) {
  const frames: RealtimeFrame[] = [];
  let recordingStarted = false;
  try {
    await page.screencast.start({
      path: realtimeSegmentPath,
      size: shot.viewport,
      quality: 95,
      onFrame: ({ data, timestamp, viewportWidth, viewportHeight }) => {
        frames.push({ data: Buffer.from(data), timestamp, viewportWidth, viewportHeight });
      },
    });
    recordingStarted = true;
    await page.waitForTimeout(shot.openingHoldFrames * frameDurationMs);
  } finally {
    if (recordingStarted) await page.screencast.stop();
  }
  const anchor = await page.screenshot({ type: "jpeg", quality: 95, animations: "allow" });
  return { frames, anchor, pacing: summarizeRealtimeFrames(frames) };
}

async function captureVelocityInteraction(
  page: Page,
  shot: ShowroomRealtimeShot,
  realtimeSegmentPath: string,
) {
  const frames: RealtimeFrame[] = [];
  const initialAnchor = await page.screenshot({ type: "jpeg", quality: 95, animations: "allow" });
  let recordingStarted = false;
  try {
    await page.screencast.start({
      path: realtimeSegmentPath,
      size: shot.viewport,
      quality: 95,
      onFrame: ({ data, timestamp, viewportWidth, viewportHeight }) => {
        frames.push({ data: Buffer.from(data), timestamp, viewportWidth, viewportHeight });
      },
    });
    recordingStarted = true;
    await page.waitForTimeout(50);
    const transitionSteps = 36;
    for (let index = 1; index <= transitionSteps; index += 1) {
      const progress = index / transitionSteps;
      const easedProgress = progress < 0.5
        ? 4 * progress * progress * progress
        : 1 - Math.pow(-2 * progress + 2, 3) / 2;
      const value = Math.round(shot.initialRangeValue + (shot.finalRangeValue - shot.initialRangeValue) * easedProgress);
      await setRangeValue(page, value, index === transitionSteps);
      await page.waitForTimeout(shot.interactionDurationMs / transitionSteps);
    }
    await page.waitForTimeout(100);
  } finally {
    if (recordingStarted) await page.screencast.stop();
  }
  const finalValue = await page.locator('input[type="range"]').inputValue();
  const finalAnchor = await page.screenshot({ type: "jpeg", quality: 95, animations: "allow" });
  return { frames, initialAnchor, finalAnchor, finalValue: Number(finalValue), pacing: summarizeRealtimeFrames(frames) };
}

async function renderDeterministicScroll(
  page: Page,
  scrollFrameCount: number,
  targetY: number,
  writeFrame: (buffer: Buffer) => Promise<void>,
) {
  const startY = await page.evaluate(() => window.scrollY);
  let maximumPositionError = 0;
  let finalFrame = await page.screenshot({ type: "jpeg", quality: 95, animations: "allow" });
  for (let index = 1; index <= scrollFrameCount; index += 1) {
    const progress = index / scrollFrameCount;
    const easedProgress = progress < 0.5
      ? 4 * progress * progress * progress
      : 1 - Math.pow(-2 * progress + 2, 3) / 2;
    const requestedY = startY + (targetY - startY) * easedProgress;
    await page.evaluate((scrollY) => window.scrollTo({ top: scrollY, left: 0, behavior: "instant" }), requestedY);
    await page.clock.runFor(frameDurationMs);
    const actualY = await page.evaluate(() => window.scrollY);
    maximumPositionError = Math.max(maximumPositionError, Math.abs(actualY - requestedY));
    finalFrame = await page.screenshot({ type: "jpeg", quality: 95, animations: "allow" });
    await writeFrame(finalFrame);
  }
  const finalY = await page.evaluate(() => window.scrollY);
  return { startY, targetY, finalY, maximumPositionError, finalFrame };
}

async function renderDeterministicVelocity(
  page: Page,
  shot: ShowroomDeterministicInteractionShot,
  startY: number,
  endY: number,
  writeFrame: (buffer: Buffer) => Promise<void>,
) {
  let maximumPositionError = 0;
  let finalFrame = await page.screenshot({ type: "jpeg", quality: 95, animations: "allow" });
  let lastRangeValue = shot.initialRangeValue;
  const interactionEndFrame = shot.interactionStartFrame + shot.interactionFrameCount - 1;
  const checkpointFrames = new Set([
    1,
    Math.round(shot.cameraFrameCount * 0.25),
    Math.round(shot.cameraFrameCount * 0.5),
    Math.round(shot.cameraFrameCount * 0.75),
    shot.cameraFrameCount,
  ]);
  const checkpoints: Array<{ frame: number; cameraProgress: number; scrollY: number; rangeValue: number }> = [];

  for (let index = 1; index <= shot.cameraFrameCount; index += 1) {
    const cameraProgress = index / shot.cameraFrameCount;
    const easedCameraProgress = (1 - Math.cos(Math.PI * cameraProgress)) / 2;
    const requestedY = startY + (endY - startY) * easedCameraProgress;
    const interactionProgress = index < shot.interactionStartFrame
      ? 0
      : Math.min((index - shot.interactionStartFrame + 1) / shot.interactionFrameCount, 1);
    const easedInteractionProgress = interactionProgress < 0.5
      ? 4 * interactionProgress * interactionProgress * interactionProgress
      : 1 - Math.pow(-2 * interactionProgress + 2, 3) / 2;
    const rangeValue = Math.round(
      shot.initialRangeValue + (shot.finalRangeValue - shot.initialRangeValue) * easedInteractionProgress,
    );

    await page.evaluate((scrollY) => window.scrollTo({ top: scrollY, left: 0, behavior: "instant" }), requestedY);
    if (rangeValue !== lastRangeValue || index === interactionEndFrame) {
      lastRangeValue = await setRangeValue(page, rangeValue, index === interactionEndFrame);
    }
    await page.clock.runFor(frameDurationMs);
    const actualY = await page.evaluate(() => window.scrollY);
    maximumPositionError = Math.max(maximumPositionError, Math.abs(actualY - requestedY));
    finalFrame = await page.screenshot({ type: "jpeg", quality: 95, animations: "allow" });
    await writeFrame(finalFrame);
    if (checkpointFrames.has(index)) {
      checkpoints.push({
        frame: index,
        cameraProgress: rounded(cameraProgress),
        scrollY: actualY,
        rangeValue: lastRangeValue,
      });
    }
  }

  const finalY = await page.evaluate(() => window.scrollY);
  const finalValue = Number(await page.locator('input[type="range"]').inputValue());
  return { startY, endY, finalY, cameraTravel: endY - startY, maximumPositionError, finalValue, finalFrame, checkpoints };
}

async function inspectRouteBeforeCapture(page: Page) {
  return page.evaluate(() => {
    const customCursorCandidates = [...document.querySelectorAll<HTMLElement>(
      '[class*="cursor" i], [id*="cursor" i], [data-cursor], [data-custom-cursor]',
    )].map((element) => ({
      tag: element.tagName,
      id: element.id,
      className: element.className.toString(),
      position: getComputedStyle(element).position,
      cursor: getComputedStyle(element).cursor,
    }));
    return {
      language: document.documentElement.lang,
      customCursorCandidates,
      bodyTextSample: document.body.innerText.slice(0, 500),
    };
  });
}

async function captureShot(browser: Browser, shot: ShowroomShot, sourceGate: SourceGate, ffmpegPath: string) {
  const conceptDirectory = path.join(showroomOutputRoot, shot.concept);
  const temporaryDirectoryName = `.${shot.outputName}-temp`;
  const temporaryDirectory = path.join(conceptDirectory, temporaryDirectoryName);
  const videoPath = path.join(conceptDirectory, `${shot.outputName}.webm`);
  const generatedPosterPath = path.join(conceptDirectory, `${shot.outputName}.webp`);
  const reusedPosterPath = shot.reusePosterFromOutputName
    ? path.join(conceptDirectory, `${shot.reusePosterFromOutputName}.webp`)
    : null;
  const posterPath = reusedPosterPath ?? generatedPosterPath;
  const writesPoster = reusedPosterPath === null;
  const reportPath = path.join(conceptDirectory, `${shot.outputName}.json`);
  const baselineReportPath = "baselineOutputName" in shot && shot.baselineOutputName
    ? path.join(conceptDirectory, `${shot.baselineOutputName}.json`)
    : null;
  const baselineVideoPath = "baselineOutputName" in shot && shot.baselineOutputName
    ? path.join(conceptDirectory, `${shot.baselineOutputName}.webm`)
    : null;
  const baselineReport = baselineReportPath
    ? JSON.parse(await readFile(baselineReportPath, "utf8")) as {
        deterministic?: {
          targetY?: number;
          scrollFrameCount?: number;
          scrollDurationMs?: number;
          endpointExtensionPx?: number;
        };
      }
    : null;
  if (baselineVideoPath) await access(baselineVideoPath);
  const realtimeSegmentPath = path.join(temporaryDirectory, `${shot.outputName}-realtime.webm`);
  assertTemporaryDirectory(conceptDirectory, temporaryDirectory, temporaryDirectoryName);
  await mkdir(conceptDirectory, { recursive: true });
  await rm(temporaryDirectory, { recursive: true, force: true });
  await mkdir(temporaryDirectory, { recursive: true });
  await Promise.all([
    rm(videoPath, { force: true }),
    rm(reportPath, { force: true }),
    ...(writesPoster ? [rm(generatedPosterPath, { force: true })] : [access(posterPath)]),
  ]);

  const context = await browser.newContext({
    viewport: shot.viewport,
    screen: shot.viewport,
    deviceScaleFactor: 1,
    locale: "en-US",
    extraHTTPHeaders: { "Accept-Language": "en-US,en;q=0.9" },
    colorScheme: "dark",
    reducedMotion: "no-preference",
    isMobile: shot.mobile,
    hasTouch: shot.mobile,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  const observedStaticChunkIdentifiers = new Set<string>();
  page.on("response", (networkResponse) => {
    const url = networkResponse.url();
    if (/\/_next\/static\/.*\.js(?:\?|$)/.test(url)) observedStaticChunkIdentifiers.add(url.split("/").at(-1) ?? url);
  });
  const framePaths: string[] = [];
  let frameIndex = 0;
  let succeeded = false;
  const startedAt = Date.now();
  const writeFrame = async (buffer: Buffer) => {
    const framePath = path.join(temporaryDirectory, `frame-${String(frameIndex).padStart(6, "0")}.jpg`);
    await writeFile(framePath, buffer);
    framePaths.push(framePath);
    frameIndex += 1;
  };

  try {
    await page.clock.install({ time: Date.now() });
    const response = await page.goto(shot.route, { waitUntil: "networkidle", timeout: 60_000 });
    if (!response || !response.ok()) throw new Error(`Capture route failed with status ${response?.status() ?? "unknown"}: ${shot.route}`);
    if (page.url() !== shot.route) throw new Error(`Capture route redirected unexpectedly to ${page.url()}.`);
    const title = await page.title();
    if (title !== shot.expectedTitle) throw new Error(`Unexpected page title for ${shot.id}: ${title}`);
    await page.locator("main").first().waitFor({ state: "visible" });
    await page.locator(shot.targetSelector).waitFor({ state: "attached" });
    const routeInspection = await inspectRouteBeforeCapture(page);
    if (routeInspection.customCursorCandidates.length > 0) {
      throw new Error(`Unexpected project-native cursor candidate(s) found: ${JSON.stringify(routeInspection.customCursorCandidates)}`);
    }
    await page.addStyleTag({ content: captureCss });
    await waitForPageAssets(page);
    await page.waitForTimeout(1_100);

    const performanceStaticChunkIdentifiers = await page.evaluate(() => [...new Set(
      performance.getEntriesByType("resource")
        .map((entry) => entry.name)
        .filter((name) => /\/_next\/static\/.*\.js(?:\?|$)/.test(name))
        .map((name) => name.split("/").at(-1) ?? name),
    )].sort());
    const staticChunkIdentifiers = [...new Set([
      ...observedStaticChunkIdentifiers,
      ...performanceStaticChunkIdentifiers,
    ])].sort();

    let posterState = reusedPosterPath
      ? `Reused approved poster without regeneration: ${path.basename(reusedPosterPath)}`
      : "Settled capture state";
    let realtime: IntervalMetrics | null = null;
    let deterministic: {
      targetFps: number;
      baseScrollFrameCount: number;
      scrollFrameCount: number;
      baseScrollDurationMs: number;
      targetScrollDurationMs: number;
      scrollDurationMs: number;
      targetSelector: string;
      targetViewportOffset: number;
      semanticTargetY: number;
      baselineReportPath: string | null;
      baselineTargetY: number;
      baselineEndpointExtensionPx: number;
      additionalEndpointExtensionPx: number;
      totalEndpointExtensionPx: number;
      endpointExtensionPx: number;
      startY: number;
      targetY: number;
      oldTravel: number;
      newTravel: number;
      oldAveragePixelsPerSecond: number;
      newAveragePixelsPerSecond: number;
      speedDifferencePercent: number;
      finalY: number;
      maximumPositionError: number;
    } | null = null;
    let interaction: {
      inputSelector: string;
      initialValue: number;
      finalValue: number;
      interactionDurationMs: number;
      eventMethod: string;
    } | null = null;
    let framing: {
      labelSelector: string;
      frameSelector: string;
      regionTop: number;
      regionBottom: number;
      regionHeight: number;
      scrollY: number;
      viewportRegionTop: number;
      viewportRegionBottom: number;
      viewportHeight: number;
      fullyVisible: boolean;
    } | null = null;

    let cinematicMotion: {
      geometry: Awaited<ReturnType<typeof calculateCinematicMotionY>>;
      cameraFrameCount: number;
      cameraDurationMs: number;
      interactionStartFrame: number;
      interactionFrameCount: number;
      interactionDurationMs: number;
      startY: number;
      endY: number;
      finalY: number;
      cameraTravel: number;
      maximumPositionError: number;
      finalValue: number;
      checkpoints: Array<{ frame: number; cameraProgress: number; scrollY: number; rangeValue: number }>;
    } | null = null;

    if (shot.captureType === "deterministic-interaction") {
      const geometry = await calculateCinematicMotionY(page, shot);
      await page.evaluate((scrollY) => window.scrollTo({ top: scrollY, left: 0, behavior: "instant" }), geometry.startY);
      await waitForPageAssets(page);
      await page.waitForTimeout(250);
      const range = page.locator('input[type="range"]');
      await range.waitFor({ state: "visible" });
      const rangeMetadata = await range.evaluate((element) => {
        if (!(element instanceof HTMLInputElement)) throw new Error("Velocity comparison control is not an input.");
        return { value: Number(element.value), min: Number(element.min), max: Number(element.max) };
      });
      if (rangeMetadata.value !== shot.initialRangeValue || rangeMetadata.min !== 10 || rangeMetadata.max !== 90) {
        throw new Error(`Velocity range drifted from the verified 58 / 10–90 state: ${JSON.stringify(rangeMetadata)}`);
      }
      await setRangeValue(page, shot.initialRangeValue, true);
      const openingFrame = await page.screenshot({ type: "jpeg", quality: 95, animations: "allow" });
      await writeRepeatedFrames(openingFrame, shot.openingHoldFrames, writeFrame);
      const pageNow = await page.evaluate(() => Date.now());
      await page.clock.pauseAt(pageNow + 100);
      const motionResult = await renderDeterministicVelocity(page, shot, geometry.startY, geometry.endY, writeFrame);
      if (motionResult.finalValue !== shot.finalRangeValue) {
        throw new Error(`Velocity ended at ${motionResult.finalValue}; expected ${shot.finalRangeValue}.`);
      }
      await writeRepeatedFrames(motionResult.finalFrame, shot.closingHoldFrames, writeFrame);
      if (writesPoster) {
        await page.screenshot({ path: posterPath, type: "webp", quality: 95, animations: "allow" });
        posterState = `Settled ${shot.finalRangeValue} / 100 state after deterministic camera travel through the comparison result`;
      }
      interaction = {
        inputSelector: 'input[type="range"]',
        initialValue: shot.initialRangeValue,
        finalValue: shot.finalRangeValue,
        interactionDurationMs: rounded(shot.interactionFrameCount * frameDurationMs),
        eventMethod: "Native HTMLInputElement value setter with bubbling input events for each eased deterministic step and a final bubbling change event.",
      };
      cinematicMotion = {
        geometry,
        cameraFrameCount: shot.cameraFrameCount,
        cameraDurationMs: rounded(shot.cameraFrameCount * frameDurationMs),
        interactionStartFrame: shot.interactionStartFrame,
        interactionFrameCount: shot.interactionFrameCount,
        interactionDurationMs: rounded(shot.interactionFrameCount * frameDurationMs),
        startY: motionResult.startY,
        endY: motionResult.endY,
        finalY: motionResult.finalY,
        cameraTravel: motionResult.cameraTravel,
        maximumPositionError: motionResult.maximumPositionError,
        finalValue: motionResult.finalValue,
        checkpoints: motionResult.checkpoints,
      };
    } else if (shot.captureType === "realtime") {
      framing = shot.framingLabelSelector && shot.framingFrameSelector
        ? await calculateCenteredRegionY(page, shot.framingLabelSelector, shot.framingFrameSelector)
        : null;
      const targetY = framing?.scrollY ?? await calculateTargetY(page, shot.targetSelector, shot.targetViewportOffset);
      await page.evaluate((scrollY) => window.scrollTo({ top: scrollY, left: 0, behavior: "instant" }), targetY);
      await waitForPageAssets(page);
      await page.waitForTimeout(250);
      const range = page.locator('input[type="range"]');
      await range.waitFor({ state: "visible" });
      const rangeMetadata = await range.evaluate((element) => {
        if (!(element instanceof HTMLInputElement)) throw new Error("Velocity comparison control is not an input.");
        return { value: Number(element.value), min: Number(element.min), max: Number(element.max) };
      });
      if (rangeMetadata.value !== shot.initialRangeValue || rangeMetadata.min !== 10 || rangeMetadata.max !== 90) {
        throw new Error(`Velocity range drifted from the verified 58 / 10–90 state: ${JSON.stringify(rangeMetadata)}`);
      }
      await setRangeValue(page, shot.initialRangeValue, true);
      const realtimeResult = await captureVelocityInteraction(page, shot, realtimeSegmentPath);
      if (realtimeResult.frames.length < 2) {
        throw new Error(`Velocity realtime interaction delivered only ${realtimeResult.frames.length} frame(s).`);
      }
      if (realtimeResult.finalValue !== shot.finalRangeValue) {
        throw new Error(`Velocity ended at ${realtimeResult.finalValue}; expected ${shot.finalRangeValue}.`);
      }
      if ((realtimeResult.pacing.p95IntervalMs ?? 0) > 100 || realtimeResult.pacing.gapsAbove100Ms > 3) {
        throw new Error(`Velocity realtime recorder pacing was materially irregular: ${JSON.stringify(realtimeResult.pacing)}`);
      }
      await writeRepeatedFrames(realtimeResult.initialAnchor, shot.openingHoldFrames, writeFrame);
      await writeNormalizedRealtimeFrames(
        realtimeResult.frames,
        Math.round(shot.interactionDurationMs / frameDurationMs),
        realtimeResult.finalAnchor,
        writeFrame,
      );
      await writeRepeatedFrames(realtimeResult.finalAnchor, shot.closingHoldFrames, writeFrame);
      if (writesPoster) {
        await page.screenshot({ path: posterPath, type: "webp", quality: 95, animations: "allow" });
        posterState = framing
          ? `Settled ${shot.finalRangeValue} / 100 state with the full centered comparison region visible`
          : `Settled ${shot.finalRangeValue} / 100 comparison state at ${shot.targetSelector}`;
      }
      realtime = realtimeResult.pacing;
      interaction = {
        inputSelector: 'input[type="range"]',
        initialValue: shot.initialRangeValue,
        finalValue: shot.finalRangeValue,
        interactionDurationMs: shot.interactionDurationMs,
        eventMethod: "Native HTMLInputElement value setter with bubbling input events for each eased step and a final bubbling change event.",
      };
    } else {
      const semanticTargetY = await prepareScrollPosition(
        page,
        shot.targetSelector,
        shot.targetViewportOffset,
        shot.startSelector,
        shot.startViewportOffset,
      );
      const usesViewportExtension = shot.endpointExtensionVh !== undefined || shot.baselineEndpointExtensionVh !== undefined;
      const usesPixelExtension = shot.endpointExtensionPx !== undefined || shot.baselineEndpointExtensionPx !== undefined;
      if (usesViewportExtension && usesPixelExtension) {
        throw new Error(`Viewport and explicit-pixel endpoint extensions cannot be mixed for ${shot.id}.`);
      }
      if ((usesViewportExtension || usesPixelExtension) && shot.mobile) {
        throw new Error(`Desktop endpoint extension cannot be applied to mobile shot ${shot.id}.`);
      }
      const startY = await page.evaluate(() => window.scrollY);
      const baselineEndpointExtensionPx = shot.baselineEndpointExtensionPx
        ?? shot.viewport.height * (shot.baselineEndpointExtensionVh ?? 0);
      const totalEndpointExtensionPx = shot.endpointExtensionPx
        ?? shot.viewport.height * (shot.endpointExtensionVh ?? 0);
      const additionalEndpointExtensionPx = totalEndpointExtensionPx - baselineEndpointExtensionPx;
      if (additionalEndpointExtensionPx < 0) {
        throw new Error(`Endpoint extension regressed behind its baseline for ${shot.id}.`);
      }
      const baselineTargetY = semanticTargetY + baselineEndpointExtensionPx;
      const targetY = semanticTargetY + totalEndpointExtensionPx;
      const baselineDeterministic = baselineReport?.deterministic;
      if (baselineReportPath && (
        !baselineDeterministic
        || typeof baselineDeterministic.targetY !== "number"
        || typeof baselineDeterministic.scrollFrameCount !== "number"
        || typeof baselineDeterministic.scrollDurationMs !== "number"
        || Math.abs(baselineDeterministic.targetY - baselineTargetY) > 1
        || Math.abs((baselineDeterministic.endpointExtensionPx ?? Number.NaN) - baselineEndpointExtensionPx) > 0.01
      )) {
        throw new Error(`Baseline report does not match the live semantic target and configured extension for ${shot.id}.`);
      }
      const baselineScrollFrameCount = baselineDeterministic?.scrollFrameCount ?? shot.scrollFrameCount;
      const baselineScrollDurationMs = baselineDeterministic?.scrollDurationMs
        ?? baselineScrollFrameCount * frameDurationMs;
      if (baselineReportPath && baselineScrollFrameCount !== shot.scrollFrameCount) {
        throw new Error(`Configured baseline frame count does not match ${path.basename(baselineReportPath)} for ${shot.id}.`);
      }
      const oldTravel = Math.abs(baselineTargetY - startY);
      const newTravel = Math.abs(targetY - startY);
      if (additionalEndpointExtensionPx > 0 && oldTravel === 0) {
        throw new Error(`Cannot preserve camera speed for zero-travel semantic target in ${shot.id}.`);
      }
      const targetScrollDurationMs = baselineScrollDurationMs * (oldTravel > 0 ? newTravel / oldTravel : 1);
      const scrollFrameCount = additionalEndpointExtensionPx > 0
        ? Math.round(targetScrollDurationMs / frameDurationMs)
        : baselineScrollFrameCount;
      const actualScrollDurationMs = scrollFrameCount * frameDurationMs;
      const oldAveragePixelsPerSecond = oldTravel / (baselineScrollDurationMs / 1_000);
      const newAveragePixelsPerSecond = newTravel / (actualScrollDurationMs / 1_000);
      const openingFrame = await page.screenshot({ type: "jpeg", quality: 95, animations: "allow" });
      if (shot.posterFrame === "opening") {
        if (writesPoster) {
          await page.screenshot({ path: posterPath, type: "webp", quality: 95, animations: "allow" });
          posterState = "Actual top/Hero at scrollY = 0";
        }
      }
      if (shot.captureType === "hybrid") {
        if (writesPoster) {
          await page.screenshot({ path: posterPath, type: "webp", quality: 95, animations: "allow" });
          posterState = "Settled WE BUILD WHAT LASTS. Hero";
        }
        const realtimeResult = await captureRealtimeHold(page, shot, realtimeSegmentPath);
        if ((realtimeResult.pacing.p95IntervalMs ?? 0) > 100 || realtimeResult.pacing.gapsAbove100Ms > 3) {
          throw new Error(`Northline realtime hold pacing was materially irregular: ${JSON.stringify(realtimeResult.pacing)}`);
        }
        await writeNormalizedRealtimeFrames(realtimeResult.frames, shot.openingHoldFrames, realtimeResult.anchor, writeFrame);
        realtime = realtimeResult.pacing;
      } else {
        await writeRepeatedFrames(openingFrame, shot.openingHoldFrames, writeFrame);
        if (shot.posterFrame !== "opening") posterState = `Settled arrival at ${shot.targetSelector}`;
      }

      const pageNow = await page.evaluate(() => Date.now());
      await page.clock.pauseAt(pageNow + 100);
      const scrollResult = await renderDeterministicScroll(page, scrollFrameCount, targetY, writeFrame);
      await writeRepeatedFrames(scrollResult.finalFrame, shot.closingHoldFrames, writeFrame);
      deterministic = {
        targetFps,
        baseScrollFrameCount: baselineScrollFrameCount,
        scrollFrameCount,
        baseScrollDurationMs: rounded(baselineScrollDurationMs),
        targetScrollDurationMs: rounded(targetScrollDurationMs),
        scrollDurationMs: rounded(actualScrollDurationMs),
        targetSelector: shot.targetSelector,
        targetViewportOffset: shot.targetViewportOffset,
        semanticTargetY: rounded(semanticTargetY),
        baselineReportPath,
        baselineTargetY: rounded(baselineTargetY),
        baselineEndpointExtensionPx: rounded(baselineEndpointExtensionPx),
        additionalEndpointExtensionPx: rounded(additionalEndpointExtensionPx),
        totalEndpointExtensionPx: rounded(totalEndpointExtensionPx),
        endpointExtensionPx: rounded(totalEndpointExtensionPx),
        startY: scrollResult.startY,
        targetY: scrollResult.targetY,
        oldTravel: rounded(oldTravel),
        newTravel: rounded(newTravel),
        oldAveragePixelsPerSecond: rounded(oldAveragePixelsPerSecond),
        newAveragePixelsPerSecond: rounded(newAveragePixelsPerSecond),
        speedDifferencePercent: rounded((newAveragePixelsPerSecond / oldAveragePixelsPerSecond - 1) * 100),
        finalY: scrollResult.finalY,
        maximumPositionError: scrollResult.maximumPositionError,
      };
      if (writesPoster && shot.captureType === "deterministic" && shot.posterFrame !== "opening") {
        await page.screenshot({ path: posterPath, type: "webp", quality: 95, animations: "allow" });
      }
    }

    await encodeJpegSequence(ffmpegPath, framePaths, videoPath);
    const [videoDetails, posterDetails, firstFrameSha256, lastFrameSha256] = await Promise.all([
      stat(videoPath),
      stat(posterPath),
      sha256(framePaths[0]),
      sha256(framePaths.at(-1)!),
    ]);
    if (videoDetails.size <= 0 || posterDetails.size <= 0) throw new Error("A final Showroom video or poster is empty.");
    if (firstFrameSha256 === lastFrameSha256) throw new Error("The first and final frames are identical although motion is required.");
    const [videoMetadata, posterMetadata] = await Promise.all([
      readMediaMetadata(ffmpegPath, videoPath),
      readWebpDimensions(posterPath),
    ]);
    if (videoMetadata.width !== shot.viewport.width || videoMetadata.height !== shot.viewport.height) {
      throw new Error(`Video dimensions are ${videoMetadata.width}x${videoMetadata.height}; expected ${shot.viewport.width}x${shot.viewport.height}.`);
    }
    if (posterMetadata.width !== shot.viewport.width || posterMetadata.height !== shot.viewport.height) {
      throw new Error(`Poster dimensions are ${posterMetadata.width}x${posterMetadata.height}; expected ${shot.viewport.width}x${shot.viewport.height}.`);
    }
    if (videoMetadata.fps !== targetFps) throw new Error(`Encoded FPS is ${videoMetadata.fps}; expected ${targetFps}.`);
    if (videoMetadata.audioTrackPresent) throw new Error("The final Showroom video unexpectedly contains an audio track.");
    if (videoMetadata.durationSeconds === null
      || videoMetadata.durationSeconds < shot.durationRangeSeconds[0]
      || videoMetadata.durationSeconds > shot.durationRangeSeconds[1]) {
      throw new Error(`Encoded duration ${videoMetadata.durationSeconds} is outside ${shot.durationRangeSeconds.join("–")} seconds.`);
    }

    const report = {
      schemaVersion: 1,
      id: shot.id,
      concept: shot.concept,
      captureType: shot.captureType,
      sourceGate,
      source: {
        requestedUrl: shot.route,
        finalUrl: page.url(),
        responseStatus: response.status(),
        title,
        htmlLanguage: routeInspection.language,
        staticChunkIdentifiers,
        capturedAt: new Date().toISOString(),
      },
      viewport: shot.viewport,
      locale: "en-US",
      posterState,
      realtime,
      deterministic,
      interaction,
      framing,
      cinematicMotion,
      encoding: {
        encoder: ffmpegPath,
        codec: "libvpx VP8",
        targetFps,
        frameCount: framePaths.length,
        opticalFlowInterpolation: false,
        videoMetadata,
        posterMetadata,
      },
      cleanliness: {
        browserChrome: "absent — headless viewport-only capture",
        osAndPlaywrightCursor: "absent — native cursors suppressed in the isolated capture page",
        projectNativeCursor: "absent — no cursor DOM candidate found before suppression",
        playwrightAnnotations: "absent — no annotation or overlay feature enabled",
        watermark: "absent",
        debugUi: "absent — Showroom utility controls, route overlay, skip link, and progress track suppressed capture-side",
        audio: "absent",
      },
      validation: {
        videoPath,
        videoBytes: videoDetails.size,
        posterPath,
        posterReusedFrom: shot.reusePosterFromOutputName ?? null,
        posterBytes: posterDetails.size,
        firstFrameSha256,
        lastFrameSha256,
        firstAndLastFramesDiffer: firstFrameSha256 !== lastFrameSha256,
        runWallTimeMs: Date.now() - startedAt,
      },
    };
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    succeeded = true;
    console.log(JSON.stringify({ ...report, reportPath }, null, 2));
  } finally {
    await context.close();
    assertTemporaryDirectory(conceptDirectory, temporaryDirectory, temporaryDirectoryName);
    await rm(temporaryDirectory, { recursive: true, force: true });
    if (!succeeded) {
      await Promise.all([
        rm(videoPath, { force: true }),
        rm(reportPath, { force: true }),
        ...(writesPoster ? [rm(generatedPosterPath, { force: true })] : []),
      ]);
    }
  }
}

async function main() {
  const captureAll = process.argv.includes("--all");
  const captureCorrections = process.argv.includes("--corrections");
  const captureV3Corrections = process.argv.includes("--corrections-v3");
  const requestedId = process.argv.find((argument) => argument.startsWith("showroom-"));
  const requestedShots = captureAll
    ? showroomShots
    : captureCorrections
      ? showroomCorrectionShots
      : captureV3Corrections
        ? showroomV3CorrectionShots
      : requestedId
        ? [getShowroomShot(requestedId)].filter((shot): shot is ShowroomShot => Boolean(shot))
        : [];
  if (requestedShots.length === 0) {
    throw new Error(`Provide --all, --corrections, --corrections-v3, or one configured shot ID. Available IDs: ${allShowroomShotIds.join(", ")}`);
  }

  await mkdir(showroomOutputRoot, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  try {
    const sourceGate = await verifySourceGate(browser);
    const ffmpegPath = await findBundledFfmpeg();
    console.log(JSON.stringify({ sourceGate, selectedShots: requestedShots.map((shot) => shot.id) }, null, 2));
    for (const shot of requestedShots) await captureShot(browser, shot, sourceGate, ffmpegPath);
  } finally {
    await browser.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
