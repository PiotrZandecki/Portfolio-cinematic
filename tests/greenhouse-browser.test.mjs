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
  const candidates = [relative, nestedRoutePayload, relative + ".html", relative + "/index.html"];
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
          "Content-Range": "bytes " + start + "-" + end + "/" + details.size,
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
  return { server, origin: "http://127.0.0.1:" + address.port };
}

async function scrollToStage(page, id) {
  await page.evaluate((stageId) => {
    const stage = document.querySelector('[data-greenhouse-stage="' + stageId + '"]');
    if (!(stage instanceof HTMLElement)) throw new Error("Missing GREENHOUSE stage: " + stageId);
    const bounds = stage.getBoundingClientRect();
    window.scrollTo({ top: window.scrollY + bounds.top + bounds.height / 2 - window.innerHeight / 2, behavior: "instant" });
  }, id);
  await page.waitForFunction((stageId) => document.querySelector(".greenhouse")?.getAttribute("data-active-stage") === stageId, id);
}

async function waitForStageSource(page, id, sourceName) {
  await page.waitForFunction(({ stageId, expected }) => {
    const video = document.querySelector('video[data-greenhouse-video="' + stageId + '"]');
    return video instanceof HTMLVideoElement && video.getAttribute("src")?.endsWith(expected);
  }, { stageId: id, expected: sourceName });
}

async function waitForStagePlayback(page, id) {
  await page.waitForFunction((stageId) => {
    const video = document.querySelector('video[data-greenhouse-video="' + stageId + '"]');
    return video instanceof HTMLVideoElement && !video.paused && video.currentTime > 0;
  }, id);
}

async function activePlaybackCount(page) {
  return page.locator("video[data-greenhouse-video]").evaluateAll(
    (videos) => videos.filter((video) => !video.paused && !video.ended).length,
  );
}

async function finishStage(page, id) {
  await page.locator('video[data-greenhouse-video="' + id + '"]').evaluate(async (video) => {
    if (!(video instanceof HTMLVideoElement)) throw new Error("Missing video.");
    if (!Number.isFinite(video.duration)) {
      await new Promise((resolveMetadata) => video.addEventListener("loadedmetadata", resolveMetadata, { once: true }));
    }
    video.currentTime = Math.max(video.duration - 0.08, 0);
    await video.play();
  });
  await page.waitForFunction((stageId) => {
    const stage = document.querySelector('[data-greenhouse-stage="' + stageId + '"]');
    return stage?.getAttribute("data-stage-state") === "ended";
  }, id);
}

