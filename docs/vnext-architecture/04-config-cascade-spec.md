# 04 · Config Cascade และ Config Composer

[Brief ฉบับที่ 3](planning-brief_3_2.md) · [M0 Runbook](M0-runbook.md) · [สัญญาเอนจิน](03-vnext-nasa-architecture.md) · [JSON Schema พร้อม registry ตัวอย่าง](config-schema.example.json) · [เกณฑ์ทดสอบ](05-benchmark-assets-and-migration-roadmap.md)

## รูปแบบข้อมูลและการสืบทอด

JSON เป็น schema Draft 2020-12 ระดับบนสำหรับตรวจ **registry** ทั้งชุด มี instance พร้อมใช้ใน `examples[0]` และนิยาม knob ที่ `$defs.knob` แยก semantic validation ออกจากการตรวจชนิด เพราะ JSON Schema ทั่วไปไม่เทียบค่าระหว่าง field เช่น `min ≤ default ≤ max` ตัวอย่างเป็นสัญญาสำหรับพัฒนา ค่าเสนอรอปรับด้วย M0 ไม่มีการติดตั้ง config ลงแอปในรอบนี้

|ลำดับต่ำไปสูง|ผู้เขียนและสิ่งที่คงอยู่|กฎเมื่อเปลี่ยน|
|---|---|---|
|SystemDefaults|registry ลงรุ่นพร้อมแอป ทุก id ต้องมี default|read-only กฎความปลอดภัยและ protocol แยกจากค่าแก้ได้|
|PlatformProfile|android, windows หรือ web จาก capability|เปลี่ยนเมื่อสลับ host หรือ capability epoch|
|PerformancePreset|ultra-low-jitter, balanced หรือ battery-saver|ตั้งงบทรัพยากร ค่าเริ่มต้น balanced แยกจากนโยบายเมื่อเกินเฟรม|
|UserGlobal|ความชอบผู้ใช้ใน profile|เขียน patch เท่าที่เลือก ห้ามเขียนค่าที่ inherit ซ้ำ|
|Workspace/Folder|workspace ตามด้วย ancestor จากรากถึง folder ปัจจุบัน|ใกล้เอกสารที่สุดชนะ ตรวจ cycle/depth ก่อนรับ move|
|Document/Board|metadata ต่อเอกสารหรือ Board|ref อ่าน config เจ้าของ source เฉพาะตอนเข้าแก้ เวลาเป็นบัตรใช้ display policy ของ Board|
|Tool/LocalRuntimeOverride|ค่า tool ที่เลือกก่อน temporary session patch|มีผลแค่ tool/gesture ที่ตรง selector คืนค่าอัตโนมัติเมื่อ scope สิ้นสุด ห้ามบันทึก temporary patch ลงเอกสาร|

ใน JSON ระดับคู่ใช้ชื่อเดียวตามหัวตาราง ภายในแต่ละคู่เรียงซ้ายไปขวา ใช้ key `category.name` ตรงตัว หนึ่ง id มี owner เดียว scopes ที่ไม่อนุญาตแสดงสาเหตุใน UI ค่า safety cap ที่มาจากฮาร์ดแวร์เป็นขอบสุดท้ายหลังคำนวณ requested value แสดง requested, effective และ constraint แยกกัน ห้ามปรับค่าของผู้ใช้เงียบ ๆ

### กฎ resolver

