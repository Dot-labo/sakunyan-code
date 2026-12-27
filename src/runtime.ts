import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import {
  createAgentSessionFromServices, createAgentSessionRuntime, createAgentSessionServices,
  getAgentDir, initTheme, InteractiveMode, parseArgs, resolveCliModel,
  runPrintMode, runRpcMode, SessionManager, SettingsManager, VERSION,
  type Args, type CreateAgentSessionRuntimeFactory, type PrintModeOptions, type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { configureCompaction, conversationExtension, limitExitSummary, limitReplies, replyLimit } from "./conversation.js";
import { sakunyanExtension } from "./extension.js";
import { createGlobalSettings } from "./global-settings.js";
import { MODEL_ID, MODEL_PROVIDER } from "./model-config.js";
import { getDefaultMode } from "./modes.js";
import { projectPolicyExtension } from "./project-policy.js";

// pi-memory ships TypeScript, which Node cannot load from node_modules.
// pi's extension loader (jiti) can, and aliases its pi imports to ours.
const PI_MEMORY_PACKAGE_DIR = dirname(createRequire(import.meta.url).resolve("pi-memory/package.json"));

/** Use pi's SDK injection points, not main's unconditional project discovery. */
export async function createSakunyanRuntime(args: Args, sessionManager: SessionManager) {
  const checkPreviousSession = !args.noSession && !args.continue && !args.session && !args.fork;
  const agentDir = getAgentDir();
  let activeKey = args.apiKey;
  const createRuntime: CreateAgentSessionRuntimeFactory = async ({ cwd, agentDir, sessionManager, sessionStartEvent }) => {
    // Resource discovery uses an empty, permanently untrusted settings backend.
    // UI settings use a separate global-only backend: no trust decision exists.
    const settingsManager = createGlobalSettings(agentDir);
    const services = await createAgentSessionServices({
      cwd, agentDir,
      settingsManager: SettingsManager.inMemory({}, { projectTrusted: false }),
      resourceLoaderOptions: {
        noExtensions: true, noSkills: true, noPromptTemplates: true,
        noThemes: true, noContextFiles: true, systemPrompt: "", appendSystemPrompt: [],
        additionalExtensionPaths: [PI_MEMORY_PACKAGE_DIR],
        extensionFactories: [
          {
            name: "sakunyan", hidden: true,
            factory: pi => sakunyanExtension(pi, checkPreviousSession, async key => {
              await services.modelRuntime.setRuntimeApiKey(MODEL_PROVIDER, key);
              activeKey = key;
            }),
          },
          { name: "conversation", factory: conversationExtension, hidden: true },
          { name: "project-policy", factory: projectPolicyExtension, hidden: true },
        ],
      },
    });
    for (const extension of services.resourceLoader.getExtensions().extensions) {
      if (dirname(extension.path) !== PI_MEMORY_PACKAGE_DIR) continue;
      const shutdown = extension.handlers.get("session_shutdown") ?? [];
      extension.handlers.set("session_shutdown", shutdown.map(handler => async (event, context) =>
        limitExitSummary((context as ExtensionContext).model, async () => handler(event, context))));
      // pi-memory 0.4.2 announces qmd even when its search tools are inactive.
      // Keep snapshot initialization and all unrelated notifications intact.
      const handlers = extension.handlers.get("session_start") ?? [];
      extension.handlers.set("session_start", handlers.map(handler => async (event, context) => {
        const ctx = context as ExtensionContext;
        const notify = ctx.ui.notify.bind(ctx.ui);
        return handler(event, {
          ...ctx,
          ui: {
            ...ctx.ui,
            notify(message: string, type?: "info" | "warning" | "error") {
              if (message.startsWith("memory_search requires qmd.")) return;
              notify(message, type);
            },
          },
        });
      }));
    }
    services.settingsManager = settingsManager;
    const model = resolveCliModel({ cliProvider: MODEL_PROVIDER, cliModel: MODEL_ID, modelRuntime: services.modelRuntime });
    if (model.error) throw new Error(model.error);
    limitReplies(services.modelRuntime);
    if (activeKey) await services.modelRuntime.setRuntimeApiKey(MODEL_PROVIDER, activeKey);
    const created = await createAgentSessionFromServices({
      services, sessionManager,
      ...(sessionStartEvent ? { sessionStartEvent } : {}),
      // pi はモデル上限より短い length を容量不足とみなし、要約して再送する。
      ...(model.model ? { model: { ...model.model, maxTokens: replyLimit(model.model) } } : {}),
      ...(args.thinking ? { thinkingLevel: args.thinking } : {}),
      tools: [...getDefaultMode().tools],
    });
    configureCompaction(settingsManager, () => created.session.model?.contextWindow ?? 0);
    return { ...created, services, diagnostics: services.diagnostics };
  };
  return createAgentSessionRuntime(createRuntime, { cwd: sessionManager.getCwd(), agentDir, sessionManager });
}

export type RunSakunyanOptions = {
  /** 画面（TUI）を出す直前に呼ぶ。起動中の案内を消すのに使う。 */
  beforeInteractive?: () => void;
};

export async function runSakunyan(args: string[], options: RunSakunyanOptions = {}): Promise<void> {
  const parsed = parseArgs(args);
  if (parsed.offline) process.env.PI_OFFLINE = "1";
  if (parsed.version) { process.stdout.write(`${VERSION}\n`); return; }
  // pi main has no settings/resource injection. Version is its only early-exit
  // path; never call it for help or for a session in the user's working folder.
  if (parsed.help) {
    process.stdout.write("pi - AI coding assistant (sakunyan's fixed read-only runtime)\n\n" +
      "Options: --print, --mode text|json|rpc, --offline, --no-session,\n" +
      "         --continue, --session <file>, --fork <file>, --name <name>,\n" +
      "         --thinking <level>, --tui-mode regular|fullscreen\n" +
      "Project resources and trust options are ignored.\n");
    return;
  }
  const errors = parsed.diagnostics.filter(d => d.type === "error").map(d => d.message);
  for (const name of parsed.unknownFlags.keys()) errors.push(`Unknown option: --${name}`);
  for (const [field, flag] of [
    ["resume", "--resume"], ["listModels", "--list-models"], ["export", "--export"],
    ["sessionId", "--session-id"], ["models", "--models"],
    ["noTools", "--no-tools"], ["noBuiltinTools", "--no-builtin-tools"], ["excludeTools", "--exclude-tools"],
  ] as const) {
    if (parsed[field] !== undefined) errors.push(`Unsupported option: ${flag} in sakunyan's fixed runtime`);
  }
  if (parsed.mode === "rpc" && (parsed.print || parsed.messages.length || parsed.fileArgs.length)) {
    errors.push("RPC mode does not support --print or initial messages/attachments; send prompts over the RPC protocol");
  }
  const selections = [parsed.noSession, parsed.continue, parsed.session, parsed.fork, parsed.resume].filter(Boolean);
  if (selections.length > 1) errors.push("Conflicting session-selection options: choose only one of --no-session, --continue, --session, --fork, --resume");
  if (errors.length) throw new Error(errors.join("\n"));
  const cwd = process.cwd();
  const sessionPath = parsed.session ? requireSessionFile(parsed.session, "--session") : undefined;
  const forkPath = parsed.fork ? requireSessionFile(parsed.fork, "--fork") : undefined;
  const globalSettings = createGlobalSettings(getAgentDir());
  const configuredDir = parsed.sessionDir || process.env.PI_CODING_AGENT_SESSION_DIR || globalSettings.getSessionDir();
  const sessionDir = configuredDir ? resolveUserPath(configuredDir) : undefined;
  const sessionManager = parsed.noSession ? SessionManager.inMemory(cwd)
    : sessionPath ? SessionManager.open(sessionPath, sessionDir, cwd)
    : forkPath ? SessionManager.forkFrom(forkPath, cwd, sessionDir)
    : parsed.continue ? SessionManager.continueRecent(cwd, sessionDir)
    : SessionManager.create(cwd, sessionDir);
  if (parsed.name) sessionManager.appendSessionInfo(parsed.name);
  const runtime = await createSakunyanRuntime(parsed, sessionManager);
  try {
    for (const diagnostic of runtime.diagnostics) {
      if (diagnostic.type === "error") throw new Error(diagnostic.message);
    }
    const settings = runtime.services.settingsManager;
    initTheme(settings.getTheme(), !parsed.print && parsed.mode !== "rpc" && Boolean(process.stdin.isTTY));
    // pi 0.84.2 exports no public file-processing helper. Reuse its shipped
    // implementation by URL rather than duplicating MIME/image/path processing.
    const { processFileArguments } = await import(new URL("./cli/file-processor.js",
      import.meta.resolve("@earendil-works/pi-coding-agent")).href) as {
        processFileArguments(paths: string[], options: { autoResizeImages: boolean }): Promise<{
          text: string; images: NonNullable<PrintModeOptions["initialImages"]>;
        }>;
      };
    const { text: fileContent, images: initialImages } = await processFileArguments(parsed.fileArgs, {
      autoResizeImages: settings.getImageAutoResize(),
    });
    const messages = parsed.messages;
    const initialMessage = [fileContent, messages[0]].filter(Boolean).join("\n\n") || undefined;
    if (parsed.mode === "rpc") {
      await runRpcMode(runtime);
    } else if (parsed.print || parsed.mode === "json" || !process.stdin.isTTY) {
      const piped = !process.stdin.isTTY ? await readStdin() : undefined;
      process.exitCode = await runPrintMode(runtime, {
        mode: parsed.mode === "json" ? "json" : "text",
        ...([piped, initialMessage].filter(Boolean).length ? { initialMessage: [piped, initialMessage].filter(Boolean).join("\n\n") } : {}),
        messages: messages.slice(1), initialImages,
      });
    } else {
      options.beforeInteractive?.();
      await new InteractiveMode(runtime, {
        ...(initialMessage ? { initialMessage } : {}), initialImages, initialMessages: messages.slice(1),
        ...(parsed.verbose !== undefined ? { verbose: parsed.verbose } : {}),
        ...(parsed.tuiMode ? { tuiMode: parsed.tuiMode } : {}),
        ...(parsed.useTheme ? { initialThemeSetting: parsed.useTheme } : {}),
        ...(runtime.modelFallbackMessage ? { modelFallbackMessage: runtime.modelFallbackMessage } : {}),
      }).run();
    }
  } finally {
    await runtime.dispose();
  }
}

function requireSessionFile(value: string, flag: string): string {
  const path = resolveUserPath(value);
  try {
    const header = JSON.parse(readFileSync(path, "utf8").trimStart().split("\n")[0]!);
    if (header.type === "session" && typeof header.id === "string" &&
        typeof header.cwd === "string" && typeof header.timestamp === "string") return path;
  } catch { /* Missing files and identifiers are not new-session destinations. */ }
  throw new Error(`${flag} requires an existing valid session file: ${value}; session IDs/prefixes are not supported`);
}

function resolveUserPath(path: string): string {
  return resolve(path === "~" || path.startsWith("~/") || path.startsWith("~\\")
    ? `${homedir()}${path.slice(1)}` : path);
}

async function readStdin(): Promise<string | undefined> {
  let content = "";
  for await (const chunk of process.stdin) content += chunk;
  return content.trim() || undefined;
}
