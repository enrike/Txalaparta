#!/bin/sh
# Copies the web app to a folder for a static web server (e.g. the gh-pages branch), with
# every script URL stamped with the commit, so browsers do not mix cached old files with
# new ones after an update.
# Usage: sh web/publish.sh /path/to/site
set -e
cd "$(dirname "$0")"
out="$1"; v=$(git rev-parse --short HEAD)
mkdir -p "$out/app" "$out/engine" "$out/audio" "$out/sounds"
cp app/app.js app/views.js app/i18n.js app/calibrate.js app/ixi_logo.gif app/manifest.webmanifest "$out/app/"
mkdir -p "$out/app/icons"; cp app/icons/*.png app/icons/icon.svg "$out/app/icons/"
sed "s|^const V = 'dev';|const V = '$v';|" app/sw.js > "$out/app/sw.js"   # a new cache for every publication
cp engine/*.js "$out/engine/"
cp audio/detector-worklet.js "$out/audio/"
rm -rf "$out/sounds/0salazar4-mp3"; cp -r sounds/0salazar4-mp3 "$out/sounds/"
sed -e "s|\(<script src=\"[^\"]*\.js\)\"|\1?v=$v\"|g" \
    -e "s|<script src=\"i18n.js|<script>window.TXALA_V = '$v';</script>\n<script src=\"i18n.js|" app/index.html > "$out/app/index.html"
echo "published $v to $out"