1. อ่าน registry แยกตาม schemaVersion ตรวจ uniqueness, known category, type, finite default, หน่วย, step, ขอบ, scope และ rationale แยก enum ด้วย options, boolean/enum/string ใช้ min/max/step เป็น null สีเก็บ sRGB hex และผ่าน contrast test
2. อ่าน patch เป็นรายการ `{id,value}` ตรวจไม่ซ้ำใน scope เดียวกันและไม่รับ key ที่ไม่รู้จัก ห้าม prototype paths, NaN, Infinity, null หรือ coercion จาก string หากเวอร์ชันใหม่กว่าที่อ่านได้ให้คง patch เดิมแบบ read-only แสดงปัญหา ใช้ชุด last-known-good และห้ามบันทึกทับ
3. เลือก profile และ performance จาก context ก่อน พิจารณา adaptive preset ในแต่ละชั้นเป็น patch ที่ขยายก่อน override ราย id ของชั้นนั้น ค่าเจาะจงในชั้นเดียวกันชนะ เปลี่ยน preset ที่ชั้นสูงกว่าเขียนทับเฉพาะค่าที่อยู่ในรายการของ preset นั้น ไม่มีการผสมนโยบายด้วยการเฉลี่ย
4. Compile จากชั้นล่างขึ้นบนเมื่อ epoch เปลี่ยนเฉพาะ branch ที่ได้รับผลกระทบ ไม่คำนวณตอน move ตรวจ invariant ทั้งชุด แล้ว publish snapshot เดียวที่ frame boundary หากผิด reject patch ทั้งชุดพร้อม id และช่วงที่ใช้ได้ reset คือ delete override ให้รับค่าจากแม่อีกครั้ง ใช้การเปรียบเทียบเลขฐานสิบตาม step แบบ scaled integer ก่อนแปลงเป็น float
5. `hotReloadable=true` เปลี่ยนใน safe tick ถัดไป แต่ตรึง geometry, สีและ gesture ของเส้นที่เริ่มแล้วจน terminal Freeze เฉพาะ gesture state ส่วน deadline ลดได้ทันทีตาม hardware epoch ห้ามให้ preset ตัดเส้นกลางคัน ค่า false ใช้ขั้นตอน Pending ด้านล่าง ห้ามรายงานว่า applied ก่อนเปลี่ยนจริง
6. จำกัด ancestry, จำนวน patch และ option ตาม runtime.limits ก่อนสร้างแผนที่ที่มาของค่า ทุกเอกสารที่ไม่ได้เปิดเก็บเฉพาะ overrides กับ parent epoch ไม่กระจาย recompile ทั้งต้นไม้เมื่อแก้ root

### Scope และการใช้ทรัพยากรร่วม

กำหนด authority แยกจากลำดับชั้น `inheritableScopes` คือ allowlist ทั้งตอนอ่านและเขียน ตรวจทุก field หลัง expand preset หากชั้นใดไม่มีสิทธิ์ให้ reject ทั้ง patch ไม่ให้ import หรือ preset ยกระดับสิทธิ์ SystemDefaults, PlatformProfile, PerformancePreset และ UserGlobal เท่านั้นที่กำหนดขนาด pool ระดับ process ได้ แม้ Global ก็ข้าม capability หรือขอบความปลอดภัยไม่ได้ Folder/Document/Tool ใช้ค่าส่วนแบ่งที่อนุญาตและลดสิทธิ์ใช้ resource ได้ ห้ามปรับ pool จริงหรือจองงบซ้ำ

Resolver ส่ง `requested, effective, originScope, presetSource, constraint, epoch, activation` แยกกัน ใช้ read-only capability snapshot ที่ host ออกให้และ L1 allocator ร่วมทุกหน้าต่างใน process ใช้ reservation atomically โดยนับของเดิมที่ยังไม่คืนก่อนให้ lease ใหม่ ตัวอย่าง Document A และ B ขออย่างละ 4 GIF ภายใต้เพดานรวม 4 ต้องมี active รวมไม่เกิน 4 จัดลำดับด้วย active editor, visible area, distance, stable ID และใช้ poster สำหรับส่วนที่เหลือ การขาด lease ชั่วคราวเป็น runtime state ไม่เขียนทับ requested

### การตีความ jitterImpact ใน registry

|jitterImpact|affectsJitter|ตัวอย่างและวิธีใช้|
|---|---|---|
|direct-hot-path|true|งบ tick, input และ geometry ที่ใช้ระหว่างลาก ทดสอบ T0/T1 และ allocations|
|indirect|true|คิว, decoder, worker, WAL, cached motion และการกดดันหน่วยความจำ ทดสอบ T2/T5 และช่วงเปลี่ยน epoch|
|ui-only|false|การเลือกสีและลำดับตัวอักษรที่ลงค่าเป็น snapshot ก่อนแสดง ตรวจภาพและ accessibility|

