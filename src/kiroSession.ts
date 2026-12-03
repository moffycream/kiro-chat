import * as vscode from "vscode";
import * as os from "node:os";
import * as path from "node:path";
import * as fsSync from "node:fs";
import * as fs from "node:fs/promises";
import { spawn } from "node:child_process";
import { AcpClient, needsShell, quote } from "./acpClient";
import { ActiveReviewInfo, ChangeReviewer } from "./changeReviewer";
import { isReadOnlyTool, isShellRequest, isWriteLikeTool } from "./writeTools";
import { changedSinceBaseline, describeChange, TurnChange } from "./turnChanges";
import { TurnDiffView } from "./turnDiff";
import { AgentId, AgentProfile, agentArgs, agentIdOf, agentProfile, findAgent } from "./agents";
import { isInsideAnyRoot, isInsideRoot } from "./workspacePaths";
import { isStaleLock, lockedPidFrom, parseSessionLock, sessionLockPath } from "./sessionLocks";
import { savedContextPercent } from "./savedContext";
import { lookupProcess } from "./processFacts";
import {
  describeStartupFailure,
  KIRO_TOO_OLD,
  looksLikeSignIn,
  needsNewerKiro,
} from "./startupError";
import { isExpiredToken, retryExpiredToken } from "./tokenRetry";
import { CLI_UPDATE_KEY, CliUpdate, runUpdateCheck, updateCheckDue } from "./cliUpdate";
import { AgentConfigError, readAgentConfigError } from "./agentConfig";
import { KiroSkill, readProgressiveContext } from "./progressiveContext";
import { formatToolValue, ToolValue } from "./toolDetails";
import { EffortState, readSessionConfig, SessionConfig } from "./configOptions";
import { fetchAccountUsage } from "./accountUsage";
import { fetchQoderUsage, qoderUsageFromInfo, QoderUsage } from "./qoderUsage";
import { QoderSdkClient } from "./qoderSdkClient";
import { pathToFileURL } from "node:url";

/**
 * The bundled SDK is an ES module and this file compiles to CommonJS, where
 * tsc rewrites `import()` into `require()` — which cannot load it on the
 * Node an older VS Code carries. Going through `Function` keeps it a real
 * dynamic import. `scripts/bundle-qoder-sdk.js` writes the file.
 */
const importModule = new Function("specifier", "return import(specifier)") as (s: string) => Promise<any>;
function loadQoderSdk(): Promise<any> {
  return importModule(pathToFileURL(path.join(__dirname, "vendor", "qoder-agent-sdk.mjs")).href);
}
import { LaunchInputs, launchInputsChanged, snapshotLaunchInputs } from "./launchInputs";
import {
  DeleteOutcome,
  deleteSessionArgs,
  emptyLongEnough,
  forgetUnused,
  isEmptySession,
  isSessionId,
  isV3Session,
  MAX_PER_SWEEP,
  readDeleteOutcome,
  rememberUnused,
  UNUSED_SESSIONS_KEY,
} from "./unusedSessions";
import { PANEL_COMMANDS, RewindTurn, SlashCommand } from "./slashCommands";
import {
  formatCredits,
  formatUsageReport,
  parseAccountUsage,
  clearSessionUsage,
  MeterReading,
  readMeter,
  readSessionInfo,
  readUsageCommand,
  readContextCommand,
  ContextBreakdown,
  UsageInfo,
} from "./usage";

export { formatUsageReport, parseAccountUsage, readUsageCommand, UsageInfo };
export { readContextCommand, ContextBreakdown };
export { EffortState, RewindTurn, SlashCommand };

/** What one of Kiro's own commands answered. */
export interface CommandResult {
  ok: boolean;
  /** The structured payload, when the command has one. */
  data?: any;
  /** Anything printable, for showing the user when data is not enough. */
  text: string;
}

export type SessionStatus = "stopped" | "starting" | "ready" | "busy";

export interface ModelInfo {
  modelId: string;
  name: string;
  description?: string;
  /** e.g. "1.0x" — only set when Kiro actually tells us. */
  creditRate?: string;
  /** e.g. "1M context" — likewise. */
  contextWindow?: string;
  contextWindowTokens?: number;
  effortLevels?: string[];
  defaultEffort?: string;
}

/** An ACP content block: text, an image, or a pointer to a file. */
export type ContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string }
  | { type: "resource_link"; uri: string; name: string; mimeType?: string };

export interface SendOptions {
  /** Refuse and restore all writes made during this turn. */
  readOnly?: boolean;
}

export interface SessionEvents {
  onStatus: (status: SessionStatus, detail?: string) => void;
  onText: (text: string) => void;
  onThought: (text: string) => void;
  onTool: (tool: ToolStep) => void;
  onTurnEnd: (reason?: string) => void;
  onError: (message: string) => void;
  onNeedsSetup: (reason: "missing" | "signin" | "failed" | "outdated", detail?: string) => void;
  onModels: (models: ModelInfo[], currentModelId: string, effort?: EffortState) => void;
  /** What the composer can run. Sent once Kiro is connected. */
  onCommands?: (commands: SlashCommand[]) => void;
  onUsage: (usage: UsageInfo) => void;
  /**
   * What the turn that just ended cost, in credits.
   *
   * Separate from `onUsage` because it describes a different scope.
   * That one carries a running total for the conversation and fires
   * throughout a turn; this fires once, at the end, about the one turn.
   *
   * The model rides along rather than being read off the session when the
   * panel draws it. Nothing Kiro sends names the model that answered —
   * measured, the metering notification carries only the session id, the
   * context reading, the figure and a duration — so it can only be the one
   * that was selected when the turn began, and the user may have changed
   * it since.
   */
  onTurnCredits?: (turn: { credits: number; model?: string }) => void;
  onCapabilities: (caps: { image: boolean }) => void;
  /** Kiro kept refusing a turn because it could not refresh its access token. */
  onLoginRefreshFailed?: (message: string) => void;
  /** A newer Kiro CLI exists. Checked at most once a day. */
  onCliUpdate?: (update: Extract<CliUpdate, { available: true }>) => void;
  /** Kiro refused to load an agent and carried on without it. */
  onAgentConfigError?: (problem: AgentConfigError) => void;
  /** The skills this conversation can reach for, as Kiro reports them. */
  onSkills?: (skills: KiroSkill[]) => void;
  /** A review is on screen, so the chat can offer to keep or undo the lot. */
  onReviewActive?: (info: ActiveReviewInfo | undefined) => void;
  /** What the turn changed on disk, so the chat can offer keep or undo. */
  onTurnChanges?: (summary: { text: string; files: TurnChange[] }) => void;
  onPermission?: (request: {
    title: string;
    options: Array<{ id: string; label: string; kind: string }>;
    /** How many further questions are queued behind this one. */
    waiting: number;
  }) => Promise<string | undefined>;
}

/**
 * What the review applier last left on disk, as read back rather than as
 * requested. Save participants can change it on the way through.
 */
interface AppliedState {
  exists?: boolean;
  content?: string;
}

interface FileSnapshot {
  full: string;
  exists: boolean;
  content: string;
}

interface DirectFileChange {
  before: FileSnapshot;
  /** What Kiro's tool input says the file should contain after this edit. */
  expected?: string;
}

function contentToText(content: any): string {
  if (content === null || content === undefined) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(contentToText).join("");
  if (typeof content === "object") {
    if (typeof content.text === "string") return content.text;
    if (content.content) return contentToText(content.content);
  }
  return "";
}

/**
 * Readable names for the steps Kiro reports.
 *
 * Measured against kiro-cli 2.20.2: the first notification for a step is a
 * `tool_call_chunk` whose title is only the kind — literally `"read"` — and
 * the real title (`"Reading package.json:1"`) arrives with the `tool_call`
 * that follows. Showing "read" for that first moment is worse than showing a
 * verb, so a title that is nothing but the kind gets translated.
 */
const TOOL_VERBS: Record<string, string> = {
  read: "Reading",
  write: "Writing",
  fswrite: "Writing",
  edit: "Editing",
  strreplace: "Editing",
  search: "Searching",
  grep: "Searching",
  glob: "Finding files",
  list: "Listing",
  execute: "Running",
  shell: "Running",
  bash: "Running",
  fetch: "Fetching",
  think: "Thinking",
  delete: "Deleting",
  move: "Moving",
};

/**
 * The statuses that mean a step is over, whichever word Kiro used.
 *
 * A failed step counts. A tool that errored halfway can still have written
 * part of a file, and an edit nobody looked at is the outcome this whole flow
 * exists to prevent.
 */
const TERMINAL_TOOL_STATUS = new Set([
  "completed",
  "complete",
  "success",
  "succeeded",
  "failed",
  "error",
  "cancelled",
  "canceled",
  "rejected",
]);

export interface ToolStep {
  id: string;
  title: string;
  status: string;
  /** Kiro's own note on why it is doing this, when it sends one. */
  purpose?: string;
  /**
   * What the step was given and what it gave back, formatted and capped.
   *
   * Measured: the input is on every notification about a step and the output
   * only on the terminal one, so a row keeps whichever it has already been
   * told — `mergeToolStep` in the webview is what makes that true.
   */
  input?: ToolValue;
  output?: ToolValue;
}

export function describeTool(update: any): ToolStep {
  const kind = String(update?.kind ?? "").trim();
  const raw = String(update?.title ?? update?.rawInput?.command ?? kind ?? "tool").trim();
  const bare = raw.toLowerCase().replace(/[^a-z]/g, "");
  // Only a title that says nothing but the kind is replaced; a real one wins.
  const title =
    raw && bare === kind.toLowerCase().replace(/[^a-z]/g, "")
      ? TOOL_VERBS[bare] ?? (raw.charAt(0).toUpperCase() + raw.slice(1))
      : raw || "Working";

  const purpose = String(update?.rawInput?.__tool_use_purpose ?? "").trim();
  /*
   * A stable id when Kiro sends none.
   *
   * This used to fall back to Math.random(), which gave every notification
   * about one step a different id — so instead of a row updating in place, the
   * panel grew a fresh row for each update and a single step could fill the
   * list. Deriving it from what the step *is* collapses the repeats.
   *
   * It cannot do better than that: the three notifications for one step carry
   * different titles by design (see the comment above), so without a
   * toolCallId there is nothing that ties them together. This is strictly
   * fewer duplicate rows, not none.
   */
  const id =
    String(update?.toolCallId ?? update?.id ?? "").trim() || `${kind || "tool"}:${raw}`;
  return {
    id,
    title,
    // Only `tool_call_update` carries a status; the earlier two are underway.
    status: String(update?.status ?? "running"),
    purpose: purpose || undefined,
    // `rawOutput` arrives only on the terminal update, so most notifications
    // about a step carry an input and no output. The row keeps what it has.
    input: formatToolValue(update?.rawInput),
    output: formatToolValue(update?.rawOutput),
  };
}

/**
 * Whether a notification is a session update, under either name Kiro uses.
 *
 * Measured against kiro-cli 2.20.2 by capturing a whole turn: Kiro sends its
 * updates under **two** methods. `session/update` carries `tool_call`,
 * `tool_call_update` and every `agent_message_chunk`; `_kiro.dev/session/update`
 * carries the `tool_call_chunk` — the first word that a step is starting.
 *
 * Only the unprefixed name was accepted, so every one of those first
 * notifications was dropped at the door and merely logged. That is exactly the
 * window in which the panel has nothing to say but "Working…", and it is the
 * longest-feeling part of a turn. `_kiro.dev/metadata` had the same shape and
 * was already handled by naming both spellings; this does it for all of them.
 */
export function isSessionUpdate(method: string): boolean {
  const bare = bareMethod(method);
  return bare === "session/update" || bare === "session/notification";
}

/**
 * A notification's name with Kiro's vendor prefix taken off.
 *
 * Shared rather than repeated, because the rule above is not special to
 * session updates: assume *any* Kiro notification may arrive prefixed. Every
 * new `handleNotification` branch should compare against this, or it will work
 * on one Kiro build and silently stop on the next.
 */
