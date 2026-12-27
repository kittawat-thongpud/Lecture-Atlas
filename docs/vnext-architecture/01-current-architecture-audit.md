# 01 · Lecture Atlas v0.4.49 — เส้นทางจากปลายปากกาถึงข้อมูลที่กู้คืนได้

[แผนที่อนุมัติ](planning-brief_3_2.md) · [งานเปรียบเทียบ](02-competitor-teardown-and-feature-matrix.md) · [สถาปัตยกรรมเป้าหมาย](03-vnext-nasa-architecture.md)

ฐานตรวจ Git `6f286dd2cfd67fe4aa838b50b6b74f9e56e70d95` ตรงกับ `v0.4.49` ใช้ path จากราก repo และเลขบรรทัดฐานหนึ่ง ผลนี้เป็น static audit ทุกคำว่า “เสี่ยง” คือเงื่อนไขให้สร้างการทดสอบ ไม่มีการอนุมานเวลาเฟรมจากจำนวนบรรทัด ดูดัชนีท้ายไฟล์เมื่อต้องการไล่จุดเรียกทั้งหมด

## ข้อสรุปที่ใช้ตัดสินใจ

|ลำดับ|หลักฐานและผลที่อาจเกิด|การทดลองหักล้าง|
|---|---|---|
|P0 ความถูกต้อง|`web/canvas-storage.js:67–105` เลือกเขียน payload ใน localStorage หรือเขียน IDB แล้วเปลี่ยน pointer คนละขั้น `web/board.js:95–125` ใช้ JSON ต่อบอร์ด การปิดระหว่างขั้นอาจเหลือคนละ revision|T5/T6 kill ระหว่าง commit กับ publish แล้วตรวจทั้ง source, references, hash และ revision หลังเปิด|
|P0 เวลาเขียน|`web/canvas.js:1635–1677` กับ `web/ink-replay-cache.js:39–46` ทางเร็วขึ้นกับชนิดและตำแหน่งของวัตถุ เส้นจำนวนเท่ากันอาจมีต้นทุนต่างมาก|T1 เทียบ T2 แบบสลับตำแหน่งภาพแรก วัดจำนวนเส้นที่วาดซ้ำต่อเฟรมและเหตุผลที่หลุด cache|
|P1 การแย่ง gesture|`web/panels.js:39–49,77–81` และ `web/page-runtime.js:158–175` จับ capture คนละชั้น `web/canvas.js:4766–4813,4894–4918` มีหลาย consumer ที่ document|สลับ modal, selection และนิ้วที่สองระหว่างลาก ต้องพบ terminal ครั้งเดียวและไม่มีเส้นหลง|
|P1 งานกระชาก|`web/board.js:748–843` กับ `web/canvas-pages.js:184–212` ใช้การสร้างกล่องใหม่และทาส่วนที่อยู่ใกล้จอเมื่อ view เปลี่ยน|T3/T4 แยกเวลา mount, measure, raster, decode และจำนวนบัตรที่ยังมีชีวิตหลังออก|
|P1 หลักฐาน|`tests/jitter/compare.cjs:9–44,113–118` กับ `tests/jitter/README.md:29–37,45–47` ค่ากระจาย p95−p50 และ event/frame proxy ตอบคนละคำถามกับ jitter ระหว่างเฟรมและเวลาถึงพิกเซล|เก็บ raw timestamps ตั้งแต่ M0 แยก metric ID และกล้องภายนอก [เกณฑ์ใหม่](05-benchmark-assets-and-migration-roadmap.md)|

## โครงสร้างที่รันจริง

```mermaid
flowchart TD
  Host[Android WebView / Windows WebView2 / dev server] --> DOM[index.html + classic scripts]
  DOM --> Shell[shell + panels + stylus + pages]
  Shell --> C[Canvas]
  Shell --> B[Board + reference views]
  Shell --> M[Mini apps PDF Note HTML]
  Shell --> L[Library catalog]
  L --> D[workspace registry]
  B --> D
  D -->|adapter calls| C
  D -->|adapter calls| M
  D -->|adapter calls| B
  C --> V[Viewport worker or UI raster]
  C --> W[Ink2TeX / Paddle workers]
  C --> S[(profile localStorage + IDB)]
  M --> S
  B --> S
  S --> P[preview + index + backup]
  P -->|publication| B
  D --> Y[library sync and server]
```

- จุดเริ่ม `app/src/main/java/com/lectureboard/workspace/MainActivity.kt:81–114,204–228`, `desktop/src/windows/WorkspaceWindow.cs:42–70,116–125`, `preview.cjs:1` ใช้ host ต่างกัน ทางคลังเดิมยังเปิดได้จาก `web/index.html:68`
- ลำดับโหลด `web/index.html:9–10,605–642` มีสคริปต์สีและ theme ก่อน shell ส่วนปลายประกาศ service ก่อน adapter ใช้ทั้ง global object และ lexical class เช่น `web/canvas-pages.js:76` → `web/ink-replay-cache.js:5` อ่าน static ตั้งแต่ประเมิน class สลับลำดับแล้วอาจเริ่มไม่ได้ แม้ listener ผู้ใช้ยังไม่ทำงาน
- วงจรเชิงเวลา `web/shell.js:129–180` สลับหน้าคง map ไว้เมื่อแก้ source → `web/workspace.js:8–78` ส่งต่อผ่าน registry → `web/canvas.js:6621–6687`, `web/mini-apps.js:755–781`, `web/board.js:1037–1054` ให้ adapter กลับมา → change/preview ส่งคืน Board และ catalog จึงต้องแยกวงจร callback ออกจากวงจรที่อ่านก่อน initialization
- `web/workspace.js:81–139,145–185` มีการรวมงานราย key และ cache token อยู่แล้ว ขอบเขตนั้นไม่ได้จำกัดจำนวน key ทั้งระบบ ระหว่างที่ view เก่าถอดออกต้องทดสอบการส่งผล async กลับไปยัง view ใหม่
- `web/board.js:53–128,148–267` และ `web/previews.js:34–80` ใช้ reverse dependency และ publication เมื่อ source เปลี่ยน บัตรหลายใบอาจขอ preview เดียวกัน ตรวจ fan-out, late delivery และการอ้างถึงกันเอง T4

### วงจรการเรียกที่ต้องแยกก่อนย้ายโมดูล

เมื่อลาก edge จากไฟล์ที่อ่าน global ไปยังไฟล์ที่กำหนดชื่อเดียวกัน นับเฉพาะ `window.lecture*`, `window.Lecture*` และ `globalThis.lecture*` ที่พบโดยตรงใน web ได้ 40 ชื่อและ 151 คู่ไฟล์ต่างกัน มีสองกลุ่มที่เดินตามลูกศรย้อนถึงกันได้ (strongly connected components) ขนาด 24 และ 2 ไฟล์ ดัชนี B ระบุบรรทัดทั้งฝั่งอ่านและฝั่งกำหนด สามารถตรวจซ้ำด้วยตาราง edge ด้านล่าง สิ่งนี้บอกความผูกพันเชิงโครงสร้าง ยังไม่พิสูจน์ว่าเกิดการเรียกวนไม่จบ

|คู่|หลักฐานที่อ่านกลับกัน|ขอบเขตที่ควรตัด|
|---|---|---|
|Canvas ↔ Shell|`web/canvas.js:313` เรียก show จาก `web/shell.js:169` ฝั่ง shell ใช้ Canvas ที่ `web/shell.js:142` จาก `web/canvas.js:6621`|navigation port กับ lifecycle lease|
|Board reference ↔ Mini|`web/board-reference.js:51` ขอเนื้อหา Note ส่วน `web/mini-apps.js:785` สั่งล้างสำเนาตอนลบ|read projection และ fact เมื่อ source ถูกลบ|
|Panel ↔ Stylus ↔ Shortcuts|`web/panels.js:39,115`, `web/stylus.js:11,17`, `web/shortcuts.js:108,116`|ให้ owner ของ focus และ input เป็นผู้ตัดสินก่อน route|
|Workspace ↔ Group|`web/group-store.js:5` อ่าน workspace, `web/workspace.js:37` ขอ hiddenDocuments คืนจากกลุ่ม|ให้ catalog query รวม projection ของ trash ที่ revision ระบุ|

### ภาระที่มีขอบบางส่วนแต่ยังต้องวัด

|จุดที่ต้องติด trace|ขอบที่มีและส่วนที่ยังไม่ครอบคลุม|ตัวตรวจ|
|---|---|---|
|`web/ink-painter.js:9–17,31–43,136–153,200–223`|stamp 32×32 มีขอบต่อ texture แต่รอบดินสอขึ้นกับระยะหาร .95 และมีการไล่จุดตามระยะที่สะสม|จำนวน stamps ต่อ sample, cache ตามสี, เส้นกระโดดไกลและเส้นเดียวที่ถี่มาก|
|`web/canvas.js:1005,3375,4772`|sampling รูปอิง 160 กับ property tick อิง Hz คุมคนละส่วนกับขนาด coalesced input|จำนวนจุดจริงต่อ tick และเวลางานยาวที่สุดที่ไม่ yield|
|`web/ink-viewport-renderer.js:51–79`, `web/ink-viewport-worker.js:48–60`|แบ่ง 2048 จุด × 5 Float64 ประมาณ 80 KiB ต่อ buffer เต็มก่อน header/mask ตรวจ deadline หลัง draw ทั้ง stroke|burst bytes และงาน stroke เดียวที่เกิน 6 ms|
|`web/board.js:4–10,812–823,841`|กล่อง 210×136 กับ gap 24, replaceChildren และ mount ตามจำนวน node ก่อนการ paint แต่ละ slot|เวลาสร้าง DOM แม้เนื้อหายังมองไม่เห็น|
|`web/canvas-snapshot-blocks.js:5–6,31–57`, `web/canvas.js:6450–6481`|เป้าบล็อก 64×1024 หน่วย string ค้นในช่วง 4096, run 32 แต่การ encode ก่อนรอ Promise และการรวม tag ยังต้อง trace|เวลา snapshot prep, bytes ที่ reuse, การ dirty ซ้ำระหว่างรอ save|
|`web/library-sync.js:6,153–157`, `web/document-tools.js:154–156,244`|sync หลังนิ่ง 1 s และ interval 30 s, search 220 ms, OCR 90 s|การชนระหว่าง sync/index กับ save และอายุ worker หลังยกเลิก|
|`web/ink2tex/worker.js:25–34,180–189`, `web/paddleocr/worker.js:9–12,101`|Ink2TeX ใช้ WASM หนึ่ง thread, 16.7, epsilon และ 12 features เป็นข้อกำหนด preprocessing ต้องแยกจาก render budget ส่วน OCR จำกัดความกว้าง 2048 และ 32 บรรทัด|ความยาว Promise chain และเวลา decode ต่อ request แม้มีขอบอินพุต|

**การคืนทรัพยากรที่ต่างกัน** `web/workspace.js:74–77` ส่งฟังก์ชันยกเลิกให้ผู้สมัคร แต่ `web/previews.js:81` ลง listener โดยไม่คืน unsubscribe และ `web/workspace.js:149–152` เพิ่ม pageshow/focus ตาม cache instance ต้องวัดจำนวน instance เมื่อเปิดซ้ำ ส่วน `web/document-tools.js:154–156` และ `web/library-recovery.js:59–66` มี terminate เมื่อจบ ตรวจทุก error branch และการ abort ระหว่างตอบกลับด้วย

### แยกงานออกจากไฟล์ใหญ่โดยรักษาพฤติกรรม

|ต้นทางและบรรทัด|ขอบเขตที่พบ|เจ้าของเป้าหมายและข้อมูลข้ามเขต|
|---|---|---|
|`web/canvas.js:554–605,690–1061,2310–2491`|palette, tolerance และจำแนกรูป|Tool profile กับ recognizer รับ point span คืน candidate|
|`web/canvas.js:1249–1300,1449–1683,1693–1702`|paint, hit pixels, camera job, animation, เก็บ before/after|Scene index, tile owner, bounded history แยกกัน|
|`web/canvas.js:1784–2106,3033–3223,3367–3400`|snap, handles, เมนู, text range และ property tick|Selection controller และ read-only toolbar|
|`web/canvas.js:2492–2884,3520–3651,3812–3832`|สมการ รูป แปลง PDF เป็นภาพ|Recognition job และ asset import ให้ผลเป็น handle|
|`web/canvas.js:3948–3978,4168–4300,4317–4345,4473–4490,4640–4813`|กล้อง hold-to-shape, ปากกา, eraser, coalesced samples|FSM เจ้าของ pointer เดียว ส่ง stroke เมื่อจบ|
|`web/canvas.js:4999–5243,5280–5461,5572–5703,6275–6497,6621–6687`|page, pack/restore, configuration, preview, save, adapter|Page model, Writer, Derived jobs, Module facade|
|`web/board.js:53–267,287–435,477–508,748–843,860–1054`|source map, SVG export, resume, observe, สร้าง node, ลาก, นำเสนอ|Graph commands, mount pool, connector renderer, focus lease|
|`web/mini-apps.js:40–201,228–344,354–445,489–573,574–672,683–781`|IDB/pending, history, import/output, Note/HTML, PDF, thumbnails|Writer เดียว ส่วน editor, PDF ticket และ sandbox แยกอายุ|
|`web/catalog.js:59–105,177–226,282–377,391–503,544–656`|ค้นหา, จัดกลุ่ม, รายการและ preview, การกระทำกับไฟล์, คำสั่งและการเปิดหน้า|Library query, virtual grid, drag/command bindings|

## ลำดับเหตุการณ์และอายุทรัพยากร

|เจ้าของเดิม|เส้นทางปกติและจุดเฝ้าระวัง|หลักฐานที่ต้องเก็บ|
|---|---|---|
|Shell/Panel|`web/shell.js:4–15,41–112` กัน compatibility click หลังแตะปากกา `web/panels.js:13–49,77–85` สร้าง inert กับ capture gate และ abort เมื่อหมดชั้น หาก panel เปิดก่อน up ผู้รับเดิมอาจรอ terminal|trace event phase, pointerId, capture owner, cancel ก่อนส่งต่อ focus|
|DocumentPage/BoardPage|`web/page-runtime.js:37,147–175,308–364` ใช้ abort กับการรวม wheel/touch ต่อ rAF แต่ `web/board.js:875–947` มี handler card ของตัวเอง ทั้ง up/cancel เข้าทาง finish ต้องตรวจการย้อนตำแหน่ง|ทดสอบ lost capture, pinch ระหว่าง drag, back ระหว่าง wheel|
|Canvas|`web/canvas.js:4168–4300,4689–4813,4832–4918,6030–6047` hold คืน freehand ได้, มี document listener ประจำทั้ง ink/transform/numeric drag และ pause งาน preview เส้นทาง move อาจรับ coalesced array ใหญ่|นับ handler ที่ทำงานจริงต่อ pointer ตรวจผิวที่ inactive ไม่แก้ state, pause มี resume ครบ|
|Host/Theme/Registry|`web/stylus.js:24–71` → `lecture-pen-device`, `web/appearance.js:48` → `lecture-scheme-change`, `web/workspace.js:68–73` → change, `web/previews.js:68–80` → preview|replay หมุน theme/ปิดเอกสารขณะ worker ตอบ ห้าม publish revision ถอยหลัง|
|Observer และ channel|`web/board.js:417–418,477–508,812,1032–1033` มี disconnect, `web/canvas-pages.js:126–143,184–212` รีเฟรชแถวใกล้ viewport, `web/group-store.js:9` เปิดช่อง lecture-trash ระดับแอป|ไม่มีคู่ close ต่อหน้าให้ช่องนี้ ถือเป็น singleton ตรวจ mount ซ้ำและ teardown ทั้ง host ก่อนสรุปว่ารั่ว|
|Worker และ port|`web/ink-viewport-worker.js:12–15,48–86` pump ด้วย MessageChannel อยู่ตามอายุ worker `web/ink-viewport-renderer.js:40–49,81–109` cancel/terminate แยกจากผลที่ส่งแล้ว|วัด retained bitmap และ port หลัง worker error, stale reply และการออกจากหน้า|
|AI/ไฟล์|`web/handwriting-text.js:7–55`, `web/paddleocr/worker.js:137`, `web/canvas.js:2780–2800`, `web/ink2tex/worker.js:180`, `web/library-recovery.js:99–116` งานต่างเจ้าของมี timeout และ callback แยกกัน|บังคับ timeout หลังเปลี่ยน selection ป้องกันคำตอบเก่าทับใหม่|

### หน่วยเก็บและขอบเขตความสอดคล้อง

`P` คือ prefix จาก `lecture.active-library` ใน `web/workspace.js:3–6` ใช้ตามที่ส่งให้ storageName เท่านั้น

|ข้อมูล|ตำแหน่งและ revision|ช่องว่างที่ต้องจำลอง|
|---|---|---|
|Canvas|`web/canvas-storage.js:3–40,67–105` P+lecture-board-library-v1 เป็น JSON เล็กหรือ pointer ไป P+lecture-canvas v1 / snapshots มี block และภาพ `web/canvas-snapshot-blocks.js:1–35`, `web/canvas.js:5134–5190,5223–5243`|ขอบ 256×1024 หน่วยความยาว JS และ fallback กลับไปเขียน local ถ้า DB ล้ม ทดสอบ quota ก่อน/หลัง pointer|
|Board|`web/board.js:3,53–125,141–150,394,1050` P+lecture-mind-map-v1/id, stringify ต่อเอกสาร, เก็บ unsaved ในหน่วยความจำ|เปิดสองหน้าต่างเขียน id เดียว วัด lost update และเวลาสแกน keys|
|Note/HTML/PDF|`web/mini-apps.js:5,40–60,116–126,189–201,228–249` P+lecture-mini-library v2 documents/catalog ตาม id, tags/files ต่าง store, P+lecture-mini-pending-v1 สำรองจาก pending map|ทดสอบแก้ติดกันขณะ flush เดิมรอ I/O และ catalog เก่ากว่าเอกสาร|
|Folder/Trash|`web/group-store.js:9–40` P+lecture-library-groups v2 groups, assignments, legacyGroups, trash|การลบ source และการจัดกลุ่มข้าม DB ต้องตรวจ orphan และ restore|
|สำเนาและค้นหา|`web/previews.js:3–14,34–80` P+lecture-previews v1 copies, `web/document-tools.js:4,78–80,131–132,205–244` P+atlas-content-index v1 pages กับ P+atlas-saved-location, `web/workspace.js:149–169` P+lecture.catalog-read/name|token invalidation, previewRevision และ source head มีคนละวงจร ตรวจอ่านทันทีหลัง edit|
|Backup|`web/library-archive-worker.js:4–12,52–88,91–153` เก็บสามฐานหลักพร้อมไฟล์และ local keys ที่เลือก `web/library-recovery.js:6–9,77–118` lecture.library-restore-journal ย้าย profile|journal นี้คุมการ restore เท่านั้น ตรวจขัดจังหวะก่อนสลับและหลังสลับ|
|Sync|`web/library-sync.js:5–13,61–65,93–109,145–157,171–174` P+atlas-sync-connection / atlas-sync-ledger, `sync/server.cjs:1–82,109–131` ใช้ base กับ operation|ทวนคำขอซ้ำหลัง server รับแต่ local ledger ยังไม่เปลี่ยน แยกต้นทุน Node จาก UI|
|ค่า UI|`web/appearance.js:3,15,53` lecture.appearance.v1, `web/device-settings.js:3–52` lecture-atlas.device-settings.v1, `web/shortcuts.js:3,30–37` lecture.shortcuts.v1, `web/canvas.js:584–605` lecture.shape-similarity.v1, `web/handwriting-text.js:7,55,75` lecture-atlas.handwriting-language, `web/shell.js:26,41,111–112` lecture.sidebar.collapsed, lecture.settings.sidebar.collapsed|หลาย write เป็น best effort ค่าที่ใช้ใน session อาจไม่อยู่หลังเปิดใหม่|
|คลังเก่า|`app/build.gradle.kts:60` และ `shared/src/commonMain/kotlin/com/lectureboard/workspace/data/WorkspaceStore.kt:80–160` SQLite items, tags, item_tags, board_refs, drafts, item_revisions, reference_revisions|ตรึงใน Legacy เท่านั้น ไม่มีการอ่านหรือย้าย SQLite ใน v1|


## เหตุที่งานกลับมาวาดบน UI thread

อ่านตามลำดับการตัดสินใจของ `redrawInk` เมื่อถูกเรียก การลากปากกาหนึ่งครั้งไม่จำเป็นต้องเข้าฟังก์ชันนี้ทุก sample

|ขั้น|ทางเลือกและต้นทุนที่เหลือบน UI|หลักฐาน|
|---|---|---|
|1 เขตเห็น|ไม่มีขนาดหรือ region หยุดงาน เก็บเฉพาะที่จำเป็น วัด viewport และจำกัดขอบ raster 4096 การเปลี่ยน DPR, zoom หรือ theme มีผลต่อ key|`web/canvas-pages.js:76–124`, `web/canvas.js:1641–1662`|
|2 ชุด stroke|แก้ transform, eraser, properties และหา animated asset ก่อนเลือกทางเร็ว มี GIF ใช้ prefix ก่อน object แรกเมื่อยาวอย่างน้อย 32 และไม่มี legacy erase ถ้าภาพอยู่ต้นหน้าหรือมี erase จะไม่ได้ prefix|`web/canvas.js:1635–1656`, `web/ink-replay-cache.js:5–7`|
|3 เลือก worker|ต้องกำลัง navigate, ไม่มี edit/active/replacements/inline, ชุดผ่านเกณฑ์ ≥4096 จุด ไม่มี object/erase/lasso, cache ไม่ match และ prepare สำเร็จ Windows จองขอบ zoom เพิ่มได้ ถ้าขาด Worker/OffscreenCanvas สร้างไม่สำเร็จหรือ worker error ต้องเข้าทางสำรอง|`web/ink-viewport-renderer.js:3–14,81–109`, `web/canvas.js:1449–1532,1656–1667`|
|4 แม้ใช้ worker|ส่ง geometry เป็นช่วง 2048 จุด เก็บ prefix เดิม ตรวจ job เก่า มีเวลา 6 ms ระหว่าง stroke หนึ่ง stroke ซับซ้อนอาจยาวเกิน slice marker มีชั้นแยก opacity/mask ใช้ scratch, preview อาจ readback, viewport โอน ImageBitmap|`web/ink-viewport-renderer.js:51–109`, `web/ink-viewport-worker.js:12–15,33–80,98–108`|
|5 cache และ fallback|เมื่อไม่ return จาก prepare ทำ applyRaster แล้ว replay แยก marker หากเกิน bytes, prefix เปลี่ยน, object/erase, ประวัติสั้นและไม่มี view หรือกำลังแก้ อาจทาส่วนใหญ่หรือทั้งหมด ฝั่ง motion เมื่อ cache สำเร็จวาด tail หากไม่สำเร็จวาดทั้งชุด มี preview เส้นล่าสุดและ selection ต่อท้าย|`web/ink-replay-cache.js:19–67`, `web/canvas.js:1666–1683`|
|6 gallery และหน้ารอง|preview ใช้ worker เฉพาะ Windows เมื่อไม่ fullPage และ eligible, GIF prefix เฉพาะไม่มี marker ถ้าผิดพลาดใช้ pending เดิม, yield ระหว่าง stroke และยัง putImageData/encode บนทาง UI ส่วนหน้ารองทาซ้ำตาม row และ revision|`web/canvas.js:6329–6386`, `web/ink-viewport-renderer.js:16–40`, `web/canvas-pages.js:184–212`|
|7 ภาพเคลื่อนไหว|จัดอายุ image และ blob URL ตามการมองเห็น Native animation ยังไม่ได้พิสูจน์ว่ากระตุ้น full replay ทุกเฟรม กรณีที่ตรวจพบคือมีโอกาส replay เมื่อ scene invalidated การ์ดอ้าง Canvas ใช้ poster ส่วน asset ตรงใน Board ต้องขยับเมื่อ active|`web/animated-media.js:55–114`, `web/board.js:408–435,748–843`, `tests/page-runtime.test.cjs:2056–2077`, `tests/jitter/gif.cjs:23–37,65–77`|

**กรณีที่ต้องวัดแยก** `web/ink-painter.js:4–53,59–107` ตัวคูณ pressure .65/1.15/1.8, stamp ดินสอที่เปลี่ยนตาม tilt, broad nib กับ brush มีต้นทุนต่อระยะต่างกัน ทดสอบทั้งความยาวเท่ากันและจำนวนจุดเท่ากัน `web/canvas.js:1293,4473` readback ตอน hit/erase, `web/canvas.js:3520–3651,3812–3832` แปลงภาพ, `web/canvas-snapshot-blocks.js:34–76` แบ่ง capture และ reuse, `web/canvas.js:6432–6497` ตั้งรอบบันทึกกับ lifecycle ต้อง trace ระยะที่ทำ synchronous ก่อน Promise และหลัง await ด้วย

**เพดานที่มีอยู่** `web/device-settings.js:4–39` มี 27 รายการ เช่น save 900 ms, slice 3 ms, preview 180/8 ms, property 30 Hz, raster 6 Mi pixels เทียบกับค่าที่ฝัง `web/shell.js:4`, `web/canvas-pages.js:78`, `web/ink-viewport-worker.js:15` แต่ละเพดานควบคุมเฉพาะช่วงของตน รวมกันอาจเกินเฟรม ส่วน `web/mini-apps.js:189–201` drain จน pending หมด, `web/library-archive-worker.js:116–153` decode ซ้อน, `web/ink-viewport-renderer.js:16–40` Promise chain และ `web/ink-replay-cache.js:31–38` eviction มีเงื่อนไขหยุดต่างกัน การยอมคืนเวลาไม่ใช่เพดานจำนวนรอบ

**ข้อจำกัดการทดลองเก่า** `tests/jitter/long-ink.cjs:76–126` ใช้จำนวนเริ่มต้น 1000/5000 กับ 64 จุด ตรวจเส้นที่เก็บจริงได้บางส่วน `.github/workflows/ci.yml:51–71,100–113,138–163,209–235` มีงาน headless, Windows และ Android คนละสภาพแวดล้อม ต้องรักษา workload เก่าไว้ทวน regression และเก็บ T0–T6 แยก ห้ามติดป้ายผล headless เป็นผลปากกาจริง

## ภาคผนวก A · ขอบเขตและการทำซ้ำ

Git tree ข้างต้นมี 354 ไฟล์ เป็นข้อความ 158 ไฟล์และไบนารี 196 ไฟล์ นับ physical LOC รวม comment กับบรรทัดว่าง ไบนารีระบุด้วย path ทั้งไฟล์ ใช้ `git ls-files` และ `git show 6f286dd:{path}` เพื่อตรวจซ้ำ ลำดับในแต่ละบรรทัดคือ path ช่วงบรรทัดและหน้าที่ เครื่องหมาย — หมายถึงไม่มี LOC สำหรับ binary

สแกน JS/CJS ที่แอปเป็นเจ้าของ 70 ไฟล์ด้วย Acorn แบบ latest + locations เดิน AST ครบ node รวม test และ server แยก file scope สแกน native/build/CI/style เพิ่มโดยระบุวิธีในภาค C ส่วน vendor minified, โมเดล, vocabulary, dependency lock, license, generated wrapper และ fixture binary ลงทะเบียนระดับไฟล์เท่านั้น ไม่มีข้อสรุปเกี่ยวกับ loop ภายใน dependency ต้องจำกัดงานที่ adapter ด้วย quota, cancel และ timeout

<details><summary>ไฟล์ข้อความ</summary>

```text
.gitattributes  L1–12  build / packaging / .gitattributes
.github/scripts/android-smoke.py  L1–101  CI / android-smoke
.github/scripts/check-package.py  L1–37  CI / check-package
.github/scripts/start-emulator.sh  L1–25  CI / start-emulator
.github/workflows/ci.yml  L1–375  CI / ci
.gitignore  L1–12  build / packaging / .gitignore
README.md  L1–155  project guide
app/build.gradle.kts  L1–70  build / packaging / build.gradle
app/src/androidTest/java/com/lectureboard/workspace/StylusShortcutTest.kt  L1–98  QA / workspace / StylusShortcutTest
app/src/main/AndroidManifest.xml  L1–29  build / packaging / AndroidManifest
app/src/main/java/com/lectureboard/workspace/AndroidWorkspaceMedia.kt  L1–134  app / AndroidWorkspaceMedia
app/src/main/java/com/lectureboard/workspace/ArchiveActivity.kt  L1–42  app / ArchiveActivity
app/src/main/java/com/lectureboard/workspace/CanvasClipboard.kt  L1–108  app / CanvasClipboard
app/src/main/java/com/lectureboard/workspace/DocumentOutput.kt  L1–209  app / DocumentOutput
app/src/main/java/com/lectureboard/workspace/InkCanvas.kt  L1–372  app / InkCanvas
app/src/main/java/com/lectureboard/workspace/LectureAssetClient.kt  L1–81  app / LectureAssetClient
app/src/main/java/com/lectureboard/workspace/MainActivity.kt  L1–230  app / MainActivity
app/src/main/java/com/lectureboard/workspace/StylusInput.kt  L1–198  app / StylusInput
app/src/main/res/drawable/lecture_icon_background.xml  L1–3  UI asset / lecture_icon_background
app/src/main/res/mipmap-anydpi-v26/lecture_board.xml  L1–8  UI asset / lecture_board
app/src/main/res/values-night/styles.xml  L1–7  UI asset / styles
app/src/main/res/values/styles.xml  L1–7  UI asset / styles
app/src/main/res/xml/clipboard_paths.xml  L1–3  UI asset / clipboard_paths
app/src/standardPen/java/com/lectureboard/workspace/FocusPenGestures.kt  L1–166  app / FocusPenGestures
app/src/standardPen/java/com/lectureboard/workspace/PenEngineProvider.kt  L1–12  app / PenEngineProvider
app/src/standardPenAndroidTest/java/com/lectureboard/workspace/FocusPenGesturesTest.kt  L1–116  QA / workspace / FocusPenGesturesTest
app/src/xiaomiPen/AndroidManifest.xml  L1–7  build / packaging / AndroidManifest
app/src/xiaomiPen/java/com/lectureboard/workspace/PenEngineProvider.kt  L1–74  app / PenEngineProvider
build.gradle.kts  L1–9  build / packaging / build.gradle
desktop/build.gradle.kts  L1–73  build / packaging / build.gradle
desktop/src/main/kotlin/com/lectureboard/workspace/DesktopInk.kt  L1–272  desktop / DesktopInk
desktop/src/main/kotlin/com/lectureboard/workspace/DesktopMain.kt  L1–92  desktop / DesktopMain
desktop/src/main/kotlin/com/lectureboard/workspace/DesktopWorkspaceMedia.kt  L1–155  desktop / DesktopWorkspaceMedia
desktop/src/test/kotlin/com/lectureboard/workspace/DesktopMediaTest.kt  L1–74  QA / workspace / DesktopMediaTest
desktop/src/test/kotlin/com/lectureboard/workspace/WorkspaceDesktopUiTest.kt  L1–54  QA / workspace / WorkspaceDesktopUiTest
desktop/src/windows/WorkspaceWindow.cs  L1–143  desktop / WorkspaceWindow
desktop/src/windows/WorkspaceWindow.manifest  L1–10  build / packaging / WorkspaceWindow
desktop/src/windows/build-host.ps1  L1–44  build / packaging / build-host
gradle.properties  L1–5  build / packaging / gradle
gradle/wrapper/gradle-wrapper.properties  L1–8  build / packaging / gradle-wrapper
gradlew  L1–251  build / packaging / gradlew
gradlew.bat  L1–94  build / packaging / gradlew
preview.cjs  L1–36  dev server
settings.gradle.kts  L1–27  build / packaging / settings.gradle
shared/build.gradle.kts  L1–44  build / packaging / build.gradle
shared/src/commonMain/kotlin/com/lectureboard/workspace/ResourcePages.kt  L1–270  shared / legacy ResourcePages
shared/src/commonMain/kotlin/com/lectureboard/workspace/WorkspaceApp.kt  L1–445  shared / legacy WorkspaceApp
shared/src/commonMain/kotlin/com/lectureboard/workspace/WorkspaceMedia.kt  L1–21  shared / legacy WorkspaceMedia
shared/src/commonMain/kotlin/com/lectureboard/workspace/WorkspaceModel.kt  L1–224  shared / legacy WorkspaceModel
shared/src/commonMain/kotlin/com/lectureboard/workspace/data/WorkspaceStore.kt  L1–434  shared / legacy WorkspaceStore
shared/src/commonTest/kotlin/com/lectureboard/workspace/data/WorkspaceSearchTest.kt  L1–41  QA / data / WorkspaceSearchTest
shared/src/desktopTest/kotlin/com/lectureboard/workspace/data/WorkspaceStorageTest.kt  L1–100  QA / data / WorkspaceStorageTest
shared/src/jvmCommonMain/kotlin/com/lectureboard/workspace/data/WorkspacePlatform.kt  L1–10  shared / legacy WorkspacePlatform
sync/server.cjs  L1–140  network / server
sync/viewer.html  L1–3  network / viewer
sync/viewer.js  L1–53  network / viewer
tests/.gitignore  L1–1  QA / tests / .gitignore
tests/board.test.cjs  L1–106  QA / tests / board.test
tests/canvas-pdf.test.cjs  L1–133  QA / tests / canvas-pdf.test
tests/catalog.test.cjs  L1–1374  QA / tests / catalog.test
tests/document-output.test.cjs  L1–139  QA / tests / document-output.test
tests/fixtures/two-pages.pdf  L1–39  QA / fixtures / two-pages
tests/group-store.test.cjs  L1–96  QA / tests / group-store.test
tests/html-preview.test.cjs  L1–136  QA / tests / html-preview.test
tests/image-input.test.cjs  L1–298  QA / tests / image-input.test
tests/jitter/README.md  L1–47  QA / jitter / README
tests/jitter/compare.cjs  L1–118  QA / jitter / compare
tests/jitter/fixture.cjs  L1–65  QA / jitter / fixture
tests/jitter/gif-fixture.cjs  L1–50  QA / jitter / gif-fixture
tests/jitter/gif.cjs  L1–88  QA / jitter / gif
tests/jitter/long-ink.cjs  L1–131  QA / jitter / long-ink
tests/jitter/probe.cjs  L1–166  QA / jitter / probe
tests/jitter/report.cjs  L1–134  QA / jitter / report
tests/jitter/run.cjs  L1–301  QA / jitter / run
tests/linked-workspace.test.cjs  L1–181  QA / tests / linked-workspace.test
tests/package-lock.json  L1–60  QA / tests / package-lock
tests/package-smoke/archive.cjs  L1–72  QA / package-smoke / archive
tests/package-smoke/paired-sync.cjs  L1–54  QA / package-smoke / paired-sync
tests/package-smoke/windows.cjs  L1–79  QA / package-smoke / windows
tests/package.json  L1–10  QA / tests / package
tests/page-runtime.test.cjs  L1–2111  QA / tests / page-runtime.test
tests/recovery.test.cjs  L1–106  QA / tests / recovery.test
tests/sync-conflicts.test.cjs  L1–40  QA / tests / sync-conflicts.test
tests/workspace.test.cjs  L1–113  QA / tests / workspace.test
web/animated-media.js  L1–135  animated media
web/appearance.js  L1–108  appearance
web/assets/print.svg  L1–1  UI asset / print
web/board-reference.js  L1–153  board reference
web/board.css  L1–75  style / board
web/board.js  L1–1058  graph + editor
web/canvas-clipboard.js  L1–100  canvas clipboard
web/canvas-pages.js  L1–223  canvas pages
web/canvas-snapshot-blocks.js  L1–86  canvas snapshot blocks
web/canvas-storage.js  L1–110  canvas storage
web/canvas-text.js  L1–190  canvas text
web/canvas.css  L1–409  style / canvas
web/canvas.js  L1–6716  editor / persistence
web/catalog.css  L1–251  style / catalog
web/catalog.js  L1–657  gallery + commands
web/colors.js  L1–45  color math
web/core-ui.js  L1–207  shared controls
web/device-settings.js  L1–163  device preferences
web/document-output.js  L1–267  document output
web/document-tools.css  L1–35  style / document-tools
web/document-tools.js  L1–259  document tools
web/export/pdf-lib-1.17.1.min.js  L1–16  vendor runtime / pdf-lib-1.17.1.min
web/folder-ui.js  L1–286  folder ui
web/group-store.js  L1–346  folder / trash
web/handwriting-text.js  L1–81  handwriting text
web/html-engine.js  L1–72  sandbox frame
web/image-adjustment.js  L1–164  image adjustment
web/image-input.js  L1–127  image input
web/index.html  L1–644  DOM + bootstrap
web/ink-painter.js  L1–275  ink painter
web/ink-replay-cache.js  L1–67  ink replay cache
web/ink-viewport-renderer.js  L1–112  ink viewport renderer
web/ink-viewport-worker.js  L1–109  ink viewport worker
web/ink2tex/runtime/ort-wasm-simd-threaded.mjs  L1–60  vendor runtime / ort-wasm-simd-threaded
web/ink2tex/runtime/ort.wasm.min.js  L1–8  vendor runtime / ort.wasm.min
web/ink2tex/tex-svg.js  L1–1  vendor runtime / tex-svg
web/ink2tex/vocab.json  L1–298  recognition vocabulary
web/ink2tex/worker.js  L1–189  inference / ink2tex
web/layer-order.js  L1–48  layer order
web/library-archive-worker.js  L1–188  library archive worker
web/library-recovery.js  L1–158  profile swap
web/library-sync.js  L1–202  library sync
web/licenses/Ink2TeX-pack.json  L1–25  attribution / provenance
web/licenses/LocalTeX-MIT.txt  L1–21  attribution / provenance
web/licenses/MathJax-LICENSE.txt  L1–202  attribution / provenance
web/licenses/ONNX-Runtime-MIT.txt  L1–21  attribution / provenance
web/licenses/PaddleOCR-Apache-2.0.txt  L1–201  attribution / provenance
web/licenses/PaddleOCR-models.txt  L1–20  attribution / provenance
web/licenses/pdf-lib-LICENSE.md  L1–21  attribution / provenance
web/licenses/pdf-lib-dependencies.txt  L1–144  attribution / provenance
web/mini-apps.css  L1–98  style / mini-apps
web/mini-apps.js  L1–788  Note PDF HTML
web/paddleocr/ch.json  L1–1  recognition vocabulary
web/paddleocr/en.json  L1–1  recognition vocabulary
web/paddleocr/th.json  L1–1  recognition vocabulary
web/paddleocr/worker.js  L1–162  inference / paddleocr
web/page-runtime.js  L1–372  viewport / input
web/panels.js  L1–129  modal input gate
web/paper-dialog.js  L1–329  paper dialog
web/paper.js  L1–58  page metrics
web/pdf-ink.js  L1–134  pdf ink
web/pdfjs/LICENSE  L1–177  attribution / provenance
web/pdfjs/cmaps/LICENSE  L1–36  attribution / provenance
web/pdfjs/pdf.min.mjs  L1–21  vendor runtime / pdf.min
web/pdfjs/pdf.worker.min.mjs  L1–21  vendor runtime / pdf.worker.min
web/pdfjs/standard_fonts/LICENSE_FOXIT  L1–27  attribution / provenance
web/pdfjs/standard_fonts/LICENSE_LIBERATION  L1–102  attribution / provenance
web/previews.js  L1–83  revision copies
web/shape-controls.js  L1–132  shape controls
web/shell.js  L1–206  navigation + sidebar
web/shortcuts.js  L1–270  accelerators
web/stylus.js  L1–84  pen bridge
web/theme.css  L1–320  style / theme
web/workspace.js  L1–186  registry + queue
```

