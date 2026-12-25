# How long Undertow takes to ask its first question from a disk image, and what
# the icon service is doing meanwhile.
mkdir -p pictures
hdiutil attach -nobrowse -readonly dist/*.dmg | tail -1
A=/Volumes/Undertow/Undertow.app
if [ "$1" != as-is ]; then
  mkdir /tmp/v; cp -R $A /tmp/v/Undertow.app; R=/tmp/v/Undertow.app/Contents
  rm $R/Resources/Assets.car; plutil -remove CFBundleIconName $R/Info.plist
  [ "$1" = stock ] && cp /System/Applications/Calculator.app/Contents/Resources/*.icns "$R/Resources/$(plutil -extract CFBundleIconFile raw $R/Info.plist)" 
  codesign --force --deep --sign - --preserve-metadata=entitlements /tmp/v/Undertow.app
  hdiutil create -quiet -volname Variant -srcfolder /tmp/v -format UDZO /tmp/v.dmg
  hdiutil detach -quiet /Volumes/Undertow
  hdiutil attach -nobrowse -readonly /tmp/v.dmg | tail -1
  A=/Volumes/Variant/Undertow.app
fi
icon() { osascript -l JavaScript -e 'ObjC.import("AppKit"); $.NSWorkspace.sharedWorkspace.iconForFile("'"$1"'").size.width'; }
echo "Safari icon"; time icon /Applications/Safari.app
uptime
from=$(date +%s); open $A
for i in $(seq 1 60); do
  n=$(osascript -e 'tell application "System Events" to count windows of process "Undertow"' 2>/dev/null)
  if [ "${n:-0}" != 0 ]; then echo "=== $1: the question after $(( $(date +%s) - from )) seconds"; break; fi
  if [ $i = 12 ] || [ $i = 40 ]; then
    uptime; ps -Aro pid,pcpu,etime,comm | head -12
    for p in iconservicesagent iconservicesd; do
      for id in $(pgrep -x $p); do echo "--- $p $id"; sudo sample $id 2 2>/dev/null | sed -n '/Call graph/,/Total number/p' | cut -c1-170 | head -90; done
    done
  fi
  sleep 4
done
screencapture -x pictures/end.png
