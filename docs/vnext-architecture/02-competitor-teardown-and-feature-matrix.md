# 02 · ประสบการณ์จดเลกเชอร์และตัวอย่างการออกแบบเอนจิน

[Brief ฉบับที่ 3](planning-brief_3_2.md) · [M0 Runbook](M0-runbook.md) · [ฐานตรวจ](01-current-architecture-audit.md) · [ข้อกำหนด](03-vnext-nasa-architecture.md) · [วิธีตรวจรับ](05-benchmark-assets-and-migration-roadmap.md)

**โจทย์** ผู้เรียนเปิดชีท เขียนสูตรด้วยปากกา ขยับไปหน้าถัดไป แทรกตัวอย่าง HTML ลง Board แล้วกลับมาที่สมการเดิมได้โดยไม่เสียตำแหน่ง งานภาพต้องผ่านเหมือนกันในทุก preset วันที่ตรวจ 25 ธันวาคม 2026

**ระดับหลักฐาน** พฤติกรรมคู่แข่งอ้างคู่มือที่ลิงก์ต่อข้อ ไม่แกะไบนารี ไม่สรุปว่า Android มีทุกฟังก์ชันของ iPad หรือว่าแผนสมาชิกเหมือนกัน หลักฐาน OSS อยู่ที่ commit ด้านล่าง ส่วนตัวเลขทดสอบของทุกผลิตภัณฑ์ยังว่าง เลี่ยงการจัดอันดับ latency ด้วยวิดีโอหรือคำโฆษณา

## Goodnotes เป็นจุดอ้างอิงหลัก