</details>

<details><summary>ไบนารี</summary>

```text
app/src/main/res/drawable-nodpi/lecture_app_mark.png  —  UI asset / lecture_app_mark
desktop/src/windows/LectureBoard.ico  —  build / packaging / LectureBoard
gradle/wrapper/gradle-wrapper.jar  —  build / packaging / gradle-wrapper
web/assets/actions.webp  —  UI asset / actions
web/assets/app.png  —  UI asset / app
web/assets/atlas.webp  —  UI asset / atlas
web/assets/handwriting-to-text.webp  —  UI asset / handwriting-to-text
web/assets/mini-icons.webp  —  UI asset / mini-icons
web/ink2tex/decoder_step.onnx  —  ink2tex model decoder_step
web/ink2tex/encoder.onnx  —  ink2tex model encoder
web/ink2tex/runtime/ort-wasm-simd-threaded.wasm  —  vendor runtime / ort-wasm-simd-threaded
web/paddleocr/ch.onnx  —  paddleocr model ch
web/paddleocr/en.onnx  —  paddleocr model en
web/paddleocr/th.onnx  —  paddleocr model th
web/pdfjs/cmaps/78-EUC-H.bcmap  —  PDF character map
web/pdfjs/cmaps/78-EUC-V.bcmap  —  PDF character map
web/pdfjs/cmaps/78-H.bcmap  —  PDF character map
web/pdfjs/cmaps/78-RKSJ-H.bcmap  —  PDF character map
web/pdfjs/cmaps/78-RKSJ-V.bcmap  —  PDF character map
web/pdfjs/cmaps/78-V.bcmap  —  PDF character map
web/pdfjs/cmaps/78ms-RKSJ-H.bcmap  —  PDF character map
web/pdfjs/cmaps/78ms-RKSJ-V.bcmap  —  PDF character map
web/pdfjs/cmaps/83pv-RKSJ-H.bcmap  —  PDF character map
web/pdfjs/cmaps/90ms-RKSJ-H.bcmap  —  PDF character map
web/pdfjs/cmaps/90ms-RKSJ-V.bcmap  —  PDF character map
web/pdfjs/cmaps/90msp-RKSJ-H.bcmap  —  PDF character map
web/pdfjs/cmaps/90msp-RKSJ-V.bcmap  —  PDF character map
web/pdfjs/cmaps/90pv-RKSJ-H.bcmap  —  PDF character map
web/pdfjs/cmaps/90pv-RKSJ-V.bcmap  —  PDF character map
web/pdfjs/cmaps/Add-H.bcmap  —  PDF character map
web/pdfjs/cmaps/Add-RKSJ-H.bcmap  —  PDF character map
web/pdfjs/cmaps/Add-RKSJ-V.bcmap  —  PDF character map
web/pdfjs/cmaps/Add-V.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-CNS1-0.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-CNS1-1.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-CNS1-2.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-CNS1-3.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-CNS1-4.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-CNS1-5.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-CNS1-6.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-CNS1-UCS2.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-GB1-0.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-GB1-1.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-GB1-2.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-GB1-3.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-GB1-4.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-GB1-5.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-GB1-UCS2.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-Japan1-0.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-Japan1-1.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-Japan1-2.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-Japan1-3.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-Japan1-4.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-Japan1-5.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-Japan1-6.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-Japan1-UCS2.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-Korea1-0.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-Korea1-1.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-Korea1-2.bcmap  —  PDF character map
web/pdfjs/cmaps/Adobe-Korea1-UCS2.bcmap  —  PDF character map
web/pdfjs/cmaps/B5-H.bcmap  —  PDF character map
web/pdfjs/cmaps/B5-V.bcmap  —  PDF character map
web/pdfjs/cmaps/B5pc-H.bcmap  —  PDF character map
web/pdfjs/cmaps/B5pc-V.bcmap  —  PDF character map
web/pdfjs/cmaps/CNS-EUC-H.bcmap  —  PDF character map
web/pdfjs/cmaps/CNS-EUC-V.bcmap  —  PDF character map
web/pdfjs/cmaps/CNS1-H.bcmap  —  PDF character map
web/pdfjs/cmaps/CNS1-V.bcmap  —  PDF character map
web/pdfjs/cmaps/CNS2-H.bcmap  —  PDF character map
web/pdfjs/cmaps/CNS2-V.bcmap  —  PDF character map
web/pdfjs/cmaps/ETHK-B5-H.bcmap  —  PDF character map
web/pdfjs/cmaps/ETHK-B5-V.bcmap  —  PDF character map
web/pdfjs/cmaps/ETen-B5-H.bcmap  —  PDF character map
web/pdfjs/cmaps/ETen-B5-V.bcmap  —  PDF character map
web/pdfjs/cmaps/ETenms-B5-H.bcmap  —  PDF character map
web/pdfjs/cmaps/ETenms-B5-V.bcmap  —  PDF character map
web/pdfjs/cmaps/EUC-H.bcmap  —  PDF character map
web/pdfjs/cmaps/EUC-V.bcmap  —  PDF character map
web/pdfjs/cmaps/Ext-H.bcmap  —  PDF character map
web/pdfjs/cmaps/Ext-RKSJ-H.bcmap  —  PDF character map
web/pdfjs/cmaps/Ext-RKSJ-V.bcmap  —  PDF character map
web/pdfjs/cmaps/Ext-V.bcmap  —  PDF character map
web/pdfjs/cmaps/GB-EUC-H.bcmap  —  PDF character map
web/pdfjs/cmaps/GB-EUC-V.bcmap  —  PDF character map
web/pdfjs/cmaps/GB-H.bcmap  —  PDF character map
web/pdfjs/cmaps/GB-V.bcmap  —  PDF character map
web/pdfjs/cmaps/GBK-EUC-H.bcmap  —  PDF character map
web/pdfjs/cmaps/GBK-EUC-V.bcmap  —  PDF character map
web/pdfjs/cmaps/GBK2K-H.bcmap  —  PDF character map
web/pdfjs/cmaps/GBK2K-V.bcmap  —  PDF character map
web/pdfjs/cmaps/GBKp-EUC-H.bcmap  —  PDF character map
web/pdfjs/cmaps/GBKp-EUC-V.bcmap  —  PDF character map
web/pdfjs/cmaps/GBT-EUC-H.bcmap  —  PDF character map
web/pdfjs/cmaps/GBT-EUC-V.bcmap  —  PDF character map
web/pdfjs/cmaps/GBT-H.bcmap  —  PDF character map
web/pdfjs/cmaps/GBT-V.bcmap  —  PDF character map
web/pdfjs/cmaps/GBTpc-EUC-H.bcmap  —  PDF character map
web/pdfjs/cmaps/GBTpc-EUC-V.bcmap  —  PDF character map
web/pdfjs/cmaps/GBpc-EUC-H.bcmap  —  PDF character map
web/pdfjs/cmaps/GBpc-EUC-V.bcmap  —  PDF character map
web/pdfjs/cmaps/H.bcmap  —  PDF character map
web/pdfjs/cmaps/HKdla-B5-H.bcmap  —  PDF character map
web/pdfjs/cmaps/HKdla-B5-V.bcmap  —  PDF character map
web/pdfjs/cmaps/HKdlb-B5-H.bcmap  —  PDF character map
web/pdfjs/cmaps/HKdlb-B5-V.bcmap  —  PDF character map
web/pdfjs/cmaps/HKgccs-B5-H.bcmap  —  PDF character map
web/pdfjs/cmaps/HKgccs-B5-V.bcmap  —  PDF character map
web/pdfjs/cmaps/HKm314-B5-H.bcmap  —  PDF character map
web/pdfjs/cmaps/HKm314-B5-V.bcmap  —  PDF character map
web/pdfjs/cmaps/HKm471-B5-H.bcmap  —  PDF character map
web/pdfjs/cmaps/HKm471-B5-V.bcmap  —  PDF character map
web/pdfjs/cmaps/HKscs-B5-H.bcmap  —  PDF character map
web/pdfjs/cmaps/HKscs-B5-V.bcmap  —  PDF character map
web/pdfjs/cmaps/Hankaku.bcmap  —  PDF character map
web/pdfjs/cmaps/Hiragana.bcmap  —  PDF character map
web/pdfjs/cmaps/KSC-EUC-H.bcmap  —  PDF character map
web/pdfjs/cmaps/KSC-EUC-V.bcmap  —  PDF character map
web/pdfjs/cmaps/KSC-H.bcmap  —  PDF character map
web/pdfjs/cmaps/KSC-Johab-H.bcmap  —  PDF character map
web/pdfjs/cmaps/KSC-Johab-V.bcmap  —  PDF character map
web/pdfjs/cmaps/KSC-V.bcmap  —  PDF character map
web/pdfjs/cmaps/KSCms-UHC-H.bcmap  —  PDF character map
web/pdfjs/cmaps/KSCms-UHC-HW-H.bcmap  —  PDF character map
web/pdfjs/cmaps/KSCms-UHC-HW-V.bcmap  —  PDF character map
web/pdfjs/cmaps/KSCms-UHC-V.bcmap  —  PDF character map
web/pdfjs/cmaps/KSCpc-EUC-H.bcmap  —  PDF character map
web/pdfjs/cmaps/KSCpc-EUC-V.bcmap  —  PDF character map
web/pdfjs/cmaps/Katakana.bcmap  —  PDF character map
web/pdfjs/cmaps/NWP-H.bcmap  —  PDF character map
web/pdfjs/cmaps/NWP-V.bcmap  —  PDF character map
web/pdfjs/cmaps/RKSJ-H.bcmap  —  PDF character map
web/pdfjs/cmaps/RKSJ-V.bcmap  —  PDF character map
web/pdfjs/cmaps/Roman.bcmap  —  PDF character map
web/pdfjs/cmaps/UniCNS-UCS2-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniCNS-UCS2-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniCNS-UTF16-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniCNS-UTF16-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniCNS-UTF32-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniCNS-UTF32-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniCNS-UTF8-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniCNS-UTF8-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniGB-UCS2-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniGB-UCS2-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniGB-UTF16-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniGB-UTF16-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniGB-UTF32-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniGB-UTF32-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniGB-UTF8-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniGB-UTF8-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJIS-UCS2-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJIS-UCS2-HW-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJIS-UCS2-HW-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJIS-UCS2-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJIS-UTF16-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJIS-UTF16-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJIS-UTF32-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJIS-UTF32-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJIS-UTF8-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJIS-UTF8-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJIS2004-UTF16-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJIS2004-UTF16-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJIS2004-UTF32-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJIS2004-UTF32-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJIS2004-UTF8-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJIS2004-UTF8-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJISPro-UCS2-HW-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJISPro-UCS2-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJISPro-UTF8-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJISX0213-UTF32-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJISX0213-UTF32-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJISX02132004-UTF32-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniJISX02132004-UTF32-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniKS-UCS2-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniKS-UCS2-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniKS-UTF16-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniKS-UTF16-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniKS-UTF32-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniKS-UTF32-V.bcmap  —  PDF character map
web/pdfjs/cmaps/UniKS-UTF8-H.bcmap  —  PDF character map
web/pdfjs/cmaps/UniKS-UTF8-V.bcmap  —  PDF character map
web/pdfjs/cmaps/V.bcmap  —  PDF character map
web/pdfjs/cmaps/WP-Symbol.bcmap  —  PDF character map
web/pdfjs/standard_fonts/FoxitDingbats.pfb  —  PDF font
web/pdfjs/standard_fonts/FoxitFixed.pfb  —  PDF font
web/pdfjs/standard_fonts/FoxitFixedBold.pfb  —  PDF font
web/pdfjs/standard_fonts/FoxitFixedBoldItalic.pfb  —  PDF font
web/pdfjs/standard_fonts/FoxitFixedItalic.pfb  —  PDF font
web/pdfjs/standard_fonts/FoxitSerif.pfb  —  PDF font
web/pdfjs/standard_fonts/FoxitSerifBold.pfb  —  PDF font
web/pdfjs/standard_fonts/FoxitSerifBoldItalic.pfb  —  PDF font
web/pdfjs/standard_fonts/FoxitSerifItalic.pfb  —  PDF font
web/pdfjs/standard_fonts/FoxitSymbol.pfb  —  PDF font
web/pdfjs/standard_fonts/LiberationSans-Bold.ttf  —  PDF font
web/pdfjs/standard_fonts/LiberationSans-BoldItalic.ttf  —  PDF font
web/pdfjs/standard_fonts/LiberationSans-Italic.ttf  —  PDF font
web/pdfjs/standard_fonts/LiberationSans-Regular.ttf  —  PDF font
```

</details>

## ภาคผนวก B · สัญญาและลำดับเริ่มระบบ

ลำดับที่พบจริงใน HTML ตามด้วยผังการใช้งานโดยตรง `ชื่อ@บรรทัด` หมายถึงบรรทัดในไฟล์หัวข้อปัจจุบัน OUT คือการกำหนดค่า global, IN คือการเข้าถึง member ที่เห็นตรง ๆ รวม host injection, CLASS แสดง lexical bindings ที่ใช้นอกไฟล์ สัญลักษณ์ภายในและ handler อยู่ภาค C การส่งผ่าน alias หรือ callback อาจสร้าง edge เพิ่ม ตรวจผู้เรียกเมื่อต้องเปลี่ยนลำดับ

<details><summary>ลำดับ script และ global</summary>

```text
web/index.html:9 <script src="colors.js"></script>
web/index.html:10 <script src="appearance.js"></script>
web/index.html:605 <script src="device-settings.js"></script>
web/index.html:606 <script src="shortcuts.js"></script>
web/index.html:607 <script src="panels.js"></script>
web/index.html:608 <script src="stylus.js"></script>
web/index.html:609 <script src="shell.js"></script>
web/index.html:610 <script src="paper.js"></script>
web/index.html:611 <script src="page-runtime.js"></script>
web/index.html:612 <script src="core-ui.js"></script>
web/index.html:613 <script src="document-output.js"></script>
web/index.html:614 <script src="workspace.js"></script>
web/index.html:615 <script src="previews.js"></script>
web/index.html:616 <script src="html-engine.js"></script>
web/index.html:617 <script src="paper-dialog.js"></script>
web/index.html:618 <script src="document-tools.js"></script>
web/index.html:619 <script src="pdf-ink.js"></script>
web/index.html:620 <script src="mini-apps.js"></script>
web/index.html:621 <script src="board-reference.js"></script>
web/index.html:622 <script src="animated-media.js"></script>
web/index.html:623 <script src="board.js"></script>
web/index.html:624 <script src="group-store.js"></script>
web/index.html:625 <script src="folder-ui.js"></script>
web/index.html:626 <script src="catalog.js"></script>
web/index.html:627 <script src="library-recovery.js"></script>
web/index.html:628 <script src="library-sync.js"></script>
web/index.html:629 <script src="canvas-snapshot-blocks.js"></script>
web/index.html:630 <script src="canvas-storage.js"></script>
web/index.html:631 <script src="canvas-pages.js"></script>
web/index.html:632 <script src="ink-painter.js"></script>
web/index.html:633 <script src="ink-replay-cache.js"></script>
web/index.html:634 <script src="ink-viewport-renderer.js"></script>
web/index.html:635 <script src="layer-order.js"></script>
web/index.html:636 <script src="canvas-clipboard.js"></script>
web/index.html:637 <script src="shape-controls.js"></script>
web/index.html:638 <script src="canvas-text.js"></script>
web/index.html:639 <script src="image-input.js"></script>
web/index.html:640 <script src="image-adjustment.js"></script>
web/index.html:641 <script src="handwriting-text.js"></script>
web/index.html:642 <script src="canvas.js"></script>
preview.cjs
OUT module.exports@36
sync/server.cjs
OUT module.exports@134
web/animated-media.js
OUT window.lectureMotion@134
IN window.LectureImageAdjustment@46 window.lectureCanvasStorage@118,122,130
web/appearance.js
IN window.lectureColors@8 window.lecturePanels@99 window.lectureUI@88
web/board-reference.js
OUT window.lectureBoardReference@151
IN window.lectureMiniApps@51,68 window.lecturePages@131,142 window.lecturePanels@149 window.lecturePaper@73
   window.lecturePreviews@50,152
web/board.js
OUT window.lectureBoard@1037
IN window.lectureBoardReference@7 window.lectureCanvasStorage@261,274,1042,1043,1049
   window.lectureCatalog@149,390,401,401,420,449 window.lectureDeviceSettings@11 window.lectureGroups@393,396
   window.lectureLayers@572 window.lectureLinks@461,972,1000,1023 window.lectureMotion@8 window.lectureOutput@355,368,375,380
   window.lecturePages@436,906 window.lecturePanels@593,735 window.lecturePaper@231,241,321,438,769 window.lecturePreviews@67
   window.lectureShowScreen@158,1034 window.lectureStylus@34 window.lectureTheme@13,52
   window.lectureUI@152,202,429,472,587,588,703 window.lectureWorkspace@3,68
web/canvas-clipboard.js
OUT window.lectureClipboard@99
IN window.chrome@99
web/canvas-pages.js
IN window.lectureDeviceSettings@77,84 window.lecturePaper@152,157
CLASS CanvasPageStack@126 CanvasPages@2 InkViewport@76,91,186
web/canvas-snapshot-blocks.js
OUT globalThis.lectureSnapshotBlocks@2
web/canvas-storage.js
OUT window.lectureCanvasStorage@20
IN globalThis.lectureSnapshotBlocks@8 window.lectureWorkspace@4,13
web/canvas-text.js
OUT window.lectureCanvasText@189
web/canvas.js
OUT globalThis.MathJax@1063 window.lectureCanvas@6621
IN globalThis.MathJax@1083,1083 window.LectureImageAdjustment@3484 window.LectureImageInput@3408
   window.lectureCanvas@6686,6689,6691,6697 window.lectureCanvasStorage@5179,5229,6626 window.lectureCanvasText@351
   window.lectureCatalog@5264,6660,6675,6675 window.lectureClipboard@2173,2187,2192,5757 window.lectureColors@311
   window.lectureDeviceSettings@374,543 window.lectureGroups@6666,6671 window.lectureHandwriting@2936 window.lectureLayers@2149
   window.lectureLinks@5365,5864,5924,6618,6681 window.lectureLoadPdfJs@3722 window.lectureMotion@496
   window.lectureOutput@6281,6611,6620 window.lecturePages@338,1659,3959,5972
   window.lecturePanels@616,2183,2878,3266,3269,3273,3311,3511,3720,4420,4426,5483,5523,5680 window.lecturePaper@619,3913
   window.lecturePaperDialog@4931,5216 window.lecturePdfAssets@3725 window.lecturePreviews@4299,4741,6396,6406,6477,6574,6575
   window.lectureShapes@1342,1793,1874,2044,2045,2058,2059,4883,4884 window.lectureShortcuts@6138 window.lectureShowScreen@313
   window.lectureSnapshotBlocks@5174,6376 window.lectureStylus@3899,4042,4062,4311,5744 window.lectureUI@6594,6595,6617
   window.lectureWorkspace@3885,5341,5504,5537,6476,6519,6644,6674,6687
CLASS CanvasPageStack@320 CanvasPages@501,5262,5272,6501,6545,6571,6623,6637 InkReplayCache@1447,1486,1639
   InkViewport@1431,1438,1451,1453,1455,1466,1621,1624,1660 InkViewportRenderer@1448,1657,6335,6337 createInkPainter@620
web/catalog.js
OUT window.lectureCatalog@656
IN window.lectureBoard@223 window.lectureFolderUI@545,632 window.lectureGroups@330,331,504,505,522,523,546,615
   window.lecturePanels@252,415,429,499,573,584,585,589,606,635 window.lecturePreviews@216,219 window.lectureRecovery@463
   window.lectureShortcuts@635,640,644 window.lectureShowScreen@371 window.lectureTheme@21,234,246,248
   window.lectureUI@240,245,271,273 window.lectureWorkspace@22
web/colors.js
OUT window.lectureColors@41
web/core-ui.js
OUT window.lectureUI@206
IN window.lectureLinks@183 window.lectureOutput@184 window.lecturePages@73,74,82,94 window.lecturePanels@151,158,181,197
web/device-settings.js
OUT window.lectureDeviceSettings@150
IN window.lecturePaper@155 window.lectureUI@106
web/document-output.js
OUT window.lectureOutput@266
IN window.lecturePanels@217,263 window.lectureUI@251
web/document-tools.js
OUT window.lectureLinks@257
IN window.lectureBoard@25 window.lectureCanvas@25,111 window.lectureMiniApps@25,71,94,94,189,193,193,213,252
   window.lecturePanels@21 window.lectureSync@118,118 window.lectureWorkspace@3,205
web/folder-ui.js
OUT window.lectureFolderUI@285
IN window.lecturePanels@283 window.lectureTheme@98 window.lectureUI@246,257
web/group-store.js
OUT window.lectureGroups@344
IN window.lectureWorkspace@5,6,13
web/handwriting-text.js
OUT window.lectureHandwriting@70
IN window.lecturePanels@78
web/html-engine.js
OUT window.lectureHTML@71
IN window.lectureOutput@54
web/image-adjustment.js
OUT window.LectureImageAdjustment@162
web/image-input.js
OUT window.LectureImageInput@126
IN window.lecturePanels@59
web/ink-painter.js
CLASS createInkPainter@2
web/ink-replay-cache.js
CLASS InkReplayCache@3,33,35,40,45,50,53 InkViewport@5
web/ink-viewport-renderer.js
CLASS InkViewportRenderer@2,19,52,102
web/ink-viewport-worker.js
CLASS createInkPainter@11
web/ink2tex/worker.js
OUT self.onmessage@180
web/layer-order.js
OUT window.lectureLayers@47
IN window.lectureLinks@33
web/library-archive-worker.js
OUT self.onmessage@183
IN self.lectureSnapshotBlocks@78
web/library-recovery.js
OUT window.lectureRecovery@157
IN window.lectureBoard@75 window.lectureCanvas@73,74 window.lectureCatalog@31 window.lectureGroups@5 window.lectureMiniApps@73
   window.lectureOutput@147 window.lecturePanels@51,141 window.lectureWorkspace@3
web/library-sync.js
OUT window.lectureSync@200
IN window.lectureBoard@37,52 window.lectureCanvas@31,52,64 window.lectureCatalog@137
   window.lectureGroups@51,56,119,120,121,125,126,129,132 window.lectureLinks@4 window.lectureMiniApps@39,42,52,64,90,115
   window.lectureOutput@28,35,43,45 window.lecturePdfInk@45 window.lectureWorkspace@3,58,128
web/mini-apps.js
OUT window.lectureMiniApps@755
IN window.lectureBoardReference@785 window.lectureCatalog@331,373,375,375 window.lectureDeviceSettings@16
   window.lectureGroups@391,394 window.lectureHTML@424,496,500 window.lectureLinks@534,543,674 window.lectureLoadPdfJs@367,628
   window.lectureOutput@413 window.lecturePages@322 window.lecturePdfAssets@368 window.lecturePdfInk@419,591,713
   window.lecturePreviews@109,742 window.lectureShowScreen@323,675 window.lectureStylus@650 window.lectureTheme@4
   window.lectureUI@446,461 window.lectureWorkspace@5,9,42,101,781
web/paddleocr/worker.js
OUT self.onmessage@137
web/page-runtime.js
OUT window.lecturePages@371
IN window.lectureDeviceSettings@47 window.lecturePanels@35 window.lecturePaperDialog@186 window.lectureShortcuts@177
   window.lectureUI@30,264
web/panels.js
OUT window.lecturePanels@127
IN window.lectureDeviceSettings@7 window.lectureShortcuts@115,115 window.lectureStylus@39
web/paper-dialog.js
OUT window.lecturePaperDialog@328
IN window.lectureColors@6 window.lectureMiniApps@50 window.lecturePanels@65 window.lecturePaper@5
   window.lectureUI@17,18,72,97,149,187,198,234
web/paper.js
OUT window.lecturePaper@57
IN window.lectureColors@27
web/pdf-ink.js
OUT window.lecturePdfInk@133
IN window.lectureOutput@108
web/previews.js
OUT window.lecturePreviews@68
IN window.lectureDeviceSettings@5 window.lectureHTML@52 window.lectureMiniApps@50,58 window.lectureWorkspace@8,13
web/shape-controls.js
OUT window.lectureShapes@131
web/shell.js
OUT window.lectureLaunch@165 window.lectureLoadPdfJs@199 window.lectureNavigateBack@180 window.lecturePdfAssets@194
   window.lectureShowScreen@169 window.lectureTheme@129
IN window.lectureBoard@157,184 window.lectureCanvas@142,155,175,182 window.lectureCatalog@143,158,162,167,185
   window.lectureLaunch@178 window.lectureLinks@135,140 window.lectureMiniApps@144,183 window.lectureNavigateBack@189
   window.lecturePanels@141,152,181 window.lectureShortcuts@189,189 window.lectureStylus@156
web/shortcuts.js
OUT window.lectureShortcuts@251
IN window.lecturePanels@108 window.lectureStylus@116
web/stylus.js
OUT window.lectureStylus@71
IN window.lecturePanels@11,12 window.lectureShortcuts@17,30,30,43,44,48,49,56,66
web/workspace.js
OUT window.lectureWorkspace@185
IN window.lectureGroups@37,63
```

</details>

<details><summary>Direct global edges · จุดอ่าน → จุดประกาศ</summary>

