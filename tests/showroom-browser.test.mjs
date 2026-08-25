import assert from "node:assert/strict";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { chromium } from "playwright";

const outputRoot = resolve(fileURLToPath(new URL("../out/", import.meta.url)));
const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".webm": "video/webm",
  ".webp": "image/webp",
};

async function findOutputPath(pathname) {
  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\//, "");
  const nestedRoutePayload = relative
    .replace(/(__next\.[^/]+?)\.([^./]+)\.(__PAGE__\.txt)$/, "$1/$2/$3")
    .replace(/(__next\.[^/]+?)\.(__PAGE__\.txt)$/, "$1/$2");
  const candidates = [relative, nestedRoutePayload, `${relative}.html`, `${relative}/index.html`];
  for (const candidate of candidates) {
    const path = resolve(outputRoot, candidate);
    if (path !== outputRoot && !path.startsWith(outputRoot + sep)) continue;
    try {
      if ((await stat(path)).isFile()) return path;
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
  return null;
}

async function startStaticServer() {
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url ?? "/", "http://127.0.0.1").pathname);
      if (pathname === "/favicon.ico") {
        response.writeHead(204).end();
        return;
      }
      const path = await findOutputPath(pathname);
      if (!path) {
        response.writeHead(404).end("Not found");
        return;
      }
      const details = await stat(path);
      const range = request.headers.range?.match(/bytes=(\d*)-(\d*)/);
      const headers = {
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-store",
        "Content-Type": contentTypes[extname(path)] ?? "application/octet-stream",
      };
      if (range) {
        const start = range[1] ? Number(range[1]) : 0;
        const end = range[2] ? Math.min(Number(range[2]), details.size - 1) : details.size - 1;
        response.writeHead(206, {
          ...headers,
          "Content-Length": end - start + 1,
          "Content-Range": `bytes ${start}-${end}/${details.size}`,
        });
        createReadStream(path, { start, end }).pipe(response);
      } else {
        response.writeHead(200, { ...headers, "Content-Length": details.size });
        createReadStream(path).pipe(response);
      }
    } catch (error) {
      response.writeHead(500).end(error instanceof Error ? error.message : String(error));
    }
  });
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Static test server did not expose a TCP port.");
  return { server, origin: `http://127.0.0.1:${address.port}` };
}

async function scrollToStage(page, id) {
  await page.evaluate((stageId) => {
    const stage = document.querySelector(`[data-showroom-stage="${stageId}"]`);
    if (!(stage instanceof HTMLElement)) throw new Error(`Missing Showroom stage: ${stageId}`);
    const bounds = stage.getBoundingClientRect();
    window.scrollTo({ top: window.scrollY + bounds.top + bounds.height / 2 - window.innerHeight / 2, behavior: "instant" });
  }, id);
  await page.waitForFunction((stageId) => document.querySelector(".showroom")?.getAttribute("data-active-stage") === stageId, id);
}

async function waitForStageSource(page, id, sourceName) {
  await page.waitForFunction(({ stageId, expected }) => {
    const video = document.querySelector(`video[data-showroom-video="${stageId}"]`);
    return video instanceof HTMLVideoElement && video.getAttribute("src")?.endsWith(expected);
  }, { stageId: id, expected: sourceName });
}

async function waitForStagePlayback(page, id) {
  await page.waitForFunction((stageId) => {
    const video = document.querySelector(`video[data-showroom-video="${stageId}"]`);
    return video instanceof HTMLVideoElement && !video.paused && video.currentTime > 0;
  }, id);
}

async function activeShowroomPlaybackCount(page) {
  return page.locator("video[data-showroom-video]").evaluateAll((videos) => videos.filter((video) => !video.paused && !video.ended).length);
}

