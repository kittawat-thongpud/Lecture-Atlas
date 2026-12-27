# 05 · Where did this frame go?

**Proposal.** RC1 already has an adaptive policy and a measurement contract. It does not have per-extension accounting. The goal is to distinguish execution, waiting, frame pressure and proven deadline failure before taking action against a client.

## What the current signals mean

* [src/L1/policy.ts:3–25](../../../src/L1/policy.ts#L3-L25) computes `T = 1000 / refreshHz`, `B = min(maxFrameBudgetMs, T − compositorReserveMs)`, `H = min(B, hotSliceMs)` and `W = min(B − H, warmSliceMs)` in milliseconds for a valid positive budget. A nonpositive budget is degraded. Preserve this clamp at all refresh rates. At 240 Hz with the example values from [docs/vnext-architecture/config-schema.example.json:1833–1918](../../../docs/vnext-architecture/config-schema.example.json#L1833-L1918), B and H are about 2.967 ms and W is zero. [src/L1/scheduler.ts:95–137](../../../src/L1/scheduler.ts#L95-L137) services urgent WAL first, skips optional lanes under pressure and can borrow unused Hot time when no Hot job is waiting. This is discretionary slack, never a guaranteed plugin slice. Guests cannot force borrowing. A cold worker still competes for CPU and memory. When W is zero, only Core can admit a borrowed slice, bounded by the smaller of the remaining grant, frame deadline and `maxPluginWorkMs`. In a pressured frame skip it entirely. Coalesce stale intents and return a visible deferred or expired result. Never wait for a guest to finish the stroke.
* [src/L5/view.ts:161–175](../../../src/L5/view.ts#L161-L175) sends `frameSource=callbackProxy`, `mainCpuMs=null`, `gpuMs=null` and `presentIntervalMs=null`. [src/L1/policy.ts:39–85](../../../src/L1/policy.ts#L39-L85) distinguishes a late callback from an actual miss. Keep the native fields `frameId, epoch, refreshHz, policyState, frameSource, callbackLate, overrunReason, activeLeaseCount, throttleMs, pauseMs`. `activeLeaseCount` here is media count. Add distinct guest and thread counters. Never turn elapsed time into CPU or an animation lease into proof of a displayed frame.
* [harness/uniform/clock-protocol.json:1–20](../../../harness/uniform/clock-protocol.json#L1-L20) and [harness/uniform/probe.js:57–78](../../../harness/uniform/probe.js#L57-L78) pin the synthetic anchor and collect callback timing. [harness/comparator/contract.py:42–65](../../../harness/comparator/contract.py#L42-L65), [harness/comparator/contract.py:90–112](../../../harness/comparator/contract.py#L90-L112) and [docs/vnext-architecture/05-benchmark-assets-and-migration-roadmap.md:58–72](../../../docs/vnext-architecture/05-benchmark-assets-and-migration-roadmap.md#L58-L72) define separate metrics. Keep instrumentation versioned in sidecars. Changing the probe, definitions or timing anchor requires fresh matched controls.

## Propagation contract

```ts
type SourceKind = "core" | "plugin-1p" | "plugin-3p" | "html-client" | "worker-ai-stub"
type AttributionTag = Readonly<{
  frameId:number, segmentId:number, epoch:number,
  sourceId:number, sourceKind:SourceKind, hookId:number,
  lane:"Hot"|"Warm"|"Cold"|"UI"|"Worker"|"Storage",
  triggerOpId:number
}>
interface Span {
  tag:AttributionTag
  spanId:number
  parentSpanId:number|null
  ownerId:number
  threadId:number
  clockDomain:number
  startUs:number
  endUs:number
  queueWaitMs:number
  elapsedMs:number
  cpuMs:number|null
  ipcRoundTripMs:number|null
  bytesIn:number
  bytesOut:number
  allocEstimateBytes:number|null
  overrunReason:string
  droppedCause:string|null
}
```

These are decoded views. Implement fixed-width preallocated typed columns with validity flags and interned IDs, including an epoch-safe parent reference. At admission Core stamps the true origin. Never trust a guest tag. Preserve source and trigger on each Scheduler grant, event delivery, command translation, job chunk, WAL transaction, asset decode, RPC send/receive, overlay build/swap and HTML lease. A Core slot rendering a plugin contribution has Core executor and plugin initiator. A storage commit has storage executor even if initiated by Tape. The stub records a denial only. Track fan-in using bounded links or an explicit shared bucket. Never clone a tag object for every sample.

Partition `maxTraceRecords` among active producers with storage and Core reserves. Single writer per partition, sequence and generation fence per slot. Reserve bytes under the Core memory ledger. Use a numeric cursor, write fields then publish sequence. Emit a single aggregate for the hot batch. Overwrite oldest on overflow and increment lost-record counters. Cold readers validate the sequence before and after copying. Send bounded batches via preallocated transferable buffers with backpressure. Never block ink to log. Preallocate histogram counters, accumulator and scratch space. No allocation, string formatting, console, raw timers or JSON in Hot. Export exact quantiles from complete Cold batches. Mark affected samples incomplete on loss. Use local pseudonyms instead of paths, content, coordinates, key values or stable account identifiers.

## Frame accounting algorithm

1. **Segment.** A visibility gap, clock discontinuity, surface handoff, refresh or source change starts a new segment. Use one monotonic domain per stream and a calibrated mapping for cross-thread joins. Record calibration uncertainty. Exclude unaligned joins. Split crossing spans at frame boundaries. Keep the original trigger ID across frames. Quota enforcement uses the execution tick.
2. **Distributions.** Within active contiguous samples compute `dt[i] = t[i] − t[i−1]` and `j[i] = abs(dt[i] − dt[i−1])`. For sorted samples take nearest rank `ceil(p·n)`, one-based. Report p50, p95, p99, n, worst and cuts per source and hook. Report `legacySpreadMs = p95(dt) − p50(dt)` separately. Neither quantity measures physical pen latency. A paired difference uses the same metric and segment rule on both runs.
3. **Execution ownership.** Let `I` be a frame interval of length D. Intersect each *running* main-thread interval with I and split at every boundary. Assign each atom once to the innermost verified synchronous executor. Independent simultaneous owners on the same thread indicate broken instrumentation. Put ambiguous slices in unknown. For each owner g compute `E[g] = duration(union(exclusive atoms of g))`. Executing groups are Core, each plugin ID, each HTML document ID, storage and externally evidenced work. Foreground storage dispatch belongs to storage only while that executor runs. A separate initiator view can show induced cost but must never be added to E.
4. **Unavailable CPU.** If a thread trace proves execution, label E as CPU. With wall spans only, label it exclusive *occupied elapsed*, including possible descheduling, and set CPU to null. Subtract proven non-running intervals before assigning execution if a trace exists. Assign known GC, OS preemption, unrelated work and explicitly measured idle to separate buckets once. `unknown = D − sum(E) − known gaps`. Negative residual invalidates the frame. With elapsed-only data do not infer OS cost or physical idleness from the residual. Use `share[g] = E[g] / D` for positive D. Report measured CPU pressure as `max(0, sum(main CPU) − B)` only if CPU exists. No proportional allocation of that excess to innocent work.
5. **Critical path.** Track queue wait = start − enqueue, elapsed = finish − start, RTT = reply received − send using the sender clock. Keep concurrent worker CPU, transfers, storage ACK latency and GPU waits in separate timelines. Attribute a blocking delay only where an explicit required dependency gates the frame. For overlapping dependencies take the latest prerequisite finish and charge only the exclusive blocked interval. Shared or uncalibrated ties remain unknown. Never add a child wall span, a parallel thread, RTT or queue time to main cost twice. An asynchronous WAL ACK normally has no blocking edge to ink.
6. **Evidence.** Report `deadlineExcess = max(0, finishRequired − (frameStart + B))` only with a required finish marker. For a verified critical chain compute `possibleSaving[g] = max(0, excess − excessAfterRemovingExclusiveWorkOf(g))` by recalculating the longest path with only that owner's verified exclusive costs set to zero and identical releases. Preserve dependencies and external gaps. These counterfactual savings may overlap. Never sum them or infer causality without matched A/B. If no critical chain exists, display correlation only. A hard strike needs an owned violation, independent of this ranking.
7. **Present check.** `callbackLate = callbackIntervalMs > T + clockToleranceMs`. A true miss requires an active outstanding frame, `frameSource=present` and verified skipped slots, or the current correlated present-interval fallback beyond tolerance rounding to at least two slots. Use actual counters first. Under callbackProxy, missed present is null. Record proxy drop estimates separately. An 8.7 ms callback at 120 Hz can be late while the presentation counter is on time. A two-slot present gap on the same active view with a verified skipped slot is a miss. Neither alone identifies a plugin.

## Example report and inspector

Illustration only, constructed values for one callback interval. The paired results and physical counters remain unknown. The sum of occupied elapsed and unknown is 5 ms. A worker RTT overlaps the main thread.

```json
{
  "exampleOnly": true,
  "frameId": 803,
  "segmentId": 7,
  "epoch": 4,
  "frameSource": "callbackProxy",
  "refreshHz": 240,
  "callbackIntervalMs": 5,
  "callbackLate": true,
  "policyState": "normal",
  "overrunReason": "none",
  "activeLeaseCount": 1,
  "throttleMs": 0,
  "pauseMs": 0,
  "missedPresent": null,
  "presentIntervalMs": null,
  "mainCpuMs": null,
  "gpuMs": null,
  "exclusiveElapsedMs": {
    "core": 1.25,
    "plugin:laser": 0.25,
    "plugin:tape": 0.125,
    "html:deck": 0.125,
    "storage": 0.25
  },
  "externalPreemptionMs": null,
  "unclassifiedMs": 3,
  "criticalPathSavingMs": null,
  "relatedSpan": {
    "sourceKind": "html-client",
    "sourceId": 23,
    "hookId": 5,
    "lane": "Worker",
    "triggerOpId": 44,
    "queueWaitMs": 0.25,
    "elapsedMs": 0.75,
    "cpuMs": null,
    "ipcRoundTripMs": 2,
    "bytesIn": 512,
    "bytesOut": 128,
    "allocEstimateBytes": 4096,
    "overrunReason": "none",
    "droppedCause": null
  },
  "traceLoss": 0,
  "pairedDeltaMs": null,
  "verdict": "correlation-only"
}
```

```text
Inspector · Example · callbackProxy · hardware unavailable · loss 0
Top jitter offenders / candidates   elapsed ms   p50    p95    p99   n
Laser     overlay.publish                       0.12   0.25   0.38  120
Tape      command.prepare                       0.08   0.13   0.21   40
Deck      stickers.render                       0.07   0.12   0.19   24
No causal ranking yet   [Critical path] [A/B] [CPU unavailable]
Tape disk   ██░░░░░░ 4 / 16 MiB     Stickers  █░░░░░░░ 8 / 64 MiB
Threads     Storage reserved 1   Core 2   Guest 1   HTML ports 1
Deck grants stickers.read · storage.self.write · theme.changed
[Pause]  [Throttle]  [Revoke grant]  [Quarantine]  [Export redacted]
```

Refresh on the UI lane at `hudRefreshHz`, collapse while drawing if the user chooses. Render from Cold snapshots, never poll each frame. Show reason, evidence grade, outstanding reservations, effective limits, recovery action and last trusted revision. Local one-click actions fence first and announce the result. They never delete content.

## Fault state machine

```text
Healthy → Throttled → Shed/Suspended → Quarantined
    ↑          │             │              │
    └──────────┴──── Recovering ←───────────┘
```

Each principal has one breaker across its sessions. Load [the proposed breaker registry](04-plugin-config-and-limits-spec.md) at an epoch boundary. It is independent of global GIF/ink policy. Global soft pressure can defer every guest without assigning any strike. Never charge a source solely for a callback gap, denied consent, normal cancellation, worker queue wait, unavailable CPU, shared OS preemption or a routine user quota refusal.

|Entry condition, highest severity first|Fence and action|Recovery|
|---|---|---|
|Confirmed isolation breach, invalid executable, forged ownership, `errorStrikes` reached or restart exhaustion|Quarantined. Invalidate session epochs, stop new grants and cancel jobs. Persist the local block with digest and reason.|No automatic restart. After `quarantineCooldownMs` require explicit user review, clean manifest and content revalidation, fresh consent and a successful isolated probe. Security violations also require a reviewed replacement.|
|Unresponsive worker at deadline, memory reservation violation, or `hardOverrunStrikes` reached|Shed/Suspended. Fence before worker termination, clear slots and overlays, preserve fallback and receipts. Keep Core undo, drawing and WAL active.|After `throttleCooldownMs` and healthy Core, a non-security fault may consume an available restart. User pause stays paused.|
|Verified source usage reaches `softOverrunThreshold` of its positive slice, allocation or queue grant, or isolated owned error|Throttled. Scale optional rates by `throttleRatio` and coalesce intent, redraw and event invalidations. Preserve receipts and explicit cancels.|After a continuous `throttleCooldownMs` below threshold enter Recovering. Any new fault resets this healthy interval.|
|Approved return from throttle, suspension or quarantine|Recovering. Recreate a disposable reduced-quota scope under a fresh epoch. Recheck grants, no replay of old intents.|After a complete healthy `strikeWindowMs` with successful admitted probe and no leaks, enter Healthy. A failure suspends again or escalates immediately.|
|Healthy|Normal admission under global policy.|Use explicit user pause or revoke at any time.|

Maintain bounded timestamp rings per principal. Expire entries at age ≥ `strikeWindowMs`. Count at most one hard strike per principal per execution tick for confirmed CPU or metered fuel overrun, non-cooperative slice or repeated ignored credits. Count a thrown hook, malformed reply or watchdog abort once per trigger as an error. A fatal fault takes precedence over ordinary strikes. An ordinary cooperative yield is safe. A slow trusted callback can block UI before any supervisor runs. Disable it on return and move it out of process before recertification.

Persist restart consumption across tabs, close and relaunch. No reset by reinstall or version-string change. Consume before spawning. Exhaustion means the **next** automatic attempt is denied. Clear transient counters only after successful recovery, or sustained healthy execution for the complete window. User override can impose a stricter state, never restore revoked access without reconsent or bypass ceilings. A new digest requires compatibility and migration checks, a fresh probe and grant diff. Manual clearance of a quarantine records a reviewed reset. In-flight committed WAL work completes under Core and recovery resolves ambiguous receipts before enabling mutations again.

[SDK and gates](06-plugin-sdk-testing-and-roadmap.md)