```text
SCC 24
  web/board-reference.js
  web/board.js
  web/canvas.js
  web/catalog.js
  web/core-ui.js
  web/device-settings.js
  web/document-output.js
  web/document-tools.js
  web/folder-ui.js
  web/handwriting-text.js
  web/html-engine.js
  web/image-input.js
  web/layer-order.js
  web/library-recovery.js
  web/library-sync.js
  web/mini-apps.js
  web/page-runtime.js
  web/panels.js
  web/paper-dialog.js
  web/pdf-ink.js
  web/previews.js
  web/shell.js
  web/shortcuts.js
  web/stylus.js
SCC 2
  web/group-store.js
  web/workspace.js
web/animated-media.js:118 -> web/canvas-storage.js:20 [window.lectureCanvasStorage]
web/animated-media.js:46 -> web/image-adjustment.js:162 [window.LectureImageAdjustment]
web/appearance.js:8 -> web/colors.js:41 [window.lectureColors]
web/appearance.js:88 -> web/core-ui.js:206 [window.lectureUI]
web/appearance.js:99 -> web/panels.js:127 [window.lecturePanels]
web/board-reference.js:51 -> web/mini-apps.js:755 [window.lectureMiniApps]
web/board-reference.js:131 -> web/page-runtime.js:371 [window.lecturePages]
web/board-reference.js:149 -> web/panels.js:127 [window.lecturePanels]
web/board-reference.js:73 -> web/paper.js:57 [window.lecturePaper]
web/board-reference.js:50 -> web/previews.js:68 [window.lecturePreviews]
web/board.js:8 -> web/animated-media.js:134 [window.lectureMotion]
web/board.js:7 -> web/board-reference.js:151 [window.lectureBoardReference]
web/board.js:261 -> web/canvas-storage.js:20 [window.lectureCanvasStorage]
web/board.js:149 -> web/catalog.js:656 [window.lectureCatalog]
web/board.js:152 -> web/core-ui.js:206 [window.lectureUI]
web/board.js:11 -> web/device-settings.js:150 [window.lectureDeviceSettings]
web/board.js:355 -> web/document-output.js:266 [window.lectureOutput]
web/board.js:461 -> web/document-tools.js:257 [window.lectureLinks]
web/board.js:393 -> web/group-store.js:344 [window.lectureGroups]
web/board.js:572 -> web/layer-order.js:47 [window.lectureLayers]
web/board.js:436 -> web/page-runtime.js:371 [window.lecturePages]
web/board.js:593 -> web/panels.js:127 [window.lecturePanels]
web/board.js:231 -> web/paper.js:57 [window.lecturePaper]
web/board.js:67 -> web/previews.js:68 [window.lecturePreviews]
web/board.js:13 -> web/shell.js:129 [window.lectureTheme]
web/board.js:34 -> web/stylus.js:71 [window.lectureStylus]
web/board.js:3 -> web/workspace.js:185 [window.lectureWorkspace]
web/canvas-pages.js:77 -> web/device-settings.js:150 [window.lectureDeviceSettings]
web/canvas-pages.js:152 -> web/paper.js:57 [window.lecturePaper]
web/canvas-storage.js:8 -> web/canvas-snapshot-blocks.js:2 [globalThis.lectureSnapshotBlocks]
web/canvas-storage.js:4 -> web/workspace.js:185 [window.lectureWorkspace]
web/canvas.js:496 -> web/animated-media.js:134 [window.lectureMotion]
web/canvas.js:2173 -> web/canvas-clipboard.js:99 [window.lectureClipboard]
web/canvas.js:5179 -> web/canvas-storage.js:20 [window.lectureCanvasStorage]
web/canvas.js:351 -> web/canvas-text.js:189 [window.lectureCanvasText]
web/canvas.js:5264 -> web/catalog.js:656 [window.lectureCatalog]
web/canvas.js:311 -> web/colors.js:41 [window.lectureColors]
web/canvas.js:6594 -> web/core-ui.js:206 [window.lectureUI]
web/canvas.js:374 -> web/device-settings.js:150 [window.lectureDeviceSettings]
web/canvas.js:6281 -> web/document-output.js:266 [window.lectureOutput]
web/canvas.js:5365 -> web/document-tools.js:257 [window.lectureLinks]
web/canvas.js:6666 -> web/group-store.js:344 [window.lectureGroups]
web/canvas.js:2936 -> web/handwriting-text.js:70 [window.lectureHandwriting]
web/canvas.js:3484 -> web/image-adjustment.js:162 [window.LectureImageAdjustment]
web/canvas.js:3408 -> web/image-input.js:126 [window.LectureImageInput]
web/canvas.js:2149 -> web/layer-order.js:47 [window.lectureLayers]
web/canvas.js:338 -> web/page-runtime.js:371 [window.lecturePages]
web/canvas.js:616 -> web/panels.js:127 [window.lecturePanels]
web/canvas.js:4931 -> web/paper-dialog.js:328 [window.lecturePaperDialog]
web/canvas.js:619 -> web/paper.js:57 [window.lecturePaper]
web/canvas.js:4299 -> web/previews.js:68 [window.lecturePreviews]
web/canvas.js:1342 -> web/shape-controls.js:131 [window.lectureShapes]
web/canvas.js:313 -> web/shell.js:169 [window.lectureShowScreen]
web/canvas.js:6138 -> web/shortcuts.js:251 [window.lectureShortcuts]
web/canvas.js:3899 -> web/stylus.js:71 [window.lectureStylus]
web/canvas.js:3885 -> web/workspace.js:185 [window.lectureWorkspace]
web/catalog.js:223 -> web/board.js:1037 [window.lectureBoard]
web/catalog.js:240 -> web/core-ui.js:206 [window.lectureUI]
web/catalog.js:545 -> web/folder-ui.js:285 [window.lectureFolderUI]
web/catalog.js:330 -> web/group-store.js:344 [window.lectureGroups]
web/catalog.js:463 -> web/library-recovery.js:157 [window.lectureRecovery]
web/catalog.js:252 -> web/panels.js:127 [window.lecturePanels]
web/catalog.js:216 -> web/previews.js:68 [window.lecturePreviews]
web/catalog.js:21 -> web/shell.js:129 [window.lectureTheme]
web/catalog.js:635 -> web/shortcuts.js:251 [window.lectureShortcuts]
web/catalog.js:22 -> web/workspace.js:185 [window.lectureWorkspace]
web/core-ui.js:184 -> web/document-output.js:266 [window.lectureOutput]
web/core-ui.js:183 -> web/document-tools.js:257 [window.lectureLinks]
web/core-ui.js:73 -> web/page-runtime.js:371 [window.lecturePages]
web/core-ui.js:151 -> web/panels.js:127 [window.lecturePanels]
web/device-settings.js:106 -> web/core-ui.js:206 [window.lectureUI]
web/device-settings.js:155 -> web/paper.js:57 [window.lecturePaper]
web/document-output.js:251 -> web/core-ui.js:206 [window.lectureUI]
web/document-output.js:217 -> web/panels.js:127 [window.lecturePanels]
web/document-tools.js:25 -> web/board.js:1037 [window.lectureBoard]
web/document-tools.js:25 -> web/canvas.js:6621 [window.lectureCanvas]
web/document-tools.js:118 -> web/library-sync.js:200 [window.lectureSync]
web/document-tools.js:25 -> web/mini-apps.js:755 [window.lectureMiniApps]
web/document-tools.js:21 -> web/panels.js:127 [window.lecturePanels]
web/document-tools.js:3 -> web/workspace.js:185 [window.lectureWorkspace]
web/folder-ui.js:246 -> web/core-ui.js:206 [window.lectureUI]
web/folder-ui.js:283 -> web/panels.js:127 [window.lecturePanels]
web/folder-ui.js:98 -> web/shell.js:129 [window.lectureTheme]
web/group-store.js:5 -> web/workspace.js:185 [window.lectureWorkspace]
web/handwriting-text.js:78 -> web/panels.js:127 [window.lecturePanels]
web/html-engine.js:54 -> web/document-output.js:266 [window.lectureOutput]
web/image-input.js:59 -> web/panels.js:127 [window.lecturePanels]
web/layer-order.js:33 -> web/document-tools.js:257 [window.lectureLinks]
web/library-recovery.js:75 -> web/board.js:1037 [window.lectureBoard]
web/library-recovery.js:73 -> web/canvas.js:6621 [window.lectureCanvas]
web/library-recovery.js:31 -> web/catalog.js:656 [window.lectureCatalog]
web/library-recovery.js:147 -> web/document-output.js:266 [window.lectureOutput]
web/library-recovery.js:5 -> web/group-store.js:344 [window.lectureGroups]
web/library-recovery.js:73 -> web/mini-apps.js:755 [window.lectureMiniApps]
web/library-recovery.js:51 -> web/panels.js:127 [window.lecturePanels]
web/library-recovery.js:3 -> web/workspace.js:185 [window.lectureWorkspace]
web/library-sync.js:37 -> web/board.js:1037 [window.lectureBoard]
web/library-sync.js:31 -> web/canvas.js:6621 [window.lectureCanvas]
web/library-sync.js:137 -> web/catalog.js:656 [window.lectureCatalog]
web/library-sync.js:28 -> web/document-output.js:266 [window.lectureOutput]
web/library-sync.js:4 -> web/document-tools.js:257 [window.lectureLinks]
web/library-sync.js:51 -> web/group-store.js:344 [window.lectureGroups]
web/library-sync.js:39 -> web/mini-apps.js:755 [window.lectureMiniApps]
web/library-sync.js:45 -> web/pdf-ink.js:133 [window.lecturePdfInk]
web/library-sync.js:3 -> web/workspace.js:185 [window.lectureWorkspace]
web/mini-apps.js:785 -> web/board-reference.js:151 [window.lectureBoardReference]
web/mini-apps.js:331 -> web/catalog.js:656 [window.lectureCatalog]
web/mini-apps.js:446 -> web/core-ui.js:206 [window.lectureUI]
web/mini-apps.js:16 -> web/device-settings.js:150 [window.lectureDeviceSettings]
web/mini-apps.js:413 -> web/document-output.js:266 [window.lectureOutput]
web/mini-apps.js:534 -> web/document-tools.js:257 [window.lectureLinks]
web/mini-apps.js:391 -> web/group-store.js:344 [window.lectureGroups]
web/mini-apps.js:424 -> web/html-engine.js:71 [window.lectureHTML]
web/mini-apps.js:322 -> web/page-runtime.js:371 [window.lecturePages]
web/mini-apps.js:419 -> web/pdf-ink.js:133 [window.lecturePdfInk]
web/mini-apps.js:109 -> web/previews.js:68 [window.lecturePreviews]
web/mini-apps.js:4 -> web/shell.js:129 [window.lectureTheme]
web/mini-apps.js:650 -> web/stylus.js:71 [window.lectureStylus]
web/mini-apps.js:5 -> web/workspace.js:185 [window.lectureWorkspace]
web/page-runtime.js:30 -> web/core-ui.js:206 [window.lectureUI]
web/page-runtime.js:47 -> web/device-settings.js:150 [window.lectureDeviceSettings]
web/page-runtime.js:35 -> web/panels.js:127 [window.lecturePanels]
web/page-runtime.js:186 -> web/paper-dialog.js:328 [window.lecturePaperDialog]
web/page-runtime.js:177 -> web/shortcuts.js:251 [window.lectureShortcuts]
web/panels.js:7 -> web/device-settings.js:150 [window.lectureDeviceSettings]
web/panels.js:115 -> web/shortcuts.js:251 [window.lectureShortcuts]
web/panels.js:39 -> web/stylus.js:71 [window.lectureStylus]
web/paper-dialog.js:6 -> web/colors.js:41 [window.lectureColors]
web/paper-dialog.js:17 -> web/core-ui.js:206 [window.lectureUI]
web/paper-dialog.js:50 -> web/mini-apps.js:755 [window.lectureMiniApps]
web/paper-dialog.js:65 -> web/panels.js:127 [window.lecturePanels]
web/paper-dialog.js:5 -> web/paper.js:57 [window.lecturePaper]
web/paper.js:27 -> web/colors.js:41 [window.lectureColors]
web/pdf-ink.js:108 -> web/document-output.js:266 [window.lectureOutput]
web/previews.js:5 -> web/device-settings.js:150 [window.lectureDeviceSettings]
web/previews.js:52 -> web/html-engine.js:71 [window.lectureHTML]
web/previews.js:50 -> web/mini-apps.js:755 [window.lectureMiniApps]
web/previews.js:8 -> web/workspace.js:185 [window.lectureWorkspace]
web/shell.js:157 -> web/board.js:1037 [window.lectureBoard]
web/shell.js:142 -> web/canvas.js:6621 [window.lectureCanvas]
web/shell.js:143 -> web/catalog.js:656 [window.lectureCatalog]
web/shell.js:135 -> web/document-tools.js:257 [window.lectureLinks]
web/shell.js:144 -> web/mini-apps.js:755 [window.lectureMiniApps]
web/shell.js:141 -> web/panels.js:127 [window.lecturePanels]
web/shell.js:189 -> web/shortcuts.js:251 [window.lectureShortcuts]
web/shell.js:156 -> web/stylus.js:71 [window.lectureStylus]
web/shortcuts.js:108 -> web/panels.js:127 [window.lecturePanels]
web/shortcuts.js:116 -> web/stylus.js:71 [window.lectureStylus]
web/stylus.js:11 -> web/panels.js:127 [window.lecturePanels]
web/stylus.js:17 -> web/shortcuts.js:251 [window.lectureShortcuts]
web/workspace.js:37 -> web/group-store.js:344 [window.lectureGroups]
```

</details>

## ภาคผนวก C · ดัชนีตรวจทีละจุด

- `FN` ชื่อสัญลักษณ์ที่ผูกชื่อได้ `EV` เหตุการณ์/observer + target ที่ลงทะเบียน รวม assignment แบบ on… และขยาย array ที่ระบุชื่อตรง `SEND` จุดส่ง event/ข้อความ `LIFE` channel, IDB, attach, release, worker และการยกเลิก `TIME` schedule รวม helper ที่มีชื่อเดียวกัน
- `LOOP?` ให้ถือว่าต้องพิสูจน์เพดานทุกจุด รวม loop ตามขนาด input, array traversal, cursor, `rec?` self-call ที่ชื่อเดียวกัน บางตำแหน่งมีการเช็คภายนอกแล้ว เครื่องหมายนี้ไม่ยืนยันว่า infinite หรือช้า ตรวจจำนวนสูงสุด เงินเวลาและทางออกพร้อมกัน รวม async re-entry ใน TIME/LIFE ด้วย
- `SYNC?` จุดที่อาจ block เช่น serialization, readback, layout และ DOM mutation รวมงาน worker/server เพื่อแยกต้นทุน `LS` localStorage โดยตรง `NUM` ตัวเลขดิบทุก numeric literal ใน JS รวมค่าเริ่มต้นและค่าทางคณิตศาสตร์ที่ไม่ใช่ policy เลขบรรทัดซ้ำเมื่อค่าซ้ำ
- `TXT` เลขใน string/template และ declarative attributes เป็นการคัดกรองเชิงข้อความ อาจรวมสี ชื่อรุ่นและ comments `NATIVE` สัญลักษณ์/การผูกเหตุการณ์/จุดเสี่ยงจาก native และสคริปต์อื่น ใช้ Tree-sitter ช่วยหา numeric nodes และ regular expressions รายบรรทัดเสริม รวม style, XML และ CI
- แถวหนึ่งอาจมีหลายรายการโดยใช้รูป `token@L,L` ละตัว L กรณี dynamic name หรือชื่อซ้อนอาจมีทั้งผลเกินและผลตกหล่น โดยเฉพาะ indirect recursion, native callbacks, string-generated code และ framework internals ใช้เป็น review queue ระดับซอร์ส ยังไม่ใช่ผลพิสูจน์ hard bound หรือ leak

<details><summary>.github/scripts/android-smoke.py · L1–101</summary>

```text
NUM .2@33,39,60 0@59 1@58 137@36 16000@61 2@52,52 25@21 45@25
TXT .2@33,39,60 0@59 1@58 111@84,87,95 113@82 137@36 16000@61 2@52,52 25@21 29@82 45@25 5632849170@14 879401623@13
NATIVE def adb@18 def find@24 def launch@67 def main@71 def tap@64 launch@77,91 sleep@33,39,60
LOOP? any@54 find@24,65,89,97 for@43,53,54,76 map@49 while@27
```

</details>

<details><summary>.github/scripts/check-package.py · L1–37</summary>

```text
NUM 0@26
TXT 0@26
NATIVE def main@7
LOOP? for@25,28
```

</details>

<details><summary>.github/scripts/start-emulator.sh · L1–25</summary>

```text
TXT 0666@5 1@19,21,23,23 100@22 2@19,21,23 240@20,21 35@3 5554@19,20,21,25 82@25 99@5
NATIVE sleep@21
LOOP? do@21 for@20 until@21
```

</details>

<details><summary>.github/workflows/ci.yml · L1–375</summary>

```text
TXT 0@32,32,32,68,76,85,85,86,86,109,174,193,198,200,202,259,265,317,325,345 0.1@25,125,184 0.2@169,254,260,308,312 000@220
   1@34,68,69,70,151,199,203,220,223,224,234,338 1.0@37 10@271 16@331,333 17@131,190 2@49,85,199,371 20@21,64,198
   2022@59,122,270 24@39,96,219 24.04@20,57,58,181,298 256@335 3@25,73,125,184,273,305 3.0@128,187 30@71,226 35@299
   35.0@193,317,325 36@193 4@331,333 40@86 429@202 50@123,182 5554@211,222,247,342 60@198 9@32,32,32,85,86
   9000827@241,276,280,308,312 949@37,94,217
NATIVE delay@198,202,205 sleep@205
LOOP? do@198,370 for@198,370 repeat@110,111,112,112
```

</details>

<details><summary>app/build.gradle.kts · L1–70</summary>

```text
NUM 26@19 36@15,21 55@22
TXT 0@62,68,69 01@61 1.11@62 1.3@69 1.7@68 2@67 2.9@63 2025.12@61 26@19 36@15,21 4@63 4.13@67 55@22
LOOP? for@38
```

</details>

<details><summary>app/src/androidTest/java/com/lectureboard/workspace/StylusShortcutTest.kt · L1–98</summary>

```text
NUM 0@23,44,45,58,58,61,66,66,66,66,66 0.5f@64 0f@64 1@59,59,65 12@38 1f@66,66 2@56 5@35 50@39
TXT 0@23,44,45,58,58,61,64,66,66,66,66,66 0.5@64 1@59,59,65,66,66,95 12@38 2@52,52,56 5@35 50@39
NATIVE class StylusShortcutTest@20 evaluateJavascript@34 fun awaitCondition@37 fun browser@21 fun evaluate@32 fun press@42 fun
   singleAndDoubleBarrelPressReachTheActiveCanvas@27 fun tapWithPen@49 launch@29 onActivity@31,42 sleep@39
LOOP? for@23,63 map@53 until@23 while@39
```

</details>

<details><summary>app/src/main/AndroidManifest.xml · L1–29</summary>

```text
TXT 1.0@1 8@1
LOOP? filter@23,26
```

</details>

<details><summary>app/src/main/java/com/lectureboard/workspace/AndroidWorkspaceMedia.kt · L1–134</summary>

```text
NUM 0@33,41,122 1@123,124,126,127 100@104
TXT 0@33,41,122 1@123,124,126,127 100@104 8@92
NATIVE class AndroidWorkspaceMedia@27 close@117 fun HtmlPreview@74 fun InkEditor@69 fun attachment@98 fun importPdf@31 fun
   loadPdf@64 fun preview@49 fun rasterPdf@112 fun shouldOverrideUrlLoading@83 fun writePreview@100 onRelease@88
   onValueChange@69,70
```

</details>

<details><summary>app/src/main/java/com/lectureboard/workspace/ArchiveActivity.kt · L1–42</summary>

```text
NATIVE class AndroidWorkspaceSession@37 class ArchiveActivity@19 fun onCreate@20 launch@32 onCreate@21
```

</details>

<details><summary>app/src/main/java/com/lectureboard/workspace/CanvasClipboard.kt · L1–108</summary>

```text
NUM 0@71,77,88,90 1000@106 1024@105,105 16@105 24L@106 60@106,106
TXT 0@71,77,88,90 1000@106 1024@105,105 16@105 24@106 60@106,106
NATIVE class CanvasClipboard@22 close@28,100 fun buildClip@57 fun close@99 fun connect@27 fun onMessage@32 fun readClip@69
   launch@14,36,42 writeBytes@63
LOOP? filter@64 forEach@65 while@86
```

</details>

<details><summary>app/src/main/java/com/lectureboard/workspace/DocumentOutput.kt · L1–209</summary>

```text
NUM 0@93,95,97,97 0L@37,117 1@96 1000@95,96 1024@207 128@207 180@100 72@95,96
TXT 0@37,93,95,97,97,117 1@96 1000@95,96 1024@207 128@207 180@100 72@95,96 8@146 96@207
NATIVE class DocumentOutput@33 class Task@34 close@119,187,196 fun begin@88 fun chunk@110 fun close@201 fun connect@63 fun
   disconnect@195 fun disposePrint@174 fun finish@184 fun onFinish@159 fun onLayout@155 fun onMessage@68 fun onPageFinished@149
   fun onStart@154 fun onWrite@157 fun print@137 fun reply@180 fun requestChunk@105 fun shouldInterceptRequest@145 fun
   shouldOverrideUrlLoading@144 launch@25,51,113,122,129 onFinish@160 onLayout@156 onStart@154 onWrite@158
LOOP? find@189 forEach@203
```

</details>

<details><summary>app/src/main/java/com/lectureboard/workspace/InkCanvas.kt · L1–372</summary>

```text
NUM 0@165,168,277,303,349,349 0.0045f@34 0.55f@36 0.6f@35 0L@173,173,321 0f@174,174,174,252,252,253,253,318,319,320,335,335
   1@38,40,170 1.6f@32 10_000f@37 1f@174,174,174,318,319,320 2@171 205@43 217@43 228@33 255@43 26@41 2f@99,100,121,130 3@173
   30@41 37@42 4@39 44@41,42 62@42
TXT 0@165,168,173,173,174,174,174,252,252,253,253,277,303,318,319,320,321,335,335,349,349 0.0045@34 0.55@36 0.6@35
   1@38,40,170,174,174,174,318,319,320 1.6@32 10_000@37 2@99,100,121,130,171 205@43 217@43 228@33 255@43 26@41 3@173 30@41
   37@42 4@39 44@41,42 62@42
NATIVE class InkControls@48 class InkInputView@183 class InkPoint@45 class Restore@52 fun InkEditor@56 fun appendPoint@316 fun
   appendSamples@298 fun clear@225 fun clearLayers@358 fun commitStroke@329 fun decodeInk@159 fun discardStroke@340 fun
   drawInkPoint@117 fun drawPaper@104 fun drawStroke@133 fun encodeInk@144 fun inkPaint@109 fun onDetachedFromWindow@242 fun
   onDraw@248 fun onSizeChanged@234 fun onTouchEvent@256 fun paperBounds@96 fun publish@367 fun rebuildCommittedLayer@348 fun
   refreshControls@363 fun renderInkPreview@86 fun show@203 fun strokeWidth@114 fun undo@215 interface InkUndo@50 object
   RemoveStroke@51 onClick@76,79 onControlsChange@67,186,364 onDetachedFromWindow@245 onDraw@249 onSizeChanged@235
   onValueChange@56,57,66,185,369
LOOP? for@92,137,146,148,165,168,303,354 repeat@210 until@165,168,303
```

</details>

<details><summary>app/src/main/java/com/lectureboard/workspace/LectureAssetClient.kt · L1–81</summary>

```text
NUM 0@71 1@79 200@67 403@37 404@42,47 405@39 443@79
TXT 0@71 1@79 200@67 403@37 404@42,47 405@39 443@79 8@66,71
NATIVE class LectureAssetClient@13 fun failure@70 fun isAppOrigin@79 fun onPageFinished@19 fun shouldInterceptRequest@32 fun
   shouldOverrideUrlLoading@24 onWorkspaceLoaded@15,21
LOOP? any@41 for@12
```

</details>

<details><summary>app/src/main/java/com/lectureboard/workspace/MainActivity.kt · L1–230</summary>

```text
NUM 0@69 1@165
TXT 0@69 1@105,165
NATIVE class MainActivity@37 close@217,218 evaluateJavascript@97 fun dispatchGenericMotionEvent@201 fun dispatchKeyEvent@198
   fun handleOnBackPressed@96 fun inputClient@117 fun onCreate@63 fun onCreateWindow@118 fun onDestroy@216 fun onPause@204 fun
   onPermissionRequest@177 fun onPermissionRequestCanceled@190 fun onResume@210 fun onShowFileChooser@153 fun
   previousLibraryExists@112 fun shouldOverrideUrlLoading@130 launch@34,102,169,186 onBackPressedDispatcher@95 onCreate@64
   onDestroy@228 onPause@206,207 onReceiveValue@54,154,171,222 onResume@211,212 setOnApplyWindowInsetsListener@89
LOOP? filter@54,156 map@156
```

</details>

<details><summary>app/src/main/java/com/lectureboard/workspace/StylusInput.kt · L1–198</summary>

```text
NUM 0@127,136,137,142 0L@32,43,163,173 0f@141 1@31
TXT 0@32,43,127,136,137,141,142,163,173 1@31
NATIVE Handler@7,34 class StylusInput@25 close@73 fun acceptsButtons@116 fun button@160 fun cancelSingle@188 fun connect@52 fun
   disconnect@70 fun flushSingle@193 fun key@20,118 fun motion@21,133 fun onInputDeviceAdded@38 fun onInputDeviceChanged@39 fun
   onInputDeviceRemoved@40 fun onMessage@58 fun reportPen@87 fun resume@77 fun send@112 fun start@18 fun stop@19 fun sync@100
   interface PenEngine@17
LOOP? any@89
```

</details>

<details><summary>app/src/main/res/drawable/lecture_icon_background.xml · L1–3</summary>

```text
TXT 315@2
```

</details>

<details><summary>app/src/main/res/mipmap-anydpi-v26/lecture_board.xml · L1–8</summary>

```text
TXT 25@4
```

</details>

<details><summary>app/src/main/res/values-night/styles.xml · L1–7</summary>

```text
```

</details>

<details><summary>app/src/main/res/values/styles.xml · L1–7</summary>

```text
```

</details>

<details><summary>app/src/main/res/xml/clipboard_paths.xml · L1–3</summary>

```text
```

</details>

<details><summary>app/src/standardPen/java/com/lectureboard/workspace/FocusPenGestures.kt · L1–166</summary>

```text
NUM 0@70,136,137,145,147 1@136,159 2@161,163 3@162 4@160
TXT 0@70,136,137,145,147 1@136,159 2@161,163 3@162 4@160
NATIVE class FocusPenGestures@16 class Session@77 fun call@139 fun key@48 fun motion@75 fun onBindingDied@120 fun
   onNullBinding@126 fun onServiceConnected@83 fun onServiceDisconnected@112 fun release@104 fun serviceIntent@164 fun
   setGestures@134 fun start@24 fun stop@40 onFailure@33,97
LOOP? do@91
```

</details>

<details><summary>app/src/standardPen/java/com/lectureboard/workspace/PenEngineProvider.kt · L1–12</summary>

```text
NUM 0@9,10
TXT 0@9,10
NATIVE fun createPenEngine@7
```

</details>

<details><summary>app/src/standardPenAndroidTest/java/com/lectureboard/workspace/FocusPenGesturesTest.kt · L1–116</summary>

```text
NUM 0@55,65,66,66,66 1@42,54,55,66,66,66,74 2@53,57,80,113 3@52 4@38,47
TXT 0@55,65,66,66,66 1@42,54,55,66,66,66,74 2@53,57,80,113 3@52 4@38,47
NATIVE class FocusPenGesturesTest@18 fun bindService@23 fun gesturesReachTheEditorOnlyInAnAcceptedSession@68 fun key@64 fun
   olderServiceCanReportAnotherDoubleTapAfterReconnection@104 fun onTransact@37 fun
   refusedGestureRegistrationLeavesKeyboardAndInkAvailable@93 fun service@35 fun unbindService@28
   onServiceConnected@72,88,95,106,110 onServiceDisconnected@108
LOOP? repeat@65,66,74,80
```

</details>

<details><summary>app/src/xiaomiPen/AndroidManifest.xml · L1–7</summary>

```text
TXT 1.0@1 8@1
```

</details>

<details><summary>app/src/xiaomiPen/java/com/lectureboard/workspace/PenEngineProvider.kt · L1–74</summary>

```text
NUM 0@19 360@62
TXT 0@19 360@62
NATIVE Handler@5,18 class XiaomiPenEngine@17 fun createPenEngine@12 fun deliver@26 fun key@51 fun motion@54 fun
   onBrushPreviewChanged@43 fun onTouchFilmTriggered@31 fun start@24 fun stop@66 onDestroy@68 onDispatchKeyEvent@52
```

</details>

<details><summary>build.gradle.kts · L1–9</summary>

```text
TXT 1.10@8 2@2,3 2.3@4,5,6,7 20@4,5,6,7 3@8 8.13@2,3
```

</details>

<details><summary>desktop/build.gradle.kts · L1–73</summary>

```text
NUM 17@10
TXT 1.10@36 1.21@38 17@10 2@36,38 20251224@39 3.0@37 6@37
LOOP? map@17,24
```

</details>

<details><summary>desktop/src/main/kotlin/com/lectureboard/workspace/DesktopInk.kt · L1–272</summary>

```text
NUM 0@83,142,181,181,256,259 0.0045f@49 0.55f@51 0.6f@50 0L@264,264 0f@141,142,265,265,265 0x1a1e2c@55 0x252c3e@56 0xd9cdff@57
   0xffd9cdff@58 1@53,108,108,156,261 1.6f@47 10_000@52 1f@141,142,265,265,265 2@262 228@48 2f@201,206,206,218,220,228,229
   3@264 4@54
TXT 0@83,141,142,142,181,181,256,259,264,264,265,265,265 0.0045@49 0.55@51 0.6@50 0x1a1e2c@55 0x252c3e@56 0xd9cdff@57
   0xffd9cdff@58 1@53,108,108,141,142,156,261,265,265,265 1.6@47 10_000@52 2@201,206,206,218,220,228,229,262 228@48 3@264 4@54
NATIVE class InkDraft@132 class InkPoint@60 class Restore@65 dispose@189 fun DesktopInkEditor@69 fun
   DrawScope.drawLiveStroke@211 fun InkPoint.positionOn@233 fun append@140 fun clear@162 fun commit@146 fun decodeInk@250 fun
   drawInkImage@174 fun drawPreview@171 fun drawStaticStroke@194 fun encodeInk@237 fun paperBounds@225 fun quantize@238 fun
   strokeWidth@235 fun undo@153 interface InkUndo@63 object RemoveStroke@64 onClick@120,124 onDrawBehind@108,111
   onValueChange@69,71
LOOP? any@88 for@89,187,196,213,240,242,256,259 repeat@136 until@256,259 while@85
```

</details>

<details><summary>desktop/src/main/kotlin/com/lectureboard/workspace/DesktopMain.kt · L1–92</summary>

```text
NUM 0@49 1180@65 820@65
TXT 0@49 1180@65 820@65
NATIVE fun main@25 fun openArchive@54 fun workspaceDirectory@80 onClick@74 onCloseRequest@63 onKeyEvent@66
LOOP? forEach@38
```

</details>

<details><summary>desktop/src/main/kotlin/com/lectureboard/workspace/DesktopWorkspaceMedia.kt · L1–155</summary>

```text
NUM 0@51,69,144 0xf2eef8@134 1@70,71,73 1f@72
TXT 0@51,69,144 0xf2eef8@134 1@70,71,72,73 12@132
NATIVE class DesktopWorkspaceMedia@37 fun HtmlPreview@115 fun InkEditor@110 fun cachePreview@95 fun choosePdf@41 fun loadPdf@65
   fun preview@78 fun sanitizePreviewHtml@155 onValueChange@110,111
```

</details>

<details><summary>desktop/src/test/kotlin/com/lectureboard/workspace/DesktopMediaTest.kt · L1–74</summary>

```text
NUM 0@25,51,57,57,58,58 0.25f@25 0.35f@25 0.5f@25,25 0.75f@25 0.9f@25 0f@42,42,43,43,44,44 1@39,42,53,57,57,58,58 100f@40,44
   120@31,31 150@29,30 17@25 1f@42,43 2@39,54,55 200f@40,44 240@29,30 40@57,57,58,58 7@52 75@31,31
TXT .2@39 0@22,25,42,42,43,43,44,44,51,57,57,58,58 0.25@22,25 0.35@22,25 0.5@22,22,25,25 0.75@22,25 0.9@22,25
   1@22,39,42,42,43,53,57,57,58,58 100@40,44 120@31,31 150@29,30 17@22,25 2@54,55 200@40,44 240@29,30 40@57,57,58,58 7@52
   75@31,31
NATIVE class DesktopMediaTest@17 fun androidInkFixtureRetainsCoordinatesPressureAndTime@21 fun
   htmlPreviewKeepsFormattingWithoutRemoteOrExecutableMarkup@64 fun
   pdfReaderRendersTheRequestedPageAndClampsToAnExistingPage@35
LOOP? do@67 for@39
```

</details>

<details><summary>desktop/src/test/kotlin/com/lectureboard/workspace/WorkspaceDesktopUiTest.kt · L1–54</summary>

```text
NUM 10_000@37
TXT 10_000@37
NATIVE class WorkspaceDesktopUiTest@19 fun opensReferenceReturnsToBoardAndFindsSourceByTagAndName@24 onAllNodes@38,48
   onFirst@9,48 onNode@49 onNodeWithText@10,41,42,43,44,45,46,50,51,52
```

</details>

<details><summary>desktop/src/windows/WorkspaceWindow.cs · L1–143</summary>

```text
NUM 0@113,124,125,141 1@100,113,117,125 1180@29 2@125 3@113 36@31 37@31 400@30 420@30 49@31 820@29
TXT 0@113,124,125,141 1@76,100,113,117,125 1180@29 2@125 3@113 36@31 37@31 400@30 420@30 49@31 820@29
NATIVE Task StartBrowser@38 bool firstWindow@121 bool hasArchive@19,21 bool webLink@58 class WorkspaceWindow@12 int Main@111
   object sender@86 string AppOrigin@14 string ArchiveAction@15 string assets@17,21 string key@118 string profile@18,21 void
   SaveDocument@86
```

</details>

<details><summary>desktop/src/windows/WorkspaceWindow.manifest · L1–10</summary>

```text
TXT 0.0@3 0.2@3 1.0@1,2 2005@6 2016@7 8@1
```

</details>

<details><summary>desktop/src/windows/build-host.ps1 · L1–44</summary>

```text
TXT 0@44 0.30319@39 1.0@4 2903.40@4
LOOP? foreach@29
```

</details>

<details><summary>gradle.properties · L1–5</summary>

```text
TXT 0.4@5 49@5 8@1
```

</details>

<details><summary>gradle/wrapper/gradle-wrapper.properties · L1–8</summary>

```text
TXT 20@4 60000@5 8.13@3
```

</details>

<details><summary>preview.cjs · L1–36</summary>

```text
FN createPreviewServer@26 handleRequest@10
LOOP? includes@11,16
NUM 2@31 200@19 400@14 404@16,18 405@11 8785@31
TXT 0@16 0.1@33,33 127.0@33,33 8@6,6
```

</details>

<details><summary>settings.gradle.kts · L1–27</summary>

```text
LOOP? map@25
```

</details>

<details><summary>shared/build.gradle.kts · L1–44</summary>

```text
NUM 17@14 26@22 36@21
TXT 0@30 1.10@28,29,30,31,32 17@14 2@32,33 2.6@33 26@22 3@28,29,31 36@21
LOOP? map@10
```

</details>

<details><summary>shared/src/commonMain/kotlin/com/lectureboard/workspace/ResourcePages.kt · L1–270</summary>

```text
NUM 1@206,214,215,230,253,253,255 100@47 112@214 12@51,66,69,139,177,246 14@70,94,129,181 16@65,139 164@111 1f@86,144,260 20@50
   200@48 25@49 260@149 280@196 3@113 5@177,181 8@70,77,94,161,214,246
TXT 1@86,144,206,214,215,230,230,253,253,255,260 100@47 112@214 12@51,66,69,139,177,246 14@70,94,129,181 16@65,139 164@111
   20@50 200@48 25@49 260@149 280@196 3@113 5@177,181 8@70,77,94,161,214,246
NATIVE class Loaded@225 fun BoardPage@55 fun EditorPane@159 fun HtmlPreview@191 fun PdfPage@229 fun ResourcePage@134 fun
   SheetPreview@200 interface PdfResult@222 object Loading@223 object ReaderPolicy@46 object Unavailable@224
   onAddReference@60,87 onClick@79,87,97,116,118,120,145,169,172,184,253,255,256,258 onSurfaceVariant@89
LOOP? filter@63 forEach@210 map@205 repeat@212
```

</details>

<details><summary>shared/src/commonMain/kotlin/com/lectureboard/workspace/WorkspaceApp.kt · L1–445</summary>

```text
NUM 0@440,440 0xff17151f@67 0xff201e2c@68 0xff2e2353@65 0xff302c40@69 0xff938aa6@70 0xffa4dfcc@66 0xffcabeff@64 1@101,111,118
   10@205,421 12@108,196,257,271,271,420 14@256 16@195 160@347 172@417 1f@116,205,256,261,383,424 2@113,263 230@380 4@108
   50@259 6@211,271,309,337,413 8@116,116,228,235,272,310,339 84@259
TXT 0@440,440 0xff17151f@67 0xff201e2c@68 0xff2e2353@65 0xff302c40@69 0xff938aa6@70 0xffa4dfcc@66 0xffcabeff@64
   1@101,111,116,118,205,256,261,383,404,420,424 10@205,421 12@108,196,257,271,271,420 14@256 16@195 160@347 172@417 2@113,263
   230@380 4@108 50@259 6@211,271,309,337,413 8@116,116,228,235,272,310,339 84@259
NATIVE class WorkspaceDialog@82 close@158,170,174,178,302,306,323,328,334,357,368,372,392,402,410,443 fun CanvasPreview@283 fun
   CreateResourceDialog@302 fun Library@190 fun LibraryCard@246 fun ReferenceDialog@402 fun SearchFilters@218 fun
   TagListDialog@368 fun TagsDialog@328 fun WorkspaceApp@85 onAddReference@148
   onClick@112,123,124,126,138,229,231,237,256,266,275,312,320,323,341,349,357,359,384,392,393,396,439,443
   onDismissRequest@306,334,372,410 onKind@198,225,229,231 onOpen@208,251,256 onPrimary@65 onQuery@220,227 onSurfaceVariant@202
   onTagFilter@209,252,275 onTags@143,190,197,207,207,223,238,250,266
LOOP? filter@268,331,416 for@335 forEach@99,230,236,274,311,340 map@91,98 while@291
```

</details>

<details><summary>shared/src/commonMain/kotlin/com/lectureboard/workspace/WorkspaceMedia.kt · L1–21</summary>

```text
NATIVE class ImportedPdf@8 class PdfRaster@10 fun HtmlPreview@20 fun InkEditor@17 fun loadPdf@14 fun preview@13 interface
   WorkspaceMedia@12 onValueChange@17
```

</details>

<details><summary>shared/src/commonMain/kotlin/com/lectureboard/workspace/WorkspaceModel.kt · L1–224</summary>

```text
NUM 0L@58 1@31,32,70 135@37 1440@33 240@37 2_000L@30 4@62 400L@29 405@37 720@37
TXT 0@58,140 1@31,32,70,113,114 135@37 1440@33 240@37 2_000@30 4@62 400@29 405@37 720@37
NATIVE class EditSession@42 class PreviewProfile@36 class Visit@40 class WorkspaceModel@50 delay@12,143 fun addReference@196
   fun assignTag@192 fun back@110 fun beginEditing@118 fun create@79 fun createTag@193 fun edit@128 fun finishEditing@158 fun
   importPdf@83 fun launchOperation@213 fun open@102 fun preview@200 fun refresh@75 fun removeReference@198 fun removeTag@194
   fun renameTag@195 fun scheduleDraft@137 launch@20,142,144,167,214 object WorkspacePolicy@28
LOOP? any@104
```

</details>

<details><summary>shared/src/commonMain/kotlin/com/lectureboard/workspace/data/WorkspaceStore.kt · L1–434</summary>

