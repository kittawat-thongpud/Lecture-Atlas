# Lecture Atlas

The app opens directly into Library. Choose **New** to create a canvas, note, HTML document, board or folder. Choose **Upload** to import a local PDF, HTML or plain text file. Both actions use the open folder or the Library root. New documents are saved immediately. Gallery cards show a square preview, the name and the creation date when recorded. Use Library in the sidebar to return to the gallery from any folder. The same workspace ships inside the Windows and Android apps.

## Try on a computer

Open the LectureAtlas Windows portable ZIP in `desktop/build/distributions`, extract it, then run `LectureAtlas/LectureAtlas.exe`. The package supplies its own Java runtime. The window uses Microsoft Edge WebView2 Runtime.

To run the shared interface in a desktop browser during development, run `node preview.cjs` and open [Library](http://127.0.0.1:8785/). Use the same browser profile and address to keep access to earlier browser notebooks.

## Page hierarchy and shared theme

Open the gear in Library and choose **Settings → Appearance**. Color mode follows the system by default. Select Light or Dark to override it, and choose an accent for controls and default folder covers. Under **Custom**, pick a color or enter its six-digit HEX code, then choose **Use color**. The workspace remembers the original color and adjusts its display tone when needed for readability. Each canvas can also have its own paper color.

| Layer | Source | Responsibility |
| --- | --- | --- |
| App shell | `web/shell.js`, `web/index.html` | Library navigation, Back, and the focused editor over a Board |
| Core theme | `web/theme.css`, `web/assets/` | Original light and dark Canvas colors, type, focus states, page headings, app tiles, shared buttons, dialogs and artwork |
| Library and app catalogs | `web/catalog.js`, `web/catalog.css`, `web/group-store.js` | Search by name or tag, nested folders and shared membership, type-specific folder contents and navigation |
| Canvas | `web/canvas.js`, `web/canvas-pages.js`, `web/canvas.css`, `web/canvas-storage.js` | Drawing tools, text, image editing, PDF insertion, pages, recognition, saved previews |
| Document mini apps | `web/mini-apps.js`, `web/mini-apps.css` | HTML source and local preview, PDF import and paging, Note editor, persistent tags, document search |
| Spatial Board | `web/board.js`, `web/board.css` | Document references, card positions, connections and selection. Source content stays with its editor. |
| Platform hosts | `app/`, `desktop/` | The Android System WebView and Windows WebView2 window load the bundled files locally. Hosts supply platform navigation and file access. |

The shell app descriptor supplies the name and artwork. Built-in document kinds also supply a create action label. Use the shared icon factory and theme classes for navigation, Library rows and the Board picker. Implement the document-specific editor, persistence and Board preview under its own kind. Changing a theme token updates every screen that consumes it. The original action atlas and app atlas are under `web/assets/`. HTML and Note use a two-cell extension in `mini-icons.webp`.

All panels share the interaction rules in `web/panels.js`. Use `lecturePanels.showDialog(dialog)` for dialogs. For a floating menu or editor, call `lecturePanels.open(element, dismiss)` when it opens and `lecturePanels.release(element)` when it closes. Pass associated editing controls in `also` when they live outside the panel element. Only the top panel accepts input. An outside tap, Escape, or system Back dismisses one layer. Give page-level shortcuts an `allows(page)` check so they run only while their page owns input.

## What to try

1. In Library, choose **New → New Canvas**. Tap **＋** at the bottom right to add a page. Tap the page counter to select **Single page** or **Continuous**, jump to a thumbnail, or delete a page using its trash button. In Continuous view, use the wheel or a two-finger drag to move down the pages and draw directly on any visible sheet. Canvas remembers the view and last open page. Library and Board references show the first page as the cover.
2. Choose **New → New note** or **New → New HTML**, give the document a title and add a tag. Start typing the same tag in another editor to reuse it. The HTML editor runs the authored document in the browser engine and updates the preview as you type. Use **Upload → PDF document** to open a local PDF. The reader remembers your page.
3. Choose **New → New Board**, then **Add reference**. Search by title or tag and place saved documents on the map. Drag a card to arrange it. Select **Connect** and tap a second card to link the pair. Select a card and choose **Open** to work in the same source editor. Tap outside or use Back to return to the map.
4. Choose **New folder**, enter a name, and select **Create**. The folder appears in the current gallery. Open it to add subfolders. Drag a document or folder onto a folder card or an ancestor in the path. On a touchscreen or with a pen, hold the card and drag it. A quick swipe scrolls the gallery. With a keyboard, cut a focused card, open the destination, and paste. Use the pencil to rename a folder and the gear to customize its cover or background. Folders appear across the Library and matching document types.

### Convert handwriting to text

Select handwriting on Canvas with the wand. Right-click the selection or press and hold with the pen or a finger, then choose **Convert to Text**. Choose English, Thai or Simplified Chinese. Review and edit the suggestion before selecting **Replace handwriting**. The result is an ordinary Canvas text box, and Undo restores the original ink. The app remembers the last language on this device. All three PaddleOCR PP-OCRv5 Mobile models are bundled with Android and Windows and run offline. Model credits and hashes are in `web/licenses/PaddleOCR-models.txt`.

### HTML with external resources

Use full HTTPS URLs for stylesheets, scripts, images or data. If a lecture website supplies several files under one directory, place a `<base href="https://example.org/lectures/week-1/">` in the document head before relative references such as `<script src="lesson.js" defer></script>` or `fetch("examples.json")`. The preview preserves the document's head, body, styles and script order. **Reload** runs the saved-in-editor source again, including after following a link inside the preview.

Each interactive document runs in its own sandboxed frame, separate from Library data. External API calls and module scripts follow the browser's cross-origin rules, so the server must permit requests from the preview. Board cards show the document's markup, styles and images. **Open** runs its interactive content inside the Board.

## Storage and compatibility

Each host has its own local Library. Browser data belongs to its origin and profile. Windows uses a WebView profile under `%LOCALAPPDATA%/LectureBoard/Workspace/WebView`. Set `LECTURE_BOARD_DATA_DIR` to a separate directory for an isolated Windows test. Android uses the app's WebView storage. Mini documents and PDF files use IndexedDB. Canvas keeps compatibility with the original browser notebook key and uses IndexedDB for snapshots that exceed the small store. Boards store the layout and source IDs.

When a prior native SQLite Library has documents, the installed app offers **Previous workspace library** in Library. This opens the earlier documents in their existing interface. Those documents have a separate catalog.

## Editor and preview ownership

`DocumentPage` owns the editor lifetime and header bindings. `BoardPage` extends it with a camera, input arbitration and paper configuration. Canvas supplies ink, ruler and selection handlers. Board supplies reference-card movement and links. One finger or a pen operates the active tool or card. Two fingers take over navigation. Space-drag, middle-button drag, wheel pan and pointer-anchored pinch use the same camera in both editors. Note and HTML use the document page. PDF adds its reader zoom independently.

Paper geometry and rendering live in `paper.js`. The shared dialog accepts the page details, an apply callback and optional editor-specific tabs or image storage. The HTML runtime owns frame creation and the distinction between passive previews and interactive documents.

Canvas saves ink and a preview revision together. A background task renders that revision in short slices and encodes its thumbnail asynchronously. The Library, page picker and Board references share the saved copy. An interrupted preview is rebuilt from the committed ink when needed. Note and HTML save their preview with their content in one transaction. A PDF import queues a first-page thumbnail. Board indexes source IDs and queues a preview when its layout or a referenced document changes. Related updates coalesce per Board. A snapshot identifies both the layout revision and its source revisions.

## Build and verify

From this workspace use JDK 17. For the Android build, set the SDK location to an installation with Android SDK 36. The app targets API 36 and supports installation from API 26. The editor uses current System WebView APIs.

```powershell
.\gradlew.bat -PdesktopOnly=true :desktop:run
.\gradlew.bat -PdesktopOnly=true :shared:desktopTest :desktop:test :desktop:packagePortable
.\gradlew.bat :app:assembleDebug :app:testDebugUnitTest
```

The Windows build uses the Windows .NET Framework C# compiler and downloads the pinned WebView2 SDK on first build. The APK is at `app/build/outputs/apk/debug/app-debug.apk`. To run the shared browser regression, from `tests/` run `npm ci`, `npx playwright install chromium` and `npm test`. On a PC with Microsoft Edge installed, setting `LECTURE_BROWSER_CHANNEL=msedge` runs the tests against Edge.

PDF.js, its fonts, CMaps and worker are bundled under `web/pdfjs/`. The original Ink2TeX model, ONNX runtime, MathJax and recognition worker are bundled in `web/ink2tex/`. The upstream pack metadata and component notices are under `web/licenses/`.

## Stylus input on Android

Open **App settings → Shortcuts** in the Library to change the pen or keyboard controls on this device. Choose Canvas or PDF to assign a pen gesture, or choose Keyboard and press a key combination for the listed action. Workspace includes navigation and hold-to-pan, and Library includes cut and paste. Restore defaults resets the selected device and context.

Canvas reads pen pressure for the brush and fountain pen, pencil tilt for shading, and the tip position for hover. Fountain pen and highlighter store barrel rotation with the ink when the device reports it. Their saved strokes and previews use the same nib orientation.

In the standard Android build, one press of a reported primary stylus button cycles writing tools, two presses toggle the eraser, and the secondary button cycles ink colors. Stylus-only vertical scroll increases or decreases the Canvas tool width. In the PDF reader, scroll up goes to the previous page and scroll down to the next. Availability depends on the input events delivered by the device. Menus, text editing and background documents keep their normal input behavior.

On Xiaomi tablets with a Focus Pen Pro, the standard build requests barrel gestures from the installed HyperOS pen service. A reported **Double tap barrel** toggles the Canvas eraser and returns to the last writing tool on the next double tap. Squeeze has its own assignment. Slide up/down adjusts Canvas width or turns PDF pages by default. Some firmware also delivers a squeeze as F19 from a stylus.

To check what your Android tablet sends, open **Library → Settings → Shortcuts → Pen → Test pen gesture**. Each received gesture shows its name and a running count. Close the test to resume using shortcuts in an editor. The private double-tap signal varies with HyperOS and has been unreliable in [Focus Pen Pro device tests](https://github.com/readest/readest/issues/7875). The Android emulator covers event handling. Physical verification with Lecture Atlas on a Pad 8 Pro is pending.

For the official Xiaomi Pencil Engine integration, supply the SDK AAR and the App ID registered for this package as Gradle properties `xiaomiPenSdk` and `xiaomiPenAppId`. In that build, gentle pinch and double press follow the configured HyperOS action (eraser, previous brush, palette or tool settings). The SDK also supplies hover preference and barrel rotation on supported hardware. Pen haptics, screen-off notes and Scribe are system features. See the [Xiaomi integration guide](https://dev.mi.com/xiaomihyperos/documentation/detail?pId=1884) and [SDK registration and distribution](https://dev.mi.com/xiaomihyperos/documentation/detail?pId=1883).

## GitHub builds and releases

Pull requests and pushes to `main` run the browser regression suite, Android lint and unit tests, and Windows desktop tests. The Actions run provides a Windows x64 portable ZIP and Android build artifacts, including an installable debug APK.

To publish a version, update `lectureAtlasVersion` in `gradle.properties`, increment the Android `versionCode`, and push a matching tag such as `v0.4.25` on the tested commit. The release job signs the Android release APK, verifies its certificate, and publishes it with the Windows package and `SHA256SUMS` on [GitHub Releases](https://github.com/kittawat-thongpud/Lecture-Atlas/releases).

The tag job uses Actions secrets `ANDROID_KEYSTORE_BASE64` (PKCS12, alias `lecture-atlas`) and `ANDROID_KEYSTORE_PASSWORD`, plus the repository variable `ANDROID_CERT_SHA256` containing the certificate's hexadecimal SHA-256 digest. Keep a recoverable copy of the signing key and password for future Android updates.
