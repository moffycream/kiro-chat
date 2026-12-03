(function () {
  "use strict";

  const vscode = acquireVsCodeApi();

  const el = (id) => document.getElementById(id);
  const statusEl = el("status");
  const messagesEl = el("messages");
  const formEl = el("composer");
  const inputEl = el("input");
  const sendBtn = el("send");
  const stopBtn = el("stop");
  const chipsEl = el("chips");
  const attachBtn = el("attach");
  const attachMenu = el("attach-menu");
  const permissionBar = el("permission-bar");
  const slashMenu = el("slash-menu");
  const modeBtn = el("mode-btn");
  const modeLabel = el("mode-label");
  const modeMenu = el("mode-menu");
  const instructionsPanel = el("instructions-panel");
  const instructionsText = el("instructions-text");
  const instructionsCount = el("instructions-count");
  const modelBtn = el("model-btn");
  const modelLabel = el("model-label");
  const modelMenu = el("model-menu");
  const usageBar = el("usage-bar");
  const usageFill = el("usage-fill");
  const usageText = el("usage-text");
  const usageCredits = el("usage-credits");
  const usagePanel = el("usage-panel");
  const dropzone = el("dropzone");

  let current = null;
  /**
   * The newest agent bubble, live or finished.
   *
   * `current` is cleared the moment a turn ends, and the turn's cost can
   * arrive either side of that — `turnCredits` is posted just before
   * `turnEnd` on the ordinary path, but a `turn_end` notification can
   * finish the bubble first. This is what the number attaches to in
   * either order. It is never cleared when the transcript is: a removed
   * node reports `isConnected === false`, which is the one check that
   * covers all eight places the transcript can be emptied without any of
   * them having to remember this.
   */
  let lastAgent = null;
  let buffer = "";
  /**
   * Set when a tool step appears, so the text that resumes after it starts a
   * paragraph instead of running on from the sentence before. It needs no
   * resetting between turns: the check also requires a non-empty buffer, and
   * a new turn starts with an empty one.
   */
  let breakBeforeText = false;
  let models = [];
  let currentModelId = "";
  /** `{ configId, current, levels, defaultLevel }`, or null for a model with no levels. */
  let effort = null;
  const CHAT_MODES = [
    { id: "default", label: "Default", description: "General coding assistance" },
    { id: "spec", label: "Spec", description: "Structured feature development" },
    {
      id: "quick-spec",
      label: "Quick Spec",
      description: "Clarify, then generate requirements, design, and tasks",
    },
    {
      id: "bug-fix",
      label: "Bug Fix",
      description: "Investigate, diagnose, and resolve bugs",
    },
    {
      id: "plan",
      label: "Plan",
      description: "Plan the implementation without making changes",
    },
  ];
  let currentModeId = "default";
  let attachments = [];
  let selection = null;
  let includeSelection = true;
  /** The kiroChat settings the menu shows, as the extension last reported them. */
  let settings = {};
  // Which CLI the panel drives, from the extension's `settings` message.
  let currentAgent = "kiro";
  let agentName = "Kiro";
  let agents = [];
  /** Which supervision mode those settings add up to, or "custom" for none. */
  let editMode = "custom";
  /**
   * The memory files Kiro reads on every turn, and the ones that could still
   * be created. Kiro loads these itself; the panel only points at them, so
   * this is a report and never a setting.
   */
  let memory = { files: [], add: [] };
  /**
   * The skills Kiro can reach for, as it reported them.
   *
   * A different thing from a memory file, and the menu says so: a memory
   * file is read on every turn whether or not it is relevant, while a skill
   * puts only its name and description in front of Kiro and is opened when
   * that description fits what was asked. So these rows describe what each
   * one is *for*, which is the half that decides whether it is used.
   */
  let skills = [];
  /**
   * Whether that list is Kiro's answer or just the absence of one.
   *
   * The menu can be opened while the panel is still connecting, and Kiro
   * reports an empty list for a folder with no skills — so "none" is a real
   * answer, but only after it has been given. Before that the group says so
   * rather than claiming there are none.
   */
  let skillsKnown = false;
  /**
   * Where a new skill could go: one entry per scope the extension will write.
   *
   * Unlike the memory rows these are offered whether or not any skill exists,
   * because a skill's name is typed rather than fixed — so the row is not
   * describing a file that might already be listed two rows above it.
   */
  let skillAdd = [];
  /**
   * How you always want Kiro to work, as the extension last reported it.
   * Unlike a memory file this rides in every message, which is why the box
   * says so and the count turns red past the cap.
   */
  let instructions = "";
  let instructionsRow = { label: "Add instructions", detail: "" };
  const MAX_INSTRUCTIONS = 4000;
  /** The file the editor is showing, sent with the message like Copilot does. */
  let activeFile = null;
  let includeActiveFile = true;
  let canSendImages = false;
  let busy = false;
  let usage = {};
  /** The last account report, so reopening the panel does not refetch. */
  let usageReport = null;
  let usageLoading = false;
  /**
   * What Kiro says is in its context, from its own `context` command.
   *
   * Unlike the account report this is answered locally and instantly, so the
   * panel asks every time it opens rather than keeping a stale copy behind a
   * button. `contextError` holds the reason when it could not — most often
   * that a turn is in flight, since a command cannot run during one.
   */
  let contextBreakdown = null;
  let contextLoading = false;
  let contextError = "";

  // VS Code destroys and rebuilds this script whenever the view is moved
  // between the sidebar, the panel or the secondary sidebar. Anything we
  // want to survive that has to live in webview state.
  let history = [];
  const MAX_HISTORY = 120;
  /** True once the chat is longer than we can keep, so the tail is all there is. */
  let historyTruncated = false;
  /**
   * The extension's id for the chat on screen. Kept in state beside the
   * transcript, because state outlives a window reload and the extension host
   * does not: `ready` hands it back so a new host can tell a chat it is holding
   * from one it has never heard of.
   */
  let chatId = null;

  /**
   * `report` is false when the transcript we are holding came *from* the
   * extension — reopening a past chat. Sending it straight back made the
   * extension re-save the record, which bumped its timestamp to now (a chat
   * jumped to Today just for being read) and re-stamped its session id while
   * `session/load` was still in flight, binding it to the previous chat.
   */
  /*
   * kiroChat.zoom, as a factor on the base font size. Applied, never decided
   * here: the extension owns the setting and posts it with `settings`.
   * Remembered in webview state so a rebuilt panel starts at the right size,
   * but deliberately not saved on arrival — `settings` lands just ahead of the
   * `chatId` swap, the window the `chatId` case keeps state untouched in.
   */
  let currentZoom = 1;

  function applyZoom(value) {
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return;
    currentZoom = value;
    document.documentElement.style.setProperty("--chat-zoom", String(value));
    // Away from 100% the status row says so, and is the way back.
    const percent = Math.round(value * 100);
    const chip = document.getElementById("zoom-reset");
    if (!chip) return;
    chip.hidden = percent === 100;
    chip.textContent = `${percent}%`;
    chip.title = `Chat zoom ${percent}%. Click to reset to 100% (Ctrl+0). Ctrl+= and Ctrl+- change it.`;
    chip.setAttribute("aria-label", `Chat zoom ${percent}%, reset to 100%`);
  }

  document.getElementById("zoom-reset")?.addEventListener("click", () => {
    vscode.postMessage({ type: "zoom", direction: "reset" });
  });

  /*
   * Ctrl+wheel steps the zoom, like editor font zoom. A trackpad sends a
   * stream of small deltas, so they are summed and a step taken per notch's
   * worth (100) rather than one per event. preventDefault needs the listener
   * to be non-passive, or Chromium ignores it.
   */
  let zoomWheel = 0;
  document.addEventListener(
    "wheel",
    (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      zoomWheel += event.deltaY;
      if (Math.abs(zoomWheel) < 100) return;
      vscode.postMessage({ type: "zoom", direction: zoomWheel < 0 ? "in" : "out" });
      zoomWheel = 0;
    },
    { passive: false }
  );

  function saveState(report) {
    historyTruncated = historyTruncated || history.length > MAX_HISTORY;
    try {
      vscode.setState({
        history: history.slice(-MAX_HISTORY),
        historyTruncated,
        chatId,
        includeSelection,
        mode: currentModeId,
        zoom: currentZoom,
      });
    } catch (err) {
      // State is a convenience. Never let it break the panel.
    }
    if (report === false) return;
    // Webview state dies with the panel, so hand the same transcript to the
    // extension, which can keep it in the chat history. This fires per turn,
    // not per chunk, so it is not chatty.
    try {
      vscode.postMessage({
        type: "transcript",
        history: history.slice(-MAX_HISTORY),
        truncated: historyTruncated,
      });
    } catch (err) {
      // Same again: never let bookkeeping break the chat.
    }
  }

  function recordUser(message) {
    history.push({
      role: "user",
      text: message.text || "",
      attachments: message.attachments || [],
      selection: message.selection,
      mode: message.mode,
      modeLabel: message.modeLabel,
    });
    saveState();
  }

  function recordAgent(text, tools, thought, spent, model) {
    if (!text.trim() && (!tools || tools.length === 0) && !thought) return;
    // The thought is stored for the same reason a permission is: reopening a
    // chat should still show that Kiro reasoned, not a gap where the working
    // used to be. One field for the turn, as one block on screen.
    history.push({
      role: "agent",
      text,
      tools: tools || [],
      thought: thought || "",
      // Only when there is one. A stored `0` would come back as a turn that
      // cost nothing, which is not what an unreported cost means.
      credits: typeof spent === "number" ? spent : undefined,
      // Stored beside the figure, because the picker will not remember
      // what was selected when this turn ran.
      model: model || undefined,
    });
    saveState();
  }

  function recordSimple(role, text) {
    history.push({ role, text });
    saveState();
  }

  /**
   * A command belongs in the chat's record for the same reason a permission
   * does: reopening the chat should show that `/compact` was run, not a gap
   * where the conversation appears to shrink for no reason.
   */
  function recordCommand(label, text, ok) {
    history.push({ role: "command", label: label || "", text: text || "", ok: ok !== false });
    saveState();
  }

  /**
   * Keep the question and the answer in the chat's own record.
   *
   * A permission card lived only in the DOM, so reopening a chat — or moving
   * the panel — left no trace that Kiro had asked to do something, or what
   * was said back. For the one feature whose whole point is being asked
   * before something happens, that is the record most worth having.
   */
  function recordPermission(card, settled) {
    history.push({
      role: "permission",
      title: card.dataset.title || "",
      // Read off the card, not off its buttons: an answered card has no
      // buttons left, and the record still has to name what was on offer.
      options: optionsOf(card),
      chosenId: settled && settled.ok ? card.dataset.chosenId || "" : "",
    });
    saveState();
  }

  /** The options a permission card was drawn from, buttons or no buttons. */
  function optionsOf(card) {
    try {
      const parsed = JSON.parse(card.dataset.options || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  // ---------------------------------------------------------------
  // Markdown. Everything is escaped first, so nothing from the agent
  // can inject HTML.
  // ---------------------------------------------------------------

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /*
   * One line of already-escaped text, with its inline markup turned into tags.
   *
   * Code spans, links and bare URLs are set aside as placeholders before any
   * emphasis runs, and put back at the end. Emphasis used to run over all of
   * it, so `**` inside backticks went bold, and with underscore emphasis and
   * autolinks added a `snake_case_name` in code or a URL with underscores in it
   * would have come out italic and broken. Link text is still emphasised, on
   * its own, because `[**this**](…)` is ordinary markdown.
   */
  function inline(text) {
    const held = [];
    const hold = (html) => `\u0001${held.push(html) - 1}\u0001`;
    // Escaped text: `&` arrives as `&amp;`, and `<` `>` `"` as entities that end
    // a URL. A placeholder ends one too, or a URL would swallow the code after it.
    const URL_BODY = "(?:[^\\s&\\u0001]|&amp;)+";
    const link = (href, label) => `<a href="${href}">${label}</a>`;
    const autolink = (url) => {
      // Sentence punctuation after a URL is the sentence's, not the URL's —
      // and so is a closing bracket the URL never opened.
      let end = url.length;
      while (end > 0 && /[.,;:!?'*_~]/.test(url[end - 1])) end -= 1;
      if (url[end - 1] === ")" && !url.slice(0, end).includes("(")) end -= 1;
      return hold(link(url.slice(0, end), url.slice(0, end))) + url.slice(end);
    };
    const out = text
      .replace(/`([^`]+)`/g, (_, code) => hold(`<code>${code}</code>`))
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, href) =>
        hold(link(href, emphasis(label)))
      )
      // `<https://…>`, markdown's explicit autolink; the brackets are not shown.
      .replace(new RegExp(`&lt;(https?:\\/\\/${URL_BODY})&gt;`, "g"), (_, url) => hold(link(url, url)))
      .replace(new RegExp(`\\bhttps?:\\/\\/${URL_BODY}`, "g"), autolink);
    return emphasis(out).replace(/\u0001(\d+)\u0001/g, (_, n) => held[Number(n)]);
  }

  /*
   * Bold, italic and strikethrough.
   *
   * The delimiters must hug the text — `*` or `_` followed by a space opens
   * nothing — so "2 * 3 * 4" stays arithmetic. Underscores additionally
   * cannot sit inside a word, which is GFM's rule and the whole reason it
   * exists: `snake_case_name` in prose is a name, not two italics.
   */
  function emphasis(text) {
    // Each body is one non-space character, optionally running on to another:
    // that is what lets `*a*` through while `* a *` and `**` stay as written.
    return text
      .replace(/\*\*([^\s*](?:[^*]*?[^\s*])?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|\W)__([^\s_](?:[^_]*?[^\s_])?)__(?!\w)/g, "$1<strong>$2</strong>")
      .replace(/(^|[^*])\*([^\s*](?:[^*]*?[^\s*])?)\*(?!\*)/g, "$1<em>$2</em>")
      .replace(/(^|\W)_([^\s_](?:[^_]*?[^\s_])?)_(?!\w)/g, "$1<em>$2</em>")
      .replace(/~~([^\s~](?:[^~]*?[^\s~])?)~~/g, "<del>$1</del>");
  }

  /*
   * The copy control on a code block.
   *
   * Static markup of ours, not anything from Kiro, so it is safe to build by
   * hand here — everything from the agent is escaped before it reaches this.
   * The click is handled by one delegated listener rather than a listener per
   * button, because a streaming reply rebuilds this markup on every frame.
   */
  const COPY_ICON =
    '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
    '<path d="M4 2.5A1.5 1.5 0 0 1 5.5 1h5A1.5 1.5 0 0 1 12 2.5V3h.5A1.5 1.5 0 0 1 14 4.5v9a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 4 13.5V13h-.5A1.5 1.5 0 0 1 2 11.5v-9A1.5 1.5 0 0 1 3.5 1H4v1.5Zm1 10.5a.5.5 0 0 0 .5.5h7a.5.5 0 0 0 .5-.5v-9a.5.5 0 0 0-.5-.5h-7a.5.5 0 0 0-.5.5v9ZM4 4H3.5a.5.5 0 0 0-.5.5v7a.5.5 0 0 0 .5.5H4V4Z"/>' +
    "</svg>";
  const CHECK_ICON =
    '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
    '<path d="M13.7 4.3a1 1 0 0 1 0 1.4l-6 6a1 1 0 0 1-1.4 0l-3-3a1 1 0 1 1 1.4-1.4L7 9.6l5.3-5.3a1 1 0 0 1 1.4 0Z"/>' +
    "</svg>";

  /*
   * Colouring a code block.
   *
   * VS Code does not expose the editor's TextMate token colours to a webview,
   * so an exact match with the editor is not on offer. What it does expose is
   * the theme's own colour keys, and several of them are the same idea under
   * another name — `debugTokenExpression.string` is the theme's string
   * colour, `symbolIcon.keywordForeground` its keyword colour. Colouring from
   * those follows whatever theme is active instead of hard-coding a palette
   * that fights it.
   *
   * The tokenizer is deliberately small. It marks comments, strings, numbers
   * and keywords and leaves everything else alone, because a wrong colour
   * reads worse than no colour.
   */
  const HASH_COMMENT_LANGS =
    /^(py|python|sh|bash|zsh|shell|console|yaml|yml|rb|ruby|toml|ini|conf|cfg|dockerfile|docker|makefile|make|ps1|powershell|r|perl|pl|nix|elixir|ex)$/;

  const CODE_KEYWORDS = new Set(
    ("abstract and as assert async await break case catch class const constructor continue " +
      "declare def default del delete do elif else elseif end enum export extends finally fn " +
      "for from func function global go if impl implements import in instanceof interface is " +
      "lambda let loop match mod module mut namespace new not or package pass private protected " +
      "public raise readonly require rescue return select static struct super switch then this " +
      "throw trait try type typeof union unless until use var void when where while with yield")
      .split(" ")
  );
  const CODE_CONSTANTS = new Set(
    "true false null nil none None True False undefined NaN Infinity self".split(" ")
  );

  /** Escaped HTML for one code block, with spans around what we recognise. */
  function highlightCode(code, lang) {
    const hash = HASH_COMMENT_LANGS.test(String(lang || "").toLowerCase());
    // `//` is floor division in Python and `#` is a colour in CSS, so the
    // comment style follows the language rather than trying to be both.
    const comment = hash ? "#[^\\n]*" : "\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*";
    const pattern = new RegExp(
      "(" + comment + ")" +
        "|(\"(?:[^\"\\\\\\n]|\\\\.)*\"?|'(?:[^'\\\\\\n]|\\\\.)*'?|`(?:[^`\\\\]|\\\\.)*`?)" +
        "|(\\b\\d[\\w.]*\\b)" +
        "|([A-Za-z_$][\\w$]*)",
      "g"
    );

    let out = "";
    let last = 0;
    let match;
    while ((match = pattern.exec(code))) {
      out += escapeHtml(code.slice(last, match.index));
      last = pattern.lastIndex;
      const text = escapeHtml(match[0]);
      if (match[1]) out += `<span class="tok-comment">${text}</span>`;
      else if (match[2]) out += `<span class="tok-string">${text}</span>`;
      else if (match[3]) out += `<span class="tok-number">${text}</span>`;
      else if (CODE_CONSTANTS.has(match[4])) out += `<span class="tok-const">${text}</span>`;
      else if (CODE_KEYWORDS.has(match[4])) out += `<span class="tok-keyword">${text}</span>`;
      else if (code[pattern.lastIndex] === "(") out += `<span class="tok-fn">${text}</span>`;
      else out += text;
    }
    return out + escapeHtml(code.slice(last));
  }

  function renderMarkdown(rawSource) {
    const blocks = [];
    /*
     * Line endings are normalised before anything else looks at the text.
     *
     * The fence pattern consumed `\n` after the language but not `\r\n`, so a
     * reply with Windows line endings — which is most of them, on Windows —
     * left the carriage return inside the block. Every code snippet came out
     * with a blank line above and below it, and `<pre>` renders a lone `\r` as
     * a break so it was not even visibly whitespace. Doing this once here
     * fixes fences, headings and lists together.
     */
    const source = String(rawSource).replace(/\r\n?/g, "\n");
    /*
     * A fence only opens a block at the start of a line.
     *
     * This used to match ``` anywhere, so a run of backticks *inside a
     * sentence* — "uses longer fences (````)", a shell snippet quoted inline,
     * anything discussing markdown — opened a code block, and the whole rest
     * of the reply was swallowed into it as code. That is what markdown's
     * line anchor is for, and leaving it out is the single worst thing a
     * hand-rolled renderer can get wrong: the more the reply talks about
     * code, the more likely it is to be destroyed.
     *
     * `(?![\s\S])` rather than `$` for the unterminated case: `$` under the
     * `m` flag means end of *line*, which would cut every block at its first
     * newline. Streaming replies rely on that branch.
     *
     * The indent may be any depth, because a code block inside a nested list
     * item sits well past three spaces, and it is kept on the placeholder so
     * the block can stay inside its item. The code is dedented by the same
     * amount, or every line would be drawn pushed in by the list's indent.
     */
    const FENCE = /^([ \t]*)```([^\n`]*)\n?([\s\S]*?)(?:^[ \t]*```[ \t]*$|(?![\s\S]))/gm;
    const withoutCode = source.replace(FENCE, (_, indent, info, rawCode) => {
      // An info string may carry more than the language; the first word is it.
      const lang = String(info).trim().split(/\s+/)[0] || "";
      const index = blocks.length;
      const code = indent
        ? rawCode.replace(new RegExp(`^[ \\t]{0,${indent.length}}`, "gm"), "")
        : rawCode;
      blocks.push(
        '<div class="code-block">' +
          '<button type="button" class="code-copy" title="Copy code" aria-label="Copy code">' +
          COPY_ICON +
          "</button>" +
          // The newline before the closing fence belongs to the fence, not to
          // the code — and neither does the indent in front of it.
          `<pre><code class="language-${escapeHtml(lang || "text")}">${highlightCode(
            code.replace(/\n[ \t]*$/, ""),
            lang
          )}</code></pre>` +
          "</div>"
      );
      // Newlines around it so the placeholder always lands on a line of its own.
      return `\n${indent}\u0000CODE${index}\u0000\n`;
    });

    const html = [];
    const lines = escapeHtml(withoutCode).split("\n");

    /*
     * Lists are a stack, because they nest.
     *
     * The indent used to be matched and thrown away, so every item landed in
     * one flat list. Worse, a list of a different kind closed the one before:
     * bullets under "1." ended the numbered list, the next item opened a new
     * one, and the numbering went 1, 1, 2. So an item's `<li>` stays open until
     * the next item at its own depth, which is what lets a child list or a code
     * block be inside it.
     */
    const listStack = [];
    const topList = () => listStack[listStack.length - 1];
    const closeTopList = () => html.push(`</li></${listStack.pop().tag}>`);
    const closeList = () => {
      while (listStack.length) closeTopList();
    };
    const widthOf = (indent) => indent.replace(/\t/g, "    ").length;
    const LIST_ITEM = /^([ \t]*)(?:[-*+]|(\d+)[.)])\s+(.*)$/;

    /*
     * Models indent by two, three or four and are not always consistent, so
     * one column either way is the same level and two or more in is a child.
     */
    /*
     * `- [ ]` and `- [x]` are a checklist: the box is drawn and the brackets are
     * not. It is a disabled checkbox rather than a glyph because that is what it
     * is — a state that can be read and not changed — and a screen reader then
     * says "checked" or "not checked" without being told.
     */
    const itemOpen = (text) => {
      const task = text.match(/^\[([ xX])\]\s+(.*)$/);
      if (!task) return `<li>${inline(text)}`;
      const done = task[1] !== " ";
      return `<li class="task-item"><input type="checkbox" class="task-box" disabled${
        done ? " checked" : ""
      }> ${inline(task[2])}`;
    };

    const addListItem = (width, number, text) => {
      const tag = number === undefined ? "ul" : "ol";
      while (listStack.length && width < topList().indent - 1) closeTopList();
      let indent = width;
      if (listStack.length && width <= topList().indent + 1) {
        if (topList().tag === tag) {
          html.push(`</li>${itemOpen(text)}`);
          return;
        }
        indent = topList().indent;
        closeTopList();
      }
      // A list that resumes after something interrupted it keeps counting.
      const start = tag === "ol" && Number(number) !== 1 ? ` start="${Number(number)}"` : "";
      html.push(`<${tag}${start}>${itemOpen(text)}`);
      listStack.push({ tag, indent });
    };

    /** Does this indent place the line inside an item? Closes any it has left. */
    const insideListItem = (width) => {
      if (!listStack.length || width < listStack[0].indent + 2) return false;
      while (width < topList().indent + 2) closeTopList();
      return true;
    };

    /*
     * A blank line only ends a list if what follows is not part of it. Models
     * routinely put a blank line between items, and ending the list there is
     * another way the numbering restarted.
     */
    const listContinuesAfter = (index) => {
      let next = index + 1;
      while (next < lines.length && !lines[next].trim()) next += 1;
      if (next >= lines.length || !listStack.length) return false;
      const line = lines[next];
      if (LIST_ITEM.test(line)) return true;
      return widthOf(line.match(/^[ \t]*/)[0]) >= listStack[0].indent + 2;
    };
    let afterBlankLine = false;
    // Where the paragraph a following line may join sits in `html`. Anything
    // pushed after it moves the end on, which is what ends the paragraph.
    let paragraphAt = -1;

    /*
     * GFM pipe tables.
     *
     * Every row used to fall through to the paragraph branch, so a table
     * arrived as one line per row with a blank gap between each and the
     * `|---|---|` delimiter rendered as literal dashes — a wall of pipes
     * where a table should be. Agents answer with tables constantly (any
     * "here is the mapping" reply is one), so this was most of a long answer
     * arriving unreadable.
     *
     * The delimiter row is what identifies a table, exactly as GFM says, and
     * its cell count has to match the header's. A line with a pipe in it
     * followed by a line of dashes is otherwise ordinary prose above a setext
     * underline, and turning that into a table would be a worse bug than the
     * one being fixed.
     */
    const DELIMITER = /^\s*\|?(?:\s*:?-+:?\s*\|)*\s*:?-+:?\s*\|?\s*$/;

    const cellsOf = (row) => {
      let text = row.trim();
      // The outer pipes are optional in GFM, and they are not cells.
      if (text.startsWith("|")) text = text.slice(1);
      if (/(^|[^\\])\|$/.test(text)) text = text.slice(0, -1);
      return text.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
    };

    const alignOf = (spec) => {
      const cell = spec.trim();
      if (/^:-+:$/.test(cell)) return "center";
      if (/^-+:$/.test(cell)) return "right";
      return "";
    };

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const next = lines[i + 1] ?? "";
      if (line.includes("|") && next.includes("-") && DELIMITER.test(next)) {
        const heads = cellsOf(line);
        const aligns = cellsOf(next).map(alignOf);
        if (aligns.length === heads.length) {
          closeList();
          i += 2;
          const rows = [];
          while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
            rows.push(cellsOf(lines[i]));
            i += 1;
          }
          // Step back onto the last row; the loop's own increment moves on.
          i -= 1;

          const cell = (text, align, tag) =>
            `<${tag}${align ? ` class="align-${align}"` : ""}>${inline(text)}</${tag}>`;
          const out = ['<div class="table-wrap"><table><thead><tr>'];
          heads.forEach((head, n) => out.push(cell(head, aligns[n], "th")));
          out.push("</tr></thead><tbody>");
          for (const row of rows) {
            out.push("<tr>");
            // A short row is padded, not dropped. A ragged table still reads;
            // a missing cell shifts every column after it out of line.
            heads.forEach((_, n) => out.push(cell(row[n] ?? "", aligns[n], "td")));
            out.push("</tr>");
          }
          out.push("</tbody></table></div>");
          html.push(out.join(""));
          continue;
        }
      }
      const codeMatch = line.match(/^([ \t]*)\u0000CODE(\d+)\u0000$/);
      if (codeMatch) {
        afterBlankLine = false;
        if (!insideListItem(widthOf(codeMatch[1]))) closeList();
        html.push(blocks[Number(codeMatch[2])]);
        continue;
      }
      if (!line.trim()) {
        if (!listContinuesAfter(i)) closeList();
        afterBlankLine = true;
        continue;
      }
      const followsBlank = afterBlankLine;
      afterBlankLine = false;
      /*
       * `---`, `***` or `___`, spaced or not. Checked before list items,
       * because `* * *` is one of those too. A `---` under a line of text is a
       * heading underline in strict markdown; models use it as a divider, so
       * it is read as one. The table check above has already had first claim.
       */
      if (/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line)) {
        closeList();
        html.push("<hr>");
        continue;
      }
      /*
       * A quote is a run of `>` lines, and its inside is markdown of its own:
       * a list, bold, another quote one level in. So the run is put back to
       * the text it was before escaping and rendered by this same function,
       * which escapes it again — the round trip is exact, because
       * `escapeHtml` is the only thing that has touched it.
       */
      if (/^ {0,3}&gt;/.test(line)) {
        closeList();
        const quoted = [];
        while (i < lines.length && /^ {0,3}&gt;/.test(lines[i])) {
          quoted.push(lines[i].replace(/^ {0,3}&gt; ?/, ""));
          i += 1;
        }
        i -= 1;
        const inner = quoted
          .join("\n")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&quot;/g, '"')
          .replace(/&amp;/g, "&");
        html.push(`<blockquote>${renderMarkdown(inner)}</blockquote>`);
        continue;
      }
      const heading = line.match(/^(#{1,6})\s+(.*)$/);
      if (heading) {
        closeList();
        html.push(`<h${Math.min(heading[1].length + 1, 6)}>${inline(heading[2])}</h${Math.min(
          heading[1].length + 1,
          6
        )}>`);
        continue;
      }
      const item = line.match(LIST_ITEM);
      if (item) {
        addListItem(widthOf(item[1]), item[2], item[3]);
        continue;
      }
      // An indented line under an item is more of that item, as in markdown:
      // the same paragraph, or a new one if a blank line came first.
      if (insideListItem(widthOf(line.match(/^[ \t]*/)[0]))) {
        html.push(followsBlank ? `<p>${inline(line.trim())}</p>` : ` ${inline(line.trim())}`);
        continue;
      }
      closeList();
      /*
       * Lines that follow one another are one paragraph, with the break kept.
       *
       * Each line used to be a `<p>` of its own, so a reply wrapped at eighty
       * columns came out as a stack of paragraphs with a gap after every line.
       * Strict markdown would join them with a space; a chat keeps the break,
       * as GitHub's comments do, because models also put one thing per line on
       * purpose ("Step 1: …" / "Step 2: …") and joining those runs them
       * together. Only a blank line starts a new paragraph.
       */
      if (!followsBlank && paragraphAt >= 0 && paragraphAt === html.length - 1) {
        html[paragraphAt] = html[paragraphAt].replace(/<\/p>$/, `<br>${inline(line)}</p>`);
      } else {
        html.push(`<p>${inline(line)}</p>`);
        paragraphAt = html.length - 1;
      }
    }
    closeList();
    return html.join("");
  }

  /*
   * Copying a code block.
   *
   * One listener on the transcript rather than one per button: a streaming
   * reply re-renders its markdown on every frame, so any listener bound to a
   * button would be thrown away several times a second.
   *
   * The text comes from the rendered <code> element, so what lands on the
   * clipboard is exactly what is on screen — no second escaping pass to get
   * wrong.
   */
  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (err) {
      // Denied or unavailable. Fall through to the old way.
    }
    try {
      const pad = document.createElement("textarea");
      pad.value = text;
      pad.setAttribute("readonly", "");
      pad.style.position = "fixed";
      pad.style.opacity = "0";
      document.body.appendChild(pad);
      pad.select();
      const ok = document.execCommand("copy");
      pad.remove();
      return ok;
    } catch (err) {
      return false;
    }
  }

  /*
   * Opening a step's details, delegated for the reason the copy button is.
   *
   * `renderToolRow` rebuilds the row on every notification about that step —
   * several times a second during a turn — so a listener bound to the toggle
   * is discarded almost immediately. The open state lives on the row's own
   * dataset rather than in a variable here, so a rebuild mid-turn redraws it
   * open instead of folding it up under the pointer.
   */
  messagesEl.addEventListener("click", async (event) => {
    const more = event.target.closest && event.target.closest(".tool-head");
    if (more) {
      const row = more.closest(".tool");
      if (!row) return;
      const open = row.dataset.open !== "true";
      row.dataset.open = open ? "true" : "false";
      more.setAttribute("aria-expanded", open ? "true" : "false");
      // Built on open and dropped on close, so a folded row carries no copy
      // of a payload that can be a whole file.
      const body = row.querySelector(".tool-detail");
      if (body) body.remove();
      if (open && row._tool) {
        const built = buildToolDetail(row._tool);
        if (built) row.querySelector(".tool-text").appendChild(built);
      }
      return;
    }

    const button = event.target.closest && event.target.closest(".code-copy");
    if (!button) return;
    event.preventDefault();
    const block = button.closest(".code-block");
    const code = block && block.querySelector("code");
    if (!code) return;

    const ok = await copyText(code.textContent);
    if (!ok) {
      // Both routes refused — a policy that blocks the clipboard, usually.
      // Selecting the code is the one thing left that makes Ctrl+C work, so
      // do that rather than leave the user with a button that did nothing.
      try {
        const range = document.createRange();
        range.selectNodeContents(code);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      } catch (err) {
        // Then there is nothing more to offer.
      }
    }
    // The button is still in the document only if the reply is not mid-render.
    if (!button.isConnected) return;
    button.classList.toggle("copied", ok);
    button.innerHTML = ok ? CHECK_ICON : COPY_ICON;
    button.title = ok ? "Copied" : "Selected — press Ctrl+C to copy";
    clearTimeout(button.resetTimer);
    button.resetTimer = setTimeout(() => {
      if (!button.isConnected) return;
      button.classList.remove("copied");
      button.innerHTML = COPY_ICON;
      button.title = "Copy code";
    }, 1600);
  });

  // ---------------------------------------------------------------
  // Message bubbles
  // ---------------------------------------------------------------

  function clearEmptyState() {
    const empty = messagesEl.querySelector(".empty");
    if (empty) empty.remove();
  }

  const atBottom = () =>
    messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 60;
  const scroll = (was) => {
    if (was) messagesEl.scrollTop = messagesEl.scrollHeight;
  };

  /*
   * Keep the transcript's clearance matching the floating dock.
   *
   * The dock's height is not a constant: the box grows with the message, the
   * chip row appears and goes, a permission card or the keep-or-undo card can
   * double it. Both things that depend on it — the padding that keeps the last
   * line readable, and the fade that takes content out of sight behind the box
   * — are driven off `--dock-h`, so it has to be remeasured rather than
   * guessed.
   *
   * Whether the transcript was at the bottom is read *before* the change and
   * restored after: growing the padding moves the content up, and a reply
   * streaming into a box that is itself growing would otherwise walk away from
   * the bottom of the panel a line at a time.
   */
  const dockEl = document.querySelector(".dock");
  function measureDock() {
    if (!dockEl) return;
    const was = atBottom();
    const height = Math.ceil(dockEl.getBoundingClientRect().height);
    document.documentElement.style.setProperty("--dock-h", height + "px");
    scroll(was);
  }

  if (dockEl && typeof ResizeObserver === "function") {
    new ResizeObserver(measureDock).observe(dockEl);
  }
  // The observer fires on its own once observation begins, but not every
  // browser guarantees it before the first paint, and a wrong clearance is
  // visible immediately.
  measureDock();

  const LOGIN_REFRESH_TEXT =
    "Kiro could not refresh its login, so this message was not sent. That is usually the " +
    "connection, for example just after the computer wakes. Check you are online and try " +
    "again. If it keeps failing, sign in.";

  /**
   * The turn is over and nothing is lost, so this stays in the conversation.
   * Only the live card has buttons: a reopened chat shows the same words as an
   * ordinary error, because by then there is no refused turn to send.
   */
  function addLoginRefreshCard() {
    clearEmptyState();
    const was = atBottom();
    const card = document.createElement("div");
    card.className = "command-card";

    const text = document.createElement("div");
    text.textContent = LOGIN_REFRESH_TEXT;
    card.appendChild(text);

    const actions = document.createElement("div");
    actions.className = "login-actions";

    const again = document.createElement("button");
    again.type = "button";
    again.textContent = "Try again";
    again.addEventListener("click", () => {
      retireLoginRefreshCards();
      startThinking();
      vscode.postMessage({ type: "retryRefusedTurn" });
    });
    actions.appendChild(again);

    const signIn = document.createElement("button");
    signIn.type = "button";
    signIn.className = "ghost";
    signIn.textContent = "Sign in";
    signIn.addEventListener("click", () => {
      vscode.postMessage({ type: "signInKeepingChat" });
    });
    actions.appendChild(signIn);

    card.appendChild(actions);
    messagesEl.appendChild(card);
    scroll(was);
  }

  /** A new turn has replaced the refused one, so its buttons have nothing to do. */
  function retireLoginRefreshCards() {
    messagesEl.querySelectorAll(".login-actions").forEach((node) => node.remove());
  }

  function addBubble(kind, text) {
    clearEmptyState();
    const was = atBottom();
    const node = document.createElement("div");
    node.className = `msg ${kind}`;
    node.textContent = text;
    messagesEl.appendChild(node);
    scroll(was);
    return node;
  }

  /**
   * Both roles run the full width of the one column, so the label above the
   * text is the only thing telling them apart.
   */
  function roleLabel(who) {
    const label = document.createElement("div");
    label.className = "msg-role";
    label.textContent = who;
    return label;
  }

  function addUserBubble(message) {
    clearEmptyState();
    const was = atBottom();
    const node = document.createElement("div");
    node.className = "msg user";
    // No role label here: the block is what says whose turn this is, and a
    // sidebar three inches wide cannot spare a line to repeat it.
    if (message.text) {
      const body = document.createElement("div");
      body.className = "user-text";
      body.textContent = message.text;
      node.appendChild(body);
    }

    // Pictures are shown; everything else is named.
    const shown = (message.attachments || []).filter((a) => a.preview);
    if (shown.length) {
      const strip = document.createElement("div");
      strip.className = "msg-images";
      for (const a of shown) {
        const open = document.createElement("button");
        open.type = "button";
        open.className = "image-open";
        open.title = `Open image: ${a.label}`;
        open.setAttribute("aria-label", open.title);
        open.appendChild(thumbnail(a));
        open.addEventListener("click", () => openImagePreview(a));
        strip.appendChild(open);
      }
      node.appendChild(strip);
    }

    /*
     * The selection stands in for the file it came from, here as in the chip
     * row above the box. A message sent with a highlight used to carry both
     * "media/chat.js" and "media/chat.js:23-27" \u2014 the same file twice, one of
     * them saying strictly less. Only the range survives, and it is named the
     * way the chips are: the file's name, with the path in the tooltip.
     */
    const selected = message.selection
      ? String(message.selection).replace(/:\d+-\d+$/, "")
      : "";
    const tags = [];
    for (const a of message.attachments || []) {
      if (a.preview) continue;
      // Only the automatic one steps aside. A file attached by hand is a
      // separate thing the user did, and it is still sent as its own link, so
      // hiding it under a range they happened to have highlighted would leave
      // no record in the transcript that it went at all.
      if (selected && a.source === "active" && samePathish(a.label, selected)) continue;
      tags.push({ text: `${iconFor(a.kind)} ${fileName(a.label)}`, title: a.label });
    }
    if (message.selection) {
      const range = String(message.selection).slice(selected.length);
      tags.push({ text: `\u2317 ${fileName(selected)}${range}`, title: message.selection });
    }
    if (message.mode && message.mode !== "default") {
      tags.push({ text: `\u25c7 ${message.modeLabel || message.mode}`, title: "" });
    }

    if (tags.length) {
      const meta = document.createElement("div");
      meta.className = "msg-context";
      for (const tag of tags) {
        const item = document.createElement("span");
        item.className = "msg-tag";
        item.textContent = tag.text;
        // The name is what is shown; the whole path is what disambiguates it.
        if (tag.title && tag.title !== tag.text) item.title = tag.title;
        meta.appendChild(item);
      }
      node.appendChild(meta);
    }

    messagesEl.appendChild(node);

    /*
     * A checkpoint under the message it belongs to — outside the bubble.
     *
     * Inside, it read as part of what the user wrote. It is a sibling row
     * instead, right-aligned under the bubble and shown only while the
     * message or the row itself is hovered or focused. It is hidden on the
     * newest message, where there is nothing after it to remove, and how
     * many later chats go is counted off the transcript at click time — the
     * bubbles on screen are the one list that cannot drift from what the
     * user is looking at.
     */
    const actions = document.createElement("div");
    actions.className = "msg-actions";
    const restore = document.createElement("button");
    restore.type = "button";
    restore.className = "msg-restore";
    // An icon, like the copy control on a code block. Static markup of ours,
    // so building it by hand is safe; the words live in the tooltip and the
    // accessible name.
    restore.innerHTML =
      '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
      '<path d="M5.3 2.3 1.6 6l3.7 3.7.7-.7L3.5 6.5H9a3.5 3.5 0 0 1 0 7H6v1h3a4.5 4.5 0 0 0 0-9H3.5L6 3z"/>' +
      "</svg>";
    restore.title = "Restore to here: keep this question and its answer, and remove every later chat";
    restore.setAttribute("aria-label", "Restore to here");
    restore.addEventListener("click", () => {
      if (busy || inputEl.disabled) return;
      const users = [...messagesEl.querySelectorAll(".msg.user")];
      const later = users.length - 1 - users.indexOf(node);
      if (later <= 0) return;
      vscode.postMessage({ type: "restoreToMessage", later });
    });
    actions.appendChild(restore);
    for (const previous of messagesEl.querySelectorAll(".msg-actions.latest-turn")) {
      previous.classList.remove("latest-turn");
    }
    actions.classList.add("latest-turn");
    messagesEl.appendChild(actions);

    scroll(was);
  }

  function buildSteps() {
    const steps = document.createElement("div");
    steps.className = "steps";
    steps.hidden = true;

    const head = document.createElement("button");
    head.type = "button";
    head.className = "steps-head";
    head.setAttribute("aria-expanded", "false");

    const icon = document.createElement("span");
    icon.className = "steps-icon";
    icon.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    label.className = "steps-label";
    const time = document.createElement("span");
    time.className = "steps-time";
    head.append(icon, label, time);

    const list = document.createElement("div");
    list.className = "steps-list";
    list.hidden = true;

    const open = (on) => {
      list.hidden = !on;
      head.setAttribute("aria-expanded", String(on));
      steps.classList.toggle("open", on);
      // Nothing inside a folded list has a size, so a thought in there has
      // been reporting that it fits. This is the moment it can be measured.
      if (on) for (const block of list.querySelectorAll(".thought")) syncThought(block);
    };
    head.addEventListener("click", () => {
      // Once the user has an opinion, it sticks: the turn ending must not
      // fold up a list they opened on purpose.
      steps.dataset.pinned = "1";
      open(list.hidden);
    });

    steps.append(head, list);
    return { steps, head, icon, label, time, list, open };
  }

  /** "4s", "12s", "1m 05s" — short enough to sit at the end of a line. */
  function elapsedText(ms) {
    const total = Math.max(0, Math.round(ms / 1000));
    if (total < 60) return `${total}s`;
    return `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, "0")}s`;
  }

  function ensureAgentBubble() {
    if (current) return current;
    clearEmptyState();
    const root = document.createElement("div");
    root.className = "msg agent";
    root.appendChild(roleLabel(`${agentName}`));
    const group = buildSteps();
    const tools = group.list;
    const body = document.createElement("div");
    // No cursor until there is text to trail: an empty bubble showing a
    // blinking block above "Working…" claims a reply has started when the
    // first token has not arrived. The chunk handler turns it on.
    body.className = "body";
    root.appendChild(group.steps);
    root.appendChild(body);
    messagesEl.appendChild(root);
    current = { root, group, tools, body, toolList: [], startedAt: 0, timer: 0 };
    lastAgent = current;
    buffer = "";
    return current;
  }

  /*
   * "Kiro is working on it", in the transcript.
   *
   * The status dot at the very top of the panel was the only sign a turn was
   * running, and it is nowhere near where the answer will appear. Between
   * pressing Send and the first token — which is however long Kiro spends
   * thinking and running tools — the transcript said nothing at all, so a
   * slow turn was indistinguishable from a dead one. This goes in the moment
   * the message is sent and is replaced by the reply itself.
   */
  function startThinking() {
    const was = atBottom();
    const bubble = ensureAgentBubble();
    if (!bubble.startedAt) {
      bubble.startedAt = Date.now();
      bubble.group.steps.hidden = false;
      bubble.group.steps.classList.add("running");
      bubble.group.head.setAttribute("role", "status");
      bubble.group.label.textContent = "Working…";
      // A ticking second is what separates a slow turn from a stuck one.
      const tick = () => {
        // Cleared, rewound or switched away mid-turn: nothing calls stopThinking then.
        if (bubble.root.isConnected === false) {
          clearInterval(bubble.timer);
          bubble.timer = 0;
          return;
        }
        if (!bubble.startedAt) return;
        bubble.group.time.textContent = elapsedText(Date.now() - bubble.startedAt);
      };
      tick();
      bubble.timer = setInterval(tick, 1000);
    }
    scroll(was);
    return bubble;
  }

  /**
   * Kiro reasoning out loud, before it answers.
   *
   * `agent_thought_chunk` has always been translated into a `thought` message
   * and the webview had no case for it, so it went into the switch and
   * vanished — the silent-drop failure this codebase keeps paying for. Nobody
   * noticed because kiro-cli 2.20.2 never sends one: measured on
   * `claude-opus-4.7` with `/effort high` against a puzzle written to force
   * reasoning, and 22 `agent_message_chunk` arrived with no thought among
   * them. The strings are in the binary though, so a future build may switch
   * this on, and it would switch on invisibly.
   *
   * It goes in the steps list rather than beside the answer, because that list
   * is already "what Kiro is doing" — it opens while the turn runs, folds when
   * it ends, and stays open if the user opened it. A second collapsible block
   * would be a second thing to keep in step. One block, prepended: Kiro
   * reasons, then acts, and the rows below are the acting.
   *
   * **Splitting it per step was tried and reverted.** 0.34.0 closed the open
   * block whenever a tool row started and handed its text to that step, so
   * the reasoning sat directly above the step it led to. The ordering was
   * real and the argument for it was sound; what it looked like was not. A
   * turn became prose, row, prose, row, prose — five or six blocks where
   * there had been one, each with its own rule down the left and its own
   * button, and the list of steps stopped reading as a list. The thing the
   * panel is for is watching Kiro read and edit; a log broken up by
   * commentary between every line is harder to scan than the same
   * commentary in one place, whatever it costs in precision. If this comes
   * back it needs a form that does not interrupt the rows.
   */
  /*
   * One builder, used live and on restore.
   *
   * There were two — `appendThought` made a div and `restoreHistory` made
   * another one just like it — which is the second-renderer mistake the
   * permission card already paid for: the moment the block grew a control,
   * only one of the two would have had it, and a chat reopened from storage
   * would have shown a wall of text nothing could shorten.
   *
   * `bubble.thought` stays pointing at the *text*, not at the block around
   * it, so `textContent` still means the reasoning and nothing else. The
   * button is a sibling; folded into the same element it would be stored as
   * part of what Kiro said.
   */
  function thoughtBlock() {
    const block = document.createElement("div");
    block.className = "thought";
    const text = document.createElement("div");
    text.className = "thought-text";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "thought-toggle";
    toggle.setAttribute("aria-expanded", "false");
    toggle.textContent = "Show more";
    // Hidden until the text is actually longer than the clamp. A "Show more"
    // over three lines that are all already showing is a control that does
    // nothing, and there is no way to tell that from one that does.
    toggle.hidden = true;
    toggle.addEventListener("click", () => {
      const open = block.classList.toggle("thought-open");
      toggle.textContent = open ? "Show less" : "Show more";
      toggle.setAttribute("aria-expanded", String(open));
      // Collapsing puts the reader back at the top of the reasoning rather
      // than at whichever line the clamp happens to cut through.
      if (!open) text.scrollTop = 0;
    });
    block.append(text, toggle);
    if (thoughtSizes) thoughtSizes.observe(text);
    return { block, text };
  }

  /*
   * Whether the button is needed, and where the collapsed box is looking.
   *
   * Only a collapsed box can be measured: an open one is exactly as tall as
   * its content, so the overflow test answers no and would take away the
   * "Show less" that closes it again. Hence the `open ||`.
   *
   * It has to be re-asked rather than answered once. The block lives inside
   * the steps list, which is folded until the header is clicked, and an
   * element in a `hidden` container measures zero — so a thought that has
   * been streaming for a minute reports that it fits. The same is true after
   * the panel is dragged wider and the text rewraps, which is why a
   * ResizeObserver asks again as well.
   */
  function syncThought(block) {
    if (!block) return;
    const text = block.querySelector(".thought-text");
    const toggle = block.querySelector(".thought-toggle");
    if (!text || !toggle) return;
    const open = block.classList.contains("thought-open");
    /*
     * Width, not height: collapsed, the line is `nowrap` and runs off the
     * side of its own box, so what says there is more is the scroll width.
     * An open block wraps and is as tall as it needs to be, and measuring it
     * would answer "it fits" and take away the "Show less" that closes it.
     */
    toggle.hidden = !open && text.scrollWidth <= text.clientWidth + 1;
  }

  const thoughtSizes =
    typeof ResizeObserver === "function"
      ? new ResizeObserver((entries) => {
          for (const entry of entries) syncThought(entry.target.closest(".thought"));
        })
      : null;

  /** The one block, above the rows. There is never a second. */
  function openThought(bubble) {
    const built = thoughtBlock();
    bubble.tools.prepend(built.block);
    bubble.thought = built.text;
    return built;
  }

  function appendThought(text) {
    if (!text) return;
    const bubble = startThinking();
    if (!bubble.thought) openThought(bubble);
    // textContent, not markdown: this is the model's own working, and running
    // it through a renderer would style half of it as headings and lists.
    bubble.thought.textContent += text;
    syncThought(bubble.thought.parentElement);
    // Shown, but not unfolded. Tool rows in this same list wait for a click,
    // and two things in one list behaving differently is worse than either
    // rule on its own. The header says "Thinking…" while it runs and
    // "Thought in 4s" after, so there is no doubt something is in there.
    bubble.group.steps.hidden = false;
    updateStepsLabel(bubble);
    return bubble;
  }

  /**
   * The header says what Kiro is doing right now.
   *
   * "Working…" alone does not answer the question you actually have while
   * waiting, which is *what is it doing* — reading a file, searching, writing
   * one. The newest unfinished step is the answer, and it is the same line the
   * whole list unfolds from, so nothing extra is spent on saying it.
   */
  function updateStepsLabel(bubble) {
    if (!bubble || !bubble.group || !bubble.startedAt) return;
    const steps = bubble.toolList;
    if (steps.length === 0) {
      // "Working…" answers the wrong question when the answer is known:
      // before the first tool call, thinking is exactly what it is doing.
      bubble.group.label.textContent = bubble.thought ? "Thinking…" : "Working…";
      bubble.group.head.title = "";
      return;
    }
    const running = [...steps]
      .reverse()
      .find((t) => t.status !== "completed" && t.status !== "failed");
    const step = running || steps[steps.length - 1];
    bubble.group.label.textContent = step.title;
    // The line is ellipsised in a narrow panel, so keep the whole of it here.
    bubble.group.head.title = step.title;
  }

  /**
   * The turn is over. The header stops ticking and becomes a summary of what
   * happened, still folded; the steps are there for anyone who wants them.
   */
  function stopThinking(bubble) {
    const target = bubble || current;
    if (!target || !target.group) return;
    if (target.timer) {
      clearInterval(target.timer);
      target.timer = 0;
    }
    const group = target.group;
    group.steps.classList.remove("running");
    const count = target.toolList.length;
    if (!target.startedAt && count === 0) {
      group.steps.hidden = true;
      return;
    }
    const took = target.startedAt ? Date.now() - target.startedAt : 0;
    target.startedAt = 0;
    /*
     * One sentence once the turn is over: "Completed 2 steps in 7s".
     *
     * While the turn runs the two halves are separate — what it is doing on
     * the left, the clock ticking on the right — but a finished turn is a
     * single fact, and splitting it across the line read as a label with a
     * stray number after it.
     */
    const steps = count === 1 ? "1 step" : `${count} steps`;
    const took_ = took ? ` in ${elapsedText(took)}` : "";
    group.time.textContent = "";

    if (count === 0) {
      /*
       * A turn that ran no steps shows no header at all.
       *
       * There was a second shape for this — a line with the chevron slot
       * standing empty, because there was nothing to unfold — and it sat at a
       * different indent from the ordinary one. Two versions of the same line,
       * neither of them wrong on its own and obviously mismatched together.
       * Dropping it means every header in the transcript has one shape.
       *
       * Unless Kiro reasoned. Then there *is* something to unfold, and hiding
       * the header would throw the reasoning away at the end of every turn
       * that used no tools — which is most of them.
       */
      if (!target.thought) {
        group.steps.hidden = true;
        return;
      }
      group.steps.hidden = false;
      group.label.textContent = `Thought${took_}`;
      return;
    }
    // The log of what ran stays on screen for every turn that ran anything.
    // It is folded, and a list the user opened themselves stays open.
    group.steps.hidden = false;
    group.label.textContent = `Completed ${steps}${took_}`;
    // The ticks are welcome now the work has stopped.
    for (const row of group.list.querySelectorAll(".tool")) {
      const seen = target.toolList.find((t) => t.id === row.dataset.id);
      if (seen) renderToolRow(row, seen, "done");
    }
  }

  /**
   * One tool row, drawn the same way live and when a chat is reopened.
   *
   * "Reading chat.js — running" put the state in the same grey prose as the
   * name, so a row that was still going looked like one that had finished.
   * The glyph carries it now, and `data-status` colours it.
   */
  function mergeToolStep(previous, incoming) {
    const named = incoming.title && !/^Working(?:\.{3}|…)?$/i.test(incoming.title.trim());
    if (!previous && !named && !incoming.purpose) return null;
    return {
      ...previous,
      ...incoming,
      title: named ? incoming.title : (previous && previous.title) || "Working",
      purpose: incoming.purpose || (previous && previous.purpose),
      // Measured: the input rides on every notification about a step, the
      // output only on the terminal one. So a later message that carries
      // neither must not wipe what the row was already told.
      input: incoming.input || (previous && previous.input),
      output: incoming.output || (previous && previous.output),
    };
  }

  function renderToolRow(row, tool, phase = "live") {
    // The row is rebuilt on every notification about its step, which would
    // jump an open payload back to its top while it is being read.
    const scrolled = [...row.querySelectorAll(".tool-detail-text")].map((pre) => pre.scrollTop);
    row.dataset.status = tool.status;
    row.textContent = "";
    row._tool = tool;
    const icon = document.createElement("span");
    icon.className = "tool-icon";
    icon.setAttribute("aria-hidden", "true");
    const live = phase === "live";
    const done = tool.status === "completed";
    const failed = tool.status === "failed";
    /*
     * No marks on a finished step.
     *
     * A tick beside every completed row is a column of decoration saying the
     * same thing over and over — of course they finished, the turn is over.
     * The only states worth a glyph are the one still running, which gets the
     * spinner, and a failure, which the row's own colour carries. The slot
     * stays reserved either way so nothing shifts as a step completes.
     */
    icon.textContent = "";
    // A finished turn — or a reopened chat — must not spin over work that
    // stopped long ago.
    if (!done && !failed && live) icon.classList.add("spinning");
    const text = document.createElement("span");
    text.className = "tool-text";
    const title = document.createElement("span");
    title.className = "tool-title";
    title.textContent = tool.title;
    /*
     * What it was given and what came back, behind a click on the title.
     *
     * A separate details link under every row doubled the height of the list and
     * read as a column of identical buttons. The title is the toggle now,
     * with a chevron after it, so a row costs no extra line until opened.
     * A row with no payload keeps a plain title: nothing to open, no button.
     */
    const hasDetail = Boolean(tool.input || tool.output);
    const open = hasDetail && row.dataset.open === "true";
    if (hasDetail) {
      const head = document.createElement("button");
      head.type = "button";
      head.className = "tool-head";
      head.setAttribute("aria-expanded", open ? "true" : "false");
      head.title = "Show what this step was given and what came back";
      const chevron = document.createElement("span");
      chevron.className = "tool-chevron";
      chevron.setAttribute("aria-hidden", "true");
      head.append(title, chevron);
      text.appendChild(head);
    } else {
      text.appendChild(title);
    }
    // Kiro says why it is doing each step. That is the part worth unfolding
    // for — the title alone only says what, not what for.
    if (tool.purpose) {
      const why = document.createElement("span");
      why.className = "tool-purpose";
      why.textContent = tool.purpose;
      text.appendChild(why);
    }
    // Only an open row builds its payload; a folded one is never filled in.
    if (open) {
      const body = buildToolDetail(tool);
      if (body) {
        text.appendChild(body);
        body.querySelectorAll(".tool-detail-text").forEach((pre, i) => {
          if (scrolled[i]) pre.scrollTop = scrolled[i];
        });
      }
    }

    row.append(icon, text);
    // The state is a glyph, so say it in words for a screen reader.
    row.setAttribute("aria-label", `${tool.title} — ${tool.status}`);
    return row;
  }

  /** A step's input and output, or null when it reported neither. */
  function buildToolDetail(tool) {
    const details = [
      tool.input && { label: "Input", value: tool.input },
      tool.output && { label: "Output", value: tool.output },
    ].filter(Boolean);
    if (!details.length) return null;
    const body = document.createElement("div");
    body.className = "tool-detail";
    for (const part of details) {
      const head = document.createElement("div");
      head.className = "tool-detail-head";
      // Said on the heading rather than at the end of the text, where a
      // long output would scroll the note out of sight.
      head.textContent = part.value.clipped ? `${part.label} (first 4000 characters)` : part.label;
      const pre = document.createElement("pre");
      pre.className = "tool-detail-text";
      pre.textContent = part.value.text;
      body.append(head, pre);
    }
    return body;
  }

  /**
   * The card that asks before Kiro acts.
   *
   * `permission.settled` renders one that has already been answered — a card
   * restored from a stored chat. It is the same card with its buttons spent,
   * rather than a second way of drawing the same thing.
   */
  // ---------------------------------------------------------------
  // Slash command results
  //
  // A command's answer is not a reply. `/usage` returns a table and `/tools` a
  // list, and putting either in an agent bubble would show it as something the
  // model said in a turn nobody started. These get their own card, labelled
  // with the command that produced them.
  // ---------------------------------------------------------------

  /** The card waiting on an answer, so the answer knows where to land. */
  let runningCommand = null;

  /**
   * The live `/compact` card, held so its finish resolves it in place.
   *
   * Compaction reports done seconds after it starts, so this card spins in the
   * meantime rather than printing one static line and looking frozen. The
   * completion (`commandDone`) turns the same card's spinner into the result.
   */
  let compactingCard = null;

  /**
   * A command's answer is terminal output, not markdown.
   *
   * `/help` returns 51 lines whose two columns are held apart by runs of
   * spaces, and every one of them fell through the markdown renderer to the
   * paragraph branch: 51 `<p>`s with a margin between each, and HTML
   * collapsing the runs of spaces so the command name ran straight into its
   * description. `/tools`, `/model`, `/agent` and `/context` are all the same
   * shape. Preserving the alignment Kiro wrote is the whole job.
   *
   * The split is on a newline because that is what separates the two kinds
   * cleanly: every aligned listing is multi-line, and every one-line answer —
   * "Conversation too short to compact.", "No MCP servers configured" — is a
   * sentence, which reads worse in a monospace block than in prose.
   */
  function renderCommandOutput(text) {
    const body = String(text || "");
    if (!body.includes("\n")) return renderMarkdown(body);
    // Scrolls inside its own box. A sidebar is three inches wide and the
    // alternative is a horizontal scrollbar on the whole conversation.
    return '<div class="command-out"><pre>' + escapeHtml(body) + "</pre></div>";
  }

  function addCommandCard(label, text, ok) {
    const was = atBottom();
    const card = document.createElement("section");
    card.className = "command-card" + (ok === false ? " command-failed" : "");

    const head = document.createElement("div");
    head.className = "command-label";
    head.textContent = label;
    card.appendChild(head);

    const body = document.createElement("div");
    body.className = "command-body";
    if (text === undefined) {
      body.classList.add("command-waiting");
      body.textContent = "Running…";
    } else {
      body.innerHTML = renderCommandOutput(text);
    }
    card.appendChild(body);

    messagesEl.appendChild(card);
    if (was) messagesEl.scrollTop = messagesEl.scrollHeight;
    return card;
  }

  /**
   * A `/compact` card that spins while the work runs.
   *
   * Compaction returns at once but finishes seconds later, so this shows a
   * turning ring beside "Compacting…" — the same ring a running tool uses — so
   * the card plainly reads as in progress rather than as a finished non-answer.
   * `resolveCompactingCard` replaces the ring with the result when it lands.
   */
  function addCompactingCard(label, text) {
    const was = atBottom();
    const card = document.createElement("section");
    card.className = "command-card";

    const head = document.createElement("div");
    head.className = "command-label";
    head.textContent = label;
    card.appendChild(head);

    const body = document.createElement("div");
    body.className = "command-body command-progress";
    const ring = document.createElement("span");
    ring.className = "tool-icon spinning";
    ring.setAttribute("aria-hidden", "true");
    const note = document.createElement("span");
    note.textContent = String(text || "Working…");
    body.appendChild(ring);
    body.appendChild(note);
    card.appendChild(body);

    messagesEl.appendChild(card);
    if (was) messagesEl.scrollTop = messagesEl.scrollHeight;
    return card;
  }

  /** Turn a spinning `/compact` card into its finished result, in place. */
  function resolveCompactingCard(card, text) {
    if (!card) return;
    const body = card.querySelector(".command-body");
    if (!body) return;
    body.classList.remove("command-progress");
    body.innerHTML = renderCommandOutput(String(text || ""));
  }

  /**
   * How much of the transcript survives a rewind.
   *
   * `keep` counts *user messages*, because that is what a Kiro turn is: the
   * panel's own entries and Kiro's log indices are two different numberings
   * and nothing guarantees they line up, but "the first N things I said" is
   * the same span in both. Everything before the message after the last kept
   * one goes — which keeps that turn's reply, its steps and its permissions.
   *
   * A transcript holding fewer user messages than Kiro kept is a chat whose
   * head has been trimmed from storage; there is nothing to remove, and
   * removing anything would be guessing.
   */
  function trimHistoryToTurns(items, keep) {
    let seen = 0;
    for (let i = 0; i < items.length; i++) {
      if (items[i].role !== "user") continue;
      seen++;
      if (seen > keep) return items.slice(0, i);
    }
    return items.slice();
  }

  /**
   * `/help`, drawn from Kiro's own command list instead of its text dump.
   *
   * Kiro's `/help` is a 70-column table held together by runs of spaces. Even
   * preformatted it needs sideways scrolling on every line of a sidebar, and
   * it advertises six commands this panel will not run. The same information
   * arrives structured in `commands/available`, which is where the menu comes
   * from too — so this is not a second source, it is the same one laid out to
   * fit and honest about what works here.
   */
  function addHelpCard() {
    const was = atBottom();
    const card = document.createElement("section");
    card.className = "command-card help-card";

    const head = document.createElement("div");
    head.className = "command-label";
    head.textContent = "/help";
    card.appendChild(head);

    const note = document.createElement("div");
    note.className = "command-note";
    note.textContent = "Type / in the message box to pick one of these.";
    card.appendChild(note);

    for (const command of slashCommands.filter((c) => c.offered)) {
      // A real button: a list of commands that cannot be clicked is a list
      // pretending not to be a control. It goes through `acceptSlash`, so a
      // row here behaves exactly as the same row in the menu does.
      const row = document.createElement("button");
      row.type = "button";
      row.className = "help-line help-row";
      const name = document.createElement("span");
      name.className = "help-name";
      name.textContent = "/" + command.name;
      const desc = document.createElement("span");
      desc.className = "help-desc";
      desc.textContent = command.description || "";
      row.append(name, desc);
      row.title = command.hint ? `/${command.name} ${command.hint}` : `/${command.name}`;
      row.addEventListener("click", () => acceptSlash(command));
      card.appendChild(row);
    }

    // The ones Kiro's own /help would offer and this panel will not run. Named
    // rather than silently missing: someone comparing the two lists deserves
    // the reason, and it is the same reason they would hit by typing one.
    const blocked = slashCommands.filter((c) => c.runnable === false);
    if (blocked.length > 0) {
      const label = document.createElement("div");
      label.className = "help-heading";
      label.textContent = `In the ${agentName} CLI, but not here`;
      card.appendChild(label);
      for (const command of blocked) {
        const row = document.createElement("div");
        row.className = "help-line help-blocked";
        const name = document.createElement("span");
        name.className = "help-name";
        name.textContent = "/" + command.name;
        const desc = document.createElement("span");
        desc.className = "help-desc";
        desc.textContent = command.reason || "";
        row.append(name, desc);
        card.appendChild(row);
      }
    }

    messagesEl.appendChild(card);
    if (was) messagesEl.scrollTop = messagesEl.scrollHeight;
    return card;
  }

  /**
   * The turn picker.
   *
   * Kiro sends the turns newest first and that order is kept: the turn you
   * want to go back to is nearly always a recent one, and re-sorting would
   * also break the position-to-`logIndex` mapping the rewind is sent with.
   */
  function addRewindCard(turns) {
    const was = atBottom();
    const card = document.createElement("section");
    card.className = "command-card rewind-card";

    const head = document.createElement("div");
    head.className = "command-label";
    head.textContent = "Restore checkpoint";
    card.appendChild(head);

    const note = document.createElement("div");
    note.className = "command-note";
    note.textContent = turns.length
      ? `Choose the last question and answer to keep. Later messages are removed from this chat and ${agentName}’s context. File edits stay as they are.`
      : "There are no checkpoints yet.";
    card.appendChild(note);

    turns.forEach((turn, index) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "rewind-turn";
      const label = document.createElement("span");
      label.className = "rewind-label";
      label.textContent = `Chat ${turns.length - index}: ${turn.label || "(no message)"}`;
      const meta = document.createElement("span");
      meta.className = "rewind-meta";
      const removes = index === 0 ? "Current checkpoint" : `Remove ${index} later ${index === 1 ? "chat" : "chats"}`;
      meta.textContent = turn.responseSnippet ? `${removes} — ${turn.responseSnippet}` : removes;
      row.append(label, meta);
      row.title = turn.group ? `${turn.label} — ${turn.group} of the context` : turn.label;
      row.addEventListener("click", () => {
        if (busy || inputEl.disabled) return;
        for (const button of card.querySelectorAll("button")) button.disabled = true;
        row.classList.add("chosen");
        note.textContent = "Rewinding…";
        vscode.postMessage({
          type: "rewindTo",
          logIndex: turn.logIndex,
          index,
          turnCount: turns.length,
        });
      });
      card.appendChild(row);
    });

    messagesEl.appendChild(card);
    if (was) messagesEl.scrollTop = messagesEl.scrollHeight;
    return card;
  }

  function addPermissionCard(permission) {
    const was = atBottom();
    const card = document.createElement("section");
    card.className = "permission-card";
    card.dataset.requestId = permission.requestId;
    // Kept raw, so the card can be written to the transcript and rebuilt from
    // it without having to unpick the sentence it is shown in.
    card.dataset.title = String(permission.title || "");
    card.dataset.options = JSON.stringify(permission.options || []);

    const title = document.createElement("div");
    title.className = "permission-title";
    title.textContent = `${agentName} wants to ${permission.title}.`;
    card.appendChild(title);

    /*
     * An answered card is drawn once, by the same code that answers a live
     * one. Restoring a chat and settling a question on screen must not be two
     * renderers — the second one is where they drift.
     */
    if (permission.settled) {
      settlePermissionCard(card, {
        ok: Boolean(permission.chosenId),
        optionId: permission.chosenId,
      });
      const bubble = ensureAgentBubble();
      bubble.root.insertBefore(card, bubble.body);
      scroll(was);
      return card;
    }

    /*
     * Questions are asked one at a time, so say when there are more.
     *
     * Two cards at once used to be the only way to know a second question
     * existed. Asking them in turn is the fix, but on its own it makes Kiro
     * look stuck between answers — the queue is invisible and the panel is
     * quiet. A live card that says what is behind it gives back the one thing
     * the stack of cards told you by accident.
     */
    const waiting = Number(permission.waiting || 0);
    if (!permission.settled && waiting > 0) {
      const queued = document.createElement("div");
      queued.className = "permission-waiting";
      queued.textContent =
        waiting === 1 ? "1 more question after this one." : `${waiting} more questions after this one.`;
      card.appendChild(queued);
    }

    const actions = document.createElement("div");
    actions.className = "permission-actions";
    const status = document.createElement("div");
    status.className = "permission-status";

    const options = permission.options || [];
    /*
     * Only an allow may be the primary button.
     *
     * The rule was `kind.startsWith("allow") || index === 0`, so if Kiro ever
     * sent the refusal first it was painted as the recommended action — and
     * given both classes at once. Falling back to the first option is still
     * right when nothing declares itself an allow; it just must not overrule
     * an explicit reject.
     */
    const declaresAllow = options.some((o) =>
      String(o.kind || "").toLowerCase().startsWith("allow")
    );

    options.forEach((option, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "permission-option";
      button.dataset.optionId = String(option.id);
      button.dataset.label = String(option.label);
      const kind = String(option.kind || "").toLowerCase();
      button.dataset.kind = kind;
      const isReject = kind.includes("reject") || kind.includes("deny");
      if (isReject) button.classList.add("reject");
      else if (kind.startsWith("allow") || (!declaresAllow && index === 0)) {
        button.classList.add("primary");
      }
      const label = document.createElement("span");
      label.className = "permission-label";
      label.textContent = option.label;
      const key = document.createElement("span");
      key.className = "permission-key";
      key.textContent = String(index + 1);
      button.append(label, key);
      button.title = `${option.label} — or press ${index + 1}`;
      button.addEventListener("click", () => {
        /*
         * Clicking spends the buttons but claims nothing.
         *
         * This used to write "Selected: Allow" on the spot, whatever became of
         * the decision. A request that had already gone — the turn ended, was
         * stopped, or errored — is dropped by the extension in silence, so the
         * card sat in the transcript reporting an approval that never reached
         * Kiro. The answer is written down in `permissionSettled`, when there
         * is something to write.
         */
        for (const other of actions.querySelectorAll("button")) other.disabled = true;
        button.classList.add("chosen");
        status.textContent = "Sending…";
        vscode.postMessage({
          type: "permissionDecision",
          requestId: permission.requestId,
          optionId: option.id,
        });
      });
      actions.appendChild(button);
    });

    card.append(actions, status);

    /*
     * A question is pinned; an answer is history.
     *
     * A live card goes in `#permission-bar`, between the transcript and the
     * message box, for the same reason the keep-or-undo bar lives there: the
     * turn is blocked on it, and in the transcript it scrolls away exactly
     * when it is needed — Kiro keeps streaming, the view keeps moving, and
     * the thing waiting on you is somewhere above. A settled one is a record
     * of what was asked, so it belongs in the conversation with everything
     * else that happened.
     *
     * Neither ever goes inside the steps list, which folds shut: a permission
     * the user cannot see is one they cannot answer, and the turn would hang.
     */
    permissionBar.appendChild(card);
    permissionBar.hidden = false;
    return card;
  }

  /**
   * Collapse an answered card to one line: what was asked, and what you said.
   *
   * It used to keep every option on screen, greyed out, with a line
   * underneath naming the one that was picked — three or four rows of dead
   * buttons per question, in a panel three inches wide, and a turn can ask
   * several times. None of it is a control any more: the request is answered
   * and clicking is impossible. What is worth keeping is the record, so the
   * record is all that is left.
   *
   * The choice comes from the message that settled it rather than from a
   * class on a button, because the click and the outcome are deliberately
   * different events — a request that had already gone is answered `ok: false`
   * however it was clicked.
   */
  function settlePermissionCard(card, outcome) {
    card.classList.add("permission-done");
    const actions = card.querySelector(".permission-actions");
    if (actions) actions.remove();
    const queued = card.querySelector(".permission-waiting");
    if (queued) queued.remove();

    const title = card.querySelector(".permission-title");
    // Past tense, because it is: the thing was asked and has been answered.
    if (title) title.textContent = `${agentName} wanted to ${card.dataset.title}.`;

    const chosen = optionsOf(card).find(
      (option) => String(option.id) === String(outcome.optionId)
    );
    const status = card.querySelector(".permission-status");
    if (outcome.ok) {
      card.dataset.chosenId = chosen ? String(chosen.id) : "";
      const pill = document.createElement("span");
      pill.className = "permission-outcome";
      pill.dataset.kind = chosen ? String(chosen.kind || "").toLowerCase() : "";
      // An answer nobody can name is still an answer. Falling through to the
      // stale branch would report the opposite of what happened.
      pill.textContent = chosen ? chosen.label : "Answered";
      card.prepend(pill);
      if (status) status.remove();
      return;
    }

    /*
     * The request had already gone, so the click reached nobody. This is the
     * one thing an answered card still has to say out loud, and it keeps the
     * status line to say it in.
     */
    card.classList.add("permission-stale");
    const line = status || document.createElement("div");
    line.className = "permission-status";
    line.textContent = "This request is no longer waiting for an answer.";
    if (!status) card.appendChild(line);
  }

  /** Move an answered card out of the pinned bar and into the conversation. */
  function retirePermissionCard(card) {
    const was = atBottom();
    card.remove();
    permissionBar.hidden = permissionBar.children.length === 0;
    const bubble = ensureAgentBubble();
    bubble.root.insertBefore(card, bubble.body);
    scroll(was);
  }

  /** A card by request id, wherever it is — pinned bar or transcript. */
  function findPermissionCard(requestId) {
    return document.querySelector(
      `.permission-card[data-request-id="${CSS.escape(String(requestId))}"]`
    );
  }

  /**
   * The card that is still waiting for an answer, if there is one.
   *
   * The newest, because a turn can ask more than once and the last one asked
   * is the one on screen.
   */
  function livePermissionCard() {
    const cards = permissionBar.querySelectorAll(".permission-card:not(.permission-done)");
    for (let i = cards.length - 1; i >= 0; i -= 1) {
      if (!cards[i].querySelector("button.chosen")) return cards[i];
    }
    return null;
  }

  let repaintQueued = false;
  let repaintSticky = false;

  /**
   * Chunks arrive far faster than the screen refreshes, and each one re-renders
   * the whole message. Coalescing them into one paint per frame stops the
   * flicker and the scroll jitter on long replies.
   */
  function scheduleRepaint(stick) {
    repaintSticky = repaintSticky || stick;
    if (repaintQueued) return;
    repaintQueued = true;
    requestAnimationFrame(() => {
      repaintQueued = false;
      const stick = repaintSticky;
      repaintSticky = false;
      if (!current) return;
      paintStreaming(current, buffer);
      scroll(stick);
    });
  }

  /*
   * A streaming reply is drawn as settled blocks plus one open tail.
   *
   * Each frame used to run `body.innerHTML = renderMarkdown(buffer)` over the
   * whole reply, so the cost of a frame grew with everything already said:
   * measured in the webview, about 40–100 ms to swap and lay out a 30 KB reply,
   * for a few words of new text. Now a block is rendered once, when it can no
   * longer change, and only the tail — the block still arriving — is redrawn.
   *
   * The split is only made where rendering the two halves apart gives the same
   * HTML as rendering them together (`settledBoundary`), and the finished
   * bubble is still drawn by one whole `renderMarkdown` in `finishAgentBubble`,
   * so whatever the stream showed, the reply that stays is the exact one.
   */
  function paintStreaming(bubble, raw) {
    const text = String(raw).replace(/\r\n?/g, "\n");
    // Anything but text appended to what was settled is a fresh start: the
    // buffer is reset between turns, and a bubble may be repainted from empty.
    if (
      !bubble.tail ||
      !bubble.tail.isConnected ||
      bubble.tail.parentNode !== bubble.body ||
      !text.startsWith(bubble.settledText || "")
    ) {
      bubble.body.innerHTML = "";
      bubble.settledText = "";
      bubble.tail = document.createElement("div");
      bubble.tail.className = "md-tail";
      bubble.body.appendChild(bubble.tail);
    }
    const from = bubble.settledText.length;
    const cut = settledBoundary(text, from);
    if (cut > from) {
      bubble.tail.insertAdjacentHTML("beforebegin", renderMarkdown(text.slice(from, cut)));
      bubble.settledText = text.slice(0, cut);
    }
    bubble.tail.innerHTML = renderMarkdown(text.slice(cut > from ? cut : from));
  }

  /*
   * Where a reply can be cut so the part before it never needs drawing again.
   *
   * A cut is a blank line followed by a block that renders on its own: a
   * paragraph, a heading, a code fence. Never before a list item, table row,
   * quote or indented line, because those carry on across blank lines — a
   * loose list's numbering, a nested item, `<ol start>` — and rendering the
   * halves apart would split one list into two. After one is fine: an
   * unindented paragraph ends it. Fences must be closed before the cut, or the
   * cut is inside code. The line after the blank has to have arrived whole, so
   * it can be told what it is. Answers the furthest such cut after `from`, or
   * `from` when there is none.
   */
  function settledBoundary(text, from) {
    // The same pairing `renderMarkdown`'s FENCE pattern makes: ``` plus an
    // optional info string opens, and only a bare ``` closes. Counting fence
    // lines instead disagreed with it as soon as a block was left unclosed.
    const opens = /^[ \t]*```[^`\n]*$/;
    const closes = /^[ \t]*```[ \t]*$/;
    const joined = /^[ \t]*([-*+][ \t]|\d+[.)][ \t]|\||>|[ \t])/;
    let best = from;
    let inFence = false;
    let lineStart = from;
    let previous = "";
    while (lineStart < text.length) {
      const end = text.indexOf("\n", lineStart);
      if (end === -1) break; // the last line is still arriving
      const line = text.slice(lineStart, end);
      if (inFence ? closes.test(line) : opens.test(line)) inFence = !inFence;
      // Only what comes *after* the blank decides: a list, table or quote is
      // over once an unindented line that is none of those follows it.
      if (line.trim() === "" && !inFence && previous) {
        // Find the next non-blank line, and only cut if it has arrived whole.
        let next = end + 1;
        while (next < text.length && text[next] === "\n") next += 1;
        const nextEnd = text.indexOf("\n", next);
        if (nextEnd !== -1) {
          const following = text.slice(next, nextEnd);
          if (following.trim() && !joined.test(following)) best = next;
        }
      }
      if (line.trim() !== "") previous = line;
      lineStart = end + 1;
    }
    return best;
  }

  function finishAgentBubble() {
    if (current) {
      const timer = current.timer;
      stopThinking(current);
      // Flush whatever the last frame has not painted yet.
      current.body.innerHTML = renderMarkdown(buffer);
      current.body.classList.remove("cursor");
      if (!buffer.trim() && current.tools.children.length === 0) {
        if (timer) clearInterval(timer);
        current.root.remove();
      } else {
        recordAgent(
          buffer,
          current.toolList,
          current.thought ? current.thought.textContent : "",
          current.credits,
          current.model
        );
        // What tells a late cost to patch the stored turn rather than wait
        // for a `recordAgent` that has already been and gone.
        current.recorded = true;
      }
    }
    current = null;
    buffer = "";
  }

  /**
   * What the turn cost, under the reply it paid for.
   *
   * The strip at the top of the panel has always carried a running total
   * for the chat. That answers how much this conversation has spent; it
   * does not answer what the last answer cost, and the second question is
   * the one that changes what you type next — a figure you can only get
   * from the strip by remembering what it said a minute ago.
   *
   * It goes under the bubble rather than on the steps header because the
   * header is a live status while the turn runs and this number does not
   * exist until the turn is over: putting it there would mean a header
   * that says one thing during the work and another afterwards, and the
   * header is already the single live status this panel has.
   */
  function turnCostLine(value, model) {
    const line = document.createElement("div");
    line.className = "turn-cost";

    /*
     * The model first, the cost second, and the model is the half that
     * gives way in a narrow panel.
     *
     * Nothing Kiro sends names the model that answered a turn, so this is
     * the one that was *selected* when the turn began — which is why it is
     * stored with the turn rather than read off the picker, and why `auto`
     * is shown as `auto`. Kiro picks per task under `auto` and never
     * reports which it picked; printing a specific name there would be
     * inventing one, which is the whole failure this feature already made
     * once with the credit figure.
     */
    if (model) {
      const name = document.createElement("span");
      name.className = "turn-model";
      name.textContent = model;
      name.title =
        model === "auto"
          ? `${agentName} chose the model for this turn by task, and does not report which`
          : "The model selected when this turn was sent";
      line.appendChild(name);

      // Decoration between two facts, and read out as neither.
      const dot = document.createElement("span");
      dot.className = "turn-dot";
      dot.setAttribute("aria-hidden", "true");
      dot.textContent = "·";
      line.appendChild(dot);
    }

    /*
     * A turn too cheap to round to two decimals is not a free one.
     *
     * `credits` rounds as the strip does, and a real turn costs around
     * 0.04 — so a short one lands close enough to the floor that a cheaper
     * model or a one-word reply renders as "0 credits", which is the
     * dishonest zero refused everywhere else in this feature, arriving by
     * way of the formatter instead of the parser. Two decimals is the
     * right precision for a strip totalling a whole conversation; at the
     * scale of one turn it needs a floor.
     */
    const amount = value > 0 && value < 0.01 ? null : credits(value);
    const cost = document.createElement("span");
    cost.className = "turn-credits";
    cost.textContent =
      amount === null
        ? "<0.01 credits"
        : amount + (amount === "1" ? " credit" : " credits");
    line.appendChild(cost);

    line.title =
      `What this turn cost, as ${agentName} metered it` +
      (model ? `, on ${model}` : "");
    return line;
  }
  /**
   * Put the cost on the turn it belongs to, whichever way round it came.
   *
   * `isConnected` is the whole guard on a stale bubble. Every route that
   * empties the transcript — a new chat, opening an old one, the setup
   * screen — removes the node, so a `lastAgent` left pointing at one is
   * refused here without any of those eight places having to know about
   * this at all.
   */
  function noteTurnCredits(value, model) {
    if (typeof value !== "number" || !Number.isFinite(value)) return;
    const bubble = current || lastAgent;
    if (!bubble || !bubble.root.isConnected) return;
    const was = atBottom();
    // A second reading replaces the first rather than sitting beside it.
    const shown = bubble.root.querySelector(".turn-cost");
    if (shown) shown.remove();
    bubble.root.appendChild(turnCostLine(value, model));
    if (bubble.recorded) {
      // The turn was written to the record before the number arrived, so
      // it is stitched into the entry that is already there. Rewriting it
      // through `recordAgent` would store the same turn twice.
      for (let i = history.length - 1; i >= 0; i--) {
        if (history[i].role === "agent") {
          history[i].credits = value;
          history[i].model = model;
          saveState();
          break;
        }
      }
    } else {
      // The usual order: the bubble is still live, so the cost rides along
      // when `finishAgentBubble` records it a moment later.
      bubble.credits = value;
      bubble.model = model;
    }
    scroll(was);
  }

  // ---------------------------------------------------------------
  // Model menu, with description and credit rate
  // ---------------------------------------------------------------

  function creditsFooter() {
    const foot = document.createElement("div");
    foot.className = "model-foot";

    const line = document.createElement("div");
    if (typeof usage.sessionCredits === "number") {
      line.appendChild(document.createTextNode("This chat has used "));
      const amount = document.createElement("span");
      amount.className = "model-foot-credits";
      amount.textContent = credits(usage.sessionCredits) + " credits";
      line.appendChild(amount);
      line.appendChild(document.createTextNode("."));
    } else {
      line.textContent = `${agentName} has not reported any credit use for this chat yet.`;
    }
    foot.appendChild(line);

    if (typeof usage.accountCreditsUsed === "number") {
      const account = document.createElement("div");
      const total =
        typeof usage.accountCreditsLimit === "number"
          ? " of " + credits(usage.accountCreditsLimit)
          : "";
      account.textContent =
        (usage.planName || "Your plan") + ": " + credits(usage.accountCreditsUsed) + total +
        " credits used" +
        (usage.accountResetsOn ? ", renews " + usage.accountResetsOn : "") + ".";
      foot.appendChild(account);
    }

    if (models.length > 0 && !models.some((m) => m.creditRate)) {
      const note = document.createElement("div");
      note.textContent = `${agentName} did not report a per-model credit rate.`;
      foot.appendChild(note);
    }

    const refresh = document.createElement("button");
    refresh.type = "button";
    refresh.textContent = "Check account usage";
    refresh.addEventListener("click", () => {
      closeMenus();
      vscode.postMessage({ type: "refreshUsage" });
    });
    foot.appendChild(refresh);

    return foot;
  }

  function renderModelMenu() {
    modelMenu.innerHTML = "";

    if (models.length === 0) {
      const empty = document.createElement("div");
      empty.className = "model-empty";
      empty.textContent =
        `${agentName} did not send a model list, so its own default is in use.`;
      modelMenu.appendChild(empty);
    }

    // First, not after the list: below 21 two-line model rows it was a long
    // scroll away, and it is the control most often changed mid-conversation.
    const control = effortControl();
    if (control) modelMenu.appendChild(control);

    for (const m of models) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "model-row";
      // Not an option: this menu is not a listbox either, and cannot be — it
      // holds an empty-state note and a footer with a button in it. Same
      // reasoning as `menuRow`.
      if (m.modelId === currentModelId) {
        row.setAttribute("aria-current", "true");
        row.classList.add("selected");
      }
      row.dataset.modelId = m.modelId;

      const main = document.createElement("div");
      main.className = "model-main";

      const name = document.createElement("div");
      name.className = "model-name";
      name.textContent = m.name;
      main.appendChild(name);

      const detail = [m.description, m.contextWindow].filter(Boolean).join("  ·  ");
      if (detail) {
        const desc = document.createElement("div");
        desc.className = "model-desc";
        desc.textContent = detail;
        main.appendChild(desc);
      }

      row.appendChild(main);

      // Only shown when Kiro actually reports a rate.
      if (m.creditRate) {
        const rate = document.createElement("span");
        rate.className = "model-rate";
        rate.textContent = m.creditRate;
        rate.title = "Credits per request, relative to the base rate";
        row.appendChild(rate);
      }

      modelMenu.appendChild(row);
    }

    modelMenu.appendChild(creditsFooter());
  }

  /*
   * How hard the current model thinks, at the top of the menu. It sat under
   * the list, where the Kiro IDE puts it, but with twenty-odd models that was a
   * long scroll to reach. Kiro only sends levels for a model that has
   * them, so nothing is drawn for `auto` and the older models. Segments are
   * `.mode-row`s for the same reason as `editModeSegments`, and like them they
   * wait for the extension: the highlight moves when `models` comes back.
   */
  function effortControl() {
    if (!effort || !effort.levels || effort.levels.length === 0) return null;
    const wrap = document.createElement("div");
    wrap.className = "model-effort";

    const head = document.createElement("div");
    head.className = "model-effort-head";
    head.textContent = "Effort";
    wrap.appendChild(head);

    const group = document.createElement("div");
    group.className = "menu-segments";
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Effort");
    for (const level of effort.levels) {
      const segment = document.createElement("button");
      segment.type = "button";
      segment.className = "mode-row segment effort-segment";
      segment.textContent = level.name;
      segment.title = level.value === effort.defaultLevel ? `${level.name} (model default)` : level.name;
      segment.dataset.effort = level.value;
      if (level.value === effort.current) {
        segment.classList.add("selected");
        segment.setAttribute("aria-current", "true");
      }
      group.appendChild(segment);
    }
    wrap.appendChild(group);

    const note = document.createElement("div");
    note.className = "model-effort-note";
    note.textContent = "Higher effort thinks for longer and uses more credits.";
    wrap.appendChild(note);
    return wrap;
  }

  function effortName() {
    if (!effort) return "";
    const level = (effort.levels || []).find((l) => l.value === effort.current);
    return level ? level.name : "";
  }

  function setModels(list, currentId, effortState) {
    models = list || [];
    currentModelId = currentId || "";
    effort = effortState || null;
    const active = models.find((m) => m.modelId === currentModelId);
    const level = effortName();
    const shown = active ? (level ? `${active.name} · ${level}` : active.name) : "Default model";
    modelLabel.textContent = shown;
    // Same as the workflow button: the markup's static "Model" says which
    // picker this is but not what is in it, which is all the label was for.
    modelBtn.title = `Model: ${shown}`;
    modelBtn.setAttribute("aria-label", `Model: ${shown}`);
    modelBtn.disabled = busy;
    // The redraw replaces the segment that was clicked, and with it the focus.
    const hadEffortFocus =
      document.activeElement && document.activeElement.classList.contains("effort-segment");
    renderModelMenu();
    if (hadEffortFocus) {
      const selected = modelMenu.querySelector(".effort-segment.selected");
      if (selected) selected.focus();
    }
  }

  function menuHeading(text, note) {
    const head = document.createElement("div");
    head.className = "menu-head";
    head.textContent = text;
    modeMenu.appendChild(head);
    if (!note) return;
    const line = document.createElement("div");
    line.className = "menu-note";
    line.textContent = note;
    modeMenu.appendChild(line);
  }

  function menuRow(options) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "mode-row";
    const toggle = options.role === "switch";
    /*
     * A toggle is a switch; a one-of row is the current choice.
     *
     * `role="switch"` is valid on a button and is what makes "on"/"off" come
     * out of a screen reader — and `.menu-switch` is drawn from the same
     * `aria-checked`, so the state has one source.
     *
     * The one-of rows were `role="option"` with `aria-selected`, which only
     * mean anything inside a listbox; the container is not one, and could not
     * be. `aria-current` is valid on any element, says exactly what is true
     * of the row — this is the one in use — and leaves the button announcing
     * itself as a button, which is what it is. Nothing is set when the row is
     * not current: `aria-current="false"` is announced by some readers as
     * though it were a state worth mentioning.
     */
    if (toggle) {
      row.setAttribute("role", "switch");
      row.setAttribute("aria-checked", options.on ? "true" : "false");
    } else if (options.on) {
      row.setAttribute("aria-current", "true");
    }
    /*
     * The two indicators are different on purpose.
     *
     * A one-of group is marked by the selection highlight, which is what the
     * workflow list already used. A toggle is marked by its tick and keeps the
     * plain background: two adjacent switched-on rows both wearing the
     * highlight merged into a single blue slab with no boundary between them,
     * and a highlight on several rows at once reads as "these were all
     * chosen" in a menu where the group above means "only this one".
     */
    if (options.on && !toggle) row.classList.add("selected");
    if (options.title) row.title = options.title;

    const name = document.createElement("div");
    name.className = "mode-name";
    name.textContent = options.label;
    if (options.tag) {
      const tag = document.createElement("span");
      tag.className = "mode-tag";
      tag.textContent = options.tag;
      name.appendChild(tag);
    }

    if (toggle) {
      /*
       * A drawn switch, not a character.
       *
       * A "✓" or "○" in front of the label is a glyph pretending to be a
       * control: nothing about it says it can be flipped, the two states are
       * different *shapes* rather than the same thing moved, and it inherits
       * whatever the text colour happens to be. The switch is the shape every
       * other application uses for exactly this, and it reads at a glance.
       */
      row.classList.add("toggle");
      const track = document.createElement("span");
      track.className = "menu-switch";
      track.setAttribute("aria-hidden", "true");
      row.append(name, track);
      return row;
    }

    /*
     * The highlight alone did not say "pick one": it looks the same as the
     * hover tint one row away. A radio dot is the shape that means only one
     * of these, and it sits beside the highlight rather than replacing it.
     */
    const text = document.createElement("div");
    text.className = "mode-text";
    text.appendChild(name);
    if (options.description) {
      const desc = document.createElement("div");
      desc.className = "mode-desc";
      desc.textContent = options.description;
      text.appendChild(desc);
    }
    if (options.radio) {
      row.classList.add("radio");
      const dot = document.createElement("span");
      dot.className = "menu-radio";
      dot.setAttribute("aria-hidden", "true");
      row.appendChild(dot);
    }
    row.appendChild(text);
    if (options.chevron) {
      row.classList.add("drill");
      const chevron = document.createElement("span");
      chevron.className = "menu-chevron";
      chevron.setAttribute("aria-hidden", "true");
      chevron.textContent = "›";
      row.appendChild(chevron);
    }
    return row;
  }

  /*
   * Which page of the mode menu is showing.
   *
   * Memory, skills and instructions are things you look at now and then;
   * the workflow, supervision and toggles are set per conversation. Sharing one
   * page made the menu taller than a sidebar and buried the choices you make
   * often under rows you open rarely, so the rare half is one row deep.
   */
  let modeMenuView = "main";

  /*
   * One menu for how the conversation runs.
   *
   * Supervision used to live behind a settings gear of its own, which put
   * "how closely am I watching Kiro" somewhere quite different from "how is
   * Kiro approaching this task" — two halves of the same question, two
   * controls, and one of them looking like configuration rather than a
   * working choice. They are groups of one menu now, and the gear is gone.
   *
   * They stay separate groups rather than one flat list because they are
   * genuinely independent: Spec with Autopilot and Spec with Manual are both
   * sensible, and a single list of eight could not say that.
   */
  function renderModeMenu() {
    modeMenu.innerHTML = "";
    if (modeMenuView === "context") {
      renderContextView();
      return;
    }

    // Which CLI answers. First, because everything below is about it.
    if (agents.length > 1) {
      menuHeading("Agent");
      modeMenu.appendChild(agentSegments());
    }

    menuHeading(`How ${agentName} approaches the task`);
    for (const mode of CHAT_MODES) {
      const on = mode.id === currentModeId;
      // Only the chosen workflow spells itself out. Five descriptions at once
      // made every row the same grey block; the rest keep theirs on hover.
      const row = menuRow({
        label: mode.label,
        description: on ? mode.description : "",
        title: mode.description,
        tag: mode.id === "plan" ? "read-only" : "",
        radio: true,
        on,
      });
      row.dataset.modeId = mode.id;
      modeMenu.appendChild(row);
    }

    menuHeading(`When ${agentName} edits files`);
    modeMenu.appendChild(editModeSegments());
    const current = EDIT_MODES.find((mode) => mode.id === editMode);
    // Plan is read-only, so the group does not apply while it is selected.
    // Better to say that than to leave a control that quietly does nothing.
    const note =
      currentModeId === "plan"
        ? "Plan makes no changes, so this does not apply to it."
        : editMode === "custom"
          ? "Your settings match none of these. Pick one to replace them."
          : current
            ? current.hint
            : "";
    if (note) {
      const line = document.createElement("div");
      line.className = "menu-note segment-note";
      line.textContent = note;
      modeMenu.appendChild(line);
    }

    menuHeading("Include with each message");
    for (const item of MESSAGE_TOGGLES) {
      const row = menuRow({
        role: "switch",
        label: item.label,
        title: item.title,
        on: settings[item.key] === true,
      });
      row.dataset.setting = item.key;
      modeMenu.appendChild(row);
    }

    menuHeading("Context");
    const row = menuRow({
      label: "Memory, skills and instructions",
      description: contextSummary(),
      chevron: true,
    });
    row.dataset.view = "context";
    modeMenu.appendChild(row);
  }

  /*
   * Supervision as one control with three positions.
   *
   * Three tall rows read as three more things to choose between, beside the
   * five workflows above them; a segmented control reads as one setting that
   * is in one of three states, which is what it is. Each segment is still a
   * `.mode-row` carrying `data-edit-mode`, so the click handler and the
   * ask-and-wait rule are unchanged.
   */
  /*
   * The agent as a segmented control, like supervision below it. A segment
   * carries `data-agent`; like every setting here it asks and waits, and the
   * row moves when the extension reports the change.
   */
  function agentSegments() {
    const group = document.createElement("div");
    group.className = "menu-segments";
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Agent");
    for (const agent of agents) {
      const segment = document.createElement("button");
      segment.type = "button";
      segment.className = "mode-row segment";
      segment.textContent = agent.label;
      segment.title =
        agent.id === currentAgent
          ? `${agent.label} is answering this chat`
          : `Start a new chat with ${agent.label}. This one stays in the history under ${agentName}.`;
      if (agent.id === currentAgent) {
        segment.classList.add("selected");
        segment.setAttribute("aria-current", "true");
      }
      segment.dataset.agent = agent.id;
      group.appendChild(segment);
    }
    return group;
  }

  function editModeSegments() {
    const group = document.createElement("div");
    group.className = "menu-segments";
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", `When ${agentName} edits files`);
    for (const mode of EDIT_MODES) {
      const on = editMode === mode.id;
      const segment = document.createElement("button");
      segment.type = "button";
      segment.className = "mode-row segment";
      segment.textContent = mode.label;
      segment.title = mode.hint;
      if (on) {
        segment.classList.add("selected");
        segment.setAttribute("aria-current", "true");
      }
      segment.dataset.editMode = mode.id;
      group.appendChild(segment);
    }
    return group;
  }

  /** What the drill-in row says is behind it, so it need not be opened to find out. */
  function contextSummary() {
    const count = memory.files.length;
    const files = count === 1 ? "1 memory file" : `${count} memory files`;
    // Skills are counted only where there are some. "0 skills" beside a
    // folder that has none is a fact about nothing, and the row's own label
    // already promises they are behind it.
    const named = skills.length
      ? [files, skills.length === 1 ? "1 skill" : `${skills.length} skills`]
      : [files];
    named.push(instructions.trim() ? "instructions set" : "no instructions");
    return named.join(" · ");
  }

  /*
   * The second page: what Kiro knows before you say anything, and how you
   * always want it to work.
   */
  function renderContextView() {
    const back = document.createElement("button");
    back.type = "button";
    back.className = "mode-row menu-back";
    back.dataset.view = "main";
    back.setAttribute("aria-label", "Back to workflow and supervision");
    const arrow = document.createElement("span");
    arrow.className = "menu-chevron";
    arrow.setAttribute("aria-hidden", "true");
    arrow.textContent = "‹";
    const label = document.createElement("span");
    label.className = "mode-name";
    label.textContent = "Memory, skills and instructions";
    back.append(arrow, label);
    modeMenu.appendChild(back);

    /*
     * What Kiro knows before you say anything.
     *
     * These rows open a file; they do not switch anything on. Kiro CLI reads
     * .kiro/steering/*.md and AGENTS.md into every turn on its own, so there
     * is nothing here for the panel to enable — the gap was that nothing on
     * screen said the files existed. They therefore carry neither the
     * selection highlight nor a switch, because they are not a state: the
     * description says what is being read right now.
     */
    // The one thing the heading has to say that the rows cannot: an edit lands
    // on the next message, so nothing here asks you to start a new chat.
    menuHeading(`What ${agentName} always knows`, "Read every turn. Edits apply to your next message.");
    for (const file of memory.files) modeMenu.appendChild(memoryFileRow(file));
    /*
     * No empty state. An "Add project memory" row standing alone already says
     * there is none, and a line of prose above it saying the same thing is the
     * menu explaining itself twice. Where a folder is not open the extension
     * simply does not offer that row.
     */
    for (const item of memory.add) {
      const row = menuRow({
        label: ADD_MEMORY_LABELS[item.scope] || "Add memory",
        description: item.path,
      });
      row.dataset.memoryScope = item.scope;
      modeMenu.appendChild(row);
    }

    renderSkillsGroup();
    renderInstructionsRow();
  }

  /*
   * What Kiro can reach for, when it fits.
   *
   * A group of its own rather than more rows under "What Kiro always knows",
   * because the heading there would stop being true: a skill is *not* read
   * every turn. Only its name and description are in front of Kiro, and the
   * file is opened when that description matches the request — which is why
   * every row leads with what the skill is for.
   *
   * Like the memory rows, these only report and open. There is nothing here
   * for the panel to switch on: Kiro finds these itself, and the gap was
   * that nothing on screen said they existed at all.
   */
  function renderSkillsGroup() {
    /*
     * The note says the mechanism, or says it does not know yet.
     *
     * Before Kiro has reported, neither an empty list nor a populated one is
     * true. The menu opens while the panel is still connecting, and "none"
     * there is an answer the panel would be inventing — the rule the usage
     * strip already follows, where a reading nobody sent reads "not reported"
     * and never zero.
     *
     * There is deliberately no empty state beyond that. An "Add project
     * skill" row standing alone already says there are none, and the row
     * names the folder it writes into, so a line of prose above it saying
     * both would be the menu explaining itself twice — the reasoning the
     * memory group already settled.
     */
    menuHeading(
      "Skills",
      skillsKnown
        ? `${agentName} opens one when its description fits what you asked.`
        : `${agentName} has not reported these yet.`
    );
    for (const skill of skills) modeMenu.appendChild(skillRow(skill));
    for (const item of skillAdd) {
      const row = menuRow({
        label: ADD_SKILL_LABELS[item.scope] || "Add skill",
        description: item.path,
      });
      row.dataset.skillScope = item.scope;
      modeMenu.appendChild(row);
    }
  }

  /**
   * Named by scope, the way the memory rows are.
   *
   * "Add skill" alone would be the project one by implication, which is only
   * obvious until the global row sits under it — and which of the two you
   * want is the whole question these rows ask.
   */
  const ADD_SKILL_LABELS = {
    project: "Add project skill",
    global: "Add global skill",
  };

  /**
   * One skill: what it is called, what it is for, and where it lives.
   *
   * A button when there is a file to open and a plain div when there is not —
   * a bundled skill is announced with no path — following the `/help` card,
   * where the rows that do nothing share the layout but not the hover tint.
   * A tint on something unclickable implies it can be clicked.
   */
  function skillRow(skill) {
    const openable = Boolean(skill.path);
    /*
     * A removable skill is a div holding two buttons, exactly as a memory
     * file is — a button cannot nest inside one. Without a file there is
     * nothing to open and nothing to remove, so that row stays the plain
     * `div` it always was.
     */
    if (openable) {
      const wrap = document.createElement("div");
      wrap.className = "memory-row";
      const open = document.createElement("button");
      open.type = "button";
      open.className = "memory-open";
      open.dataset.openPath = skill.path;
      open.title = skill.path;
      open.append(...skillRowParts(skill));
      wrap.appendChild(open);

      // Revealed on hover and focus, the way forgetting a chat and removing a
      // memory file both are: every other row here only opens something, and
      // a column of × makes deleting look like the ordinary thing to do.
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "memory-delete";
      remove.dataset.removeSkill = skill.path;
      remove.textContent = "×";
      remove.title = "Remove the " + skill.name + " skill";
      remove.setAttribute("aria-label", "Remove the " + skill.name + " skill");
      wrap.appendChild(remove);
      return wrap;
    }

    const row = document.createElement("div");
    row.className = "skill-line";
    row.append(...skillRowParts(skill));
    return row;
  }

  /** The name, its scope tag and what it is for — shared by both shapes. */
  function skillRowParts(skill) {
    const parts = [];

    const name = document.createElement("div");
    name.className = "mode-name";
    name.textContent = skill.name;
    /*
     * Only a skill from somewhere other than this project is labelled.
     * Inside a project panel, "this project" is what a row is assumed to
     * mean, and tagging every one of them says nothing while taking the
     * width that the description needs.
     */
    if (skill.scope && skill.scope !== "workspace") {
      const tag = document.createElement("span");
      tag.className = "mode-tag";
      tag.textContent = "all projects";
      name.appendChild(tag);
    }
    parts.push(name);

    // The description is the half that decides whether the skill is used at
    // all, so it is the line under the name rather than a tooltip.
    if (skill.description) {
      const desc = document.createElement("div");
      desc.className = "mode-desc";
      desc.textContent = skill.description;
      parts.push(desc);
    }

    return parts;
  }

  /** Switch pages without closing, and keep the keyboard somewhere sensible. */
  function showModeMenuView(view) {
    modeMenuView = view;
    renderModeMenu();
    modeMenu.scrollTop = 0;
    // The clicked row was just replaced, so focus would fall to the page.
    const target =
      view === "main"
        ? modeMenu.querySelector('[data-view="context"]')
        : modeMenu.querySelector(".menu-back");
    if (target) target.focus();
  }

  /*
   * How you always want Kiro to work — a different question from what it
   * knows about the project, so a group of its own.
   *
   * No file anywhere: this is instruction text put in front of the message,
   * the same mechanism the workflows above already use, with the user holding
   * the pen. That also means it is paid for on every turn, which the row and
   * the box both say, because nothing else in the panel behaves that way.
   */
  function renderInstructionsRow() {
    menuHeading("Instructions");
    /*
     * No "Your instructions" label. The heading above already says it, and
     * repeating it costs the row's most readable line to say nothing — while
     * the thing worth reading, what is actually applied to every message, is
     * pushed into the small grey text underneath.
     */
    const row = menuRow({
      label: instructionsRow.label,
      description: instructionsRow.detail,
    });
    row.dataset.instructions = "edit";
    modeMenu.appendChild(row);
  }

  /**
   * Offered only where the file is missing, so the label never lies.
   *
   * Project, local and global — one word each, and the one that needs a
   * qualifier gets it. Two of these read as near-identical without care:
   * "project memory" and "local memory" sit in the same folder and differ
   * only by file name, so "(not committed)" is what separates them and it
   * goes where it cannot be missed.
   *
   * "Not committed" rather than "private", because that is the part that is
   * actually true: git cannot see the file, but it is as readable as any
   * other to anyone at this machine.
   */
  const ADD_MEMORY_LABELS = {
    project: "Add project memory",
    private: "Add local memory (not committed)",
    global: "Add global memory",
  };

  /**
   * One memory file: a wide button that opens it, and a × that removes it.
   *
   * Built like a history row rather than with `menuRow`, for a plain reason —
   * `menuRow` returns a `<button>`, and a button cannot contain another one.
   * The × is revealed on hover and focus, the way forgetting a chat is, so
   * the destructive control is not the first thing the eye lands on in a
   * menu whose other rows merely open things.
   */
  function memoryFileRow(file) {
    const row = document.createElement("div");
    row.className = "memory-row";

    const open = document.createElement("button");
    open.type = "button";
    open.className = "memory-open";
    open.dataset.memoryAct = "open";
    open.dataset.path = file.path;
    open.title = file.path;

    const name = document.createElement("div");
    name.className = "mode-name";
    name.textContent = file.label;
    open.appendChild(name);

    /*
     * Which chats it steers, under the name.
     *
     * Both scopes can hold a `memory.md`, so without this the menu shows two
     * identical rows with a delete button each — and the user picks by guess.
     */
    if (file.detail) {
      const detail = document.createElement("div");
      detail.className = "mode-desc";
      detail.textContent = file.detail;
      open.appendChild(detail);
    }
    row.appendChild(open);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "memory-delete";
    remove.dataset.memoryAct = "remove";
    remove.dataset.path = file.path;
    remove.textContent = "×";
    remove.title = "Remove " + file.label + ` from ${agentName}'s memory`;
    remove.setAttribute("aria-label", "Remove " + file.label + ` from ${agentName}'s memory`);
    row.appendChild(remove);

    return row;
  }

  /**
   * What the button says: both halves, always.
   *
   * Review used to be left off as the default, which meant the button read
   * "Default" whether edits were being reviewed or the settings had drifted —
   * and nobody reading it could tell the default from an omission. Plan is
   * the exception, because it makes no edits for supervision to describe, and
   * a combination matching no mode has no name to show.
   */
  function modeButtonLabel() {
    const mode = CHAT_MODES.find((m) => m.id === currentModeId) || CHAT_MODES[0];
    if (currentModeId === "plan" || editMode === "custom") {
      return mode.label;
    }
    const supervision = EDIT_MODES.find((m) => m.id === editMode);
    return supervision ? `${mode.label} · ${supervision.label}` : mode.label;
  }

  function setMode(modeId, persist = true) {
    const mode = CHAT_MODES.find((candidate) => candidate.id === modeId) || CHAT_MODES[0];
    currentModeId = mode.id;
    const shown = modeButtonLabel();
    modeLabel.textContent = shown;
    /*
     * The button goes icon-only in a narrow panel, so the title and the
     * accessible name have to carry what the label was saying — including the
     * supervision half, which the title used to drop even though that is the
     * part that changes what happens to your files. With the label hidden and
     * the icon aria-hidden, a button without this has no accessible name at
     * all.
     */
    modeBtn.title = `${shown} — ${mode.description}`;
    modeBtn.setAttribute("aria-label", `Workflow: ${shown}`);
    renderModeMenu();
    if (persist) saveState();
  }

  /*
   * The settings worth reaching from the chat, and the wording that makes
   * them make sense together.
   *
   * `reviewFileWrites` is the reason this menu exists. Its name reads like
   * "check my edits more", so turning it off looks like turning safety off —
   * when what it really does is swap which of the two gates you get: the diff
   * you can read, or a prompt asked before there is anything to look at. The
   * hints say that, because the setting name cannot.
   */
  /*
   * How closely Kiro is supervised, as one choice rather than four booleans.
   *
   * `reviewFileWrites`, `askBeforeEdits`, `allowFileWrites` and
   * `autoApproveTools` are a spectrum wearing a bad disguise, and their names
   * mislead: turning "review file writes" off reads as turning safety off,
   * when it only swaps which gate you get. The extension derives which of
   * these the settings are in and sends it as `editMode`; picking one writes
   * all four. `custom` is a reading, never an option — a combination nobody
   * named is reported as what it is rather than rounded to the nearest mode.
   */
  const EDIT_MODES = [
    {
      id: "manual",
      label: "Manual",
      hint: "Ask before every edit, then show the diff.",
    },
    {
      id: "review",
      label: "Review",
      hint: "Make the edit, then show me the diff to keep or undo.",
    },
    {
      id: "autopilot",
      label: "Autopilot",
      hint: "Edit and run tools freely. Every permission is approved for you.",
    },
  ];

  /** What rides along with a message, independent of everything above. */
  const MESSAGE_TOGGLES = [
    { key: "attachActiveFile", label: "Current file", title: "The file open in the editor" },
    { key: "sendSelection", label: "Highlighted code", title: "The lines selected in the editor" },
  ];

  function setMenu(menu, button, open) {
    // Hiding the focused item would drop focus to <body>; hand it back to the opener.
    if (!open && menu.contains?.(document.activeElement)) button.focus();
    menu.hidden = !open;
    button.setAttribute("aria-expanded", open ? "true" : "false");
  }

  /*
   * Opening puts the box in the state the settings are actually in, never a
   * half-typed draft from last time. A box that reopened showing text the
   * extension had refused would be claiming a state the settings are not in —
   * the permission card's rule, applied to a textarea.
   */
  function openInstructions() {
    instructionsText.value = instructions;
    updateInstructionsCount();
    instructionsPanel.hidden = false;
    instructionsText.focus();
  }

  function closeInstructions() {
    instructionsPanel.hidden = true;
  }

  /*
   * The count is silent until it matters. A running character total beside a
   * box you are typing into is noise; past the cap it is the only warning
   * that the tail is about to be dropped, so it appears and turns red.
   */
  function updateInstructionsCount() {
    const over = instructionsText.value.length - MAX_INSTRUCTIONS;
    instructionsCount.classList.toggle("over", over > 0);
    instructionsCount.textContent =
      over > 0 ? over + " characters over the limit — the end will be cut" : "";
  }

  instructionsText.addEventListener("input", updateInstructionsCount);

  instructionsText.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeInstructions();
      return;
    }
    // Enter makes a new line here, unlike the composer: this is a list of
    // instructions and a stray Enter must not submit it.
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      saveInstructions();
    }
  });

  function saveInstructions() {
    /*
     * Posted and then closed, with nothing written to the local copy. The
     * extension writes the setting and the configuration watcher posts it
     * back, so the row's summary and the box's contents can only ever show
     * what the settings really hold.
     */
    vscode.postMessage({ type: "setInstructions", text: instructionsText.value });
    closeInstructions();
  }

  el("instructions-save").addEventListener("click", saveInstructions);
  el("instructions-cancel").addEventListener("click", closeInstructions);

  function closeMenus() {
    closeInstructions();
    setMenu(modeMenu, modeBtn, false);
    setMenu(modelMenu, modelBtn, false);
    setMenu(attachMenu, attachBtn, false);
  }

  modeBtn.addEventListener("click", () => {
    const open = modeMenu.hidden;
    closeMenus();
    // Counted on the way in rather than watched: the global folder is outside
    // every workspace root, so a file watcher would keep one scope current
    // and quietly let the other go stale. This is the moment it is read.
    if (open) {
      vscode.postMessage({ type: "requestMemory" });
      // Always opens on the page you use most, not wherever it was left.
      modeMenuView = "main";
      renderModeMenu();
    }
    setMenu(modeMenu, modeBtn, open);
  });

  modeMenu.addEventListener("click", (event) => {
    /*
     * A memory file row is not a `.mode-row`: it holds two buttons, and a
     * button cannot nest inside one. Answered before the lookup below, which
     * would otherwise find nothing and drop the click.
     */
    const act = event.target.closest("[data-memory-act]");
    if (act) {
      if (act.dataset.memoryAct === "remove") {
        // The panel does not decide this. The extension confirms it, checks
        // the path is really one of the files it just listed, and redraws —
        // so a refused or cancelled removal cannot leave a row already gone.
        vscode.postMessage({ type: "removeMemory", path: act.dataset.path });
        return;
      }
      vscode.postMessage({ type: "openFile", path: act.dataset.path });
      setMenu(modeMenu, modeBtn, false);
      return;
    }

    /*
     * A row whose whole job is to open a file. Answered before the
     * `.mode-row` lookup, because a skill row is not one: it is clickable
     * without being a choice, so it carries neither the selection highlight
     * nor anything the handlers below would try to set.
     */
    /*
     * Removing a skill. Answered before the open below, because the × sits
     * inside the row that opens the file — and the panel does not decide
     * this: the extension confirms it, checks the path really is one of the
     * skills it just listed, and sends the folder to the recycle bin. The
     * row then goes because Kiro notices the folder change and re-reports,
     * which is measured at about 700ms.
     */
    const removeSkill = event.target.closest("[data-remove-skill]");
    if (removeSkill) {
      vscode.postMessage({ type: "removeSkill", path: removeSkill.dataset.removeSkill });
      return;
    }

    const openRow = event.target.closest("[data-open-path]");
    if (openRow) {
      vscode.postMessage({ type: "openFile", path: openRow.dataset.openPath });
      // The answer to the click is an editor tab, so the menu gets out of
      // the way of the thing that was asked for — as a memory row does.
      setMenu(modeMenu, modeBtn, false);
      return;
    }

    const row = event.target.closest(".mode-row");
    if (!row) return;

    // Changing page is not a choice, so the menu stays open for it.
    if (row.dataset.view) {
      pageChangeClick = event;
      showModeMenuView(row.dataset.view);
      return;
    }

    if (row.dataset.modeId) {
      setMode(row.dataset.modeId);
      // Picking a workflow is the whole errand; the menu has done its job.
      setMenu(modeMenu, modeBtn, false);
      return;
    }

    /*
     * Opening a memory file closes the menu, for the reason a workflow does:
     * the answer to the click is an editor tab, and a menu left hanging over
     * the file it just opened is in the way of the thing you asked for.
     */
    if (row.dataset.memoryScope) {
      vscode.postMessage({ type: "openMemory", scope: row.dataset.memoryScope });
      setMenu(modeMenu, modeBtn, false);
      return;
    }

    /*
     * Adding a skill asks for its name first, so the menu has to be out of
     * the way: an input box opens over it, and an editor tab after that.
     * Nothing is drawn here in reply — the row appears when Kiro notices the
     * file, which it does within about a second.
     */
    if (row.dataset.skillScope) {
      vscode.postMessage({ type: "addSkill", scope: row.dataset.skillScope });
      setMenu(modeMenu, modeBtn, false);
      return;
    }

    // The box opens where the menu was, so the menu closes first.
    if (row.dataset.instructions) {
      setMenu(modeMenu, modeBtn, false);
      openInstructions();
      return;
    }

    /*
     * Supervision and the message toggles ask and wait, the way every other
     * setting here does — the row redraws when the extension reports the
     * change, never on the click. The menu deliberately stays open for these:
     * they are things you might set two of, and staying put is what shows the
     * change landing.
     */
    // Switching agent ends the conversation, so the menu closes with it, the
    // way picking a workflow does. Choosing the one already in use does nothing.
    if (row.dataset.agent) {
      if (row.dataset.agent !== currentAgent) {
        vscode.postMessage({ type: "setAgent", agent: row.dataset.agent });
      }
      setMenu(modeMenu, modeBtn, false);
      return;
    }
    if (row.dataset.editMode) {
      vscode.postMessage({ type: "setEditMode", mode: row.dataset.editMode });
      return;
    }
    if (row.dataset.setting) {
      vscode.postMessage({
        type: "setSetting",
        key: row.dataset.setting,
        value: settings[row.dataset.setting] !== true,
      });
    }
  });

  modelBtn.addEventListener("click", () => {
    const open = modelMenu.hidden;
    closeMenus();
    // Rebuild on the way in so the credits footer is current.
    if (open) renderModelMenu();
    setMenu(modelMenu, modelBtn, open);
  });

  modelMenu.addEventListener("click", (event) => {
    // Stays open, as supervision does: this is something you might adjust
    // while looking at it, and staying put is what shows the change landing.
    const segment = event.target.closest(".effort-segment");
    if (segment) {
      vscode.postMessage({ type: "setEffort", level: segment.dataset.effort });
      return;
    }
    const row = event.target.closest(".model-row");
    if (!row) return;
    setMenu(modelMenu, modelBtn, false);
    vscode.postMessage({ type: "setModel", modelId: row.dataset.modelId });
  });

  // ---------------------------------------------------------------
  // Usage
  // ---------------------------------------------------------------

  // ---------------------------------------------------------------
  // Account usage panel
  //
  // This used to be posted into the conversation as note bubbles, which shoved
  // the chat around and — going through recordSimple — saved the report into
  // the chat history as though the user had asked for it there. It is a panel
  // now: open it, read it, close it, and the transcript never knows.
  // ---------------------------------------------------------------

  function renderUsagePanel() {
    usagePanel.innerHTML = "";
    renderContextPanel();

    if (usageLoading) {
      const wait = document.createElement("div");
      wait.className = "usage-loading";
      const spinner = document.createElement("span");
      spinner.className = "spinner";
      const label = document.createElement("span");
      label.textContent = `Asking ${agentName} for your usage…`;
      wait.appendChild(spinner);
      wait.appendChild(label);
      usagePanel.appendChild(wait);
      return;
    }

    /*
     * Qoder's account, under the labels its own `/usage` screen uses. The
     * figures come from the SDK's `getUsageInfo`, and from that screen, run
     * where nobody sees it, only when the SDK cannot be reached — so these
     * are Qoder's rows, not Kiro's three figures, which Qoder does not have
     * in that shape.
     */
    if (currentAgent !== "kiro") {
      const account = document.createElement("section");
      account.className = "context-details";
      const head = document.createElement("div");
      head.className = "context-head";
      const title = document.createElement("span");
      title.textContent = "Account";
      const plan = document.createElement("span");
      plan.className = "context-figure";
      plan.textContent = usage.planName || "";
      head.append(title, plan);
      account.appendChild(head);

      const rows = usageReport && usageReport.ok && usageReport.rows ? usageReport.rows : null;
      if (rows) {
        for (const item of rows) {
          // The plan is already the heading's figure.
          if (item.label === "Plan") continue;
          const line = document.createElement("div");
          line.className = "context-row";
          const name = document.createElement("span");
          name.textContent = item.label;
          const amount = document.createElement("span");
          amount.className = "context-amount";
          amount.textContent = item.value;
          line.append(name, amount);
          account.appendChild(line);
        }
      } else {
        const body = document.createElement("div");
        body.className = usageReport && usageReport.ok === false ? "usage-body bad" : "usage-body";
        body.textContent = usageReport ? usageReport.text : "Not fetched yet.";
        account.appendChild(body);
      }
      usagePanel.appendChild(account);

      const refresh = document.createElement("button");
      refresh.type = "button";
      refresh.className = "ghost usage-refresh";
      refresh.textContent = rows ? "Refresh" : `Check ${agentName} usage`;
      refresh.addEventListener("click", () => vscode.postMessage({ type: "refreshUsage" }));
      usagePanel.appendChild(refresh);
      return;
    }

    /*
     * The figures, not the report.
     *
     * `usageReport.text` is Kiro's own printout, and it is a paragraph of
     * prose wrapped into a strip three inches wide. What anyone opens this
     * for is three numbers — the plan, what is spent, when it renews — and
     * those are parsed out already, on the way to the strip. The printout is
     * still shown when nothing could be parsed from it, because then it is
     * the only thing there is.
     */
    const account = document.createElement("section");
    account.className = "context-details";
    const head = document.createElement("div");
    head.className = "context-head";
    const title = document.createElement("span");
    title.textContent = "Account";
    const plan = document.createElement("span");
    plan.className = "context-figure";
    plan.textContent = usage.planName || "";
    head.append(title, plan);
    account.appendChild(head);

    const row = (label, value) => {
      const item = document.createElement("div");
      item.className = "context-row";
      const name = document.createElement("span");
      name.textContent = label;
      const amount = document.createElement("span");
      amount.className = "context-amount";
      amount.textContent = value;
      item.append(name, amount);
      account.appendChild(item);
    };

    /*
     * Whether an account report was read — and nothing else.
     *
     * It decides two things below: whether Kiro's raw printout is shown
     * instead of figures, and whether the button offers to "Refresh" or to
     * "Check account usage" for the first time. A row about *this chat*
     * used to set it too, which was harmless only for as long as the credit
     * meter was never read: once 0.37.0 fixed that parser the flag went
     * true on the first turn of every conversation, so the panel claimed an
     * account had been fetched that had not, and "Not fetched yet." became
     * unreachable. One flag, one writer, and it has to be the account's.
     */
    let parsed = false;
    if (typeof usage.accountCreditsUsed === "number") {
      parsed = true;
      row(
        "Credits used",
        typeof usage.accountCreditsLimit === "number"
          ? `${credits(usage.accountCreditsUsed)} / ${credits(usage.accountCreditsLimit)}`
          : credits(usage.accountCreditsUsed)
      );
    }
    if (usage.accountResetsOn) {
      parsed = true;
      row("Renews", usage.accountResetsOn);
    }

    if (!parsed) {
      const body = document.createElement("div");
      body.className = usageReport && usageReport.ok === false ? "usage-body bad" : "usage-body";
      body.textContent = usageReport ? usageReport.text : "Not fetched yet.";
      account.appendChild(body);
    } else if (usageReport && usageReport.ok === false) {
      const bad = document.createElement("div");
      bad.className = "usage-body bad";
      bad.textContent = usageReport.text;
      account.appendChild(bad);
    }
    usagePanel.appendChild(account);

    const refresh = document.createElement("button");
    refresh.type = "button";
    refresh.className = "ghost usage-refresh";
    refresh.textContent = parsed ? "Refresh" : "Check account usage";
    refresh.addEventListener("click", () => {
      // Only asks. `usageReportLoading` comes straight back and is what puts
      // the spinner up — setting it here as well gave one flag two writers,
      // and the click had already decided before the extension was consulted.
      vscode.postMessage({ type: "refreshUsage" });
    });
    usagePanel.appendChild(refresh);
  }

  function setUsagePanel(open) {
    usagePanel.hidden = !open;
    usageBar.setAttribute("aria-expanded", open ? "true" : "false");
    if (!open) return;
    renderUsagePanel();
    // Asked every time it opens, because it is local and instant — the
    // account report is the one that costs a round trip and stays behind its
    // button. A breakdown from two turns ago is not this conversation's.
    vscode.postMessage({ type: "refreshContext" });
    // Qoder's account answers in about a second through the SDK, and billing
    // nothing, so it is fetched the first time rather than behind a button.
    // Kiro's borrows a whole agent and stays behind its button.
    if (currentAgent !== "kiro" && !usageReport && !usageLoading) {
      vscode.postMessage({ type: "refreshUsage" });
    }
  }

  function toggleUsagePanel() {
    const opening = usagePanel.hidden;
    closeMenus();
    setUsagePanel(opening);
  }

  usageBar.addEventListener("click", toggleUsagePanel);

  /**
   * A credit figure as it should be read.
   *
   * Session credits were fixed at two decimals and account credits were not
   * formatted at all, so a plan total arrived as "1234.5678901234 credits on
   * Pro" on a strip sized for a sidebar. Two decimals is as fine as a credit
   * gets, and trailing zeros on a whole number are noise. Mirrors
   * `formatCredits` in usage.ts; the webview has no build step and cannot
   * import it.
   */
  function credits(value) {
    if (typeof value !== "number" || !isFinite(value)) return "";
    return String(Number(value.toFixed(2)));
  }

  function contextState() {
    const value = usage.contextPercent;
    const percent = typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100
      ? value : undefined;
    const model = models.find((m) => m.modelId === currentModelId);
    const limit = model && model.contextWindowTokens;
    const capacity = Number.isFinite(limit) && limit > 0 ? limit : undefined;
    return { percent, capacity };
  }

  function contextTokens(value) {
    if (value >= 1000000) return `${Number((value / 1000000).toFixed(1))}M`;
    if (value >= 1000) return `${Number((value / 1000).toFixed(1))}k`;
    return String(Math.round(value));
  }

  /*
   * A category's tokens, filled in from its share when Kiro left them out.
   *
   * Measured on 3.1.0 (`test/fixtures/kiro-session-info.json`): `yourPrompts`
   * arrived as `percent: 4.4` with `tokens: 0` — the largest category, with
   * no count. Taking the zero at its word hid that row and made the header
   * read "6% · 4.9k" when 6% of the window is three times that. A count Kiro
   * did give is never replaced; only a missing one is estimated, and it says
   * so with a `~`. With no window to measure against, there is nothing to
   * estimate from, and `undefined` says that rather than a zero.
   */
  function categoryTokens(category, capacity) {
    if (category.tokens > 0) return { tokens: category.tokens, estimated: false };
    if (!(category.percent > 0)) return { tokens: 0, estimated: false };
    if (!capacity) return undefined;
    return { tokens: Math.round((category.percent / 100) * capacity), estimated: true };
  }

  /** The header's token figure: every category's, or none if one is unknown. */
  function breakdownTokens(capacity) {
    if (!contextBreakdown) return undefined;
    let total = 0;
    let estimated = false;
    for (const category of contextBreakdown.categories) {
      const counted = categoryTokens(category, capacity);
      if (!counted) return undefined;
      total += counted.tokens;
      estimated = estimated || counted.estimated;
    }
    return total > 0 ? { total, estimated } : undefined;
  }

  /**
   * What is in Kiro's context, and how full it is.
   *
   * This used to be four rows derived from one number — the meter percentage
   * multiplied by the model's capacity — under two paragraphs explaining that
   * the categories were not available and the tokens were estimates. They are
   * available: `/context` answers with a real breakdown, so the panel now
   * shows what is actually in there and the prose is gone. Numbers say what
   * prose was being used to apologise for.
   */
  function renderContextPanel() {
    const { percent, capacity } = contextState();
    const section = document.createElement("section");
    section.className = "context-details";

    const head = document.createElement("div");
    head.className = "context-head";
    const title = document.createElement("span");
    title.textContent = "Context";
    const figure = document.createElement("span");
    figure.className = "context-figure";
    const used = breakdownTokens(capacity);
    /*
     * Rounded. Kiro reports 6.218999862670898, and the difference between
     * that and "6%" is not a difference anyone can act on — while two
     * decimals on a headline figure reads as precision that means something.
     */
    const fullness =
      percent === undefined
        ? "not reported"
        : used
          ? `${Math.round(percent)}% · ${used.estimated ? "~" : ""}${contextTokens(used.total)}${capacity ? ` of ${contextTokens(capacity)}` : ""}`
          : `${Math.round(percent)}%`;
    /*
     * The chat's spend rides on this line, not in a section of its own.
     *
     * It was a row under the *Account* heading, which was the wrong scope —
     * `usage.ts` names the two apart and says which survives a chat ending.
     * Moving it out gave it a section to itself, which was correct and
     * wasteful: a heading and a border around four words, above the section
     * describing the same conversation. Both figures answer "how is this
     * chat doing", so they share the line, and only the account keeps a
     * section of its own.
     *
     * Nothing is added when Kiro has reported nothing. A chat with no
     * reading is not a chat that cost nothing — the rule this feature
     * follows from the parser outwards.
     */
    const spend =
      typeof usage.sessionCredits === "number"
        ? `${credits(usage.sessionCredits)} credits`
        : "";
    figure.textContent = spend ? `${fullness} · ${spend}` : fullness;
    head.append(title, figure);
    section.appendChild(head);

    if (percent !== undefined) {
      const track = document.createElement("div");
      track.className = "context-track";
      track.setAttribute("role", "meter");
      track.setAttribute("aria-label", "Session context used");
      track.setAttribute("aria-valuemin", "0");
      track.setAttribute("aria-valuemax", "100");
      track.setAttribute("aria-valuenow", String(percent));
      const fill = document.createElement("div");
      fill.className = `usage-fill${percent >= 80 ? " warn" : ""}`;
      fill.style.width = `${percent}%`;
      track.appendChild(fill);
      section.appendChild(track);
    }

    /*
     * One line of advice, and only when there is any to give.
     *
     * "Plenty of context remains. No reset is needed based on context usage."
     * was three lines saying nothing had happened. Silence says that better.
     */
    if (percent !== undefined && percent >= 80) {
      const note = document.createElement("p");
      note.className = "context-note warn";
      note.textContent =
        percent >= 95
          ? "Nearly full — start a new chat with + soon."
          : "Filling up — a new chat is worth considering for a new task.";
      section.appendChild(note);
    }

    renderContextBreakdown(section);
    usagePanel.appendChild(section);
  }

  /** The categories Kiro reports, each with what is in it. */
  function renderContextBreakdown(section) {
    if (contextLoading && !contextBreakdown) {
      const wait = document.createElement("div");
      wait.className = "usage-loading";
      const spinner = document.createElement("span");
      spinner.className = "spinner";
      const label = document.createElement("span");
      label.textContent = `Asking ${agentName} what it is holding…`;
      wait.append(spinner, label);
      section.appendChild(wait);
      return;
    }
    if (!contextBreakdown) {
      if (contextError) {
        const note = document.createElement("p");
        note.className = "context-note";
        note.textContent = contextError;
        section.appendChild(note);
      }
      return;
    }

    const { capacity } = contextState();
    for (const category of contextBreakdown.categories) {
      // A category holding nothing is a row saying zero. There is no shortage
      // of those in a fresh chat and none of them is worth a line. A share
      // with no count is not nothing — see `categoryTokens`.
      if (!category.tokens && !(category.percent > 0) && !category.items.some((item) => item.tokens)) {
        continue;
      }
      const counted = categoryTokens(category, capacity);

      const row = document.createElement("div");
      row.className = "context-row";
      const name = document.createElement("span");
      name.textContent = category.label;
      const amount = document.createElement("span");
      amount.className = "context-amount";
      /*
       * Tokens, not tokens and a percentage. The share each category holds of
       * the whole window is arithmetic anyone can do from the headline, and
       * "58  0.03%" is two numbers where the second says less than the first.
       */
      if (!counted) {
        amount.textContent = `${Number(category.percent.toFixed(1))}%`;
      } else if (counted.estimated) {
        amount.textContent = `~${contextTokens(counted.tokens)}`;
        amount.title = `Estimated from its share of the window — ${agentName} reported no token count.`;
      } else {
        amount.textContent = contextTokens(counted.tokens);
      }
      row.append(name, amount);
      section.appendChild(row);

      /*
       * Files are named; tools are counted.
       *
       * Which files Kiro is holding is the answer to "what does it know about
       * my project"; thirteen rows of built-in tool definitions is a number
       * you look at once. A file Kiro looked for and did not find is worth
       * naming too — that is usually why an instruction did not take.
       */
      if (!category.key.endsWith("Files")) continue;
      for (const item of category.items) {
        const line = document.createElement("div");
        line.className = "context-item";
        const label = document.createElement("span");
        label.textContent = item.name;
        const value = document.createElement("span");
        value.className = "context-amount";
        if (item.matched === false) {
          line.classList.add("missing");
          value.textContent = "not found";
        } else {
          value.textContent = contextTokens(item.tokens);
        }
        line.append(label, value);
        section.appendChild(line);
      }
    }
  }

  function renderUsage(next) {
    usage = next || {};

    /*
     * The row says two short things: how full the context is, and what this
     * chat has cost. The account's figures used to ride here too, which made
     * the strip a sentence that wrapped in a sidebar; they are in the panel,
     * and in the tooltip, so nothing is lost by leaving them off the row.
     */
    let context;
    let full = false;
    if (contextState().percent !== undefined) {
      const whole = usage.contextPercent.toFixed(0);
      full = usage.contextPercent >= 80;
      // The chip's own meter says what the number is, so the word "Context"
      // is left to the tooltip and the accessible name. "full" only once it
      // is worth the word; "7% full" reads as alarm.
      context = full ? `${whole}% full` : `${whole}%`;
      usageFill.style.width = `${Math.min(100, Math.max(0, usage.contextPercent))}%`;
      usageFill.classList.toggle("warn", full);
    } else {
      // Emptied, not left where the last chat put it. The fill was only ever
      // assigned, so a new conversation's bar flashed the old one's fullness
      // before its first meter arrived.
      usageFill.style.width = "0%";
      usageFill.classList.remove("warn");
      context = "Context not reported";
    }
    // A dash beside an empty meter, not a zero: nothing was reported, and the
    // full sentence does not fit a chip in a sidebar. The tooltip and the
    // accessible name still say it in words.
    usageText.textContent = contextState().percent === undefined ? "—" : context;
    usageText.classList.toggle("warn", full);

    const spend =
      typeof usage.sessionCredits === "number" ? `${credits(usage.sessionCredits)} credits` : "";
    // "cr" on the chip, where the width is; the word in full everywhere else.
    usageCredits.textContent = spend ? `${credits(usage.sessionCredits)} cr` : "";
    usageCredits.hidden = !spend;

    // Credits arrive throughout a turn. Only redraw the list underneath when
    // it is actually on screen; otherwise opening it refreshes it.
    if (!modelMenu.hidden) renderModelMenu();

    const details = [context.startsWith("Context") ? context : `Context ${context}`];
    if (spend) details.push(`${spend} this chat`);
    if (typeof usage.accountCreditsUsed === "number") {
      const total =
        typeof usage.accountCreditsLimit === "number"
          ? `/${credits(usage.accountCreditsLimit)}`
          : "";
      details.push(
        `${credits(usage.accountCreditsUsed)}${total} credits on ${usage.planName || "your plan"}`
      );
    }
    if (usage.accountResetsOn) details.push(`renews ${usage.accountResetsOn}`);
    usageBar.hidden = false;
    usageBar.title = `${details.join(" \u00b7 ")}. Click for details.`;
    // "7% \u00b7 0.02 cr" is not a name a screen reader can make sense of.
    usageBar.setAttribute("aria-label", `${details.join(", ")}. Show details`);
    if (!usagePanel.hidden) renderUsagePanel();
  }

  // ---------------------------------------------------------------
  // Attachment chips
  // ---------------------------------------------------------------

  function iconFor(kind) {
    if (kind === "folder") return "\u{1F4C1}";
    if (kind === "image") return "\u{1F5BC}";
    return "\u{1F4C4}";
  }

  /**
   * An image attachment shows the picture, not its filename. The extension
   * sends a data URI, which the page's CSP allows; anything too big to be
   * worth sending arrives without one and falls back to the text chip.
   */
  function thumbnail(attachment) {
    if (!attachment.preview) return null;
    const img = document.createElement("img");
    img.className = "thumb";
    img.src = attachment.preview;
    img.alt = attachment.label;
    img.title = attachment.label;
    return img;
  }

  function openImagePreview(attachment) {
    if (!attachment.preview) return;
    const previousFocus = document.activeElement;
    const dialog = document.createElement("dialog");
    dialog.className = "image-viewer";
    dialog.setAttribute("aria-label", `Image preview: ${attachment.label}`);
    const toolbar = document.createElement("div");
    toolbar.className = "image-viewer-toolbar";
    const label = document.createElement("span");
    label.textContent = attachment.label;
    const zoom = document.createElement("button");
    zoom.type = "button";
    zoom.textContent = "Actual size";
    zoom.setAttribute("aria-pressed", "false");
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "Close";
    const viewport = document.createElement("div");
    viewport.className = "image-viewer-viewport";
    const img = document.createElement("img");
    img.src = attachment.preview;
    img.alt = attachment.label;
    viewport.appendChild(img);
    zoom.addEventListener("click", () => {
      const actualSize = viewport.classList.toggle("actual-size");
      zoom.textContent = actualSize ? "Fit to view" : "Actual size";
      zoom.setAttribute("aria-pressed", String(actualSize));
    });
    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
    // Keep viewer keystrokes away from chat shortcuts. The native dialog
    // handles Escape and keeps keyboard focus inside until it closes.
    dialog.addEventListener("keydown", (event) => event.stopPropagation());
    dialog.addEventListener("close", () => {
      dialog.remove();
      if (previousFocus && previousFocus.isConnected) previousFocus.focus();
    });
    toolbar.append(label, zoom, close);
    dialog.append(toolbar, viewport);
    document.body.appendChild(dialog);
    dialog.showModal();
    close.focus();
  }

  /**
   * Windows writes the same file several ways — drive-letter case, either
   * slash, a trailing separator. Comparing the raw strings would show the same
   * file as two chips. Mirrors samePath() in src/paths.ts, which is what the
   * extension uses to drop the duplicate before sending.
   */
  function samePathish(a, b) {
    if (!a || !b) return false;
    const tidy = (p) => String(p).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    return tidy(a) === tidy(b);
  }

  /**
   * The chip shows the file's name; the whole path lives in its tooltip.
   *
   * A sidebar is narrow, and "media/chat.js:26-26" spent most of that width on
   * a folder the user is already working in. Nothing sent to Kiro changes —
   * it still gets the full path — this is only what is drawn.
   */
  function fileName(pathish) {
    const parts = String(pathish || "").split(/[\\/]/);
    return parts[parts.length - 1] || String(pathish || "");
  }

  function renderChips() {
    chipsEl.innerHTML = "";

    // Already attached by hand, or dragged in? Then the file you are looking
    // at is the same file, and showing it twice is noise — the extension
    // drops the duplicate before sending, so the chip would be lying anyway.
    const activeAlreadyAttached =
      activeFile && attachments.some((a) => samePathish(a.path, activeFile.path));

    // Whether the highlighted lines are really going with this message.
    const sendingSelection = Boolean(
      selection && selection.hasSelection && includeSelection
    );

    /*
     * A selection always comes from the file you are looking at, so while one
     * is being sent the two chips named the same file twice — "chat.js" beside
     * "chat.js:26-26". The narrower one says everything the broader one did,
     * so it stands for both. Switch the selection off and the file chip comes
     * back, because then it is the only thing still going.
     *
     * It can only stand in for a file that is actually going, though, and
     * that is why this is not just `sendingSelection`. Dismiss the file chip
     * with its × and then highlight something in that same file: the file chip
     * vanished behind a selection chip whose tooltip promised Kiro was getting
     * the file, the × that would have said otherwise was off screen, and no
     * resource_link was sent. A dismissed file keeps its own chip, so the
     * state stays visible and reversible.
     */
    const selectionCoversActiveFile = sendingSelection && includeActiveFile;

    // The file on screen comes first: it is the broadest bit of context, and
    // the selection chip below narrows it down.
    if (selectionCoversActiveFile) {
      // Nothing: the selection chip below names the file.
    } else if (activeFile && includeActiveFile && !activeAlreadyAttached) {
      const chip = document.createElement("span");
      chip.className = "chip chip-active";
      chip.title = `${agentName} can open ` + activeFile.label + ". Click × to leave it out.";

      const label = document.createElement("span");
      label.className = "chip-active-label";
      label.textContent = "◎ " + fileName(activeFile.label);
      chip.appendChild(label);

      const off = document.createElement("button");
      off.type = "button";
      off.className = "chip-x";
      off.textContent = "×";
      off.title = "Do not send this file";
      off.addEventListener("click", () => {
        includeActiveFile = false;
        renderChips();
      });
      chip.appendChild(off);

      chipsEl.appendChild(chip);
    } else if (activeFile && !includeActiveFile && !activeAlreadyAttached) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip chip-muted";
      chip.title = activeFile.label;
      chip.textContent = "◎ add " + fileName(activeFile.label);
      chip.addEventListener("click", () => {
        includeActiveFile = true;
        renderChips();
      });
      chipsEl.appendChild(chip);
    }

    /*
     * The selection chip reports the highlight; it is not a control.
     *
     * It used to carry an \u00d7 that stopped the highlighted code being sent, so
     * the code stayed visibly selected in the editor while the panel had
     * quietly decided not to send it \u2014 two places disagreeing about the same
     * thing, and no way to tell from the editor which was true. The editor
     * owns this: clear the highlight and the chip goes with it.
     */
    if (sendingSelection) {
      const chip = document.createElement("span");
      chip.className = "chip chip-selection";
      // What is true depends on whether the file itself is going too. It said
      // "Kiro gets <file> and the highlighted lines" either way, which was a
      // plain untruth once the file chip had been dismissed.
      chip.title = includeActiveFile
        ? `${agentName} gets ` +
          selection.relativePath +
          " and the highlighted lines. Clear the highlight to stop sending them."
        : `${agentName} gets the highlighted lines of ` +
          selection.relativePath +
          ", but not the rest of the file. Clear the highlight to stop sending them.";

      // The range is the whole label. A separate "1 line" badge repeated what
      // 26-26 already said.
      const label = document.createElement("span");
      label.textContent = `\u2317 ${fileName(selection.relativePath)}:${selection.startLine}-${selection.endLine}`;
      chip.appendChild(label);

      chipsEl.appendChild(chip);
    }

    for (const a of attachments) {
      const chip = document.createElement("span");
      chip.className = "chip";

      const open = document.createElement("button");
      open.type = "button";
      open.className = "chip-open";
      const thumb = thumbnail(a);
      if (thumb) {
        chip.classList.add("chip-image");
        open.appendChild(thumb);
        const name = document.createElement("span");
        name.textContent = fileName(a.label);
        open.appendChild(name);
      } else {
        open.textContent = `${iconFor(a.kind)} ${fileName(a.label)}`;
      }
      // The full path is what disambiguates two files with the same name.
      open.title = a.path || a.label;
      if (a.preview || a.path) chip.classList.add("chip-open-able");
      if (a.preview) {
        open.title = `Open image: ${a.label}`;
        open.addEventListener("click", () => openImagePreview(a));
      } else if (a.path) {
        open.addEventListener("click", () =>
          vscode.postMessage({ type: "openFile", path: a.path })
        );
      }
      chip.appendChild(open);

      const x = document.createElement("button");
      x.type = "button";
      x.className = "chip-x";
      x.textContent = "\u00d7";
      x.title = "Remove";
      x.setAttribute("aria-label", `Remove ${fileName(a.label)}`);
      x.addEventListener("click", () =>
        vscode.postMessage({ type: "removeAttachment", id: a.id })
      );
      chip.appendChild(x);

      chipsEl.appendChild(chip);
    }

    /*
     * Attachments outlive the message they were sent with, so the row needs a
     * way out that is not clicking × five times. It appears only when there is
     * more than one thing of the user's own to clear — with a single chip the
     * × beside it is already the shorter route — and it never touches the file
     * or selection chips, which the editor owns rather than this button.
     */
    if (attachments.length > 1) {
      const clear = document.createElement("button");
      clear.type = "button";
      clear.className = "chip chip-muted chips-clear";
      clear.title = "Remove every file, folder and image attached to the next message";
      clear.textContent = "Clear all";
      clear.addEventListener("click", () =>
        vscode.postMessage({ type: "clearAttachments" })
      );
      chipsEl.appendChild(clear);
    }

    chipsEl.hidden = chipsEl.children.length === 0;
  }

  // ---------------------------------------------------------------
  // Attach menu
  // ---------------------------------------------------------------

  attachBtn.addEventListener("click", () => {
    const open = attachMenu.hidden;
    closeMenus();
    setMenu(attachMenu, attachBtn, open);
  });


  attachMenu.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-act]");
    if (!btn) return;
    setMenu(attachMenu, attachBtn, false);
    vscode.postMessage({ type: btn.dataset.act });
  });

  /*
   * The click that last changed the mode menu's page.
   *
   * Moving between pages replaces the row that was clicked, so by the time the
   * event reaches the document its target is detached and `contains` answers
   * false — which closed the menu on every page change. Skipping *every*
   * detached target was the first fix, and it was too broad: a copy button in a
   * streaming reply, a /help row or a history row are also replaced on click,
   * and those are outside every menu, so an open one stayed open. Only the
   * page change itself is exempt.
   */
  let pageChangeClick = null;

  document.addEventListener("click", (event) => {
    if (event === pageChangeClick) {
      pageChangeClick = null;
      return;
    }
    if (!attachBtn.contains(event.target) && !attachMenu.contains(event.target)) {
      setMenu(attachMenu, attachBtn, false);
    }
    if (!modelBtn.contains(event.target) && !modelMenu.contains(event.target)) {
      setMenu(modelMenu, modelBtn, false);
    }
    if (!modeBtn.contains(event.target) && !modeMenu.contains(event.target)) {
      setMenu(modeMenu, modeBtn, false);
    }
    if (!usageBar.contains(event.target) && !usagePanel.contains(event.target)) {
      setUsagePanel(false);
    }
  });

  document.addEventListener("keydown", (event) => {
    /*
     * The numbers on a permission card are a promise, and it was not kept.
     *
     * Options render as "1  Allow", "2  Reject", which every terminal prompt
     * has taught people to read as "press that key". Nothing listened for
     * them: with the composer focused — which it is for most of a turn, since
     * only Send is disabled while Kiro works — pressing 1 typed a 1 into the
     * message box.
     *
     * An empty composer means nothing is being written, and a permission card
     * means the turn is blocked on an answer, so a digit there is unambiguous.
     * With text in the box the digit is text and the buttons are still there
     * to click; the promise is kept exactly where it can be.
     */
    if (/^[1-9]$/.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const el = event.target;
      const writing =
        el &&
        (el.tagName === "INPUT" ||
          el.isContentEditable ||
          (el.tagName === "TEXTAREA" &&
            (el !== inputEl || String(el.value || "").trim() !== "")));
      const card = writing ? null : livePermissionCard();
      const button =
        card && card.querySelectorAll(".permission-actions button")[Number(event.key) - 1];
      if (button && !button.disabled) {
        event.preventDefault();
        button.click();
        return;
      }
    }

    if (event.key !== "Escape") return;
    closeMenus();
    setUsagePanel(false);
    // The list takes over the whole panel, so Escape is the way out of it
    // that every other overlay in the editor already teaches.
    if (historyOpen) closeHistory();
  });

  // ---------------------------------------------------------------
  // Paste a screenshot
  // ---------------------------------------------------------------

  inputEl.addEventListener("paste", (event) => {
    const items = (event.clipboardData && event.clipboardData.items) || [];
    for (const item of items) {
      if (item.kind !== "file" || item.type.indexOf("image/") !== 0) continue;
      const file = item.getAsFile();
      if (!file) continue;
      event.preventDefault();

      if (!canSendImages) {
        addBubble("error", `This version of ${agentName} does not accept images in chat.`);
        return;
      }

      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || "");
        const comma = result.indexOf(",");
        vscode.postMessage({
          type: "pastedImage",
          name: file.name || "screenshot.png",
          mimeType: file.type || "image/png",
          data: comma === -1 ? result : result.slice(comma + 1),
        });
      };
      reader.readAsDataURL(file);
      return;
    }
  });

  // ---------------------------------------------------------------
  // Drag and drop from the Explorer
  // ---------------------------------------------------------------

  let dragDepth = 0;

  window.addEventListener("dragenter", (event) => {
    event.preventDefault();
    dragDepth++;
    dropzone.hidden = false;
    formEl.classList.add("drag-target");
  });

  window.addEventListener("dragover", (event) => {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  });

  window.addEventListener("dragleave", (event) => {
    event.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      dropzone.hidden = true;
      formEl.classList.remove("drag-target");
    }
  });

  window.addEventListener("drop", (event) => {
    event.preventDefault();
    dragDepth = 0;
    dropzone.hidden = true;
    formEl.classList.remove("drag-target");

    const dt = event.dataTransfer;
    if (!dt) return;

    // VS Code offers the same drag under several names at once, and which
    // ones are filled in varies by where the drag came from. Read them all
    // and let the extension work out what was meant; picking one format is
    // how a drop ends up looking as though it did nothing.
    const values = [];
    for (const format of DROP_FORMATS) {
      try {
        const value = dt.getData(format);
        if (value) values.push(value);
      } catch (err) {
        // Some formats throw rather than return empty. Skip them.
      }
    }

    // A drag from outside VS Code — Windows Explorer, a browser — carries
    // real files instead. Images can be attached from their contents; other
    // files only if the host exposes a path.
    const files = dt.files ? Array.from(dt.files) : [];
    for (const file of files) {
      if (file.path) values.push(file.path);
    }
    const images = files.filter((f) => !f.path && /^image\//.test(f.type));
    for (const image of images) attachDroppedImage(image);

    // Always report, even with nothing usable: the types that were on offer
    // are the only way to tell a drop that was not understood from one that
    // never arrived. Kiro Chat: Show Log has it.
    vscode.postMessage({
      type: "dropped",
      values,
      types: dt.types ? Array.from(dt.types) : [],
      fileCount: files.length,
    });
  });

  /** Formats VS Code and the OS use for a dragged file, most specific first. */
  const DROP_FORMATS = [
    "text/uri-list",
    "resourceurls",
    "codefiles",
    "application/vnd.code.uri-list",
    "text/plain",
  ];

  /** A picture dragged in from outside VS Code, which has no path to attach. */
  function attachDroppedImage(file) {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      if (comma === -1) return;
      vscode.postMessage({
        type: "pastedImage",
        name: file.name || "dropped image",
        mimeType: file.type || "image/png",
        data: result.slice(comma + 1),
      });
    };
    reader.readAsDataURL(file);
  }

  // ---------------------------------------------------------------
  // Sending
  // ---------------------------------------------------------------

  function setBusy(status) {
    busy = status === "busy" || status === "starting";
    // Setup outranks this: a "ready" status arriving mid-setup must not hand
    // the user a live Send button pointing at a Kiro that is not there.
    sendBtn.disabled = busy || setup !== null;
    // Only a reply can be stopped. Offering Stop while Kiro is merely
    // starting up points at a turn that does not exist.
    stopBtn.hidden = status !== "busy";
    /*
     * The glow follows the turn, not `busy` above, which also covers starting
     * up. Connecting is not Kiro working on anything, and a message box lit up
     * before the first message would be saying so about nothing.
     */
    formEl.classList.toggle("working", status === "busy");
    modelBtn.disabled = busy;
    modeBtn.disabled = busy;
  }

  /** Put "@src/app.ts" into the message at the caret, so the text refers to it. */
  function insertMentions(labels) {
    if (!labels.length) return;
    const mention = labels.map((l) => "@" + l).join(" ") + " ";
    const start = inputEl.selectionStart != null ? inputEl.selectionStart : inputEl.value.length;
    const end = inputEl.selectionEnd != null ? inputEl.selectionEnd : inputEl.value.length;
    const before = inputEl.value.slice(0, start);
    const after = inputEl.value.slice(end);
    const spacer = before && !/\s$/.test(before) ? " " : "";
    inputEl.value = before + spacer + mention + after;
    const caret = (before + spacer + mention).length;
    inputEl.setSelectionRange(caret, caret);
    inputEl.focus();
    resize();
  }

  function resize() {
    inputEl.style.height = "auto";
    inputEl.style.height = Math.min(inputEl.scrollHeight, 200) + "px";
  }

  // ---------------------------------------------------------------
  // Kiro's own slash commands.
  //
  // The list comes from Kiro itself (`_kiro.dev/commands/available`), so this
  // end invents nothing — it filters, draws and routes. Deciding whether a
  // name is real happens twice on purpose: here, so the composer knows whether
  // to open a menu, and again in the extension against the live session, which
  // is the gate. Only the second one is a check; this one is an affordance.
  // ---------------------------------------------------------------

  let slashCommands = [];
  let slashMatches = [];
  let slashIndex = 0;

  /**
   * Read what has been typed as a command — the twin of `parseSlashInput` in
   * `src/slashCommands.ts`, which cannot be imported here because the webview
   * has no build step. Both must agree on one rule: a leading slash is only a
   * command when the name is one Kiro actually has. Otherwise "/usr/bin/env is
   * on my PATH" would be eaten instead of sent.
   */
  function parseSlash(text) {
    const trimmed = String(text || "").trim();
    if (!trimmed.startsWith("/")) return null;
    const match = /^\/([A-Za-z][A-Za-z0-9_-]*)(?:\s+([\s\S]*))?$/.exec(trimmed);
    if (!match) return null;
    const name = match[1].toLowerCase();
    const known = slashCommands.find((c) => c.name.toLowerCase() === name);
    if (!known) return null;
    return { name: known.name, value: (match[2] || "").trim(), command: known };
  }

  /**
   * Prefix hits first, then anywhere in the name, then the description.
   *
   * Over the offered commands only. The full list is kept for `parseSlash`,
   * which has to *recognise* `/quit` in order to explain it — but a command
   * the panel will not run has no business being offered in a menu.
   */
  function matchSlash(query) {
    const offered = slashCommands.filter((c) => c.offered);
    const q = String(query || "").toLowerCase();
    if (!q) return offered;
    const starts = [];
    const contains = [];
    const described = [];
    for (const c of offered) {
      const name = c.name.toLowerCase();
      if (name.startsWith(q)) starts.push(c);
      else if (name.includes(q)) contains.push(c);
      else if (String(c.description || "").toLowerCase().includes(q)) described.push(c);
    }
    return starts.concat(contains, described);
  }

  /**
   * The skills whose name the typed text is reaching for.
   *
   * Kept apart from `matchSlash`, which is about commands and is the one
   * parser the composer has. A skill is not a command — nothing can be sent
   * to Kiro to run one — so these entries are marked and `acceptSlash`
   * completes them into the message instead of executing anything.
   */
  function matchSkills(query) {
    const q = String(query || "").toLowerCase();
    return skills
      .filter((skill) => {
        const name = String(skill.name || "").toLowerCase();
        return !q || name.includes(q);
      })
      .map((skill) => ({ name: skill.name, description: skill.description || "", skill: true }));
  }

  function closeSlashMenu() {
    slashMenu.hidden = true;
    slashMenu.innerHTML = "";
    slashMatches = [];
    slashIndex = 0;
    // The textarea keeps focus throughout, so it is what carries the menu's
    // state. Left set, it would go on pointing at a row that no longer exists
    // — which is also how a reader is told the list has closed.
    inputEl.removeAttribute("aria-activedescendant");
  }

  function renderSlashMenu() {
    slashMenu.innerHTML = "";
    slashMatches.forEach((command, index) => {
      const row = document.createElement("button");
      row.type = "button";
      // Focus never moves here — the arrows only move this highlight — so the
      // row has to be addressable by id for `aria-activedescendant` to name it.
      row.id = "slash-option-" + index;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", index === slashIndex ? "true" : "false");
      row.className = "slash-item" + (index === slashIndex ? " active" : "");
      const name = document.createElement("span");
      name.className = "slash-name";
      name.textContent = "/" + command.name;
      const desc = document.createElement("span");
      desc.className = "slash-desc";
      desc.textContent = command.description || "";
      row.append(name, desc);
      /*
       * A skill row says it is one. Without the tag it reads as a command
       * that will run when picked, and what it actually does is finish the
       * word so you can type the rest of the message — the panel cannot make
       * Kiro open a skill, only your wording does.
       */
      if (command.skill) {
        row.classList.add("slash-skill");
        const tag = document.createElement("span");
        tag.className = "slash-tag";
        tag.textContent = "skill";
        row.append(tag);
      }
      row.title = command.skill
        ? `${command.name} — a skill. Picking it writes it into your message.`
        : command.hint
          ? `/${command.name} ${command.hint}`
          : `/${command.name}`;
      // `mousedown`, not `click`: the textarea loses focus first otherwise,
      // and the blur handler closes the menu out from under the click.
      row.addEventListener("mousedown", (event) => {
        event.preventDefault();
        acceptSlash(command);
      });
      slashMenu.appendChild(row);
    });
    slashMenu.hidden = slashMatches.length === 0;
    if (slashMenu.hidden) inputEl.removeAttribute("aria-activedescendant");
    else inputEl.setAttribute("aria-activedescendant", "slash-option-" + slashIndex);
  }

  /**
   * Open the menu only while the *name* is being typed.
   *
   * Once a space has been typed the user is writing an argument, and a menu
   * of commands over the top of that is in the way — it also cannot help,
   * since Kiro describes an argument only as a hint string.
   */
  function updateSlashMenu() {
    /*
     * Not while a turn is running.
     *
     * `submit()` refuses to send a message while busy, but the menu answered
     * Enter itself and went straight to `runSlash` — so mid-turn, with Send
     * disabled, Enter on the menu fired a command anyway and Kiro refused it
     * with "Kiro is still working on the last message." The panel was offering
     * something it knew would fail. `setBusy` disables Send and not the
     * textarea, so the box keeps focus for most of a turn and this is easy to
     * reach by accident.
     */
    if (busy) return closeSlashMenu();
    if (!slashCommands.length && !skills.length) return closeSlashMenu();
    const value = inputEl.value;
    const match = /^\/([A-Za-z0-9_-]*)$/.exec(value);
    if (!match) return closeSlashMenu();
    // Commands first, then skills. `/ponytail` is what a skill's own
    // documentation tells you to type, so an empty menu there is the panel
    // failing to answer the obvious question rather than there being nothing
    // to say.
    slashMatches = matchSlash(match[1]).concat(matchSkills(match[1]));
    slashIndex = 0;
    renderSlashMenu();
  }

  /**
   * Take a command out of the menu.
   *
   * One that needs no argument runs straight away — that is what pressing
   * Enter on a highlighted row is asking for, and making `/compact` need a
   * second Enter to do the only thing it can do is friction for its own sake.
   * One that takes an argument is completed into the box instead, with the
   * trailing space, so the next keystroke is the argument.
   */
  function acceptSlash(command) {
    closeSlashMenu();
    /*
     * A skill is completed, never run. There is no endpoint to run one:
     * Kiro opens a skill when its description fits the message, so the most
     * the panel can do is write the name and leave the cursor after it. The
     * slash stays because that is what the skill's own documentation says to
     * type, and a leading slash that names no command is sent as text.
     */
    if (command.skill) {
      inputEl.value = "/" + command.name + " ";
      inputEl.focus();
      resize();
      return;
    }
    const takesArgument = Boolean(command.hint) || (command.subcommands || []).length > 0;
    if (takesArgument) {
      inputEl.value = "/" + command.name + " ";
      inputEl.focus();
      resize();
      return;
    }
    inputEl.value = "";
    resize();
    runSlash(command.name, "");
  }

  /**
   * Send a command on its way. `/rewind` asks for its turn list first.
   *
   * A command Kiro has but the panel cannot run is answered here rather than
   * posted. It used to be unrecognised, which meant it fell through to the
   * message path and "/quit" was sent to the model as a prompt nobody wrote —
   * and `/help` advertises exactly those commands, so it was the natural thing
   * to try next.
   */
  function runSlash(name, value) {
    /*
     * The same refusal, at the choke point every route passes through.
     *
     * Closing the menu covers the composer, but a `/help` card stays on screen
     * across a turn and its rows are real buttons. A visible control that goes
     * quiet when clicked looks broken, so this one says why — unlike the menu,
     * which simply does not appear.
     */
    if (busy) {
      addCommandCard(
        "/" + name,
        `${agentName} is still working on the last message. Wait for it to finish, or press Stop.`,
        false
      );
      return;
    }
    const command = slashCommands.find((c) => c.name === name);
    if (command && command.runnable === false) {
      addCommandCard("/" + name, "**/" + name + "** " + command.reason, false);
      return;
    }
    // Answered from the same list the menu uses, laid out to fit a sidebar and
    // able to say which commands actually run here. See `addHelpCard`.
    if (name === "help" && !value) {
      addHelpCard();
      return;
    }
    if (name === "rewind" && !value) {
      vscode.postMessage({ type: "listRewind" });
      return;
    }
    vscode.postMessage({ type: "runCommand", name, value });
  }

  function submit() {
    // The Send button is disabled while busy, but Enter bypasses it, which
    // used to start a second turn on top of the running one.
    if (busy) return;
    const text = inputEl.value.trim();

    // A command is not a message: it goes to Kiro's command endpoint, not into
    // the conversation, and no attachment rides along with it.
    const slash = parseSlash(text);
    if (slash) {
      inputEl.value = "";
      closeSlashMenu();
      resize();
      runSlash(slash.name, slash.value);
      return;
    }
    /*
     * "Look at these" with no words is a real message, but only the first
     * time. Attachments stay on the row after they have been sent, so without
     * the `carried` check Enter on an empty box would start a whole turn out
     * of chips the user had already sent — costing credits and running Kiro
     * against a message nobody wrote.
     */
    const somethingNew = attachments.some((a) => !a.carried);
    if (!text && !somethingNew) return;
    inputEl.value = "";
    resize();
    vscode.postMessage({
      type: "send",
      text,
      includeSelection,
      includeActiveFile,
      mode: currentModeId,
    });
  }

  formEl.addEventListener("submit", (event) => {
    event.preventDefault();
    submit();
  });

  inputEl.addEventListener("input", () => {
    resize();
    updateSlashMenu();
  });

  // Clicking away is a dismissal. Deferred, because a click *on* a row would
  // otherwise be cancelled by this before it is delivered.
  inputEl.addEventListener("blur", () => setTimeout(closeSlashMenu, 120));

  inputEl.addEventListener("keydown", (event) => {
    /*
     * While the menu is open it owns the arrows, Enter, Tab and Escape.
     *
     * Enter especially: it must not fall through to `submit()`, or picking a
     * command out of the list would also send whatever was in the box as a
     * message — the half-typed name.
     */
    if (event.isComposing || event.keyCode === 229) return; // IME is confirming a candidate
    if (!slashMenu.hidden && slashMatches.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        slashIndex = (slashIndex + step + slashMatches.length) % slashMatches.length;
        renderSlashMenu();
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        acceptSlash(slashMatches[slashIndex]);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        closeSlashMenu();
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  });

  stopBtn.addEventListener("click", () => vscode.postMessage({ type: "stop" }));

  // ---------------------------------------------------------------
  // First-run setup screen
  //
  // This screen drives itself. The extension watches for kiro-cli appearing
  // and reports progress through setupState messages; each step shows where
  // it has got to, and once Kiro connects the screen gets out of the way.
  // ---------------------------------------------------------------

  // null when the panel is a normal chat.
  let setup = null;

  const SETUP_STEPS = [
    {
      id: "install",
      title: "Install Kiro",
      detail:
        "Opens PowerShell with the install command typed in. Press Enter to run it — nothing runs on its own.",
      action: "installKiro",
      button: "Install Kiro",
    },
    {
      id: "signin",
      title: "Sign in",
      detail: "Opens PowerShell with the login command. It sends you to your browser.",
      action: "signIn",
      button: "Sign in",
    },
    {
      id: "connect",
      title: "Start chatting",
      detail: "Happens by itself once the two steps above are done.",
      action: "retry",
      button: "Connect now",
    },
  ];

  /** What each watcher state means for each step. */
  const SETUP_PROGRESS = {
    looking: { install: "active", note: "Waiting for kiro-cli to appear…" },
    found: { install: "done", note: null },
    connecting: { install: "done", signin: "active", note: "Connecting to Kiro…" },
    "needs-signin": { install: "done", signin: "todo", note: null },
    connected: { install: "done", signin: "done", connect: "done", note: null },
    "gave-up": { note: null },
  };

  /**
   * `why` says what the box is waiting for. Getting this wrong is how a
   * reconnect ends up telling the user to finish an install they finished
   * days ago.
   */
  function setComposerEnabled(on, why) {
    inputEl.disabled = !on;
    sendBtn.disabled = !on;
    attachBtn.disabled = !on;
    modeBtn.disabled = !on;
    formEl.classList.toggle("composer-locked", !on);
    inputEl.placeholder = on
      ? `Ask ${agentName}…`
      : why || `Finish setting ${agentName} up to start chatting`;
  }

  function stepNode(step, state, note, primary) {
    const li = document.createElement("li");
    li.className = "step";
    li.dataset.state = state;

    const title = document.createElement("strong");
    title.textContent = step.title;
    li.appendChild(title);

    const detail = document.createElement("p");
    detail.textContent = step.detail;
    li.appendChild(detail);

    // What the panel is doing right now, under what the user is asked to do.
    if (note) {
      const progress = document.createElement("p");
      progress.className = "step-note";
      progress.textContent = note;
      li.appendChild(progress);
    }

    // A finished step keeps its explanation but loses its button; there is
    // nothing left to press. The last step runs itself, so it only offers a
    // button once waiting has actually failed.
    const useless = state === "done" || (step.id === "connect" && state !== "failed");
    if (!useless) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.act = step.action;
      button.textContent = step.button;
      // Exactly one loud button: the thing to do next. Anything else the user
      // could press is there, but quiet, so the eye lands on the right one.
      if (!primary) button.classList.add("ghost");
      li.appendChild(button);
    }

    return li;
  }

  /**
   * Kiro is installed and was working, but this start failed for a reason
   * that is not the login. Say what broke and offer Try again first — the
   * numbered install steps have nothing to do with this.
   */
  function renderFailure(wrap) {
    const heading = document.createElement("h2");
    heading.textContent = `${agentName} wouldn't start`;
    wrap.appendChild(heading);

    const lead = document.createElement("p");
    // Nothing here may guess at the cause. This screen also greets a first run
    // and a fault that will not clear by itself, so reassurance about how long
    // it will last is untrue exactly when it matters.
    lead.textContent = setup.error
      ? `${agentName} could not connect. This is the reason it gave:`
      : `${agentName} could not connect, and it gave no reason.`;
    wrap.appendChild(lead);

    if (setup.error) {
      const why = document.createElement("p");
      why.className = "setup-error";
      why.textContent = setup.error;
      wrap.appendChild(why);
    }

    const actions = document.createElement("div");
    actions.className = "setup-actions";

    const again = document.createElement("button");
    again.type = "button";
    again.dataset.act = "retry";
    again.textContent = "Try again";
    actions.appendChild(again);

    // Still offered, but demoted: being signed out is only one of the ways
    // this can happen, and it is not the likely one after a restart.
    const signIn = document.createElement("button");
    signIn.type = "button";
    signIn.className = "ghost";
    signIn.dataset.act = "signIn";
    signIn.textContent = "Sign in";
    actions.appendChild(signIn);

    wrap.appendChild(actions);
  }

  /**
   * Kiro is installed but older than this panel can talk to. Trying again
   * cannot help until it is updated, so updating is the button that is loud.
   */
  function renderOutdated(wrap) {
    const heading = document.createElement("h2");
    heading.textContent = "Kiro CLI needs updating";
    wrap.appendChild(heading);

    const lead = document.createElement("p");
    lead.textContent =
      "This version of Kiro Chat needs Kiro CLI 3.0 or newer. Update it, then press Try again. Your chats are safe.";
    wrap.appendChild(lead);

    const note = document.createElement("p");
    note.className = "hint";
    note.textContent =
      "Update Kiro opens PowerShell with the command typed in. Press Enter to run it.";
    wrap.appendChild(note);

    const actions = document.createElement("div");
    actions.className = "setup-actions";

    const update = document.createElement("button");
    update.type = "button";
    update.dataset.act = "updateKiro";
    update.textContent = "Update Kiro";
    actions.appendChild(update);

    const again = document.createElement("button");
    again.type = "button";
    again.className = "ghost";
    again.dataset.act = "retry";
    again.textContent = "Try again";
    actions.appendChild(again);

    wrap.appendChild(actions);
  }

  /*
   * The setup screen's words are written about Kiro. With another agent
   * selected the steps are the same — install, sign in, connect — and only
   * the names differ, so the text is renamed in place rather than written
   * twice. The extension types the right commands whatever this says.
   */
  function nameAgent(root) {
    if (currentAgent === "kiro") return;
    const binary = currentAgent === "qoder" ? "qodercli" : currentAgent;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      node.nodeValue = node.nodeValue
        .replace(/kiro-cli/g, binary)
        .replace(/\bKiro\b/g, agentName);
    }
  }

  function renderSetup() {
    if (!setup) return;
    const outdated = setup.reason === "outdated";
    setComposerEnabled(
      false,
      outdated
        ? "Update Kiro CLI to start chatting"
        : setup.reason === "failed"
          ? `${agentName} isn't connected`
          : `Finish setting ${agentName} up to start chatting`
    );
    messagesEl.innerHTML = "";
    current = null;
    buffer = "";

    if (setup.reason === "failed" || outdated) {
      const wrap = document.createElement("div");
      wrap.className = "setup";
      if (outdated) renderOutdated(wrap);
      else renderFailure(wrap);

      const footer = document.createElement("p");
      footer.className = "hint";
      const log = document.createElement("a");
      log.href = "#";
      log.dataset.act = "showLog";
      log.textContent = "See the full log";
      footer.appendChild(log);
      footer.appendChild(document.createTextNode(" for what was tried."));
      wrap.appendChild(footer);

      wrap.addEventListener("click", (event) => {
        const target = event.target.closest("[data-act]");
        if (!target) return;
        event.preventDefault();
        vscode.postMessage({ type: target.dataset.act });
      });

      nameAgent(wrap);
      messagesEl.appendChild(wrap);
      return;
    }

    const missing = setup.reason === "missing";
    const progress = SETUP_PROGRESS[setup.state] || {};

    const wrap = document.createElement("div");
    wrap.className = "setup";

    const heading = document.createElement("h2");
    heading.textContent = missing
      ? `Let's get ${agentName} installed`
      : setup.resume
        ? `${agentName} needs you to sign in`
        : "Almost there";
    wrap.appendChild(heading);

    const lead = document.createElement("p");
    lead.textContent = missing
      ? `${agentName}'s command line tool isn't on this machine yet. That's the part this panel talks to.`
      : setup.resume
        ? `${agentName} refused the last message because it needs you to sign in again. Your chat is kept and comes back once you have.`
        : `${agentName} is installed but wouldn't start. Nearly always that means you're not signed in yet.`;
    wrap.appendChild(lead);

    const list = document.createElement("ol");
    list.className = "setup-steps";

    let primaryTaken = false;
    for (const step of SETUP_STEPS) {
      // Nothing to install when the binary is already there.
      if (step.id === "install" && !missing) continue;

      let state = progress[step.id] || "todo";
      if (setup.state === "gave-up") state = "failed";

      let note = state === "active" ? progress.note : null;
      if (step.id === "install" && state === "done" && setup.foundAt) {
        note = "Found at " + setup.foundAt;
      }
      if (step.id === "signin" && setup.error && state !== "done") {
        note = (setup.resume ? `${agentName} said: ` : `${agentName} would not start: `) + setup.error;
      }

      // The first unfinished step is the one to shout about.
      const primary = !primaryTaken && state !== "done";
      if (primary) primaryTaken = true;

      list.appendChild(stepNode(step, state, note, primary));
    }

    wrap.appendChild(list);

    // Watching has a time limit, so say so rather than looking like it is
    // still working when it has quietly stopped.
    if (setup.state === "gave-up") {
      const detail = document.createElement("p");
      detail.className = "setup-detail";
      detail.textContent =
        `Stopped watching for ${agentName}. Press Connect once it is installed and you are signed in.`;
      wrap.appendChild(detail);
    }

    const footer = document.createElement("p");
    footer.className = "hint";
    const copy = document.createElement("a");
    copy.href = "#";
    copy.dataset.act = "copyCommand";
    copy.textContent = "Copy the install command";
    const log = document.createElement("a");
    log.href = "#";
    log.dataset.act = "showLog";
    log.textContent = "see what was tried";
    const settings = document.createElement("a");
    settings.href = "#";
    settings.dataset.act = "openSettings";
    settings.textContent = "set the path yourself";

    footer.appendChild(document.createTextNode("Rather do it yourself? "));
    if (missing) {
      footer.appendChild(copy);
      footer.appendChild(document.createTextNode(", "));
    }
    footer.appendChild(log);
    footer.appendChild(document.createTextNode(" or "));
    footer.appendChild(settings);
    footer.appendChild(document.createTextNode("."));
    wrap.appendChild(footer);

    wrap.addEventListener("click", (event) => {
      const target = event.target.closest("[data-act]");
      if (!target) return;
      event.preventDefault();
      vscode.postMessage({ type: target.dataset.act });
    });

    nameAgent(wrap);
    messagesEl.appendChild(wrap);
  }

  function showSetup(reason, detail, resume) {
    // The setup screen replaces the history list as well as the transcript.
    // Left marked open, the composer stayed hidden after setup finished, and
    // leaveSetup handed back a panel with no message box.
    if (historyOpen) {
      historyOpen = false;
      formEl.hidden = false;
    }
    setup = {
      reason,
      state: reason === "missing" ? "looking" : "needs-signin",
      note: null,
      error: reason === "missing" ? null : detail,
      // The login ran out under a conversation. The extension brings that
      // chat back once Kiro is up, so the screen says so instead of reading
      // as a first-run setup.
      resume: resume === true,
    };
    renderSetup();
  }

  /**
   * Kiro is starting. Show it in the transcript rather than only in the status
   * line, so a restart looks like it is working instead of looking like
   * nothing is happening until a screen appears.
   */
  function showConnecting() {
    if (setup) return; // the setup screen has more to say than a spinner
    setComposerEnabled(false, `Connecting to ${agentName}…`);
    // Below the conversation, not instead of it. This used to empty the
    // transcript, and nothing put it back once Kiro was up.
    const stale = messagesEl.querySelector(".connecting");
    if (stale) stale.remove();

    const wrap = document.createElement("div");
    wrap.className = "connecting";
    const spinner = document.createElement("span");
    spinner.className = "spinner";
    const label = document.createElement("span");
    label.textContent = `Connecting to ${agentName}…`;
    wrap.appendChild(spinner);
    wrap.appendChild(label);
    messagesEl.appendChild(wrap);
  }

  /** The composer is locked for a reason "ready" does not answer. */
  let readOnlyChat = false;

  function clearConnecting() {
    const node = messagesEl.querySelector(".connecting");
    if (node) node.remove();
    // A read-only chat or the history list locked the box for reasons of
    // their own; a busy/ready flip from a command must not undo that.
    if (!setup && !readOnlyChat && !historyOpen) setComposerEnabled(true);
  }

  /**
   * Put the setup screen away and hand the panel back to the chat. Called for
   * the watcher's own "connected", and for any other route that gets Kiro
   * running — pressing Connect, or a restart from the title bar — because
   * those never send a setup message at all.
   */
  function leaveSetup() {
    if (!setup) return;
    setup = null;
    setComposerEnabled(true);
    messagesEl.innerHTML = "";
    messagesEl.appendChild(emptyState());
  }

  /** Progress from the watcher. "connected" hands the panel back to the chat. */
  function updateSetup(state, detail) {
    if (!setup) return;
    if (state === "connected") {
      leaveSetup();
      return;
    }
    setup.state = state;
    // Where it was found stays on screen for the rest of setup: it is the
    // proof that the install worked, and the answer to "did it even see it?".
    if (state === "found") setup.foundAt = detail;
    // Why it would not start. Worth showing — "not signed in" is only the
    // usual cause, not the only one.
    if (state === "needs-signin") setup.error = detail;
    renderSetup();
  }

  // ---------------------------------------------------------------
  // Past chats
  //
  // The list takes over the transcript area rather than opening a dialog, so
  // it works wherever the panel is docked. Nothing is thrown away to show it:
  // going back puts the conversation straight back on screen.
  // ---------------------------------------------------------------

  // Two separate things: the list the extension last sent, and whether it is
  // on screen. Folding them into one variable meant going back to the chat
  // threw the list away, so reopening it showed "no past chats".
  let historyData = null;
  let historyOpen = false;
  /** What the user has typed into the filter box. */
  let historyQuery = "";

  function matchesQuery(chat, query) {
    if (!query) return true;
    const hay = (chat.title + " " + (chat.preview || "")).toLowerCase();
    return hay.indexOf(query) >= 0;
  }

  function renderHistory() {
    if (!historyOpen) return;
    const view = historyData || { groups: [] };
    messagesEl.innerHTML = "";
    current = null;

    const wrap = document.createElement("div");
    wrap.className = "history";

    const bar = document.createElement("div");
    bar.className = "history-bar";
    const back = document.createElement("button");
    back.type = "button";
    back.className = "linkish";
    back.dataset.act = "back";
    back.textContent = "‹ Back to chat";
    bar.appendChild(back);
    wrap.appendChild(bar);

    const allGroups = view.groups || [];
    /*
     * Deleting one row at a time is the only way through a long list without
     * this. It clears what the list shows except the chat on screen, so it is
     * offered only when there is something besides that one; the extension
     * confirms with the count before anything is removed.
     */
    const clearable = allGroups.reduce(
      (sum, g) => sum + (g.chats || []).filter((chat) => chat.id !== view.openId).length,
      0
    );
    if (clearable > 0) {
      const clear = document.createElement("button");
      clear.type = "button";
      clear.className = "linkish history-clear";
      clear.dataset.act = "clearAll";
      clear.textContent = "Clear all";
      clear.title =
        clearable === 1
          ? "Delete the past chat in this folder"
          : "Delete all " + clearable + " past chats in this folder";
      bar.appendChild(clear);
    }
    const query = historyQuery.trim().toLowerCase();
    const groups = allGroups
      .map((group) => ({
        label: group.label,
        chats: (group.chats || []).filter((chat) => matchesQuery(chat, query)),
      }))
      .filter((group) => group.chats.length > 0);

    const total = allGroups.reduce((sum, g) => sum + (g.chats || []).length, 0);
    // A filter box over three chats is clutter; over fifty it is the only way
    // through, because the titles repeat.
    if (total > 5) {
      const search = document.createElement("input");
      search.type = "search";
      search.className = "history-search";
      search.placeholder = "Search past chats";
      search.value = historyQuery;
      search.setAttribute("aria-label", "Search past chats");
      search.addEventListener("input", () => {
        historyQuery = search.value;
        const at = search.selectionStart;
        renderHistory();
        // Redrawing replaces the box, so put the caret back where it was.
        const next = messagesEl.querySelector(".history-search");
        if (next) {
          next.focus();
          try {
            next.setSelectionRange(at, at);
          } catch (err) {
            // Some input types refuse a selection range. Focus is enough.
          }
        }
      });
      wrap.appendChild(search);
    }

    if (allGroups.length === 0) {
      const empty = document.createElement("p");
      empty.className = "history-empty";
      empty.textContent =
        "No past chats in this folder yet. They are saved as you talk.";
      wrap.appendChild(empty);
    } else if (groups.length === 0) {
      const empty = document.createElement("p");
      empty.className = "history-empty";
      empty.textContent = "No chat here matches “" + historyQuery.trim() + "”.";
      wrap.appendChild(empty);
    }

    for (const group of groups) {
      const heading = document.createElement("div");
      heading.className = "history-day";
      heading.textContent = group.label;
      wrap.appendChild(heading);

      for (const chat of group.chats) {
        const row = document.createElement("div");
        row.className = "history-row";
        if (chat.id === view.openId) row.classList.add("current");

        const open = document.createElement("button");
        open.type = "button";
        open.className = "history-open";
        open.dataset.act = "open";
        open.dataset.id = chat.id;

        const title = document.createElement("div");
        title.className = "history-title";
        title.textContent = chat.title;
        open.appendChild(title);

        // Chats open with whatever was on the user's mind, so titles repeat.
        // The newest line is what tells two otherwise identical rows apart.
        if (chat.preview && chat.preview !== chat.title) {
          const preview = document.createElement("div");
          preview.className = "history-preview";
          preview.textContent = chat.preview;
          open.appendChild(preview);
        }

        const meta = document.createElement("div");
        meta.className = "history-meta";
        const count = chat.messageCount === 1 ? "1 message" : chat.messageCount + " messages";
        meta.textContent = count + " · " + chat.at;
        // A chat Kiro cannot reopen can still be read, so say which it is
        // rather than letting the user find out by trying to reply.
        if (!chat.resumable || !view.canResume) {
          meta.textContent += " · read only";
        }
        open.appendChild(meta);

        row.appendChild(open);

        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "history-delete";
        remove.dataset.act = "delete";
        remove.dataset.id = chat.id;
        remove.textContent = "×";
        remove.title = "Forget this chat";
        remove.setAttribute("aria-label", "Forget “" + chat.title + "”");
        row.appendChild(remove);

        wrap.appendChild(row);
      }
    }

    wrap.addEventListener("click", (event) => {
      const target = event.target.closest("[data-act]");
      if (!target) return;
      event.preventDefault();
      const act = target.dataset.act;
      if (act === "back") {
        closeHistory();
      } else if (act === "open") {
        vscode.postMessage({ type: "openChat", id: target.dataset.id });
      } else if (act === "delete") {
        vscode.postMessage({ type: "deleteChat", id: target.dataset.id });
      } else if (act === "clearAll") {
        vscode.postMessage({ type: "clearHistory" });
      }
    });

    messagesEl.appendChild(wrap);
  }

  function openHistory() {
    if (setup) return; // setup has more to say than an empty list
    // Mid-reply the list would replace the live bubble and lose streamed text.
    if (busy) return;
    historyOpen = true;
    historyQuery = "";
    setComposerEnabled(false, "Pick a chat, or go back");
    // The list is a page of its own, not something to reply to: a greyed-out
    // box under it only suggests there is. Hidden rather than disabled, and
    // only the composer — a permission or change bar still needs answering.
    formEl.hidden = true;
    renderHistory();
    // Draw whatever we already have, then ask for the current list rather
    // than showing a stale one.
    vscode.postMessage({ type: "requestHistory" });
  }

  /** Put the conversation back exactly as it was. */
  function closeHistory() {
    historyOpen = false;
    formEl.hidden = false;
    setComposerEnabled(true);
    messagesEl.innerHTML = "";
    if (history.length > 0) restoreHistory(history);
    else messagesEl.appendChild(emptyState());
  }

  // ---------------------------------------------------------------
  // Keep or undo, pinned above the message box
  //
  // This sits outside the transcript on purpose. It appears the moment the
  // inline diff opens, so both routes are available at the same time: decide
  // each hunk in the diff, or take the whole lot from here. Inside the
  // transcript it would scroll away exactly when it is needed.
  // ---------------------------------------------------------------

  const changeBar = el("change-bar");
  /** The review currently on screen, if any. */
  let pendingReview = null;
  /** What the last finished turn changed, if it has not been answered yet. */
  let pendingChanges = null;

  /*
   * "+12 −3" beside a changed file, the way a git client shows it: how big the
   * change is, before deciding whether to look. Absent counts (an older
   * extension host) draw nothing rather than a zero.
   */
  function changeStat(file) {
    const stat = document.createElement("span");
    stat.className = "change-stat";
    const parts = [];
    if (Number.isFinite(file.added) && file.added > 0) parts.push(["added", `+${file.added}`]);
    if (Number.isFinite(file.removed) && file.removed > 0) {
      parts.push(["removed", `\u2212${file.removed}`]);
    }
    for (const [kind, text] of parts) {
      const part = document.createElement("span");
      part.className = `change-stat-${kind}`;
      part.textContent = text;
      stat.appendChild(part);
    }
    if (parts.length) {
      stat.setAttribute(
        "aria-label",
        `${file.added || 0} lines added, ${file.removed || 0} removed`
      );
    } else {
      stat.hidden = true;
    }
    return stat;
  }

  /*
   * Whether the multi-file list is unfolded. A few files are shown straight
   * away, because "3 files" is not something you can agree to without their
   * names; past that the list folds behind its header, or a big turn's card
   * stands taller than the conversation it is pinned over. Reset per turn.
   */
  const CHANGE_LIST_OPEN_UP_TO = 3;
  let changeListOpen = false;

  /** Split "a/b/c.ts" into the name you scan for and the folder beside it. */
  function splitChangePath(label) {
    const parts = String(label || "").split(/[\\/]/);
    const name = parts.pop() || "";
    return { name, dir: parts.join("/") };
  }

  /** The git-style letter beside a file: what happened to it, at a glance. */
  const CHANGE_KIND_LETTER = { created: "A", modified: "M", deleted: "D" };

  function renderChangeBar() {
    const review = pendingReview;
    const changes = pendingChanges;
    if (!review && !changes) {
      changeBar.hidden = true;
      changeBar.innerHTML = "";
      return;
    }

    changeBar.innerHTML = "";
    changeBar.hidden = false;

    /*
     * One row: what changed on the left, the two decisions on the right. The
     * card used to stack a sentence, a list and a row of wide buttons, so even
     * one file cost four lines of the transcript it floats over.
     */
    const head = document.createElement("div");
    head.className = "change-head";

    // While a review is open the summary is itself the way through the
    // changes, the way a merge conflict is walked: click it and the editor
    // goes to a change, click it again and it goes to the next one. A separate
    // button for that was a third thing competing with the two decisions.
    const summary = document.createElement(review ? "button" : "div");
    summary.className = "change-summary";
    let list = null;
    if (review) {
      const left = Math.max(0, review.hunks - review.decided);
      const name = review.path.split(/[\\/]/).pop();
      summary.type = "button";
      summary.title = "Show this change in the editor. Click again for the next one.";
      const text = document.createElement("span");
      text.className = "change-title";
      text.textContent =
        left === 1 ? `Reviewing ${name} — 1 change left` : `Reviewing ${name} — ${left} changes left`;
      const hint = document.createElement("span");
      hint.className = "change-jump";
      hint.textContent = "›";
      summary.append(text, hint);
      summary.addEventListener("click", () => {
        vscode.postMessage({ type: "gotoChange" });
      });
    } else if (changes.files.length === 1) {
      /*
       * A single changed file is named in the header, so the header is the
       * link: click it and the diff of what the turn did to that file opens.
       */
      const only = changes.files[0];
      const { name, dir } = splitChangePath(only.label || only.path);
      summary.dataset.kind = only.kind;
      summary.append(...changeFileParts(only, name, dir));
      summary.appendChild(changeStat(only));
      if (only.path) {
        summary.classList.add("change-summary-link");
        summary.title = `Show what changed in ${only.label || only.path}`;
        summary.setAttribute("role", "button");
        summary.setAttribute("tabindex", "0");
        const open = () => vscode.postMessage({ type: "openChangeDiff", path: only.path });
        summary.addEventListener("click", open);
        summary.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            open();
          }
        });
      }
    } else {
      const count = changes.files.length;
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "change-toggle";
      toggle.setAttribute("aria-expanded", String(changeListOpen));
      toggle.setAttribute("aria-controls", "change-files");
      toggle.title = changeListOpen ? "Hide the changed files" : "Show the changed files";
      const chevron = document.createElement("span");
      chevron.className = "change-chevron";
      chevron.setAttribute("aria-hidden", "true");
      const title = document.createElement("span");
      title.className = "change-title";
      title.textContent = `${count} files changed`;
      const totals = {
        added: changes.files.reduce((sum, f) => sum + (Number(f.added) || 0), 0),
        removed: changes.files.reduce((sum, f) => sum + (Number(f.removed) || 0), 0),
      };
      toggle.append(chevron, title, changeStat(totals));
      toggle.addEventListener("click", () => {
        changeListOpen = !changeListOpen;
        toggle.setAttribute("aria-expanded", String(changeListOpen));
        toggle.title = changeListOpen ? "Hide the changed files" : "Show the changed files";
        if (list) list.hidden = !changeListOpen;
      });
      summary.appendChild(toggle);

      list = document.createElement("ul");
      list.className = "change-files";
      list.id = "change-files";
      list.hidden = !changeListOpen;
      for (const file of changes.files) {
        const item = document.createElement("li");
        item.dataset.kind = file.kind;
        const label = file.label || file.path;
        const { name, dir } = splitChangePath(label);
        /*
         * Clicking a name shows what the turn did to that file — a diff against
         * the snapshot taken before Kiro ran — rather than just opening it,
         * because the file on its own does not say which lines are new. A
         * deleted file is diffed against nothing, so it is a link too.
         */
        const row = document.createElement(file.path ? "button" : "div");
        row.className = file.path ? "change-file-link" : "change-file";
        row.append(...changeFileParts(file, name, dir));
        row.appendChild(changeStat(file));
        if (file.path) {
          row.type = "button";
          row.title = `Show what changed in ${label}`;
          row.addEventListener("click", () => {
            vscode.postMessage({ type: "openChangeDiff", path: file.path });
          });
        }
        item.appendChild(row);
        list.appendChild(item);
      }
    }
    head.appendChild(summary);

    const actions = document.createElement("div");
    actions.className = "change-actions";

    const keep = document.createElement("button");
    keep.type = "button";
    keep.textContent = "Keep";
    keep.title = "Keep all changes";
    const undo = document.createElement("button");
    undo.type = "button";
    undo.className = "ghost";
    undo.textContent = review ? "Reject" : "Undo";
    undo.title = review ? "Reject all changes" : "Undo all changes";

    const settle = () => {
      keep.disabled = true;
      undo.disabled = true;
    };
    keep.addEventListener("click", () => {
      settle();
      vscode.postMessage({ type: "keepChanges" });
      pendingReview = null;
      pendingChanges = null;
      renderChangeBar();
    });
    undo.addEventListener("click", () => {
      settle();
      vscode.postMessage({ type: "undoChanges" });
    });

    actions.appendChild(undo);
    actions.appendChild(keep);
    head.appendChild(actions);
    changeBar.appendChild(head);
    if (list) changeBar.appendChild(list);
  }

  /** The letter, the name and its folder: the left half of a changed-file row. */
  function changeFileParts(file, name, dir) {
    const kind = document.createElement("span");
    kind.className = "change-kind";
    kind.textContent = CHANGE_KIND_LETTER[file.kind] || "M";
    kind.title = file.kind === "created" ? "Added" : file.kind === "deleted" ? "Deleted" : "Modified";
    const nameEl = document.createElement("span");
    nameEl.className = "change-name";
    nameEl.textContent = name;
    const dirEl = document.createElement("span");
    dirEl.className = "change-dir";
    dirEl.textContent = dir;
    return dir ? [kind, nameEl, dirEl] : [kind, nameEl];
  }

  // ---------------------------------------------------------------
  // Messages from the extension
  // ---------------------------------------------------------------

  const STATUS_TEXT = {
    stopped: "Not connected",
    starting: "Starting Kiro\u2026",
    ready: "Ready",
    // Short, because the context reading now shares this row.
    busy: "Working\u2026",
  };

  window.addEventListener("message", (event) => {
    const message = event.data;
    switch (message.type) {
      case "status":
        statusEl.dataset.state = message.status;
        statusEl.textContent = (STATUS_TEXT[message.status] || message.status).replace(
          /\bKiro\b/,
          agentName
        );
        // Kiro is up. However that happened, the instructions for getting it
        // up have nothing left to say.
        if (message.status === "ready") {
          leaveSetup();
          clearConnecting();
        }
        if (message.status === "starting") showConnecting();
        setBusy(message.status);
        break;

      case "capabilities":
        canSendImages = Boolean(message.caps && message.caps.image);
        break;

      case "models":
        setModels(message.models, message.currentModelId, message.effort);
        renderUsage(usage);
        break;

      case "usage":
        renderUsage(message.usage || {});
        break;

      case "usageReportLoading":
        usageLoading = true;
        if (!usagePanel.hidden) renderUsagePanel();
        break;

      case "usageReport":
        usageLoading = false;
        usageReport = {
          text: message.text,
          ok: message.ok !== false,
          rows: Array.isArray(message.rows) ? message.rows : null,
        };
        // A refresh asked for from the model menu should show its answer.
        setUsagePanel(true);
        break;

      case "contextLoading":
        contextLoading = true;
        if (!usagePanel.hidden) renderUsagePanel();
        break;

      /*
       * Both halves, as ever. The provider posts this whether the command
       * answered or not, and a failure keeps the last breakdown on screen
       * with the reason underneath rather than blanking the panel — the
       * commonest reason is "a turn is running", which is temporary and not
       * something to clear the answer for.
       */
      case "contextBreakdown":
        contextLoading = false;
        if (message.ok && message.breakdown) {
          contextBreakdown = message.breakdown;
          contextError = "";
        } else {
          // An agent that never reports context says so itself, and a prefix
          // claiming it "could not" would make that read as a failure.
          contextError =
            currentAgent !== "kiro" && message.detail
              ? message.detail
              : message.detail
                ? `${agentName} could not report its context: ${message.detail}`
                : `${agentName} could not report its context.`;
        }
        if (!usagePanel.hidden) renderUsagePanel();
        break;

      case "toggleUsage":
        toggleUsagePanel();
        break;

      case "selection": {
        selection = message.selection || null;

        // Switching to a different file brings the chip back. Dismissing it
        // means "not this one", not "never again".
        const next = message.activeFile || null;
        const changed = (next && next.path) !== (activeFile && activeFile.path);
        activeFile = next;
        if (changed) includeActiveFile = true;

        renderChips();
        break;
      }

      /*
       * The settings, as they actually are. One message, not two.
       *
       * `sendSelection` used to arrive on its own as `defaults`; adding the
       * menu beside that would have given one setting two writers in here,
       * which is the drift this file keeps paying for. The chip reports the
       * highlight rather than switching it off, so there is no per-message
       * choice left for a restored panel to protect either.
       */
      case "settings":
        settings = message.settings || {};
        if (typeof message.agent === "string") currentAgent = message.agent;
        if (typeof message.agentLabel === "string") agentName = message.agentLabel;
        if (Array.isArray(message.agents)) agents = message.agents;
        // Text drawn before the agent was known says Kiro; put the name right
        // on what is already on screen.
        if (!inputEl.disabled) inputEl.placeholder = `Ask ${agentName}…`;
        slashMenu.setAttribute("aria-label", `${agentName} commands`);
        // Derived by the extension from those same settings, so it can never
        // disagree with them.
        editMode = message.editMode || "custom";
        instructions = typeof message.instructions === "string" ? message.instructions : "";
        instructionsRow = message.instructionsRow || { label: "Add instructions", detail: "" };
        // Only when the box is open and untouched: overwriting text somebody
        // is in the middle of typing, because an unrelated setting changed,
        // would throw their work away.
        if (!instructionsPanel.hidden && instructionsText.value === "") {
          instructionsText.value = instructions;
          updateInstructionsCount();
        }
        if (typeof settings.sendSelection === "boolean") {
          includeSelection = settings.sendSelection;
        }
        applyZoom(message.zoom);
        // The mode menu carries all of this now, and the button label shows
        // supervision when it is not the default.
        modeLabel.textContent = modeButtonLabel();
        // The label now carries supervision, so the name read out for the
        // button has to follow it, or it keeps announcing the old mode.
        modeBtn.setAttribute("aria-label", `Workflow: ${modeLabel.textContent}`);
        renderModeMenu();
        renderChips();
        break;

      case "openInstructions":
        closeMenus();
        openInstructions();
        break;

      case "memory":
        memory = { files: message.files || [], add: message.add || [] };
        // Only redraw what is on screen. The counts arrive just after the
        // menu opens, so the rows fill in rather than appearing empty.
        if (!modeMenu.hidden) renderModeMenu();
        break;

      case "skills":
        skills = message.skills || [];
        skillsKnown = message.known === true;
        skillAdd = message.add || [];
        // Same rule as the memory counts: this arrives just behind the click
        // that opened the menu, and can also arrive mid-session when Kiro
        // notices a SKILL.md appear.
        if (!modeMenu.hidden) renderModeMenu();
        break;

      case "attachments":
        attachments = message.attachments || [];
        renderChips();
        break;

      case "userMessage":
        finishAgentBubble();
        retireLoginRefreshCards();
        addUserBubble(message);
        recordUser(message);
        // Kiro has the turn now. Say so where the answer will appear, rather
        // than only on the status line at the top of the panel.
        startThinking();
        // Carrying on is keeping; the last turn's undo set is dropped.
        pendingChanges = null;
        renderChangeBar();
        break;

      case "chunk": {
        const was = atBottom();
        const bubble = ensureAgentBubble();
        /*
         * Text that resumes after a tool call starts a new paragraph.
         *
         * Kiro says something, calls a tool, then says something else, and
         * all of it is appended to one buffer — so the two ran together as
         * "…rather than guessing from names.I notice RENEWAL_WINDOW_CLOSED…",
         * with no space, let alone a break. Nothing in the stream separates
         * one message from the next, but a tool starting is a boundary we can
         * see: whatever was being said had finished being said.
         *
         * The flag is set only when a tool row is *created*, never on a
         * status update for a tool already on screen — those arrive while
         * text is streaming and would split a sentence in half.
         */
        if (breakBeforeText && buffer && !/\n\s*$/.test(buffer)) {
          buffer += "\n\n";
        }
        breakBeforeText = false;
        // The reply itself has arrived, so it replaces "Working…".
        buffer += message.text;
        // A bare blinking block with nothing before it is not a reply. The
        // "Working…" header stays until real text has arrived.
        bubble.body.classList.toggle("cursor", Boolean(buffer.trim()));
        scheduleRepaint(was);
        break;
      }

      case "tool": {
        const id = "tool-" + message.tool.id;
        const previous = current && current.toolList.find((t) => t.id === id);
        const tool = mergeToolStep(previous, { ...message.tool, id });
        if (!tool) break;
        const was = atBottom();
        const bubble = ensureAgentBubble();
        let row = bubble.tools.querySelector(`[data-id="${CSS.escape(id)}"]`);
        if (!row) {
          row = document.createElement("div");
          row.className = "tool";
          row.dataset.id = id;
          bubble.tools.appendChild(row);
          // A step Kiro has just decided on, not a status change to one
          // already listed: whatever it was saying before this is finished,
          // so the next text starts a paragraph rather than running on.
          breakBeforeText = true;
        }
        // A tool can arrive by a route that never posted a userMessage, so
        // the header is started here too rather than assumed to be running.
        startThinking();
        renderToolRow(row, tool, "live");
        const seen = bubble.toolList.find((t) => t.id === id);
        if (seen) {
          Object.assign(seen, tool);
        } else {
          bubble.toolList.push(tool);
        }
        /*
         * A step arrived, so the header exists — always, and unconditionally.
         *
         * It used to be revealed as a side effect of `startThinking`, which
         * does nothing once the clock is already running, so the one thing
         * guaranteeing the log was visible was a call that had usually
         * already happened. Setting it here means a step can never be
         * recorded without somewhere to see it.
         *
         * The list itself stays folded: the header names the step being run,
         * which is the live answer to "what is it doing", and the rest is one
         * click away for whoever wants it.
         */
        bubble.group.steps.hidden = false;
        updateStepsLabel(bubble);
        scroll(was);
        break;
      }

      case "permission": {
        const asked = message.permission || {};
        // A rebuilt panel is sent the same question again, so an id already on
        // screen is that question, not a second one.
        const already = findPermissionCard(asked.requestId);
        if (!already) addPermissionCard(asked);
        break;
      }

      /*
       * The extension has answered: the decision reached Kiro, or it did not.
       *
       * Only here does the card write down what happened. `ok: false` means
       * the request had already gone — the turn ended, was stopped, or the
       * panel was torn down — and a card that goes on looking live is worse
       * than one that says so.
       */
      case "permissionSettled": {
        const card = findPermissionCard(message.requestId);
        if (!card) break;
        settlePermissionCard(card, { ok: message.ok, optionId: message.optionId });
        recordPermission(card, message);
        // Answered, so it stops blocking the composer and joins the record.
        retirePermissionCard(card);
        break;
      }
        break;

      // Kiro reasoning out loud. It had no case here at all, so every one of
      // these went into the switch and vanished.
      case "thought":
        appendThought(message.text || "");
        break;

      // What the turn cost. It is posted just before `turnEnd`, so the
      // bubble is normally still live when this lands.
      case "turnCredits":
        noteTurnCredits(message.credits, message.model);
        break;

      case "turnEnd":
        finishAgentBubble();
        break;

      case "reviewActive":
        // Offered the moment the diff opens, so the whole file can be taken
        // or dropped without walking every hunk.
        pendingReview = message.review || null;
        renderChangeBar();
        break;

      case "turnChanges":
        finishAgentBubble();
        pendingChanges = { text: message.text, files: message.files || [] };
        changeListOpen = pendingChanges.files.length <= CHANGE_LIST_OPEN_UP_TO;
        renderChangeBar();
        break;

      case "changesUndone":
        pendingReview = null;
        pendingChanges = null;
        renderChangeBar();
        addBubble(
          "note",
          message.restored === 1
            ? "Put 1 file back as it was."
            : `Put ${message.restored} files back as they were.`
        );
        break;

      /*
       * Kiro's own command list, which is the whole source of the `/` menu.
       * It arrives once per session, and again whenever this panel is rebuilt.
       */
      case "commands":
        slashCommands = message.commands || [];
        updateSlashMenu();
        break;

      /*
       * One "Running…" card at a time, and the old one goes.
       *
       * The provider's message handler is async and not serialised, so two
       * commands started in quick succession can both post this before either
       * answers. That left the first card saying "Running…" for the rest of
       * the session — its result arrived, found `runningCommand` already
       * pointing at the second card, and was appended as a *third* card. The
       * user saw the same command twice, once of them permanently spinning.
       */
      case "commandRunning":
        if (runningCommand) runningCommand.remove();
        runningCommand = addCommandCard(message.label, undefined);
        break;

      case "commandResult": {
        // The waiting card if there is one, so a command does not leave
        // "Running…" on screen beside its own answer.
        const card = runningCommand;
        runningCommand = null;
        if (card) card.remove();
        addCommandCard(message.label, message.text, message.ok);
        recordCommand(message.label, message.text, message.ok);
        break;
      }

      /*
       * `/compact` started and its work is still running. It gets a card that
       * spins rather than a static line, so "is it running?" is answered at a
       * glance. The card is held in `compactingCard` so its finish can resolve
       * it in place. Any earlier "Running…" card is cleared first.
       */
      case "commandProgress": {
        const card = runningCommand;
        runningCommand = null;
        if (card) card.remove();
        if (compactingCard) compactingCard.remove();
        compactingCard = addCompactingCard(message.label, message.text);
        break;
      }

      /*
       * A `/compact` that started earlier has now landed. If its spinning card
       * is still here, the spinner is swapped for the result in place, so the
       * one card goes from "Compacting…" to "Compacted." Otherwise (it scrolled
       * off or was cleared) a fresh card carries the result. Either way the
       * transcript records the finish the bare "Compacting…" never gave.
       */
      case "commandDone": {
        if (compactingCard) {
          resolveCompactingCard(compactingCard, message.text);
          compactingCard = null;
        } else {
          addCommandCard(message.label, message.text, true);
        }
        recordCommand(message.label, message.text, true);
        break;
      }

      case "rewindTurns": {
        const card = runningCommand;
        runningCommand = null;
        if (card) card.remove();
        addRewindCard(message.turns || []);
        break;
      }

      /*
       * The rewind landed. Kiro has forgotten everything after the chosen
       * turn, so the panel must too — a transcript showing messages Kiro can
       * no longer be asked about is the same lie as a permission card that
       * claims an answer nobody received.
       */
      case "rewound": {
        runningCommand = null;
        const before = history.length;
        history = Array.isArray(message.history)
          ? message.history
          : trimHistoryToTurns(history, Number(message.keptTurns) || 0);
        pendingReview = null;
        pendingChanges = null;
        renderChangeBar();
        contextBreakdown = null;
        contextError = "";
        current = null;
        buffer = "";
        restoreHistory(history);
        addBubble(
          "note",
          before === history.length
            ? "Checkpoint restored. Continue from here."
            : `Checkpoint restored. Later messages have been removed from this chat and ${agentName}’s context.`
        );
        saveState();
        break;
      }

      case "error":
        finishAgentBubble();
        addBubble("error", message.text);
        recordSimple("error", message.text);
        break;

      case "loginRefreshFailed":
        finishAgentBubble();
        addLoginRefreshCard();
        recordSimple("error", LOGIN_REFRESH_TEXT);
        break;

      case "needsSetup":
        if (typeof message.agent === "string") agentName = message.agent;
        showSetup(message.reason, message.detail, message.resume);
        break;

      case "setupState":
        updateSetup(message.state, message.detail);
        break;

      case "chatId":
        // Not saved here: it arrives just ahead of the `cleared` or `openChat`
        // that swaps the transcript, and state holding the new id beside the
        // old transcript is the mismatch this id exists to catch. Those save.
        chatId = typeof message.id === "string" ? message.id : null;
        break;

      case "cleared":
        // `+` pressed from the list lands here, and the list is gone after it.
        if (historyOpen) {
          historyOpen = false;
          formEl.hidden = false;
          if (!setup) setComposerEnabled(true);
        }
        readOnlyChat = false;
        pendingReview = null;
        pendingChanges = null;
        renderChangeBar();
        // A breakdown describes the conversation it was taken from, and this
        // is no longer that conversation.
        contextBreakdown = null;
        contextError = "";
        messagesEl.innerHTML = "";
        current = null;
        buffer = "";
        history = [];
        historyTruncated = false;
        saveState();
        renderUsage({});
        // Starting a new session while Kiro is still missing must not throw
        // away the instructions for installing it.
        if (setup) renderSetup();
        else messagesEl.appendChild(emptyState());
        break;

      case "insertMentions":
        insertMentions(message.labels || []);
        break;

      case "history":
        historyData = message;
        if (historyOpen) renderHistory();
        break;

      case "showHistory":
        openHistory();
        break;

      case "openChat":
        // The transcript comes back from the extension's copy, which outlives
        // this panel. Kiro is told to reload the session separately.
        historyOpen = false;
        formEl.hidden = false;
        readOnlyChat = false;
        setComposerEnabled(true);
        // The other chat's pending edits are not this chat's to answer.
        pendingReview = null;
        pendingChanges = null;
        renderChangeBar();
        history = message.history || [];
        historyTruncated = message.truncated === true;
        current = null;
        buffer = "";
        // Reported back, this would re-save the record we were just handed.
        saveState(false);
        // Another conversation, so the last one's breakdown is not about it.
        contextBreakdown = null;
        contextError = "";
        messagesEl.innerHTML = "";
        if (history.length > 0) restoreHistory(history);
        else messagesEl.appendChild(emptyState());
        break;

      case "chatReadOnly":
        // Kiro could not take the conversation back, so replying would start
        // a different one without saying so. Say so instead.
        readOnlyChat = true;
        setComposerEnabled(false, "This chat can only be read");
        addBubble("note", message.why + "\n\nStart a new chat with + to keep talking.");
        break;
    }
  });

  // ---------------------------------------------------------------
  // Startup: restore a moved panel, or open a fresh chat
  // ---------------------------------------------------------------

  function emptyState() {
    const wrap = document.createElement("div");
    wrap.className = "empty";
    const line = document.createElement("p");
    line.textContent = `Ask ${agentName} about your code.`;
    const hint = document.createElement("p");
    hint.className = "hint";
    hint.textContent = "Enter sends, Shift+Enter starts a new line. Hold Shift and drag files here to attach them, or paste a screenshot.";
    wrap.appendChild(line);
    wrap.appendChild(hint);
    return wrap;
  }

  function restoreHistory(saved) {
    messagesEl.innerHTML = "";
    // Only the tail of a long chat is kept. Saying so beats letting the user
    // wonder why the conversation appears to start in the middle.
    if (historyTruncated) {
      const note = document.createElement("div");
      note.className = "history-trimmed";
      note.textContent = "Earlier messages in this chat are no longer stored.";
      messagesEl.appendChild(note);
    }
    for (const item of saved) {
      if (item.role === "user") {
        addUserBubble(item);
      } else if (item.role === "permission") {
        // The same card, with its buttons spent. A second way of drawing an
        // answered permission would be a second thing to keep in step.
        addPermissionCard({
          requestId: "restored-" + saved.indexOf(item),
          title: item.title,
          options: item.options || [],
          settled: true,
          chosenId: item.chosenId,
        });
      } else if (item.role === "command") {
        // One card renderer, as with permissions. A second way to draw a
        // command result is a second thing to keep in step.
        addCommandCard(item.label, item.text, item.ok);
      } else if (item.role === "agent") {
        const bubble = ensureAgentBubble();
        const steps = (item.tools || []).filter((tool) => mergeToolStep(null, tool));
        /*
         * One block above the rows, as it is live.
         *
         * 0.34.0 stored the reasoning per step, so a chat written then holds
         * it in pieces. They are joined rather than dropped: the text is what
         * the user wants back, and the ordering those pieces recorded is the
         * ordering they already read in.
         */
        const reasoning = [...steps.map((tool) => tool.thought || ""), item.thought || ""]
          .filter(Boolean)
          .join("\n\n");
        if (reasoning) {
          const built = openThought(bubble);
          built.text.textContent = reasoning;
          syncThought(built.block);
        }
        for (const tool of steps) {
          const row = document.createElement("div");
          row.className = "tool";
          renderToolRow(row, tool, "restored");
          bubble.tools.appendChild(row);
        }
        // Reasoning alone is still something to unfold, so a turn that ran no
        // tools but thought about it keeps its header — otherwise the stored
        // thought would be rebuilt into a block nothing can open.
        if (steps.length > 0 || item.thought) {
          // Folded, like a turn that has just finished. There is no timing to
          // show for a chat reopened from storage.
          bubble.group.steps.hidden = false;
          // No timing survives in a stored chat, so the sentence stops short.
          bubble.group.label.textContent =
            steps.length === 0
              ? "Thought"
              : steps.length === 1
                ? "Completed 1 step"
                : `Completed ${steps.length} steps`;
        }
        buffer = item.text || "";
        bubble.body.innerHTML = renderMarkdown(buffer);
        bubble.body.classList.remove("cursor");
        // The same line, drawn the same way as it was live. A stored turn
        // is already in the record, so a cost arriving now would patch it
        // rather than be written again.
        if (typeof item.credits === "number") {
          bubble.root.appendChild(turnCostLine(item.credits, item.model));
        }
        bubble.recorded = true;
        current = null;
        buffer = "";
      } else {
        addBubble(item.role, item.text);
      }
    }
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  const saved = (() => {
    try {
      return vscode.getState() || {};
    } catch (err) {
      return {};
    }
  })();

  // The setting arrives with `settings` after `ready`; the saved copy only
  // spares a rebuilt panel a frame at 100% before it does.
  applyZoom(saved.zoom);

  if (CHAT_MODES.some((mode) => mode.id === saved.mode)) {
    currentModeId = saved.mode;
  }
  // Rendering restored state must not call saveState before the transcript
  // below has itself been restored, or a panel move can overwrite it empty.
  setMode(currentModeId, false);

  let restored = false;
  if (Array.isArray(saved.history) && saved.history.length > 0) {
    history = saved.history;
    historyTruncated = saved.historyTruncated === true;
    chatId = typeof saved.chatId === "string" ? saved.chatId : null;
    // `includeSelection` is not restored: it is the setting's to decide, and
    // the `defaults` message that follows `ready` carries the current value.
    restoreHistory(history);
    restored = true;
  }

  renderChips();
  renderUsage(usage);
  vscode.postMessage({ type: "ready", restored, chatId });
})();
