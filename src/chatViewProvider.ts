import * as vscode from "vscode";
import * as path from "node:path";
import { readMeter } from "./usage";
import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import {
  formatUsageReport,
  KiroSession,
  parseAccountUsage,
  readUsageCommand,
  readContextCommand,
} from "./kiroSession";
import {
  describeCommandResult,
  isRunnable,
  offerable,
  reasonNotOffered,
  turnsKeptByRewind,
  SlashCommand,
} from "./slashCommands";
import {
  Attachment,
  attachmentsFromUris,
  buildBlocks,
  pickFolders,
  quickPickWorkspaceFiles,
  readSelection,
  SelectionContext,
} from "./context";
import { ActiveFile, attachmentsForMessage } from "./activeFile";
import { EditGates, editModeOf, gatesForMode } from "./editModes";
import { parseDroppedPaths } from "./dropped";
import {
  MemoryFile,
  MemoryScope,
  MemoryTarget,
  isListedMemory,
  isPrivateMemory,
  localLabel,
  memoryDir,
  memoryTarget,
  memoryFilesIn,
  memoryTemplate,
  scopeLabel,
  targetPath,
  targetScope,
} from "./memory";
import {
  SkillScope,
  skillFilePath,
  skillNameProblem,
  skillScope,
  skillScopeDir,
  skillTemplate,
} from "./skillFiles";
import {
  looksLikeUrl,
  rawSkillUrl,
  skillNameFromFrontmatter,
  skillNameFromUrl,
  skillUrlProblem,
} from "./skillUrl";
import { fetchSkillText, hostOf, httpsGetText } from "./skillFetch";
import { addExcludeEntry, excludeEntryFor, excludeFileIn } from "./gitExclude";
import { samePath } from "./paths";
import { agentIdOf, agentProfile, AgentId, findAgent, AGENTS } from "./agents";
import { SetupWatcher } from "./setupWatcher";
import {
  AGENT_WARNINGS_KEY,
  AgentConfigError,
  agentWarningKey,
  rememberAgentWarning,
} from "./agentConfig";
import {
  ChatRecord,
  creditsSpentIn,
  forWorkspace,
  groupByDay,
  HistoryItem,
  removeLatestTurns,
  stableTitle,
  forAgent,
} from "./history";
import { ChatIndexEntry, ChatStore } from "./chatStore";
import { applyChatMode, chatMode } from "./chatModes";
import { applyInstructions, instructionsRow, normaliseInstructions } from "./instructions";
import { clampZoom, stepZoom } from "./zoom";

/** Enough to be useful without turning globalState into a database. */
const MAX_CHATS = 100;
/**
 * Images are handed to the webview as data URIs so they can be previewed.
 * Past this size the chip stays as text rather than pushing megabytes through
 * postMessage for something rendered 40 pixels wide.
 */
const MAX_PREVIEW_BYTES = 4 * 1024 * 1024;

/**
 * How long a pending permission survives the view going away.
 *
 * `onDidDispose` cannot tell a panel being dragged from one being closed for
 * good — both destroy the webview, and only what happens next tells them
 * apart: a drag resolves a new view within milliseconds, a close never does.
 * Cancelling immediately answered Kiro on the user's behalf every time they
 * rearranged their editor; not cancelling at all left Kiro waiting on a panel
 * that was never coming back. Waiting turns the guess into an observation.
 *
 * Thirty seconds is far longer than a drag and short enough that an abandoned
 * turn is not left hanging. Nothing is lost by being wrong in the slow
 * direction: this is the behaviour the code already had, only delayed.
 */
const PERMISSION_GRACE_MS = 30_000;

/**
 * The settings the panel is allowed to write, and the only ones.
 *
 * `setSetting` takes a key from the webview, so it is a write primitive with
 * an untrusted argument. An allow-list keeps it to the five toggles the menu
 * actually offers rather than letting anything in the `kiroChat` section — or
 * a mistyped one — be set from a message.
 *
 * All five are booleans with a declared default in package.json, which is
 * what makes reading them uniform.
 */
const PANEL_SETTINGS = [
  "allowFileWrites",
  "reviewFileWrites",
  "askBeforeEdits",
  "autoApproveTools",
  "attachActiveFile",
  "sendSelection",
] as const;

function freshId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * The page's CSP nonce.
 *
 * Being unpredictable is the entire job of this value, and Math.random() is
 * not: it is seeded per process and its output is recoverable from a few
 * samples. `randomBytes` costs nothing here — one call per webview.
 */
function nonce(): string {
  return randomBytes(16).toString("base64");
}

