import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import { access, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import {
  getGreenhouseShot,
  greenhouseShotIds,
  greenhouseShots,
  type GreenhousePlaceShot,
  type GreenhouseShot,
} from "../config/greenhouse-shots.ts";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const captureRoot = path.resolve(scriptDirectory, "..");
const projectRoot = path.resolve(captureRoot, "..");
const greenhouseOutputRoot = path.join(captureRoot, "output", "greenhouse");
const greenhouseBaseUrl = "https://greenhouse.zandeckidev.pl";
const targetFps = 60;
const frameDurationMs = 1_000 / targetFps;
const captureCss = `
  html, body, * { cursor: none !important; }
`;

type MediaMetadata = {
  container: string;
  codec: string;
  width: number;
  height: number;
  fps: number | null;
  durationSeconds: number | null;
  audioTrackPresent: boolean;
};

type ImageReadiness = {
  source: string;
  complete: boolean;
  decoded: boolean;
  naturalWidth: number;
  naturalHeight: number;
};

type SourceGate = {
  requestedUrl: string;
  finalUrl: string;
  status: number;
  title: string;
  htmlLanguage: string;
  identifiesAsGreenhouse: boolean;
  identifyingEvidence: {
    generalSantosCity: boolean;
    fernHouse: boolean;
    oliveHouse: boolean;
    houseRental: boolean;
    multilingualAlternateCount: number;
  };
  checkedAt: string;
};

type FrozenMediaManifest = Record<string, { bytes: number; sha256: string }>;

function rounded(value: number) {
  return Math.round(value * 100) / 100;
}

function easeInOutCubic(progress: number) {
  return progress < 0.5
    ? 4 * progress * progress * progress
    : 1 - ((-2 * progress + 2) ** 3) / 2;
}

async function sha256(filePath: string) {
  return createHash("sha256").update(await readFile(filePath)).digest("hex");
}

async function listFilesRecursively(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const entryPath = path.join(directory, entry.name);
    return entry.isDirectory() ? listFilesRecursively(entryPath) : [entryPath];
  }));
  return nested.flat().sort();
}

async function snapshotFrozenProductionMedia(): Promise<FrozenMediaManifest> {
  const roots = [
    path.join(projectRoot, "public", "media", "ember"),
    path.join(projectRoot, "public", "media", "showroom"),
  ];
  const manifest: FrozenMediaManifest = {};
  for (const root of roots) {
    for (const filePath of await listFilesRecursively(root)) {
      const details = await stat(filePath);
      const relativePath = path.relative(projectRoot, filePath).replaceAll(path.sep, "/");
      manifest[relativePath] = { bytes: details.size, sha256: await sha256(filePath) };
    }
  }
  return manifest;
}

