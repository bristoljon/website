#!/bin/sh
# Build Contour Maker (apps/contours) and copy it into static/projects/contours/,
# where the site serves it. Commit the result and deploy as usual.
#
#   npm run sync:contours
set -e

APP=apps/contours
DEST=static/projects/contours

[ -d "$APP/node_modules" ] || npm --prefix "$APP" ci
npm --prefix "$APP" run build

grep -q 'rel="canonical"' "$APP/dist/index.html" || {
  echo "$APP/dist/index.html has no canonical tag; check $APP/index.html" >&2
  exit 1
}

rsync -a --delete "$APP/dist/" "$DEST/"
echo "Copied $APP/dist to $DEST"
