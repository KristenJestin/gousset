#!/usr/bin/env bash
# Makes the README's screenshots (docs/images/*.png, #581): the built app on a throwaway database,
# the demonstration user of `packages/auth/src/demo.ts` filled with the invented data of
# `packages/fixture`, each screen captured headless by Playwright's Chromium, in dark mode at
# 1440 x 900, never in a window. The scene is `apps/e2e/captures/readme.capture.ts`, on the
# end-to-end harness (apps/e2e/README.md): every day is fixed, so a second run draws the same
# pictures. Each screen is drawn in English into docs/images and in French into docs/images/fr,
# and a real MCP client's review of the month is drawn as agent.png in both (#585);
# docs/images/README.md lists them. It also renders the social preview, brand/social-preview.svg,
# to brand/png/social-preview.png (1280 x 640).
#
#   tools/readme-captures/run.sh [<out folder> [<preview folder>]]   # docs/images and brand/png
#
# Needs: `pnpm build` done, Playwright's Chromium installed
# (`pnpm --filter @gousset/e2e exec playwright install chromium`), and a Postgres 18 server the
# harness may create and drop `gousset_e2e_*` databases on, named by DATABASE_URL (or
# E2E_DATABASE_URL), as a superuser: `pnpm db:start` gives one where Docker runs, which the harness
# finds without a variable. Nothing else of the server is touched.
#
# CI's `readme-captures` workflow runs it twice, in the official Playwright image (the fonts render
# as packages/ui's references do), compares the two runs and keeps the pictures as an artifact.
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
out=${1:-$root/docs/images}
preview=${2:-$root/brand/png}

if [ ! -f "$root/apps/web/.output/server/index.mjs" ]; then
  echo "readme-captures: the app is not built; run \`pnpm build\` first." >&2
  exit 1
fi

mkdir -p "$out" "$preview"
out=$(cd "$out" && pwd)
preview=$(cd "$preview" && pwd)

cd "$root/apps/e2e"
README_CAPTURES_OUT=$out README_PREVIEW_OUT=$preview exec pnpm exec playwright test --config captures.config.ts