async function verifySourceGate(browser: Browser): Promise<SourceGate> {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "en-US",
    extraHTTPHeaders: { "Accept-Language": "en-US,en;q=0.9" },
    colorScheme: "light",
  });
  const page = await context.newPage();
  try {
    const requestedUrl = `${greenhouseBaseUrl}/en/home/`;
    const response = await page.goto(requestedUrl, { waitUntil: "networkidle", timeout: 60_000 });
    if (!response || !response.ok()) {
      throw new Error(`GREENHOUSE source gate failed with status ${response?.status() ?? "unknown"}: ${requestedUrl}`);
    }
    const source = await page.evaluate(() => ({
      title: document.title,
      language: document.documentElement.lang,
      text: document.body.innerText,
      applicationName: document.querySelector('meta[name="application-name"]')?.getAttribute("content") ?? "",
      alternateCount: document.querySelectorAll('link[rel="alternate"][hreflang]').length,
    }));
    const identifyingEvidence = {
      generalSantosCity: source.text.includes("General Santos City"),
      fernHouse: source.text.includes("Fern House"),
      oliveHouse: source.text.includes("Olive House"),
      houseRental: /Greenhouse House Rental/i.test(`${source.title} ${source.applicationName} ${source.text}`),
      multilingualAlternateCount: source.alternateCount,
    };
    const identifiesAsGreenhouse = identifyingEvidence.generalSantosCity
      && identifyingEvidence.fernHouse
      && identifyingEvidence.oliveHouse
      && identifyingEvidence.houseRental
      && identifyingEvidence.multilingualAlternateCount >= 8;
    if (!identifiesAsGreenhouse) {
      throw new Error(`The public source did not pass the GREENHOUSE identity gate: ${JSON.stringify(identifyingEvidence)}`);
    }
    return {
      requestedUrl,
      finalUrl: page.url(),
      status: response.status(),
      title: source.title,
      htmlLanguage: source.language,
      identifiesAsGreenhouse,
      identifyingEvidence,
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
    path.resolve(projectRoot, "node_modules", "playwright-core", ".local-browsers"),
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
    "-hide_banner", "-loglevel", "warning",
    "-f", "image2pipe", "-framerate", String(targetFps), "-vcodec", "mjpeg", "-i", "pipe:0",
    "-an", "-c:v", "libvpx", "-deadline", "good", "-cpu-used", "2", "-crf", "10", "-b:v", "8M",
    "-pix_fmt", "yuv420p", "-r", String(targetFps), "-y", outputPath,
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

async function readMediaMetadata(executable: string, mediaPath: string): Promise<MediaMetadata> {
  const output = await new Promise<string>((resolve, reject) => {
    const child = spawn(executable, ["-hide_banner", "-i", mediaPath], { shell: false, windowsHide: true });
    let combinedOutput = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => { combinedOutput += chunk; });
    child.on("error", reject);
    child.on("close", () => resolve(combinedOutput));
  });
  const videoLine = output.split(/\r?\n/).find((line) => line.includes("Video:"));
  const dimensionsMatch = videoLine?.match(/(\d+)x(\d+)/);
  if (!videoLine || !dimensionsMatch) throw new Error(`Unable to parse media dimensions for ${mediaPath}.`);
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

async function readWebpDimensions(filePath: string) {
  const buffer = await readFile(filePath);
  if (buffer.length < 30 || buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WEBP") {
    throw new Error(`Poster is not a valid WebP file: ${filePath}`);
  }
  const chunkType = buffer.toString("ascii", 12, 16);
  if (chunkType === "VP8X") {
    return { format: "WEBP", width: buffer.readUIntLE(24, 3) + 1, height: buffer.readUIntLE(27, 3) + 1 };
  }
  if (chunkType === "VP8L") {
    const dimensions = buffer.readUInt32LE(21);
    return { format: "WEBP", width: (dimensions & 0x3fff) + 1, height: ((dimensions >>> 14) & 0x3fff) + 1 };
  }
  if (chunkType === "VP8 ") {
    return { format: "WEBP", width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff };
  }
  throw new Error(`Unsupported WebP chunk ${chunkType}: ${filePath}`);
}

async function waitForPageAssets(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const images = [...document.images].filter((image) => {
      const bounds = image.getBoundingClientRect();
      return bounds.bottom >= -window.innerHeight && bounds.top <= window.innerHeight * 2;
    });
    await Promise.all(images.map(async (image) => {
      if (!image.complete) {
        await new Promise<void>((resolve) => {
          const finish = () => resolve();
          image.addEventListener("load", finish, { once: true });
          image.addEventListener("error", finish, { once: true });
          window.setTimeout(finish, 5_000);
        });
      }
      await image.decode().catch(() => undefined);
    }));
  });
}

async function decodeImageSources(page: Page, sources: string[]): Promise<ImageReadiness[]> {
  return page.evaluate(async (requestedSources) => Promise.all(requestedSources.map(async (source) => {
    const image = new Image();
    image.src = new URL(source, window.location.href).href;
    let decoded = false;
    try {
      await image.decode();
      decoded = true;
    } catch {
      decoded = false;
    }
    return {
      source,
      complete: image.complete,
      decoded,
      naturalWidth: image.naturalWidth,
      naturalHeight: image.naturalHeight,
    };
  })), sources);
}

