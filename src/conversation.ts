import {
  DEFAULT_COMPACTION_SETTINGS,
  type ModelRuntime, type ContextEvent, type ExtensionAPI, type SettingsManager,
} from "@earendil-works/pi-coding-agent";

/** pi は contextWindow - reserveTokens を超えると要約する。設定ファイルには書き戻さない。 */
export function configureCompaction(settings: SettingsManager, contextWindow: () => number) {
  const threshold = (window: number) => Math.floor(window * 0.3);
  settings.getCompactionEnabled = () => true;
  settings.getCompactionReserveTokens = () => {
    const window = contextWindow();
    return window - threshold(window);
  };
  // 残す量が大きすぎると pi が要約対象を選べない。
  const keepRecent = settings.getCompactionKeepRecentTokens.bind(settings);
  settings.getCompactionKeepRecentTokens = () => {
    const tokens = keepRecent();
    const limit = Math.floor(threshold(contextWindow()) / 2);
    return Math.min(Number.isFinite(tokens) ? tokens : DEFAULT_COMPACTION_SETTINGS.keepRecentTokens, limit);
  };
}

type Messages = ContextEvent["messages"];

function omitThinking(messages: Messages, before = messages.length): Messages {
  return messages.map((message, index) => {
    if (index >= before || message.role !== "assistant") return message;
    return { ...message, content: message.content.filter(block => block.type !== "thinking") };
  });
}

export function conversationExtension(pi: ExtensionAPI) {
  pi.on("context", ({ messages }) => {
    // 道具を呼び出している途中の思考は DeepSeek が必要とする。
    let lastUser = messages.length - 1;
    while (lastUser >= 0 && messages[lastUser]?.role !== "user") lastUser--;
    return { messages: omitThinking(messages, lastUser) };
  });

  pi.on("session_before_compact", ({ preparation }) => {
    // 判定後のこの依頼だけ、pi が要約の出力枠（予約量の最大 80%）に使う値を戻す。
    preparation.settings = { ...preparation.settings, reserveTokens: 16_384 };
    // 要約は context を通らず、思考もテキスト化される。
    preparation.messagesToSummarize = omitThinking(preparation.messagesToSummarize);
    preparation.turnPrefixMessages = omitThinking(preparation.turnPrefixMessages);
  });
}

// 通常の会話・要約・接続確認のどれでも、送信時のモデルと依頼の小さい方を守る。
export function replyLimit(model: { maxTokens: number }, options?: { maxTokens?: number }) {
  return Math.min(32_768, model.maxTokens, options?.maxTokens ?? Infinity);
}

export function limitReplies(runtime: ModelRuntime) {
  const stream = runtime.stream.bind(runtime);
  const simple = runtime.streamSimple.bind(runtime);
  runtime.stream = (model, context, options) =>
    stream(model, context, Object.assign({}, options, { maxTokens: replyLimit(model, options) }));
  runtime.streamSimple = (model, context, options) =>
    simple(model, context, { ...options, maxTokens: replyLimit(model, options) });
}
