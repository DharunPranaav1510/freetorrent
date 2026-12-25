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
try stock-sound open -n node_modules/electron/dist/Electron.app --args "$PWD/.github/probe/probe.cjs" sound
try renamed-sound open -n /tmp/Renamed.app --args "$PWD/.github/probe/probe.cjs" sound
try undertow-film open -a /Applications/Undertow.app ~/films/film.mp4
cat /tmp/probe.txt
