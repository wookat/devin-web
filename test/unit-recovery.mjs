// unit-recovery — node:test coverage for the recovery/data-integrity core
// (dedup keys, message reassembly, session→acp placement, metrics). Runs
// against the COMPILED dist (npm run build:server first); all modules under
// test are pure storage/Maps, no ctx needed.
//
//   node --test test/unit-recovery.mjs
import { test, before } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "server");
const { dedupKey, lastMessageFrom } = await import(pathToFileURL(path.join(dist, "sessiondb.js")).href);
const { loadedOn, sessionHost, isSessionPinned, markLoadedOn } = await import(pathToFileURL(path.join(dist, "sessionplace.js")).href);
const { incMetric, metricsSnapshot } = await import(pathToFileURL(path.join(dist, "metrics.js")).href);

// ---- dedupKey -----------------------------------------------------------

test("dedupKey: identical updates produce the same key (replay twin)", () => {
  const u = { sessionUpdate: "agent_message_chunk", content: { text: "hi" }, _meta: { "cognition.ai/timestamp": "2026-10-24T10:00:00Z" } };
  assert.equal(dedupKey(u), dedupKey(structuredClone(u)));
});

test("dedupKey: volatile decorations are stripped — stored vs live twin match", () => {
  const base = { sessionUpdate: "tool_call", toolCallId: "t1", _meta: {} };
  const live = structuredClone(base);
  live._local = true;
  live._dwBlobbed = "sha:abc";
  live._meta["cognition.ai/streamingMessageId"] = "m-9";
  assert.equal(dedupKey(base), dedupKey(live));
});

test("dedupKey: object key order doesn't matter, content does", () => {
  assert.equal(
    dedupKey({ a: 1, b: { x: 2, y: 3 } }),
    dedupKey({ b: { y: 3, x: 2 }, a: 1 }));
  assert.notEqual(dedupKey({ a: 1 }), dedupKey({ a: 2 }));
});

// ---- lastMessageFrom ----------------------------------------------------

test("lastMessageFrom: newest whole message wins when no chunks precede it", () => {
  const entries = [
    { ts: 3, update: { sessionUpdate: "agent_message", content: { text: "new" } } },
    { ts: 2, update: { sessionUpdate: "user_message", content: { text: "old" } } },
  ];
  assert.deepEqual(lastMessageFrom(entries), { body: "new", ts: 3 });
});

test("lastMessageFrom: same-mid chunks glue in order; older message ignored", () => {
  const meta = (id) => ({ "cognition.ai/streamingMessageId": id });
  const entries = [
    { ts: 4, update: { sessionUpdate: "agent_message_chunk", content: { text: "world" }, _meta: meta("m1") } },
    { ts: 3, update: { sessionUpdate: "agent_message_chunk", content: { text: "hello " }, _meta: meta("m1") } },
    { ts: 2, update: { sessionUpdate: "user_message", content: { text: "q" } } },
  ];
  assert.deepEqual(lastMessageFrom(entries), { body: "hello world", ts: 4 });
});

test("lastMessageFrom: a different mid boundary stops the glue", () => {
  const meta = (id) => ({ "cognition.ai/streamingMessageId": id });
  const entries = [
    { ts: 4, update: { sessionUpdate: "agent_message_chunk", content: { text: "B" }, _meta: meta("m2") } },
    { ts: 3, update: { sessionUpdate: "agent_message_chunk", content: { text: "A" }, _meta: meta("m1") } },
    { ts: 2, update: { sessionUpdate: "agent_message_chunk", content: { text: "0" }, _meta: meta("m1") } },
  ];
  // Only the m2 chunk belongs to the newest message.
  assert.deepEqual(lastMessageFrom(entries), { body: "B", ts: 4 });
});

test("lastMessageFrom: empty/no-message tail → null", () => {
  assert.equal(lastMessageFrom([]), null);
  assert.equal(lastMessageFrom([{ ts: 1, update: { sessionUpdate: "tool_call" } }]), null);
});

// ---- sessionplace -------------------------------------------------------

test("markLoadedOn pins the session to its host acp; exit unpins", () => {
  const acp = { exited: false };
  markLoadedOn("s1", acp);
  assert.equal(sessionHost.get("s1"), acp);
  assert.equal(loadedOn.get(acp)?.has("s1"), true);
  assert.equal(isSessionPinned("s1"), true);
  acp.exited = true;
  assert.equal(isSessionPinned("s1"), false); // dead host → lock is stale
});

test("isSessionPinned: unknown session → false", () => {
  assert.equal(isSessionPinned("never-loaded"), false);
});