async function inspectRoute(page: Page) {
  return page.evaluate(() => ({
    language: document.documentElement.lang,
    theme: document.documentElement.dataset.theme ?? null,
    customCursorCandidates: [...document.querySelectorAll('[class*="cursor"], [data-cursor]')].map((element) => ({
      tag: element.tagName,
      className: element.className,
    })),
    watermarkOrDebugTextPresent: /playwright|debug overlay|watermark/i.test(document.body.innerText),
    horizontalOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }));
}

async function findExactTextTop(page: Page, selector: string, text: string) {
  return page.locator(selector).evaluateAll((elements, expectedText) => {
    const target = elements.find((element) => element.textContent?.trim() === expectedText);
    if (!target) throw new Error(`Unable to resolve semantic text: ${expectedText}`);
    return target.getBoundingClientRect().top + window.scrollY;
  }, text);
}

async function writeRepeatedFrames(buffer: Buffer, count: number, writeFrame: (buffer: Buffer) => Promise<void>) {
  for (let index = 0; index < count; index += 1) await writeFrame(buffer);
}

async function renderDeterministicScroll(
  page: Page,
  frameCount: number,
  targetY: number,
  writeFrame: (buffer: Buffer) => Promise<void>,
) {
  const startY = await page.evaluate(() => window.scrollY);
  let maximumPositionError = 0;
  let finalFrame: Buffer = Buffer.alloc(0);
  for (let frame = 1; frame <= frameCount; frame += 1) {
    const progress = frame / frameCount;
    const requestedY = startY + (targetY - startY) * easeInOutCubic(progress);
    const actualY = await page.evaluate((scrollY) => {
      window.scrollTo({ top: scrollY, left: 0, behavior: "instant" });
      return window.scrollY;
    }, requestedY);
    maximumPositionError = Math.max(maximumPositionError, Math.abs(actualY - requestedY));
    await page.clock.runFor(frameDurationMs);
    finalFrame = await page.screenshot({ type: "jpeg", quality: 95, animations: "allow" });
    await writeFrame(finalFrame);
  }
  return {
    startY: rounded(startY),
    targetY: rounded(targetY),
    finalY: rounded(await page.evaluate(() => window.scrollY)),
    maximumPositionError: rounded(maximumPositionError),
    finalFrame,
  };
}

async function inspectPlaceComposition(page: Page, shot: GreenhousePlaceShot, phase: "opening" | "final") {
  return page.evaluate(({ mobile, targetHeading, phase }) => {
    const viewportHeight = window.innerHeight;
    const fullyVisible = (element: Element | null) => {
      if (!element) return false;
      const bounds = element.getBoundingClientRect();
      return bounds.top >= -1 && bounds.bottom <= viewportHeight + 1 && bounds.width > 0 && bounds.height > 0;
    };
    if (phase === "opening") {
      const heading = document.querySelector("main h1");
      const fernImage = [...document.images].find((image) => image.src.includes("/fern-house/fern-exterior-01.webp")) ?? null;
      const heroImages = [...document.images].filter((image) => {
        const bounds = image.getBoundingClientRect();
        return bounds.top < viewportHeight && bounds.bottom > 0 && bounds.width > 0;
      });
      return {
        phase,
        headingText: heading?.textContent?.trim() ?? null,
        headingVisible: fullyVisible(heading),
        fernExteriorVisible: fullyVisible(fernImage),
        visibleImageCount: heroImages.length,
      };
    }
    if (mobile) {
      const panel = document.querySelector(".property-panel-olive-house");
      const image = panel?.querySelector("img") ?? null;
      const heading = [...(panel?.querySelectorAll("h2") ?? [])].find((element) => element.textContent?.trim() === targetHeading) ?? null;
      const paragraphs = [...(panel?.querySelectorAll("p") ?? [])];
      const location = paragraphs.find((element) => element.textContent?.includes("Dadiangas North")) ?? null;
      const description = paragraphs.find((element) => element.textContent?.includes("Olive House offers")) ?? null;
      return {
        phase,
        imageVisible: fullyVisible(image),
        locationVisible: fullyVisible(location),
        headingVisible: fullyVisible(heading),
        descriptionVisible: fullyVisible(description),
        imageBounds: image ? {
          top: Math.round(image.getBoundingClientRect().top * 100) / 100,
          bottom: Math.round(image.getBoundingClientRect().bottom * 100) / 100,
        } : null,
      };
    }
    const heading = [...document.querySelectorAll("h2")].find((element) => element.textContent?.trim() === targetHeading) ?? null;
    const section = heading?.closest("section") ?? null;
    const paragraph = [...(section?.querySelectorAll("p") ?? [])].find((element) => element.textContent?.includes("Each house has its own atmosphere")) ?? null;
    const houseHeadings = [...(section?.querySelectorAll("h3") ?? [])];
    const images = [...(section?.querySelectorAll("img") ?? [])];
    const callsToAction = [...(section?.querySelectorAll("a") ?? [])];
    return {
      phase,
      headingVisible: fullyVisible(heading),
      paragraphVisible: fullyVisible(paragraph),
      houseHeadings: houseHeadings.map((element) => ({ text: element.textContent?.trim(), fullyVisible: fullyVisible(element) })),
      exteriorImagesFullyVisible: images.map((element) => ({ source: element.getAttribute("src"), fullyVisible: fullyVisible(element) })),
      visibleCtaCount: callsToAction.filter(fullyVisible).length,
      headingBounds: heading ? {
        top: Math.round(heading.getBoundingClientRect().top * 100) / 100,
        bottom: Math.round(heading.getBoundingClientRect().bottom * 100) / 100,
      } : null,
    };
  }, { mobile: shot.mobile, targetHeading: shot.targetHeading, phase });
}

