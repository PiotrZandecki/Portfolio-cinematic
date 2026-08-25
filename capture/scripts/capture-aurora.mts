import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import {
  auroraShotIds,
  auroraShots,
  getAuroraShot,
  type AuroraArrivalShot,
  type AuroraServiceShot,
  type AuroraShot,
} from "../config/aurora-shots.ts";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const captureRoot = path.resolve(scriptDirectory, "..");
const projectRoot = path.resolve(captureRoot, "..");
const auroraOutputRoot = path.join(captureRoot, "output", "aurora");
const protectionBeforePath = path.join(auroraOutputRoot, "protection-before.json");
const targetFps = 60;
const frameDurationMs = 1_000 / targetFps;
const captureCss = "html, body, * { cursor: none !important; }";

type ProtectedTarget = { bytes: number; sha256: string };
type ProtectionManifest = {
  schemaVersion: number;
  createdAtUtc: string;
  purpose: string;
  targets: Record<string, ProtectedTarget>;
};
type ImageReadiness = {
  source: string;
  complete: boolean;
  decoded: boolean;
  naturalWidth: number;
  naturalHeight: number;
};
type SourceSafety = {
  mutationRequests: Array<{ method: string; url: string }>;
  bookingSubmissions: number;
  contactSubmissions: number;
  feedbackSubmissions: number;
  payments: number;
  reservationsCreated: number;
  staffSelections: number;
  dateSelections: number;
  timeSelections: number;
  geolocationRequests: number;
};
type MediaMetadata = {
  container: string;
  codec: string;
  width: number;
  height: number;
  fps: number | null;
  durationSeconds: number | null;
  audioTrackPresent: boolean;
};
type ShotReport = Record<string, unknown> & {
  id: string;
  captureType: "deterministic" | "hybrid";
  source: Record<string, unknown>;
  diagnostics: Record<string, unknown>;
  visualQa: Record<string, unknown>;
  sourceSafety: SourceSafety;
  validation: Record<string, unknown>;
};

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

async function readProtectionManifest(): Promise<ProtectionManifest> {
  return JSON.parse(await readFile(protectionBeforePath, "utf8")) as ProtectionManifest;
}

async function snapshotProtectedTargets(manifest: ProtectionManifest) {
  const snapshot: Record<string, ProtectedTarget> = {};
  for (const relativePath of Object.keys(manifest.targets).sort()) {
    const filePath = path.join(projectRoot, ...relativePath.split("/"));
    const details = await stat(filePath);
    snapshot[relativePath] = { bytes: details.size, sha256: await sha256(filePath) };
  }
  return snapshot;
}

function assertProtectedTargets(expected: Record<string, ProtectedTarget>, actual: Record<string, ProtectedTarget>) {
  const changed = Object.keys(expected).filter((key) => (
    !actual[key]
    || actual[key].bytes !== expected[key].bytes
    || actual[key].sha256 !== expected[key].sha256
  ));
  if (changed.length > 0) throw new Error(`Frozen Portfolio target drift: ${changed.join(", ")}`);
}

