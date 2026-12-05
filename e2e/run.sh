#!/usr/bin/env bash
# Runs the browser test on a temporary Gerrit site.
# Environment: GERRIT_VERSION (default 3.15.0), JAVA (default java),
# CHROME (default /usr/bin/chromium-browser), WORK (default e2e/.work).
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT=$PWD
GERRIT_VERSION=${GERRIT_VERSION:-3.15.0}
JAVA=${JAVA:-java}
WORK=$(realpath -m "${WORK:-e2e/.work}")
PORT=8089
WAR=$WORK/gerrit-$GERRIT_VERSION.war
SITE=$WORK/site-$GERRIT_VERSION

npm run build
rm -rf "$WORK/screenshots"
mkdir -p "$WORK/screenshots"
if [ ! -f "$WAR" ]; then
  curl -sfo "$WAR" "https://gerrit-releases.storage.googleapis.com/gerrit-$GERRIT_VERSION.war"
fi

# A new site for each run, so that the test data starts empty.
rm -rf "$SITE"
# JGit reads the git configuration of the user, and fails on values that
# it does not know (merge.conflictStyle=zdiff3). Give Gerrit an empty home.
mkdir -p "$WORK/home"
export GIT_CONFIG_NOSYSTEM=1 XDG_CONFIG_HOME="$WORK/home/.config"
JAVA_HOME_OPT=-Duser.home="$WORK/home"
# Gerrit unpacks the war file in ./tmp, so run it from the work directory.
cd "$WORK"
"$JAVA" "$JAVA_HOME_OPT" -jar "$WAR" init --batch --dev --no-auto-start -d "$SITE" >"$WORK/init.log" 2>&1
git config -f "$SITE/etc/gerrit.config" httpd.listenUrl "http://localhost:$PORT/"
git config -f "$SITE/etc/gerrit.config" gerrit.canonicalWebUrl "http://localhost:$PORT/"
git config -f "$SITE/etc/gerrit.config" sshd.listenAddress off
cp "$ROOT/dist/renderer-diff.js" "$SITE/plugins/"
mkdir -p "$SITE/static"
cp "$ROOT/dist/mermaid.min.js" "$SITE/static/"

"$JAVA" "$JAVA_HOME_OPT" -jar "$WAR" daemon -d "$SITE" --console-log >"$WORK/gerrit.log" 2>&1 &
GERRIT_PID=$!
trap 'kill $GERRIT_PID' EXIT
curl -sf --noproxy localhost --retry 60 --retry-connrefused --retry-delay 2 \
  -o /dev/null "http://localhost:$PORT/config/server/version"

cd "$ROOT"
node e2e/test.mjs "http://localhost:$PORT" "$WORK/screenshots"
