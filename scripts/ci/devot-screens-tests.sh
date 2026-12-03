#!/bin/sh
# CI helper: runs the native screens' tests (src-tauri/apple/DevotScreens) on an iPhone simulator.
# UIKit needs an app with a window scene, so XcodeGen makes a test project with an empty host app
# from TestHost/project.yml; the project is generated here and never committed.
# The simulator is scripts/ci/iphone-simulator.ts's pick; DEVOT_SCREENS_SIMULATOR, or DEVOT_SIMULATOR,
# picks one by UDID instead.
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root/src-tauri/apple/DevotScreens/TestHost"
xcodegen generate --quiet
device=${DEVOT_SCREENS_SIMULATOR:-${DEVOT_SIMULATOR:-$(xcrun simctl list devices available --json |
  node "$root/scripts/ci/iphone-simulator.ts")}}
# CI boots the simulator early, in the background; this waits for it, or boots it.
sh "$root/scripts/ci/iphone-simulator-ready.sh" "$device"
log=$(mktemp)
status=0
# A test that fails once is run again, so a one-off stall on a loaded runner does not fail the job;
# a test that fails twice does.
# DEVOT_COMPILATION_CACHE names a folder CI keeps between runs: Xcode's compilation cache, keyed by
# each compile's inputs, so a fresh checkout reuses what an earlier run compiled.
set --
if [ -n "${DEVOT_COMPILATION_CACHE:-}" ]; then
  set -- COMPILATION_CACHE_ENABLE_CACHING=YES COMPILATION_CACHE_CAS_PATH="$DEVOT_COMPILATION_CACHE"
fi
xcodebuild test -project DevotScreensTests.xcodeproj -scheme DevotScreensTests \
  -destination "id=$device" -retry-tests-on-failure -test-iterations 2 "$@" >"$log" 2>&1 || status=$?
grep -E "^Build (Succeeded|Failed)|compilation cache|cache hit" "$log" | tail -n 5 || true
grep -E "^Test Case|error: |\*\* TEST|Executed [0-9]+ test" "$log" || tail -n 60 "$log"
# A failed run with no failed test (an exit 65 after 409 passes) said why only in the rest of the log.
[ "$status" -eq 0 ] || tail -n 80 "$log"
# A green run whose log still has a failed test passed it on the retry: listed so it is fixed.
if [ "$status" -eq 0 ]; then
  sed -n "s/^Test Case '-\[\(.*\)\]' failed.*/\1/p" "$log" | sort -u | while read -r test; do
    echo "::warning title=Flaky screens test::$test"
    [ -n "${GITHUB_STEP_SUMMARY:-}" ] && echo "- Flaky (passed on retry): $test" >>"$GITHUB_STEP_SUMMARY"
  done
fi
rm -f "$log"
exit "$status"