```text
NUM 0@173,177,179,182,185,257,271,279,304,347,378,396,404 1@173,179,182,185,223,278,296,303,348,364,423 1L@424 2@182,185,349
   3@182,350 4@351,351 5@353 5_000@425 6@354
TXT 0@173,177,179,182,185,257,271,279,304,347,378,396,404 1@166,166,173,179,182,185,223,278,296,303,319,348,364,423,424
   2@182,185,349 3@182,350 4@351,351 5@353 5_000@425 6@354 9@39,39
NATIVE class BoardReference@22 class ItemKind@7 class WorkspaceDraft@29 class WorkspaceItem@9 class WorkspaceState@31 class
   WorkspaceStore@79 class WorkspaceTag@20
   execute@83,96,105,114,115,126,127,136,149,195,206,221,227,240,247,256,264,282,308,318,326,334,385,386,398,410,413,416 fun
   SQLiteConnection.changedRows@381 fun SQLiteConnection.createSchema@82 fun SQLiteConnection.ensureSchema@391 fun
   SQLiteConnection.execute@361 fun SQLiteConnection.findTagId@301 fun SQLiteConnection.integer@376 fun
   SQLiteConnection.linkTag@307 fun SQLiteConnection.recordBoardChange@317 fun SQLiteConnection.recordRevision@325 fun
   SQLiteConnection.requireItem@294 fun SQLiteConnection.schemaVersion@403 fun SQLiteStatement.item@346 fun
   WorkspaceState.hasTagNamed@47 fun WorkspaceState.search@52 fun WorkspaceState.suggestTags@65 fun addReference@261 fun
   assignTag@231 fun cleanTag@41 fun create@190 fun createAndAssignTag@235 fun hasItems@165 fun newId@431 fun normalize@433 fun
   nowMillis@432 fun read@169 fun removeReference@275 fun removeTag@246 fun renameTag@250 fun requireTagName@291 fun
   requireTitle@288 fun saveDraft@204 fun searchKey@44 fun update@216 object WorkspacePlatform@430
LOOP? all@61 any@49 filter@57,58,59,71,73 for@363 map@72,75 while@172,358,395
```

</details>

<details><summary>shared/src/commonTest/kotlin/com/lectureboard/workspace/data/WorkspaceSearchTest.kt · L1–41</summary>

```text
NUM 0@40 1@40
TXT 0@40 1@40 4@12,13,21
NATIVE class WorkspaceSearchTest@6 fun composedAndDecomposedNamesMatch@34 fun item@39 fun searchCombinesNameTypeAndAllTags@20
   fun tagAutocompleteRanksPrefixesAndOmitsAssignedTags@27
LOOP? map@21,22,40
```

</details>

<details><summary>shared/src/desktopTest/kotlin/com/lectureboard/workspace/data/WorkspaceStorageTest.kt · L1–100</summary>

```text
NUM 0@49 1@48,79 10@81 15@85 1L@70 2@76,78,79 2L@31,49 3L@39,49 4L@45
TXT .2@79 0@49 1@48,70,79 10@81 15@85 2@31,49,76,78 3@22,23,29,39,49,64 4@45,58
NATIVE class WorkspaceStorageTest@16 fun concurrentFirstOpenPreservesBothWrites@75 fun
   draftAndReferenceRevisionsSurviveReopening@18 fun sharedTagsPersistAndInvalidAssignmentsRollBack@55 fun withDatabase@92
LOOP? all@70 map@69,79,85,86 while@49
```

</details>

<details><summary>shared/src/jvmCommonMain/kotlin/com/lectureboard/workspace/data/WorkspacePlatform.kt · L1–10</summary>

```text
NATIVE fun newId@7 fun normalize@9 fun nowMillis@8 object WorkspacePlatform@6
```

</details>

<details><summary>sync/server.cjs · L1–140</summary>

```text
FN apply@41 body@13 commit@27 createServer@21 equal@12 error@11 handler@67 hash@10 json@66 keyOf@9 payloadPath@26 read@40
   serve@131 write@31
LIFE commit@64,92,119,123,127
LOOP? ForOf@15,122 from@12,12 includes@75,88,94,111,125,125 map@103 rec?createServer@132,132
SYNC? parse@19,25,40 readFileSync@25,40,78,137,137 stringify@9,29,32,51,66 structuredClone@49,91,115 writeFileSync@29,35
NUM 0@14,25,43 0o600@29,35 0o700@23 1@95 100@7 1024@7,7 200@102,106,107,110,114,119,123,127 204@74 24@22 300@42 32@126
   400@19,43,44,90,95,96,118,125 4000@90,118 401@105 403@84,88,94 404@86,100,108,113,129 409@99 413@16 500@131 8757@139
TXT 0@35 0.1@139 000@90,118 1@55 12@43 127.0@139 4@90,118 8@77,77 96@43
```

</details>

<details><summary>sync/viewer.html · L1–3</summary>

```text
TXT .5@2 .55@2 .7@2 .8@2 1@1,2 1.5@2 1.6@2 100@2,2 15@2 4000@3 5@2 52@2 8@1
```

</details>

<details><summary>sync/viewer.js · L1–53</summary>

```text
FN api@4 el@9 find@2 find('form').onsubmit@49 info@8 next.onclick@39 prev.onclick@39 refresh@10 save.onclick@20 showPage@33
EV click[next]@39 click[prev]@39 click[save]@20 submit[find('form')]@49
TIME setInterval@53
LOOP? ForOf@41 find@8,13,16,45,45,46,49,50 includes@17 map@45
SYNC? append@26,27,29,40,41,41,42 replaceChildren@16,45 stringify@5 textContent@8,13,36
NUM 0@3,37 1@2,31,36,36,37 15000@53
```

</details>

<details><summary>tests/board.test.cjs · L1–106</summary>

```text
FN addReference@23 button@7,45 createNote@6
LIFE close@35,39
LOOP? filter@27,90
SYNC? fill@10,11,15,26,52,81,89
NUM 0@33,96,101 1@61,92 100@66 1024@40 15@64,64,73,73 2@82,82 30@69,74 390@98,101 5@66 55@66 60@76 70@69 740@98 768@40 8_000@44
   95@74
TXT 0.1@33,47 127.0@33,47
```

</details>

<details><summary>tests/canvas-pdf.test.cjs · L1–133</summary>

```text
FN action@32 button@59 choosePdf@23 color@75 openCanvas@7
EV MutationObserver[watch]@119
LIFE abort@16 close@10,12 disconnect@121 observe@124
LOOP? For@49 continue@16 filter@44 some@97
SYNC? decode@77 drawImage@79 fill@34,38,43,66,66,68,70,70,105 getComputedStyle@76 getImageData@48,80 textContent@120
NUM -2@77 .01@96 0@9,48,48,49,79,79,80,80,91,91,100 1@50,50,78,79,79,79,79,80,80,100,100 130@96 15@86 155@50
   2@50,79,79,85,85,100 200@50 255@50 3@50,92 390@114 4@49,86 40@86 5@77 80@50 844@114 95@50,96
TXT 0.1@9,14 1@62,66,70,106,107,128,128,132,132 127.0@9,14 2@34,36,48,61,61,66,70,71,72,105,120,126 3@68,73,98
   4@73,98,99,101,101 5@108,108
```

</details>

<details><summary>tests/catalog.test.cjs · L1–1374</summary>

```text
FN HTMLCanvasElement.prototype.toBlob@454,489 action@289,1107,1313 background@350 brand@428 button@20 card@24 catalogState@843
   channel.port1.onmessage@1318 click@116,187,623,696,729,785,932,1225,1312 configure@624 createDocument@41 createFolder@103
   document.getElementById('open-app-settings').onclick@1196 dragCard@55 expectChipAt@90 folder@730 folderCount@192
   inkColor@375 lecturePreviews.element@75 moveDocument@97 openDialog@191 openShortcuts@1228 penDrag@606 point@232 pressed@1314
   receive@972 req.onsuccess@919,922 request.onerror@1157 request.onsuccess@1156 request.onupgradeneeded@1151 rootFits@673
   scheme@349 scope@1321 swipe@580 tap@305,1198 touch@581 tx.onabort@1164 upload@151 visiblePoint@946 visit@28 width@563
   withoutCompatibilityClick@1203 workspace@7
EV abort[tx]@1164 animationstart[document]@972,1003 click[document.getElementById('open-app-settings')]@1196 click[node]@1203
   complete[tx]@1163 error[request]@1157 message[channel.port1]@1318 success[req]@919,922 success[request]@1156
   upgradeneeded[request]@1151
SEND dispatchEvent[window]@1269,1319 postMessage[window.testPen]@1271,1274,1276,1278,1285,1288,1313
LIFE MessageChannel@1267,1316 addEventListener@972,1003,1203 close@10,12,924,1166 createObjectStore@1152,1153,1154
   dispatchEvent@1269,1319 open@919,1150 postMessage@1271,1274,1276,1278,1285,1288,1313 put@1161 removeEventListener@974,1205
   transaction@921,1160
TIME requestAnimationFrame@83,83,240,240
LOOP? For@526,583,670 ForOf@63,161,173,325,458,607,677,697,786,836,869,1108,1192,1208,1212 filter@25,218,803,1024 find@884
   from@162,637 includes@645,746,1032 map@480,845,1186 rec?click@116,187,623,696,729,785,932,1225,1312 some@480
SYNC? clientWidth@1255 decode@474,519 drawImage@478,523 fill@43,47,66,67,107,129,136,137,146,197,199,207,216,220,244,273,313,40
   5,418,426,433,437,627,628,655,734,752,764,771,788,813,897,898,1028,1074,1077,1081,1089,1091,1117,1121,1126,1170,1183,1259
   getBoundingClientRect@92,674,947,948 getComputedStyle@349,350,355,362,420,428,685,969,1347 getImageData@479,524 getItem@618
   innerText@515,832,833,859,964,1249,1254,1293 offsetWidth@603 parse@142 render@80,671,1001 scrollHeight@675
   setItem@501,507,904,1143 stringify@501,507,904,1143 textContent@281,283,302,555,714,954,1244,1298 toDataURL@503,636
LS localStorage@501,507,618,904,1143
NUM -1@480,616 -100@298 -2@480 -65@596 -68@586 -70@617 .01@644 .7@297,297 0@9,84,118,122,165,196,201,204,239,241,267,298,467,47
   8,478,479,480,481,487,490,493,523,523,525,526,529,602,607,617,629,670,675,682,683,684,688,715,717,718,848,848,848,927,939,94
   9,982,986,1022,1033,1054,1057,1064,1069,1070,1085,1099,1136,1185,1195,1208,1208 1@93,93,219,339,466,467,467,479,480,502,502,
   503,504,583,588,590,592,607,607,608,636,675,1145,1146,1150,1162,1208,1208,1209,1255,1346 1.1@144 1.25@545 10@250 100@504
   1000@287,447,476,478,622,811,873,895 1024@529,1039,1106,1141 105@611 1050@1190,1192 1100@271,497,549,552,561,668,677,695,726
   112@521 12@542,542,958 120@505,505,524,526,526 1200@229 1280@325 1360@62 150@617 16@500 18@596 2@93,93,234,234,480,524,553,5
   53,567,567,683,683,951,952,1011,1011,1013,1013,1016,1016,1018,1018,1144,1145,1146,1201,1201,1219,1346,1346 20@670 200@521
   2048@505,505 22@588 245@526 2480@644 250@460 28@599 3@71,86,87,328,599 30@299,613,617,855,855 300@602,608
   32@586,588,590,592,602 35@545 350@458,480 3508@644 3584@505 360@677,691 38@543 380@586,588,590,592
   390@115,186,324,325,345,395,677,784,1192,1224 4@481,526,526,543,586,596 40@524 400@239 42@568 420@931 45@509,905 48@611
   480@615 499@479 5@279,279,568,583,583,583 50@412,905 500@458,480 512@505 54@543 55@524 560@680,684 58@597 6@250,251,299,1016
   60@299,481 600@683 60000@142 62@599 64@590,592 70@412,570,572,576,587,589,591,602,603,612 720@447,476,478,479,622,668,677
   740@287,324,326,345,395,677 750@462,677 760@271,497,561,695 768@1039,1106,1141 8@462 80@596,599
   800@115,186,229,615,784,811,873,895,931,1190,1193,1224 8000@15 820@995 830@726 9@500,1208,1208 90@509 900@62 950@995 97@613
TXT 0@273,281,374,435,435,435 0.1@9,16
   1@168,273,283,509,702,742,757,759,760,766,778,788,790,793,799,1116,1186,1272,1284,1289,1328,1361,1369,1372 100@302 105@362
   1240@656 125@555,714 125743@418 127.0@9,16 1754@655 18@420 180@273
   2@168,215,477,522,702,799,800,800,886,891,1028,1030,1031,1035,1116,1186,1284,1287,1287,1289,1330,1369,1370,1370,1372 200@237
   2025@1161 223@391 229@761 23@362 231@761 240@391,761 248@359,391 2480@633 251@359 252@359
   255@373,373,373,429,429,429,431,431,431 3508@633 38@382 39@382 50@382 6@1358 67@420 7@1342,1351 87@362,420
```

</details>

<details><summary>tests/document-output.test.cjs · L1–139</summary>

```text
FN click@21 frame.contentWindow.print@45 intercept@41 newDoc@22 panel@23 png@128 printCopy@35 save@29 select@104,122
   workspace@9
EV load[document]@41
LIFE addEventListener@41 close@12,14,57 removeEventListener@43
LOOP? all@32 filter@84 rec?click@21
SYNC? fill@63,64,75,124,125 innerText@51
NUM 0@11,108,138,138 1@68,78,91,107,108,109,127,131,138 10@118 10000@17 2@110,117,117,121,137 4@131 70@118 8@118
TXT 0.1@11,18 1@6,101,124,125,132 1.17@6 127.0@11,18 2@101,132,132 42@74,77
```

</details>

<details><summary>tests/group-store.test.cjs · L1–96</summary>

```text
FN IDBObjectStore.prototype.getAll@26 countReads@22 openStore@15
LIFE close@9,11
LOOP? all@13,20,51,61,62 allSettled@37 filter@41 find@42,43,80,82 map@20,61,92
NUM 0@8,25,44,47 1@36,41,48 3@79
TXT 0.1@8,14 1@56,63,84 127.0@8,14 2@57,57,58,64,66,74,84 3@58,85 4@59 5@74,85
```

</details>

<details><summary>tests/html-preview.test.cjs · L1–136</summary>

```text
FN button@69 courseSite@16 lectureHtml@41 serve@7
LIFE close@10,66
LOOP? filter@119 some@110
SYNC? decode@95,123 fill@77,78,79,118,132 getComputedStyle@88,124
NUM 0@8,33,34 1@37 1024@67 200@32 23@123 404@31 47@96 768@67 8_000@68
TXT 0.1@8,13 127.0@8,13 142@18,92,124 2000@26 23@26,26 28@18,92,124 42@50,98,131 47@26,26 8@33,45 99@18,92,124
```

</details>

<details><summary>tests/image-input.test.cjs · L1–298</summary>

```text
FN action@32 canvas@6 choose@255 drag@62 edit@52 media.enumerateDevices@25 media.getUserMedia@21 openMenu@138 select@61
LIFE close@9,14
LOOP? For@92,179 ForOf@72,161,173,190,217,226 all@260 every@291,297 filter@171,275 from@49,135,248 map@202,216
SYNC? decode@110,174 drawImage@176 fillRect@40,41,42,127,128,200,201,250 getImageData@80,113,114,177,211,212
   getItem@104,170,274 parse@104,170,274 render@111,206 stringify@191 toDataURL@43,129,251
LS localStorage@104,170,274
NUM .25@157 .35@148 .75@158 0@8,18,40,40,41,70,81,92,104,104,105,105,116,118,119,127,127,128,171,176,176,177,177,178,178,178,17
   9,190,191,200,200,201,202,204,204,219,220,231,250,250,254,259,263,271,275,276,282,287 0.01@91 0.12@83 0.125@202 0.19@105
   0.2@83 0.25@204,204 0.29@105 0.30@70 0.75@204,204
   1@43,76,80,80,104,113,113,114,114,114,116,129,171,173,181,182,183,191,203,204,204,211,211,211,212,212,212,251,275
   100@198,200,201,216 1000@190 102@216 1100@72 120@42,42,125,127,128,183,183,270 1280@226 140@182 15@88 150@128,180,181
   160@38,40,41,117,198 170@81,119,219 180@41 2@54,54,64,64,76,76,113,113,114,140,140,146,146,157,158,189,211,275 200@125
   240@38,116 255@81,119,219,220,220 3@92,113,180,212 30@191 300@270 375@72,226
   4@80,80,148,160,160,161,161,161,161,161,161,161,161,179 40@75 5@66,162 50@127,128 51@220 6@158 60@40,41,182,216 6000@16
   65@181 780@73 80@42,42,200,201,201,216 800@227 85@81,119,219
TXT 0.1@8,27 127.0@8,27 2@39,80,112,126,166,176,199,207,250
```

</details>

<details><summary>tests/jitter/compare.cjs · L1–118</summary>

```text
FN distribution@21 frameInterval@39 read@4 sequence@71
LOOP? ForOf@13,16,23,29,48,51,63,73,90,99,103 every@30 filter@23,40,116 includes@116 sort@31,40,76
SYNC? parse@5,115 readFileSync@5,115 stringify@17,17,113 writeFileSync@113
NUM .5@32 .95@32,77 0@23,40,73,74 1@32,32,54,54,54,55,55,55,60,66,66,66,67,77,80,81,93,93,93,94,94,105,105,105 2@3,42
```

</details>

<details><summary>tests/jitter/fixture.cjs · L1–65</summary>

```text
FN req.onerror@45 req.onsuccess@44 seed@2 tx.onabort@62
EV abort[tx]@62 complete[tx]@62 error[req]@45 success[req]@44
LIFE close@63 open@43 put@54,57,59,60 transaction@49
LOOP? For@15,18,22 ForOf@31,50 from@48 some@8,9,10,11
SYNC? atob@48 setItem@37,40 stringify@34,40
LS localStorage@37,40
NUM 0@15,18,22,48 1@24,32,34,35,53 100@19,28,39 140@19 2@35,43,53 22@19 220@16 3@19,22,28 3200@16 3250@16 350@16 4@19,27 47@16
   7@19 83@16 90@39
TXT 2@39
```

</details>

<details><summary>tests/jitter/gif-fixture.cjs · L1–50</summary>

```text
FN addGifs@47 emit@10 gif@2 seedGifs@25 word@3
LIFE close@42 emit@14,14,15
LOOP? For@14,17,31 ForOf@6 from@4,5,23
SYNC? getItem@28 parse@28 setItem@43 stringify@43,44
LS localStorage@28,43
NUM 0@4,4,4,4,4,4,5,5,5,6,7,7,7,7,7,7,7,7,7,9,9,14,17,21,27,31,47 1@5,6,27,36 10@7 100@36 11@5 1100@33 115@39 128@4,36,36
   130@40 1400@33 150@39 157@40 160@2 180@40 192@48 2@7 210@40 249@7 255@3,4,4,5,12,17,18 3@5,11 300@33 30000@40 320@48 33@5,7
   4@7,14,33,33,40,40 44@7 5@15 500@36,36 59@23 8@3,12,12,12,40 900@33 96@2
```

</details>

<details><summary>tests/jitter/gif.cjs · L1–88</summary>

```text
FN measure@11 p@35 raf@12 sample@61 send@19 target.setPointerCapture@23
SEND dispatchEvent[target]@19
LIFE close@87,87,87 disconnect@33 dispatchEvent@19 observe@15
TIME requestAnimationFrame@12
LOOP? For@24 ForOf@76 filter@36 find@44 map@14 sort@34
SYNC? getBoundingClientRect@18 readFileSync@56 stringify@86 writeFileSync@86
NUM .5@36 .95@36 .99@36 0@20,23,24,49,65 1@20,35,36,88 1280@51 14@25 15000@45 2@20,20,35,37,73,73 240@8 32@29 36@19 40@9,25
   5@77 50@36 500@62 5000@9 64@57 720@51 8@9
TXT 0.1@49,52 127.0@49,52 2@67
```

</details>

<details><summary>tests/jitter/long-ink.cjs · L1–131</summary>

```text
FN canvas.setPointerCapture@25 dispatch@19 frame@11 lectureCanvasStorage.write@92 p@107 replay@8 sample@13 value@21
SEND dispatchEvent[canvas]@22
LIFE close@130,130,130 dispatchEvent@22 observe@99
TIME requestAnimationFrame@11
LOOP? For@31,35 ForOf@102 every@79,118 filter@108 find@64,117 flatMap@119 from@44 map@99 sort@106
SYNC? fill@119 getBoundingClientRect@10 readFileSync@75 stringify@129 writeFileSync@129
NUM .003@15 .02@16 .03@16 .05@15 .12@15 .15@16 .29@15 .35@16 .38@17 .5@15,108 .52@17 .6@16 .95@108 .99@108
   0@12,30,31,32,35,58,78,79,80,106,125 1@14,44,45,106,107,108,117,119,119,131 1000@77 120@78 1280@70 15@15,17 1500@87
   15000@66,119 17@16 19@16 2@35,107 240@78 250@119 29@17 3@16,118 30@17 32@15 360@17 4@78 50@108 5000@77 64@81 72@14 720@70
   8@78,80 85@15 90000@85
TXT 0.1@58,71 1@76,80 127.0@58,71 2@84,117,124
```

</details>

<details><summary>tests/jitter/probe.cjs · L1–166</summary>

```text
FN CanvasRenderingContext2D.prototype.drawImage@39 afterFrame.port1.onmessage@69 arm@155 blocking@121 check@53 checkInk@78
   installProbe@2 object[method]@8 owner[method]@26 ready@49 record@118 this.finishStroke@148 tick@136 trace@6 visible@48
   watchStroke@134
EV MutationObserver[observer]@97 click[window]@99 message[afterFrame.port1]@69 pointerdown[surface]@143 pointerdown[window]@99
   pointerup[surface]@147 pointerup[window]@99
SEND postMessage[afterFrame.port2]@65
LIFE MessageChannel@68 addEventListener@99,143,147 disconnect@72 observe@130,162 postMessage@65
TIME cancelAnimationFrame@149 queueMicrotask@111 requestAnimationFrame@63,83,86,140,145
LOOP? ForOf@18,24,98,119 filter@124 includes@128 map@124 reduce@126
SYNC? stringify@161 textContent@51
NUM 0@4,16,17,42,44,44,126,135,159,160,160 15000@82 3@44 4@44 9@44
```

</details>

<details><summary>tests/jitter/report.cjs · L1–134</summary>

```text
FN csv@76 encode@77 esc@11 find@90 pct@9 round@10 table@83 values@63
LOOP? For@29,31 ForOf@13,25,28,28,39,47,61 filter@25,54,69,73,88,88,97,98 find@90,91,91,92,95,95,104,107 includes@33,107
   map@27,51,63,78,78,78,78,84,85,85,99,110 rec?find@90 rec?round@10 replaceAll@77 sort@9,39,80
SYNC? parse@14,26 readFileSync@14,26 writeFileSync@78,131
NUM .5@45,64,69,70,70,71,71 .95@65,72 0@7,29,35,39,48,63,81,104,115,115,115 1@9,21,34,39,39,40 10@10,10 100@69 1000@35,45,98
   12@39 1e6@106 2@5 20@65,72 9@115
TXT 000@120 1@111,120 100@119,121 150@95 3@120 8@111
```

</details>

<details><summary>tests/jitter/run.cjs · L1–301</summary>

```text
FN action@28 batch@149 card@27 center@175 click@87 escape@88 kind@171 main@37 nativeTap@89 pressed@30 ready@35 save@48 sleep@26
   tap@96 timedEraser@185 tool@29
LIFE close@296,297,298
TIME clearTimeout@133,193 setTimeout@26,131,191
LOOP? For@83,155 ForOf@222,234,250,284 all@118,123,199 filter@285 find@53 includes@38,85,110 map@73,85,283 rec?click@87
   replaceAll@145,167
SYNC? getBoundingClientRect@102 outerHTML@104 readFileSync@44,76 stringify@48,137,145 writeFileSync@48,145,167
NUM -1@260 .52@248 .6@248 0@47,59,83,95,95,104,109,123,163,163,250,250,286,287
   1@20,38,44,73,85,120,121,136,163,200,223,250,250,251,287,301 1000@21 11@107 120@104 128@21 1280@61 13@107 15@250 150@184,234
   15000@55,191 175@234 2@20,48,103,103,177,177 28@250 3@19 30@19 32@21,117,122 35@107 45000@64,131 5@163 61@83 64@21 720@61
TXT 0@243 0.1@59,62 1@13,14,15,16,17,18,173,241,243,276,278 100@238 125@232 127.0@59,62 150@205
   2@174,241,241,243,276,277,277,278
```

</details>

<details><summary>tests/linked-workspace.test.cjs · L1–181</summary>

```text
FN app@16 btn@26 choose@32 connect@138 links@31 listen@11 note@27 write@75
LIFE close@13,18 open@35,134,134
LOOP? ForOf@41,46,117,119,170 all@171 filter@60,109,120,154 find@34,126 from@43,104,106 map@55,55,171 rec?listen@12 sort@172
SYNC? drawImage@104 fill@29,29,69,77,85,93,111,125,139,139,149,166,167,176,178 fillRect@100 fillText@101 getComputedStyle@62
   textContent@123,130 toDataURL@101
NUM 0@12,92,92,100,100,104,104,160 1@92,92,101,160 1060@20 130@49 160@99 19@41 2@55,162 20@49,49 300@45 32@101 350@41 36@41
   360@41 400@103,104 401@179 450@41 50@49,49 6@49 80@103,104 800@20,99 8000@21 90@49 90000@109 95@101
TXT 0.1@12,14 1@9,107,107,112,113,113,144,152 1.17@9 1234@137 127.0@12,14 2@44,44,64,65,65,65,70,70,70,86,94,100,130,130,152
   52@101
```

</details>

<details><summary>tests/package-smoke/archive.cjs · L1–72</summary>

```text
FN androidExchange@45 button@5 lectureOutput.saveFile@24 openBackup@6 restoreBackup@10 storeBackup@18 verifyAndroidEdit@40
LIFE close@69
LOOP? all@15 every@55 find@49 from@36 some@61,61
SYNC? fill@66
NUM 1@34,72 2@46 20000@52 4@61
```

</details>

<details><summary>tests/package-smoke/paired-sync.cjs · L1–54</summary>

```text
FN adb@9 button@31 connect@32 open@42
LIFE close@16,49,49,52 open@42,43,45
LOOP? For@20 ForOf@25 find@23,42 rec?open@42
SYNC? fill@33,33,40,40,44 readFileSync@12,12
NUM 0@13,16,20,22,22,30 1@54 12000@26 15000@9 2@7 250@20 700@20 8@30 80@20
TXT 0.1@11,13,14,16,20 1@11 127.0@11,13,14,16,20 2048@11
```

</details>

<details><summary>tests/package-smoke/windows.cjs · L1–79</summary>

```text
FN button@53 run@12 session@21
LIFE close@19,50
LOOP? While@27,44 filter@61 some@75,75
NUM 0@17,32,33,45 1@79 100@44 1200@28 15000@34,43 2@13 200@29 3@14 350@56,56 4@15,75 400@56 45000@26 455@56 8@56
TXT 0@39 0.1@17,20 1@39 127.0@17,20
```

</details>

<details><summary>tests/page-runtime.test.cjs · L1–2111</summary>

```text
FN HTMLCanvasElement.prototype.toBlob@1376 IDBDatabase.prototype.transaction@986 IDBIndex.prototype.getAll@1179
   IDBObjectStore.prototype.put@1352 InkViewportRenderer.prototype.request@1205,1235 Storage.prototype.setItem@1329
   Worker.prototype.postMessage@1269 XMLSerializer.prototype.serializeToString@953 alphaAt@245 bounds@821 button@30
   center@117,587 click@481 contacts@891 context@1110 corner@1942 count@282 counts@1847 create@31,1802 currentShape@1510
   dimensions@751 drag@1627 draw@39,237,285 drawDot@1400 entries@82 eventually@5 extents@1622 finished@66 get@860,1781 grip@787
   handles@717 insert@1590,1616 latest@1621 layer@1052,1809 lectureCanvasStorage.write@1299 lecturePreviews.jobs.flush@1294
   live.fill@1822 loadDenseCanvas@1139 measurements@167 noteOnBoard@469 offset@540 open@52 order@1597,1708 orientation@1409
   pen@864,1397 pixels@403,1055,1829 playing@2056 point@714,1155 points@846 proto.get@1026 proto.getAll@1030
   r.onsuccess@933,936 read@140 readCopy@928 registry.list@1020 replay@1056 rotate@1968 rotateSelection@646 saved@1444
   selectBoth@677 selectCenteredItem@564 send@786 setPaperSize@181 stroke@1304 touch@866 touchLasso@868 value@503 verify@1060
   wheel@730 window.readReference@977 workspace@18 write@1348
EV Registry.change[lectureWorkspace.documents]@983 success[r]@933,936
SEND dispatchEvent[document]@1922 dispatchEvent[self]@1789 postMessage[testStylusPort]@1790,1794
   saved[self]@1451,1453,1455,1457
LIFE MessageChannel@1787 close@21,23,934,938,1126 dispatchEvent@1789,1922 getAll@936 open@70,75,933 postMessage@1790,1794
   transaction@936
TIME requestAnimationFrame@601,601,1215,1215 setTimeout@941
LOOP? DoWhile@8 For@252,411,740,1129,1164,1277,1417,1672,1673,1823,1832,2061
   ForOf@42,123,165,170,193,199,499,582,662,673,681,708,811,870,888,1061,1116,1119,2033 While@930 all@167,329,409,2045,2070
   continue@1265 every@88,705,738,744,1136,1974 filter@143,476,501,632,1015,1042,1043,1535,1535,1623,1624,1706,2083 find@2105
   flat@1141 flatMap@84,143 forEach@1056 from@494,1053,1083,1105,1141,1144,1877 includes@937,987,1000,1484,1826
   map@146,156,319,373,541,703,718,726,737,743,1055,1085,1103,1125,1597,1708,1715,1851,1927,1969,1971,1972,1972,2030,2045
   rec?click@481 rec?fill@1822 rec?read@142 rec?send@786 rec?wheel@732 rec?write@1357 reduce@2048 repeat@1330,1357,1367,1878
   some@932,937,1253,1534 sort@1708,2046
SYNC? clearRect@1061,1827 createImageBitmap@2018 decode@59,404 draw@46,47,48,50,241,259,289,294 drawImage@406,1126,2020 fill@79
   ,105,108,111,132,137,153,188,189,471,472,495,513,547,771,782,948,970,994,999,1009,1461,1487,1543,1547,1550,1554,1559,1563,15
   67,1574,1670,1751,1753,1822,1938,2043,2109 fillRect@1058,1918,2004
   getBoundingClientRect@220,246,256,349,393,541,719,1252,1411 getComputedStyle@56,590,720,720,825,1491,1767,1776
   getImageData@247,407,1127,1127,1162,1163,1253,1415,1829,2021 getItem@1335 innerText@420,424,893,1464,1675,1698 outerHTML@722
   paint@1825 parse@1300 scrollHeight@175 setItem@276,378,1142
   stringify@13,276,378,744,1136,1142,1332,1334,1357,1524,1837,1838,1880,1898,1898,1900,1900 stroke@1309,1315,1315
   textContent@204,207,210,254,505,598,605,616,641,656,694,735,741,850,853,922,1213 toBlob@1921,2005 toDataURL@1055
LS localStorage@276,378,1142,1335
NUM -1@1115,1423,1428,1514,1621 -10@667 -12@1814 -120@2030,2030,2030 -180@252,740 -20@1969,1969,1969 -24@1647 -25@836,1652
   -3@267,1654,1654,1655 -30@1814,1969 -40@1969,1969,1969,1969,1969 -55@667,2030,2030,2030 -65@824
   .001@757,1642,1643,1646,1649,1649,1974,1974 .003@1837 .005@828,829 .01@257 .02@417 .025@1136 .05@1106,1106,1109 .07@396
   .1@1106,1157,1158,1159,1961 .12@1106 .13@397 .2@396,1106 .22@1109 .25@1157,1157,1158,1158 .36@1824 .4@1109,1109 .45@397
   .46@1824 .48@1824 .5@1106,1824,1824,1824 .62@820 .63@820 .65@218 .7@761,1109,1109 .75@1159,1159 .8@399,1106,1155 .85@349,393
   .9@1157,1158,1159 0@20,40,68,147,176,250,252,252,266,267,270,284,299,321,325,348,363,366,390,406,406,407,407,410,410,411,430
   ,436,436,437,544,550,703,722,728,728,732,740,802,824,847,865,869,878,951,963,1002,1017,1017,1038,1039,1045,1057,1061,1061,10
   62,1072,1072,1076,1087,1101,1101,1105,1106,1109,1115,1117,1126,1126,1127,1127,1127,1127,1128,1128,1163,1164,1164,1168,1168,1
   168,1178,1187,1188,1217,1249,1253,1257,1277,1300,1320,1374,1382,1417,1427,1453,1457,1479,1496,1500,1514,1523,1523,1534,1597,
   1621,1623,1640,1644,1653,1653,1655,1660,1660,1672,1673,1677,1684,1684,1692,1814,1814,1820,1820,1823,1826,1827,1827,1829,1829
   ,1831,1831,1851,1877,1882,1887,1887,1887,1892,1896,1918,1918,1926,1928,1929,1956,1960,1961,1969,1969,1974,2004,2004,2020,202
   0,2023,2032,2036,2046,2047,2048,2061,2085,2098,2107,2107 1@42,58,216,216,248,248,266,267,267,269,277,277,278,298,299,324,326
   ,329,346,367,367,374,379,379,380,436,510,519,526,531,544,550,598,657,697,703,705,728,728,729,729,729,729,789,798,798,846,854
   ,865,865,870,888,891,913,1044,1057,1076,1094,1117,1143,1143,1143,1161,1162,1162,1193,1211,1220,1224,1244,1249,1257,1276,1278
   ,1300,1307,1310,1316,1319,1361,1362,1364,1365,1404,1404,1404,1405,1423,1428,1451,1455,1514,1524,1525,1534,1535,1535,1597,162
   1,1624,1684,1693,1710,1720,1723,1728,1851,1877,1877,1887,1887,1890,1890,1892,1896,1926,1930,1944,1947,1948,1948,1958,1960,19
   74,1987,1987,2021,2021,2023,2033,2045,2047,2047,2107,2107 1.1@825 1.6@1814,1814
   10@754,754,755,1558,1579,1641,1645,1648,1653,1659,1826,1861 100@374,618,619,918,1104,1117,1144,1157,1158,1159,1968,1977,1977
   1000@1083,1094,1094 1024@24,165,1330,1347 110@722,755 1100@1865,1868 116@1520 1199@1826
   12@249,353,376,675,1381,1658,1818,1825,2033 120@1100,1877,1984,1990,2030,2030 1200@1141,1823 122@1985,1987
   128@1141,1141,1153,1163 13@1687 130@919 1300@1141 135@1408 140@286 1440@1085,1085
   15@666,692,701,701,705,760,760,841,1158,1414,1983,2023,2023 150@1968,1977,1977,1984,1990,1990 16@848,851
   160@1101,1127,1127,2059 16384@243,264 17@728,1544 1728@1085 175@1471 18@1824 180@650,734,1164,1973,1984 2@119,119,200,203,21
   8,257,277,278,356,437,515,520,527,532,587,587,636,636,648,648,649,649,704,714,714,719,719,789,789,805,832,843,846,851,881,88
   2,891,918,919,1135,1164,1222,1226,1247,1253,1253,1280,1281,1313,1317,1476,1476,1477,1477,1519,1519,1520,1520,1532,1532,1533,
   1533,1572,1572,1600,1600,1631,1631,1643,1643,1862,1866,1869,1889,1889,1945,1945,1946,1946,1951,1951,1953,1958,1958,2021,2021
   ,2023,2042,2045,2046,2048,2048,2061,2065,2109 20@399,494,800,882,1072,1106,1384,1969,1969,1969,1969 200@432,1808
   2000@199,1289,1846 203@1826 205@287 210@1984 2199@1106 2200@1105 230@377 24@241,914,1053,1053,1162,1658,1824
   240@1101,1127,1127,2023 248@1471 25@831,1106 255@412,1168,2023 2560@1085,1085 258@432 26@1105 2688@1085 27@259
   28@794,835,913,913 280@483,680,681,681 295@1471 3@87,248,252,329,348,390,729,729,740,1053,1104,1129,1144,1164,1164,1169,1253
   ,1277,1319,1417,1521,1521,1524,1524,1525,1525,1534,1535,1535,1623,1624,1654,1654,1655,1659,1659,1660,1660,1692,1826,1832,185
   1,1866,1877,1881,1889,1889,1890,1893,1899,1943,1947,1953,1986,2023,2045
   30@665,665,687,687,735,794,800,1384,1652,1946,1969,1977,1977,1983,2042 300@50,50,50,483,901,1305,1330,1808,1812,1829,1940
   3000@219 300000@1878 31@1414 315@867,867,867,887,889 32@614,1052,1061,1061 320@901,1381,1854,1858 3200@377 33@1163
   330@46,47,289,569,1381 335@879,1471 34@1104 340@483,1860 345@1856 35@287,835,892,1644,1826
   350@572,575,867,867,867,887,889,1396,1940 360@165,165,485,673,1306,1863 367@48,48,53 375@50,50,50,680,681,681
   380@483,1407,1423,1428 386@693 390@572,575,2010,2031,2039 395@879
   4@42,239,249,259,287,353,375,569,638,1109,1129,1164,1248,1253,1417,1693,1832,1890,1986,2045,2048
   40@376,568,568,767,847,941,1053,1076,1076,1076,1076,1917,1918,1946,1948,1969,1969
   400@46,46,48,176,294,347,389,432,1309,1940,1940,1984 4000@199,212,225 405@46,47,673 4096@234 41@1824
   410@236,674,873,873,873,891,891,1854,1856 415@1381 42@1640 420@53,352,569,1811,1829 430@50,50,1315 434@432
   44@727,727,727,727 440@1248 447@47,47,48 45@351,666,692,697,881,1403,1407,1647,1983 450@374,485,485,573,873,1252,1384 46@614
   460@236,1248,1315 470@1858,1860,1863,2010 475@50,50,353 48@841,843,2002,2004 480@485,2031,2039,2048 490@693
   5@483,681,755,1253,1253,1471,1825,1890,1940,1946,1953 50@11,767,805 500@176,347,377,389,681,681,891,891 5000@219,1838
   510@1248 520@867,867,1408,1423,1428 53@259 530@1381 535@1252 55@2030,2030 550@1384 560@873,873,1248 570@675 58@1163 580@573
   6@485,573,675,761,1058,1159,1477,1525,1525,1533,1544,1661,1661,1673,1825,1967,2029 60@377,848 600@1347,1939,1984
   6000@6,26,929 60000@69 605@1826 610@681,681 63@2063 64@1162 640@165 645@376 65@831,832,1533 650@375 660@867,867
   7@1053,1672,1687 70@892,1953,1983 72@2002,2004 740@165 75@375 760@24,165 77@1985,1987 8@259,1058,1106,1157,1520,1634,2061
   80@1100,1144,1417,1917,1918,1990 800@1939 81@1257 8192@234,243,1692,1693 9@241 90@598 96@1153
TXT 0@605,699,2043,2074 0.1@20,27,1938 0.5@1058 1@223,223,283,283,297,300,313,313,319,323,341,343,349,381,387,392,423,439,441,4
   46,446,458,458,459,462,462,491,1144,1210,1243,1275,1439,1442,1475,1478,1584,1652,1761,1761,1770,1770,1913,2014,2038
   100@63,63,193,204,421,641,853,1068,1068,1070,1072,1073 105@207 12@727,727 125@641,1071,1213 127.0@20,27 130@922 14@860
   15@1781 150@850 1600@254,741 180@782 2@107,247,291,291,295,295,297,302,304,319,338,338,340,340,354,354,360,360,400,400,406,4
   43,443,444,491,513,694,1052,1082,1111,1154,1415,1474,1474,1475,1478,1480,1491,1566,1584,1658,1753,1760,1767,1769,1804,1813,1
   918,2003,2019 200@893 22@727,727 3@302,304,305,317,317,434,434,1482,1482,1485,1485,1486,1489,1489,1751,1776 32@1058 35@771
   5.0@860,1781 72@1058 90@547,549,555,561 9000@2074,2091,2091 94@1058 95@210 97@1559,1580
```

