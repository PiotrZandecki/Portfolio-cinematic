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
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".png": "image/png",
  ".webm": "video/webm",
  ".webp": "image/webp",
};

async function findOutputPath(pathname) {
  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\//, "");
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
      const requestedPath = await findOutputPath(pathname);
      const path = requestedPath ?? resolve(outputRoot, "404.html");
      const details = await stat(path);
      response.writeHead(requestedPath ? 200 : 404, {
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
  if (!address || typeof address === "string") throw new Error("Static release server did not expose a port.");
  return { server, origin: `http://127.0.0.1:${address.port}` };
}

function observeErrors(page) {
  const errors = [];
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("Failed to load resource")) errors.push("console: " + message.text());
  });
  page.on("pageerror", (error) => errors.push("pageerror: " + error.message));
  return errors;
}

function assertHeadingOrder(headings, route) {
  assert.ok(headings.length > 0, `${route} needs headings`);
  assert.equal(headings[0].level, 1, `${route} starts with h1`);
  assert.equal(headings.filter(({ level }) => level === 1).length, 1, `${route} has one h1`);
  for (let index = 1; index < headings.length; index += 1) {
    assert.ok(headings[index].level <= headings[index - 1].level + 1, `${route} heading level does not jump`);
  }
}

test("release routes, keyboard access, reduced motion, touch targets, and reflow are production-ready", { timeout: 120_000 }, async () => {
  const hosted = await startStaticServer();
  const browser = await chromium.launch({ headless: true });

  try {
    const routes = [
      { path: "/", lang: "en", canonical: "https://zandeckidev.pl", title: "Piotr Zandecki — Frontend Developer" },
      { path: "/pl", lang: "pl", canonical: "https://zandeckidev.pl/pl", title: "Piotr Zandecki — Frontend Developer" },
      { path: "/privacy", lang: "en", canonical: "https://zandeckidev.pl/privacy", title: "Privacy — Piotr Zandecki" },
      { path: "/pl/privacy", lang: "pl", canonical: "https://zandeckidev.pl/pl/privacy", title: "Prywatność — Piotr Zandecki" },
      { path: "/cookies", lang: "en", canonical: "https://zandeckidev.pl/cookies", title: "Cookies — Piotr Zandecki" },
      { path: "/pl/cookies", lang: "pl", canonical: "https://zandeckidev.pl/pl/cookies", title: "Cookies — Piotr Zandecki" },
    ];

    for (const route of routes) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      const errors = observeErrors(page);
      const response = await page.goto(hosted.origin + route.path, { waitUntil: "domcontentloaded" });
      assert.equal(response?.status(), 200, route.path);
      assert.equal(await page.locator("html").getAttribute("lang"), route.lang);
      assert.equal(await page.title(), route.title);
      assert.equal(await page.locator('link[rel="canonical"]').getAttribute("href"), route.canonical);
      assert.equal(await page.locator("main").count(), 1, `${route.path} main landmark`);
      const headings = await page.locator("h1, h2, h3, h4, h5, h6").evaluateAll((items) => items.map((item) => ({
        level: Number(item.tagName.slice(1)),
        text: item.textContent?.trim(),
      })));
      assertHeadingOrder(headings, route.path);
      assert.deepEqual(errors, []);
      await context.close();
    }

    const notFoundContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const notFoundPage = await notFoundContext.newPage();
    const notFoundResponse = await notFoundPage.goto(hosted.origin + "/missing-release-route", { waitUntil: "domcontentloaded" });
    assert.equal(notFoundResponse?.status(), 404);
    assert.equal(await notFoundPage.locator("html").getAttribute("lang"), "en");
    assert.equal(await notFoundPage.title(), "Page not found — Piotr Zandecki");
    assert.equal(await notFoundPage.locator('meta[name="robots"]').getAttribute("content"), "noindex");
    assert.equal(await notFoundPage.locator("video, picture").count(), 0);
    assert.ok(await notFoundPage.getByRole("link", { name: "Back to Portfolio" }).isVisible());
    await notFoundContext.close();

    const keyboardContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const keyboardPage = await keyboardContext.newPage();
    const keyboardErrors = observeErrors(keyboardPage);
    await keyboardPage.goto(hosted.origin, { waitUntil: "domcontentloaded" });
    await keyboardPage.keyboard.press("Tab");
    assert.equal(await keyboardPage.locator(":focus").getAttribute("class"), "skip-link");
    await keyboardPage.keyboard.press("Enter");
    assert.equal(await keyboardPage.locator(":focus").getAttribute("id"), "ember-intro");

    await keyboardPage.goto(hosted.origin, { waitUntil: "domcontentloaded" });
    const focusSequence = [];
    for (let index = 0; index < 16; index += 1) {
      await keyboardPage.keyboard.press("Tab");
      focusSequence.push(await keyboardPage.evaluate(() => {
        const active = document.activeElement;
        if (!(active instanceof HTMLElement)) return null;
        const style = getComputedStyle(active);
        return {
          tag: active.tagName,
          href: active instanceof HTMLAnchorElement ? active.getAttribute("href") : null,
          visible: active.getClientRects().length > 0,
          focusVisible: active.matches(":focus-visible"),
          outline: style.outlineStyle,
        };
      }));
    }
    assert.ok(
      focusSequence.every((item) => item && item.tag !== "VIDEO" && item.visible && item.focusVisible && item.outline !== "none"),
      JSON.stringify(focusSequence),
    );
    const focusedHrefs = focusSequence.map((item) => item?.href).filter(Boolean);
    assert.ok(focusedHrefs.includes("mailto:p.zandecki24@gmail.com"));
    assert.ok(focusedHrefs.includes("https://github.com/PiotrZandecki"));
    assert.ok(focusedHrefs.includes("https://cv.zandeckidev.pl/en"));
    assert.ok(focusedHrefs.includes("/privacy"));
    assert.ok(focusedHrefs.includes("/cookies"));
    assert.deepEqual(keyboardErrors, []);
    await keyboardContext.close();

    const reducedContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
    const reducedPage = await reducedContext.newPage();
    const webmRequests = [];
    reducedPage.on("request", (request) => { if (request.url().endsWith(".webm")) webmRequests.push(request.url()); });
    await reducedPage.goto(hosted.origin, { waitUntil: "domcontentloaded" });
    await reducedPage.waitForTimeout(150);
    assert.equal(await reducedPage.locator('a[data-project-media-link="true"]:visible').count(), 7);
    assert.ok(await reducedPage.locator("video").evaluateAll((videos) => videos.every((video) => (
      video.muted && video.playsInline && !video.controls && video.tabIndex === -1 && video.getAttribute("aria-hidden") === "true" && !video.getAttribute("src")
    ))));
    assert.deepEqual(webmRequests, []);
    const mobileTargets = await reducedPage.locator('a:visible:not(.skip-link)').evaluateAll((links) => links.map((link) => ({
      text: link.textContent?.trim(),
      width: link.getBoundingClientRect().width,
      height: link.getBoundingClientRect().height,
    })));
    assert.ok(mobileTargets.every(({ width, height }) => width >= 44 && height >= 44), JSON.stringify(mobileTargets));
    await reducedContext.close();

    for (const width of [640, 320]) {
      for (const route of ["/", "/privacy", "/pl/privacy"]) {
        const context = await browser.newContext({ viewport: { width, height: 700 }, reducedMotion: "reduce" });
        const page = await context.newPage();
        await page.goto(hosted.origin + route, { waitUntil: "domcontentloaded" });
        const reflow = await page.evaluate(() => ({
          overflow: document.documentElement.scrollWidth - innerWidth,
          offenders: [...document.querySelectorAll("body *")].filter((element) => {
            const bounds = element.getBoundingClientRect();
            return bounds.right > innerWidth + 1 || bounds.left < -1;
          }).slice(0, 8).map((element) => ({
            tag: element.tagName,
            className: element.getAttribute("class"),
            text: element.textContent?.trim().slice(0, 80),
            bounds: element.getBoundingClientRect().toJSON(),
          })),
        }));
        assert.equal(reflow.overflow, 0, `${route} at ${width}px ${JSON.stringify(reflow.offenders)}`);
        await context.close();
      }
    }
  } finally {
    await browser.close();
    await new Promise((resolveClose, rejectClose) => hosted.server.close((error) => error ? rejectClose(error) : resolveClose()));
  }
});
