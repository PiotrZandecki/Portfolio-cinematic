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
};

async function startStaticServer() {
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url ?? "/", "http://127.0.0.1").pathname);
      const relative = pathname === "/" ? "index.html" : pathname === "/pl" || pathname === "/pl/" ? "pl.html" : pathname.replace(/^\//, "");
      const filePath = path.resolve(outRoot, relative);
      if (!filePath.startsWith(outRoot + path.sep)) return response.writeHead(403).end("Forbidden");
      const details = await stat(filePath);
      if (!details.isFile()) return response.writeHead(404).end("Not found");
      response.writeHead(200, {
        "Content-Type": mimeTypes[path.extname(filePath).toLowerCase()] ?? "application/octet-stream",
        "Content-Length": details.size,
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

function observeErrors(page) {
  const errors = [];
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("Failed to load resource")) errors.push("console: " + message.text());
  });
  page.on("pageerror", (error) => errors.push("pageerror: " + error.message));
  return errors;
}

test("Developer Finale closes both locales accessibly without a tail gap", { timeout: 120_000 }, async () => {
  const hosted = await startStaticServer();
  const browser = await chromium.launch({ headless: true });

  try {
    for (const locale of [
      {
        path: "/",
        bridge: "THE PROJECTS END HERE. THE MAKER REMAINS.",
        positioning: "I build expressive frontend interfaces with clear structure and considered interaction.",
        emailLabel: "EMAIL PIOTR",
        cv: "https://cv.zandeckidev.pl/en",
        privacy: "/privacy",
        cookies: "/cookies",
        alternate: "/pl",
      },
      {
        path: "/pl",
        bridge: "PROJEKTY KOŃCZĄ SIĘ TUTAJ. POZOSTAJE ICH AUTOR.",
        positioning: "Tworzę wyraziste interfejsy frontendowe o czytelnej strukturze i przemyślanej interakcji.",
        emailLabel: "NAPISZ DO PIOTRA",
        cv: "https://cv.zandeckidev.pl/pl",
        privacy: "/pl/privacy",
        cookies: "/pl/cookies",
        alternate: "/",
      },
    ]) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" });
      const page = await context.newPage();
      const errors = observeErrors(page);
      await page.goto(hosted.origin + locale.path, { waitUntil: "networkidle" });

      assert.equal(await page.locator(".aurora + #contact").count(), 1);
      await page.getByText(locale.bridge, { exact: true }).waitFor();
      await page.getByRole("heading", { level: 2, name: "PIOTR ZANDECKI" }).waitFor();
      await page.getByText("FRONTEND DEVELOPER", { exact: true }).waitFor();
      await page.getByText(locale.positioning, { exact: true }).waitFor();

      const email = page.getByRole("link", { name: new RegExp("^" + locale.emailLabel) });
      assert.equal(await email.getAttribute("href"), "mailto:p.zandecki24@gmail.com");
      assert.equal(await email.getAttribute("target"), null);

      const github = page.getByRole("link", { name: /GitHub/ });
      assert.equal(await github.getAttribute("href"), "https://github.com/PiotrZandecki");
      assert.equal(await github.getAttribute("target"), "_blank");
      assert.match(await github.getAttribute("rel") ?? "", /noreferrer/);

      const cv = page.getByRole("link", { name: /^CV/ });
      assert.equal(await cv.getAttribute("href"), locale.cv);
      assert.equal(await cv.getAttribute("target"), "_blank");
      assert.match(await cv.getAttribute("rel") ?? "", /noreferrer/);

      const footer = page.locator(".developer-footer");
      assert.equal(await footer.getByRole("link").nth(0).getAttribute("href"), locale.privacy);
      assert.equal(await footer.getByRole("link").nth(1).getAttribute("href"), locale.cookies);
      assert.equal(await footer.getByRole("link").nth(2).getAttribute("href"), locale.alternate);
      assert.match(await footer.textContent(), /© \d{4} Piotr Zandecki/);

      assert.equal(await page.getByText(/LinkedIn/i).count(), 0);
      assert.equal(await page.locator("#contact video, #contact picture, #contact img").count(), 0);
      assert.deepEqual(errors, []);
      await context.close();
    }

    for (const viewport of [
      { width: 1280, height: 800, mobile: false },
      { width: 1440, height: 900, mobile: false },
      { width: 1920, height: 1080, mobile: false },
      { width: 390, height: 844, mobile: true },
    ]) {
      const context = await browser.newContext({
        viewport,
        isMobile: viewport.mobile,
        hasTouch: viewport.mobile,
        reducedMotion: "no-preference",
      });
      const page = await context.newPage();
      const errors = observeErrors(page);
      await page.goto(hosted.origin, { waitUntil: "networkidle" });
      await page.locator("#contact").scrollIntoViewIfNeeded();
      await page.waitForTimeout(120);

      const geometry = await page.evaluate(() => {
        const contact = document.querySelector("#contact");
        const footer = document.querySelector(".developer-footer");
        if (!(contact instanceof HTMLElement) || !(footer instanceof HTMLElement)) throw new Error("Missing Developer Finale.");
        return {
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          minHeight: getComputedStyle(contact).minHeight,
          pageBottomGap: document.documentElement.scrollHeight - (contact.offsetTop + contact.offsetHeight),
          footerBottomGap: contact.getBoundingClientRect().bottom - footer.getBoundingClientRect().bottom,
          linkHeights: [...contact.querySelectorAll("a")].map((link) => link.getBoundingClientRect().height),
        };
      });

      assert.equal(geometry.overflow, 0, viewport.width + " horizontal overflow");
      assert.equal(geometry.minHeight, "0px", viewport.width + " content-driven height");
      assert.ok(Math.abs(geometry.pageBottomGap) <= 1, viewport.width + " page ending");
      assert.ok(geometry.footerBottomGap <= 40, viewport.width + " compact bottom safe area");
      if (viewport.mobile) assert.ok(geometry.linkHeights.every((height) => height >= 44), "Mobile touch targets");
      assert.deepEqual(errors, []);
      await context.close();
    }

    for (const viewport of [
      { width: 1440, height: 900, mobile: false },
      { width: 390, height: 844, mobile: true },
    ]) {
      const context = await browser.newContext({
        viewport,
        isMobile: viewport.mobile,
        hasTouch: viewport.mobile,
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      const errors = observeErrors(page);
      await page.goto(hosted.origin, { waitUntil: "networkidle" });
      const motion = await page.locator("#contact").evaluate((contact) => {
        const identity = contact.querySelector(".developer-finale__identity");
        const contactBlock = contact.querySelector(".developer-finale__contact");
        return {
          identityAnimation: getComputedStyle(identity).animationName,
          contactAnimation: getComputedStyle(contactBlock).animationName,
          identityTransform: getComputedStyle(identity).transform,
          media: contact.querySelectorAll("video, picture, img").length,
        };
      });
      assert.equal(motion.identityAnimation, "none");
      assert.equal(motion.contactAnimation, "none");
      assert.equal(motion.identityTransform, "none");
      assert.equal(motion.media, 0);
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally {
    await browser.close();
    await new Promise((resolve, reject) => hosted.server.close((error) => error ? reject(error) : resolve()));
  }
});
