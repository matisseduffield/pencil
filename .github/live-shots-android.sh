set -x
P=com.matisseduffield.pencil
mkdir -p shots
sleep 60
adb install -r app/build/outputs/apk/play/debug/app-play-debug.apk
adb shell pm grant $P android.permission.POST_NOTIFICATIONS
adb shell settings put secure lock_screen_show_notifications 1
adb shell settings put secure lock_screen_allow_private_notifications 1
adb shell settings put global sysui_demo_allowed 1
adb shell am broadcast -a com.android.systemui.demo -e command enter
adb shell am broadcast -a com.android.systemui.demo -e command clock -e hhmm 0941
adb shell am broadcast -a com.android.systemui.demo -e command battery -e level 100 -e plugged false
adb shell am broadcast -a com.android.systemui.demo -e command network -e wifi show -e level 4
adb shell am broadcast -a com.android.systemui.demo -e command notifications -e visible false
adb shell cmd notification cancel_all android 2>/dev/null || true
adb shell am start -n $P/.MainActivity
sleep 25
adb shell dumpsys notification --noredact | grep -A3 'pkg=com.matisseduffield' > shots/early.txt
adb exec-out screencap -p > shots/android-1-app.png
adb shell input keyevent KEYCODE_HOME
sleep 4
adb exec-out screencap -p > shots/android-2-status-bar.png
adb shell cmd statusbar expand-notifications
sleep 4
adb exec-out screencap -p > shots/android-3-notification.png
adb shell cmd statusbar collapse
sleep 2
adb shell cmd uimode night yes
sleep 5
adb shell cmd statusbar expand-notifications
sleep 4
adb exec-out screencap -p > shots/android-4-notification-dark.png
adb shell cmd statusbar collapse
sleep 2
adb exec-out screencap -p > shots/android-5-status-bar-dark.png
adb shell input keyevent KEYCODE_SLEEP
sleep 3
adb shell input keyevent KEYCODE_WAKEUP
sleep 6
adb exec-out screencap -p > shots/android-6-lock-screen-dark.png
adb shell dumpsys notification --noredact > shots/android-notifications.txt
adb shell getprop ro.build.version.release_or_codename >> shots/android-notifications.txt
adb logcat -d > shots/logcat-all.txt
grep -iE 'PencilLive|NotificationService|chromium' shots/logcat-all.txt | tail -200 > shots/logcat.txt
rm shots/logcat-all.txt
true