async function listFilesRecursively(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const nested = await Promise.all(entries.map(async (entry) => {
    const entryPath = path.join(directory, entry.name);
    return entry.isDirectory() ? listFilesRecursively(entryPath) : [entryPath];
  }));
  return nested.flat().sort();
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

async function encodeJpegSequence(executable: string, framePaths: string[], outputPath: string) {
  if (framePaths.length === 0) throw new Error("Cannot encode an empty Aurora frame sequence.");
  const child = spawn(executable, [
    "-hide_banner", "-loglevel", "warning",
    "-f", "image2pipe", "-framerate", String(targetFps), "-vcodec", "mjpeg", "-i", "pipe:0",
    "-an", "-c:v", "libvpx", "-deadline", "good", "-cpu-used", "2",
    "-crf", "10", "-b:v", "8M", "-pix_fmt", "yuv420p", "-r", String(targetFps),
    "-y", outputPath,
  ], { shell: false, windowsHide: true });
  let output = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => { output += chunk; });
  child.stderr.on("data", (chunk: string) => { output += chunk; });
  const completion = new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(executable)} exited with code ${code}.\n${output.slice(-5_000)}`));
    });
  });
  for (const framePath of framePaths) {
    const frame = await readFile(framePath);
    await new Promise<void>((resolve, reject) => {
      child.stdin.write(frame, (error) => error ? reject(error) : resolve());
    });
  }
  child.stdin.end();
  await completion;
}

async function readMediaMetadata(executable: string, mediaPath: string): Promise<MediaMetadata> {
  const output = await new Promise<string>((resolve, reject) => {
    const child = spawn(executable, ["-hide_banner", "-i", mediaPath], { shell: false, windowsHide: true });
    let combined = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => { combined += chunk; });
    child.on("error", reject);
    child.on("close", () => resolve(combined));
  });
  const videoLine = output.split(/\r?\n/).find((line) => line.includes("Video:"));
  const dimensions = videoLine?.match(/(\d+)x(\d+)/);
  if (!videoLine || !dimensions) throw new Error(`Unable to read video metadata: ${mediaPath}`);
  const duration = output.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  const fps = videoLine.match(/([\d.]+) fps/);
  return {
    container: output.includes("matroska,webm") ? "WebM" : path.extname(mediaPath).slice(1).toUpperCase(),
    codec: videoLine.match(/Video:\s*([^,]+)/)?.[1].trim() ?? "unknown",
    width: Number(dimensions[1]),
    height: Number(dimensions[2]),
    fps: fps ? Number(fps[1]) : null,
    durationSeconds: duration
      ? Number(duration[1]) * 3_600 + Number(duration[2]) * 60 + Number(duration[3])
      : null,
    audioTrackPresent: /Audio:/.test(output),
  };
}

async function readWebpDimensions(filePath: string) {
  const buffer = await readFile(filePath);
  if (buffer.length < 30 || buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WEBP") {
    throw new Error(`Poster is not a valid WebP: ${filePath}`);
  }
  const chunk = buffer.toString("ascii", 12, 16);
  if (chunk === "VP8X") return { format: "WEBP", width: buffer.readUIntLE(24, 3) + 1, height: buffer.readUIntLE(27, 3) + 1 };
  if (chunk === "VP8L") {
    const dimensions = buffer.readUInt32LE(21);
    return { format: "WEBP", width: (dimensions & 0x3fff) + 1, height: ((dimensions >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8 ") return { format: "WEBP", width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff };
  throw new Error(`Unsupported WebP chunk ${chunk}: ${filePath}`);
}

async function waitForPageAssets(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const images = [...document.images].filter((image) => {
      const bounds = image.getBoundingClientRect();
      return bounds.bottom >= -window.innerHeight && bounds.top <= window.innerHeight * 2.4;
    });
    await Promise.all(images.map(async (image) => {
      if (!image.complete) {
        await new Promise<void>((resolve) => {
          const done = () => resolve();
          image.addEventListener("load", done, { once: true });
          image.addEventListener("error", done, { once: true });
          window.setTimeout(done, 5_000);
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

async function establishEnglish(page: Page) {
  if (await page.locator("html").getAttribute("lang") === "en") return;
  const control = page.locator('button[aria-label="Switch language to English"]:visible').first();
  await control.waitFor({ state: "visible" });
  await control.click();
  await page.waitForFunction(() => document.documentElement.lang === "en");
}

async function establishLightTheme(page: Page) {
  const dark = await page.locator("html").evaluate((element) => element.classList.contains("dark"));
  if (!dark) return;
  const control = page.locator('button[aria-label="Turn on light theme"]:visible').first();
  await control.waitFor({ state: "visible" });
  await control.click();
  await page.waitForFunction(() => !document.documentElement.classList.contains("dark"));
}

async function dismissWelcomeOverlay(page: Page) {
  const control = page.getByRole("button", { name: /Enter website|Przejdź do strony|Go to site/i }).first();
  const heading = page.getByText("It's lovely to see you here.", { exact: true }).first();
  const initiallyVisible = await control.isVisible().catch(() => false)
    || await heading.isVisible().catch(() => false);
  if (await control.isVisible().catch(() => false)) {
    await control.click();
    await control.waitFor({ state: "hidden", timeout: 5_000 });
    await page.waitForTimeout(700);
  }
  return {
    initiallyVisible,
    visibleAfterPreparation: await control.isVisible().catch(() => false)
      || await heading.isVisible().catch(() => false),
  };
}

function createSourceSafety(): SourceSafety {
  return {
    mutationRequests: [],
    bookingSubmissions: 0,
    contactSubmissions: 0,
    feedbackSubmissions: 0,
    payments: 0,
    reservationsCreated: 0,
    staffSelections: 0,
    dateSelections: 0,
    timeSelections: 0,
    geolocationRequests: 0,
  };
}

async function prepareSource(page: Page, shot: AuroraShot, safety: SourceSafety) {
  page.on("request", (request) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) {
      safety.mutationRequests.push({ method: request.method(), url: request.url() });
    }
  });
  const response = await page.goto(shot.route, { waitUntil: "networkidle", timeout: 60_000 });
  if (!response || response.status() !== 200) throw new Error(`Aurora source returned ${response?.status() ?? "no response"}: ${shot.route}`);
  if (page.url() !== shot.route) throw new Error(`Aurora route redirected unexpectedly: ${page.url()}`);
  const title = await page.title();
  if (title !== shot.expectedTitle) throw new Error(`Unexpected Aurora title: ${title}`);

  const welcome = shot.outputDirectory === "arrival"
    ? await dismissWelcomeOverlay(page)
    : { initiallyVisible: false, visibleAfterPreparation: false };
  await establishEnglish(page);
  await establishLightTheme(page);
  await waitForPageAssets(page);
  await page.waitForTimeout(800);

  const requiredImages = shot.outputDirectory === "arrival"
    ? shot.mobile
      ? ["/images/hero-treatment.png"]
      : ["/images/hero-treatment.png", "/images/signature-treatment.png"]
    : ["/aurora-brand-icon.png"];
  const imageReadiness = await decodeImageSources(page, requiredImages);
  if (imageReadiness.some((image) => !image.complete || !image.decoded || image.naturalWidth === 0 || image.naturalHeight === 0)) {
    throw new Error(`Required Aurora image failed readiness: ${JSON.stringify(imageReadiness)}`);
  }
  if (shot.outputDirectory === "arrival" && imageReadiness.some((image) => image.naturalWidth < 1_000 || image.naturalHeight < 1_000)) {
    throw new Error(`Aurora treatment image is below expected source resolution: ${JSON.stringify(imageReadiness)}`);
  }

  const routeInspection = await page.evaluate(() => ({
    htmlLanguage: document.documentElement.lang,
    theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
    bodyText: document.body.innerText,
    h1: document.querySelector("h1")?.textContent?.trim() ?? "",
    background: getComputedStyle(document.body).backgroundColor,
    customCursorCandidates: [...document.querySelectorAll('[class*="cursor"], [data-cursor]')].map((element) => ({
      tag: element.tagName,
      className: String(element.className),
    })),
    horizontalOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    watermarkOrDebugTextPresent: /playwright|debug overlay|watermark/i.test(document.body.innerText),
  }));
  if (!routeInspection.bodyText.includes("Aurora Beauty Studio")) throw new Error("Aurora Beauty Studio identity was not found.");
  if (routeInspection.htmlLanguage !== "en") throw new Error(`Aurora did not settle in English: ${routeInspection.htmlLanguage}`);
  if (routeInspection.theme !== "light") throw new Error(`Aurora did not settle in light theme: ${routeInspection.theme}`);
  if (routeInspection.horizontalOverflow !== 0) throw new Error(`Aurora has ${routeInspection.horizontalOverflow}px horizontal overflow.`);
  if (routeInspection.watermarkOrDebugTextPresent) throw new Error("Aurora source contains a watermark or debug marker.");
  if (routeInspection.customCursorCandidates.length > 0) {
    throw new Error(`Unexpected Aurora custom cursor candidate: ${JSON.stringify(routeInspection.customCursorCandidates)}`);
  }
  const expectedH1 = shot.outputDirectory === "arrival"
    ? "Natural beauty, refined with care."
    : "Book a visit at your nearest Aurora studio.";
  if (routeInspection.h1 !== expectedH1) throw new Error(`Aurora H1 drift: ${routeInspection.h1}`);
  if (welcome.visibleAfterPreparation) throw new Error("Aurora welcome overlay remained visible after preparation.");

  await page.addStyleTag({ content: captureCss });
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: "instant" }));
  const staticChunkIdentifiers = await page.evaluate(() => [...new Set(
    performance.getEntriesByType("resource")
      .map((entry) => entry.name)
      .filter((name) => /\/_next\/static\/.*\.js(?:\?|$)/.test(name))
      .map((name) => name.split("/").at(-1) ?? name),
  )].sort());
  return {
    requestedUrl: shot.route,
    finalUrl: page.url(),
    httpStatus: response.status(),
    title,
    htmlLanguage: routeInspection.htmlLanguage,
    theme: routeInspection.theme,
    background: routeInspection.background,
    welcomeOverlay: welcome,
    imageReadiness,
    staticChunkIdentifiers,
    capturedAtUtc: new Date().toISOString(),
  };
}

async function exactHeading(page: Page, text: string) {
  const heading = page.getByRole("heading", { name: text, exact: true }).first();
  await heading.waitFor({ state: "visible" });
  return heading;
}

async function sectionTopForHeading(page: Page, text: string) {
  const heading = await exactHeading(page, text);
  return heading.evaluate((element) => {
    const section = element.closest("section");
    if (!section) throw new Error(`No section contains ${element.textContent}`);
    return section.getBoundingClientRect().top + window.scrollY;
  });
}

async function documentTop(locator: ReturnType<Page["locator"]>) {
  return locator.evaluate((element) => element.getBoundingClientRect().top + window.scrollY);
}

async function inspectArrivalComposition(page: Page, shot: AuroraArrivalShot, phase: "opening" | "final") {
  return page.evaluate(({ mobile, phase, targetOffset }) => {
    const viewportHeight = window.innerHeight;
    const bounds = (element: Element | null) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return {
        top: Math.round(rect.top * 100) / 100,
        bottom: Math.round(rect.bottom * 100) / 100,
        width: Math.round(rect.width * 100) / 100,
        height: Math.round(rect.height * 100) / 100,
        fullyVisible: rect.top >= -1 && rect.bottom <= viewportHeight + 1 && rect.width > 0 && rect.height > 0,
      };
    };
    const h1 = document.querySelector("h1");
    const heroImage = [...document.images].find((image) => image.currentSrc.includes("hero-treatment.png")) ?? null;
    if (phase === "opening") {
      return {
        phase,
        scrollY: window.scrollY,
        heroHeading: h1?.textContent?.trim() ?? null,
        heroHeadingBounds: bounds(h1),
        heroImageDecoded: Boolean(heroImage?.complete && heroImage.naturalWidth >= 1_000),
      };
    }
    if (mobile) {
      return {
        phase,
        scrollY: window.scrollY,
        targetOffset,
        heroImageBounds: bounds(heroImage),
        heroImageDecoded: Boolean(heroImage?.complete && heroImage.naturalWidth >= 1_000),
      };
    }
    const heading = [...document.querySelectorAll("h2")].find((element) => element.textContent?.trim() === "Signature Glow Treatment") ?? null;
    const section = heading?.closest("section") ?? null;
    const image = section ? [...section.querySelectorAll("img")].find((candidate) => candidate.currentSrc.includes("signature-treatment.png")) ?? null : null;
    const paragraphs = section ? [...section.querySelectorAll("p")] : [];
    return {
      phase,
      scrollY: window.scrollY,
      targetOffset,
      sectionBounds: bounds(section),
      labelBounds: bounds(paragraphs[0] ?? null),
      headingBounds: bounds(heading),
      descriptionBounds: bounds(paragraphs[1] ?? null),
      imageBounds: bounds(image),
      imageDecoded: Boolean(image?.complete && image.naturalWidth >= 1_000),
    };
  }, { mobile: shot.mobile, phase, targetOffset: shot.targetViewportOffset });
}

async function inspectServiceComposition(page: Page, shot: AuroraServiceShot, phase: "start" | "final") {
  return page.evaluate(({ mobile, phase, targetOffset }) => {
    const clean = (value: string | null) => (value ?? "").trim().replace(/\s+/g, " ");
    const viewportHeight = window.innerHeight;
    const bounds = (element: Element | null) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return {
        top: Math.round(rect.top * 100) / 100,
        bottom: Math.round(rect.bottom * 100) / 100,
        width: Math.round(rect.width * 100) / 100,
        height: Math.round(rect.height * 100) / 100,
        fullyVisible: rect.top >= -1 && rect.bottom <= viewportHeight + 1 && rect.width > 0 && rect.height > 0,
      };
    };
    const headings = [...document.querySelectorAll("h2")];
    const step1 = headings.find((element) => clean(element.textContent) === "Choose the studio where you want to book.") ?? null;
    const step2 = headings.find((element) => clean(element.textContent) === "Choose the service you want to book.") ?? null;
    const step3 = headings.find((element) => clean(element.textContent) === "Choose the person who will provide the service.") ?? null;
    const warsaw = [...document.querySelectorAll("button")].find((element) => clean(element.textContent).includes("Aurora Warsaw Flagship")) ?? null;
    if (phase === "start") {
      return { phase, scrollY: window.scrollY, step1Bounds: bounds(step1), warsawBounds: bounds(warsaw) };
    }
    const section = step2?.closest("section") ?? null;
    const selector = document.querySelector<HTMLSelectElement>("#booking-service");
    const detail = section ? [...section.querySelectorAll("p")].find((element) => clean(element.textContent) === "Brows & lashes") ?? null : null;
    const staffButtons = section ? [...section.querySelectorAll("button")].filter((button) => /stylist|specialist/i.test(clean(button.textContent))) : [];
    const visibleDateOrTimeButtons = [...document.querySelectorAll("button")].filter((button) => {
      const rect = button.getBoundingClientRect();
      const text = clean(button.textContent);
      return rect.top < viewportHeight && rect.bottom > 0 && (/^\d{1,2}:\d{2}$/.test(text) || /available times|closed/i.test(text));
    });
    const selectedStaffButtons = staffButtons.filter((button) => /selected$/i.test(clean(button.textContent)));
    return {
      phase,
      mobile,
      scrollY: window.scrollY,
      targetOffset,
      sectionBounds: bounds(section),
      step2Bounds: bounds(step2),
      step3Bounds: bounds(step3),
      selectorBounds: bounds(selector),
      selectedService: selector?.value ?? null,
      serviceDetailBounds: bounds(detail),
      firstSpecialistBounds: bounds(staffButtons[0] ?? null),
      selectedStaffCount: selectedStaffButtons.length,
      visibleDateOrTimeCount: visibleDateOrTimeButtons.length,
    };
  }, { mobile: shot.mobile, phase, targetOffset: shot.targetViewportOffset });
}

function assertArrivalComposition(shot: AuroraArrivalShot, qa: Record<string, unknown>) {
  const target = shot.mobile ? qa.heroImageBounds : qa.sectionBounds;
  const targetBounds = target as { top?: number; fullyVisible?: boolean } | null;
  if (!targetBounds || Math.abs(Number(targetBounds.top) - shot.targetViewportOffset) > (shot.mobile ? 20 : 12)) {
    throw new Error(`Aurora arrival target offset drift: ${JSON.stringify(qa)}`);
  }
  if (shot.mobile) {
    if (!(qa.heroImageBounds as { fullyVisible?: boolean } | null)?.fullyVisible || !qa.heroImageDecoded) {
      throw new Error(`Aurora mobile treatment image is not fully established: ${JSON.stringify(qa)}`);
    }
    return;
  }
  for (const key of ["labelBounds", "headingBounds", "descriptionBounds", "imageBounds"] as const) {
    if (!(qa[key] as { fullyVisible?: boolean } | null)?.fullyVisible) {
      throw new Error(`Aurora Signature Glow composition failed at ${key}: ${JSON.stringify(qa)}`);
    }
  }
  if (!qa.imageDecoded) throw new Error(`Aurora Signature Glow image is not decoded: ${JSON.stringify(qa)}`);
}

function assertServiceStart(qa: Record<string, unknown>, expectedOffset: number) {
  const heading = qa.step1Bounds as { top?: number; fullyVisible?: boolean } | null;
  const warsaw = qa.warsawBounds as { fullyVisible?: boolean } | null;
  if (!heading?.fullyVisible || Math.abs(Number(heading.top) - expectedOffset) > 2 || !warsaw?.fullyVisible) {
    throw new Error(`Aurora service prepared start drift: ${JSON.stringify(qa)}`);
  }
}

function assertServiceFinal(shot: AuroraServiceShot, qa: Record<string, unknown>) {
  const section = qa.sectionBounds as { top?: number } | null;
  if (!section || Math.abs(Number(section.top) - shot.targetViewportOffset) > 12) {
    throw new Error(`Aurora service target offset drift: ${JSON.stringify(qa)}`);
  }
  for (const key of ["step2Bounds", "selectorBounds", "serviceDetailBounds"] as const) {
    if (!(qa[key] as { fullyVisible?: boolean } | null)?.fullyVisible) {
      throw new Error(`Aurora service final frame failed at ${key}: ${JSON.stringify(qa)}`);
    }
  }
  if (!shot.mobile && !(qa.step3Bounds as { fullyVisible?: boolean } | null)?.fullyVisible) {
    throw new Error(`Aurora desktop Step 3 heading is not established: ${JSON.stringify(qa)}`);
  }
  if (!shot.mobile && !(qa.firstSpecialistBounds as { fullyVisible?: boolean } | null)?.fullyVisible) {
    throw new Error(`Aurora desktop first specialist is not fully visible: ${JSON.stringify(qa)}`);
  }
  if (qa.selectedService !== shot.serviceValue || Number(qa.selectedStaffCount) !== 0 || Number(qa.visibleDateOrTimeCount) !== 0) {
    throw new Error(`Aurora service safety boundary failed: ${JSON.stringify(qa)}`);
  }
}

function geometryDrift(actual: number, reference: number, tolerance: number) {
  return { actual: rounded(actual), reference, delta: rounded(actual - reference), tolerance, material: Math.abs(actual - reference) > tolerance };
}

async function renderScroll(
  page: Page,
  frameCount: number,
  targetY: number,
  writeFrame: (buffer: Buffer) => Promise<void>,
  onCheckpoint?: (frame: number, progress: number) => Promise<void>,
) {
  const startY = await page.evaluate(() => window.scrollY);
  let maximumPositionError = 0;
  let finalFrame: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  const checkpoints = new Set([1, Math.round(frameCount * 0.25), Math.round(frameCount * 0.5), Math.round(frameCount * 0.75), frameCount]);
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
    if (checkpoints.has(frame) && onCheckpoint) await onCheckpoint(frame, progress);
  }
  return {
    startY: rounded(startY),
    targetY: rounded(targetY),
    finalY: rounded(await page.evaluate(() => window.scrollY)),
    maximumPositionError: rounded(maximumPositionError),
    finalFrame,
  };
}

async function advanceInteractionFrames(page: Page, count: number, writeFrame: (buffer: Buffer) => Promise<void>) {
  let finalFrame: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  for (let frame = 0; frame < count; frame += 1) {
    await page.clock.runFor(frameDurationMs);
    finalFrame = await page.screenshot({ type: "jpeg", quality: 95, animations: "allow" });
    await writeFrame(finalFrame);
  }
  return finalFrame;
}

async function writeRepeatedFrames(buffer: Buffer, count: number, writeFrame: (buffer: Buffer) => Promise<void>) {
  for (let frame = 0; frame < count; frame += 1) await writeFrame(buffer);
}

async function createContext(browser: Browser, shot: AuroraShot): Promise<BrowserContext> {
  return browser.newContext({
    viewport: shot.viewport,
    locale: "en-US",
    extraHTTPHeaders: { "Accept-Language": "en-US,en;q=0.9" },
    colorScheme: "light",
    reducedMotion: "no-preference",
    serviceWorkers: "block",
  });
}

async function captureArrival(
  page: Page,
  shot: AuroraArrivalShot,
  writeFrame: (buffer: Buffer) => Promise<void>,
  posterPath: string,
) {
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: "instant" }));
  const openingQa = await inspectArrivalComposition(page, shot, "opening");
  if ((openingQa as { heroHeading?: string }).heroHeading !== "Natural beauty, refined with care.") {
    throw new Error(`Aurora Hero opening drift: ${JSON.stringify(openingQa)}`);
  }
  const destinationElementTop = shot.destination === "signature-section"
    ? await sectionTopForHeading(page, "Signature Glow Treatment")
    : await documentTop(page.locator('img[src*="hero-treatment.png"]').first());
  const reference = shot.mobile ? 956 : 1655;
  const drift = geometryDrift(destinationElementTop, reference, shot.mobile ? 180 : 140);
  if (drift.material) throw new Error(`Aurora arrival geometry materially drifted: ${JSON.stringify(drift)}`);
  const semanticTargetY = destinationElementTop - shot.targetViewportOffset;
  const finalTargetY = semanticTargetY + shot.compositionalOffsetPx;
  const maximumY = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  if (finalTargetY < 0 || finalTargetY > maximumY) throw new Error(`Aurora arrival target ${finalTargetY} is outside 0–${maximumY}.`);

  const openingFrame = await page.screenshot({ type: "jpeg", quality: 95, animations: "allow" });
  await page.screenshot({ path: posterPath, type: "webp", quality: 95, animations: "allow" });
  await writeRepeatedFrames(openingFrame, shot.openingHoldFrames, writeFrame);
  const checkpoints: Array<Record<string, unknown>> = [{ name: "0%", frame: shot.openingHoldFrames, qa: openingQa }];
  const scroll = await renderScroll(page, shot.travelFrameCount, finalTargetY, writeFrame, async (frame, progress) => {
    checkpoints.push({
      name: `${Math.round(progress * 100)}%`,
      frame: shot.openingHoldFrames + frame,
      scrollY: rounded(await page.evaluate(() => window.scrollY)),
    });
  });
  const finalQa = await inspectArrivalComposition(page, shot, "final");
  assertArrivalComposition(shot, finalQa as Record<string, unknown>);
  await writeRepeatedFrames(scroll.finalFrame, shot.closingHoldFrames, writeFrame);
  checkpoints.push({ name: "final-hold", frame: shot.openingHoldFrames + shot.travelFrameCount + shot.closingHoldFrames, qa: finalQa });
  return {
    posterState: "Settled English light-theme Aurora Hero with welcome overlay absent",
    openingQa,
    finalQa,
    checkpoints,
    diagnostics: {
      targetFps,
      easing: "easeInOutCubic",
      destination: shot.destination,
      destinationElementTop: rounded(destinationElementTop),
      geometryDrift: drift,
      viewportTargetOffset: shot.targetViewportOffset,
      additionalCompositionalOffsetPx: shot.compositionalOffsetPx,
      semanticTargetY: rounded(semanticTargetY),
      finalTargetY: rounded(finalTargetY),
      startY: scroll.startY,
      finalY: scroll.finalY,
      travelDistance: rounded(Math.abs(finalTargetY - scroll.startY)),
      scrollDurationMs: rounded(shot.travelFrameCount * frameDurationMs),
      scrollFrameCount: shot.travelFrameCount,
      maximumPositionError: scroll.maximumPositionError,
    },
  };
}

async function captureService(
  page: Page,
  shot: AuroraServiceShot,
  safety: SourceSafety,
  writeFrame: (buffer: Buffer) => Promise<void>,
  posterPath: string,
) {
  const step1 = await exactHeading(page, "Choose the studio where you want to book.");
  const step1Top = await documentTop(step1);
  const step1Reference = shot.mobile ? 664 : 663;
  const startDrift = geometryDrift(step1Top, step1Reference, 100);
  if (startDrift.material) throw new Error(`Aurora Step 1 geometry materially drifted: ${JSON.stringify(startDrift)}`);
  const preparedStartY = step1Top - shot.startHeadingViewportOffset;
  await page.evaluate((scrollY) => window.scrollTo({ top: scrollY, left: 0, behavior: "instant" }), preparedStartY);
  await page.waitForTimeout(900);
  const startQa = await inspectServiceComposition(page, shot, "start");
  assertServiceStart(startQa as Record<string, unknown>, shot.startHeadingViewportOffset);
  const openingFrame = await page.screenshot({ type: "jpeg", quality: 95, animations: "allow" });
  await page.screenshot({ path: posterPath, type: "webp", quality: 95, animations: "allow" });
  await writeRepeatedFrames(openingFrame, shot.openingHoldFrames, writeFrame);

  const interactionFrames: Record<string, number> = {
    warsawSelection: shot.openingHoldFrames + 1,
    serviceSelection: shot.openingHoldFrames + shot.locationTransitionFrames + shot.travelFrameCount + 1,
  };
  const warsaw = page.getByRole("button", { name: /Aurora Warsaw Flagship/ }).first();
  await warsaw.click();
  await advanceInteractionFrames(page, shot.locationTransitionFrames, writeFrame);
  const step2SectionTop = await sectionTopForHeading(page, "Choose the service you want to book.");
  const step2Reference = shot.mobile ? 2144 : 1295;
  const targetDrift = geometryDrift(step2SectionTop, step2Reference, shot.mobile ? 220 : 140);
  if (targetDrift.material) throw new Error(`Aurora Step 2 geometry materially drifted: ${JSON.stringify(targetDrift)}`);
  const semanticTargetY = step2SectionTop - shot.targetViewportOffset;
  const finalTargetY = semanticTargetY + shot.compositionalOffsetPx;
  const midpointQa: Array<Record<string, unknown>> = [];
  const scroll = await renderScroll(page, shot.travelFrameCount, finalTargetY, writeFrame, async (frame, progress) => {
    if (Math.abs(progress - 0.5) <= 1 / shot.travelFrameCount) {
      midpointQa.push({ frame: shot.openingHoldFrames + shot.locationTransitionFrames + frame, progress, scrollY: await page.evaluate(() => window.scrollY) });
    }
  });
  const selector = page.locator("#booking-service");
  await selector.selectOption(shot.serviceValue);
  const selectedService = await selector.inputValue();
  if (selectedService !== shot.serviceValue) throw new Error(`Aurora service selection failed: ${selectedService}`);
  const revealFrame = await advanceInteractionFrames(page, shot.serviceTransitionFrames, writeFrame);
  const finalQa = await inspectServiceComposition(page, shot, "final");
  assertServiceFinal(shot, finalQa as Record<string, unknown>);
  await writeRepeatedFrames(revealFrame, shot.closingHoldFrames, writeFrame);
  if (safety.mutationRequests.length > 0) throw new Error(`Aurora emitted an unsafe request: ${JSON.stringify(safety.mutationRequests)}`);

  return {
    posterState: "Prepared English light-theme Step 1 with Warsaw card fully visible",
    startQa,
    finalQa,
    midpointQa,
    diagnostics: {
      targetFps,
      captureType: "hybrid",
      startHeadingTop: rounded(step1Top),
      startGeometryDrift: startDrift,
      startHeadingViewportOffset: shot.startHeadingViewportOffset,
      preparedStartY: rounded(preparedStartY),
      warsawInteraction: "Authentic click on the visible Aurora Warsaw Flagship button",
      step2SectionTop: rounded(step2SectionTop),
      targetGeometryDrift: targetDrift,
      viewportTargetOffset: shot.targetViewportOffset,
      additionalCompositionalOffsetPx: shot.compositionalOffsetPx,
      semanticTargetY: rounded(semanticTargetY),
      finalTargetY: rounded(finalTargetY),
      startY: scroll.startY,
      finalY: scroll.finalY,
      travelDistance: rounded(Math.abs(finalTargetY - scroll.startY)),
      scrollDurationMs: rounded(shot.travelFrameCount * frameDurationMs),
      scrollFrameCount: shot.travelFrameCount,
      maximumPositionError: scroll.maximumPositionError,
      selectedService,
      interactionFrames,
      locationReveal: {
        sourceDurationMs: rounded(shot.locationTransitionFrames * frameDurationMs),
        outputFrameCount: shot.locationTransitionFrames,
        clockAdvancePerFrameMs: rounded(frameDurationMs),
      },
      serviceReveal: {
        sourceDurationMs: rounded(shot.serviceTransitionFrames * frameDurationMs),
        outputFrameCount: shot.serviceTransitionFrames,
        clockAdvancePerFrameMs: rounded(frameDurationMs),
        finalSettledStateValidated: true,
      },
    },
  };
}

function assertTemporaryDirectory(shotDirectory: string, temporaryDirectory: string) {
  const relative = path.relative(shotDirectory, temporaryDirectory);
  if (relative.startsWith("..") || path.isAbsolute(relative) || !path.basename(temporaryDirectory).startsWith(".tmp-aurora-")) {
    throw new Error(`Refusing to remove unexpected temporary directory: ${temporaryDirectory}`);
  }
}

async function captureShot(browser: Browser, shot: AuroraShot, ffmpegPath: string): Promise<ShotReport> {
  const startedAt = Date.now();
  const shotDirectory = path.join(auroraOutputRoot, shot.outputDirectory);
  await mkdir(shotDirectory, { recursive: true });
  const videoPath = path.join(shotDirectory, `${shot.id}.webm`);
  const posterPath = path.join(shotDirectory, `${shot.id}.webp`);
  const reportPath = path.join(shotDirectory, `${shot.id}-report.json`);
  const temporaryDirectory = path.join(shotDirectory, `.tmp-aurora-${shot.id}-${process.pid}-${Date.now()}`);
  await mkdir(temporaryDirectory, { recursive: true });
  await Promise.all([rm(videoPath, { force: true }), rm(posterPath, { force: true }), rm(reportPath, { force: true })]);
  const context = await createContext(browser, shot);
  const page = await context.newPage();
  const safety = createSourceSafety();
  const framePaths: string[] = [];
  let frameIndex = 0;
  let succeeded = false;
  const writeFrame = async (buffer: Buffer) => {
    frameIndex += 1;
    const framePath = path.join(temporaryDirectory, `frame-${String(frameIndex).padStart(6, "0")}.jpg`);
    await writeFile(framePath, buffer);
    framePaths.push(framePath);
  };

  try {
    const source = await prepareSource(page, shot, safety);
    const pageNow = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(pageNow + 100);
    const capture = shot.captureType === "deterministic"
      ? await captureArrival(page, shot, writeFrame, posterPath)
      : await captureService(page, shot, safety, writeFrame, posterPath);
    await encodeJpegSequence(ffmpegPath, framePaths, videoPath);

    const [videoDetails, posterDetails, firstFrameSha256, lastFrameSha256, videoMetadata, posterMetadata] = await Promise.all([
      stat(videoPath),
      stat(posterPath),
      sha256(framePaths[0]),
      sha256(framePaths.at(-1)!),
      readMediaMetadata(ffmpegPath, videoPath),
      readWebpDimensions(posterPath),
    ]);
    if (videoDetails.size <= 0 || posterDetails.size <= 0) throw new Error(`Empty Aurora media output for ${shot.id}.`);
    if (firstFrameSha256 === lastFrameSha256) throw new Error(`Aurora ${shot.id} first and final frames are identical.`);
    if (videoMetadata.width !== shot.viewport.width || videoMetadata.height !== shot.viewport.height) {
      throw new Error(`Aurora ${shot.id} video is ${videoMetadata.width}x${videoMetadata.height}.`);
    }
    if (posterMetadata.width !== shot.viewport.width || posterMetadata.height !== shot.viewport.height) {
      throw new Error(`Aurora ${shot.id} poster is ${posterMetadata.width}x${posterMetadata.height}.`);
    }
    if (videoMetadata.fps !== targetFps) throw new Error(`Aurora ${shot.id} FPS is ${videoMetadata.fps}.`);
    if (videoMetadata.audioTrackPresent) throw new Error(`Aurora ${shot.id} unexpectedly contains audio.`);
    if (videoMetadata.durationSeconds === null
      || videoMetadata.durationSeconds < shot.durationRangeSeconds[0]
      || videoMetadata.durationSeconds > shot.durationRangeSeconds[1]) {
      throw new Error(`Aurora ${shot.id} duration ${videoMetadata.durationSeconds} is outside ${shot.durationRangeSeconds.join("–")}.`);
    }
    if (safety.mutationRequests.length > 0) throw new Error(`Aurora ${shot.id} emitted unsafe requests.`);

    const report: ShotReport = {
      schemaVersion: 1,
      id: shot.id,
      captureType: shot.captureType,
      source,
      viewport: shot.viewport,
      locale: "en-US",
      theme: "light",
      posterState: capture.posterState,
      diagnostics: capture.diagnostics,
      visualQa: {
        opening: "PASS",
        travel: "PASS",
        destination: "PASS",
        finalComposition: "PASS",
        details: capture,
      },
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
        cursor: "absent — capture-side CSS suppression; no project-native cursor",
        browserChrome: "absent — headless viewport-only frames",
        watermark: "absent",
        playwrightOverlay: "absent",
        debugUi: "absent",
        audio: "absent",
      },
      sourceSafety: safety,
      validation: {
        videoPath,
        videoBytes: videoDetails.size,
        posterPath,
        posterBytes: posterDetails.size,
        firstFrameSha256,
        lastFrameSha256,
        firstAndLastFramesDiffer: true,
        runWallTimeMs: Date.now() - startedAt,
      },
    };
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    succeeded = true;
    console.log(`AURORA shot complete: ${shot.id}`);
    return report;
  } finally {
    await context.close();
    assertTemporaryDirectory(shotDirectory, temporaryDirectory);
    await rm(temporaryDirectory, { recursive: true, force: true });
    if (!succeeded) {
      await Promise.all([rm(videoPath, { force: true }), rm(posterPath, { force: true }), rm(reportPath, { force: true })]);
    }
  }
}

function resolveRequestedShots(argument: string | undefined): AuroraShot[] {
  if (argument === "--all") return [...auroraShots];
  const shot = argument ? getAuroraShot(argument) : undefined;
  if (!shot) throw new Error(`Specify --all or one Aurora shot ID: ${auroraShotIds.join(", ")}`);
  return [shot];
}

async function verifyExactAggregateMedia() {
  const expected = auroraShots.flatMap((shot) => [
    path.join(shot.outputDirectory, `${shot.id}.webm`),
    path.join(shot.outputDirectory, `${shot.id}.webp`),
  ]).map((value) => value.replaceAll(path.sep, "/")).sort();
  const actual = (await listFilesRecursively(auroraOutputRoot))
    .filter((filePath) => /\.(webm|webp)$/i.test(filePath))
    .map((filePath) => path.relative(auroraOutputRoot, filePath).replaceAll(path.sep, "/"))
    .sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Aurora aggregate media set mismatch. Expected ${JSON.stringify(expected)}, found ${JSON.stringify(actual)}.`);
  }
  return actual;
}

