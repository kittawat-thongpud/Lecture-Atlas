# 05 · วิธีพิสูจน์คุณภาพและแผนส่งมอบ Prometheus

[Brief ฉบับที่ 3](planning-brief_3_2.md) · [M0 Runbook](M0-runbook.md) · [ฐานตรวจ](01-current-architecture-audit.md) · [UX backlog](02-competitor-teardown-and-feature-matrix.md) · [ระบบ](03-vnext-nasa-architecture.md) · [Config](04-config-cascade-spec.md)

**สถานะก่อน M0** เอกสารกำหนดวิธีทำซ้ำและเกณฑ์เสนอเพื่ออนุมัติการเลื่อน milestone ยังไม่มีผลอุปกรณ์จริง ไม่มีการรัน benchmark หรือแก้ workflow ในรอบออกแบบ ห้ามอ้างว่า latency ลดลงจนกว่าจะมีรายงานเปรียบเทียบที่ผ่าน protocol นี้

## 1. ตรึงชุดข้อมูลก่อนทดสอบ

- สร้าง manifest `fixtureVersion=1` และ `protocolVersion=1` ใน harness แยกจาก production config ตั้ง seed หลัก 44901 บวกเลข T และ variant × 100 ใช้ xorshift32 แบบ unsigned ตามลำดับ `x ^= x << 13`, `x ^= x >>> 17`, `x ^= x << 5` แล้ว `u = (x >>> 0) / 4294967296` ใช้ stream แยก content และ event ด้วย seed บวก 10000 ส่งออกเป็น canonical UTF-8 JSON เรียง object keys เก็บ array ตามลำดับเดิม ระบุ SHA-256 ของ fixture, event stream, fonts, images และเครื่องมือสร้าง ห้ามใช้เวลาปัจจุบันใน payload
- ค่าต่อไปนี้เป็น **ค่าคงที่ของ protocol ทดสอบ** ต้องประกาศรวมใน versioned harness manifest ชุดเดียว ห้ามปรับเพื่อลดภาระระหว่าง A/B อ้างอิงเอกสาร logical 1920×1080 หน่วย พิกัดปัด 1/1024 และเวลาเป็นจำนวนเต็ม µs จาก `round(i × 1000000 / sampleHz)` บันทึก actual arrival แยกจาก scheduled time
- กำหนด stroke j จำนวน n จุด เรียก PRNG สองครั้งเพื่อเลือกฐาน x ใน [80,1480) และ y ใน [120,960) จากนั้น `s=i/(n−1)`, `x=x0+320s`, `y=y0+60sin(4πs+j)`, `pressure=0.15+0.8sin(πs)`, `tiltX=30cos(2πs)`, tiltY ศูนย์ ใช้ point แรก down จุดท้าย up กำหนดรอบหัวปากกา ball, fountain, pencil, brush, highlighter วนตาม j ใช้สีต่างกันจาก palette ที่ตรึง ส่งออกไฟล์ sample จริงครั้งเดียวข้ามแพลตฟอร์มเพื่อตัดความต่าง trig/encoder
- สร้าง asset สังเคราะห์ในเครื่อง ไม่ใส่โน้ตจริง metadata หรือข้อความส่วนตัว ล็อก font ไทย/Latin/CJK ที่แจกได้พร้อม checksum และ license เวลาแก้ asset ต้องเปลี่ยน version และเก็บ baseline ใหม่ทั้งคู่ ระบุ compiler, WebView, GPU adapter/driver และ flags
- ทำ adapter จาก neutral fixture ไป Legacy และ Prometheus แยกกัน ตรวจ hash ของ canonical semantic projection ก่อนเริ่ม (id map, จำนวน page, tool, point, order, link) หากรุ่นเก่าทำบางงานไม่ได้ให้แยกชุด common และ extension ระบุ unsupported ห้ามแทนด้วยงานเบาแล้วเปรียบเทียบ

**ก่อนเก็บ M0** ตรึง [Runbook](M0-runbook.md) คู่กับ manifest และ binary hash ของ APK และ Windows ZIP แยกกัน ใช้ external driver และ trace กับแพ็กเกจเดิมที่ไม่แก้ไข เก็บ instrumented variant เป็น artifact แยก วัด probe overhead ด้วย trace off/on บน fixture เดียวกัน ห้ามรวมกลุ่มต่าง instrumentation และห้ามใช้การมีเลข version ตรงกันเป็นหลักฐานว่า binary ตรงกัน

### T0–T6

แต่ละรอบปกติวัด 60 วินาที เว้น T6 ให้วิ่งครบหนึ่งชั่วโมงต่อเครื่อง ใช้ camera script ซ้ำได้ทุก 10 วินาที คือ pan ขวา 640 หน่วยใน 2 วินาที ซูม 100→400% ใน 2 วินาที เลื่อนลง 360 ใน 2 วินาที ซูมกลับใน 2 วินาที แล้วคืนศูนย์ใน 2 วินาที interpolate แบบ linear รอบจุดกลาง ทุก workload ที่วัด ink มีช่วง sweep ปากกาโดยตรงด้วย

|ชุด|สิ่งที่สร้างและลำดับ|ตัวตรวจความถูกต้องและคอขวด|
|---|---|---|
|T0|กระดาษขาวไม่ตีเส้น แยก 120 และ 240 samples/s เขียน 0.8 วินาที พัก 0.2 วินาทีต่อเส้น ล้างด้วย fixture reset นอกช่วงวัด เพิ่ม variant จุดเดี่ยวและเส้นยาว 30 วินาที|นับ real samples และ up หนึ่งครั้งต่อ stroke, predicted ไม่เข้าฐาน, ไม่มี draft โดย default วัด floor ของ CPU/submit/display|
|T1|10,000 strokes × 50 = 500,000 จุดในหน้าเดียว SHA ก่อนวัดคงที่ 0–20 s เขียนเพิ่ม 20–40 s camera สองรอบ 40–50 s ลบตาม diagonal 10 ครั้งแล้ว Undo ทุกครั้ง 50–60 s เขียนทับตำแหน่งเดิม|hash หลัง Undo เท่าก่อนลบ วัด query size, dirty tiles, live→commit, retained bytes และ frame worst window แยกหัวปากกาด้วย variant หัวเดียว|
|T2|ฐาน T1 + 4 รูปขนาด 4096×3072 ลาย checkerboard และเส้นทแยง, GIF 6 ตัว 320×240 ตัวละ 60 เฟรม delay 40 ms วาดแถบเลื่อน 4 px/frame มี disposal สลับ เพิ่มสมการ 32 ชิ้นและกล่องไทย/จีน/อังกฤษ 48 ชิ้น วาง GIF แรกก่อนเส้นแรก หลัง 31, 32 และ 5000 เส้นเป็น 4 variant ส่วนที่เหลือสลับทุก 800 เส้น|0–20 s เขียนในงบ, 20–40 s เลื่อนเข้าออก, 40–60 s เขียนอีกครั้ง เก็บ frame index, lease, full repaint และการเรียงชั้น แยก fault run ฉีด Soft/Hard ผ่าน fake clock เพื่อทดสอบ policy ไม่รวมกับค่าความเร็วจริง|
|T3|PDF 320 หน้า 612×792 pt สลับ vector grid, text หลายภาษา, equation กับภาพ 2048×1536 ทุกหน้าเลขคู่ ฝัง font, outline และเลขหน้า ใช้ annotation 64 เส้น × 50 จุดต่อหน้า 0–20 s เลื่อน 10 หน้า/s 20–40 s jump หน้า 1,80,160,240,320 กลับครบสองรอบ 40–60 s zoom และจด|ตำแหน่ง annotation ตรงหน้าแม้ tile ตอบช้า ไม่มีแผ่นขาวหรือสลับผิดหน้า เปิดหน้า 320 หลัง cold start ได้ ตรวจ thumbnail, cancellation และ export|
|T4|Board กริด 16×10 มี 160 บัตรชนิด Canvas/PDF/Note/HTML วนอย่างละ 40 โยง i ไป (i+1) mod 160 และ (i+16) mod 160 เพิ่มบอร์ดย่อยต่างหากสองระดับและลิงก์กลับ วาง GIF ตรงบน Board หนึ่งตัวและใน Canvas ต้นทางอีกตัว|0–20 s pan/zoom, 20–40 s เข้าแก้ Canvas วาดและกลับ 5 รอบ 40–60 s เปิด HTML และกลับผ่าน nested route ตรวจ poster ในบัตร, animation เฉพาะ active, camera/selection, source revision, จำนวน DOM และ sandbox ที่รอด|
|T5|ฐาน T1 เขียนต่อเนื่อง 240 samples/s เส้นละ 48 จุด ไม่มีพัก เปิด preview/index/sync ตาม commit ทุกครั้ง ตั้ง peer จำลองตอบช้า 150 ms และส่ง duplicate ทุก 10 op คิว thumbnail 50 รายการทุก 5 s ปิด foreground ที่วินาที 30 เป็น variant แยก|ดู oldest dirty age, WAL dispatch/ACK, compaction, dedupe, queue high-water, starvation, backpressure ตรวจครบทั้ง 3 persistence × 2 draft โหมด และ cancel/shape conversion ระหว่าง checkpoint|
|T6|60 นาที แบ่ง 60 รอบ รอบละ 60 s หมุน T0–T5 ทดสอบเปิดปิด view ทุกนาที สลับ offline นาที 10–15 ให้สองเครื่องแก้ base เดียว, quota นาที 25, kill นาที 35, กลับมาทำต่อให้ครบ active time เก็บเวลา recovery แยก|ตรวจ memory slope, listener และ GPU retention, conflict copies, ข้อมูลที่ ACK แล้ว, battery drain และ thermal ทำอีก run ต่อเนื่องไม่ kill เพื่อไม่ให้ process restart กลบ leak|

