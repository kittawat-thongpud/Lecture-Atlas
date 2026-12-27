# 02 · Core ownership and extension contracts

**Proposed for v1.1 after RC1 review.** All names in diagrams and contracts below are proposals unless a source is linked. The [matrix](01-feature-placement-matrix.md) pins this assessment. The design constraints come from [docs/vnext-architecture/03-vnext-nasa-architecture.md:7–30](../../../docs/vnext-architecture/03-vnext-nasa-architecture.md#L7-L30), [docs/vnext-architecture/03-vnext-nasa-architecture.md:131–171](../../../docs/vnext-architecture/03-vnext-nasa-architecture.md#L131-L171) and [docs/vnext-architecture/planning-brief_3_2.md:30–44](../../../docs/vnext-architecture/planning-brief_3_2.md#L30-L44). The relative budget, inking priority and image quality requirements also apply to extensions.

## Boundaries to change once

```text
First-party SDK     Worker SDK      HTML widget port       Mock SDK
        └──────────────┴──────────────────┴────────────────────┘
             v1 capability gateway · identity, grant, epoch, quota
                  │ descriptors in      ↑ bounded durable events
 L5  typed slot host, view adapters, input sampler, native adapter
 L4  document/card/collection adapters · import and export contributors
 L3  spatial index · layer stack · constraint kernel · GPU composition
 L2  gesture arbiter · view ownership · command, inverse, fact, receipt
 L1  clock · job admission · scope · config · storage authority · tracing
 L0  typed ports and data contracts ── trusted native endpoint only
```

This is an ownership diagram. Data flows both ways via typed ports. Imports continue to point inward. Define data-only interfaces in L0, implement scheduling, storage and metering in L1, put document authorization and immutable intent translation in L2, keep geometry in L3 and codecs in L4. L5 wires factories and translates native events, with no domain logic in the transport. The gateway is a facade over these ports. The SDK sees no reference to the composition root.

|Evidence from RC1|Required change and invariant|
|---|---|
|[src/L0/host.ts:1–29](../../../src/L0/host.ts#L1-L29) and [src/L0/messages.ts:8–55](../../../src/L0/messages.ts#L8-L55) define host operations and wire access. [src/L5/native.ts:9–54](../../../src/L5/native.ts#L9-L54) binds app actions.|Separate the native session from every extension session. Register the native port in the trusted top frame only.|
|[src/L1/scheduler.ts:6–18](../../../src/L1/scheduler.ts#L6-L18) and [src/L1/scheduler.ts:95–137](../../../src/L1/scheduler.ts#L95-L137) define cooperative work and guarded lanes. [src/L5/view.ts:62–74](../../../src/L5/view.ts#L62-L74) and [src/L5/view.ts:159–179](../../../src/L5/view.ts#L159-L179) construct workers and subscribe inside a view.|Hoist a scheduler and worker broker to the application root. Use one frame reservation for visible views. Introduce an explicit storage reservation at admission. A priority label alone does not reserve a worker.|
|[src/L1/scope.ts:3–38](../../../src/L1/scope.ts#L3-L38) and [src/L1/scope.ts:38–64](../../../src/L1/scope.ts#L38-L64) implement ownership and bounded teardown. [src/L1/leases.ts:3–52](../../../src/L1/leases.ts#L3-L52) ranks requests. [src/L5/storage-client.ts:13–21](../../../src/L5/storage-client.ts#L13-L21) checks storage reservation.|Add child lease groups for plugin versions, HTML documents and views. Track actual capacity, byte debt, origin and cleanup receipts. Keep application lifetime independent of a tab.|
|[src/L2/bus.ts:4–11](../../../src/L2/bus.ts#L4-L11), [src/L2/bus.ts:32–60](../../../src/L2/bus.ts#L32-L60) and [src/L2/bus.ts:74–111](../../../src/L2/bus.ts#L74-L111) supply projected/durable facts, synchronous observer calls, deferred dispatch and receipts. [src/L5/canvas-store.ts:132–197](../../../src/L5/canvas-store.ts#L132-L197) journals Canvas directly.|Use a trusted bridge as the sole observer for extensions. Queue a redacted copy after durable ACK. Route new and existing edits through the same document sequencer, with a unique authority per document. Never mirror a write down two paths.|
|[src/L5/input.ts:65–82](../../../src/L5/input.ts#L65-L82) reads browser events. [src/L5/input.ts:108–147](../../../src/L5/input.ts#L108-L147) handles touch directly. [src/L2/gesture.ts:45–125](../../../src/L2/gesture.ts#L45-L125) models ownership, prediction and cancellation separately.|Keep raw browser acquisition in a thin adapter. Move interpretation, conflict resolution and capture to one L2 state machine. Preserve IME, modal and gesture cancellation precedence.|
|[src/L3/ink.ts:77–120](../../../src/L3/ink.ts#L77-L120) feeds real and predicted samples. [src/L3/rtree.ts:64–102](../../../src/L3/rtree.ts#L64-L102), [src/L3/edit.ts:58–71](../../../src/L3/edit.ts#L58-L71), [src/L3/tiles.ts:29–85](../../../src/L3/tiles.ts#L29-L85) and [src/L5/surfaces.ts:164–213](../../../src/L5/surfaces.ts#L164-L213) manage space, cuts, tile fences and animation.|Implement typed objects, transforms, layer visibility/locks and a separate bounded overlay renderer. Preserve marker ordering, tile swap epochs, media time and ledger accounting.|
|[src/L4/board/board.ts:20–76](../../../src/L4/board/board.ts#L20-L76) restores routes, [src/L4/library/library.ts:10–51](../../../src/L4/library/library.ts#L10-L51) filters entities and [src/L4/note/note.ts:40–59](../../../src/L4/note/note.ts#L40-L59) parses links.|Give each reference an anchor and a typed poster. Resolve cross-document jumps with fresh consent and restore the source view on Back. Virtualize cards through the view manager.|
|[src/L1/storage/db.ts:5–6](../../../src/L1/storage/db.ts#L5-L6), [src/L1/storage/wal.ts:10–17](../../../src/L1/storage/wal.ts#L10-L17) and [src/L1/storage/worker.ts:27–67](../../../src/L1/storage/worker.ts#L27-L67) have fixed operations, tables and dispatch cases.|Extend the operation union and schema explicitly. Replay, backup, export and undo must reconstruct an object without provider execution.|

## One continuous input path

```text
Down → Core reserves pointer, view, tool plan and config epoch
Move → coalesce → smooth → constrained real points → ink or guide → compositor
                            └ predicted tail → preview only
Up   → seal real geometry → Core command → WAL → receipt → Fact queue
Cancel, second finger or palm → release preview and draft, no command
Worker proposal → validate current session and base → plan next transaction
```

At a 240 Hz input stream, no SDK function, structured clone, promise, storage call or sandbox IPC belongs in the per-sample callback. Core evaluates a precompiled finite plan under the smaller of the display-derived slice and the strict **<4 ms** target. [src/L1/policy.ts:20–39](../../../src/L1/policy.ts#L20-L39) computes display-aware budgets. Protect the urgent journal separately using [src/L1/storage/persistence.ts:30–72](../../../src/L1/storage/persistence.ts#L30-L72). Never turn a callback delay into a present miss.

The SDK may receive coalesced, immutable intent summaries on a Warm lane at `maxIntentHz`, only for a granted active tool. Latest summary replaces the queued one. A sealed stroke handle carries a bounded simplification and bounding box. It excludes predictions, raw pressure history, palms and other tools. A new epoch invalidates it. Core owns a local preview and finalizer for every registered tool, including a safe cancel when an optional proposal times out.

```ts
type Key = string
type Handle = string & {readonly opaque:unique symbol}
type Rect = readonly [number, number, number, number]
type Trigger = {kind:"chord"|"button"|"intent", token:Key, when:Key}
interface ToolPlan {
  id:Key
  icon:Handle
  cursor:"crosshair"|"nib"|"guide"|"pointer"
  kernel:"stroke"|"mask"|"constraint"|"path"|"magnifier"|"annotation"
  hit:"none"|"bounds"|"path"|"anchors"
  style:Readonly<Record<Key,number|string>>
  constraint?:"line"|"angle"|"axis"|"crop"
  output:"transient"|"sealed"|"proposal"
}
interface SealedIntent {
  kind:"preview"|"complete"|"cancel"
  view:Handle
  epoch:number
  base:number
  geometry?:Handle
  bounds?:Rect
}
type Vector =
  | {op:"trail"|"polyline", points:Handle, color:Key, width:number}
  | {op:"mask"|"frame", rect:Rect, color:Key}
interface ObjectPlan {
  provider:Key
  schemaVersion:number
  objectId:Key
  layer:Key
  order:Key
  bounds:Rect
  transform:readonly [number,number,number,number,number,number]
  hit:ToolPlan["hit"]
  payload:Handle
  fallback:Handle
  alt:string
}
interface Edit {
  opId:Key
  base:number
  doc:Handle
  generation:number
  kind:Key
  delta:Handle
  inverse:Handle
}
interface Slot {
  zone:Key
  key:Key
  title:string
  icon?:Handle
  control:"button"|"toggle"|"swatch"|"meter"|"list"|"number"
  action:Key
  visibleWhen:Key
}
interface Job {
  kind:Key
  priority:"Warm"|"Cold"
  chunkMs:number
  reserveBytes:number
  generation:number
  input:readonly ArrayBuffer[]
}
interface Extensions {
  registerTool(p:ToolPlan):Promise<Handle>
  propose(e:Edit, signal:AbortSignal):Promise<Handle>
  submitJob(j:Job, signal:AbortSignal):Promise<Handle>
  overlay(lease:Handle, vectors:readonly Vector[]):Promise<void>
}
```

All keys are bounded interned identifiers. Every numeric style, coordinate and transform must be finite, validated and within configured geometry limits. The inverse in an SDK edit is a proposal. Core derives or verifies the inverse from the authoritative before-image and assigns its own command ID mapped to the client idempotency key.

## Injection catalog

Acquisition returns a revocable handle. Each registration requires a matching [gateway capability](03-unified-capability-gateway-and-security.md). Priority for contested resources is safety rules, modal and editor ownership, explicit user pin, built-in default, then stable qualified ID. Ties are shown to the user. Identical registration retries reuse a receipt. Conflicting names reject. Revocation closes all derived results.

|Operation|Validated input → output|Priority / conflict|Lane|Cancel and failure|
|---|---|---|---|---|
|tools.register|ToolPlan → compiled handle|Unique provider and ID, one active tool per pointer|Cold compile, Warm mount|Cancel capture, choose last safe default|
|triggers.register|Trigger + command → binding|OS, modal, palm, pen-only and multi-touch ownership precede keymaps. An explicit per-device override may rebind a completed gesture after the FSM resolves, never raw safety arbitration.|Warm compile, Hot Core lookup|Invalidate chord on focus loss|
|commands.register|Delta schema + inverse rule → command key|Allowlisted operation, base and lock check, reject stale|Warm validate, reserved WAL|Abort before transaction or return receipt and undo separately|
|events.subscribe|Topic + filter → cursor|Durable facts only, stable order per document, cap subscribers and hop budget|Warm drain|Drop stale delivery, emit resync on overflow|
|ui.slots|Slot → component handle|User order, overflow to secondary menu, active selection wins|UI at tick|Unmount, restore focus and revoke actions|
|scene.overlay|Owner + vector buffer → fenced plane|Clip to granted view, Core ink and safety controls win|Warm build, compositor swap|Latest wins, clear on up/expiry, no WAL, undo or export|
|scene.objects|ObjectPlan + Edit → receipt|Core checks layer ACL, bounds, transform, hit, inverse and fallback|Warm + WAL|Opaque payload and static fallback survive disable|
|board.cardTypes|Reference schema + poster handle → card kind|Cycle guard, depth limit and explicit target grant|Cold poster, Warm activation|Release active target before return, keep poster|
|library.collections|Scoped label + immutable asset references → collection|No other catalog enumeration, CAS rename|Cold storage|Discard unpublished refs, preserve pinned assets|
|export.filters|Approved input stream + media contract → sanitized output|User-selected fixed order, fallback for missing provider|Cold isolated worker|Close temporary stream, discard partial output|
|import.importers|Quarantined byte handle + schema → candidate package|Core importer and bounds always win|Cold isolated worker|Reject invalid package before publish|
|scheduler.submitJob|Job + local abort signal → result lease|Fair queue by principal after Core reservations|Warm/Cold worker|Generation fence, terminate runaway worker|
|ai.external / connectors.external|Redacted request descriptor → PORT_DISABLED|No routing or transport|Admission only|Refuse before payload materialization|

The event distributor maintains `causation` and increments hops even if a new command is proposed. Limit to the minimum of `maxPluginEventHops` and `runtime.limits.maxEventHops`. A receipt may enqueue work only on a later tick. The gateway inherits `runtime.limits.maxQueueDepth`, `maxQueueBytes` and `maxIterations`. Cap per-owner cursors and active deadline leases under `maxPendingJobs`. Expiry delivers a single event through the Scheduler. Cross-document propagation is denied unless explicitly authorized. A queue overrun coalesces invalidations or signals a gap. Mutation receipts are never silently dropped.

### Slot rules

|Zones|Host-rendered contract|Overflow or ownership change|
|---|---|---|
|toolbar.primary, toolbar.secondary|Icon, label, toggle, active state, pen-size target|Demote unpinned contributions first|
|selection.pill, contextMenu.item|Selection generation + allowed actions|Close on stale selection|
|sidebar.panel, inspector.section|Virtual list, number and token controls|One focused editor per view, release on tab switch|
|floating.hud, overlay.presentation|Read-only counters or clipped vectors|No hit capture without a Core tool plan|
|commandPalette.item, settings.pluginPage|Searchable action or schema-derived form|Hide on revocation, explain disabled dependencies|

Layout is prepared outside Hot. Cache text and surfaces, animate transform and opacity, obey reduced motion and never measure DOM during pointer processing. No injected DOM, markup, CSS or callback props. Host controls keyboard traversal, accessibility labels, dismiss-on-outside, input blocking and focus return. The existing dialog pattern is in [src/L5/composer.ts:176–211](../../../src/L5/composer.ts#L176-L211).

### Six worked compositions

* Laser uses an ephemeral Core trail fed by the active pointer, with a token for lifetime and color. Pen-up decays the tail. Nothing can enter history.
* Tape uses the Core mask kernel for preview. Up proposes a bounded tape object. Reveal is private transient state. Removal has an inverse. Offline export defaults to covered content with an explicit reveal choice.
* Ruler sets two anchors. Core projects samples on the chosen line and shows angle through a cached HUD. Moving the ruler never rewrites existing ink.
* Zoom Window requests a second camera lease onto the same revision. One transform maps the pen to document space. If denied, the dock remains usable in single view.
* Sticky Note inserts a typed object, edits in a Core IME slot and emits one text delta per composition. The fallback is inert text.
* Quick Diagramming captures endpoints in Core. A worker solves elbow or curve routing on a sealed obstacle snapshot. A moved anchor invalidates the job. Core retains the straight preview.

## Worker and view ownership

Scheduler admission charges queue length, payload, reserved memory and outstanding completion before transfer. The storage lane owns `reservedStorageWorkers` for the lifetime of a workspace. Neither inference nor plugins may borrow them. Reserve needed scene and media capacity before permitting optional clients. Effective sandbox capacity equals the minimum of configured sandbox slots and positive residual capacity after reservations and live Core jobs. With the example four-worker budget and one storage reservation in [docs/vnext-architecture/config-schema.example.json:1723–1771](../../../docs/vnext-architecture/config-schema.example.json#L1723-L1771), two active render workers leave at most one optional worker. Track actual workers by workspace. A new tab does not multiply capacity.

The broker accepts `scheduler.submitJob`, validates allowlisted kernels, clamps grant to the remaining lane budget and `maxCpuSliceMs`, and charges transfer ownership until ACK or disposal. Aborting a transferred buffer invalidates its handle. Never send the same detached buffer again. Jobs yield a bounded cursor and recheck generation and deadline on each slice. Run untrusted compute in a host-created, single-principal sandbox with a supervisor outside the worker. A missed hard deadline fences results first, then the supervisor calls `worker.terminate()`, reclaims leases without relying on guest cleanup and quarantines repeat offenders. Platform scheduling can delay the watchdog. A trusted synchronous loop cannot be preempted, so arbitrary first-party callbacks also stay off Hot.

```text
Discovered → Validated → ConsentPending → Activated ⇄ Throttled
                           │                  ⇅           │
                           └→ Disposed    Suspended ←────┘
                                              │
                               Quarantined ←──┘ → Disposed
                               ↓ fresh validation and consent
                             Recovering → Activated
```

Any live state can go directly to Quarantined or Disposed. Discovered verifies bundle identity, Validated verifies schema and compatibility. ConsentPending has no privileges. Suspend on inactivity, replacing active content with its poster. Re-entry requires a new epoch. Scope tree remains application → workspace → document → view → gesture/job. Register owner cleanup on the closest permitted scope and put cross-view subscriptions under workspace with navigation guards. Invalidate generation, abort subscriptions and deadlines, fence queues, detach slots, release overlay and pointer captures, close ports/workers/bitmaps, revoke object URLs, and reconcile byte tickets. A retained nonzero lease blocks certification.

## Storage under one authority

Current DB is one named IDB per workspace in [src/L1/storage/db.ts:30–61](../../../src/L1/storage/db.ts#L30-L61). [src/L1/storage/wal.ts:118–147](../../../src/L1/storage/wal.ts#L118-L147) performs predecessor, receipt and outbox publication. [src/L1/storage/recover.ts:50–109](../../../src/L1/storage/recover.ts#L50-L109) verifies replay. [src/L1/storage/sync.ts:24–75](../../../src/L1/storage/sync.ts#L24-L75) is the CAS boundary. Extend these contracts through a versioned upgrade, never an independent DB per plugin.

|Proposed relation and primary key|Value and owner|Transactional rule|
|---|---|---|
|plugin_kv[pluginId, scope, key]|Small typed value, revision, digest and schema. HTML uses a distinct document-bound principal.|CAS only for non-document preferences. No side effects on document undo.|
|plugin_docs[pluginId, docId]|Materialized typed record, revision, digest and fallback ID|Derived only from validated WAL ops. Rebuildable without plugin code.|
|assets.stickers[collectionId, assetId, hash]|Immutable metadata, pixel size, MIME, ACL and content hash|One blob per workspace hash in a shared content store. References from other documents never clone bytes.|
|doc_ext_data[docId, pluginId]|Opaque canonical versioned bytes, fallback, referenced hashes and schema version|Include in snapshots and backup even while disabled. Reject unknown active operations, preserve verified inert payloads.|

1. Preflight outside IDB. Validate rights, sizes, expected revisions, inverse, schema version and content hashes. Decode assets in a worker, normalize raster metadata, stage by content hash under a short lease. Deduplicate before linking. Protect against hash collisions by length and byte comparison inside the trusted asset service. Do not expose hash-existence queries.
2. One storage transaction covers touched stores, head, operation, receipt, outbox, extension materialization, refcounts and quota delta. Recheck session fence and base under the transaction. Do no external await inside the transaction. Abort on any failure. Only a completed transaction can produce a durable Fact. One inverse removes exactly the references created by the original command. No plugin callback can veto Core ink persistence.
3. Recovery verifies canonical digests, receipt continuity, fallbacks and referenced blobs, bounded by `maxRecoveryOps` and journal limits. A corrupt extension is quarantined with its raw bytes and last valid fallback. A broken document hash chain opens read-only. Never silently skip a predecessor.
4. A proposed `.atlas` v2 extension directory carries producer/version, schema digest, required flags, per-provider payload lengths and hashes, fallback and asset table. [atlas-release.json:6–11](../../../atlas-release.json#L6-L11) already declares backup format 2. Negotiate an optional directory explicitly and test existing readers. If v2 rejects unknown fields, require a format bump before emitting it. Preserve [src/L4/importers/atlas-v049/import.ts:55–74](../../../src/L4/importers/atlas-v049/import.ts#L55-L74) as a one-way isolated reader. Archive import validates all lengths and hashes before linking any staged data. Export uses inert images or accessible text on missing provider and identifies omitted interactivity.
5. Offline CAS conflict retains both revisions, defers semantic merge, and presents a user choice. Persist a tombstone on removal. Disable/uninstall revokes grants and purges runtime state while preserving user-owned content. Offer a separate reviewed purge. Block deletion of assets retained by undo, versions, exports, backups in flight, active leases or unsynced outbox entries. Reclaim only zero-reference, expired, unpinned blobs after bounded mark and recheck. Quota failure rolls back metadata and data together.
6. Large blob staging in OPFS is a future option only. It would need a durable intent log, hash verification, atomic IDB publication and orphan reconciliation across two durability domains. Keep the initial store in IDB for atomic publication.

[Gateway and threat model](03-unified-capability-gateway-and-security.md) · [Budgets](04-plugin-config-and-limits-spec.md) · [Attribution](05-runtime-attribution-and-circuit-breaker.md)
