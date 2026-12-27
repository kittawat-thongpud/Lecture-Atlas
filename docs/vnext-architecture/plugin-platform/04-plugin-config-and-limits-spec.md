# 04 · Extensions in the configuration cascade

**Status** · Proposed, uncalibrated. [Schema and worked manifests](plugin-manifest.schema.example.json) contain the machine-readable table in `x-atlas-registry`. Only the host's pinned copy is authoritative. A supplied package can never submit this extension keyword. No changes to the RC1 registry or existing benchmark thresholds are proposed in this review.

## Extend the resolver without putting a dictionary on Hot

The order in [docs/vnext-architecture/config-schema.example.json:1602–1610](../../../docs/vnext-architecture/config-schema.example.json#L1602-L1610) and design in [docs/vnext-architecture/04-config-cascade-spec.md:5–21](../../../docs/vnext-architecture/04-config-cascade-spec.md#L5-L21) are implemented by [src/L1/config.ts:56–103](../../../src/L1/config.ts#L56-L103). Generated IDs in [src/L1/generated/registry.ts:1–221](../../../src/L1/generated/registry.ts#L1-L221) are static. [src/L1/config.ts:12–34](../../../src/L1/config.ts#L12-L34) reads numeric and bit arrays by typed handle. A plugin cannot simply append arbitrary string keys to that union. Keep existing static IDs and compile a **separate dense extension segment** at validation, resolved with the same semantics.

|Low → high|Binding for a plugin-owned setting|Control|
|---|---|---|
|SystemDefaults|PluginSystemDefaults from validated manifest version|Host accepts finite declared types and bounds only|
|PlatformProfile|PlatformProfile[principal]|Read-only platform support and hard constraints|
|PerformancePreset|PerformancePreset[principal]|Core budgets for ink-first, balanced, full-fidelity|
|UserGlobal|UserGlobal[principal]|Personal default and optional tighter ceilings|
|Workspace/Folder|Workspace/Folder[principal]|Root to leaf along a verified acyclic chain|
|Document/Board|Document/Board[principal]|Authorized active document and view policy|
|Tool/LocalRuntimeOverride|Tool/LocalRuntimeOverride[principal]|Transient owner lease cleared on exit|

**Resolution.** Lower layers supply defaults. For ordinary settings apply the last legal explicit override, with a scope-local reset removing only that patch. Reject duplicate keys in a layer, unsafe or unrecognized values, out-of-order scopes, disallowed settings, future schema edits and invalid ancestry. Expand profiles before explicit values at that scope. Never silently change units. Validate exact decimal steps using scaled integers. Finish with semantic validation and capability clamps. Serialize patches and source information, never raw handles.

For ceilings the request and authority differ. `effective = min(registry hard max, Core policy, device/reservation allowance, inherited ceilings, current user ceiling, optional smaller manifest request, remaining capacity)`. Compare like units. A trusted Core profile may change a default within registry bounds. No client patch can increase an ancestor's ceiling, grant rights, shorten a safety cooldown or expand another principal's budget. Below minimum means unavailable, with an explicit reason. Zero capacity denies admission. For durations representing safety floors use the strictest maximum of applicable minimums. Strike thresholds, cooldowns, certification and host pool policy remain Core-administered. Live residual capacity is checked again at admission, never stored as a new default.

```ts
type Descriptor = {
  owner:string, localKey:string, category:string, unit:string,
  type:"number"|"integer"|"boolean", min?:number, max?:number, step?:number,
  inheritableScopes:readonly string[], hotReloadable:boolean,
  jitterImpact:"direct-hot-path"|"indirect"|"ui-only"
}
type LocalHandle = Readonly<{segment:number, generation:number,
                            kind:"number"|"flag", offset:number}>
type Segment = Readonly<{generation:number, numbers:Float64Array, flags:Uint8Array}>
function readCompiled(s:Segment, h:LocalHandle) {
  return h.kind==="number" ? s.numbers[h.offset] : s.flags[h.offset]
}
```

At install, bind handles to a compiled plan outside Hot. Check generation and segment at plan activation. A gesture pins that immutable snapshot through completion. Reads are O(1) with no name parsing, allocation, promise, device probing or guest code. Do not expose mutable buffers to SDK clients. Swap the active pointer at a tick fence and retire old segments only when readers drain. A kill or revoke invalidates execution immediately even for pinned plans.

## Lifecycle and Config Composer

* Use a canonical tuple (workspace, verified publisher, manifest ID, schema generation, local key). Display `plugin.<id>.<localKey>`. IDs are lower-case ASCII dotted segments, local keys are single ASCII identifiers without dots. Do not split a rendered path for authorization. Reject reserved names, prototype keys, case aliases, Unicode confusables outside the grammar, duplicate identities and conflicting publishers. HTML storage also binds the authoritative document ID. Its declared widget name never supplies identity.
* On enable validate capped bytes, duplicate keys, schema, publisher trust, compatible SDK, budget availability, capability dependencies, unique contribution IDs, knob types and arithmetic, category uniqueness by path and effective level access. Host computes impact from the actual consumer. A label cannot downgrade a kernel read. Existing [src/L1/config.ts:104–185](../../../src/L1/config.ts#L104-L185) and [src/L5/composer.ts:33–71](../../../src/L5/composer.ts#L33-L71), [src/L5/composer.ts:105–155](../../../src/L5/composer.ts#L105-L155) provide a starting point for deferred activation, retry, cancel and rebase.
* Reload validates a shadow segment, drains old leases and migrations, then switches epoch atomically. Changes to rights, publisher, entry, digest or document content require fresh consent. A failed migration restores the previous generation. Uninstall fences all sessions, removes bindings and cached handles, tombstones owned patches, and offers reviewed deletion of self data. Reinstall never inherits grants. Opaque document fallbacks survive.
* Render Settings → Plugins → display name → category → knob from safe label, unit and type. Show editable scopes, inherited values, fork/reset, preview, validation errors, and a read-only Core limits panel. Use number entry with stepper or a toggle. No guest markup. Include grant and performance links. Show `requested`, `effective`, `originScope`, `constraint`, `jitterImpact`, `hotReloadable`, lease state and activation epoch for every row. Make safety and visual effects understandable without color alone.
* Example: Laser → Presentation → Trail lifetime, 500 ms default, 700 ms requested at Document/Board, 500 ms effective under an illustrative motion ceiling of 500 ms. Show document as origin and the limiting profile separately. Reduced motion can disable the trail entirely. Never persist the clamped value over the request.
* Live patches appear on a scheduler tick, with active gestures pinned. For `hotReloadable:false` show “Pending · waiting for active strokes and writes”, current and next values, and Cancel. Stop new derived jobs, drain gestures, ACKs, port replies, active leases and frame fences, validate capabilities again and publish. Timeout enters Retry with old active value. A stale revision offers Rebase. A smaller storage cap below current usage enters read-only cleanup, never silent eviction of user data.
* `direct-hot-path` applies to precompiled values consulted in Core input/composition. `indirect` covers queue, storage, worker, scheduling and GC effects. `ui-only` controls UI outside Hot. Preserve the compatibility flag `affectsJitter=true` for direct and indirect impacts and false for UI-only, as defined in [docs/vnext-architecture/04-config-cascade-spec.md:36–44](../../../docs/vnext-architecture/04-config-cascade-spec.md#L36-L44). Filter these three groups separately.

## Proposed strict registry

Each short key below has one authoritative category. Host lookup is `extensions.<category>.<key>`. The examples category supplies illustrative definitions for Laser, Focus Timer and gesture binding respectively. The gesture example belongs to the Core input profile. Plugins cannot override its safety arbitration. Certification is a frozen policy profile. S = SystemDefaults only, G = first four levels through UserGlobal, D = first six through Document/Board, T = all seven. They describe inheritable scopes, never write authority. Host ceilings apply to the process or workspace as specified below. Numbers use decimal notation, bytes are exact, rates use monotonic active time unless stated otherwise.


### host

|Key|Type|Proposed default|Min|Max|Step|Unit|Scopes|Hot reload|Jitter impact|Rationale|On exceeded|
|---|---|---:|---:|---:|---:|---|---|---|---|---|---|
|maxInstalledPlugins|integer|32|1|128|1|packages|G|no|indirect|Bound catalog scanning|Refuse new installs|
|maxActivePlugins|integer|4|0|16|1|principals|G|no|indirect|Reserve Core capacity|Keep inactive|
|maxSandboxedWorkers|integer|2|0|8|1|workers|G|no|indirect|Protect storage reservation|Queue or deny|
|maxHtmlRpcSessions|integer|2|0|8|1|sessions|G|no|indirect|Limit frame pressure|Show poster|
|maxUiSlotsPerZone|integer|6|0|16|1|slots|G|yes|ui-only|Limit toolbar crowding|Demote or decline|
|maxEventSubscribersPerTopic|integer|12|1|64|1|subscriptions|G|yes|indirect|Limit fan-out|Reject excess|
|maxPluginEventHops|integer|4|1|16|1|hops|G|yes|indirect|Break causation cycles|Stop chain and log|
|maxManifestBytes|integer|32768|4096|262144|1024|bytes|G|no|indirect|Bound Cold parsing|Reject package|
|maxDescriptors|integer|32|1|128|1|records|G|no|indirect|Bound registration cost|Reject manifest|
|maxEmbeddedDepth|integer|2|0|6|1|levels|G|no|indirect|Avoid nested view cascades|Use fallback|
|maxPluginPoolBytes|integer|67108864|8388608|268435456|1048576|bytes|G|no|indirect|Bound aggregate live memory|Evict idle leases then deny|
|maxPluginWorkMs|number|1|0.25|2|0.25|ms|G|yes|indirect|Reserve Warm per tick|Yield all guests|

### runtime

|Key|Type|Proposed default|Min|Max|Step|Unit|Scopes|Hot reload|Jitter impact|Rationale|On exceeded|
|---|---|---:|---:|---:|---:|---|---|---|---|---|---|
|hookTimeoutMs|integer|40|4|500|1|ms|D|yes|indirect|Detect hung hooks|Fence and terminate sandbox|
|maxCpuSliceMs|number|0.5|0.125|2|0.125|ms|D|yes|indirect|Limit guest execution per tick|Yield or charge strike|
|maxGuestInstructions|integer|4096|128|65536|128|instructions|D|no|indirect|Bound interpreter work|Suspend at cursor|
|maxMemoryBytes|integer|16777216|1048576|67108864|1048576|bytes|D|no|indirect|Bound working set|Deny allocation|
|maxAllocBytesPerTick|integer|65536|4096|1048576|4096|bytes|D|yes|indirect|Reduce GC bursts|Defer allocation|
|maxPendingJobs|integer|4|1|16|1|jobs|D|yes|indirect|Bound submission backlog|Reject enqueue|
|maxOverlayPrimitives|integer|96|1|1024|1|primitives|T|yes|direct-hot-path|Bound recorded draw work|Keep last good buffer|
|maxOverlayBytes|integer|32768|1024|262144|1024|bytes|T|no|direct-hot-path|Bound resident geometry|Decline reserve|
|maxDomNodesInSlot|integer|48|1|256|1|nodes|D|yes|ui-only|Bound layout cost|Virtualize or reject|
|maxIntentHz|integer|15|1|60|1|Hz|T|yes|indirect|Keep IPC off raw samples|Coalesce latest|
|maxLeaseMs|integer|300000|10000|3600000|1000|ms|D|yes|indirect|Bound stale authority|Revoke and recheck grants|

### gateway

|Key|Type|Proposed default|Min|Max|Step|Unit|Scopes|Hot reload|Jitter impact|Rationale|On exceeded|
|---|---|---:|---:|---:|---:|---|---|---|---|---|---|
|maxIpcBytes|integer|65536|4096|1048576|1024|bytes|D|no|indirect|Bound frame copy|Reject frame|
|maxCallsPerSecond|integer|30|1|240|1|calls/s|D|yes|indirect|Limit storms|Return RATE_LIMITED|
|maxConcurrentCalls|integer|4|1|32|1|calls|D|yes|indirect|Bound pending replies|Deny admission|
|maxAssetTransferBytes|integer|4194304|65536|16777216|65536|bytes|D|no|indirect|Cap staged image|Abort upload|
|maxStickersPerCollection|integer|256|1|4096|1|assets|G|no|indirect|Limit enumeration|Decline new link|
|maxStickerPixels|integer|1048576|4096|4194304|4096|pixels|D|no|indirect|Bound decoded area|Reject before decode|
|maxStickerStoreBytes|integer|67108864|1048576|536870912|1048576|bytes|G|no|indirect|Bound shared physical store|Offer purge review|
|maxPayloadDepth|integer|8|1|16|1|levels|D|no|indirect|Block recursion attacks|Reject frame|
|maxPayloadNodes|integer|512|16|4096|16|nodes|D|no|indirect|Bound validation work|Reject frame|
|maxFieldBytes|integer|4096|128|16384|128|bytes|D|no|indirect|Bound text fields|Reject field|
|maxIdentifierBytes|integer|96|32|128|1|bytes|G|no|indirect|Bound canonical symbols|Reject ID|
|portTimeoutMs|integer|1500|50|10000|50|ms|D|yes|indirect|Bound in-flight wait|Cancel and reconcile|
|maxStagingMs|integer|30000|1000|120000|1000|ms|D|yes|indirect|Limit abandoned uploads|Unpin staged chunks|

### storage

|Key|Type|Proposed default|Min|Max|Step|Unit|Scopes|Hot reload|Jitter impact|Rationale|On exceeded|
|---|---|---:|---:|---:|---:|---|---|---|---|---|---|
|maxPluginKvBytes|integer|262144|4096|4194304|4096|bytes|D|no|indirect|Bound all preferences|Fail CAS|
|maxPluginKeys|integer|256|1|4096|1|keys|D|no|indirect|Limit namespace size|Reject create|
|maxPluginDocBytes|integer|1048576|4096|8388608|4096|bytes|D|no|indirect|Bound extension per document|Rollback edit|
|maxPluginTotalBytes|integer|16777216|1048576|134217728|1048576|bytes|G|no|indirect|Cap principal disk footprint|Rollback and notify|
|maxMigrationSteps|integer|8|1|64|1|steps|G|no|indirect|Bound upgrade chain|Open read-only|
|maxRecoveryOps|integer|2048|16|8192|16|ops|G|no|indirect|Bound extension replay|Stop with recovery cursor|

### breaker

|Key|Type|Proposed default|Min|Max|Step|Unit|Scopes|Hot reload|Jitter impact|Rationale|On exceeded|
|---|---|---:|---:|---:|---:|---|---|---|---|---|---|
|softOverrunThreshold|number|0.8|0.5|1|0.05|ratio|G|yes|indirect|Warn before exhaustion|Throttle source|
|hardOverrunStrikes|integer|3|1|16|1|strikes|G|yes|indirect|Stop repeated overruns|Suspend source|
|errorStrikes|integer|3|1|16|1|strikes|G|yes|indirect|Detect crash loops|Quarantine|
|strikeWindowMs|integer|10000|1000|60000|1000|ms|G|yes|indirect|Bound fault history|Expire old strikes|
|throttleCooldownMs|integer|2000|250|30000|250|ms|G|yes|indirect|Prevent oscillation|Probe lower load|
|quarantineCooldownMs|integer|60000|5000|3600000|1000|ms|G|no|indirect|Avoid instant reentry|Permit manual review|
|maxAutoRestarts|integer|1|0|3|1|restarts|G|no|indirect|Bound crash retries|Require manual review|
|throttleRatio|number|0.5|0.1|0.9|0.1|ratio|G|yes|indirect|Reduce discretionary work|Shed nonessential work|
|maxTraceRecords|integer|8192|256|65536|256|records|G|no|indirect|Bound attribution memory|Overwrite and flag loss|
|hudRefreshHz|integer|4|1|15|1|Hz|G|yes|ui-only|Separate inspector updates|Skip refresh|

### certification

|Key|Type|Proposed default|Min|Max|Step|Unit|Scopes|Hot reload|Jitter impact|Rationale|On exceeded|
|---|---|---:|---:|---:|---:|---|---|---|---|---|---|
|pairedRuns|integer|3|1|9|1|pairs|S|no|indirect|Capture run variance|Invalidate unmatched pairs|
|maxJitterDeltaMs|number|0.25|0|1|0.05|ms|S|no|indirect|Bound added p95 jitter|Fail certification|
|maxTailDeltaMs|number|0.5|0|2|0.05|ms|S|no|indirect|Bound added p99 jitter|Fail certification|
|maxSubmitDeltaMs|number|0.5|0|2|0.05|ms|S|no|indirect|Bound added p95 submit|Fail certification|
|maxAckDeltaMs|integer|5|0|20|1|ms|S|no|indirect|Protect p95 persistence|Fail certification|

### examples

|Key|Type|Proposed default|Min|Max|Step|Unit|Scopes|Hot reload|Jitter impact|Rationale|On exceeded|
|---|---|---:|---:|---:|---:|---|---|---|---|---|---|
|trailLifetimeMs|integer|500|100|2000|50|ms|T|yes|direct-hot-path|Limit laser fade|Reject invalid duration|
|sessionMinutes|integer|25|1|120|1|min|D|yes|ui-only|Bound focus session|Reject invalid duration|
|redoTapMs|integer|250|100|500|10|ms|T|yes|direct-hot-path|Bound gesture ambiguity|Reject invalid interval|

## Semantic checks and accounting boundaries

|Group|Require at resolution and runtime|
|---|---|
|Installation|Bound manifest bytes before parsing. Settings and contributions each fit `maxDescriptors` and the combined compiled catalog per principal must fit it too. Enforce host ID and text bounds after encoding. A package digest covers immutable code or widget bytes. Bind normalized manifest digest separately to the reviewed catalog or document revision. Example digests are placeholders.|
|Pool|`maxActivePlugins ≤ maxInstalledPlugins`. `maxSandboxedWorkers ≤ maxActivePlugins`. Count frames separately under `maxHtmlRpcSessions`. Sum optional leases across all open workspaces against residual `runtime.limits.maxWorkers` after `reservedStorageWorkers` and Core allocations. `maxPluginWorkMs` is a shared Warm ceiling, clipped to slack after Core. Slice ≤ remaining share, `runtime.limits.workerChunkMs` and `maxCpuSliceMs`. The registry's worker assumptions start at [docs/vnext-architecture/config-schema.example.json:1723–1771](../../../docs/vnext-architecture/config-schema.example.json#L1723-L1771).|
|Resource ledgers|Per-principal memory ≤ aggregate pool ≤ residual Core cache budget. Reserve guest arena, queued bytes, immutable inputs, decoded pixels, transfer, staging, front/back GPU surfaces, leased assets and overlays before use. Charge physical allocation once per ownership transition, logical quota per referencing owner. Approximate engine overhead separately. Atomically release on disposal or ACK. `maxAllocBytesPerTick` limits newly committed discretionary memory. Build large allocations in charged slices or reject.|
|Geometry|Finite coordinates in the active document range. Bound every command and point handle by remaining primitive, byte, `runtime.limits.maxPointsPerStroke` and `maxIterations` budgets. Overlay bytes include retained buffers. Use `render.media.maxDecodePixels` and `maxDecodedBytes` alongside checked width × height × bytes per pixel. Never accept encoded length as a decoded estimate.|
|Transport|`maxIpcBytes ≤ runtime.limits.maxIpcBytes`. Include framing. Field length < frame cap. IDs fit field size. Bound nodes and depth by `maxIterations` and `maxRecursionDepth`. Enforce `maxConcurrentCalls × maxIpcBytes` against available queue bytes before issuing credits. Chunk assets so each message fits. Enforce rolling rate, outstanding count, queue depth, time and total transfer independently. Deadlines and staging must fit remaining lease. Resubscribe only after revalidation.|
|Storage|KV bytes and per-doc bytes individually ≤ total principal quota. Count staged data, opaque payloads, logical assets, receipts and pending transaction growth before commit. Bound physical shared bytes separately. Apply `storage.persistence.journalMaxDirtyBytes` to flush batches. Larger single edits need bounded staging and atomic publication under existing payload limits. `maxRecoveryOps` cannot bypass `maxJournalRecoveryOps`. CAS failures never debit committed bytes.|
|Fault policy|Keep `hookTimeoutMs ≤ portTimeoutMs ≤ runtime.limits.hostTimeoutMs` for hook-backed calls, and `throttleCooldownMs ≤ quarantineCooldownMs`. Clamp effective capacities to current Core ceilings. Reject contradictory policy tuples. No automatic retry beyond the smaller of `maxAutoRestarts` and `runtime.limits.maxRetries`. Explicit renewals cannot reset strike or retry counters.|
|Certification|Freeze policy hash, fixture, build, host and metrics before A/B. New deltas only tighten existing gates. Updating a ceiling requires a new approved profile and baseline. Missing observations are unavailable, never zero.|

## Manifest validation layers

The [Draft 2020-12 schema](plugin-manifest.schema.example.json) describes one plugin or one HTML declaration, with both worked examples in `examples`. Store the second under the host-owned document metadata capability field. No declarations in HTML markup. `coreApiVersion` is the minimum tested SDK release. `entry` addresses a catalog symbol, never a URL. `execution:trusted-bundle` must match the built-in catalog or installation fails. HTML has no executable entry. `capabilities` is required, may be empty and never authorizes anything by itself.

JSON Schema rejects unknown fields, structurally invalid scopes and invalid contribution dependencies. Separate host validation is mandatory for byte lengths, uniqueness by local key, repeated IDs across kinds, step alignment, ordered scopes, `min ≤ default ≤ max`, capability/resource compatibility, publisher and content verification, cross-store ceilings, cumulative counts and rollback. A structurally valid disabled port remains disabled. Do not accept schema URLs or external references from clients.

Use the host registry to generate request bounds, Composer metadata, mock budgets and this table. Resolve proposed values against the current host profile, even if a manifest requests a larger schema-valid value. CI must rebuild and compare projections, require identical units and defaults, validate every example, and test rejected boundary mutations. Unknown host registry versions fail closed. This assessment supplies a checked example, not a shipping generator.

[Gateway](03-unified-capability-gateway-and-security.md) · [Attribution](05-runtime-attribution-and-circuit-breaker.md)
