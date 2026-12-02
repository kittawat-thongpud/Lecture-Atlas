#!/usr/bin/env bash
set -euo pipefail
image="system-images;android-35;google_apis;x86_64"
sdk="$ANDROID_HOME"
printf '%s\n' 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' | sudo tee /etc/udev/rules.d/99-lecture-kvm.rules > /dev/null
sudo udevadm control --reload-rules
sudo udevadm trigger --name-match=kvm
"$sdk/cmdline-tools/latest/bin/sdkmanager" "emulator" "platform-tools" "$image"
echo no | "$sdk/cmdline-tools/latest/bin/avdmanager" create avd -n lecture_ci -k "$image" -d pixel_tablet --force
"$sdk/emulator/emulator" -avd lecture_ci -port 5554 -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect > "$RUNNER_TEMP/atlas-emulator.log" 2>&1 &
timeout 240 adb -s emulator-5554 wait-for-device
timeout 240 bash -c 'until [[ "$(adb -s emulator-5554 shell getprop sys.boot_completed | tr -d "\r")" == 1 ]]; do sleep 2; done'
adb -s emulator-5554 shell input keyevent 82