function observePage(page) {
  const requests = [];
  const errors = [];
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.includes("/media/showroom/")) requests.push(pathname);
  });
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("Failed to load resource")) errors.push(message.text());
  });
  page.on("response", (response) => {
    if (response.status() >= 400) errors.push(`HTTP ${response.status()} ${new URL(response.url()).pathname}`);
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return { requests, errors };
}

test("Showroom stages load responsively and maintain one playback owner", { timeout: 120_000 }, async () => {
  const { server, origin } = await startStaticServer();
  const browser = await chromium.launch({ headless: true });
  try {
    const titleContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" });
    const titlePage = await titleContext.newPage();
    const titleObserved = observePage(titlePage);
    await titlePage.goto(origin, { waitUntil: "networkidle" });
    const blackInterval = await titlePage.evaluate(() => new Promise((resolveInterval, rejectInterval) => {
      const root = document.querySelector(".showroom");
      const title = document.querySelector(".showroom__title-card");
      if (!(root instanceof HTMLElement) || !(title instanceof HTMLElement)) throw new Error("Missing Showroom title architecture.");
      let blackStarted = 0;
      const timeout = window.setTimeout(() => {
        observer.disconnect();
        rejectInterval(new Error("Showroom title cut did not complete."));
      }, 2_000);
      const observer = new MutationObserver(() => {
        if (root.dataset.titleState === "black" && !blackStarted) blackStarted = performance.now();
        if (root.dataset.titleState === "ready" && blackStarted) {
          window.clearTimeout(timeout);
          observer.disconnect();
          resolveInterval(performance.now() - blackStarted);
        }
      });
      observer.observe(root, { attributes: true, attributeFilter: ["data-title-state"] });
      const bounds = title.getBoundingClientRect();
      window.scrollTo({ top: window.scrollY + bounds.top + bounds.height / 2 - window.innerHeight / 2, behavior: "instant" });
    }));
    assert.ok(blackInterval >= 90 && blackInterval <= 300, `Expected an editorial 8-frame cut; observed ${blackInterval}ms`);
    assert.deepEqual(titleObserved.errors, []);
    await titleContext.close();

    const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" });
    const desktopPage = await desktop.newPage();
    const desktopObserved = observePage(desktopPage);
    await desktopPage.goto(origin, { waitUntil: "networkidle" });
    assert.equal(desktopObserved.requests.filter((path) => path.endsWith(".webm")).length, 0, "Showroom WebMs must not load at page start");

    await scrollToStage(desktopPage, "roastery");
    await waitForStageSource(desktopPage, "roastery", "/media/showroom/roastery/roastery-desktop.webm");
    await waitForStagePlayback(desktopPage, "roastery");
    await desktopPage.waitForTimeout(250);
    assert.ok(desktopObserved.requests.some((path) => path.endsWith("roastery-desktop.webm")));
    assert.ok(desktopObserved.requests.some((path) => path.endsWith("northline-desktop.webm")), "The next desktop stage should prepare");
    assert.ok(!desktopObserved.requests.some((path) => path.endsWith("velocity-desktop.webm")), "Velocity must remain distant while Roastery owns the chapter");
    assert.ok(!desktopObserved.requests.some((path) => path.includes("-mobile.webm")));
    assert.ok((await activeShowroomPlaybackCount(desktopPage)) <= 1);
    const visibilityTime = await desktopPage.locator('video[data-showroom-video="roastery"]').evaluate((video) => video.currentTime);
    await desktopPage.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await desktopPage.waitForFunction(() => document.querySelector('video[data-showroom-video="roastery"]')?.paused === true);
    await desktopPage.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: false });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await desktopPage.waitForFunction((previousTime) => {
      const video = document.querySelector('video[data-showroom-video="roastery"]');
      return video instanceof HTMLVideoElement && !video.paused && video.currentTime > previousTime;
    }, visibilityTime);

    await scrollToStage(desktopPage, "northline");
    await waitForStageSource(desktopPage, "northline", "/media/showroom/northline/northline-desktop.webm");
    await waitForStagePlayback(desktopPage, "northline");
    await desktopPage.waitForTimeout(200);
    assert.ok(desktopObserved.requests.some((path) => path.endsWith("velocity-desktop.webm")), "Velocity should prepare only after Northline owns the chapter");
    assert.ok((await activeShowroomPlaybackCount(desktopPage)) <= 1);

    await scrollToStage(desktopPage, "velocity");
    await waitForStageSource(desktopPage, "velocity", "/media/showroom/velocity/velocity-desktop.webm");
    await waitForStagePlayback(desktopPage, "velocity");
    assert.ok((await activeShowroomPlaybackCount(desktopPage)) <= 1);

    await scrollToStage(desktopPage, "roastery");
    await waitForStageSource(desktopPage, "roastery", "/media/showroom/roastery/roastery-desktop.webm");
    await waitForStagePlayback(desktopPage, "roastery");
    await desktopPage.waitForTimeout(150);
    const replayTime = await desktopPage.locator('video[data-showroom-video="roastery"]').evaluate((video) => video.currentTime);
    assert.ok(replayTime < 1.5, `Roastery re-entry should restart near zero; received ${replayTime}`);
    assert.ok((await activeShowroomPlaybackCount(desktopPage)) <= 1);

    for (const width of [1280, 1440, 1920]) {
      await desktopPage.setViewportSize({ width, height: width === 1920 ? 1080 : width === 1440 ? 900 : 720 });
      await desktopPage.waitForTimeout(100);
      assert.equal(await desktopPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `${width}px desktop overflow`);
    }

    await desktopPage.setViewportSize({ width: 1440, height: 900 });
    await scrollToStage(desktopPage, "roastery");
    await waitForStagePlayback(desktopPage, "roastery");
    await Promise.all([
      desktopPage.waitForURL(`${origin}/pl`),
      desktopPage.locator(".locale-link").evaluate((link) => link.click()),
    ]);
    await desktopPage.waitForLoadState("networkidle");
    assert.equal(await desktopPage.locator(".site-shell").getAttribute("lang"), "pl");
    await scrollToStage(desktopPage, "northline");
    await waitForStagePlayback(desktopPage, "northline");
    await desktopPage.reload({ waitUntil: "networkidle" });
    await scrollToStage(desktopPage, "velocity");
    await waitForStagePlayback(desktopPage, "velocity");
    assert.ok(!desktopObserved.errors.some((error) => error.includes("Cannot read properties of null")), `Unexpected nullable-ref runtime error: ${desktopObserved.errors.join(" | ")}`);
    assert.deepEqual(desktopObserved.errors, []);
    await desktop.close();

    const breakpoint = await browser.newContext({ viewport: { width: 701, height: 900 }, reducedMotion: "no-preference" });
    const breakpointPage = await breakpoint.newPage();
    const breakpointObserved = observePage(breakpointPage);
    await breakpointPage.goto(origin, { waitUntil: "networkidle" });
    await scrollToStage(breakpointPage, "roastery");
    await waitForStageSource(breakpointPage, "roastery", "/media/showroom/roastery/roastery-mobile.webm");
    await waitForStagePlayback(breakpointPage, "roastery");
    assert.ok(!breakpointObserved.requests.some((path) => path.endsWith("roastery-desktop.webm")));
    await breakpointPage.setViewportSize({ width: 701, height: 600 });
    await breakpointPage.waitForFunction(() => document.querySelector('[data-showroom-stage="roastery"] .showroom-media')?.getAttribute("data-media-variant") === "desktop");
    await scrollToStage(breakpointPage, "roastery");
    await waitForStageSource(breakpointPage, "roastery", "/media/showroom/roastery/roastery-desktop.webm");
    await waitForStagePlayback(breakpointPage, "roastery");
    assert.deepEqual(breakpointObserved.errors, []);
    await breakpoint.close();

    const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "no-preference" });
    const mobilePage = await mobile.newPage();
    const mobileObserved = observePage(mobilePage);
    await mobilePage.goto(origin, { waitUntil: "networkidle" });
    assert.equal(mobileObserved.requests.filter((path) => path.endsWith(".webm")).length, 0);
    await scrollToStage(mobilePage, "roastery");
    await waitForStageSource(mobilePage, "roastery", "/media/showroom/roastery/roastery-mobile.webm");
    await waitForStagePlayback(mobilePage, "roastery");
    await scrollToStage(mobilePage, "northline");
    await waitForStageSource(mobilePage, "northline", "/media/showroom/northline/northline-mobile.webm");
    await waitForStagePlayback(mobilePage, "northline");
    await scrollToStage(mobilePage, "velocity");
    await waitForStageSource(mobilePage, "velocity", "/media/showroom/velocity/velocity-mobile.webm");
    await waitForStagePlayback(mobilePage, "velocity");
    assert.ok(!mobileObserved.requests.some((path) => path.includes("-desktop.webm")));
    assert.ok((await activeShowroomPlaybackCount(mobilePage)) <= 1);
    assert.equal(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    assert.deepEqual(mobileObserved.errors, []);
    await mobile.close();

    const reduced = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
    const reducedPage = await reduced.newPage();
    const reducedObserved = observePage(reducedPage);
    await reducedPage.goto(origin, { waitUntil: "networkidle" });
    for (const id of ["roastery", "northline", "velocity"]) {
      await reducedPage.locator(`[data-showroom-stage="${id}"]`).scrollIntoViewIfNeeded();
      await reducedPage.waitForTimeout(100);
    }
    assert.equal(reducedObserved.requests.filter((path) => path.endsWith(".webm")).length, 0, "Reduced motion must not request Showroom WebMs");
    assert.ok(reducedObserved.requests.some((path) => path.endsWith("roastery-mobile.webp")));
    assert.ok(reducedObserved.requests.some((path) => path.endsWith("northline-mobile.webp")));
    assert.ok(reducedObserved.requests.some((path) => path.endsWith("velocity-mobile.webp")));
    assert.ok(!reducedObserved.requests.some((path) => path.endsWith("-desktop.webp")));
    const reducedStates = await reducedPage.locator(".showroom-media").evaluateAll((figures) => figures.map((figure) => figure.getAttribute("data-media-state")));
    assert.deepEqual(reducedStates, ["static", "static", "static"]);
    assert.equal(await reducedPage.locator("video[data-showroom-video][src]").count(), 0);
    assert.deepEqual(reducedObserved.errors, []);
    await reduced.close();
  } finally {
    await browser.close();
    await new Promise((resolveClose, rejectClose) => server.close((error) => error ? rejectClose(error) : resolveClose()));
  }
});