**T2 ภาพและ quota** ทดสอบทุก variant ด้วย `maxMediaPlanes` เฉพาะ media surfaces ไม่รวม static ink runs กรณี GIF สี่ชั้นคั่นหมึกห้าช่วงต้องนับ 4 media + 5 static ยังรักษา z-order และมี active leases ไม่เกิน 4 จาก GIF หกตัว ปรับขอบให้เต็มแล้ว resize เพิ่ม temporary swap surface หากจองไม่ได้ต้องคงภาพเดิมหรือ poster ลำดับท้าย ไม่ย้อนกลับไป full replay จาก GIF เพียงอย่างเดียว

ใช้ ledger ใน 03 เก็บ `allocationId, stage, owner, backingBytes, timestamp, assetId, generation, fence` ก่อน/หลังทุก ownership change ของ source, decodedCPU, transfer, staging และ gpu ตรวจการโอน backing เดียวไม่เพิ่มยอด และ upload ที่เกิดสำเนาใหม่ต้องเพิ่มยอดก่อนปล่อยของเดิม บันทึก peak ของผลรวม ณ เวลาเดียวและแยก observed/estimated ห้ามใช้ผลบวก peak ราย stage คำนวณยอดจริง การถือ texture เก่า 12 MiB ระหว่างสร้างใหม่ 12 MiB ต้องเห็นอย่างน้อย 24 MiB จน fence เก่าจบ หากเหลือเพียง 12 MiB ตั้งแต่ก่อน fence หรือ allocation ไม่คืนหลัง teardown ให้ fail ทดสอบ 48 MiB ต่อรูปเต็มเทียบกับขอบ decoded 32 MiB, 192 MiB เมื่อมีสี่รูป และ ring 3 slots × 4 leases ≈3.52 MiB สำหรับ GIF ไม่ให้โหลดทุกเฟรม ≈70.31 MiB ตัวเลขเหล่านี้เป็นกรณีคำนวณ RGBA8 ไม่ใช่ผลวัด

**T2 คู่ทดสอบเวลา** เริ่มสถานะ Normal และมี GIF ที่ได้รับ lease คง active ใน viewport ใช้จอ 120 Hz, `clockToleranceMs=0.25` และ CPU 3 ms ทั้งสองกรณี

|เหตุการณ์|หลักฐานและผลที่ต้องได้|
|---|---|
|callback 8.7 ms, present 8.333 ms ตามคาบ|บันทึก callback-late แยก, `overrunReason=none`, `policyState=normal`, pauseMs=0 ไม่ให้พักภาพ แม้ callback เกิน 8.583 ms|
|callback 8.7 ms, present 16.667 ms, skipped vsync หนึ่ง slot ของ surface ที่รอแสดง|`overrunReason=missed-present`, `policyState=hard`, ink-first/adaptive พักชั่วคราวพร้อมบันทึกช่วงเวลาจริง ไม่ทิ้ง ink หรือเลื่อน WAL ตรวจ cooldown และ resume|
|มีเพียง callback 8.7 ms|`frameSource=callbackProxy` ไม่มีสิทธิ์อนุมาน missed-present เก็บข้อมูล present ที่ขาดพร้อมเหตุผล hardware gate ที่ต้องใช้ present ได้ incomplete|


**ตารางฉีดความเสียหาย** ทำซ้ำก่อน WAL, ระหว่างเขียน, หลัง transaction complete ก่อน ACK, หลัง ACK ก่อน preview, ระหว่างเขียน snapshot, ก่อน/หลัง root swap, ขณะ draft ถูกยกเลิก และขณะ archive staging ใส่ข้อผิดพลาด corrupt length/hash, unknown format, duplicate key/id, depth/size limit+1, ไฟล์ถูกตัด และ quota ที่ขอบ เมื่อเริ่มใหม่ต้องเห็น committed prefix ลำดับเดียว ไม่ขาด/ซ้ำ ไม่มี draft ฟื้นหลัง cancel ที่ยืนยันแล้ว ไม่มีการเปิด HTML ระหว่างตรวจ ไม่มี sync จากฐานที่กู้ไม่ครบ หากผ่าน ACK แล้วหายแม้หนึ่ง op ให้ No-Go

### ชุดย่อยบังคับของ T5 และ T6

