import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

const productionMediaBaseline = JSON.parse(
  await readFile(new URL("./fixtures/production-media-sha256.json", import.meta.url), "utf8"),
);

const siteIconBaseline = {
  ico: {
    bytes: 16870,
    sha256: "5424a18f4b07758a3d7a1033f2258d63ff666171a01182323833774dd1399d3a",
  },
  svg: {
    bytes: 505,
    sha256: "d31b5ff1cefa3b6dd3150a300abee595a77f70252a425816b735c67a598707b3",
  },
};

async function readRoute(path) {
  if (path === "/robots.txt" || path === "/sitemap.xml") {
    return readFile(new URL(`../out${path}`, import.meta.url), "utf8");
  }

  if (path === "/") {
    return readFile(new URL("../out/index.html", import.meta.url), "utf8");
  }

  const route = path.replace(/^\//, "");
  const candidates = [
    new URL(`../out/${route}.html`, import.meta.url),
    new URL(`../out/${route}/index.html`, import.meta.url),
  ];

  for (const candidate of candidates) {
    try {
      return await readFile(candidate, "utf8");
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }

  throw new Error(`No static export found for ${path}`);
}

async function fileIntegrity(path) {
  const bytes = await readFile(new URL(path, import.meta.url));
  return {
    bytes: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

async function assertProductionMedia(chapter, productionPaths) {
  for (const production of productionPaths) {
    const relativePath = `media/${chapter}/${production}`;
    const expected = productionMediaBaseline[relativePath];
    assert.ok(expected, `Missing integrity baseline for ${relativePath}`);

    const publicIntegrity = await fileIntegrity(`../public/${relativePath}`);
    const exportIntegrity = await fileIntegrity(`../out/${relativePath}`);
    assert.deepEqual(publicIntegrity, expected, `${production} public baseline`);
    assert.deepEqual(exportIntegrity, expected, `${production} static export baseline`);
  }
}

async function readTextTree(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const contents = [];
  for (const entry of entries) {
    const path = new URL(entry.name + (entry.isDirectory() ? "/" : ""), directory);
    if (entry.isDirectory()) contents.push(await readTextTree(path));
    else if (/\.(?:css|html|js)$/i.test(entry.name)) contents.push(await readFile(path, "utf8"));
  }
  return contents.join("\n");
}

test("exports the English cinematic opening", async () => {
  const html = await readRoute("/");
  assert.match(html, /<html[^>]*lang="en"/i);
  assert.match(html, /<title>Piotr Zandecki — Frontend Developer<\/title>/i);
  assert.match(html, /Piotr/);
  assert.match(html, /Zandecki/);
  assert.match(html, /Ember/);
  assert.match(html, /Engineering/);
  const video = html.match(/<video[^>]*class="project-media__video"[^>]*>/i)?.[0];
  assert.ok(video, "EMBER video element should be rendered");
  assert.match(video, /muted=""/i);
  assert.match(video, /playsinline=""/i);
  assert.match(video, /preload="none"/i);
  assert.match(video, /aria-hidden="true"/i);
  assert.match(video, /tabindex="-1"/i);
  assert.doesNotMatch(video, /\s(?:src|controls|autoplay|loop)=/i);
  assert.match(html, /ember-opening-final-desktop\.webp/);
  assert.match(html, /ember-opening-final-mobile\.webp/);
  assert.doesNotMatch(html, /vinext|development-preview|react-loading-skeleton/i);
});

test("exports the Polish route with a Polish document language", async () => {
  const html = await readRoute("/pl");
  assert.match(html, /<html[^>]*lang="pl"/i);
  assert.match(html, /Inżynieria/);
  assert.match(html, /Warszawa/);
  assert.match(html, /Przejdź do pierwszego projektu/);
});

test("exports final factual legal routes without consent theatre", async () => {
  const routes = [
    ["/privacy", "About this site", "hosting and network infrastructure"],
    ["/cookies", "Portfolio cookies", "does not require a cookie consent banner"],
    ["/pl/privacy", "O witrynie", "Infrastruktura hostingowa i sieciowa"],
    ["/pl/cookies", "Cookies w Portfolio", "nie wymagają banera zgody"],
  ];

  for (const [path, heading, statement] of routes) {
    const html = await readRoute(path);
    assert.match(html, /<main/i, path);
    assert.match(html, new RegExp(heading));
    assert.match(html, new RegExp(statement));
    assert.match(html, /mailto:p\.zandecki24@gmail\.com/i);
    assert.doesNotMatch(html, /will be published|foundation|LegalPlaceholder/i);
    assert.doesNotMatch(html, /google-analytics|gtag\(|mixpanel|cookie banner/i);
  }
});

test("exports production metadata and a branded noindex 404", async () => {
  const english = await readRoute("/");
  const polish = await readRoute("/pl");
  const notFound = await readRoute("/404");

  assert.match(english, /<link rel="canonical" href="https:\/\/zandeckidev\.pl"/i);
  assert.match(english, /hrefLang="x-default" href="https:\/\/zandeckidev\.pl"/i);
  assert.match(polish, /<title>Piotr Zandecki — Frontend Developer<\/title>/i);
  assert.doesNotMatch(polish, /Frontend Developer — Piotr Zandecki<\/title>/i);
  assert.match(polish, /<link rel="canonical" href="https:\/\/zandeckidev\.pl\/pl"/i);

  assert.match(notFound, /<html[^>]*lang="en"/i);
  assert.match(notFound, /Page not found — Piotr Zandecki/);
  assert.match(notFound, /This route ends here\./);
  assert.match(notFound, /name="robots" content="noindex"/i);
  assert.match(notFound, /href="\/pl"/i);
  assert.doesNotMatch(notFound, /<video|<picture|\.webm/i);
});

test("exports robots and sitemap discovery files", async () => {
  const robots = await readRoute("/robots.txt");
  assert.match(robots, /Sitemap: https:\/\/zandeckidev\.pl\/sitemap\.xml/);

  const sitemap = await readRoute("/sitemap.xml");
  assert.match(sitemap, /https:\/\/zandeckidev\.pl\/pl/);
  assert.match(sitemap, /https:\/\/zandeckidev\.pl\/privacy/);
});

test("exports verified site icons on every document route", async () => {
  assert.deepEqual(await fileIntegrity("../app/favicon.ico"), siteIconBaseline.ico);
  assert.deepEqual(await fileIntegrity("../app/icon.svg"), siteIconBaseline.svg);
  assert.deepEqual(await fileIntegrity("../out/favicon.ico"), siteIconBaseline.ico);
  assert.deepEqual(await fileIntegrity("../out/icon.svg"), siteIconBaseline.svg);

  for (const path of ["/", "/pl", "/privacy", "/pl/privacy", "/cookies", "/pl/cookies", "/404"]) {
    const html = await readRoute(path);
    assert.match(
      html,
      /<link rel="icon" href="\/favicon\.ico\?favicon\.[^"]+\.ico" sizes="256x256" type="image\/x-icon"\/>/i,
      path,
    );
    assert.match(
      html,
      /<link rel="icon" href="\/icon\.svg\?icon\.[^"]+\.svg" sizes="any" type="image\/svg\+xml"\/>/i,
      path,
    );
  }
});

test("ships only byte-identical approved EMBER production media", async () => {
  const productionMedia = [
    "ember-opening-final-desktop.webm",
    "ember-opening-final-desktop.webp",
    "ember-opening-final-mobile.webm",
    "ember-opening-final-mobile.webp",
  ];

  await assertProductionMedia("ember", productionMedia);

  const output = await readTextTree(new URL("../out/", import.meta.url));
  for (const production of productionMedia) assert.match(output, new RegExp(`/media/ember/${production.replaceAll(".", "\\.")}`));
  assert.doesNotMatch(output, /capture\/output\/ember/i);
  assert.match(output, /prefers-reduced-motion:\s*reduce/);
  assert.match(output, /project-media\[data-media-state=.?static.?\]/);
});

test("exports the localized three-stage Showroom chapter without eager video sources", async () => {
  const english = await readRoute("/");
  const polish = await readRoute("/pl");
  for (const [html, localizedDescriptor] of [[english, "Different industries"], [polish, "Różne branże"]]) {
    assert.match(html, /SHOWROOM/);
    assert.doesNotMatch(html, /Z-TECH SHOWROOM/);
    assert.match(html, /THE ROASTERY/);
    assert.match(html, /NORTHLINE/);
    assert.match(html, /VELOCITY/);
    assert.match(html, new RegExp(localizedDescriptor));
    assert.ok(html.indexOf("THE ROASTERY") < html.indexOf("NORTHLINE"));
    assert.ok(html.indexOf("NORTHLINE") < html.indexOf("VELOCITY"));
    assert.doesNotMatch(html, /NOVA Systems|Arden & Cole|Surface Lab|EIGHTEEN VISUAL LANGUAGES/i);

    const videos = [...html.matchAll(/<video[^>]*data-showroom-video="[^"]+"[^>]*>/gi)].map((match) => match[0]);
    assert.equal(videos.length, 3);
    for (const video of videos) {
      assert.match(video, /preload="none"/i);
      assert.match(video, /aria-hidden="true"/i);
      assert.match(video, /tabindex="-1"/i);
      assert.doesNotMatch(video, /\s(?:src|controls|autoplay|loop)=/i);
    }
  }

  for (const path of [
    "/media/showroom/roastery/roastery-desktop.webp",
    "/media/showroom/roastery/roastery-mobile.webp",
    "/media/showroom/northline/northline-desktop.webp",
    "/media/showroom/northline/northline-mobile.webp",
    "/media/showroom/velocity/velocity-desktop.webp",
    "/media/showroom/velocity/velocity-mobile.webp",
  ]) assert.match(english, new RegExp(path.replaceAll(".", "\\.")));
});

test("ships only byte-identical approved Showroom production media", async () => {
  const productionMedia = [
    "roastery/roastery-desktop.webm",
    "roastery/roastery-desktop.webp",
    "roastery/roastery-mobile.webm",
    "roastery/roastery-mobile.webp",
    "northline/northline-desktop.webm",
    "northline/northline-desktop.webp",
    "northline/northline-mobile.webm",
    "northline/northline-mobile.webp",
    "velocity/velocity-desktop.webm",
    "velocity/velocity-desktop.webp",
    "velocity/velocity-mobile.webm",
    "velocity/velocity-mobile.webp",
  ];

  await assertProductionMedia("showroom", productionMedia);

  const output = await readTextTree(new URL("../out/", import.meta.url));
  assert.doesNotMatch(output, /capture\/output\/showroom/i);
  assert.match(output, /showroom-media__video/);
  assert.match(output, /prefers-reduced-motion:\s*reduce/);
  assert.match(output, /showroom-media__video\s*\{\s*display:\s*none/i);
});

test("exports the localized GREENHOUSE chapter without eager video sources", async () => {
  const english = await readRoute("/");
  const polish = await readRoute("/pl");

  for (const [html, localizedPlace, localizedQuality] of [
    [english, "PLACE", "Multilingual experience"],
    [polish, "MIEJSCE", "Wielojęzyczne doświadczenie"],
  ]) {
    assert.match(html, /greenhouse__chapter[^>]*>03/i);
    assert.match(html, /General Santos City/);
    assert.match(html, /GREENHOUSE/);
    assert.match(html, /Fern House/);
    assert.match(html, /Olive House/);
    assert.match(html, new RegExp(localizedPlace));
    assert.match(html, new RegExp(localizedQuality));

    const videos = [...html.matchAll(/<video[^>]*data-greenhouse-video="[^"]+"[^>]*>/gi)].map((match) => match[0]);
    assert.equal(videos.length, 2);
    for (const video of videos) {
      assert.match(video, /preload="none"/i);
      assert.match(video, /muted=""/i);
      assert.match(video, /playsinline=""/i);
      assert.match(video, /aria-hidden="true"/i);
      assert.match(video, /tabindex="-1"/i);
      assert.doesNotMatch(video, /\s(?:src|controls|autoplay|loop)=/i);
    }
  }

  assert.match(english, /\/media\/greenhouse\/place\/place-desktop\.webp/);
  assert.match(english, /\/media\/greenhouse\/place\/place-mobile\.webp/);
  assert.ok(english.indexOf("GREENHOUSE") < english.indexOf("AURORA"), "AURORA should follow GREENHOUSE");
});

test("ships exactly six byte-identical approved GREENHOUSE assets", async () => {
  const productionMedia = [
    "place/place-desktop.webm",
    "place/place-desktop.webp",
    "place/place-mobile.webm",
    "place/place-mobile.webp",
    "gallery/gallery-desktop.webm",
    "gallery/gallery-desktop.webp",
  ];

  await assertProductionMedia("greenhouse", productionMedia);

  const exported = [
    ...(await readdir(new URL("../out/media/greenhouse/place/", import.meta.url))).map((name) => `place/${name}`),
    ...(await readdir(new URL("../out/media/greenhouse/gallery/", import.meta.url))).map((name) => `gallery/${name}`),
  ].sort();
  assert.deepEqual(exported, productionMedia.sort());

  const output = await readTextTree(new URL("../out/", import.meta.url));
  assert.doesNotMatch(output, /capture\/output\/greenhouse/i);
  assert.match(output, /greenhouse-media__video/);
  assert.match(output, /prefers-reduced-motion:\s*reduce/);
});


test("exports the localized two-stage AURORA finale without eager video sources", async () => {
  const english = await readRoute("/");
  const polish = await readRoute("/pl");

  for (const [html, localizedCategory, localizedFinale] of [
    [english, "Beauty Studio / Service Experience", "SELECTED MAIN WORK / 01—04"],
    [polish, "Studio urody / Doświadczenie usługowe", "WYBRANE GŁÓWNE PROJEKTY / 01—04"],
  ]) {
    assert.match(html, /data-aurora-stage="arrival"/);
    assert.match(html, /data-aurora-stage="service"/);
    assert.match(html, /AURORA/);
    assert.match(html, /Signature Glow/);
    assert.match(html, /Service Experience|Doświadczenie usługowe/);
    assert.match(html, new RegExp(localizedCategory));
    assert.match(html, new RegExp(localizedFinale));
    assert.ok(html.indexOf("GREENHOUSE") < html.indexOf("AURORA"));
    assert.ok(html.indexOf("Signature Glow") < html.indexOf("data-main-work-finale"));

    const videos = [...html.matchAll(/<video[^>]*data-aurora-video="[^"]+"[^>]*>/gi)].map((match) => match[0]);
    assert.equal(videos.length, 2);
    for (const video of videos) {
      assert.match(video, /preload="none"/i);
      assert.match(video, /muted=""/i);
      assert.match(video, /playsinline=""/i);
      assert.match(video, /aria-hidden="true"/i);
      assert.match(video, /tabindex="-1"/i);
      assert.doesNotMatch(video, /\s(?:src|controls|autoplay|loop)=/i);
    }
    assert.doesNotMatch(html, /VANTA|VEIL|VELUNE/i);
  }

  for (const path of [
    "/media/aurora/arrival/arrival-desktop.webp",
    "/media/aurora/arrival/arrival-mobile.webp",
    "/media/aurora/service/service-desktop.webp",
    "/media/aurora/service/service-mobile.webp",
  ]) assert.match(english, new RegExp(path.replaceAll(".", "\\.")));
});

test("ships exactly eight byte-identical approved AURORA assets", async () => {
  const productionMedia = [
    "arrival/arrival-desktop.webm",
    "arrival/arrival-desktop.webp",
    "arrival/arrival-mobile.webm",
    "arrival/arrival-mobile.webp",
    "service/service-desktop.webm",
    "service/service-desktop.webp",
    "service/service-mobile.webm",
    "service/service-mobile.webp",
  ];

  await assertProductionMedia("aurora", productionMedia);

  const exported = [
    ...(await readdir(new URL("../out/media/aurora/arrival/", import.meta.url))).map((name) => `arrival/${name}`),
    ...(await readdir(new URL("../out/media/aurora/service/", import.meta.url))).map((name) => `service/${name}`),
  ].sort();
  assert.deepEqual(exported, productionMedia.sort());

  const output = await readTextTree(new URL("../out/", import.meta.url));
  assert.doesNotMatch(output, /capture\/output\/aurora/i);
  assert.match(output, /aurora-media__video/);
  assert.match(output, /prefers-reduced-motion:\s*reduce/);
});

test("exports the localized Developer Finale and compact footer", async () => {
  const english = await readRoute("/");
  const polish = await readRoute("/pl");

  assert.match(english, /id="contact"/i);
  assert.match(english, /id="developer-title"[^>]*>PIOTR ZANDECKI</i);
  assert.match(english, /I build expressive frontend interfaces with clear structure and considered interaction\./);
  assert.match(english, /LET’S CONNECT/);
  assert.match(english, /EMAIL PIOTR/);
  assert.match(english, /THE PROJECTS END HERE\. THE MAKER REMAINS\./);
  assert.match(english, /href="mailto:p\.zandecki24@gmail\.com"/i);
  assert.match(english, /href="https:\/\/github\.com\/PiotrZandecki"/i);
  assert.match(english, /href="https:\/\/cv\.zandeckidev\.pl\/en"/i);
  assert.match(english, /href="\/privacy"/i);
  assert.match(english, /href="\/cookies"/i);
  assert.match(english, /href="\/pl"/i);

  assert.match(polish, /Tworzę wyraziste interfejsy frontendowe o czytelnej strukturze i przemyślanej interakcji\./);
  assert.match(polish, /POROZMAWIAJMY/);
  assert.match(polish, /NAPISZ DO PIOTRA/);
  assert.match(polish, /PROJEKTY KOŃCZĄ SIĘ TUTAJ\. POZOSTAJE ICH AUTOR\./);
  assert.match(polish, /href="https:\/\/cv\.zandeckidev\.pl\/pl"/i);
  assert.match(polish, /href="\/pl\/privacy"/i);
  assert.match(polish, /href="\/pl\/cookies"/i);

  for (const html of [english, polish]) {
    assert.ok(html.indexOf("data-main-work-finale") < html.indexOf('id="contact"'));
    assert.doesNotMatch(html, /Further selected work continues|Dalsze wybrane realizacje|LinkedIn|VANTA|VEIL|VELUNE/i);
    assert.doesNotMatch(html, /href="(?:#|)"/i);
    assert.match(html, /"sameAs":\["https:\/\/github\.com\/PiotrZandecki"\]/);
  }
});