async function inspectGalleryComposition(page: Page, phase: "fern" | "olive") {
  return page.evaluate((expectedPhase) => {
    const expectedHouse = expectedPhase === "fern" ? "Fern House" : "Olive House";
    const activeButton = [...document.querySelectorAll("main button")].find((button) => button.textContent?.trim() === expectedHouse);
    const filterButtons = [...document.querySelectorAll("main button")].filter((button) => ["All photos", "Fern House", "Olive House"].includes(button.textContent?.trim() ?? ""));
    const headerBottom = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
    const visibleImages = [...document.images].filter((image) => {
      const bounds = image.getBoundingClientRect();
      return image.src.includes(expectedPhase === "fern" ? "/fern-house/" : "/olive-house/")
        && bounds.top < window.innerHeight
        && bounds.bottom > 0
        && bounds.width > 0
        && bounds.height > 0;
    });
    return {
      phase: expectedPhase,
      activeHouse: activeButton?.textContent?.trim() ?? null,
      ariaPressed: activeButton?.getAttribute("aria-pressed"),
      visibleFeaturedImageCount: visibleImages.length,
      lightboxOpen: Boolean(document.querySelector('[role="dialog"]')),
      filterControlsFullyVisible: filterButtons.length === 3 && filterButtons.every((button) => {
        const bounds = button.getBoundingClientRect();
        return bounds.top >= headerBottom && bounds.bottom <= window.innerHeight;
      }),
      headerBottom: Math.round(headerBottom * 100) / 100,
      scrollY: Math.round(window.scrollY * 100) / 100,
    };
  }, phase);
}

function assertTemporaryDirectory(shotDirectory: string, temporaryDirectory: string, temporaryDirectoryName: string) {
  const expectedPrefix = `${path.resolve(shotDirectory)}${path.sep}`;
  const resolvedTemporaryDirectory = path.resolve(temporaryDirectory);
  if (!temporaryDirectoryName.startsWith(".greenhouse-") || !resolvedTemporaryDirectory.startsWith(expectedPrefix)) {
    throw new Error(`Unsafe GREENHOUSE temporary directory: ${temporaryDirectory}`);
  }
}

