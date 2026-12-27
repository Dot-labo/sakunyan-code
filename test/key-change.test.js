import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { initTheme, SessionManager } from "@earendil-works/pi-coding-agent";
import { messages } from "../dist/messages.js";

test("OpenRouter: check, replace during a reply, recover from errors and summarize on exit", async t => {
  const dir = mkdtempSync(join(tmpdir(), "sakunyan-key-"));
  const env = { ...process.env };
  Object.assign(process.env, {
    PI_CODING_AGENT_DIR: dir, PI_MEMORY_DIR: join(dir, "memory"),
    PI_MEMORY_EXIT_SUMMARY: "1", PI_OFFLINE: "1",
  });
  delete process.env.PI_MEMORY_EXIT_SUMMARY_MODEL;
  const requests = [];
  const pending = Promise.withResolvers();
  const release = Promise.withResolvers();
  const server = createServer(async (req, res) => {
    if (req.method === "GET") return res.end();
    let raw = "";
    for await (const part of req) raw += part;
    const body = JSON.parse(raw);
    const key = req.headers.authorization;
    requests.push({ key, body });
    const prompt = JSON.stringify(body.messages.at(-1).content);
    const has = text => prompt.includes(JSON.stringify(text));
    if (has("slow")) {
      pending.resolve();
      await release.promise;
    }
    const error = key === "Bearer mock-invalid" || has("unauthorized") ? 401 : has("insufficient") ? 402 : 0;
    if (error) {
      res.writeHead(error, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: { code: error, message: `mock error ${key}` } }));
    }
    const chunk = {
      id: "test", object: "chat.completion.chunk", created: 1, model: body.model,
      usage: { prompt_tokens: 10, completion_tokens: has("cut") ? 32768 : 1, total_tokens: has("cut") ? 32778 : 11 },
      choices: [{ index: 0, delta: has("cut") ? { reasoning: "thinking" } : { content: "answer" },
        finish_reason: has("cut") ? "length" : "stop" }],
    };
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    release.resolve();
    server.close();
    process.env = env;
    rmSync(dir, { recursive: true, force: true });
  });
  const local = `http://127.0.0.1:${server.address().port}/v1`;
  writeFileSync(join(dir, "models.json"), JSON.stringify({ providers: { openrouter: { baseUrl: local } } }));
  let offline = false;
  const original = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url, init) => {
    if (offline) return Promise.reject(new Error("offline"));
    if (String(url).startsWith(local)) return original(url, init);
    if (String(url).endsWith("/key")) return Promise.resolve(Response.json({ data: {
      expires_at: init.headers.Authorization === "Bearer mock-next" ? new Date(Date.now() + 3 * 86400000).toISOString() : null,
      limit: 100, limit_remaining: init.headers.Authorization === "Bearer mock-next" ? 88 : 20,
    } }));
    return Promise.resolve(new Response("", { status: 503 }));
  });
  const { createSakunyanRuntime } = await import("../dist/runtime.js");
  const manager = SessionManager.inMemory(dir);
  const runtime = await createSakunyanRuntime({ apiKey: "mock-old" }, manager);
  const { session } = runtime;
  initTheme("dark", false);
  const widgets = new Map();
  const output = [];
  const inputs = [];
  const theme = { fg: (_, text) => text, bold: text => text };
  const uiContext = {
    theme, addAutocompleteProvider() {}, setEditorComponent() {}, onTerminalInput() { return () => {}; },
    setStatus() {}, setHeader() {}, setFooter() {}, setWorkingMessage() {},
    setWidget(id, lines) { widgets.set(id, lines); output.push(lines); },
    notify(text) { output.push(text); },
    async custom(factory) {
      let result;
      const component = factory({}, theme, {}, value => { result = value; });
      const input = inputs.shift();
      assert.ok(input);
      if (input.startsWith("mock-")) {
        component.handleInput(`\x1b[200~${input}\x1b[201~`);
        output.push(component.render(120));
        component.handleInput("\r");
      } else component.handleInput(input);
      return result;
    },
  };
  const auth = join(dir, "auth.json");
  const help = () => widgets.get("sakunyan-key-help")?.[0];
  try {
    await session.bindExtensions({ mode: "tui", uiContext, onError: e => assert.fail(e.error) });
    assert.equal(session.model.maxTokens, 32768);
    assert.equal(requests[0].body.max_completion_tokens, 1024);
    const before = existsSync(auth) ? readFileSync(auth, "utf8") : undefined;
    inputs.push("\x1b", "mock-invalid", "\x03");
    await session.prompt("/key");
    await session.prompt("/key");
    assert.equal(inputs.length, 0);
    assert.ok(output.flat().includes(messages.setup.invalidKey));
    offline = true;
    inputs.push("mock-offline", "\x1b");
    await session.prompt("/key");
    offline = false;
    assert.ok(output.flat().includes(messages.setup.networkUnreachable));
    assert.equal(existsSync(auth) ? readFileSync(auth, "utf8") : undefined, before);
    assert.equal(requests.at(-1).key, "Bearer mock-invalid");
    assert.equal(requests.at(-1).body.max_completion_tokens, 1024);
    await session.prompt("insufficient");
    assert.equal(requests.at(-1).key, "Bearer mock-old");
    assert.equal(help(), messages.setup.insufficient);
    const reply = session.prompt("slow");
    await Promise.race([pending.promise, reply.then(() => assert.fail("missing pending request"))]);
    inputs.push("mock-next");
    await session.prompt("/key");
    assert.equal(help(), undefined);
    assert.equal(requests.at(-1).key, "Bearer mock-next");
    assert.equal(requests.at(-1).body.max_completion_tokens, 1024);
    assert.equal(JSON.parse(readFileSync(auth, "utf8")).openrouter.key, "mock-next");
    assert.ok(output.includes(messages.setup.changed));
    release.resolve();
    await reply;
    await session.prompt("unauthorized");
    assert.equal(requests.at(-1).key, "Bearer mock-next");
    assert.match(JSON.stringify(requests.at(-1).body.messages), /slow/);
    assert.equal(help(), messages.setup.unauthorized);
    await session.prompt("ok");
    assert.equal(help(), undefined);
    await session.prompt("cut");
    assert.ok(output.includes(messages.setup.truncated));
    await session.prompt("continue");
    assert.match(String(widgets.get("sakunyan-setup")), /あと3日.*88%/);
    assert.doesNotMatch(JSON.stringify([output, manager.getBranch()]), /mock-(old|invalid|offline|next)/);
  } finally {
    release.resolve();
    await runtime.dispose();
  }
  assert.equal(requests.length, 10);
  assert.equal(requests.at(-1).key, "Bearer mock-next");
  assert.equal(requests.at(-1).body.max_completion_tokens, 32768);
});