export function bareMethod(method: string): string {
  return String(method ?? "").replace(/^_?kiro(\.dev)?\//, "");
}

/**
 * How large a file to hold a pre-turn copy of.
 *
 * Baselines are taken for every file a tool mentions now, not only the ones
 * being written, so a turn that reads widely holds far more than it used to.
 * Source files are nowhere near this, and something that is would not make a
 * readable diff anyway.
 */
const MAX_BASELINE_BYTES = 10 * 1024 * 1024;

/**
 * How long the handshake may take. A binary that starts but never answers
 * otherwise leaves the panel on "Starting Kiro…" for good, with the setup
 * watcher hanging behind it; every other call that can go silent has one.
 */
const STARTUP_TIMEOUT_MS = 30000;
/** How long a message waits for the remembered model before going out on the default. */
const MODEL_RESTORE_WAIT_MS = 5000;
/** Compaction runs a model over the whole conversation before it answers. */
const COMPACT_TIMEOUT_MS = 180000;

function normaliseKind(kind: unknown): string {
  return String(kind ?? "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase();
}

export class KiroSession {
  private client: AcpClient | QoderSdkClient | undefined;
  /** The client that finished `initialize`, so a half-started one is not reused. */
  private connected: AcpClient | QoderSdkClient | undefined;
  private sessionId: string | undefined;
  private starting: Promise<void> | undefined;
  private connecting: Promise<void> | undefined;
  /** How Kiro is reached, kept so `chat --delete-session` can be run the same way. */
  private launch:
    | { command: string; launchArgs: string[]; env: Record<string, string> }
    | undefined;
  /**
   * What the running process was started with, so "+" can reuse it only while
   * it still matches. See `launchInputs.ts`.
   */
  private launchInputs: LaunchInputs | undefined;
  /** False for Kiro inside WSL, whose session files this side cannot read, and for Qoder. */
  private canTidySessions = true;
  /** Which CLI the running process is. Read from `kiroChat.agent` at each start. */
  private agent: AgentId = agentIdOf(
    vscode.workspace.getConfiguration("kiroChat").get<string>("agent", "kiro")
  );
  /**
   * Sessions this window created that nothing has been said into. In memory,
   * and only ever about the current window: it decides whether `+` can reuse
   * the conversation on screen. The durable half lives in `globalState`.
   */
  private readonly unspoken = new Set<string>();
  private status: SessionStatus = "stopped";
  /**
   * What every finished turn in this conversation has cost, added up.
   *
   * Kiro meters **per turn** and never cumulatively — measured over three
   * turns of one session, which reported 0.0615, 0.0451 and 0.0427. So the
   * conversation's total is ours to keep; nothing sends it.
   */
  private completedCredits = 0;
  /**
   * The reading for the turn in flight, overwritten rather than added to.
   *
   * The meter can reach `readUsage` by two routes — its own notification
   * and one bolted to a `session/update` — and 2.20.2 uses the first. If a
   * build ever used both, adding would count one turn twice; replacing
   * cannot.
   */
  private currentTurnCredits: number | undefined;
  /**
   * The model selected when the turn in flight began.
   *
   * Captured at the start rather than read at the end, because changing
   * the model mid-conversation must not relabel a turn that has already
   * run. `auto` is a real answer and is shown as one: Kiro picks per task
   * and never reports which it picked, so naming a specific model there
   * would be inventing one.
   */
  private currentTurnModel = "";
  /** A turn has ended with no reading yet, and one may still come. */
  private awaitingTurnCredits = false;
  private models: ModelInfo[] = [];
  private currentModelId = "";
  private usage: UsageInfo = {};
  private supportsImages = false;
  private supportsLoad = false;
  private readonly commands: SlashCommand[] = PANEL_COMMANDS;
  /**
   * The skills Kiro reported for this conversation.
   *
   * Kept rather than only forwarded, because the panel is rebuilt whenever it
   * is dragged between view containers and this is announced once per
   * session: a webview that came back after the notification had been and
   * gone would have nothing to draw, which is the bug `repostPermissions`
   * already exists for.
   */
  private skills: KiroSkill[] = [];
  /**
   * Whether Kiro has reported at all yet.
   *
   * Measured against 3.1.0: a folder with no skills is reported as
   * `items: []` rather than not reported, so an empty list really does mean
   * none — but only once the report has arrived. Before that the panel knows
   * nothing, and saying "none" then is the same invention as a credit figure
   * nobody sent.
   */
  private skillsReported = false;
  /** Effort for the current model; undefined when the model takes none. */
  private effort: EffortState | undefined;
  /** `kiroChat.model`, waiting for Kiro to finish listing what it offers. */
  private savedModelToRestore: string | undefined;
  /**
   * A new conversation should be put on the effort remembered for its model,
   * and has not been yet. Only a new one: a reload keeps its own level, and a
   * rewind puts back the level it had.
   */
  private effortToRestore = false;
  /**
   * Settles once the remembered model is in place, or known not to be coming.
   *
   * The first message waits on it. The restore used to be fired and left, so a
   * new chat's first message went out while it was still on the agent's
   * default: measured against Qoder, `session/prompt` was sent on `auto` and
   * the model changed partway through the turn — the reply was labelled Auto
   * and may have been answered and billed by it.
   */
  private modelRestore: Promise<void> = Promise.resolve();
  private settleModelRestore: (() => void) | undefined;
  private modelConfigId = "model";
  /**
   * The user messages of this session, oldest first, with the id `session/fork`
   * needs. Kiro has no call that lists them, so they are collected as they are
   * assigned and as a load replays them. Compaction removes the earlier ones
   * from the session, so it empties this too: forking at one answers "Message
   * not found".
   */
  private turnLog: Array<{ id: string; label: string; snippet: string }> = [];
  /** What the next assigned message id belongs to. */
  private turnLabel = "";
  /** The latest breakdown Kiro sent, in the shape `readContextCommand` takes. */
  private contextData: { contextUsagePercentage?: number; breakdown: any } | undefined;
  /** True while session/load runs, so a replay does not double-paint. */
  private replaying = false;
  /**
   * True when the conversation's earlier cost could not be recovered, so no
   * running total is shown — only per-turn figures, which are still exact.
   */
  private creditsUnknown = false;
  /**
   * True while a reopened chat's context figure is the one Kiro saved after
   * its last real request (`savedContext.ts`), until this panel's next turn.
   */
  private contextFromSave = false;
  /** Swappable so the tests can supply a saved figure without a home directory. */
  readSavedContext: (sessionId: string) => number | undefined = (sessionId) =>
    this.canTidySessions ? savedContextPercent(sessionId) : undefined;
  /** The session a load in flight is bringing in; `sessionId` moves only once it answers. */
  private loadingSessionId: string | undefined;
  private readonly changeReviewer: ChangeReviewer;
  private readonly turnDiff = new TurnDiffView();
  /** Baselines are captured before Kiro's built-in tools can touch disk. */
  private readonly turnBaselines = new Map<string, FileSnapshot>();
  private readonly directFileChanges = new Map<string, DirectFileChange>();
  private readonly observedWriteTools = new Set<string>();
  /**
   * Every workspace path any tool mentioned this turn, write-like or not.
   *
   * This is what the end-of-turn review walks. A path only reaches it through
   * a tool call, so a file the *user* edited while the turn ran is not swept
   * into a diff offering to undo their own work.
   */
  private readonly toolTouchedPaths = new Set<string>();
  /**
   * What the *next* review of a file should diff against.
   *
   * Not the same thing as `turnBaselines`, and the difference is the whole
   * reason both exist. A turn baseline is the file as it was before Kiro
   * started, and it has to stay that way: the keep-or-undo card and
   * `undoLastTurn` put the whole turn back from it. A review baseline moves
   * forward every time a review settles, so a file edited twice in one turn
   * shows its second diff against what the user just agreed to rather than
   * re-proposing changes they already accepted.
   */
  private readonly reviewBaselines = new Map<string, FileSnapshot>();
  /**
   * Reviews opened while the turn is still running, one after another.
   *
   * Every diff used to wait for `session/prompt` to resolve, so a turn that
   * edited three files sat silent and then produced three diffs at the end.
   * A review is worth most while the edit is fresh and the next one has not
   * been made yet, so a write-like tool reaching a terminal status opens its
   * file's review there and then. The queue is what keeps that to one diff on
   * screen at a time, and what the end of the turn waits on.
   */
  private reviewQueue: Promise<void> = Promise.resolve();
  /** Which files each tool call touched, so its completion can review them. */
  private readonly toolCallPaths = new Map<string, Set<string>>();
  /**
   * What each tool call was, kept by its id so a later permission request can
   * be classified even when it carries only the id.
   *
   * The ACP `session/request_permission` payload is a `ToolCallUpdate`, in
   * which every field but `toolCallId` is optional — and kiro-cli's read tool
   * sends exactly that: an id and nothing else. The `kind`/`title` that say it
   * is a read arrived earlier on the `tool_call` notification. Without this
   * memory `isReadOnlyTool` sees no kind, assumes the tool might write, and
   * raises a card for a read that cannot change a file.
   */
  private readonly toolCallInfo = new Map<string, { kind?: string; title?: string; rawInput?: unknown }>();
  /** Tool calls whose terminal status has already been acted on. */
  private readonly settledToolCalls = new Set<string>();
  /** A write routed through the ACP fs callback must not be reviewed twice. */
  private readonly clientReviewedPaths = new Set<string>();
  /**
   * Files the user already answered for, hunk by hunk, in the diff.
   *
   * They gave a more precise answer than the keep-or-undo card can take, so
   * asking again afterwards is the same question a second time — and the
   * second one cannot be answered without contradicting the first.
   */
  private readonly answeredPaths = new Set<string>();
  /**
   * Permission questions are asked one at a time.
   *
   * `AcpClient.handleIncomingRequest` answers each incoming request on its own
   * promise and never waits for the last one, which is right for reads and
   * wrong for questions: Kiro writes several notifications in one stdio write,
   * so two `session/request_permission` calls dispatched from the same chunk
   * both reached the panel and stacked two cards in the pinned bar. Two
   * questions on screen at once is not a thing anyone can answer — and the
   * digit shortcuts answer the newest card, which is not the one being read.
   *
   * Only the part that asks a human is queued. The fast answers — no options,
   * `autoApproveTools`, the one-gate write skip — must not wait behind a card
   * nobody has looked at yet.
   */
  private permissionQueue: Promise<void> = Promise.resolve();
  /** How many queued questions have not been shown yet. */
  private permissionsWaiting = 0;
  /**
   * Bumped by anything that abandons the conversation, so a question queued
   * behind another is dropped rather than shown to answer for a turn that has
   * already gone. The reviewer's `generation` counter, for the same reason.
   */
  private permissionGeneration = 0;
  private turnCancelled = false;
  /** What the current process has logged, for the reason if it dies starting. */
  private startupLog: string[] = [];
  /** Set by anything showing Kiro really started on the turn being attempted. */
  private turnBegan = false;
  /** Ends a wait between token retries early, for Stop and teardown. */
  private wakeTokenRetry: (() => void) | undefined;
  /** The turn Kiro would not take, so Try again can send exactly that. */
  private refusedTurn:
    | { sessionId: string; blocks: ContentBlock[]; options: SendOptions }
    | undefined;
  /**
   * Pre-turn snapshots of everything the last turn changed, kept after the
   * turn so the keep-or-undo card can still put them back.
   */
  private lastTurnBaselines: FileSnapshot[] = [];
  private turnReadOnly = false;

  constructor(
    private readonly output: vscode.OutputChannel,
    private readonly events: SessionEvents,
    /**
     * Where the empty sessions are remembered between windows. Optional so a
     * test, or any caller that does not care, can leave it out — without it
     * nothing is tidied, which is what this did before.
     */
    private readonly store?: vscode.Memento
  ) {
    this.changeReviewer = new ChangeReviewer(output);
    // The chat mirrors the diff: while a review is open it can accept or
    // reject the whole file without walking every hunk.
    this.changeReviewer.onDidChangeActiveReview.event((info) =>
      this.events.onReviewActive?.(info)
    );

    /*
     * Rejecting a whole file mid-turn interrupts the turn.
     *
     * Kiro edits a file, then keeps going — running a lint on it, building the
     * next edit on top of it. If the user rejects that file, the work Kiro is
     * doing is now founded on a change that no longer exists, so letting it
     * run on wastes credits and produces edits against a file that was put
     * back. Cancelling here stops the tool that produced the rejected edit and
     * everything queued behind it. Only while a turn is actually running: a
     * rejection after the turn has ended is just an undo, with nothing to
     * interrupt.
     */
    this.changeReviewer.onWholeFileRejected = () => {
      if (this.status === "busy") {
        this.output.appendLine("Rejected a file mid-turn; interrupting the turn.");
        this.cancel();
      }
    };
  }

  get currentStatus(): SessionStatus {
    return this.status;
  }

  get canSendImages(): boolean {
    return this.supportsImages;
  }

  /** Kiro's id for the running conversation, so it can be reopened later. */
  get currentSessionId(): string | undefined {
    return this.sessionId;
  }

  /** The CLI this session drives, as configured when it last started. */
  get agentId(): AgentId {
    return this.agent;
  }

  get profile(): AgentProfile {
    return agentProfile(this.agent);
  }

  /** Model ids are the agent's own, so each remembers its choice apart. */
  private modelSettingKey(): string {
    return this.agent === "kiro" ? "model" : "qoderModel";
  }

  /**
   * `kiroChat.effortByModel`: model id → the level last picked for it.
   *
   * Per model, because levels are: a level one model has may not exist on the
   * next, and "max on Opus" says nothing about what Sonnet should use.
   */
  private rememberedEfforts(): Record<string, string> {
    const stored = vscode.workspace.getConfiguration("kiroChat").get<unknown>("effortByModel", {});
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
    const out: Record<string, string> = {};
    for (const [model, level] of Object.entries(stored as Record<string, unknown>)) {
      if (typeof level === "string" && level.trim()) out[model] = level.trim();
    }
    return out;
  }

  /**
   * Put the current model on the level remembered for it, if it has one and
   * still offers it. A level Kiro no longer lists is skipped, not refused:
   * the model's default is the honest fallback.
   */
  private async applyRememberedEffort(): Promise<void> {
    const effort = this.effort;
    if (!effort) return;
    const wanted = this.rememberedEfforts()[this.currentModelId];
    if (!wanted || wanted === effort.current) return;
    if (!effort.levels.some((level) => level.value === wanted)) return;
    await this.setEffort(wanted, false);
  }

  get canLoadSessions(): boolean {
    return this.supportsLoad;
  }

  /** What the composer can run. */
  get availableCommands(): SlashCommand[] {
    return this.commands;
  }

  /** The skills Kiro may reach for in this conversation. */
  get availableSkills(): KiroSkill[] {
    return this.skills;
  }

  /** Whether the list above is Kiro's answer or merely the absence of one. */
  get skillsKnown(): boolean {
    return this.skillsReported;
  }

  /** The turns `/rewind` will offer, newest first. */
  async rewindTurns(): Promise<RewindTurn[]> {
    return this.turnLog
      .map((turn, logIndex) => ({
        logIndex,
        label: turn.label,
        group: "",
        responseSnippet: turn.snippet,
      }))
      .reverse();
  }

  /**
   * Rewind to a turn, and follow Kiro into the session it forks.
   *
   * A rewind does not truncate the conversation in place. `session/fork` writes
   * a new one holding everything up to and including the chosen turn and its
   * reply, and the message is named under `_meta.kiro.messageId`, as
   * `initialize` advertises. The load is part of the rewind, not an optional
   * follow-up: until it succeeds the panel is still in the old conversation.
   */
  async rewindTo(logIndex: number, keptCredits?: number): Promise<string> {
    await this.ensureReady();
    if (!this.client || !this.sessionId) throw new Error(`${this.profile.label} is not connected.`);
    const turn = this.turnLog[logIndex];
    if (!turn) throw new Error("This checkpoint is no longer available.");
    const result = await this.client.request(
      "session/fork",
      {
        sessionId: this.sessionId,
        cwd: this.workspaceRoot(),
        mcpServers: [],
        _meta: { kiro: { messageId: turn.id } },
      },
      30000
    );
    const forked = String(result?.sessionId ?? "").trim();
    if (!forked) throw new Error(`${this.profile.label} did not rewind the conversation.`);
    this.output.appendLine(`Rewound into session ${forked}.`);
    const model = this.currentModelId;
    const level = this.effort?.current;
    // What the kept turns cost — the removed ones' spend is not this fork's.
    await this.loadSession(forked, keptCredits);
    await this.restoreAfterFork(model, level);
    return forked;
  }

  /**
   * A fork starts on `auto` with no effort, measured against 3.1.0, though a
   * plain reload keeps both. Going back to an earlier message should not also
   * quietly change which model answers. The rewind itself has already
   * succeeded, so a failure here is logged and the picker shows what is true.
   */
  private async restoreAfterFork(model: string, level: string | undefined): Promise<void> {
    try {
      if (model && model !== this.currentModelId) await this.setModel(model, false, false);
      if (level && this.effort && this.effort.current !== level) await this.setEffort(level);
    } catch (err) {
      this.output.appendLine(`Could not restore the model after rewinding: ${String(err)}`);
    }
  }

  /**
   * Reopen a past conversation so Kiro has its memory back and the user can
   * carry on talking. Verified against kiro-cli 2.20.2: a session id survives
   * the CLI process dying, so this works after a restart of VS Code.
   *
   * The panel redraws from our own stored transcript, not from Kiro. Kiro may
   * replay the conversation as session/update notifications while this call
   * is in flight, which would paint every message a second time, so those are
   * swallowed until it returns.
   */
  /**
   * `priorCredits` is what the conversation had already cost, from the turns
   * stored with it (`creditsSpentIn`). A number is the total to carry on from;
   * `undefined` means it cannot be known, and then no conversation total is
   * shown at all — counting on from zero would show only the turns since
   * reopening, as though they were the whole chat.
   */
  async loadSession(sessionId: string, priorCredits?: number): Promise<void> {
    // Connect, but do not start a conversation: this one is about to be
    // loaded, and `session/new` would write an empty one to disk for nothing.
    await this.connect();
    if (!this.client?.isRunning) throw new Error(`${this.profile.label} is not connected.`);
    const leaving = this.sessionId;

    /*
     * A different conversation, so this one's meter is not ours — and the
     * reset has to happen *before* the load, not after it.
     *
     * Nothing reset it at first, and the strip went on saying "2.47 credits
     * this chat" about the chat you had just left. Resetting to zero was the
     * next mistake: the opened chat's turns are stored with their costs, so
     * the strip then read "0.2 cr" under a transcript showing 0.39 and 0.2.
     * The total is carried in from `priorCredits` instead.
     *
     * Its context figure comes from Kiro's own save, not from the load. Kiro
     * does send `_kiro.dev/metadata` with a percentage around the load, but
     * that is an estimate from the conversation's text — measured against
     * kiro-cli 2.21.4 it read 4.88% for a chat whose last turn had used 9.06%,
     * and about 1% for one at 2.78%. `savedContext.ts` has the detail. When
     * the save cannot be read (Kiro inside WSL, a chat that never made a
     * request, a file format that has moved), the estimate is still taken:
     * it is what the panel always showed, and nothing better exists.
     * `loadingSessionId` keeps a late reading from the chat being left out.
     */
    const saved = this.readSavedContext(sessionId);
    this.contextFromSave = saved !== undefined;
    this.completedCredits = priorCredits ?? 0;
    this.creditsUnknown = priorCredits === undefined;
    this.currentTurnCredits = undefined;
    this.awaitingTurnCredits = false;
    this.usage = clearSessionUsage(this.usage);
    if (saved !== undefined) this.usage = { ...this.usage, contextPercent: saved };
    // A chat with no reported turns has spent nothing worth a figure yet.
    if (priorCredits !== undefined && priorCredits > 0) {
      this.usage = { ...this.usage, sessionCredits: priorCredits };
    }
    this.events.onUsage({ ...this.usage });

    this.loadingSessionId = sessionId;
    this.replaying = true;
    // Rebuilt from the replay, and a breakdown describes the chat being left.
    this.turnLog = [];
    this.contextData = undefined;
    // A reopened chat keeps the model and effort it was using.
    this.savedModelToRestore = undefined;
    this.effortToRestore = false;
    this.finishModelRestore();
    try {
      const load = () =>
        this.client!.request(
          "session/load",
          {
            sessionId,
            cwd: this.workspaceRoot(),
            mcpServers: [],
            // Qoder's SDK reports a running total, so a reopened chat's first
            // turn is priced against what its stored turns already cost.
            ...(this.client instanceof QoderSdkClient && priorCredits !== undefined
              ? { _meta: { qoder: { priorCredits } } }
              : {}),
          },
          30000
        );

      /*
       * Qoder refuses to load a session its own process still has open —
       * "session <id> is already open (state=active)", measured against
       * qodercli 1.1.91 — and the panel's process keeps every session it has
       * opened, so reopening the chat before last after a "+" was refused.
       * Closing first is harmless: an unknown id answers success too. Kiro
       * loads an open session without complaint and is not asked.
       */
      if (!this.profile.kiroExtras) {
        await this.client
          .request("session/close", { sessionId }, 10000)
          .catch((err) => this.output.appendLine(`session/close before load: ${String(err)}`));
      }

      let result: any;
      try {
        result = await load();
      } catch (err) {
        /*
         * One retry, and only behind a lock we have proved is a leftover.
         *
         * Kiro refuses to load a session whose lock file names a live pid, and
         * never checks the start time it stored alongside it — so once Windows
         * reissues that number the conversation is unreachable for good. The
         * repair is to remove the dead lock and ask again; if it did not
         * apply, the original failure is what the user should see, not a
         * second one from a pointless retry.
         */
        if (!(await this.clearStaleSessionLock(sessionId, err))) throw err;
        result = await load();
      }
      this.sessionId = sessionId;
      // Whatever we were in is not coming back. If nothing was said into it,
      // it stays on the list and is tidied away at the next connection — it
      // cannot be deleted now, because this process still holds it open.
      if (leaving) this.unspoken.delete(leaving);
      if (result) this.readModels(result);
      this.setStatus("ready");
    } catch (err) {
      /*
       * The figures above were set for a conversation Kiro is not serving.
       * The credits still describe the chat on screen — its stored turns —
       * so they stay. The saved context does not: it would stand over every
       * reading from whatever session answers next (the resume path carries
       * on in a fresh one), since only a turn starting would end it.
       */
      if (this.contextFromSave) {
        this.contextFromSave = false;
        this.usage = { ...this.usage };
        delete this.usage.contextPercent;
        this.events.onUsage({ ...this.usage });
      }
      throw err;
    } finally {
      this.replaying = false;
      this.loadingSessionId = undefined;
    }
  }

  /**
   * Remove the lock behind a refused `session/load`, if it is provably dead.
   *
   * Answers whether anything was cleared, so the caller knows whether a retry
   * has any reason to succeed. Every branch that declines says why in the
   * output channel: this deletes a file belonging to another program, and the
   * one question anybody will ask afterwards is what it thought it was doing.
   *
   * Deliberately silent about failure beyond that log. It runs inside a load
   * that is already failing, and its own errors must not replace Kiro's.
   */
  private async clearStaleSessionLock(sessionId: string, err: unknown): Promise<boolean> {
    const detail = err instanceof Error ? `${err.message} ${(err as any).data ?? ""}` : String(err);
    const pid = lockedPidFrom(detail);
    if (pid === undefined) return false;

    const file = sessionLockPath(sessionId);
    try {
      const lock = parseSessionLock(await fs.readFile(file, "utf8"));
      if (!lock) {
        this.output.appendLine(`Session lock ${file} could not be read; leaving it alone.`);
        return false;
      }
      /*
       * The pid Kiro complained about and the pid in the file have to be the
       * same one. If they differ, the file has been rewritten since the
       * refusal and describes a claim nobody has tested.
       */
      if (lock.pid !== pid) {
        this.output.appendLine(
          `Session lock names pid ${lock.pid} but Kiro refused over ${pid}; leaving it alone.`
        );
        return false;
      }

      const facts = await lookupProcess(pid);
      if (!isStaleLock(lock, facts)) {
        this.output.appendLine(
          `Kiro says session ${sessionId} is held by pid ${pid}, and that process is still a ` +
            `running Kiro. Leaving the lock alone.`
        );
        return false;
      }

      await fs.unlink(file);
      this.output.appendLine(
        `Cleared the leftover lock on session ${sessionId}: pid ${pid} is ` +
          `${facts.running ? `now ${facts.image ?? "another program"}` : "no longer running"}. ` +
          `Reopening.`
      );
      return true;
    } catch (cleanupErr) {
      const message = cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr);
      this.output.appendLine(`Could not clear the session lock ${file}: ${message}`);
      return false;
    }
  }

  private currentLaunchInputs(): LaunchInputs {
    const config = vscode.workspace.getConfiguration("kiroChat");
    return snapshotLaunchInputs({
      // Exactly what `startInternal` reads. A key missing here is a change
      // "+" would never notice.
      settings: {
        agent: agentIdOf(config.get<string>("agent", "kiro")),
        command: config.get<string>("command", "").trim(),
        qoderCommand: config.get<string>("qoderCommand", "").trim(),
        env: config.get<Record<string, string>>("env", {}),
        args: config.get<string[]>("args", []),
        allowFileWrites: config.get<boolean>("allowFileWrites", true),
      },
      roots: this.workspaceRoots(),
      command: this.launch?.command,
      home: os.homedir(),
    });
  }

  /**
   * Whether the running agent was started from what is configured now.
   *
   * No snapshot means nothing to compare against, which is answered as stale:
   * restarting is the behaviour this replaced, so it is the safe default.
   */
  private launchIsCurrent(): boolean {
    if (!this.launchInputs) return false;
    const reasons = launchInputsChanged(this.launchInputs, this.currentLaunchInputs());
    if (reasons.length === 0) return true;
    this.output.appendLine(`Restarting ${this.profile.label} for the new chat: ${reasons.join("; ")}.`);
    return false;
  }

  private setStatus(status: SessionStatus, detail?: string): void {
    this.status = status;
    this.events.onStatus(status, detail);
  }

  /**
   * Where Kiro runs. In a multi-root window the first folder remains its cwd,
   * but file access is allowed inside every folder the user opened.
   * With no folder open we fall back to the home directory rather
   * than process.cwd(), which for the extension host is wherever VS Code
   * itself was started — on Windows usually its own install folder.
   * `process.env.HOME` is no good here: Windows does not set it.
   */
  private workspaceRoot(): string {
    return this.workspaceRoots()[0] ?? os.homedir();
  }

  // Only real open folders: with none open, no path is inside, not the whole home folder.
  private workspaceRoots(): string[] {
    return (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
  }

  // One definition of containment, shared with the boundary check below, so
  // the two cannot drift into disagreeing about what "inside" means.
  private isInside(root: string, full: string): boolean {
    return isInsideRoot(root, full);
  }

  private displayPath(full: string): string {
    const folders = vscode.workspace.workspaceFolders ?? [];
    for (const folder of folders) {
      const root = folder.uri.fsPath;
      if (!this.isInside(root, full)) continue;
      const relative = path.relative(root, full) || path.basename(full);
      if (folders.length === 1) return relative;
      return path.join(folder.name || path.basename(root), relative);
    }
    return path.basename(full);
  }

  async ensureReady(): Promise<void> {
    if (this.client?.isRunning && this.sessionId) return;
    if (this.starting) return this.starting;
    // Through `connect`, not around it: a load already on its way to the same
    // process shares this one. Starting Kiro again from here would stop the
    // client that load was using, half way through it.
    this.starting = this.connect()
      .then(() => {
        if (!this.sessionId) return this.createSession();
      })
      .finally(() => {
        this.starting = undefined;
      });
    return this.starting;
  }

  /**
   * Kiro running and initialised, with no conversation started.
   *
   * Split out of `ensureReady` because `session/new` writes a conversation to
   * disk the moment it is called, and a load does not need one: `session/load`
   * in a freshly started process answers with the same model block and the
   * same `commands/available` notification a new session does — measured
   * against kiro-cli 2.21. Connecting and then loading used to leave an empty
   * conversation behind every time a past chat was reopened.
   */
  private async connect(): Promise<void> {
    if (this.client?.isRunning && this.connected === this.client) return;
    if (this.connecting) return this.connecting;
    this.connecting = this.startInternal().finally(() => {
      this.connecting = undefined;
    });
    return this.connecting;
  }

  private async startInternal(): Promise<void> {
    this.setStatus("starting");

    const config = vscode.workspace.getConfiguration("kiroChat");
    this.agent = agentIdOf(config.get<string>("agent", "kiro"));
    const profile = agentProfile(this.agent);
    // `command` and `args` have always meant Kiro; Qoder has its own path and
    // takes no extra arguments, since Kiro's would mean nothing to it.
    const configured = config
      .get<string>(this.agent === "kiro" ? "command" : "qoderCommand", "")
      .trim();
    const env = config.get<Record<string, string>>("env", {});
    const allowWrites = config.get<boolean>("allowFileWrites", true);

    let command = configured;
    // Kept apart, because they go on opposite sides of `acp`: what it takes to
    // reach the binary comes first, what configures the agent comes after.
    // See `acpArgs`.
    let launchArgs: string[] = [];
    const userArgs = this.agent === "kiro" ? config.get<string[]>("args", []) : [];

    if (!command) {
      const found = await findAgent(this.agent, (line) => this.output.appendLine(line));
      if (!found) {
        this.setStatus("stopped");
        this.events.onNeedsSetup("missing");
        throw new Error(`${profile.binary} not found`);
      }
      command = found.command;
      launchArgs = found.extraArgs;
      // Kiro inside WSL keeps its sessions in the WSL home directory, which
      // this side cannot read — and the emptiness check is what makes a delete
      // safe, so that install never gets one.
      this.canTidySessions = found.source !== "WSL";
    }
    // Tidying, the saved context figure and `/usage` all read Kiro's own files.
    if (!profile.kiroExtras) this.canTidySessions = false;
    this.launch = { command, launchArgs, env };
    // Before the spawn, not after: a file edited while Kiro is still starting
    // then reads as a change, and costs a restart rather than being missed.
    this.launchInputs = this.currentLaunchInputs();

    this.client?.stop();
    let tooOld = false;
    this.startupLog = [];
    const callbacks = {
      onLog: (line: string) => {
        tooOld ||= needsNewerKiro(line);
        this.startupLog = [...this.startupLog, line].slice(-40);
        this.output.appendLine(line);
      },
      onNotification: (method: string, params: any) => this.handleNotification(method, params),
      onRequest: (method: string, params: any) => this.handleRequest(method, params),
      onExit: () => {
        // Only for the client still in service. A stopped one exits after its
        // replacement has been built, and used to clear the new session's id.
        if (this.client !== client) return;
        this.sessionId = undefined;
        this.connected = undefined;
        this.setStatus("stopped");
      },
    };
    /*
     * Qoder goes through its Agent SDK unless that is switched off: over ACP
     * it reports no credits at all, and its stream-json mode, which does,
     * refuses every edit because it cannot ask. See `qoderSdkClient.ts`.
     */
    const useSdk = this.agent === "qoder" && config.get<boolean>("qoderUseSdk", true);
    this.client = useSdk
      ? new QoderSdkClient({
          cliPath: command,
          cwd: this.workspaceRoot(),
          env,
          loadSdk: loadQoderSdk,
          ...callbacks,
        })
      : new AcpClient({
          command,
          args: agentArgs(this.agent, launchArgs, userArgs),
          cwd: this.workspaceRoot(),
          env,
          ...callbacks,
        });
    const client = this.client;

    try {
      client.start();
      const init = await this.client.request(
        "initialize",
        {
          protocolVersion: 1,
          clientCapabilities: {
            fs: { readTextFile: true, writeTextFile: allowWrites },
            terminal: false,
          },
          clientInfo: { name: "vscode-kiro-chat", version: "0.3.0" },
        },
        STARTUP_TIMEOUT_MS
      );
      this.output.appendLine(
        `Connected to ${init?.agentInfo?.name ?? profile.label} ${init?.agentInfo?.version ?? ""}`
      );

      this.supportsImages = Boolean(init?.agentCapabilities?.promptCapabilities?.image);
      this.supportsLoad = Boolean(init?.agentCapabilities?.loadSession);
      this.output.appendLine(`Past chats can be reopened: ${this.supportsLoad}`);
      this.output.appendLine(`Images accepted in prompts: ${this.supportsImages}`);
      this.events.onCapabilities({ image: this.supportsImages });
      this.events.onCommands?.(this.commands);

      this.connected = this.client;
      // The empty conversations left by earlier runs, now that there is a
      // binary to ask. Never awaited: nothing here is waiting on the answer.
      void this.tidyUnusedSessions();
      if (profile.kiroExtras) void this.offerCliUpdate().catch((err) =>
        this.output.appendLine(`Could not check for a Kiro CLI update: ${String(err)}`)
      );
    } catch (err) {
      // A start that failed or timed out must not leave the agent running.
      client.stop();
      const failure = err instanceof Error ? err.message : String(err);
      const message = describeStartupFailure(failure, this.startupLog);
      this.setStatus("stopped");
      this.output.appendLine(`Failed to start "${command}": ${message}`);
      // Its own reason, not a chat message: the setup screen empties the
      // transcript as it opens, so anything said there is gone at once.
      if (tooOld) {
        this.events.onNeedsSetup("outdated");
        throw new Error(KIRO_TOO_OLD);
      }
      // Only blame the login when the error actually says so. This used to
      // report "signin" for every failure in here — a dropped pipe, a slow
      // spawn, a missing session id — which sent people off to log in again
      // when they were already signed in and hid what really broke.
      this.events.onNeedsSetup(looksLikeSignIn(message) ? "signin" : "failed", message);
      // The reason rides on the error too: the reconnect watcher reports what
      // this throws once its quiet retries run out.
      throw message === failure ? err : new Error(message);
    }
  }

  /**
   * Start the conversation Kiro will answer in.
   *
   * Separate from connecting because this is the call that writes to disk, and
   * because its failures are the same shape as a failed handshake: the panel
   * needs the setup screen either way, and blaming the login only when the
   * message says so.
   */
  private async createSession(): Promise<void> {
    if (!this.client?.isRunning) throw new Error(`${this.profile.label} is not connected.`);
    try {
      const session = await this.client.request(
        "session/new",
        { cwd: this.workspaceRoot(), mcpServers: [] },
        STARTUP_TIMEOUT_MS
      );
      this.sessionId = session?.sessionId ?? session?.id;
      if (!this.sessionId) throw new Error(`${this.profile.label} did not return a session id.`);
      // Nothing has been said into it yet, so it is a candidate for reuse and,
      // if the window closes first, for tidying away.
      this.noteSessionCreated(this.sessionId);
      this.turnLog = [];

      this.readModels(session);
      this.setStatus("ready");

      this.savedModelToRestore =
        vscode.workspace
          .getConfiguration("kiroChat")
          .get<string>(this.modelSettingKey(), "")
          .trim() || undefined;
      // Nothing to wait for unless a level was ever picked.
      this.effortToRestore = Object.keys(this.rememberedEfforts()).length > 0;
      this.armModelRestore();
      this.restoreSavedModel();
    } catch (err) {
      const failure = err instanceof Error ? err.message : String(err);
      const message = describeStartupFailure(failure, this.startupLog);
      this.setStatus("stopped");
      this.output.appendLine(`Could not start a conversation: ${message}`);
      this.events.onNeedsSetup(looksLikeSignIn(message) ? "signin" : "failed", message);
      throw message === failure ? err : new Error(message);
    }
  }

  /**
   * Ask Kiro something. One conversation means one turn at a time.
   *
   * The busy check matters because this is reachable without passing the
   * webview's disabled Send button: `kiroChat.explainSelection` calls it
   * through the provider, so a right-click mid-turn would otherwise put a
   * second `session/prompt` on one session.
   */
  async send(blocks: ContentBlock[], options: SendOptions = {}): Promise<void> {
    // Read through the getter, as `runCommand` does: checking `this.status`
    // here narrows it for the rest of the method, and the `finally` below
    // legitimately expects it to be "busy" by then.
    if (this.currentStatus === "busy") {
      throw new Error(`${this.profile.label} is still working on the last message. Wait for it to finish.`);
    }
    await this.ensureReady();
    if (!this.client || !this.sessionId) return;
    // Before the label is captured and the prompt sent, so both name the model the user chose.
    await this.awaitModelRestore();
    if (!this.client || !this.sessionId) return;

    const usable = this.supportsImages ? blocks : blocks.filter((b) => b.type !== "image");
    if (usable.length !== blocks.length) {
      this.events.onError(`This version of ${this.profile.label} cannot take images, so they were left out.`);
    }

    this.turnReadOnly = options.readOnly === true;
    /*
     * A turn starts owing nothing. Kiro reports what the turn cost when it
     * is over, so there is no reading to take here — only the last turn's
     * to clear, and any wait it left open. From here on, a reading that
     * arrives belongs to this turn.
     */
    this.currentTurnCredits = undefined;
    this.awaitingTurnCredits = false;
    // A real request is about to be made, so the next context reading is a
    // real one, not the load-time estimate the saved figure was standing in for.
    this.contextFromSave = false;
    this.currentTurnModel = this.modelLabel(this.currentModelId);
    const firstText = usable.find((block) => block.type === "text") as
      | { text: string }
      | undefined;
    this.turnLabel = (firstText?.text ?? "").trim().split("\n")[0].slice(0, 200);
    this.beginTurnFileCapture(usable);
    this.setStatus("busy");
    this.refusedTurn = undefined;
    try {
      /*
       * Kiro's docs call this field `content`; the ACP spec calls it `prompt`.
       *
       * Deliberately sent with no timeout, unlike every other call that can
       * silently never answer. A turn is different in kind: an agentic run
       * editing several files legitimately takes as long as it takes, and any
       * threshold worth setting would eventually cut a real one short. Stop is
       * already there for a turn that has genuinely wedged, and that is the
       * user's judgement rather than a guess made here.
       */
      const result = await this.promptRetryingToken(this.client, this.sessionId, usable);
      // Something was said into it, so it is a conversation now. After the
      // prompt rather than before: one Kiro refused leaves the log empty, and
      // a session marked spoken with nothing in it is never tidied.
      this.retainSession(this.sessionId);
      await this.finishDirectFileReviews();
      this.reportTurnChanges();
      this.emitTurnCredits();
      this.events.onTurnEnd(result?.stopReason);
    } catch (err) {
      // An edit can succeed before a later tool fails. It still needs to be
      // restored and reviewed instead of being left behind silently.
      await this.finishDirectFileReviews();
      this.reportTurnChanges();
      const message = err instanceof Error ? err.message : String(err);
      /*
       * Two refusals that use the same words and need opposite answers. An
       * access token that could not be refreshed is usually the network, and
       * by now it has been retried for a couple of minutes: the chat stays on
       * screen, with Try again and Sign in. Anything else saying "sign in" has
       * no such detail, and gets the sign-in screen.
       */
      const tokenRefused = isExpiredToken(err);
      const stoppedWaiting = tokenRefused && this.turnCancelled;
      const signedOut = !tokenRefused && looksLikeSignIn(message);
      if (tokenRefused) {
        this.output.appendLine(`Kiro could not refresh its access token: ${message}`);
        if (!stoppedWaiting && this.sessionId) {
          this.refusedTurn = { sessionId: this.sessionId, blocks: usable, options };
          this.events.onLoginRefreshFailed?.(message);
        }
      } else if (!signedOut) {
        this.events.onError(message);
      }
      // A turn that failed part of the way through still spent what it
      // spent, and that is the turn you most want the number for.
      this.emitTurnCredits();
      this.events.onTurnEnd(stoppedWaiting ? "cancelled" : "error");
      if (signedOut) this.signInExpired(message);
    } finally {
      this.turnReadOnly = false;
      if (this.status === "busy") this.setStatus("ready");
    }
  }

  /**
   * Send a turn, waiting out an access token Kiro cannot refresh yet.
   *
   * The step row is how the wait is said: the header already names the newest
   * unfinished step, and two silent minutes would look like a hang. It is only
   * ever sent again while nothing suggests Kiro started on it.
   */
  private async promptRetryingToken(
    client: AcpClient | QoderSdkClient,
    sessionId: string,
    blocks: ContentBlock[]
  ): Promise<any> {
    const step = {
      id: `token-retry-${Date.now()}`,
      title: "Waiting for Kiro to refresh its login",
    };
    let waited = false;
    const report = (status: string) => {
      if (waited) this.events.onTool({ ...step, status });
    };
    try {
      const result = await retryExpiredToken(
        () => {
          this.turnBegan = false;
          return client.request("session/prompt", {
            sessionId,
            prompt: blocks,
            content: blocks,
          });
        },
        {
          wait: (ms) => this.waitForTokenRetry(ms),
          shouldStop: () =>
            this.turnCancelled ||
            this.turnBegan ||
            this.client !== client ||
            !client.isRunning ||
            this.sessionId !== sessionId,
          onWaiting: (attempt, total) => {
            this.output.appendLine(`Kiro's access token was refused; retry ${attempt} of ${total}.`);
            if (!waited) {
              waited = true;
              report("in_progress");
            }
          },
        }
      );
      report("completed");
      return result;
    } catch (err) {
      report("failed");
      throw err;
    }
  }

  private waitForTokenRetry(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        this.wakeTokenRetry = undefined;
        resolve();
      };
      const timer = setTimeout(wake, ms);
      this.wakeTokenRetry = wake;
    });
  }

  /**
   * Send the turn Kiro refused once more. False when there is nothing to send,
   * including when the conversation it belonged to is no longer the live one:
   * sending it then would put the message in a different conversation.
   */
  async retryRefusedTurn(): Promise<boolean> {
    const turn = this.refusedTurn;
    if (!turn || turn.sessionId !== this.sessionId) return false;
    await this.send(turn.blocks, turn.options);
    return true;
  }

  /**
   * At most once a day, and only a readable answer counts as having checked,
   * so being offline when Kiro starts does not cost the whole day. Kiro inside
   * WSL is left out because the update button types a Windows command.
   */
  private async offerCliUpdate(): Promise<void> {
    const launch = this.launch;
    if (!launch || !this.store || launch.command.toLowerCase() === "wsl") return;
    if (!updateCheckDue(this.store.get<number>(CLI_UPDATE_KEY), Date.now())) return;
    const update = await runUpdateCheck(launch);
    if (!update) return;
    await this.store.update(CLI_UPDATE_KEY, Date.now());
    this.output.appendLine(
      update.available
        ? `A newer Kiro CLI is available${update.version ? `: ${update.version}` : "."}`
        : "Kiro CLI is up to date."
    );
    if (update.available) this.events.onCliUpdate?.(update);
  }

  /**
   * Kiro refused a turn and said to sign in, with nothing marking it as a
   * token that merely could not be refreshed.
   *
   * The screen is asked for *before* the process goes, so the panel can still
   * read `currentSessionId` and pin the chat to it; the reconnect after
   * `kiro-cli login` then starts a fresh process, because `ensureReady`
   * returns at once for a live client with a session, and a "connected" that
   * never spoke to Kiro again would prove nothing about the new login. The
   * stop also keeps `send`'s `finally` from announcing "ready", which the
   * webview takes as its cue to leave the setup screen.
   */
  private signInExpired(message: string): void {
    this.output.appendLine(`Kiro refused the turn because the login has expired: ${message}`);
    this.events.onNeedsSetup("signin", message);
    this.sessionId = undefined;
    this.client?.stop();
    this.client = undefined;
    this.connected = undefined;
    this.setStatus("stopped");
  }

  /**
   * Report what the turn cost, and bank it against the conversation.
   *
   * Fired before `onTurnEnd` on purpose: the panel finishes the agent
   * bubble on that event and writes it into the chat's record, so a number
   * arriving afterwards would have to be stitched into a turn already
   * stored. Measured, the reading lands about two milliseconds before
   * `session/prompt` answers — comfortably before this, but not by much,
   * which is why the wait below exists rather than being assumed away.
   */
  private emitTurnCredits(): void {
    const spent = this.currentTurnCredits;
    if (spent === undefined) {
      /*
       * Said once, at the end of the turn. Logging only successes made
       * "Kiro never meters" and "Kiro metered a moment late"
       * indistinguishable from the one place there is to look — which is
       * how a parser that dropped every reading went unnoticed.
       */
      this.output.appendLine(
        "[usage] no cost reported for this turn yet; waiting for a reading."
      );
      this.awaitingTurnCredits = true;
      return;
    }
    this.awaitingTurnCredits = false;
    this.currentTurnCredits = undefined;
    // Banked only now, so a turn is counted once however many readings
    // arrived for it.
    this.completedCredits += spent;
    this.output.appendLine(`[usage] this turn cost ${formatCredits(spent)} credits`);
    this.events.onTurnCredits?.({ credits: spent, model: this.currentTurnModel });
  }

  /**
   * A model id as it should be read.
   *
   * Kiro's ids and names are the same string today (`claude-sonnet-4.5`
   * both ways), so this is only worth the two lines because the name is
   * resolved **here** and stored with the turn. Resolving it in the panel
   * would leave a chat reopened next month showing an id for a model that
   * has since left the list.
   */
  private modelLabel(id: string): string {
    if (!id) return "";
    return this.models.find((m) => m.modelId === id)?.name || id;
  }

  /**
   * A reading that arrived after its turn had ended.
   *
   * Deliberately silent when there is still nothing: this runs on every
   * meter notification while a wait is open, and `emitTurnCredits` has
   * already said once that there was nothing to show.
   */
  private retryTurnCredits(): void {
    if (this.currentTurnCredits === undefined) return;
    this.emitTurnCredits();
  }
  /**
   * Answer one of the panel's commands.
   *
   * The v3 engine has no command endpoint, so each is answered by whatever it
   * does have: config options for `model` and `effort`, its own method for
   * `compact`, the readings it volunteers for `context`, and a short-lived v2
   * agent for `usage`. `context` and `usage` do not touch the conversation,
   * so they can answer during a turn.
   */
  async runCommand(name: string, args: Record<string, unknown> = {}): Promise<CommandResult> {
    await this.ensureReady();
    if (!this.client || !this.sessionId) throw new Error(`${this.profile.label} is not connected.`);
    const value = String(args.value ?? "").trim();

    if (name === "context") return this.contextAnswer();
    if (name === "usage") return this.accountUsage();
    if (this.status === "busy") {
      throw new Error(`${this.profile.label} is still working on the last message.`);
    }

    switch (name) {
      case "model":
        return value ? this.modelCommand(value) : this.describeModels();
      case "effort":
        return value ? this.effortCommand(value) : this.describeEffort();
      case "compact":
        // `_kiro/session/compact` is Kiro's method.
        if (!this.profile.kiroExtras) {
          return { ok: false, text: `/compact is not available with ${this.profile.label}.` };
        }
        return this.compact();
      default:
        throw new Error(`/${name} cannot be run here.`);
    }
  }

  private contextAnswer(): CommandResult {
    const data = this.contextData;
    const breakdown = data ? readContextCommand(data) : undefined;
    if (!data || !breakdown) {
      // Kiro reports this a moment after a turn; Qoder never does.
      return {
        ok: false,
        text: this.profile.kiroExtras
          ? `${this.profile.label} has not reported its context yet.`
          : this.usage.contextPercent !== undefined
            ? `${this.profile.label} reports how full the context is, not what fills it.`
            : `${this.profile.label} has not reported its context yet.`,
      };
    }
    const lines = breakdown.categories.map(
      (category) =>
        `${category.label}: ${category.tokens.toLocaleString("en-US")} tokens (${category.percent}%)`
    );
    return { ok: true, data: { ...data, model: this.currentModelId }, text: lines.join("\n") };
  }

  /** The account figures straight from the SDK; `undefined` sends the caller to the screen capture. */
  private async qoderUsageFromSdk(): Promise<QoderUsage | undefined> {
    if (!(this.client instanceof QoderSdkClient) || !this.client.isRunning) return undefined;
    try {
      return qoderUsageFromInfo(await this.client.request("_qoder/usage", {}, 20000));
    } catch (err) {
      this.output.appendLine(`[usage] Qoder SDK usage failed, reading the screen instead: ${String(err)}`);
      return undefined;
    }
  }

  private async accountUsage(): Promise<CommandResult> {
    // Kiro's borrows a v2 agent. Qoder reports nothing over ACP, so its own
    // `/usage` screen is run invisibly and read — see `qoderUsage.ts`.
    if (this.agent === "qoder") {
      if (!this.launch) throw new Error("Qoder is not connected.");
      const usage = (await this.qoderUsageFromSdk()) ?? await fetchQoderUsage({
        command: this.launch.command,
        script: path.join(__dirname, "..", "resources", "conpty-capture.ps1"),
      });
      this.output.appendLine(`[usage] Qoder: ${JSON.stringify(usage)}`);
      return {
        ok: true,
        data: { qoder: usage },
        text: usage.rows.map((row) => `${row.label}: ${row.value}`).join("\n"),
      };
    }
    if (!this.profile.kiroExtras) {
      return { ok: false, text: `${this.profile.label} does not report plan usage to the panel.` };
    }
    if (!this.launch) throw new Error("Kiro is not connected.");
    const answer = await fetchAccountUsage(
      { ...this.launch, cwd: this.workspaceRoot() },
      (line) => this.output.appendLine(`[usage] ${line}`)
    );
    // Only after the process has gone, and never in the way of the answer.
    if (answer.sessionId && this.canTidySessions) {
      setTimeout(() => void this.deleteSession(answer.sessionId as string), 1500);
    }
    return { ok: answer.ok, data: answer.data, text: answer.text };
  }

  private describeModels(): CommandResult {
    const lines = this.models.map(
      (model) =>
        `${model.modelId === this.currentModelId ? "→" : " "} ${model.name}${
          model.creditRate ? `  ${model.creditRate}` : ""
        }`
    );
    return { ok: true, text: lines.join("\n") || `${this.profile.label} has not listed any models.` };
  }

  /** `/model haiku` works if it can only mean one model. */
  private async modelCommand(wanted: string): Promise<CommandResult> {
    const needle = wanted.toLowerCase();
    const exact = this.models.find(
      (model) => model.modelId.toLowerCase() === needle || model.name.toLowerCase() === needle
    );
    const partial = this.models.filter((model) => model.modelId.toLowerCase().includes(needle));
    const model = exact ?? (partial.length === 1 ? partial[0] : undefined);
    if (!model) {
      return {
        ok: false,
        text: partial.length
          ? `"${wanted}" could be ${partial.map((m) => m.modelId).join(", ")}.`
          : `${this.profile.label} has no model called "${wanted}".`,
      };
    }
    // Not remembered: a command typed into one conversation is not a new default.
    await this.setModel(model.modelId, false);
    return { ok: true, text: `Model set to ${model.name}.` };
  }

  private describeEffort(): CommandResult {
    const effort = this.effort;
    if (!effort) return { ok: false, text: `${this.modelLabel(this.currentModelId)} has no effort levels.` };
    const current = effort.levels.find((level) => level.value === effort.current);
    return {
      ok: true,
      text: `Effort is ${current?.name ?? effort.current}. Levels: ${effort.levels
        .map((level) => level.value)
        .join(", ")}.`,
    };
  }

  private async effortCommand(wanted: string): Promise<CommandResult> {
    if (!this.effort) return this.describeEffort();
    const level = wanted.toLowerCase() === "default" ? this.effort.defaultLevel ?? "" : wanted.toLowerCase();
    try {
      await this.setEffort(level);
    } catch (err) {
      return { ok: false, text: err instanceof Error ? err.message : String(err) };
    }
    return this.describeEffort();
  }

  /** Answers once it has finished, unlike the v2 command it replaces. */
  private async compact(): Promise<CommandResult> {
    this.setStatus("busy");
    try {
      const result = await this.client!.request(
        "_kiro/session/compact",
        { sessionId: this.sessionId },
        COMPACT_TIMEOUT_MS
      );
      const ok = result?.success !== false;
      if (ok) {
        this.turnLog = [];
        this.endSavedContext();
      }
      return {
        ok,
        text: ok
          ? `Compacted. The context reading updates with ${this.profile.label}'s next reply.`
          : `${this.profile.label} could not compact this conversation.`,
      };
    } finally {
      if (this.currentStatus === "busy") this.setStatus("ready");
    }
  }

  /** Fold the numbers read out of a /usage report into the live usage. */
  /**
   * Whether the strip is showing the figure Kiro saved for a reopened chat.
   * `/context` answers with the same text-based estimate the load does, so
   * while this is true its percentage must not replace the saved one.
   */
  get showsSavedContext(): boolean {
    return this.contextFromSave;
  }

  /** A command changed the conversation, so the save no longer describes it. */
  endSavedContext(): void {
    this.contextFromSave = false;
  }

  /**
   * The context reading as it stands, for callers that need to notice it move.
   *
   * `runSlashCommand` arms a `/compact` with the figure it started from and
   * watches for the next reading to differ — that later reading is compaction
   * landing. A copy is handed back so a caller cannot edit the live usage.
   */
  get usageSnapshot(): UsageInfo {
    return { ...this.usage };
  }

  mergeUsage(extra: Partial<UsageInfo>): UsageInfo {
    this.usage = { ...this.usage, ...extra };
    const snapshot = { ...this.usage };
    this.events.onUsage(snapshot);
    return snapshot;
  }

  /**
   * A conversation Kiro has just opened and nobody has used.
   *
   * Recorded in two places on purpose. The set answers "may `+` hand this
   * same session back", which is only ever about this window. The stored list
   * outlives the window, because the commonest way to make an empty session is
   * to open the panel and then close VS Code — by the time anything could tidy
   * it, the process that knew about it is gone.
   */
  private noteSessionCreated(sessionId: string): void {
    if (!isSessionId(sessionId) || !this.canTidySessions) return;
    this.unspoken.add(sessionId);
    void this.store?.update(UNUSED_SESSIONS_KEY, rememberUnused(this.storedUnused(), sessionId));
  }

  /**
   * This session is somebody's conversation now — leave it alone for good.
   *
   * Called when a prompt goes out, and by the panel whenever a chat record is
   * written against it. The second one matters because a chat can hold
   * something worth reopening without a prompt ever being sent: a `/help` card
   * is answered in the webview, and a record pointing at a deleted session
   * would open read-only with no way to say why.
   */
  retainSession(sessionId: string | undefined): void {
    if (!sessionId || !this.unspoken.has(sessionId)) return;
    this.unspoken.delete(sessionId);
    void this.store?.update(UNUSED_SESSIONS_KEY, forgetUnused(this.storedUnused(), sessionId));
  }

  private storedUnused(): string[] {
    return this.store?.get<string[]>(UNUSED_SESSIONS_KEY, []) ?? [];
  }

  /**
   * Hand the empty ones back to Kiro.
   *
   * Runs once per connection, against the list as it stands, and each delete
   * is gated on the conversation log actually being empty — the list is a
   * hint, and two windows sharing one `globalState` can lose an entry's
   * removal. `busy` means another window still has it open, which is not a
   * failure and is kept for next time; everything else is dropped rather than
   * asked again forever, because an older Kiro without the flag would answer
   * the same way every start.
   */
  private async tidyUnusedSessions(): Promise<void> {
    if (!this.canTidySessions || !this.store || !this.launch) return;
    const candidates = this.storedUnused()
      .filter((id) => id !== this.sessionId && !this.unspoken.has(id))
      .slice(0, MAX_PER_SWEEP);
    if (candidates.length === 0) return;

    let list = this.storedUnused();
    for (const id of candidates) {
      if (!isEmptySession(id)) {
        // Something was said into it after all, or it is already gone.
        list = forgetUnused(list, id);
        continue;
      }
      // Not yet. Stays on the list for a later start.
      if (!emptyLongEnough(id)) continue;
      const outcome = await this.deleteSession(id);
      if (outcome === "busy") continue;
      list = forgetUnused(list, id);
    }
    await this.store.update(UNUSED_SESSIONS_KEY, list);
  }

  /** A v3 session over ACP; an older one through `kiro-cli chat --delete-session`. */
  private deleteSession(sessionId: string): Promise<DeleteOutcome> {
    if (isV3Session(sessionId)) {
      if (!this.client?.isRunning) return Promise.resolve<DeleteOutcome>("failed");
      return this.client.request("session/delete", { sessionId }, 15000).then(
        () => {
          this.output.appendLine(`Removed the empty session ${sessionId}.`);
          return "deleted" as DeleteOutcome;
        },
        (err) => {
          this.output.appendLine(`Left the empty session ${sessionId} alone: ${String(err)}`);
          return "failed" as DeleteOutcome;
        }
      );
    }
    const launch = this.launch;
    if (!launch) return Promise.resolve<DeleteOutcome>("failed");
    const args = deleteSessionArgs(launch.launchArgs, sessionId);
    return new Promise<DeleteOutcome>((resolve) => {
      const viaShell = needsShell(launch.command);
      const child = spawn(
        viaShell ? [launch.command, ...args].map(quote).join(" ") : launch.command,
        viaShell ? [] : args,
        {
          shell: viaShell,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
          // The same environment the agent gets, or a Kiro that needs it to
          // find its config answers differently here than over ACP.
          env: { ...process.env, ...launch.env },
        }
      );
      let output = "";
      child.stdout?.on("data", (chunk) => (output += chunk));
      child.stderr?.on("data", (chunk) => (output += chunk));
      child.on("error", (err) => {
        this.output.appendLine(`Could not tidy session ${sessionId}: ${err.message}`);
        resolve("failed");
      });
      child.on("exit", (code) => {
        const outcome = readDeleteOutcome(code, output);
        this.output.appendLine(
          outcome === "deleted"
            ? `Removed the empty session ${sessionId}.`
            : `Left the empty session ${sessionId} alone (${outcome}): ${output.trim()}`
        );
        resolve(outcome);
      });
    });
  }

  cancel(): void {
    this.turnCancelled = true;
    this.wakeTokenRetry?.();
    this.changeReviewer.cancelPending();
    this.cancelQueuedPermissions();
    if (this.client?.isRunning && this.sessionId) {
      this.client.notify("session/cancel", { sessionId: this.sessionId });
    }
  }

  /**
   * A new conversation.
   *
   * A session nothing was ever said into *is* a new conversation, so it is
   * handed straight back rather than replaced — otherwise pressing `+` twice
   * leaves two empty conversations on disk and restarts Kiro for nothing.
   * `restart: true` is the title bar's command, which promises an agent that
   * has actually been restarted; that is the escape hatch when Kiro wedges, so
   * it must never be answered with the same process.
   */
  async newSession(options: { restart?: boolean } = {}): Promise<void> {
    this.turnCancelled = true;
    this.wakeTokenRetry?.();
    this.changeReviewer.cancelPending();
    this.cancelQueuedPermissions();

    /*
     * The agent already running is kept whenever it can be.
     *
     * A new conversation only needs a new session id, and `session/new` on
     * the live process answers in well under a second. Killing kiro-cli and
     * starting it again — which is what this did from the first version — put
     * the panel through "Starting Kiro…" for every "+": the composer locked
     * and a spinner sat under the empty-chat placeholder for the several
     * seconds the relaunch took, for a conversation that had not begun.
     *
     * Two cases still restart. `restart: true` is the `kiroChat.restart`
     * command, whose whole point is a fresh process when Kiro has wedged. And
     * a turn still running has to go with its process: notifications are not
     * filtered by session id, so a prompt left running on the old session
     * would stream its reply into the new chat.
     *
     * And the one the reuse itself creates: a fresh process reread its setup,
     * and a reused one does not. `launchIsCurrent` is checked last, because
     * it reads the config folders, and restarts when anything Kiro took in at
     * startup has changed since. See `launchInputs.ts`.
     */
    const live =
      !options.restart &&
      this.client?.isRunning === true &&
      this.connected === this.client &&
      this.status !== "busy" &&
      this.launchIsCurrent();

    /*
     * A session nothing was said into is already the new conversation, and
     * its context reading is Kiro's own figure for it: the metadata that
     * follows `session/new` names the empty session's usage — about 6% for
     * the system prompt and context files, measured against kiro-cli 2.21.4.
     * Clearing it here blanked the chip until the first turn ended, for a
     * chat whose reading Kiro had just sent; Restart followed by "+" hit it
     * every time. Nothing was spent in it, so the credit side is reset
     * regardless. A saved figure is never kept: that belongs to a loaded
     * chat, which is never unspoken, but a load still in flight when "+" is
     * pressed could leave it set.
     */
    const reuse = live && this.sessionId !== undefined && this.unspoken.has(this.sessionId);
    const context = reuse && !this.contextFromSave ? this.usage.contextPercent : undefined;

    // Only what belonged to the conversation that just ended. The plan
    // figures describe the account and are still true; wiping them made the
    // credits you had just fetched vanish for pressing "+".
    this.completedCredits = 0;
    this.currentTurnCredits = undefined;
    this.awaitingTurnCredits = false;
    this.usage = clearSessionUsage(this.usage);
    if (context !== undefined) this.usage = { ...this.usage, contextPercent: context };
    // A new conversation starts from a known zero, and its readings are live.
    this.creditsUnknown = false;
    this.contextFromSave = false;
    // Posted in the reuse case too: the panel emptied its chip on `cleared`,
    // and only this refills it.
    this.events.onUsage({ ...this.usage });

    if (reuse) {
      this.output.appendLine(`Reusing the empty session ${this.sessionId} for the new chat.`);
      this.setStatus("ready");
      return;
    }

    if (live) {
      // Through `ensureReady`, not `createSession` directly: a message sent
      // while the id is still on its way joins this same promise instead of
      // starting a second conversation. `connect` returns at once for a
      // client that is already up, so no "starting" is announced. The old
      // session stays open in the process, exactly as a load leaves the one
      // it came from.
      this.sessionId = undefined;
      await this.ensureReady();
      return;
    }

    this.sessionId = undefined;
    this.client?.stop();
    this.client = undefined;
    this.setStatus("stopped");
    await this.ensureReady();
  }

  dispose(): void {
    this.changeReviewer.dispose();
    this.turnDiff.dispose();
    this.cancelQueuedPermissions();
    this.client?.stop();
    this.client = undefined;
    this.sessionId = undefined;
    this.wakeTokenRetry?.();
  }

  // ---- models ---------------------------------------------------------

  private readModels(session: any): void {
    const config = this.applyConfig(session?.configOptions);
    this.output.appendLine(
      config
        ? `${this.profile.label} offers ${config.models.length} model(s); current is "${config.currentModelId}".`
        : `${this.profile.label} sent no model list.`
    );
  }

  /** The one place the model list and effort are written. */
  private applyConfig(options: unknown): SessionConfig | undefined {
    const config = readSessionConfig(options);
    if (!config) return undefined;
    this.models = config.models;
    this.currentModelId = config.currentModelId;
    this.modelConfigId = config.modelConfigId;
    this.effort = config.effort;
    this.events.onModels(this.models, this.currentModelId, this.effort);
    this.restoreSavedModel();
    return config;
  }

  /**
   * Put the remembered model back, once Kiro has listed it.
   *
   * `session/new` can answer before Kiro has fetched its model list, and the
   * list then follows as a `config_option_update`. Measured against 3.1.0,
   * setting a model inside that window leaves the option holding that one id
   * and no effort at all, so this waits until the id is actually on offer.
   */
  private restoreSavedModel(): void {
    const saved = this.savedModelToRestore;
    if (!this.sessionId) {
      if (!saved && !this.effortToRestore) this.finishModelRestore();
      return;
    }
    // Before the list arrives there is no effort option to read either.
    if (this.models.length < 2 && (this.effortToRestore || saved)) {
      if (!saved || !this.models.some((model) => model.modelId === saved)) return;
    }
    if (!saved) {
      this.restoreSavedEffort();
      return;
    }
    const listed = this.models.some((model) => model.modelId === saved);
    this.savedModelToRestore = undefined;
    if (!listed) {
      this.output.appendLine(`The remembered model "${saved}" is no longer offered.`);
      this.restoreSavedEffort();
      return;
    }
    if (saved === this.currentModelId) {
      this.restoreSavedEffort();
      return;
    }
    // `setModel` puts the effort remembered for that model back itself.
    this.effortToRestore = false;
    this.setModel(saved, false)
      .catch((err) => this.output.appendLine(`Could not restore model "${saved}": ${String(err)}`))
      .finally(() => this.finishModelRestore());
  }

  /** The last step of a new conversation's restore; the first message waits for it. */
  private restoreSavedEffort(): void {
    if (!this.effortToRestore) {
      this.finishModelRestore();
      return;
    }
    this.effortToRestore = false;
    this.applyRememberedEffort()
      .catch((err) => this.output.appendLine(`Could not restore effort: ${String(err)}`))
      .finally(() => this.finishModelRestore());
  }

  /** A new wait for the remembered model, replacing any earlier one. */
  private armModelRestore(): void {
    this.finishModelRestore();
    this.modelRestore = new Promise<void>((resolve) => (this.settleModelRestore = resolve));
  }

  private finishModelRestore(): void {
    const settle = this.settleModelRestore;
    this.settleModelRestore = undefined;
    settle?.();
  }

  /**
   * Hold a message until the remembered model is set — but not for ever. A
   * model list that never arrives would otherwise stop every message, and
   * sending on the default is the lesser fault.
   */
  private async awaitModelRestore(): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<void>((resolve) => (timer = setTimeout(resolve, MODEL_RESTORE_WAIT_MS)));
    await Promise.race([this.modelRestore, limit]);
    clearTimeout(timer);
  }

  getModels(): { models: ModelInfo[]; currentModelId: string; effort?: EffortState } {
    return { models: this.models, currentModelId: this.currentModelId, effort: this.effort };
  }

  getUsage(): UsageInfo {
    return { ...this.usage };
  }

  /**
   * Write one config option and answer with what Kiro now says.
   *
   * The answer has to be read, because a value Kiro does not accept is not an
   * error: measured against 3.1.0, `effortLevel: "bogus"` answers success with
   * the old value still in place.
   */
  private async setConfigOption(configId: string, value: string): Promise<SessionConfig | undefined> {
    if (!this.client?.isRunning || !this.sessionId) {
      throw new Error(`${this.profile.label} is not connected yet.`);
    }
    const result = await this.client.request(
      "session/set_config_option",
      { sessionId: this.sessionId, configId, value },
      10000
    );
    return this.applyConfig(result?.configOptions);
  }

  /**
   * Switch model. Kiro resets effort to the new model's default, so the level
   * remembered for that model is put back after — unless the caller is about
   * to set one itself, as a rewind does.
   */
  async setModel(modelId: string, remember = true, withEffort = true): Promise<void> {
    const config = await this.setConfigOption(this.modelConfigId, modelId);
    if (config?.currentModelId !== modelId) {
      throw new Error(`${this.profile.label} did not switch to "${modelId}".`);
    }
    this.output.appendLine(`Model set to "${modelId}".`);
    if (remember) {
      await vscode.workspace
        .getConfiguration("kiroChat")
        .update(this.modelSettingKey(), modelId, vscode.ConfigurationTarget.Global);
    }
    if (withEffort) {
      // The model did switch; a level that will not apply is logged, not thrown.
      await this.applyRememberedEffort().catch((err) =>
        this.output.appendLine(`Could not restore effort for "${modelId}": ${String(err)}`)
      );
    }
  }

  /**
   * Set how hard the current model thinks, from the next message on.
   *
   * Lasts for this conversation and survives it being reopened. With
   * `remember` — the picker, not `/effort`, for the reason `/model` does not
   * write the setting — it is also the level this model starts on in a new
   * chat, and when it is switched back to. Kept per model: Kiro resets effort
   * on a model change, and a level one model has may not exist on the next.
   */
  async setEffort(level: string, remember = false): Promise<void> {
    const effort = this.effort;
    if (!effort) throw new Error("This model has no effort levels.");
    if (!effort.levels.some((candidate) => candidate.value === level)) {
      throw new Error(`"${level}" is not one of ${effort.levels.map((l) => l.value).join(", ")}.`);
    }
    const config = await this.setConfigOption(effort.configId, level);
    if (config?.effort?.current !== level) throw new Error(`${this.profile.label} did not set effort to "${level}".`);
    this.output.appendLine(`Effort set to "${level}".`);
    if (remember && this.currentModelId) {
      await vscode.workspace
        .getConfiguration("kiroChat")
        .update(
          "effortByModel",
          { ...this.rememberedEfforts(), [this.currentModelId]: level },
          vscode.ConfigurationTarget.Global
        );
    }
  }

  // ---- messages coming from Kiro -------------------------------------

  private handleNotification(method: string, params: any): void {
    if (method === "_kiro.dev/metadata" || method === "kiro.dev/metadata") {
      /*
       * Only the conversation on screen. During a load that is the one being
       * loaded, not `sessionId`, which still names the chat being left until
       * the load answers. A reading that names no session is taken, as before.
       */
      const expected = this.loadingSessionId ?? this.sessionId;
      if (params?.sessionId && expected && params.sessionId !== expected) return;
      this.readUsage(params);
      return;
    }
    /*
     * Which skills this conversation can reach for.
     *
     * Sent once a session exists and again whenever the set changes, so the
     * panel listens rather than walking `.kiro/skills` itself: Kiro reads
     * both the workspace folder and the user's own, a bundled one has no
     * folder at all, and the report is what Kiro actually loaded rather than
     * what is on disk near us.
     *
     * Nothing clears this between conversations, deliberately. Measured
     * against 3.1.0, the report lands *before* `session/new` answers, so a
     * reset anywhere after that call wipes the very notification it was
     * meant to make room for — and there is nothing to make room for anyway:
     * the panel keeps one `cwd` for its whole life, so the skills a new chat
     * in it can reach are the ones the last chat could. `+` on an untouched
     * session is not even a new session, and would have had its list emptied
     * with nothing coming to refill it.
     */
    if (bareMethod(method) === "progressive_context/items_changed") {
      const skills = readProgressiveContext(params);
      // `undefined` is a report that could not be read, which says nothing
      // about the skills: keep the last list that could be.
      if (skills) {
        this.skills = skills;
        this.skillsReported = true;
        this.output.appendLine(
          `[skills] ${skills.length ? skills.map((s) => s.name).join(", ") : "none"}`
        );
        this.events.onSkills?.(skills);
      }
      return;
    }
    if (bareMethod(method) === "customAgent/config_error") {
      const problem = readAgentConfigError(params);
      if (problem) {
        this.output.appendLine(`Kiro could not load the agent ${problem.path}: ${problem.reason}`);
        this.events.onAgentConfigError?.(problem);
      }
      return;
    }
    if (!isSessionUpdate(method)) {
      this.output.appendLine(`[notify] ${method}`);
      return;
    }

    const update = params?.update ?? params;
    const kind = normaliseKind(update?.sessionUpdate ?? update?.type ?? update?.kind);

    /*
     * Read before the replay check: a load's context and credit figures are
     * the reopened chat's real ones, unlike the messages it repeats.
     */
    if (kind === "config_option_update" || kind === "session_info_update") {
      const expected = this.loadingSessionId ?? this.sessionId;
      if (params?.sessionId && expected && params.sessionId !== expected) return;
      if (kind === "config_option_update") this.applyConfig(update.configOptions);
      else this.readSessionInfoUpdate(update?._meta?.kiro);
      return;
    }

    // The panel draws from its own store, so a replay is not painted. The flag
    // also catches what arrives after `session/load` has already answered.
    if (this.replaying || update?._meta?.kiro?.replay === true) {
      this.noteReplayed(kind, update);
      return;
    }

    // Some builds attach the meter to an ordinary update rather than sending a
    // metadata notification of its own. Reading both is what keeps the strip
    // from staying empty for a whole conversation.
    if (
      params?.contextUsagePercentage !== undefined ||
      params?.meteringUsage !== undefined
    ) {
      this.readUsage(params);
    } else if (
      update?.contextUsagePercentage !== undefined ||
      update?.meteringUsage !== undefined
    ) {
      this.readUsage(update);
    }

    // Kiro is working on it, so a refusal after this is not one to resend.
    if (
      kind === "agent_message_chunk" ||
      kind === "agent_thought_chunk" ||
      kind === "tool_call_chunk" ||
      kind === "tool_call" ||
      kind === "tool_call_update"
    ) {
      this.turnBegan = true;
    }

    switch (kind) {
      case "agent_message_chunk": {
        const text = contentToText(update.content);
        this.noteReplySnippet(text);
        this.events.onText(text);
        break;
      }
      case "agent_thought_chunk": {
        this.events.onThought(contentToText(update.content));
        break;
      }
      // `tool_call_chunk` is the first word that a step is starting, and it
      // arrives before `tool_call` has worked out a title. Ignoring it left
      // the panel saying only "Working…" for the whole of that gap.
      case "tool_call_chunk":
      case "tool_call":
      case "tool_call_update": {
        this.observeToolPaths(update);
        const tool = describeTool(update);
        this.output.appendLine(
          `[tool] ${tool.status} ${tool.title}${tool.purpose ? ` — ${tool.purpose}` : ""}`
        );
        this.events.onTool(tool);
        // A step that has finished is an edit that has landed. Review it now,
        // while it is the only one, rather than banking it for the end.
        this.reviewFinishedTool(update, tool.status);
        break;
      }
      case "turn_end":
        this.events.onTurnEnd(update.stopReason);
        break;
      default:
        this.output.appendLine(`[update] ${kind}`);
    }
  }

  private noteReplySnippet(text: string): void {
    const turn = this.turnLog[this.turnLog.length - 1];
    if (turn && !turn.snippet && text.trim()) turn.snippet = text.trim().slice(0, 120);
  }

  /** A replayed message is not drawn, but it is a point `/rewind` can go back to. */
  private noteReplayed(kind: string, update: any): void {
    const text = contentToText(update?.content);
    if (kind === "agent_message_chunk") {
      this.noteReplySnippet(text);
      return;
    }
    if (kind !== "user_message_chunk") return;
    const id = String(update?._meta?.kiro?.messageId ?? "");
    if (!id) return;
    const last = this.turnLog[this.turnLog.length - 1];
    const firstLine = text.trim().split("\n")[0].slice(0, 200);
    if (last?.id === id) {
      if (!last.label) last.label = firstLine;
    } else {
      this.turnLog.push({ id, label: firstLine, snippet: "" });
    }
  }

  /** Context, credits and turn bookkeeping, which v3 sends as session info. */
  private readSessionInfoUpdate(kiro: any): void {
    if (!kiro) return;
    const reading = readSessionInfo(kiro);
    if (reading.userMessageId && !reading.replay) {
      this.turnLog.push({ id: reading.userMessageId, label: this.turnLabel, snippet: "" });
    }
    if (reading.compacted && !reading.replay) this.turnLog = [];
    if (reading.context) this.contextData = reading.context;

    if (reading.contextPercent !== undefined || (reading.turnCredits !== undefined && !reading.replay)) {
      // What a past turn cost is not what this turn cost.
      this.applyMeter({
        contextPercent: reading.contextPercent,
        turnCredits: reading.replay ? undefined : reading.turnCredits,
      });
    }

    if (reading.sessionCredits !== undefined) {
      // Kiro's own total replaces ours, leaving out the turn not yet banked so
      // that `emitTurnCredits` arrives at the same figure.
      this.completedCredits = reading.sessionCredits - (this.currentTurnCredits ?? 0);
      this.creditsUnknown = false;
      this.usage = { ...this.usage, sessionCredits: reading.sessionCredits };
      this.events.onUsage({ ...this.usage });
    }
  }

  /** Fold whatever a notification carried into the running totals. */
  private readUsage(params: any): void {
    this.applyMeter(readMeter(params));
  }

  private applyMeter(reading: MeterReading): void {
    // While a reopened chat shows the figure Kiro saved, the reading Kiro
    // sends on load is only a text-based estimate — about half the real
    // figure — so it does not replace it. The first turn ends that.
    if (reading.contextPercent !== undefined && !this.contextFromSave) {
      this.usage = { ...this.usage, contextPercent: reading.contextPercent };
    }
    /*
     * The conversation's total is ours to keep, because nothing sends one.
     *
     * `meteringUsage` is the cost of a single turn — three turns of one
     * session reported 0.0615, 0.0451 and 0.0427, each beside a
     * `turnDurationMs` for that turn alone. Treating it as a running total
     * would have made the strip fall as the conversation went on. The
     * current turn's reading is replaced rather than added to, and banked
     * into `completedCredits` only when the turn ends, so a turn metered
     * twice is still counted once.
     */
    if (reading.turnCredits !== undefined) {
      this.currentTurnCredits = reading.turnCredits;
      // With the earlier cost unknown, a total would be only the turns since
      // reopening, dressed as the whole chat. The turn's own line still shows.
      if (!this.creditsUnknown) {
        this.usage = {
          ...this.usage,
          sessionCredits: this.completedCredits + reading.turnCredits,
        };
      }
    }
    this.events.onUsage({ ...this.usage });
    // A reading that came in after its turn had already ended. The panel
    // takes a cost arriving after the bubble was stored — the `recorded`
    // branch in `noteTurnCredits` — so it still lands on the right turn.
    if (this.awaitingTurnCredits) this.retryTurnCredits();
  }
  private async handleRequest(method: string, params: any): Promise<any> {
    switch (method) {
      case "fs/read_text_file":
      case "fs/readTextFile":
        return { content: await this.readFile(params) };
      case "fs/write_text_file":
      case "fs/writeTextFile":
        await this.writeFile(params);
        return null;
      case "session/request_permission":
        return this.askPermission(params);
      default:
        throw new Error(`Unsupported request: ${method}`);
    }
  }

  /**
   * The security boundary. Every path Kiro asks for goes through here — do not
   * route file access around it.
   *
   * Containment is tested against the *real* locations, not the paths as
   * written. Resolving the string defeats `../`, but it says nothing about a
   * symlink or a Windows junction inside the workspace pointing out of it:
   * that resolves to an in-workspace string and used to be accepted, which is
   * not what the README promises. `realPathOf` handles a file that does not
   * exist yet by resolving the nearest existing ancestor.
   *
   * The path handed back is still the one that was asked for, not its resolved
   * form, so a link inside the workspace keeps working as a link once it has
   * been shown to lead somewhere allowed.
   */
  private resolveInsideWorkspace(target: string): string {
    const full = path.resolve(this.workspaceRoot(), target);
    if (isInsideAnyRoot(this.workspaceRoots(), full)) return full;
    throw new Error(`Path is outside the open folders: ${target}`);
  }

  /*
   * Deliberately no size cap on what this will read.
   *
   * A large file is a memory spike at both ends, but a file Kiro asks for is
   * one it needs to answer the question it was given, and refusing at some
   * arbitrary threshold would fail the turn for a reason the user cannot see or
   * act on. Kiro already asks for `line`/`limit` when it only wants part of a
   * file, which is the mechanism that actually keeps these reads small.
   */
  private async readFile(params: any): Promise<string> {
    const full = this.resolveInsideWorkspace(String(params?.path ?? ""));
    const text = await fs.readFile(full, "utf8");
    const startLine = Number(params?.line ?? 0);
    const limit = params?.limit === undefined ? undefined : Number(params.limit);
    if (!startLine && limit === undefined) return text;
    const lines = text.split("\n");
    const from = startLine > 0 ? startLine - 1 : 0;
    return lines.slice(from, limit === undefined ? undefined : from + limit).join("\n");
  }

  private async writeFile(params: any): Promise<void> {
    if (this.turnReadOnly) {
      throw new Error("Plan mode is read-only. The proposed file edit was not applied.");
    }
    const allowWrites = vscode.workspace
      .getConfiguration("kiroChat")
      .get<boolean>("allowFileWrites", true);
    if (!allowWrites) {
      throw new Error("File writing is turned off in Kiro Chat settings.");
    }
    const full = this.resolveInsideWorkspace(String(params?.path ?? ""));
    this.clientReviewedPaths.add(this.pathKey(full));
    const proposed = String(params?.content ?? "");
    const before = await this.readExistingFile(full);

    // Do not interrupt the turn for a write that would change nothing.
    if (before.exists && before.content === proposed) return;

    let approved = proposed;
    const reviewWrites = vscode.workspace
      .getConfiguration("kiroChat")
      .get<boolean>("reviewFileWrites", true);
    const landed: AppliedState = {};
    if (reviewWrites) {
      const relative = this.displayPath(full);
      const decision = await this.changeReviewer.review({
        path: relative,
        sourcePath: full,
        before: before.content,
        after: proposed,
        creating: !before.exists,
        applyContent: this.createReviewApplier(full, before, landed),
      });
      this.answeredPaths.add(this.pathKey(full));
      if (!decision.accepted) {
        throw new Error(`Changes to ${relative} were rejected by the user.`);
      }
      approved = decision.content;

      // A review may be open for a while. Never overwrite typing, formatting,
      // or another tool's write that happened after the diff was calculated.
      const current = await this.readExistingFile(full);
      // Per-hunk acceptance writes through immediately. If the reviewer has
      // already produced the final content, there is nothing left to apply.
      if (current.exists && current.content === approved) return;
      // What the applier left is equally final, even when a formatter moved it
      // away from the accepted text on the way to disk.
      if (current.exists === landed.exists && current.content === landed.content) return;
      if (current.exists !== before.exists || current.content !== before.content) {
        throw new Error(
          `${relative} changed while its review was open. The approved changes were not applied.`
        );
      }
    }

    if (before.exists && before.content === approved) return;
    await this.writeFileContent(full, approved);
  }

  private async readExistingFile(
    full: string
  ): Promise<{ exists: boolean; content: string }> {
    try {
      return { exists: true, content: await fs.readFile(full, "utf8") };
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
        return { exists: false, content: "" };
      }
      throw err;
    }
  }

  /**
   * Write through VS Code rather than straight to disk, so the change lands on
   * the file's undo stack and Ctrl+Z puts it back.
   *
   * A raw `fs.writeFile` is invisible to the editor: the document quietly
   * reloads with no undo entry, which makes an accepted change permanent and
   * leaves the chat's own undo as the only way back. Anything the user can
   * accept they must be able to undo the ordinary way, in the file, where they
   * are already looking.
   *
   * Returns false if the edit could not be made that way — a file that is not
   * openable as text, or a rejected edit — so the caller can fall back to
   * writing it directly. A change on disk without undo still beats no change.
   */
  private async writeThroughEditor(full: string, content: string): Promise<boolean> {
    const uri = vscode.Uri.file(full);
    try {
      let document: vscode.TextDocument | undefined;
      try {
        document = await vscode.workspace.openTextDocument(uri);
      } catch {
        document = undefined;
      }

      const edit = new vscode.WorkspaceEdit();
      if (document) {
        const end = document.positionAt(document.getText().length);
        edit.replace(uri, new vscode.Range(new vscode.Position(0, 0), end), content);
      } else {
        edit.createFile(uri, { overwrite: true, contents: Buffer.from(content, "utf8") });
      }
      if (!(await vscode.workspace.applyEdit(edit))) return false;
      // applyEdit leaves the document dirty; the file on disk is what Kiro and
      // the rest of this class read back, so it has to be saved.
      if (document) await document.save();
      return true;
    } catch (err) {
      this.output.appendLine(
        `Could not write ${this.displayPath(full)} through the editor: ` +
          `${err instanceof Error ? err.message : String(err)}`
      );
      return false;
    }
  }

  /** Write a file, preferring the undoable route. */
  private async writeFileContent(full: string, content: string): Promise<void> {
    if (await this.writeThroughEditor(full, content)) return;
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, content, "utf8");
  }

  /**
   * Apply accepted hunks as soon as their CodeLens action is clicked. Every
   * write is conditional on the exact state produced by the previous action,
   * so typing or another tool touching the file aborts instead of being lost.
   */
  private createReviewApplier(
    full: string,
    before: { exists: boolean; content: string },
    landed?: AppliedState
  ): (content: string, exists: boolean) => Promise<void> {
    let expected = { ...before };
    const record = (exists: boolean, content: string): void => {
      expected = { exists, content };
      if (landed) {
        landed.exists = exists;
        landed.content = content;
      }
    };
    return async (content, exists) => {
      const current = await this.readExistingFile(full);
      if (current.exists !== expected.exists || current.content !== expected.content) {
        throw new Error("The file changed outside the review.");
      }

      if (exists) {
        await this.writeFileContent(full, content);
        /*
         * Track the file, not the request.
         *
         * Writing through the editor means saving, and saving runs the save
         * participants — format-on-save among them — so what lands is not
         * necessarily byte for byte what was accepted. Recording the request
         * instead would make the next hunk look like somebody else editing
         * the file, and every decision after the first would be refused: the
         * review would never settle and the accepted change would never
         * arrive. Re-read and believe the disk.
         */
        const written = await this.readExistingFile(full);
        record(written.exists, written.content);
        return;
      }

      try {
        await fs.unlink(full);
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") throw err;
      }
      record(false, "");
    };
  }

  /**
   * Kiro CLI 2.21 performs its built-in FileWrite tools itself, even though
   * this ACP client advertises fs/write_text_file. Snapshot attached files at
   * the start of the turn, then add any other path as soon as its tool call is
   * announced. This gives the review flow the real pre-edit content.
   */
  private beginTurnFileCapture(blocks: ContentBlock[]): void {
    this.turnBaselines.clear();
    this.directFileChanges.clear();
    this.toolTouchedPaths.clear();
    this.reviewBaselines.clear();
    this.toolCallPaths.clear();
    this.settledToolCalls.clear();
    this.observedWriteTools.clear();
    this.clientReviewedPaths.clear();
    this.answeredPaths.clear();
    this.turnCancelled = false;
    // Continuing the conversation is keeping the last turn. Left in place,
    // "Reject all" on a live review mid-turn also restored every file the
    // previous turn had changed — files this turn may already build on.
    this.lastTurnBaselines = [];

    for (const block of blocks) {
      if (block.type !== "resource_link") continue;
      try {
        const uri = vscode.Uri.parse(block.uri);
        if (uri.scheme !== "file") continue;
        const full = this.resolveInsideWorkspace(uri.fsPath);
        this.captureBaseline(full);
      } catch {
        // A resource outside the workspace is never writable through this
        // extension and does not belong in the turn's change set.
      }
    }
  }

  private pathKey(full: string): string {
    const normal = path.normalize(full);
    return process.platform === "win32" ? normal.toLowerCase() : normal;
  }

  /**
   * A pre-turn copy of one file, or undefined when there is nothing usable.
   *
   * Anything that is not simply a missing file — an unreadable path, a
   * directory, something implausibly large — comes back undefined rather than
   * throwing. A baseline that could not be taken is not the same as a file
   * that does not exist, and recording it as the latter would put a wrong
   * entry in the undo set. Throwing was worse still: baselines are now taken
   * for every file a tool mentions, so one unreadable path would have taken
   * `reportTurnChanges` down with it and lost the whole keep-or-undo card.
   */
  private snapshotSync(full: string): FileSnapshot | undefined {
    try {
      const stat = fsSync.statSync(full);
      if (!stat.isFile()) return undefined;
      if (stat.size > MAX_BASELINE_BYTES) {
        this.output.appendLine(
          `Not snapshotting ${this.displayPath(full)}: ${stat.size} bytes is past the limit.`
        );
        return undefined;
      }
      return { full, exists: true, content: fsSync.readFileSync(full, "utf8") };
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
        return { full, exists: false, content: "" };
      }
      this.output.appendLine(
        `Could not snapshot ${this.displayPath(full)}: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
      return undefined;
    }
  }

  private captureBaseline(full: string): FileSnapshot | undefined {
    const key = this.pathKey(full);
    const saved = this.turnBaselines.get(key);
    if (saved) return saved;
    const snapshot = this.snapshotSync(full);
    if (snapshot) this.turnBaselines.set(key, snapshot);
    return snapshot;
  }

  /**
   * Every workspace path a tool update mentions, however it names them.
   *
   * Kiro puts a path in more places than one, and reading only `rawInput.path`
   * missed most of them. The payload captured in `test/toolSteps.test.js` for
   * a single read carries the path twice — once in `locations`, once in
   * `rawInput.operations[].path` — and in neither of the places this used to
   * look. A path that is never found is a file that is never snapshotted, and
   * therefore never reviewed.
   */
  private candidatePaths(update: any): string[] {
    const raw = update?.rawInput ?? update?.input ?? update?.toolCall?.rawInput;
    const locations = (value: any) =>
      Array.isArray(value) ? value.map((entry: any) => entry?.path) : [];

    const candidates: unknown[] = [
      raw?.path,
      raw?.filePath,
      raw?.file_path,
      ...locations(update?.locations),
      ...locations(update?.toolCall?.locations),
      ...locations(raw?.operations),
    ];
    return candidates.filter((value): value is string => typeof value === "string" && !!value);
  }

  /** Whether a tool names any path outside the open folders. */
  private mentionsOutsidePath(update: any): boolean {
    return this.candidatePaths(update).some((value) => {
      try {
        this.resolveInsideWorkspace(value);
        return false;
      } catch {
        return true;
      }
    });
  }

  private pathsMentionedBy(update: any): string[] {
    const out: string[] = [];
    for (const value of this.candidatePaths(update)) {
      try {
        const full = this.resolveInsideWorkspace(value);
        if (!out.includes(full)) out.push(full);
      } catch {
        // Outside the open folders, so never writable through this extension
        // and not part of the turn's change set.
      }
    }
    return out;
  }

  /**
   * Watch a tool update for the files it is about.
   *
   * Two jobs, and they used to be one:
   *
   * - **Every** path any tool mentions gets a pre-turn snapshot, whatever the
   *   tool is. Reading a file is the strongest available hint that an edit is
   *   coming, and a snapshot is worth nothing unless it was taken first.
   * - A tool that *looks* like a write additionally gets its result simulated,
   *   so `finishDirectFileReviews` has something to compare against.
   *
   * `isWriteLikeTool` used to gate both, which made it the only thing standing
   * between an edit and going unreviewed: a tool shape it did not recognise —
   * or a path it could not find, which for the `operations` form was every
   * time — meant no snapshot, no diff, and no keep-or-undo card. The edit
   * simply appeared on disk. It is a hint now, the same demotion
   * `DirectFileChange.expected` already went through, and for the same reason:
   * an unreviewed edit is the one outcome nobody wants.
   */
  private observeToolPaths(update: any): void {
    /*
     * Snapshot everything; only offer a diff for what might have been written.
     *
     * The snapshot is taken either way — it costs a read, and a later
     * unrecognised write to the same file needs a "before" that predates it.
     * What a read does not earn is a *review*. 0.25.0 reviewed any snapshotted
     * file that differed at the end of the turn, which meant a file Kiro merely
     * read could open a diff when something outside Kiro — a watcher, a
     * formatter, a dev server — rewrote it mid-turn, and rejecting that diff
     * would clobber a write Kiro never made.
     *
     * `isReadOnlyTool` answers false for anything it does not recognise, so an
     * unknown tool still earns a review. Only a kind that positively cannot
     * write opts out, and the change still reaches the keep-or-undo card,
     * which is the gentler surface for "this changed, was that you?".
     */
    const reviewable = !isReadOnlyTool(update);
    const announcedBy = String(update?.toolCallId ?? update?.id ?? "");
    /*
     * Remember what this call is, keyed by its id.
     *
     * A later `session/request_permission` for the same call may carry only
     * the id (see `toolCallInfo`), so its kind and title are recorded here
     * while they are still present. The three notifications for one step share
     * an id; the merge keeps the richest values rather than letting a sparse
     * `tool_call_update` blank out a kind an earlier `tool_call` supplied.
     */
    if (announcedBy) {
      const kind = String(update?.kind ?? update?.toolCall?.kind ?? "").trim();
      const title = String(update?.title ?? update?.toolCall?.title ?? "").trim();
      const rawInput = update?.rawInput ?? update?.input ?? update?.toolCall?.rawInput;
      const prior = this.toolCallInfo.get(announcedBy) ?? {};
      this.toolCallInfo.set(announcedBy, {
        kind: kind || prior.kind,
        title: title || prior.title,
        rawInput: rawInput ?? prior.rawInput,
      });
    }
    /*
     * A create's pre-turn state is "not there", even when it is already on disk.
     *
     * Kiro CLI 2.21 writes the file itself, so a `create` notification reaches
     * us after the file exists. The snapshot below is taken lazily on first
     * mention, and for a create that first mention is this very tool call —
     * which would capture the just-created file as the pre-turn baseline
     * (`exists: true`). A throwaway Kiro deletes before the turn ends would
     * then be "restored" from that baseline: an empty file resurrected for one
     * the user never had. Seeding a non-existent baseline first records the
     * truth, so the created-and-removed guard in `settlePath` finds nothing to
     * put back. Guarded on there being no baseline yet, so an edit to a file
     * that really was there — or a create of a path already snapshotted when
     * it did exist — keeps its real content.
     */
    const writeCommand = String(
      (update?.rawInput ?? update?.input ?? update?.toolCall?.rawInput)?.command ??
        (update?.rawInput ?? update?.input ?? update?.toolCall?.rawInput)?.mode ??
        ""
    )
      .replace(/[-\s]/g, "_")
      .toLowerCase();
    if (writeCommand === "create") {
      for (const full of this.pathsMentionedBy(update)) {
        if (!this.turnBaselines.has(this.pathKey(full))) {
          this.turnBaselines.set(this.pathKey(full), { full, exists: false, content: "" });
        }
      }
    }
    for (const full of this.pathsMentionedBy(update)) {
      if (!this.captureBaseline(full)) continue;
      if (!reviewable) continue;
      const key = this.pathKey(full);
      this.toolTouchedPaths.add(key);
      /*
       * Remembered against the call, not just the turn.
       *
       * `tool_call_update` is the only notification carrying a status, and in
       * the wild it can be little more than an id and that status — the
       * `rawInput` and `locations` that named the file arrived on the earlier
       * `tool_call`. Without this map there would be nothing to review when
       * the step reports that it finished.
       */
      if (!announcedBy) continue;
      const touched = this.toolCallPaths.get(announcedBy);
      if (touched) touched.add(key);
      else this.toolCallPaths.set(announcedBy, new Set([key]));
    }

    // Shared with askPermission, which uses the same answer to decide that an
    // edit does not need a prompt of its own. Two copies of this heuristic
    // would eventually disagree, and the symptom would be a stray prompt.
    if (!isWriteLikeTool(update)) return;

    const raw = update?.rawInput ?? update?.input ?? update?.toolCall?.rawInput;
    const target = raw?.path ?? raw?.filePath ?? raw?.file_path;
    // The named target when there is one, otherwise whatever the update
    // mentioned first — a write that only reports `locations` still has a file.
    const full =
      typeof target === "string" && target
        ? this.pathsMentionedBy({ rawInput: { path: target } })[0]
        : this.pathsMentionedBy(update)[0];
    if (!full) return;

    const toolId = String(update?.toolCallId ?? update?.id ?? "");
    if (toolId && this.observedWriteTools.has(toolId)) return;

    const key = this.pathKey(full);
    const before = this.captureBaseline(full);
    if (!before) return;
    const tracked = this.directFileChanges.get(key) ?? { before };
    const base = tracked.expected ?? before.content;
    const expected = this.expectedToolResult(base, raw);
    if (expected !== undefined) tracked.expected = expected;
    this.directFileChanges.set(key, tracked);
    this.output.appendLine(`Captured ${this.profile.label}'s built-in write to ${this.displayPath(full)}.`);
    if (toolId && raw) this.observedWriteTools.add(toolId);
  }

  private expectedToolResult(base: string, raw: any): string | undefined {
    const command = String(raw?.command ?? raw?.mode ?? "").toLowerCase();
    if (["strreplace", "replace"].includes(command)) {
      const oldText = raw?.oldStr ?? raw?.old_string ?? raw?.oldText;
      const newText = raw?.newStr ?? raw?.new_string ?? raw?.newText;
      if (typeof oldText !== "string" || typeof newText !== "string" || !base.includes(oldText)) {
        return undefined;
      }
      return raw?.replaceAll ? base.split(oldText).join(newText) : base.replace(oldText, newText);
    }

    const content = raw?.content ?? raw?.newContent ?? raw?.new_content;
    if (["write", "create", "overwrite"].includes(command) && typeof content === "string") {
      return content;
    }
    return undefined;
  }

  /**
   * A step has finished, so whatever it wrote can be looked at now.
   *
   * This is the difference between watching Kiro work and being handed a pile
   * of diffs afterwards. Every review used to wait for `session/prompt` to
   * resolve, which meant a three-file turn showed nothing at all and then
   * three diffs in a row, each about an edit made minutes earlier.
   *
   * `tool_call_update` is the only notification carrying a status, and it
   * repeats — the same terminal status can arrive more than once — so each
   * call is acted on exactly once.
   */
  private reviewFinishedTool(update: any, status: string): void {
    if (!TERMINAL_TOOL_STATUS.has(status.trim().toLowerCase())) return;
    const toolId = String(update?.toolCallId ?? update?.id ?? "");
    if (!toolId || this.settledToolCalls.has(toolId)) return;
    this.settledToolCalls.add(toolId);
    for (const key of this.toolCallPaths.get(toolId) ?? []) this.queueLiveReview(key);
  }

  /**
   * Whether a review may open while the turn is still running.
   *
   * Only when one would really open and be answerable. The other endings —
   * the turn was cancelled, writes are off, Plan mode — all *revert* the file,
   * and reverting one under a running agent desynchronises it from disk: its
   * next `strReplace` looks for text that is no longer there. Those stay where
   * they have always been, at the end of the turn, when nothing else is
   * writing.
   */
  private liveReviewsEnabled(): boolean {
    if (this.turnCancelled || this.turnReadOnly) return false;
    const config = vscode.workspace.getConfiguration("kiroChat");
    return (
      config.get<boolean>("reviewDuringTurn", true) &&
      config.get<boolean>("reviewFileWrites", true) &&
      config.get<boolean>("allowFileWrites", true)
    );
  }

  /**
   * Put one file's review at the back of the queue.
   *
   * Deliberately not awaited by its caller: this is reached from
   * `handleNotification`, which runs inside `AcpClient.dispatch` and is
   * synchronous by design — the read loop walks several notifications out of
   * one stdio write, and anything thrown here would cost the rest of them. So
   * the queue owns the errors, and the end of the turn owns the waiting.
   */
  private queueLiveReview(key: string): void {
    if (!this.liveReviewsEnabled()) return;
    const run = this.reviewQueue.then(async () => {
      // Re-checked at the front of the queue, not when it was joined: Stop,
      // or a setting changed mid-turn, overtakes anything still waiting.
      if (!this.liveReviewsEnabled()) return;
      await this.settlePath(key);
    });
    this.reviewQueue = run.then(
      () => undefined,
      (err) => {
        this.output.appendLine(
          `Could not review a change as it landed: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
    );
  }

  /**
   * Put Kiro's direct writes back to their pre-turn state, then feed the final
   * versions through the same selectable reviewer as an ACP callback write.
   *
   * The sweep, not the whole story. Anything a finished tool call already
   * offered mid-turn has had its review baseline moved forward, so it is
   * skipped here for being unchanged. What is left is what the live path could
   * not take: a tool that never reported finishing, a path only named at the
   * end, and every ending that reverts rather than reviews.
   */
  private async finishDirectFileReviews(): Promise<void> {
    // Whatever is still on screen belongs to this turn and has to settle
    // before the turn can be called over.
    await this.reviewQueue;

    /*
     * Everything a tool touched, not only what looked like a write.
     *
     * This used to walk `directFileChanges` alone, so the review a file got
     * depended entirely on `isWriteLikeTool` having recognised the tool that
     * wrote it. Walking every snapshotted path a tool mentioned and comparing
     * it against disk asks a better question — "did this actually change?" —
     * which needs no heuristic to be right. `directFileChanges` now only
     * supplies the simulated result, and that was always just a hint.
     *
     * Baselines from attached files are deliberately not included: they were
     * snapshotted because the user attached them, not because Kiro touched
     * them, and a file the *user* edited mid-turn must not be handed back as a
     * diff offering to undo their own work.
     */
    const candidates = new Set<string>();
    for (const key of this.toolTouchedPaths) {
      if (this.turnBaselines.has(key)) candidates.add(key);
    }
    for (const key of this.directFileChanges.keys()) candidates.add(key);

    this.toolTouchedPaths.clear();
    if (candidates.size === 0) {
      this.directFileChanges.clear();
      return;
    }

    for (const key of candidates) await this.settlePath(key);
    this.directFileChanges.clear();
  }

  /**
   * Offer one file's changes, however this turn is being supervised.
   *
   * One routine for both routes on purpose. A review opened as the edit lands
   * and one opened at the end of the turn differ in *when* they happen and in
   * nothing else — the file goes back, the diff is a proposal, and what the
   * user accepts is written through the editor so it can be undone. An
   * earlier version made the live case behave differently and quietly lost
   * Ctrl+Z; see the note above `restoreSnapshot` below.
   */
  private async settlePath(key: string): Promise<void> {
    if (this.clientReviewedPaths.has(key)) return;
    /*
     * The review baseline, which is the turn baseline until a review settles.
     *
     * A file edited twice in one turn would otherwise show its second diff
     * against the pre-turn content and re-propose the hunks the user had
     * already accepted — with no way to tell those apart from the new edit.
     */
    const before = this.reviewBaselines.get(key) ?? this.turnBaselines.get(key);
    if (!before) return;
    const tracked: DirectFileChange = {
      before,
      expected: this.directFileChanges.get(key)?.expected,
    };

    const current = await this.readExistingFile(tracked.before.full);
    if (current.exists === tracked.before.exists && current.content === tracked.before.content) {
      return;
    }

    const relative = this.displayPath(tracked.before.full);

    /*
     * A file Kiro made and then removed is not a change to review.
     *
     * A turn often writes a throwaway — a script to grep with, a scratch file
     * to test something — and deletes it before it finishes. It did not exist
     * before the turn and does not exist now, so there is nothing on disk to
     * keep or undo: the net effect is nothing. Reviewing it offered a diff of
     * a file that was already gone, which is the noise the user was clearing.
     * Its tracking is dropped so the end-of-turn sweep does not raise it
     * again, and any live review that opened while the file briefly existed is
     * retired here rather than left pointing at a path that no longer exists.
     */
    if (!tracked.before.exists && !current.exists) {
      this.output.appendLine(`${this.profile.label} created and removed ${relative}; nothing to review.`);
      this.directFileChanges.delete(key);
      this.reviewBaselines.delete(key);
      this.answeredPaths.add(key);
      await this.changeReviewer.abandonReview(tracked.before.full);
      return;
    }

    const config = vscode.workspace.getConfiguration("kiroChat");
    const writesEnabled = config.get<boolean>("allowFileWrites", true);
    const allowWrites = writesEnabled && !this.turnReadOnly;
    const reviewWrites = config.get<boolean>("reviewFileWrites", true);

    /*
     * `expected` is a simulation of what Kiro's tool input should produce,
     * chained across every edit to this file in the turn. It used to have to
     * match the file byte for byte or the review was abandoned.
     *
     * That was backwards. The simulation drifts for entirely ordinary
     * reasons — several edits to one file, a replace the simulation models
     * differently from Kiro — and when it drifted the review was skipped
     * while Kiro's edit stayed on disk. The one outcome nobody wants is an
     * unreviewed edit, and that is precisely what it produced.
     *
     * The review does not need the prediction to be right. It shows what is
     * on disk now against the pre-turn snapshot and lets the user decide, so
     * a surprise is something they see rather than something that is applied
     * behind a warning. The mismatch is still worth logging.
     */
    if (tracked.expected !== undefined && current.content !== tracked.expected) {
      this.output.appendLine(
        `${relative} does not match the simulated result of ${this.profile.label}'s edit. ` +
          "Reviewing what is actually on disk instead."
      );
    }

    if (!reviewWrites && allowWrites && !this.turnCancelled) return;

    /*
     * The file goes back before the diff opens — during the turn as well as
     * at the end of it.
     *
     * A live review briefly did not, on the reasoning that putting a file back
     * under a running agent leaves its next edit computed against text that is
     * no longer there. That cost Ctrl+Z, which is worse. Kiro CLI writes the
     * file itself and a raw disk write is invisible to the editor, so leaving
     * its version in place meant accepting everything produced content
     * identical to what was already there: no workspace edit ran, the document
     * gained no undo entry, and an accepted change could not be taken back the
     * ordinary way — in the file, where the user is already looking.
     *
     * The desync that was avoiding is handled where it actually can be:
     * `askPermission` holds Kiro's next edit until the review queue drains, so
     * nothing is building on the restored file behind the user's back.
     */
    await this.restoreSnapshot(tracked.before);

    if (this.turnCancelled) {
      this.output.appendLine(`Reverted ${this.profile.label}'s cancelled change to ${relative}.`);
      return;
    }
    if (!allowWrites) {
      const message = this.turnReadOnly
        ? `${this.profile.label} tried to edit ${relative} in Plan mode. The edit was reverted.`
        : `${this.profile.label} tried to edit ${relative}, but file writing is turned off. The edit was reverted.`;
      this.output.appendLine(message);
      this.events.onError(message);
      return;
    }

    // What the applier must find on disk before its first write: the file as
    // it was, which is what `restoreSnapshot` above has just put back.
    const applied = { exists: tracked.before.exists, content: tracked.before.content };

    const landed: AppliedState = {};
    const decision = await this.changeReviewer.review({
      path: relative,
      sourcePath: tracked.before.full,
      before: tracked.before.content,
      after: current.content,
      creating: !tracked.before.exists,
      applyContent: this.createReviewApplier(tracked.before.full, applied, landed),
    });
    this.answeredPaths.add(key);
    if (!decision.accepted) {
      this.output.appendLine(`Kept the original ${relative}.`);
      /*
       * A rejected review is a revert the reviewer performed itself,
       * through `applyDecision`. Recording where that left the file is what
       * stops the end-of-turn sweep seeing a difference from the pre-turn
       * baseline and asking the same question a second time.
       */
      await this.rememberReviewBaseline(key, tracked.before.full);
      return;
    }

    const now = await this.readExistingFile(tracked.before.full);
    const finish = async () => this.rememberReviewBaseline(key, tracked.before.full);
    if (now.exists && now.content === decision.content) return finish();
    // A formatter running on save leaves the file final but not identical to
    // the accepted text. That is the applier's work, not an outside edit.
    if (now.exists === landed.exists && now.content === landed.content) return finish();
    if (now.exists !== applied.exists || now.content !== applied.content) {
      /*
       * Something wrote the file while the diff was open. Nothing is forced
       * over it — but the baseline is deliberately left where it was, so the
       * sweep at the end of the turn offers the newer content rather than
       * treating a change nobody looked at as settled.
       */
      const message = `${relative} changed while its review was open. The approved lines were not applied.`;
      this.output.appendLine(message);
      this.events.onError(message);
      return;
    }
    if (tracked.before.exists && decision.content === tracked.before.content) return finish();
    await this.writeFileContent(tracked.before.full, decision.content);
    await finish();
  }

  /**
   * Move this file's review baseline to whatever the decision actually left on
   * disk, so the next diff of it is about the next edit and nothing else.
   *
   * Read back rather than assumed, for the reason `createReviewApplier`
   * re-reads: format-on-save can change the bytes on the way through, and a
   * baseline recording what was asked for would make the next edit look like
   * somebody else had been in the file.
   */
  private async rememberReviewBaseline(key: string, full: string): Promise<void> {
    const landed = await this.readExistingFile(full);
    this.reviewBaselines.set(key, { full, exists: landed.exists, content: landed.content });
  }

  /**
   * Tell the chat what the turn actually changed, so it can offer to keep or
   * undo the lot.
   *
   * Compared against the pre-turn snapshots rather than assumed from what Kiro
   * said it would do: a rejected review restores the original, and Kiro
   * sometimes rewrites a file with what it already held. Neither is a change,
   * and offering to undo one would be offering to undo nothing.
   */
  private reportTurnChanges(): void {
    if (!this.events.onTurnChanges) return;

    const baselines = [...this.turnBaselines.values()];
    const changes = changedSinceBaseline(baselines, (full) => this.snapshotSync(full))
      // Anything decided hunk by hunk in the diff has already been answered.
      .filter((change) => !this.answeredPaths.has(this.pathKey(change.path)))
      .map((change) => ({
        ...change,
        label: vscode.workspace.asRelativePath(change.path),
      }));

    // Keep only the snapshots we might have to put back.
    const changedPaths = new Set(changes.map((change) => this.pathKey(change.path)));
    this.lastTurnBaselines = baselines.filter((snapshot) =>
      changedPaths.has(this.pathKey(snapshot.full))
    );

    if (changes.length === 0) return;
    this.output.appendLine(
      `Turn changed ${changes.length} file(s): ${changes.map((c) => c.label).join(", ")}.`
    );
    this.events.onTurnChanges({ text: describeChange(changes), files: changes });
  }

  /**
   * Put every file the last turn changed back as it was. Used by the chat's
   * "Undo all" once the user has seen what happened.
   */
  async undoLastTurn(): Promise<number> {
    const snapshots = this.lastTurnBaselines;
    this.lastTurnBaselines = [];
    let restored = 0;

    for (const snapshot of snapshots) {
      try {
        await this.restoreSnapshot(snapshot);
        restored++;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.output.appendLine(`Could not undo ${snapshot.full}: ${message}`);
        this.events.onError(`Could not undo ${snapshot.full}: ${message}`);
      }
    }
    this.output.appendLine(`Undid ${restored} of ${snapshots.length} changed file(s).`);
    return restored;
  }

  /**
   * Show what the last turn did to one file, as a diff against its pre-turn
   * snapshot. False when there is no snapshot for it any more (the card was
   * answered, or another turn began), so the caller can open the file instead.
   */
  async showTurnDiff(full: string): Promise<boolean> {
    const key = this.pathKey(full);
    const before = this.lastTurnBaselines.find((snapshot) => this.pathKey(snapshot.full) === key);
    if (!before) return false;
    const now = this.snapshotSync(before.full);
    await this.turnDiff.show(
      before.full,
      before.exists ? before.content : "",
      now?.exists ?? false,
      vscode.workspace.asRelativePath(before.full),
      this.profile.label
    );
    return true;
  }

  /** Accept every pending hunk of the review on screen. */
  acceptActiveReview(): Promise<void> {
    return this.changeReviewer.acceptActive();
  }

  /** Reject the review on screen, restoring the original file. True if one was open. */
  rejectActiveReview(): Promise<boolean> {
    return this.changeReviewer.rejectActive();
  }

  /**
   * Jump to the next undecided change.
   *
   * The chat panel needs this as well as the editor: the diff is often behind
   * the chat, and from there the user cannot reach a keybinding that only
   * fires while the review has focus.
   */
  gotoNextChange(): Promise<void> {
    return this.changeReviewer.gotoNext();
  }

  /** The user kept the changes; there is nothing left to put back. */
  keepLastTurn(): void {
    this.lastTurnBaselines = [];
  }

  /*
   * Restoring stays on the raw disk write, unlike an accepted change.
   *
   * Putting a file back is not an edit the user made, and it has to be exact.
   * Going through the editor would save it, and saving runs format-on-save —
   * so rejecting a change could leave the file reformatted rather than as it
   * was. An accepted change is the opposite case: there the formatter is
   * welcome, because that is what saving the same edit by hand would do.
   */
  private async restoreSnapshot(snapshot: FileSnapshot): Promise<void> {
    if (snapshot.exists) {
      await fs.mkdir(path.dirname(snapshot.full), { recursive: true });
      await fs.writeFile(snapshot.full, snapshot.content, "utf8");
      return;
    }
    try {
      await fs.unlink(snapshot.full);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") throw err;
    }
  }

  private async askPermission(params: any): Promise<any> {
    /*
     * Recover what the tool is when the request only names it.
     *
     * `session/request_permission` carries a `ToolCallUpdate`, and kiro-cli's
     * read tool sends only its `toolCallId` — the `kind`/`title` that mark it
     * read-only arrived on the earlier `tool_call` notification. Merging that
     * remembered info back in, without letting it overwrite anything the
     * request did carry, is what lets `isReadOnlyTool` below recognise a read
     * and wave it through instead of raising a card the user gains nothing by
     * clearing.
     */
    const toolCallId = String(params?.toolCall?.toolCallId ?? params?.toolCall?.id ?? "").trim();
    const remembered = toolCallId ? this.toolCallInfo.get(toolCallId) : undefined;
    if (remembered && params?.toolCall && typeof params.toolCall === "object") {
      if (!params.toolCall.kind && remembered.kind) params.toolCall.kind = remembered.kind;
      if (!params.toolCall.title && remembered.title) params.toolCall.title = remembered.title;
      if (params.toolCall.rawInput === undefined && remembered.rawInput !== undefined) {
        params.toolCall.rawInput = remembered.rawInput;
      }
    }

    const options: any[] = Array.isArray(params?.options) ? params.options : [];
    const config = vscode.workspace.getConfiguration("kiroChat");
    const autoApprove = config.get<boolean>("autoApproveTools", false);

    if (options.length === 0) return { outcome: { outcome: "cancelled" } };

    /*
     * Prefer the narrowest grant Kiro offered.
     *
     * ACP sends allow_once and allow_always side by side, and taking whichever
     * arrived first meant an auto-approval could hand out a standing
     * permission when a single-use one was on the table. Nothing here should
     * grant more than the moment needs.
     */
    const allowOption = () => {
      const kindOf = (option: any) =>
        String(option?.kind ?? "").replace(/[-\s]/g, "_").toLowerCase();
      return (
        options.find((option) => kindOf(option) === "allow_once") ??
        options.find((option) => kindOf(option).startsWith("allow")) ??
        options[0]
      );
    };

    /*
     * Shell commands included. 0.39.0 excluded them, which left Autopilot —
     * this setting, under its menu name — promising every permission while
     * stalling the turn on a card for each command nobody was there to answer.
     *
     * Except in a read-only turn. Plan promises to change nothing, its button
     * does not even show the supervision, and a command is the one thing the
     * end-of-turn restore cannot undo. The card is what keeps that promise.
     */
    if (autoApprove && !(this.turnReadOnly && isShellRequest(params))) {
      const allow = allowOption();
      // The other branch that answers without asking writes down that it did.
      // This one did not, so with `autoApproveTools` on there was no record
      // anywhere — not the panel, not the log — that a permission had been
      // granted at all.
      this.output.appendLine(
        `Auto-approved (kiroChat.autoApproveTools): ` +
          `${String(params?.toolCall?.title ?? params?.toolCall?.kind ?? "a tool")} ` +
          `— chose "${String(allow?.name ?? allow?.optionId ?? allow?.id)}"`
      );
      return { outcome: { outcome: "selected", optionId: allow.optionId ?? allow.id } };
    }

    /*
     * An edit gets one gate, not two.
     *
     * Asking "may I write this file?" and then opening a diff that asks
     * "keep these changes?" is the same question twice, and the first one is
     * the useless one: it is asked before there is anything to look at. The
     * review is where the user can actually see what is proposed, so when it
     * is going to open, let the edit through and let the diff do the asking.
     *
     * Only when the review will really open. With review off, or writing off,
     * or in a read-only workflow, this prompt is the only gate there is.
     */
    const reviewWillOpen =
      config.get<boolean>("reviewFileWrites", true) &&
      config.get<boolean>("allowFileWrites", true) &&
      !this.turnReadOnly;

    /*
     * Unless the user has asked for both, which is a fair thing to want.
     *
     * The one-gate rule above is about not asking the same question twice —
     * but the two questions are not quite the same. Kiro CLI 2.21 writes files
     * itself, so the review can only put a file back after the fact: anything
     * watching the filesystem has already seen the write. This prompt is the
     * only gate that can stop one reaching disk. Defaulting to a single gate
     * keeps a ten-edit turn from becoming twenty prompts; `askBeforeEdits`
     * exists because "stop it before it happens" is a different need from
     * "let me read it afterwards", and only the user knows which they have.
     */
    const askAnyway = config.get<boolean>("askBeforeEdits", false);

    // A path outside the open folders always gets a card: no review covers it.
    const outside = this.mentionsOutsidePath(params?.toolCall ?? params);

    if (!outside && !askAnyway && reviewWillOpen && isWriteLikeTool(params?.toolCall ?? params)) {
      const allow = allowOption();
      this.output.appendLine(
        `Letting an edit through without a prompt; the review diff is the gate: ` +
          `${String(params?.toolCall?.title ?? params?.toolCall?.kind ?? "edit")}`
      );
      /*
       * One file at a time, and this is what enforces it.
       *
       * Kiro is blocked on this reply, so waiting here for the reviews already
       * on screen is the only way to stop it starting the next edit while the
       * last one is still being read. Without it, reviewing as edits land is
       * only a change of timing: Kiro can still write a file whose diff is
       * open, and the applier would then refuse every hunk the user had
       * already clicked.
       *
       * The queue as it stands, not as it becomes: a review opened by this
       * very edit must not be something this call waits for.
       */
      await this.reviewQueue;
      return { outcome: { outcome: "selected", optionId: allow.optionId ?? allow.id } };
    }

    /*
     * A tool that cannot change a file is let through without a prompt.
     *
     * Reading, searching, grepping, listing, fetching — in review and manual
     * mode `autoApproveTools` is off, so every one of these used to raise a
     * card, which is the thing the user was approving one by one for no
     * benefit: none of them can write, so there is nothing to guard. Only the
     * kinds `isReadOnlyTool` positively recognises opt out; an unknown tool
     * still asks, because the default answer there is "might write".
     *
     * `askBeforeEdits` (manual mode) is deliberately not consulted: it is
     * about seeing an *edit* coming, and a read is not an edit. Autopilot
     * already returned above through the `autoApprove` branch.
     */
    if (!outside && isReadOnlyTool(params?.toolCall ?? params)) {
      const allow = allowOption();
      this.output.appendLine(
        `Letting a read-only tool through without a prompt: ` +
          `${String(params?.toolCall?.title ?? params?.toolCall?.kind ?? "a read-only tool")}`
      );
      return { outcome: { outcome: "selected", optionId: allow.optionId ?? allow.id } };
    }

    const title = String(params?.toolCall?.title ?? params?.toolCall?.kind ?? "run a tool");
    const choices = options.map((option) => ({
      id: String(option.optionId ?? option.id),
      label: String(option.name ?? option.optionId ?? option.id),
      kind: String(option.kind ?? ""),
    }));
    this.output.appendLine(
      `Asking about ${title}` +
        `${params?.toolCall?.toolCallId ? ` (${String(params.toolCall.toolCallId)})` : ""}` +
        `${this.permissionsWaiting ? `; ${this.permissionsWaiting} already waiting` : ""}`
    );

    /*
     * A follow-up tool waits for any open review to be answered first.
     *
     * Kiro often finishes an edit and, in the same breath, asks to run a lint
     * or a test on it. The edit's review opens as a diff and blocks on the
     * user — but this prompt is a separate question that used to appear right
     * beside it, so the user faced "keep these changes?" and "may I run lint?"
     * at once, out of order, about work they had not decided on yet. Draining
     * the review queue here holds the second question until the first is
     * settled, so the flow is one thing at a time: review the edit, then be
     * asked what to do next. The write-like branch above already waits the
     * same way; this makes every other tool match it.
     */
    await this.reviewQueue;

    const pickedId = await this.queuePermission(title, choices);
    if (!pickedId) return { outcome: { outcome: "cancelled" } };
    const chosen = options.find(
      (option) => String(option.optionId ?? option.id) === pickedId
    );
    if (!chosen) return { outcome: { outcome: "cancelled" } };
    return { outcome: { outcome: "selected", optionId: chosen.optionId ?? chosen.id } };
  }

  /**
   * Put one question on screen, and only one.
   *
   * Chained onto `permissionQueue` so a second request waits for the first to
   * be answered rather than posting a card beside it. The generation is
   * re-checked at the front of the queue, not when the task was made: a
   * question queued behind another may have been overtaken by Stop, a new
   * session or the panel going away, and asking it then would be asking about
   * a turn that no longer exists.
   *
   * `waiting` rides along so the card can say how many are behind it. A
   * serialised queue is otherwise indistinguishable from Kiro having hung —
   * which is the honest version of the information the old stack of cards
   * gave away by accident.
   */
  private queuePermission(
    title: string,
    choices: Array<{ id: string; label: string; kind: string }>
  ): Promise<string | undefined> {
    const generation = this.permissionGeneration;
    this.permissionsWaiting++;
    const task = this.permissionQueue.then(() => {
      this.permissionsWaiting--;
      if (generation !== this.permissionGeneration) {
        this.output.appendLine(`Dropped a queued question about ${title}; the turn had ended.`);
        return undefined;
      }
      return this.showPermission(title, choices);
    });
    this.permissionQueue = task.then(
      () => undefined,
      () => undefined
    );
    return task;
  }

  private async showPermission(
    title: string,
    choices: Array<{ id: string; label: string; kind: string }>
  ): Promise<string | undefined> {
    if (this.events.onPermission) {
      return this.events.onPermission({ title, options: choices, waiting: this.permissionsWaiting });
    }
    // The chat view normally owns this interaction. Keep a non-modal
    // fallback for callers that run Kiro without resolving the panel.
    const label = await vscode.window.showInformationMessage(
      `${this.profile.label} wants to ${title}.`,
      ...choices.map((choice) => choice.label)
    );
    return choices.find((choice) => choice.label === label)?.id;
  }

  /**
   * Drop every question that has not been shown yet.
   *
   * The cards already on screen are the provider's to cancel — it holds the
   * resolvers. These are the ones that never got that far, and without this
   * they would surface one at a time after the turn they belong to had gone.
   */
  private cancelQueuedPermissions(): void {
    this.permissionGeneration++;
  }
}
