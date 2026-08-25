import assert from "node:assert/strict";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outRoot = path.join(projectRoot, "out");

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".webm": "video/webm",
  ".webp": "image/webp",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
};

async function startStaticServer() {
  const server = createServer(async (request, response) => {
    try {
      const requested = decodeURIComponent(new URL(request.url ?? "/", "http://127.0.0.1").pathname);
      const relative = requested === "/" ? "index.html" : requested === "/pl" || requested === "/pl/" ? "pl.html" : requested.replace(/^\//, "");
      const filePath = path.resolve(outRoot, relative);
      if (!filePath.startsWith(outRoot + path.sep)) return response.writeHead(403).end("Forbidden");
      const details = await stat(filePath);
      if (!details.isFile()) return response.writeHead(404).end("Not found");
      const extension = path.extname(filePath).toLowerCase();
      response.writeHead(200, {
        "Content-Type": mimeTypes[extension] ?? "application/octet-stream",
        "Content-Length": details.size,
        "Accept-Ranges": "bytes",
      });
      createReadStream(filePath).pipe(response);
    } catch {
      response.writeHead(404).end("Not found");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Static server did not expose a port.");
  return { server, origin: "http://127.0.0.1:" + address.port };
}

function observePage(page) {
  const requests = [];
  const errors = [];
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.includes("/media/aurora/")) requests.push(pathname);
  });
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("Failed to load resource")) errors.push("console: " + message.text());
  });
  page.on("response", (response) => {
    const pathname = new URL(response.url()).pathname;
    if (response.status() >= 400 && pathname.includes("/media/aurora/")) errors.push("HTTP " + response.status() + " " + pathname);
  });
  page.on("pageerror", (error) => errors.push("pageerror: " + error.message));
  return { requests, errors };
}

async function scrollToStage(page, id) {
  await page.evaluate((stageId) => {
    const stage = document.querySelector('[data-aurora-stage="' + stageId + '"]');
    if (!(stage instanceof HTMLElement)) throw new Error("Missing AURORA stage: " + stageId);
    const bounds = stage.getBoundingClientRect();
    window.scrollTo({ top: window.scrollY + bounds.top + bounds.height / 2 - window.innerHeight / 2, behavior: "instant" });
  }, id);
  await page.waitForFunction((stageId) => document.querySelector(".aurora")?.getAttribute("data-active-stage") === stageId, id);
}

async function waitForSource(page, id, sourceName) {
  await page.waitForFunction(({ stageId, expected }) => {
    const video = document.querySelector('video[data-aurora-video="' + stageId + '"]');
    return video instanceof HTMLVideoElement && video.getAttribute("src")?.endsWith(expected);
  }, { stageId: id, expected: sourceName });
}

async function waitForPlayback(page, id) {
  await page.waitForFunction((stageId) => {
    const video = document.querySelector('video[data-aurora-video="' + stageId + '"]');
    return video instanceof HTMLVideoElement && !video.paused && video.currentTime > 0;
  }, id);
}

async function activePlaybackCount(page) {
  return page.locator("video[data-aurora-video]").evaluateAll(
    (videos) => videos.filter((video) => !video.paused && !video.ended).length,
  );
}

async function finishStage(page, id) {
  await page.locator('video[data-aurora-video="' + id + '"]').evaluate(async (video) => {
    if (!(video instanceof HTMLVideoElement)) throw new Error("Missing Aurora video.");
    if (!Number.isFinite(video.duration)) {
      await new Promise((resolve) => video.addEventListener("loadedmetadata", resolve, { once: true }));
    }
    video.currentTime = Math.max(video.duration - 0.08, 0);
    await video.play();
  });
  await page.waitForFunction((stageId) => document.querySelector('[data-aurora-stage="' + stageId + '"]')?.getAttribute("data-stage-state") === "ended", id);
}