</details>

<details><summary>tests/recovery.test.cjs · L1–106</summary>

```text
FN Storage.prototype.setItem@67 backup@23 btn@21 create@22 get.onsuccess@91 load@58 newLibrary@15 req.onsuccess@89
EV success[get]@91 success[req]@89
LIFE close@11,13,92 open@88 transaction@90
LOOP? all@82 filter@29,79 from@94,102 map@39,64,78,79,93 repeat@48
SYNC? fill@37 getItem@80 stringify@49
LS localStorage@80
NUM 0@10,62,93,95 1@62,93,99 290@26 300@26 380@26 420000@100 430@26 60000@48 8@26 9000@17
TXT 0.1@10,14 127.0@10,14
```

</details>

<details><summary>tests/sync-conflicts.test.cjs · L1–40</summary>

```text
FN api@18 replay@29 start@13 stop@17 write@22
LIFE close@17
LOOP? ForOf@24
SYNC? stringify@19,32
NUM 0@14,26 403@35,38
TXT 0.1@14,15 127.0@14,15
```

</details>

<details><summary>tests/workspace.test.cjs · L1–113</summary>

```text
FN find@75 remove@76 signal@13 unassign@69 workspace@6
EV Registry.change[documents]@88
SEND saved[documents]@90,93
LIFE register@81,82,83
TIME flush@29,33,35,53,60,62,109 pause@102 resume@110 schedule@24,31,32,34,48,55,59,61,101,103,104,108 setTimeout@106
LOOP? from@75 sort@86
SYNC? readFileSync@8
NUM 0@100 10@106 1000@22,46
TXT 1@72,85,86,90,94,94 2@90,94
```

</details>

<details><summary>web/animated-media.js · L1–135</summary>

```text
FN attach@104 boardBlob@129 boardPoster@121 dataURL@7 detach@87 importGif@15 isGif@6 lazy@23 poster@43 reader.onerror@11
   reader.onload@10 ready@28 refresh@94 restore@38 saveBoardGif@116 stop@56 sync@64 word@25
EV IntersectionObserver[observer]@79 MutationObserver[module]@102 error[reader]@11 load[reader]@10
   visibilitychange[document]@100
LIFE addEventListener@100 close@50 observe@102,113 revokeObjectURL@60 unobserve@90
LOOP? ForOf@80,95,101 all@19,119 indexOf@24
SYNC? atob@24 createImageBitmap@19,41 drawImage@49 replaceChildren@111 toBlob@51
NUM 0@16,18,24,49,49,83,86 1@24,25,46,47,48 16@24 6@16,27 8@25,27
TXT 2@49 79@17
```

</details>

<details><summary>web/appearance.js · L1–108</summary>

```text
FN apply@27 readPreference@13 save@51
EV DOMContentLoaded[document]@68 change[dialog]@91 change[systemDark]@60 click[customButton]@85 click[trigger]@98
   storage[window]@61
SEND dispatchEvent[window]@48
LIFE addEventListener@60,61,68,85,91,98 dispatchEvent@48
LOOP? ForOf@40,72 includes@18
SYNC? append@82 getComputedStyle@87 getItem@15 insertBefore@83 parse@15 setItem@53 stringify@53
LS localStorage@15,53
NUM 0@87 3@87
```

</details>

<details><summary>web/assets/print.svg · L1–1</summary>

```text
TXT 0@1,1,1,1,1,1,1,1,1,1 1@1,1,1,1 1.8@1 11@1,1 14@1 17@1 2@1,1,1,1,1,1,1,1,1,1,1,1,1 2000@1 24@1,1 5@1,1,1,1 8@1
```

</details>

<details><summary>web/board-reference.js · L1–153</summary>

```text
FN append@21 choices@115 clampPage@9 configure@108 count@56 forgetNote@152 form.onsubmit@140
   form.querySelector('.lui-quiet').onclick@139 imageCopy@67 initialAspect@70 notePagesKey@44 paginateNote@11 paint@83
   prepare@45 remember@63 settings@57 supports@151 update@132
EV change[form]@137 click[form.querySelector('.lui-quiet')]@139 close[dialog]@147 submit[form]@140
LIFE addEventListener@137,147 close@139,144
LOOP? ForOf@19,25,27,32,116 forEach@88 indexOf@59
SYNC? append@29,34,38,94,120,121,148 decode@78 innerHTML@113 measureText@28,31,34 replaceChildren@96,104 textContent@93,130
NUM 0@59,86,86,131 1@9,9,56,59,65,72,74,87 18@5 2@15,16 24@5 25@5 420@5 594@5
TXT 1@50,113,113 2@13 2000@3
```

</details>

<details><summary>web/board.css · L1–75</summary>

```text
NUM .45@9 .625@21,28 .82rem@25 0@2,12,12,14,16,16,16,18,23,25,26,28,37,40,40,41,46,46,46,51,53,53,53,57,57,57,62,62,62,63,75
   1@25,53,53,61 1.3rem@32 1.45@25 100%@14,14,18,18,27,27,29,33,37,37,54,54,59,62,74 100dvh@10 101@37 102@40
   10px@2,3,16,16,35,48 12px@2,30 13px@16 14px@2,39 160%@21,21,28,28 16px@2,10,41 17px@41 18px@30,68 1px@5,10,16,41,63,64
   1rem@48 20px@39 225px@10 22px@56 240px@13 24px@13,75 26px@74 28px@29 29px@24,24,49,50,50 3@15,19 300px@10 30px@13 34px@2
   3px@7,16,60,60 3vw@2,39,39 42px@39,39,61 44px@5,8,39,56 480px@29 4px@63 4vh@39 52px@39 540px@65 5px@6,57,71 5vh@39 600@58
   60px@41 60vw@13 650@32 680px@29 6px@25,25,34,58,59,67 72dvh@29 7px@24,61 8px@16,22,25,35,48,49,51,55,66,70 9px@39,39,60
TXT .45@9 .625@21,28 .82@25 0@2,12,12,14,16,16,16,18,23,25,26,28,37,40,40,41,46,46,46,51,53,53,53,57,57,57,62,62,62,63,75
   1@5,10,16,25,41,48,53,53,61,63,64 1.3@32 1.45@25 10@2,3,16,16,35,48 100@10,14,14,18,18,27,27,29,33,37,37,54,54,59,62,74
   101@37 102@40 12@2,30 13@16 14@2,39 16@2,10,41 160@21,21,28,28 17@41 18@30,68 20@39 22@56 225@10 24@13,75 240@13 26@74 28@29
   29@24,24,49,50,50 3@2,7,15,16,19,39,39,60,60 30@13 300@10 34@2 4@39,63 42@39,39,61 44@5,8,39,56 480@29 5@6,39,57,71 52@39
   540@65 6@25,25,34,58,59,67 60@13,41 600@58 650@32 680@29 7@24,61 72@29 8@16,22,25,35,48,49,51,55,66,70 9@39,39,60
LOOP? map@1,18,19,20,21
```

</details>

<details><summary>web/board.js · L1–1058</summary>

```text
FN addNode@621 appendLinks@753 apply@276 applySize@188 art@52 back@450,1021 backlinkNodes@131 boardOutput@359 boardStyles@346
   boundsOf@175 button@46 cancel@891 cancelInteraction@442 catalog@129 centerSelection@963 change@1003 chooseSource@653
   clamp@12 configure@268 configureReference@591 create@389,1055 current@491 dimensions@165 drawLinks@748 el@40
   exportBundle@1038 file@364 filter@663 finish@928 hasUnsaved@1053 importBundle@1045 indexReferences@72 keepInWorld@183
   kindName@13 linkedNodes@9 location@1053 mountCard@788 nodeSource@71 normalize@668 open@137,148,1056 openSourceAt@958
   ordered@967 paintCard@830 paintSheet@240 panOn@440 paper@438 paperExtent@230 paperSheet@234 persist@115 pickNode@609
   picker.onchange@706 place@785 pointer@439 prepareReferences@194 presentationOrder@971 preview@132,826 previewNode@287
   printHTML@365 queuePreview@93 redraw@975 referenceCard@197 refreshSources@408 remove@140 removeSelectedReference@22
   rename@451 renderBoardSelection@507 renderNodes@811 resizeBy@536 resizeCard@843 resizeValue@855 restore@453 resume@416
   savedBoards@53 savedThumbnail@292 select@513 selectedCard@504 setupDrag@860 showSettings@863 showSlide@996 singleSize@162
   sizeWorld@766 snapshot@36 sourceOf@161 sourcesOf@90 stage.onkeydown@1009 step@555 stillGif@645 stopPresentation@995
   store@110 thumbnail@304 updateReference@805
EV IntersectionObserver[resume]@477 Registry.change[documents]@104 ResizeObserver[resume]@474 change[picker]@706 click[b]@49
   click[viewport]@948 close[dialog]@733 contextmenu[viewport]@868 input[query]@697 keydown[stage]@1009
   pointercancel[viewport]@947 pointerdown[viewport]@875 pointermove[viewport]@898 pointerup[viewport]@946 storage[window]@87
SEND published[previews]@100 saved[documents]@123,399,1051
LIFE addEventListener@49,87,697,733,868,875,898,946,947,948 close@656,687,718,720,993 disconnect@417,418,812,1032,1033
   dispose@156,423,1027 observe@475,802,803 open@137,149,402,420,573,961,1056 register@1054 unobserve@486,794
TIME clearTimeout@903,932 flush@133,1029 resume@457 schedule@94 setTimeout@895
LOOP? For@212 ForOf@57,64,74,81,107,295,330,334,352,373,478,516,581,754,773,793,802,820,841,982,1046 While@628
   all@195,342,366,1042 every@672 filter@9,26,27,347,347,669,670,671,737,742,969,1041 find@510,530,561,839,870,881,1039
   findIndex@612,998 flatMap@347 forEach@106,979 from@347,348,351 includes@27,612,612,672,1010 indexOf@788
   map@73,91,130,195,195,295,309,312,313,314,315,316,350,579,674,691,749,968,969,984,1041,1042 matchAll@351 rec?back@450,1023
   rec?create@1055 rec?filter@669,670,671 rec?normalize@668 rec?open@137,149,1056 rec?redraw@985 rec?select@526,534
   replaceAll@355,669 some@628 sort@65
SYNC? append@202,217,220,237,326,327,337,338,372,429,435,466,469,473,526,548,550,567,568,586,656,691,692,695,731,732,734,763,79
   8,821,974,978,981,987,989,993,1007,1008,1008 clientHeight@279,362,722,767,770 clientWidth@279,362,767,770
   getBoundingClientRect@511,623,623,641,882,964,964 getItem@60,95,150 outerHTML@380,384 paint@492,841,1017 parse@60,95,150
   redraw@985,992 removeItem@141 render@783 replaceChildren@211,470,483,523,649,665,674,744,750,816,828,977
   setItem@119,394,1050 stringify@119,299,394,1050 structuredClone@37,360 textContent@43,126,493,500,525,528,650,724,1018
LS localStorage@56,60,95,119,141,150,394,1050
NUM -1@567,982,1002,1004,1012 .8@587
   0@19,177,185,186,212,294,313,314,431,561,597,613,625,626,642,642,707,780,781,876,886,984,993,1005,1053
   1@169,210,214,315,316,351,363,446,481,564,567,581,613,791,835,911,913,960,961,981,982,984,1004,1005,1007,1012 1.25@588
   1.5@844,851 1280@836 136@5 1400@851 16@229 160@274 180@177,906 1800@844
   2@179,179,180,180,335,335,535,585,759,760,761,762,780,781,883,883,911,911,914,915,965,965,965,965 210@4 22@10 24@6 256@839
   3@775,776 32@839 59@10 768@839,839 8@10 96@839
TXT 0@377,378,378,378,378 1@294 100@379 2000@15
```

</details>

<details><summary>web/canvas-clipboard.js · L1–100</summary>

```text
FN content@63 copy@50 fromEvent@68 marker@30 native@16,99 port.onmessage@10 preferRead@99 read@72 reader.onerror@44
   reader.onload@43 write@31
EV error[reader]@44 load[reader]@43 message[port]@10 message[window]@6
SEND postMessage[port]@26
LIFE addEventListener@6 close@8 postMessage@26
TIME clearTimeout@21 setTimeout@19
LOOP? ForOf@86 find@69,87,93 from@69,79 includes@64,89,93 rec?read@85 rec?write@47
SYNC? atob@79 parse@11 stringify@26 toBlob@38 toDataURL@33
NUM 0@9,79 1@7,33 15000@5
```

</details>

<details><summary>web/canvas-pages.js · L1–223</summary>

```text
FN CanvasPageStack@126 CanvasPageStack.activate@209 CanvasPageStack.constructor@127 CanvasPageStack.invalidate@200
   CanvasPageStack.layout@143 CanvasPageStack.pageAt@215 CanvasPageStack.refresh@196 CanvasPageStack.refreshViewport@206
   CanvasPageStack.releaseBitmap@192 CanvasPageStack.renderRow@184 CanvasPages@2 CanvasPages.appendPages@50
   CanvasPages.blankPage@39 CanvasPages.constructor@3 CanvasPages.continuous@33 CanvasPages.first@10
   CanvasPages.insertAfterCurrent@42 CanvasPages.key@34 CanvasPages.move@25 CanvasPages.pages@11 CanvasPages.remove@56
   CanvasPages.select@35 CanvasPages.setOrder@19 InkViewport@76 InkViewport.apply@112 InkViewport.covers@105
   InkViewport.maxRasterPixels@77 InkViewport.measure@79 InkViewport.reserveZoom@98 end@86 start@85
EV IntersectionObserver[CanvasPageStack.constructor]@133
LIFE disconnect@146 observe@168 unobserve@176
LOOP? ForOf@16,65,134,156,175,201,207,217 every@22 filter@68 find@8 includes@62 indexOf@26,44,58 map@14,20
SYNC? append@166 clearRect@119 clientHeight@81 clientWidth@81 getBoundingClientRect@80,80 replaceChildren@148,193
   structuredClone@40
NUM 0@27,27,29,44,54,59,63,85,89,89,119,119,121,121 1@28,44,60,70,92,94,94,101 1024@77,77 16@151 2@152,152,159 4096@78
TXT 0@141 100@141
```

</details>

<details><summary>web/canvas-snapshot-blocks.js · L1–86</summary>

```text
FN capture@34 join@23 key@84 split@8 widgetJson@64
TIME setTimeout@57 yield@56
LOOP? For@10,43 ForOf@41,54,69,72,76 every@47 map@68 rec?join@27 some@24
SYNC? stringify@36,37,42,49,75
NUM -1@49 0@10,16,43 1@49 1024@5 32@31 4096@6 64@5 8@84
TXT 0@84
```

</details>

<details><summary>web/canvas-storage.js · L1–110</summary>

```text
FN database@11 json@69 read@38 read.onerror@26 read.onsuccess@25,83 readPageImage@21 records.onerror@53 records.onsuccess@54
   request.onerror@16,63 request.onsuccess@15,46 request.onupgradeneeded@14 tx.onabort@35,95 tx.oncomplete@94 write@66
   writePageImage@29
EV abort[tx]@35,95 complete[tx]@34,94 error[read]@26 error[records]@53 error[request]@16,63 success[read]@25,83
   success[records]@54 success[request]@15,46 upgradeneeded[request]@14
LIFE createObjectStore@14 getAll@52 open@13 put@33,87,92 transaction@24,32,44,79
LOOP? For@86 reduce@68
SYNC? getItem@40,71,105 parse@41,49,57 setItem@73,98,101
LS localStorage@40,71,73,98,101,105
NUM 0@52,68,86 1@13,52,90 1024@7 256@7
```

</details>

<details><summary>web/canvas-text.js · L1–190</summary>

```text
FN add@27,105 append@141 coversBold@121 finishLine@160 layout@132 lineWidth@148 offset@67 parts@149 read@24 runs@8 select@74
   selection@60 visit@35 withBold@101 write@91
LOOP? For@79 ForOf@12,37,111,124,135,142,151,167,168,176 While@161 from@37 map@92 rec?visit@52 reduce@148
SYNC? append@174,179 fill@136 replaceChildren@92 textContent@96
NUM -1@31,107,143,154,161,162,162 0@11,63,78,81,82,104,123,134,148,166 1@184 1500@3
```

</details>

<details><summary>web/canvas.css · L1–409</summary>

```text
NUM -1@106,126,210,276,301,358 -1px@309 -24px@263 -2px@134,316,332 -3px@214,316 -4px@284 -50%@86,86,97,103,161,265,265,382,382
   .34@125,135 .4@152 .42@166 .45@308 .52@99 .58@331 0@2,5,5,5,5,8,8,11,14,14,14,14,15,21,28,30,30,34,38,40,42,46,47,49,49,49,5
   3,56,63,70,80,81,86,86,86,86,86,92,92,92,94,98,98,98,98,99,99,99,100,101,102,105,108,108,110,111,112,115,121,127,127,127,137
   ,137,138,139,142,147,148,154,154,155,155,161,162,162,162,162,164,170,170,174,177,188,189,190,190,191,191,195,195,195,195,202
   ,204,207,210,210,214,226,227,227,230,233,233,237,240,242,242,243,245,245,247,248,260,262,263,263,265,265,265,266,272,279,281
   ,281,284,284,284,286,286,286,291,291,293,294,294,294,294,296,297,298,298,309,309,312,316,316,317,321,328,332,348,351,357,370
   ,371,372,374,376,376,376,379,380,380,381,382,382,383,391,392,398,398,402,402,403,403,406,408,408 0%@265,265 0deg@86
   0px@4,4,8,8 1@8,16,22,81,92,105,126,136,137,188,188,210,233,233,276,279,301,320,358,382,406 1.1@179 1.25@30 1.3px@19 1.5@182
   1.5px@29,91,316 1.5vw@372 100%@2,2,4,4,8,15,15,21,21,30,37,98,98,99,99,112,142,154,156,161,162,163,164,173,173,181,181,182,1
   83,192,195,210,215,217,220,222,226,252,252,261,269,269,273,317,327,344,344,346,361,365,367,367,380,380,381,381,405,405,408,4
   08 100cqh@375,378 100cqw@375,378 100dvh@221 100vw@127,161,317 106px@159
   10px@70,70,99,121,138,148,151,155,160,161,194,200,207,215,237,249,264,271,272,293,293,312,346,347,365,392 11@169
   11px@48,107,139,171,175,182,183,187,202 12%@168 126px@194,293 12px@34,70,92,92,93,98,99,99,108,112,118,122,133,137,137,139,1
   48,151,153,154,154,161,161,162,162,162,163,172,173,173,184,200,205,214,230,240,241,257,263,287,292,294,300,312,320,327,349,3
   72,373 13@40 130px@361 135deg@252,258
   13px@111,139,154,157,161,164,172,180,186,188,193,203,206,208,211,253,260,283,285,299,315,316,348,366,383,383,391 14@183
   140px@374 14px@5,14,70,116,130,162,201,219,244,310,372,386 15%@127 154px@264
   15px@63,105,140,148,148,154,155,199,312,312,318,350 16px@34,37,70,70,70,76,154,234,259,259,265,265 170deg@127
   17px@93,93,108,117,137,191,191,212,212,286,286,291,291,316 18px@123,146 196px@142 19px@323
   1fr@38,80,81,108,174,202,207,242,242,245,245,248,272,275,293,299,301,347,351,357,361,370,371,391 1px@5,14,18,18,18,18,19,34,
   40,54,62,86,86,92,93,98,99,99,99,99,105,112,121,122,127,127,129,137,138,139,147,148,151,154,159,161,162,169,169,170,182,183,
   187,189,195,200,202,204,215,238,241,249,252,258,263,265,269,272,284,286,294,302,305,309,312,321,327,343,346,362,372,376,379,
   383 2@11,27,86,92,126,136,148,312,357,371,398 20px@118,184,242,253,253 215px@162 21px@35,176,284,284 22px@124,127,127
   235px@195 23px@145,145 240px@317 24px@18,18,19,19,127,181,214,219,220,221,222,263,367,367 25%@87 25px@105 26px@181
   27px@105,120 280px@154 29px@154,162 2fr@272 2px@11,66,70,70,70,70,87,88,128,175,263,265,284,286,295,309,309,316,334,340,383
   3@61,75,81,97,108,202,301,353 30px@61,137,192,217,261,309,309,317 31px@92,176 320px@154,161 32px@158,161,329,363 330px@80
   345px@173 34px@35,35,395 35px@190,210,298 360px@374 36px@159,252,270,353,382,382 370px@83,326 380px@356 388px@397
   38px@37,149,320
   3px@61,121,133,133,138,147,148,148,161,170,174,187,202,249,294,299,301,312,312,316,316,316,316,319,319,321,348 3vw@219
   4@29,30,34,162,174,248 4.5em@197 400@33 40px@49,130,149,273,301,313,313,323,354 410px@97 42dvh@374 42px@100,215,343
   44px@72,72,73,75,79,100,112,118,118,139,164,188,203,211,249,268,268,281,287,290,290,302,305,305,323,327,329,352,353,395
   44vh@365 48px@38,80,143,362 4ch@280
   4px@37,37,55,70,92,92,105,127,133,136,154,159,162,169,175,175,187,189,195,202,204,214,234,240,259,309,318,322,352,368,392
   5@154,401 50%@86,93,103,133,161,252,252,253,258,258,265,269,284,286,305,309,334,334,383 500px@385,390 50dvh@326 50px@99
   52px@130,395 53px@97,103,175 540px@181 550@40,169 552px@38 56px@153 570px@78 58px@130
   5px@34,47,47,54,98,99,105,127,137,139,169,170,171,178,187,216,248,268,343,348,360,383,393,394 600@373 600px@221,274 630@206
   646px@74 64px@156,261,343 650@92,111,189,201,203,315,321,342 670@244 670px@78 680px@220 68px@351
   6px@5,14,29,60,62,92,99,127,133,142,147,161,162,200,203,243,247,272,288,302,327,334,394 700@32,139 70px@184 720@199 74%@97
   74px@183,351 7em@272 7px@30,40,42,52,105,108,110,112,127,129,142,159,161,188,196,198,211,215,252,255,260,296,320,354,374,387
   84px@182 88px@347 890px@367 8px@70,92,100,149,156,159,164,164,171,177,182,183,184,188,203,207,245,263,267,283,285,290,294,29
   9,313,317,317,318,319,323,327,327,349,351,361,362,370,372,373,392 90deg@99,99,283,285
   9px@92,98,98,112,127,164,182,183,194,195,215,289,313,313,318,319,346
TXT .34@125,135 .4@152 .42@166 .45@308 .52@99 .58@331 0@2,4,4,5,5,5,5,8,8,8,8,11,14,14,14,14,15,21,28,30,30,34,38,40,42,46,47,4
   9,49,49,53,56,63,70,80,81,86,86,86,86,86,86,92,92,92,94,98,98,98,98,99,99,99,100,101,102,105,108,108,110,111,112,115,121,127
   ,127,127,137,137,138,139,142,147,148,154,154,155,155,161,162,162,162,162,164,170,170,174,177,188,189,190,190,191,191,195,195
   ,195,195,202,204,207,210,210,214,226,227,227,230,233,233,237,240,242,242,243,245,245,247,248,260,262,263,263,265,265,265,265
   ,265,266,272,279,281,281,284,284,284,286,286,286,291,291,293,294,294,294,294,296,297,298,298,309,309,312,316,316,317,321,328
   ,332,348,351,357,370,371,372,374,376,376,376,379,380,380,381,382,382,383,391,392,398,398,402,402,403,403,406,408,408 1@5,8,1
   4,16,18,18,18,18,19,22,34,38,40,54,62,80,81,81,86,86,92,92,93,98,99,99,99,99,105,105,106,108,112,121,122,126,126,127,127,129
   ,136,137,137,138,139,147,148,151,154,159,161,162,169,169,170,174,182,183,187,188,188,189,195,200,202,202,204,207,210,210,215
   ,233,233,238,241,242,242,245,245,248,249,252,258,263,265,269,272,272,275,276,276,279,284,286,293,294,299,301,301,301,302,305
   ,309,309,312,320,321,327,343,346,347,351,357,358,358,361,362,370,371,372,376,379,382,383,391,406 1.1@179 1.2@40 1.25@30
   1.3@19 1.4@169 1.5@29,91,182,183,316,372
   10@70,70,99,121,138,148,151,155,160,161,194,200,207,215,237,249,264,271,272,293,293,312,346,347,365,392 100@2,2,4,4,8,15,15,
   21,21,30,37,98,98,99,99,112,127,142,154,156,161,161,162,163,164,173,173,181,181,182,183,192,195,210,215,217,220,221,222,226,
   252,252,261,269,269,273,317,317,327,344,344,346,361,365,367,367,375,375,378,378,380,380,381,381,405,405,408,408 106@159
   11@48,107,139,169,171,175,182,183,187,202 12@34,70,92,92,93,98,99,99,108,112,118,122,133,137,137,139,148,151,153,154,154,161
   ,161,162,162,162,163,168,172,173,173,184,200,205,214,230,240,241,257,263,287,292,294,300,312,320,327,349,372,373 126@194,293
   13@40,111,139,154,157,161,164,172,180,186,188,193,203,206,208,211,253,260,283,285,299,315,316,348,366,383,383,391 130@361
   135@252,258 14@5,14,70,116,130,162,183,201,219,244,310,372,386 140@374 15@63,105,127,140,148,148,154,155,199,312,312,318,350
   154@264 16@34,37,70,70,70,76,154,234,259,259,265,265 17@93,93,108,117,137,191,191,212,212,286,286,291,291,316 170@127
   18@123,146 19@323 196@142 2@11,11,27,66,70,70,70,70,86,87,88,92,126,128,134,136,148,175,263,265,272,284,286,295,309,309,312,
   316,316,332,334,340,357,371,383,398 20@118,184,242,253,253 21@35,176,284,284 215@162 22@124,127,127 23@145,145 235@195
   24@18,18,19,19,127,181,214,219,220,221,222,263,263,367,367 240@317 25@87,105 26@181 27@105,120 280@154 29@154,162 3@61,61,75
   ,81,97,108,121,133,133,138,147,148,148,161,170,174,187,202,202,214,219,249,294,299,301,301,312,312,316,316,316,316,316,319,3
   19,321,348,353 30@61,137,192,217,261,309,309,317 31@92,176 32@158,161,329,363 320@154,161 330@80 34@35,35,395 345@173
   35@190,210,298 36@159,252,270,353,382,382 360@374 370@83,326 38@37,149,320 380@356 388@397 4@29,30,34,37,37,55,70,92,92,105,
   127,133,136,154,159,162,162,169,174,175,175,187,189,195,202,204,214,234,240,248,259,280,284,309,318,322,352,368,392 4.5@197
   40@49,130,149,273,301,313,313,323,354 400@33 410@97 42@100,215,343,374
   44@72,72,73,75,79,100,112,118,118,139,164,188,203,211,249,268,268,281,287,290,290,302,305,305,323,327,329,352,353,365,395
   48@38,80,143,362 5@34,47,47,54,98,99,105,127,137,139,154,169,170,171,178,187,216,248,268,343,348,360,383,393,394,401
   50@86,86,86,93,97,99,103,103,133,161,161,252,252,253,258,258,265,265,265,269,284,286,305,309,326,334,334,382,382,383
   500@385,390 52@130,395 53@97,103,175 540@181 550@40,169 552@38 56@153 570@78 58@130
   6@5,14,29,60,62,92,99,127,133,142,147,161,162,200,203,243,247,272,288,302,327,334,394 600@221,274,373 630@206 64@156,261,343
   646@74 650@92,111,189,201,203,315,321,342 670@78,244 68@351 680@220
   7@30,40,42,52,105,108,110,112,127,129,142,159,161,188,196,198,211,215,252,255,260,272,296,320,354,374,387 70@184 700@32,139
   720@199 74@97,183,351 8@70,92,100,149,156,159,164,164,171,177,182,183,184,188,203,207,245,263,267,283,285,290,294,299,313,31
   7,317,318,319,323,327,327,349,351,361,362,370,372,373,392 84@182 88@347 890@367
   9@92,98,98,112,127,164,182,183,194,195,215,289,313,313,318,319,346 90@99,99,283,285
LOOP? filter@179 repeat@61,70,70,70,70,75,81,99,99,174,202,248,301,347,353,357,361,371
```

</details>

<details><summary>web/canvas.js · L1–6716</summary>