function observePage(page) {
  const requests = [];
  const errors = [];
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.includes("/media/greenhouse/")) requests.push(pathname);
  });
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("Failed to load resource")) errors.push(message.text());
  });
  page.on("response", (response) => {
    const pathname = new URL(response.url()).pathname;
    if (response.status() >= 400 && pathname.includes("/media/greenhouse/")) {
      errors.push("HTTP " + response.status() + " " + pathname);
    }
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return { requests, errors };
}

test("GREENHOUSE loads responsively, owns one video, and survives runtime transitions", { timeout: 180_000 }, async () => {
  const configuredOrigin = process.env.PORTFOLIO_TEST_ORIGIN;
  const hosted = configuredOrigin ? { server: null, origin: configuredOrigin } : await startStaticServer();
  const browser = await chromium.launch({ headless: true });

  try {
    const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" });
    const desktopPage = await desktop.newPage();
    const desktopObserved = observePage(desktopPage);
    await desktopPage.goto(hosted.origin, { waitUntil: "networkidle" });
    assert.equal(desktopObserved.requests.filter((path) => path.endsWith(".webm")).length, 0, "GREENHOUSE WebMs must not load initially");
    await desktopPage.getByRole("heading", { name: "GREENHOUSE", exact: true }).waitFor();
    await desktopPage.getByText("Fern House", { exact: true }).first().waitFor();
    await desktopPage.getByText("Olive House", { exact: true }).first().waitFor();

    await scrollToStage(desktopPage, "place");
    await waitForStageSource(desktopPage, "place", "/media/greenhouse/place/place-desktop.webm");
    await waitForStagePlayback(desktopPage, "place");
    await desktopPage.waitForTimeout(250);
    assert.ok(desktopObserved.requests.some((path) => path.endsWith("/place/place-desktop.webm")));
    assert.ok(desktopObserved.requests.some((path) => path.endsWith("/gallery/gallery-desktop.webm")), "Desktop Gallery should prepare while Place owns the chapter");
    assert.ok(!desktopObserved.requests.some((path) => path.endsWith("/place/place-mobile.webm")));
    assert.ok((await activePlaybackCount(desktopPage)) <= 1);

    const beforeJitter = await desktopPage.locator('video[data-greenhouse-video="place"]').evaluate((video) => video.currentTime);
    await desktopPage.evaluate(() => window.scrollBy({ top: 12, behavior: "instant" }));
    await desktopPage.waitForTimeout(80);
    await desktopPage.evaluate(() => window.scrollBy({ top: -18, behavior: "instant" }));
    await desktopPage.waitForTimeout(120);
    assert.equal(await desktopPage.locator(".greenhouse").getAttribute("data-active-stage"), "place");
    const afterJitter = await desktopPage.locator('video[data-greenhouse-video="place"]').evaluate((video) => video.currentTime);
    assert.ok(afterJitter >= beforeJitter, "Minor threshold movement must not restart Place");

    await desktopPage.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await desktopPage.waitForFunction(() => document.querySelector('video[data-greenhouse-video="place"]')?.paused === true);
    const hiddenTime = await desktopPage.locator('video[data-greenhouse-video="place"]').evaluate((video) => video.currentTime);
    await desktopPage.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: false });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await desktopPage.waitForFunction((previousTime) => {
      const video = document.querySelector('video[data-greenhouse-video="place"]');
      return video instanceof HTMLVideoElement && !video.paused && video.currentTime > previousTime;
    }, hiddenTime);

    await scrollToStage(desktopPage, "gallery");
    await waitForStageSource(desktopPage, "gallery", "/media/greenhouse/gallery/gallery-desktop.webm");
    await waitForStagePlayback(desktopPage, "gallery");
    assert.ok((await activePlaybackCount(desktopPage)) <= 1);
    await finishStage(desktopPage, "gallery");
    assert.equal(await desktopPage.locator('[data-greenhouse-stage="gallery"]').getAttribute("data-stage-state"), "ended");
    const completedTime = await desktopPage.locator('video[data-greenhouse-video="gallery"]').evaluate((video) => video.currentTime);
    await desktopPage.evaluate(() => window.scrollBy({ top: 16, behavior: "instant" }));
    await desktopPage.waitForTimeout(120);
    const heldTime = await desktopPage.locator('video[data-greenhouse-video="gallery"]').evaluate((video) => video.currentTime);
    assert.ok(Math.abs(heldTime - completedTime) < 0.1, "Gallery must retain its Olive final frame");

    await scrollToStage(desktopPage, "place");
    await waitForStageSource(desktopPage, "place", "/media/greenhouse/place/place-desktop.webm");
    await waitForStagePlayback(desktopPage, "place");
    await desktopPage.waitForTimeout(120);
    const replayTime = await desktopPage.locator('video[data-greenhouse-video="place"]').evaluate((video) => video.currentTime);
    assert.ok(replayTime < 1.5, "Real Place re-entry should restart near zero");
    assert.ok((await activePlaybackCount(desktopPage)) <= 1);

    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 1440, height: 900 },
      { width: 1920, height: 1080 },
    ]) {
      await desktopPage.setViewportSize(viewport);
      await desktopPage.waitForTimeout(100);
      assert.equal(
        await desktopPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        true,
        viewport.width + "px desktop overflow",
      );
    }

    await desktopPage.setViewportSize({ width: 1440, height: 900 });
    await Promise.all([
      desktopPage.waitForURL(hosted.origin + "/pl"),
      desktopPage.locator(".locale-link").evaluate((link) => link.click()),
    ]);
    await desktopPage.waitForLoadState("networkidle");
    assert.equal(await desktopPage.locator(".site-shell").getAttribute("lang"), "pl");
    await desktopPage.getByText("Wielojęzyczne doświadczenie", { exact: true }).waitFor();
    await scrollToStage(desktopPage, "gallery");
    await waitForStagePlayback(desktopPage, "gallery");
    assert.ok(!desktopObserved.errors.some((error) => error.includes("Cannot read properties of null")));
    assert.deepEqual(desktopObserved.errors, []);
    await desktop.close();

    const breakpoint = await browser.newContext({ viewport: { width: 701, height: 900 }, reducedMotion: "no-preference" });
    const breakpointPage = await breakpoint.newPage();
    const breakpointObserved = observePage(breakpointPage);
    await breakpointPage.goto(hosted.origin, { waitUntil: "networkidle" });
    assert.equal(breakpointObserved.requests.filter((path) => path.endsWith(".webm")).length, 0);
    await scrollToStage(breakpointPage, "place");
    await waitForStageSource(breakpointPage, "place", "/media/greenhouse/place/place-mobile.webm");
    await waitForStagePlayback(breakpointPage, "place");
    assert.equal(await breakpointPage.locator(".greenhouse__stage-group--gallery").evaluate((element) => getComputedStyle(element).display), "none");
    assert.equal(await breakpointPage.locator('video[data-greenhouse-video="gallery"][src]').count(), 0);
    assert.ok(!breakpointObserved.requests.some((path) => path.endsWith("place-desktop.webm") || path.endsWith("gallery-desktop.webm")));

    await breakpointPage.setViewportSize({ width: 701, height: 600 });
    await breakpointPage.waitForFunction(() => document.querySelector('[data-greenhouse-stage="place"] .greenhouse-media')?.getAttribute("data-media-variant") === "desktop");
    await scrollToStage(breakpointPage, "place");
    await waitForStageSource(breakpointPage, "place", "/media/greenhouse/place/place-desktop.webm");
    await waitForStagePlayback(breakpointPage, "place");
    assert.deepEqual(breakpointObserved.errors, []);
    await breakpoint.close();

    const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "no-preference" });
    const mobilePage = await mobile.newPage();
    const mobileObserved = observePage(mobilePage);
    await mobilePage.goto(hosted.origin, { waitUntil: "networkidle" });
    assert.equal(mobileObserved.requests.filter((path) => path.endsWith(".webm")).length, 0);
    await scrollToStage(mobilePage, "place");
    await waitForStageSource(mobilePage, "place", "/media/greenhouse/place/place-mobile.webm");
    await waitForStagePlayback(mobilePage, "place");
    assert.equal(await mobilePage.locator(".greenhouse__stage-group--gallery").evaluate((element) => getComputedStyle(element).display), "none");
    assert.equal(await mobilePage.locator('video[data-greenhouse-video="gallery"][src]').count(), 0);
    assert.ok(!mobileObserved.requests.some((path) => path.endsWith("place-desktop.webm") || path.endsWith("gallery-desktop.webm")));
    assert.ok((await activePlaybackCount(mobilePage)) <= 1);
    assert.equal(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    const mobilePlaneHeight = await mobilePage.locator('[data-greenhouse-stage="place"] .greenhouse-stage__plane').evaluate((element) => element.getBoundingClientRect().height);
    assert.ok(Math.abs(mobilePlaneHeight - 844) < 2);
    await finishStage(mobilePage, "place");
    assert.equal(await mobilePage.locator('[data-greenhouse-stage="place"]').getAttribute("data-stage-state"), "ended");
    assert.deepEqual(mobileObserved.errors, []);
    await mobile.close();

    const reducedDesktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const reducedDesktopPage = await reducedDesktop.newPage();
    const reducedDesktopObserved = observePage(reducedDesktopPage);
    await reducedDesktopPage.goto(hosted.origin, { waitUntil: "networkidle" });
    for (const id of ["place", "gallery"]) {
      await reducedDesktopPage.locator('[data-greenhouse-stage="' + id + '"]').scrollIntoViewIfNeeded();
      await reducedDesktopPage.waitForTimeout(120);
    }
    assert.equal(reducedDesktopObserved.requests.filter((path) => path.endsWith(".webm")).length, 0);
    assert.ok(reducedDesktopObserved.requests.some((path) => path.endsWith("place-desktop.webp")));
    assert.ok(reducedDesktopObserved.requests.some((path) => path.endsWith("gallery-desktop.webp")));
    assert.equal(await reducedDesktopPage.locator("video[data-greenhouse-video][src]").count(), 0);
    assert.deepEqual(await reducedDesktopPage.locator(".greenhouse-media").evaluateAll((figures) => figures.map((figure) => figure.getAttribute("data-media-state"))), ["static", "static"]);
    assert.deepEqual(reducedDesktopObserved.errors, []);
    await reducedDesktop.close();

    const reducedMobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
    const reducedMobilePage = await reducedMobile.newPage();
    const reducedMobileObserved = observePage(reducedMobilePage);
    await reducedMobilePage.goto(hosted.origin, { waitUntil: "networkidle" });
    await reducedMobilePage.locator('[data-greenhouse-stage="place"]').scrollIntoViewIfNeeded();
    await reducedMobilePage.waitForTimeout(160);
    assert.equal(reducedMobileObserved.requests.filter((path) => path.endsWith(".webm")).length, 0);
    assert.ok(reducedMobileObserved.requests.some((path) => path.endsWith("place-mobile.webp")));
    assert.ok(!reducedMobileObserved.requests.some((path) => path.endsWith("place-desktop.webp") || path.endsWith("gallery-desktop.webp")));
    assert.equal(await reducedMobilePage.locator("video[data-greenhouse-video][src]").count(), 0);
    assert.deepEqual(reducedMobileObserved.errors, []);
    await reducedMobile.close();
  } finally {
    await browser.close();
    if (hosted.server) {
      await new Promise((resolveClose, rejectClose) => hosted.server.close((error) => error ? rejectClose(error) : resolveClose()));
    }
  }
});