ให้แสดงตัวกรองสามกลุ่มแยกใน Composer โดยคง affectsJitter สำหรับ client ที่อ่าน boolean เดิม `ui-only` ไม่ยกเว้นกฎห้าม reflow ทุก field ต้องมี jitterImpact ตรงตาราง `hotReloadable` เป็นเรื่องจังหวะ activation แยกจากความเสี่ยง jitter

```ts
type Handle<T> = number & { readonly type: T }
interface EffectiveConfig {
  readonly epoch: Epoch
  number(h: Handle<number>): number
  flag(h: Handle<boolean>): boolean
  code(h: Handle<EnumCode>): EnumCode
}
interface ConfigResolver {
  resolve(ctx: ScopePath, signal: AbortSignal): Promise<EffectiveConfig>
  explain(ctx: ScopePath, key: KeyId): Readonly<Provenance>
  preview(ctx: ScopePath, patch: Patch): CheckedDiff
  publish(ctx: ScopePath, patch: Patch, expected: Epoch): Promise<Receipt>
  reset(ctx: ScopePath, ids: readonly KeyId[], expected: Epoch): Promise<Receipt>
}
```

Build สร้าง opaque handles และ slot map จาก registry, แปลง enum/color เป็นเลขใน cold path, numeric เป็น Float64Array และ flag เป็น Uint8Array แยก hot read จาก map string และ explain อ่าน `frame.config.number(K.input.stylus.smoothingAlpha)` ด้วย index คงที่ O(1) ไม่มี object, allocation, closure, parse, logging หรือ tree walk เก็บ provenance ใน cold table คนละชุด double buffer และ retire epoch เก่าหลัง gesture/worker ปล่อย lease ทดสอบด้วย allocation trace บน 120/240 Hz และตรวจค่าอ่านเท่ากับ slow reference resolver ทุกชั้น

**ตัวอย่าง** default smoothingAlpha 0.45 → Global 0.55 → folder วิชา 0.60 → เอกสารไม่ตั้ง → Brush 0.70 ดังนั้น Brush ได้ 0.70 ปากกาหัวอื่น 0.60 รีเซ็ต Brush แล้วได้ 0.60 ถ้าย้ายเอกสารไป folder ที่ไม่ได้ตั้งค่าจะได้ 0.55 กลับมา ตรวจว่าไม่คัดลอก temporary override เข้า source เมื่อออกจาก Board

### แผนที่หมวดและอายุของค่า

|หมวด|knob ตัวอย่าง|ผลที่เห็นใน Composer|
|---|---|---|
|`runtime.limits`|maxIterations, maxFrameBudgetMs, maxQueueDepth, maxCacheBytes, maxRecursionDepth|ผู้ใช้ปรับขอบภายใน profile ที่อนุญาต การเปลี่ยนขนาด pool ต้องรอ drain|
|`input.stylus` และ `input.gestures`|pressureCurve, tiltCurve, palmRadiusPx, doubleTap, scrollSpeedMultiplier, inertia, deceleration, zoomEasing|กราฟเส้นทดสอบและปากกาที่ตรวจพบ แสดง unavailable เฉพาะ gesture ที่ไม่มีสัญญาณ|
|`render.pipeline`, `render.inkVisuals`, `render.media`|tileSizePx, dprCeiling, taperLength, pencilGrain, gifInkingPolicy|เทียบเส้นและ GIF แบบ live ในพื้นที่ตัวอย่าง พร้อมเวลา CPU ที่ใช้|
|`tools.ink`, `tools.eraser`, `tools.shape`, `tools.lasso`, `tools.text`|brushWidth, mode, triangleSimilarity, hitRadiusPx, equationAlignment|ตัวอย่างตามชนิด tool แยกขอบเขตของค่าเริ่มต้นจากวัตถุที่เลือก|
|`storage.persistence` และ `storage.import`|journalMaxWaitMs, activeStrokeJournalMode, maxManifestBytes|แสดงขอบการสูญเสียที่ยังไม่ยืนยัน และแยกข้อจำกัด importer ที่เอกสารเปลี่ยนเองไม่ได้|
|`workers.ai`, `workers.sync`, `workers.index`|ink2TexTimeoutMs, concurrency, batchOps, batchPages|แสดงผลต่อคิวและหน่วยความจำ|
|`ui.ux`, `ui.theme`, `ui.motion`|toolbarLayout, touchTargetPx, accent, surface, springDamping, durationMultiplier, reducedMotion|เห็น preview ทั้ง theme, scale, motion และ contrast ก่อนยืนยัน|
|`documents.page`, `documents.pdf`, `documents.board`, `documents.html`, `documents.note` และ `library.gallery`|flow, nearbyPages, referenceMode, previewDelayMs, paragraphSpacingPx, coverSizePx|แยกค่าเริ่มต้นของหน้าออกจากการแก้รูปแบบของหน้าที่มีอยู่|

