# More screens, with a player already set up: About shows the version the app hands the screens, Courses shows
# the list coming from the server, and the scan screen shows its frame.
for shot in "about /#/about" "courses /#/courses" "scan /#/scan" "home /"; do
  set -- $shot
  xcrun simctl terminate "$ID" "$BUNDLE" || true
  xcrun simctl launch "$ID" "$BUNDLE" -seed -page "$2"
  sleep 7
  xcrun simctl io "$ID" screenshot "shots/$1.png"
done