|สถานการณ์|เหตุการณ์ที่ต้องตั้งใน harness|ผลที่ผู้ใช้และฐานข้อมูลต้องเห็น|
|---|---|---|
|เขียนถี่กว่า debounce|ส่ง op เล็กทุก 200 ms เริ่มที่ t=0 ต่อเนื่อง 5 s ทั้งในงบและเกินงบ ทำซ้ำโดยหน่วง ACK ชุดแรก 1.5 s|ต้องเริ่ม dispatch ชุดแรกไม่เกิน 1000 ms ชุดถัดไปเริ่มจับเวลาแยก เก็บ firstDirty, dispatch, transaction start และ ACK แยกกัน ค้างสถานะกำลังบันทึกจนยืนยัน|
|ชนเพดานกลางชุด|ใช้ op/bytes ที่ limit−1, limit และ limit+1 แยกกัน ตามด้วย payload เดี่ยวใหญ่กว่า cap|ถึงเพดานให้ส่งทันที ใช้ chunk ที่มีขอบหรือปฏิเสธก่อนรับเมื่อเกินขอบเดี่ยว ห้ามตอบรับสำเร็จบางส่วน|
|เส้นใหญ่กว่าชุด WAL|ใช้ 262144 จุด × 24 bytes = 6 MiB ก่อน metadata ขอบ op 7 MiB, dirty 256 KiB และ chunk payload 64 KiB ส่งแบบมี credit สลับลำดับ chunk, ส่งซ้ำ, kill หลัง chunk สุดท้ายก่อน publish และหลัง publish ก่อน ACK|กรณีส่งจุดเต็มโดยมี credit เพียงพอ ใช้ floor(65536/24) = 2730 จุดต่อ chunk, 96 ก้อนเต็มและก้อนสุดท้าย 64 จุด รวม 97 chunks ก่อน metadata ตรวจ hash, prefix ต่อเนื่อง, op/Undo หนึ่งครั้ง และ ACK ซ้ำปลอดภัย ทดสอบขอบ 7 MiB±1 แยก ห้ามเปิดเส้นบางส่วนใน committed scene|
|เส้น 8 s|ลากต่อเนื่องที่ 240 samples/s จำลอง kill ณ วินาทีที่ 7 ตั้ง checkpoint 3 s และทำซ้ำโดยหน่วง checkpoint ที่สอง|completed-only ไม่มีร่างและไม่มี op ของเส้นนี้ long-stroke-draft เสนอได้เฉพาะส่วนที่ยืนยันแล้ว ณ 3 หรือ 6 s ตาม ACK ห้ามกู้ส่วนที่ยังค้าง ห้ามเพิ่ม undo, revision หรือ sync ก่อนผู้ใช้ยืนยัน|
|สลับร่าง A → B|ทดสอบ checkpoint จุดที่ cap±1, ยกเลิก A ผ่าน pointercancel, palm, pinch และ hold-to-shape ทีละกรณี เริ่ม B แล้วส่ง write/delete เก่าของ A ซ้ำ|ตรวจ docId, strokeId และ generation ใน transaction ทั้ง write และ delete ร่าง B อยู่ครบ ไม่มี A ฟื้น up ของ B เพิ่ม WAL หนึ่ง op พร้อมลบร่างที่ตรงกัน ทวน Undo และ sync หลังเปิดใหม่|
|สัญญาณซ้อนหรือหาย|ส่ง hidden → pagehide → close ซ้ำขณะเปลี่ยนเอกสาร แล้วทวนด้วย kill โดยไม่มีสัญญาณ|opId เดิมไม่มีรายการซ้ำ ACK ต้องกลับไปเอกสารเดิม กรณีไม่มีสัญญาณตรวจ committed prefix และระบุส่วนที่ไม่ยืนยันแยกจากข้อมูลที่สูญหายหลัง ACK|
|กู้คืนถึงขอบ|replay จำนวน maxJournalRecoveryOps และมากกว่าหนึ่ง op รวมกรณี revision ขาดช่วงและ compaction ครึ่งทาง|พอดีขอบและถูกต้องต้องเปิดได้ เกินขอบให้รักษา WAL กับ snapshot เดิม เปิดฉบับที่ตรวจแล้วแบบอ่านอย่างเดียว พร้อมแจ้งสาเหตุและพัก sync|

## 2. เครื่องมือวัดและนิยาม

แยกผลสามทาง `synthetic` อินพุตจำลอง, `host-trace` timestamps ของแอปบนเครื่องจริง และ `optical` เวลาเห็นพิกเซลจากกล้องภายนอก ห้ามรวม distribution คนละวิธี ทดสอบ WebView2 และ Android tablet พร้อมปากกาจริง เช่น Pad 8 Pro ระบุปากกาและ firmware แยก ปิด adaptive refresh หรือบันทึก mode จริงทุกช่วง ถ้าจอทำได้เพียง 60 Hz ลงเป็นโปรไฟล์ 60 Hz แยก ไม่ผ่านเงื่อนไข 120 Hz

|ค่า|นิยามและวิธีวัด|
|---|---|
|Input → submit|เวลาส่ง layer ที่รวม sample จริงลบ timestamp ของ sample แยก queue wait, Hot CPU และเวลา idle คง clock domain เดียว calibrate host/web ด้วย handshake ก่อนและหลังรอบ เก็บ uncertainty บันทึก fake timestamps แยกจากเวลาที่ถึง handler|
|CPU และ elapsed|นับ hotCpuMs จาก CPU slices ของ thread trace ที่ผูกกับ frame id รวม active input กับงาน submit แยก mainCpuMs ของงานหลักทั้งเฟรมและ hotElapsedMs ที่รวม preemption ใช้ elapsed เป็น diagnostic เท่านั้น ห้ามแทน CPU ที่ขาดหรือใช้ rAF เป็น present|
|Input → display|กล้องอย่างน้อย 480 fps ถ่ายปลายปากกาและตำแหน่งแรกที่พิกเซลเปลี่ยนในแถวเดียวกัน กำหนด onset เป็นตัวอย่างแรกที่ปากกาสัมผัสจริง จับคู่ down ตาม marker และวัดถึงเฟรมแรกที่มีหมึกจริง ระบุ exposure, scan direction, fps และ uncertainty อย่างน้อยหนึ่งคาบกล้อง (ประมาณ 2.083 ms ที่ 480 fps) แยกการตามเส้นต่อเนื่องด้วยตำแหน่งตัดเส้นอ้างอิง rAF/submit ไม่ใช่ optical|
|Frame time / jitter|ใช้ present time `t_i` จาก trace ของ compositor ที่ correlate กับ surface เมื่อมี มิฉะนั้นตั้งชื่อ callbackProxy แยก `dt_i=t_i−t_(i−1)` และ `j_i=abs(dt_i−dt_(i−1))` วัดเฉพาะ active segment ติดกัน ตัดคู่คร่อม hidden, restart, mode change และรายงานจำนวนที่ตัด ห้ามตัดเฟรมช้าเพราะเป็น outlier|
|Dropped frames|สำหรับ refresh คงที่ `T=1000/Hz`, `miss_i=max(0,round(dt_i/T)−1)` คำนวณ `100×sum(miss)/(count(dt)+sum(miss))` ต่อ active segment หากมี present counters ใช้ค่าจริงและรายงาน estimate แยก ห้ามใช้ค่าเฉลี่ย fps กลบช่วงหยุด|
|Long work|นับ task duration แบบ strict มากกว่า 8, 16.6 และ 50 ms ซ้อนกัน ต่อ active minute แยก thread ใช้ browser trace และ host markers สำหรับช่วงสั้น [Long Tasks API](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceLongTaskTiming) มีเกณฑ์ราว 50 ms จึงใช้แทนสองช่วงสั้นไม่ได้ งาน scheduler ที่ instrument เป็นเพียง subset|
|GC/Memory|trace pause main JS แยก GC count, total ms/min, p95 และ max ใช้ heap snapshot นอกช่วงเวลา, เก็บ heap และ process footprint ทุก 5 s ใน soak, วัด texture peak จาก counter GPU ถ้าไม่มีให้รายงาน estimated allocated bytes รวม staging แยก บันทึก MiB = bytes/1048576 ห้ามแทน GPU จริงด้วย heap|
|Slope/leak|ตัด warm-up 5 นาทีแรกของ soak ใช้ OLS ของค่าต่ำสุดต่อหนึ่งนาทีต่อเวลาเป็น MiB/min คำนวณ `Σ(t−meanT)(m−meanM) / Σ(t−meanT)²` แยก heap, process และ GPU ตรวจ delta ช่วง 5 นาทีแรกกับท้ายหลังปิดทุก view ห้ามเชื่อมช่วงข้าม kill|
|สถิติ|เรียงค่าต่อรอบ เลือก nearest rank ตำแหน่ง `ceil(p×n)` แบบฐานหนึ่ง รายงาน p50/p95/p99, n, worst, จำนวนถูกตัด และช่วงเวลาหนักสุด ไม่ใช้ค่าเฉลี่ย percentile ข้ามเครื่อง เก็บค่ากระจายแบบเก่า `legacySpreadMs = p95−p50` จาก `tests/jitter/compare.cjs:9–44,113–118` แยกจาก j_i|