`$defs.patch` ใช้ตรวจ object sparse ที่ map id ไปยัง value ก่อนส่งให้ resolver ส่วนรายการ `{id,value}` ต้องตรวจ key ซ้ำก่อนแปลงเป็น object การแก้ descriptor ใดต้องสร้าง patch schema และ typed handles ใหม่จาก registry ในขั้น build แล้วเทียบ hash ป้องกันสองแหล่งค่าแตกต่างกัน

## นโยบายคุมภาระและการบันทึก

`render.pipeline.adaptivePreset` เลือกหนึ่งในสามชุด ค่าทดลองอยู่ใน `adaptivePresets` ของ JSON ส่วน `performancePresets` กำหนดงบคนละแกน ค่าเริ่มต้น ink-first ใช้ adaptive และพักเฉพาะช่วง Hard กำหนดโหมดโดยแยกความหมายต่อไปนี้

|gifInkingPolicy|Normal|Soft|Hard ขณะลาก|
|---|---|---|---|
|always-play|native cadence|native cadence|native cadence ใน quota พร้อมบันทึกความเสี่ยง|
|adaptive|native cadence|ลดได้ถึง gifThrottleFps ยังเดินเวลา|ตาม frameBudgetOverrunAction โดย defer คงระดับ Soft, throttle คงการขยับ, pause ค้างเฟรม|
|pause-on-overrun|native cadence|native cadence|พักเมื่อเกิน hard จริง|
|always-pause|พักตามผู้ใช้เลือก|พัก|พัก|

- `render.media.maxConcurrentAnimatedGifsInViewport` จัดอันดับ lease จาก active, visible area, ระยะถึง focus แล้วตาม stable ID ให้คงเฟรมแทนเมื่อเกินจำนวน แยกเหตุผล offscreen, suspended, quota, user pause, soft และ hard ทุกครั้ง FPS ที่ throttle ใช้ min(ต้นฉบับ, ค่าเลือก) ไม่เพิ่ม FPS ต้นฉบับ
- `preemptBackgroundOnStylusDown` งดเริ่ม chunk ที่เลื่อนได้ระหว่างรับปากกาครั้งแรก หลังวัดแล้วยังอยู่ในงบให้ทำต่อได้ `pauseNonEssentialAnimationsWhileInking` อนุญาตพัก UI รองเมื่อ Hard เท่านั้น ค่า `resumeCooldownMsAfterPenUp` เริ่มจาก terminal ล่าสุดและใช้ hysteresis ตาม [Phase 3](03-vnext-nasa-architecture.md) โหมด reduced motion ของผู้ใช้มีผลต่อการเคลื่อนไหว UI โดยอิสระ
- ค่า ink-first / balanced / full-fidelity ต่างกันที่เวลาลดงานและวิธีตอบสนอง เงื่อนไขคุณภาพของ brush, UI และ PDF เท่าเดิมทุกโหมด ไม่ให้ preset เปลี่ยนขอบความปลอดภัยของ WAL หรือลดความคมขั้นสุดท้าย

### storage.persistence