async function captureShot(browser: Browser, shot: GreenhouseShot, sourceGate: SourceGate, ffmpegPath: string) {
  const shotDirectory = path.join(greenhouseOutputRoot, shot.outputDirectory);
  const temporaryDirectoryName = `.greenhouse-${shot.outputName}-temp`;
  const temporaryDirectory = path.join(shotDirectory, temporaryDirectoryName);
  const videoPath = path.join(shotDirectory, `${shot.outputName}.webm`);
  const posterPath = path.join(shotDirectory, `${shot.outputName}.webp`);
  const reportPath = path.join(shotDirectory, `${shot.outputName}.json`);
  assertTemporaryDirectory(shotDirectory, temporaryDirectory, temporaryDirectoryName);
  await mkdir(shotDirectory, { recursive: true });
  await rm(temporaryDirectory, { recursive: true, force: true });
  await mkdir(temporaryDirectory, { recursive: true });
  await Promise.all([rm(videoPath, { force: true }), rm(posterPath, { force: true }), rm(reportPath, { force: true })]);

  const context = await browser.newContext({
    viewport: shot.viewport,
    screen: shot.viewport,
    deviceScaleFactor: 1,
    locale: "en-US",
    extraHTTPHeaders: { "Accept-Language": "en-US,en;q=0.9" },
    colorScheme: "light",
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
    const routeInspection = await inspectRoute(page);
    if (routeInspection.theme !== "light") throw new Error(`GREENHOUSE did not settle in light theme: ${routeInspection.theme}`);
    if (routeInspection.customCursorCandidates.length > 0) {
      throw new Error(`Unexpected project-native cursor candidate(s): ${JSON.stringify(routeInspection.customCursorCandidates)}`);
    }
    if (routeInspection.watermarkOrDebugTextPresent) throw new Error("A watermark or debug marker was found in the source page.");
    if (routeInspection.horizontalOverflow !== 0) throw new Error(`Horizontal overflow detected: ${routeInspection.horizontalOverflow}px.`);
    await page.addStyleTag({ content: captureCss });
    await waitForPageAssets(page);
    await page.waitForTimeout(500);

    const staticChunkIdentifiers = await page.evaluate(() => [...new Set(
      performance.getEntriesByType("resource")
        .map((entry) => entry.name)
        .filter((name) => /\/_next\/static\/.*\.js(?:\?|$)/.test(name))
        .map((name) => name.split("/").at(-1) ?? name),
    )].sort());
    for (const identifier of observedStaticChunkIdentifiers) staticChunkIdentifiers.push(identifier);
    const uniqueStaticChunkIdentifiers = [...new Set(staticChunkIdentifiers)].sort();
    const pageNow = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(pageNow + 100);

    let imageReadiness: ImageReadiness[] = [];
    let deterministic: Record<string, unknown> | null = null;
    let interaction: Record<string, unknown> | null = null;
    let openingQa: Record<string, unknown>;
    let finalQa: Record<string, unknown>;
    let posterState: string;

    if (shot.captureType === "deterministic") {
      const requiredImageSources = [
        "/images/fern-house/fern-exterior-01.webp",
        "/images/olive-house/olive-exterior-01.webp",
      ];
      imageReadiness = await decodeImageSources(page, requiredImageSources);
      if (imageReadiness.some((image) => !image.decoded || image.naturalWidth === 0 || image.naturalHeight === 0)) {
        throw new Error(`A required property image was not decoded: ${JSON.stringify(imageReadiness)}`);
      }
      await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: "instant" }));
      openingQa = await inspectPlaceComposition(page, shot, "opening");
      if (!openingQa.headingVisible || !openingQa.fernExteriorVisible) {
        throw new Error(`The approved opening composition is not established: ${JSON.stringify(openingQa)}`);
      }
      const semanticElementTop = await findExactTextTop(page, "h2", shot.targetHeading);
      const semanticTargetY = semanticElementTop - shot.targetViewportOffset;
      const finalTargetY = semanticTargetY + shot.compositionalOffsetPx;
      const maximumScrollY = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
      if (finalTargetY < 0 || finalTargetY > maximumScrollY) {
        throw new Error(`Resolved target ${finalTargetY} is outside 0–${maximumScrollY}.`);
      }
      const openingFrame = await page.screenshot({ type: "jpeg", quality: 95, animations: "allow" });
      await page.screenshot({ path: posterPath, type: "webp", quality: 95, animations: "allow" });
      posterState = shot.mobile
        ? "Actual mobile Houses route opening with Fern House exterior established"
        : "Actual GREENHOUSE homepage Hero at scrollY = 0";
      await writeRepeatedFrames(openingFrame, shot.openingHoldFrames, writeFrame);
      const scrollResult = await renderDeterministicScroll(page, shot.scrollFrameCount, finalTargetY, writeFrame);
      finalQa = await inspectPlaceComposition(page, shot, "final");
      const placeFinalPass = shot.mobile
        ? Boolean(finalQa.imageVisible)
          && Boolean(finalQa.locationVisible)
          && Boolean(finalQa.headingVisible)
          && Boolean(finalQa.descriptionVisible)
        : Boolean(finalQa.headingVisible)
          && Boolean(finalQa.paragraphVisible)
          && Array.isArray(finalQa.houseHeadings)
          && finalQa.houseHeadings.every((entry: { fullyVisible: boolean }) => entry.fullyVisible)
          && Array.isArray(finalQa.exteriorImagesFullyVisible)
          && finalQa.exteriorImagesFullyVisible.every((entry: { fullyVisible: boolean }) => entry.fullyVisible)
          && Number(finalQa.visibleCtaCount) >= 4;
      if (!placeFinalPass) throw new Error(`The approved final composition drifted: ${JSON.stringify(finalQa)}`);
      await writeRepeatedFrames(scrollResult.finalFrame, shot.closingHoldFrames, writeFrame);
      deterministic = {
        targetFps,
        easing: "easeInOutCubic",
        targetHeading: shot.targetHeading,
        targetViewportOffset: shot.targetViewportOffset,
        semanticElementTop: rounded(semanticElementTop),
        semanticTargetY: rounded(semanticTargetY),
        compositionalOffsetPx: shot.compositionalOffsetPx,
        startY: scrollResult.startY,
        finalTargetY: rounded(finalTargetY),
        finalY: scrollResult.finalY,
        travelDistance: rounded(Math.abs(finalTargetY - scrollResult.startY)),
        scrollFrameCount: shot.scrollFrameCount,
        scrollDurationMs: rounded(shot.scrollFrameCount * frameDurationMs),
        maximumPositionError: scrollResult.maximumPositionError,
      };
    } else {
      const allPropertySources = await page.evaluate(() => [...new Set(
        [...document.images]
          .map((image) => image.getAttribute("src"))
          .filter((source): source is string => Boolean(source && /\/images\/(fern-house|olive-house)\//.test(source))),
      )]);
      imageReadiness = await decodeImageSources(page, allPropertySources);
      const fernReadiness = imageReadiness.filter((image) => image.source.includes("/fern-house/"));
      const oliveReadiness = imageReadiness.filter((image) => image.source.includes("/olive-house/"));
      if (fernReadiness.length < 5 || oliveReadiness.length < 5
        || imageReadiness.some((image) => !image.decoded || image.naturalWidth === 0 || image.naturalHeight === 0)) {
        throw new Error(`Fern/Olive gallery photographs were not fully prepared: ${JSON.stringify(imageReadiness)}`);
      }
      const fernButton = page.getByRole("button", { name: shot.initialHouse, exact: true }).first();
      await fernButton.click();
      await page.clock.runFor(250);
      const preparedLabelTop = await findExactTextTop(page, "p", shot.preparedLabel);
      const preparedScrollY = preparedLabelTop - shot.preparedViewportOffset;
      await page.evaluate((scrollY) => window.scrollTo({ top: scrollY, left: 0, behavior: "instant" }), preparedScrollY);
      await waitForPageAssets(page);
      openingQa = await inspectGalleryComposition(page, "fern");
      if (openingQa.ariaPressed !== "true"
        || Number(openingQa.visibleFeaturedImageCount) < 3
        || openingQa.lightboxOpen
        || !openingQa.filterControlsFullyVisible) {
        throw new Error(`Fern gallery start state drifted: ${JSON.stringify(openingQa)}`);
      }
      const openingFrame = await page.screenshot({ type: "jpeg", quality: 95, animations: "allow" });
      await page.screenshot({ path: posterPath, type: "webp", quality: 95, animations: "allow" });
      posterState = "Settled Fern House filter state with featured exterior/interior mosaic";
      await writeRepeatedFrames(openingFrame, shot.openingHoldFrames, writeFrame);

      await page.evaluate(() => {
        document.body.style.minHeight = `${document.documentElement.scrollHeight}px`;
      });
      const oliveButton = page.getByRole("button", { name: shot.finalHouse, exact: true }).first();
      await oliveButton.click();
      const pageAdvancePerOutputFrame = shot.nativeTransitionDurationMs / shot.transitionFrameCount;
      let transitionFrame: Buffer = Buffer.alloc(0);
      for (let frame = 0; frame < shot.transitionFrameCount; frame += 1) {
        await page.clock.runFor(pageAdvancePerOutputFrame);
        await page.evaluate((scrollY) => window.scrollTo({ top: scrollY, left: 0, behavior: "instant" }), preparedScrollY);
        transitionFrame = await page.screenshot({ type: "jpeg", quality: 95, animations: "allow" });
        await writeFrame(transitionFrame);
      }
      await page.evaluate((scrollY) => window.scrollTo({ top: scrollY, left: 0, behavior: "instant" }), preparedScrollY);
      finalQa = await inspectGalleryComposition(page, "olive");
      if (finalQa.ariaPressed !== "true"
        || Number(finalQa.visibleFeaturedImageCount) < 3
        || finalQa.lightboxOpen
        || !finalQa.filterControlsFullyVisible
        || Math.abs(Number(finalQa.scrollY) - preparedScrollY) > 1) {
        throw new Error(`Olive gallery final state drifted: ${JSON.stringify(finalQa)}`);
      }
      await writeRepeatedFrames(transitionFrame, shot.closingHoldFrames, writeFrame);
      interaction = {
        eventMethod: "Authentic Playwright click on the visible Olive House source button",
        initialHouse: shot.initialHouse,
        finalHouse: shot.finalHouse,
        preparedLabel: shot.preparedLabel,
        preparedLabelTop: rounded(preparedLabelTop),
        preparedViewportOffset: shot.preparedViewportOffset,
        preparedScrollY: rounded(preparedScrollY),
        nativeTransitionDurationMs: shot.nativeTransitionDurationMs,
        transitionFrameCount: shot.transitionFrameCount,
        outputTransitionDurationMs: rounded(shot.transitionFrameCount * frameDurationMs),
        pageClockAdvancePerOutputFrameMs: rounded(pageAdvancePerOutputFrame),
        opticalFlowInterpolation: false,
      };
    }

    await encodeJpegSequence(ffmpegPath, framePaths, videoPath);
    const [videoDetails, posterDetails, firstFrameSha256, lastFrameSha256, videoMetadata, posterMetadata] = await Promise.all([
      stat(videoPath),
      stat(posterPath),
      sha256(framePaths[0]),
      sha256(framePaths.at(-1)!),
      readMediaMetadata(ffmpegPath, videoPath),
      readWebpDimensions(posterPath),
    ]);
    if (videoDetails.size <= 0 || posterDetails.size <= 0) throw new Error("A final GREENHOUSE video or poster is empty.");
    if (firstFrameSha256 === lastFrameSha256) throw new Error("The first and final frames are identical although motion is required.");
    if (videoMetadata.width !== shot.viewport.width || videoMetadata.height !== shot.viewport.height) {
      throw new Error(`Video dimensions are ${videoMetadata.width}x${videoMetadata.height}; expected ${shot.viewport.width}x${shot.viewport.height}.`);
    }
    if (posterMetadata.width !== shot.viewport.width || posterMetadata.height !== shot.viewport.height) {
      throw new Error(`Poster dimensions are ${posterMetadata.width}x${posterMetadata.height}; expected ${shot.viewport.width}x${shot.viewport.height}.`);
    }
    if (videoMetadata.fps !== targetFps) throw new Error(`Encoded FPS is ${videoMetadata.fps}; expected ${targetFps}.`);
    if (videoMetadata.audioTrackPresent) throw new Error("The final GREENHOUSE video unexpectedly contains audio.");
    if (videoMetadata.durationSeconds === null
      || videoMetadata.durationSeconds < shot.durationRangeSeconds[0]
      || videoMetadata.durationSeconds > shot.durationRangeSeconds[1]) {
      throw new Error(`Encoded duration ${videoMetadata.durationSeconds} is outside ${shot.durationRangeSeconds.join("–")} seconds.`);
    }

    const report = {
      schemaVersion: 1,
      id: shot.id,
      captureType: shot.captureType,
      sourceGate,
      source: {
        requestedUrl: shot.route,
        finalUrl: page.url(),
        responseStatus: response.status(),
        title,
        htmlLanguage: routeInspection.language,
        staticChunkIdentifiers: uniqueStaticChunkIdentifiers,
        imageReadiness,
        capturedAt: new Date().toISOString(),
      },
      viewport: shot.viewport,
      locale: "en-US",
      theme: "light",
      posterState,
      openingQa,
      finalQa,
      deterministic,
      interaction,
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
        osAndPlaywrightCursor: "absent — screenshot capture plus capture-side cursor suppression",
        projectNativeCursor: "absent — no cursor DOM candidate found before suppression",
        playwrightAnnotations: "absent — no annotations or overlays enabled",
        watermark: "absent",
        debugUi: "absent",
        audio: "absent",
      },
      sourceSafety: {
        bookingOrContactSubmission: false,
        outboundLinkActivation: false,
        mapsOpened: false,
        availabilityMutation: false,
        interactionScope: shot.captureType === "hybrid" ? "local gallery filter only" : "read-only deterministic scrolling only",
      },
      validation: {
        videoPath,
        videoBytes: videoDetails.size,
        posterPath,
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
    assertTemporaryDirectory(shotDirectory, temporaryDirectory, temporaryDirectoryName);
    await rm(temporaryDirectory, { recursive: true, force: true });
    if (!succeeded) {
      await Promise.all([rm(videoPath, { force: true }), rm(posterPath, { force: true }), rm(reportPath, { force: true })]);
    }
  }
}

function resolveRequestedShots(argument: string | undefined): GreenhouseShot[] {
  if (argument === "--all") return [...greenhouseShots];
  const shot = argument ? getGreenhouseShot(argument) : undefined;
  if (!shot) {
    throw new Error(`Specify --all or one GREENHOUSE shot ID: ${greenhouseShotIds.join(", ")}`);
  }
  return [shot];
}

async function main() {
  const requestedShots = resolveRequestedShots(process.argv[2]);
  const productionMediaBefore = await snapshotFrozenProductionMedia();
  const browser = await chromium.launch({ headless: true });
  try {
    const sourceGate = await verifySourceGate(browser);
    const ffmpegPath = await findBundledFfmpeg();
    for (const shot of requestedShots) await captureShot(browser, shot, sourceGate, ffmpegPath);
    const productionMediaAfter = await snapshotFrozenProductionMedia();
    const productionMediaUnchanged = JSON.stringify(productionMediaBefore) === JSON.stringify(productionMediaAfter);
    if (!productionMediaUnchanged) throw new Error("Frozen EMBER or Showroom production media changed during GREENHOUSE capture.");
    await mkdir(greenhouseOutputRoot, { recursive: true });
    const summaryPath = path.join(greenhouseOutputRoot, "greenhouse-capture-summary.json");
    await writeFile(summaryPath, `${JSON.stringify({
      schemaVersion: 1,
      requestedShotIds: requestedShots.map((shot) => shot.id),
      sourceGate,
      productionMediaProtection: {
        before: productionMediaBefore,
        after: productionMediaAfter,
        unchanged: productionMediaUnchanged,
      },
      publicGreenhouseDirectoryExists: await access(path.join(projectRoot, "public", "media", "greenhouse"))
        .then(() => true)
        .catch(() => false),
      completedAt: new Date().toISOString(),
    }, null, 2)}\n`, "utf8");
    console.log(`GREENHOUSE capture complete: ${requestedShots.map((shot) => shot.id).join(", ")}`);
  } finally {
    await browser.close();
  }
}

await main();
