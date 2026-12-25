mkdir -p pictures ~/films
node -e "require('electron')" || true
sqlite3 ~/Library/Application\ Support/com.apple.TCC/TCC.db "select client, auth_value from access where service = 'kTCCServiceMicrophone'"
system_profiler SPAudioDataType
hdiutil attach -nobrowse -readonly dist/*.dmg | tail -1
cp -R /Volumes/Undertow/Undertow.app /Applications/
cp -R node_modules/electron/dist/Electron.app /tmp/Renamed.app
plutil -replace CFBundleIdentifier -string in.dharun.probe /tmp/Renamed.app/Contents/Info.plist
codesign --force --deep --sign - /tmp/Renamed.app
F=/Applications/Undertow.app/Contents/Resources/ffmpeg/ffmpeg
$F -v error -f lavfi -i testsrc2=size=640x360:rate=25:duration=30 -f lavfi -i sine=duration=30 -pix_fmt yuv420p -c:v libx264 -c:a aac ~/films/film.mp4
mkdir -p ~/Library/Application\ Support/Undertow
echo '{"version":1,"settings":{"log":false,"careful":false},"records":[]}' > ~/Library/Application\ Support/Undertow/state.json
try() {
  echo "=== $1"
  local name=$1 from=$(date '+%Y-%m-%d %H:%M:%S'); shift
  "$@"
  sleep 22
  screencapture -x "pictures/$name.png"
  log show --start "$from" --style compact --predicate 'subsystem == "com.apple.TCC" AND eventMessage CONTAINS "Microphone"' | grep -E "PROMPT|RESULT|SUBJECT|ATTRIB|AUTHREQ" | cut -c1-420 | head -14
  pkill -f 'MacOS/(Electron|Undertow)' || true
  sleep 3
}
node .github/probe/apps.mjs
if [ "$(uname -m)" = x86_64 ]; then
  # No sender or tracker here, so the network question can wait behind.
  play() { open -a /Applications/Undertow.app ~/films/film.mp4 --args --remote-debugging-port=9333; }
  answer() { osascript -e "tell application \"System Events\" to click (first button of window 1 of process \"UserNotificationCenter\" whose name starts with \"$1\")"; }
  text() { osascript -e 'tell application "System Events" to get value of every static text of window 1 of process "UserNotificationCenter"'; }
  round() {
    play; sleep 15; text; node .github/probe/state.mjs "$1 before"
    answer "$1"; sleep 3; text; answer Allow; sleep 5; text; node .github/probe/state.mjs "$1 after"
    screencapture -x "pictures/$1-after.png"
    osascript -e 'tell application id "in.dharun.undertow" to quit'; sleep 6
    play; sleep 10; text; node .github/probe/state.mjs "$1 opened again"
    screencapture -x "pictures/$1-again.png"
    osascript -e 'tell application id "in.dharun.undertow" to quit'; sleep 6
  }
  round Don
  tccutil reset Microphone in.dharun.undertow
  round Allow
fi
