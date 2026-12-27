# 06 · SDK, certification and rollout

**Decision point** · Finish the existing RC1 review independently. The [inventory](01-feature-placement-matrix.md) pins the local candidate. [atlas-release.json:1–20](../../../atlas-release.json#L1-L20) and [promotion-lock.json:1–9](../../../promotion-lock.json#L1-L9) identify Prometheus RC1 with CI-only hardware waiver, stopped before stable promotion. C13 closes the local evidence chain. This assessment changes neither that chain nor the candidate. Reserve **v1.1** for privately piloting the core contracts, **v1.2+** for a separately approved sandbox program. No public plugin loading in v1.0. The packages, CLI and tests below are proposals.

## SDK surface and lifecycle

|Proposed package|Contents|Forbidden dependency|
|---|---|---|
|`@lecture-atlas/capability-protocol`|Versioned wire types, bounded codecs, operation schemas, manifest validator, normalized error vocabulary, fixtures|Host internals, DOM, networking|
|`@lecture-atlas/plugin-sdk`|Typed request facade, declarative contribution builder, cancellation, manifest definitions, restricted guest compiler front end|Raw host bridge, database handles, privileged imports|
|`@lecture-atlas/plugin-test-harness`|Mock Core, deterministic clock, scheduler simulator, fixtures, fake lease/transaction broker, browser adapter, diff reporter|Production workspace, user profiles, signing credentials|
|`@lecture-atlas/plugin-lint`|AST and dependency checks, limit metadata verification, forbidden symbols and call graph audit|Application bundle or installer privileges|

`coreApiVersion` describes the **minimum** tested stable API. Accept matching major and a host version greater than or equal to that minimum within that major. Accept only a supported exact wire and manifest version pair. Unknown operations fail negotiation. Minor API versions may add optional capabilities. Patches preserve wire and behavior. Removing a granted operation requires a new API major. No implicit prerelease compatibility. Freeze schema, generated types, guest instruction format, digest and test evidence for each published SDK. Prometheus 1.x, plugin package SemVer and backup format evolve separately. An incompatible package keeps a static fallback.

```ts
interface PluginDefinition {
  manifest:ValidatedManifest
  activate(api:ScopedApi, signal:AbortSignal):Promise<void>
  suspend(reason:Suspension):Promise<void>
  dispose():Promise<void>
}
interface ScopedApi {
  call:Call
  settings:Readonly<EffectiveSettings>
  register(plan:Contribution):Promise<Handle>
  facts(topic:GrantedTopic, signal:AbortSignal):AsyncIterable<Readonly<Fact>>
  release(handle:Handle):Promise<void>
}
```

Use the [same RPC](03-unified-capability-gateway-and-security.md) for all facades. Types denote compiled host contracts, no application imports. A trusted module may implement lifecycle functions directly. A third-party author uses the restricted SDK subset compiled to a metered guest program. Unsupported constructs fail at build. The host adapter implements the asynchronous lifecycle. Fact consumers must honor cancellation and resume by cursor under the same bound as dispatch. Never run lifecycle hooks during a gesture or trust guest disposal for cleanup. HTML declarations go through the pinned renderer and have no executable entry. A new grant always requires the Core UI.

### Proposed author workflow

```sh
atlas-plugin init laser --template overlay
atlas-plugin lint ./laser
atlas-plugin test ./laser --engine node --input-hz 120,240 --fixture-version 1
atlas-plugin test ./laser --engine chromium --matrix grants,faults,dispose
atlas-plugin bench ./laser --matrix T0,T1,T2 --paired --anchor fixed-240
atlas-plugin certify ./laser --offline --report ./evidence
```

These commands illustrate the future CLI. The harness adds T5 automatically for any storage path, including KV, sticker access, asset import/export, objects, migrations and document writes. No background download, account or app startup. A developer submits package and evidence digests for independent reproduction. A passing CLI cannot add the bundle to the trusted catalog.

## Mock Core that runs independently

1. Load a package under bounded parser, schema and semantic checks. Verify compatibility and content identity. Use only fake principals. Disallow file-system/network imports and package install scripts in guest tests. Node simulates deterministic scheduling, storage and IPC. Run untrusted guest code in the same metered interpreter with an independently supervised host process. A Node VM context alone is insufficient. Chromium verifies actual ports, iframe constraints, DOM and disposal using an isolated local harness page.
2. Seed virtual time, service ACKs, document revisions and sticker ACLs from a fixture ledger. Reuse `fixtureVersion=1`, `protocolVersion=1` and xorshift32 from [harness/fixtures/generate.py:30–58](../../../harness/fixtures/generate.py#L30-L58) and [harness/fixtures/generate.py:108–111](../../../harness/fixtures/generate.py#L108-L111). Adapt fixture data into disposable virtual stores. Preserve per-case seed, event seed, workload hashes and ordering. Schedule samples using absolute rational offsets on a monotonic clock to avoid drift. Test input at both 120 and 240 Hz. Keep input frequency separate from display cadence. A mock 120 Hz run cannot enter a fixed-240 comparison.
3. Drive deterministic preemption, cold and warm queues, fake worker ownership, latency, clock cuts, cancel and restart. Each SDK call passes through the production-intended codec, quota ledger, idempotency store and policy decision. Run all applicable grant sets through A/B/C transports and D's mock. Assert equivalent redacted outputs given the same rights. HTML's smaller allowlist is deliberate.
4. Snapshot lease counters and resource bytes before enable. Repeat activate, suspend, reconnect, revoke, reload, update, uninstall and dispose under the fixture schedule. Drain every fenced ACK or account for cancellation. Require zero net listeners, scheduler leases, pending timers, job cursors, UI slots, frames, workers, ports, overlay surfaces, bitmaps, object URLs, staged bytes and unresolved promises. Compare durable objects separately to expected receipts. Persisted user data is not a runtime leak.
5. Save a replayable seed and first failing trigger with clock, redacted envelopes, expected/observed receipts, quota counters and live lease owners. Replay must reproduce the decision and final store hash. A real host check is still required for native bridge isolation before enabling a host.

|Fault injection|Required assertion|
|---|---|
|Missing/denied permission, mid-request revoke, changed content or selection|Deny before effect. Fence an in-flight response. Poster has no port. No access to unrelated documents.|
|Corrupt manifest, mismatched publisher, forged trust, extra field, bad step, alias or delayed migration|No activation or partial upgrade. Previous generation remains available.|
|Fuel exhaustion, infinite loop, repeated throw, heartbeat loss, event or UI flood|Supervisor fences and terminates, finite diagnostics, breaker transitions as specified. Ink and WAL complete independently.|
|KV conflict, oversized sticker, quota during atomic publish, missing fallback|No torn publication or quota drift. CAS conflict visible. Verified references survive.|
|Delayed storage ACK, duplicate proposal, dropped reply, stale epoch, crash after commit|Retrieve exactly one durable receipt. No ghost layer, duplicate inverse, missing asset or false success.|
|Simultaneous gestures, hold conversion, revoked trigger, captured focus, unload|Core ownership wins. No extra stroke, leaked capture, wrong document write or focus trap.|
|Clock jump, late callback, true skipped present, missing CPU and lost trace|Correct reason, nulls preserved, no invented blame. Incomplete required evidence blocks certification.|
|HTML XSS, host bridge read, worker creation, fetch and reserved AI or connector request|No privileged bindings, spawned services or egress. Disabled-port result even with a fabricated grant.|

## Certification gates

### Source and runtime checks

Extend [tools/lint.mjs:6–9](../../../tools/lint.mjs#L6-L9), [tools/lint.mjs:29–85](../../../tools/lint.mjs#L29-L85) and [tools/lint.mjs:120–131](../../../tools/lint.mjs#L120-L131) with package-level symbol resolution across reexports, aliasing, property access, dynamic imports and bundled dependencies. Reject unexplained numeric thresholds, unregistered colors, timer globals, animation or idle callbacks, microtask schedulers, native objects, raw storage, workers, DOM escape, unsafe code generation, unbounded recursion, loops, arrays, streams and retries. Explicitly block `setTimeout`, `setInterval`, `requestAnimationFrame`, `requestIdleCallback`, `localStorage`, `indexedDB`, `window.lecture*` and imports into internal layers. Permit documented structural protocol constants in the generated contract only. Check generated artifacts and runtime quotas independently. A passing AST scan does not establish sandbox safety.

### A/B measurement

|Case|Common workload in both arms|Extra observation|
|---|---|---|
|T0|Same stylus stream and variants|No guest call or IPC per raw sample. Measure idle-enabled and active contributions separately.|
|T1|Dense ink, camera, erase and undo|Index queries, stale results and inverse fidelity|
|T2|Interleaved motion, media, equations and text|Plane retention, GIF continuity, trigger isolation and dropped proxy slots|
|T5|Dense edits, thumbnail churn, duplicate peer activity and visibility variant|ACK latency, dispatch gaps, retry correctness, lost or duplicated ops|
|T3, T4, T6 at relevant milestones|PDF navigation, interactive cards and extended fault/soak cases|Rendering, teardown, retained leases and memory slope|

Case source is [harness/fixtures/generate.py:61–104](../../../harness/fixtures/generate.py#L61-L104). Reuse the identities in [harness/uniform/clock-protocol.json:1–20](../../../harness/uniform/clock-protocol.json#L1-L20) and verification structure in [harness/uniform/qualify.py:60–88](../../../harness/uniform/qualify.py#L60-L88). The pair is **same future Core build OFF vs ON**. Compare the platform itself against a separately identified matched RC1 control as a prerequisite. Never reuse historical 0.4.49 coverage exceptions for new metrics. Leave the existing comparator and sealed artifact untouched.

* Pin SHA, build artifact, fixture bytes, seed, method, surface, probe, browser version, policy fingerprint, anonymized environment, API, plugin digest, consent profile and script. The only allowed pair change is activation of the named guest and its declared contributions. Record both arm-specific hashes. For active tests schedule the same inputs, timestamps and triggers. Use a null contribution in OFF. Verify the expected guest actions actually ran in ON. Additional functional output is checked separately.
* Use `pairedRuns` complete pairs, alternating initial order deterministically. Use identical fresh disposable profiles, warm-up and clock calibration. Record raw spans in both arms and retain failed rounds. No adaptive retry, best-run selection or averaging across refresh rates. Freeze changed fixture and probe hashes in a new protocol if instrumentation moves. Synthetic replay validates determinism. Measure overhead in actual headless browser time with the same instrumented anchor.
* For each case, round and role emit `Δmetric = ON − OFF` for p50/p95/p99, exclusive elapsed, CPU where available, queue, IPC, storage ACK, alloc estimates and dropped count. Output each source/hook attribution delta, Core and storage deltas and unclassified residual, plus raw counts, discarded segments and lease deltas. When a source is verified absent in OFF, its total work is structurally zero. Its percentile has no population and stays null. Include all grants, flags and redacted reason codes. Report per-round and worst delta, no percentile pooling.
* Preserve [harness/comparator/compare.py:24–31](../../../harness/comparator/compare.py#L24-L31) and [harness/comparator/compare.py:69–99](../../../harness/comparator/compare.py#L69-L99) for common metrics. Independently gate each valid pair at the stricter of those limits and [proposed certification ceilings](04-plugin-config-and-limits-spec.md): p95 and p99 inter-frame jitter, p95 submit, and p95 WAL ACK for storage paths. Larger tails, hidden egress, any stale publication, missing ACK, duplicate, retained lease, wrong visual output, synchronous guest execution on Hot or unexplained queue loss are failures. Compare exact counters for correctness. Validate coverage **before** calculating deltas. Preserve the independent soak assertions in [harness/soak/continuous.mjs:110–138](../../../harness/soak/continuous.mjs#L110-L138).
* `0 GO` requires complete evidence and every applicable check passing. `1 FAIL` means a complete comparison with a violation or a confirmed standalone safety fault. `2 INCOMPLETE` means missing or incomparable required evidence, no verified ON work, trace loss on a scored segment, clock mismatch or unsupported test surface. Keep any observed failure alongside incomplete status. Unsupported optional physical or CPU measurements stay null. Never promote an incomplete pair.
* Distribute deterministic smoke and policy checks on every PR. Shard full combinations and soak by milestone. Preserve the existing CI cost and hardware boundaries in [docs/vnext-architecture/05-benchmark-assets-and-migration-roadmap.md:207–228](../../../docs/vnext-architecture/05-benchmark-assets-and-migration-roadmap.md#L207-L228). Audited duration and runner ceilings remain independent of the plugin policy. Do not reduce pair counts to fit a shard. An incomplete shard blocks certification. The current waiver covers physical Windows/Android pen, hardware 120 Hz present, optical latency at ≥480 fps, battery, thermal and vendor firmware. All remain **WAIVED_BY_USER / NOT_TESTED**. A browser path may pass software gates without certifying an unavailable host.

## Dogfood before opening third-party loading

|Phase and dependency|Work and pilot|GO evidence|NO-GO action|
|---|---|---|---|
|P0 · after C13, before production coding|Review all 62 placements, freeze the permission model, budget and format decisions. Separate stable release decision.|User + Gemini record all decisions below, reviewed hashes and intended pilot scope.|Leave RC1 and its evidence intact.|
|P1 · v1.1 Core groundwork|Unified input and commit ownership, scheduler leases, one gateway codec, sidecar attribution, resolver segment, mock Core. No external loader.|Core-only A/B, existing gate coverage, privilege-denial suite, zero lease delta and immutable trace identity.|Stop at mock prototypes until overhead is explained.|
|P2 · v1.1 Laser Pointer|First-party SDK plan, dot and trail, presentation HUD, disposable overlay. No durable edits.|T0–T2 pass, zero WAL writes and per-sample guest RPC, no crop or GIF regression, clean disposal.|Fall back to Core tools.|
|P3 · v1.1 Tape Tool|Typed persistent cover, recall toggle, inverse operation, export fallback, backup and offline CAS.|T0–T2 and T5 pass, cover survives uninstall, crash recovery and round trip. Reveal stays local. No accidental uncovered export.|Block persisted extensions if reader compatibility or undo fails.|
|P4 · v1.1 Focus Timer|Host deadline lease and HUD, private KV, optional separate HTML flashcard-timer view using a host-rendered countdown and allowed state only.|T0–T2 and T5 pass. Hide/resume uses the host deadline. Revocation, no cross-doc leak, no polling, identical RPC rights enforcement.|Keep HTML poster-only if confinement fails.|
|P5 · v1.2+ controlled sandbox|Recompile pilots against the restricted guest target. Verify worker, HTML, shared assets, fuzz, host isolation and T3/T4/T6. Publish SDK only after another decision.|Reproducible independent certification, host-specific negative tests, full fault/soak, consistent fallback and manual distribution approval.|Keep unsigned and untrusted packages disabled. No marketplace or external transport.|

A failure rolls back activation and runtime handles only. Never delete shared assets or opaque user objects to roll back a feature. Re-run affected gates for the exact new build. No legacy application, legacy database dependency or detached execution path is an acceptable fallback.

### Decisions for User + Gemini

1. **Trust and responsiveness.** Approve audited first-party in-process modules with no per-sample hooks and a restricted metered 3P Worker target. This narrows third-party JavaScript compatibility and adds serialization time. Confirm the pilot trio and placement exceptions before widening the SDK.
2. **HTML and UI.** Approve typed host-rendered slots and the opt-in script-restricted widget path with per-session reconsent. The raw HTML experience remains unprivileged. Confirm the host-by-host fail-closed criteria and visual acceptance checks.
3. **Durability and performance.** Approve single-IDB publication with isolated namespaces, logical quota and preserved uninstall data, the version negotiation rule for backup v2, and a new controlled A/B campaign to calibrate the proposed limits. Centralized commits can contend even with isolated clients. Defer OPFS and external ports. Stable RC promotion and opening the third-party catalog each require separate decisions.

[Matrix](01-feature-placement-matrix.md) · [Core](02-plugin-core-architecture.md) · [Gateway](03-unified-capability-gateway-and-security.md) · [Registry](04-plugin-config-and-limits-spec.md) · [Attribution](05-runtime-attribution-and-circuit-breaker.md)

## P0 decision · restricted future target

The approved v1.1 implementation admits reviewed built-ins and restricted widgets only. The earlier bytecode model above is a candidate. At P5 (v1.2+), benchmark WASM with fuel metering against an interpreted custom bytecode in the same network-denied Core Worker before selecting a VM. Compare cold start, cancellation, peak memory, host imports and paired tail latency. No external loader is approved in this phase.