**รูปแบบรันเต็มบนเครื่องจริงเท่านั้น** คง OS/driver, refresh mode, brightness, power plan, battery band, network profile และอุณหภูมิเริ่มต้น บันทึกทั้ง cold profile ใหม่และ warm profile หลังอุ่นสองรอบ ทดสอบอย่างละห้ารอบต่อ case สำหรับ gate จริง สลับลำดับ baseline/candidate ด้วยลำดับ ABBA สองชุดแล้ว AB (A และ B อย่างละห้ารอบ) สำหรับ M0 ต้นทางเก็บ A ห้ารอบแยก เก็บ frame ต่อ case อย่างน้อย 1000 และ optical down อย่างน้อย 300 ครั้งต่อกลุ่มที่ใช้ตัดสิน เก็บ raw vector, trace digest และช่วง warm-up ทุกครั้ง การถ่ายไม่พอจัดเป็น incomplete ไม่ตีความเป็นศูนย์ เฉพาะ T6 ทำอย่างน้อยหนึ่งคู่ fault/continuous ต่อเครื่อง

## 3. เกณฑ์เชิงตัวเลขที่เสนอ

**ค่าด้านล่างยังไม่ได้วัด** ใช้ profile 120 Hz ที่ยืนยันได้ทั้งสองเครื่อง ค่าที่เขียนเป็นลำดับสามตัวคือ p50 / p95 / p99 ไม่เกินหน่วยที่ระบุ แยกตาม T และ preset ใช้กับ hardware candidate ช่วง active ปกติ ยกเว้นเวลาจงใจหยุด process และ fault ที่ระบุล่วงหน้า ซึ่งต้องผ่าน correctness gate ต่างหาก

|ตัวชี้วัด|Windows WebView2 120 Hz|Android tablet 120 Hz|
|---|---:|---:|
|Hot CPU ms/frame|1.5 / 2.8 / 3.5|2 / 3.3 / <4|
|Input → submit ms|5 / 10 / 15|6 / 12 / 18|
|Optical down → display ms|20 / 32 / 45|25 / 40 / 55|
|Frame time ms|8.6 / 9.5 / 12|8.6 / 10 / 14|
|Inter-frame jitter ms|0.35 / 1.5 / 3|0.5 / 2 / 4|
|Dropped %|≤0.5|≤0.8|
|Tasks >8 / >16.6 / >50 ต่อ active minute ระหว่างเขียน|≤4 / 1 / 0|≤6 / 2 / 0|
|GC pause total ms/min และ p95 ms|≤40 และ ≤4|≤60 และ ≤6|
|JS heap peak / retained GPU texture peak MiB|≤512 / 256|≤384 / 192|
|Heap slope และ process slope MiB/min ใน T6|≤0.25 และ ≤0.50|≤0.30 และ ≤0.60|
|Retained listeners, workers, URLs เกิน baseline หลัง teardown|0|0|
|Emergency dispatch หลัง handler เริ่ม / WAL ACK p99 ปกติหลัง dispatch|≤8 / 100 ms|≤8 / 150 ms|
|ACK สูญหาย, op ซ้ำ, stale publish, revision ย้อน|0|0|

**ตัดสินกฎสองเฟรมล่วงหน้า** นับ `hot4msBreaches = count(distinct frameId ที่ hotCpuMs ≥ 4.000)` ด้วย timestamp ดิบก่อนปัดเลข ต้องมี CPU trace และช่วงเวลาเดียวกัน ใช้ variant `T0/ink-gate` ที่ตรึงใน runbook ยาว 60 s เขียนต่อเนื่อง ไม่มี reset, injected stall หรือช่วง background ตลอดรอบที่ 120 Hz แยกจาก T0 ปกติ ทดสอบห้ารอบ warm ต่ออุปกรณ์ที่ขอ gate นี้ ใช้ input 240 samples/s จาก driver เดียวกันบนเครื่องจริง รายงานจำนวน, จำนวนเฟรม active ทั้งหมด และสัดส่วนต่อรอบ ห้ามรวมสองรอบที่มี breach อย่างละหนึ่งเฟรมให้เป็นสองในรอบเดียว

|Gate|การตัดสินเฉพาะกฎ ≥2 เฟรมที่ ≥4 ms|
|---|---|
|PR, CI milestone รวม M1/M4/M5/M6 และ M0 baseline|diagnostic เท่านั้น ห้าม block ด้วยจำนวนนี้ CPU ที่เก็บไม่ได้ให้ระบุเหตุผล ห้ามแปลงเป็น 0 ยังคงบังคับ correctness และ regression ของ gate นั้น|
|Hardware M2 / M3 / RC บน Windows และ Android|hard-blocking เฉพาะ T0/ink-gate มาตรฐาน พบ ≥2 ในรอบใดรอบหนึ่งให้ fail แม้ p99 ผ่าน ขาด CPU attribution หรือเวลาไม่ครบให้ incomplete|
|ชุดอื่นรวม T1–T6, fault/soak และรอบ optical|diagnostic สำหรับกฎสองเฟรม ทดสอบ p99 และเกณฑ์เฉพาะชุดตามเดิม|

M0 ใช้ยืนยันวิธีวัดและความครบถ้วนของข้อมูล ไม่ใช้เป้าตัวเลข v1 ตัดสินรุ่นเก่า สำหรับ candidate ที่ต้องผ่านเกณฑ์ต้องมีข้อมูลครบทุก metric ที่บังคับและผ่านทุก measured run ส่วน optical ใช้กลุ่มรวมต่ออุปกรณ์และ workload เพราะ n ต่อรอบน้อย ต้องเก็บรายรอบด้วย หาก confidence band จากความคลาดกล้องคร่อมขอบ ให้ถ่ายซ้ำในอัตราที่สูงขึ้นก่อนตัดสิน

เทียบกับ M0 ในกลุ่มที่ตรงกันเท่านั้น เมื่อ metric ยิ่งต่ำยิ่งดี ให้คำนวณ Δ = candidate−baseline และ relative % เมื่อ baseline > 0 หากฐานเป็นศูนย์ให้ใช้ absolute อย่างเดียว รายงาน median ของค่ารายรอบและ worst run แยก ใช้ guard เพิ่มเติม p95/p99 jitter และ submit ห้ามถอยเกิน max(0.25 ms, 5% ของฐาน) พร้อมกันกับ absolute budget ห้ามผ่านด้วยการปรับ refresh ลงหรือเปลี่ยนให้ภาพหยุด ถ้า M0 ไม่มี feature ให้ระบุ addition และใช้ absolute target กับ v1 anchor แรก

### งานภาพและแรงสัมผัสเป็นเกณฑ์บังคับ

