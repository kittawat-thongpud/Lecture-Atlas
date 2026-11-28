# Button response benchmark

From the repository root, install the existing test dependencies with `npm ci --prefix tests`, then run `node tests/jitter/run.cjs`. This opens the workspace in a fresh headless Edge profile. Output goes to `build/jitter`. The benchmark is opt-in and does not run in the functional CI suite.

For Android, open the debug APK in a dedicated empty Android test profile, enable ADB on that device, and set `JITTER_ANDROID_SERIAL` to its serial. The runner attaches to the top-level Lecture Atlas WebView. It seeds two canvases, a Board reference, HTML, a note and the two-page PDF fixture. The runner refuses a Library containing other documents or folders. It leaves its fixtures available for inspection.

| Environment variable | Purpose |
| --- | --- |
| `JITTER_INPUT` | `pen`, `touch` or `mouse`. Defaults to pen on Android and mouse on desktop. |
| `JITTER_ROUNDS` | Measured repetitions per action. Defaults to 30, or 3 in the stress run. Warm-ups are recorded with negative indices and excluded from the distributions. |
| `JITTER_STRESS=1` | Focus on opening, zooming, resetting zoom and leaving the 1,000-stroke Canvas. |
| `JITTER_SECTION` | Run just `Library`, `Canvas Empty`, `Canvas Inked` or `Documents`. Use `Pen after open` for a paired check of the same eraser button just after opening the inked Canvas and again after switching tools. |
| `JITTER_NATIVE=1` | Inject Android system pen or touch taps via ADB. The paired pen check sends the eraser tap 150 ms after sending the open command, using premeasured coordinates without querying the renderer between taps. Keep the orientation and window dimensions fixed during the run. |
| `JITTER_PROFILE=1` | Record separate CPU profiles for opening, zooming and leaving an edited inked Canvas. Also count full ink-layer composites and time preview encoding, notebook serialization and synchronous local storage writes. |
| `JITTER_OUT` | Raw JSON output path. Use different paths for each profile and input type. |

Generate the offline HTML report and CSVs by passing completed raw JSON files to `node tests/jitter/report.cjs`. The files are written beside the first input. CPU profiles can be opened in Chromium DevTools. Android framework frame summaries are saved separately for each action group.

## Timing boundaries

Each trial starts with an enabled button at the injection coordinates and an inactive expected outcome. The probe checks the receiving pointer type and counts click activations. It observes the target state inside the renderer, waits for a rendering opportunity and posts a message from that animation frame. PDF navigation additionally waits for the final bitmap copy into the visible page canvas. A timeout or a duplicate activation fails the run. Other setup, scrolling to controls and selecting the starting state occur outside the measured interval.

The primary sample spans the renderer's pointer-up timestamp to the message after the rendering opportunity. It is a screen-response proxy. Physical pen sensing, panel scanout and firmware recognition are outside this measurement. The separate host press-to-acknowledgement metric includes the input transport, tap dwell, event queuing and receipt of the result by the runner. Inspect both this metric and actual down-to-up time when a slow frame delays the next input.

Run platforms sequentially when comparing them. Use measured distributions for the standard workload and the full range for the three-run stress case. Profiled timings are kept out of both distributions.