```text
FN Centroid@218 CloudDistance@114 CloudMatch@98 ComputeLUT@246 ComputeLowerBound@144 EuclideanDistance@279 MakeIntCoords@238
   PathLength@229 Point@73 PointCloud@84 Resample@163 Scale@189 SqrEuclideanDistance@273 TranslateTo@207 accept@829 across@703
   activateVisiblePage@5013 alignDrag@1784 alignStackPage@5006 animatedImage@1562 appendInkPoint@4640 appendPdfPages@3846
   apply@5591 applyEraserChanges@4457 applyImageEdit@3611 applyRaster@1465 arrangeCanvasLayers@2142 arrowHead@700
   arrowOutline@696 arrowSamples@1026 askToRemovePage@5474 at@4553 back@6677 beginSelectionTransform@1803
   boardInsertionAnchor@3655 boardStatus@5509 boldAtCaret@3093 boundsOverlap@4536 boxCenter@1147 button.onclick@5659
   cancelInteraction@3973 canvasCatalog@6527 canvasItemAt@2997 canvasOutput@6596 canvasPreview@6279 canvasRecord@6500
   canvasTextFont@2952 canvasTextLines@2989 captureInlineText@3124 changeImageMode@3520 changePage@5439 changeTextFormat@3153
   changed@3980 channel@5621 chooseInkSlot@5791 chooseTool@5718 clamp@574 clearBoardSelection@1309 clearWetInk@628
   clipInkPath@4552 closed@5587 collect@4509 collectEdit@4961 colorDraftFromHex@5609 commitBoardEdit@1693
   completeRecognition@4189 confirmColor@5703 confirmEquation@2884 confirmPdfPage@3812 convertHandwritingToText@2925
   coordinates@1825 copySelection@2164 corner@6166 create@6659,6697 createEraser@4446 createImageFromSelection@3425 cross@888
   crossingPosition@4540 currentSession@3849 data@6595 decodePoints@5058 decodePreviewInk@6375 decodeStrokes@5085
   defaultShapeOutline@2284 deleteCanvasItems@1712 detectTabletPen@4317 discardInk@4809 displayImage@3493
   displayTextFormat@3076 distance@573 distanceToSegment@638 drag@6173 drawSegment@624 drawingPreferences@5541
   drawingState@5150 duplicatePage@5349 editableInk@3029 editingPropertyInput@3149 encodePoints@5047 encodeStrokes@5065
   equationImage@1106 equationLine@2436 equationOperator@2445 equationSources@2070 equationSvg@1100 erasableInk@461
   eraseInk@4599 eraserOptions@4323 eraserTargetBounds@4437 error@302 exportBundle@6622 find@312,6690
   find('#lui-shape-system-settings').onclick@613 finishCanvasPropertyEdit@3386 finishInk@4262 finishInlineText@3306
   finishNumberDrag@6011 finishPageDrag@5422 finishRulerDrag@4115 finishSelectionTransform@1964 fitRectangle@661
   fitRoundedLoop@899 flushBrushPreview@4633 flushPreferenceSave@6425 fontFamily@2951 formatEquation@1046 gap@2533
   handleValue@1819 handwriting@6646 handwritingFraction@2650 handwritingGroups@2617 handwritingLayout@2667 hasCapitalA@2469
   hasNotEqualStroke@2514 hasStraightSides@690 hasSummationCorners@2527 hasZeroLoop@2492 headerHeight@3962 hideInkCursor@4035
   hideRecognitionHold@4143 history@547 holdSeconds@4141 image.onload@1123,5209 importBundle@6629 ink2TexWorker.onerror@2776
   ink2TexWorker.onmessage@2765 inkColorFor@552 inkEdges@4529 inkKey@546 inkPathsForEraser@4497 inkTargetTool@551
   insertImageFile@3694 insertShape@2316 interpolateInkPoint@4482 inward@702 isCurrent@2788 isDraft@548 isInkColor@3907
   isInlineTextControl@364 isInsideSelection@1323 itemBox@2276 keyboardPasteAnchor@2177 lassoSelection@1272 latexSource@1093
   layerFor@632 leaveCanvas@6488 linksButton.onclick@6618 list@6689 loadMathRenderer@1061 locateCanvas@6532 location@6651
   loopTurn@958 makeNotebook@498 makePart@4563 markPreviewRevision@6275 matchGlyph@2551 mathPointCloud@2406 measure@2963
   measureInkViewport@1450 mergeWetInk@633 motionHost@1930 motionPrefix@1635 moveCanvasPage@5345 moveColorMarker@5696
   moveImageCorner@3587 moveRuler@4096 navigated@3968 nearestAverage@2426 next@1599 normalizeTextAlignment@376
   normalizeTextFont@377 normalized@572 offsetPoint@2213 onScreen@5028 onView@5586 open@6519,6698 openBoard@5269
   openBoardConfiguration@5572 openBoardRename@5517 openColorPicker@5672 openEquationDialog@2861 openImageEditor@3503
   openInlineText@3176 openLassoMenu@2106 openPageList@5287 openPdfFile@3709 openTransformOptions@1993 orientationDegrees@1773
   packLibrary@5134 page@6603 pageActions@5361 pagePreview@6505 paint@1670 paintBackground@3912 paintMotion@1597
   paintObject@1161 paintPath@1031 paintSelection@1303 paintSheetPaper@3916 paintStackSheet@1419 paintStroke@1249
   paintStrokePreview@4168 paintToolPreview@4369 paletteColor@550 panOn@3964 paper@3961 paperSize@6516 parallel@855
   pasteSelection@2190 penOnlyActive@549 persistCanvasPage@6464 persistVisibleCanvas@6450 photo@3410 pickerColorHex@5620
   pixels@571 pointer@3963 polygonContains@1262 polygonCorners@769 positionCanvasTools@3195 positionContextMenu@2081
   positionMotion@1565 positionSelectionTools@3223 positionToolProperties@4392 prepare@285 preparePdfSheet@3823
   prepareViewport@1496 preview@6518 probeEraseHit@4461 project@910 projectToRuler@4028 propertyReplacements@3326
   publishViewport@1470 putImageOnBoard@3681 queueCanvasProperty@3344 queueCanvasSave@6432 queuePreferenceSave@6420
   rasterizePdfPage@3757 reaches@2612 readCanvasProperty@3337 readColorHex@5683 readGalleryImage@3628 readHandleMovement@2015
   readInkPoint@3892 readTransformOptions@2005 recentArrow@4176 recognitionFrame@4219 recognizeArrow@735
   recognizeLoosePolygon@967 recognizePolygon@803 recognizeSelection@2226 recognizeSemicircle@877 recognizeShape@1003
   recognizeWithInk2Tex@2762 redoCurrentBoard@1746 redrawInk@1641 refineGlyphRanking@2579 refreshIcons@4943
   refreshImageSource@3515 refreshInkViewport@1526 refreshPenAvailability@4310 relatedInk@2597 release@6595
   remainingInkParts@4583 rememberDrawing@5160 removeCanvas@6539 renameCurrentBoard@5528 render@1112 renderBoard@4976
   renderBoardName@4947 renderBoldState@3085 renderColorPicker@5629 renderColorTray@5646 renderDrawingSettings@4340
   renderEquationPreview@2825 renderEraserOptions@4333 renderImageCorners@3564 renderInkCursor@4041 renderInkPalette@554
   renderInlineText@3285 renderPaper@3922 renderPdfPage@3777 renderPenMode@4303 renderRuler@3992 renderSelectionFrame@1375
   renderSelectionTools@3234 renderShapeMenu@2327 renderTextFormatButtons@3067 renderTextTags@1536 renderToolProperties@4349
   renderView@3948 renderViewportTransform@3990 replaceCanvasItems@3033 replaceSelectionWith@2919 replayInk@1397
   resetInk2Tex@2751 resetView@5280 resizeRuler@4086 restoreBoardImages@5194 restoreDrawingPreferences@5548
   restoreNotebooks@5223 restoreToolPreferences@5558 retainInkPositions@4953 row.querySelector('button').onclick@609
   rulerGeometry@4012 rulerGuide@4017 rulerLength@4005 run@5372 sampleByLength@675 samplesFit@5120 save@604
   saveCompletedInk@6457 saveNotebooks@5162 savePageOrder@5337 savedPreview@6390 scheduleEraserPreview@4625
   scheduleLassoHold@4657 script.onerror@1076 script.onload@1081 searchPages@6511 segmentEraserParts@4560 select@4353
   selectAtPoint@3017 selectInsertedItem@3673 selectedTextBox@3040 selectionRaster@3447 selectionShapeHandles@1345
   semicircleOutline@869 setBoardSelection@1316 setPageView@5461 setPanel@4402 setPdfError@3702 setPdfMode@3745
   setRulerCenter@4081 shapeAspect@2310 shapeEndpoints@1330 shapeGeometry@1339 shapePose@1765 show@313 showContextPage@2093
   showRecognitionHold@4148 showSelectionProperties@3276 showTransformPreview@1934 similarity@588 similarityDefault@587
   similarityTolerance@592 simplifyPath@646 skip@1669 slider@4351 slider.oninput@607 source@2209 startNumberDrag@5984
   startSelectionMove@4663 stopViewportJob@1458 storeBoardRaster@3649 strokeOutline@1151 subsequentErasures@1824
   suggestEquation@2735 suggestWithInk2Tex@2786 textBoxWidth@3059 textFormatOf@3045 textFormatReplacement@3165
   textLayoutChanged@3053 textLayoutPoints@3061 textRecognitionSources@2076 tickCanvasProperty@3367 toggleTextBold@3097
   traceSegments@740 trackRecognition@4235 transform@1871 transformPoint@1141 transformedHistory@1847 triangleFromShortSide@785
   trimMotion@1554 turnRuler@4092 undoCurrentBoard@1725 unit@2495 unpackLibrary@5143 update@600 updateHistoryButtons@1687
   updateImageWarp@3553 updateNumberDrag@5998 updatePageCounter@4999 updateSelectionTransform@1862 useBoardSuggestion@2789
   useSharedColorPicker@6578 usesGuide@4433 visibleInkPaths@2705 waitForCanvasMedia@3416 whenSaved@6657
   window.lectureUI.chooseColor@6594 wrapCanvasText@2955 xAtBar@2485
EV ResizeObserver[boardSizeObserver]@4925 ResizeObserver[imageFrameObserver]@3560 blur[colorHex]@6244 blur[input]@6145
   blur[window]@6260 cancel[pdfPicker]@6198 change[defaultTextUsePen]@6149 change[pdfPicker]@6192 change[penOnlyInput]@6250
   change[recognitionInput]@6255 change[slider]@608 change[textFont]@6142 change[toolProperties]@6110 click[button]@5659,6199
   click[colorDialog.querySelector('[data-action="cancel-color"]')]@5808 click[find('#lui-shape-system-settings')]@613
   click[input]@6579 click[linksButton]@6618 click[pageRows]@5434 click[root]@5809,6051 click[row.querySelector('button')]@609
   click[surface]@4685 click[useColor]@5807 close[colorDialog]@6223 close[deletePageDialog]@5486 close[equationDialog]@6124
   close[imageEditDialog]@6159 close[pdfDialog]@6207 close[renameDialog]@6222 compositionend[inlineTextInput]@6131
   contextmenu[pageRows]@5384 contextmenu[surface]@4814 error[image]@1115,3839,5207 error[ink2TexWorker]@2776
   error[script]@1076 input[colorHex]@6243 input[equationInput]@6114 input[holdTimeInput]@6256 input[inlineTextInput]@6130
   input[input]@6144,6238 input[pdfEndInput]@6200 input[pdfPageInput]@6201 input[renameInput]@6216 input[rotationInput]@6099
   input[scaleInput]@6098 input[slider]@607 input[toolProperties]@6101 keydown[colorHex]@6245 keydown[document]@6058
   keydown[equationInput]@6118 keydown[handle]@6183 keydown[inlineTextInput]@6137 keydown[pageRows]@5390
   keydown[pdfPageInput]@6202 keydown[renameInput]@6217 keydown[rulerElement]@4125 keydown[surface]@6152
   lecture-pen-device[document]@4691 lecture-scheme-change[window]@4935 load[image]@1123,3838,3842,5207,5209 load[script]@1081
   lostpointercapture[handle]@6182 lostpointercapture[pageRows]@5433 lostpointercapture[root]@6035
   lostpointercapture[rulerElement]@4123 message[ink2TexWorker]@2765 openai:set_globals[window]@6270 paste[document]@2182
   pointercancel[document]@4122,4813,4915 pointercancel[root]@6035 pointerdown[colorSpectrum]@6229 pointerdown[document]@6047
   pointerdown[handle]@6168 pointerdown[pageRows]@5402 pointerdown[root]@4690,6040 pointerdown[rulerElement]@4070
   pointerdown[selectionFrame]@4832 pointerdown[surface]@4681,4701 pointerenter[inkCanvas]@4918 pointerleave[inkCanvas]@4922
   pointermove[colorSpectrum]@6234 pointermove[document]@4113,4766,4894,6030 pointermove[handle]@6180
   pointermove[pageRows]@5410 pointermove[root]@4690 pointerover[root]@4690 pointerup[document]@4118,4791,4905,6031
   pointerup[handle]@6181 pointerup[pageRows]@5432 resize[window.visualViewport]@6150 scroll[window.visualViewport]@6151
   selectionchange[document]@6132 visibilitychange[document]@4695,6485
SEND dispatchEvent[input]@6007,6016,6023,6586,6587 postMessage[ink2TexWorker]@2782
   saved[window.lectureWorkspace.documents]@3885,5341,5504,5537,6476,6644,6674
LIFE Worker@2764 addEventListener@2182,4070,4113,4118,4122,4123,4125,4681,4685,4690,4691,4695,4701,4766,4791,4813,4814,4832,489
   4,4905,4915,4918,4922,4935,5207,5207,5384,5390,5402,5410,5432,5433,5434,5486,5807,5808,5809,6030,6031,6035,6040,6047,6051,60
   58,6098,6099,6101,6110,6114,6118,6124,6130,6131,6132,6137,6142,6144,6145,6149,6150,6151,6152,6159,6168,6180,6181,6182,6183,6
   192,6198,6199,6200,6201,6202,6207,6216,6217,6222,6223,6229,6234,6238,6243,6244,6245,6250,6255,6256,6260,6270,6485,6579
   close@1460,1506,2890,2915,3624,3645,3819,3879,5372,5533,5708,5808,5866,5885,5913,5947 dispatchEvent@6007,6016,6023,6586,6587
   observe@3561,3562,4933,4934 open@2151,2936,3269,3273,4426,5965,6519 postMessage@2782 register@6687 terminate@2752
TIME Worker@2764 cancelAnimationFrame@1975,3390,4169,4268,4272,4634
   clearTimeout@1077,1082,1976,2022,2756,2768,4144,4271,4716,4776,5513,6422,6427,6451 pause@4741
   requestAnimationFrame@1128,1508,1528,1936,3363,3372,4232,4258,4627,4647 resume@4299 schedule@6477
   setTimeout@1072,2780,4273,4660,5514,6345,6383,6423,6437 yield@6344,6382
LOOP? DoWhile@123 For@106,118,127,150,159,168,192,200,211,221,232,240,249,252,254,258,650,677,930,941,1264,1288,1830,2239,2505,
   2622,2625,2637,3002,3858,4474,4520,4523,5061,5139,5250,6379 ForOf@287,289,378,379,482,594,705,716,717,818,819,880,881,902,10
   39,1201,1214,1257,1354,1400,1460,1466,1506,1852,2047,2099,2251,2264,2331,2428,2430,2587,2639,2651,2683,2718,2755,2967,2977,3
   068,3071,3265,3328,3464,3537,3540,3555,3580,3733,3750,3853,3870,3876,4179,4334,4335,4408,4412,4419,4491,4571,4572,4587,4605,
   4618,4690,4773,4839,4962,4963,4965,4966,4969,4971,4972,4972,4974,5050,5103,5166,5167,5168,5195,5239,5255,5289,5494,5559,6034
   ,6143,6161,6164,6199,6237,6342,6358,6559,6560,6564,6565,6568,6568 While@683,775,976,1555,2234,2672,3137,3138
   all@3419,3722,6398,6414,6574,6626 every@758,761,840,847,850,857,858,990,1015,1474,2171,2519,2544,2545,2546,2547,2661,2889,29
   38,3167,3216,3787,3884,5059,5076,5099,5107,5121,5129,5236,5236 filter@691,716,717,744,750,762,878,886,1006,1252,1274,1277,15
   39,1715,1792,1836,2072,2077,2146,2147,2227,2473,2475,2489,2516,2562,2583,2638,2641,2654,2656,2657,2675,2732,2738,2929,3131,3
   213,3216,3238,3355,3356,3417,3421,3428,3462,3462,4282,4451,4561,4578,4616,5165,5234,6340,6340,6398,6414,6514,6548,6551,6625,
   6647 find@314,315,316,318,319,320,322,326,327,330,331,332,333,334,335,336,337,340,341,342,343,344,345,346,347,348,349,352,35
   3,354,355,356,357,360,360,360,362,363,365,385,386,387,388,389,390,391,392,393,394,395,396,397,398,400,402,406,407,408,409,41
   0,411,412,413,414,415,416,417,418,419,420,421,422,423,424,425,426,435,436,488,489,593,613,614,1932,1996,1999,2000,2010,2011,
   2082,2095,2096,2097,2098,2100,2119,2122,2123,2124,2125,2126,2127,2128,2129,2131,2132,2133,2134,2135,2136,2328,2517,2572,2574
   ,2581,2787,2828,2829,2830,2869,2870,2871,2876,3236,3250,3257,3486,3487,3488,3489,3490,3531,3533,3534,3658,3716,3717,3718,373
   4,3735,3736,3751,3752,3933,3950,3962,4341,4342,4344,4393,4394,4423,4424,4934,4948,5002,5261,5478,5479,5510,5645,5645,5677,56
   78,5876,5952,6090,6091,6257,6534,6632,6704 findIndex@806,1638,2471,5673,6536 findLast@4343 findLastIndex@1849,2258,2921
   flat@736,2407,2473,2552,4616,6625 flatMap@740,1384,1805,2178,2210,2232,2259,2411,2674,2738,2796,2896,2922,2934,2935,2964,321
   5,3430,3448,4458,4561,4562,4584,5087,5111,5165,5173,6467,6509,6511,6528,6528,6550,6558,6574,6649,6692
   forEach@556,1787,1973,2340,5100,5109,6638 from@481,487,680,870,949,1276,1664,1932,2303,3420,4382,5145,5164 includes@1664,166
   9,1813,1960,2147,2312,2675,2873,2889,2938,3035,3322,3506,4282,4722,5091,5127,5237,5392,5811,5926,5968,6306,6306,6307,6307,63
   16,6536,6634,6647 indexOf@780,1051,2302,5001,5362,5769,6602,6654,6670 map@374,466,468,477,515,665,671,731,742,759,760,776,82
   6,830,835,853,914,919,919,922,1006,1027,1051,1152,1158,1162,1205,1253,1274,1280,1341,1347,1353,1355,1378,1504,1539,1542,1566
   ,1768,1777,1793,1833,1835,1841,1882,1883,1887,1892,1899,1901,1918,1924,1927,2157,2159,2160,2167,2171,2210,2216,2219,2220,222
   0,2229,2232,2255,2267,2271,2271,2272,2301,2319,2320,2322,2329,2414,2418,2419,2419,2420,2495,2496,2554,2562,2629,2700,2706,27
   07,2708,2738,2929,2933,3036,3037,3131,3170,3178,3213,3294,3323,3417,3421,3604,3619,3877,4183,4199,4327,4354,4451,4501,4502,4
   503,4530,4565,4568,4579,5066,5073,5075,5077,5078,5153,5165,5182,5292,5610,5626,5648,5834,5928,6336,6398,6398,6414,6414,6510,
   6514,6516,6517,6529,6547,6548,6624,6625,6625,6626 rec?back@6681 rec?create@6697 rec?open@6519 rec?paintBackground@3913
   rec?queueCanvasSave@6442 rec?recognitionFrame@4232 rec?setPanel@4427 rec?simplifyPath@658,658
   reduce@786,900,926,970,977,994,1209,1388,2474,2477,2478,2644,2712,2797,3217,3451,4872 replaceAll@2967 some@691,839,844,890,9
   95,1283,1283,1285,1294,1317,1488,1637,1653,1664,1786,1826,1978,2128,2129,2440,2447,2515,2612,2613,2627,2719,2722,3035,3251,3
   277,3450,4510,4512,5072,5074,5237,6333,6333,6368,6634 sort@740,922,2562,2594,2680,4577
SYNC? append@365,611,1085,1363,1439,1586,1587,1604,1781,5305,5311,5328,5376,5658,6617 atob@5145 btoa@5140
   clearRect@629,3572,3575,4374,4471,6365 clientHeight@1420,1643,3925,3950,3970,4006,4954,5500,6462,6600,6664
   clientWidth@1420,1643,3924,3950,4006,4954,5500,6462,6600,6664 cloneNode@365,1116,1517,3229 createImageBitmap@3637
   decode@6412 draw@1486 drawImage@1179,1237,1623,3543,3644,6314,6364 encode@5186
   fillRect@1228,1240,3574,6291,6312,6322,6322,6323,6325 fillText@1185,1217,1222,1243 getBoundingClientRect@1325,1385,2016,2082
   ,2107,3018,3196,3197,3198,3203,3208,3213,3556,3656,3657,3658,4049,4074,4099,4156,4208,4393,4394,4396,4725,4771,4802,4819,484
   1,4853,5412,5697,6170,6653,6653,6708,6708 getComputedStyle@2335,4376 getImageData@1293,1294,4473 getItem@586
   innerHTML@466,598,2329,4356,5318 layout@2957,3950 measureText@1207,1220,1223,2959,2963
   offsetHeight@1393,2086,3933,3950,3962,4160 offsetWidth@2085,4159,4395 paint@1676 parse@586,5144,5147
   render@1136,1137,3499,3614,3766,3990,5010,5264,6710
   replaceChildren@1426,1539,2837,2845,2850,2856,2876,3712,3802,5292,5648,6213 setItem@605
   stringify@605,1107,3056,3056,5186,6517 stroke@1040,2343,4379 structuredClone@2167,5160,5354,5356,6627 textContent@602,1300,1
   313,1542,1985,1996,1999,2000,2010,2011,2121,2133,2798,2803,2807,2811,2816,2820,2835,2851,2857,2869,2870,2873,3026,3533,3534,
   3703,3704,3716,3719,3734,3751,3783,3793,3797,3805,3859,4002,4154,4154,4212,4215,4307,4334,4342,4346,4948,5002,5041,5310,5327
   ,5455,5478,5479,5511,5534,5677,6106,6257 toBlob@6369 toDataURL@3651,3832
LS localStorage@586,605
NUM -.008@2592 -1@125,256,290,651,657,658,677,678,681,770,773,773,920,925,983,989,995,1008,1729,1849,2235,2237,2242,2437,2499,2
   499,2499,2500,2503,2533,2534,2535,2537,2542,2612,2684,4108,4126,4126,4135,4642,4780,4804,5397,5706,5972,6184,6184,6536
   -1.5@2607 -2@4179 -4@4207 -90@4361,5565 .000001@4545 .00001@4578 .001@1978,1980 .005@2556 .008@2592 .01@6188 .011@2573
   .018@739,828 .02@2179,2179,2279,2280 .022@2557,2582 .027@711 .029@710 .035@2575 .036@757 .04@4082,6188 .042@709 .043@747
   .044@772 .052@828 .054@720 .055@1228,2567,2583 .058@988 .067@811 .068@2540 .072@926 .075@886 .08@1228,2480,2480,4083
   .085@983 .087@2631 .09@844,1015 .1@450,450,1980 .10@2689 .105@2488 .115@828 .12@791,991,2440,2523,2523,2536,2592,4384
   .13@701 .135@925,2573 .14@2573,2610,2652,4384 .15@2233,2456 .16@2285,2583 .17@890 .18@944,2298,2493 .19@2601
   .20@917,1018,2457 .21@712 .22@925,2288,2288,2288,2289,2305 .23@855,920,2297 .25@720,857,946,2296,2466,2546 .26@2298,2466
   .27@839 .28@789,2441 .29@917,936,2441,2601,2602,2603,4384 .30@2500 .31@2545 .32@2471,2548 .33@2484,2503 .35@721 .36@2641
   .37@978 .38@2529 .42@797,797,858 .43@2461 .44@789,810 .45@993 .46@711,2686 .47@518,887 .48@997 .5@375,518,572,1592,1593,1922
   ,2281,2281,2287,2287,2291,2291,2293,2294,2294,2294,2294,2305,2306,2306,2495,2495,3252,3253,3900,3952,4384,4477,4477,4565
   .51@2487 .55@710,997,2686 .56@2480 .58@4060 .6@2732,4384,4781 .60@936,2688 .61@2544,2689 .64@1182,2455,2897 .65@2604
   .67@2607 .68@747,749,2645 .69@887 .70@2548 .72@1015,2475 .73@2455 .74@2291,2298,2466,4009 .75@2296,2466 .76@4384
   .77@2297,2298 .78@2288,2289,2289,2289,2484,2547 .79@859 .8@1227,4439 .82@883,3818 .83@2687 .84@2285,2655 .85@861
   .86@2470,3059,3818 .88@3651 .9@925,2511,4008 .90@923,2489 .95@3832,4083,6371 .96@2211,2211,2277,2278,3062,4082 .98@2279,2280
   0@78,79,94,94,94,106,106,118,127,149,150,156,157,160,167,179,192,200,211,221,227,240,249,252,254,258,375,433,445,445,502,516
   ,516,518,523,534,550,629,629,642,642,648,649,651,657,658,658,662,662,676,697,697,716,717,747,747,747,770,773,786,796,796,813
   ,817,840,840,845,847,850,850,856,863,874,878,890,900,900,901,901,901,920,926,929,929,940,941,973,984,989,994,995,1000,1006,1
   007,1038,1038,1057,1058,1129,1155,1156,1209,1217,1220,1252,1264,1274,1288,1292,1292,1332,1333,1370,1371,1389,1515,1544,1554,
   1577,1598,1623,1623,1639,1689,1704,1705,1775,1796,1798,1798,1807,1809,1810,1810,1810,1830,1878,1887,1893,1931,1932,1957,1957
   ,1988,2024,2024,2025,2025,2038,2039,2040,2071,2073,2078,2111,2111,2130,2230,2239,2241,2249,2255,2279,2280,2285,2287,2291,229
   3,2293,2294,2294,2295,2295,2295,2295,2296,2296,2296,2297,2297,2297,2298,2298,2301,2339,2339,2427,2437,2446,2472,2474,2499,25
   00,2503,2504,2504,2517,2523,2533,2534,2537,2542,2553,2580,2583,2583,2612,2613,2620,2622,2637,2644,2667,2712,2712,2716,2732,2
   736,2736,2738,2748,2797,2863,2863,2902,2939,3002,3004,3019,3047,3088,3089,3105,3112,3119,3130,3134,3136,3170,3184,3184,3200,
   3205,3254,3254,3258,3260,3358,3399,3529,3529,3543,3543,3570,3570,3571,3571,3572,3572,3574,3574,3593,3596,3598,3644,3644,3666
   ,3666,3710,3834,3886,3895,3895,3900,3901,3901,3927,3927,3937,3952,4052,4052,4062,4063,4072,4126,4126,4126,4126,4223,4374,437
   4,4378,4384,4451,4453,4462,4464,4470,4470,4473,4473,4487,4488,4519,4549,4549,4570,4607,4712,4719,4720,4834,4858,4873,4875,48
   76,4880,4880,4955,4955,5049,5061,5061,5068,5073,5074,5075,5089,5089,5095,5104,5108,5112,5126,5128,5139,5145,5196,5236,5240,5
   241,5242,5250,5257,5363,5374,5397,5404,5613,5623,5669,5698,5699,5709,5932,5985,5992,6042,6169,6184,6184,6184,6184,6189,6194,
   6230,6291,6291,6306,6307,6308,6308,6312,6312,6322,6322,6322,6322,6325,6325,6364,6364,6365,6365,6379,6406,6431,6448,6510,6534
   ,6537,6557,6557,6630,6633,6634,6647 0.0@122,149,166,180,220,220,231 0.025@3595 0.5@101 1@135,140,147,152,153,156,159,160,160
   ,165,168,170,172,175,175,176,176,185,186,186,186,232,233,234,241,242,260,261,303,375,445,447,448,498,498,550,560,642,650,650
   ,658,662,662,677,677,679,681,682,684,685,685,692,697,697,742,761,773,777,777,780,788,807,813,831,836,847,856,881,890,922,925
   ,930,931,939,958,971,979,980,985,991,995,1005,1006,1039,1119,1120,1141,1155,1177,1177,1185,1189,1193,1211,1228,1228,1243,125
   1,1252,1264,1273,1286,1287,1293,1293,1294,1294,1331,1332,1333,1389,1659,1722,1797,1799,1799,1807,1810,1830,1878,1878,1887,18
   93,1893,1931,1978,1980,2049,2049,2053,2053,2056,2060,2060,2061,2061,2071,2111,2111,2130,2202,2211,2228,2231,2250,2285,2287,2
   293,2293,2293,2294,2294,2295,2295,2295,2295,2296,2296,2296,2297,2297,2297,2298,2298,2303,2313,2319,2408,2446,2505,2506,2523,
   2613,2619,2622,2630,2631,2632,2659,2660,2695,2696,2712,2713,2722,2727,2731,2732,2736,2863,2902,2942,2951,3002,3019,3042,3063
   ,3078,3088,3094,3105,3138,3138,3142,3254,3318,3455,3456,3457,3491,3529,3571,3597,3599,3603,3603,3640,3642,3643,3666,3666,368
   4,3686,3761,3764,3765,3772,3773,3782,3787,3793,3859,3859,3888,3894,3900,3901,3901,3934,4108,4126,4126,4135,4141,4148,4329,43
   34,4352,4352,4378,4389,4470,4470,4484,4512,4520,4521,4522,4523,4530,4541,4549,4549,4555,4557,4569,4570,4578,4579,4589,4856,4
   858,4868,4873,4873,4886,4886,4955,4955,5001,5061,5061,5104,5196,5196,5240,5241,5242,5276,5307,5366,5373,5373,5375,5397,5397,
   5478,5479,5554,5597,5610,5623,5623,5626,5634,5654,5677,5698,5699,5699,5769,5776,5782,5782,5782,5783,5932,5937,5972,5993,6161
   ,6184,6184,6189,6237,6283,6284,6301,6322,6322,6352,6505,6505,6514,6516,6518,6535,6602,6604,6630,6631,6631,6654,6665,6670,670
   4,6704 1.0@241,242 1.25@1193,1202,3064,3184 1.3@2319,2319 1.35@2529 1.4@2440 1.45@2312 1.5@1031 1.6@828,828,2608 1.65@2511
   1.8@739 1.9@4439 10@816,846,917,969,1182,2233,2302,2685,2899,4133,4133,4359,5564 100@447,449,450,452,453,590,592,592,693,762
   ,1410,1577,1798,1799,2008,2032,2032,2202,2737,2741,2902,2942,3318,3466,3582,3583,3686,3995,3996,4155,4229,4229,4359,4387,447
   5,4738,5075,5089,5104,5126,5564,5633,5634,5637,5638,6237,6237,6301,6301,6350,6363 1000@2899,3375,4141 1024@95,5186,6271
   11@709,1018,2686 110@2319,2319 1150@4273 12@2228,2529,4136,4161,4161,4163 120@4399 1200@1118,3455,3640 12000@1075
   13@720,1018,2087,2088,2610 1350@3756 14@917,1243,3063,3064,3184,3933 148@4007 15@2655
   16@448,745,1011,3936,4944,4944,5186,5610,5624 160@1005,2899 17@2897 18@450,2652,3934,4024,4161
   180@1156,1168,1251,1775,1868,2066,3895,3895,4013,4106,4488,6273 19@1243 2@295,303,445,449,453,727,729,730,771,771,787,800,85
   6,859,878,883,884,884,885,889,908,908,915,915,918,918,936,942,942,944,948,950,988,997,1148,1148,1179,1185,1189,1193,1237,123
   7,1333,1388,1570,1576,1576,1592,1593,1837,1913,1914,2279,2280,2304,2304,2305,2339,2339,2339,2341,2341,2409,2410,2413,2447,24
   51,2453,2456,2470,2476,2482,2488,2493,2520,2529,2540,2566,2584,2604,2653,2654,2654,2655,2656,2657,2696,2696,2709,2713,2713,3
   202,3215,3215,3452,3452,3453,3453,3491,3577,3592,3594,3663,3664,3901,3936,3937,3970,4020,4088,4378,4378,4378,4378,4384,4397,
   4504,4522,4600,4815,4843,4843,4876,4884,5061,5091,5129,5615,5624,6306,6307,6323,6323,6323,6323,6655,6655,6709,6709
   2.0@241,242 2.3@886 2.34@2511 2.5@710 2.6@2311 2.65@993 2.8@711,772,2337 2.98@839 20000@2780 2048@1066 21@2339 22@3434
   230@3407 24@447,451,452,3047,5413,5554,5597,6317 240@1028,1028,1273 2400@3756 255@5053,5061,5129,5610,5624 26@449,2233,2413
   260@5609 28@1182,2413,2897,2899,3064 29@701 290@3407 3@448,647,745,775,788,800,807,816,851,856,917,1185,1293,1294,1340,1388,
   2470,2515,2610,2670,2732,3529,3571,3593,4055,4060,4061,4439,4474,4476,5048,5059,5061,5129,5626,6272 3.3@757 3.6@747 30@738
   31@2334,2339 32@93,451,871 33@870 3500@4181 359@5636
   360@3059,4002,4093,4093,4093,4488,4489,4489,5100,5100,5100,5128,5617,5617 39@4383 4@445,451,668,709,787,788,788,800,800,805,
   807,807,828,840,852,1179,1253,1331,2642,2940,3592,4163,4239,4474,4476,4800,4884,5616,5623,5937,6002 4.4@712,739
   40@759,3224,3225,3226,4382 4096@5046 410@4009 42@2341 45@449,4001 4608@2797 48@451 480@3818
   5@720,852,969,976,988,1000,1015,1253,1332,2302,2541,2625,3451,4132,4164,4164,4165,4165,4719,4721,5145,5626,6004 5000@5509
   52@2334 525@3818 540@4488 56@450
   6@447,452,710,711,1185,1185,1388,2089,2089,2090,2090,2440,2553,2602,2603,2605,2605,4239,5622,5689,6004 60@5617,5622 600@2713
   62@2341 64@96,452,950,2302 65@590,949,1019 7@701,1188,1243,2087,2087,2088,2088,2608,3195,3208,3210,3225 72@2740,2740,3771
   78@448,451
   8@449,757,816,988,1177,1177,1179,1188,1287,1331,2583,2900,2900,3200,3201,3204,3204,3205,3207,4239,4396,4397,4397,4399
   80@5371,5584 8192@5139,5139 88@587 9@4104,4162 9.5@747 90@587,1593,4228,4361,5565 96@3771,5554,5597
TXT 0@500,1051,1051,1950,1951,2348,2348,2348,2348,2348,2349,2349,2349,2349,2349,2350,2350,2350,2350,2350,2351,2351,2352,2352,23
   52,2353,2353,2353,2354,2354,2354,2355,2355,2355,2355,2356,2356,2356,2357,2357,2357,2357,2357,2357,2358,2358,2358,2358,2359,2
   359,2359,2359,2360,2360,2360,2361,2361,2361,2362,2362,2363,2363,2363,2364,2364,2364,2364,2365,2366,2366,2366,2366,2367,2367,
   2367,2367,2367,2368,2368,2368,2369,2370,2370,2370,2371,2371,2371,2371,2372,2372,2372,2372,2372,2372,2372,2373,2373,2373,2373
   ,2373,2373,2374,2374,2374,2374,2375,2375,2375,2376,2377,2377,2378,2378,2379,2379,2379,2380,2381,2382,2383,2383,2383,2384,238
   4,2384,2384,2385,2387,2387,2388,2388,2389,2389,2389,2390,2390,2391,2391,2392,2392,2393,2393,2393,2394,2394,2394,2394,2395,23
   95,2395,2396,2396,2396,2396,2396,2396,2396,2396,2396,2397,2397,2397,2397,2397,2398,2398,2399,2399,2399,2399,2400,2400,2400,2
   401,2402,2402,2402,2402,2403,2403,2403,2563,2695,2695,5624 0123456789@1051 1@598,1049,1305,2348,2348,2349,2349,2350,2350,235
   1,2351,2351,2352,2352,2353,2354,2354,2355,2355,2356,2357,2358,2359,2361,2362,2362,2362,2369,2372,2373,2373,2375,2375,2376,23
   76,2376,2376,2377,2378,2381,2381,2381,2383,2383,2383,2383,2383,2384,2384,2385,2385,2385,2385,2385,2386,2386,2386,2386,2386,2
   387,2387,2387,2388,2388,2389,2391,2392,2394,2394,2395,2395,2397,2397,2402,2402,2402,3026,3730,3789,3789,6666,6671,6674 10@23
   48,2348,2348,2348,2350,2350,2350,2350,2352,2353,2353,2354,2354,2354,2355,2356,2357,2358,2358,2358,2359,2360,2361,2362,2362,2
   362,2363,2363,2363,2364,2364,2365,2367,2367,2367,2372,2372,2372,2372,2372,2372,2373,2374,2374,2375,2375,2375,2376,2377,2377,
   2377,2378,2379,2381,2381,2382,2383,2384,2384,2385,2385,2387,2387,2388,2388,2389,2389,2389,2390,2390,2390,2390,2391,2392,2392
   ,2393,2394,2394,2395,2395,2396,2397,2398,2399,2399,2399,2401,2401,2402,2402,2402,2402 100@598,1997,1999,5632 11@2353,2354,23
   54,2356,2357,2361,2361,2368,2368,2369,2371,2371,2373,2374,2374,2377,2378,2381,2383,2383,2383,2384,2384,2386,2387,2387,2388,2
   389,2391,2391,2392,2392,2393,2393,2394,2394,2394,2395,2395,2395,2396,2397,2397,2397,2400,2400,2401,2401 12@1242,2353,2353,23
   54,2354,2354,2359,2362,2364,2364,2367,2367,2368,2368,2369,2370,2370,2370,2378,2388,2392,2393,2395,2399,2399,2399,2403
   13@2348,2348,2349,2349,2350,2350,2353,2355,2356,2358,2358,2359,2376,2383,2388,2390,2394,2395,2398 14@2348,2350,2350,2351,235
   1,2352,2352,2355,2355,2355,2356,2357,2357,2358,2359,2360,2361,2361,2362,2365,2366,2366,2371,2371,2380,2382,2389,2389,2396,23
   97,2401,2402,2402 15@2353,2356,2365,2373,2376,2376,2376,2378,2378,2378,2381,2381,2382,2383,2383,2389,2393,2398,2402,2403
   16@2373,2373,2379,2385,2388,2389,2389,2390,2390,2392,2394,2395,2396,2396,2396,2397,2403
   17@2349,2388,2389,2391,2393,2393,2397,2397 18@40,2349,2388,2392,2394,2395 19@2353,2388,2389,2391,2394,2394 2@321,399,401,403
   ,405,1049,1276,1437,1620,2333,2348,2348,2349,2350,2350,2352,2352,2353,2353,2353,2354,2354,2355,2355,2359,2359,2359,2361,2361
   ,2361,2362,2365,2365,2371,2373,2377,2377,2377,2378,2379,2382,2386,2387,2388,2388,2391,2392,2394,2395,2395,2395,2395,2395,239
   6,2401,2401,2401,2401,2402,2402,3458,3474,3543,3568,3644,3766,4360,4360,4372,6285,6320,6329 20@2349,2353,2389,2395 2018@40
   21@2353,2353,2389,2389,2395 22@2395 250@4357 3@40,2349,2352,2354,2355,2356,2356,2356,2359,2361,2361,2361,2364,2364,2364,2365
   ,2365,2370,2371,2371,2371,2371,2371,2371,2373,2375,2375,2379,2379,2380,2380,2380,2382,2382,2383,2384,2384,2385,2387,2387,238
   8,2388,2390,2390,2392,2393,2394,2394,2399,2403,2403 4@2348,2348,2349,2349,2349,2350,2350,2351,2352,2353,2353,2354,2354,2355,
   2356,2357,2357,2360,2362,2362,2362,2362,2364,2368,2368,2370,2370,2371,2372,2372,2373,2373,2375,2376,2378,2379,2383,2383,2386
   ,2387,2388,2389,2389,2395,2396,2397,2397,2398,2398,2401,2401,2403,2403 42@2330 5@2348,2348,2348,2350,2350,2350,2350,2351,235
   1,2351,2351,2352,2353,2355,2355,2356,2358,2358,2358,2359,2359,2361,2361,2361,2361,2361,2362,2363,2363,2363,2363,2363,2363,23
   66,2372,2372,2377,2380,2381,2385,2385,2385,2387,2388,2388,2389,2389,2391,2393,2394,2394,2396,2398,2400,2402,2402,2402,2402,2
   402,2403 50@5632 6@40,2349,2352,2353,2353,2354,2354,2355,2356,2358,2358,2359,2359,2362,2365,2367,2367,2368,2368,2369,2369,23
   69,2369,2371,2371,2373,2373,2373,2373,2373,2376,2376,2376,2377,2377,2378,2378,2378,2379,2382,2383,2383,2385,2386,2387,2387,2
   389,2393,2394,2395,2395,2395,2396,2396,2398,2398,2399,2403 62@2330 64@4357 65@598 7@2349,2349,2349,2353,2353,2356,2357,2357,
   2357,2358,2359,2359,2359,2360,2361,2361,2361,2361,2362,2364,2364,2364,2371,2371,2373,2373,2375,2379,2379,2379,2383,2383,2383
   ,2383,2384,2384,2388,2389,2390,2390,2390,2391,2391,2391,2393,2393,2393,2394,2395,2395,2396,2396,2397,2397,2397,2398,2398,239
   9,2402,2402,2403 700@2953 8@1134,2348,2348,2349,2349,2350,2350,2352,2352,2354,2355,2355,2356,2356,2356,2356,2357,2357,2358,2
   358,2359,2359,2361,2361,2361,2361,2362,2362,2362,2362,2364,2365,2366,2368,2370,2370,2373,2373,2375,2375,2375,2375,2375,2376,
   2378,2379,2385,2385,2386,2387,2387,2387,2388,2388,2391,2392,2392,2392,2392,2394,2394,2395,2395,2396,2396,2396,2396,2397,2397
   ,2397,2399,2402,2402 9@1051,1051,2352,2355,2356,2357,2357,2357,2357,2359,2359,2359,2361,2361,2361,2362,2362,2362,2365,2365,2
   370,2372,2372,2373,2373,2375,2376,2376,2376,2377,2378,2378,2378,2385,2385,2387,2388,2394,2394,2394,2395,2395,2395,2395,2396,
   2396,2397,2402,2403,2695,2695
```

