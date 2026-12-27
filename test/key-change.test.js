import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { initTheme, SessionManager } from "@earendil-works/pi-coding-agent";
import { messages } from "../dist/messages.js";

test("OpenRouter: check, replace during a reply, recover from errors and exit without summarizing", async t => {
  const dir = mkdtempSync(join(tmpdir(), "sakunyan-key-"));
  const env = { ...process.env };
  Object.assign(process.env, { HOME: dir, USERPROFILE: dir, PI_MEMORY_EXIT_SUMMARY: "1", PI_OFFLINE: "1" });
  const { SAKUNYAN_AGENT_DIR: agentDir } = await import("../dist/agent-dir.js");
  mkdirSync(agentDir, { recursive: true });

  const requests = [];
  const pending = Promise.withResolvers();
  const release = Promise.withResolvers();
  const server = createServer(async (req, res) => {
    if (req.url === "/v1/key") {
      const next = req.headers.authorization === "Bearer mock-next";
      return res.end(JSON.stringify({ data: {
        expires_at: next ? new Date(Date.now() + 3 * 86400000).toISOString() : null,
        limit: 100, limit_remaining: next ? 88 : 20,
      } }));
    }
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
    const limit = has("limit") || key === "Bearer mock-limit";
    const error = key === "Bearer mock-invalid" || has("unauthorized") ? 401
      : key === "Bearer mock-empty" || has("insufficient") ? 402 : limit || has("forbidden") ? 403 : 0;
    if (error) {
      res.writeHead(error, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: { code: error, message: limit ? "Key limit exceeded" : "mock error" } }));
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
  writeFileSync(join(agentDir, "models.json"), JSON.stringify({ providers: { openrouter: { baseUrl: local } } }));
  let offline = false;
  const cancelling = Promise.withResolvers();
  const original = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url, init) => {
    if (offline) return Promise.reject(new Error("offline"));
    if (String(url).startsWith(local)) {
      if (new Headers(init.headers).get("authorization") === "Bearer mock-cancel") {
        cancelling.resolve(init.signal);
        return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)));
      }
      return original(url, init);
    }
    if (String(url).endsWith("/key")) return original(local + "/key", init);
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
  let opened = 0;
  const theme = { fg: (_, text) => text, bold: text => text };
  const uiContext = {
    theme, addAutocompleteProvider() {}, setEditorComponent() {}, onTerminalInput() { return () => {}; },
    setStatus() {}, setHeader() {}, setFooter() {}, setWorkingMessage() {},
    setWidget(id, lines) { widgets.set(id, lines); output.push(lines); },
    notify(text) { output.push(text); },
    async custom(factory) {
      opened++;
      let closed = false;
      let result;
      const component = factory({}, theme, {}, value => { closed = true; result = value; });
      while (inputs.length) {
        const input = inputs.shift();
        if (!input.startsWith("mock-")) {
          component.handleInput(input);
          break;
        }
        component.handleInput(`\x1b[200~${input}\x1b[201~`);
        const masked = component.render(120);
        output.push(masked);
        const checking = component.handleInput("\r");
        // 確認中に /new や /key を連打しても、画面を閉じず入力を捨てる。
        for (const command of ["/new", "/key", "/key"]) {
          component.handleInput(command);
          component.handleInput("\r");
        }
        assert.equal(closed, false);
        assert.deepEqual(component.render(120), masked);
        if (input === "mock-cancel") {
          const signal = await cancelling.promise;
          component.handleInput("\x1b");
          assert.ok(signal.aborted);
        }
        await checking;
      }
      assert.ok(closed);
      return result;
    },
  };
  const auth = join(agentDir, "auth.json");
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
    inputs.push("mock-empty", "mock-limit", "\x03");
    await session.prompt("/key");
    assert.equal(output.flat().filter(line => line === messages.setup.insufficientKey).length, 2);
    assert.equal(requests.at(-1).body.max_completion_tokens, 1024);
    inputs.push("mock-cancel");
    await session.prompt("/key");
    offline = true;
    inputs.push("mock-offline", "\x1b");
    await session.prompt("/key");
    offline = false;
    assert.ok(output.flat().includes(messages.setup.networkUnreachable));
    assert.equal(existsSync(auth) ? readFileSync(auth, "utf8") : undefined, before);
    const idleCount = opened;
    inputs.push("mock-old");
    await session.prompt("/key");
    assert.equal(opened, idleCount + 1);
    await session.prompt("forbidden");
    assert.equal(help(), undefined);
    await session.prompt("limit");
    assert.equal(help(), messages.setup.insufficient);
    await session.prompt("ok");
    assert.equal(help(), undefined);
    await session.prompt("insufficient");
    assert.equal(requests.at(-1).key, "Bearer mock-old");
    assert.equal(help(), messages.setup.insufficient);
    const reply = session.prompt("slow");
    await Promise.race([pending.promise, reply.then(() => assert.fail("missing pending request"))]);
    const count = opened;
    inputs.push("mock-next");
    await session.prompt("/key");
    assert.equal(help(), undefined);
    assert.equal(opened, count + 1);
    assert.equal(requests.at(-1).key, "Bearer mock-next");
    assert.equal(requests.at(-1).body.max_completion_tokens, 1024);
    assert.equal(JSON.parse(readFileSync(auth, "utf8")).openrouter.key, "mock-next");
    assert.equal(output.filter(line => line === messages.setup.changed).length, 2);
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
    const sent = requests.length;
    await runtime.dispose();
    assert.equal(requests.length, sent);
  }

  const sent = requests.length;
  const print = promisify(execFile)(process.execPath,
    ["dist/cli.js", dir, "--offline", "--api-key", "mock-print", "-p", "hi"], {
      env: { ...env, HOME: dir, USERPROFILE: dir, PI_MEMORY_EXIT_SUMMARY: "1" },
      timeout: 20000,
    });
  print.child.stdin.end();
  const { stdout, stderr } = await print;
  assert.match(stdout, /answer/);
  assert.equal(stderr, "");
  assert.equal(requests.length, sent + 1);
});
