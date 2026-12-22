---
title: "Speeding up PGlite throughput on Node by 469%"
description: "Starting from a clean upstream PGlite 0.5.8 clone, a parseResults-only fix gave +128.8% throughput; layering protocol, JSPI, prepared-statement, and wrapper changes took the fork to 52,136 ops/sec (+469.9%)."
date: "2026-12-17"
tags: [pglite, postgres, wasm, node, performance, jspi]
---

# Speeding up PGlite throughput on Node by 469%

I built a PGlite fork on the `wasi-0.3-concurrency` branch of [`getwaddling/pg-ultralite`](https://github.com/getwaddling/pg-ultralite) to explore WASI 0.3-era Wasm features and real async suspension via JSPI. The feature port itself ran at roughly the same speed as upstream PGlite 0.5.8 — actually slightly slower in the first baseline run.

The short version: **the biggest single win was in plain JavaScript result parsing, not Wasm.** On a clean upstream 0.5.8 clone, fixing only `parseResults` took throughput from 9,958.79 to 22,787.12 ops/sec (**+128.8%**, ~2.3x). The full fork then layers prepared statements, direct Wasm protocol buffers, a smaller JSPI surface, and wrapper fast paths on top to reach 52,136.24 ops/sec, which is **+469.9%** over the recorded 9,148.72 baseline (and ~5.2x over the controlled proof baseline).

The full fork's recorded benchmark:

Both engines produced identical final checksums and 0 errors. The same fork also won the read-heavy and write-heavy mixes by ~365% and ~432% ops/sec respectively.

The important caveat: this was a **single-user, in-memory MemoryFS, Node 26** benchmark. It is not a claim about durable filesystems, multi-session Postgres, or a Durable Object deployment. This post is about why the single-connection query loop got so much faster.

---

## 1. The first win: the `parseResults` fix alone (+128.8% on upstream)

Before I get to the protocol/JSPI/prepared-statement work, start with the single biggest change. In the fork, a dev benchmark (20k rows, 20k mixed ops, 2 rounds) had reached ~12.9k ops/sec versus ~9.45k for upstream — about **+36%**. That was a real win, but nowhere near 4–5x.

Then I ran a Node CPU profile over 30k ops. The top line was not Wasm, not JSPI, and not Postgres execution:

```text
  1674.8ms  53.6%  parseResults  chunk-2BOC2OMW.js:0
   269.0ms   8.6%  (program)
    57.3ms   1.8%  (garbage collector)
    34.1ms   1.1%  wasm-function[10514]
```

`parseResults` was spending **53.6% of self time** in JS. The culprit was this line at the top of every `parseResults()` call:

```ts
const parsers = { ...defaultParsers, ...options?.parsers }
```

`options?.parsers` was almost always `undefined`, but the object spread still copied the entire parser table on every single query. On top of that, each row was built with `Object.fromEntries(msg.fields.map(...))`, and array rows used another `.map(...)`. At 20k–100k short point queries, those allocations and property copies dominated the entire query cost.

The fix was small:

- `const parsers = options?.parsers ? { ...defaultParsers, ...options.parsers } : defaultParsers`
- replace `Object.fromEntries(msg.fields.map(...))` with a preallocated object and a direct property-assignment loop
- replace array `.map(...)` with a preallocated `new Array(fieldCount)` loop
- hoist `fields`, `rowFields`, and `fieldCount` out of the row loop

Result on the same 20k-row dev run:

The fork went from ~13k to ~53k ops/sec (roughly 4x) from that parser fix alone. In the 30k-op profile after the fix, the top entry was `(program)` at 17%; there was no longer a single JS hotspot.

### Controlled A/B proof: `parseResults` fix alone

To isolate just this change, I cloned upstream `electric-sql/pglite` at tag `@electric-sql/pglite@0.5.8` (commit `ae182ff8`) into `/Users/orchid/mirrir/pglite-parse-proof`, applied only the `parse.ts` diff above (no JSPI, no protocol buffers, no prepared-statement cache), built both variants from the same clone, and ran the same 5-round 100k-row/100k-op benchmark:

Both engines produced identical checksums (`rows=105014`, `idSum=5514022605`, `valSum=52462648`) with 0 errors. The proof commit in the clone is `56c767c` (`git diff ae182ff --stat` shows only `packages/pglite/src/parse.ts` changed), with raw results in `parse-results-proof.json` / `parse-results-proof.log` in that clone.

This is the cleanest single-change evidence: the parser-table spread alone was worth **+128.8% throughput** (~2.3x) on upstream PGlite, before any of the other protocol/JSPI/prepared-statement optimizations are layered on.

The fork's 20k dev result above (9,715.14 → 53,021.75 ops/sec) is what happened when this parser fix was added *after* the other fork optimizations were already in place. That is the key to the >400% story: two stages of roughly 2.3x each multiply.

Lesson for the post: profile the JS wrapper before assuming Wasm/Postgres is the bottleneck. The JS/Wasm boundary and result parsing were a larger share of per-query cost than SQL execution for short point queries.

---

## 2. How the rest of the improvements got us past 400%

The controlled proof above isolates the parser fix: **9,958.79 → 22,787.12 ops/sec, +128.8%, 2.29x**. The full fork reaches **52,136.24 ops/sec** in the recorded 5-round 100k benchmark. Relative to the parse-only build, that is another **2.29x** (52,136.24 / 22,787.12, also +128.8% on top) — the two stages compose multiplicatively:

The recorded headline comparison uses the official run's upstream median (9,148.72 → 52,136.24, **+469.9%**, 5.70x). The difference between +423.5% and +469.9% is just upstream run-to-run variance (~9.1k–10.0k ops/sec on this machine across runs); both are >5x.

The rest of the fork's changes are what turned the 22.8k parse-only build into the 52k full build:

1. **Prepared-statement cache + combined protocol batches** — removes repeated Parse/Describe/Bind/Describe/Execute/Sync (six protocol messages / six `execProtocol` calls per `query()` in upstream), reuses named statements with cached parameter OIDs, and packs the remaining Bind/Describe/Execute/Sync frames into one buffer. This attacks both SQL re-planning and Wasm crossing count.
2. **Direct Wasm protocol buffers + fused C exports** — copies request bytes into reusable Wasm input memory, serves `pgl_recv`/`pgl_send` directly in C instead of bouncing through Emscripten `invoke_*` JS callbacks, reads the output buffer through a `HEAPU8` view, and runs the entire main-loop step in one C export (`pgl_protocol_step`) with a synchronous `pgl_protocol_finish` for ready/flush.
3. **Slimmed JSPI surface** — stops wrapping every `invoke_*` import as `WebAssembly.Suspending`, gives `_fd_sync` a synchronous fast path for MEMFS/NODEFS, and cuts per-query promising exports from 4–5 down to one (`pgl_protocol_step`); error-path longjmp is still awaited when needed.
4. **Wrapper fast paths** — `syncRequired=false` on MEMFS/NODEFS lets `syncToFs` return without acquiring a mutex; lightweight `FastMutex`; conditional awaits on synchronous no-ops (`_checkReady`, blob helpers, `syncToFs`, `execProtocolNoSync`); direct parser loop changes; removed a `bytes.slice()` copy in response handling.

Why the earlier dev checkpoints only showed ~+36% before the parser fix: before `parseResults` was fixed, it consumed **53.6% of self CPU time**. The protocol, JSPI, and prepared-statement work only had the remaining ~46% to improve, so their gains were compressed by the parser bottleneck. Once the parser fix removed that 54% overhead, the same protocol/JSPI/prepared/wrapper savings were suddenly visible in absolute throughput — hence the second ~2.3x step.

### Amdahl's law: why the gains multiply

Amdahl's law says that if a fraction `p` of total work is sped up by `k`, the overall speedup is:

```
S = 1 / ((1 - p) + p / k)
```

In other words, speeding up a part of the pipeline cannot beat the untouched remainder. That is exactly what happened here:

- The profile attributed ~54% of CPU time to `parseResults`. Leaving that 54% untouched caps the overall speedup at `1 / (1 - 0.54) ≈ 2.16x`, no matter how fast the remaining 46% becomes. The controlled parse-only measurement of 2.29x is consistent with the parser actually being ~56% of runtime (profile sampling is approximate).
- Before the parser fix, the early protocol/JSPI/prepared checkpoints showed only ~+36% overall. With ~54% of time still stuck in `parseResults`, speeding up the remaining ~46% by `k ≈ 2.3x` gives `1 / (0.54 + 0.46 / 2.3) ≈ 1.34x` — almost exactly the observed +36%. The parser was masking most of the gains.
- Once `parseResults` was fixed, its ~56% share effectively disappeared. The remaining ~44% became the new bottleneck; optimizing that remaining work by another ~2.3x leaves ~19% of the original runtime: `1 / 0.19 ≈ 5.2x` (>400%), matching the 9,958.79 → 52,136.24 progression.

That is the clean mental model for the >400% result: two bottlenecks removed in sequence, each ~2.3x, multiplied rather than added. It also explains why the strategy order matters: optimize the largest measured slice first, re-profile, then optimize the new dominant slice.

For a persisted filesystem with per-commit `fsync`, durability becomes a potentially large unoptimized fraction. If `fsync` is 80% of per-op time, JS and Wasm query optimizations cannot push total throughput beyond ~1.25x until you change the durability strategy (batch commits, group commit, or relaxed durability); the NodeFS numbers earlier used PGlite's default `-F`, so there was no per-commit fsync fraction to cap the speedup.

### Progression through the optimization pass

These are sequential dev runs (mostly 20k rows / 20k ops / 2 rounds, so the upstream baseline is noisy and they are not a clean one-change-at-a-time ablation). Treat them as directional evidence, not precise attribution:

What this shows: the prepared/protocol/JSPI work got the fork from parity to ~+36%, the parser fix produced the ~4x step, and the final controls/streaming/edge-case work plus a full 100k run landed at +469.9%. FastMutex and avoiding small awaits were worthwhile cleanup but did not move the needle much on their own.

Full benchmark methodology and reproduction commands are below; detailed result tables are in the next section.

---

## Starting point: the feature port was not a speedup

The fork builds PGlite/Postgres with:

- `-msimd128`
- `-mmultimemory`
- `-mtail-call`
- `-fwasm-exceptions` + `-sSUPPORT_LONGJMP=wasm`
- `-sJSPI=1` with an explicit `JSPI_EXPORTS` list

Those were required to get real JSPI awaitables and the WASI/Wasm feature set working, but they did not make queries fast by themselves. An earlier baseline run before the optimization work had the fork at **7,238.85 ops/sec** versus upstream **7,411.33 ops/sec** — about 2.3% slower.

The big costs were in the JS/Wasm boundary and the PGlite TypeScript wrapper:

- Every `query()` sent an unnamed statement protocol sequence (`Parse -> Describe -> Bind -> Describe -> Execute -> Sync`) and re-parsed / re-planned the SQL on every call. In the wrapper that was **six separate protocol messages and six `execProtocol` calls**, each crossing into Wasm and awaiting JSPI exports.
- Every protocol read/write crossed an Emscripten JS callback bridge (`pgl_recv` / `pgl_send` function pointers -> `invoke_*` trampolines).
- JSPI wrapped too many imports/exports. A single query awaited 4–5 `WebAssembly.promising` exports, and each promising call allocates a Promise and microtasks.
- The wrapper acquired an `async-mutex` and called `syncToFs()` after every query even for an in-memory filesystem with no durable sync to do.
- Result parsing spread the parser table per query and used `Object.fromEntries(...map(...))` per row.
- There were avoidable `await`s on synchronous no-ops (`_checkReady`, blob helpers, `syncToFs`, etc.).

The rest of this post walks through each change layer in rough order of impact.

---

## What else changed 1: Prepared-statement cache and combined protocol batches

**Files:** `packages/pglite/src/base.ts`

Upstream's `query()` always sends an unnamed statement and re-does the full parse/describe/bind/describe/execute/sync dance. For repeated point queries and updates (the common OLTP shape), almost all of that work is redundant.

What the fork does:

- Adds a transparent prepared-statement cache inside `BasePGlite`, keyed by `(SQL text, paramTypes)`.
- Uses named statements (`__pglite_ps_1`, ...), bounded to 128 entries with LRU refresh.
- First execution of a SQL shape sends:
  - `Parse(name, text, types) + Describe(S) + Sync` in one concatenated protocol buffer, to learn parameter OIDs.
  - Then `Bind(name, values) + Describe(P) + Execute + Sync` in another single buffer.
- Every subsequent execution of the same SQL shape sends only:
  - `Bind + Describe(P) + Execute + Sync` as **one** `execProtocol` call and one input buffer.
- Serializes parameters using the cached parameter OIDs and existing serializers.
- `exec()` clears the cache because simple-query mode can run DDL, `SET`, `DEALLOCATE`, or `DISCARD`.
- If a cached statement is invalidated by `DEALLOCATE`/`DISCARD` or returns SQLSTATE `26000` / `"cached plan must not change result type"`, the cache entry is evicted and the query is re-prepared and retried once when not in an explicit transaction.
- Queries with blobs bypass the cache but still use combined `Parse+Describe(S)+Sync` and `Bind+Describe(P)+Execute+Sync` buffers (with an unnamed statement).
- `describeQuery()` also combines `Parse + Describe(S) + Sync`.
- Added `concatMessages()` to join protocol frames into one `Uint8Array` instead of making several separate `execProtocol` crossings.

The cache is internal and transparent: callers still call `pg.query(sql, params)` as before. Added coverage in `packages/pglite/tests/prepared-statements.test.ts` (7 tests) plus the existing query-size suite (27 tests).

Why it helps: it removes re-parse/re-plan work and turns 5 sequential protocol crossings per repeated query into one.

---

## What else changed 2: Direct Wasm protocol buffers and fused C exports

**Files:** `postgres-pglite/pglite/src/pglitec/pglitec.c`, `packages/pglite/src/pglite.ts`

Upstream routes every protocol read/write through JS callbacks registered with `pgl_set_rw_cbs`. That means Postgres calls a C function pointer, Emscripten bounces through an `invoke_*` JS trampoline, and JS copies bytes in and out.

The fork replaces the normal query path with a direct buffer protocol in C:

- JS copies the request into a reusable Wasm allocation (`#copyToWasmInput`, power-of-two growth starting at 4096 bytes) and calls `_pgl_protocol_begin(ptr, len)`.
- In direct mode, C `pgl_recv()` serves bytes from that input span with `memcpy` instead of calling back into JS.
- C `pgl_send()` appends response bytes into a reallocating output buffer (starts at 8 KiB, doubles as needed) instead of calling the JS write callback per message.
- JS reads the response through `_pgl_get_output_ptr()` / `_pgl_get_output_len()` and a `HEAPU8.subarray()` view.
- New C exports:
  - `pgl_protocol_begin(ptr, len)`
  - `pgl_protocol_step()` — runs the main-loop step(s) in C
  - `pgl_protocol_finish()` — fuses ready-for-query + `pgl_pq_flush()`
  - `pgl_protocol_flush()` — startup variant
  - `pgl_get_output_ptr()`, `pgl_get_output_len()`
- Large responses are kept bounded: if the direct output buffer would exceed 1 MiB, C flushes accumulated output and streams large chunks through the existing JS write callback (`pgl_write`) instead of asking Wasm for a giant contiguous buffer. The callback path is still there for this streaming fallback (and for non-direct callers).
- Startup (`#processStartupPacket`) also uses the direct input buffer and synchronous `pgl_protocol_flush()`.

Two smaller copies removed from the hot path:

- `#defaultOnData` no longer does `bytes.slice()` before appending/parsing; it appends the incoming subarray directly into the internal read buffer.
- Combined batches mean one input copy per query instead of one per protocol message.

Why it helps: normal query traffic no longer pays the Emscripten JS callback bridge, and JS no longer copies each response twice. The output buffer is reused across queries.

---

## What else changed 3: Slimming the JSPI surface to one promising export per query

**Files:** `postgres-pglite/build-pglite.sh`, `postgres-pglite/pglite/scripts/patch-jspi-callbacks.mjs`, `packages/pglite/src/pglite.ts`

JSPI (`WebAssembly.Suspending` / `WebAssembly.promising`) is how this fork supports real async imports (dlopen, async `fd_sync`, async storage later). But a promising export always returns a Promise, so wrapping too many exports adds per-query microtask and Promise allocation overhead.

Before optimization:

- `PGLITE_JSPI_EXPORTS` included `PostgresMainLoopOnce`, `PostgresMainLongJmp`, `PostgresSendReadyForQueryIfNecessary`, `pgl_pq_flush`, startup exports, and others.
- The TS query loop awaited up to 4–5 promising exports per query: main loop step, ready-for-query, flush, plus error-path longjmp/startup.
- Emscripten's JSPI import wrapper matched `/^(invoke_.*|__asyncjs__.*)$/`, marking **every** `invoke_*` helper as a `WebAssembly.Suspending` import — including synchronous PGlite protocol callbacks.
- `_fd_sync` always went through `Asyncify.handleSleep(...)`, even when the filesystem mount had no `syncfs` (MEMFS/NODEFS), allocating/resolving a Promise for a pure no-op.

After optimization:

- `PGLITE_JSPI_EXPORTS` is now only: `main,__main_argc_argv,pgl_protocol_step,PostgresMainLongJmp,ProcessStartupPacket,pgl_sendConnData,pgl_setPGliteActive,pgl_startPGlite,pgl_run_atexit_funcs`.
- The normal query path awaits **one** promising export: `pgl_protocol_step()`. Ready-for-query and `pgl_pq_flush()` are fused into the synchronous `pgl_protocol_finish()` C export.
- `PostgresMainLongJmp()` is only awaited on the error/longjmp path.
- Startup awaits `ProcessStartupPacket` and `pgl_sendConnData`, then calls synchronous `pgl_protocol_flush()`.
- The import pattern in `patch-jspi-callbacks.mjs` is changed to `/^__asyncjs__.*$/`, so only genuinely async imports are wrapped as `WebAssembly.Suspending`. Synchronous protocol callbacks no longer get wrapped.
- `_fd_sync` now returns `0` synchronously when `!mount.type.syncfs`; it still uses `Asyncify.handleSleep` for mounts with async `syncfs` (e.g. IDBFS).
- Initdb's nested `callPgMain` callback remains explicitly suspending because it really awaits Postgres main.

The patch also keeps the JSPI `callMain` exit-status fix so a rejecting promising export (`ExitStatus` from `exit()`) is handled like Emscripten's synchronous `callMain`.

Why it helps: one Promise-returning wasm crossing per query instead of 4–5, and no Suspending-wrapper overhead on synchronous callbacks.

---

## What else changed 4: Wrapper fast paths and allocation reductions

**Files:** `packages/pglite/src/pglite.ts`, `packages/pglite/src/base.ts`, `packages/pglite/src/parse.ts`, `packages/pglite/src/fs/base.ts`, `packages/pglite/src/fs/idbfs.ts`

Even after the protocol and JSPI fixes, the JS wrapper had per-query overhead that matters at tens of thousands of ops/sec.

### 4a. Skip `syncToFs` when the filesystem has no durable sync

- Added a `syncRequired?: boolean` capability to the `Filesystem` interface.
- `EmscriptenBuiltinFilesystem` (MEMFS/NODEFS) sets `syncRequired = false`.
- `BaseFilesystem` defaults to `true`; `IdbFs` explicitly overrides it to `true` so IndexedDB still syncs durably.
- `syncToFs()` returns `undefined` immediately when `syncRequired === false`, avoiding the fs-sync mutex, scheduling state, and extra Promise.
- Callers (`execProtocolRaw`, `execProtocol`, `BasePGlite.#runQuery`, `#runExec`) only `await` when `syncToFs()` actually returns a promise.
- `execProtocolRaw` returns the data promise directly when `syncToFs` is false.

For the default MemoryFS benchmark path, this means no durability-sync machinery runs between queries at all, while persistent filesystems keep their durable behavior.

### 4b. Replace `async-mutex` with a lightweight `FastMutex`

- `#queryMutex`, `#transactionMutex`, `#listenMutex`, and `#fsSyncMutex` now use a small in-file `FastMutex`.
- The uncontended path sets a boolean, runs `fn()`, and releases synchronously (or chains one `.then` if `fn()` returned a promise).
- Waiters only get a queue entry when there is actual contention.

Why it helps: the common single-user case is uncontended and no longer pays `async-mutex`'s promise/queue allocation on every query.

### 4c. Avoid awaits on synchronous no-ops

Several abstract methods were made sync-or-async (`Promise<T> | T`) so the hot path can skip microtasks:

- `_checkReady()` returns `undefined` when already ready, and returns `this.waitReady` only while starting.
- `_handleBlob()` returns immediately when there is no blob; only a blob path returns a promise.
- `_cleanupBlob()` and `_getWrittenBlob()` are synchronous again.
- `#execProtocolNoSync()` is no longer an `async` function; it returns the promise directly.
- `query()`, `exec()`, `transaction()`, and `#runQuery` / `#runExec` check `isPromiseLike(...)` before awaiting sync results.
- `syncToFs()` itself is sync-or-async.

### 4d. Result-parser fast path (the biggest single win)

**Files:** `packages/pglite/src/parse.ts`

This started as a "small allocation cleanup" and turned into the biggest single unlock in the whole project. It is written up first, in section 1 above.

Before:

```ts
const parsers = { ...defaultParsers, ...options?.parsers }

currentResultSet.rows.push(
  Object.fromEntries(
    msg.fields.map((field, i) => [
      currentResultSet!.fields[i].name,
      parseType(field, currentResultSet!.fields[i].dataTypeID, parsers),
    ]),
  ),
)
```

After:

- Only merge the parser table when `options?.parsers` was actually provided; otherwise reuse `defaultParsers` directly.
- Hoist `fields`, `rowFields`, and `fieldCount`.
- Build object rows with a preallocated object and a `for` loop direct property assignment instead of `Object.fromEntries(msg.fields.map(...))`.
- Build array rows with `new Array(fieldCount)` and a loop instead of `.map(...)`.

At 100k mixed ops with 2-column point reads, that removes two levels of closures/arrays per row and a parser-table spread per query.

### 4e. Protocol message concatenation

- `concatMessages()` in `base.ts` joins `Parse/Describe/Sync` and `Bind/Describe/Execute/Sync` frames into a single `Uint8Array` so each logical step is one `execProtocol` call.
- `exec()` combines `Query + Sync` into one message.

---

## Benchmark methodology

The benchmark is `bench/compare.mjs` in the fork repo. It was written before optimization and tightened first (Phase 0 of `PERF-PLAN.md`):

- Upstream `@electric-sql/pglite@0.5.8` in `bench/upstream-pglite/` vs the fork built at `packages/pglite/dist/index.js`.
- Each engine runs in a **fresh Node child process**.
- 5 **alternating** rounds (engine order flips each round).
- Reports medians with 95% confidence intervals, plus per-round values.
- Same deterministic seed (`305419896`) for both engines.
- 100,000 seeded rows (`generate_series(1, 100000)`, 48-byte payload).
- 100 warm-up point reads.
- 100,000 awaited operations:
  - 80% read: `SELECT val, payload FROM bench WHERE id = $1`
  - 15% update: `UPDATE bench SET val = val + 1 WHERE id = $1`
  - 5% insert: `INSERT INTO bench (id, val, payload) VALUES ($1, $2, $3)`
- Each operation is a single statement, awaited sequentially — no batching of independent operations.
- Both engines must produce the same final deterministic checksum: `(count(*), sum(id), sum(val))`; any error fails the run.
- Also supports `--mix read-heavy` (95/4/1) and `--mix write-heavy` (50/25/25).
- Records Node/V8 version, platform, JSPI availability, RSS, and Wasm memory.

Environment: Node v26.2.0 (JSPI-capable V8), local machine, in-memory MemoryFS, no network.

Reproduce:

```bash
# from the fork root
node bench/compare.mjs --rows 100000 --ops 100000 --rounds 5 --mix mixed --color never
```

Typical invocation of one engine build:

```bash
node bench/compare.mjs \
  --rows 100000 --ops 100000 --rounds 5 \
  --mix mixed --seed 305419896 \
  --upstream bench/upstream-pglite/dist/index.js \
  --fork packages/pglite/dist/index.js \
  --out results.json
```

---

## Result details

Mixed 80/15/5, 100,000 rows, 100,000 ops, 5 alternating rounds:

Other mixes (100k rows, 20k ops, 2 rounds, same seed/checksum):

Both engines ran identical operations with matching checksums and 0 errors in all three mixes. Final rows: 100,225 (read-heavy) and 105,011 (write-heavy).

Correctness: full package test suite passed — 291 passed, 1 skipped across 59 files, including the new prepared-statement tests and 27 query-size tests.

---

## Persisted filesystems (NodeFS)

Does this only work for `MemoryFS`? No. The result-parsing, prepared-statement, direct-protocol-buffer, JSPI, and wrapper changes are independent of the storage backend. I re-ran the same comparison against a real Node filesystem (`file://` with a fresh temporary directory per round, NodeFS/NODEFS) at 20,000 rows / 20,000 mixed ops / 3 rounds:

For the full fork on NodeFS: mixed total 2,095.52 → 382.74 ms (-81.7%), p50 0.10 → 0.02 ms, p99 0.17 → 0.03 ms, identical checksum (`rows=21031`, `idSum=221161996`, `valSum=10492976`), 0 errors. Create was ~+5.3% and RSS ~+17.4% in that short 20k run (the 100k memory run was RSS +3.6%).

Two durability caveats to state clearly:

- PGlite's default Postgres start params include `-F` (fsync off), so the default NodeFS benchmark persists bytes through NODEFS writes and close, but does not pay a per-commit `fsync`. Crash-durability settings are a separate cost that upstream and fork would both pay.
- For filesystems that need async durable sync (`syncRequired=true`, e.g. IDBFS/OPFS or custom filesystems), the `syncToFs()` early-return fast path is disabled and the durable sync is still awaited. The CPU-side query path improvements still apply, but durability cost can dominate write-heavy workloads; measure with the durability mode you actually ship.

---

## Correctness war stories

Two bugs during the optimization are worth mentioning in the post because they show up in code review:

1. **Large responses blew up the direct output buffer.** The query-size suite includes cases around 1 GB of output (10k rows × 100 KB, 100k rows × 10 KB). The first direct-buffer implementation accumulated the entire response in a single Wasm buffer and failed those tests. The fix streams output in ≤1 MiB chunks through the existing JS write callback (`pgl_write`) and keeps the direct buffer bounded. All 27 query-size tests pass.
2. **Named prepared statements need named Describe.** During bring-up, every init query failed with `unnamed prepared statement does not exist`: the cache sent `Parse(name)` but then `Describe({ type: 'S' })` without the statement name, so Postgres described the unnamed statement. Passing `{ type: 'S', name }` fixed it. The cache also clears on `exec()` and re-prepares once on `SQLSTATE 26000` / cached-plan result-type changes when not inside an explicit transaction.

---

## What did *not* do the work (and what was left on the table)

This is worth being explicit about in the post:

- **WASI/Wasm feature flags** (`simd`, multi-memory, tail calls, Wasm EH, JSPI) were not the throughput win. They were required for the JSPI feature build, but the first functional fork was slightly slower than upstream.
- **No compiler tuning** was done: the build stayed at `-O2` with Emscripten 3.1.74/LLVM 18. Phase 5 experiments (`-O3`, LTO, Binaryen `wasm-opt`, emsdk 6, allocator choice, Postgres GUCs / `synchronous_commit` tradeoffs, targeted SIMD) were deliberately deferred — the wrapper/protocol work already cleared the goal.
- **No query batching API was used**: each operation is still an awaited single statement. The win is per-query latency, not amortized batch throughput.
- **No durability tradeoff**: the benchmark uses default MemoryFS, the same as upstream PGlite's default; `syncToFs` is skipped only when the filesystem reports it has no durable sync work. IDBFS/custom filesystems still take the durable path.
- **Single-user only**: the multi-session cooperative Postgres engine built later for Durable Objects is a separate architecture and has its own numbers (local Node simple-query single session ~13.8k ops/sec; live 4-connection DO benchmark 116.2 ops/sec over WAN). Do not mix those into this post unless it is a separate section.

---

## Suggested article structure

1. Hook: "I ported PGlite to WASI/JSPI features and all I got was 2% slower. Then a profile showed 53.6% of CPU was a JS result parser."
2. Start with the controlled proof: clean upstream 0.5.8 clone, only `parseResults` changed, 9,958.79 → 22,787.12 ops/sec (+128.8%, ~2.3x); include the before/after code snippet and the profile.
3. Explain how the rest of the fork got from 22.8k to 52.1k (another ~2.3x): prepared statements + combined protocol batches, direct Wasm buffers + fused C/JSPI exports, slimmer JSPI surface, wrapper fast paths. Call out why pre-parser-fix dev runs only showed ~+36% (the parser bottleneck masked the other gains).
4. Show the progression table with the caveat that intermediate dev runs were noisy, then the final 5-round 100k result (+469.9% recorded vs 9,148.72; +423.5% vs the proof baseline) and read-heavy/write-heavy results.
5. Add the correctness war stories: bounded ≤1 MiB streaming for huge result sets, named `Describe` for named prepared statements, cache invalidation.
6. Add "what didn't matter / what's next": feature flags as enablers, Phase 5 compiler/GUC experiments deferred, single-user scope.
7. End with the caveat that this is an in-memory Node result and the multi-session Durable Object engine is a separate project with different performance characteristics.

---

## Source map

Fork repo: `getwaddling/pg-ultralite` (branch `wasi-0.3-concurrency`), Postgres/PGlite submodule `getwaddling/postgres-pglite`.

Key commits:

- `0181085e30` — build PGlite/Postgres with SIMD, multi-memory, tail calls, Wasm EH and JSPI.
- `ed94622f4d` — real JSPI awaitables, callback suspension, `callMain` exit handling.
- `be42db50f2` — direct protocol buffers, fused JSPI step, slimmer async import wrapping.
- `441e54ee0f` — stream large direct-buffer responses in bounded chunks.
- `9a1992d` — await JSPI promising exports in the TS wrapper.
- `e97c21a` — prepared cache, combined batches, direct buffers, fast wrapper paths (`bench/compare.mjs` multi-round harness, `packages/pglite` tests).
- `f58e988` — result parser fast path, perf docs and plan status.
- `bd64a3f` — refresh `FORK.md` with final results.

Key files:

- `packages/pglite/src/base.ts` — prepared statement cache + combined protocol batches.
- `packages/pglite/src/pglite.ts` — direct buffers, `FastMutex`, conditional awaits, `syncToFs` fast path, JSPI export awaits.
- `packages/pglite/src/parse.ts` — row parsing fast path.
- `packages/pglite/src/fs/base.ts` — `syncRequired` capability.
- `postgres-pglite/pglite/src/pglitec/pglitec.c` — direct input/output buffers, fused protocol exports, chunked response streaming.
- `postgres-pglite/pglite/scripts/patch-jspi-callbacks.mjs` — import pattern trim and sync `_fd_sync`.
- `postgres-pglite/build-pglite.sh` — feature flags and `JSPI_EXPORTS`.
- `bench/compare.mjs` / `bench/README.md` — deterministic benchmark harness.
- `FORK.md` / `PERF-PLAN.md` — full engineering notes and phase status.

---

## Editing notes before publishing

- The headline uses the saved `bench/compare.mjs` run: 9,148.72 -> 52,136.24 ops/sec (+469.9%). The controlled clone proof used a later baseline run of 9,958.79 -> 22,787.12 for parse-only (+128.8%), and compared to that proof baseline the full fork is +423.5% (~5.24x). Both are >400%. Re-run the official script and the clone proof immediately before publishing and use whichever exact tables those produce; the architectural story is unchanged.
- Add your own framing for why you built the fork (WASI 0.3 concurrency / Workers experiment) — this draft intentionally keeps that brief.
- Controlled `parseResults`-only proof lives at `/Users/orchid/mirrir/pglite-parse-proof` (branch `parse-results-proof`, commit `56c767c`; only `packages/pglite/src/parse.ts` differs from upstream tag `@electric-sql/pglite@0.5.8`), with results in `parse-results-proof.json` and `parse-results-proof.log`. The baseline/fixed module builds used for that run are in `/tmp/pglite-parse-proof-baseline` and `/tmp/pglite-parse-proof-fixed`.
- Decide whether to include a note about the later multi-session Durable Object engine; keep it out of the headline or scope it clearly as a separate follow-up post to avoid comparing different architectures.
