# Portfolio v3

Cinematic, bilingual portfolio for Piotr Zandecki.

## Local development

- `npm run dev` — start the local site
- `npm run lint` — lint the source
- `npm run typecheck` — validate TypeScript
- `npm run build` — create the static production export in `out/`
- `npm test` — build and run rendered-route checks

English is served at `/`; Polish is served at `/pl`. Localized Privacy and Cookies pages contain final factual production copy in both locale structures.

Future project recordings belong under `public/media/<project>/` and are described through typed media definitions in `content/projects.ts`. Capture tooling is intentionally not part of the production application.
