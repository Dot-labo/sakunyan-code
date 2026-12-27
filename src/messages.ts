import { SAKUNYAN_LOGO, SAKUNYAN_VERSION } from "./version.js";

const paint = (code: string, text: string, color: boolean) =>
  color ? `\x1b[${code}m${text}\x1b[0m` : text;

/**
 * sakunyanを入れる・更新するときのコマンド。
 *
 * WindowsのPowerShellで「npm」と打つと npm.ps1 が選ばれ、パソコンの設定（実行ポリシー）によっては
 * 「スクリプトの実行が無効」と出て止まる。「npm.cmd」は、PowerShellでもコマンドプロンプトでも、設定を変えずに動く。
 */
export function installCommand(platform: string = process.platform): string {
  return `${platform === "win32" ? "npm.cmd" : "npm"} install -g @dotlabo/sakunyan-code@latest`;
}

export const messages = {
  ui: {
    logo: SAKUNYAN_LOGO,
    starting: "🐾 さくにゃんを起動中…",
    preparing: "🐾 設定と画面を準備中…",
    header: `sakunyan code (v${SAKUNYAN_VERSION})へようこそ！`,
    workingDirectory: "作業フォルダ：",
    previousSession: (time: string) => `💬 このフォルダには前の会話があるよ(${time})。続けるなら「/resume」と入力してね。`,
    homeDirectoryNotice: "🏠 ホームのフォルダで起動したよ。作業用のフォルダを作って、そこで起動すると安心だよ。",
    runtimeOS: "ユーザーの環境：",
    idleIcon: "🐱",
    workingIcon: "🐈",
    waiting: "質問を入力してね（Ctrl+Cを2回で終了）",
    thinking: "考え中…",
    hiddenThinkingLabel: "思考中…",
    checkingFiles: "ファイルを確認中…",
    runningCommand: "コマンドを実行中…",
    modeTitle: "応答モードを選んでね",
    modeDescription: "説明",
    modeNotice: "注意",
    modeInputHint: "↑↓ 選択　Enterで決定　Escでキャンセル",
    modeChanged: (name: string) => `応答モードを「${name}」に変更しました。`,
    projectSettingsDisabled: "フォルダごとの設定は使わないので、この操作は必要ないよ。",
  },
  footer: {
    expiryIcon: "🔑",
    expiryNone: "期限なし",
    loading: "取得中…",
    unavailable: "取得できません",
    unlimited: "上限なし",
    conversationAmount: "💬 会話の量",
  },
  setup: {
    checking: "接続を確認中",
    checkingOk: "接続確認OK",
    checkingNg: "接続確認NG",
    needKey: "🔑 はじめに、APIキーを設定しよう！",
    keyNotWorking: "🔑 今のAPIキーでは、つながらなかったよ。新しいAPIキーを設定してね。",
    networkUnreachable: "インターネットにつながらないみたい。",
    networkNextSteps: [
      "・Wi-Fi（インターネット）につながっているか確認してね。",
      "・学校や会社のネットワークでは、通信が止められていることがあるよ。先生に聞いてね。",
      "・つながったら、Escで終了して、もう一度 sakunyan を起動してね。",
    ],
    keySources: [
      "APIキーは、ドットラボポータルで受け取れるよ：https://portal.dot-labo.jp/home/openrouter-key",
      "（ほかの方法：先生からもらう ／ OpenRouterで作る https://openrouter.ai/settings/keys）",
    ],
    inputPrompt: "🔑 APIキーを貼り付け（Enterで確定・Escで終了）👉",
    inputPromptCompact: "🔑 Enter:確定 Esc:終了 👉",
    changeKey: "APIキーを新しいものに替える",
    changed: "APIキーを替えたよ",
    changePrompt: "🔑 新しいAPIキーを貼り付け（Enterで確定・Escで戻る）👉",
    changePromptCompact: "🔑 Enter:確定 Esc:戻る 👉",
    saveFailed: "APIキーを保存できなかったため、もう一度入力してね。",
    insufficient: "🔑 APIキーの残りが足りないみたい。/key と入力すると、新しいキーに替えられるよ。",
    unauthorized: "🔑 このAPIキーは使えないみたい。/key と入力すると、新しいキーに替えられるよ。",
    truncated: "返事が長くなりすぎて途中で止まったよ。「続けて」と入力してね。",
    insufficientKey: "このAPIキーは残りが足りないみたい。別のキーを入力してね。",
    invalidKey: "APIキーで接続できなかったみたい。キーを確認して、もう一度入力してね。",
    cancelled: "APIキーの設定をキャンセルしました。",
  },
  update: {
    notice: (latest: string): string => `🆕 新バージョン v${latest} が出たよ。終了してから：`,
    command: installCommand(),
  },
  unsupportedNodeVersion: (current: string, required: string, color = false) => `${paint("1;31", "❌ Node.jsのバージョンが古いため、sakunyanを起動できません。", color)}

現在のバージョン： ${paint("33", `v${current}`, color)}
必要なバージョン： ${paint("32", `v${required} 以上`, color)}

Node.jsを更新してから、もう一度実行してください：
  ${paint("36", "https://nodejs.org/ja/download", color)}

更新したあとは、ターミナル（PowerShellなど）をいちど閉じて、開き直してください。

更新できたか確認するコマンド：
  ${paint("33", "node --version", color)}
`,
  startupFailed: (detail: string, color = false) => `${paint("1;31", "❌ sakunyanを起動できませんでした。", color)}

次の順に試してください：
  1. ターミナルをいちど閉じて、開き直してから、もう一度起動する
  2. sakunyanを入れ直す
       ${paint("33", installCommand(), color)}
  3. 直らないときは、下の「エラーの内容」を先生に見せる

エラーの内容：
${detail}
`,
  help: (color = false) => `${paint("1;32", `sakunyan code (v${SAKUNYAN_VERSION})`, color)}

初心者向けの日本語コーディングアドバイザーだよ。

${paint("36", "使い方：", color)}
  ${paint("33", "sakunyan [オプション] <作業フォルダのパス>", color)}

${paint("36", "作業フォルダの指定例：", color)}
  ${paint("33", "sakunyan .", color)}                  今いるフォルダで作業する
  ${paint("33", "sakunyan ./my-project", color)}       今いるフォルダの中のフォルダで作業する
  ${paint("33", "sakunyan ~/my-project", color)}       ホームフォルダの中のフォルダで作業する
  ${paint("33", 'sakunyan "./my project"', color)}     スペースを含むパスは " " で囲む
  ${paint("33", "sakunyan -- -my-project", color)}     「-」で始まるフォルダ名は -- の後ろに書く

${paint("36", "オプション：", color)}
  ${paint("33", "-v, --version", color)}    sakunyanのバージョンを表示して終了する
  ${paint("33", "-h, --help", color)}       この使い方を表示して終了する
  ${paint("33", "--", color)}               これより後ろはオプションとして扱わない

作業フォルダより後ろに書いた引数は、sakunyanが内部で使うpiへそのまま渡します（ふだんは使いません）。
`,
  unknownOption: (option: string, color = false) => `${paint("1;31", `❌ 「${option}」というオプションはないよ。`, color)}

${paint("36", "使えるオプションを確認する：", color)}
  ${paint("33", "sakunyan --help", color)}

「-」で始まる名前のフォルダで作業する場合は、-- の後ろに書いてね：
  ${paint("33", `sakunyan -- ${option}`, color)}
`,
  targetRequired: (currentDirectory: string, color = false) => `${paint("1;32", messages.ui.header, color)}

${paint("36", "今いるフォルダはここだよ：", color)}
  ${paint("1;34", `📁 ${currentDirectory}`, color)}

さくにゃんと一緒に作業するフォルダを指定してね。

${paint("36", "使い方：", color)}
  ${paint("33", "sakunyan <作業フォルダのパス>", color)}

今いるフォルダで作業する場合：
  ${paint("33", "sakunyan .", color)}

別のフォルダで作業する場合：
  ${paint("33", "sakunyan ./my-project", color)}

${paint("36", "💡 フォルダを移動・確認するコマンド", color)}

  ${paint("33", "ls", color)}                   今いるフォルダの中を見る
  ${paint("33", "cd <フォルダ名>", color)}      フォルダへ移動
  ${paint("33", "cd ..", color)}                ひとつ上のフォルダへ戻る

例：
  ${paint("33", "ls", color)}
  ${paint("33", "cd my-project", color)}
  ${paint("33", "sakunyan .", color)}

${paint("1;33", "パスを指定して、もう一度さくにゃんを呼んでね！ 🐾", color)}
`,
  targetNotFound: (
    inputPath: string,
    currentDirectory: string,
    parentDirectory: string,
    targetPath: string,
    color = false,
  ) => `${paint("1;31", `❌ 「${inputPath}」フォルダが見つからなかったよ。`, color)}

${paint("36", "今いるフォルダ：", color)}
  ${paint("1;34", `📁 ${currentDirectory}`, color)}

${paint("36", "探した場所：", color)}
  ${paint("1;31", `📁 ${targetPath}`, color)}

「${inputPath}」と書くと、今いるフォルダの中から探します。

${paint("36", "📖 パスの見方", color)}

  ${paint("33", ".", color)}           今いるフォルダ
              ${paint("34", currentDirectory, color)}
  ${paint("33", "..", color)}          ひとつ上のフォルダ
              ${paint("34", parentDirectory, color)}
  ${paint("33", "~", color)}           ホームフォルダ
  ${paint("33", "./<フォルダ名>", color)}      今いるフォルダの中を指定
  ${paint("33", "../<フォルダ名>", color)}     ひとつ上のフォルダから指定

フォルダ名を確認してみよう：
  ${paint("33", "pwd", color)}     今いるフォルダの場所を確認
  ${paint("33", "ls", color)}      今いるフォルダの中を見る

ひとつ上のフォルダを見る場合：
  ${paint("33", "cd ..", color)}
  ${paint("33", "ls", color)}

作業するフォルダが見つかったら：
  ${paint("33", "sakunyan <作業フォルダのパス>", color)}
`,
  targetNotDirectory: (path: string, color = false) =>
    `${paint("31", `フォルダを指定してください：${path}`, color)}\n`,
};
