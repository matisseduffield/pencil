# More screens, with a player already set up: About shows the version the app hands the screens, Courses shows
# the list coming from the server, and the scan screen shows its frame. `-probe` (debug builds only) has the app
# write down what its page can reach, which is kept beside the pictures.
for shot in "about /#/about" "scan /#/scan" "home /" "choose /#/play" "courses /#/courses"; do
  set -- $shot
  xcrun simctl terminate "$ID" "$BUNDLE" || true
  xcrun simctl launch "$ID" "$BUNDLE" -seed -probe -page "$2"
  sleep 9
  xcrun simctl io "$ID" screenshot "shots/$1.png"
done
sleep 4
cp "$(xcrun simctl get_app_container "$ID" "$BUNDLE" data)/Documents/probe.txt" shots/probe.txt || true