|โหมด|กำหนดส่ง|สิ่งที่บังคับทุกโหมด|
|---|---|---|
|incremental-journal ค่าเริ่มต้น|min(lastDirty + 300 ms, firstDirty + 1000 ms) โดยใช้ค่าจาก registry|ถึงจำนวน op หรือ bytes, มี emergency, deadline ถึงก่อน ให้ส่งทันที|
|every-stroke|ทุก completed command ส่งทันที หนึ่ง stroke หนึ่ง atomic op|ไม่รอ preview และไม่ทำ synchronous save|
|defer-on-overrun|หน่วง debounce ปกติเมื่อเกินงบจนมี credit|ไม่เลื่อน hard max wait หรือ dirty cap|

`journalMaxDirtyBytes` เป็นเพดานของ batch ที่รอ dispatch เมื่อถึงขอบให้ส่งทันที ถ้าเพิ่ม op แล้วจะเกินให้ส่ง batch เดิมก่อน กรณี op เดียวใหญ่กว่าให้ bypass การรวม batch และส่งแบบ bounded chunks ทันที จำนวน byte ของ op คิดรวมทุก chunk, header และ metadata ไม่ใช้ขนาดหลังบีบอัดมาหลบเพดาน `maxStrokePayloadBytes` ชุดเริ่มต้นอนุญาตเส้นเดียว 7 MiB เมื่อส่วนจุดจริงสูงสุด 6 MiB ค่า `strokeChunkBytes` เริ่ม 64 KiB ของ payload ต่อ message จำกัดตาม credit จริงและ maxIpcBytes ลบ envelope เฉพาะ host channel ห้ามนำ maxIpcBytes ไปตีความว่าเป็นขนาดของทั้งเส้น เส้นที่เกิน cap แบบกู้ไม่ได้ให้ปฏิเสธก่อนตอบ ACK และคงงานเดิมพร้อมทางเลือก export

ร่างแบบ long-stroke-draft ใช้ขอบเดียวกันต่อ chunk กับ limit จุดต่อ checkpoint แยก namespace ต่อ gesture เสมอ ดู [transaction และ cancellation](03-vnext-nasa-architecture.md) เวลา ACK ของ draft ไม่เปลี่ยน firstDirty ของ WAL

1000 ms เป็นเพดานเริ่มส่งที่ตั้งต้นและขอบสูงสุดของนโยบายนี้ ขณะมีงาน in-flight ให้แยกชุดถัดไปและนับเวลาชุดใหม่จาก op แรก การเขียนที่ยังไม่ตอบรับต้องนับรวมใน backpressure ไม่เริ่มนาฬิกาใหม่เมื่อ retry เก็บ dispatch drift กับ ACK latency แยกกัน OS freeze อาจทำให้เกินกำหนดจริง จัดเป็นการพลาด deadline ที่ต้องรายงาน ตรวจ hidden, pagehide, เปลี่ยนเอกสาร และ close ทุกโหมด

`activeStrokeJournalMode` ใช้ completed-only เป็นค่าเริ่มต้น ตลอด pointermove ต้องไม่มี draft write หากเลือก long-stroke-draft ให้ขอ checkpoint เมื่อถึง longStrokeCheckpointMs (เริ่ม 3000 ms) ต่อรอบส่งไม่เกิน longStrokeCheckpointMaxPoints ด้วย chunk transfer แยกจาก WAL มี slot เดียวต่อ doc รายงานช่วงที่กู้ได้เมื่อ backlog เต็ม ห้ามตัดเส้นจริง เมื่อ cancel, palm rejection, เปลี่ยนเป็นสองนิ้วหรือ shape ให้ invalidate และลบทันที เมื่อ up ให้เขียน op เดียวและล้าง slot ใน transaction เดียวกัน

### ขอบข้ามหมวดที่ต้องตรวจ

กฎต่อไปนี้เป็น semantic pass บังคับหลังตรวจ Draft 2020-12 ทั้ง initial load, import, preset, reset และ publish ตรวจบน effective snapshot หลังรวมทุกชั้น แต่ก่อนขอทรัพยากร ทดสอบซ้ำเมื่อ capability เปลี่ยน ค่าผิดกฎให้คืน error code, id ที่เกี่ยวข้อง และ origin ของค่าชนกัน คง epoch ล่าสุดที่ใช้ได้ ไม่รับบางส่วน

