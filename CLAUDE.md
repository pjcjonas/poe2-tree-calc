# TOOLS_poe2_tree_calc

A static web app (vanilla ES modules, no build step) for the PoE2 passive tree plus an attack DPS calculator. See README.md.

- Data comes from the sibling project `GAME_poe2_skilltree_export` (its CLAUDE.md documents the schema). Regenerate with `python scripts/build_data.py`. Don't hand-edit `web/data/tree.json` or `web/assets/`.
- Serve with `python scripts/serve.py`. It sets `Cache-Control: no-cache`; plain `http.server` lets Chrome keep stale modules.
- Run `node tests/calc_test.mjs` and `node tests/build_test.mjs` after changing `calc.js`, `parse.js` or `build.js`. Use `node tests/parse_coverage.mjs --show <stat>` to review parser output.
- `window.__app` = `{view, build, tree, S}` in the browser console, for debugging.
- Weapon bases and mod tiers were scraped from poe2db 1.0 preview pages on 2026-12-11. Caster weapon mods there still looked pre-1.0 (spell levels as suffixes); martial mods matched.
