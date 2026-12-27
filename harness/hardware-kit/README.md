# M0 physical capture

Use PowerShell 7.4+ on a dedicated Windows test desktop. Keep a separate empty Android tablet with USB debugging authorized, cloud restore disabled, a paired physical pen and a camera capable of at least 480 real frames/s. Keep media local. Do not use personal profiles, emulators or interpolated video.

Set the two paths from USER-GEMINI-HANDOFF.md. In the orphan root run the following commands, one test target at a time. Choose a new session name per cold run. The Windows launcher waits for both the profile event and the actual WebView2 process. The Android installer refuses an existing package. Use separate fresh test profiles for cold runs. Do not overwrite a prior install.

```powershell
$kit = './harness/hardware-kit/Capture.ps1'
& $kit Audit $packet $capture
& $kit Windows $packet "$capture/win01"
$serial = Read-Host 'Dedicated test tablet serial from adb devices -l'
& $kit Android $packet "$capture/pad01" -Serial $serial -FreshTestTablet
```

1. Verify the identity files and exclusive profile. Reopen the same Windows executable with the same data environment to check focus, and monitor writes outside the profile. Record model, firmware, driver, WebView version, actual 120 Hz mode, resolution, DPI, power, battery, thermal state, pen and OS. Stop for an alias, unauthorized target, missing provider or missing event.
2. Start stock external measurement first. Capture ETW via WPR with CPU usage, GPU activity and present events on Windows, Perfetto with scheduling, gfx, input and FrameTimeline on Android. Save raw traces per run. Keep any instrumented probe runs separate. Follow 05 §§1–4 and the frozen fixtures. Collect five cold and five warm runs after two warm-ups for each applicable workload. Use 1,000+ active frames per case. Include T6 fault/continuous pair per host under the approved fault procedure. Preserve planned times, warm-up boundaries and true clock changes.
3. Film the stylus and screen together plus a second monitor showing the marker console. Lock exposure and record scan direction and actual frame rate. Before and after the active segment, use the commands below. Film the first white flash frame of each marker. Android adds a bracketed uptime query. For Windows omit -Serial and change the session folder. Keep both JSONs. Terminal writes only bound the host request. They cannot prove photon timing. Use a calibrated contact LED or visible tip contact and first visible ink in the same optical frame sequence. Align external traces with two markers, report residual and display delay uncertainty, retain raw contact/ink frame indices, require at least 300 downs per decision group and at least one camera period of uncertainty. Re-capture ambiguous segments. Never treat ADB, marker dispatch or callbacks as physical pen-down.

```powershell
& $kit Marker $packet "$capture/pad01" -Serial $serial -Edge Start
# Execute physical workload here with external capture running.
& $kit Marker $packet "$capture/pad01" -Serial $serial -Edge End
# Stop traces and copy video, trace, frame log, metadata and envelopes into the session.
& $kit Seal $packet "$capture/pad01"
& $kit Seal $packet "$capture/win01"
```

4. Seal after the application is closed. The index excludes installs and profile data. Store the 05 §4 run envelopes and raw attachments under separate directories by method, with matching rules and equivalence maps, stock SHA and explicit null reasons. Validate each folder using `.venv/Scripts/python.exe harness/comparator/compare.py <folder> --out <review>`. Review coverage, sync, isolation, thermal conditions and visual evidence manually. No script in this kit unlocks promotion. It launches, checks and indexes the test environment. It does not operate the camera or infer measurements from a video.
