# Cinematic capture pipeline

This development-only Playwright tool records raw project footage for local evaluation. It does not import media into the production Portfolio.

## Setup

Install dependencies, then install only Playwright Chromium if it is not already available:

```powershell
npm.cmd install
npx.cmd playwright install chromium
```

## EMBER smoke captures

```powershell
npm.cmd run capture:ember
npm.cmd run capture:ember:mobile
```

## EMBER opening candidate

```powershell
npm.cmd run capture:ember:opening
```

This desktop-only experience capture starts recording as soon as the real EMBER intro is visible, waits for `[data-intro-overlay="true"]` to detach, captures the settled Hero poster, holds for one second, and scrolls over five seconds to `section#story.manifesto`. The capture-only `.intro__skip` selector hides the utility control without altering EMBER production code.

The default target is `https://ember.zandeckidev.pl`. Override it for a run with the public, non-secret `EMBER_BASE_URL` environment variable.

## EMBER frame-pacing diagnostics

```powershell
npm.cmd run capture:ember:diagnose
npm.cmd run capture:ember:diagnose:headed
```

The headless command writes `ember-opening-diagnostics.json`; the controlled headed comparison writes `ember-opening-diagnostics-headed.json`. Both preserve the opening choreography and record distinct diagnostic WebMs so `ember-opening-desktop.webm` remains unchanged. Reports summarize full-clip and phase-specific screencast delivery together with the scroll helper's independent `requestAnimationFrame` pacing. Headed mode changes only the Chromium window mode; it does not use external screen recording or include browser chrome in the viewport-only WebM.

If both realtime modes retain material screencast gaps, generate the scroll-only proof:

```powershell
npm.cmd run capture:ember:smooth-proof
```

This command waits for the authentic intro to finish but records only deterministic visual states from the settled Hero to `section#story.manifesto`. It renders 300 clean 1440×900 high-quality JPEG frames at an explicit 60 FPS timeline, advances Playwright's page clock by `1000 / 60` ms per frame, and encodes a five-second VP8 WebM with Playwright's already-installed development FFmpeg. JPEG is used because that compact bundled encoder includes an MJPEG decoder but no PNG decoder. Intermediate frames are removed after successful encoding unless `--keep-frames` is passed directly to the script. The proof remains development-only and is not merged with the realtime intro.

## EMBER final desktop capture master

```powershell
npm.cmd run capture:ember:final-desktop
```

This single command keeps one Playwright page session from the authentic intro through the settled Hero handoff. It captures realtime screencast JPEGs, normalizes them to 60 FPS through frame duplication only, anchors the final realtime tail to the exact handoff screenshot, renders the configured 300-frame `easeInOutCubic` scroll from the same page state, appends a 60-frame Manifesto hold, and performs one high-quality VP8 master encode. No optical-flow interpolation is used. The command creates `ember-opening-final-desktop.webm`, its settled-Hero WebP poster, a handoff reference, and a JSON assembly report outside `public/`; temporary frames and the intermediate realtime WebM are removed after successful assembly.

## EMBER final mobile capture master

```powershell
npm.cmd run capture:ember:final-mobile
```

Mobile runs the same single-session hybrid architecture against the real 390×844 responsive layout with mobile viewport/touch behavior. Live inspection confirmed `section#story.manifesto` remains the first narrative destination; its position is calculated per run with a mobile-specific 96px arrival offset rather than reusing the desktop pixel destination. The command creates distinct mobile WebM, poster, handoff reference, and JSON report files and cannot overwrite the desktop outputs.

Desktop uses 1440×900. Mobile uses 390×844. Each run replaces the deterministic WebM and matching WebP poster under `capture/output/ember/`.

The isolated browser context uses full motion, starts at `scrollY = 0`, waits for the page, fonts, and visible images, then records a short eased scroll between opening and closing holds. Browser chrome is absent because capture runs headlessly.

Native cursors are hidden with capture-session CSS. A shot may list real project-specific DOM cursor selectors in `hideSelectors`; the current EMBER page inspection found no custom DOM cursor, so none is configured. Playwright action annotations, chapters, overlays, and synthetic cursor effects are never enabled.

Everything under `capture/output/` is raw and local-only. Production footage is copied to `public/media/` only through a separate, deliberate promotion step.

## Z-TECH Showroom captures

The shared Showroom runner captures only the configured public concepts from `https://showroom.zandeckidev.pl`: The Roastery, Northline, and Velocity. It verifies the source identity before every command, forces `en-US`, records lightweight public-source drift evidence, and leaves independent WebM/WebP pairs under `capture/output/showroom/`.

```powershell
npm.cmd run capture:showroom:roastery:desktop
npm.cmd run capture:showroom:roastery:mobile
npm.cmd run capture:showroom:northline:desktop
npm.cmd run capture:showroom:northline:mobile
npm.cmd run capture:showroom:velocity:desktop
npm.cmd run capture:showroom:velocity:mobile
npm.cmd run capture:showroom
```

Roastery uses deterministic 60 FPS semantic scrolling, Northline combines a realtime Hero hold with deterministic 60 FPS scrolling, and Velocity records the real comparison input before normalizing delivered frames to a constant 60 FPS without optical-flow interpolation. The runner hides capture-only utility chrome and cursors without changing the public source. It never promotes Showroom media into `public/` or imports capture code into the production application.

Versioned corrections use separate `-v2` output names and never overwrite the original candidates. The corrections aggregate contains only Roastery and Velocity; it cannot regenerate the Northline production media.

```powershell
npm.cmd run capture:showroom:roastery:desktop:v2
npm.cmd run capture:showroom:roastery:mobile:v2
npm.cmd run capture:showroom:velocity:desktop:v2
npm.cmd run capture:showroom:velocity:mobile:v2
npm.cmd run capture:showroom:corrections
```