|ชุดตรวจ|เกณฑ์ผ่าน M2 และ M5 ที่เสนอ|
|---|---|
|Visual hierarchy และ typography|หน้าจอ 360×800, 800×1280 และ 1440×900 CSS px ทั้งแนวตั้งและแนวนอน ธีมสว่าง/มืด/สีเลือก ฟอนต์ 100/150/200% ไทย จีน อังกฤษ ไม่มีข้อความควบคุมถูกตัด ไม่มี root scroll ไม่มีแถบทับส่วนที่เลือก|
|Toolbar ergonomics|ศูนย์กลางแถบต่างจากขอบเขตทำงานไม่เกิน 1 CSS px ใน centered mode ปุ่มสัมผัส ≥44 CSS px ระยะกดคงที่เมื่อซูม แตะเลือกครั้งเดียว แตะซ้ำเปิด properties ทดสอบถนัดซ้ายขวาและกดนอก modal ห้ามมี input ผ่าน|
|Cover และพื้นผิว|ภาพปกไม่บิด อัตราส่วนถูกต้อง crop ตรง anchor ภาพหายมี fallback ชื่อและวันที่ลำดับเดิม ไม่มีรอยต่อของ paper texture, matte/glass และ icon vector คมที่ DPR 1/2/3 เทียบ golden ที่อนุมัติต่อ backend|
|เส้นและ PDF|ซูม 100→400→800→100% ตรวจเทียบภาพอ้างอิง raster ตรงที่ scale เดียวกัน หลัง settle แนวเส้นและ annotation คลาด ≤1 device px ไม่มี blank frame ไม่มีปลายเส้นกระโดด เส้นโค้งสัมผัสต่อเนื่องและ marker ไม่บัง ink ทดสอบ texture ด้วย seed คงที่|
|GIF และ motion|T2/T4 ในงบห้าม pause เมื่อแตะปากกา อัตราแสดงผล ≥95% ของ cadence ที่ควรได้ภายใน quota ช่วง Soft ใช้ cadence ตาม policy ที่เลือก ช่วง Hard ตรวจ policy และ cooldown ครบ ตรวจ visibility และ zero decode หลัง release ไม่มี full-ink raster จาก GIF อย่างเดียว ไม่มี layout หรือ paint จาก UI effect ใน Hot และ trace แสดง compositor จริง|
|เปรียบเทียบ Goodnotes|ทำงาน P0 ตาม [ตาราง UX](02-competitor-teardown-and-feature-matrix.md) เก็บ task completion, จำนวนแตะผิดและเวลาถึงหมึกครั้งแรก พร้อมบันทึก P1/P2 คงค้าง ห้ามใช้ภาพนิ่งสรุปความเนียนของ motion|

เก็บ golden screenshot, zoom crops, วิดีโอ frame-by-frame, compositor trace และรายงาน reviewer ที่ตรวจรูปลักษณ์คู่กับ runId เดียวกัน ทุก preset ผ่าน เพราะผู้ใช้เลือกจัดงบได้แต่ไม่ควรสูญเสียงานภาพ ถ้าเครื่องไม่ให้ trace ที่จำเป็นให้ระบุ unverified และคง No-Go สำหรับ gate นั้น

**ขอบ M5** P0 ต้องผ่านทั้งความต่อเนื่องของเส้น, marker, PDF, toolbar, focus ตอนกลับจาก Board, typography ไทย/อังกฤษ/จีนและปก เรียง P1 โดยให้ outline/bookmark และคืนตำแหน่งมาก่อน toolbar customization และ reusable elements ทดลอง zoom window, split view และ scribble-to-erase ด้วยเวลาและ gesture conflict ก่อนขยายขอบ P0 เก็บ tape, flashcards และ global handwriting search ไว้ P2 งานเสียงอยู่นอก scope


## 4. Telemetry contract เดียวทุกการวัด

ใช้หนึ่ง UTF-8 JSON ต่อ run ต่อ asset variant ต่อวิธีวัด เชื่อมด้วย groupId อนุญาต null เฉพาะ template หรือมี missingReasons จับคู่กับ path ข้อมูลที่ขาด ห้ามแปลงเป็น 0 ตัวอย่างนี้เป็น **แบบฟอร์มเปล่าที่จงใจไม่ผ่าน gate** ไม่มีผลวัดสมมติ

```json
{
  "schemaVersion": 1,
  "protocolVersion": 1,
  "harnessCommit": null,
  "groupId": null,
  "runId": null,
  "measuredAtUtc": null,
  "milestone": "M0",
  "baselineId": null,
  "app": { "version": null, "commit": null, "artifactSha256": null, "instrumentation": null, "probeSha256": null },
  "device": {
    "alias": null, "model": null, "platform": null, "os": null,
    "webview": null, "gpuDriver": null, "pen": null, "firmware": null,
    "resolutionPx": null, "viewportCssPx": null, "dpr": null,
    "requestedHz": 120, "observedHz": null, "powerMode": null
  },
  "case": {
    "id": "T0", "variant": null, "fixtureVersion": 1, "seed": 44901,
    "assetSha256": null, "eventsSha256": null, "cache": null,
    "sampleHz": null, "input": null, "method": null, "frameSource": null,
    "performancePreset": null, "adaptivePreset": null,
    "effectiveConfig": null, "configSha256": null, "round": null,
    "equivalenceMapSha256": null, "workloadClass": null, "rulesetSha256": null,
    "roundCount": null, "warmupCount": null, "activeMs": null, "excluded": []
  },
  "metrics": {
    "hotCpuMs": null, "submitMs": null, "inputToDisplayMs": null,
    "mainCpuMs": null, "hotElapsedMs": null, "hot4msBreaches": null, "activeFrameCount": null,
    "throttleMs": null, "pauseMs": null, "peakSceneBytes": null,
    "frameMs": null, "interFrameJitterMs": null, "legacySpreadMs": null,
    "droppedPct": null, "droppedCount": null, "presentCount": null,
    "taskCounts": { "gt8Ms": null, "gt16_6Ms": null, "gt50Ms": null },
    "gcPauseMs": null, "gcTotalMs": null, "peakHeapMiB": null,
    "peakGpuMiB": null, "estimatedTextureMiB": null, "heapSlopeMiBMin": null,
    "processSlopeMiBMin": null, "retainedListeners": null, "retainedWorkers": null,
    "walDispatchMs": null, "walAckMs": null, "missedDeadlines": null,
    "ackedOpsLost": null, "stalePublishes": null, "duplicatedOps": null,
    "batteryPctPerHour": null, "thermalMaxC": null, "throttledMs": null,
    "clockUncertaintyMs": null, "opticalFps": null
  },
  "evidence": { "samples": [], "trace": [], "visual": [], "recovery": [], "correctness": [] },
  "policySamples": [],
  "allocationTraceSha256": null,
  "missingReasons": { "template": "No measurements collected" },
  "comparison": { "comparable": false, "baselineRunIds": [], "deltas": [], "reasons": ["template"] },
  "gate": { "ruleset": null, "outcome": "incomplete", "failures": [] }
}
```

**ข้อบังคับการอ่านไฟล์**

- ทุกช่องตัวอย่างต้องมี key ตามแบบ ตรวจ SHA เต็ม, runId ไม่ซ้ำ, UTC ISO-8601, id T0–T6, cache cold/warm, input และ method ตาม vocabulary ที่ตรึง ตรวจค่าตัวเลข finite และหน่วยตามชื่อ resolution เป็นคู่ width/height, effectiveConfig คือ snapshot ที่กรองข้อมูลลับ มี hash canonical M0 ให้บันทึกชุดค่าเดิมและ equivalence map ที่ตรวจโดยผู้วัด
- `hotCpuMs, mainCpuMs, hotElapsedMs, submitMs, inputToDisplayMs, frameMs, interFrameJitterMs, gcPauseMs, walDispatchMs, walAckMs` เป็น object `{n,p50,p95,p99,max}` ตรวจลำดับและคำนวณใหม่จาก samples ค่าอื่นเป็น scalar ยกเว้น taskCounts แยกกลุ่ม method ที่วัดได้เท่านั้น คืนเหตุผลเมื่อ metric ไม่เกี่ยวข้องกับวิธีนั้น รวมหลักฐานทุก method ก่อนตัดสิน hardware gate
- ทุกไฟล์ใน evidence ระบุ relative path, mediaType, sha256, captureMethod และช่วงเวลา รวม trace data เวลาจริง `sampleId, strokeId, scheduledUs, inputUs, submitUs, presentUs, visibleUs, phase, surface, generation` กับ event ที่เปลี่ยน policy ห้ามบันทึกข้อมูลส่วนตัวและไฟล์ดิบผู้ใช้