|งาน|สิ่งที่คู่มือยืนยันและขอบเขต|ช่องว่างที่ต้องพิสูจน์ใน Atlas|
|---|---|---|
|เขียนเร็วแล้วค่อยลงน้ำหนัก|[Pen](https://support.goodnotes.com/hc/en-us/articles/7353756785679-Write-and-customize-ink-with-the-Pen-tool) แยก ball เส้นคงที่, fountain และ brush รับแรงกดต่างกัน มีปรับหัวและ stabilization ส่วน [Pencil](https://support.goodnotes.com/hc/en-us/articles/10730874907023-Create-lively-drawings-with-the-Pencil-tool) ใช้แรเงา|`web/ink-painter.js:4–53,88–107` มี pressure กับ tilt แล้ว เก็บ golden แรงเท่ากันที่ความเร็วต่างกัน ตรวจ taper และจุดต่อ live→commit|
|เส้นตรงและรูป|[Shapes](https://support.goodnotes.com/hc/en-us/articles/13682939148943-Draw-shapes-and-build-diagrams-in-Goodnotes) รองรับเครื่องมือวาดรูปและการแปลงทรง [Highlighter](https://support.goodnotes.com/hc/en-us/articles/7353718215823-Using-the-Highlighter-tool) เลือกให้ลากตรงได้|`web/canvas.js:690–1061,4168–4300` มี hold ให้ทดสอบยกเลิกก่อนครบเวลา จัด marker หลังหมึก ทดสอบภาพต่างระหว่างลากกับตอนจบ|
|แก้ผิด|[Eraser](https://support.goodnotes.com/hc/en-us/articles/7353718249231-Erase-handwriting-and-page-content-with-the-Eraser-tool) แยกลบบางส่วนและทั้งเส้น มีเงื่อนไขชนิดวัตถุ [Scribble](https://support.goodnotes.com/hc/en-us/articles/7443501398671-Erase-Handwriting-With-Scribble-to-Erase) ใช้ขีดฆ่า|`web/canvas.js:4473–4490,4689–4813` รักษาตัวเลือกยางลบ เพิ่ม opt-in scribble พร้อม Undo ครั้งเดียว ตรวจ false positive กับการขีดแก้โจทย์|
|อ่านและเขียนบน PDF|[นำเข้า](https://support.goodnotes.com/hc/en-us/articles/7353717816463-Import-files-into-Goodnotes) · [ส่งออก](https://support.goodnotes.com/hc/en-us/articles/7353742824975-Export-documents-or-pages) · [outline](https://support.goodnotes.com/hc/en-us/articles/7353757101071-Create-and-manage-document-outlines) · [ทิศทางเลื่อน](https://support.goodnotes.com/hc/en-us/articles/7353695996559-Change-the-scrolling-direction-in-Goodnotes) · [ขยายช่องเขียน](https://support.goodnotes.com/hc/en-us/articles/7353756826383-Write-with-the-Zoom-Window)|`web/mini-apps.js:574–672` และ `web/pdf-ink.js:1–133` ตรวจ alignment ตอนเปลี่ยน scale กับกลับมาหน้าที่จด เพิ่ม outline และ zoom window คู่กับแถบ thumbnail|
|ค้นและจัดหน้า|[Bookmarks](https://support.goodnotes.com/hc/en-us/articles/7353727934095-Use-Favorites-and-bookmarks-in-Goodnotes) · [ค้นหา](https://support.goodnotes.com/hc/en-us/articles/7353743594127-How-to-Search-Your-Notes) · [จัดโฟลเดอร์](https://support.goodnotes.com/hc/en-us/articles/15303674514191-Organize-folders-and-documents-in-Goodnotes) · [หลายหน้าต่างบน iPad](https://support.goodnotes.com/hc/en-us/articles/7353757107215-Open-Goodnotes-in-multiple-windows-on-iPadOS)|`web/document-tools.js:131–132,205–244` มีดัชนี เนื้อหา PDF ที่สแกนกับลายมือยังต้องวัด recall แยก ตรวจ thumbnail, tab, split view และการคืนตำแหน่ง|
|ใช้ซ้ำ|[Lasso](https://support.goodnotes.com/hc/en-us/articles/7353695644175-Select-Move-and-Edit-Content-With-the-Lasso-Tool) · [Elements](https://support.goodnotes.com/hc/en-us/articles/7353727577359-Create-Use-and-Share-Elements) · [ปรับ toolbar](https://support.goodnotes.com/hc/en-us/articles/8900755183631-Customize-the-toolbar) · [แม่แบบและปก](https://support.goodnotes.com/hc/en-us/articles/7353728093199-Import-and-manage-custom-notebook-templates)|`web/canvas.js:1964–2106,4832–4918` และ `web/folder-ui.js:1–65` ให้ selection เผยคำสั่งตามบริบท เก็บชุดสีและองค์ประกอบข้ามเอกสาร|
|ทบทวน|[Tape](https://support.goodnotes.com/hc/en-us/articles/9489290046607-Use-the-Tape-Tool-to-hide-and-reveal-content) ปิดคำตอบ [Study Sets](https://support.goodnotes.com/hc/en-us/articles/7353756529551-Getting-Started-with-Study-Sets-and-Smart-Learn) ใช้ฝึกจำ [บันทึกเสียง](https://support.goodnotes.com/hc/en-us/articles/7352688559631-Add-Audio-Recordings-to-your-documents) เชื่อมการทบทวนกับโน้ต|จัด tape และบัตรคำหลังงานเขียน ส่วนเสียงบันทึกเป็นช่องว่างผลิตภัณฑ์ ยังไม่มีงานเสียงในสายนี้|
|พื้นที่คิดและคลัง|[Whiteboard](https://support.goodnotes.com/hc/en-us/articles/13693350308751-Create-Manage-and-Navigate-Whiteboards-in-Goodnotes) มีพื้นที่จัดเนื้อหา [Goodnotes Cloud](https://support.goodnotes.com/hc/en-us/articles/10277366719759-Sync-your-Goodnotes-library-across-all-platforms-with-Goodnotes-Cloud) กล่าวถึงการใช้งานข้ามแพลตฟอร์ม|`web/board.js:148–267,408–435`, `web/library-sync.js:93–109` วัด round trip เข้าบัตรและกลับเมื่อ offline/conflict|

**ข้อที่ยังไม่มีหลักฐานสาธารณะเพียงพอ** ค่าสัมประสิทธิ์แรงกดและ tilt, สูตรลดความหนาตามความเร็ว, ช่วงเวลาพยากรณ์, วิธีผสม highlight หลังเส้นทุกรูปแบบ, ขนาด tile, ความหน่วงเป็นศูนย์ และค่ากระจาย frame time ของ Goodnotes ใช้เป็นคำถามทดลอง ห้ามนำไปเขียนเป็นข้อเท็จจริงของคู่แข่ง

### เป้าหมายเสริม

- [Notability Multi-Note](https://support.gingerlabs.com/en-us/articles/16300213-multi-note-and-note-switcher) และ [audio playback](https://support.gingerlabs.com/en-us/articles/16300122-recording-and-playing-audio) ให้ต้นแบบการกลับมาสองบริบท ทดสอบเปิด PDF คู่โน้ต คงหน้า ตำแหน่ง และปากกาของแต่ละฝั่ง
- [Concepts canvas](https://concepts.app/en/manual/infinite-canvas) และ [brushes](https://concepts.app/en/manual/brushes-and-tools) ช่วยออกแบบทางกลับจากการซูมไกลกับการปรับปากกาตาม capability บนอุปกรณ์จริง
- [Samsung Notes](https://www.samsung.com/us/support/answer/ANS10002404/) มีเส้นทางนำเข้า PDF แล้วใช้ S Pen จดและแก้ลายมือ เทียบจำนวนขั้นตอนจากเลือกไฟล์ถึงเริ่มจด ห้ามอนุมานว่า Xiaomi ส่งสัญญาณเหมือนกัน

## แหล่งโค้ดที่ตรวจจริง

ใช้ shallow tree นอก workspace การ checkout บาง blob ล้มเหลว จึงอ่านไฟล์ตาม SHA ผ่าน raw.githubusercontent.com และตรวจ Git blob ID เทียบต้นไม้ครบ 20 ไฟล์ ข้อเสนอต่อไปนี้อ้างเฉพาะช่วงที่เกี่ยวข้อง ไม่รวมการทดสอบประสิทธิภาพต้นฉบับ ไม่มีการคัดลอกโค้ดหรือสรุปสิทธิ์แจกจ่ายจากการเปิดดูซอร์ส ต้องตรวจ license ตาม revision ก่อนเพิ่ม dependency โดยเฉพาะเครื่องมือที่มีเงื่อนไขเชิงพาณิชย์

### [xournalpp/xournalpp](https://github.com/xournalpp/xournalpp) · [863a74c4980261b9744ebd6c4e2253ba9d4ac43e](https://github.com/xournalpp/xournalpp/tree/863a74c4980261b9744ebd6c4e2253ba9d4ac43e)

[RenderJob](https://github.com/xournalpp/xournalpp/blob/863a74c4980261b9744ebd6c4e2253ba9d4ac43e/src/core/control/jobs/RenderJob.cpp#L38-L68) จำกัดพื้นที่วาดและ [overlay](https://github.com/xournalpp/xournalpp/blob/863a74c4980261b9744ebd6c4e2253ba9d4ac43e/src/core/view/overlays/StrokeToolView.cpp#L20-L73) แจ้ง dirty bounds กับวาดหน้ากากตาม pressure ส่วน [PdfCache](https://github.com/xournalpp/xournalpp/blob/863a74c4980261b9744ebd6c4e2253ba9d4ac43e/src/core/control/PdfCache.cpp#L113-L132) ใช้เกณฑ์ zoom ตัดสินใจสร้างพื้นใหม่ ใช้แนวคิดสหภาพ old/new bounds บวกขอบ nib และสลับภาพคมเมื่อพร้อม ห้ามยก mutex มาบล็อก UI

### [flxzt/rnote](https://github.com/flxzt/rnote) · [0eb3da68c800fea8c832ca666115ba15fe01b6c7](https://github.com/flxzt/rnote/tree/0eb3da68c800fea8c832ca666115ba15fe01b6c7)

[KeyTree](https://github.com/flxzt/rnote/blob/0eb3da68c800fea8c832ca666115ba15fe01b6c7/crates/rnote-engine/src/store/keytree.rs#L7-L36) เก็บสี่เหลี่ยมกับ StrokeKey ด้วย R-tree, [render component](https://github.com/flxzt/rnote/blob/0eb3da68c800fea8c832ca666115ba15fe01b6c7/crates/rnote-engine/src/store/render_comp.rs#L15-L32) แยก viewport, busy และ dirty, [store](https://github.com/flxzt/rnote/blob/0eb3da68c800fea8c832ca666115ba15fe01b6c7/crates/rnote-engine/src/store/mod.rs#L91-L137) ผูกดัชนีกับข้อมูลเส้น ใช้ stable ID และ dirty generation ระวัง bounds ทับกันทั้งหน้าอาจคืนทุกเส้น

### [saber-notes/saber](https://github.com/saber-notes/saber) · [1dd4da6b92f423112669c820e3e1d0395f15722c](https://github.com/saber-notes/saber/tree/1dd4da6b92f423112669c820e3e1d0395f15722c)

[gesture detector](https://github.com/saber-notes/saber/blob/1dd4da6b92f423112669c820e3e1d0395f15722c/lib/components/canvas/canvas_gesture_detector.dart#L410-L472) แยกปากกากลับด้าน ปุ่ม และช่วง pressure ที่ใช้ไม่ได้ [PDF cache](https://github.com/saber-notes/saber/blob/1dd4da6b92f423112669c820e3e1d0395f15722c/lib/components/canvas/image/pdf_document_cache.dart#L6-L27) แชร์ Future ตาม path ทำ single-flight ตาม asset hash พร้อมกำหนดวันหมดอายุ ทดสอบ pressureMin เท่ากับ pressureMax และสองนิ้วที่เริ่มช้ากว่าปากกา

### [LinwoodDev/Butterfly](https://github.com/LinwoodDev/Butterfly) · [805a61555382ee8106277b7ba2e1597609ec2f61](https://github.com/LinwoodDev/Butterfly/tree/805a61555382ee8106277b7ba2e1597609ec2f61)

[pen](https://github.com/LinwoodDev/Butterfly/blob/805a61555382ee8106277b7ba2e1597609ec2f61/app/lib/handlers/pen.dart#L45-L76) ยกเลิก timer เมื่อจบหรือยกเลิกการลาก [view painter](https://github.com/LinwoodDev/Butterfly/blob/805a61555382ee8106277b7ba2e1597609ec2f61/app/lib/view_painter.dart#L304-L325) รวมภาพที่อบไว้กับรายการที่ยังไม่ได้รวมและมองเห็น แยก live overlay กับ committed tiles โดยให้ Scheduler ถือ deadline และทดสอบการยกเลิกช่วงเปลี่ยนหน้า

### [tldraw/tldraw](https://github.com/tldraw/tldraw) · [4ef85f2787670b6eaaf5e4f94786dac1bac9bd93](https://github.com/tldraw/tldraw/tree/4ef85f2787670b6eaaf5e4f94786dac1bac9bd93)

[SpatialIndexManager](https://github.com/tldraw/tldraw/blob/4ef85f2787670b6eaaf5e4f94786dac1bac9bd93/packages/editor/src/lib/editor/managers/SpatialIndexManager/SpatialIndexManager.ts#L20-L68) สะสม removals กับ upserts จาก epoch แล้วทำ batch และ [RBushIndex](https://github.com/tldraw/tldraw/blob/4ef85f2787670b6eaaf5e4f94786dac1bac9bd93/packages/editor/src/lib/editor/managers/SpatialIndexManager/RBushIndex.ts#L18-L40) มีทางลัดเมื่อกล่องครอบ root ใช้ broad phase แล้วทดสอบ geometry จริงอีกครั้ง จำกัดจำนวน candidate แม้เข้า fast path

### [excalidraw/excalidraw](https://github.com/excalidraw/excalidraw) · [c2afe49b0c37eef1983e65fc6a4a15d873a1fd0c](https://github.com/excalidraw/excalidraw/tree/c2afe49b0c37eef1983e65fc6a4a15d873a1fd0c)

[History](https://github.com/excalidraw/excalidraw/blob/c2afe49b0c37eef1983e65fc6a4a15d873a1fd0c/packages/history/src/history.ts#L94-L150) ใช้ inverse delta และแยก undo/redo ส่วน [renderElement](https://github.com/excalidraw/excalidraw/blob/c2afe49b0c37eef1983e65fc6a4a15d873a1fd0c/packages/element/src/renderElement.ts#L745-L779) ใช้ canvas cache ต่อ element ใช้ history ตามคำสั่ง มีทั้งจำนวนและเพดาน byte เสริม cache key ด้วย revision, style, DPR และ color space

### [toeverything/AFFiNE](https://github.com/toeverything/AFFiNE) · [e82ade7f88f0bbf6ba7d233922a0a9e07f7c7cfc](https://github.com/toeverything/AFFiNE/tree/e82ade7f88f0bbf6ba7d233922a0a9e07f7c7cfc)

[IDB](https://github.com/toeverything/AFFiNE/blob/e82ade7f88f0bbf6ba7d233922a0a9e07f7c7cfc/packages/common/nbstore/src/impls/idb/doc.ts#L35-L66) เขียน update ใน transaction และ [รวมสำเนา](https://github.com/toeverything/AFFiNE/blob/e82ade7f88f0bbf6ba7d233922a0a9e07f7c7cfc/packages/common/nbstore/src/impls/idb/doc.ts#L100-L147) จาก snapshots กับ updates ส่วน [peer](https://github.com/toeverything/AFFiNE/blob/e82ade7f88f0bbf6ba7d233922a0a9e07f7c7cfc/packages/common/nbstore/src/sync/doc/peer.ts#L690-L746) ขอ diff ตาม state vector อย่าคิดว่า merge bytes ทั่วไปได้เหมือน CRDT ให้เริ่มด้วย compare-and-swap และเก็บ conflict copy ก่อน


### วิธีทวนการตรวจ

ใน scratch แยกใช้ repo, SHA และ path ตามหัวข้อและลิงก์ หาก checkout ไม่สำเร็จให้ดึง raw ที่ SHA เดิม เทียบ `git hash-object` ของไฟล์ที่ยังไม่แปลงบรรทัดกับ blob ID จาก tree

```powershell
git clone --filter=blob:none --no-checkout "https://github.com/$repo.git" $name
git -C $name fetch origin $sha
git -C $name rev-parse "$($sha):$path"
git -C $name show "$($sha):$path"
```

## ตารางเปรียบเทียบเพื่อจัดลำดับงาน

คอลัมน์ Goodnotes และ OSS ใช้แหล่งข้างต้น ช่องที่รอวัดไม่คิดเป็นคะแนนแพ้ชนะ

|มิติ|Atlas v0.4.49|Goodnotes|OSS|การตัดสินใจ|
|---|---|---|---|---|
|Ink feel และ latency|pressure, tilt, coalescing `web/canvas.js:4766–4791`|ปรับหัวและ stabilization เวลาจริงยังไม่ทราบ|Saber normalize, Xournal++ overlay|M2 แยก predicted tail|
|Jitter|fallback ตาม scene `web/canvas.js:1635–1677`|ไม่มี trace ที่เทียบกันได้|Rnote dirty, Butterfly baked view|เก็บ distribution และช่วงหนักสุด|
|PDF|ticket และ annotation `web/mini-apps.js:574–672`|import, zoom window, outline|Xournal++ refresh, Saber cache|M4 tile ตาม scale ตรวจไฟล์ส่งออก|
|Board|อ้าง source และ resume `web/board.js:408–435`|Whiteboard, navigation|tldraw R-tree|M4 แยก static card และ active editor|
|UX/UI|palette, selection `web/canvas.js:554–605,4832–4918`|toolbar, lasso, templates|Butterfly overlay|M2/M5 ตรวจระยะเอื้อมและปก|
|Config|ค่ารายอุปกรณ์ `web/device-settings.js:4–39`|ปรับเครื่องมือและ toolbar ไม่พบสัญญา cascade ในแหล่งนี้|Saber gesture locks|M1 แสดงที่มาของค่า|
|Offline/sync|backup + ledger `web/library-recovery.js:99–118`, `web/library-sync.js:93–109`|cloud ข้ามเครื่อง ไม่ทราบ transaction semantics|AFFiNE updates, Excalidraw inverse|M3 replay และเก็บทั้งสองฝั่งเมื่อชน|
|จุดต่าง|HTML ในกรอบ `web/html-engine.js:1–71`, Board, `web/ink2tex/worker.js:180` และ `web/paddleocr/worker.js:137`|เครื่องมือทบทวนและระบบเอกสาร|AFFiNE แยก sync|คง HTML แบบ opt-in และ inference ในเครื่อง|

[Pointer Events](https://www.w3.org/TR/pointerevents/) ให้ทดสอบ capability ของ coalesced กับ predicted แยกกัน รับ sample จริงตามเวลา เก็บ x, y, t, pressure, tilt ใน typed arrays แยกคอลัมน์ เทียบ array-of-structs ก่อนเลือกจริง พยากรณ์เฉพาะส่วนที่ลบได้ ยังไม่มีหลักฐานว่าทั้งเจ็ด repo ใช้ layout หรือ prediction ชุดนี้ นิ้วสองนิ้วเข้าสู่ pan/pinch ถ้าแทบไม่เคลื่อนและไม่มี ink จึงพิจารณา undo

เริ่มด้วย [OffscreenCanvas](https://developer.mozilla.org/en-US/docs/Web/API/OffscreenCanvas) + 2D tile worker วัดต้นทุนส่ง bitmap และการทาซ้ำบน WebView จริง เทียบ WebGL2 โดยใช้เส้นและ memory cap เดียวกัน WebGPU เป็นการทดลองเมื่อ device/driver ผ่าน feature probe ต้องนับ texture upload และทดสอบ context loss ด้วย [แนวทาง compositing](https://web.dev/articles/stick-to-compositor-only-properties-and-manage-layer-count) อธิบายเหตุผลที่ต้องหลีกเลี่ยง layout

### Backlog และวิธีเทียบงานภาพ

|ลำดับ|Visual hierarchy และ ergonomics|ตรวจคู่กับเฟรม|
|---|---|---|
|P0 M2|กระดาษเด่นที่สุด แถบปากกากลาง ปุ่มรองเผยเมื่อเลือก ใช้ vector คมและแสดงสถานะด้วยรูปทรง|เขียนชิด toolbar ทั้งมือซ้าย/ขวา วัด missed tap, occlusion, เวลาเปลี่ยนหัว, เส้นโค้ง, marker ด้านหลังและ GIF|
|P0 M4|PDF → Board → HTML → PDF คงหน้า zoom caret และ focus|เทียบพิกเซลขณะ pinch และหลัง settle หลาย DPR ไม่มี flash หรือค้างภาพละเอียดต่ำ|
|P0 M5|ปกสัดส่วนสม่ำเสมอ ชื่อเด่นกว่าวันที่ รูปปกรักษา focal point ใช้ matte/glass ตาม theme|เทียบปกสว่าง มืด ลายละเอียด และชื่อภาษาไทยยาวที่ขนาดตัวอักษรใหญ่ ภาพและ motion ผ่านทุก preset|
|P1|zoom window, outline/bookmark, toolbar, reusable elements, scribble-to-erase, split view|นับการแตะ ความสำเร็จ การคืนตำแหน่งและ undo ก่อนถือว่าเทียบเท่า|
|P2|Tape, study sets, ค้นลายมือข้ามเอกสาร|วัด recall ไทย อังกฤษ จีนแยกกัน เสียงเก็บเป็นข้อมูลเปรียบเทียบ|

ใช้ชีทและสคริปต์เดียวกัน บันทึก OS รุ่นแอป การสมัคร และปากกา สลับลำดับแอประหว่างคน อุ่นหนึ่งครั้งแล้วทำซ้ำห้าครั้งต่อคน เก็บ median ระยะงาน จำนวนแตะผิดและเหตุที่หาเครื่องมือไม่เจอ ประเมินจากจอและการกระทำสาธารณะ หากแพลตฟอร์มไม่มีฟีเจอร์ระบุ N/A พร้อมเหตุผล แยกข้อสังเกต UX จาก [เกณฑ์เวลา](05-benchmark-assets-and-migration-roadmap.md)
