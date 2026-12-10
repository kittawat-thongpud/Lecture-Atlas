# Button response benchmark

From the repository root, install the test dependencies with `npm ci --prefix tests`, then run `node tests/jitter/run.cjs`. This opens a fresh headless Edge profile and writes samples to `build/jitter`. CI runs the 1,000-stroke workload in desktop Chromium and separately inside the installed Android debug WebView. On desktop CI compares a pull request with its target, a main push with its previous revision, and a release with the preceding version tag. An increase in p95 or in p95 minus median exceeding one measured idle frame triggers a second comparison in reverse order. The same action and metric must regress twice to block publication.

For Android, open the debug APK in a dedicated empty Android test profile, enable ADB on that device, and set `JITTER_ANDROID_SERIAL` to its serial. The runner attaches to the top-level Lecture Atlas WebView. It seeds two canvases, a Board reference, HTML, a note and the two-page PDF fixture. The runner refuses a Library containing other documents or folders. It leaves its fixtures available for inspection.

| Environment variable | Purpose |
| --- | --- |
| `JITTER_INPUT` | `pen`, `touch` or `mouse`. Defaults to pen on Android and mouse on desktop. |
| `JITTER_ROUNDS` | Measured repetitions per action. Defaults to 30, or 3 in the stress run. Warm-ups are recorded with negative indices and excluded from the distributions. |
| `JITTER_STRESS=1` | Focus on opening, zooming, resetting zoom and leaving the 1,000-stroke Canvas. |
| `JITTER_COLD=1` | Reload the renderer before every stress trial. Only ink rendered during that trial can be reused. |
| `JITTER_ZOOM_SWEEP=1` | Continue from 125% to 150% and 175% before resetting. This measures the next full-resolution render as well as zoom steps served from the current bitmap. |
| `JITTER_STROKE_TIMING=1` | Observe frames from drawing until the runner collects the Back and save results, including early gallery preview work. Requires both builds to expose Canvas save completion. |
| `JITTER_SECTION` | Run just `Library`, `Canvas Empty`, `Canvas Inked` or `Documents`. Use `Pen after open` for a paired check of the same eraser button just after opening the inked Canvas and again after switching tools. |
| `JITTER_NATIVE=1` | Inject Android system pen or touch taps via ADB. The paired pen check sends the eraser tap 150 ms after sending the open command, using premeasured coordinates without querying the renderer between taps. Keep the orientation and window dimensions fixed during the run. |
| `JITTER_PROFILE=1` | Record separate CPU profiles for opening, zooming and leaving an edited inked Canvas. Also count full ink-layer composites and time preview encoding, notebook serialization and synchronous local storage writes. |
| `JITTER_OUT` | Raw JSON output path. Use different paths for each profile and input type. |
| `JITTER_WEB_ROOT` | Serve another version's web assets with the same desktop test driver for a paired comparison. |

Generate the offline HTML report and CSVs by passing completed raw JSON files to `node tests/jitter/report.cjs`. The files are written beside the first input. CPU profiles can be opened in Chromium DevTools. Android framework frame summaries are saved separately for each action group.

## Timing boundaries

The viewport measurements include the first responsive frame, completion of the requested full-resolution ink and the longest observed gap while waiting. The initial interval starts at pointer release. Subsequent intervals are measured with animation frames. Raw records include overlapping UI-thread long tasks when the browser exposes them. CI compares matching zoom sequences on the same runner. It repeats a regression larger than one measured idle frame before failing the desktop check. Gates cover per-action latency and frame gaps, the save acknowledgement and total time to full ink across each trial's viewport sequence. Individual full-ink times show how much work was moved into opening the page. Windows Edge also runs the cold sequence.

For builds that expose a completed Canvas save, Back after writing also measures when the runner has observed both the Library and the storage acknowledgement. If the write finishes first, this is an upper bound on its latency. The runner reads the persisted stroke counts at the end of each suite.

Each trial starts with an enabled button at the injection coordinates and an inactive expected outcome. The probe checks the receiving pointer type and counts click activations. It observes the target state inside the renderer, waits for a rendering opportunity and posts a message from that animation frame. PDF navigation additionally waits for the final bitmap copy into the visible page canvas. A timeout or a duplicate activation fails the run. Other setup, scrolling to controls and selecting the starting state occur outside the measured interval.

The primary sample spans the renderer's pointer-up timestamp to the message after the rendering opportunity. It is a screen-response proxy. Physical pen sensing, panel scanout and firmware recognition are outside this measurement. The separate host press-to-acknowledgement metric includes the input transport, tap dwell, event queuing and receipt of the result by the runner. Inspect both this metric and actual down-to-up time when a slow frame delays the next input.

Run platforms sequentially when comparing them. Use measured distributions for the standard workload and the full range for the three-run stress case. Profiled timings are kept out of both distributions.

### Continuous pen replay

Run `node tests/jitter/long-ink.cjs` with the same optional `JITTER_WEB_ROOT`, `JITTER_ANDROID_SERIAL` and `JITTER_OUT` settings. Use a dedicated test profile. The runner opens a 1,000-stroke page referenced by a Board. It replays a continuous pressure, tilt and twist trace for each of five tools (240 animation frames, eight samples per frame), then checks the stored tool order and all sample counts. It reports frame gaps after the first frame, including stalls above 50 ms. This measures renderer pacing with synthetic pointer input. It does not measure hardware-to-display latency. Compare only the same browser, device, display cadence and trace.

### Accumulated handwriting

Set `JITTER_ACCUMULATE=1` with the continuous replay command for a page with 5,000 existing strokes and 120 additional strokes per tool. Override counts via `JITTER_INK_COUNT` and `JITTER_LINES_PER_TOOL`. The test waits for viewport replay to finish, then includes every drawing frame and two inter-stroke frames. It records main-thread long tasks and completed storage writes, checks all appended tools and sample counts, and verifies the page length after a reload. Storage timings start at the write call, excluding serialization. This is a steady-state drawing test. Use the separate cold stress run to measure open and zoom latency.

### Animated media

Run `node tests/jitter/gif.cjs` in the same isolated environment. The test uses a looping 320 × 192 two-frame GIF. It measures 240 animation frames per phase, including three separate drag and release cycles over 5,000 strokes, then opens a Board with eight visible GIFs and 40 outside the viewport. The test checks that only visible GIFs retain an image source and that all sources are detached in Library. The release measurement runs from just before pointer-up to the following animation frame. `JITTER_ANDROID_SERIAL` and `JITTER_OUT` work as above. Results measure rendering cadence rather than physical stylus latency.

Combine JITTER_GIFS=1 and JITTER_ACCUMULATE=1 with long-ink.cjs to replay all five tools over 5,000 strokes and eight active GIFs, then verify the 600 added strokes after reload.
