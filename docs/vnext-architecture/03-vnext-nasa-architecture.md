# 03 · Lecture Atlas 1.x Prometheus — สัญญาสถาปัตยกรรม

[Brief ฉบับที่ 3](planning-brief_3_2.md) · [M0 Runbook](M0-runbook.md) · [หลักฐาน v0.4.49](01-current-architecture-audit.md) · [งานภาพ](02-competitor-teardown-and-feature-matrix.md) · [ค่าควบคุม](04-config-cascade-spec.md) · [การตรวจรับ](05-benchmark-assets-and-migration-roadmap.md)

สถานะ **ข้อกำหนดก่อนพัฒนา** หลักการจำกัดเวลาและขนาดนำแนวคิดจาก [Power of Ten](https://spinroot.com/gerard/pdf/Power_of_Ten.pdf#page=1) มาปรับกับ WebView การจัดสรรโดย browser, GC, GPU driver และ OS ไม่มี hard real-time guarantee แยกเพดานที่ควบคุมด้วยโค้ดได้จาก SLO ที่ต้องวัดจริง เป้าหมายสูงสุดคือปลายเส้นตามมือ คุณภาพภาพสม่ำเสมอ และข้อมูลที่ตอบรับแล้วกู้คืนได้

## กฎที่บังคับตั้งแต่ M1

1. ใช้ TypeScript strict + ES modules สร้าง graph ที่ composition root เท่านั้น constructor รับ interface และ scope ห้าม service locator, shared mutable singleton, window.lecture*, import ข้าม feature และ side effects ตอน import
2. ค่าเชิงพฤติกรรมทุกตัวมาจาก typed config มีหน่วย เหตุผล ขอบและ fallback รวม epsilon, pressure curve, CSS token, timeout และ worker slice ห้าม literal รวม 0/1 ใน logic ใช้ named identities และ protocol constants ที่ generate จาก registry แบบ read-only แยกจาก knob ที่ปรับได้
3. ทุก loop มีเพดานจำนวนรอบและ checkpoint เวลา ทุก queue มีทั้งจำนวนและ byte cap ทุกคำขอมี deadline, cancellation, generation และ owner กำหนดการตอบเมื่อเต็มก่อนต่อเข้าระบบ ห้าม recursion ใน runtime ใช้ stack ที่มีขอบแทน
4. งานเขียนและ serialization อยู่ใน Worker ทุกครั้ง UI ไม่อ่าน/เขียน localStorage แม้ตอนปิด อ่าน state จาก snapshot เท่านั้น การแจ้ง saved ต้องมี receipt หลัง transaction complete และระบุระดับ durability ของ backend
5. ผลภาพและความรู้สึกเป็นเกณฑ์บังคับเท่ากับเวลาเฟรม ห้ามผ่านด้วยการตัด pressure, taper, texture หรือหยุด GIF ทั้งที่ยังอยู่ในงบ

## หกชั้นและเจ้าของข้อมูล

```mermaid
flowchart TB
  Root[Composition root] -.binds ports.-> K
  UI[L5 Shell / immutable selectors] -->|intent| Bus
  UI -->|snapshot| Read[Read model]
  Mods[L4 Document modules] -->|commands and facts| Bus
  Mods -->|scene contract| Scene[L3 Scene / ink / tile owner]
  Scene -->|dirty ranges| Bus[L2 FSM / command and event contracts]
  Bus --> K[L1 Scheduler / scopes / config handles]
  K --> Host[L0 Typed host ports]
  K --> Pool[Cold workers]
  Pool --> Store[(Single transactional source)]
  Bus -.committed projections.-> Read
```

ลูกศรทึบคือการใช้ contract เส้นประคือการประกอบหรือส่งข้อมูล ไม่อนุญาตให้ L2 import concrete L3/L4 แม้ต้องเรียก reducer ให้ root ส่ง handler table เข้า bus แบบคงที่ แยก type package ที่ไม่มี side effects ออกจาก implementation

|ชั้น|เป็นเจ้าของ|รับและส่ง|สิ่งที่ห้าม|
|---|---|---|---|
|L0|Kotlin WebView, C# WebView2, Web dev และ capability handshake|pen packet, file token, clipboard, output, clock, lifecycle, hardware samples|ส่ง path ดิบให้ HTML หรือให้ host ตีความคำสั่งแก้เอกสาร|
|L1|clock, Scheduler, budget, scope tree, ConfigResolver, buffer pool, worker transports|run slice, cancel, pressure, completion|รู้จัก DOM ของเครื่องมือและชนิดเอกสาร|
|L2|input router, FSM, schema, validators, dispatcher, sequence/receipt และ projection contract|typed intent → command → fact|วาดรูป เรียก timer เอง หรืออ่านไฟล์|
|L3|geometry, R-tree, transient samples, camera, tile atlas, compositor|read-only scene delta, hit result, dirty region, frame stats|บันทึกโดยตรงหรือเลือกนโยบาย UI|
|L4|กฎของแต่ละเอกสารและ adapter เข้าสู่ writer ผ่าน port|register reducers, export, derived jobs|เข้าถึง field ของ module อื่น|
|L5|selection presentation, keyboard focus, modal, toolbar, accessibility|render selector และส่ง intent|แก้ model, คำนวณ revision, จัดคิว persistence|

**เส้นทางคำสั่งเมื่อยังไม่ได้ ACK** L4 เป็นเจ้าของ pure reducer ส่วน L2 เป็นเจ้าของลำดับคำสั่งต่อเอกสารและตาราง pending ตาม opId ให้ Storage Worker เป็นผู้เดียวที่ออก committed revision L5 อ่าน projection = committed + pending ที่ยังไม่ถูกรวมผ่าน selector เท่านั้น เมื่อ ACK สลับลำดับให้เก็บ receipt ตาม opId และเลื่อน head เมื่อ prefix ครบใน tick เดียวกับการเอา overlay ที่ตรงกันออก ห้ามวาดซ้ำหรือประกาศ saved ขณะยังมี pending ทดสอบ A, B → หน่วง ACK ของ A → รับ B ซ้ำ → A แล้วตรวจว่ามีสองเส้น สองคำสั่งและ Undo ได้ตามลำดับ หาก A ถูกปฏิเสธให้หยุด chain ของ B ส่งสถานะ conflict แทนการเปลี่ยน base เอง

### L0 · แยกความสามารถเครื่องออกจากความหมายของท่าทาง

```ts
type HostOp = 'capabilities' | 'pen' | 'clipboard.read' | 'clipboard.write'
  | 'asset.open' | 'asset.chunk' | 'asset.close' | 'file.export' | 'print'
  | 'clock.sync' | 'metrics' | 'suspend' | 'resume' | 'close.request' | 'cancel'
type Packet<K extends HostOp> = Readonly<{
  protocol: ProtocolId, session: SessionId, seq: Sequence, requestId: RequestId,
  op: K, generation: Epoch, deadline: MonoTime, payload: PayloadByOp[K]
}>
interface Host {
  request<K extends HostOp>(p: Packet<K>, signal: AbortSignal): Promise<ResultByOp[K]>
  subscribe<K extends HostOp>(op: K, fn: Sink<K>, scope: Scope): Disposable
}
```

อนุญาตเฉพาะ origin ของ shell และ top frame ที่ host สร้าง ตรวจ version, session, seq, byte cap, MIME และ capability ทุกครั้ง ปฏิเสธ packet ซ้ำ/เก่า ส่ง error ชนิด unsupported, denied, malformed, stale, timeout หรือ unavailable ห้าม eval payload แปลงเวลา host กับ performance clock ด้วย request/reply และบันทึก uncertainty เมื่อลำดับซ้ำระหว่าง DOM กับ native ให้เลือก primary stream ที่ประกาศไว้ต่อ pointer และผูก physical ID เมื่อมี ไม่ dedupe ด้วยระยะเวลาอย่างเดียว

Android รายงาน pressure range, tilt, hover, inverted, eraser/button, palm และ vendor gesture แยกบิต double tap/squeeze/slide ใช้เมื่อ bridge ยืนยัน event ได้เท่านั้น ไม่มี SDK ให้แสดง unavailable และคงปุ่มบนจอ Windows ตรวจ pen/mouse, Clipboard image/text และการพิมพ์ Web dev ใช้ feature probes และ mock ที่ติดป้าย synthetic ทุก host มี back/close handshake รองรับ timeout และสถานะยังไม่บันทึก

## L1 · กำหนดงบจากเวลาแสดงผลจริง

ใช้ display mode ที่ยืนยันโดย host หรือ calibration ตอน idle แยกจากช่วงวัด ห้ามเปลี่ยน refreshHz ตามเฟรมที่ตกหรือความถี่ sample ปากกา โหมด 240 samples/s บนจอ 120 Hz ยังใช้ T ของ 120 Hz เมื่อเปลี่ยนจอ, VRR mode, resume หรือ capability epoch ให้ปิด segment เก่าและคำนวณใหม่ก่อนรับ frame ถัดไป หากยืนยัน mode ไม่ได้ให้ใช้ profile สำรองที่มีป้าย unverified และงดตัดสิน hardware

```text
T = msPerSecond / refreshHz
B = max(0, min(maxFrameBudgetMs, T - compositorReserveMs))
H = min(hotSliceMs, B)
W = min(warmSliceMs, max(0, B - H))
remaining(now) = max(0, frameStart + B - now)
hotGrant(now)  = min(max(0, H - hotSpent), remaining(now))
warmGrant(now) = min(max(0, W - warmSpent), remaining(now))  // before reclaim
```

hotSpent และ warmSpent เริ่มที่ศูนย์ครั้งเดียวต่อ frame แล้วสะสมเวลาทุก chunk ของ lane นั้น H และ W เป็นเพดานที่แบ่งในงบเดียวกับ dispatch, input และ submit จับเวลา wall จากต้น tick ไม่เริ่มนับใหม่เมื่อเปลี่ยน lane นับ overhead จริงใน remaining และตรวจ deadline ก่อนเริ่ม chunk เสมอ เมื่อ B หมดให้เลื่อน Warm/Cold คง input admission แบบมีขอบและ urgent WAL หาก B เป็นศูนย์ให้ปฏิเสธ profile ที่ใช้ไม่ได้และแจ้ง degraded ห้ามเร่งนำงานค้างมารวม tick ถัดไป

|Hz จริง|T ms|B ms|H ms|W ms|เหลือหลัง H และ W ก่อน overhead ms|
|---:|---:|---:|---:|---:|---:|
|120|8.333|7.000|3.500|2.000|1.500|
|144|6.944|5.744|3.500|2.000|0.244|
|165|6.061|4.861|3.500|1.361|0.000|
|240|4.167|2.967|2.967|0.000|0.000|

ตัวอย่างจากค่าเริ่มต้น 7/1.2/3.5/2 ms คำนวณด้วยค่าจริงก่อนปัดแสดง เมื่อ W เป็นศูนย์หรือมีงานรอจนถึง starvationMs ใช้เฉพาะ Hot ที่คืนเวลาแล้ว ให้ Warm ยืมเพิ่มได้ไม่เกิน min(max(0, H − hotSpent), max(0, warmSliceMs − warmSpent), remaining) ใน safe tick ที่ไม่มี input รอและไม่อยู่ Hard ไม่บังคับแบ่งเวลาปากกา เก็บสาเหตุ starvation ให้ตรวจซ้ำ

|Lane|ลำดับและข้อมูลที่ย้าย|เงื่อนไขคืนเวลา|
|---|---|---|
|Hot|drain ตัวอย่างจริง, predict tail, ฉายหมึกสดและ transform กล้อง อ่าน handle O(1)|CPU/frame **ต่ำกว่า 4 ms** บน Android ระดับกลาง ตั้งเพดานให้ต่ำกว่า min(B,4 ms) รับ input ต่อได้แม้ Warm ค้าง|
|Warm|validate, seal stroke, shadow projection, index delta, handles, ส่ง tile ที่ใกล้ที่สุด, selectors|ใช้ warmGrant(now) หรือใช้เวลาที่คืนตามกฎด้านบน แยกงานเป็น cursor ค้างไว้ ห้ามรอ worker|
|Cold|WAL, compact, thumbnail, PDF decode, OCR/Ink2TeX, search และ sync|ทำใน worker เท่านั้น คุม concurrency/chunk/bytes มี dedicated storage slot ที่งานภาพหรือ AI แย่งไม่ได้|

**วงรอบ** ขณะว่างไม่มี continuous polling ตัว Scheduler เดียวเป็นเจ้าของ rAF และ deadline timer เหตุการณ์แรกจอง tick เดียว รับ pointer เข้าบัฟเฟอร์ทันที รันกรอบนี้จาก monotonic clock

```text
wake(event) -> append bounded input or mark dirty or send urgent writer request
frame(t)   -> latch config epoch and last frame telemetry
           -> take real samples until hot deadline or point cap
           -> replace speculative tail, submit live layer and camera
           -> dispatch any due WAL regardless of visual pressure
           -> advance warm cursors within remaining CPU budget
           -> admit cold chunks by priority, credit, deadline and free bytes
           -> publish bounded counters, schedule next frame only if needed
reply(job) -> check owner, generation, source revision and config epoch
           -> present on next tick or release transferred resource
```

ใช้ earliest deadline สำหรับ WAL และ input แยกกัน งานรองใช้ round robin ถ่วงด้วยอายุ เพิ่ม credit ถึงเพดานเมื่อโดนเลื่อน ให้หนึ่ง chunk ในเฟรมปลอดภัยก่อนรับงานใหม่ เมื่อเกิน starvationMs ให้ส่งสถานะ delayed และหยุด admission งานซ้ำ ห้ามขโมยเวลา Hot เมื่อมี pen down ส่งสัญญาณ preempt ให้ worker คืนเมื่อจบ chunk บล็อกไม่ได้กลาง native decode จึงต้องจำกัด byte และแยก pool การคืนเวลาไม่ยกเลิกการเขียน WAL

### Adaptive policy ระหว่างเขียน

ตัดสินด้วยเวลาที่ใช้จริงเท่านั้น ลำดับความสำคัญคือ Hard → Soft → Recover → Normal สัญญาณจาก thread trace ใช้ `mainCpuMs` ต่อ frame แยก `hotCpuMs` กับ `hotElapsedMs` ที่รวม preemption ได้ หากไม่มี CPU trace ให้ใช้เวลางาน main ที่จับเองเป็น proxy สำหรับ Soft เท่านั้น ห้ามป้อนค่า proxy ลงช่อง CPU

- Soft เมื่อค่าสูงสุดของ main work/B และ GPU busy/T ที่วัดได้ถึง softRatio ต่อเนื่อง softFrames ไม่ใช้ระยะห่าง present ปกติเป็น utilization ที่ 120 Hz soft เริ่ม 5.6 ms ต่างจาก H+W เพียง 0.1 ms ห้ามถือว่าจองเวลาแล้วเท่ากับใช้จริง
- Hard เฉพาะ (ก) main CPU ที่ยืนยันเกิน B หรือมีงานของเฟรมที่เริ่มตามเวลาและยังทำไม่เสร็จ ณ deadline จริงของเฟรมนั้น หรือ (ข) compositor แจ้ง missed present ของ surface ที่มีงานค้างใน active segment ใช้ counter/vsync ID ก่อน หากมีเฉพาะเวลา present ที่เชื่อถือได้ ต้องมีช่องว่างอย่างน้อยหนึ่ง refresh slot ตามสูตร miss ใน 05 และเกิน T + clockToleranceMs ตัด idle, hidden, เปลี่ยนจอ และ intentional cadence ออก
- `callbackProxy` ใช้ตรวจ scheduling irregularity เท่านั้น callback 8.7 ms ที่ 120 Hz แม้เกิน 8.583 ms ก็ไม่ใช่หลักฐานพลาด present ไม่ให้เข้าหรือค้าง Hard จากสัญญาณนี้ บันทึก suspect แยก ถ้าไม่มีข้อมูล present ให้ใช้ deadline ที่วัดได้เท่านั้นและระบุ missing การตัดสิน optical แยกอีกชุด ดู [ข้อจำกัดของ rAF](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame)
- ส่ง `overrunReason, frameSource, activeLeaseCount, policyState, throttleMs, pauseMs` และ budget epoch ตามสัญญา 05 ทุก active tick รวมค่า 0 ที่วัดได้จริง กรณีทดสอบบังคับอยู่ใน [M0 Runbook](M0-runbook.md)

|สถานะ|กฎเข้าและออก|ink-first + adaptive|
|---|---|---|
|Normal|เริ่ม pen down ในงบ หรือฟื้นจนผ่าน hysteresis|ภาพและ GIF ที่ visible ใน quota เล่นตามต้นฉบับ ไม่มีการหยุดตามการแตะ เลื่อนเฉพาะการเริ่ม chunk หนักตาม preempt flag|
|Soft|สัดส่วนงานถึง softRatio ต่อเนื่อง softFrames และยังไม่เข้า Hard|ระงับ snapshot, preview, index, sync และลด GIF ตาม gifThrottleFps โดยยังเคลื่อนไหว|
|Hard|งานเกิน deadline ที่ยืนยันได้หรือ missed present ตามกฎข้างต้น|ขณะเขียนพัก GIF ค้างเฟรมล่าสุดกับ motion รองตามกฎด้านล่าง คง live ink และ journal|
|Recover|หลังยกปากการอ resumeCooldownMsAfterPenUp และมีเฟรมดีติดต่อกัน recoveryFrames ต่ำกว่า recoveryRatio|คืนทีละชั้นจากเฟรมเดิม ไม่ไล่ชดเชยเฟรมที่หาย ถ้าเกินซ้ำให้ถอยขั้น ยกเลิก cooldown เก่าเมื่อกดใหม่|

ลด Hard ไป Soft ได้เมื่อวัดฟื้นครบขณะยังเขียน แต่ค่าเริ่มต้นคง GIF ที่พักจน pen up และผ่าน cooldown เพื่อกันกะพริบ ใช้ `frameBudgetOverrunAction` เฉพาะตอน Hard เลือก defer, throttle หรือ pause ตาม preset, `pauseNonEssentialAnimationsWhileInking` อนุญาตพักเฉพาะ motion รองเมื่อ Hard ส่วน `gifInkingPolicy` เป็นตัวตัดสินท้ายสุด [ตารางค่าจริง](04-config-cascade-spec.md) กฎ offscreen, inactive, reduced motion และเพดานทรัพยากรมีผลก่อน ห้ามแตะคุณภาพเส้นเพื่อให้ผ่าน

## L2 · Intent, revision และอายุการทำงาน

```ts
type Command<T> = Readonly<{ opId: OpId, doc: DocId, base: Rev,
  actor: ActorId, type: OpKind, payload: T, undoGroup: GroupId }>
type Fact = Readonly<{ doc: DocId, opId: OpId, revision: Rev,
  kind: FactKind, changed: ChangeRef, sourceEpoch: Epoch }>
interface Kernel {
  dispatch<T>(c: Command<T>, scope: Scope): Promise<Receipt>
  observe(k: FactKind, consume: (e: Fact) => void, scope: Scope): Disposable
  select<T>(q: Selector<T>, scope: Scope): ReadonlySnapshot<T>
}
```

`Application → workspace → document → view → gesture/job` เป็นอายุซ้อนกัน abort จากลูกย้อนขึ้นเมื่อถอด view ปิด pointer capture, rAF ticket, object URL, decoder, bitmap และ IPC request ทุก subscription ผูก AbortSignal หรือ Disposable แบบ idempotent งานบันทึกรับโอน ownership ไปยัง workspace จนได้ ACK จึงไม่ถูก abort จาก view Dev/test ลงทะเบียน owner+stack และ fail ถ้าหลัง drain มี resource เกิน baseline

|สถานะ|เหตุการณ์และ guard|การกระทำและสถานะถัดไป|
|---|---|---|
|Idle|panel เปิด, typing ใน input หรือ HTML มี focus|ให้ owner ปัจจุบันรับเท่านั้น outside press ปิดชั้นบนและกิน compatibility click สำเร็จทั้งชุด|
|Idle|pen tip ที่ยอมรับ หรือ mouse primary|ตรวจ mapping และ tool → Inking, Erasing หรือ Selecting เก็บ pointer capture และ freeze config|
|Idle|touch ขณะ pen-only|เข้า Navigating ได้ ห้ามสร้าง ink และ lasso, palm ที่ถูก reject ไม่เลื่อน|
|PendingTouch|นิ้วที่สองก่อนยืนยันเส้น|ยกเลิก candidate และ draft → Navigating ถ้าแตะสั้นไม่ขยับครบเงื่อนไขให้ส่ง Undo หนึ่งครั้ง|
|Inking|move จริง/คาดการณ์|ประมวลจริงครั้งเดียว แทนที่ predicted tail และต่อ deadline hold เมื่อขยับเกิน slop|
|Inking|hold ครบและตรง shape tolerance|ล้าง draft → ShapePreview ถ้าขยับออกให้คืน freehand จากบัฟเฟอร์จริงภายใต้ generation ใหม่|
|Selecting|tap, drag เกิน slop, hold หรือเมาส์ขวา|เลือกจุดเดียว, ครอบ/ย้าย หรือเปิด context menu ตาม owner ห้ามเกิดหลายคำสั่ง|
|Inking / ShapePreview / Erasing / Transform|up จาก owner ที่ผ่าน validation|seal เป็นหนึ่ง command → PendingWrite → Idle สำหรับ input ถัดไป ไม่รอ I/O|
|ทุกสถานะที่ยังไม่ seal|cancel, lost capture, palm, ย้าย focus, ชนะโดย gesture อื่น|ยกเลิก preview, ล้าง draft, คืน capture และ terminal เพียงครั้งเดียว ไม่สร้าง history|

ให้ปากกาที่ valid ชนะฝ่ามือเสมอ การเปลี่ยนเป็น pinch ใช้เฉพาะ touch ที่ผ่าน policy หรือคำสั่งเปลี่ยน owner โดยเจตนา Ctrl+B, Delete, Backspace, Copy/Paste ต้องให้ text editor รับเมื่อมี caret หากไม่มีให้ผ่าน command router เพียงตัวเดียว Undo คือ inverse command ที่มี base ปัจจุบัน ไม่ถอย revision, redo invalid เมื่อเกิด branch ใหม่ ห้าม dispatch ซ้อนใน subscriber ให้นำเข้ารอบถัดไปด้วย causation ID, bounded hops และ dedupe


## L3 · เส้น พื้นผิว และความคมชัด

- เก็บ x/y/time-offset/pressure/tiltX/tiltY ใน Float32Array แยก pool และเวลาเริ่มแบบ float64 มี pointer flags, styleId, chunkId และ count ใช้พิกัดเอกสารและ origin ของ tile เพื่อรักษาความละเอียดที่ zoom สูง รับ coalesced ตามลำดับ ถ้าไม่มีใช้ parent event หากมีตรวจ sample ท้ายก่อนรวม parent ทิ้ง prediction ทุกครั้งที่ได้ของจริง เก็บ predicted tail ใน buffer คนละชุดห้ามเข้าการรู้จำ WAL หรือ Undo
- pressure ปรับตาม calibration ถ้าช่วงว่างใช้ fallbackPressure จาก config ทำ low-pass ตามเวลาแล้วหาความกว้างจาก pressureCurve, velocityThinning, tiltGain และ taperLength ในพิกัดเอกสาร ระยะสะสมกับ tangent ต่อข้าม chunk กำหนด seed texture ต่อ stroke ให้ replay เหมือน live ใช้ ball คงที่ nib กว้างตามมุม pencil มี grain brush มีปลายเรียว marker อยู่หลัง ink ห้ามเก็บเฉพาะภาพ raster
- ดัชนี R-tree เก็บ id, bounds ขยายตามหัวเส้นและ transform ทุก command dirty union ของกรอบเก่าและใหม่ บวก margin แบ่ง stroke ยาวตาม chunk ตรวจ intersection จริงเฉพาะ candidate คัด hit ตาม z-order ชน cap ให้พัก/ต่อด้วย cursor ห้ามตัดสินว่า “ไม่โดน” หากค้นไม่จบ
- Cache key ประกอบด้วย doc/page/layer/tile coordinate, scale bucket, DPR, content stamp เฉพาะ tile, style/theme epoch ยอมใช้ tile เดิมระหว่างขยาย รอผลคมที่ตรง stamp แล้วสลับทั้งบริเวณที่เห็น ไม่เคลียร์เป็นเฟรมเปล่า ยกเลิกผลเก่าและปิด bitmap เมื่อตก LRU รวม bytes ของ staging และ texture mirror ด้วย

```text
camera matrix shared by retained planes              front
  selection, handles, focus, accessible HUD       screen units
  live ink + disposable prediction                separate surface
  committed ink / objects / direct media          ordered z runs
  highlight masks                                 under writing
  PDF tiles                                      scale-aware
  paper + cached texture                          back
```

Media/GIF เป็น compositor surface แยกจากหมึก แบ่ง static runs รอบ media ตาม z ห้ามย้ายภาพทั้งหมดไปหน้าหรือหลังเพื่อประหยัด เมื่อเกิน plane cap เปลี่ยนเฉพาะรายการเกิน quota เป็น poster ตามลำดับความสำคัญของ viewport และแจ้งเหตุผล เก็บ highlighter ที่กำลังลากบน temporary plane ใต้ committed ink และ mask ยางลบใน layer ที่เกี่ยวข้อง Board ที่แสดง Canvas อ้างอิงใช้ poster แบบ versioned เสมอ GIF ที่วางตรงใน Board จึงเล่นได้ เมื่อเข้าแก้ source ย้าย active lease ไป editor และคืนเมื่อออก Hidden/offscreen ตัด decode และ release frame เก็บ poster เท่านั้น

**การนับ plane** `render.media.maxMediaPlanes` นับเฉพาะ media surfaces ที่ compositor ถือพร้อมกัน รวม spare surface ที่ใช้ระหว่าง swap หากมี ไม่รวม static ink runs, paper, PDF, live overlay และ HUD กำหนด `render.pipeline.maxStaticInkRuns` แยกสำหรับช่วง ink ที่คั่น media ให้ n media มีได้สูงสุด n+1 runs เช่น 4 GIF แทรกกับ 5 runs ใช้ media 4 ไม่ใช่ 9 ใช้ poster ที่ flatten ลง run ตรง z เดิมเมื่อไม่มี lease ถ้าจอง surface หรือ bytes เพิ่มเพื่อ swap ไม่ได้ให้คงชุดเก่า เลื่อนงาน หรือเปลี่ยนเฉพาะรายการลำดับท้ายเป็น poster แล้วรวม run ติดกัน ห้ามสลับลำดับจริงเพื่อผ่านเพดาน ค่า default เฉพาะ active GIF 4, media 8, static runs 9

**บัญชีหน่วยความจำ T2** L3 ถือ ledger ร่วมทุก view ใน process แต่ละ backing allocation มี id, generation, owner, bytes, stage, asset และ fence โอน ownership แล้วเปลี่ยน stage โดยไม่เพิ่มยอด alias ที่ชี้ allocation เดียวกัน การ copy หรือ upload ที่ทำให้มีสอง backing ต้องจองทั้งคู่ก่อนเริ่ม ตรวจ peak ที่เวลาเดียวกัน ห้ามรวม peak ต่างเวลา หากไม่ทราบ resident GPU ให้รายงาน estimate แยกจาก counter และนับ reservation แบบเผื่อไว้

|stage|เจ้าของและเงื่อนไขปล่อย|
|---|---|
|source|Asset store อ่านเฉพาะช่วง compressed bytes ที่อยู่ในหน่วยความจำ ปล่อยเมื่อ decoder รับโอน ไม่รวมไฟล์บนดิสก์|
|decodedCPU|worker ถือ pixels, prior/disposal และ scratch ก่อนโอน รวมภาพนิ่งที่ decode เป็น tile กับ GIF ใช้ maxDecodedBytes ร่วมกัน|
|transfer|IPC queue ถือ buffer หลัง detach จน receiver รับ ยังคง reserve quota ของ decoded frame จนเลิกใช้ backing จริง|
|staging|renderer ถือ upload buffer และ pending swap ที่ยังไม่อยู่ GPU ปล่อยเมื่อ transfer/fence เสร็จ|
|gpu|compositor ถือ texture, retained ink, target เก่าและใหม่ขณะ swap ปล่อยชุดเก่าหลัง present fence เท่านั้น รวม mip และ padding ที่ทราบ|

ทุก stage อยู่ใน `runtime.limits.maxCacheBytes` ของ scene (128 MiB ตั้งต้น) ใช้ขอบ decoded 32 MiB และขอบ GPU ตาม capability เป็นข้อจำกัดย่อย ห้ามบวก quota เป็นสิทธิ์เพิ่ม แยก heap/AI/history/WAL และ process footprint ออกจาก ledger นี้ วัดจริงแยกตาม 05 การ decode รูป 4096×3072 RGBA8 เต็มขนาดใช้ 48 MiB จึงต้อง decode แบบลดขนาดหรือแบ่งเขตตั้งแต่ต้น ห้าม decode เต็มก่อนย่อ หากทำไม่ได้ใช้ preview ที่มีและแจ้ง degradation GIF 4 ตัว × 320×240 × 60 เฟรมจะกิน 70.31 MiB เมื่อเก็บทุกเฟรม ให้ใช้ streaming ring ไม่เกิน `gifFrameSlotsPerLease` รวม prior/disposal และ pending ต่อ lease (เริ่ม 3 เฟรม รวม 3.52 MiB เฉพาะ pixels ของ 4 ตัว) ต้องตรวจ oversubscription ตอน resize, cross-view และ context loss ก่อนนำภาพขึ้นจอ

**ขั้นคุม GIF** native animated img คุมเวลาเฟรมแบบแม่นยำไม่ได้ ใช้ worker decoder ที่ตรวจ capability ได้ มี timeline ต่อ asset, disposal mode, composited prior frame, latest-ready slot และ presentation timestamps ลด FPS โดยข้ามการนำเสนอโดยไม่ข้าม dependency ของเฟรม ถอดรหัสไม่ทันให้คงภาพล่าสุด ห้ามวนไล่ backlog หากไม่มี decoder แบบควบคุมได้ให้ใช้ decoder สำรองที่ทดสอบแล้วหรือ poster พร้อมสถานะ degraded และไม่ให้ผ่าน M2 สำหรับ profile ที่บังคับ GIF

**กฎงานภาพ** ทุก transition/effect ของ shell ใช้ GPU compositor ผ่าน transform/opacity กับชั้นที่ cache ก่อน gesture เท่านั้น ห้าม animate layout, filter blur, box-shadow หรือ paint ทุกเฟรม ห้ามอ่าน layout หลังเขียน style ใน Hot วัด geometry ล่วงหน้าที่ mount/resize สร้าง glass แบบพื้นผิว cached และ matte ที่ contrast ผ่านก่อนใช้ หากตรวจ trace พบ layout หรือไม่ได้ composite ให้เลือกภาพนิ่งคมพร้อมบันทึก failure ของ motion gate การทา tile หมึกจริงและการถอดรหัสเป็นงานสร้างเนื้อหา แยกจาก UI effect

เลือก worker Canvas2D + transferable tiles เป็น baseline เปรียบ WebGL2 สำหรับ batch blend บนเครื่องจริงก่อนเปิด ใช้ WebGPU เป็น backend ทางเลือกที่ต้องทดสอบ driver, memory, loss และ fallback เปลี่ยน backend ด้วย scene เดียว เมื่อ context loss คง snapshot, เก็บ vector ต่อได้ภายในเพดาน แล้วสร้างเฉพาะ visible tile หากไม่มี worker raster ให้ลดพื้นที่ต่อ slice ใน Warm และแจ้ง degraded ห้ามย้อนกลับไป replay ทั้งหน้าใน pointer callback

## L4 และ L5 · ขอบเขตการทำงาน

|Module|คำสั่งที่เป็นเจ้าของ → ผลที่เผยแพร่|สิ่งที่ถอดเมื่อปิด|
|---|---|---|
|CanvasModule|append stroke, edit text, change layer, add page → page patch และ dirty bounds|gesture, capture, live buffer|
|PdfModule|import pages, annotate, export → page geometry, annotation revision|decode tickets, bitmap, print spool handle|
|NoteModule|edit range และ mark tag → normalized text patch|IME composition, history group|
|HtmlModule|edit source และ start isolated session → source revision, static poster|sandbox, message route, network lease|
|BoardModule|place ref, transform, connect, focus → graph delta และ active lease|visible card pool, observer, back stack frame|
|LibraryModule|rename, folder move, trash/restore, import → path/tag projection|query cursor, drag ghost|
|RecognitionModule|request OCR/formula ตาม selection hash → candidate ที่ยังไม่แก้ document|timeout, model lease, stale candidate|
|SyncModule|push/pull by base, retry → receipt หรือ conflict|network lease และ backoff ticket|

UI เห็น selector เฉพาะส่วนที่เปลี่ยน ใช้ app shell, toolbar, page settings, modal และการคืน focus ร่วมกัน เลือก tool ครั้งแรก กดซ้ำเปิด properties, tap นอก modal ปิดและกันทะลุ, แตะด้ามตาม mapping ที่รองรับ, ขนาด handle คงที่ในหน่วยหน้าจอ, แถบสีร่วมและ scrub ตาม tick แยก title/body/metadata ใช้ฟอนต์ที่รองรับไทยและ CJK, vector icon และระยะห่างตาม theme เลือกปกโดยรักษา crop anchor ปรับ reduced motion ตาม OS

**การอ้างเอกสาร** ref เก็บ target ID, page, view mode, rotation และ revision hint ใช้ derived preview ที่ตรง revision หรือแสดงฉบับก่อนหน้าพร้อมสถานะ pending เปิดหน้าที่มี cache ห้าม compile ซ้ำเอง กรณี miss ส่ง repair job หนึ่งรายการต่อ key ตรวจ cycle ด้วย visited set และ maxRecursionDepth คืน link card เมื่อถึงเพดาน Jump/back เก็บ camera, focus และ page เมื่อเข้าแก้ให้เช่า editor เดียว HTML ใน iframe sandbox แยก origin และ CSP จำกัดทรัพยากร ห้ามส่ง host bridge หรือ storage token เข้าเฟรม ปิด session เมื่อออก เลือกเปิด network ตามสิทธิ์อย่างชัดเจน

## Storage Worker · การตอบรับและการกู้คืน

เลือก [IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Using_IndexedDB) ฐานเดียวต่อ workspace เป็น authority รุ่นแรก ทุกธุรกรรมที่สำคัญขอ [durability ที่เข้มที่สุดซึ่งรองรับ](https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction/durability) บันทึก capability และรอ transaction complete ก่อน receipt ทดสอบ kill จริง เพราะ browser shutdown อาจยุติงาน pending [OPFS](https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system) ใช้ได้ในอนาคตสำหรับ immutable blob ใหญ่ หลัง probe quota และ worker support เท่านั้น ไม่มี atomic transaction ข้าม IDB/OPFS ให้ปิดและตรวจ blob ก่อน publish manifest แล้ว GC สิ่งที่ไม่อ้างถึงภายหลัง หาก native bridge เก็บไฟล์ให้ใช้หลักเดียวกัน

|Store / key|ข้อบังคับ|
|---|---|
|heads[doc], operations[doc,rev], receipts[doc,opId]|head มี epoch, revision, snapshotRev และ owner fence, WAL เป็น append-only, opId ซ้ำ payload เดิมคืน receipt เดิม ต่าง payload ให้ conflict|
|assets[hash,chunk], snapshots[doc,rev,block], manifests[doc,rev]|blob immutable, manifest ตรวจ length/hash ครบก่อนใช้ เก็บ snapshot ก่อนหน้าและ tail ที่จำเป็นจนยืนยันสำเนาใหม่|
|drafts[doc]|หนึ่ง slot พร้อม gesture generation และ token ไม่มี revision, undo, preview หรือ sync|
|outbox[doc,rev], conflicts[id], projections[key]|outbox อ้าง op ที่ commit ใน transaction เดียวกัน, projection ทิ้งและสร้างซ้ำได้, conflict เก็บทั้งสอง head|

```mermaid
sequenceDiagram
  participant G as Gesture
  participant W as Storage worker
  participant D as Database
  participant B as Fact bus
  G->>W: sealed chunks + opId + base + fence
  Note over G: pending local projection
  W->>D: validate head, append op, head, receipt, outbox, clear draft
  D-->>W: transaction complete
  W-->>B: committed(doc, revision, opId)
  B-->>G: accept pending projection
  B->>W: preview/index/sync by source revision
```

- รับ sealed buffers โดยโอน ownership แบบ transferable มี chunk ID และสำเนา geometry ที่ renderer ถือแยกไว้ ห้าม detach buffer ที่ยังวาดอยู่ เก็บข้อมูลไม่เปลี่ยนรูปจนรู้ผล ห้าม serialize เอกสารเต็มบน main สำหรับหลายเส้นที่ยัง pending ให้ chain predecessor opId แล้ว assign revision ต่อเนื่องใน worker หลังตรวจ head ภายในธุรกรรมเดียว writer คู่แข่งต้องผ่าน fence และ base เดียวกัน ห้าม last writer wins

**การแพ็กเส้นเดียว** ให้ `journalMaxDirtyBytes` เป็นเพดานของชุด dirty ที่รอส่ง ไม่ใช่ขนาดสูงสุดของเส้น หนึ่ง op มีจุดจริง ≤ maxPointsPerStroke และขนาดรวม point data, metadata และ manifest ≤ `storage.persistence.maxStrokePayloadBytes` ค่าตั้งต้น 262144 จุด × 6 Float32 = 6 MiB เฉพาะข้อมูลพิกัดและแรงกด เผื่อ 1 MiB ในขอบ 7 MiB ต่อ op Validate ด้วย checked arithmetic ก่อนรับ bytes เพิ่ม หากเต็มให้หยุดอย่างเปิดเผยและเสนอรักษาส่วนที่รับแล้ว ห้ามตอบรับว่าเส้นสมบูรณ์

1. เมื่อ op ถัดไปจะทำให้ชุดเดิมเกิน ให้ dispatch ชุดเดิมก่อน ถ้าชุดพอดีให้ dispatch ทันที เส้นเดี่ยวเกิน dirty cap แต่ยังอยู่ในขอบ op ให้เริ่ม stream ทันทีโดยไม่ใส่ก้อนใหญ่ลง dirty queue แบ่งตาม `strokeChunkBytes` โดยไม่ตัดจุดเดียวข้ามสองก้อน ภายใต้ credit ของ worker และขอบ IPC เฉพาะเส้นทางผ่าน host ตาม 04 ตรวจจำนวน byte และ in-flight รวมทุกเอกสาร เต็มแล้วหยุด admission โดยรักษา pending เดิม
2. ใช้ (docId, opId, generation, ordinal, length, digest) ระบุ immutable chunks ใน staging ตรวจซ้ำด้วย digest, offset, จำนวน และขนาดรวม กันการขาดช่วงและข้อมูลคนละรุ่น ไม่มี revision สำหรับ chunk เวลาสั่ง flush เริ่มที่การส่งจริง ไม่ถือว่าตั้ง timer สำเร็จเป็น ACK จับเวลาส่งท้ายชุดและตอบรับแยก
3. เมื่อครบจึง publish manifest ที่อ้าง chunks ที่ตรึงไว้และ append WAL หนึ่ง op ใน transaction เดียวกับ head, receipt, outbox และการลบ draft ที่ตรงกัน งาน Undo เห็นหนึ่งคำสั่ง Sync เห็นหลัง ACK เท่านั้น เมื่อ kill ก่อน publish ให้เก็บกวาด staging ที่ไม่มี reference ทีละช่วง หลัง publish ก่อน ACK ให้ lookup receipt ตาม opId ห้ามลบ backing ที่ยังถูก manifest อ้างถึง
- [นโยบาย persistence](04-config-cascade-spec.md) กำหนด deadline จาก op แรกในฝั่งที่ยังไม่ได้ flush รวมเวลาเดินทางไป worker ถึง dirty cap ให้ dispatch ทันที โดยไม่รอ idle ยืนยัน success บน complete เท่านั้น ถ้า abort เก็บ pending และ retry จำกัดครั้ง หาก queue เต็มหยุดรับการแก้ใหม่อย่างเปิดเผย มีทางออก export pending และ retry ห้ามทิ้งหมึกเงียบ ๆ
- `visibilitychange(hidden)`, `pagehide`, สลับ document และ host close ส่ง emergency ทันทีแบบ idempotent สลับหน้าได้เมื่อ ownership โอนไป writer แล้ว สำหรับ host close ขอรอ ACK ก่อนออก ถ้า timeout แสดง unsaved และทางเลือกกู้คืน การปิดกระบวนการทันทีอาจเสียงานที่ยังไม่ ACK แม้ขอ flush แล้ว
- หลัง compactionThresholdOps หรือมี idle credit สร้าง snapshot นอก transaction จาก high-water R, ตรวจ hash, เปลี่ยน manifest โดยไม่ถอย head ที่โตเกิน R ตัด WAL เฉพาะส่วนที่ snapshot ยืนยันแล้วและไม่จำเป็นต่อ outbox, recovery หรือ undo ห้ามลบ dedupe receipt ของ retry ที่ยังมีสิทธิ์ เมื่อใกล้ maxJournalRecoveryOps ให้เร่ง compaction ก่อนชนเพดาน หากยังทำไม่ได้ให้ backpressure ก่อนรับ op เกินขอบ
- ตอนเปิด เลือก manifest ล่าสุดที่ตรวจผ่าน อ่าน WAL ต่อจาก snapshotRev ถึง head แบบเรียงต่อเนื่อง ตรวจ hash, base และ opId ข้ามสำเนาที่ตรงกันเท่านั้น หากขาดช่วง, ไม่รู้ชนิด, เกินงบ replay หรือ hash ผิด ให้กักสำเนา read-only พร้อม diagnostic และ export ต้นฉบับ ห้าม sync หรือแสดง recovered ครบ กรณี ACK หายตรวจ receipt ซ้ำก่อนเขียน
- long-stroke-draft ใช้ chunk ที่ pool seal แล้วเท่านั้น ส่ง delta โดยไม่คัดลอกก้อนใหญ่ แยก ephemeral slot จาก operations ตรวจ (docId, strokeId, generation) เมื่อรับและใน transaction ที่เขียนหรือลบทุกครั้ง ยกเลิกให้ invalidate token ทันทีและสั่งลบใน worker ตามลำดับ ป้องกัน checkpoint เก่าฟื้น slot ลบ slot พร้อม atomic stroke ตอน up ที่สำเร็จ หาก crash ก่อน up ให้กู้ได้เป็นข้อเสนอแยก ต้องยืนยันก่อนสร้างคำสั่งใหม่และตรวจ committed receipt ก่อน ไม่มี auto-commit จากร่าง

แยก namespace และ token ของ draft ออกจาก staging ของ committed op ใช้ transferable sealed chunks จาก pool พร้อม ordinal และ cutoff ของจุดจริงที่ยืนยันแล้ว เก็บเพียง pointer เดียวต่อ doc ไปยัง prefix ที่ยืนยันครบและต่อเนื่อง เช็ก fence ใน transaction ก่อนสลับ pointer ทุกครั้ง checkpoint หนึ่งครั้งจำกัดทั้งจำนวนจุดและ bytes ต่อ chunk ส่งไม่ทันให้คง prefix เดิมและบันทึก lag ห้ามยกเลิกหรือตัดเส้นจริง ไม่ส่งร่างไป sync, revision, receipt หรือ history ของ WAL

cancel/palm/pinch/shape ให้ revoke token ทันทีและส่ง compare-and-delete พร้อม tombstone ของ generation ฝั่ง worker ก่อนยอมรับ checkpoint ถัดไป เมื่อ A จบแล้ว B เริ่ม ห้าม late write/delete ของ A เขียนทับหรือลบ B กรณี up สำเร็จให้ปิด admission ของ draft และลบเฉพาะ generation ที่ตรงใน transaction ข้างต้น แม้ slot เปลี่ยนเป็น B แล้วก็ห้ามลบ B หาก crash ก่อน worker ยืนยัน cancel ให้ตรวจ receipt/tombstone และเสนอร่างที่สถานะไม่แน่นอนแยก ห้ามคืนอัตโนมัติ

## Legacy และสัญญารุ่น

แยก worktree `legacy/v0.4` และ `reforge/v1-prometheus` เป็น sibling ไม่มี import หรือ build dependency ข้ามกัน `v0.4.49-legacy` หมายถึง SHA เดียวกับ `v0.4.49` จาก [Phase 1](01-current-architecture-audit.md) เก็บ legacy แยกเพื่อ M0 และการเปิดคลังรุ่นแรก ห้ามนำ `:shared`, ArchiveActivity, Previous workspace library หรือ SQLite รุ่นแรกเข้า v1 ตั้งแต่ M1 ตรวจซ้ำ M6 เส้นทางเดิม `app/build.gradle.kts:60`, `desktop/build.gradle.kts:34`, `web/index.html:68`, `app/src/main/AndroidManifest.xml:20`, `desktop/src/windows/WorkspaceWindow.cs:70`

ตัวอย่าง `atlas-release.json` สำหรับอนาคต ไฟล์เดียวเป็นต้นทาง รุ่นกับเลข build ตัวอย่างไม่ใช่คำสั่ง publish

```json
{
  "product": "Lecture Atlas",
  "codename": "Prometheus",
  "version": "1.0.0-dev.1",
  "buildSerial": 56,
  "formats": { "storage": 1, "backup": 2, "sync": 1, "host": 1, "config": 1 },
  "identity": { "android": "com.lectureatlas.prometheus", "windows": "LectureAtlas.Prometheus" }
}
```

ใช้ชื่อเดิมตลอด 1.x เปลี่ยนเทพเมื่อขึ้นสถาปัตยกรรม 2.0.0 เท่านั้น จัด `1.0.0-dev.N` สำหรับ milestone, `1.0.0` สำหรับ stable, `1.X.0` สำหรับ feature, `1.X.Y` สำหรับ patch/jitter เก็บ SemVer ไม่มี v ภายในแล้ว derive tag โดยเติม v เฉพาะขั้น release ตรวจไม่ซ้ำ รุ่น dev ห้าม publish stable

แทนเส้นทาง `gradle.properties:5`, `app/build.gradle.kts:18–23` และ `desktop/build.gradle.kts:48–49` โดย generator เดียวให้อ่าน manifest จาก checkout ตรวจ SemVer, codename ต่อ major และ serial ที่เพิ่มจากรุ่นก่อน Web รับ frozen module, Android รับ versionName + serial เป็น versionCode, Windows รับ informationalVersion และ numeric tuple major.minor.patch.serial ตรวจขอบทุกช่องก่อนสร้าง หาก serial เกินขอบให้ fail และกำหนด mapping รุ่นใหม่ ห้าม wrap เงียบ Backup/Sync ส่ง producer และ formats ที่เกี่ยวข้อง ตรวจ compatibility ตาม format โดยอิสระจากเวอร์ชันแอป ไม่ใช้ SemVer เดาความเข้ากันได้ CI อ่าน manifest เดียวกันและตรวจค่าใน artifact หลัง build

### Importer ทางเดียวในพื้นที่แยก

Worker `importers/atlas-v049` อนุญาตเฉพาะอ่าน input กับส่ง staged DTO เข้าพอร์ต import ไม่มี host bridge, network หรือ access ฐานจริง ใช้ format ที่ตรวจจาก `web/library-archive-worker.js:4–12,52–88,91–153` ไฟล์เก่าไม่ได้รับรอง producer build พิสูจน์ได้เพียงว่าเข้ากับ schema ที่รองรับ

1. ตรวจ size ก่อนอ่าน ตรวจ magic header `LECTURE-ATLAS/1\n` ตามด้วย decimal byte length, newline, SHA-256 hex 64 ตัวและ newline ปฏิเสธ overflow, invalid UTF-8, duplicate object keys และ bytes เกินท้ายไฟล์ ตรวจ manifest ก่อน parse แบบจำกัด depth, nodes, rows, string bytes และจำนวน binary ตรวจ length/hash ทุกก้อนโดย bounded streaming และชนิดจริงตรง MIME
2. อ่าน local เฉพาะ `lecture-board-library-v1` และ `lecture-mind-map-v1/` ตาม `web/library-recovery.js:6–9` หากพบ pointer `indexeddb:lecture-canvas-v1` ให้ตามไปยัง snapshots ของ archive เท่านั้น ห้ามเปิดฐานในเครื่องแทน root ที่ขาด ตรวจ nested JSON ด้วยงบเดียวกัน ตาม `web/library-archive-worker.js:91–114` ยอมรับ snapshot รวมตาม exporter ที่ `web/library-archive-worker.js:74–86` จากนั้น allowlist tables ตามสามฐานใน [Phase 1](01-current-architecture-audit.md) เท่านั้น ตรวจชนิด field, id ไม่ว่าง, UUID/legacy ID ที่อนุญาต, คู่ key/value, key ตรง id, finite geometry, page count, enum, index ของ `$atlasBlob`, block continuity และ image decode pixels ห้าม prototype keys, script execution และดึง URL ภายนอก ข้อมูล HTML เป็น inert source
3. แปลง notebooks/pages/ink เป็น Canvas entities, documents/files เป็น Note/HTML/PDF กับ asset handles, groups/assignments/trash เป็น folder graph และ tombstone, board local record เป็น reference nodes ทำ map (kind,legacyId) → new ID แบบคงที่ใน import session แล้ว resolve ใน pass สอง ตรวจ folder cycle, orphan และ page range ส่วนวงจรอ้าง Board ที่ถูกต้องเก็บเป็น links ไม่ขยายซ้ำ สร้าง catalog, preview และ index จากข้อมูลใหม่ ไม่รับ credentials, sync ledger หรือ cache เก่า
4. เขียนลง namespace staging ตรวจ counts, content digest, references และ quota อีกครั้ง commit import manifest และ root pointer แบบ atomic ใน transaction เดียว ปฏิเสธทั้งชุดเมื่อ fail, cancel หรือมี revision แข่ง เก็บต้นฉบับและ workspace เดิมไว้ เก็บ import receipt ตาม archive digest กับ destination เพื่อ retry หลัง crash ได้โดยไม่ duplicate เก็บกวาด staging ที่ไม่ publish ทีละช่วง ไม่มี reverse export สู่ format เก่าหรือ SQLite migrator

## ตารางการรับมือเมื่อทรัพยากรหมด

|ทรัพยากร|เพดานที่ต้องใช้ร่วมกัน|เมื่อถึงขอบ|
|---|---|---|
|บัฟเฟอร์ปากกา|input.stylus.maxSamplesPerTick, runtime.limits.maxPointsPerStroke, maxQueueBytes|ทิ้ง prediction ก่อน ใช้ sealed chunks และ reserved capacity หากเส้นจริงชนขอบคงส่วนที่รับไว้และแจ้งผู้ใช้ก่อนเริ่มเส้นถัดไป ห้ามทำเสมือนบันทึกครบ|
|พื้นที่เลือก|runtime.limits.maxQueryCandidates, maxIterations, maxCursorsPerJob|ส่ง continuation พร้อม rev หาก scene เปลี่ยนยกเลิกแล้ว query ใหม่ ถึงขอบรวมให้คืน incomplete|
|Undo|runtime.limits.maxHistoryOps และ maxHistoryBytes|evict ทั้งกลุ่มเก่าที่ ACK แล้วเท่านั้น ตัวแก้ไขแสดงขอบเขต Undo ใหม่ WAL มี retention แยก|
|Tiles / media|runtime.limits.maxCacheBytes และ render.media.maxDecodedBytes, maxMediaPlanes|ปล่อย stale, hidden และ prefetch ก่อน ไม่มี full rebuild เมื่อพลาด cache|
|เครือข่าย|runtime.limits.maxRetries, retryBaseMs, retryCeilingMs และ workers.sync.retryJitterRatio|ใช้ exponential backoff มีเพดาน แล้วเก็บ outbox เป็น offline pending ให้ retry ด้วย opId เดิมโดยผู้ใช้|
|IPC และ observer|runtime.limits.maxIpcBytes, maxEventHops, maxQueueDepth|reject envelope ที่ผิด, ระงับวงรอบที่เกิน hop, บันทึก causal chain แบบจำกัด|
|Storage / AI|storage.persistence.maxJournalRecoveryOps และ workers.ai.memoryBytes|กักเอกสารที่ replay ไม่ครบ, ปฏิเสธโหลดโมเดลที่เกินขอบ แสดงเหตุผลและให้แก้ข้อความเองได้|

## กฎตรวจอัตโนมัติและความล้มเหลว

|ตรวจในทุก PR และ milestone|เกณฑ์ผ่านและทางออก|
|---|---|
|Graph + LOC|สร้าง graph จาก TS imports, dynamic imports และ build graph ต้องไม่มี cycle, direct feature edge, upward import, legacy dependency หรือ mutable global กำหนดเพดานเสนอ 400 physical LOC ต่อไฟล์ runtime ที่เขียนเอง แยก generated/vendor ตาม manifest พร้อม hash|
|Scheduler only|AST + resolve alias รวม globalThis/window/self, destructure, computed literal และ worker scope จำนวน raw `setTimeout`, `setInterval` และ `requestAnimationFrame` **รวมวงรอบหรือเรียกครั้งเดียว** นอก Scheduler ต้องเป็นศูนย์ รวม idle callback และ pump ที่ทำหน้าที่แทน timer ตรวจ runtime ใน test ผ่าน instrumentation ด้วย|
|Numeric/storage|จำนวน literal นอก registry/codegen เป็นศูนย์ ห้าม raw localStorage นอก allowlist Config/Storage adapter และไม่ให้แม้ adapter ใช้เก็บเอกสารหรือบน hot path ตรวจ native bridge ไม่ทำ sync I/O ใน UI|
|Bounded work|ทุก loop ใช้ bounded iterator หรือ guard ที่พิสูจน์ได้ ห้าม recursion และ unbounded Promise.all, queue หรือ retry ทดสอบ limit−1, limit และ limit+1 ทุก queue ทิ้งงาน derived เก่าหรือคืน busy ส่วน input ที่รับแล้วห้ามทิ้ง ให้ใช้ reserve, แจ้ง saturation และหยุด admission หากจำเป็น|
|CPU/memory|เกิน slice ให้ yield เกิน tile bytes ให้ evict non-visible แล้วลด prefetch งาน AI เกินเวลาให้ cancel/terminate และคืนตัวเลือก manual, retry jitter มี seeded test และเพดาน|
|ภาพและ teardown|trace hot ช่วงลากต้องไม่มี layout ที่เกิดจาก effect, ไม่มี unowned listener, bitmap หรือ orphan worker หลัง scope abort ฟังก์ชันสำคัญมี negative fixture ที่จงใจทำผิดเพื่อทดสอบว่ากฎจับได้|
|หลักฐาน|unit + FSM + cascade + crash replay, headless T0–T5 ทั้ง jitter และ leak, build/smoke Windows และ Android ต้องเขียวทุกงาน PR ใช้ smoke ที่จำกัดเวลาและ policy matrix เต็มตาม 05 ส่วนเกณฑ์อุปกรณ์จริง M0/M2/M3/RC แยกตาม [Phase 5](05-benchmark-assets-and-migration-roadmap.md)|


Allowlist ของ lint ต้องระบุ path, symbol และ digest ของ generated constants กับ enum schema ที่ตรวจย้อนกลับได้ แยก Scheduler entry point ฝั่ง main/worker เป็นเจ้าของ raw timers เท่านั้น ทดสอบกรณีที่ผ่านและไม่ผ่านทั้ง app, worker และ generated adapter เช่น wrapper ที่ import timer alias ไปเรียกนอก Scheduler ต้องถูกปฏิเสธ การตั้งชื่อไฟล์ว่า generated ไม่ให้สิทธิ์ข้าม lint
