import assert from "node:assert/strict";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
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
  const relative = pathname === "/" ? "index.html" : pathname === "/pl" || pathname === "/pl/" ? "pl.html" : pathname.replace(/^\//, "");
  const nestedRoutePayload = relative
    .replace(/(__next\.[^/]+?)\.([^./]+)\.(__PAGE__\.txt)$/, "$1/$2/$3")
    .replace(/(__next\.[^/]+?)\.(__PAGE__\.txt)$/, "$1/$2");
  for (const candidate of [relative, nestedRoutePayload, `${relative}.html`, `${relative}/index.html`]) {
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
      if (pathname === "/favicon.ico") return response.writeHead(204).end();
      const path = await findOutputPath(pathname);
      if (!path) return response.writeHead(404).end("Not found");
      const details = await stat(path);
      response.writeHead(200, {
        "Cache-Control": "no-store",
        "Content-Type": contentTypes[extname(path)] ?? "application/octet-stream",
        "Content-Length": details.size,
      });
      createReadStream(path).pipe(response);
    } catch (error) {
      response.writeHead(500).end(error instanceof Error ? error.message : String(error));
    }
  });
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Static test server did not expose a port.");
  return { server, origin: `http://127.0.0.1:${address.port}` };
}

function observeErrors(page) {
  const errors = [];
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("Failed to load resource")) errors.push("console: " + message.text());
  });
  page.on("pageerror", (error) => errors.push("pageerror: " + error.message));
  page.on("response", (response) => {
    if (response.status() >= 400) errors.push(`HTTP ${response.status()} ${response.url()}`);
  });
  return errors;
}

const commonHrefs = [
  "https://ember.zandeckidev.pl/",
  "https://showroom.zandeckidev.pl/concepts/roastery",
  "https://showroom.zandeckidev.pl/concepts/northline",
  "https://showroom.zandeckidev.pl/concepts/velocity",
  "https://aurora.zandeckidev.pl/",
  "https://aurora.zandeckidev.pl/booking",
];

const desktopGreenhouse = [
  "https://greenhouse.zandeckidev.pl/en/home/",
  "https://greenhouse.zandeckidev.pl/en/gallery/",
];

const mobileGreenhouse = ["https://greenhouse.zandeckidev.pl/en/houses/"];

const viewports = [
  { width: 390, height: 844, responsiveMobile: true },
  { width: 701, height: 900, responsiveMobile: true },
  { width: 701, height: 600, responsiveMobile: false },
  { width: 1280, height: 800, responsiveMobile: false },
  { width: 1440, height: 900, responsiveMobile: false },
  { width: 1920, height: 1080, responsiveMobile: false },
];