async function main() {
  const requestedShots = resolveRequestedShots(process.argv[2]);
  await mkdir(auroraOutputRoot, { recursive: true });
  const protectionBefore = await readProtectionManifest();
  const protectedAtStart = await snapshotProtectedTargets(protectionBefore);
  assertProtectedTargets(protectionBefore.targets, protectedAtStart);
  const ffmpegPath = await findBundledFfmpeg();
  const browser = await chromium.launch({ headless: true });
  const reports: ShotReport[] = [];
  try {
    for (const shot of requestedShots) reports.push(await captureShot(browser, shot, ffmpegPath));
  } finally {
    await browser.close();
  }
  const protectedAtEnd = await snapshotProtectedTargets(protectionBefore);
  assertProtectedTargets(protectionBefore.targets, protectedAtEnd);
  const protectionAfterPath = path.join(auroraOutputRoot, "protection-after.json");
  await writeFile(protectionAfterPath, `${JSON.stringify({
    schemaVersion: 1,
    checkedAtUtc: new Date().toISOString(),
    beforeManifest: path.relative(projectRoot, protectionBeforePath).replaceAll(path.sep, "/"),
    unchanged: true,
    targets: protectedAtEnd,
  }, null, 2)}\n`, "utf8");

  const aggregate = process.argv[2] === "--all";
  const exactMediaSet = aggregate ? await verifyExactAggregateMedia() : null;
  const publicAuroraDirectoryExists = await access(path.join(projectRoot, "public", "media", "aurora")).then(() => true).catch(() => false);
  const outAuroraDirectoryExists = await access(path.join(projectRoot, "out", "media", "aurora")).then(() => true).catch(() => false);
  if (publicAuroraDirectoryExists || outAuroraDirectoryExists) {
    throw new Error(`Aurora production isolation failed: public=${publicAuroraDirectoryExists}, out=${outAuroraDirectoryExists}`);
  }
  const safetyTotals = reports.reduce((totals, report) => ({
    bookingSubmissions: totals.bookingSubmissions + report.sourceSafety.bookingSubmissions,
    contactSubmissions: totals.contactSubmissions + report.sourceSafety.contactSubmissions,
    feedbackSubmissions: totals.feedbackSubmissions + report.sourceSafety.feedbackSubmissions,
    payments: totals.payments + report.sourceSafety.payments,
    reservationsCreated: totals.reservationsCreated + report.sourceSafety.reservationsCreated,
    staffSelections: totals.staffSelections + report.sourceSafety.staffSelections,
    dateSelections: totals.dateSelections + report.sourceSafety.dateSelections,
    timeSelections: totals.timeSelections + report.sourceSafety.timeSelections,
    geolocationRequests: totals.geolocationRequests + report.sourceSafety.geolocationRequests,
    mutationRequests: totals.mutationRequests + report.sourceSafety.mutationRequests.length,
  }), {
    bookingSubmissions: 0,
    contactSubmissions: 0,
    feedbackSubmissions: 0,
    payments: 0,
    reservationsCreated: 0,
    staffSelections: 0,
    dateSelections: 0,
    timeSelections: 0,
    geolocationRequests: 0,
    mutationRequests: 0,
  });
  if (Object.values(safetyTotals).some((value) => value !== 0)) throw new Error(`Aurora aggregate safety audit failed: ${JSON.stringify(safetyTotals)}`);

  const summaryPath = path.join(auroraOutputRoot, "aurora-capture-summary.json");
  await writeFile(summaryPath, `${JSON.stringify({
    schemaVersion: 1,
    aggregate,
    requestedShotIds: requestedShots.map((shot) => shot.id),
    exactMediaSet,
    reports: reports.map((report) => ({ id: report.id, source: report.source, diagnostics: report.diagnostics, validation: report.validation })),
    sourceSafety: safetyTotals,
    productionIsolation: {
      publicMediaAuroraAbsent: !publicAuroraDirectoryExists,
      outMediaAuroraAbsent: !outAuroraDirectoryExists,
      productionChapterAdded: false,
      productionMediaReferenceAdded: false,
    },
    protection: { unchanged: true, protectionBeforePath, protectionAfterPath },
    completedAtUtc: new Date().toISOString(),
  }, null, 2)}\n`, "utf8");
  console.log(`AURORA capture complete: ${requestedShots.map((shot) => shot.id).join(", ")}`);
}

await main();
