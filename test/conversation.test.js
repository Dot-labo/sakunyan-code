import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { initTheme, SessionManager, SettingsManager, shouldCompact } from "@earendil-works/pi-coding-agent";
import { configureCompaction } from "../dist/conversation.js";

test("compaction starts strictly above 30% even with conflicting settings", () => {
  const settings = SettingsManager.inMemory({
    compaction: { enabled: false, reserveTokens: 1, keepRecentTokens: 999999 },
  });
  let window;
  configureCompaction(settings, () => window);
  for (window of [100000, 1048576]) {
    const limit = Math.floor(window * 0.3);
    const policy = settings.getCompactionSettings();
    assert.equal(shouldCompact(limit, window, policy), false);
    assert.equal(shouldCompact(limit + 1, window, policy), true);
    assert.ok(policy.keepRecentTokens < limit);
  }
});

test("runtime sends only current tool reasoning and limits summary requests", async t => {
  const dir = mkdtempSync(join(tmpdir(), "sakunyan-context-"));
  const env = { ...process.env };
  t.after(() => { process.env = env; });
  Object.assign(process.env, {
    PI_CODING_AGENT_DIR: dir, PI_MEMORY_DIR: join(dir, "memory"),
    PI_MEMORY_EXIT_SUMMARY: "0", PI_OFFLINE: "1",
  });
  writeFileSync(join(dir, "settings.json"), JSON.stringify({
    compaction: { enabled: false, reserveTokens: 1, keepRecentTokens: 1 },
  }));
  writeFileSync(join(dir, "sample.txt"), "sample");
  const requests = [];
  const replies = [
    { reasoning: "past-thought", content: "first answer" },
    { reasoning: "tool-thought", tool_calls: [{ index: 0, id: "call1", type: "function",
      function: { name: "read", arguments: JSON.stringify({ path: "sample.txt" }) } }] },
    { content: "second answer" },
  ];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body));
    const delta = replies.shift() ?? { content: "summary" };
    const total = requests.length === 3 ? 400000 : 100;
    const chunk = {
      id: "test", object: "chat.completion.chunk", created: 1, model: requests.at(-1).model,
      choices: [{ index: 0, delta, finish_reason: delta.tool_calls ? "tool_calls" : "stop" }],
      usage: { prompt_tokens: total - 1, completion_tokens: 1, total_tokens: total },
    };
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const local = `http://127.0.0.1:${server.address().port}/v1`;
  writeFileSync(join(dir, "models.json"), JSON.stringify({ providers: { openrouter: { baseUrl: local } } }));
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url, options) => {
    assert.equal(String(url), local + "/chat/completions");
    return originalFetch(url, options);
  });
  const { createSakunyanRuntime } = await import("../dist/runtime.js");
  const manager = SessionManager.inMemory(dir);
  const runtime = await createSakunyanRuntime({ apiKey: "fake" }, manager);
  try {
    initTheme("dark", false);
    const { session } = runtime;
    await session.bindExtensions({ mode: "print" });
    await session.prompt("first");
    const saved = manager.getBranch().find(entry => entry.message?.role === "assistant");
    const original = structuredClone(saved);
    assert.equal(original.message.content.find(block => block.type === "thinking").thinking, "past-thought");
    await session.prompt("second");
    assert.deepEqual(saved, original);
    assert.doesNotMatch(JSON.stringify(requests.slice(1)), /past-thought/);
    assert.match(JSON.stringify(requests[1].messages), /first answer/);
    assert.match(JSON.stringify(requests[2].messages), /tool-thought/);
    assert.equal(requests[2].messages.at(-1).role, "tool");
    const maxTokens = body => body.max_tokens ?? body.max_completion_tokens;
    for (const request of requests.slice(0, 3)) assert.equal(request.max_completion_tokens, 32768);
    assert.equal(requests.length, 5); // 通常の3回と、履歴・分割したターンの要約各1回
    for (const request of requests.slice(3)) assert.ok(maxTokens(request) <= 16384);
    assert.ok(manager.getBranch().some(entry => entry.type === "compaction"));

    // 配信カタログでモデルの上限が変わっても、送信ごとに小さい方を使う。
    for (const maxTokens of [8192, 500000]) {
      await runtime.services.modelRuntime.completeSimple({ ...session.model, maxTokens }, {
        messages: [{ role: "user", content: "check", timestamp: Date.now() }],
      });
      assert.equal(requests.at(-1).max_completion_tokens, Math.min(32768, maxTokens));
    }
  } finally {
    await runtime.dispose();
  }
});