The v3 timing and cinematic-motion corrections remain isolated from every production asset. Roastery desktop preserves the v2 Hero-to-Story composition while extending the deterministic travel and arrival to 5.2 seconds. Velocity v3 coordinates a semantic, geometry-derived camera dolly with the authentic 58-to-76 range interaction in a fully deterministic 60 FPS render.

```powershell
npm.cmd run capture:showroom:roastery:desktop:v3
npm.cmd run capture:showroom:velocity:desktop:v3
npm.cmd run capture:showroom:velocity:mobile:v3
npm.cmd run capture:showroom:corrections:v3
```

The v3 aggregate contains exactly these three candidates. It cannot regenerate Northline, Roastery mobile v2, or any earlier Showroom output.

Roastery desktop v4 preserves the production Hero-to-Story composition and 5.2-second total while assigning the timing entirely as a 0.9-second Hero hold, 3.4-second deterministic scroll, and 0.9-second arrival hold.

```powershell
npm.cmd run capture:showroom:roastery:desktop:v4
```

## Desktop semantic endpoint convention

A desktop cinematic capture whose purpose is to reveal the next semantic section should use the semantic target as its compositional anchor and normally continue approximately `20vh` deeper when visual review shows that depth is required to establish the destination content fully. The endpoint extension is applied only after semantic target resolution, and deterministic scroll frames are increased in proportion to the additional travel so average camera speed remains stable.

Evaluate this convention per capture. `10vh` may already be sufficient. Do not apply `20vh` blindly to interaction-only clips, comparison modules, non-scroll footage, mobile captures, or any composition whose destination is already fully established.

The first desktop endpoint variant continues approximately `10vh` past the resolved semantic target. It reuses production Hero posters without regenerating them and does not replace production media:

```powershell
npm.cmd run capture:ember:desktop:plus10vh
npm.cmd run capture:showroom:roastery:desktop:v5
npm.cmd run capture:showroom:northline:desktop:v2
```

The deeper endpoint variant continues approximately `20vh` past the original semantic target while preserving the configured camera speed:

```powershell
npm.cmd run capture:ember:desktop:plus20vh
npm.cmd run capture:showroom:roastery:desktop:v6
npm.cmd run capture:showroom:northline:desktop:v3
```

The final endpoint variant adds an explicit `120px` to the deeper endpoint rather than another viewport-relative offset, while preserving deterministic camera speed:

```powershell
npm.cmd run capture:ember:desktop:final-endpoint
npm.cmd run capture:showroom:roastery:desktop:v7
npm.cmd run capture:showroom:northline:desktop:v4
```

## GREENHOUSE captures

The GREENHOUSE runner uses the public English routes at `https://greenhouse.zandeckidev.pl` and writes only to `capture/output/greenhouse/`. It records public-source drift evidence, verifies required Fern/Olive photography before rendering, and protects the EMBER and Showroom production-media hashes before and after each command.

```powershell
npm.cmd run capture:greenhouse:place:desktop
npm.cmd run capture:greenhouse:gallery:desktop
npm.cmd run capture:greenhouse:place:mobile
npm.cmd run capture:greenhouse
```

Desktop Place resolves the live `Choose your stay` heading at a 96px viewport offset and intentionally adds `+0px`; the usual desktop endpoint extension does not apply because the destination is already fully composed. Mobile Place resolves the live Olive House heading at 72px, then applies the configured `−440px` compositional offset so the exterior, location, heading, and opening description remain together. Its 300-frame scroll produces the slower 6.8-second total journey. Gallery is prepared from live `Filter by house` geometry, starts on Fern, and uses a real Olive filter click while Playwright's clock samples the native 180ms transition across a readable deterministic interval.

Final review assets are:

```text
capture/output/greenhouse/place/greenhouse-place-desktop.webm
capture/output/greenhouse/place/greenhouse-place-desktop.webp
capture/output/greenhouse/gallery/greenhouse-house-switch-desktop.webm
capture/output/greenhouse/gallery/greenhouse-house-switch-desktop.webp
capture/output/greenhouse/place/greenhouse-place-mobile.webm
capture/output/greenhouse/place/greenhouse-place-mobile.webp
```

Because capture uses a public deployment, every run must pass the GREENHOUSE identity/title/route gate. Stop on material layout drift rather than silently replacing the configured `+0px` or `−440px` composition rules.


## AURORA final captures

AURORA uses the authoritative public source at `https://aurora.zandeckidev.pl`. Every isolated run establishes the real English UI and light theme, dismisses the first-visit welcome overlay before recording, verifies source identity and geometry, and writes only to `capture/output/aurora/`.

```powershell
npm.cmd run capture:aurora:arrival:desktop
npm.cmd run capture:aurora:service:desktop
npm.cmd run capture:aurora:arrival:mobile
npm.cmd run capture:aurora:service:mobile
npm.cmd run capture:aurora
```

Arrival assets are written under `capture/output/aurora/arrival/`; service assets are written under `capture/output/aurora/service/`. Desktop and mobile targets are resolved independently: desktop arrival reaches Signature Glow at a 96px section offset, mobile arrival reaches the real treatment image at 96px, desktop service reaches Step 2 at 96px, and mobile service reaches Step 2 at 72px. All use a configured `+0px` additional offset.

Service captures may select only Warsaw and the real `Brows & lashes` service control. They must not select staff, dates, times, geolocation, contact data, or any submission action. Because the source is public, every run records timestamp, status, title, language/theme state, chunk identifiers, image readiness, and resolved geometry, then fails closed on material drift.