test("notifySessionCtx: fires on a hosted session, drops an unhosted one", async () => {
  const { notifySessionCtx } = await import(pathToFileURL(path.join(dist, "sessionplace.js")).href);
  const sent = [];
  const host = { sendExtNotification: (m, p) => { sent.push([m, p]); return Promise.resolve(); } };
  markLoadedOn("ctx-test", host);
  notifySessionCtx("ctx-test", "_cognition.ai/document/didOpen", { uri: "file:///a" });
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], "_cognition.ai/document/didOpen");
  assert.equal(sent[0][1].sessionId, "ctx-test"); // envelope carries the session
  assert.equal(sent[0][1].uri, "file:///a");
  notifySessionCtx("ctx-ghost", "_cognition.ai/document/didOpen", { uri: "file:///b" });
  assert.equal(sent.length, 1); // unhosted → dropped, never forces a load
  // a rejecting host must not throw back into the file op (fire-and-forget)
  host.sendExtNotification = () => Promise.reject(new Error("dead pipe"));
  notifySessionCtx("ctx-test", "_cognition.ai/document/didOpen", { uri: "file:///c" });
  await new Promise((r) => setImmediate(r)); // let the rejection settle
});

// ---- metrics ------------------------------------------------------------

test("metrics: inc accumulates, snapshot serializes", () => {
  incMetric("test.counter", 2);
  incMetric("test.counter");
  const snap = metricsSnapshot();
  assert.equal(snap["test.counter"], 3);
});

// ---- ACP inferenceToolName parity & cold ensureInflight -----------------

test("dwtimeline: maps ACP inferenceToolName (get_output, kill_shell, find_file_by_name, read_subagent)", async () => {
  const { buildTimelineFrom } = await import(pathToFileURL(path.join(dist, "dwtimeline.js")).href);
  const mk = (seq, id, toolName) => ({
    seq,
    ts: 1700000000000 + seq * 1000,
    update: {
      sessionUpdate: "tool_call",
      toolCallId: id,
      status: "completed",
      _meta: { "cognition.ai/inferenceToolName": toolName },
    },
  });
  const items = buildTimelineFrom([
    mk(1, "tc-out", "get_output"),
    mk(2, "tc-kill", "kill_shell"),
    mk(3, "tc-find", "find_file_by_name"),
    mk(4, "tc-sub", "read_subagent"),
  ]);
  const byId = new Map(items.map((it) => [it.id, it]));
  assert.ok(byId.get("ttc-out")?.kind === "shell" || byId.get("ttc-out")?.kind === "shell_done");
  assert.equal(byId.get("ttc-out")?.title, "Read shell");
  assert.ok(byId.get("ttc-kill")?.kind === "shell" || byId.get("ttc-kill")?.kind === "shell_done");
  assert.equal(byId.get("ttc-kill")?.title, "Kill shell");
  assert.equal(byId.get("ttc-find")?.kind, "search");
  assert.equal(byId.get("ttc-find")?.title, "Find files");
  assert.equal(byId.get("ttc-sub")?.title, "Checked on subagent");
});

test("ensureLoaded: synchronously registers unpinned session in ensureInflight before async hostFor", async () => {
  const { ensureInflight } = await import(pathToFileURL(path.join(dist, "sessionplace.js")).href);
  const { ensureLoaded } = await import(pathToFileURL(path.join(dist, "sessionload.js")).href);
  let releaseHost;
  const hostGate = new Promise((r) => { releaseHost = r; });
  const fakeAcp = {
    exited: false,
    busySessions: new Set(),
    agent: { id: "devin" },
    account: null,
    loadSession: async () => ({}),
  };
  const fakeCtx = {
    primaryCwd: process.cwd(),
    sessionCwd: new Map(),
    sessionSsh: new Map(),
    store: {
      dataDir: process.cwd(),
      agentSession: () => undefined,
      readJson: () => ({}),
    },
    sessionLog: {
      get: () => [],
      beginDedupReplay: () => {},
      endDedupReplay: () => {},
    },
    manager: {
      forSession: () => undefined,
      get: async () => { await hostGate; return fakeAcp; },
    },
  };
  const p = ensureLoaded(fakeCtx, "cold-sync-session");
  // Must be registered BEFORE microtasks run!
  assert.equal(ensureInflight.has("cold-sync-session"), true);
  // Concurrent ensureLoaded deduplicates onto the exact same promise
  assert.equal(ensureLoaded(fakeCtx, "cold-sync-session"), p);
  releaseHost();
  await p.catch(() => {});
  assert.equal(ensureInflight.has("cold-sync-session"), false);
});