</details>

<details><summary>web/catalog.css · L1–251</summary>

```text
NUM -.025em@110 -.04em@5 -.05em@84 -.12em@87 -1@87,194 -12px@79 -1px@223 -3px@51,101 -4px@55 -5%@228 -50%@213,213 -5deg@228
   -5px@101,212 .045em@84 .05em@84 .06em@84 .08em@87 .10em@87 .11em@91 .12em@83 .18@224 .1em@91 .26@226 .5@151 .5rem@248,249
   .65@41 .72em@82 .78rem@70,163 .7px@136,136 .84rem@44 .8rem@111 .94rem@217 .96rem@162 .975@232 0@1,1,19,23,26,26,28,33,34,38,
   45,45,51,54,54,54,57,58,64,74,79,79,84,84,87,88,88,88,88,91,91,92,96,104,104,105,117,118,122,128,140,148,150,151,151,153,155
   ,159,161,171,174,174,178,185,194,208,208,212,212,217,220,221,225,231,231,231,232,232,232,234,234,234 0%@231
   1@28,80,104,128,137,234,237,237,243,250,250 1.012@233 1.06@228 1.07rem@43 1.08rem@5 1.15@15 1.15rem@110 1.1vw@154 1.35@110
   1.4@162 1.6@154 1.6em@155,155,155 1.6rem@80 1.6vw@113 1.7px@45,45 1.8px@52,99
   100%@15,26,36,36,57,57,60,74,88,88,88,95,113,122,127,150,150,170,234,241 10px@5,54,73,79,79,113,143,171,179,189 11%@154
   110px@245 11px@6,60,70,161,199 12@64 120ms@221 12px@9,9,58,60,95,107,109,115,154,175,184,209,210,242,245 13%@154 1330px@26
   13px@38,48,96,136,136,161,161 14@52 140ms@227 145deg@158 146px@210 14px@3,33,37,74,169,212 150deg@83 155deg@51,92
   15px@36,99,99,117 16px@96,154,169,210 172px@113 17px@52,52,115 180px@18,64 18px@26,37,183 19px@51 19vw@18 1em@82
   1fr@1,19,33,36,113,122,171,174,174,188 1px@3,37,58,69,78,92,95,115,117,128,138,148,148,155,155,175,200,211,242 1rem@104
   2@33,171 200%@151,151 20px@113 21%@88,88 210px@57 225deg@46 22px@65,108,180,180,212 23px@83 24@55 24%@51
   24px@33,37,51,54,58,62,62,241 25@208 252px@18 25px@3,216 26px@14,14,26 27px@215,215 28px@7,147,147 290px@210
   2px@38,70,98,98,101,104,118,195,201,212,223,225,231 2vw@37 30px@176,176 330px@57 34px@108 35px@189,189 38%@88 38px@138,138
   3px@42,51,51,51,51,54,101,148,242 400@80 40px@199,199 420ms@229 42px@243 430px@241 44px@48,48,60 45%@232 45deg@45 45px@9,181
   46px@164 47deg@102 480px@63,187 48px@104 49%@88 49px@210 4px@7,52,52,54,54,70,161,198,232,246 4vw@26,26,108 5@57
   50%@52,99,137,232 500@154 52px@26 54px@159 550@10 55dvh@248 55px@26 560px@29,168 5px@38,58,68,118,159,159,179,212
   600@70,217,243 60dvh@63 60px@142 62vw@210 64px@188 660@110,162 68%@194 680@13,43 6px@9,51,57,60,104,138,138,143,200,200,234
   6vw@159 700@52 70px@18 72vw@210 740px@173 741px@16 750@55 75px@184 76%@147,233 7px@60,101,147,147,179,201 82px@159 84%@137
   84px@37 88vw@57 8px@5,22,45,45,58,77,143,147,175,175,176,184,195 8rem@250 90dvh@142 90vw@64,142 92%@14 920px@142 95%@62
   98%@88 9px@10,54,78,183,210,210,212,218,243
TXT .025@110 .04@5 .045@84 .05@84,84 .06@84 .08@87 .1@91 .10@87 .11@91 .12@83,87 .18@224 .26@226 .5@151,248,249 .65@41
   .7@136,136 .72@82 .78@70,163 .8@111 .84@44 .94@217 .96@162 .975@232 0@1,1,19,23,26,26,28,33,34,38,45,45,51,54,54,54,57,58,64
   ,74,79,79,84,84,87,88,88,88,88,91,91,92,96,104,104,105,117,118,122,128,140,148,150,151,151,153,155,159,161,171,174,174,178,1
   85,194,208,208,212,212,217,220,221,225,231,231,231,231,232,232,232,234,234,234 1@1,3,19,28,33,36,37,52,55,58,69,78,80,82,87,
   92,95,104,104,113,115,117,122,128,128,137,138,148,148,155,155,171,174,174,175,188,194,200,211,223,234,237,237,242,243,250,25
   0 1.012@233 1.06@228 1.07@43 1.08@5 1.1@154 1.15@15,110 1.35@110 1.4@162 1.6@80,113,154,155,155,155 1.7@45,45 1.8@52,99
   10@5,54,73,79,79,113,143,171,179,189 100@15,26,36,36,57,57,60,74,88,88,88,95,113,122,127,150,150,170,234,241
   11@6,60,70,154,161,199 110@245 12@9,9,58,60,64,79,95,107,109,115,154,175,184,209,210,242,245 120@221
   13@38,48,96,136,136,154,161,161 1330@26 14@3,33,37,52,74,169,212 140@227 145@158 146@210 15@36,99,99,117 150@83 155@51,92
   16@96,154,169,210 17@52,52,115 172@113 18@26,37,183 180@18,64 19@18,51
   2@33,37,38,70,98,98,101,104,118,171,195,201,212,223,225,231 20@113 200@151,151 21@88,88 210@57 22@65,108,180,180,212 225@46
   23@83 24@33,37,51,51,54,55,58,62,62,241 25@3,208,216 252@18 26@14,14,26 27@215,215 28@7,147,147 290@210
   3@42,51,51,51,51,51,54,101,101,148,242 30@176,176 330@57 34@108 35@189,189 38@88,138,138
   4@7,26,26,52,52,54,54,55,70,108,161,198,232,246 40@199,199 400@80 42@243 420@229 430@241 44@48,48,60 45@9,45,181,232 46@164
   47@102 48@104 480@63,187 49@88,210 5@38,57,58,68,101,118,159,159,179,212,212,228,228 50@52,99,137,213,213,232 500@154 52@26
   54@159 55@26,248 550@10 560@29,168 6@9,51,57,60,104,138,138,143,159,200,200,234 60@63,142 600@70,217,243 62@210 64@188
   660@110,162 68@194 680@13,43 7@60,101,147,147,179,201 70@18 700@52 72@210 740@173 741@16 75@184 750@55 76@147,233
   8@5,22,45,45,58,77,143,147,175,175,176,184,195,250 82@159 84@37,137 88@57 9@10,54,78,183,210,210,212,218,243 90@64,142,142
   92@14 920@142 95@62 98@88
LOOP? filter@159 map@135,136 reduce@236 repeat@33,113,171,245
```

</details>

<details><summary>web/catalog.js · L1–657</summary>

```text
FN activeFolder@46 appearance@544 back@373 button@38 byName@45 byTitle@80 caption@158 close@570 closeTool@409 dismiss@576
   displayPreview@207 documentCard@227 draw@282 element@32 enter@98 fileItem@550 fillPreview@212 find@4 finishDeletions@554
   folderButton@480 folderId@656 groupCard@260 header@106 inOrigin@519 index@63 launch@391 leave@649 matches@288 moveItem@503
   normalize@44 open@362 option@432 releaseImages@59 released@582 render@305 resetPreviewQueue@199 resume@311
   schedulePreview@177 scope@656 searchBranch@292 section@141 showActions@560 showFolderDialog@490 suggestedFolderName@483
   surface@50 terms@279 updateActions@387 visit@82
EV IntersectionObserver[previewObserver]@192 Previews.preview[window.lecturePreviews]@219 click[b]@41 click[createButton]@407
   click[form.querySelector('[type="button"]')]@508 click[groupButton]@507
   click[itemMenu.querySelector('[data-delete-item]')]@592 click[renameButton]@385 click[settingsButton]@386 click[trigger]@421
   close[deleteDialog]@627 close[dialog]@251 input[input]@384 input[nameInput]@509 keydown[document]@634 keydown[toolbar]@464
   submit[deleteDialog.querySelector('form')]@608 submit[form]@513
LIFE addEventListener@41,251,384,385,386,407,421,464,507,508,509,513,592,608,627,634 close@245,508,524,577,616 disconnect@200
   observe@236 open@231,380,429,585,589 revokeObjectURL@60 unobserve@186
TIME cancelAnimationFrame@202 requestAnimationFrame@181
LOOP? For@487 ForOf@60,68,73,74,87,95,118,125,193,208,221,296,389,420,448,453,460,555 every@264,288 filter@77,280,290,330
   find@5,6,7,8,9,10,12,13,14,15,28,104,110,117,134,135,365,442,461,463 includes@93,264,288,328,469 indexOf@475
   map@65,84,151,280,485 rec?appearance@545 rec?normalize@44 rec?render@339 rec?schedulePreview@189 rec?searchBranch@294
   rec?visit@88 some@92,293,294 sort@65,81,85
SYNC? append@130,147,148,151,152,153,168,234,237,246,248,249,250,256,269,270,275,353,436,439,452,456,458,461,463
   draw@102,347,384,530 getBoundingClientRect@563 offsetHeight@569,569 offsetWidth@568 render@339,526,547,551,618
   replaceChildren@114,123,300,323,335,653
   textContent@35,113,115,127,135,321,324,346,350,352,397,401,493,494,496,511,537,552,564,597,598,602,622,643
NUM -1@125 0@26,92,103,104,125,364,365,476,639,639 1@476,476,476 2@487,565,565 8@567
TXT 120@198
```

</details>

<details><summary>web/colors.js · L1–45</summary>

```text
FN accentPalette@24 hexFromRgb@11 isDarkColor@43 luminance@14 mix@21 rgb@8 validHexColor@5
LOOP? For@33 map@9,12,15,22
NUM .04045@17 .05@35,35,35,35 .055@17 .0722@19 .12@27 .179@43 .2126@19 .22@28 .7152@19 0@3,3,3 1@9,33 1.055@17 12.92@17 16@9,12
   2@12 2.4@17 255@3,3,3,16 32@33,37 38@4 39@4 4.5@36 50@4
TXT 0@12 6@6
```

</details>

<details><summary>web/core-ui.js · L1–207</summary>

```text
FN art@7 bind@193 canRedo@61 canUndo@60 closeMenu@149 configuration.onclose@180 done.onclick@178 editHistory@44 editorBar@105
   end@59 fit.onclick@98 iconButton@14 less.onclick@95 menuAction@160 more.onclick@96 page.onfocusout@195 page.onkeydown@196
   palette@24 record@48 refresh@137 reset.onclick@100 set@86 step@62,94,123 updateZoom@73 zoomControls@81
EV click[b]@37 click[button]@21 click[done]@178 click[fit]@98 click[item]@165 click[less]@95 click[more]@96 click[reset]@100
   click[trigger]@154 close[configuration]@180 focusout[page]@195 input[name]@114 keydown[name]@115 keydown[page]@196
LIFE addEventListener@21,37,114,115,154,165 close@178 open@158
LOOP? ForOf@27,93 rec?step@124
SYNC? append@20,38,118,139,146,164,179,181,183,184,187,188,189,190,191,192 cloneNode@83 innerHTML@36 replaceChildren@25
   structuredClone@68 textContent@77,172,174,177
NUM -1@95,194 0@46,57,60,61 1@96 160@112 25@77 3@77 60@42 900@43
```

</details>

<details><summary>web/device-settings.js · L1–163</summary>

```text
FN addFont@161 change.onclick@106 choice@78 field@72 habit@152 input.onchange@130 number@44 paint@56 paper@153 read@40
   reset.onclick@112,141 save@49 select.onchange@83
EV change[input]@130 change[select]@83 click[change]@106 click[reset]@112,141 storage[window]@149
LIFE addEventListener@149
LOOP? ForOf@57,60,66,80,98,121,126,142 some@58,81
SYNC? append@75,76,91,113,116,117,120,125,145,146 getItem@41 paint@53,148,149 parse@41 setItem@52 stringify@52
   textContent@62,90,110,124,140
LS localStorage@41,52
NUM .001@11,11 .008@11 .025@11 .5@30,31,32,32 0@34,159,161,161 1@8,9,10,12,12,12,14,14,20,20,24,27,30,31,32,34,36,159 1.5@30
   10@6,7,10,21,22,26 100@22 1000@21 12@27 1400@16 1500@6,7,22,23 16@24 1600@13 18@35 180@6,7,21 192@25 2@8,9,24,27,31,33,35
   20@34,36 220@22 24@8,9 2400@13 25@12,14 250@15,16,19,23 2500@15 3@10,20,32,36 30@10,26 3000@16,19 32@25,33 36@35 4@9,30,31
   400@13 4000@23 44@33 450@6 5@14,26,68,68 50@13,15,16,19,21,23 500@7 6@27,34 60@26 64@33 7@8,36 750@15 8@20,24,25,35 900@19
   96@25
```

</details>

<details><summary>web/document-output.js · L1–267</summary>

```text
FN asDataURL@15 b.onclick@252 browserPrint@118 buttons@245 cancel@95 dialog.onclose@222
   dialog.querySelector('[data-output-cancel]').onclick@221 documentHTML@32 download@107 escape@27 fileName@23
   form.onsubmit@223 loadPdfWriter@52 open@199 options@191 output@142 paperPoints@42 port.onmessage@69 rasterScale@39
   reader.onerror@19 reader.onload@18 saveFile@187 script.onerror@57 script.onload@56 sendNative@91 settle@102 staticHTML@46
EV abort[signal]@101,127 afterprint[frame.contentWindow]@139 change[form]@219 click[b]@252
   click[dialog.querySelector('[data-output-cancel]')]@221 close[dialog]@222 error[reader]@19 error[script]@57 input[first]@220
   keydown[window]@256 load[frame]@126 load[reader]@18 load[script]@56 message[port]@69 message[window]@63 submit[form]@223
SEND postMessage[port]@80,87,98,104
LIFE abort@222 addEventListener@63,101,127,139,256 close@67,221,237,252 open@252 postMessage@80,87,98,104
   removeEventListener@102 revokeObjectURL@116
TIME setTimeout@116
LOOP? ForOf@153,160 all@137 forEach@48 from@137,232 includes@43 indexOf@80 map@153,210,246
SYNC? append@58,113,133,251 decode@137 drawImage@171 innerHTML@30 outerHTML@50 parse@73 replaceChildren@210
   stringify@80,87,98,104 textContent@29,162,204,206,207,208,213,234,239
NUM 0@24,68,103,171,171,184 1@39,64,80,153,184,192,197,197,213,214,215,227,228,229,232 1024@6,38,38 12@38 140@24 300@43 4096@38
   60000@116 72@44,44 96@6,43
TXT 0@167,176 1@55 1.17@55 100@176,176 8@33
```

</details>

<details><summary>web/document-tools.css · L1–35</summary>

```text
NUM -100%@27,28,28,29 .25rem@9,11 .55rem@8 .5rem@1,5 .6rem@7,7 .75rem@4,8,32 .8rem@32 0@2,16,18,22,23,23,23,24,24,30,32,32
   0px@19 1@2,2,6,23 100%@19,30,30,35,35 12@19 14rem@2 180deg@28 1fr@16,32 1lh@19 1px@7,19,19 2@18 270deg@29 2rem@32 3@21
   34rem@3 35px@14 3vw@32 4@32 40%@26 4px@13,19,19 5em@17 5px@14,15,19 650@19 6px@13 84dvh@3 90deg@27 94vw@3 9px@14
TXT .25@9,11 .5@1,5 .55@8 .6@7,7 .75@4,8,32 .8@32 0@2,16,18,19,22,23,23,23,24,24,30,32,32 1@2,2,6,7,16,19,19,19,23,32 1.4@19
   100@19,27,28,28,29,30,30,35,35 12@19 14@2 180@28,28 2@18,32 270@29,29 3@21,32 34@3 35@14 4@13,19,19,32 40@26 5@14,15,17,19
   6@13 650@19 84@3 9@14 90@27,27 94@3
```

</details>

<details><summary>web/document-tools.js · L1–259</summary>

```text
FN action@7 alive@226 b.onclick@10 back@42 box.onclose@245 cacheGet@137 cacheSet@144 clear@257 db@129 el@6 find@28 finish@155
   go@34 input.oninput@244 insert@60 key@27 label@59 links@47 locationHere@23 modal@16 pages@162 panel@74 recognize@151
   renderNote@54 req.onerror@133,141 req.onsuccess@133,141 req.onupgradeneeded@132 run@224 search@217 sourceLinks@66
   tagLocation@248 tx.onabort@148 withOcr@181 worker.onerror@158 worker.onmessage@157
EV Registry.change[documents]@206 abort[tx]@148 click[b]@10 click[document.getElementById('atlas-search')]@258 close[box]@245
   close[d]@20 complete[tx]@148 error[req]@133,141 error[worker]@158 input[input]@244 message[worker]@157 success[req]@133,141
   upgradeneeded[req]@132
SEND dispatchEvent[area]@64 postMessage[worker]@159
LIFE Worker@154 addEventListener@20 close@18,81,84,84,124,238 createObjectStore@132 dispatchEvent@64 open@39,131
   postMessage@159 put@147 terminate@155 transaction@140,147
TIME Worker@154 clearTimeout@155,244,245 schedule@208 setTimeout@156,244
LOOP? For@195 ForOf@49,84,89,121,124,165,191,230,234 filter@123 find@30,35,81,91,112 includes@36,123,207 indexOf@109,113,236
   map@57,70,71,123,184,199 matchAll@49 rec?find@30
SYNC? append@12,18,19,19,45,78,81,82,84,90,118,119,124,126,222,238,253 createImageBitmap@101 getItem@80 parse@50,80 render@100
   replaceChildren@57,227 setItem@78 stringify@27,62,78,208 textContent@78,96,105,110,115,227,229,242
LS localStorage@78,80
NUM -1@43 0@120,171,190,223,228,228,236,237,238,250,257 1@50,93,97,131,175,191,191,195 120@250 16@62 1800@98 2@50 220@244
   35@238 500@205 65@238 90000@156
TXT 2@100
```

</details>

<details><summary>web/folder-ui.js · L1–286</summary>

```text
FN appearance@217 cancelled@181 cardFrom@9 clear@10 current@235 drag@3 endPulse@48 find@232 find('.lf-cancel').onclick@273
   find('.lf-upload').onclick@258 find('form').onsubmit@274 finish@33 highlight@20 lift@84 more.onclick@257 paint@238
   picker.onchange@259 positionGhost@65 release@137 reset@28 resizedImage@202 start@112 track@68 travel@120
EV blur[window]@198 change[picker]@259 click[find('.lf-cancel')]@273 click[find('.lf-tabs')]@254 click[find('.lf-upload')]@258
   click[more]@257 click[page]@192 close[dialog]@281 contextmenu[page]@184 keydown[document]@195 lostpointercapture[page]@183
   pointercancel[page]@182 pointerdown[page]@169 pointermove[page]@175 pointerover[page]@168 pointerup[page]@178
   submit[find('form')]@274 touchcancel[page]@167 touchend[page]@163 touchmove[page]@159 touchstart[page]@154
LIFE addEventListener@154,159,163,167,168,169,175,178,182,183,184,192,195,198,254,281 close@11,125,273,278
   revokeObjectURL@214,239,281
TIME cancelAnimationFrame@13 clearTimeout@12 requestAnimationFrame@81,135 setTimeout@118
LOOP? ForOf@245,250 find@47,160,164,236,236,237,237,246,254,258,273,274 rec?paint@248
SYNC? append@97,98,102,103,231 decode@207 drawImage@212 getBoundingClientRect@52,76 getComputedStyle@75 innerHTML@221
   paint@248,255,257,266,271,277,279,282 textContent@101,101,244,265,270,279 toBlob@213
NUM .88@213 0@18,57,69,77,80,156,171,212,212,233,260 1@56,155,208,210,211 1600@208 2@53,54 220@5 360@4 4@80 52@4 9@4
TXT .20@57 .45@58 .7@58 0@58,66 1@58 2@212
```

</details>

<details><summary>web/group-store.js · L1–346</summary>

```text
FN addGroup@79 assign@148 changes.onmessage@10 create@100 database@20 db.onversionchange@37 ensureCanvasGroups@278
   finishTrash@233 folderName@71 hiddenDocuments@185 importFolder@312 markDeleted@161 moveToTrash@195 purge@345 read@83
   request.onerror@34,52 request.onsuccess@35,51 request.onupgradeneeded@23 restore@345 resultOf@49 reviveDocument@330
   siblingKey@75 transact@56 trashEntries@263 tx.onabort@63 tx.oncomplete@62 unassign@269 update@118 visibility@11
EV abort[tx]@63 complete[tx]@62 error[request]@34,52 message[changes]@10 success[request]@35,51 upgradeneeded[request]@23
   versionchange[db]@37
SEND postMessage[changes]@14 visibilityChanged[window.lectureWorkspace.documents]@13
LIFE BroadcastChannel@9 abort@66 close@38 createObjectStore@26,28,29,32 getAll@87,89,167,176,177,206,218,265,335 open@22
   postMessage@14 put@144,157,164,179,227,251,256,304,327,338,340 transaction@59
LOOP? For@321 ForOf@140,167,172,172,179,180,181,206,211,214,227,240,250,254,280,299,309,314,335 While@108,126,244
   all@86,175,188,218,294,306 filter@95,336 flatMap@94 forEach@219 from@294 includes@153,224 map@92,188,217,229,259,265,306
   rec?read@84 sort@265
NUM 1@25,107,243,320 2@22
```

</details>

<details><summary>web/handwriting-text.js · L1–81</summary>

```text
FN current.onerror@43 current.onmessage@37 dialog.querySelector('[data-ocr-cancel]').onclick@59 finish@27 open@70
   readSelection@21 stop@11 updateButton@17
EV change[language]@53 click[dialog.querySelector('[data-ocr-cancel]')]@59 close[dialog]@66 error[current]@43 input[result]@58
   message[current]@37 submit[dialog]@60
SEND postMessage[current]@47
LIFE Worker@35 addEventListener@53,58,60,66 close@59,64 postMessage@47 terminate@13
TIME Worker@35 clearTimeout@12 setTimeout@46
LOOP? some@76
SYNC? getItem@75 setItem@55 textContent@25,31
LS localStorage@55,75
NUM 0@73 90000@8
```

</details>

<details><summary>web/html-engine.js · L1–72</summary>

```text
FN captureListener@8 editorSource@37 htmlFrame@56 port1.onmessage@48 previewSource@3 printCopy@40
EV message[port1]@48 message[window]@9
SEND postMessage[frame.contentWindow]@49 postMessage[reply]@33
LIFE MessageChannel@43 addEventListener@9 close@34,52 postMessage@33,49
TIME clearTimeout@48 setTimeout@47
LOOP? ForOf@27 forEach@16,19 from@19 includes@21
SYNC? cloneNode@13 outerHTML@33 textContent@18 toDataURL@28
NUM -1@64 0@10,11 1500@44
```

</details>

<details><summary>web/image-adjustment.js · L1–164</summary>

```text
FN crop@113 cssWarp@152 draft@38 identity@12 inverse@68 length@116 pixels@109 raster@51 rectangle@10 render@141 rotateQuad@31
   sample@77 size@9 source@129 squareToQuad@59 unit@8 valid@23 validQuad@14
LOOP? For@46,83,85,99 every@12,16,16,17 map@32,115
SYNC? drawImage@120,123,137 getImageData@110 putImageData@106 structuredClone@39,43,45
NUM 0@8,8,8,8,10,10,14,24,26,27,40,46,83,83,85,89,89,90,91,93,94,99,106,106,110,110,120,120,123,123,155,156,157,157,157,158
   0.0003@19 0.25@7 0.5@84,86,90,91 1@8,8,8,8,10,10,16,18,26,34,53,54,65,89,89,90,91,93,94,95,95,95,96,118,157,158 1200@5
   2@10,10,18,27,117,117,133,135,135,136,137,137 3@10,10,24,33,95,95,96,96,99,103 4@15,18,18,33,85,93,93,94 430@6
TXT 2@78,110,120,123,134
```

</details>

<details><summary>web/image-input.js · L1–127</summary>

```text
FN ImageInput@5 ImageInput.browse@62 ImageInput.capture@100 ImageInput.constructor@6 ImageInput.open@54
   ImageInput.refreshCamera@42 ImageInput.reset@120 ImageInput.stopCamera@111 ImageInput.takePhoto@69
EV cancel[this.picker]@26 change[this.picker]@20 click[this.cameraOption]@14
   click[this.dialog.querySelector('[data-action="cancel-image-source"]']@30
   click[this.dialog.querySelector('[data-action="image-device"]')]@15 click[this.shutter]@31 close[this.dialog]@27
   devicechange[navigator.mediaDevices]@35 ended[track]@82 loadeddata[this.video]@32 pagehide[window]@36
   visibilitychange[document]@37
LIFE addEventListener@14,15,20,26,27,30,31,32,35,36,37,82 close@30,67,122
LOOP? ForOf@78,82,112 some@48
SYNC? drawImage@107 textContent@74,85,96
NUM 0@16,23,107,107 1@104,105,106 1200@3
TXT 2@107
```

</details>

<details><summary>web/index.html · L1–644</summary>

```text
TXT 0@192,226,334,335,410,572,575,576 0.5@225,225 0.8@545
   1@5,203,226,287,287,331,335,355,355,355,357,357,411,497,497,498,498,556,556,572,575,576,598,598 10@526
   100@142,226,281,330,331,526,526,545,575,576 16@490 180@335,335 2@412,444 20@331 200@526 24@203 2500@545 3@413,444 300@545
   359@572 38@23,23 4@433 400@331 5@526 512@444 8@4 80@465,485 800@545 9@490 90@391 96@203,225,556
NATIVE close@73,78,94
LOOP? all@597 for@141,330,330,334,334,340,354,356,358,428,432,443,464,484,487,493,497,498,502,524,526,526,545,545,555,556,557,5
   72,575,576,579 map@162,162
```

</details>

<details><summary>web/ink-painter.js · L1–275</summary>

```text
FN brushTaper@141 composite@247 createInkPainter@2 distance@3 draw@175 drawProjectedSegment@117 extendDistances@135 hull@67
   liveBrush@169 paintBroadNib@53 paintBrushSegment@88 paintPencilSegment@31 paintSegments@218 pencilTexture@9 pointBounds@263
   pressureCurve@6 projectInkPoint@114 radius@90 rasterBounds@233 setInkStyle@108 taperAt@147 taperLength@134
LOOP? For@16,17,41,136,151,179,223 ForOf@69,83,153,265 While@70,200 flatMap@56 map@62 sort@56
SYNC? clearRect@189,194,210,259 draw@198,201,214 drawImage@48,195,211,255 fill@85,105,126 fillRect@26 putImageData@23
   stroke@130
NUM -1@62,62,62,62,72,78,137,143,187 -2@71 .06@90 .08@148 .14@47 .15@20 .19@61 .25@61 .36@47 .38@59 .45@121 .46@45 .49@90
   .5@18,18 .55@46,121 .65@4 .68@46 .7@45 .72@5 .76@45 .78@47 .8@148 .85@20,59 .9@47 .92@148 .95@35 0@16,17,20,23,23,26,26,44,4
   4,57,78,82,82,102,104,125,141,141,170,174,177,189,189,195,195,207,207,210,210,211,211,221,235,235,240,241,250,250
   1@5,18,18,20,33,35,41,44,47,47,59,62,62,62,62,70,83,93,121,137,137,141,145,148,151,152,154,155,155,179,198,200,214,223
   1.15@4,6 1.28@5 1.3@20 1.35@134 1.8@4 100@254 13@19 151@19 16@18,18 180@57 2@48,48,60,102,104,125,125,146,146,239 2.25@231
   2.4@46 255@19,19,20 3@20,144,198 32@12 4@20 45@55 73@19 78@55
TXT 2@5,14,173
```

</details>

<details><summary>web/ink-replay-cache.js · L1–67</summary>

```text
FN InkReplayCache@3 InkReplayCache.clear@19 InkReplayCache.constructor@8 InkReplayCache.draw@24 InkReplayCache.evict@9
   InkReplayCache.match@20 InkReplayCache.replay@39 InkReplayCache.store@31
LIFE close@15
LOOP? ForOf@14,19 While@35 every@22 forEach@25 map@55 reduce@32 some@40,42
SYNC? draw@50 drawImage@28,58 paint@54,64
NUM 0@8,16,28,28,32,43,46,55,58,58,61 1@27,41,42 2@5,42 32@6,7 4@5,32,44
TXT 2@58
```

</details>

<details><summary>web/ink-viewport-renderer.js · L1–112</summary>

```text
FN InkViewportRenderer@2 InkViewportRenderer.available@14 InkViewportRenderer.cancel@43 InkViewportRenderer.chunks@51
   InkViewportRenderer.constructor@13 InkViewportRenderer.drawPreview@17 InkViewportRenderer.eligible@5
   InkViewportRenderer.request@81 InkViewportRenderer.reset@47 this.worker.onerror@87 this.worker.onmessage@91
EV error[this.worker]@87 message[this.worker]@91
SEND postMessage[this.worker]@44,97,109
LIFE Worker@85 close@93 postMessage@44,97,109 publish@98 terminate@48
TIME Worker@85
LOOP? DoWhile@61 For@55,66 ForOf@7,59,93 While@96,105 map@22,57,58
SYNC? drawImage@35 putImageData@31
NUM -1@101,103 0@6,13,20,20,31,31,35,35,54,60,66,69,69,74,103,104 1@63,64,68,71 2@68 2048@3 3@69 4@69 4096@4 5@53
TXT 2@31
```

</details>

<details><summary>web/ink-viewport-worker.js · L1–109</summary>

