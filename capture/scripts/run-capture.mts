import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { captureShots, getCaptureShot, type CaptureAction, type CaptureShot } from "../config/capture-shots.ts";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const captureRoot = path.resolve(scriptDirectory, "..");

type CapturePhase = "INTRO" | "HERO_HOLD" | "SCROLL" | "FINAL_HOLD";

type ScreencastFrameSample = {
  timestamp: number;
  viewportWidth: number;
  viewportHeight: number;
  phase: CapturePhase;
};

type IntervalMetrics = {
  sampleCount: number;
  intervalCount: number;
  medianIntervalMs: number | null;
  p95IntervalMs: number | null;
  p99IntervalMs: number | null;
  maximumIntervalMs: number | null;
  gapsAbove50Ms: number;
  gapsAbove100Ms: number;
};

type CaptureRunOptions = {
  diagnostics: boolean;
  headless: boolean;
  outputName?: string;
};

function rounded(value: number) {
  return Math.round(value * 100) / 100;
}

function percentile(sortedValues: number[], percentileValue: number) {
  if (sortedValues.length === 0) return null;
  const index = Math.max(Math.ceil(percentileValue * sortedValues.length) - 1, 0);
  return rounded(sortedValues[index]);
}

function summarizeIntervals(timestampsMs: number[]): IntervalMetrics {
  const intervals = timestampsMs.slice(1).map((timestamp, index) => timestamp - timestampsMs[index]);
  const sortedIntervals = [...intervals].sort((left, right) => left - right);
  return {
    sampleCount: timestampsMs.length,
    intervalCount: intervals.length,
    medianIntervalMs: percentile(sortedIntervals, 0.5),
    p95IntervalMs: percentile(sortedIntervals, 0.95),
    p99IntervalMs: percentile(sortedIntervals, 0.99),
    maximumIntervalMs: sortedIntervals.length > 0 ? rounded(sortedIntervals.at(-1)!) : null,
    gapsAbove50Ms: intervals.filter((interval) => interval > 50).length,
    gapsAbove100Ms: intervals.filter((interval) => interval > 100).length,
  };
}

function summarizeScreencastFrames(frames: ScreencastFrameSample[]) {
  const timestampsMs = frames.map((frame) => frame.timestamp);
  const firstFrameTimestamp = frames.at(0)?.timestamp ?? null;
  const lastFrameTimestamp = frames.at(-1)?.timestamp ?? null;
  const measuredFrameDurationMs = timestampsMs.length > 1 ? timestampsMs.at(-1)! - timestampsMs[0] : 0;
  return {
    frameCount: frames.length,
    firstFrameTimestamp,
    lastFrameTimestamp,
    measuredFrameDurationMs: rounded(measuredFrameDurationMs),
    effectiveAverageFps: measuredFrameDurationMs > 0 ? rounded((frames.length - 1) / (measuredFrameDurationMs / 1_000)) : null,
    viewportWidths: [...new Set(frames.map((frame) => frame.viewportWidth))],
    viewportHeights: [...new Set(frames.map((frame) => frame.viewportHeight))],
    ...summarizeIntervals(timestampsMs),
  };
}

function positiveDuration(value: number, label: string) {
  if (!Number.isFinite(value) || value < 0) throw new Error(`${label} must be a non-negative finite number.`);
}