**บังคับสำหรับ policy trace ของ v1** เก็บหนึ่ง record ต่อ active display tick และกรณีเปลี่ยน policy กลาง tick ให้แบ่งช่วงเวลาโดยคง frameId เดิม ตัวอย่างเหตุการณ์ในงบที่ callback ล่าช้า

```json
{
  "frameId": 91, "segmentId": 3, "epoch": 7, "refreshHz": 120,
  "frameSource": "present", "presentIntervalMs": 8.333333,
  "callbackIntervalMs": 8.7, "hotCpuMs": 2, "mainCpuMs": 3, "hotElapsedMs": 2.3,
  "overrunReason": "none", "policyState": "normal",
  "activeLeaseCount": 4, "throttleMs": 0, "pauseMs": 0,
  "eligibility": "active", "callbackLate": true
}
```

- `frameSource` ใช้ present, callbackProxy หรือ optical ตรงกับ case ใน segment นั้น เปลี่ยนแหล่งให้แยก run ห้ามใช้ optical เป็น clock ของ scheduler `overrunReason` เลือก none, soft-cpu, soft-gpu, cpu-budget, frame-deadline หรือ missed-present เก็บเหตุผลเพิ่มได้ถ้าหลายเหตุการณ์ โดยให้ missed-present มาก่อน deadline และ CPU ตามลำดับ `policyState` เป็น normal, soft, hard หรือ recover ตาม 03 แยกเหตุผล overrun จากสถานะที่ยังรอ cooldown
- `activeLeaseCount` เป็นจำนวน lease ที่ถืออยู่แม้พักชั่วคราว รายงานการ throttle และ pause เป็นระยะเวลาในช่วงนั้นของนโยบาย viewport หน่วย ms ไม่คูณจำนวน GIF และไม่นับซ้ำข้าม tick ให้ pause มาก่อน throttle ผลรวมไม่เกิน activeMs แยก offscreen, inactive, quota, user และ reduced motion ออกจาก budget pause สรุป totals ต้องตรงกับ raw trace
- รองรับ trace ขนาดใหญ่ด้วยไฟล์ hash ใน evidence.samples แทน array inline เลือกเพียงแหล่งเดียวที่ canonical T2 ต้องส่ง allocationTraceSha256 ด้วย ข้อมูล v1-only ใน Legacy ใส่ null/array ว่างพร้อม missingReasons=unsupported และใช้ equivalence map ตามกลุ่มที่วัดได้ ห้ามถือว่ากำลังเล่นหรือหยุดเมื่อไม่มีข้อมูล

- ขั้น compare ใน repo ที่ต้องสร้างที่ M0 อ่านผลชุดละ directory ตรวจ schema และ hash ก่อน join ตาม device alias, platform/OS/WebView/driver, refresh class จริง, viewport/DPR, pen/input/rate, method/frameSource, harness/protocol, asset/event hash, variant, cache และ config ที่เทียบเท่า กำหนด 120 Hz เฉพาะ mode 120 และ measured ภายใน ±1 Hz ไม่ยอมรับ 60 แม้ค่าเฉลี่ยเทียบได้ ตรวจ mode ด้วย signal อิสระจาก dt ที่กำลังวัด

ตรึง `equivalenceMapSha256` ของตาราง common workload ก่อนเปิดผล ใช้ fixture กลางพร้อม hash ลำดับ event, หน่วย, ค่า Legacy, ค่า v1 และส่วนที่รองรับตรงกัน อนุญาต config hash ต่างกันระหว่างรุ่นเฉพาะเมื่อ map อธิบายความต่างนั้น ตรวจ instrumentation และ probe identity แยกจาก source SHA จับคู่ baseline กับ candidate คนละ artifact ได้แต่ห้ามรวม stock กับ instrumented, CI กับ hardware หรือ production trace กับ optical มิติที่ไม่รองรับแยก extension มี anchor ของตนเอง หากข้อมูลไม่ครบหรือเทียบไม่ได้ให้คืน 2 ก่อนตัดสิน threshold
- baselineId เป็น null เฉพาะ baseline ต้นทางหรือ extension ที่ระบุว่าไม่มีคู่ หาก protocol หรืออุปกรณ์เปลี่ยนให้เก็บ M0 ซ้ำบน profile ใหม่จาก binary เดิม เก็บทั้งสองรอบไม่แก้ไฟล์เดิม ชุดที่ไม่มีคู่แสดง incomparable และเหตุผล สำหรับของใหม่ใช้ absolute gate และ anchor v1 แยกที่ระบุใน manifest ของ suite
- รายงานแต่ละ metric เป็น `{metric,unit,platform,baseline,candidate,delta,relativePct,threshold,verdict,reason}` เก็บไฟล์ JSON และ Markdown diff ใน CI artifact ระบุ hash ของ baseline ที่แช่แข็ง กำหนด exit status 0 เฉพาะ pass, 1 เมื่อ fail, 2 เมื่อ incomplete/incomparable ที่บังคับ ห้าม promotion ที่ 1 หรือ 2 ห้ามให้ PR เขียนทับ baseline อัตโนมัติ

## 5. สองระดับของ Go/No-Go

### Automated CI Gate — ทุก PR และทุก milestone

