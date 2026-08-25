import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import { access, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { getCaptureShot, viewportPresets } from "../config/capture-shots.ts";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const captureRoot = path.resolve(scriptDirectory, "..");
const outputDirectory = path.join(captureRoot, "output", "ember");
const mobileRequested = process.argv.includes("--mobile");
const plus10vhRequested = process.argv.includes("--plus10vh");
const plus20vhRequested = process.argv.includes("--plus20vh");
const finalEndpointRequested = process.argv.includes("--final-endpoint");
const endpointPassRequested = plus10vhRequested || plus20vhRequested || finalEndpointRequested;
const captureKind = mobileRequested ? "mobile" : "desktop";
const outputVariant = finalEndpointRequested
  ? "desktop-v4"
  : plus20vhRequested
    ? "desktop-v3"
    : plus10vhRequested
      ? "desktop-v2"
      : captureKind;
const temporaryDirectoryName = `.ember-final-${outputVariant}-temp`;
const temporaryDirectory = path.join(outputDirectory, temporaryDirectoryName);
const finalVideoPath = path.join(outputDirectory, `ember-opening-final-${outputVariant}.webm`);
const finalPosterPath = path.join(outputDirectory, `ember-opening-final-${captureKind}.webp`);
const handoffReferencePath = path.join(outputDirectory, mobileRequested ? "ember-handoff-reference-mobile.webp" : "ember-handoff-reference.webp");
const reportPath = path.join(outputDirectory, `ember-opening-final-${outputVariant}.json`);
const realtimeSegmentPath = path.join(temporaryDirectory, "ember-realtime-intro-segment.webm");
const targetFps = 60;
const frameDurationMs = 1_000 / targetFps;
const heroHoldDurationMs = 1_100;
const originalScrollDurationMs = 5_000;
const originalScrollFrameCount = 300;
const finalHoldFrameCount = 60;
const handoffAnchorFrameCount = 3;

type RealtimeFrame = {
  data: Buffer;
  timestamp: number;
  viewportWidth: number;
  viewportHeight: number;
};

function assertTemporaryDirectory(targetPath: string) {
  const resolvedOutputDirectory = path.resolve(outputDirectory);
  const resolvedTarget = path.resolve(targetPath);
  if (path.dirname(resolvedTarget) !== resolvedOutputDirectory || path.basename(resolvedTarget) !== temporaryDirectoryName) {
    throw new Error(`Refusing to remove unexpected temporary directory: ${resolvedTarget}`);
  }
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
  const durationMatch = output.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  const videoLine = output.split(/\r?\n/).find((line) => line.includes("Video:"));
  const codecMatch = videoLine?.match(/Video:\s*([^,]+)/);
  const pixelFormatMatch = videoLine?.match(/Video:\s*[^,]+,\s*([a-zA-Z0-9_]+)/);
  const dimensionsMatch = videoLine?.match(/(\d+)x(\d+)/);
  const fpsMatch = videoLine?.match(/([\d.]+) fps/);
  if (!durationMatch || !codecMatch || !pixelFormatMatch || !dimensionsMatch || !fpsMatch) {
    throw new Error(`Unable to parse final WebM metadata.\n${output.slice(0, 4_000)}`);
  }
  const durationSeconds = Number(durationMatch[1]) * 3_600 + Number(durationMatch[2]) * 60 + Number(durationMatch[3]);
  return {
    container: output.includes("matroska,webm") ? "WebM" : "unknown",
    codec: codecMatch[1].trim(),
    pixelFormat: pixelFormatMatch[1].trim(),
    width: Number(dimensionsMatch[1]),
    height: Number(dimensionsMatch[2]),
    fps: Number(fpsMatch[1]),
    durationSeconds,
    audioTrackPresent: /Audio:/.test(output),
  };
}

async function sha256(filePath: string) {
  return createHash("sha256").update(await readFile(filePath)).digest("hex");
}

async function compareImages(page: Page, first: { buffer: Buffer; mime: string }, second: { buffer: Buffer; mime: string }) {
  return page.evaluate(async ({ firstSource, secondSource }) => {
    const load = (source: string) => new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Image comparison decode failed."));
      image.src = source;
    });
    const [firstImage, secondImage] = await Promise.all([load(firstSource), load(secondSource)]);
    const width = 180;
    const height = 113;
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Image comparison canvas is unavailable.");
    context.drawImage(firstImage, 0, 0, width, height);
    const firstPixels = context.getImageData(0, 0, width, height).data;
    context.clearRect(0, 0, width, height);
    context.drawImage(secondImage, 0, 0, width, height);
    const secondPixels = context.getImageData(0, 0, width, height).data;
    let absoluteDelta = 0;
    let maximumChannelDelta = 0;
    let differentPixels = 0;
    for (let index = 0; index < firstPixels.length; index += 4) {
      let pixelDelta = 0;
      for (let channel = 0; channel < 3; channel += 1) {
        const delta = Math.abs(firstPixels[index + channel] - secondPixels[index + channel]);
        absoluteDelta += delta;
        pixelDelta += delta;
        maximumChannelDelta = Math.max(maximumChannelDelta, delta);
      }
      if (pixelDelta / 3 > 4) differentPixels += 1;
    }
    return {
      comparisonWidth: width,
      comparisonHeight: height,
      meanAbsoluteChannelDelta: absoluteDelta / (width * height * 3),
      maximumChannelDelta,
      differentPixelRatio: differentPixels / (width * height),
    };
  }, {
    firstSource: `data:${first.mime};base64,${first.buffer.toString("base64")}`,
    secondSource: `data:${second.mime};base64,${second.buffer.toString("base64")}`,
  });
}

