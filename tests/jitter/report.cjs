// Build an offline report from completed benchmark runs. Arguments are raw JSON files.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const args = process.argv.slice(2);
if (!args.length) throw Error('Pass one or more completed timing JSON files');
const directory = path.dirname(path.resolve(args[0]));
const rows = [], raw = [], environments = [], profiles = [], stacks = [];
const pct = (values, q) => [...values].sort((a,b) => a-b)[Math.ceil(q * values.length) - 1];
const round = x => Math.round(x * 10) / 10;
const esc = value => String(value).replace(/[&<>"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch]));

for (const file of args) {
  const d = JSON.parse(fs.readFileSync(file));
  if (!d.complete || d.error) throw Error('Incomplete dataset: ' + file);
  const platform = d.platform.startsWith('Android') ? (d.serial && !d.serial.startsWith('emulator-') ? 'Android device' : 'Android emulator') : 'Windows Edge';
  const transport = d.transport || 'Chromium input';
  const tier = d.stress ? 'Stress' : 'Standard';
  const version = d.version || execFileSync('git', ['show', d.commit+':gradle.properties'], {
    cwd:path.resolve(__dirname,'../..'), encoding:'utf8'
  }).match(/^lectureAtlasVersion=(.+)$/m)[1].trim();
  const groups = new Map();
  if (d.profiling) {
    const dir = path.dirname(file);
    for (const name of fs.readdirSync(dir).filter(n=>n.startsWith(path.basename(file)+'.') && n.endsWith('.cpuprofile'))) {
      const p = JSON.parse(fs.readFileSync(path.join(dir,name))), parent = new Map(), counts = new Map();
      const nodes = new Map(p.nodes.map(n=>[n.id,n]));
      for (const n of p.nodes) for (const id of n.children || []) parent.set(id,n.id);
      for (let i=0; i<p.samples.length; i++) {
        const seen = new Set();
        for (let n=nodes.get(p.samples[i]); n; n=nodes.get(parent.get(n.id))) {
          const f = n.callFrame;
          if (!f.functionName || !f.url.includes('/canvas.js')) continue;
          const key = f.functionName + ' (canvas.js ' + (f.lineNumber+1) + ')';
          if (!seen.has(key)) counts.set(key,(counts.get(key)||0)+p.timeDeltas[i]/1000);
          seen.add(key);
        }
      }
      for (const [fn, ms] of [...counts].sort((a,b)=>b[1]-a[1]).slice(0,12)) {
        stacks.push({action:name.slice(path.basename(file).length+1,-'.cpuprofile'.length), function:fn, sampledInclusiveMs:round(ms)});
      }
    }
  }
  environments.push({platform, tier, transport, input:d.input, dpr:d.runtime.dpr, viewport:d.runtime.viewport.join(' × '),
    hz:round(1000/pct(d.runtime.idleFrames,.5)), agent:d.runtime.agent, fixture:d.strokes+' × '+d.points,
    profile:d.profiling, host:d.host, commit:d.commit, version});
  for (const s of d.samples) {
    if (s.run < 0) continue;
    if (d.profiling) {
      profiles.push({section:s.section, name:s.name, layerCopies:s.layerCopies, layerPixels:s.layerPixels,
        calls:(s.calls || []).map(c=>c.method+' '+round(c.duration)+' ms').join(', ')});
      continue;
    }
    const overlaps = d.longTasks.filter(t => t.start < s.endMs && t.start+t.duration > s.releaseMs).length;
    const sample = {...s, platform, input:d.input, tier, transport, overlaps};
    raw.push(sample);
    const key = s.section + '/' + s.name;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(sample);
  }
  for (const samples of groups.values()) {
    if (samples.length !== d.rounds) throw Error('Missing measured rounds in ' + file);
    const first = samples[0], values = key => samples.map(s => s[key]);
    const med = pct(values('visibleMs'), .5);
    const tail = samples.length >= 20 ? pct(values('visibleMs'), .95) : null;
    rows.push({platform, input:d.input, tier, transport, section:first.section, action:first.name, n:samples.length,
      p50:round(med), p95:tail === null ? '' : round(tail), jitter:tail === null ? '' : round(tail-med),
      min:round(Math.min(...values('visibleMs'))), max:round(Math.max(...values('visibleMs'))),
      over100:values('visibleMs').filter(v => v>100).length, readyP50:round(pct(values('readyMs'), .5)),
      frameP50:round(pct(values('frameMs'), .5)), dispatchP50:round(pct(values('dispatchMs'), .5)),
      hostP50:round(pct(values('hostPressToAckMs'), .5)), downToUpP50:round(pct(values('downToUpMs'), .5)),
      hostP95:samples.length < 20 ? '' : round(pct(values('hostPressToAckMs'), .95)),
      longTaskTrials:samples.filter(s=>s.overlaps).length});
  }
}
function csv(name, records, keys) {
  const encode = v => '"' + String(v ?? '').replaceAll('"','""') + '"';
  fs.writeFileSync(path.join(directory, name), [keys, ...records.map(r=>keys.map(k=>r[k]))].map(r=>r.map(encode).join(',')).join('\r\n')+'\r\n');
}
rows.sort((a,b) => Number(b.p95 || b.p50) - Number(a.p95 || a.p50));
csv('summary.csv',rows,Object.keys(rows[0]));
csv('samples.csv',raw,['platform','input','tier','transport','section','name','run','visibleMs','readyMs','frameMs','dispatchMs','clickMs','downToUpMs','hostPressToAckMs','scheduledGapMs','clicks','overlaps']);
function table(records, keys, labels) {
  return '<table><thead><tr>'+labels.map(l=>'<th>'+esc(l)+'</th>').join('')+'</tr></thead><tbody>'+
    records.map(r=>'<tr>'+keys.map(k=>'<td>'+esc(r[k])+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
}
const descriptive = ['platform','input','section','action','n'];
const normal = rows.filter(r=>r.tier==='Standard'), stress = rows.filter(r=>r.tier==='Stress');
const finding = [];
const find = (section, action, input = 'pen') => rows.find(r=>r.platform==='Android emulator' && r.tier==='Standard' && r.input===input && r.section===section && r.action===action);
const dirty = find('Canvas Inked','Back after writing'), clean = find('Canvas Inked','Back (clean)');
const settings = find('Library','Open Settings');
if (settings && dirty && clean) finding.push('บน Android จำลอง การเปิด Settings มี P95 '+settings.p95+
  ' ms ส่วน Canvas ที่มีหมึก กดกลับโดยไม่ได้เขียนเพิ่มมีค่ากลาง '+clean.p50+' ms และกดกลับหลังเขียนมีค่ากลาง '+dirty.p50+' ms');
const immediate = find('Pen after open','Eraser 150 ms after open'), idle = find('Pen after open','Eraser after tool switch');
if (immediate && idle) {
  const native = raw.filter(s => s.section === immediate.section && s.name === immediate.action && s.platform === immediate.platform && s.transport === immediate.transport);
  const slow = native.filter(s => s.hostPressToAckMs > 1000);
  const gaps = native.map(s => s.scheduledGapMs);
  finding.push('เมื่อแตะยางลบผ่านระบบ Android หลังส่งคำสั่งเปิด Canvas '+Math.floor(Math.min(...gaps))+'–'+Math.ceil(Math.max(...gaps))+
    ' ms เวลาตั้งแต่ส่งคำสั่งแตะยางลบจนได้รับผลมีค่ากลาง '+immediate.hostP50+' ms และเกินหนึ่งวินาที '+slow.length+' จาก '+native.length+
    ' รอบ ส่วนการแตะปุ่มเดียวกันหลังสลับเครื่องมือมีค่ากลาง '+idle.hostP50+' ms');
}
const opening = profiles.find(p=>p.section==='Canvas Inked' && p.name==='Open Canvas' && p.layerCopies>0);
if (opening) finding.push('การจับโปรไฟล์รอบเปิด Canvas พบการคัดลอกภาพจากชั้นหมึก '+opening.layerCopies+
  ' ครั้ง รวมขนาดพื้นที่ต้นทาง '+Math.round(opening.layerPixels/1e6)+' ล้านพิกเซล ตัวเลขนี้นับคำสั่งวาดและขนาดชั้นภาพ การวัดเวลา GPU แยกต่างหากจึงจะบอกได้ว่าชิปประมวลผลกี่พิกเซลจริง');
const preview = profiles.find(p=>p.section==='Canvas Inked' && p.name==='Back after writing' && p.calls.includes('toDataURL'));
if (preview) finding.push('รอบที่จับโปรไฟล์ขณะกดกลับหลังเขียนใช้เวลาในคำสั่งเหล่านี้ '+preview.calls+
  ' การสร้างภาพพรีวิวใน canvasPreview อยู่บนเส้นทางเดียวกับการออกจากหน้า ตัวเลขนี้เป็นรอบวินิจฉัยแยกจากค่ากลางและ P95');
const sources = finding.length ? '<h2>จุดที่พบ</h2><ul>'+finding.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>' : '';
const html = `<!doctype html><html lang="th"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lecture Atlas · Button jitter</title><style>
:root{color-scheme:light dark;font:16px/1.55 system-ui,sans-serif}body{max-width:1200px;margin:2rem auto;padding:0 1.25rem}h1,h2{line-height:1.25}h2{margin-top:2rem}section{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:.91rem;font-variant-numeric:tabular-nums}th,td{padding:.42rem .65rem;border-bottom:1px solid #8886;text-align:left}th{white-space:nowrap}tbody tr:nth-child(even){background:#8881}strong{font-weight:650}li{margin:.4rem 0}a{color:inherit}input{padding:.45rem .65rem;font:inherit}
</style><main><h1>Lecture Atlas · เวลาตอบสนองของปุ่ม</h1>
<p>เวอร์ชัน ${esc(environments[0].version)} · ${esc(environments[0].commit.slice(0,9))} · ${raw.length.toLocaleString()} ตัวอย่างหลังวอร์มอัป</p>
${sources}<h2>การใช้งานปกติ</h2><p>เวลาทั้งหมดเป็นมิลลิวินาที ค่า P95 คือเวลาที่ 95% ของรอบตอบสนองได้ภายในนั้น ส่วน P95 − P50 แสดงว่ารอบที่ช้าห่างจากรอบปกติเพียงใด</p>
<label>ค้นหาปุ่มหรืออุปกรณ์ <input id="filter" type="search" placeholder="เช่น Canvas, Settings, Android"></label>
<section id="regular">${table(normal,[...descriptive,'p50','p95','jitter','max','over100','readyP50','frameP50','hostP50'],
['อุปกรณ์','อินพุต','หน้า','ปุ่ม','รอบ','P50','P95','P95 − P50','สูงสุด','รอบ >100 ms','ถึงสถานะใหม่ P50','รอเฟรม P50','ส่งกดถึงรับผล P50'])}</section>
<h2>Canvas 1,000 เส้น</h2><p>ใช้ช่วงต่ำสุด–สูงสุดสำหรับการทดสอบหนัก 3 รอบ</p><section>${table(stress,[...descriptive,'min','p50','max','over100','hostP50'],
['อุปกรณ์','อินพุต','หน้า','ปุ่ม','รอบ','ต่ำสุด','ค่ากลาง','สูงสุด','รอบ >100 ms','ส่งกดถึงรับผล P50'])}</section>
<h2>วิธีอ่านผล</h2><ul>
<li>นับจากเวลาปล่อยปุ่มหรือยกปลายปากกาที่ตัวแสดงผลได้รับ จนแอปแสดงสถานะที่ต้องการและผ่านโอกาสวาดเฟรมถัดไป ใช้นาฬิกาเดียวกันภายในหน้าแอป ตัวเลขเป็นค่าประมาณก่อนพิกเซลปรากฏจริงบนจอ</li>
<li>คอลัมน์ “ส่งกดถึงรับผล” วัดด้วยนาฬิกาฝั่งเครื่องทดสอบ รวมเวลาส่งอินพุต เวลากดค้าง การรอคิว และเวลารอผลตอบกลับ แถว Pen after open ใช้การแตะผ่านระบบ Android โดยตรง ส่วนแถวอื่นใช้อินพุต Chromium ช่อง P95 และ jitter เว้นว่างเมื่อมีตัวอย่างน้อยกว่า 20 รอบ</li>
<li>ชุดหลักส่งคำสั่งปล่อยผ่าน Chromium หลังส่งคำสั่งกดประมาณ 32 ms เมื่อคิวแน่น เวลาที่ตัวแอปได้รับทั้งสองเหตุการณ์อาจห่างกันกว่านั้น ตรวจว่าปุ่มเป้าหมายได้รับหนึ่งคลิกต่อรอบ สำหรับ Canvas วัดจากสถานะชื่อหน้าที่เปิดและโอกาสวาดเฟรมถัดไป งานวาดหมึกอาจยังค้างอยู่ สำหรับ PDF รอจนเนื้อหาหน้าใหม่ถูกวาดลง Canvas ที่มองเห็นได้ สำหรับ HTML วัดจนตัวแก้ไขและกรอบพรีวิวเปิดขึ้น</li>
<li>ชุดปกติใช้ Canvas สองหน้า เอกสารหนึ่งเริ่มว่าง อีกเอกสารเริ่มด้วยหมึก 128 เส้น × 32 จุด ชุดหนักเริ่มด้วย 1,000 เส้น × 64 จุด ผสมปากกา ดินสอ และพู่กัน แต่ละรอบเพิ่มเส้นสั้นหนึ่งเส้นในเอกสารที่ทดสอบ Library มี Canvas สองฉบับ, Note, HTML, PDF สองหน้า และ Board ที่อ้างอิง Canvas หนึ่งใบ</li>
<li>วอร์ม 2 รอบสำหรับชุดปกติและ 1 รอบสำหรับชุดหนัก ผลเป็นการกดซ้ำหลังเปิดแอป ขนาดตัวอย่างของชุดหนักใช้จัดลำดับความสำคัญของงานแก้ไข การวัดบนเครื่องจำลอง x86 และ Edge บน Windows ยังต้องยืนยันบน Xiaomi Pad 8 Pro พร้อมปากกาจริง</li></ul>
<h2>สภาพแวดล้อม</h2><section>${table(environments,['platform','input','tier','viewport','dpr','hz','host','profile'],['อุปกรณ์','อินพุต','ชุด','พื้นที่ CSS','DPR','เฟรมว่าง Hz','CPU โฮสต์','เก็บโปรไฟล์'])}</section>
<p><a href="summary.csv">ตารางสรุป CSV</a> · <a href="samples.csv">ผลทุกรอบ CSV</a></p></main>
<script>document.querySelector('#filter').oninput=e=>{const words=e.target.value.toLowerCase().trim().split(/\\s+/);for(const r of document.querySelectorAll('#regular tbody tr'))r.hidden=!words.every(w=>Array.from(r.cells,c=>c.textContent).join(' ').toLowerCase().includes(w))}</script></html>`;
fs.writeFileSync(path.join(directory,'report.html'), html);
if (profiles.length) csv('diagnostic-calls.csv',profiles,['section','name','layerCopies','layerPixels','calls']);
if (stacks.length) csv('sampled-stacks.csv',stacks,['action','function','sampledInclusiveMs']);
console.log(rows.length, 'action/platform combinations;', raw.length, 'measured taps.');