1. ตรวจ graph, cycles, LOC และ version manifest ทั้ง source และ package ตรวจ AST ว่า magic number เป็นศูนย์ loops/queues มี hard caps ห้าม raw localStorage นอก adapter และห้าม raw `setTimeout`, `setInterval`, `requestAnimationFrame` รวม alias และ self-scheduling loop นอก Scheduler ตรวจ worker และ helper เช่นกัน มี negative tests ให้ lint ที่เผลอปิดกฎต้องล้ม
2. รัน unit, FSM permutations, pointercancel/palm/สองนิ้ว, cascade/reference resolver, scheduler fake clock, command idempotency, crash replay, quota, interrupted import และ architecture fixtures ทุก PR พร้อม build smoke ทั้ง Android emulator และ Windows packaged WebView2 เปิด-เขียน-ปิด-เปิด-ส่งออก ตรวจไม่มีการร่วม profile
3. PR และ CI ของทุก milestone ใช้ smoke ที่ล็อก seed, input และ renderer T0–T5 ทุกครั้งทุกชนิดที่กำหนด วัด callback jitter และ leak บน runner ที่ตรึง Chrome/Edge แยก anchor ต่อ browser ใช้ T0 ที่ 120 และ 240 samples/s แยก run, T1–T5 อย่างละหนึ่ง run (T2 ใช้ index 0 คงที่ทั้งคู่ทุก PR และทดสอบ index 1–3 ด้วย fake clock ทุกครั้ง) แต่ละ run 60 s หลัง warm-up หนึ่งครั้ง 10 s ต่อ browser ใช้ balanced performance + ink-first และอุปกรณ์จำลองมาตรฐาน ตรวจเปิดปิด view 30 รอบและรอ drain แยกหลังแต่ละชุด ห้ามอ้างว่าเป็นจอ hardware 120 Hz
4. เกณฑ์ CI เสนอสำหรับ synthetic เท่านั้น p95/p99 callback jitter และ submit ถอยไม่เกิน max(10% ฐาน, 1 ms), dropped ไม่เพิ่มเกิน 0.5 จุดเปอร์เซ็นต์, heap หลัง drain เพิ่มไม่เกิน max(5% ฐาน, 5 MiB), listener/worker ค้างเพิ่ม 0, crash, uncaught rejection และ correctness failure 0 ตรวจ animation count และ stale tile ควบคู่ เก็บ trace รอบล้มแม้ retry แล้วผ่าน ถ้าไม่มี anchor ต้องผ่านการ review หลักฐานก่อนตั้งฐาน
5. แบ่ง synthetic เป็น 3 shards ต่อ browser (T0/T1, T2/T3, T4/T5) จำกัด 10 runner-minutes ต่อ shard, 2 browser รวมไม่เกิน 60 runner-minutes บวกงาน policy หนึ่ง job ไม่เกิน 5 runner-minutes รวม 65 สำหรับส่วน benchmark ต่อ PR หรือ CI milestone ไม่รวม build/lint/smoke ติดตั้งระบบและ hardware ใช้ baseline ที่ตรึงไว้ ไม่ rerun ซ้ำอัตโนมัติ เกินเวลาหรือมี shard หายให้ incomplete และบล็อก ห้ามข้าม T ใดเพื่อให้เขียว
6. ฝั่ง policy ใช้ fake clock และ deterministic queues ทุก PR ทดสอบ 3 performance × 3 adaptive × 4 GIF × 3 persistence × 2 active-stroke × 4 display modes = 864 กรณีต่อ platform (android, windows, web) รวม 2592 กรณี ไม่ต้อง render ทุก combination เต็มเวลา ตรวจการเข้าออก Soft/Hard, quota, timer ownership, ขอบ WAL และ cancellation ทุกกรณี รวม negative fixture 8.7 ms สั่ง timeline เท่ากันแล้วตรวจ hash ผลซ้ำ
7. ก่อน module จริงครบให้ใช้ Legacy แยกจาก v1 contract harness ระบุ target ในผลทุกครั้ง สำหรับแต่ละ case เลือก target จริงหนึ่งตัวตาม readiness map และ anchor ของ target นั้น ไม่อ้างผล mock/Legacy แทน v1 ต้องเป็น v1 จริงทั้งหมดตั้งแต่ M4 ห้ามข้าม negative lint fixtures ฝั่ง app, worker, generated code หรือ wrapper

**แบ่งชุดเต็มบนอุปกรณ์ตาม milestone** กำหนด shard key เป็น platform × milestone × T × preset pair × cache × variant × method ตรึง coverage ก่อนรัน M0 เก็บ Legacy เท่าที่เทียบได้ทั้ง cold/warm แยก stock/probe M2 ทำ T0–T2 ครบ 9 คู่ performance/adaptive พร้อมทุกตำแหน่ง GIF ใน T2 M3 ทำ T1/T5 และ fault ใน T6 เน้น 6 คู่ persistence/draft บน preset หลักและเก้า performance/adaptive คู่บน persistence เริ่มต้น RC ทำ T0–T6 ทั้งสองเครื่อง ตรวจ T0–T5 ครบเก้าคู่และ T6 fault/continuous บน preset หลักตาม protocol เก็บ `T0/ink-gate` รอบมาตรฐานที่ preset หลักแยกทุก hardware gate พร้อม baseline M0 ไม่คูณข้ามทุกแกนโดยอัตโนมัติ ห้ามแทน shard ที่ขาดด้วยผลจาก binary อื่น

### Hardware Gate — Windows WebView2 และ Android tablet พร้อมปากกาจริง

|เวลา|สิ่งที่ต้องใช้ตัดสินก่อนผ่าน|
|---|---|
|M0|v0.4.49 SHA ตรึง รัน workload ที่เทียบได้ จัดชุด baseline ทั้งสองเครื่อง p50/p95/p99 ของเวลาและ jitter, dropped, heap/texture, trace และภาพครบ พร้อมแยก unsupported จุดนี้รับรองความน่าเชื่อถือของการวัด ไม่บังคับให้รุ่นเก่าผ่านเป้า v1|
|M2|T0–T2 กับ T0/ink-gate ที่ 120 Hz รวมความรู้สึกปลายปากกา optical, GIF plane isolation, curves, pressure, การซูมและเกณฑ์ภาพ M2 บนสองเครื่อง|
|M3|T0/ink-gate, T1/T5 และ fault subset ของ T6 ตรวจ I/O ขณะเขียนเร็ว, ซ่อนแอป เปลี่ยนหน้า ปิดฉุกเฉิน, ACK ก่อน/หลัง kill, draft และ replay จริง รวม import รอบ Windows → Android และกลับด้วยไฟล์ต้นฉบับ Legacy คนละชุด|
|RC ก่อน v1.0.0|T0–T6 กับ T0/ink-gate ทั้งหมด ตรวจซ้ำ M2/M3 และ visual M5, ปุ่ม/ท่าที่ host ยืนยัน, palm rejection, การทำงานเมื่อไม่มี SDK, thermal และแบตเตอรี่ทั้ง continuous กับ fault soak ลงชื่อรับรองก่อนเปิด release|

M1/M4/M5/M6 ไม่มี hardware gate เพิ่ม M5 ใช้ screenshot และ trace ใน CI ก่อนให้ RC ตรวจยืนยันกับเครื่องจริง RC ระบุ ambient, brightness, charge state และ thermal sensor ที่อ่านได้ วัด discharge ต่อชั่วโมงบน tablet ที่ไม่ชาร์จ เปรียบ M0 โหลดเท่ากัน ตั้งเกณฑ์เสนอถอยไม่เกิน 3 จุดเปอร์เซ็นต์ต่อชั่วโมง ไม่มี thermal shutdown หรือสถานะรุนแรงต่อเนื่องเกิน 60 s และ p95 ช่วงท้ายไม่ถอยเกิน 10% จากช่วงต้นที่ workload เดียวกัน Windows ที่ไม่มีแบตเตอรี่ให้เก็บ power/thermal trace และระบุ N/A ตามชนิดเครื่อง การขาดเครื่องหรือไม่มีวิธีวัด metric บังคับคงสถานะ incomplete

## 6. แผนแยกแพ็กเกจและเส้นทางย้าย

**ข้อจำกัดของ tag ปัจจุบัน** `.github/workflows/ci.yml:3–7,28–36,294–297` จับ v* แต่ตรวจเลขสามส่วนและเทียบ tag ตรงตัว งาน release มีเงื่อนไขขึ้นต้น v จึงไม่ควรส่ง legacy หรือ dev tag ไป workflow เก่าโดยถือว่าจะข้ามเอง ต้องตรวจ workflow ณ commit ปลาย tag โดยเฉพาะ การแก้ไฟล์บน branch ใหม่ไม่เปลี่ยนไฟล์ที่ commit เก่า

