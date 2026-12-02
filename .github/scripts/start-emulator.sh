#!/usr/bin/env bash
set -euo pipefail
image="system-images;android-35;google_apis;x86_64"
sdk="$ANDROID_HOME"
printf '%s\n' 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' | sudo tee /etc/udev/rules.d/99-lecture-kvm.rules > /dev/null
sudo udevadm control --reload-rules
sudo udevadm trigger --name-match=kvm
"$sdk/cmdline-tools/latest/bin/sdkmanager" "emulator" "platform-tools" "$image"
export PATH="$sdk/platform-tools:$PATH"
test -x "$sdk/platform-tools/adb"
if [[ -n "${GITHUB_PATH:-}" ]]; then
  printf '%s\n' "$sdk/platform-tools" >> "$GITHUB_PATH"
fi
export ANDROID_AVD_HOME="$RUNNER_TEMP/atlas-avd"
mkdir -p "$ANDROID_AVD_HOME"
echo no | "$sdk/cmdline-tools/latest/bin/avdmanager" create avd -n lecture_ci -p "$ANDROID_AVD_HOME/lecture_ci.avd" -k "$image" -d pixel_tablet --force
test -s "$ANDROID_AVD_HOME/lecture_ci.ini"
"$sdk/emulator/emulator" -list-avds | grep -Fx lecture_ci
"$sdk/emulator/emulator" -avd lecture_ci -port 5554 -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect > "$RUNNER_TEMP/atlas-emulator.log" 2>&1 &
if ! timeout 240 adb -s emulator-5554 wait-for-device ||
   ! timeout 240 bash -c 'until [[ "$(adb -s emulator-5554 shell getprop sys.boot_completed | tr -d "\r")" == 1 ]]; do sleep 2; done'; then
  tail -n 100 "$RUNNER_TEMP/atlas-emulator.log"
  return 1 2>/dev/null || exit 1
fi
adb -s emulator-5554 shell input keyevent 82