export class ChatViewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  public static readonly viewId = "kiroChat.view";

  private view: vscode.WebviewView | undefined;
  private readonly session: KiroSession;
  private readonly watchers: vscode.Disposable[] = [];
  private attachments: Attachment[] = [];
  private everConnected = false;
  /**
   * The chat that was on screen when the login expired mid-conversation, to
   * be reopened once Kiro is back. The setup screen empties the transcript,
   * and without this the user came back to an empty panel with their
   * conversation filed under past chats.
   */
  private resumeChatAfterSetup: string | undefined;
  /** Whether the webview has reported ready since it was last built. */
  private webviewReady = false;
  private readyWaiters: Array<() => void> = [];
  private selection: SelectionContext | undefined;
  private selectionTimer: NodeJS.Timeout | undefined;
  /**
   * Permission requests Kiro is still waiting on.
   *
   * The request itself is kept beside its resolver, not just the resolver,
   * because the webview is destroyed and rebuilt whenever the panel is
   * dragged between the sidebar, the bottom panel and the secondary sidebar.
   * The card goes with it, and the question has to be asked again on the
   * other side; see `repostPermissions`.
   */
  /** Runs while the view is gone but might still come back. */
  private permissionGrace: NodeJS.Timeout | undefined;
  private readonly pendingPermissions = new Map<
    string,
    {
      resolve: (optionId: string | undefined) => void;
      request: {
        title: string;
        options: Array<{ id: string; label: string; kind: string }>;
        waiting: number;
      };
    }
  >();

  /** Watches for Kiro appearing and connects, so the user need not click. */
  private readonly setup: SetupWatcher;
  /**
   * True while the setup screen owns the panel. Every failed connection
   * attempt makes the session fire onNeedsSetup again; without this the
   * watcher's own progress would be wiped by a fresh setup screen each time.
   */
  private setupActive = false;

  /** Our id for the chat on screen, so saving it again replaces it. */
  private chatId = freshId();
  /**
   * Kiro's session for the chat on screen, when it is a reopened one.
   * Undefined means "this chat owns whatever session is live", which is the
   * case for every new chat.
   */
  private chatSessionId: string | undefined;
  /** The transcript, as the webview reports it after each turn. */
  private transcript: HistoryItem[] = [];
  /** True when the webview could only send us the tail of a longer chat. */
  private transcriptTruncated = false;
  private restoringCheckpoint = false;
  /** The chat waiting to be written, held back so a turn is one write. */
  private pendingChat: ChatRecord | undefined;
  private flushTimer: NodeJS.Timeout | undefined;

  /** Past chats: one file each under `storageDir`, an index in `store`. */
  private readonly chats: ChatStore;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly output: vscode.OutputChannel,
    private readonly store: vscode.Memento,
    storageDir: string
  ) {
    this.chats = new ChatStore(path.join(storageDir, "chats"), store);
    // Once: out of the single globalState entry every chat used to share.
    // Never awaited — a chat opened in the meantime is found either way,
    // because nothing reads the old entry and the move only adds to the index.
    void this.chats
      .migrate()
      .then((moved) => {
        if (moved > 0) this.output.appendLine(`Moved ${moved} stored chat(s) into their own files.`);
        const swept = this.chats.sweep(Date.now());
        if (swept > 0) this.output.appendLine(`Removed ${swept} chat file(s) no longer listed.`);
      })
      .catch((err) =>
        this.output.appendLine(`Could not move stored chats yet; will try again: ${String(err)}`)
      );
    this.setup = new SetupWatcher({
      probe: async () => {
        const found = await findAgent(this.configuredAgent(), () => undefined);
        if (!found) return undefined;
        return found.source === "WSL" ? "inside WSL" : found.command;
      },
      connect: () => this.session.ensureReady(),
      onState: (state, detail) => this.onSetupState(state, detail),
    });

    this.session = new KiroSession(
      output,
      {
        onStatus: (status, detail) => this.post({ type: "status", status, detail }),
        onText: (text) => this.post({ type: "chunk", text }),
        onThought: (text) => this.post({ type: "thought", text }),
        onTool: (tool) => this.post({ type: "tool", tool }),
        onTurnEnd: (reason) => this.post({ type: "turnEnd", reason }),
        onError: (message) => this.post({ type: "error", text: message }),
        onLoginRefreshFailed: () => this.post({ type: "loginRefreshFailed" }),
        onCliUpdate: (update) => this.offerCliUpdate(update.version),
        onAgentConfigError: (problem) => this.warnAboutAgent(problem),
        onNeedsSetup: (reason, detail) => this.onNeedsSetup(reason, detail),
        onModels: (models, currentModelId, effort) =>
          this.post({ type: "models", models, currentModelId, effort }),
        onCommands: (commands) => this.postCommands(commands),
        onSkills: () => this.postSkills(),
        onUsage: (usage) => this.post({ type: "usage", usage }),
        // The cost of the turn, for the bubble it paid for. The strip above
        // carries the running total for the chat, which answers how much has
        // been spent and not what that answer cost.
        onTurnCredits: (turn) =>
          this.post({ type: "turnCredits", credits: turn.credits, model: turn.model }),
        onCapabilities: (caps) => this.post({ type: "capabilities", caps }),
        onPermission: (request) => this.requestPermissionInChat(request),
        onReviewActive: (info) => this.post({ type: "reviewActive", review: info }),
        onTurnChanges: (summary) => this.post({ type: "turnChanges", ...summary }),
      },
      // Empty sessions outlive the window that made them, so the list of them
      // has to as well.
      store
    );

    // Track where the user is working, so the chip stays current.
    this.watchers.push(
      vscode.window.onDidChangeTextEditorSelection(() => this.refreshSelection()),
      vscode.window.onDidChangeActiveTextEditor(() => this.refreshSelection()),
      /*
       * The settings menu is a view of the settings, not a copy of them.
       *
       * Changing one in the VS Code settings editor, in another window, or in
       * the JSON has to reach the menu too, or the panel shows a state that is
       * not the one in force. It is also what confirms the menu's own writes:
       * a row flips because the setting changed, never because it was clicked.
       */
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (!event.affectsConfiguration("kiroChat")) return;
        this.postSettings();
        // Another CLI is another process and another set of sessions, so the
        // chat on screen is put away and a fresh one starts on the new agent.
        if (
          event.affectsConfiguration("kiroChat.agent") &&
          this.configuredAgent() !== this.session.agentId
        ) {
          void this.switchAgent();
        }
        // `attachActiveFile` decides whether there is a file chip at all.
        this.refreshSelection(true);
      })
    );
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    // A view came back, so the last dispose was a move rather than a close.
    // The questions Kiro is still waiting on are re-posted by
    // `onWebviewReady`; all this has to do is call off their execution.
    this.keepPermissionsAlive();
    this.view = view;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "media")],
    };
    view.webview.html = this.html(view.webview);

    const handle = async (message: any) => {
      if (this.restoringCheckpoint && message.type !== "ready") return;
      switch (message?.type) {
        case "ready":
          await this.onWebviewReady(
            Boolean(message.restored),
            typeof message.chatId === "string" ? message.chatId : undefined
          );
          break;
        case "send":
          await this.send(
            String(message.text ?? ""),
            Boolean(message.includeSelection),
            message.includeActiveFile !== false,
            message.mode
          );
          break;
        case "stop":
          // Through `stop()`, not around it. This case used to cancel pending
          // permissions and the `kiroChat.stop` command did not, so stopping
          // from the Command Palette left a live card answering to nobody.
          this.stop();
          break;
        case "new":
          await this.newSession();
          break;
        case "attachFiles":
          await this.addAttachments(await quickPickWorkspaceFiles());
          break;
        case "attachFolders":
          await this.addAttachments(await pickFolders());
          break;
        case "attachImage":
          await this.attachImageFromDisk();
          break;
        case "pastedImage":
          this.addImageAttachment(
            String(message.name ?? "pasted image"),
            String(message.data ?? ""),
            String(message.mimeType ?? "image/png")
          );
          break;
        case "dropped":
          await this.handleDrop(
            Array.isArray(message.values) ? message.values : [],
            Array.isArray(message.types) ? message.types : [],
            Number(message.fileCount ?? 0)
          );
          break;
        case "removeAttachment":
          this.attachments = this.attachments.filter((a) => a.id !== message.id);
          this.postAttachments();
          break;
        case "clearAttachments":
          this.attachments = [];
          this.postAttachments();
          break;
        case "setModel":
          await this.changeModel(String(message.modelId ?? ""));
          break;
        case "setEffort":
          await this.changeEffort(String(message.level ?? ""));
          break;
        case "refreshUsage":
          await this.refreshUsage();
          break;
        case "refreshContext":
          await this.refreshContext();
          break;
        case "openFile":
          await this.openPath(String(message.path ?? ""));
          break;
        case "openChangeDiff": {
          // The change card's file links: what the turn did, not just the file.
          // Without a snapshot any more there is nothing to diff against.
          const target = String(message.path ?? "");
          if (!target) break;
          if (!(await this.session.showTurnDiff(target))) await this.openPath(target);
          break;
        }
        case "installKiro":
          this.runInTerminal(this.setupProfile().installCommand);
          // The terminal is the user's to drive, but the panel can watch for
          // the binary landing and take it from there.
          this.setup.start();
          break;
        case "signIn":
          this.runInTerminal(this.setupProfile().loginCommand);
          this.setup.signIn();
          break;
        case "retryRefusedTurn":
          await this.retryRefusedTurn();
          break;
        case "signInKeepingChat":
          // Not `signIn`, whose watcher belongs to the setup screen. The chat
          // stays where it is and Try again is still there afterwards.
          this.runInTerminal(this.setupProfile().loginCommand);
          break;
        case "updateKiro":
          // Typed and left for the user to run, like install and sign-in.
          this.runInTerminal(this.setupProfile().updateCommand);
          break;
        case "copyCommand":
          await vscode.env.clipboard.writeText(this.setupProfile().installCommand);
          vscode.window.showInformationMessage(
            "Install command copied. Paste it into any PowerShell window."
          );
          break;
        case "retry":
          this.setup.stop();
          this.setupActive = false;
          // A login that expired mid-chat is the exception: the conversation
          // on screen is the one to carry on with, not file away.
          if (this.resumeChatAfterSetup) {
            await this.resumeInterruptedChat();
            break;
          }
          // A fresh connection is a fresh chat. Without this the conversation
          // that follows was written into the previous chat's record, which
          // upsert then replaced — the old chat vanished with no delete.
          this.beginFreshChat();
          this.post({ type: "cleared" });
          await this.session.newSession().catch(() => undefined);
          break;
        case "openSettings":
          void vscode.commands.executeCommand("workbench.action.openSettings", "kiroChat");
          break;
        /*
         * Counted when the menu opens rather than watched.
         *
         * The global steering folder is outside every workspace root, so a
         * FileSystemWatcher would keep the project count fresh and let the
         * global one go stale — a number that is right for one scope and
         * wrong for the other is worse than no number at all.
         */
        case "requestMemory":
          await this.postMemory();
          /*
           * The skills ride along with the count that opens the menu.
           *
           * They are announced once per session, and the panel is thrown
           * away and rebuilt every time it is dragged to another view
           * container — so a webview that came back afterwards has never
           * heard the announcement. Answering the menu from what the session
           * still holds costs nothing and cannot go stale: Kiro re-announces
           * whenever the set really changes.
           */
          this.postSkills();
          break;
        case "addSkill": {
          // Refused rather than rounded to a default, the way `memoryTarget`
          // is: a substituted scope writes the file somewhere the row did not
          // say, and nothing reports that anything went wrong.
          const scope = skillScope(message.scope);
          if (!scope) {
            this.output.appendLine(`Ignored addSkill for unknown scope ${message.scope}.`);
            break;
          }
          await this.addSkill(scope);
          break;
        }
        case "openMemory": {
          // Never narrowed by hand: the two-way conditional that used to be
          // here turned "private" into "project" the moment a third target
          // existed, and made a committable file out of one promised not to
          // be. An unknown target is refused rather than rounded.
          const target = memoryTarget(message.scope);
          if (!target) {
            this.output.appendLine(`Ignored openMemory for unknown target ${message.scope}.`);
            break;
          }
          await this.openMemory(target);
          break;
        }
        case "setInstructions":
          /*
           * Written, then nothing posted. The configuration watcher sees the
           * write land and re-posts, so a failed save cannot leave the box
           * showing text the settings do not hold — the same rule the toggles
           * and the permission card follow.
           */
          await vscode.workspace
            .getConfiguration("kiroChat")
            .update(
              "instructions",
              normaliseInstructions(message.text),
              vscode.ConfigurationTarget.Global
            );
          break;
        case "removeMemory":
          await this.removeMemory(String(message.path ?? ""));
          break;
        case "removeSkill":
          await this.removeSkill(String(message.path ?? ""));
          break;
        case "showLog":
          this.output.show(true);
          break;
        case "setEditMode": {
          /*
           * One click, four settings. `gatesForMode` refuses anything that is
           * not a named mode, so `custom` — which is a reading of the settings
           * rather than a choice — cannot be applied, and neither can a
           * mistyped name.
           */
          const gates = gatesForMode(String(message.mode ?? ""));
          if (!gates) break;
          const config = vscode.workspace.getConfiguration("kiroChat");
          for (const [key, value] of Object.entries(gates)) {
            await config.update(key, value, vscode.ConfigurationTarget.Global);
          }
          break;
        }
        case "setAgent": {
          // Only a known id, and never mid-turn: switching ends the
          // conversation, and the turn in flight would end with it.
          const agent = String(message.agent ?? "");
          if (!(agent in AGENTS)) break;
          if (this.session.currentStatus === "busy") {
            vscode.window.showWarningMessage(
              "Wait for the current reply to finish before switching agent."
            );
            this.postSettings();
            break;
          }
          // The configuration watcher does the switching, so editing the
          // setting by hand switches exactly the same way.
          try {
            await vscode.workspace
              .getConfiguration("kiroChat")
              .update("agent", agent, vscode.ConfigurationTarget.Global);
          } catch (err) {
            /*
             * Seen right after installing the version that added the
             * setting: the extension host restarts onto the new code, but the
             * window keeps the old list of settings until it reloads, so the
             * write is refused with "not a registered configuration". The
             * rejection used to vanish into this async handler and the click
             * simply did nothing.
             */
            const reason = err instanceof Error ? err.message : String(err);
            this.output.appendLine(`Could not switch agent: ${reason}`);
            this.postSettings();
            const unregistered = /not a registered configuration/i.test(reason);
            const choice = await vscode.window.showErrorMessage(
              unregistered
                ? "VS Code needs a window reload before the agent can be switched."
                : `Could not switch agent: ${reason}`,
              ...(unregistered ? ["Reload Window"] : [])
            );
            if (choice === "Reload Window") {
              await vscode.commands.executeCommand("workbench.action.reloadWindow");
            }
          }
          break;
        }
        case "zoom": {
          // Ctrl+wheel in the panel. The keys arrive as commands instead,
          // because VS Code forwards a webview's keystrokes to its own
          // keybindings — handling them here as well would step twice.
          const direction = message.direction;
          if (direction === "in" || direction === "out" || direction === "reset") {
            await this.zoom(direction);
          }
          break;
        }
        case "setSetting": {
          const key = String(message.key ?? "");
          // An untrusted key from a message is not a licence to write any
          // setting in the section, or one that does not exist.
          if (!(PANEL_SETTINGS as readonly string[]).includes(key)) break;
          await vscode.workspace
            .getConfiguration("kiroChat")
            .update(key, message.value === true, vscode.ConfigurationTarget.Global);
          // Nothing is posted back here. The configuration watcher sees the
          // write land and re-posts, so a toggle that failed does not leave a
          // row claiming a state the setting is not in.
          break;
        }
        case "permissionDecision": {
          const requestId = String(message.requestId ?? "");
          const pending = this.pendingPermissions.get(requestId);
          /*
           * The card is told either way, and only writes its answer down when
           * it hears back.
           *
           * It used to disable itself and say "Selected: Allow" the instant it
           * was clicked, whatever happened next. A request that had already
           * gone — the turn ended, was stopped, or errored — was dropped here
           * in silence, so a card sat in the transcript claiming an approval
           * that never reached Kiro.
           */
          if (!pending) {
            this.post({ type: "permissionSettled", requestId, ok: false });
            break;
          }
          this.pendingPermissions.delete(requestId);
          const optionId = message.optionId === undefined ? undefined : String(message.optionId);
          pending.resolve(optionId);
          this.post({ type: "permissionSettled", requestId, ok: true, optionId });
          break;
        }
        case "transcript":
          // The webview keeps the transcript already; this is it reporting in
          // after a turn so the same copy can outlive the panel.
          this.transcript = Array.isArray(message.history) ? message.history : [];
          this.transcriptTruncated = message.truncated === true;
          this.saveCurrentChat();
          break;
        case "keepChanges":
          // A review on screen is the live thing to answer; once it has
          // settled, the same button just stops offering the undo.
          await this.session.acceptActiveReview();
          this.session.keepLastTurn();
          break;
        case "gotoChange":
          await this.session.gotoNextChange();
          break;
        case "undoChanges": {
          // A live review answered here is the whole answer: the bar redraws
          // from reviewActive, and the turn's own undo is a different offer.
          if (await this.session.rejectActiveReview()) break;
          const restored = await this.session.undoLastTurn();
          this.post({ type: "changesUndone", restored });
          break;
        }
        case "requestHistory":
          this.postHistory();
          break;
        case "openChat":
          await this.openChat(String(message.id ?? ""));
          break;
        case "clearHistory":
          await this.clearHistory();
          break;
        case "deleteChat":
          await this.deleteChat(String(message.id ?? ""));
          break;
        /*
         * The name is checked against Kiro's own list before it is run, not
         * taken on trust from the webview. The composer already parses against
         * that list, so a name that fails here is not a user typo — it is a
         * message that did not come from the composer.
         */
        case "runCommand": {
          const name = String(message.name ?? "");
          const known = this.session.availableCommands.find((c) => c.name === name);
          if (!known) break;
          await this.runSlashCommand(name, String(message.value ?? ""));
          break;
        }
        case "listRewind":
          await this.offerRewind();
          break;
        case "restoreToMessage":
          await this.restoreToMessage(Number(message.later));
          break;
        case "rewindTo": {
          const logIndex = Number(message.logIndex);
          if (!Number.isFinite(logIndex)) break;
          // How much of the transcript survives is derived here, from the
          // rule the tests pin down, rather than worked out again in the
          // webview where nothing could check it.
          const kept = turnsKeptByRewind(
            Number(message.turnCount),
            Number(message.index)
          );
          await this.rewindTo(logIndex, kept);
          break;
        }
      }
    };
    // Without this a failed settings write or send was an unhandled rejection the user never saw.
    view.webview.onDidReceiveMessage((message) =>
      handle(message).catch((err) => {
        const reason = err instanceof Error ? err.message : String(err);
        this.output.appendLine(`Could not handle "${String(message?.type)}": ${reason}`);
        void vscode.window.showErrorMessage(`Kiro Chat: ${reason}`);
      })
    );

    view.onDidDispose(() => {
      this.view = undefined;
      this.webviewReady = false;
      /*
       * Pending permissions get a stay of execution, not a pardon.
       *
       * Dragging the panel between the sidebar, the bottom panel and the
       * secondary sidebar disposes the view and resolves a new one — the same
       * conversation, a new webview. Cancelling here answered Kiro on the
       * user's behalf for a move made for layout reasons, and told nobody.
       * Never cancelling is the opposite mistake: a view closed for good would
       * leave Kiro waiting on a card that is not coming back.
       *
       * So wait and see. `resolveWebviewView` calls this off; if nothing
       * resolves, the timer does what this line used to do immediately.
       */
      this.schedulePermissionCancel();
      // Nothing left to report progress to, and the poll would outlive the panel.
      this.setup.stop();
    });
  }

  // ---- chat history ----------------------------------------------------

  private workspaceCwd(): string {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? "";
  }

  /** Every stored chat, without transcripts. `chats.load` fetches one whole. */
  private allChats(): ChatIndexEntry[] {
    return this.chats.index();
  }

  /**
   * Write the pending chat out. Debounced, because `saveCurrentChat` runs on
   * every message. A save writes that chat's own file and the small index
   * (`chatStore.ts`); it used to rewrite every stored transcript at once.
   *
   * Only the one chat is held back, and the index it joins is read at write
   * time. Caching it instead would let a second VS Code window's saves be
   * overwritten by this one's stale copy.
   */
  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => this.flushChats(), 500);
  }

  /** Write immediately — before anything that must not be lost. */
  private flushChats(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
    }
    const record = this.pendingChat;
    if (!record) return;
    this.pendingChat = undefined;
    try {
      void this.chats.save(record, MAX_CHATS);
    } catch (err) {
      // The chat stays on screen; only its saved copy is behind.
      this.output.appendLine(`Could not save chat ${record.id}: ${String(err)}`);
    }
  }

  /**
   * Keep the chat on screen. Called after every turn, so reopening VS Code
   * finds the conversation where it was left rather than gone.
   *
   * An empty chat is not worth a row in the list, and a chat with no folder
   * could never be resumed against the right cwd, so neither is saved.
   */
  private saveCurrentChat(allowEmpty = false): void {
    if (this.transcript.length === 0 && !allowEmpty) return;
    const cwd = this.workspaceCwd();
    if (!cwd) return;

    const existing =
      this.pendingChat?.id === this.chatId
        ? this.pendingChat
        : this.allChats().find((r) => r.id === this.chatId);
    const record: ChatRecord = {
      id: this.chatId,
      // `chatSessionId` is set when a past chat is reopened, and stays set
      // until a new chat begins. Reading the live session here instead let a
      // transcript arriving while `session/load` was still in flight stamp the
      // *previous* chat's session onto this record — after which reopening it
      // resumed the wrong conversation.
      sessionId: this.chatSessionId ?? this.session.currentSessionId,
      // The agent that owns the session; a chat started on one is never
      // resumed through the other.
      agent: existing?.agent ?? this.session.agentId,
      cwd,
      title: stableTitle(existing?.title, this.transcript),
      updatedAt: Date.now(),
      messageCount: this.transcript.length,
      history: this.transcript,
      truncated: this.transcriptTruncated,
    };

    // Something in the history now points at this session, so it is no longer
    // one of the empty ones that may be tidied away. A chat can be worth
    // reopening without a prompt ever being sent — a `/help` card is answered
    // in the webview — and a record whose session had been deleted would open
    // read-only with nothing to explain why.
    this.session.retainSession(record.sessionId);

    this.pendingChat = record;
    this.scheduleFlush();
  }

  /** Put the chat on screen away and begin a fresh one. */
  private beginFreshChat(): void {
    this.saveCurrentChat();
    this.flushChats();
    // A chat put away is not one to bring back after setup.
    this.resumeChatAfterSetup = undefined;
    this.chatId = freshId();
    // Undefined means "whatever session is live is this chat's".
    this.chatSessionId = undefined;
    this.transcript = [];
    this.transcriptTruncated = false;
    this.postChatId();
  }

  /**
   * Tell the page which chat it is drawing, so a page rebuilt by a *new*
   * extension host can say. Without it the page restores a transcript that
   * this host has no record of, and the next message was saved — beside that
   * transcript — under a fresh chat and a fresh Kiro session that had never
   * seen any of it.
   */
  private postChatId(): void {
    this.post({ type: "chatId", id: this.chatId });
  }

  /** Send the list the webview draws. Only this folder's chats. */
  private postHistory(): void {
    // The chat on screen may still be waiting on the debounce, and a list
    // that leaves out the conversation you are in reads as a bug.
    this.flushChats();
    const mine = forAgent(forWorkspace(this.allChats(), this.workspaceCwd()), this.configuredAgent());
    this.post({
      type: "history",
      canResume: this.session.canLoadSessions,
      openId: this.chatId,
      groups: groupByDay(mine, Date.now()).map((group) => ({
        label: group.label,
        chats: group.records.map((r) => ({
          id: r.id,
          title: r.title,
          // Titles repeat — real chats open with "fix this" — so the newest
          // line is what actually tells two rows apart.
          preview: r.preview ?? "",
          messageCount: r.messageCount,
          at: new Date(r.updatedAt).toLocaleTimeString(undefined, {
            hour: "numeric",
            minute: "2-digit",
          }),
          resumable: Boolean(r.sessionId),
        })),
      })),
    });
  }

  /**
   * Reopen a past chat. The transcript is redrawn from our own copy; Kiro is
   * asked to load the session so it has the conversation in mind and the user
   * can carry on. If that fails the transcript is still shown, read-only —
   * seeing it is more useful than an error.
   */
  private async openChat(id: string): Promise<void> {
    if (this.session.currentStatus === "busy") {
      // A load mid-turn swallows the running turn's notifications and swaps
      // the session id under it, so its ending lands in the opened chat.
      vscode.window.showWarningMessage(
        `Wait for ${this.agentLabel} to finish the current reply before opening another chat.`
      );
      return;
    }
    const record = this.allChats().find((r) => r.id === id);
    if (!record) {
      vscode.window.showWarningMessage("That chat is no longer stored.");
      return;
    }
    if (agentIdOf(record.agent) !== this.configuredAgent()) {
      vscode.window.showWarningMessage(
        `That chat was with ${agentProfile(record.agent).label}. Switch to it to reopen the chat.`
      );
      return;
    }

    // Whatever is on screen now is not lost by opening something else.
    this.saveCurrentChat();
    this.flushChats();
    // The transcript is in its own file, read only now that it is wanted.
    const stored = this.chats.load(id) ?? { ...record, history: [] };

    this.chatId = record.id;
    // Pin the session this chat belongs to before anything can report a
    // transcript back, so reading a chat cannot rebind it to another one.
    this.chatSessionId = record.sessionId;
    this.transcript = stored.history ?? [];
    this.transcriptTruncated = record.truncated === true;
    this.attachments = [];
    this.postAttachments();
    this.postChatId();
    this.post({
      type: "openChat",
      history: this.transcript,
      title: record.title,
      truncated: this.transcriptTruncated,
    });

    if (!record.sessionId) {
      this.post({ type: "chatReadOnly", why: `This chat was never given a ${this.agentLabel} session.` });
      return;
    }

    try {
      // What it already cost, from the turns stored with it, so the strip
      // carries on from there rather than counting from zero.
      await this.session.loadSession(
        record.sessionId,
        creditsSpentIn(stored.history ?? [], record.truncated === true)
      );
      this.everConnected = true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.output.appendLine(`Could not reopen chat ${id}: ${message}`);
      this.post({
        type: "chatReadOnly",
        why: `${this.agentLabel} could not reopen this conversation: ${message}`,
      });
    }
  }

  private async deleteChat(id: string): Promise<void> {
    const answer = await vscode.window.showWarningMessage(
      "Delete this chat?",
      { modal: true, detail: "It is removed from the history and cannot be reopened." },
      "Delete"
    );
    if (answer !== "Delete") return;
    // A save still waiting on the debounce would put the record straight back.
    if (this.pendingChat?.id === id) this.pendingChat = undefined;
    this.flushChats();
    await this.chats.remove(id);
    // Deleting the chat you are looking at leaves you in a fresh one.
    if (id === this.chatId) {
      this.chatId = freshId();
      this.chatSessionId = undefined;
      this.transcript = [];
      this.transcriptTruncated = false;
      this.postChatId();
      this.post({ type: "cleared" });
    }
    this.postHistory();
  }

  /**
   * Forget every past chat in this folder at once — one confirmation instead
   * of one per row. Only the chats the history list shows (this folder, this
   * agent) are touched, and the one on screen is kept: deleting it would empty
   * the panel under the user mid-conversation, which is not what clearing the
   * *history* asks for.
   */
  async clearHistory(): Promise<void> {
    this.flushChats();
    const ids = forAgent(forWorkspace(this.allChats(), this.workspaceCwd()), this.configuredAgent())
      .map((record) => record.id)
      .filter((id) => id !== this.chatId);
    if (ids.length === 0) {
      vscode.window.showInformationMessage("There are no past chats in this folder to clear.");
      return;
    }
    const answer = await vscode.window.showWarningMessage(
      ids.length === 1 ? "Delete 1 past chat?" : `Delete ${ids.length} past chats?`,
      {
        modal: true,
        detail:
          "Every past chat for this folder is removed and cannot be reopened. The chat you are in now is kept.",
      },
      "Delete all"
    );
    if (answer !== "Delete all") return;
    await this.chats.removeMany(ids);
    this.output.appendLine(`Cleared ${ids.length} past chat(s) for this folder.`);
    this.postHistory();
  }

  showHistory(): void {
    this.focus();
    this.postHistory();
    this.post({ type: "showHistory" });
  }

  /**
   * The title bar button. The panel decides whether that means opening or
   * closing, and asks for a refresh itself if it has nothing to show — one
   * place owns the toggle rather than two disagreeing about it.
   */
  showUsage(): void {
    this.focus();
    this.post({ type: "toggleUsage" });
  }

  // ---- setup screen ----------------------------------------------------

  /**
   * Kiro could not start. Show the setup screen once and, when the binary is
   * simply not there yet, start watching for it. Later failures are the
   * watcher's own retries; they must not restart the screen underneath it.
   */
  private onNeedsSetup(
    reason: "missing" | "signin" | "failed" | "outdated",
    detail?: string
  ): void {
    if (this.setupActive) return;

    // Kiro has worked in this window before, so this is a reconnect, not a
    // first run. Retry quietly behind the loading state: a torn-down client
    // or a slow spawn fixes itself, and throwing a setup screen at someone
    // who was chatting seconds ago is how "restart" came to mean "log in
    // again". Only a sign-in error or a Kiro that is too old skips the
    // retries, because trying again cannot fix either.
    if (this.everConnected && reason !== "signin" && reason !== "outdated") {
      this.setup.reconnect();
      return;
    }

    // The login expired under a conversation. Kiro's process is about to go,
    // so pin the chat to its session now, while the id can still be read:
    // `saveCurrentChat` otherwise stamps the record with whatever session is
    // live, which after the reconnect is a brand-new empty one.
    const resume = reason === "signin" && this.everConnected && this.transcript.length > 0;
    if (resume) {
      this.chatSessionId = this.chatSessionId ?? this.session.currentSessionId;
      this.resumeChatAfterSetup = this.chatId;
    }

    this.setupActive = true;
    this.post({ type: "needsSetup", reason, detail, resume, agent: this.setupProfile().label });
    if (reason === "missing") this.setup.start();
  }

  /**
   * Put the interrupted conversation back on screen and reopen its session
   * in the fresh process. Through `openChat`, which is the one path that
   * already knows how to show a stored transcript and load its session — a
   * failed load leaves it read-only rather than quietly starting a new one.
   */
  private async resumeInterruptedChat(): Promise<void> {
    const id = this.resumeChatAfterSetup;
    this.resumeChatAfterSetup = undefined;
    if (!id || id !== this.chatId) return;
    // `openChat` finds the record in storage, so the chat has to be there.
    this.saveCurrentChat();
    this.flushChats();
    await this.openChat(id);
  }

  private onSetupState(state: string, detail?: string): void {
    this.output.appendLine(`Setup: ${state}${detail ? ` (${detail})` : ""}`);

    // The quiet retries of a reconnect ran out. Now it is worth interrupting,
    // and the screen leads with what actually broke rather than the login.
    if (state === "failed") {
      this.setupActive = true;
      this.post({ type: "needsSetup", reason: "failed", detail });
      return;
    }

    this.post({ type: "setupState", state, detail });
    if (state === "connected") {
      this.setupActive = false;
      this.everConnected = true;
      if (this.resumeChatAfterSetup) void this.resumeInterruptedChat();
    }
  }

  /**
   * The webview just loaded. That happens on first open and again every time
   * the view is dragged to another part of the window, which throws away the
   * page. If it restored a transcript we leave the session alone; if it came
   * up blank we hand the user a fresh chat, connected and ready.
   *
   * "Restored" only means the session can be left alone when the restored
   * chat is the one this extension host is holding. Webview state outlives a
   * window reload and a VS Code restart; the host does not, so after either
   * the page comes back showing a conversation while `chatId` is brand new and
   * no session is bound. `chatId` is what tells the two apart.
   */
  private async onWebviewReady(restored: boolean, pageChatId?: string): Promise<void> {
    this.webviewReady = true;
    for (const wake of this.readyWaiters.splice(0)) wake();
    this.refreshSelection(true);
    this.postAttachments();
    // A question Kiro is still waiting on outlived the panel being rebuilt,
    // so put the card back rather than leaving the turn stuck behind one the
    // user can no longer see.
    this.repostPermissions();

    const state = this.session.getModels();
    if (state.models.length > 0) this.postModels();
    this.post({ type: "capabilities", caps: { image: this.session.canSendImages } });
    this.post({ type: "status", status: this.session.currentStatus });
    // Announced once per connection, so a panel rebuilt mid-conversation never
    // hears it. Without this the slash menu is empty until the next restart.
    this.postCommands(this.session.availableCommands);
    this.postSettings();

    if (restored && pageChatId === this.chatId) {
      const usage = this.session.getUsage();
      if (Object.keys(usage).length > 0) {
        this.post({ type: "usage", usage });
      }
      void this.session.ensureReady().catch(() => undefined);
      return;
    }

    if (restored) {
      /*
       * The page is showing a chat this host is not holding. Reopen it the way
       * the history list does, so Kiro loads the conversation the page shows —
       * or, if it cannot, the chat says it is read-only rather than quietly
       * continuing in a session that never saw it.
       */
      const record = pageChatId
        ? this.allChats().find(
            (r) => r.id === pageChatId && agentIdOf(r.agent) === this.configuredAgent()
          )
        : undefined;
      if (record) {
        await this.openChat(record.id);
        return;
      }
      // Nothing to bind it to — a page saved before chat ids were kept, or a
      // chat since deleted. It is still in the history list if it was stored;
      // it must not stay on screen looking like the live conversation.
      this.post({ type: "cleared" });
    }

    // Blank panel. Make Kiro's memory match what the user is looking at —
    // and our bookkeeping too, or the new conversation is saved over the one
    // the panel was showing before it was rebuilt.
    this.attachments = [];
    this.postAttachments();
    this.postChatId();
    try {
      if (this.everConnected) {
        this.beginFreshChat();
        await this.session.newSession();
      } else {
        await this.session.ensureReady();
      }
      this.everConnected = true;
    } catch {
      // The setup screen already explains what to do.
    }
  }

  private post(message: unknown): void {
    void this.view?.webview.postMessage(message);
  }

  /**
   * The five toggles the panel shows, as they actually are right now.
   *
   * This replaced a `defaults` message that carried `sendSelection` alone.
   * Adding the menu beside it would have given that one setting two writers in
   * the webview — the exact drift this codebase keeps paying for elsewhere —
   * so there is one message, and `includeSelection` is derived from it.
   */
  private postSettings(): void {
    const config = vscode.workspace.getConfiguration("kiroChat");
    const settings: Record<string, boolean> = {};
    for (const key of PANEL_SETTINGS) settings[key] = Boolean(config.get<boolean>(key));
    // Derived here rather than stored, so it cannot disagree with the settings
    // it describes — and reported as `custom` when it matches no mode.
    const instructions = config.get<string>("instructions", "");
    const agent = this.configuredAgent();
    // The view's own title, so the tab says which agent is answering.
    if (this.view) this.view.title = `${AGENTS[agent].label} Chat`;
    this.post({
      type: "settings",
      settings,
      agent,
      agentLabel: AGENTS[agent].label,
      agents: Object.values(AGENTS).map((profile) => ({ id: profile.id, label: profile.label })),
      editMode: editModeOf(settings as unknown as EditGates),
      // The text itself, so the box opens with what is actually in force,
      // plus the two slots the menu row draws — worked out here so the panel
      // never has to decide what a preview looks like.
      instructions,
      instructionsRow: instructionsRow(instructions),
      // Not one of PANEL_SETTINGS: those are booleans the menu may write.
      zoom: clampZoom(config.get<number>("zoom")),
    });
  }

  /**
   * Steps the panel's text zoom. Writes are chained so a fast run of wheel
   * ticks each step from the level the last one left, rather than all
   * reading the same stale value and landing on one step between them. The
   * configuration watcher posts the result, as with every other setting.
   */
  zoom(direction: "in" | "out" | "reset"): Promise<void> {
    this.zoomWrites = this.zoomWrites
      .catch(() => undefined)
      .then(async () => {
        const config = vscode.workspace.getConfiguration("kiroChat");
        const next = stepZoom(config.get<number>("zoom"), direction);
        if (next === config.get<number>("zoom")) return;
        await config.update("zoom", next, vscode.ConfigurationTarget.Global);
      });
    return this.zoomWrites;
  }

  private zoomWrites: Promise<void> = Promise.resolve();

  /**
   * The memory files Kiro is reading, for the menu.
   *
   * Kiro loads these itself — this only looks. Confirmed against
   * `kiro-cli acp` 2.20.2: a fact placed in any of these files is answered
   * with zero tool calls, and editing one mid-chat changes the next answer in
   * the *same* session, so nothing here needs to restart anything.
   */
  private async listMemory(scope: MemoryScope): Promise<MemoryFile[]> {
    const root = this.workspaceCwd();
    if (scope === "project" && !root) return [];
    const dir = memoryDir(scope, root);
    let files: MemoryFile[] = [];
    try {
      const entries = await vscode.workspace.fs.readDirectory(vscode.Uri.file(dir));
      const names = entries
        .filter(([, type]) => (type & vscode.FileType.File) !== 0)
        .map(([name]) => name);
      files = memoryFilesIn(dir, names, scope);
    } catch {
      // No folder yet is the ordinary case, not a failure.
    }
    // Two scopes can hold a `memory.md` each, so the name alone does not say
    // which row is which — and one of the things you can do to a row is
    // delete it.
    for (const file of files) file.detail = scopeLabel(scope);

    /*
     * A private file says whether it is really private, and asks git rather
     * than assuming.
     *
     * The row is a claim about someone else's repository. The exclude entry
     * can be missing — a file made by hand, a clone taken before it was added
     * — and a file that is already *tracked* is not ignored by any rule, so
     * the reassuring label would be the one case where it is false. Saying
     * "git can see this" is the useful half of the answer.
     */
    for (const file of files) {
      if (!isPrivateMemory(file.path)) continue;
      file.detail = localLabel(await this.isIgnoredByGit(file.path));
    }

    /*
     * AGENTS.md is memory too, and hiding it would be a lie.
     *
     * Kiro reads it from the project root alongside the steering folder
     * (measured, same probe). The button does not create it — see
     * MEMORY_FILENAME — but a panel reporting "none yet" while Kiro is
     * reading one is exactly the confusion this feature exists to remove.
     */
    if (scope === "project" && root) {
      const agents = vscode.Uri.joinPath(vscode.Uri.file(root), "AGENTS.md");
      try {
        await vscode.workspace.fs.stat(agents);
        files.push({
          scope,
          path: agents.fsPath,
          label: "AGENTS.md",
          detail: `${scopeLabel(scope)} · repo root`,
        });
      } catch {
        // Not there. Nothing to say.
      }
    }
    return files;
  }

  /**
   * Run one `git` command in the workspace, or report that there is no answer.
   *
   * Every use here is a question — where is the git directory, does git ignore
   * this file — and a missing git, a folder that is not a repository, and a
   * command that hangs all mean the same thing to the caller: nothing can be
   * claimed. So there is one failure value rather than three.
   */
  private git(args: string[]): Promise<string | undefined> {
    const cwd = this.workspaceCwd();
    if (!cwd) return Promise.resolve(undefined);
    return new Promise((resolve) => {
      execFile("git", args, { cwd, timeout: 5000, windowsHide: true }, (err, stdout) => {
        resolve(err ? undefined : String(stdout ?? "").trim() || "");
      });
    });
  }

  /**
   * Whether git really cannot see this file.
   *
   * Asked rather than assumed, because the label is a promise about someone
   * else's repository. The exclude entry can be absent (an older file, a
   * clone made after the fact), the file can already be tracked — in which
   * case an ignore rule does nothing at all — or this may not be a repository.
   * A row that says "not committed" when git can see the file is the one
   * failure here that actually costs something.
   */
  private async isIgnoredByGit(filePath: string): Promise<boolean> {
    // check-ignore exits non-zero when the path is *not* ignored, which the
    // helper reports as undefined. Nothing else is needed from it.
    const answer = await this.git(["check-ignore", filePath]);
    return answer !== undefined;
  }

  /**
   * Put the file in `.git/info/exclude`, so it stays here without being
   * committed. Reports what actually happened; the caller says so out loud.
   */
  private async excludeFromGit(filePath: string): Promise<"excluded" | "already" | "no-repo"> {
    // --git-common-dir, not --git-dir: in a worktree `.git` is a file, and git
    // reads the *common* directory's info/exclude. See gitExclude.ts.
    const common = await this.git(["rev-parse", "--git-common-dir"]);
    if (common === undefined) return "no-repo";

    const root = this.workspaceCwd();
    const dir = path.isAbsolute(common) ? common : path.join(root, common);
    const excludeFile = excludeFileIn(dir);
    const entry = excludeEntryFor(root, filePath);
    if (!entry) return "no-repo";

    let existing = "";
    try {
      existing = Buffer.from(
        await vscode.workspace.fs.readFile(vscode.Uri.file(excludeFile))
      ).toString("utf8");
    } catch {
      // Not every clone has one. Writing it is enough to create it.
    }

    const next = addExcludeEntry(existing, entry);
    if (!next.changed) return "already";
    try {
      await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(excludeFile)));
      await vscode.workspace.fs.writeFile(
        vscode.Uri.file(excludeFile),
        Buffer.from(next.contents, "utf8")
      );
    } catch (err) {
      this.output.appendLine(`Could not write ${excludeFile}: ${String(err)}`);
      return "no-repo";
    }
    return "excluded";
  }

  /** Both scopes, project first, as one list the menu can draw straight down. */
  private async allMemory(): Promise<MemoryFile[]> {
    const [project, global] = await Promise.all([
      this.listMemory("project"),
      this.listMemory("global"),
    ]);
    return [...project, ...global];
  }

  private async postMemory(): Promise<void> {
    const files = await this.allMemory();
    const hasWorkspace = this.workspaceCwd() !== "";

    /*
     * An "add" row is offered only where its file does not exist yet.
     *
     * A row saying "Add project memory" that opens a file already listed two
     * rows above it is a control describing something other than what it
     * does. Where the file is there, the file's own row is the whole
     * interface — open it, or remove it.
     */
    const add: Array<{ scope: MemoryTarget; path: string }> = [];
    for (const scope of ["project", "private", "global"] as MemoryTarget[]) {
      if (scope !== "global" && !hasWorkspace) continue;
      const target = targetPath(scope, this.workspaceCwd());
      if (!isListedMemory(target, files)) add.push({ scope, path: target });
    }

    // `hasWorkspace` stays here rather than going to the panel: it decides
    // whether the project row is offered at all, and the panel has nothing
    // left to say about it once that decision is made.
    this.post({ type: "memory", files, add });
  }

  /**
   * What Kiro can reach for, as Kiro reports it.
   *
   * Not a folder walk, unlike the memory rows above. A skill may come from
   * the workspace, from the user's own `.kiro`, or from nowhere on disk at
   * all, and only Kiro knows which it actually loaded — so the panel shows
   * its report and nothing else.
   */
  private postSkills(): void {
    const root = this.workspaceCwd();
    /*
     * Where a new one would go, which is also the whole empty state.
     *
     * Unlike the memory rows, an "add" row is offered whether or not anything
     * is there: a skill's name is typed, so there is no fixed file for the row
     * to be describing twice. The project row needs a project — without a
     * folder open `.kiro/skills` has no meaning — and `skillScopeDir` is sent
     * rather than the panel guessing, because the global one lives in a home
     * directory the webview cannot see.
     */
    const add: Array<{ scope: SkillScope; path: string }> = [];
    for (const scope of ["project", "global"] as SkillScope[]) {
      if (scope === "project" && !root) continue;
      add.push({ scope, path: skillScopeDir(scope, root) });
    }

    // `known` is the difference between Kiro saying there are none and Kiro
    // not having said anything yet — the menu can be opened while the panel
    // is still connecting, and "none" is an answer the panel would be making
    // up. Measured: a folder without skills is reported as an empty list, so
    // once the report has landed an empty list really does mean none.
    this.post({
      type: "skills",
      skills: this.session.availableSkills,
      known: this.session.skillsKnown,
      add,
    });
  }

  /**
   * Make a skill and open it.
   *
   * The name is asked for because it *is* the folder — unlike a memory file,
   * whose path is fixed, so its row needs nothing from the user. Validation
   * is `skillNameProblem`, which returns the sentence to show rather than a
   * boolean, because every rule it holds is a way the folder created would
   * not be the folder asked for.
   *
   * Nothing here tells the panel to refresh, and that is measured rather than
   * forgotten: Kiro watches the folder and re-announced a `SKILL.md` about
   * 600ms after it appeared, so the row arrives by the same route every other
   * skill does. Posting a list of our own would be a second source for it.
   */
  private async addSkill(scope: SkillScope): Promise<void> {
    const root = this.workspaceCwd();
    if (scope === "project" && !root) {
      vscode.window.showWarningMessage(
        "Open a folder first — a project skill lives in .kiro/skills inside it."
      );
      return;
    }

    const typed = await vscode.window.showInputBox({
      title: scope === "global" ? "New global skill" : "New skill",
      prompt: "A name, or a link to someone else's SKILL.md.",
      placeHolder: "release-notes — or https://github.com/…/SKILL.md",
      /*
       * One box, two kinds of answer. Pasting the URL is what people do, and
       * the first version met it with "a skill name is one folder" — true,
       * and no help at all. `looksLikeUrl` is generous on purpose: anything
       * with a scheme is a link *attempt*, and gets an answer about links.
       */
      validateInput: (value) =>
        (looksLikeUrl(value) ? skillUrlProblem(value) : skillNameProblem(value)) ?? null,
    });
    // Escape, rather than an empty answer: `validateInput` has already
    // refused that one, so there is nothing to report here.
    if (typed === undefined) return;
    const answer = typed.trim();

    const fetched = looksLikeUrl(answer) ? await this.downloadSkill(answer) : undefined;
    if (looksLikeUrl(answer) && !fetched) return;

    /*
     * A downloaded skill is called whatever its own frontmatter says.
     * Preferred over the folder in the URL because the frontmatter `name` is
     * what Kiro uses — filing it under the other one would have the panel
     * report a name Kiro never sees. A link with neither is the one case
     * where the name has to be asked for after all.
     */
    const name = fetched
      ? skillNameFromFrontmatter(fetched.text) ?? skillNameFromUrl(answer) ?? ""
      : answer;
    if (!name || skillNameProblem(name)) {
      if (fetched) {
        vscode.window.showErrorMessage(
          "That file does not say what the skill is called. Add it by name and paste the contents in."
        );
      }
      return;
    }

    const target = vscode.Uri.file(skillFilePath(scope, name, root));
    let exists = false;
    try {
      await vscode.workspace.fs.stat(target);
      exists = true;
    } catch {
      // Not there, which is the ordinary case.
    }

    /*
     * An existing skill is opened, never written over — the name is the only
     * thing identifying one, so a second "release-notes" is the same skill
     * and the file it would replace is work the user wrote.
     *
     * A link is the exception, and only after being asked: pasting one for a
     * skill you already have is how you update it, and refusing would leave
     * the download with nowhere to go.
     */
    if (exists && fetched) {
      const replace = await vscode.window.showWarningMessage(
        `You already have a skill called "${name}".`,
        { modal: true, detail: `Replace it with the file from ${hostOf(fetched.url)}?` },
        "Replace"
      );
      if (replace !== "Replace") {
        await this.openPath(target.fsPath);
        return;
      }
      exists = false;
    }

    if (!exists) {
      const contents = fetched ? fetched.text : skillTemplate(name, scope);
      try {
        await vscode.workspace.fs.createDirectory(
          vscode.Uri.file(path.dirname(target.fsPath))
        );
        await vscode.workspace.fs.writeFile(target, Buffer.from(contents, "utf8"));
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Could not create the skill: ${message}`);
        return;
      }
      this.output.appendLine(
        fetched
          ? `Added the skill ${name} from ${fetched.url} at ${target.fsPath}.`
          : `Created the skill ${name} at ${target.fsPath}.`
      );
    } else {
      vscode.window.showInformationMessage(
        `There is already a skill called "${name}". Opening it instead.`
      );
    }

    /*
     * Opened either way, and that is the whole review step for a download.
     * Nothing has run: Kiro keeps the name and description in context and
     * reads the body only when that description fits what was asked, so the
     * file is on screen well before it can act. The toast names the host
     * because the editor tab does not.
     */
    await this.openPath(target.fsPath);
    if (fetched && !exists) {
      vscode.window.showInformationMessage(
        `Added the skill "${name}" from ${hostOf(fetched.url)}. It is open — read it before relying on it.`
      );
    }
  }

  /**
   * Remove a skill: its whole folder, to the recycle bin.
   *
   * The folder and not just the `SKILL.md`, because a skill *is* the folder —
   * leaving it behind would leave the panel reporting nothing while the
   * directory stays, and a skill may keep other files beside the one Kiro
   * reads. The recycle bin is what makes that safe to offer on a hover
   * button, exactly as it does for a memory file.
   */
  private async removeSkill(target: string): Promise<void> {
    if (!target) return;
    /*
     * A path arriving in a webview message is not a licence to delete a
     * directory. It is re-proved against what Kiro is reporting *now*, the
     * rule `isListedMemory` applies to the other row: a stale panel cannot
     * name a folder that is no longer a skill, and a crafted message cannot
     * name one that never was.
     */
    const skill = this.session.availableSkills.find(
      (listed) => listed.path && samePath(listed.path, target)
    );
    if (!skill || !skill.path) {
      this.output.appendLine(`Refused to remove ${target}: not a skill ${this.agentLabel} is reporting.`);
      return;
    }

    const folder = path.dirname(skill.path);
    const answer = await vscode.window.showWarningMessage(
      `Remove the "${skill.name}" skill?`,
      {
        modal: true,
        detail: `${folder}\n\nThe folder goes to the recycle bin, and ${this.agentLabel} stops offering the skill.`,
      },
      "Remove"
    );
    if (answer !== "Remove") return;

    try {
      await vscode.workspace.fs.delete(vscode.Uri.file(folder), {
        recursive: true,
        useTrash: true,
      });
      this.output.appendLine(`Removed the skill ${skill.name} (${folder}).`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      vscode.window.showErrorMessage(`Could not remove ${skill.name}: ${message}`);
    }
    /*
     * Nothing is posted either way. Kiro watches the folder and re-announced
     * about 700ms after a delete when this was measured, so the row leaves by
     * the same route it arrived — and on a failed delete it correctly stays,
     * because the skill is still there to report.
     */
  }

  /**
   * Fetch a skill someone else wrote, with progress and nothing hidden.
   *
   * This is the extension's only network request, so the rules live in
   * `skillFetch.ts` next to the tests that drive them: https only, the same
   * host across redirects, a size cap, and a refusal to write a web page to
   * disk as though it were a file. A failure is shown and answered with
   * `undefined` — the caller then does nothing at all, rather than falling
   * back to creating an empty skill the user did not ask for.
   */
  private async downloadSkill(link: string): Promise<{ text: string; url: string } | undefined> {
    const url = rawSkillUrl(link);
    if (!url) {
      vscode.window.showErrorMessage(skillUrlProblem(link) ?? "That link cannot be read as a file.");
      return undefined;
    }

    const result = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Fetching from ${hostOf(url)}…` },
      () => fetchSkillText(url, httpsGetText())
    );

    if ("error" in result) {
      this.output.appendLine(`Could not fetch ${url}: ${result.error}`);
      vscode.window.showErrorMessage(result.error);
      return undefined;
    }
    return result;
  }

  /**
   * Open the instructions box from the command palette.
   *
   * Focus first, then post: the panel may be closed or in another view
   * container, and a message to a webview that does not exist yet is dropped
   * in silence. The wait is the same one `sendFromEditor` already takes for
   * the same reason.
   */
  /**
   * Wait for the panel to be listening. A fixed delay raced the webview's
   * load: a message posted before its script ran was dropped, and a send
   * that marked the provider connected before `ready` arrived made the
   * blank-panel branch start a new session over the turn just sent.
   */
  private whenReady(timeoutMs = 5000): Promise<void> {
    if (this.view && this.webviewReady) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      this.readyWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  async editInstructions(): Promise<void> {
    this.focus();
    await this.whenReady();
    this.post({ type: "openInstructions" });
  }

  /**
   * Delete a memory file, once the user has said so.
   *
   * Two things make this safe enough to put in a menu. The path is checked
   * against the folders *now* rather than trusted from the message, so
   * neither a stale panel nor a crafted message can name a file that is not
   * memory. And it goes to the recycle bin rather than being unlinked, so the
   * answer to "I meant the other one" is not "it is gone" — a menu is a
   * careless place, and this row sits under two rows that merely open a file.
   */
  private async removeMemory(target: string): Promise<void> {
    if (!target) return;
    const files = await this.allMemory();
    if (!isListedMemory(target, files)) {
      this.output.appendLine(`Refused to remove ${target}: not a memory file.`);
      return;
    }

    const file = files.find((f) => samePath(f.path, target));
    const name = file?.label ?? target;
    const answer = await vscode.window.showWarningMessage(
      `Remove ${name} from ${this.agentLabel}'s memory?`,
      {
        modal: true,
        detail: `${target}\n\nIt goes to the recycle bin, and ${this.agentLabel} stops reading it from your next message.`,
      },
      "Remove"
    );
    if (answer !== "Remove") return;

    try {
      await vscode.workspace.fs.delete(vscode.Uri.file(target), { useTrash: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      vscode.window.showErrorMessage(`Could not remove ${name}: ${message}`);
    }
    // Posted either way: a failed delete must not leave the row gone from a
    // menu that has already redrawn without it.
    await this.postMemory();
  }

  /**
   * Open the memory file, making one from the template if there is none.
   *
   * Creating on click is the point: the folder does not exist in a fresh
   * project, and a row that opened nothing when there was nothing would be a
   * dead control precisely when it is most needed.
   */
  async openMemory(scope: MemoryTarget): Promise<void> {
    const root = this.workspaceCwd();
    if (scope !== "global" && !root) {
      vscode.window.showWarningMessage(
        "Open a folder first — project memory lives in .kiro/steering inside it."
      );
      return;
    }

    const target = vscode.Uri.file(targetPath(scope, root));
    let created = false;
    try {
      await vscode.workspace.fs.stat(target);
    } catch {
      // Missing, so write the starter. createDirectory is recursive and does
      // not mind a folder that is already there.
      try {
        await vscode.workspace.fs.createDirectory(
          vscode.Uri.file(memoryDir(targetScope(scope), root))
        );
        await vscode.workspace.fs.writeFile(target, Buffer.from(memoryTemplate(scope), "utf8"));
        created = true;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Could not create the memory file: ${message}`);
        return;
      }
    }

    /*
     * Hide it from git before it is ever shown to the user.
     *
     * Ordered this way on purpose: the window between creating a private file
     * and excluding it is a window in which `git add .` would commit the very
     * thing the row promised to keep back. The result is said out loud rather
     * than assumed — "no-repo" is an ordinary outcome (a folder that is not a
     * repository has nothing to commit to), but it is not privacy, and the
     * row must not go on to claim it is.
     */
    if (scope === "private") {
      const outcome = await this.excludeFromGit(target.fsPath);
      if (created) {
        if (outcome === "excluded") {
          vscode.window.showInformationMessage(
            "Private memory added to .git/info/exclude — it stays here but is never committed."
          );
        } else if (outcome === "no-repo") {
          vscode.window.showInformationMessage(
            "Private memory created. This folder is not a git repository, so there was nothing to exclude it from."
          );
        }
      }
    }

    await this.openPath(target.fsPath);
    // Creating one has just changed the count the menu is showing.
    await this.postMemory();
  }

  private requestPermissionInChat(request: {
    title: string;
    options: Array<{ id: string; label: string; kind: string }>;
    waiting: number;
  }): Promise<string | undefined> {
    if (!this.view) return Promise.resolve(undefined);
    const requestId = freshId();
    return new Promise((resolve) => {
      this.pendingPermissions.set(requestId, { resolve, request });
      this.post({ type: "permission", permission: { requestId, ...request } });
    });
  }

  /**
   * Ask again after the panel has been rebuilt.
   *
   * Moving the view destroys the webview, and the card with it. This used to
   * answer Kiro "cancelled" on the user's behalf and say so nowhere: the
   * action they were being asked about simply did not happen, and the panel
   * that came back showed no sign there had ever been a question. The request
   * is still open on Kiro's side, so the honest thing is to put it back.
   */
  private repostPermissions(): void {
    for (const [requestId, pending] of this.pendingPermissions) {
      this.post({ type: "permission", permission: { requestId, ...pending.request } });
    }
  }

  /**
   * The view has gone. Give it a moment to come back before answering for it.
   *
   * Nothing is scheduled when there is nothing outstanding, so the ordinary
   * case — closing a panel with no question on screen — starts no timer at
   * all.
   */
  private schedulePermissionCancel(): void {
    if (this.pendingPermissions.size === 0) return;
    this.keepPermissionsAlive();
    this.permissionGrace = setTimeout(() => {
      this.permissionGrace = undefined;
      if (this.pendingPermissions.size === 0) return;
      // Said out loud, because nobody is looking at a panel to be told.
      this.output.appendLine(
        `The chat panel closed with ${this.pendingPermissions.size} permission request(s) ` +
          `still open. Answering ${this.agentLabel} "cancelled" for them.`
      );
      this.cancelPendingPermissions();
    }, PERMISSION_GRACE_MS);
  }

  /** A view resolved, or we are tearing down for real. Call off the timer. */
  private keepPermissionsAlive(): void {
    if (!this.permissionGrace) return;
    clearTimeout(this.permissionGrace);
    this.permissionGrace = undefined;
  }

  /**
   * Answer everything still open with "cancelled".
   *
   * Every card is told, so none is left looking live. A card whose request has
   * gone is worse than no card: its buttons still work, and clicking one used
   * to report a decision that reached nobody.
   */
  private cancelPendingPermissions(): void {
    for (const [requestId, pending] of this.pendingPermissions) {
      pending.resolve(undefined);
      this.post({ type: "permissionSettled", requestId, ok: false });
    }
    this.pendingPermissions.clear();
  }

  focus(): void {
    void vscode.commands.executeCommand(`${ChatViewProvider.viewId}.focus`);
  }

  // ---- selection chip -------------------------------------------------

  /** Debounced: selection changes fire on every cursor move. */
  private refreshSelection(immediate = false): void {
    if (this.selectionTimer) clearTimeout(this.selectionTimer);
    const run = () => {
      this.selection = readSelection();
      this.post({
        type: "selection",
        selection: this.selection
          ? {
              relativePath: this.selection.relativePath,
              startLine: this.selection.startLine,
              endLine: this.selection.endLine,
              hasSelection: this.selection.hasSelection,
            }
          : undefined,
        // The file being looked at, shown as its own chip and sent with the
        // message so Kiro can open it — the way Copilot Chat behaves.
        activeFile: this.activeFile(),
      });
    };
    if (immediate) {
      run();
    } else {
      this.selectionTimer = setTimeout(run, 150);
    }
  }

  /**
   * The file the editor is showing, if it is one Kiro could open. Turned off
   * by `kiroChat.attachActiveFile`, and absent for untitled or virtual
   * documents, which have nothing on disk to attach.
   */
  private activeFile(): ActiveFile | undefined {
    const on = vscode.workspace
      .getConfiguration("kiroChat")
      .get<boolean>("attachActiveFile", true);
    if (!on) return undefined;
    if (!this.selection?.fsPath) return undefined;
    return { path: this.selection.fsPath, label: this.selection.relativePath };
  }

  // ---- attachments ----------------------------------------------------

  private async addAttachments(added: Attachment[]): Promise<void> {
    if (added.length === 0) return;
    for (const item of added) {
      if (!this.attachments.some((a) => a.id === item.id)) {
        this.attachments.push(item);
      }
    }
    this.postAttachments();
  }

  private addImageAttachment(name: string, data: string, mimeType: string): void {
    if (!data) return;
    if (!this.session.canSendImages) {
      vscode.window.showWarningMessage(
        `This version of ${this.agentLabel} does not accept images in chat.`
      );
      return;
    }
    this.attachments.push({
      id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      kind: "image",
      label: name,
      data,
      mimeType,
    });
    this.postAttachments();
  }

  private async attachImageFromDisk(): Promise<void> {
    const uris = await vscode.window.showOpenDialog({
      canSelectMany: true,
      canSelectFiles: true,
      openLabel: "Attach image",
      filters: { Images: ["png", "jpg", "jpeg", "gif", "webp"] },
    });
    for (const uri of uris ?? []) {
      const bytes = await vscode.workspace.fs.readFile(uri);
      const ext = uri.path.split(".").pop()?.toLowerCase() ?? "png";
      const mime = ext === "jpg" ? "image/jpeg" : `image/${ext}`;
      this.addImageAttachment(
        uri.path.split("/").pop() ?? "image",
        Buffer.from(bytes).toString("base64"),
        mime
      );
    }
  }

  /**
   * Something was dropped on the panel. The webview hands over every format
   * the drag carried, because which ones are filled in depends on where it
   * came from.
   *
   * A drop that yields nothing is logged with the formats that were on offer.
   * Without that there is no way to tell a drop that was not understood from
   * one that never reached the panel at all, and the difference decides
   * whether the fix is here or somewhere else entirely.
   */
  private async handleDrop(
    values: unknown[],
    types: unknown[] = [],
    fileCount = 0
  ): Promise<void> {
    const paths = parseDroppedPaths(values);
    this.output.appendLine(
      `Drop: ${paths.length} path(s) from ${values.length} value(s); ` +
        `formats offered: [${types.map(String).join(", ")}]; files: ${fileCount}`
    );

    if (paths.length === 0) {
      if (fileCount === 0 && types.length === 0) {
        this.output.appendLine(
          "The drop carried no data at all. If the panel highlighted as you " +
            "dragged, the drag reached it but VS Code offered nothing to read."
        );
      }
      return;
    }

    const uris = paths.map((p) => vscode.Uri.file(p));
    const added = await attachmentsFromUris(uris);
    await this.addAttachments(added);
    if (added.length > 0) {
      this.post({ type: "insertMentions", labels: added.map((a) => a.label) });
    } else {
      this.output.appendLine(
        `None of the dropped paths could be read: ${paths.join(", ")}`
      );
    }
  }

  /**
   * A data URI the webview can put in an <img>, or undefined to leave the
   * attachment as a text chip. The page's CSP already allows `data:` images.
   *
   * Very large images are skipped: the preview is rendered a few dozen pixels
   * wide, and pushing megabytes through postMessage to draw a thumbnail is not
   * a trade worth making.
   */
  private previewOf(attachment: Attachment): string | undefined {
    if (attachment.kind !== "image" || !attachment.data) return undefined;
    // base64 carries 3 bytes in every 4 characters.
    const bytes = Math.floor((attachment.data.length * 3) / 4);
    if (bytes > MAX_PREVIEW_BYTES) return undefined;
    return `data:${attachment.mimeType ?? "image/png"};base64,${attachment.data}`;
  }

  private postAttachments(): void {
    this.post({
      type: "attachments",
      attachments: this.attachments.map((a) => ({
        id: a.id,
        kind: a.kind,
        label: a.label,
        path: a.path,
        // Already sent with an earlier message. The chip row uses it to
        // decide whether a blank composer has anything new to say.
        carried: a.carried === true,
        preview: this.previewOf(a),
      })),
    });
  }

  private async openPath(fsPath: string): Promise<void> {
    if (!fsPath) return;
    try {
      const uri = vscode.Uri.file(fsPath);
      const stat = await vscode.workspace.fs.stat(uri);
      if ((stat.type & vscode.FileType.Directory) !== 0) {
        await vscode.commands.executeCommand("revealInExplorer", uri);
      } else {
        await vscode.window.showTextDocument(uri, { preview: true });
      }
    } catch {
      vscode.window.showWarningMessage("That file could not be opened.");
    }
  }

  // ---- sending --------------------------------------------------------

  async send(
    text: string,
    includeSelection: boolean,
    includeActiveFile = true,
    modeValue: unknown = "default"
  ): Promise<void> {
    if (this.restoringCheckpoint) return;
    const trimmed = text.trim();
    // Same rule the composer applies: chips that have already gone are not on
    // their own a message. A command reaching here always brings text.
    if (!trimmed && !this.attachments.some((a) => a.carried !== true)) return;

    /*
     * Refused before the bubble is posted, not after.
     *
     * The webview disables Send while a turn runs, but a command does not go
     * through the webview at all — kiroChat.explainSelection lands here
     * directly, as does anything else calling sendFromEditor. Checking here
     * rather than letting KiroSession throw means a refused message leaves no
     * orphan bubble in the transcript, and the user's text is still theirs.
     */
    if (this.session.currentStatus === "busy") {
      vscode.window.showWarningMessage(
        `${this.agentLabel} is still working on the last message. Wait for it to finish.`
      );
      return;
    }

    /*
     * The agent went away under an existing chat. Starting afresh would answer
     * this message from a session with no memory of the conversation on
     * screen, and stamp that session's id on the chat's record. Reopen the
     * chat's own session first; if that fails, say so before carrying on.
     */
    if (this.session.currentStatus === "stopped" && this.transcript.length > 0) {
      const previous =
        this.chatSessionId ??
        this.pendingChat?.sessionId ??
        this.allChats().find((r) => r.id === this.chatId)?.sessionId;
      if (previous) {
        try {
          await this.session.loadSession(
            previous,
            creditsSpentIn(this.transcript, this.transcriptTruncated)
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          this.post({
            type: "error",
            text: `${this.agentLabel} could not resume this conversation (${message}). It is answering from a new session without the earlier messages.`,
          });
        }
      }
    }

    this.selection = readSelection();
    // The file on screen goes along too, unless the user dismissed its chip.
    // A file already attached by hand wins, so nothing is sent twice.
    const attached = attachmentsForMessage(
      [...this.attachments],
      this.activeFile(),
      includeActiveFile
    ) as Attachment[];

    const mode = chatMode(modeValue);
    this.post({
      type: "userMessage",
      text: trimmed,
      mode: mode.id,
      modeLabel: mode.label,
      // The preview goes with the sent message too, so the transcript shows
      // the picture you sent rather than its filename.
      attachments: attached.map((a) => ({
        kind: a.kind,
        label: a.label,
        // Which chip may step aside for the selection tag. Only the automatic
        // one may: a file attached by hand is a separate thing the user did,
        // and hiding it under a range they happen to have highlighted loses
        // the only record that it went.
        source: a.source ?? "user",
        preview: this.previewOf(a),
      })),
      selection:
        includeSelection && this.selection?.hasSelection
          ? `${this.selection.relativePath}:${this.selection.startLine}-${this.selection.endLine}`
          : undefined,
    });

    /*
     * Standing instructions wrap the workflow block, never split it.
     *
     * `applyChatMode`'s block ends "The user's request follows", so anything
     * inserted between it and the message makes that sentence untrue. Applied
     * outside, the workflow still sits against the request it introduces.
     */
    const blocks = applyInstructions(
      applyChatMode(
        buildBlocks(trimmed, attached, this.selection, includeSelection, this.session.agentId),
        mode
      ),
      vscode.workspace.getConfiguration("kiroChat").get<string>("instructions", "")
    );

    /*
     * Files and folders stay attached; an image does not.
     *
     * Clearing the whole row after every message meant "add another file to
     * the context" was only ever true for one message: the second message
     * carried strictly less than the first, the automatic file chip came back
     * on its own so the row still looked populated, and nothing anywhere said
     * the rest had gone. A file reference costs a path — keeping it is what
     * the chip already implies. An image is the opposite: its base64 rides in
     * the prompt itself, so a sticky one would re-send megabytes every turn
     * for a picture Kiro has already been shown. Remove one with its ×, or
     * clear the row from the chip bar.
     */
    this.attachments = this.attachments
      .filter((a) => a.kind !== "image")
      // Marked as carried so an empty box cannot send them a second time on
      // its own. Enter on a blank composer used to be a no-op; with the row
      // still full it would start a real turn, which costs credits and runs
      // Kiro against a message the user never wrote. Attaching something new
      // clears the mark, because "look at this" with no words is a real thing
      // to send — once.
      .map((a) => ({ ...a, carried: true }));
    this.postAttachments();

    this.everConnected = true;
    try {
      await this.session.send(blocks, { readOnly: mode.readOnly === true });
    } catch (err) {
      // A turn reports its own failures through onError. The only thing that
      // reaches here is one refused before it started — a race with the guard
      // above — and the transcript is already showing a bubble for it, so the
      // turn has to be ended rather than left spinning.
      const message = err instanceof Error ? err.message : String(err);
      this.post({ type: "error", text: message });
      this.post({ type: "turnEnd", reason: "error" });
    }
  }

  async sendFromEditor(text: string): Promise<void> {
    this.focus();
    await this.whenReady();
    await this.send(text, true);
  }

  stop(): void {
    // Abandoning the turn abandons every question it was still asking. Both
    // the Stop button and the `kiroChat.stop` command land here so they cannot
    // disagree about that.
    this.cancelPendingPermissions();
    this.session.cancel();
  }

  async newSession(options: { restart?: boolean } = {}): Promise<void> {
    if (this.restoringCheckpoint) return;
    this.cancelPendingPermissions();
    // Keep what is on screen before it is thrown away. This used to lose the
    // conversation outright.
    this.beginFreshChat();

    this.attachments = [];
    this.post({ type: "cleared" });
    this.postAttachments();
    await this.session.newSession(options);
  }

  async addFilesFromCommand(uris: vscode.Uri[]): Promise<void> {
    this.focus();
    await this.addAttachments(await attachmentsFromUris(uris));
  }

  dispose(): void {
    if (this.selectionTimer) clearTimeout(this.selectionTimer);
    // A debounced save must not be lost to the window closing.
    this.flushChats();
    // No waiting to see here: this is the real teardown, and a timer left
    // running would outlive the thing it was going to act on.
    this.keepPermissionsAlive();
    this.cancelPendingPermissions();
    for (const w of this.watchers) w.dispose();
    this.setup.stop();
    this.session.dispose();
  }

  // ---- models and usage ------------------------------------------------

  async changeModel(modelId: string): Promise<void> {
    if (!modelId) return;
    try {
      await this.session.setModel(modelId);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      vscode.window.showWarningMessage(`Could not switch model: ${message}`);
      this.postModels();
    }
  }

  /** No segment marks itself chosen, so a failure only has to redraw the truth. */
  private async changeEffort(level: string): Promise<void> {
    if (!level) return;
    try {
      await this.session.setEffort(level, true);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      vscode.window.showWarningMessage(`Could not change effort: ${message}`);
      this.postModels();
    }
  }

  private postModels(): void {
    const state = this.session.getModels();
    this.post({
      type: "models",
      models: state.models,
      currentModelId: state.currentModelId,
      effort: state.effort,
    });
  }

  async pickModel(): Promise<void> {
    const { models, currentModelId } = this.session.getModels();
    if (models.length === 0) {
      vscode.window.showInformationMessage(
        `No models to choose from yet. Open the ${this.agentLabel} chat panel first so it can connect.`
      );
      return;
    }
    const picked = await vscode.window.showQuickPick(
      models.map((m) => ({
        label: m.name,
        description:
          [
            m.modelId === currentModelId ? "current" : "",
            m.creditRate ? `${m.creditRate} credits` : "",
            m.contextWindow ?? "",
          ]
            .filter(Boolean)
            .join("  ·  ") || undefined,
        detail: m.description,
        modelId: m.modelId,
      })),
      { title: `Pick a model for ${this.agentLabel}`, placeHolder: `Which model should ${this.agentLabel} use?` }
    );
    if (picked) await this.changeModel(picked.modelId);
  }

  /**
   * Hand the composer Kiro's command list.
   *
   * The *whole* list, with two flags, not just the offerable part. Sending
   * only what the menu shows meant the composer could not recognise `/quit` at
   * all — so it fell through to the message path and sent the word "/quit" to
   * the model as a prompt the user never wrote. `/help` advertises those
   * commands, so someone will type one; the panel has to be able to say why it
   * will not run rather than quietly turning it into a question.
   */
  private postCommands(commands: SlashCommand[]): void {
    const offered = new Set(offerable(commands).map((c) => c.name));
    this.post({
      type: "commands",
      commands: commands.map((command) => ({
        ...command,
        offered: offered.has(command.name),
        runnable: isRunnable(command),
        reason: isRunnable(command) ? "" : reasonNotOffered(command.name),
      })),
    });
  }

  /**
   * Run one of the panel's slash commands on the user's behalf.
   *
   * The result goes into the transcript as its own entry rather than as an
   * agent message: nobody asked Kiro a question, and a `/usage` table sitting
   * in a reply bubble reads as something the model said.
   */
  private async runSlashCommand(name: string, value: string): Promise<void> {
    // The v3 engine has no way to forget a conversation in place, and starting
    // a new chat is what the user was after: an empty panel Kiro remembers
    // nothing about.
    if (name === "clear") {
      await this.newSession();
      return;
    }
    const label = value ? `/${name} ${value}` : `/${name}`;
    this.post({ type: "commandRunning", label });
    /*
     * `/compact` runs a model over the conversation, so its card spins until
     * the request answers. It is one request now, so the card closes on that
     * answer rather than having to infer the finish from a later reading.
     */
    if (name === "compact") {
      this.post({ type: "commandProgress", label, text: "Compacting the conversation…" });
    }
    const finish = (ok: boolean, text: string) =>
      this.post(
        name === "compact"
          ? { type: "commandDone", label, text }
          : { type: "commandResult", label, ok, text }
      );
    try {
      const result = await this.session.runCommand(name, value ? { value } : {});
      this.output.appendLine(
        `${label} answered: ${JSON.stringify(result.data ?? result.text).slice(0, 400)}`
      );
      /*
       * Only the percentage is taken. `readMeter` would also read a credit
       * figure, and a command's own cost is not this conversation's spend.
       * Not over a reopened chat's saved figure, which is the better number.
       */
      const percent = readMeter(result.data).contextPercent;
      if (percent !== undefined && !this.session.showsSavedContext) {
        this.post({
          type: "usage",
          usage: this.session.mergeUsage({ contextPercent: percent }),
        });
      }
      finish(result.ok, describeCommandResult(name, result));
    } catch (error) {
      finish(false, error instanceof Error ? error.message : String(error));
    }
  }

  /** Offer the turns `/rewind` can go back to. */
  private async offerRewind(): Promise<void> {
    if (this.session.currentStatus !== "ready" || this.restoringCheckpoint) return;
    if (this.chatSessionId && this.chatSessionId !== this.session.currentSessionId) return;
    this.post({ type: "commandRunning", label: "/rewind" });
    try {
      const turns = await this.session.rewindTurns();
      this.post({ type: "rewindTurns", turns });
    } catch (error) {
      this.post({
        type: "commandResult",
        label: "/rewind",
        ok: false,
        text: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * Go back to a turn, and take the panel's own bookkeeping with it.
   *
   * Kiro forks rather than truncating, so the conversation the user is in
   * afterwards has a *different* session id. `chatSessionId` has to move with
   * it or reopening this chat later would resume the un-rewound original —
   * the same wrong-session bug `openChat` guards against from the other end.
   */
  /**
   * Restore from the control under a message: keep that question and remove
   * the `later` chats after it.
   *
   * The message is found by counting from the newest, not from the oldest,
   * because a stored transcript may hold only the tail of a long chat while
   * Kiro's list holds all of it — "how many later chats go" is the same
   * number in both, and "which chat is this from the start" is not. The
   * chosen turn is then resolved against Kiro's live list, as the picker's
   * route already does. A modal confirmation stands in for the picker's
   * preview, since this control is one click on hover.
   */
  private async restoreToMessage(later: number): Promise<void> {
    if (!Number.isInteger(later) || later <= 0) return;
    if (this.restoringCheckpoint || this.session.currentStatus !== "ready") {
      vscode.window.showWarningMessage(
        `Wait for ${this.agentLabel} to finish the current reply before restoring a checkpoint.`
      );
      return;
    }
    if (this.chatSessionId && this.chatSessionId !== this.session.currentSessionId) {
      vscode.window.showWarningMessage(
        "This chat is read-only, so it has no checkpoints to restore."
      );
      return;
    }
    let turns;
    try {
      turns = await this.session.rewindTurns();
    } catch (error) {
      vscode.window.showWarningMessage(
        `${this.agentLabel} could not list its checkpoints: ${error instanceof Error ? error.message : String(error)}`
      );
      return;
    }
    const turn = turns[later];
    if (!turn) {
      vscode.window.showWarningMessage(
        `That message is no longer one of ${this.agentLabel}'s checkpoints. Use Restore Checkpoint to pick one.`
      );
      return;
    }
    const answer = await vscode.window.showWarningMessage(
      later === 1
        ? `Restore to this message? The chat after it is removed from this conversation and ${this.agentLabel}'s context.`
        : `Restore to this message? The ${later} chats after it are removed from this conversation and ${this.agentLabel}'s context.`,
      { modal: true, detail: "File edits stay as they are." },
      "Restore"
    );
    if (answer !== "Restore") return;
    await this.rewindTo(turn.logIndex, turnsKeptByRewind(turns.length, later));
  }

  private async rewindTo(logIndex: number, keptTurns: number): Promise<void> {
    if (this.restoringCheckpoint || this.session.currentStatus !== "ready") return;
    if (this.chatSessionId && this.chatSessionId !== this.session.currentSessionId) return;
    this.restoringCheckpoint = true;
    this.post({ type: "commandRunning", label: "/rewind" });
    try {
      // Resolve against the live log; old picker cards and client counts are not authoritative.
      const turns = await this.session.rewindTurns();
      const index = turns.findIndex((turn) => turn.logIndex === logIndex);
      if (index < 0) throw new Error("This checkpoint is no longer available. Open Restore checkpoint again.");
      keptTurns = turnsKeptByRewind(turns.length, index);
      // Trimmed first, so the fork carries on from what its kept turns cost.
      const kept = removeLatestTurns(this.transcript, index);
      const forked = await this.session.rewindTo(
        logIndex,
        creditsSpentIn(kept, this.transcriptTruncated)
      );
      this.chatSessionId = forked;
      this.transcript = kept;
      this.saveCurrentChat(true);
      this.flushChats();
      this.post({ type: "rewound", keptTurns, history: this.transcript });
    } catch (error) {
      this.post({
        type: "commandResult",
        label: "/rewind",
        ok: false,
        text: error instanceof Error ? error.message : String(error),
      });
    } finally {
      this.restoringCheckpoint = false;
    }
  }

  /**
   * Ask Kiro's own /usage command for the account picture. ACP only reports
   * this session's context and credits, so the command is the only way to see
   * the plan cap and reset date.
   */
  async refreshUsage(): Promise<void> {
    this.post({ type: "usageReportLoading" });
    try {
      const result = await this.session.runCommand("usage");
      this.output.appendLine(
        `usage answered: ${JSON.stringify(result.data ?? result.text)}`
      );

      // Qoder's rows are its own labels, read off its usage screen, and are
      // drawn as they are rather than forced into Kiro's three figures.
      const qoder = (result.data as any)?.qoder;
      if (qoder) {
        const account: Record<string, string> = {};
        if (qoder.planName) account.planName = qoder.planName;
        if (qoder.expiresOn) account.accountResetsOn = qoder.expiresOn;
        if (Object.keys(account).length > 0) {
          this.post({ type: "usage", usage: this.session.mergeUsage(account) });
        }
        this.post({ type: "usageReport", ok: true, text: result.text, rows: qoder.rows });
        return;
      }

      // Kiro answers with structured data. Older builds only print prose, so
      // fall back to reading that rather than showing nothing.
      const account = result.data
        ? readUsageCommand(result.data)
        : parseAccountUsage(result.text);

      // What we can read goes onto the strip and under the model list, so the
      // numbers stay visible once this card has scrolled by.
      if (Object.keys(account).length > 0) {
        this.post({ type: "usage", usage: this.session.mergeUsage(account) });
      } else {
        this.output.appendLine("No plan credit figures found in the usage answer.");
      }

      const report = formatUsageReport(result.data, result.text);
      if (!report) {
        this.post({
          type: "usageReport",
          ok: false,
          text: "Kiro answered the usage command with nothing at all.",
        });
        return;
      }

      this.post({ type: "usageReport", text: report, ok: result.ok });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.output.appendLine(`usage failed: ${message}`);
      this.post({
        type: "usageReport",
        ok: false,
        text:
          this.session.agentId === "kiro"
            ? `Kiro would not report account usage: ${message}\n\n` +
              "Run `kiro-cli` in a terminal and type `/usage` to see your plan's credit total " +
              "and reset date. Kiro Chat: Show Log has the full exchange."
            : `${message} Kiro Chat: Show Log has the details.`,
      });
    }
  }

  /**
   * Ask Kiro what is actually in its context.
   *
   * Unlike `refreshUsage` this is answered locally and instantly — no billing
   * call, no model — so the panel may ask every time it opens rather than
   * hiding it behind a button. It is still a command, so it cannot run while a
   * turn is in flight; that refusal is reported rather than swallowed, because
   * a panel showing last turn's numbers as though they were current is the
   * kind of quiet lie this codebase keeps paying for.
   */
  async refreshContext(): Promise<void> {
    this.post({ type: "contextLoading" });
    try {
      const result = await this.session.runCommand("context");
      const breakdown = readContextCommand(result.data);
      if (!breakdown) {
        this.output.appendLine(
          `context answered without a breakdown: ${JSON.stringify(result.data ?? result.text)}`
        );
        this.post({ type: "contextBreakdown", ok: false, detail: `${this.agentLabel} reported no breakdown.` });
        return;
      }
      // The percentage off a command result is the one figure worth folding
      // into the strip. A command's own cost is not the conversation's spend,
      // so no credit figure is ever taken from here.
      // Not over a reopened chat's saved figure: on a chat that has not made a
      // request in this panel, `/context` is the same text-based estimate the
      // load sends — 4.88% against a real 9.06% — and folding it in would drop
      // the strip every time the panel was opened.
      if (breakdown.percent !== undefined && !this.session.showsSavedContext) {
        this.post({ type: "usage", usage: this.session.mergeUsage({ contextPercent: breakdown.percent }) });
      }
      this.post({ type: "contextBreakdown", ok: true, breakdown });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.output.appendLine(`context failed: ${message}`);
      this.post({ type: "contextBreakdown", ok: false, detail: message });
    }
  }

  // ---- setup helpers ---------------------------------------------------

  /** The agent the settings name now, which is what the next start will use. */
  private configuredAgent(): AgentId {
    return agentIdOf(vscode.workspace.getConfiguration("kiroChat").get<string>("agent", "kiro"));
  }

  /** What the panel calls the agent: the one configured, which the next start uses. */
  private get agentLabel(): string {
    return this.setupProfile().label;
  }

  /** The setup screen is always about the agent that is configured. */
  private setupProfile() {
    return agentProfile(this.configuredAgent());
  }

  private async switchAgent(): Promise<void> {
    const label = this.setupProfile().label;
    this.output.appendLine(`Switching to ${label}.`);
    // A setup screen for the old agent describes nothing any more.
    this.setup.stop();
    this.setupActive = false;
    this.everConnected = false;
    try {
      await this.newSession({ restart: true });
    } catch (err) {
      this.output.appendLine(`Could not start ${label}: ${String(err)}`);
    }
  }

  private async retryRefusedTurn(): Promise<void> {
    let problem = "That message can no longer be sent again. Please type it once more.";
    try {
      if (await this.session.retryRefusedTurn()) return;
    } catch (err) {
      problem = err instanceof Error ? err.message : String(err);
    }
    this.post({ type: "error", text: problem });
    this.post({ type: "turnEnd", reason: "error" });
  }

  /** Typed and left for the user to run, like install and sign-in. */
  private offerCliUpdate(version?: string): void {
    const what = version ? `Kiro CLI ${version} is available.` : "A newer Kiro CLI is available.";
    void vscode.window.showInformationMessage(what, "Update", "Not now").then((choice) => {
      if (choice === "Update") this.runInTerminal("kiro-cli update");
    });
  }

  /** Once per file and reason: Kiro repeats this every time it starts. */
  private warnAboutAgent(problem: AgentConfigError): void {
    const { fresh, seen } = rememberAgentWarning(
      this.store.get(AGENT_WARNINGS_KEY),
      agentWarningKey(problem)
    );
    if (!fresh) return;
    void this.store.update(AGENT_WARNINGS_KEY, seen);
    void vscode.window
      .showWarningMessage(
        `Kiro could not load the agent "${problem.name}", so it is unavailable. ${problem.reason}`,
        "Open file"
      )
      .then((choice) => {
        if (choice) void vscode.commands.executeCommand("vscode.open", vscode.Uri.file(problem.path));
      });
  }

  private runInTerminal(command: string, name = `${this.agentLabel} setup`): void {
    const terminal = vscode.window.createTerminal({
      name,
      shellPath: "powershell.exe",
    });
    terminal.show();
    terminal.sendText(command, false);
  }

  private html(webview: vscode.Webview): string {
    const media = (file: string) =>
      webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "media", file));
    const n = nonce();

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy"
  content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${n}'; img-src ${webview.cspSource} data:;" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<link rel="stylesheet" href="${media("chat.css")}" />
<title>Kiro Chat</title>
</head>
<body>
  <!--
    One row, not two. The connection state sits on the left and the context
    reading is a chip on the right, carrying its own short meter: it was a
    full-width row with its own border, spending the whole panel on a bar to
    show one small number. A chip also looks like the button it is.
  -->
  <div class="topbar">
    <div id="status" class="status" data-state="stopped">Not connected</div>
    <!--
      Shown only while the panel's zoom is not 100%, the way VS Code's own
      window-zoom indicator is: it says the text is not its usual size and is
      the way back.
    -->
    <button type="button" id="zoom-reset" class="zoom-reset" hidden></button>
    <button type="button" id="usage-bar" class="usage-bar" hidden aria-expanded="false"
      title="Context and credits. Click for details.">
      <span class="usage-track" aria-hidden="true"><span id="usage-fill" class="usage-fill"></span></span>
      <span id="usage-text" class="usage-text"></span>
      <span id="usage-credits" class="usage-credits" hidden></span>
    </button>
    <div id="usage-panel" class="usage-panel" hidden></div>
  </div>

  <div id="messages" class="messages" role="log" aria-live="polite">
    <div class="empty">
      <p>Ask Kiro about your code.</p>
      <p class="hint">Enter sends, Shift+Enter starts a new line. Hold Shift and drag files here to attach them, or paste a screenshot.</p>
    </div>
  </div>

  <div id="dropzone" class="dropzone" hidden><span>Drop anywhere here to attach</span></div>

  <!--
    The dock: the question, the decision and the message box, floating over the
    conversation rather than standing in a band beneath it.

    It used to be three more rows of the page's flex column, so the composer
    took its height out of the transcript permanently and a border ruled the
    panel into two sections. In a sidebar three inches wide that is a lot of
    reading space spent on something that is mostly empty, and it made the box
    read as a separate tool rather than as the end of the conversation.

    Absolutely positioned instead, so the messages keep the full height and
    scroll underneath. Nothing here may scroll away, which is why all three are
    in one overlay and not in the transcript — the reasoning each of them
    already had, now paid for out of the panel's z-order rather than its
    height. Pointer events are off on the dock and back on for its children,
    so the empty space around the box scrolls the conversation behind it.
  -->
  <div class="dock">
    <!--
      Outside the composer, not inside it.

      These two ask for a decision about what Kiro has done; the composer is
      where you say what it should do next. Sitting inside its box they read as
      part of the message control — a toolbar attached to the thing you type in
      — when they are the last word of the turn above. They keep their place
      between the transcript and the composer, where they cannot scroll away.
    -->
    <div id="permission-bar" class="permission-bar" hidden></div>
    <div id="change-bar" class="change-bar" hidden></div>

    <form id="composer" class="composer">
      <!--
        The instructions box: a panel over the transcript rather than a row in
        the menu, because the menu scrolls and closes on a click and a textarea
        inside it would fight both. Anchored on .composer, not .mode-wrap, so it
        spans the panel instead of the width of one small button.
      -->
      <div id="instructions-panel" class="instructions-panel" hidden>
        <label class="instructions-label" for="instructions-text">Instructions</label>
        <div class="instructions-note">Added to the front of every message.</div>
        <textarea id="instructions-text" class="instructions-text" rows="6" spellcheck="false" placeholder="Always reply in Bahasa Malaysia.&#10;Use tabs, never spaces.&#10;Write the test before the fix."></textarea>
        <div class="instructions-foot">
          <span id="instructions-count" class="instructions-count"></span>
          <span class="spacer"></span>
          <button type="button" id="instructions-cancel" class="instructions-cancel">Cancel</button>
          <button type="button" id="instructions-save" class="primary">Save</button>
        </div>
      </div>
      <!--
        Kiro's own slash commands. Anchored on .composer for the same reason the
        instructions box is: a menu as wide as one control is too narrow to read
        a command and its description in, and this list is both.

        This one *does* declare a role, unlike the mode and model menus. Their
        reasoning was that a container role promises arrow-key navigation they do
        not implement, and that they hold a mixture no single role admits. Both
        are the other way round here: the list is nothing but commands, and the
        arrows really do move a highlight while focus stays in the textarea —
        which is exactly the state a screen reader is told nothing about without
        aria-activedescendant. Declaring listbox here is describing what the
        code does, not claiming what it does not.

        No backticks in this comment, and none anywhere in this page: the whole
        document is a TypeScript template literal, so one would end it.
      -->
      <div id="slash-menu" class="popup slash-menu" role="listbox" aria-label="Kiro commands" hidden></div>
      <div id="chips" class="chips" hidden></div>

      <!--
        aria-autocomplete, aria-controls and aria-activedescendant, and no
        aria-expanded: the textbox role does not support that state, and the only
        way to make it valid is role="combobox" on this element. That is the
        wrong trade. The box is a multi-line message composer every second of the
        session and a command picker for the moment a menu is open; overriding
        its role would have it announce as a combobox, and lose "multi-line",
        throughout. What a reader actually needs is which row is current, and
        aria-activedescendant carries that on a textbox legally — appearing when
        the list opens and going when it closes.
      -->
      <!--
        The wrapper exists for one reason: a border cannot hold a gradient that
        moves, so the travelling light is painted on a layer behind the box and
        the textarea's own background masks all but its edge. Nothing else hangs
        off it.
      -->
      <!--
        One surface, not two.

        The box and its controls were two blocks: a bordered textarea with an
        unbordered row of buttons floating underneath it. The row read as part
        of the panel rather than as part of the message being written, and two
        edges at two widths made the foot of the panel look like an accident.
        The border, the background and the focus ring now belong to one shell
        holding both, and the textarea gives up all three.

        The wrapper outside it still exists for the one reason it always did: a
        border cannot hold a gradient that moves, so the travelling light is
        painted on a layer behind the shell, and the shell's own background is
        what masks everything but the edge that spills past it.
      -->
      <div class="input-wrap">
        <div class="input-shell">
          <textarea id="input" rows="2" placeholder="Ask Kiro&#8230;" aria-autocomplete="list" aria-controls="slash-menu"></textarea>

          <div class="composer-row">
            <div class="attach-wrap">
              <button type="button" id="attach" class="icon" title="Attach files, folders or an image" aria-label="Attach files, folders or an image" aria-haspopup="true" aria-expanded="false">
                <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M8.5 3a.5.5 0 0 0-1 0v4.5H3a.5.5 0 0 0 0 1h4.5V13a.5.5 0 0 0 1 0V8.5H13a.5.5 0 0 0 0-1H8.5V3Z"/></svg>
              </button>
              <div id="attach-menu" class="popup" hidden>
                <button type="button" data-act="attachFiles">Files from this project</button>
                <button type="button" data-act="attachFolders">A folder</button>
                <button type="button" data-act="attachImage">An image</button>
              </div>
            </div>
            <div class="mode-wrap">
              <button type="button" id="mode-btn" class="mode-btn" title="Workflow" aria-haspopup="true" aria-expanded="false">
                <svg class="btn-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M2 4.5A.5.5 0 0 1 2.5 4h5a.5.5 0 0 1 0 1h-5a.5.5 0 0 1-.5-.5Zm0 3.5a.5.5 0 0 1 .5-.5h11a.5.5 0 0 1 0 1h-11A.5.5 0 0 1 2 8Zm0 3.5a.5.5 0 0 1 .5-.5h8a.5.5 0 0 1 0 1h-8a.5.5 0 0 1-.5-.5Z"/></svg>
                <span id="mode-label">Default</span>
              </button>
              <!--
                No container role, deliberately. This holds group headings, notes,
                one-of rows, switches and a file row carrying two buttons, and there
                is no ARIA container that admits that mixture: a listbox takes only
                options, and it said "listbox" while holding none of the above.
                Every role that would fit — listbox, menu, radiogroup — also promises
                arrow-key navigation this does not implement, and declaring one puts
                a screen reader into a mode where Tab stops working, which is the
                navigation that does. A plain container of real <button>s announces
                each control correctly and keeps the keyboard behaviour the code
                actually has. Claiming a state we are not in is the mistake this
                codebase keeps paying for elsewhere.
              -->
              <div id="mode-menu" class="mode-menu" hidden></div>
            </div>
            <div class="model-wrap">
              <button type="button" id="model-btn" class="model-btn" title="Model" aria-haspopup="true" aria-expanded="false" disabled>
                <svg class="btn-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M6 1.5a.5.5 0 0 1 1 0V3h2V1.5a.5.5 0 0 1 1 0V3h.5A1.5 1.5 0 0 1 12 4.5V5h1.5a.5.5 0 0 1 0 1H12v2h1.5a.5.5 0 0 1 0 1H12v.5a1.5 1.5 0 0 1-1.5 1.5H10v1.5a.5.5 0 0 1-1 0V11H7v1.5a.5.5 0 0 1-1 0V11h-.5A1.5 1.5 0 0 1 4 9.5V9H2.5a.5.5 0 0 1 0-1H4V6H2.5a.5.5 0 0 1 0-1H4v-.5A1.5 1.5 0 0 1 5.5 3H6V1.5ZM5 4.5v5a.5.5 0 0 0 .5.5h5a.5.5 0 0 0 .5-.5v-5a.5.5 0 0 0-.5-.5h-5a.5.5 0 0 0-.5.5Z"/></svg>
                <span id="model-label">Default model</span>
              </button>
              <!-- Same reasoning, and it was worse here: this one holds an empty-state
                   note and a footer with a "Check account usage" *button* inside it,
                   none of which a listbox may contain. -->
              <div id="model-menu" class="model-menu" hidden></div>
            </div>
            <span class="spacer"></span>
            <button type="button" id="stop" class="icon danger" hidden title="Stop this reply" aria-label="Stop this reply">
              <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><rect x="4" y="4" width="8" height="8" rx="1.5"/></svg>
            </button>
            <button type="submit" id="send" class="icon primary" title="Send" aria-label="Send">
              <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M2 8a.75.75 0 0 1 .75-.75h8.19L7.72 4.03a.75.75 0 0 1 1.06-1.06l4.5 4.5a.75.75 0 0 1 0 1.06l-4.5 4.5a.75.75 0 1 1-1.06-1.06l3.22-3.22H2.75A.75.75 0 0 1 2 8Z"/></svg>
            </button>
          </div>
        </div>
      </div>
    </form>
  </div>


  <script nonce="${n}" src="${media("chat.js")}"></script>
</body>
</html>`;
  }
}
