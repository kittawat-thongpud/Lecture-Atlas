# 03 · Unified capability gateway and security

**Proposed protocol v1.** No gateway is wired in RC1. The trusted native endpoints in [src/L0/host.ts:1–29](../../../src/L0/host.ts#L1-L29), [src/L0/messages.ts:8–55](../../../src/L0/messages.ts#L8-L55) and [src/L5/native.ts:9–54](../../../src/L5/native.ts#L9-L54) must never be exposed to a guest. The current poster in [src/L4/html/html.ts:7–11](../../../src/L4/html/html.ts#L7-L11) is text. Active HTML in [src/L4/html/html.ts:12–34](../../../src/L4/html/html.ts#L12-L34) permits inline scripts and optional HTTPS resources and removes the frame on abort. It cannot safely inherit a grant. A privileged widget requires a new restricted host. The Board route in [src/L4/board/board.ts:20–76](../../../src/L4/board/board.ts#L20-L76) is a navigation boundary, never authorization.

## Transport adapters, one validation path

```text
 A audited 1P module   → asynchronous local codec ┐
 B 3P guest in Worker  → dedicated MessagePort     ├→ Gateway v1 → granted Core services
 C HTML widget         → session MessageChannel  ┤  identity → limits → dispatch
 D test client         → same codec + mock ports ┘  receipt / sanitized result / cancel
```

|Adapter|Identity and confinement|Admission|
|---|---|---|
|A|Installed digest and publisher bound to a built-in catalog entry. In-process TypeScript can escape by construction if compromised.|Same encoded bytes, authorization, scheduling and charges. Bundle review, import allowlist, no raw platform globals. Only declarative Core plans on Hot.|
|B|One Core-leased worker per live untrusted principal. Host bootstrap verifies package digest and executes a metered instruction set compiled by the SDK. Guest receives typed imports only.|Core transfers a fresh port on a private boot channel. Bounded arena, fuel per chunk, charged host calls, supervisor outside the worker. Never evaluate plugin JS in the worker realm.|
|C|Document ID, revision, content digest, view and fresh epoch bound to an opaque frame. The host renders inert sanitized markup and approved controls.|Only the pinned bootstrap receives a port. Consent and widget schema must both pass. No port for general HTML, nested frames, inactive views or posters.|
|D|Synthetic principal and disposable test store. Explicitly pick the A, B or C policy under test.|Run identical codec, grant table and negative paths. No harness privilege in application builds.|

A [Web Worker](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers) can access networking and storage. A Worker alone supplies scheduling separation. Do not certify arbitrary JavaScript by lint alone. Provide only audited precompiled kernels or validated guest bytecode with bounded control flow, memory and imports. A Core supervisor can [terminate the worker](https://developer.mozilla.org/en-US/docs/Web/API/Worker/terminate) without waiting for guest cleanup. Deny network, ambient imports, raw message access, timers, workers, shared memory and dynamic compilation. If the platform cannot enforce this boundary, disable B. The trusted bundle remains a larger risk even with identical RPC.

## Wire contract

```ts
type Caller = "plugin-1p" | "plugin-3p" | "html-client" | "test"
type Stamp = Readonly<{
  protocolVersion:1, callerType:Caller, callerId:string, sessionId:string,
  epoch:number, reqId:string, seq:number, deadlineMs:number, payloadBytes:number
}>
type Request<C extends keyof Operations> = Stamp & {
  cap:C, op:keyof Operations[C], payload:Uint8Array, idempotencyKey?:string
}
type Failure = "CAP_DENIED" | "QUOTA_EXCEEDED" | "RATE_LIMITED" |
  "STALE_EPOCH" | "DEADLINE_EXCEEDED" | "QUARANTINED" | "UNSUPPORTED" |
  "PORT_DISABLED" | "INVALID_PAYLOAD" | "CONFLICT" | "CANCELLED" | "GAP"
type Result<T> = {ok:true, value:T} | {ok:false, code:Failure, retryAfterMs?:number}
type Response<T> = Stamp & {cap:string, op:string, result:Result<T>}
type Cancel = Stamp & {cap:"session", op:"cancel", payload:{targetReqId:string}}
type Call = <C extends keyof Operations, K extends keyof Operations[C]>(
  cap:C, op:K, body:Input<Operations[C][K]>, options:{
    signal:AbortSignal, deadlineMs:number, idempotencyKey?:string
  }) => Promise<Result<Output<Operations[C][K]>>>
```

The codec generator must bind each capability **and operation** to its own input, response, mutation flag, redaction projector and quota reservation. For example, this is the shape of a generated subset.

```ts
type Endpoint<I, O, Write extends boolean> =
  {input:I, output:O, mutation:Write}
type Input<E> = E extends {input:infer I} ? I : never
type Output<E> = E extends {output:infer O} ? O : never
type WidgetOps = {
  "stickers.read": {
    pick: Endpoint<{collectionGrant:Handle}, {asset:Handle}, false>
    render: Endpoint<{handle:Handle,bounds:Rect}, {bitmapLease:Handle}, false>
  }
  "storage.self.write": {
    cas: Endpoint<{key:string,expectedRev:number|null,value:JsonValue},
                  {rev:number},true>
    remove: Endpoint<{key:string,expectedRev:number},{rev:number},true>
  }
  "events.subscribe:theme.changed": {
    subscribe: Endpoint<{cursor:Handle|null},{subscription:Handle,theme:ThemeToken},true>
    unsubscribe: Endpoint<{subscription:Handle},{released:boolean},true>
  }
}
```

`JsonValue` is a bounded data tree, `ThemeToken` a host-defined semantic token. `null` for a CAS predecessor means create-if-absent. Opaque references are minted by Core and compared against the caller lease before each use. The transport encoder builds the header and per-operation body. It requires a key when the mutation flag is true, including subscription changes. A renderer handle remains inside the host even when the trusted widget bootstrap displays it.

`Operations` is generated from the closed table below. Each operation defines a strict input and output record. `Input` and `Output` project these types. SDK decoded values are shown for replies and cancellation. Physical frames use the same canonical UTF-8 header plus payload bytes for requests, replies, cancels and deliveries. A fixed unsigned network-order header-length field precedes the header. Payload consumes the remainder. Include framing, UTF-8 header and payload in `maxIpcBytes`. `payloadBytes` equals actual body byte length. Require an owned buffer of the exact size. Reject trailing data, shared buffers and implicit attachments. Stage large assets via bounded chunks with ordered offsets and a final digest. No raw structured object graphs on a port. Structural constants (protocol version, framing and hash format) are wire definitions.

1. Before posting, the trusted encoder debits byte and message credits. The receiver verifies a single buffer, declared length and total size before decoding. Use bounded parsers on both sides. Reject duplicate keys, invalid UTF-8, extra keys, non-finite numbers, unsafe integers for counters, accessors, cycles, prototype keys at any level, excessive depth, nodes, strings and lists. Use null-prototype dictionaries or Map. Never merge input into host objects. Expensive decoding runs off the input lane.
2. Derive the principal from the endpoint, compare every identity field to the binding, then check quarantine and epoch. Session IDs and opaque handles are unpredictable host-generated references. Maintain separate monotonic gapless `seq` counters per direction. Reject repeats and mismatches. On transport gap close and renegotiate. Never wrap a sequence. Match a reply to an outstanding request and original scope. No raw tokens in logs.
3. Validate cap and op against the negotiated vocabulary. Well-framed disabled ports return `PORT_DISABLED` even without grants. Other unknown operations return `UNSUPPORTED`. Required grant = declared ∩ supported ∩ role allowlist ∩ explicitly consented resource ∩ live lease. Check current document, selection epoch, ownership, grant expiry, CAS and restrictions again before commit and response. An absent permission always denies. No implicit grants across tabs.
4. `deadlineMs` is a positive remaining duration. The SDK starts its abort clock at enqueue. At receipt the host starts its own monotonic deadline clamped to `portTimeoutMs` and the remaining parent lease. Never compare raw cross-realm timestamps. Expiry cancels queued jobs. Hook execution has a separate `hookTimeoutMs`. Sliding per-principal admission uses `maxCallsPerSecond` and `maxConcurrentCalls` across ports, bounded by host queue count and bytes. Return `RATE_LIMITED` for rate exhaustion and `QUOTA_EXCEEDED` for reservation failure. Responses and cancel controls have prepaid slots. Do not enqueue rejection storms.
5. All mutating calls require an idempotency key, including registrations and staged writes. Index by stable principal, authorization domain, target and key. Hash canonical cap, op, body and base. Same key and digest under revalidated rights returns the original receipt. Different bytes conflict. Persist durable dedup and effects in one WAL transaction. Ephemeral registration dedup ends with its session. A compacted receipt needs explicit reconciliation against a monotonic high-water mark. Never blindly retry an ambiguous write.
6. SDK maps AbortSignal to a self-only session cancel. A local cancel between enqueue and dispatch changes no state. Fence queued and transferred work, abort uncommitted transactions, and release associated reservations. After commit a cancel cannot undo history. Resolve the receipt on authenticated reconnect, then issue an explicit inverse if requested. Revoke access to late results regardless of durability. Same rules for drops, teardown and deadline expiry.
7. Dispatch immutable redacted facts on a subsequent Scheduler tick. Each subscription has a scoped cursor, rate budget and causation chain. Drop duplicates, coalesce safe invalidations, signal `GAP` and request an authorized resync on overflow. Repeated command/fact loops consume the original hop budget. No synchronous callback into a mutator. See [Core sequencing](02-plugin-core-architecture.md).

## Closed operation table

Every resource reference is a scoped opaque handle. No primitive here returns a raw document, path, native token, arbitrary selector, DOM node, database, script or URL.

|Capability|Operations and typed projection|Restriction|
|---|---|---|
|storage.self.read|`get(key) → value, rev`|Scope derives from principal, workspace and optional authorized doc. A widget always binds its own document.|
|storage.self.write|`cas(key, expectedRev, value) / remove(key, expectedRev) → rev`|Bounded private KV only. Never changes the shared document head.|
|doc.active.readMeta|`read(fields) → approved title, kind, page count`|Active view with explicit field consent. No tags, paths or hidden targets by default.|
|doc.active.readSelection|`read(selectionEpoch) → bounds, approved excerpt or sealed handle`|User-selected range only. Invalidated by navigation or selection change.|
|doc.active.emitCommand|`propose(kind, base, deltaHandle) → receipt`|Allowlisted kind, active target, ACL, inverse and user confirmation for destructive edits.|
|stickers.read|`pick(collectionGrant) / render(handle, bounds) → scoped image lease`|Host picker, no catalog scraping. Host-decoded raster or fenced surface.|
|stickers.write|`begin(collectionGrant, metadata) / chunk(upload, offset, bytes) / commit(upload, hash) → handle`|User-chosen collection, normalized PNG/WebP static only. No active SVG, encoded bombs or foreign URLs.|
|ui.slot.mount|`mount(slot) / unmount(handle) → lease state`|Only granted zones, sanitized controls and action IDs.|
|ui.hud.notify|`post(messageKey, severity) → lease`|Host text and rate-limited display, no links.|
|ui.commandPalette.register|`register(action, label) → registration`|Host shortcut resolution and no privileged impersonation.|
|events.subscribe:theme.changed|`subscribe(cursor) → theme token`|Public semantic colors only.|
|events.subscribe:doc.committed|`subscribe(cursor) → own allowed operation, revision`|Active grant and redacted durable facts.|
|events.subscribe:selection.changed|`subscribe(cursor) → generation`|Requires selection grant. No content in the event.|
|events.subscribe:tool.intent|`subscribe(tool) → sealed intent`|Own active tool. Decimated through `maxIntentHz`.|
|events.subscribe:timer.elapsed|`subscribe(lease) → expiry fact`|Own deadline lease only. Subscriptions support self-only unsubscribe.|
|overlay.ephemeral.draw|`swap(view, vectors) / clear(lease) → fence`|Clipped cache separate from committed ink.|
|compute.worker.submit|`submit(kernel, reservation, input) → job`|Allowlisted scheduler job only.|
|scheduler.deadline|`arm(duration, purpose) / release(lease) → lease state`|Host clock and session limit. No executable timer callback.|
|tools.register, triggers.register, commands.register|`register(validated descriptor) → registration`|Each has an independent grant. Registering a command does not authorize its execution.|
|scene.objects.register, board.cardTypes.register, library.collections.register|`register(schema, fallback) → registration`|Declarative kinds only. Data access and mutation require separate grants.|
|export.contribute, import.contribute|`convert(authorizedStream, format) → staged output`|User-initiated transfer, separate approvals per direction.|
|ai.external.invoke, connectors.external.invoke|`invoke(disabledDescriptor) → PORT_DISABLED`|Reserved, impossible to enable in this release.|
|network.egress|`request(destinationClass) → CAP_DENIED`|No egress service or user override in this proposal.|

```ts
interface DisabledPort {
  invoke(input:{purpose:string, redactionProfile:string, consentRef?:string},
         options:{signal:AbortSignal, timeoutMs:number}):Promise<{ok:false,code:"PORT_DISABLED"}>
}
```

Reserve only that type for `ai.external.*` and `connectors.external.*`. Resolve disabled status before reading data, invoking any redaction hook, allocating a job or initiating network work. A later proposal would need independent informed per-use consent, an approved local redaction hook and cancellation under `portTimeoutMs`. No model, provider or transport is specified here. Existing local engine injection in [src/L4/recognition/recognition.ts:4–41](../../../src/L4/recognition/recognition.ts#L4-L41) confers no external right.

## Interactive HTML without ambient authority

1. A Board thumbnail is a previously sanitized static poster. No frame, script, navigation, focus, network or RPC. General active HTML stays separate and unprivileged. Never attach a port to an existing script realm. The manifest in [the schema examples](plugin-manifest.schema.example.json) is stored in document metadata outside HTML and bound to the source digest. Changing bytes voids prior consent.
2. On explicit open parse to a closed widget tree in isolation. Discard scripts, handlers, navigation, forms, arbitrary CSS, external references, metadata redirects, nested contexts and active content. Only host-defined state transitions and allowlisted controls survive. If validation fails, keep a poster. Show requested grants and selected collection. Denying any required right leaves the widget passive. Only the HTML allowlist in the schema is available.
3. Create a fresh [sandboxed iframe](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe) with `allow-scripts` alone, opaque origin, no referrer, no devices, clipboard or native bridge. Enforce a host-generated policy before any untrusted data. Use a fresh nonce for the reviewed bootstrap and stylesheet. Never allow arbitrary inline script. A restrictive [worker policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/worker-src) is additional defense. Block frame navigation, downloads and subresource requests at the embedding host as well. Disable activation on hosts where isolation cannot be established.

   ```text
   default-src 'none'; base-uri 'none'; object-src 'none'; form-action 'none';
   frame-src 'none'; worker-src 'none'; connect-src 'none'; img-src blob:;
   script-src 'nonce-{fresh}'; style-src 'nonce-{fresh}'
   ```

4. Use a one-time bootstrap challenge embedded by the host. The trusted child creates a MessageChannel and sends one end to its parent via [postMessage](https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage) with exact trusted parent origin. If the parent origin cannot be pinned, fail closed. Parent requires the expected WindowProxy, opaque origin serialization `null`, digest, one-use challenge, fresh epoch, matching load and exactly the expected port. Origin `null` alone authenticates nothing. Bind once, remove the listener, and exchange subsequent data solely over that port. No wildcard post with secrets. Revoke before navigation.
5. On hide, blur into an inactive view, document switch, close, revocation or content edit, fence the epoch immediately, deactivate grants, cancel work, close endpoints, release bitmaps and URLs, remove the frame and replace with poster. Restoring requires fresh confirmation. Persist only the widget's bounded KV and approved asset references. No host path, raw storage, host object or long-lived bearer enters the frame.

**Flashcard walkthrough.** A student opens a physics deck and accepts only `stickers.read` for a chosen forces collection, `storage.self.write` for this deck and `events.subscribe:theme.changed`. The host picker supplies a scoped diagram handle. `render` validates MIME, dimensions, decoded bytes and ownership, then presents a bounded bitmap through the trusted bootstrap. A correct answer performs `cas("progress", expectedRev, answer)` using a fresh key and the revision returned on creation. Initialize via create-if-absent. On an existing conflict ask separately for read permission to resume. The theme subscription swaps semantic foreground/background tokens on the next UI tick. A request for the underlying notebook title or selected ink returns `CAP_DENIED`. Closing the card invalidates even a copied diagram handle. A plugin using the same picker receives its own independent lease.

## Threats and negative tests

|Attack|Enforcement and evidence required before enablement|
|---|---|
|Privilege escalation or confused deputy|Forge a 1P ID and stale selection. Endpoint binding and intersection must reject both without revealing target existence.|
|Malicious HTML XSS or private note theft|Inject event attributes, base tags, external CSS, navigation, popups, nested frames and host globals. No execution, request or note data. Verify both native wrappers.|
|Sticker bomb or dedup oracle|Bound compressed, decoded, staging, transfer and GPU ownership before allocation including double buffering. Test oversized headers and concurrent duplicate hashes. No cross-principal existence signal.|
|Flood or spinning worker|Credits pre-debited before post, bounded fan-out, external supervision, revoke before termination. Core stroke and WAL ACK remain independently serviceable.|
|Replay, spoofing or prototype pollution|Wrong source, reused challenge, second port, stale sequence, duplicate key, prototype field and late response all fail closed. Valid retried writes have one receipt.|
|Orphaned data after uninstall|Tombstones, explicit purge review and refcount audit preserve embedded assets, history and opaque fallbacks.|
|Covert AI egress|Exercise every reserved alias plus image, CSS, beacon and worker fetch attempts. Zero requests, no payload, no grant prompt.|
|Trusted module stall|Disallow guest hooks on Hot and isolate variable compute. Main-thread trust breach can still block the event loop. Revoke at first opportunity, block certification and move the offender out of process.|

[Limits](04-plugin-config-and-limits-spec.md) · [Fault handling](05-runtime-attribution-and-circuit-breaker.md) · [Certification](06-plugin-sdk-testing-and-roadmap.md)

## P0 decision · restricted future target

The approved v1.1 implementation admits reviewed built-ins and restricted widgets only. The earlier bytecode model above is a candidate. At P5 (v1.2+), benchmark WASM with fuel metering against an interpreted custom bytecode in the same network-denied Core Worker before selecting a VM. Compare cold start, cancellation, peak memory, host imports and paired tail latency. No external loader is approved in this phase.