test("cinematic project media expose safe, localized, responsive live links", { timeout: 120_000 }, async () => {
  const hosted = await startStaticServer();
  const browser = await chromium.launch({ headless: true });

  try {
    for (const viewport of viewports) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        isMobile: viewport.width === 390,
        hasTouch: viewport.width === 390,
        reducedMotion: "no-preference",
      });
      const page = await context.newPage();
      const errors = observeErrors(page);
      await page.goto(hosted.origin, { waitUntil: "networkidle" });

      const result = await page.evaluate(() => {
        const links = [...document.querySelectorAll('a[data-project-media-link="true"]')];
        const visible = links.filter((link) => link.getClientRects().length > 0 && getComputedStyle(link).display !== "none");
        return {
          all: links.map((link) => ({
            href: link.href,
            target: link.getAttribute("target"),
            rel: link.getAttribute("rel"),
            label: link.getAttribute("aria-label"),
          })),
          visible: visible.map((link) => link.href).sort(),
          cues: visible.map((link) => link.querySelector(".project-media-link__cue")?.textContent?.trim()),
          galleryVisible: document.querySelector('[data-greenhouse-stage="gallery"] a[data-project-media-link]')?.getClientRects().length > 0,
          overflow: document.documentElement.scrollWidth - window.innerWidth,
        };
      });

      assert.equal(result.all.length, 9, `${viewport.width}x${viewport.height} semantic link count`);
      for (const link of result.all) {
        assert.equal(link.target, "_blank");
        assert.deepEqual(new Set(link.rel?.split(/\s+/)), new Set(["noopener", "noreferrer"]));
        assert.ok(link.label?.length > 12, "Every project link needs a meaningful accessible name");
      }
      const expected = [...commonHrefs, ...(viewport.responsiveMobile ? mobileGreenhouse : desktopGreenhouse)].sort();
      assert.deepEqual(result.visible, expected, `${viewport.width}x${viewport.height} visible destination map`);
      assert.ok(result.cues.every((value) => value === "VIEW LIVE ↗"));
      assert.equal(result.galleryVisible, !viewport.responsiveMobile, "GREENHOUSE Gallery follows its desktop-only media stage");
      assert.equal(result.overflow, 0, `${viewport.width}x${viewport.height} horizontal overflow`);
      assert.deepEqual(errors, []);
      await context.close();
    }

    const polish = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const polishPage = await polish.newPage();
    const polishErrors = observeErrors(polishPage);
    await polishPage.goto(hosted.origin + "/pl", { waitUntil: "networkidle" });
    const polishCopy = await polishPage.locator('a[data-project-media-link="true"]:visible').evaluateAll((links) => links.map((link) => ({
      cue: link.querySelector(".project-media-link__cue")?.textContent?.trim(),
      label: link.getAttribute("aria-label"),
    })));
    assert.ok(polishCopy.every(({ cue, label }) => cue === "OTWÓRZ PROJEKT ↗" && label?.startsWith("Otwórz")));
    assert.deepEqual(polishErrors, []);
    await polish.close();

    const gestureContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const gesturePage = await gestureContext.newPage();
    await gesturePage.goto(hosted.origin, { waitUntil: "networkidle" });
    await gesturePage.evaluate(() => {
      window.__projectLinkCalls = [];
      window.open = (url, target) => {
        const tab = {
          opener: "portfolio",
          location: {
            href: "about:blank",
            replace(href) { window.__projectLinkCalls.push(["replace", href]); },
          },
          focus() { window.__projectLinkCalls.push(["focus"]); },
        };
        window.__projectLinkCalls.push(["open", url, target, tab]);
        return tab;
      };
    });
    const emberLink = gesturePage.locator('.ember > a[data-project-media-link="true"]');
    const playbackBefore = await gesturePage.locator("video").evaluateAll((videos) => videos.map((video) => ({ src: video.getAttribute("src"), state: video.closest("figure")?.getAttribute("data-media-state") })));
    const normal = await emberLink.evaluate((link) => {
      const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
      link.dispatchEvent(event);
      return event.defaultPrevented;
    });
    const calls = await gesturePage.evaluate(() => window.__projectLinkCalls.map((call) => call[0] === "open" ? [call[0], call[1], call[2], call[3].opener] : call));
    assert.equal(normal, true, "A successful synchronous blank tab should consume the native navigation");
    assert.deepEqual(calls, [
      ["open", "", "_blank", null],
      ["replace", "https://ember.zandeckidev.pl/"],
      ["focus"],
    ]);
    const playbackAfter = await gesturePage.locator("video").evaluateAll((videos) => videos.map((video) => ({ src: video.getAttribute("src"), state: video.closest("figure")?.getAttribute("data-media-state") })));
    assert.deepEqual(playbackAfter, playbackBefore, "Project links must not mutate playback state");

    const modified = await emberLink.evaluate((link) => {
      const results = [];
      for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
        const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init });
        link.dispatchEvent(event);
        results.push(event.defaultPrevented);
      }
      return results;
    });
    assert.deepEqual(modified, [false, false, false, false, false]);
    assert.equal(await gesturePage.evaluate(() => window.__projectLinkCalls.length), 3, "Modified and middle clicks stay native");

    await gesturePage.evaluate(() => { window.open = () => null; });
    const blocked = await emberLink.evaluate((link) => {
      const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
      link.dispatchEvent(event);
      return event.defaultPrevented;
    });
    assert.equal(blocked, false, "Popup blocking must preserve native anchor fallback");
    await gestureContext.close();

    const reducedContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
    const reducedPage = await reducedContext.newPage();
    const webmRequests = [];
    reducedPage.on("request", (request) => { if (request.url().endsWith(".webm")) webmRequests.push(request.url()); });
    const reducedErrors = observeErrors(reducedPage);
    await reducedPage.goto(hosted.origin, { waitUntil: "networkidle" });
    assert.equal(await reducedPage.locator('a[data-project-media-link="true"]:visible').count(), 7);
    assert.ok(await reducedPage.locator('a[data-project-media-link="true"]:visible').first().isVisible());
    assert.ok((await reducedPage.locator("video").evaluateAll((videos) => videos.every((video) => !video.getAttribute("src")))));
    assert.deepEqual(webmRequests, [], "Reduced-motion link surfaces must not cause WebM requests");
    assert.deepEqual(reducedErrors, []);
    await reducedContext.close();
  } finally {
    await browser.close();
    await new Promise((resolveClose, rejectClose) => hosted.server.close((error) => error ? rejectClose(error) : resolveClose()));
  }
});
