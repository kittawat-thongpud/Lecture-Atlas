// The gap between median and p95 measures variability. Always show the absolute tail too.
const fs = require('node:fs');
const [candidateFile, baselineFile] = process.argv.slice(2);
function read(file) {
  const d = JSON.parse(fs.readFileSync(file,'utf8'));
  if (!d.complete || d.error || !d.samples.length) throw Error('Incomplete measurement: ' + file);
  return d;
}
const candidate = read(candidateFile), baseline = baselineFile && read(baselineFile);
if (baseline && Boolean(baseline.cold) !== Boolean(candidate.cold)) throw Error('Different viewport cache conditions');
if (baseline && Boolean(baseline.zoomSweep) !== Boolean(candidate.zoomSweep)) throw Error('Different zoom sequences');
if (baseline && Boolean(baseline.strokeTiming) !== Boolean(candidate.strokeTiming)) throw Error('Different stroke instrumentation');
for (const key of ['host','platform','input','strokes','points','rounds','transport']) {
  if (baseline && baseline[key] !== candidate[key]) throw Error('Different benchmark conditions: ' + key);
}
for (const key of ['viewport','dpr','agent']) {
  if (baseline && JSON.stringify(baseline.runtime[key]) !== JSON.stringify(candidate.runtime[key])) {
    throw Error('Different rendering conditions: ' + key);
  }
}
function distribution(d, field = 'visibleMs') {
  const groups = new Map();
  for (const s of d.samples.filter(s => s.run >= 0)) {
    if (s[field] === undefined) continue;
    const key = s.section + ' / ' + s.name;
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(s[field]);
  }
  for (const [key, values] of groups) {
    if (values.length !== d.rounds || !values.every(Number.isFinite)) throw Error('Missing samples: ' + key);
    values.sort((a,b) => a-b);
    const p50 = values[Math.ceil(values.length*.5)-1], p95 = values[Math.ceil(values.length*.95)-1];
    groups.set(key,{p50,p95,jitter:p95-p50});
  }
  return groups;
}
const current = distribution(candidate), previous = baseline && distribution(baseline);
if (previous && current.size !== previous.size) throw Error('Different benchmark action sets');
function frameInterval(run) {
  const frames = run.runtime.idleFrames.filter(x => x > 0).sort((a,b) => a-b);
  if (!frames.length) throw Error('Missing idle frame measurements');
  return frames[Math.floor(frames.length/2)];
}
const allowance = baseline && Math.max(frameInterval(candidate),frameInterval(baseline));
const alerts = [];
const output = ['| Action | Median ms | p95 ms | p95 − median ms | Prior p95 ms | Prior p95 − median ms | Change in p95 ms |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: |'];
for (const [key,row] of current) {
  const old = previous?.get(key);
  if (previous && !old) throw Error('Baseline missing ' + key);
  if (old) for (const metric of ['p95','jitter']) {
    if (row[metric] - old[metric] > allowance) alerts.push(key + ' (' + metric + ')');
  }
  output.push('| ' + [key,row.p50.toFixed(1),row.p95.toFixed(1),row.jitter.toFixed(1),
    old?.p95.toFixed(1) || '—',old?.jitter.toFixed(1) || '—',old ? (row.p95-old.p95).toFixed(1) : '—'].join(' | ') + ' |');
}
const gaps = distribution(candidate,'maxGapMs'), finished = distribution(candidate,'settledMs');
if (gaps.size) {
  const priorGaps = baseline && distribution(baseline,'maxGapMs'), priorFinished = baseline && distribution(baseline,'settledMs');
  output.push('', 'Idle frame interval: ' + frameInterval(candidate).toFixed(1) + ' ms.',
    '', '| Viewport | p95 longest frame gap ms | Prior gap ms | p95 full ink ms | Prior full ink ms |',
    '| --- | ---: | ---: | ---: | ---: |');
  for (const [key,gap] of gaps) {
    const old = priorGaps?.get(key);
    if (old && gap.p95-old.p95 > allowance) alerts.push(key+' (frame gap)');
    output.push('| '+[key,gap.p95.toFixed(1),old?.p95.toFixed(1) || '—',finished.get(key).p95.toFixed(1),
      priorFinished?.get(key)?.p95.toFixed(1) || '—'].join(' | ')+' |');
  }
  // A prepared raster moves work between open and zoom. Compare total ink time
  // within each real trial; keep the per-action responsiveness gates above.
  function sequence(run) {
    const totals = new Map();
    for (const s of run.samples) if (s.run >= 0 && Number.isFinite(s.settledMs)) {
      totals.set(s.run,(totals.get(s.run) || 0) + s.settledMs);
    }
    const values = [...totals.values()].sort((a,b)=>a-b);
    return values.length ? values[Math.ceil(.95*values.length)-1] : undefined;
  }
  const total = sequence(candidate), prior = baseline && sequence(baseline);
  output.push('', 'p95 cumulative time to full ink across the viewport sequence: '+total.toFixed(1)+' ms'+
    (prior != null ? ' (prior '+prior.toFixed(1)+' ms).' : '.'));
  if (prior != null && total-prior > allowance) alerts.push('Viewport sequence (full ink)');
}
const saves = distribution(candidate,'savedMs');
if (saves.size) {
  const previousSaves = baseline && distribution(baseline,'savedMs');
  const ready = distribution(candidate,'readyMs'), frame = distribution(candidate,'frameMs');
  output.push('', '| Return to Library | Cards ready p95 ms | Ready to frame p95 ms | Save observed median ms | Save observed p95 ms | Prior save p95 ms |',
    '| --- | ---: | ---: | ---: | ---: | ---: |');
  for (const [key,row] of saves) {
    const old = previousSaves?.get(key);
    if (old && row.p95-old.p95 > allowance) alerts.push(key+' (save observed)');
    output.push('| '+[key,ready.get(key).p95.toFixed(1),frame.get(key).p95.toFixed(1),row.p50.toFixed(1),
      row.p95.toFixed(1),old?.p95.toFixed(1) || '—'].join(' | ')+' |');
  }
}
if (candidate.strokeTiming) {
  output.push('', '| Draw and return | Median ms | p95 ms | Prior p95 ms |','| --- | ---: | ---: | ---: |');
  for (const [label,field] of [['Pen up to next frame','strokeFrameMs'],
    ['Longest observed frame interval from drawing to result collection','strokeSequenceGapMs'],
    ['Pen up to observed save','strokeToSaveMs']]) {
    const prior=baseline && distribution(baseline,field);
    for (const [key,row] of distribution(candidate,field)) {
      const old=prior?.get(key);
      output.push('| '+[label,row.p50.toFixed(1),row.p95.toFixed(1),old?.p95.toFixed(1) || '—'].join(' | ')+' |');
      if (old && row.p95-old.p95 > allowance) alerts.push(key+' ('+field+')');
    }
  }
}
const report = output.join('\n') + '\n';
process.stdout.write(report);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,report);
if (process.env.JITTER_ALERTS) fs.writeFileSync(process.env.JITTER_ALERTS,JSON.stringify(alerts));
if (process.env.JITTER_CONFIRM_ALERTS) {
  const first = JSON.parse(fs.readFileSync(process.env.JITTER_CONFIRM_ALERTS));
  const repeated = alerts.filter(metric => first.includes(metric));
  if (repeated.length) throw Error('Repeated regression larger than one measured frame: ' + repeated.join(', '));
}