async function waitForPageAssets(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const visibleImages = [...document.images].filter((image) => {
      const bounds = image.getBoundingClientRect();
      return bounds.bottom >= 0 && bounds.top <= window.innerHeight * 1.5;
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

async function preparePage(page: Page, shot: CaptureShot) {
  const customCursorRule = shot.hideSelectors.length > 0
    ? `${shot.hideSelectors.join(",")} { display: none !important; visibility: hidden !important; }`
    : "";
  const captureCss = `html, body, * { cursor: none !important; } ${customCursorRule}`;
  await page.addInitScript((css) => {
    const style = document.createElement("style");
    style.dataset.captureEnvironment = "true";
    style.textContent = css;
    (document.head ?? document.documentElement).append(style);
  }, captureCss);

  const response = await page.goto(shot.url, { waitUntil: shot.mode === "experience" ? "domcontentloaded" : "load", timeout: 60_000 });
  if (!response || !response.ok()) throw new Error(`Target URL failed with status ${response?.status() ?? "unknown"}: ${shot.url}`);

  // Reinforce the capture-only rules after navigation so app hydration cannot
  // replace the init-script style before the screencast begins.
  await page.addStyleTag({ content: captureCss });

  await page.locator(shot.readySelector).first().waitFor({ state: "visible", timeout: 30_000 });
  await page.evaluate(() => {
    window.history.scrollRestoration = "manual";
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  });

  if (shot.mode === "experience") {
    await page.locator(shot.introSelector).waitFor({ state: "visible", timeout: shot.introTimeoutMs });
  } else {
    await waitForPageAssets(page);
    await page.waitForTimeout(shot.openingStabilizationMs);
  }
}

async function smoothScrollTo(page: Page, targetY: number, durationMs: number) {
  positiveDuration(durationMs, "Scroll duration");
  return page.evaluate(({ destination, duration }) => new Promise<{
    startY: number;
    targetY: number;
    finalY: number;
    elapsedMs: number;
    updateTimestampsMs: number[];
  }>((resolve) => {
    const startY = window.scrollY;
    const maxY = Math.max(document.documentElement.scrollHeight - window.innerHeight, 0);
    const resolvedTargetY = Math.min(Math.max(destination, 0), maxY);
    const startedAt = performance.now();
    const updateTimestampsMs: number[] = [];
    const easeInOutCubic = (value: number) => value < 0.5
      ? 4 * value * value * value
      : 1 - Math.pow(-2 * value + 2, 3) / 2;

    const step = (now: number) => {
      updateTimestampsMs.push(now);
      const progress = duration === 0 ? 1 : Math.min((now - startedAt) / duration, 1);
      window.scrollTo(0, startY + (resolvedTargetY - startY) * easeInOutCubic(progress));
      if (progress < 1) window.requestAnimationFrame(step);
      else resolve({
        startY,
        targetY: resolvedTargetY,
        finalY: window.scrollY,
        elapsedMs: now - startedAt,
        updateTimestampsMs,
      });
    };

    window.requestAnimationFrame(step);
  }), { destination: targetY, duration: durationMs });
}

type ActionResult =
  | { type: "hold"; plannedDurationMs: number; elapsedMs: number }
  | {
      type: "scroll";
      selector?: string;
      startY: number;
      targetY: number;
      finalY: number;
      distance: number;
      plannedDurationMs: number;
      elapsedMs: number;
      animationDurationMs: number;
      raf: IntervalMetrics;
    };

async function performAction(page: Page, action: CaptureAction): Promise<ActionResult | undefined> {
  positiveDuration(action.durationMs, `${action.type} duration`);
  const startedAt = Date.now();
  if (action.type === "hold") {
    await page.waitForTimeout(action.durationMs);
    return { type: "hold", plannedDurationMs: action.durationMs, elapsedMs: Date.now() - startedAt };
  }

  const startY = await page.evaluate(() => window.scrollY);
  let targetY: number;
  if (action.type === "scrollBy") {
    targetY = startY + action.distance;
  } else {
    targetY = await page.locator(action.selector).evaluate((element, viewportOffset) => {
      const bounds = element.getBoundingClientRect();
      return bounds.top + window.scrollY - viewportOffset;
    }, action.viewportOffset);
  }
  const scrollDiagnostics = await smoothScrollTo(page, targetY, action.durationMs);
  const finalY = await page.evaluate(() => window.scrollY);
  return {
    type: "scroll",
    selector: action.type === "scrollToElement" ? action.selector : undefined,
    startY,
    targetY,
    finalY,
    distance: finalY - startY,
    plannedDurationMs: action.durationMs,
    elapsedMs: Date.now() - startedAt,
    animationDurationMs: rounded(scrollDiagnostics.elapsedMs),
    raf: summarizeIntervals(scrollDiagnostics.updateTimestampsMs),
  };
}

async function validateOutput(filePath: string, label: string) {
  const details = await stat(filePath).catch(() => undefined);
  if (!details?.isFile() || details.size <= 0) throw new Error(`${label} was not created or is empty: ${filePath}`);
  return details.size;
}

function classifyPacing(screencastScroll: ReturnType<typeof summarizeScreencastFrames>, scrollResult: Extract<ActionResult, { type: "scroll" }> | undefined) {
  const recorderIrregular = (screencastScroll.maximumIntervalMs ?? 0) > 100
    || screencastScroll.gapsAbove50Ms >= 3
    || (screencastScroll.p95IntervalMs ?? 0) > 50;
  const pageIrregular = (scrollResult?.raf.maximumIntervalMs ?? 0) > 100
    || (scrollResult?.raf.gapsAbove50Ms ?? 0) >= 3
    || (scrollResult?.raf.p95IntervalMs ?? 0) > 34;
  if (recorderIrregular && pageIrregular) {
    return { classification: "COMBINATION", recorderIrregular, pageIrregular, explanation: "Both screencast delivery and in-page requestAnimationFrame pacing contain material scroll-phase gaps." };
  }
  if (recorderIrregular) {
    return { classification: "RECORDER", recorderIrregular, pageIrregular, explanation: "The in-page scroll updates remain healthy while screencast delivery contains material scroll-phase gaps." };
  }
  if (pageIrregular) {
    return { classification: "PAGE/RENDER", recorderIrregular, pageIrregular, explanation: "The in-page requestAnimationFrame loop contains material stalls that are reflected by capture." };
  }
  return { classification: "NO_MATERIAL_IRREGULARITY", recorderIrregular, pageIrregular, explanation: "Neither scroll-phase screencast delivery nor in-page requestAnimationFrame pacing crosses the diagnostic gap threshold." };
}

export async function capture(shot: CaptureShot, options: CaptureRunOptions = { diagnostics: false, headless: true }) {
  const outputDirectory = path.join(captureRoot, "output", shot.project);
  const outputName = options.outputName ?? shot.outputName;
  const videoPath = path.join(outputDirectory, `${outputName}.webm`);
  const posterPath = path.join(outputDirectory, `${outputName}.webp`);
  const diagnosticsPath = options.diagnostics
    ? path.join(outputDirectory, options.headless ? "ember-opening-diagnostics.json" : "ember-opening-diagnostics-headed.json")
    : undefined;
  await mkdir(outputDirectory, { recursive: true });
  await Promise.all([
    rm(videoPath, { force: true }),
    rm(posterPath, { force: true }),
    diagnosticsPath ? rm(diagnosticsPath, { force: true }) : Promise.resolve(),
  ]);

  const browser = await chromium.launch({ headless: options.headless });
  const context = await browser.newContext({
    viewport: shot.viewport,
    screen: shot.viewport,
    deviceScaleFactor: 1,
    locale: "en-US",
    colorScheme: "dark",
    reducedMotion: "no-preference",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  let introDurationMs: number | undefined;
  let postIntroPreparationMs: number | undefined;
  let recordedSequenceMs: number | undefined;
  let finalScrollY = 0;
  const actionResults: ActionResult[] = [];
  const screencastFrames: ScreencastFrameSample[] = [];
  let currentPhase: CapturePhase = shot.mode === "experience" ? "INTRO" : "HERO_HOLD";

  try {
    await preparePage(page, shot);
    if (shot.mode === "prepared") {
      await page.screenshot({ path: posterPath, type: "webp", quality: shot.posterQuality, animations: "allow" });
    }

    let recordingStarted = false;
    try {
      await page.screencast.start({
        path: videoPath,
        size: shot.viewport,
        quality: 90,
        onFrame: options.diagnostics
          ? ({ timestamp, viewportWidth, viewportHeight }) => {
              screencastFrames.push({ timestamp, viewportWidth, viewportHeight, phase: currentPhase });
            }
          : undefined,
      });
      recordingStarted = true;
      const recordingStartedAt = Date.now();
      if (shot.mode === "experience") {
        const introStartedAt = Date.now();
        await page.locator(shot.introSelector).waitFor({ state: "detached", timeout: shot.introTimeoutMs });
        introDurationMs = Date.now() - introStartedAt;
        currentPhase = "HERO_HOLD";
        const preparationStartedAt = Date.now();
        await waitForPageAssets(page);
        await page.screenshot({ path: posterPath, type: "webp", quality: shot.posterQuality, animations: "allow" });
        postIntroPreparationMs = Date.now() - preparationStartedAt;
      }
      let scrollCompleted = false;
      for (const action of shot.actions) {
        currentPhase = action.type === "hold"
          ? (scrollCompleted ? "FINAL_HOLD" : "HERO_HOLD")
          : "SCROLL";
        const result = await performAction(page, action);
        if (result) actionResults.push(result);
        if (action.type !== "hold") scrollCompleted = true;
      }
      finalScrollY = await page.evaluate(() => window.scrollY);
      recordedSequenceMs = Date.now() - recordingStartedAt;
    } finally {
      if (recordingStarted) await page.screencast.stop();
    }
  } finally {
    await context.close();
    await browser.close();
  }

  const [videoBytes, posterBytes] = await Promise.all([
    validateOutput(videoPath, "WebM recording"),
    validateOutput(posterPath, "Poster"),
  ]);
  const durationMs = shot.actions.reduce((total, action) => total + action.durationMs, 0);
  const scrollResult = actionResults.find((result): result is Extract<ActionResult, { type: "scroll" }> => result.type === "scroll");
  let diagnostics;
  if (diagnosticsPath) {
    const phases = ["INTRO", "HERO_HOLD", "SCROLL", "FINAL_HOLD"] satisfies CapturePhase[];
    const screencast = {
      full: summarizeScreencastFrames(screencastFrames),
      phases: Object.fromEntries(phases.map((phase) => [
        phase,
        summarizeScreencastFrames(screencastFrames.filter((frame) => frame.phase === phase)),
      ])),
    };
    diagnostics = {
      schemaVersion: 1,
      run: {
        browser: "chromium",
        mode: options.headless ? "HEADLESS" : "HEADED",
        playwrightVersion: "1.62.1",
        url: shot.url,
        viewport: shot.viewport,
        videoPath,
      },
      choreography: {
        introDurationMs,
        postIntroPreparationMs,
        recordedSequenceMs,
        finalScrollY,
      },
      screencast,
      scroll: scrollResult ?? null,
      rootCause: classifyPacing(screencast.phases.SCROLL, scrollResult),
    };
    await writeFile(diagnosticsPath, `${JSON.stringify(diagnostics, null, 2)}\n`, "utf8");
  }
  console.log(JSON.stringify({
    shot: shot.id,
    url: shot.url,
    viewport: shot.viewport,
    plannedActionDurationMs: durationMs,
    introDurationMs,
    postIntroPreparationMs,
    recordedSequenceMs,
    finalScrollY,
    actionResults,
    browserMode: options.headless ? "HEADLESS" : "HEADED",
    video: { path: videoPath, bytes: videoBytes },
    poster: { path: posterPath, bytes: posterBytes },
    diagnostics: diagnosticsPath ? { path: diagnosticsPath, summary: diagnostics } : undefined,
  }, null, 2));
}

const cliArguments = process.argv.slice(2);
const shotId = cliArguments.find((argument) => !argument.startsWith("--"));
const diagnosticsRequested = cliArguments.includes("--diagnose");
const headedRequested = cliArguments.includes("--headed");
if (!shotId || shotId === "--list") {
  console.log(captureShots.map((shot) => shot.id).join("\n"));
  if (!shotId) process.exitCode = 1;
} else {
  const shot = getCaptureShot(shotId);
  if (!shot) {
    console.error(`Unknown capture shot: ${shotId}`);
    console.error(`Available shots:\n${captureShots.map((item) => `- ${item.id}`).join("\n")}`);
    process.exitCode = 1;
  } else {
    if (headedRequested && !diagnosticsRequested) {
      console.error("--headed is reserved for controlled diagnostic comparisons. Add --diagnose.");
      process.exitCode = 1;
    } else {
      const outputName = diagnosticsRequested
        ? `ember-opening-diagnostic-${headedRequested ? "headed" : "headless"}`
        : undefined;
      capture(shot, { diagnostics: diagnosticsRequested, headless: !headedRequested, outputName }).catch((error: unknown) => {
        console.error(error instanceof Error ? error.message : error);
        process.exitCode = 1;
      });
    }
  }
}