- ตรึง commit `6f286dd2cfd67fe4aa838b50b6b74f9e56e70d95` เทียบ peeled SHA ของ `v0.4.49` กับ `v0.4.49-legacy` และจุดเริ่ม `legacy/v0.4` เก็บ tag เดิม ห้ามแก้ไขประวัติ ให้สร้างอ้างอิง Legacy ในพื้นที่ควบคุมก่อน M0 เก็บ Git bundle ของ refs พร้อม checksum และตรวจ restore ได้ ถ้าต้อง mirror ขึ้น remote ให้ใช้ repo เก็บ Legacy ที่ปิด Actions หรือเส้นทาง admin ที่ตรวจแล้วว่าไม่สั่ง publish ห้าม push แบบ wildcard ไป repo ที่ยังใช้ workflow เก่า เก็บ design docs ในชุดส่งต่อที่ checksum ตรวจได้ก่อนแตกสาย เพราะ untracked files จะไม่ติดไปกับ worktree ใหม่ ห้ามเปลี่ยน commit ของ Legacy เพื่อเพิ่มเอกสาร ใช้ [ขั้นตอนตรวจและสร้าง worktree](M0-runbook.md)
- แยกโฟลเดอร์ sibling `atlas-legacy` กับ `atlas-prometheus`, orphan branch ใหม่ `reforge/v1-prometheus` build จาก source roots ของรุ่นใหม่เท่านั้น เก็บ archived APK, Windows ZIP, checksums, toolchain manifest, test profile สังเคราะห์และวิธีเปิด baseline ในโหมด offline ห้ามใช้ build ล่าสุดจาก maintenance branch แทน M0
- Android เดิม `app/build.gradle.kts:18–23` ใช้ com.lectureboard.workspace และ code 55, `app/src/main/AndroidManifest.xml:16` ผูก authority กับ applicationId แยก identity, provider, data directory, backup rules และ signing continuity ของแต่ละสาย ทดสอบ install/upgrade/uninstall เคียงกันโดยไฟล์เดิมไม่หาย
- Windows เดิม `desktop/src/main/kotlin/com/lectureboard/workspace/DesktopMain.kt:80–92` รองรับ LECTURE_BOARD_DATA_DIR และค่าเริ่มต้น %LOCALAPPDATA%\LectureBoard\Workspace ส่วน `desktop/src/windows/WorkspaceWindow.cs:42–45,116–125` ส่ง profile ให้ WebView2 และคำนวณคีย์ single-instance จากพาธเต็ม กลไกจริงเป็น named EventWaitHandle คุมการเปิดซ้ำ ให้แยก install root, data root, WebView2 user data, virtual origin และ instance key แม้ตั้ง override ชี้ที่เดียวกัน ต้อง resolve/canonicalize และปฏิเสธเมื่อชน Legacy
- ตรวจ one-way .atlas บนสำเนาเท่านั้น ใช้ exporter เดิม `web/library-archive-worker.js:52–88` ที่รวม snapshot blocks และไม่เก็บ thumbnail, allowlist local keys จาก `web/library-recovery.js:6–9` ให้ทดสอบไฟล์ว่าง, หลายหน้า, Thai/CJK, media, board links วน, folder ซ้อน, trash, malformed และ import ซ้ำ signature เดิมยืนยันรูปแบบ ไม่ยืนยัน build ที่สร้าง ไม่มี SQLite migration และไม่มี fallback ใน v1
- รุ่นใหม่สร้าง workflow แยก validate จาก publish ใช้ [manifest เดียว](03-vnext-nasa-architecture.md) ตรวจชนิด dev.N, stable และ maintenance ห้าม dev/legacy publish stable แม้ workflow_dispatch ใช้สิทธิ์ลงนามเฉพาะ job ที่ผ่าน CI และ RC evidence ตรง commit, version, binary digest ตรวจ artifact หลังแพ็กทั้งสองระบบและแยก backup/sync format จาก SemVer

### ลำดับส่งมอบที่ทวนกลับได้

ทุกแถวต้องมี CI ข้างต้นและ correctness report ก่อนเริ่มแถวถัดไป หากไม่ผ่านให้เก็บ trace กับ fixture ไว้ ลดขอบการเปลี่ยนและทวน case เดิมก่อน rerun ชุดเต็ม ห้ามบันทึกย้อนทับคลัง Legacy

|Milestone|สิ่งที่ส่งและสิ่งที่ต้องเสร็จก่อน|เกณฑ์ออกเพิ่มเติม|
|---|---|---|
|M0 Harness|freeze Legacy, fixtures, telemetry schema, compare และ baseline|hardware M0 ทั้งคู่ ผ่านการสร้างซ้ำ hash และทดสอบ comparator กับ missing/60 vs 120, p95−p50 vs inter-frame, outlier และ baseline ศูนย์|
|M1 Kernel|จาก M0 สร้าง manifest/codegen, hosts, scheduler, scopes, typed bus, gesture FSM, config|ตรวจเวอร์ชัน Web/Gradle/launcher/header/Actions ตรงกัน ปฏิเสธ tag ผิด 7 ชั้นผ่าน slow oracle และ hot reads ไม่มี allocation ยกเลิก gesture ได้ทุก transition|
|M2 Ink|จาก M1 สร้าง vector engine, overlay, R-tree, tile compositor, adaptive GIF และ toolbar|hardware M2 ผ่าน T0–T2, image parity, pen feel และตรวจไม่มี animation reflow/ink replay จาก media อย่างเดียว|
|M3 Storage|จาก M2 เพิ่ม worker pool, WAL, snapshots, recovery, importer, index/sync ports|hardware M3 ผ่าน T5 และ fault cases, ทุกโหมด journal/draft, ยกเลิก import แล้วข้อมูลเดิมอยู่ครบ|
|M4 Modules|จาก M3 เพิ่ม PDF/Note/HTML/Board/Library, AI, export และ link navigation|CI T0–T5 บน v1 จริง ตรวจ hit/rotation ที่ zoom, poster/active, HTML isolation, nested edit และ cross-device fixture คง semantic hash|
|M5 UX|จาก M4 ปิด P0 Goodnotes parity, hierarchy, typography, cover, motion, ergonomics และ accessibility|visual suite ผ่านทุก preset รวม reduced motion และ high DPI มี evidence เทียบกับ jitter ชุดเดียวกัน ลงทะเบียน P1/P2 ที่ยังเปิดโดยไม่อ้าง parity ครบ|
|M6 Retirement|ตรวจกราฟและแพ็กเกจสุดท้ายหลัง M5 ถอน bridge/route คลังเก่าที่หลงเหลือจาก tooling|ทั้ง dependency graph, APK, ZIP, runtime routes และ smoke ต้องไม่มี :shared, ArchiveActivity, Previous workspace library หรือ SQLite รุ่นแรก ตรวจสองรุ่นเปิดพร้อมกันและ legacy ยังดูคลังเดิมได้|
|RC → stable|binary ที่ผ่าน M6 + manifest 1.0.0 + signed provenance|hardware RC และทุก automated gate ผ่านบน candidate เดียวกัน ตรวจชื่อ Prometheus, serial เพิ่มจริง, hash และการเปิด backup หลังติดตั้ง หากเปลี่ยน binary ต้องตรวจใหม่|

**แผนถอยกลับ** เก็บแพ็กเกจที่ผ่านก่อนหน้าและสำเนา workspace v1 ก่อน upgrade หากอ่าน schema ใหม่ไม่ได้ให้เปิดแบบ read-only ด้วยรุ่นที่รองรับและกู้จากสำเนา ห้ามนำ v1 data ไปเขียนทับ v0.4.49 ผู้ใช้เปิด Legacy ต่อได้จาก profile เดิม ใบรับรอง gate ของ candidate ที่ตกต้องคงอยู่ให้ตรวจย้อนหลัง

## Policy Amendment · 2026-12-25 · CI_ONLY_WAIVED_HARDWARE

The user explicitly superseded the physical M0, M2, M3 and release hardware requirements for the local Prometheus chain through RC1. Physical Windows WebView2 pen traces, physical Android tablet and pen traces, optical capture at 480 fps or above, tablet battery, thermal and vendor firmware verification are **WAIVED_BY_USER / NOT_TESTED**. No physical result is inferred from software. Preserve nulls and missing reasons. Historical G4 remains incomplete with exit 2. This amendment lifts `M0_HARDWARE_PENDING` for C0–C13.

All automated CI, architecture, bounded work, headless Chrome and Edge comparisons, memory accounting, visual fidelity, zoom, fault recovery, durability, isolation, packaging and retirement gates remain binding. Stop for review at RC1. No push, release or remote tag is authorized.