test("AURORA loads responsively, owns one video, replays safely, and closes main work", { timeout: 180_000 }, async () => {
  const configuredOrigin = process.env.PORTFOLIO_TEST_ORIGIN;
  const hosted = configuredOrigin ? { server: null, origin: configuredOrigin } : await startStaticServer();
  const browser = await chromium.launch({ headless: true });

  try {
    const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" });
    const page = await desktop.newPage();
    const observed = observePage(page);
    await page.goto(hosted.origin, { waitUntil: "networkidle" });
    assert.equal(observed.requests.filter((request) => request.endsWith(".webm")).length, 0, "Initial Aurora WebM requests");
    await page.getByRole("heading", { name: "AURORA", exact: true }).waitFor();
    assert.ok(await page.locator(".greenhouse + .aurora").count(), "AURORA must follow GREENHOUSE");
    assert.ok(await page.locator("[data-main-work-finale]").count(), "Main Work Finale must follow AURORA");

    await scrollToStage(page, "arrival");
    await waitForSource(page, "arrival", "/media/aurora/arrival/arrival-desktop.webm");
    await waitForSource(page, "service", "/media/aurora/service/service-desktop.webm");
    await waitForPlayback(page, "arrival");
    assert.ok(!observed.requests.some((request) => request.endsWith("-mobile.webm")));
    assert.ok((await activePlaybackCount(page)) <= 1);

    const beforeJitter = await page.locator('video[data-aurora-video="arrival"]').evaluate((video) => video.currentTime);
    await page.evaluate(() => window.scrollBy({ top: 14, behavior: "instant" }));
    await page.waitForTimeout(90);
    await page.evaluate(() => window.scrollBy({ top: -19, behavior: "instant" }));
    await page.waitForTimeout(140);
    assert.equal(await page.locator(".aurora").getAttribute("data-active-stage"), "arrival");
    const afterJitter = await page.locator('video[data-aurora-video="arrival"]').evaluate((video) => video.currentTime);
    assert.ok(afterJitter >= beforeJitter, "Small boundary movement must not restart Arrival");

    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.waitForFunction(() => document.querySelector('video[data-aurora-video="arrival"]')?.paused === true);
    const hiddenTime = await page.locator('video[data-aurora-video="arrival"]').evaluate((video) => video.currentTime);
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: false });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.waitForFunction((time) => {
      const video = document.querySelector('video[data-aurora-video="arrival"]');
      return video instanceof HTMLVideoElement && !video.paused && video.currentTime > time;
    }, hiddenTime);

    await finishStage(page, "arrival");
    const arrivalFinalTime = await page.locator('video[data-aurora-video="arrival"]').evaluate((video) => video.currentTime);
    await page.evaluate(() => window.scrollBy({ top: 12, behavior: "instant" }));
    await page.waitForTimeout(120);
    const arrivalHeldTime = await page.locator('video[data-aurora-video="arrival"]').evaluate((video) => video.currentTime);
    assert.ok(Math.abs(arrivalHeldTime - arrivalFinalTime) < 0.1, "Arrival must retain its Signature Glow final frame");

    await scrollToStage(page, "service");
    await waitForSource(page, "service", "/media/aurora/service/service-desktop.webm");
    await waitForPlayback(page, "service");
    assert.ok((await activePlaybackCount(page)) <= 1);
    await finishStage(page, "service");
    await page.locator("[data-main-work-finale]").scrollIntoViewIfNeeded();
    await page.waitForTimeout(120);
    assert.equal(await page.locator('video[data-aurora-video="service"]').evaluate((video) => video.paused), true);

    await scrollToStage(page, "arrival");
    await waitForPlayback(page, "arrival");
    await page.waitForTimeout(120);
    assert.ok(await page.locator('video[data-aurora-video="arrival"]').evaluate((video) => video.currentTime) < 1.5, "Real Arrival re-entry should replay near zero");
    assert.ok((await activePlaybackCount(page)) <= 1);

    for (const viewport of [{ width: 1280, height: 800 }, { width: 1440, height: 900 }, { width: 1920, height: 1080 }]) {
      await page.setViewportSize(viewport);
      await page.waitForTimeout(100);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, viewport.width + " desktop overflow");
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    await Promise.all([
      page.waitForURL(hosted.origin + "/pl"),
      page.locator(".locale-link").evaluate((link) => link.click()),
    ]);
    await page.waitForLoadState("networkidle");
    await page.getByText("WYBRANE GŁÓWNE PROJEKTY / 01—04", { exact: true }).waitFor();
    await scrollToStage(page, "service");
    await waitForPlayback(page, "service");
    assert.deepEqual(observed.errors, []);
    await desktop.close();

    const responsive = await browser.newContext({ viewport: { width: 701, height: 900 }, reducedMotion: "no-preference" });
    const responsivePage = await responsive.newPage();
    const responsiveObserved = observePage(responsivePage);
    await responsivePage.goto(hosted.origin, { waitUntil: "networkidle" });
    assert.equal(responsiveObserved.requests.filter((request) => request.endsWith(".webm")).length, 0);
    await scrollToStage(responsivePage, "arrival");
    await waitForSource(responsivePage, "arrival", "/media/aurora/arrival/arrival-mobile.webm");
    await waitForPlayback(responsivePage, "arrival");
    assert.equal(await responsivePage.locator('.aurora-media[data-media-variant="mobile"]').count(), 2);
    await responsivePage.setViewportSize({ width: 701, height: 600 });
    await responsivePage.waitForFunction(() => document.querySelector('.aurora-media')?.getAttribute("data-media-variant") === "desktop");
    await scrollToStage(responsivePage, "arrival");
    await waitForSource(responsivePage, "arrival", "/media/aurora/arrival/arrival-desktop.webm");
    await waitForPlayback(responsivePage, "arrival");
    assert.ok((await activePlaybackCount(responsivePage)) <= 1);
    assert.deepEqual(responsiveObserved.errors, []);
    await responsive.close();

    const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "no-preference" });
    const mobilePage = await mobile.newPage();
    const mobileObserved = observePage(mobilePage);
    await mobilePage.goto(hosted.origin, { waitUntil: "networkidle" });
    assert.equal(mobileObserved.requests.filter((request) => request.endsWith(".webm")).length, 0);
    await scrollToStage(mobilePage, "arrival");
    await waitForSource(mobilePage, "arrival", "/media/aurora/arrival/arrival-mobile.webm");
    await waitForSource(mobilePage, "service", "/media/aurora/service/service-mobile.webm");
    await waitForPlayback(mobilePage, "arrival");
    assert.ok(!mobileObserved.requests.some((request) => request.endsWith("-desktop.webm")));
    await scrollToStage(mobilePage, "service");
    await waitForSource(mobilePage, "service", "/media/aurora/service/service-mobile.webm");
    await waitForPlayback(mobilePage, "service");
    assert.ok((await activePlaybackCount(mobilePage)) <= 1);
    assert.equal(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    assert.deepEqual(mobileObserved.errors, []);
    await mobile.close();

    for (const viewport of [
      { width: 1440, height: 900, mobile: false, poster: "desktop" },
      { width: 390, height: 844, mobile: true, poster: "mobile" },
    ]) {
      const context = await browser.newContext({ viewport, isMobile: viewport.mobile, hasTouch: viewport.mobile, reducedMotion: "reduce" });
      const reducedPage = await context.newPage();
      const reducedObserved = observePage(reducedPage);
      await reducedPage.goto(hosted.origin, { waitUntil: "networkidle" });
      for (const id of ["arrival", "service"]) {
        await reducedPage.locator('[data-aurora-stage="' + id + '"]').scrollIntoViewIfNeeded();
        await reducedPage.waitForTimeout(120);
      }
      assert.equal(reducedObserved.requests.filter((request) => request.endsWith(".webm")).length, 0, "Reduced-motion Aurora WebMs");
      assert.equal(await reducedPage.locator("video[data-aurora-video][src]").count(), 0);
      assert.deepEqual(await reducedPage.locator(".aurora-media").evaluateAll((figures) => figures.map((figure) => figure.getAttribute("data-media-state"))), ["static", "static"]);
      assert.ok(reducedObserved.requests.some((request) => request.endsWith("-" + viewport.poster + ".webp")));
      assert.ok(!reducedObserved.requests.some((request) => request.endsWith("-" + (viewport.poster === "desktop" ? "mobile" : "desktop") + ".webp")));
      assert.deepEqual(reducedObserved.errors, []);
      await context.close();
    }
  } finally {
    await browser.close();
    if (hosted.server) await new Promise((resolve, reject) => hosted.server.close((error) => error ? reject(error) : resolve()));
  }
});