async function handoffState(page: Page) {
  return page.evaluate(() => {
    const rectangle = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const bounds = element.getBoundingClientRect();
      return { top: bounds.top, left: bounds.left, width: bounds.width, height: bounds.height };
    };
    const skipControl = document.querySelector<HTMLElement>(".intro__skip");
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollY: window.scrollY,
      introOverlayPresent: Boolean(document.querySelector("[data-intro-overlay=true]")),
      skipControlVisible: Boolean(skipControl && getComputedStyle(skipControl).display !== "none" && getComputedStyle(skipControl).visibility !== "hidden"),
      runningAnimationCount: document.getAnimations().filter((animation) => animation.playState === "running").length,
      bodyHeight: document.body.getBoundingClientRect().height,
      hero: rectangle("main > section:first-of-type"),
      manifesto: rectangle("section#story.manifesto"),
    };
  });
}

async function assembleFinalCapture() {
  if ([plus10vhRequested, plus20vhRequested, finalEndpointRequested].filter(Boolean).length > 1) {
    throw new Error("Choose one EMBER endpoint pass.");
  }
  if (mobileRequested && endpointPassRequested) throw new Error("The endpoint extension passes are desktop-only.");
  const shot = getCaptureShot("ember-opening-desktop");
  if (!shot || shot.mode !== "experience") throw new Error("The EMBER opening experience shot is not configured.");
  const scrollAction = shot.actions.find((action) => action.type === "scrollToElement");
  if (!scrollAction || scrollAction.selector !== "section#story.manifesto") throw new Error("The approved Manifesto target is not configured.");
  const captureViewport = mobileRequested ? viewportPresets.mobile : shot.viewport;
  const captureViewportOffset = mobileRequested ? 96 : scrollAction.viewportOffset;
  const baselineVariant = finalEndpointRequested ? "desktop-v3" : plus20vhRequested ? "desktop-v2" : null;
  const baselineReportPath = baselineVariant
    ? path.join(outputDirectory, `ember-opening-final-${baselineVariant}.json`)
    : null;
  const baselineVideoPath = baselineVariant
    ? path.join(outputDirectory, `ember-opening-final-${baselineVariant}.webm`)
    : null;
  const endpointBaseline = baselineReportPath
    ? JSON.parse(await readFile(baselineReportPath, "utf8")) as {
        deterministic?: { scrollFrameCount?: number; scrollDurationMs?: number; targetY?: number; endpointExtensionPx?: number };
      }
    : null;
  if (baselineVideoPath) await access(baselineVideoPath);

  assertTemporaryDirectory(temporaryDirectory);
  await mkdir(outputDirectory, { recursive: true });
  await rm(temporaryDirectory, { recursive: true, force: true });
  await mkdir(temporaryDirectory, { recursive: true });
  await Promise.all([
    rm(finalVideoPath, { force: true }),
    rm(reportPath, { force: true }),
    ...(endpointPassRequested
      ? [access(finalPosterPath), access(handoffReferencePath)]
      : [rm(finalPosterPath, { force: true }), rm(handoffReferencePath, { force: true })]),
  ]);

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: captureViewport,
    screen: captureViewport,
    deviceScaleFactor: 1,
    locale: "en-US",
    colorScheme: "dark",
    reducedMotion: "no-preference",
    isMobile: mobileRequested,
    hasTouch: mobileRequested,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  const captureCss = "html, body, * { cursor: none !important; } .intro__skip { display: none !important; visibility: hidden !important; }";
  const realtimeFrames: RealtimeFrame[] = [];
  const masterFramePaths: string[] = [];
  let masterFrameIndex = 0;
  let succeeded = false;
  const runStartedAt = Date.now();

  const writeMasterFrame = async (buffer: Buffer) => {
    const framePath = path.join(temporaryDirectory, `master-frame-${String(masterFrameIndex).padStart(6, "0")}.jpg`);
    await writeFile(framePath, buffer);
    masterFramePaths.push(framePath);
    masterFrameIndex += 1;
  };

  try {
    await page.clock.install({ time: Date.now() });
    await page.addInitScript((css) => {
      const style = document.createElement("style");
      style.dataset.captureEnvironment = "true";
      style.textContent = css;
      (document.head ?? document.documentElement).append(style);
    }, captureCss);
    const response = await page.goto(shot.url, { waitUntil: "domcontentloaded", timeout: 60_000 });
    if (!response || !response.ok()) throw new Error(`Target URL failed with status ${response?.status() ?? "unknown"}: ${shot.url}`);
    await page.addStyleTag({ content: captureCss });
    await page.locator(shot.readySelector).first().waitFor({ state: "visible" });
    await page.locator(shot.introSelector).waitFor({ state: "visible", timeout: shot.introTimeoutMs });
    await page.evaluate(() => {
      window.history.scrollRestoration = "manual";
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    });

    let recordingStarted = false;
    const recordingStartedAt = Date.now();
    let recordingStoppedAt = recordingStartedAt;
    let introDurationMs = 0;
    let introOverlayDurationMs = 0;
    let heroSettlingDurationMs = 0;
    let measuredHeroHoldMs = 0;
    try {
      await page.screencast.start({
        path: realtimeSegmentPath,
        size: captureViewport,
        quality: 95,
        onFrame: ({ data, timestamp, viewportWidth, viewportHeight }) => {
          realtimeFrames.push({ data: Buffer.from(data), timestamp, viewportWidth, viewportHeight });
        },
      });
      recordingStarted = true;
      const introStartedAt = Date.now();
      await page.locator(shot.introSelector).waitFor({ state: "detached", timeout: shot.introTimeoutMs });
      introOverlayDurationMs = Date.now() - introStartedAt;
      await waitForPageAssets(page);
      await page.waitForFunction(
        () => document.getAnimations().every((animation) => animation.playState !== "running"),
        undefined,
        { polling: 50, timeout: 3_000 },
      );
      await page.waitForTimeout(100);
      introDurationMs = Date.now() - introStartedAt;
      heroSettlingDurationMs = introDurationMs - introOverlayDurationMs;
      const heroHoldStartedAt = Date.now();
      await page.waitForTimeout(heroHoldDurationMs);
      measuredHeroHoldMs = Date.now() - heroHoldStartedAt;
      recordingStoppedAt = Date.now();
    } finally {
      if (recordingStarted) await page.screencast.stop();
    }

    if (realtimeFrames.length < 2) throw new Error(`Realtime intro capture delivered only ${realtimeFrames.length} frame(s).`);
    if (realtimeFrames.some((frame) => frame.viewportWidth !== captureViewport.width || frame.viewportHeight !== captureViewport.height)) {
      throw new Error("Realtime screencast delivered a frame with unexpected viewport dimensions.");
    }
    const realtimeSegmentBytes = (await stat(realtimeSegmentPath)).size;
    if (realtimeSegmentBytes <= 0) throw new Error("Realtime intro segment is empty.");

    await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: "instant" }));
    const stateBeforeHandoff = await handoffState(page);
    if (stateBeforeHandoff.scrollY !== 0 || stateBeforeHandoff.introOverlayPresent || stateBeforeHandoff.skipControlVisible) {
      throw new Error(`Invalid handoff state: ${JSON.stringify(stateBeforeHandoff)}`);
    }
    const handoffWebp = await page.screenshot({ type: "webp", quality: 95, animations: "allow" });
    if (!endpointPassRequested) {
      await writeFile(handoffReferencePath, handoffWebp);
      await writeFile(finalPosterPath, handoffWebp);
    }
    const handoffJpeg = await page.screenshot({ type: "jpeg", quality: 95, animations: "allow" });

    const pageNow = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(pageNow + 100);
    const stateAfterHandoff = await handoffState(page);
    if (stateAfterHandoff.scrollY !== 0 || stateAfterHandoff.introOverlayPresent || stateAfterHandoff.skipControlVisible) {
      throw new Error(`Deterministic phase changed the handoff state: ${JSON.stringify(stateAfterHandoff)}`);
    }

    const lastRealtimeFrame = realtimeFrames.at(-1)!;
    const rawRealtimeToHandoffDifference = await compareImages(
      page,
      { buffer: lastRealtimeFrame.data, mime: "image/jpeg" },
      { buffer: handoffJpeg, mime: "image/jpeg" },
    );
    const referenceToDeterministicDifference = await compareImages(
      page,
      { buffer: handoffWebp, mime: "image/webp" },
      { buffer: handoffJpeg, mime: "image/jpeg" },
    );

    const firstTimestamp = realtimeFrames[0].timestamp;
    const realtimeTimelineDurationMs = Math.max(recordingStoppedAt - firstTimestamp, lastRealtimeFrame.timestamp - firstTimestamp);
    const normalizedRealtimeFrameCount = Math.max(2, Math.round(realtimeTimelineDurationMs / frameDurationMs));
    let realtimeCursor = 0;
    for (let index = 0; index < normalizedRealtimeFrameCount; index += 1) {
      const targetTimestamp = firstTimestamp + index * frameDurationMs;
      while (realtimeCursor + 1 < realtimeFrames.length && realtimeFrames[realtimeCursor + 1].timestamp <= targetTimestamp) realtimeCursor += 1;
      const useHandoffAnchor = index >= normalizedRealtimeFrameCount - handoffAnchorFrameCount;
      await writeMasterFrame(useHandoffAnchor ? handoffJpeg : realtimeFrames[realtimeCursor].data);
    }
    const lastRealtimeMasterFramePath = masterFramePaths.at(-1)!;

    const semanticTargetY = await page.locator(scrollAction.selector).evaluate((element, viewportOffset) => {
      const bounds = element.getBoundingClientRect();
      return bounds.top + window.scrollY - viewportOffset;
    }, captureViewportOffset);
    const startY = await page.evaluate(() => window.scrollY);
    const baselineEndpointExtensionPx = finalEndpointRequested
      ? 180
      : plus20vhRequested
        ? captureViewport.height * 0.10
        : 0;
    const totalEndpointExtensionPx = finalEndpointRequested
      ? 300
      : plus20vhRequested
        ? captureViewport.height * 0.20
        : plus10vhRequested
          ? captureViewport.height * 0.10
          : 0;
    const additionalEndpointExtensionPx = totalEndpointExtensionPx - baselineEndpointExtensionPx;
    const baselineTargetY = semanticTargetY + baselineEndpointExtensionPx;
    const targetY = semanticTargetY + totalEndpointExtensionPx;
    const baselineDeterministic = endpointBaseline?.deterministic;
    if (baselineReportPath && (
      !baselineDeterministic
      || typeof baselineDeterministic.scrollFrameCount !== "number"
      || typeof baselineDeterministic.scrollDurationMs !== "number"
      || Math.abs((baselineDeterministic.targetY ?? Number.NaN) - baselineTargetY) > 1
      || Math.abs((baselineDeterministic.endpointExtensionPx ?? Number.NaN) - baselineEndpointExtensionPx) > 0.01
    )) {
      throw new Error("EMBER endpoint baseline report does not match the live semantic target and configured extension.");
    }
    const baselineScrollFrameCount = baselineDeterministic?.scrollFrameCount ?? originalScrollFrameCount;
    const baselineScrollDurationMs = baselineDeterministic?.scrollDurationMs ?? originalScrollDurationMs;
    const oldTravel = Math.abs(baselineTargetY - startY);
    const newTravel = Math.abs(targetY - startY);
    if (additionalEndpointExtensionPx > 0 && oldTravel === 0) throw new Error("Cannot preserve camera speed for a zero-travel EMBER target.");
    const targetScrollDurationMs = baselineScrollDurationMs * (oldTravel > 0 ? newTravel / oldTravel : 1);
    const scrollFrameCount = additionalEndpointExtensionPx > 0
      ? Math.round(targetScrollDurationMs / frameDurationMs)
      : baselineScrollFrameCount;
    const scrollDurationMs = scrollFrameCount * frameDurationMs;
    const oldAveragePixelsPerSecond = oldTravel / (baselineScrollDurationMs / 1_000);
    const newAveragePixelsPerSecond = newTravel / (scrollDurationMs / 1_000);
    let maximumPositionError = 0;
    let lastDeterministicFrame = handoffJpeg;
    const firstDeterministicMasterFrameIndex = masterFrameIndex;
    for (let index = 0; index < scrollFrameCount; index += 1) {
      const progress = index / (scrollFrameCount - 1);
      const easedProgress = progress < 0.5
        ? 4 * progress * progress * progress
        : 1 - Math.pow(-2 * progress + 2, 3) / 2;
      const requestedY = startY + (targetY - startY) * easedProgress;
      if (index === 0) {
        lastDeterministicFrame = handoffJpeg;
      } else {
        await page.evaluate((scrollY) => window.scrollTo({ top: scrollY, left: 0, behavior: "instant" }), requestedY);
        await page.clock.runFor(frameDurationMs);
        const actualY = await page.evaluate(() => window.scrollY);
        maximumPositionError = Math.max(maximumPositionError, Math.abs(actualY - requestedY));
        lastDeterministicFrame = await page.screenshot({ type: "jpeg", quality: 95, animations: "allow" });
      }
      await writeMasterFrame(lastDeterministicFrame);
    }
    const finalY = await page.evaluate(() => window.scrollY);
    for (let index = 0; index < finalHoldFrameCount; index += 1) await writeMasterFrame(lastDeterministicFrame);

    const firstDeterministicMasterFramePath = masterFramePaths[firstDeterministicMasterFrameIndex];
    const [lastRealtimeMasterSha256, firstDeterministicMasterSha256] = await Promise.all([
      sha256(lastRealtimeMasterFramePath),
      sha256(firstDeterministicMasterFramePath),
    ]);
    if (lastRealtimeMasterSha256 !== firstDeterministicMasterSha256) throw new Error("The normalized realtime tail and deterministic first frame do not match exactly.");

    const ffmpegPath = await findBundledFfmpeg();
    await encodeJpegSequence(ffmpegPath, masterFramePaths, finalVideoPath);
    const finalVideoBytes = (await stat(finalVideoPath)).size;
    const finalPosterBytes = (await stat(finalPosterPath)).size;
    if (finalVideoBytes <= 0 || finalPosterBytes <= 0) throw new Error("Final video or poster is empty.");
    const metadata = await readMediaMetadata(ffmpegPath, finalVideoPath);
    if (metadata.width !== captureViewport.width || metadata.height !== captureViewport.height) {
      throw new Error(`Final dimensions are ${metadata.width}x${metadata.height}; expected ${captureViewport.width}x${captureViewport.height}.`);
    }
    if (metadata.fps !== targetFps) throw new Error(`Final encoded FPS is ${metadata.fps}; expected ${targetFps}.`);
    if (metadata.audioTrackPresent) throw new Error("The final master unexpectedly contains an audio track.");
    const [firstFrameSha256, lastFrameSha256] = await Promise.all([
      sha256(masterFramePaths[0]),
      sha256(masterFramePaths.at(-1)!),
    ]);
    if (firstFrameSha256 === lastFrameSha256) throw new Error("Final master validation failed: first and last frames are identical.");

    const report = {
      schemaVersion: 1,
      type: `EMBER_FINAL_${captureKind.toUpperCase()}_HYBRID_MASTER`,
      url: shot.url,
      viewport: captureViewport,
      session: "One Playwright page and browser context for realtime and deterministic phases; no reload at handoff.",
      realtime: {
        introSelector: shot.introSelector,
        introDurationMs,
        introOverlayDurationMs,
        heroSettlingDurationMs,
        heroHoldDurationMs: measuredHeroHoldMs,
        recordingWallDurationMs: recordingStoppedAt - recordingStartedAt,
        deliveredFrameCount: realtimeFrames.length,
        normalizedFrameCount: normalizedRealtimeFrameCount,
        normalizedDurationMs: normalizedRealtimeFrameCount * frameDurationMs,
        finalAnchorFrames: handoffAnchorFrameCount,
        temporarySegmentBytes: realtimeSegmentBytes,
      },
      handoff: {
        referencePath: handoffReferencePath,
        stateBeforeHandoff,
        stateAfterHandoff,
        rawRealtimeToHandoffDifference,
        referenceToDeterministicDifference,
        normalizedBoundaryFramesMatchExactly: lastRealtimeMasterSha256 === firstDeterministicMasterSha256,
        lastRealtimeFrameAgeAtStopMs: recordingStoppedAt - lastRealtimeFrame.timestamp,
      },
      deterministic: {
        targetFps,
        baseScrollFrameCount: baselineScrollFrameCount,
        scrollFrameCount,
        baseScrollDurationMs: baselineScrollDurationMs,
        targetScrollDurationMs,
        scrollDurationMs,
        finalHoldFrameCount,
        finalHoldDurationMs: finalHoldFrameCount * frameDurationMs,
        easing: "easeInOutCubic",
        selector: scrollAction.selector,
        viewportOffset: captureViewportOffset,
        semanticTargetY,
        baselineReportPath,
        baselineTargetY,
        baselineEndpointExtensionPx,
        additionalEndpointExtensionPx,
        totalEndpointExtensionPx,
        endpointExtensionPx: totalEndpointExtensionPx,
        startY,
        targetY,
        oldTravel,
        newTravel,
        oldAveragePixelsPerSecond,
        newAveragePixelsPerSecond,
        speedDifferencePercent: (newAveragePixelsPerSecond / oldAveragePixelsPerSecond - 1) * 100,
        finalY,
        maximumPositionError,
      },
      encoding: {
        encoder: ffmpegPath,
        codec: "libvpx VP8",
        pixelFormat: "yuv420p",
        sourceTimeline: "High-quality realtime and deterministic JPEG frames normalized to a constant 60 FPS without optical-flow interpolation.",
        totalFrameCount: masterFramePaths.length,
        metadata,
      },
      validation: {
        finalVideoPath,
        finalVideoBytes,
        finalPosterPath,
        posterReused: endpointPassRequested,
        finalPosterBytes,
        firstFrameSha256,
        lastFrameSha256,
        firstAndLastFramesDiffer: firstFrameSha256 !== lastFrameSha256,
        runWallTimeMs: Date.now() - runStartedAt,
      },
    };
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    succeeded = true;
    console.log(JSON.stringify({ ...report, reportPath }, null, 2));
  } finally {
    await context.close();
    await browser.close();
    if (succeeded && !process.argv.includes("--keep-temp")) {
      assertTemporaryDirectory(temporaryDirectory);
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
    if (!succeeded) {
      await Promise.all([
        rm(finalVideoPath, { force: true }),
        rm(reportPath, { force: true }),
        ...(endpointPassRequested
          ? []
          : [rm(finalPosterPath, { force: true }), rm(handoffReferencePath, { force: true })]),
      ]);
    }
  }
}

assembleFinalCapture().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