|รหัส|กฎ validation และกรณีทดสอบ|
|---|---|
|SCOPE_DENIED|ตรวจ ID ที่รู้จัก ลำดับ scope และสิทธิ์ทุกชั้น ห้าม Document เพิ่ม maxWorkers หรือ maxMediaPlanes ทดสอบ preset แฝง key ที่ห้าม|
|BUDGET_INVALID|`recoveryRatio < softRatio < 1`, `hotSliceMs < 4`, `hotSliceMs + warmSliceMs ≤ maxFrameBudgetMs` และ `workerChunkMs ≤ maxFrameBudgetMs` งบจอจริงใช้สูตร B/H/W ใน 03 ค่า B ที่ลดลงตามจอทำให้ clamp grant โดยไม่ rewrite preference ตรวจ 120/144/165/240 Hz และ 240 samples/s ที่จอ 120 Hz|
|GEOMETRY_INVALID|`zoomMinPct < zoomMaxPct`, `zoomStepPct ≤ zoomMaxPct − zoomMinPct`, `pinchSlopPx ≥ dragSlopPx` และ brushWidth ≥ 0.1 หน่วยเอกสาร|
|TILE_NOT_POWER_OF_TWO|`tileSizePx` ต้องเป็น safe integer บวกและ `(n & (n − 1)) = 0` ภายในช่วง schema ใช้ checked arithmetic ทดสอบ 128, 256, 512, 1024 ผ่าน ส่วน 384 ผ่าน range กับ step แต่ต้อง reject|
|MEDIA_BUDGET|`maxDirtyTilesPerTick ≤ maxQueueDepth`, `maxConcurrentAnimatedGifsInViewport ≤ maxMediaPlanes`, `maxStaticInkRuns ≥ maxConcurrentAnimatedGifsInViewport + 1` และ `maxDecodedBytes ≤ maxCacheBytes` จองคู่ tile เก่า/ใหม่และ staging ก่อน swap คำนวณ pixel bytes และจำนวน backing ตาม 03 เมื่อ quota ไม่พอให้ลด admission ไม่ข้าม cap|
|WAL_WAIT_ORDER|`journalMaxWaitMs ≥ journalFlushDebounceMs` ตัวอย่าง 100/300 reject, 300/300 ผ่าน, 1000/300 ผ่าน กำหนดเวลา firstDirty ไม่เริ่มใหม่ระหว่าง retry|
|WAL_CAPACITY|`journalMaxDirtyBytes ≤ maxQueueBytes`, `journalMaxDirtyOps ≤ maxQueueDepth`, `compactionThresholdOps + journalMaxDirtyOps ≤ maxJournalRecoveryOps`, `longStrokeCheckpointMaxPoints ≤ maxPointsPerStroke`, `strokeChunkBytes ≤ maxStrokePayloadBytes` และ `maxPointsPerStroke × pointStrideBytes ≤ maxStrokePayloadBytes` ใช้ stride ของรูปแบบจริง ตรวจ header และ metadata ก่อน append แต่ละครั้ง ไม่จำเป็นต้องให้ op เล็กกว่า dirty cap|
|CHUNK_CAPACITY|payload ต่อรอบ ≤ min(strokeChunkBytes, queue credit ลบ header, จำนวนจุดที่เหลือ × stride เมื่อส่ง point block) หากผ่าน host ให้จำกัดด้วย maxIpcBytes ลบ header เพิ่ม ปัดลงเป็นจำนวนจุดเต็ม (64 KiB ต่อก้อนเก็บได้ 2730 จุดที่ stride 24 bytes) หากไม่มี credit ให้คืนเวลา ถ้าเพดานถาวรส่งแม้แต่หนึ่งจุดไม่ได้ให้ reject|
|WORKER_LIMIT|`concurrency ≤ maxWorkers − reservedStorageWorkers`, `retryBaseMs ≤ retryCeilingMs` และ maxIterations เป็นขอบต่อ slice ถึงขอบให้คืน cursor ภายใต้ maxCursorsPerJob|
|CAPABILITY|หาก penOnly=auto เมื่อไม่มีปากกาให้ effective=off และแสดงสาเหตุ กรณีบังคับใช้ปุ่มหรือ backend ที่ไม่รองรับให้ปิด binding หรือใช้ fallback ที่ทดสอบแล้วพร้อมสถานะ degraded เท่านั้น ห้ามอ้างว่าสามารถใช้ vendor gesture ได้เมื่อไม่มีสัญญาณ|

