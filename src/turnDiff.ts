import * as vscode from "vscode";
import * as path from "node:path";

const BEFORE_SCHEME = "kiro-turn-before";
/** Open diff tabs keep their own copy; this only has to outlive a reload of one. */
const MAX_KEPT = 50;

/**
 * Shows what a turn did to one file as an ordinary VS Code diff: the pre-turn
 * snapshot on the left, the file on disk on the right.
 *
 * The left side is a read-only virtual document. Its path ends in the real
 * basename so the diff gets the file's syntax highlighting, and the right side
 * is the real file, so it can be edited from the diff like any git diff.
 */
export class TurnDiffView implements vscode.Disposable {
  private readonly contents = new Map<string, string>();
  private registration: vscode.Disposable | undefined;
  private next = 0;

  /**
   * Registered on first use, not in the constructor: every `KiroSession` owns
   * one of these, and a session that never shows a diff (including every one
   * the tests build) has no reason to claim the scheme.
   */
  private register(): void {
    this.registration ??= vscode.workspace.registerTextDocumentContentProvider(BEFORE_SCHEME, {
      provideTextDocumentContent: (uri) => this.contents.get(uri.toString()) ?? "",
    });
  }

  async show(
    full: string,
    before: string,
    existsNow: boolean,
    label: string,
    agentName: string
  ): Promise<void> {
    this.register();
    const name = path.basename(full);
    const left = this.virtual(name, before);
    // A deleted file has no right side on disk, so it is diffed against nothing.
    const right = existsNow ? vscode.Uri.file(full) : this.virtual(name, "");
    await vscode.commands.executeCommand(
      "vscode.diff",
      left,
      right,
      `${label} (Before ${agentName} ↔ Now)`,
      { preview: true }
    );
  }

  private virtual(name: string, content: string): vscode.Uri {
    const uri = vscode.Uri.from({ scheme: BEFORE_SCHEME, path: `/${this.next++}/${name}` });
    this.contents.set(uri.toString(), content);
    while (this.contents.size > MAX_KEPT) {
      this.contents.delete(this.contents.keys().next().value as string);
    }
    return uri;
  }

  dispose(): void {
    this.registration?.dispose();
    this.registration = undefined;
    this.contents.clear();
  }
}
