# Pictures of every screen of the watch app, on a watch simulator that is already started ($ID) and has the
# app on it. A debug build takes a made-up round from its launch arguments (`-demo`, Watch/Store.swift), so
# no phone is needed beside it. Each picture is kept in shots/ and printed to the log as "SHOT <name> <base64>".
BUNDLE=com.matisseduffield.pencil.watchkitapp
mkdir -p shots
shot() {
  name="$1"; shift
  xcrun simctl terminate "$ID" "$BUNDLE" 2>/dev/null || true
  xcrun simctl launch "$ID" "$BUNDLE" "$@"
  sleep 7
  xcrun simctl io "$ID" screenshot "shots/$name.png"
  echo "SHOT $name.png $(base64 -i "shots/$name.png" | tr -d '\n')"
}
# SET=small: a few screens again on the smallest watch, where the clock leaves the least room.
if [ "${SET:-all}" = small ]; then
  shot small-1-four     -demo four -hole 11
  shot small-2-pick     -demo group -hole 11 -pick 0
  shot small-3-alone    -demo solo -hole 6 -scored 1
  shot small-4-finish   -demo four -hole 18
  shot small-5-saved    -demo last -saved
  shot small-6-no-round -demo none
  exit 0
fi
shot 01-new-hole     -demo group -hole 6
shot 02-pick-a-score -demo group -hole 6 -pick 0
shot 03-one-in       -demo group -hole 6 -scored 1
shot 04-all-in       -demo group -hole 6 -scored 3
shot 05-next-hole    -demo group -hole 7 -scored 3
shot 06-alone        -demo solo -hole 6
shot 07-alone-scored -demo solo -hole 6 -scored 1
shot 08-four         -demo four -hole 11
shot 09-finish       -demo last -hole 18
shot 10-saved        -demo last -saved
shot 11-no-round     -demo none
shot 12-finish-four  -demo four -hole 18