wire format, mathematical identity และหน่วยคงที่มาจาก typed definitions ที่ read-only ไม่ให้ผู้ใช้ปรับผ่าน UI เกณฑ์เปรียบเทียบอยู่ใน versioned harness แยกจาก app settings

### การยืนยัน patch ที่ต้องรอ drain

1. ถ้า patch มี `hotReloadable=false` แม้หนึ่งรายการ ให้เก็บ pending patch ทั้งชุดพร้อม expectedEpoch โดยยังคง effective เดิม แสดง “รอใช้งานเมื่อบันทึกเสร็จ” พร้อม old → requested, สาเหตุ, จำนวน ACK ค้าง และปุ่มยกเลิก ห้ามใช้ field ที่เป็น true ล่วงหน้าในชุดเดียวกัน
2. หยุดรับงานรองใหม่ รอ gesture terminal, ส่ง WAL ที่ถึงกำหนด, รับ ACK/จัดการข้อผิดพลาด และคืน lease หรือ GPU fence ที่เกี่ยวข้อง ห้ามทิ้งงานเขียนเพื่อให้ drain เสร็จ แล้วตรวจ epoch, scope และ capability อีกครั้ง ถ้า stale ให้แสดง diff และขอ rebase
3. จอง pool ใหม่ก่อนสลับแบบ atomic ที่ขอบเฟรม ส่ง Applied พร้อม epoch หลัง publish สำเร็จเท่านั้น หาก timeout, quota หรือ host ปฏิเสธให้คง effective เดิมและเปิด Retry/Cancel เมื่อเปิดแอปใหม่ต้อง revalidate pending ก่อนใช้เสมอ

## Config Composer

```text
Settings   /   Input  /  Stylus                  Scope   [Folder · Physics ▾]
Search settings…       Inherited      Overridden     Affects frame time
Smoothing              Effective 0.60             From Physics
Global 0.55    →    Physics 0.60    →    Document inherits
[Override here]      [Reset to inherited]          [Try on sample]
Changes  1 field       Applies next stroke         [Cancel] [Apply]
```

Desktop/tablet ใช้หมวดซ้ายและ inspector ขวา จอเล็กเลือกหมวดแล้วเปิดหน้าเดียว เลือก Global, Folder, Document หรือ Tool ก่อนค้นหรือเลือกจาก category tree แสดง switch เฉพาะค่าที่ override ได้ มี inherited badge, แหล่งค่า, requested/effective, ขอบและหน่วย, ผลต่อ jitter, เหตุผลถูกจำกัดและจังหวะมีผล เครื่องมือรูปทรงเป็นรายการยาวค้นได้ สีใช้ถาดเดียวกับ Canvas และปรับ swatch ได้ ลองค่าใน isolated preview ที่ใช้ config fork และผ่าน scheduler ยืนยันครั้งเดียวด้วย expectedEpoch ถ้ามีการแก้พร้อมกันแสดง diff ก่อน rebase ให้ Undo patch ได้ ปิด modal แล้วคืน focus ไม่ให้ input ทะลุ

**ตรวจรับ** ตรวจ registry ด้วย validator ที่อ่าน Draft 2020-12 แล้วทำ semantic pass แยกกัน ทดสอบทุกชนิดด้วยค่าขอบ ผิด step, ผิด scope, ancestor cycle, profile เปลี่ยนกลาง stroke, rollback epoch เก่า, 3×3 preset, 4 GIF policies, 3 persistence modes × 2 draft modes และ lease เก่าหลังปิด view ต้องตรวจทุกรุ่นของ schema ก่อน migration ลง registry ใหม่