```text
FN draw@33 layer@16 onmessage@85 pump.port1.onmessage@82 step@48 surface@4
EV message[pump.port1]@82 message[self]@85
SEND postMessage[pump.port2]@58 postMessage[self]@52,75,80
LIFE MessageChannel@12 importScripts@2 postMessage@52,58,75,80
LOOP? For@102 ForOf@45,99 While@55 map@78,100
SYNC? clearRect@28 draw@56 drawImage@68 getImageData@73
NUM 0@28,28,30,30,40,64,68,68,73,73,92,92,97,101,102 1@11,11,40,65 100@42 6@15
TXT 2@8,21
```

</details>

<details><summary>web/ink2tex/worker.js · L1–189</summary>

```text
FN emptyCache@149 inkFeatures@67 int64@144 loadModel@124 prepareTimes@36 recognize@139 self.onmessage@180
EV message[self]@180
SEND postMessage[self]@184,186
LIFE dispose@161,162,168,174,175,176 importScripts@23 postMessage@184,186
LOOP? For@43,52,54,60,110,112,115,117,155,167 ForOf@42,80,85,176 While@57 all@126 every@38 flat@68,132 indexOf@134
   map@37,70,71,81,134
NUM -1@76 -5@118 0@40,41,43,51,52,54,76,79,84,84,88,89,90,91,93,94,95,97,98,99,111,114,135,149,149,155,166
   1@25,38,55,58,60,60,99,146,147,149,157,157,157,167 12@32 149@155 16.7@30 1e-6@31 2@100,115 258@135 3@110 32@149 5@118 6@149
   8@110,149 80@47
```

</details>

<details><summary>web/layer-order.js · L1–48</summary>

```text
FN arrange@10 changes@28 open@32
LIFE close@38
LOOP? For@19 ForOf@35 filter@12,13 some@29
SYNC? append@42
NUM -1@18 0@19 1@18,19 2@19
```

</details>

<details><summary>web/library-archive-worker.js · L1–188</summary>

```text
FN checkSources@91 checksum@35 cursor.onsuccess@63 decode@136 done@17 encode@43 exportFile@39 invalid@90 openDatabase@21
   parseFile@116 req.onerror@15 req.onsuccess@14 req.onupgradeneeded@24 request@13 self.onmessage@183 stageFile@154
   tx.onabort@19
EV abort[tx]@19 complete[tx]@18 error[req]@15 message[self]@183 success[cursor]@63 success[req]@14 upgradeneeded[req]@24
SEND postMessage[self]@186,187
LIFE abort@25,177 close@73,179 createObjectStore@27 importScripts@3 open@23 openCursor@62 postMessage@186,187
   transaction@59,168
LOOP? ForOf@26,52,55,61,85,95,101,128,145,146,157,165,170,172 continue@69 filter@83,159 find@77 from@37,82 includes@96
   map@41,48,49,93,137,143 openCursor@62 rec?decode@143 rec?encode@49
SYNC? decode@124,143,148 encode@49,67 parse@104,114,124 stringify@86
NUM 0@117,120,121,129,158 1@7,45,79,81,82,120,158,160,162 128@117 16@37 2@8,9,37,123
TXT 0@37 1@4 256@36 8@5
```

</details>

<details><summary>web/library-recovery.js · L1–158</summary>

```text
FN abort@65 active@77 button@12 discard@78 document.querySelector('#open-trash').onclick@49 drain@72 exportFile@101
   file.onchange@151 finish@27,60 libraryKey@7 localKeys@8 lock@10 openBackup@138
   panel.querySelector('[data-close]').onclick@54 picker.onclick@150 recover@88 req.onerror@85 restoreFile@106 run@123
   runWorker@56 save.onclick@144 showEntries@18 status@11 worker.onerror@68 worker.onmessage@67
EV abort[signal]@66 change[file]@151 click[document.querySelector('#open-trash')]@49 click[el]@14
   click[panel.querySelector('[data-close]')]@54 click[picker]@150 click[save]@144 close[backup]@143 error[req]@85
   error[worker]@68 message[worker]@67 storage[window]@98 success[req]@85
SEND postMessage[worker]@69
LIFE Worker@59 abort@143 addEventListener@66,98,143 close@54 deleteDatabase@84 postMessage@69 removeEventListener@62
   terminate@61
TIME Worker@59
LOOP? ForOf@24,28,36,54,80,114 all@73,82 filter@8 map@82,103
SYNC? append@45,46 getItem@77,89,97,103 parse@91 removeItem@80,81,93 render@31 replaceChildren@22,42 setItem@110,114,116
   stringify@110 textContent@11,14,23,26,139,155
LS localStorage@8,77,80,81,89,93,97,103,110,114,116
NUM 0@17,146,152 10@146
```

</details>

<details><summary>web/library-sync.js · L1–202</summary>

```text
FN api@14 background@149 canPull@90 configure@158 depth@70 exportDoc@23 importDoc@50 keyOf@7 localDocs@55 priority@79
   refresh@184 run@61 save@13 schedule@153 screen@60 share@177 stamp@8 status@12 sync@141 work@143
EV Registry.change[documents]@154 click[document.getElementById('atlas-sync')]@199 load[window]@201 online[window]@155
   visibilitychange[document]@156
LIFE addEventListener@155,156,201 close@174
TIME clearTimeout@153 schedule@139 setInterval@157 setTimeout@153
LOOP? For@33 ForOf@27,91,126,127,181 While@75,83 all@56,64,65 filter@126 find@112,134 includes@90,165,181 map@57,58,66,66,184
   some@44,121 sort@88
SYNC? append@163,173,185,193 getItem@9,10,145 parse@9,10,93,145 removeItem@174 render@137 replaceChildren@184 setItem@13,171
   stringify@7,8,13,18,171 textContent@12
LS localStorage@9,10,13,145,171,174
NUM 0@74,82,89,93 1@33 1000@6 10000@72 20000@73 30000@6 4000@192 45000@18
TXT 0.1@165 1@165 127.0@165
```

</details>

<details><summary>web/mini-apps.css · L1–98</summary>

```text
NUM -.025em@62 -.035em@11 -1@23 .45@48 .84rem@5 .85rem@20,21 .87rem@18,43 .8rem@28 .95@38 .9rem@47
   0@11,11,24,26,34,39,40,49,52,58,61,61,61,62,62,64,69,73,74,75,76,76,77,78,78,80,80,82,83,84,84,86,86,87,90,96
   1@11,23,62,64,73,79,86,94 1.08rem@32 1.2@11 1.3@27 1.65@36 100%@1,20,22,30,35,49,50,75,77,79,84 10px@15,20,22,32,74,74
   11px@55 1280px@1 12px@10,14,17,24,46,60,70 13px@9 14px@24,24,35,39,45,62 15px@72 16px@29,36,38 18px@14,20,62
   1fr@22,39,52,76,80,80,90 1px@11,17,24,35,45,46,60 1rem@27 2@38,39,90 200px@8 20px@31,70 21px@11 22px@1,29 245px@22 250px@53
   28px@63 2px@4,4 2vw@62 300px@35 330px@61 34px@11,20,36,95 34rem@30 36vh@8 37px@55,55 37vw@61 380px@8 38px@18,21
   3px@26,61,62,93 3vw@11,36 4@59 44px@30,42,66,66,96 45px@9,9 46px@1 4px@20,93 4vw@1 510px@92 57dvh@35 5px@11 640@27,32,43
   65%@9 650@62 660px@51,89 680@11 6px@7,16,54,61 7em@47 7px@59 8px@11,14,17,40,59,85 9.5em@18 900px@35,49,79 9px@11,17
TXT .025@62 .035@11 .45@48 .8@28 .84@5 .85@20,21 .87@18,43 .9@47 .95@38
   0@11,11,24,26,34,39,40,49,52,58,61,61,61,62,62,64,69,73,74,75,76,76,77,78,78,80,80,82,83,84,84,86,86,87,90,96
   1@11,11,17,22,23,23,24,27,35,39,45,46,52,60,62,64,73,76,79,80,80,86,90,94 1.08@32 1.2@11 1.3@27 1.55@38 1.65@36
   10@15,20,22,32,74,74 100@1,20,22,30,35,49,50,75,77,79,84 11@55 12@10,14,17,24,46,60,70 1280@1 13@9 14@24,24,35,39,45,62
   15@72 16@29,36,38 18@14,20,62 2@4,4,38,39,62,90 20@31,70 200@8 21@11 22@1,29 245@22 250@53 28@63 3@11,26,36,61,62,93 300@35
   330@61 34@11,20,30,36,95 36@8 37@55,55,61 38@18,21 380@8 4@1,20,59,93 44@30,42,66,66,96 45@9,9 46@1 5@11 510@92 57@35
   6@7,16,54,61 640@27,32,43 65@9 650@62 660@51,89 680@11 7@47,59 8@11,14,17,40,59,85 9@11,17 9.5@18 900@35,49,79
LOOP? map@84,85,86 repeat@22,39,90
```

</details>

<details><summary>web/mini-apps.js · L1–788</summary>

```text
FN accept@261 applyRemoteText@765 back@672 button@25 card@35 catalog@145 changePage@637 chooseFile@354 close@305
   connection.onversionchange@73 create@371 cursors.onsuccess@214 db@40 documentOutput@411 documents@138 draw@275 edit@446
   element@18 entries.onsuccess@63 exists.onsuccess@720 failed@344 file@415,762 findCards@167 finish@358 flush@183
   flushPending@187 importBundle@756 inOriginalFolder@374 location@773 moveTextTags@474 noteBody@749 open@329,782 output@449
   page@428 pdfCleanup@654 pdfThumbnail@688 persist@92 prepare@133 previewBody@731 printHTML@423 read@82 readPdf@366 record@761
   refreshNoteTools@542 release@442 releaseThumbnailDocument@683 reloadPreview@498 rememberPending@114 remove@201,783
   rename@450 render@599 request.onblocked@44 request.onerror@76,88,152 request.onsuccess@71,87,151,740
   request.onupgradeneeded@51 restore@451 restoreDocuments@121 screen@31 searchKey@6 setupPdf@574 setupText@489 snapshot@228
   start@319 status@161 tagEditor@252 tagName@7 tx.onabort@105,174,222,722,746 tx.oncomplete@100,175,745 update@231
   updateTagAction@540 whenSaved@750 writeEdit@238
EV ResizeObserver[observer]@644 abort[tx]@105,174,222,722,746 blocked[request]@44 cancel[input]@359 change[input]@360
   click[node]@27 complete[tx]@100,175,221,721,745 error[request]@76,88,152 focus[input]@292 input[area]@563 input[input]@291
   keydown[input]@293 keyup[area]@541 pagehide[window]@246 pointerup[area]@541 select[area]@541 selectionchange[area]@541
   success[cursors]@214 success[entries]@63 success[exists]@720 success[request]@71,87,151,740 upgradeneeded[request]@51
   versionchange[connection]@73 visibilitychange[document]@247
SEND saved[window.lectureWorkspace.documents]@101
LIFE addEventListener@27,246,247,291,292,293,359,360,541,563 close@73,320 createObjectStore@55,56,57,59 disconnect@654
   dispose@315 getAll@86,150,150 observe@649 open@42,331,782 openCursor@62 put@66,106,107,108,109,110,270,720,743 register@781
   transaction@85,98,149,171,206,270,718,737
TIME clearTimeout@309,499,567,698 flush@243,249,313 setTimeout@568,725
LOOP? ForOf@20,108,124,130,141,155,249,290,541 While@189,477,479 all@752 continue@67,219 filter@4,286,535,593 find@533
   flatMap@37,175,481,544 includes@234,767 indexOf@278 map@140,154,173,276,285,286,425,544,695,752 openCursor@62 rec?back@674
   rec?draw@280 rec?open@331,782 rec?remove@784 rec?render@616,631 some@265,378 sort@142,158
SYNC? append@301,356,458,461,507,521,523,524,525,560,561,571,583,584,585,586 clientHeight@550 clientWidth@610,645,646
   draw@273,280,299 drawImage@621 getComputedStyle@550 getItem@123 paint@713 parse@123 removeItem@117
   render@437,616,631,642,647,665,712 replaceChildren@276,286,324,345,544,627 setItem@116 stringify@116
   textContent@21,163,515,605 toBlob@438 toDataURL@715
LS localStorage@116,117,123
NUM 0@12,233,259,360,440,469,476,549,597,597,621,621,632,632 1@54,61,278,338,338,380,388,422,422,431,446,479,479,549,577,578,58
   8,603,609,610,611,638,651,652,663,688,689,707,710,711,770,778 12@550 2@42,611,611 2.5@432 4_000_000@611 768@688
TXT 1.5@426 12@426 16@426 2@437,616,621,712,713 80@258
```

</details>

<details><summary>web/paddleocr/worker.js · L1–162</summary>

```text
FN lineTensor@43 linesFromPaths@16 pixelTensor@68 rasterLines@97 rasterTensor@129 readCTC@81 self.onmessage@137
EV message[self]@137
SEND postMessage[self]@158,160
LIFE close@99 dispose@155,156 importScripts@1 postMessage@158,160
LOOP? For@73,74,86,89,103,105 ForOf@19,29,55,57,115,150 all@142 filter@17,127 map@17,26 some@158 sort@26,29
SYNC? drawImage@99,134 fill@60 fillRect@51,133 getImageData@72,100 stroke@64
NUM -1@30,104,116 .45@120 .55@120 0@51,51,60,72,72,73,74,76,77,85,86,88,99,99,100,100,103,105,120,133,133,152,153 0.3@13
   0.75@27 1@3,27,44,60,64,74,78,89,107,118,118,130,130,131,134 1.5@52 127.5@74 175@101
   2@45,46,52,60,60,77,101,107,131,131,134,134 2048@9 3@52,71,78,107,130 32@12 320@8 4@74,106 48@7 5@11 72@10 900@101
TXT 2@49,98,132
```

</details>

<details><summary>web/page-runtime.js · L1–372</summary>

```text
FN BoardPage@147 BoardPage.accepts@190 BoardPage.busy@189 BoardPage.center@191 BoardPage.configurePaper@185
   BoardPage.constructor@148 BoardPage.consume@302 BoardPage.dispose@369 BoardPage.down@280 BoardPage.end@326
   BoardPage.fitArea@205 BoardPage.fitFactor@201 BoardPage.fitPage@212 BoardPage.flushTouch@317 BoardPage.flushWheel@352
   BoardPage.geometry@270 BoardPage.limits@195 BoardPage.move@303 BoardPage.navigating@188 BoardPage.onWheel@337
   BoardPage.panBy@240 BoardPage.render@246 BoardPage.resetInput@361 BoardPage.resetZoom@219 BoardPage.setZoom@224
   BoardPage.zoomAt@228 DocumentPage@21 DocumentPage.active@34 DocumentPage.constructor@22 DocumentPage.dispose@37
   DocumentPage.editorBar@29 DocumentPage.listen@26 SelectionFrame@56 SelectionFrame.beginTransform@65
   SelectionFrame.constructor@57 SelectionFrame.endTransform@81 SelectionFrame.hide@86 SelectionFrame.positionFeedback@87
   SelectionFrame.show@99 SelectionFrame.updateTransform@70 bound@249 clamp@16 pin@116 place@134 rotationDegrees@41 stepZoom@4
   transformLabel@48 unit@343
EV blur[window]@183 gesturechange[wheelTarget]@169 gestureend[wheelTarget]@175 gesturestart[wheelTarget]@163
   keydown[document]@176 keyup[document]@182 pointercancel[document]@160 pointerdown[surface]@158 pointermove[document]@159
   pointerup[document]@160 wheel[wheelTarget]@162
LIFE abort@37 addEventListener@27 dispose@369 open@186
TIME cancelAnimationFrame@319,356,362,363 clearTimeout@78,82 requestAnimationFrame@308,342 setTimeout@79
LOOP? ForOf@120,140,160,273 filter@115,115 map@115 rec?dispose@369 rec?editorBar@30
SYNC? append@63 clientHeight@95,109,119,248,259,344 clientWidth@94,94,109,117,248,258,344 cloneNode@59
   getBoundingClientRect@100,115,192,207,215,229 offsetHeight@91,203,259 offsetWidth@91,104,203,258 render@222,237,243
   textContent@75
NUM .25@3,3 .5@9,17,143,143 0@8,9,12,17,99,109,155,155,170,208,221,221,254,255,272,272,296,342,342
   1@3,8,12,12,15,167,197,203,203,210,210,233,278,296,343 10@9 100@3,198,198,199 12@11 16@15,206 17@128 180@15
   2@9,9,42,95,105,105,106,107,114,128,193,193,210,210,216,216,217,217,252,252,278,286 3@15,127,127 360@42 4@3,92 48@15 6@99
```

</details>

<details><summary>web/panels.js · L1–129</summary>

```text
FN allows@128 block@78 closeTop@72 contains@11 controls@57 current@10 gate@91 inside@82 open@61 release@51 showDialog@68
   sync@12
EV MutationObserver[observer]@5 auxclick[window]@44 click[window]@44 contextmenu[window]@44 dblclick[window]@44
   dragover[window]@44 dragstart[window]@44 drop[window]@44 gesturechange[window]@44 gesturestart[window]@44
   keydown[window]@112 mousedown[window]@44 mouseup[window]@44 pointercancel[window]@44 pointerdown[window]@44
   pointermove[window]@44 pointerup[window]@44 touchend[window]@44 touchmove[window]@44 touchstart[window]@44 wheel[window]@44
LIFE abort@47 addEventListener@44,112 close@70 disconnect@13 observe@27,33 open@70
LOOP? For@14,23 ForOf@22,25,29,36,37,42 filter@58 findIndex@52 flatMap@58 includes@110,121 map@25 rec?contains@11 rec?sync@39
   some@11,62
SYNC? getBoundingClientRect@87
NUM -1@10,53 0@14,66,86,107,120,123 1@14,16,54,120,123
TXT 0@6
```

</details>

<details><summary>web/paper-dialog.js · L1–329</summary>

```text
FN applyBoardConfiguration@210 closeBoardConfiguration@69 editPaperSize@160 find@4 importPageBackground@177
   openBoardConfiguration@35 openPaperColorPicker@93 ratioLabel@86 readPageFields@78 renderPageConfiguration@102
   setProfileResolution@152 showBoardConfigView@22
EV change[backgroundPicker]@279 change[backgroundPlacement]@317 change[find('#lui-paper-style')]@316 change[lockPageRatio]@311
   change[pageOrientation]@297 change[pageProfile]@281 click[boardConfigDialog]@251 close[boardConfigDialog]@280
   input[pageHeightInput]@310 input[pageWidthInput]@309 input[tileScaleInput]@322
LIFE addEventListener@251,279,280,281,297,309,310,311,316,317,322 close@249,256
LOOP? ForOf@24,72,119,137 While@88 find@8,9,10,11,12,13,14,15,16,19,27,28,29,30,39,40,41,42,50,53,54,63,64,94,104,105,111,112,1
   13,117,120,128,129,130,131,134,135,136,137,139,146,148,172,182,215,223,224,239,271,294,316 map@19
SYNC? clientHeight@56,110,142,286 clientWidth@56,110,141,285 getComputedStyle@94 innerHTML@19 replaceChildren@50
   textContent@39,40,117,122,134,135,136,192,216,240
NUM 0@30,47,47,95,136,163,166,179,314 1@141,142,164,167,285,286 100@127,205 20@141,142 3@90,90,95 32@89,89
TXT 1@90,90 300@117
```

</details>

<details><summary>web/paper.js · L1–58</summary>

```text
FN fitPaper@50 fixedPaper@17 paintBackground@33 paintPaperColor@26 paperResolution@21 pixelsAt300Ppi@3 sheetSize@54
   validPageSize@13
LOOP? map@5,5,5
NUM 0@14,14 1@22,22,41,44,51,51 100@44,44,45,45 1080@6 148@5 1920@6 210@5,5 25.4@3 2550@6,6 297@5,5 300@3 3300@6 420@5 4200@6
TXT 100@46,46
```

</details>

<details><summary>web/pdf-ink.js · L1–134</summary>

```text
FN draw@41 editor@26 eraseAt@54 exportFile@106 layer.onpointercancel@94 layer.onpointerdown@71 layer.onpointermove@81
   layer.onpointerup@88 page@97 paint@7 reset@36,96 sample@50 select.onchange@49 touches@58
EV change[select]@49 pointercancel[layer]@94 pointerdown[layer]@71 pointermove[layer]@81 pointerup[layer]@88
LIFE commit@68,92 register@127,128
TIME cancelAnimationFrame@39,86 requestAnimationFrame@86
LOOP? ForOf@10,32,85,110,113,117 findLast@66 flat@126 forEach@17,122 map@14 rec?reset@96 some@60,107
SYNC? append@29,33 clearRect@43,69 draw@49,69,79,92,94,96,102 drawImage@45 getBoundingClientRect@51,55 paint@46,69,92,102
   stroke@22
NUM 0@43,43,45,45,61,62,62,63,69,69,72,75,107,118,118 0.06@5 0.16@4 0.19@4 0.38@5 0.48@4 0.77@5
   1@4,5,61,62,62,62,63,111,118,118 13@5 2@4,59,119,119 255@14 3@119,119,122,122 4@127 8@57
TXT 1@121,121 2@42,69,92,102
```

</details>

<details><summary>web/previews.js · L1–83</summary>

```text
FN access@20 copy@32 editorIdleMs@70 element@47 forget@75 onPublished@81 published@80 request.onerror@16 request.onsuccess@15
   request.onupgradeneeded@14 schedule@71 storage@11 textCopy@46 tx.onabort@27 tx.oncomplete@26
EV abort[tx]@27 complete[tx]@26 error[request]@16 preview[events]@81 success[request]@15 upgradeneeded[request]@14
SEND dispatchEvent[events]@80
LIFE CustomEvent@80 addEventListener@81 createObjectStore@14 dispatchEvent@80 open@13 put@25 transaction@23
TIME schedule@73
LOOP? rec?schedule@73
SYNC? textContent@55
NUM 0@46 1@3 500@4
```

</details>

<details><summary>web/shape-controls.js · L1–132</summary>

```text
FN alignment@95 at@68 bearing@26 delta@8 dot@7 ellipseAngle@11 geometry@51 horizontal@27 midpoint@9 orientation@25 project@89
   score@41 stops@94
LOOP? ForOf@13,101,107,109,117 While@112 filter@33 forEach@73,83 includes@32 map@35,37,40,62,66,66,67,67,96 reduce@34,56
   sort@35,42,48,102
NUM -1@13,30,55,83 -2@54 0@12,12,12,13,28,29,30,31,34,35,35,42,42,45,48,55,56,57,57,83,100,103,103,111
   1@31,37,40,40,41,42,44,54,74,84,113,114,117 180@6 2@5,9,9,19,19,35,41,42,43,46,54,76,76,94 3@38,40,40,41,41,43,44
```

</details>

<details><summary>web/shell.js · L1–206</summary>

```text
FN appIcon@122 bindSidebar@15 commit@24 finishDrag@28 returnFromSource@134 setCollapsed@19 setLayout@35 show@138 track@56
   window.lectureLaunch@165 window.lectureLoadPdfJs@199 window.lectureNavigateBack@180
EV change[wide]@46 click[backdrop]@137 click[root]@170 click[sidebar]@88 click[window]@9 keydown[document]@188
   keydown[sidebar]@92 lostpointercapture[sidebar]@86 pointercancel[sidebar]@86 pointerdown[sidebar]@48 pointerdown[window]@8
   pointermove[sidebar]@69 pointerup[sidebar]@70 wheel[sidebar]@97
LIFE addEventListener@8,9,46,48,69,70,86,88,92,97,137,170,188 close@144 commit@77,95,106 open@152,167
TIME resume@157
LOOP? ForOf@85,149,151 includes@93 map@121,130
SYNC? clientWidth@103 getBoundingClientRect@53 getComputedStyle@102 getItem@41 render@162 setItem@26 textContent@149,160,174
LS localStorage@26,41
NUM -1@37 0@18,37,49,77,100,106 1@103 1.25@4 180@4 36@4 8@4
TXT 1@191 561@112 741@111
```

</details>

<details><summary>web/shortcuts.js · L1–270</summary>

```text
FN button.onclick@202,225,236 chord@50 clear.onclick@207 context.onchange@237 contexts@74 display@79 editorKey@265
   enablePenTest@252 find@102 find('#shortcut-restore').onclick@238 keyFor@40 labeledButton@155 matches@66 penFor@45 read@29
   receivePenTest@256 record@119 renderRows@162 save@33 select.onchange@193 setTesting@110 showDevice@214 stopRecording@126
   testActive@107 testButton.onclick@118 typing@73 updateHints@83
EV blur[button]@203 change[context]@237 change[select]@193 click[button]@202,225,236 click[clear]@207
   click[find('#shortcut-restore')]@238 click[testButton]@118 close[dialog]@244 keydown[window]@134 storage[window]@245
LIFE addEventListener@134,244,245
LOOP? ForOf@35,84,170,190,220,225,228,236 filter@64 find@103,103,103,105,144,212,233,238,249,267 flatMap@25
   includes@71,96,140,144 map@25,80,221,240 some@71,144
SYNC? append@175,176,185,194,208,210 getItem@30 parse@30 replaceChildren@167,221 setItem@37 stringify@37
   textContent@88,114,115,123,124,131,132,142,147,164,174,183,200,205,233,242,258,263
LS localStorage@30,37
NUM -1@42 0@71,77,106,112 46@59 66@59 67@59 8@59 86@59
TXT 1@95 9@95
```

</details>

<details><summary>web/stylus.js · L1–84</summary>

```text
FN activeEditor@7 bind@72 connected@79 port.onmessage@65 preview@78 receive@24 refreshHover@23 rotation@80 sync@15
EV keydown[document]@53 message[port]@65 message[window]@60 visibilitychange[document]@70
SEND dispatchEvent[document]@28 postMessage[port]@20
LIFE CustomEvent@28 addEventListener@53,60,70 close@63 dispatchEvent@28 postMessage@20
LOOP? ForOf@9 includes@57
NUM 0@64,81,81 1@62
```

</details>

<details><summary>web/theme.css · L1–320</summary>

```text
NUM -.025em@140 -.03em@209 -.045em@111 -.04em@233 -10000px@320 -3px@273 -45deg@236 -50%@306,306 .14s@199 .35em@219
   .85rem@261,292 .8em@219,219 .96@200 .9rem@230 0@68,69,69,98,103,103,112,118,118,118,127,127,135,135,142,160,169,172,174,174,
   178,207,211,215,216,224,226,226,226,228,230,231,235,237,237,237,237,239,240,242,245,245,245,246,247,247,251,255,256,259,259,
   260,261,263,263,263,277,286,291,291,292,293,294,295,304,306,307,317,320,320 0%@76,76 0px@301,301 1@74,76,102,193,301,304,310
   1.07@111 1.1@101 1.25rem@209 1.5px@302 100%@52,78,88,92,126,127,135,142,160,174,186,204,211,216,289,305,314
   100.000000%@81,84 1000px@320 100dvh@168,204,289 100px@177 108px@192,196
   10px@93,114,127,140,142,147,152,190,209,211,221,223,239 112px@154 11px@129,131,244,247 12%@258 128px@114
   12px@98,114,133,143,144,177,222,224,232,293,312,312,316 13@304 138px@177 13px@114,118,124,125,131,135,148 14@59
   145deg@119,120,180,181,182,183 14px@100,123,126,127 150px@207,276 15px@208 16px@114,124,135,142,221,291,296,305,310
   174px@126 17px@129,234,234 18%@263 18px@56,122,166,205,291,295 19vw@193 1em@73,73
   1fr@112,126,207,215,226,226,240,260,277,286,290,316,316
   1px@55,93,103,103,115,118,124,127,135,142,208,216,219,223,226,228,242,242,244,245,258,263,304,305,307 1rem@239
   2@112,196,227,302 20%@258,258 200%@186 20px@93,102,112,124,176,177,231,289,289 21px@115,231 22%@251,251,255,255 220px@156
   22px@76,232,295,310,310 24%@193 24px@123,125,139,140,214,233 25%@85,89,207,276 25px@155 26px@107,135,208 27%@259
   27px@118,130 28px@110,238 295px@195 2px@70,235,235,243,246,247,247,259,264,264,273,304,307 3@177,192,240,286 3.5vw@231
   300px@124 30px@233 31px@262,262 32%@256,256,258 32px@96,111,175,231,231,314 33.333333%@79,82 33px@96,96 34%@215 340px@260
   350px@285 35px@107 36px@176,204,204 37%@259 38%@259 38px@216 3px@70,97,127,219,223,243,247,259,312 3vw@233 4@227 4.5vw@111
   400@59 400%@77 40px@228 410px@135,314 42px@122,175 44%@108 440px@151 44px@95,98,135,142,215,261,306,306 45deg@235,247
   47px@111 48%@108 48px@125,125 490px@191 4px@131,214,218,246,258,261,302,304 4vh@176 50%@86,90,103,255,255,262,281,305,310
   500%@76,76 500px@146 550@246 551px@105 55px@122,166 560px@288 561px@274 58px@276 5px@216,260,261,307 5vw@122,166 6@260
   600@141,304 60px@250 630@98 63px@93,164 650@115,132,212,239 65px@215 66%@118 66.666667%@80,83 68%@165 68px@193 69%@108
   6px@98,118,144,148,149,226,228,244,244,247,250,304 720@111 730@95 75%@87,91 750@265 760px@204 76px@131 78%@46 78px@107,192
   7px@129,154,216,224,235,259,280,293 800px@320 80px@196
   8px@93,94,139,142,142,153,192,215,216,217,222,224,226,228,230,240,261,304 8vh@175 90deg@251,255,256 90px@129,193
   96px@118,118 9px@98,211,212,228,304
TXT .025@140 .03@209 .04@233 .045@111 .14@199 .35@219 .8@219,219 .85@261,292 .9@230 .96@200 0@68,69,69,76,76,98,103,103,112,118
   ,118,118,127,127,135,135,142,160,169,172,174,174,178,207,211,215,216,224,226,226,226,228,230,231,235,237,237,237,237,239,240
   ,242,245,245,245,246,247,247,251,255,256,259,259,260,261,263,263,263,277,286,291,291,292,293,294,295,301,301,304,306,307,317
   ,320,320 1@55,73,73,74,76,93,102,103,103,112,115,118,124,126,127,135,142,193,207,208,215,216,219,223,226,226,226,228,239,240
   ,242,242,244,245,258,260,263,277,286,290,301,304,304,305,307,310,316,316 1.07@111 1.1@101 1.25@209 1.3@304 1.4@59 1.5@302
   10@93,114,127,140,142,147,152,190,209,211,221,223,239
   100@52,78,88,92,126,127,135,142,160,168,174,177,186,204,204,211,216,289,289,305,314 100.000000@81,84 1000@320 10000@320
   108@192,196 11@129,131,244,247 112@154 12@98,114,133,143,144,177,222,224,232,258,293,312,312,316 128@114
   13@114,118,124,125,131,135,148,304 138@177 14@59,100,123,126,127 145@119,120,180,181,182,183 15@208 150@207,276
   16@114,124,135,142,221,291,296,305,310 17@129,234,234 174@126 18@56,122,166,205,263,291,295 19@193
   2@70,112,196,227,235,235,243,246,247,247,259,264,264,273,302,304,307 20@93,102,112,124,176,177,231,258,258,289,289 200@186
   21@115,231 22@76,232,251,251,255,255,295,310,310 220@156 24@123,125,139,140,193,214,233 25@85,89,155,207,276 26@107,135,208
   27@118,130,259 28@110,238 295@195 3@70,97,127,177,192,219,223,233,240,243,247,259,273,286,312 3.5@231 30@233 300@124
   31@262,262 32@96,111,175,231,231,256,256,258,314 33@96,96 33.333333@79,82 34@215 340@260 35@107 350@285 36@176,204,204
   37@259 38@216,259 4@131,176,214,218,227,246,258,261,302,304 4.5@111 40@228 400@59,77 410@135,314 42@122,175
   44@95,98,108,135,142,215,261,306,306 440@151 45@235,236,247 47@111 48@108,125,125 490@191 5@122,166,216,260,261,307
   50@86,90,103,255,255,262,281,305,306,306,310 500@76,76,146 55@122,166 550@246 551@105 560@288 561@274 58@276
   6@98,118,144,148,149,226,228,244,244,247,250,260,304 60@250 600@141,304 63@93,164 630@98 65@215 650@115,132,212,239 66@118
   66.666667@80,83 68@165,193 69@108 7@129,154,216,224,235,259,280,293 720@111 730@95 75@87,91 750@265 76@131 760@204
   78@46,107,192 8@93,94,139,142,142,153,175,192,215,216,217,222,224,226,228,230,240,261,304 80@196 800@320
   9@98,211,212,228,304 90@129,193,251,255,256 96@118,118
NATIVE close@234,235,235,236
LOOP? filter@101 map@183 repeat@76,112,126,177,192,196,240,260,286,319
```

</details>

<details><summary>web/workspace.js · L1–186</summary>

```text
FN CatalogReadCache@147 CatalogReadCache.constructor@148 CatalogReadCache.invalidate@154 CatalogReadCache.read@162
   CatalogReadCache.writing@158 DocumentRegistry@16 DocumentRegistry.#hidden@37 DocumentRegistry.#notify@70
   DocumentRegistry.#owner@26 DocumentRegistry.create@59 DocumentRegistry.list@31 DocumentRegistry.onChange@74
   DocumentRegistry.open@60 DocumentRegistry.referenceIndex@38 DocumentRegistry.register@20 DocumentRegistry.remove@61
   DocumentRegistry.resolveReferences@45 DocumentRegistry.saved@66 DocumentRegistry.visibilityChanged@67 KeyedTaskQueue@83
   KeyedTaskQueue.#arm@97 KeyedTaskQueue.cancel@135 KeyedTaskQueue.constructor@102 KeyedTaskQueue.flush@114
   KeyedTaskQueue.pause@88 KeyedTaskQueue.resume@92 KeyedTaskQueue.schedule@106 handler@75 parseKey@10 sourceKey@9
   storageName@6
EV change[this.#events]@76 complete[transaction]@160 focus[window]@152 pageshow[window]@151
SEND dispatchEvent[this.#events]@72
LIFE CustomEvent@72 addEventListener@76,151,152,160 dispatchEvent@72 notify@64,66,68 open@60 removeEventListener@77
TIME clearTimeout@90,99,117,138 flush@100 setTimeout@100
LOOP? DoWhile@120 ForOf@21,24,40,49,68,90,95 all@34,34,55 filter@33,35 find@56 flat@35,57 indexOf@11 map@34,55 rec?create@59
   rec?list@34 rec?open@60 rec?remove@62
SYNC? getItem@5,165 removeItem@156 setItem@168 structuredClone@177
LS localStorage@5,156,165,168
NUM 0@13,108 1@12,12,13
```

</details>

ไวยากรณ์ที่ parser แจ้งจุดกู้คืนระหว่างอ่านไฟล์ต่อไปนี้ ใช้ดัชนีข้อความควบคู่กันทุกไฟล์ `shared/src/commonMain/kotlin/com/lectureboard/workspace/WorkspaceModel.kt`

จำนวนรายการ JS/CJS รวมการขยาย event และส่วนทดสอบ FN 1618, EV 474, SEND 71, LIFE 652, TIME 157, LOOP? 1932, SYNC? 1294, LS 69, NUM 5100
