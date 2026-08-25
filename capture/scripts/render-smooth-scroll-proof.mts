import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import { access, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { getCaptureShot } from "../config/capture-shots.ts";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const captureRoot = path.resolve(scriptDirectory, "..");
const outputDirectory = path.join(captureRoot, "output", "ember");
const framesDirectory = path.join(outputDirectory, ".ember-scroll-smooth-proof-frames");
const outputPath = path.join(outputDirectory, "ember-scroll-smooth-proof.webm");
const reportPath = path.join(outputDirectory, "ember-scroll-smooth-proof.json");
const targetFps = 60;
const scrollDurationMs = 5_000;
const frameCount = Math.round(scrollDurationMs / 1_000 * targetFps);
const frameDurationMs = 1_000 / targetFps;

function assertTemporaryFramesPath(targetPath: string) {
  const resolvedOutputDirectory = path.resolve(outputDirectory);
  const resolvedTarget = path.resolve(targetPath);
  if (path.dirname(resolvedTarget) !== resolvedOutputDirectory || path.basename(resolvedTarget) !== ".ember-scroll-smooth-proof-frames") {
    throw new Error(`Refusing to remove unexpected frame directory: ${resolvedTarget}`);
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
  throw new Error("Playwright's bundled FFmpeg executable was not found. No encoder was installed or downloaded.");
}

async function runEncoder(executable: string, argumentsList: string[], inputFiles: string[]) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(executable, argumentsList, { shell: false, windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
    let output = "";
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(error);
    };
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      output += chunk;
      if (output.length > 100_000) output = output.slice(-100_000);
    });
    child.on("error", fail);
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      if (code === 0) resolve(output);
      else reject(new Error(`FFmpeg exited with code ${code}.\n${output.slice(-4_000)}`));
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

async function sha256(filePath: string) {
  return createHash("sha256").update(await readFile(filePath)).digest("hex");
}

async function renderProof() {
  const shot = getCaptureShot("ember-opening-desktop");
  if (!shot || shot.mode !== "experience") throw new Error("The EMBER opening experience shot is not configured.");
  const scrollAction = shot.actions.find((action) => action.type === "scrollToElement");
  if (!scrollAction || scrollAction.selector !== "section#story.manifesto") {
    throw new Error("The expected semantic Manifesto scroll target is not configured.");
  }

  assertTemporaryFramesPath(framesDirectory);
  await mkdir(outputDirectory, { recursive: true });
  await rm(framesDirectory, { recursive: true, force: true });
  await mkdir(framesDirectory, { recursive: true });
  await Promise.all([rm(outputPath, { force: true }), rm(reportPath, { force: true })]);

  const generationStartedAt = Date.now();
  const browser = await chromium.launch({ headless: true });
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
  const captureCss = "html, body, * { cursor: none !important; } .intro__skip { display: none !important; visibility: hidden !important; }";
  let proofSucceeded = false;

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
    await page.locator(shot.introSelector).waitFor({ state: "detached", timeout: shot.introTimeoutMs });
    await waitForPageAssets(page);
    await page.waitForTimeout(1_000);
    await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: "instant" }));

    const visualInspection = await page.evaluate(() => ({
      videoElementCount: document.querySelectorAll("video").length,
      runningAnimationCount: document.getAnimations().filter((animation) => animation.playState === "running").length,
    }));
    const pageNow = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(pageNow + 100);

    const targetY = await page.locator(scrollAction.selector).evaluate((element, viewportOffset) => {
      const bounds = element.getBoundingClientRect();
      return bounds.top + window.scrollY - viewportOffset;
    }, scrollAction.viewportOffset);
    const startY = await page.evaluate(() => window.scrollY);
    let maximumPositionError = 0;

    for (let index = 0; index < frameCount; index += 1) {
      const progress = index / (frameCount - 1);
      const easedProgress = progress < 0.5
        ? 4 * progress * progress * progress
        : 1 - Math.pow(-2 * progress + 2, 3) / 2;
      const requestedY = startY + (targetY - startY) * easedProgress;
      await page.evaluate((scrollY) => window.scrollTo({ top: scrollY, left: 0, behavior: "instant" }), requestedY);
      await page.clock.runFor(frameDurationMs);
      const actualY = await page.evaluate(() => window.scrollY);
      maximumPositionError = Math.max(maximumPositionError, Math.abs(actualY - requestedY));
      const framePath = path.join(framesDirectory, `frame-${String(index).padStart(4, "0")}.jpg`);
      await page.screenshot({ path: framePath, type: "jpeg", quality: 95, animations: "allow" });
    }

    const finalY = await page.evaluate(() => window.scrollY);
    const firstFramePath = path.join(framesDirectory, "frame-0000.jpg");
    const lastFramePath = path.join(framesDirectory, `frame-${String(frameCount - 1).padStart(4, "0")}.jpg`);
    const [firstFrameSha256, lastFrameSha256] = await Promise.all([sha256(firstFramePath), sha256(lastFramePath)]);
    if (firstFrameSha256 === lastFrameSha256) throw new Error("Deterministic proof validation failed: first and last frames are identical.");

    const ffmpegPath = await findBundledFfmpeg();
    const framePaths = Array.from({ length: frameCount }, (_, index) => path.join(framesDirectory, `frame-${String(index).padStart(4, "0")}.jpg`));
    await runEncoder(ffmpegPath, [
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
    ], framePaths);
    const videoBytes = (await stat(outputPath)).size;
    if (videoBytes <= 0) throw new Error("The smooth-scroll proof WebM is empty.");

    const report = {
      schemaVersion: 1,
      type: "DETERMINISTIC_SCROLL_ONLY_PROOF",
      url: shot.url,
      viewport: shot.viewport,
      targetFps,
      frameCount,
      intendedDurationMs: scrollDurationMs,
      easing: "easeInOutCubic",
      target: {
        selector: scrollAction.selector,
        viewportOffset: scrollAction.viewportOffset,
        startY,
        targetY,
        finalY,
        maximumPositionError,
      },
      visualInspection,
      timeControl: "Playwright clock installed before navigation, paused after the settled Hero hold, then advanced by 1000/60 ms per output frame.",
      encoder: {
        executable: ffmpegPath,
        codec: "libvpx VP8",
        pixelFormat: "yuv420p",
      },
      validation: {
        outputPath,
        videoBytes,
        firstFrameSha256,
        lastFrameSha256,
        firstAndLastFramesDiffer: firstFrameSha256 !== lastFrameSha256,
        generationWallTimeMs: Date.now() - generationStartedAt,
      },
    };
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    proofSucceeded = true;
    console.log(JSON.stringify({ ...report, reportPath }, null, 2));
  } finally {
    await context.close();
    await browser.close();
    if (proofSucceeded && !process.argv.includes("--keep-frames")) {
      assertTemporaryFramesPath(framesDirectory);
      await rm(framesDirectory, { recursive: true, force: true });
    }
  }
}

renderProof().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
