# Changelog

## 0.43.4

- **Past chats can be cleared all at once.** The chat history list has a **Clear all** link
  beside *Back to chat*, and the Command Palette has *Kiro Chat: Clear Chat History*. One
  confirmation, which says how many chats will go, deletes every past chat for the open folder.
  The chat you are in is kept. Before, the only way was the × on each row, one at a time.

## 0.43.3

- **The changed-files card is compact and no longer covers the chat.** It is now one row —
  "7 files changed +181 −105" with **Undo** and **Keep** beside it — and the file list folds
  behind that row once a turn changes more than three files. Click the row to unfold it; a long
  list scrolls inside the card instead of growing over the conversation. Each file shows git's
  letter (A, M, D), its name, its folder in grey and its line counts, and the card uses the same
  look as the message box instead of a bright blue border.

## 0.43.2

- **The "Kiro changed N files" card shows what changed, not just where.** Each file now
  carries its line counts (`+12 −3`, in the Explorer's git colours), and clicking a name
  opens a diff of that file: as it was before Kiro's turn on the left, as it is now on the
  right. Before, clicking only opened the file, with nothing to say which lines were new.
  A deleted file opens a diff against nothing, so you can see what was removed. Once the
  card is answered, a click simply opens the file as before.

## 0.43.1

- **The panel shows its zoom level.** When the chat is zoomed away from 100%, the status row
  shows the level (for example `120%`), and clicking it puts the text back to 100%. Before,
  nothing on screen said the panel was zoomed or how to undo it.

## 0.43.0

- **The chat panel can be zoomed on its own, like editor font zoom.** With the panel focused,
  `Ctrl+=` / `Ctrl+-` make its text larger or smaller and `Ctrl+0` puts it back; `Ctrl`+mouse
  wheel does the same. Elsewhere those keys still zoom the whole VS Code window. The level is
  the new `kiroChat.zoom` setting (0.7 to 2), so it is kept across restarts, and the
  commands *Kiro Chat: Zoom In / Zoom Out / Reset Zoom* are in the Command Palette. Only the
  text scales; spacing and button sizes stay as they are.

## 0.42.7

- **A Qoder subagent's edit is reviewed as soon as the subagent finishes.** Qoder only tells the
  panel about a subagent's edit when it asks permission, and never says the edit is done. The
  step kept spinning for the rest of the turn, and its diff only opened once the whole turn was
  over. The step now finishes, and its review opens, when the subagent returns. A step you refuse
  is marked failed straight away.

## 0.42.6

- **The context panel no longer undercounts tokens.** Kiro reports your messages' share of the
  window with a token count of 0, so the header added up to about a third of the real figure
  ("6% · 4.9k" where 6% of the window is about 16k) and the *Your messages* row, usually the
  largest, was hidden. A missing count is now estimated from its share and marked `~`; counts
  Kiro does give are shown as they are. With no window size to estimate from (`auto`), the
  row shows its percentage and the header leaves the token count out.

## 0.42.5

- **More of Kiro's markdown is rendered.** Quotes (`>`, including nested ones and markdown
  inside them), horizontal rules (`---`, `***`), checklists (`- [ ]` / `- [x]`, drawn as
  read-only boxes), `~~strikethrough~~`, `_italic_` / `__bold__`, and bare links such as
  `https://example.com` all used to show as plain text.
- **Lines that follow one another are one paragraph.** Each line was a paragraph of its own,
  so a reply wrapped by the model came out with a gap after every line. The line breaks are
  kept; only a blank line starts a new paragraph.
- **`snake_case` names and URLs with underscores are left alone**, and `**` inside backticks
  is no longer turned bold. `2 * 3 * 4` stays arithmetic.

## 0.42.4

- **Effort is at the top of the model menu.** It sat below the whole model list, so reaching it
  meant scrolling past every model.

## 0.42.3

- **The effort level is remembered for each model.** A level picked in the model menu is now
  the one that model starts on in every new chat, and when you switch back to it. It used to
  reset to the model's default with each new chat. It is kept per model, in the new
  `kiroChat.effortByModel` setting, because levels differ between models. A reopened chat and
  a rewind keep the level they had. `/effort` still changes only the chat you type it in.

## 0.42.2

- **Reading or editing a file outside your open folders now asks first**, unless auto-approve
  is on. No review covers those files, so the permission card is the only check. With no
  folder open, your home folder no longer counts as inside.
- **Launch settings are read from your user settings only.** `kiroChat.command`,
  `kiroChat.qoderCommand`, `kiroChat.args`, `kiroChat.env` and `kiroChat.autoApproveTools` are
  now machine-scoped, so a workspace's `.vscode/settings.json` cannot change which program runs
  or turn on auto-approve. Move any per-workspace values to your user settings.
- **On Windows, a `.cmd` or `.bat` launch with `"` or `%` in its command or arguments is
  refused** with an error, because cmd.exe could run part of it as a separate command.
- **Deleting a chat asks first.**
- **Errors are no longer silent.** A send or settings change that failed used to fail without a
  word; it now shows an error and is logged.
- **Agents stop cleanly.** A start that fails or times out no longer leaves the agent running,
  stopping Qoder while it starts no longer leaves its daemon behind, and a write to an agent
  that has just exited is logged instead of raising an error.
- **A Qoder turn no longer hangs when its stream ends**; it fails with a reason instead.
- **A saved Qoder path that no longer exists is cleared**, as Kiro's already was, so the panel
  looks for `qodercli` again.
- **Table column alignment works.** The panel's security policy was blocking it.
- **Reduce Motion is respected in more places**: the steps spinner, the step pulse, the usage
  bar, and the light around the message box, which was meant to stop already.
- **Keyboard and accessibility fixes.** Closing a menu returns focus to its button, the focus
  ring on a segmented control is no longer cut off, High Contrast outlines the selected menu
  row, and each attachment's remove button names its file.
- **Pressing Enter to pick an input method candidate no longer sends the message** or picks a
  slash command, and digits typed in the instructions box no longer answer a permission card.
- **History will not open while a reply is streaming**, where it would have replaced the reply.
- Popup shadows follow the theme.

## 0.42.1

- **A new chat's first message uses the model you picked.** The panel switched a new chat to
  your remembered model in the background and sent your first message without waiting, so
  that message could go out on the agent's default — with Qoder, on Auto, which is labelled
  and billed differently. The first message now waits for the switch (up to five seconds,
  then sends anyway rather than holding it for good). Affects Kiro and Qoder alike.

## 0.42.0

- **Qoder now shows what each prompt cost.** Through `qodercli --acp`, Qoder reported no
  credits at all, so every prompt read as free and the panel's figures never moved. The
  panel now runs your own `qodercli` through Qoder's Agent SDK, which does report them: each
  reply has its cost under it, the strip shows this chat's total and how full the context
  is, and a reopened chat carries on from what it had already spent.
- **Qoder's account figures come straight from Qoder**, in about a second, and appear the first
  time you open the usage panel. They used to be read off Qoder's `/usage` screen run out of
  sight, which took 7 to 11 seconds; that is now only the fallback.
- Permission cards, edit reviews, Stop, reopening chats and the model picker work the same as
  before with Qoder. `kiroChat.qoderUseSdk: false` goes back to the old route.
- The Qoder Agent SDK is bundled into the extension (about 585 KB). It is not open source; its
  licence (Qoder's Product Service Terms) ships beside it.

## 0.41.7

- **Qoder can read the files you attach.** Every attached or focused file was
  refused with "Path not in workspace", because Qoder reads a file link
  without decoding it and ended up looking for `c:\c%3A\Users\...`. Qoder is
  now sent links in the plain form it understands, including paths with
  spaces. Kiro gets the same links as before.

## 0.41.6

- **Saving a chat no longer rewrites every chat you have.** All past chats were
  kept in one VS Code storage entry, so finishing a turn rewrote the lot: on a
  real profile, 76 chats and 4.4 MB each time. Each chat is now its own file in
  the extension's storage folder, with a small list of titles and dates beside
  it, so a save writes one chat and about 25 KB of list. Your existing chats
  are moved over automatically the first time this version starts; they are
  each read back before the old copy is removed. An older version of the
  extension installed afterwards will not see them.

## 0.41.5

- **Long replies stream smoothly.** The panel used to redraw the whole reply
  for every few words that arrived, so the longer an answer got, the choppier
  it streamed. Finished paragraphs, lists, tables and code blocks are now drawn
  once and left alone, and only the part still arriving is redrawn. Measured on
  a 30 KB reply: about 3x less work overall. Near the end of a 75 KB reply, a
  frame went from about 60 ms to about 2 ms of layout. The finished reply is
  still drawn in one pass, so it looks exactly as before.

## 0.41.4

- **Qoder usage now shows up in the panel by itself.** With Qoder selected,
  **Check Qoder usage** in the usage panel fills in your plan, when it
  expires, credits used and your organisation's resource package, the same
  figures Qoder's own `/usage` screen shows. No terminal opens: the extension
  runs that screen out of sight in an empty folder of its own and reads it back,
  which takes about ten seconds. The terminal button from 0.41.3 is gone.

## 0.41.3

- **The usage panel is honest about Qoder.** Qoder sends no credit, context or
  plan figures to editor panels, so with Qoder selected the panel says that
  plainly instead of offering a usage check that can never return anything.
  **Show Qoder usage** opens Qoder in a terminal: press Enter, then type
  `/usage` to see your real figures in Qoder's own screen.

## 0.41.2

- **With Qoder selected, the panel says Qoder.** The panel title, the message
  box ("Ask Qoder…"), the name over each reply, the status line, permission
  cards ("Qoder wants to…"), the menus, the setup screen and the error messages
  all name the agent you picked, instead of saying Kiro everywhere. Kiro-only
  messages (plan usage, CLI updates, sign-in refresh) still say Kiro.

## 0.41.1

- **Switching to Qoder no longer fails without a word.** Right after installing
  0.41.0, VS Code runs the new extension but does not recognise its new
  `kiroChat.agent` setting until the window reloads, so clicking **Qoder** did
  nothing at all. The panel now tells you, with a **Reload Window** button, and
  the switch works after the reload.

## 0.41.0

- **The panel can drive Qoder CLI as well as Kiro.** Open the workflow menu
  under the message box and pick **Kiro** or **Qoder** under **Agent**, or set
  `kiroChat.agent`. Switching starts a new chat. Each agent keeps its own chats
  in the history, and they come back when you switch back. Qoder is found
  automatically (`kiroChat.qoderCommand` overrides it) and runs as
  `qodercli --acp`. Its models, with their credit rates, show in the model
  picker, which remembers a separate choice per agent. Edits, the diff review,
  permission cards and reopening past chats work the same way.
- **Kiro-only parts are off under Qoder rather than broken.** `/usage`,
  `/compact`, Kiro skills, tidying empty sessions and the CLI update check all
  rely on Kiro's own files or methods. Qoder reports no credits or context
  figure, so the strip shows a dash rather than a made-up zero. If Qoder isn't
  installed or signed in, the setup screen says Qoder and types `qodercli`
  commands.

## 0.40.5

- **A step can show what it ran.** Each step in the list gets a **Details** link
  when there is something behind it: the input Kiro sent the tool, and the output
  it got back. So "Read File" now tells you *which* file, and what came back.
  Empty arguments are left out, long output is cut at 4000 characters and says
  so, and a step with no payload has no link.

## 0.40.4

- **Removing a skill is a × on its row.** Hover a skill in **Memory, skills and
  instructions** and the × appears, the way it does on a memory file. It asks
  first, then sends the whole skill folder to the recycle bin — the folder,
  because that is what a skill is, and a skill can keep other files beside the
  `SKILL.md`. A skill that ships inside Kiro has no folder, so it has no ×.

## 0.40.3

- **Your skills are in the `/` menu.** Typing `/ponytail` used to show an empty
  box: the menu listed commands only, and a skill is not a command. Skills now
  appear under the commands, tagged **skill**, and matching anywhere in the name
  (`/note` finds `release-notes`). Picking one writes it into your message and
  leaves the cursor after it, rather than claiming to run it — nothing can be
  sent to Kiro to run a skill, it opens one when the description fits what you
  asked.

## 0.40.2

- **Paste a link and the skill is added.** The **Add skill** rows take a link to
  someone else's `SKILL.md` as well as a name. A GitHub file page works, and is
  turned into its raw file for you, because the page itself is HTML with the
  markdown buried in it. The file is downloaded, named by its own frontmatter,
  written into `.kiro/skills/<name>/` and opened so you can read what you just
  added. A skill you already have is opened rather than overwritten — except when
  you paste a link for it, which is how you update one, so it asks first.
- **The only time the panel uses the network, and it is fenced.** `https` only, a
  redirect followed only to the same host, a stop at 256 KB, and a refusal to save
  a web page as though it were a file — which is what a login wall or a mistyped
  link gives back. Behind an HTTP proxy it fails and says so rather than hanging.

## 0.40.1

- **You can add a skill from the panel.** **Add project skill** and **Add global
  skill** ask for a name, create `.kiro/skills/<name>/SKILL.md` with the frontmatter
  already written, and open it. The starter file explains what the description is
  for, because that line is what decides whether Kiro ever reaches for the skill.
  A name Windows could not hold is refused with the reason, and a skill that
  already exists is opened rather than overwritten. Kiro notices the new file
  within about a second, so the row appears without restarting the chat.

## 0.40.0

- **The panel shows the skills Kiro can reach for.** Kiro CLI 3 reads a
  `.kiro/skills/<name>/SKILL.md` from your project and from your home folder, and
  opens one when its description fits what you asked. Until now nothing on screen
  said they existed. The dropdown's second page — now **Memory, skills and
  instructions** — lists each one with what it is for, labels the ones that apply
  to every project, and opens the file when you click it.

## 0.39.4

- **A connection blip no longer sends you to sign in.** 0.39.3 treated Kiro's “not
  signed in” message as an expired login, but it usually means Kiro could not reach
  the sign-in server to renew a short-lived token, often just after the computer
  wakes. The panel now waits and sends your message again for about two minutes, and
  says that is what it is doing. If it still can’t, your chat stays on screen with
  **Try again** and **Sign in** buttons.
- **Told when a newer Kiro CLI exists.** Once a day the panel checks and offers to
  type the update in PowerShell for you to run.
- **Told when Kiro rejects one of your agents.** An agent that Kiro 3 will not load
  used to just go missing. You now get one warning naming the file and the reason.
- **The README explains two questions the panel doesn’t ask.** It always uses Kiro’s
  V3 engine, and VS Code’s Workspace Trust stands in for Kiro’s own trust question.
- **When Kiro won't start, the panel says why.** The screen only ever said it was
  probably temporary, and the real reason stayed in the log. It now shows the
  reason Kiro gave, such as a file it was refused access to.

## 0.39.3

- **An expired login now asks you to sign in, instead of telling you to retry.**
  When Kiro’s sign-in ran out during a chat, the panel showed Kiro’s own
  “please sign in and retry” as an error, and retrying failed the same way every
  time. It now shows the sign-in screen with the login command ready to run, and
  once you are signed in your chat comes back where it left off.

## 0.39.2

- **Autopilot no longer stops at shell commands.** It promised to approve every
  permission, but since 0.39.0 each command waited on a card, so a turn you had
  left running could sit there until you came back. Autopilot now runs them
  without asking. A command can change anything your account can, with no diff
  or keep-or-undo card afterwards, so only use Autopilot in a folder you trust.
  Manual and Review still ask before every command, and so does the Plan
  workflow, even with Autopilot on, because Plan promises to change nothing.

## 0.39.1

- **A clear screen when Kiro CLI is too old.** With a Kiro CLI older than 3.0,
  the panel said the problem was "probably temporary" and offered to try again,
  which could never work. It now says Kiro CLI needs updating, with an **Update
  Kiro** button that opens PowerShell with the command typed in for you to run,
  and **Try again** for afterwards. Your chats are safe.

## 0.39.0

- **Choose how hard the model thinks.** The model menu now has an Effort control
  under the list, for models that support it. The levels come from Kiro, so each
  model shows its own, from Low up to Max. It applies from your next message and
  stays with that chat when you reopen it. Changing model goes back to that
  model's default. You can also type `/effort high`.
- **Works with Kiro CLI 3.** Kiro 3 switched to a new engine that refused most of
  what this panel relied on: the model list came up empty and slash commands
  failed. The panel now speaks to the new engine. **Kiro CLI 3.0 or newer is
  required**, so if yours is older, run `kiro-cli update`. Your existing chats
  still open.
- **Rejecting an edit now stops it reaching your file.** Kiro 3 hands edits to the
  panel before writing them, so a rejected change is never written at all, rather
  than being written and then put back.
- **Kiro 3 can run shell commands, and always asks first.** They appear as a
  permission card showing the command. `autoApproveTools` no longer answers these
  for you. A command you approve can change files without a review, so read it
  before allowing it.
- **Fewer slash commands.** Kiro 3 has no command system this panel can reach, so
  the menu now holds `/model`, `/effort`, `/compact`, `/context`, `/usage`,
  `/rewind`, `/clear` and `/help`. Others, like `/tools` and `/mcp`, say they are
  only available in Kiro's own terminal instead of being sent to the model.
- `/clear` now starts a new chat. Rewinding can no longer go back past a
  `/compact`, because compacting removes those earlier messages from Kiro's side.
- The running credit total for a reopened chat is now Kiro's own figure, so it
  stays right even for chats whose early turns have dropped out of the panel's
  history.
- **Nested lists display properly.** Indented bullets used to come out flat, and
  bullets under a numbered item made the numbering restart (1, 1, 2). Lists now
  nest, numbering carries on, and a code block inside a list item stays in it
  instead of showing its raw backticks.

## 0.38.13

- **Reading a file no longer asks for permission.** In Review and Manual mode,
  Kiro's own read tool kept raising a permission card you had to clear, even
  though reading cannot change anything. The card appeared because the
  permission request often names only the tool call and not what kind of tool
  it is — the "this is a read" detail arrived earlier and was not carried
  through. Kiro Chat now remembers what each tool call is and recognises the
  read, so it is waved through the same way grep, search and list already are.
  Tools that might write still ask, and an unrecognised tool still asks.
- **A temp file Kiro deletes no longer comes back empty.** When a turn made a
  throwaway file, used it, then deleted it, the file could reappear afterwards
  with nothing in it. Because Kiro writes files itself, Kiro Chat learned about
  the new file only after it already existed, and mistook it for something that
  had been there all along — so when Kiro removed it, the review put an empty
  copy back. A newly created file is now recognised as new, so one Kiro deletes
  stays deleted, while a new file Kiro keeps is still reviewed as a creation.

## 0.38.12

- **The files in the "keep or undo" card are now links.** After a turn, the
  card that lists what Kiro changed used to name the files as plain text.
  Clicking a file now opens it, so you can go straight from "Kiro changed these
  three files" to reading any of them. Works whether one file changed or
  several. A deleted file stays plain text, since there is nothing to open.

## 0.38.11

- **The edit workflow is quieter and more sequential.** Four changes to how
  Kiro's tools are supervised in Review and Manual mode:
  - **Read-only tools no longer ask.** Reading a file, grepping, searching,
    listing — none of them can change anything, so they are waved through
    instead of raising a permission card you clear one by one. Only tools that
    might write still ask; an unrecognised tool still asks, to stay safe.
  - **A scratch file Kiro makes and deletes is not reviewed.** When a turn
    writes a throwaway — a script to grep with, a file to test something — and
    removes it before finishing, there is nothing left on disk to keep or undo,
    so it no longer opens a diff of a file that is already gone.
  - **Rejecting a whole file mid-turn now stops the turn.** Kiro used to carry
    on — linting or building on an edit you had just thrown away. Rejecting from
    the chat bar or the editor's "Reject all" interrupts the turn instead, so it
    is not working against a file that was put back. Per-hunk decisions and
    closing the tab are unaffected.
  - **One question at a time.** A follow-up tool — "may I run lint?" — now
    waits for the edit's review to be answered rather than appearing beside
    "keep these changes?". Review the edit, then decide what runs next.

## 0.38.10

- **`/compact` now shows it is working and tells you when it is done.**
  Compaction starts the moment you run it but finishes a few seconds later,
  and Kiro answers straight away with "Compacting conversation…" — a card that
  then sat motionless and looked frozen. The card now spins while compaction
  runs, the same turning ring a running tool shows, and resolves in place to
  "Compacted. Context is now N%." when it finishes, so you can see whether it
  is still going. A conversation too short to compact still says so.

## 0.38.9

- **Past chats get the whole panel.** Opening the history list used to leave
  a greyed-out message box underneath it, which suggested there was something
  to reply to. The box is now hidden while the list is open and comes back
  when you pick a chat, go back, press Escape or start a new chat. A pending
  permission question or keep-or-undo bar stays visible, because Kiro is
  waiting on it.
- **The workflow menu is easier to read.** Workflows have a radio dot and only
  the selected one shows its description; Plan is tagged read-only. "When Kiro
  edits files" is one Manual / Review / Autopilot switch with a line saying
  what the current choice does. The message toggles are now "Current file" and
  "Highlighted code". Memory files and instructions moved behind a single
  "Memory and instructions" row that opens a second page with a back button,
  so the menu fits in a sidebar.
- **The workflow button always shows how edits are handled**, e.g.
  "Default · Review", instead of leaving Review unsaid.
- **The top of the panel is one row instead of two.** The connection status
  sits on the left, and the context reading is a small chip on the right with
  its own short meter, the percentage and this chat's credits ("7% · 0.02
  cr"). Past 80% the chip turns orange and says "full"; before anything is
  reported it shows a dash rather than a zero. Account credits and the
  renewal date moved off the row into the chip's tooltip and the details
  panel, which still opens on click. In a narrow sidebar the credits drop out
  first, and the status is never cut short. "Kiro is working…" is now
  "Working…".
- **Lines inside the menus no longer draw as dark grooves.** The separators
  and borders in the workflow and model menus, the instructions box and the
  usage panel used the sidebar's border colour, which themes such as Dark
  Modern make darker than the menu itself. They now use the colours VS Code's
  own menus use.
- **Opening a past chat shows that chat's real context usage and credits.**
  When a chat is reopened, Kiro reports a rough estimate of its context that
  can be half the real figure or less (4.88% for a chat that had reached
  9.06%, about 1% for one at 2.78%). The top bar now shows the figure Kiro
  saved after that chat's last reply, and neither the estimate nor opening the
  details panel replaces it until your next message brings a fresh reading.
  A figure from the chat you left no longer shows on the one you opened.
  Credits no longer restart from zero either: the top bar
  adds up the cost stored with each earlier reply, so a chat whose replies
  cost 0.39 and 0.2 shows 0.59. When an earlier reply has no recorded cost, or
  the saved chat has been trimmed, the total is left off rather than shown
  too low.
- **Starting a new chat from the history list unlocks the message box.** It
  could stay disabled for the new conversation until the panel was reopened.

- **A new chat on a fresh agent keeps its context reading.** Pressing "+"
  straight after Restart, or straight after opening the panel, reuses the empty
  session Kiro already made, and used to blank the chip's percentage until the
  first reply arrived. The figure Kiro reported for that session now stays.
- **The context chip has no border and no dropdown arrow.** The status row
  keeps its one divider and the chip sits on it unboxed; it still tints on
  hover, still opens the details panel, and past 80% the figure turns orange
  and says "full".

## 0.38.8

- **Restore a checkpoint from the message itself.** Hovering one of your
  earlier messages shows a restore icon just below it; clicking it keeps
  that question and answer and removes every later chat, after a confirmation
  that says how many. The text button that sat above the transcript is gone —
  it read as part of the conversation rather than as an action on it.
  `/rewind` in the message box still opens the picker. Restoring while Kiro is
  replying, or in a read-only chat, says why nothing happened instead of doing
  nothing.
- **A new chat no longer restarts Kiro.** Pressing "+" killed the kiro-cli
  process and started it again, so every new chat began with "Starting Kiro…":
  the message box was locked and a spinner sat below the empty-chat text for
  the seconds the relaunch took. A new conversation is now opened on the agent
  that is already running, which answers at once. The process is still
  restarted by the Restart command, and when "+" is pressed while a reply is
  in progress, because that reply would otherwise stream into the new chat.
  It is also restarted when anything Kiro reads at startup has changed since
  it started: the Command, Env, Args or Allow File Writes settings, the
  workspace folders, an update to kiro-cli, or a file under `.kiro/settings`,
  `.kiro/agents` or `.kiro/steering` in your home folder or the workspace. The
  output channel says which one.
- **The connecting spinner sits with the placeholder, not apart from it.**
  When Kiro really is starting on a blank chat, the "Ask Kiro about your code."
  text and the spinner centre together instead of splitting the panel between
  them.

## 0.38.7

- **"Reject all changes" on a live review no longer undoes the previous
  turn.** The turn-level undo set was never cleared when a new turn began,
  so rejecting one file mid-turn also restored every file the last turn had
  changed. A new message now drops that set, and the bar's undo answers only
  the review on screen when one is open.
- **A read-only chat stays read-only.** Any later "ready" status — opening the
  usage strip is enough — re-enabled the composer, and a reply then went to
  whichever session was live, which was a different conversation.
- **Reconnecting keeps the transcript on screen**, and a chat whose agent
  died resumes its own session rather than answering from a blank one.
- Opening a past chat is refused while a reply is running, instead of
  swallowing that turn's notifications and landing its ending in the new chat.
- The handshake has a timeout rather than hanging on "Starting Kiro…".
- Explain Selection waits for the panel to be listening instead of a fixed
  delay that could drop the message or start a new session over the turn.
- A session counts as spoken into once Kiro has taken the prompt, not before,
  so one Kiro refused is still tidied away; the tidy command runs with the
  same environment the agent does.
- Autopilot's hint says it approves every tool, not only edits. README
  brought back in line with the code on live reviews, the selection chip,
  the context panel, terminal access and slash commands.

## 0.38.6

- Fixed chats being copied into the next one after VS Code restarted or the
  window reloaded. The panel came back showing the last conversation, but the
  next message started a new Kiro conversation that had never seen it, and the
  old messages were saved again at the top of the new chat. The panel now
  reopens the chat it was showing, so Kiro picks up where it left off; if Kiro
  can no longer load it, the chat is marked read-only instead.
- Kiro no longer collects empty conversations. Opening the panel, starting a
  new chat and reopening an old one each used to leave an unused session on
  disk; a new chat now reuses one nothing was said into, reopening a chat no
  longer creates one, and any left over are handed back to Kiro with its own
  delete command. Sessions holding a conversation are never touched, and
  **Restart Kiro** still genuinely restarts the agent.

## 0.38.5

- Maintenance release: the automated build now runs on Node 24 and passes on
  GitHub's Windows runners. Nothing about how the extension behaves has changed.

## 0.38.4

- Prepared for the VS Code Marketplace: published under `moffycream`, with
  repository links pointing at `github.com/moffycream/kiro-chat`. The package
  no longer includes internal developer notes or leftover compiled files.
- New extension icon: a purple ghost on a dark tile.
- Renamed to **Kiro Agent Chat (Unofficial)**, extension ID
  `moffycream.kiro-agent-chat`. Settings and commands are unchanged.

## 0.38.3

- Fixed horizontal overflow in narrow chat sidebars when the credits/context
  label is long. The label now wraps to fit the panel, and the usage dropdown
  arrow stays visible.

## 0.38.2

- **Restore checkpoint** is available above the messages. Choose the last
  question and answer to keep: selecting **Chat 8** removes chats 9 and 10
  from the displayed conversation and Kiro's active context. The picker
  numbers each chat, previews its answer, and shows how many later chats
  will be removed. File edits stay unchanged.
- Restored chats save the restored session and trimmed transcript, so
  reopening them from history continues from the checkpoint. Later messages
  are also removed correctly when earlier messages are no longer stored locally.
- **The chat's credits now sit on the Context line**, as
  `7% · 13.8k of 256k · 0.02 credits`. 0.38.1 gave them a section of their
  own, which was the right scope and the wrong shape: a heading and a border
  around four words, directly above the section describing the same
  conversation. Both figures answer "how is this chat doing", so they share
  a line, and only the account keeps a section to itself.
- The heading wraps rather than truncating when the panel is narrow, so the
  credits are not the half that falls off the end.

## 0.38.1

- **"This chat" has moved out of the Account section of the usage panel.**
  It was the one row under that heading that was not about your account,
  sitting beside the plan total and the renewal date. It now has its own
  line at the top of the panel, where the conversation's own figures belong.
- **Fixed: the panel claimed your account usage had been fetched when it had
  not.** That row also set the flag meaning "an account report was read", so
  from the first turn of every chat the button offered to **Refresh**
  something never fetched, and **Check account usage** and "Not fetched
  yet." became unreachable. Harmless while the credit meter was never read;
  0.37.0 fixed that parser and this surfaced with it.

## 0.38.0

- **The line under each reply now names the model too**, like
  `claude-sonnet-4.5 · 0.06 credits`.
- It is the model that was **selected when you sent the turn**, captured
  then and stored with it — so changing the picker afterwards does not
  relabel replies that already ran on something else, and reopening the chat
  next month still shows what each turn used.
- **`auto` is shown as `auto`.** Kiro picks a model per task under `auto` and
  never reports which one it picked — measured by driving `kiro-cli acp`,
  where the metering notification carries the session, the context reading,
  the figure and a duration, and no model at all, with an explicit model set
  as well as under `auto`. Naming a specific model there would be inventing
  one.
- In a narrow panel the model name ellipsises and the credit figure never
  shrinks; the full name stays in the tooltip.

## 0.37.0

- **Fixed: the credit meter was never read at all.** `meteringUsage` is an
  array — `[{ value, unit: "credit" }]` — and it was being read as a plain
  number or as an object with the figure under one of five key names. An
  array is neither, so every reading Kiro sent was dropped at the door.
  Measured by driving `kiro-cli acp` directly; the payload is now a test
  fixture.
- **This also fixes the usage strip, which has never worked.** It has been
  saying "Kiro has not reported any credit use for this chat yet" for the
  life of every conversation — right about the reading, wrong about Kiro.
  Both the strip and the account panel now show the chat's spend.
- **What Kiro reports is the cost of one turn, not a running total.** Three
  turns of one session reported 0.0615, 0.0451 and 0.0427, each beside a
  duration for that turn alone. 0.36.0 assumed a total and subtracted; it
  now reads the figure directly, and the conversation's total is accumulated
  rather than expected. Read the other way round the strip would have
  counted *down* as a chat went on.
- A turn too cheap to round to two decimals now reads `<0.01 credits` rather
  than `0 credits` — a turn nobody was charged much for is not a free one.

## 0.36.1

- **Fixed: the cost of a turn often did not appear at all.** Kiro answering
  the prompt is not a promise that it has finished accounting for it — the
  metering notification is written separately, and for a short turn it
  regularly lands *after* the reply is complete. The subtraction was made
  only at the end of the turn, so it read zero, and a zero is deliberately
  not shown. A reading that comes in late is now still credited to the turn
  it belongs to, and the figure appears a moment after the reply.
- **The log now says which it was.** It only ever recorded a success, so
  "Kiro does not meter at all" and "Kiro metered a moment too late" looked
  identical from the one place there is to look. **Kiro Chat: Show Log** now
  prints both readings whenever there is no figure to show.

## 0.36.0

- **Each reply now says what it cost, under the bubble.** The strip at the
  top has always carried a running total for the chat, which answers how
  much the conversation has spent and not what the last answer cost — and
  the second question is the one that changes what you type next. Getting
  it out of the strip meant remembering what it said a minute ago. A small
  figure now sits under each reply: `0.42 credits`.
- It is the rise in Kiro's own running total across the turn, not an
  estimate. Where that cannot be relied on — the total went down, or did
  not move, or Kiro reported nothing — no figure is shown at all, because a
  credit number nobody can check is worse than none. In particular a turn
  Kiro did not meter is left blank rather than shown as `0 credits`.
- A turn that failed part of the way through still shows what it spent,
  which is the turn you most want the number for.
- The figure is stored with the turn, so it survives dragging the panel to
  another dock and reopening the chat from history.

## 0.35.0

- **Kiro's reasoning is one line again, with "Show more" at the end of it.** 0.34.0
  split it up and put each piece above the step it led to, which was true to
  the order Kiro sent but read badly: prose, row, prose, row, prose, five or
  six blocks each with a rule and a button of its own, and the list of steps
  stopped looking like a list. It is one block above the rows again, and now a
  single line — the opening of the reasoning, ellipsised, with the control on
  that same line at the right rather than on a row of its own underneath.
  Opening it shows the whole thing with the model's own paragraph breaks.
- Reopening a chat written by 0.34.0 joins the pieces it stored back into one
  block, so nothing written then is lost.

## 0.34.0

- **Kiro's reasoning now sits with the step it led to.** It was merged into one
  block above the rows, which threw away the only thing that made it worth
  reading: when Kiro thought it. A turn reads "thought, read the file, thought
  again, edited it" — flattened into one wall of prose over three rows, it left
  you to work out which sentence went with which step, so the answer to "why did
  it do that?" was in there somewhere and findable by nobody. The order was
  already in the stream; nothing rearranges it now. Each block is still clamped
  to three lines with a "Show more", so a talkative turn does not bury what it
  did. If Kiro happens to do all its thinking up front it looks exactly as it
  did before, which is the point — nothing is claimed about an ordering Kiro did
  not send.
- **The steps header says "Thinking…" again between steps.** It named the newest
  unfinished step and otherwise fell back to the last one, which went stale the
  moment reasoning could arrive after a step: "Reading Foo.js" sat there for ten
  seconds while Kiro worked out what to do about what it had read. A step that
  is genuinely running still wins.
- Reopening a chat puts the reasoning back beside the same steps. Chats stored
  by 0.33.2 and 0.33.3 still show theirs above the rows, where it was written.

## 0.33.3

- **Kiro's reasoning is clamped to three lines rather than six.** Six still
  spent most of a short panel on the model's working before anything it did
  about it was visible. "Show more" is unchanged and still opens the whole of
  it.

## 0.33.2

- **Kiro's reasoning is shown six lines at a time, with the rest behind a
  button.** A minute of thinking arrived as one unbroken block: it buried the
  tool rows under it and pushed the answer itself off the bottom of a panel
  three inches wide. "Show more" opens the whole of it and "Show less" puts it
  back, and the button appears only when there is actually more to see — a
  control that does nothing looks exactly like one that does. While the
  reasoning is still arriving the box follows the end of it, because a clamp
  frozen on the opening sentence for forty seconds says nothing is happening;
  once the turn is over it reads from the top again, as a record should.
  Reopening a chat rebuilds the same block, through the same builder, so a
  stored thought is not a wall of text nothing can shorten.

## 0.33.1

- **Fixed: the workflow and model pickers dropped their labels while the row
  was still a third empty.** They went at a panel width where neither had even
  begun to shorten — a sidebar at its usual width showed two anonymous square
  buttons. The cause was underneath: the row wraps onto a second line as its
  last resort, and flexbox breaks that line on each control's own content
  width, in preference to making anything narrower. Two named pickers are
  wide, so the row was ready to break well before it was full, and dropping
  the labels early was the only thing holding that off. The pickers are now
  sized from what the row has left rather than from where it would break, so
  they keep their names down to roughly a third narrower than before, shorten
  when they must, and share what is there — a short workflow name leaving its
  slack to a long model name instead of sitting in a box it does not fill. The
  gap before Send no longer competes for that space either; it takes what is
  left once the pickers have been sized.

## 0.33.0

- **Fixed: the workflow and model buttons ran out over the edge of the message
  box in a narrow panel.** Their wrappers shrank as the panel did; the buttons
  inside them did not, so the labels simply drew outside — and the ellipsis
  that was supposed to shorten them could never take effect, because the
  button it was in was never asked to be any smaller.
- **The pickers become icons when there is no room for a label.** A label
  shortened to "Def…" beside "Cla…" has given up its name while still spending
  the width of a word, so below a certain width the label goes and the button
  becomes square like the others in the row. What it was saying moves to the
  tooltip, which now names the workflow and the model rather than just naming
  the picker. Narrower still, the row breaks over two lines rather than
  shaving the controls past the point of being hittable.

- **The message box floats over the conversation.** It used to stand in a band
  of its own beneath the transcript, with a border ruling the panel into two
  sections — which in a sidebar three inches wide spends a lot of reading space
  on something that is mostly empty, and makes the box read as a separate tool
  rather than as the end of the conversation. The transcript now runs the full
  height of the panel and scrolls underneath, dissolving into the box rather
  than stopping dead against it. The empty space around the box belongs to the
  conversation too, so scrolling there moves the chat behind it.

- **A chat that Kiro refused to reopen now repairs itself.** Kiro records the
  process that owns a session in a lock file beside it and refuses to load one
  whose process is still running — but it checks only the process number, not
  the start time it stored alongside it. Windows reuses those numbers, so once
  an unrelated program inherited it the conversation was unreachable for good,
  and all it said was "Internal error". The panel now clears the leftover lock
  and opens the chat. It does so only where the evidence is positive — nothing
  is running under that number, or what is running is not Kiro, or it started
  after the lock was written — and a session genuinely open elsewhere is left
  alone. Whatever it decides is written to the **Kiro Chat** output channel.
- **Errors from Kiro say what went wrong.** A JSON-RPC failure carries a
  generic headline and the actual reason underneath it; only the headline was
  being shown, which is how a stale lock came to announce itself as "Internal
  error".

- **The message box and its controls are one box.** The attach button, the
  workflow and model pickers and Send used to sit on an unbordered row
  underneath the box rather than inside it, so they read as part of the panel
  rather than as part of the message you were writing — two edges at two
  widths across the foot of the panel. They are inside the border now, and
  clicking into the text or tabbing to a picker lights the same single edge,
  because being in either is the same thing: being in the composer.
- **The light that travels the border while a turn runs goes round all of
  it.** Same light, same colour, same reason — there is simply more box for it
  to go round now that the controls are inside.

- **Fixed: the workflow and model menus drifted over your text on a long
  message.** They opened a fixed distance up from the bottom of the panel,
  which was the right distance for a two-line box and the wrong one for
  anything taller. They now sit on top of the box whatever height it has
  grown to.

## 0.32.0

- **The panel shows what Kiro actually has in context.** Kiro's own `context`
  command reports a real breakdown, and the panel now draws it: how full the
  window is, how many tokens each part is using, and — for context files — the
  files by name, including ones Kiro looked for and did not find. That last
  one is usually the answer to "why did it ignore my instructions".
- **The usage panel lost its essay.** It used to derive four rows from a single
  percentage and sit them under two paragraphs explaining that the categories
  were unavailable and the numbers were estimates. They are available now, so
  the prose is gone; what is left of it is one line of advice, shown only when
  the context is over 80% full. The account half shows the plan, the credits
  and the renewal date as figures rather than reprinting Kiro's report.
- **The usage icon is gone from the title bar.** The strip inside the panel
  already shows a summary and opens the same thing, so the icon was a second
  control for one panel in a row of five. **Kiro Chat: Show Usage** still works
  from the command palette.

- **Fixed: a change accepted during the turn could not be undone with Ctrl+Z.**
  Reviews that open as the edit lands were leaving Kiro's own version of the
  file on disk while you read the diff, so accepting it had nothing left to
  write — and a file Kiro writes itself never reaches the editor's undo stack.
  The file is now put back before the diff opens, exactly as it always was for
  reviews at the end of a turn, so what you accept goes through the editor and
  Ctrl+Z takes it back.

- **A light travels the border of the message box while a turn is running.**
  From the moment you send until Kiro finishes, including the long silences
  while it is reading and editing files and nothing is being written. It is
  drawn in your theme's own focus colour — the light the box already wears
  when you click into it — and held under full strength, so it can be caught
  at the edge of vision and then ignored. It stops under **Reduce motion**,
  where the lit arc parks along the top edge instead of going round.
- **The permission and keep-or-undo cards moved out of the message box.** They
  keep their place between the conversation and the composer, but they are no
  longer inside its border — they ask about the turn that just ran, and sitting
  inside the box read as controls attached to the next message.
- **An answered permission takes one line.** The card used to keep every option
  on screen as a greyed-out button with the choice named underneath — three or
  four rows to record one word, in a panel three inches wide, and a single turn
  can ask several times. It now collapses to what was asked and what you chose.
  A refusal keeps its red so it can still be spotted at a glance.

## 0.31.0

- **Each file is reviewed as Kiro finishes editing it.** A turn that edited three
  files used to show nothing at all while it worked and then three diffs in a row,
  each about an edit made some time ago. The diff now opens as soon as the edit
  lands, so you watch the work one file at a time.
- **Kiro waits for your answer before starting the next edit.** Without that,
  reviewing as edits land would only be a change of timing — Kiro could still
  write a file whose diff was open, and every hunk you had already clicked would
  be refused.
- **A file edited twice in one turn shows its second diff against what you
  accepted**, not against the pre-turn file, so hunks you already agreed to are
  not proposed a second time.
- **A review opened while the turn is running leaves Kiro's version on disk**
  until you decide. Putting a file back under a running agent desynchronises it —
  its next edit looks for text that is no longer there. Rejecting still restores
  the original, at the moment you reject it.
- **New setting `kiroChat.reviewDuringTurn`**, on by default. Turn it off to
  review everything together at the end of the turn, as before.
- **Permission questions are asked one at a time.** Kiro can ask about two tools
  at once, and both cards used to appear together in the pinned bar — with the
  `1`–`9` shortcuts answering the newest one rather than the one you were
  reading. Questions are queued and put to you in turn, and a card says how many
  are waiting behind it. Stopping the turn drops the ones that were never shown.

## 0.30.7

- **Fixed repeated “Working” rows.** Tool notifications without a useful name or
  purpose no longer create empty placeholder steps. Updates to known steps retain
  their existing names and purpose while updating their status.
- **Older chats display cleanly too.** Reopening a saved chat hides empty “Working”
  placeholders without changing the saved conversation or hiding named steps.

## 0.30.6

- **Click an image to open it.** Image thumbnails in sent messages and image chips
  above the message box now open a larger viewer inside the chat panel.
- **Inspect screenshot details.** The viewer starts fitted to the available space.
  Choose **Actual size** to view the original dimensions and scroll, then **Fit to view**
  to fit it again.
- **Keyboard access.** Tab to an image and press Enter or Space to open it. Close the
  viewer with **Close**, Escape, or a click outside it; focus returns to the opener.

## 0.30.5

- **Session context details in the usage dropdown.** Click the usage strip above the
  conversation to see the current session's context percentage, model capacity, and used
  and remaining tokens. Token counts are estimates calculated from Kiro's reported
  percentage and model capacity; category totals and the compaction buffer are unavailable.
- **Guidance as context fills up.** At 80%, the meter turns amber and suggests considering
  a fresh session for a new task. At 95%, it recommends saving a summary before using **+**
  to start a new session. These are guidance thresholds, not automatic resets.
- **Unknown usage stays unknown.** A session with no reading shows "Context not reported"
  instead of an empty or inherited meter. Invalid readings are ignored, and the panel
  updates when Kiro reports new usage, including lower readings after compaction.
- **Account usage remains available separately.** Opening the strip shows session context
  immediately; **Check account usage** fetches the plan report underneath it.

## 0.30.4

- **Kiro's reasoning now has somewhere to go.** The extension has always translated Kiro's
  thinking-out-loud into a message for the panel, and the panel had no case for it — so every
  one of those went into the switch and vanished. It appears in the steps list now, above the
  tool rows, with the header reading "Thinking…" while the turn runs and "Thought in 4s"
  after. It is kept with the chat, so reopening one still shows the working.

  Nothing was actually being lost: measured against kiro-cli 2.20.2 on `claude-opus-4.7` with
  `/effort high`, against a puzzle written to force reasoning, 22 chunks of ordinary reply
  arrived and not one thought among them. But the words are in Kiro's own program file, so a
  future release could switch this on — and it would have switched on invisibly.

- **The both-halves check now covers every message, not just the slash commands.** That is
  the guard that would have found the above without a probe, and it is the third time this
  exact failure has been paid for: a message posted into a switch with no case for it is
  dropped in silence. Both directions are checked.

## 0.30.3

- **Fixed: invalid ARIA on the message box.** 0.30.2 put `aria-expanded` on the composer to
  report whether the command menu was open. A text box does not support that state — making
  it valid needs `role="combobox"` on the same element, which would have the message box
  announce as a picker, and lose "multi-line", for the entire session in exchange for the
  moment a menu is showing. That is the wrong trade for a box that is a message composer
  almost all the time.

  The attributes that are legal on a text box already carry the part that matters: which row
  is highlighted, and — by going away — that the list has closed.

## 0.30.2

Fixes found by reviewing 0.30.0 and 0.30.1 rather than by hitting them.

- **Fixed: a command could be fired mid-turn, and Kiro would refuse it.** Sending a message
  while Kiro is working has always been blocked, but the slash menu answered Enter itself
  and went straight to running the command — so with Send greyed out, Enter on the menu
  started something the panel already knew would fail. The menu no longer opens during a
  turn, and a `/help` card clicked mid-turn says "Kiro is still working on the last message"
  instead of going quiet.

- **Fixed: two commands in quick succession left one spinning forever.** The second
  command's card replaced the first as the one waiting for an answer, so when the first
  answered it appeared as a third card — the same command shown twice, one of them saying
  "Running…" for the rest of the session.

- **The command menu now reports itself to screen readers.** The arrow keys move a highlight
  while the cursor stays in the message box, which is a state nothing was announcing. The
  menu is a listbox, each row an option, and the message box points at the highlighted one.

  The mode and model menus deliberately declare no such role, and still must not: their
  reason is that it promises arrow-key navigation they do not implement and breaks Tab,
  which is how they are used. Every one of those facts is the other way round here.

- **Removed two functions nothing called.** `parseSlashInput` and `matchCommands` had tests
  pinning the rules for reading a typed command — but the code that actually runs is the
  composer's own pair, so those tests could have stayed green over a broken panel. Once the
  composer had to recognise `/quit` in order to explain it, the two copies disagreed while
  the tests still asserted they agreed. The rules are now tested where they run.

## 0.30.1

- **Fixed: `/help` was unreadable, and so was every other listing.** A command's answer is
  terminal output, not markdown. Kiro holds its two columns apart with runs of spaces, and
  the markdown renderer turned `/help` into 51 separate paragraphs — each with a margin
  between, and with HTML collapsing the spaces so every command name ran straight into its
  description. `/tools`, `/model`, `/agent` and `/context` all arrived the same way.

  Multi-line output now keeps the alignment Kiro wrote, in a box that scrolls on its own
  rather than making the whole conversation scroll sideways. One-line answers stay prose,
  because "Conversation too short to compact." is a sentence and reads worse in a monospace
  block.

- **`/help` now answers from Kiro's command list rather than its text dump.** Even with the
  alignment preserved, Kiro's `/help` is a 70-column table that needs sideways scrolling on
  every line of a sidebar. The same information arrives structured in the announcement the
  `/` menu is already built from, so the panel lays it out to fit: names in one column,
  descriptions wrapping in the next. Click a row to run it, exactly as in the menu.

  It also names the six commands that work in the Kiro CLI but not here, each with the
  reason, instead of leaving them silently missing from a list headed "available commands".

- **Fixed: typing a command the panel cannot run sent it to the model as a message.** The
  composer was only told about the commands it offers, so it did not recognise `/quit` at
  all — and an unrecognised slash falls through to the message path. The word "/quit" went to
  Kiro as a prompt nobody wrote, was charged for, and came back with a guess at what was
  meant. Since `/help` advertises those commands, it was the natural thing to try next.

  The composer is now told the whole list with what is runnable flagged, so it can answer
  "`/quit` closes the Kiro CLI, which this panel is talking to" instead of sending anything.

## 0.30.0

- **Slash commands.** Type `/` in the message box and Kiro's own commands appear —
  `/compact`, `/context`, `/usage`, `/tools`, `/mcp`, `/knowledge`, `/help` and the rest.
  Arrow keys move, Enter runs, Escape closes. A command that takes an argument is completed
  into the box instead of run, so the next keystroke is the argument.

  Kiro has had 25 of these all along and the panel could reach none of them. It turns out it
  was being *told*: `_kiro.dev/commands/available` arrives right after `session/new` carrying
  every command with its description, argument hint and subcommands, and the panel was
  dropping the notification on the floor. So the menu is not a list anyone typed here — it is
  Kiro's own list, and a command added by a future kiro-cli appears in it without a change to
  this extension.

  Measured by driving `kiro-cli acp` directly rather than read from documentation, which is
  also how the exclusions were decided. `/paste` reads a clipboard the CLI does not have
  behind a webview, `/voice` a microphone, `/reply` opens `$EDITOR`, and `/quit` would kill
  the process the panel is talking to; `/chat` is a second conversation store competing with
  the panel's own history. Those are left out, because a menu row that hangs is worse than
  one that is absent. `/stats` is runnable by typing it in full but not advertised, because
  Kiro marks it hidden.

  A leading slash is only treated as a command when the name is one Kiro actually has — so
  "/usr/bin/env is on my PATH" is still sent as the sentence it is, rather than eaten because
  of its first character.

- **`/rewind` — go back to an earlier turn.** It lists the turns in this conversation with
  what you asked and what came back; pick one and everything after it is dropped.

  Kiro does not truncate in place. It **forks**: a rewind writes a new conversation holding
  everything up to and including the turn you chose, and hands back its id. The panel follows
  it there, loads it, and repoints this chat's record at the new session — without that last
  part, reopening the chat later would have resumed the conversation you had just rewound out
  of. The transcript is trimmed to match, because messages Kiro has forgotten must not still
  be on screen offering to be discussed.

  Which turns survive was measured, not assumed: with three turns in the log, rewinding to
  the middle one forked a session still holding the first *and* the middle. The chosen turn
  is kept.

- **A command's answer is not a reply.** `/usage` returns a table and `/tools` a list; in an
  agent bubble either reads as something the model said, in a turn nobody started. Results
  get their own card, labelled with the command that produced them, and go into the chat's
  record — so reopening a chat shows that `/compact` was run rather than a gap where the
  conversation appears to shrink for no reason.

  What a command changed is then believed rather than ignored. `/clear` empties the
  transcript, because leaving the messages up would offer a conversation Kiro can no longer be
  asked about; `/model` updates the model button. A panel that goes on displaying the state a
  command just replaced is the same failure as a permission card claiming an answer nobody
  received.

- **Fixed: a test that guarded the keep-or-undo bar by searching the whole file.** It
  asserted `messagesEl.appendChild(card)` appeared nowhere in `chat.js` at all — a proxy for
  "the change bar is not in the transcript" that held only while the change bar was the only
  card in the panel. The first card that genuinely belongs in the transcript broke it, for a
  reason with nothing to do with what it was protecting. It now asks the question of
  `renderChangeBar` itself, and was confirmed by putting the original bug back and watching it
  fail.

## 0.29.0

- **The mode picker now shows what Kiro already knows about your project.** A new group,
  **What Kiro always knows**, lists the memory files being read and opens one for editing —
  **Add project memory** for this folder, **Add global memory** for all of them. Also on
  the Command Palette as *Kiro Chat: Edit Project Memory*.

  This adds no memory system, because Kiro CLI already has one and a second would pay for
  the same text twice — once in Kiro's context and again in ours. Measured against
  `kiro-cli acp` 2.20.2 rather than read from documentation: a fact placed in
  `.kiro/steering/*.md`, in `~/.kiro/steering/*.md`, or in `AGENTS.md` is answered with
  **zero tool calls**, which is what proves the text is already in the prompt rather than
  fetched on demand. The frontmatter turns out to be optional too — a bare `.md` in the
  steering folder is loaded — and editing a file mid-chat changes the *next* answer in the
  same session, so nothing here asks you to start a new one.

  The gap was never the feature. It was that nothing in the panel said these files existed.

- **Fixed: the local-memory row made an ordinary committable file.** The message
  handler read `scope === "global" ? "global" : "project"` — correct while there were two
  targets, silently wrong the moment there were three. `"private"` is not `"global"`, so it
  became `"project"`: the button created a plain `memory.md`, wrote no git rule, and produced
  exactly the file it had promised not to. The target is now validated against the three
  known names and an unrecognised one is refused rather than rounded, the way `gatesForMode`
  already refuses a mode it does not know.

  The old test asserted that a `case "openMemory"` existed. It did — and was wrong inside.
  Two tests replace it: every name the panel can offer must be one the extension accepts, and
  the handler must route through that check rather than narrowing by hand. Both were
  confirmed by putting the original bug back and watching them fail.

- **Instructions — how you always want Kiro to work, with no file anywhere.** A full-width
  box opened from the **Instructions** group in the mode menu. Whatever you write there is
  put in front of every message: "always reply in Bahasa Malaysia", "use tabs, never spaces", "write the
  test before the fix".

  This is a different thing from memory, and the difference is the point. A memory file
  holds *facts* Kiro should know, and lives on disk because that is the only thing Kiro
  reads. An instruction is a *directive* it should follow, and needs no file at all — the
  extension already puts instruction text in front of a message, which is exactly how the
  Spec and Bug Fix workflows work. This is the same mechanism with the user holding the pen,
  stored in `kiroChat.instructions`, so it syncs with Settings Sync and can be edited from
  the settings UI too.

  The block wraps the workflow block rather than splitting it: `applyChatMode`'s text ends
  "The user's request follows", and anything inserted between the two makes that untrue.
  Empty instructions add no block at all — an empty one is a line of prompt saying nothing,
  charged for on every turn.

  The menu row shows the instructions themselves — the first one as its label, the rest
  beneath. There is no "Your instructions" label above them: the group heading already says
  it, and repeating it spends the row’s most readable line saying nothing while the thing
  worth reading is pushed into small grey text. With nothing set the row reads **Add
  instructions**, an invitation rather than a statement, the way the memory rows do. It clips
  between instructions rather than mid-sentence, since a preview that stops half way is a
  preview of something you did not write.

  Unlike a memory file, which Kiro reads when it wants it, this rides in *every* message, so
  there is a 4000-character cap. Past it the
  count appears and turns red rather than the tail being dropped in silence.

  Saving posts and closes; the configuration watcher posts the text back. A box that kept
  what it had just sent would show instructions the settings do not hold if the write
  failed — the permission card's rule, applied to a textarea. Enter makes a new line, since
  this is a list typed over several lines and the composer's Enter-to-send habit would throw
  away the rest; Ctrl+Enter saves and Escape closes.

  Cancel is painted as a secondary button, which needed fixing: it was first given a class
  the stylesheet does not define, so the global `button` rule made it the same primary blue
  as Save — two identical buttons, one of which throws the edit away.

- **Removed the "Remember something…" row.** It appended a typed line to a memory file as a
  bullet, and answered the wrong question: what was wanted was a standing instruction, not a
  stored fact.

- **The three rows are named project, local and global.** Two of them sit in the same folder
  and differ only by file name, and they read as near-identical if the difference is buried
  mid-label — so the one that needs a qualifier carries it where it cannot be missed:
  **Add local memory (not committed)**. Global memory is not committed either, but for
  another reason entirely, so its row says *this machine only* rather than letting that
  qualifier imply it is.

- **Local memory, which stays in the folder but never gets committed.** A third
  row makes `.kiro/steering/memory.local.md` and adds it to `.git/info/exclude`. That file
  lives inside `.git`, which is never committed by definition — so unlike a `.gitignore`
  line, the rule itself never reaches anyone. In a shared repository you get team memory and
  your own notes side by side, and only one of them is everybody's.

  Verified against real repositories rather than reasoned about: the file sits in the
  steering folder where Kiro reads it, `git status` is clean, `git add .` cannot stage it,
  and `git ls-files` shows only the shared file.

  **The exclude entry is written before the file is opened.** The gap between creating it and
  hiding it is a gap in which `git add .` commits the thing the row promised to hold back.

  **The path comes from `git rev-parse --git-common-dir`, never from joining `.git` onto the
  workspace root.** In a worktree `.git` is a *file* holding a pointer, that directory does
  not exist, and the worktree's own gitdir has no `info/` at all — git reads the common
  directory's exclude. Measured: the naive path is absent in a worktree, so a hand-built one
  would fail there while working perfectly on the machine it was written on, and the file
  would silently stay committable.

  **The row asks git rather than assuming.** A file that is already tracked is not ignored by
  any rule, which is precisely the case where a reassuring label would be false, so
  `git check-ignore` decides between "not committed" and "git can see this". Where
  the folder is not a repository at all, it says so instead of claiming privacy there was
  never anything to protect.

- **Each file is its own row, with a × to remove it.** Removing asks first, names the full
  path, and sends the file to the recycle bin rather than unlinking it — a menu is a careless
  place, this row sits directly under rows that merely open a file, and "I meant the other
  `memory.md`" must not be answered with "it is gone". Both scopes can hold a file of that
  name, so every row says which chats it steers underneath it; two identical rows with a
  delete button each is a trap, not a list.

  The panel never strikes a row out on click. It asks, and redraws from what the extension
  reports — the confirmation can be cancelled and the delete can fail, and a row that
  announced its own removal would be claiming an outcome it cannot know. The same rule the
  permission card follows.

  A path arriving in a message is not a licence to delete a file, so the extension rebuilds
  the listing at the moment of the click and refuses anything that is not in it.

- **The rows report; they do not switch anything on.** They carry neither the selection
  highlight nor a drawn switch, because a memory row is an action and not a state — the row
  says which chats its file steers, and clicking opens it. Kiro is reading them either way.

- **`kiroChat.args` now reaches `kiro-cli`.** Its own documented example could not start
  Kiro: arguments were concatenated in front of the subcommand, and `--agent` is an option
  *of* `acp`.

  ```
  kiro-cli --agent my-agent acp
  error: unexpected argument '--agent' found
    tip: 'acp --agent' exists
  ```

  They now go after `acp`, where every option anybody would put there belongs — `--agent`,
  `--model`, `--effort`, `--trust-tools`, `-v`. What it takes to *reach* the binary still
  comes first, because the WSL route runs `wsl kiro-cli acp` and the name is an argument of
  `wsl`. This matters here because an agent config is the other route to memory: its
  `resources` list names files to load.

- **`AGENTS.md` is listed even though the button never creates one.** Kiro reads it, so a
  panel saying "None yet" beside a project that has one would be exactly the confusion this
  is meant to remove. New files are made in `.kiro/steering/`, which is unambiguously Kiro's;
  creating a root-level file somebody then commits is a larger side effect than a menu click
  implies.

- **Neither dropdown calls itself a listbox any more, because neither was one.** Both the
  workflow menu and the model menu declared `role="listbox"` while holding things a listbox
  may not contain: group headings, notes, switches, a memory row carrying two buttons — and,
  in the model menu, a footer with a **Check account usage** button buried inside it. A
  screen reader was told to expect a list of options and handed something else.

  The fix is *no* container role rather than a different one. `listbox`, `menu` and
  `radiogroup` all promise arrow-key navigation this does not implement, and declaring one
  puts a reader into a mode where Tab — the navigation that does work, since every row is a
  real `<button>` — stops working. A plain container of buttons announces each control
  correctly and keeps the keyboard behaviour the code actually has.

  A one-of row now says `aria-current="true"` instead of `role="option"` with
  `aria-selected`, which meant nothing outside the listbox that was never there. Toggles keep
  `role="switch"` and `aria-checked` — valid on a button, and `.menu-switch` is still painted
  from that same attribute, so what is announced and what is drawn cannot drift apart.
  Nothing changed visually.

- **The counts are read when the menu opens, not watched.** The global folder sits outside
  every workspace root, so a file watcher would keep one scope current and let the other go
  stale — and nothing on screen would say which was which.

## 0.28.0

- **The usage strip no longer shows one chat's credits against another.** Opening a past
  chat loaded that conversation but reset nothing, so the strip went on saying "2.47 credits
  this chat" — a claim about the chat in front of you, made about the one you just left. A
  past chat's own credits are not stored anywhere, so none is shown rather than a wrong one.

- **Starting a new chat no longer wipes your plan figures.** They describe your account, not
  the conversation, so `1234/5000 credits on Pro` survives pressing **+**; only the
  session's own numbers are cleared. The two kinds shared one bag with nothing marking which
  was which, so a reset could not tell them apart and took both.

- **Credit figures are formatted.** A plan total was concatenated straight in, so it could
  arrive as `1234.5678901234 credits on Pro` on a strip sized for a sidebar. Every figure is
  now at most two decimals, with no trailing zeros on a whole number.

- **The context bar empties between chats.** Its fill was only ever assigned, never reset,
  so a new conversation briefly showed the last one's fullness.

## 0.27.0

- **Manual, Review or Autopilot — in the mode picker, beside the workflow.** Choosing how
  closely you watch Kiro work belongs next to choosing how Kiro approaches the task; they are
  two halves of "how is this conversation running". The picker now holds three groups —
  the workflow, the supervision, and what rides along with each message — and the separate
  settings gear is gone.

  They stay separate groups rather than one list of eight, because they are independent:
  Spec with Autopilot and Spec with Manual are both sensible, and a flat list could not say
  that. Plan says outright that none of it applies to it, since Plan changes nothing. And
  because Manual and Autopilot change what happens to your files with nothing else on
  screen to say so, they ride on the button itself — `Default · Autopilot`. Review is the
  default and is not announced.

  The three modes:

  - **Manual** — ask before every edit, then show the diff.
  - **Review** *(default)* — make the edit, then show the diff to keep or undo.
  - **Autopilot** — edit freely. Nothing to approve, nothing to read.

  These were four booleans in the settings, and their names actively misled: turning
  `reviewFileWrites` off reads as turning safety off, when it only swaps which gate you get.
  The mode is worked out from those settings rather than stored beside them, so it cannot
  drift from what is actually configured — and a combination matching no mode is reported as
  exactly that rather than rounded to the nearest one.

  Manual is new. Asking before an edit *and* reviewing it afterwards used to be impossible,
  on the reasoning that it is the same question twice. It is not quite: Kiro CLI writes files
  itself, so the diff can only put one back after the fact, while the prompt is the only gate
  that stops a write reaching disk at all. Which of those matters is not something a rule
  should decide.

  The two message toggles are drawn switches. Every row changes because the setting changed,
  never because it was clicked, so a write that fails cannot leave one claiming
  otherwise; and editing any of it in the settings
  editor, the JSON, or another window updates the menu too. Picking a workflow closes the
  menu, since that is the whole errand; the other two groups leave it open, because they are
  things you might set two of.

- **Fixed the permission buttons turning into each other on hover.** `:hover` and `.primary`
  shared one rule, so putting the pointer on any option painted it as the recommended
  action — and because the destructive one was coloured only while *not* hovered, hovering
  **Reject** dropped its red and turned it primary blue. The most dangerous button in the
  panel looked recommended at the exact moment the pointer was on it.

  They now follow VS Code's own convention: a secondary button hovers to the secondary hover
  colour, the primary deepens, Reject stays red and gains a red border, and no button ever
  changes what it means. Keyboard focus is visible on its own, and the shortcut is drawn as a
  key rather than a number stuck to the label.

- **A permission card stays put while it waits for you.** It sat in the transcript, which
  scrolls — and scrolls exactly when it matters, because Kiro keeps streaming while the turn
  is blocked on your answer, so the question ends up somewhere above the fold. It now sits
  between the conversation and the message box, where the keep-or-undo bar sits and for the
  same reason. Once answered it moves into the conversation as a record of what was asked,
  and stops looking like a question still standing.

- **A permission card no longer reports an answer that reached nobody.** Clicking an option
  disabled the buttons and wrote "Selected: Allow" straight away, whatever became of the
  decision. If the request had already gone — the turn ended, was stopped, or errored — it
  was dropped in silence, leaving a card in the transcript claiming an approval Kiro never
  received. The click now says "Sending…", and the answer is written down only once the
  extension confirms it landed. A request that has gone says so instead.

- **Moving the chat panel no longer answers Kiro for you.** Dragging the view between the
  sidebar, the bottom panel and the secondary sidebar destroys and rebuilds the webview,
  and every pending permission was quietly cancelled on the way through — the action simply
  did not happen, and the panel that came back showed no sign there had been a question.
  The question is asked again on the other side.

  A panel closed for good is a different matter, and closing one looks exactly like moving
  one at the moment it happens — what tells them apart is that a move brings a panel back
  within milliseconds. So the answer waits half a minute before deciding: come back and the
  question is still there, stay away and it is cancelled, which is what used to happen
  immediately. The output log says when that happens, since by then there is no panel to
  say it in.

- **Stop cancels the questions the turn was asking, whichever Stop you use.** The button in
  the panel did; the `Kiro Chat: Stop` command did not, so stopping from the Command
  Palette left a card on screen answering to nobody.

- **The numbers on the options work.** They render as `1  Allow`, `2  Reject` — which reads
  as "press that key" — and nothing listened for them; with the message box focused,
  pressing `1` typed a `1`. They now answer the card whenever you are not part-way through
  writing something.

- **Permissions are kept in the chat's record.** They lived only on screen, so reopening a
  chat left no trace that Kiro had asked to do something, or what you said. The card comes
  back with your answer on it.

- **A refusal can no longer be styled as the recommended action**, if Kiro ever sends it
  first.

- **`kiroChat.autoApproveTools` writes what it approved to the output log.** It granted
  permissions silently, so with the setting on there was no record anywhere that anything
  had been approved.

## 0.26.0

- **Tables in a reply are rendered as tables.** There was no table support at all, so every
  row fell through to the paragraph branch: a table arrived as one line per row with a gap
  between each, and the `|---|---|` separator printed as literal dashes. Any "here is the
  mapping" answer — which is most long answers — came out as a wall of pipes. Alignment
  markers are honoured, short rows are padded rather than dropped, and the table scrolls
  inside its own box so a wide one does not drag the whole conversation sideways.

  Prose is not mistaken for a table: the separator row has to describe the same number of
  columns as the header, so a sentence containing a `|` above a `---` rule stays a
  sentence. Escaped pipes, optional outer pipes and over-long rows all follow GitHub's
  rules.

  A table is drawn the way a chat draws one — a rule under the header, hairlines between
  rows, rounded edge — rather than as a full bordered grid, which reads as a spreadsheet
  pasted into a conversation. Words are never broken, so an identifier stays whole rather
  than arriving as `SOURCE_NOT_REN` / `EWABLE`; a table asks for the width its own content
  needs, so a short one stays small and quiet and only a genuinely wide one scrolls.

- **Kiro's sentences no longer run into each other across a tool call.** Text said before a
  step and text said after it went into the same buffer with nothing between, so a reply
  read "…rather than guessing from names.I notice RENEWAL_WINDOW_CLOSED…" — no space, no
  break. A new step now ends the paragraph. Only a step being started counts; a status
  update for one already on screen arrives mid-sentence and is left alone.

- **Files you attach now stay attached.** The chip row was emptied after every message, so
  "add another file to the context" was true for exactly one turn: the second message
  carried strictly less than the first. Because the `◎` chip for the file you are looking
  at comes back on its own, the row still looked populated, and nothing anywhere said the
  rest had gone. Files and folders now stay until you remove them — with their ×, or with
  **Clear all**, which appears once there is more than one.

  An image is still consumed by the message it goes with. Its data rides in the prompt
  itself rather than as a link, so a sticky one would push megabytes through every turn for
  a picture Kiro has already been shown.

  Chips that have already gone cannot start a turn on their own: Enter on an empty box does
  nothing unless something on the row is new. "Look at these" with no words still works —
  once.

- **Kiro is no longer handed the same file as two different files.** The file you were
  looking at was listed by its absolute path under "Files to look at" and then again,
  relatively, by the selection block — `C:\kiro-chat\media\chat.js` and `media/chat.js`,
  two spellings that do not read as one file. The narrower mention wins now: whatever the
  selection block already names is not listed above it. The link Kiro opens the file by is
  untouched, so nothing it can act on was lost.

- **The tab that merely happens to be focused is no longer listed as a file you chose.** It
  sat among the attachments with nothing to tell it apart, so "update these files" quietly
  took in whatever was open. With `kiroChat.sendSelection` off it now gets its own line
  saying what it is; with the selection on, the selection block was already saying it.

- **Fixed a chip that promised something the panel had decided not to do.** Dismissing the
  `◎` chip with its × and then highlighting code in that same file made the file chip
  vanish behind the selection chip — whose tooltip read "Kiro gets `<file>` and the
  highlighted lines" while no link for the file was sent, and whose × was now off screen,
  so there was nothing left to put it right. A dismissed file keeps its own chip, and the
  selection chip's tooltip says which of the two situations you are in.

- **Fixed the "add it back" chip painting solid blue under the pointer.** `button:hover` is
  a type plus a pseudo-class and outranks any single class, so a button that only sets a
  background of its own is repainted the moment the pointer crosses it. The test that
  guards against this looked for `background: none`; this one says `background: transparent`
  and slipped past. A second test now reads the classes off every button `chat.js` builds
  and asks the question the right way round — it found a fifth candidate while being
  written, which turned out to be already handled.

## 0.25.1

- **A file Kiro only read no longer opens a review when something else changes it.** 0.25.0
  reviewed any snapshotted file that differed by the end of the turn, which was the right
  question for a file Kiro wrote and the wrong one for a file it merely read: a watcher, a
  formatter or a dev server rewriting one mid-turn opened a diff, and rejecting that diff
  would have clobbered a write Kiro never made.

  The snapshot is still taken either way — it costs one read, and a later unrecognised write
  to the same file needs a "before" that predates it. What a read no longer earns is the
  diff. The change is still reported in the keep-or-undo card, which is the gentler surface
  for "this changed, was that you?"; going quiet about it would be the original bug again.

- **`isReadOnlyTool` answers false for anything it does not recognise**, and that asymmetry
  is the whole design. An unknown tool is assumed to have written, so 0.25.0's fix for
  unreviewed edits is untouched — only a kind that positively cannot write (`read`,
  `search`, `grep`, `glob`, `list`, `fetch`, `think`) opts a file out. `execute`/`shell` are
  deliberately absent: a command can write anything, and `terminal: false` is not a proof.

## 0.25.0

- **An edit made by a tool the extension did not recognise no longer lands unreviewed.**
  `isWriteLikeTool` gated the pre-turn *snapshot*, not just the simulated result — so a tool
  shape it did not know, or a path it could not find, meant no baseline, no diff, no
  keep-or-undo card, and Kiro's edit simply appeared on disk with nothing said about it. An
  unreviewed edit is the one outcome nobody wants, and a heuristic was the only thing
  standing in its way.

  The heuristic is a hint now, the same demotion `DirectFileChange.expected` already went
  through. Every path any tool mentions gets a snapshot, whatever the tool is — reading a
  file is the strongest available signal that an edit is coming — and the end-of-turn pass
  reviews whatever actually differs from its snapshot. "Did this change?" needs no
  heuristic to answer correctly.

- **Paths are read from everywhere Kiro puts them.** Only `rawInput.path` was consulted.
  The payload captured from a real turn carries the path in `locations` *and* in
  `rawInput.operations[].path`, and in neither of the places the extractor looked — so the
  `operations` form, which the built-in edit tools use, was missed every time.

- **A file the user edits mid-turn is deliberately still not swept into a review.** A
  baseline exists for two reasons: a tool mentioned the file, or the user attached it. Only
  the first means Kiro was working on it, and only those are reviewed. A diff offering to
  undo the user's own typing would be worse than the gap it closed.

- Snapshots no longer throw. A directory, an unreadable path or something implausibly large
  comes back as "no baseline" rather than an exception — which, now that far more files are
  snapshotted, would otherwise have taken the whole keep-or-undo card down with it. Files
  over 10MB are skipped and logged.

## 0.24.0

- **The `@kiro` chat participant is gone.** It was a second way into the same Kiro session,
  aimed at VS Code's own chat box, and it was never documented in the README — so the only
  people who found it were the ones who went looking. Its real draw was that a file could
  be dragged onto the native chat box, which a webview can never accept: VS Code sets
  `pointer-events: none` on every webview for the duration of any drag.

  Attaching files is unaffected. The **+** button, **Kiro Chat: Add to Chat Context** in
  the Explorer's right-click menu, and pasting an image all work as before, and none of
  them depend on a drop landing. What goes is the ability to drag a file onto VS Code's
  chat box and have Kiro answer there.

  Removed with it: the `kiroChat.askInChat` command, `src/participant.ts`,
  `src/references.ts`, and the `TurnSink` plumbing in `KiroSession` — `sendTo`, the `sink`
  field, and the branch in every notification handler that asked whether the panel or the
  participant was the audience.

- **Two of 0.23.0's fixes are now moot, which is the better outcome.** The concurrency
  guard and the `turn_end` routing existed because one session had two front doors that
  were not aware of each other. With one door there is no such race to guard against. The
  busy check survives in a simpler form, because **Kiro Chat: Explain Selection** still
  reaches `send` without passing the webview's disabled Send button.

## 0.23.0

- **Asking a second question mid-turn no longer answers it into the wrong window.**
  `sendTo` guarded against a second turn on the session; `send` did not, and it is
  reachable without passing the panel's disabled Send button — **Kiro Chat: Explain
  Selection** goes straight to it. Right-clicking code while `@kiro` was answering in VS
  Code's own chat box put a second `session/prompt` on one session, and because the
  participant still owned the output, the panel's reply was streamed into *its* response
  instead. Both entry points now share one guard, which runs before the sink is claimed.
  A refused message is turned away before its bubble is posted, so the text stays in the
  box rather than vanishing into a transcript.
- **`turn_end` is routed the same way as everything else.** An `@kiro` turn finishing used
  to post a turn-ended message into the panel, which was not running it.
- **A long `@kiro` answer is no longer cut off after two minutes.** The idle timeout was
  armed once and never re-armed, making it a hard cap on the whole turn rather than a
  check for Kiro going quiet — so a multi-file edit was cancelled mid-sentence with
  nothing said about why. Every chunk of text and every tool step now pushes it back.
  Real silence still ends the turn.
- **Restarting the agent no longer leaves Kiro running.** When the CLI is a `.cmd` shim it
  runs through the shell, so the process being killed was `cmd.exe` and `kiro-cli` was its
  grandchild — it survived, still holding its session. Windows has no process group to
  signal, so the whole tree goes through `taskkill` now.
- **The review tab is closed wherever it is.** Pressing **Keep** on the chat bar while
  looking at another file left the `(Working Tree)` tab open and deleted the content behind
  it, so a stale, empty tab stayed until it was closed by hand. The chat bar exists so the
  diff does not have to be in front of you, which made this the ordinary path rather than
  an edge case.
- **The workspace boundary now checks where a path really leads.** It compared paths as
  written, which stops `../` but says nothing about a symlink or a junction *inside* the
  folder pointing out of it: that resolved to an in-workspace string and was allowed. Both
  sides are resolved before the containment test, with a file that does not exist yet
  handled through its nearest existing parent so creating one still works. A link that
  stays inside the workspace is unaffected.
- **Auto-approval takes the narrowest permission on offer.** Kiro sends `allow_once` and
  `allow_always` side by side and the first one won, so `kiroChat.autoApproveTools` could
  hand out a standing grant where a single-use one was available.
- The page's CSP nonce is generated with `crypto.randomBytes` rather than `Math.random`,
  which is seeded per process and recoverable from a few samples.
- Unterminated output from Kiro is capped instead of accumulating without limit. The check
  runs after complete messages have been dispatched, so a large write of real messages is
  never discarded.
- A tool step that arrives without a `toolCallId` keeps one id across its updates instead
  of taking a random one each time, which used to add a row to the steps list per
  notification.
- **The README said several things the code does not do.** Closing a review tab keeps the
  hunks you already accepted rather than rejecting everything; the CodeLens actions are
  **Accept** / **Reject** and not numbered "change N of M"; the sign-in command is
  `kiro-cli login`; images and past chats were still listed as unbuilt in a file with
  sections describing both. `kiroChat.attachActiveFile` was missing from the settings table.
- **`allowFileWrites` and Plan mode are described honestly.** Neither prevents a write:
  Kiro CLI makes its own edits, so the file is written and then restored from its pre-turn
  snapshot. That is invisible in the editor but not to a file watcher, a dev server or a
  build, and the setting used to promise a read-only chat.

## 0.22.2

- **A run of backticks inside a sentence no longer swallows the rest of the reply.** A
  code fence only opens a block at the start of a line — the renderer matched ``` anywhere,
  so a sentence like "uses longer fences (\`\`\`\`)", a shell snippet quoted mid-line, or
  any answer discussing markdown turned everything after it into one enormous code block.
  The more a reply talked about code, the more likely it was to be destroyed. Both the
  opening and closing fence are anchored to a line now.

  The unterminated case uses an end-of-*string* assertion rather than `$`, which under the
  multiline flag means end of line and would cut every block at its first newline — a
  streaming reply is unterminated for as long as it is arriving.

## 0.22.1

- **Windows line endings no longer break code blocks.** The fence pattern consumed the
  `\n` after the language but not `\r\n`, so the carriage return was captured as the first
  character of the code — and `<pre>` renders a lone `\r` as a break. Every snippet in a
  reply with CRLF endings came out with a blank line above and below it, and because the
  culprit was invisible whitespace there was nothing on screen to explain it. Line endings
  are normalised once before anything parses the text, which fixes fences, headings and
  lists together.
- A fence indented under a list no longer leaves its indent as a trailing line inside the
  code, and `` ```js `` followed by a space is recognised.

## 0.22.0

- **Kiro sends its updates under two method names, and one of them was being thrown away.**
  `session/update` carries `tool_call`, `tool_call_update` and every message chunk;
  `_kiro.dev/session/update` carries the `tool_call_chunk` — the first word that a step is
  starting. Only the unprefixed name was accepted, so every one of those was rejected
  before it reached the handler and merely written to the log as an unknown notification.
  That is exactly the window in which the panel has nothing to say but "Working…", and it
  is the longest-feeling part of a turn. Both spellings are accepted now, which is what
  `_kiro.dev/metadata` already did by naming both.

  Found by capturing a whole turn straight off `kiro-cli acp` and comparing the method
  names against what the extension accepts. `test/toolSteps.test.js` pins both spellings.

## 0.21.0

- **The log of what Kiro ran is always there, and folded.** The header is now revealed by
  the step itself rather than as a side effect of the clock starting — which did nothing
  once the clock was already running, so what guaranteed the log was visible was a call
  that had usually already happened. A step can no longer be recorded without somewhere to
  see it. It stays folded: the header names the step being run, and the rest is one click
  away. A list you open yourself stays open.
- **The composer row is compact**: 22px instead of 26, with smaller icons and tighter
  padding. One `:is()` rule hands that height to every control rather than a list naming
  each one — the old version only held the controls it happened to name, so one moved into
  a different wrapper would silently go back to sizing itself. Measured at editor font
  sizes 11, 13 and 16px: attach, workflow, model and send all 22px.

## 0.20.1

- **One shape for the steps header.** A turn that ran no steps had a second version of that
  line — the chevron slot standing empty, because there was nothing to unfold, sitting at a
  different indent from the ordinary one. Neither was wrong on its own; together they read
  as a mistake. That version is gone: a turn with no steps shows no header, so every header
  in the transcript looks the same.
- **Your bubble stops short of the left margin.** At the full width it was a paragraph
  again; the strip of ground down its left is what says somebody sent it. Long questions
  still get almost all the room.
- **The send arrow points straight right** — no tilt, no paper plane.

Also measured while checking the row: every control in it holds 26px at editor font sizes
from 11px to 18px.

## 0.20.0

- **You can watch Kiro work again.** The steps list is open while the turn is running and
  folds itself away when the turn ends — the actions were still being recorded, but behind
  a closed fold, which hid exactly the part that answers "what is it doing". Open or close
  it yourself at any point and that choice sticks for the rest of the turn.
- **Your question is a bubble on the right**, sized to what you typed and growing to the
  full width when it needs it. Both roles ran the full width before, which made a one-line
  question read as another paragraph of the conversation rather than as the thing that
  started the exchange.
- **More air between exchanges** than between a question and its own answer, so a long
  conversation reads as a stack rather than one undifferentiated column.
- **One bad notification no longer costs the rest of its batch.** Kiro often writes several
  notifications in a single stdio write, and a throw in any handler abandoned the loop that
  walks them — every message after it in that write was dropped silently, looking exactly
  like Kiro never having sent it. Each is now handled on its own and a failure is logged.

## 0.19.0

The row under the message box.

- **Everything in it is one height.** The controls were sized three different ways — the
  attach button by fixed pixels, the pickers by their own padding, Send by the global
  button padding — so nothing lined up. One `--control-h` now feeds all four.
- **Send and Stop are icons**: a paper plane and a square, both labelled for screen
  readers and both the same 26px square as the attach button. Send keeps the accent
  colour; it is the only thing in the row that has it.
- **The pickers lead with an icon instead of trailing a chevron.** The chevron said only
  "this opens" — which a click discovers anyway — while costing width in a panel that has
  none to spare, and it made the two pickers read as a pair of form fields rather than
  part of the same row of controls.

## 0.18.1

- **A finished turn reads as one sentence**: `Completed 2 steps in 7s`. While the turn is
  running the two halves stay separate — what it is doing on the left, the clock on the
  right — because those are two different things; once it is over it is a single fact, and
  splitting it left a label with a stray number after it. The "Worked for" wording is gone.
- **The ticks are gone from the step list.** A green ✓ beside every finished row was a
  column of decoration repeating what the header already said. The only step that gets a
  mark now is the one still running, and a failure is carried by the row's own colour.

## 0.18.0

Steps, measured against what kiro-cli 2.20.2 actually sends rather than guessed at.

- **The first notification for a step was being thrown away.** Kiro announces a step three
  times: `tool_call_chunk` the moment it decides to use a tool, then `tool_call` with a
  real title, then `tool_call_update` with the outcome. Only the last two were handled, so
  nothing appeared until Kiro had worked out what to call the step — the panel sat on
  "Working…" through the whole of that gap.
- **A step no longer shows up as `read`.** That first notification's title is only the
  tool's kind, so it now reads `Reading`, `Searching`, `Editing`, `Running` until the real
  title arrives and replaces it.
- **Each step says why Kiro is running it.** Kiro sends its own note — "Read package.json
  to get the version string." — which is the part worth unfolding the list for: the title
  says what, this says what for.
- **Steps are written to the log.** There was no record of them at all, so a turn that
  showed no steps could not be told from one that ran none. `Kiro Chat: Show Log` now has
  a `[tool]` line per update.

## 0.17.1

- **The sent message no longer names the same file twice.** A message sent with a
  highlight carried both `media/chat.js` and `media/chat.js:23-27` under it — the second
  says everything the first did. Only the range survives, named the way the chips are:
  the file's name, with the whole path in the tooltip. This is the same fix 0.15.1 made to
  the chip row above the box; the transcript had its own copy of the problem.
- **Code blocks take the editor's background.** `textCodeBlock` is a faint wash meant to
  sit inside prose, and against the sidebar it was nearly invisible — the block read as
  more paragraph. It is now the colour the code would have in a tab: clearly darker than
  the sidebar on a dark theme, clearly lighter on a light one.
- `Worked for 0s` no longer appears over a reply that came straight back. The line is
  worth a row only when the turn ran long enough to wonder about.
- **The working line says what Kiro is doing**, not just that it is doing something —
  `Reading src/kiroSession.ts`, `Searching for readUsage in src`, `Editing chat.js` — with
  the elapsed time beside it, updating as each step starts. It falls back to `Working…`
  before the first step, and becomes `3 steps` once the turn is over. The full list is
  still one click away on the same line, and still closed by default.

## 0.17.0

- **The turn shows its elapsed time, and the steps fold away.** One line — `Working… 14s`
  with a turning ring — sits where the answer will appear and keeps counting while the
  reply streams, which is the thing that tells a slow turn from a stuck one. The tool
  steps are behind it, closed; click to open them. When the turn ends the line becomes
  `3 steps · 14s`, still closed.
- **No ticks while the work is going on.** A column of them piling up beside steps still
  running was noise, and the row that matters is the one still going. The marks appear
  once the turn is over. A failure is always marked.
- **The blinking `▌` no longer stands in for a reply.** It appeared as soon as the first
  chunk arrived, even an empty one, so a turn that had not really started showed a bare
  cursor on an empty line. It waits for text now, and `Working…` holds the place.
- **Code blocks are syntax coloured, following your theme.** VS Code does not hand a
  webview the editor's TextMate token colours, so this cannot be identical to the editor.
  What it does expose is the theme's own colour keys for the same ideas, and comments,
  strings, numbers, keywords and function names are coloured from those — so the block
  moves with whatever theme you are running rather than fighting it. Light and dark both
  have sensible fallbacks for a theme that leaves a key undefined.
- **The copy button is smaller and has lost its border** — just the glyph, taking a ground
  only under the pointer.

## 0.16.0

The transcript.

- **The panel says when Kiro is working.** Between pressing Send and the first token —
  however long Kiro spends thinking and running tools — the transcript said nothing at
  all, so a slow turn was indistinguishable from a dead one. The only sign was the status
  dot at the very top of the panel, nowhere near where the answer appears. A "Working…"
  line now goes in the moment the message is sent, where the reply will land, and the
  reply replaces it.
- **Tool steps show their state.** "Reading chat.js — running" put the state in the same
  grey prose as the name, so a step still going looked like one that had finished. Each
  row now carries a turning ring, a green tick or a red cross. A reopened chat shows
  finished marks rather than spinning over a turn that ended last week.
- **Code blocks have a copy button.** It sits in the top-right of the block, appears on
  hover or keyboard focus, and turns into a green tick when the code is on the clipboard.
  Where a policy blocks the clipboard outright it selects the code instead and says to
  press Ctrl+C, rather than looking like a button that did nothing.
- **Your own message is a block now.** Both turns were plain full-width prose separated
  only by a small uppercase label, and the question was painted in the *muted* colour — so
  your own words were the faintest thing on screen and scrolling back through a long chat
  gave the eye nothing to catch on. The question sits on its own quiet surface at full
  contrast; the answer stays plain prose, which is what long text wants in a narrow
  column.
- The blinking cursor no longer appears on an empty reply, where it claimed a reply had
  started before the first token arrived. Both new animations stop entirely under
  `prefers-reduced-motion` — the words and marks carry the state without them.

## 0.15.1

- **The selection chip cannot be dismissed any more.** Its × switched off sending the
  highlighted code while the code stayed visibly highlighted in the editor — two places
  disagreeing about the same thing, with nothing on screen saying which was true. The chip
  reports the highlight now; clearing the highlight is what stops it being sent, which is
  the editor's job. `kiroChat.sendSelection` remains the switch for turning the whole
  behaviour off, and is now the only thing that decides it.
- **Chips show the file's name, not its path.** `media/chat.js:26-26` spent most of a
  narrow sidebar on a folder you are already working in; it reads `chat.js:26-26`, with
  the full path in the tooltip. Nothing sent to Kiro changes — it still gets the full path.
- **Chips got their hover back.** They were solid badge-grey blocks — colours meant for a
  count on a tab — with no state of their own, so a chip you can click to open a file
  looked exactly like one you cannot, and the × had only an opacity nudge to show it was
  live. Chips are now a bordered surface; the ones that open a file lift under the
  pointer, and the × is a real 18px target that turns red.

## 0.15.0

The chip row, and a review of what Kiro is actually sent.

- **One chip for a highlighted selection.** A selection always comes from the file you are
  looking at, so the row named the same file twice — `media/chat.js` beside
  `media/chat.js:26-26  1 line`. It is now just `⌗ media/chat.js:26-26`; the range already
  says how many lines it is. Switch the selection off and the file chip comes back, since
  then it is the only thing still being sent.

Three ways Kiro was being told the wrong thing, found by reviewing that path:

- **Selecting inside a diff sent a path that exists nowhere.** The change-review tab is a
  document like any other, so clicking in it — which is how its keyboard shortcuts are
  used — made it the active editor, and the next message told Kiro "I am looking at
  `/a1b2c3/chat.js (Working Tree)`". Selections are now only read from real files;
  git's read-only sides, search results and output panes are ignored for the same reason.
- **Selected code containing ``` escaped its own code block.** Markdown ends a fenced
  block at the first line with as many backticks as opened it, so highlighting a markdown
  file, a template literal or a docstring spilled the rest of the message out of the
  block — Kiro read the user's code as prose. The fence is now always longer than the
  longest run of backticks in the selection.
- **A selection cut at 12,000 characters claimed to be whole.** Kiro was told "lines 26 to
  480" over a block holding only the first part, so an answer about the end of the
  selection was about code it never saw. It now says how much it was given.

`buildBlocks` and the selection rules moved to `src/promptBlocks.ts`, free of `vscode` so
they can be tested directly. None of this had a test before.

## 0.14.2

- **Past chats no longer flash blue when you point at a row.** The row already tints on
  hover; the blue was the global button style leaking through on top of it. A row's
  clickable area is a `<button>`, and while it cancels the button background it could not
  cancel `button:hover` — a type plus a pseudo-class outranks a single class — so the
  whole row repainted in the primary colour under the pointer. The same leak was fixed on
  attachment chips, and a test now fails for any plain-looking button that cancels the
  background without also cancelling the hover.
- **The "Ask in VS Code Chat" button is gone from the title bar.** It opened VS Code's own
  chat with `@kiro` typed, which is the only box that accepts a dragged file — still there
  in the command palette, just no longer taking up a slot in the title bar.

## 0.14.1

- **The past-chats list is quieter.** The "New chat" button is gone — the title bar
  already has one, and a second competing with the rows was a duplicate. Deleting a chat
  no longer asks first; the `×` still stays hidden until you point at the row, so it is
  never under the cursor of someone aiming at the chat beside it.
- **The list is restyled.** The open chat was painting as a solid selection block, which
  repaints its preview line and timestamp in the selection foreground — the greys that
  make them read as secondary text had nothing to be muted against, so every row was one
  flat colour. It is now a soft tint with an accent bar down the left. Rows are rounded,
  hover fades in rather than snapping, the `×` is a proper icon button that turns red
  under the pointer, and the search box takes a single focus ring.

## 0.14.0

Past chats. Three of these lost or corrupted a chat outright.

- **Reopening a chat no longer binds it to the wrong conversation.** Opening a chat sent
  its stored transcript to the panel and *then* asked Kiro to load the session. The panel
  reported that transcript straight back, which beat the load every time, so the chat was
  re-saved carrying whichever session was still running — the previous chat's. Reopening
  it after that resumed the wrong conversation. The panel no longer reports back a
  transcript it was handed, and the session a chat belongs to is pinned before anything
  can be reported.
- **Reading a chat no longer moves it to Today.** The same round trip re-saved the record
  with the current time, so browsing the list quietly reordered it.
- **Two paths silently overwrote a chat.** "Try again" on the setup screen, and a panel
  rebuilt with nothing in it, both started a new conversation without putting the old one
  away or giving the new one its own id — so the new chat was written into the old chat's
  record and replaced it. All three ways of starting a chat now go through one place.
- **A long chat no longer renames itself.** Only the last 120 messages are stored, and the
  title was re-derived from those, so a chat renamed itself the moment its opening message
  dropped out of the window. A chat now keeps the name it has. Where the older messages
  really are gone, the chat says so instead of appearing to begin in the middle.
- **The chat limit is per folder.** One busy project used to evict a quiet one's history.
- **Saving is debounced.** Every message rewrote every stored chat, transcripts and all.

And the list itself:

- **Chats show their newest line**, because titles repeat — real chats open with "fix
  this" — and a column of identical rows cannot be read.
- **A search box** appears once there are more than five.
- **Deleting asks first.** It was one click, permanent, on rows that can look identical.
  The `×` also now stays out of the way until you point at the row or tab to it.
- **Escape leaves the list**, and there is a **New chat** button in it, so getting out
  does not mean hunting for the button in the title bar.
- **The keep-or-undo bar is cleared** when you open another chat. It used to stay pinned,
  offering to undo edits made in a conversation no longer on screen.

## 0.13.1

- **The review tab is named the way git names a diff**: `chat.js (Working Tree)` rather
  than `Review chat.js`. It follows the convention the editor already teaches instead of
  inventing one. Naming it this way means the tab no longer ends in the file's extension,
  so VS Code can no longer work out the language on its own — the review now takes the
  language from the real file and sets it explicitly, and the diff keeps its syntax
  highlighting.

## 0.13.0

- **Ctrl+Z now undoes a change you accepted.** Accepted content was written straight to
  disk, which the editor never sees: the document reloaded with no undo entry, so the
  change was effectively permanent and the chat's own undo was the only way back. Accepted
  content now goes through VS Code's own edit, so it lands on the file's undo stack like
  any edit you made yourself. Putting a file back after a rejection stays a plain disk
  write — that has to be exact, and saving it would run format-on-save.
- **The review tab is named apart from the file.** It was labelled exactly like the real
  file, so two identical-looking tabs sat side by side and it was easy to start typing in
  the wrong one. It now reads `Review chat.js`, keeping the extension so syntax
  highlighting still works.
- **Format-on-save no longer breaks a review.** Saving an accepted change runs your
  formatter, so what lands on disk is not byte for byte what was accepted. That looked
  like somebody else editing the file mid-review: every decision after the first was
  refused, and the review never finished. It now reads the file back and believes it.

## 0.12.1

- **A file you answered in the diff is no longer asked about again.** Deciding every hunk
  and then being asked "keep all changes or undo?" is the same question twice, and the
  second one cannot be answered without contradicting the first. The keep-or-undo card now
  only covers changes that never went through a review — where it is the only gate there
  is. This is the same one-gate rule that already stops an edit being approved before the
  diff is shown.
- **Walking the changes works like resolving a merge conflict.** Clicking the
  "Reviewing … — 2 changes left" line takes you to a change; clicking it again takes you to
  the next. The separate **Next change** button is gone — it was a third control competing
  with the two decisions next to it. `Alt+F5` / `Shift+Alt+F5` in the review editor and the
  links at the top of the diff are unchanged.

## 0.12.0

- **The keep-or-reject card is back.** The webview half of it had gone missing from
  `media/chat.js`, so the extension announced every open review and finished turn into
  nothing: no card appeared above the message box, and the only way to answer an edit was
  to find the diff tab yourself. The card is restored, and there are now tests that fail
  if the webview stops listening for `reviewActive` or `turnChanges`.
- **You can jump between the proposed changes.** A file with several edits meant scrolling
  and hunting for the next coloured line. There is now a **Next change** button on the card
  in the chat, **Next change** / **Previous change** links at the top of the diff, and
  `Alt+F5` / `Shift+Alt+F5` in the review editor. The walk wraps round at either end and
  only visits changes still waiting for a decision, so it empties out as you work through
  them.

## 0.11.3

- **Fixes the review getting stuck part-way through.** Accepting a change writes it to
  disk, which takes a moment, and a second click arriving before that finished was thrown
  away silently. The count stopped going down, the button appeared to do nothing, and
  because the last decision never registered the review never finished — leaving the chat
  bar reporting changes that were no longer there. Decisions now wait their turn instead
  of being discarded.

## 0.11.2

- **Fixes the inline diff not appearing at all.** The extension predicted what each of
  Kiro's edits should produce and abandoned the review unless the file matched that
  prediction exactly. The prediction drifts for entirely ordinary reasons — several edits
  to one file, or a replace it models differently from Kiro — and when it drifted you got
  "no longer matches Kiro's proposed edit, so it was left untouched" **and Kiro's edit
  stayed on disk unreviewed**, which is the one outcome the review exists to prevent. The
  review now always shows what is actually on disk against the file as it was before the
  turn. A mismatch is noted in the log instead of cancelling anything.
- **Closing the review tab no longer throws away changes you already accepted.** Accepting
  a hunk writes it immediately, but closing the tab afterwards rewrote the original over
  the whole file, silently undoing it. Closing now keeps every hunk you accepted and drops
  only the ones you never decided. Cancelling the turn still discards everything, since
  the whole run is being abandoned.

## 0.11.1

- **The keep-or-undo controls now sit just above the message box** instead of in the
  conversation, so they stay put while you scroll and while you read the diff in another tab.
- **They appear the moment the inline diff opens**, not after the turn finishes. You can
  decide each change in the diff, or take **Keep all changes** / **Reject all changes** from
  the chat without walking through every hunk. The bar counts down as you decide.
- Once the review is done it becomes the after-the-turn summary, listing what changed with
  **Undo all changes** still available.

## 0.11.0

- **The chat now asks whether to keep everything a turn changed.** When Kiro finishes
  editing, a card appears with **Keep all changes** and **Undo all changes**, listing the
  files it touched and marking each as created, changed or deleted. Undo puts every one of
  them back exactly as it was before the turn.
- The card only counts files that really changed. A review you rejected, or a file Kiro
  rewrote with what it already contained, is not offered — there would be nothing to undo.
- Undo disables itself while it runs, so it cannot be fired twice, and a new turn replaces
  the card instead of stacking another.

## 0.10.3

- **Fixes Accept and Reject doing nothing in 0.10.2.** Those buttons were drawn as inlay
  hints, which VS Code paints as chips but only makes clickable while a modifier key is
  held — so an ordinary click was ignored. They are ordinary clickable actions again,
  still labelled just **Accept** and **Reject** with no icons, and **Accept all** /
  **Reject all** at the top of the file.
- The numbered badge over every hunk stays gone.

## 0.10.2

- **The "Review change N of M" badge over every hunk is gone.** The Accept and Reject
  controls already say what the block is for.
- **Per-hunk actions are now buttons, labelled just Accept and Reject.** They were plain
  text links with icons and a numbered scope. They are drawn as chips at the end of the
  changed line, using VS Code's inlay hint styling, and respond to an ordinary click.
- Whole-file actions at the top are now **Accept all** and **Reject all**, without icons.

## 0.10.1

- **An edit now asks you once, at the moment you can answer.** Kiro editing a file used to
  need two approvals: a permission card asking "may I write this file?", and then the
  review diff asking "keep these changes?". The first was asked before there was anything
  to look at, so there was no way to answer it properly. Kiro now makes the edit and the
  diff is the only gate — the first thing you see is what actually changed.
- The permission card still appears whenever no diff is coming: with
  `kiroChat.reviewFileWrites` off, `kiroChat.allowFileWrites` off, or in the read-only
  **Plan** workflow. In those cases it is the only gate there is.
- Tools that are not edits are unaffected and still ask first.

## 0.10.0

- Review hunks now carry a theme-aware blue **Review change N of M** badge, and the
  CodeLens actions use stronger bracketed **Accept / Reject** labels with their shortcuts.
- The composer now offers **Default, Spec, Quick Spec, Bug Fix, and Plan** modes, including
  a description for each mode and persistence when the panel moves or reloads.
- The selected workflow is applied to every request. **Plan** is enforced as read-only:
  callback writes are refused and direct Kiro writes are restored automatically.

## 0.9.1

- **Nearby edits no longer collapse into one file-sized review action.** Every contiguous
  changed block is now its own selectable hunk, even when only one unchanged line separates
  it from the next edit.
- Per-hunk CodeLens actions are numbered, for example **Accept change 2 of 4**, so their
  exact scope is clear and distinct from the whole-file controls at the top.

## 0.9.0

- **Reviews now render directly in a source editor tab.** Original lines have a red
  background and proposed lines have a green background, using the active VS Code theme's
  diff colours.
- Every pending hunk has prominent CodeLens actions for **Accept this change** and
  **Reject this change**. `Alt+Enter` accepts the hunk under the cursor and
  `Shift+Alt+Enter` rejects it.
- Accepting writes that hunk immediately, removes its original red lines, and clears its
  decorations. Rejecting removes its proposed green lines and restores the original block.
  External file changes still abort the review instead of being overwritten.

## 0.8.0

- **Changed sections can now be accepted or rejected independently with obvious buttons.**
  The review opens as an editor tab with a separate diff card for every hunk and large
  **Accept this change / Reject this change** controls beside it.
- **Accept entire file / Reject entire file** remain available in a sticky toolbar, and
  progress shows how many changed sections are left to review. Closing the tab safely
  rejects the proposal.

## 0.7.0

- **Tool approval now happens inside the Kiro chat.** Permission requests render as an
  inline card with Kiro's available choices instead of opening a modal VS Code popup.
- **Change review now uses VS Code's native diff editor.** The proposed side shows
  **Accept File / Reject File** actions and **Accept Hunk / Reject Hunk** actions directly
  above each changed section. The separate line-checkbox review page has been removed.
- Closing the native diff still rejects undecided changes, and reviews remain serialised
  when Kiro edits several files.

## 0.6.2

- **Change review now works in multi-root workspaces.** Version 0.6.1 checked edits
  against only the first workspace folder, so a file in another open root was mistaken
  for an outside-workspace path and skipped. All open roots are now accepted while paths
  outside every root remain blocked.

## 0.6.1

- **Review now catches Kiro CLI 2.21's real edit path.** Kiro's built-in `FileWrite`
  tool edits the workspace directly instead of calling the ACP `fs/write_text_file`
  callback. The extension now captures those tools too, restores each file to its
  pre-turn contents, and opens the same file/hunk/line review before unlocking chat.
- Cancelling a turn restores any direct edits it already made. With file writing turned
  off, direct Kiro edits are also restored instead of bypassing the read-only setting.

## 0.6.0

- **Review Kiro's edits before they touch disk.** Every proposed file write now opens a
  diff with Apply and Reject controls. Changed lines are checked individually, each diff
  hunk has a master checkbox, and you can still apply or reject the whole file at once.
- Closing a review rejects the write. If the file changes in the editor while its review
  is open, the extension refuses to overwrite the newer version.
- Review is on by default. Turn off `kiroChat.reviewFileWrites` to keep the earlier
  immediate-write behaviour, or turn off `kiroChat.allowFileWrites` for read-only chat.

## 0.5.4

- **The drop area is the whole panel, and now looks like it.** It always was — the
  handlers sit on the panel, not on the message box — but the hint said "drop on the box
  below" and the marker was a small label floating near it, so there was no way to know.
  Dragging over the panel now outlines the whole thing and says "Drop anywhere here to
  attach". Dropping on the transcript, or on the status line at the very top, attaches
  just the same.

## 0.5.3

- **You can drop files straight onto the chat panel — hold Shift while you drag.**
  VS Code makes every webview non-interactive during a drag so it can track the drag for
  its own drop targets, but it deliberately stops doing that while Shift is held. Holding
  Shift hands the drop to the panel, which has been ready to receive it since 0.4.7.
  Drop anywhere on the panel; the file attaches and shows as a chip.
- The **Drop files** row is gone for good. Shift-dragging onto the panel replaces it.
- The panel now says how, since a modifier key is not something anyone would guess.

## 0.5.2

- A new **Ask in VS Code Chat** button at the top of the panel opens the chat box with
  `@kiro` already typed. That is the box you can drag files onto — the chat panel itself
  is a webview, and VS Code makes every webview non-interactive for as long as a drag is
  in progress, so a drop can never land on it, anywhere on it.
- The log now says outright when `@kiro` has registered, so "the participant is missing"
  and "you dropped on the wrong thing" can be told apart.

## 0.5.1

- **The Drop files row is gone.** Dragging a file onto `@kiro` in VS Code's own chat box
  does the same job without taking up space in the sidebar.
- **The file you are looking at is no longer offered twice.** Attach a file — by dragging
  it in, with **+**, or from the Explorer — then open that same file, and the chip row
  showed it once as the attachment and again as "the file you are looking at". Only one
  was ever sent, so the second chip claimed something that did not happen. The same goes
  for highlighting code in a file that is already attached: you get the file once and the
  highlighted lines once. Attaching a *different* file still leaves the focused-file chip
  alone.

## 0.5.0

- **Kiro is now in VS Code's own chat box as `@kiro`** — and there, dragging a file in
  works, because that box is part of VS Code rather than a page inside it. Attach files by
  dragging them from the Explorer, by `#`-mentioning them, or with the paperclip; they
  reach Kiro as files it can open, and are echoed back so you can see what went with your
  question. Selected ranges carry their line numbers.
- This is why dropping onto the chat panel could never work: VS Code sets
  `pointer-events: none` on every webview for as long as any drag is in progress, so the
  panel never sees the drop at all. Nothing the panel does can change that; the native
  chat box is not a webview and is not affected.
- **Both boxes share one conversation.** `@kiro` and the panel talk to the same Kiro
  session, so credits, context and memory stay in one place rather than two agents running
  side by side. Asking in one while the other is mid-reply says so rather than tangling
  the two.
- Answers stream in as they arrive, tools show as progress, and stopping the reply in the
  chat box stops Kiro.
- The panel keeps everything it had — model picker with credit rates, usage, past chats,
  the focused-file chip. Nothing was removed.

## 0.4.9

- **Fixes a bad regression in 0.4.8.** Adding the drop target could fail on start —
  VS Code only picks up a new view after a full restart, so a window that had merely been
  reloaded rejected it with "No view is registered". Everything was registered as one
  statement, and the arguments to it are all evaluated before it runs, so that one failure
  meant every command after it was never registered: the panel appeared but **New
  Session**, **Restart Agent**, **Past Chats**, **Show Usage** and `Ctrl+Alt+K` all did
  nothing. The drop target is now registered on its own and cannot take anything with it.
- If it still cannot register, the panel says so in **Kiro Chat: Show Log** and everything
  else carries on working — only dragging files in is unavailable until VS Code is closed
  and opened again.

## 0.4.8

- **Dragging files from the Explorer works.** It could never work on the chat panel
  itself. VS Code makes every webview non-interactive for the duration of any drag
  anywhere in the window — it sets `pointer-events: none` on the panel the moment a drag
  starts — so no drop event ever reached it, whatever the panel did about it. There is now
  a **Drop files** row under the chat which accepts the drag instead.
- What you drop is attached to your next message and appears as a chip above the message
  box, the same as anything you attach with **+**. The row sits collapsed under the chat
  and can stay that way.
- The **+** button and the Explorer right-click **Add to Chat Context** work as before.

## 0.4.7

- **Dragging files onto the panel is more likely to work, and says so when it does
  not.** A dragged file is offered under several format names at once, and which ones are
  filled in depends on where the drag came from — the panel read one of them and gave up
  quietly if it was empty. It now reads every format, unpacks all the shapes they arrive
  in, and drops the same file only once when two formats describe it.
- Dropped files appear as chips above the message box, alongside the file you are looking
  at, and a reference is written into your message as before.
- **Dragging a picture in from outside VS Code** — Windows Explorer, a browser — now
  attaches it as an image, the same as pasting a screenshot.
- If a drop is not understood, **Kiro Chat: Show Log** now records which formats the drag
  actually offered. A drop that reached the panel and one that never arrived used to look
  identical; they no longer do.

## 0.4.6

- **The file you are looking at goes with your message**, the way Copilot Chat does it. It
  shows as a chip above the message box and is attached, so Kiro can open it rather than
  just being told its name. Before this, a file with nothing selected was mentioned in the
  prompt as "I am looking at …" and never attached — Kiro knew the filename and could not
  read it, and nothing on screen said so or let you stop it.
- Click the chip's **×** to leave the file out. That means "not this file": switching to a
  different file brings it back, but moving around inside the same one does not. Switch it
  off for good with the new **Kiro Chat: Attach Active File** setting.
- If you have already attached the same file with **+**, it is not attached twice.
- Highlighted code still shows as its own chip alongside, so Kiro gets the file to read and
  the exact lines you meant.
- **`kiroChat.sendSelection` now works.** It was offered in settings but nothing in the
  code ever read it, so turning it off did nothing. There is now a check that every setting
  the extension advertises is actually used.

## 0.4.5

- **Reopening a past chat no longer wipes the model credit rates.** Reopening rebuilt the
  model list from what Kiro sends back when it loads a conversation — and that list, like
  the one for a new session, carries no rate. The rates come from Kiro's separate `model`
  command, which was only being asked for when connecting, so after reopening a chat every
  model showed a blank rate for the rest of the session. It is now asked for again.

## 0.4.4

- **Usage opens as a dropdown instead of landing in your conversation.** The account
  report used to be posted into the chat as messages, which shoved the transcript around
  — and, because it went through the same path as a real message, it was saved into your
  chat history as though you had asked for it there. It is now a panel under the credits
  strip: click the strip, or the graph icon at the top of the panel, and click again to
  close it. Clicking elsewhere or pressing Escape closes it too. Reopening shows what was
  already fetched rather than asking Kiro again; **Refresh** asks for fresh figures.
- The credits strip now shows a caret, so it looks like the button it has become.

## 0.4.3

- **Past chats.** The clock icon at the top of the panel lists the conversations you have
  had in this folder, grouped by Today, Yesterday and then by date. Click one to reopen
  it, or the **×** to forget it. Starting a new chat with **+** used to throw the old one
  away; it is now kept.
- Reopening a chat genuinely continues it. Kiro is asked to load the session back, so it
  has the conversation in mind and you can carry on talking rather than reading a
  transcript. Chats are listed per folder, because Kiro ties a conversation to the folder
  it happened in. If Kiro cannot take a conversation back, the chat still opens so you can
  read it, and the message box says it is read-only instead of quietly starting a
  different conversation when you reply.
- History starts empty: chats are recorded as you talk, so conversations from before this
  version are not in the list.
- **Attached images show the picture.** They were listed by filename, because the image
  data was being stripped before the panel ever saw it. Screenshots now appear as
  thumbnails, both on the chip above the message box and in the message once sent. Very
  large images still show as a filename rather than being pushed through as a thumbnail.

## 0.4.2

- **Restarting the agent no longer tells you to sign in again.** Every failure between
  starting Kiro and getting a session — a slow start, a dropped pipe, a missing session id
  — was reported as "you are not signed in", which on a restart is almost always wrong,
  since you were chatting seconds earlier. The real error is now shown, and only a genuine
  login problem sends you to sign in.
- A restart shows **Connecting to Kiro…** in the panel rather than looking like nothing is
  happening. It also retries quietly a few times first, so a temporary failure fixes itself
  without showing you anything.
- **Stop** no longer appears while Kiro is merely starting up, when there is no reply to
  stop.
- **The setup screen sets itself up.** If Kiro's command line tool is not installed, the
  panel now watches for it appearing and connects on its own — the steps tick over as it
  happens and the panel turns into a chat without you clicking anything. Clicking
  **Install Kiro** still only types the command into PowerShell for you to run; nothing
  runs behind your back. There is a **Copy the install command** link if you would rather
  do it yourself.
- The message box is disabled while setup is on screen. You could previously type a
  question and press Send into a Kiro that was not running, and nothing said why.
- **The panel is one column, top to bottom.** Your messages were right-aligned bubbles,
  which gave the transcript two things to follow at once and felt cramped in a narrow
  sidebar. Both you and Kiro now run the full width with a small label above, so the eye
  travels straight down. Fewer borders and boxes throughout.

## 0.4.1

- Fixed the panel painting things that were meant to be hidden. The attach menu, the
  "Drop to add as context" overlay, the usage strip and the attachment chip row were all
  stuck on screen permanently, because the stylesheet outranked the `hidden` attribute.
- The attach menu now opens above the **+** button instead of floating over the message
  box, and the model list stays inside the panel on a narrow sidebar.
- **Usage** works. The request was malformed — Kiro wanted the command as a tagged object
  and got the string `"/usage"`, so it rejected every attempt and the panel answered
  "Kiro would not report account usage here" every single time. It now sends the shape
  Kiro accepts and shows your real plan: name, credits used against your limit, renewal
  date, and whether overages are on. Those figures stay on the usage strip and under the
  model list afterwards.
- **Model credit rates now appear.** The model list Kiro sends with a new session carries
  no rate at all, which is why the column was always empty. The rates come from Kiro's
  `model` command instead, which the panel now asks for on connecting — so every model
  shows what it costs, like `2.2x`, along with its context window.
- The model list has a credits footer, so what this chat has cost, and what your plan has
  left, is visible from the place you pick a model.
- Credits and the context meter are read from ordinary session updates as well as from
  the metadata notification, so the strip fills in instead of staying blank.
- Kiro Chat now finds the Windows CLI at `%LOCALAPPDATA%\Kiro-Cli\`, where the current
  installer puts it, instead of relying on it being on your PATH.
- Windows: pointing `kiroChat.command` at a `.cmd` or `.bat` shim failed with a bare
  "spawn EINVAL" and the sign-in screen, because Node will not launch one directly any
  more. Those now start through the shell, quoted, so a path with spaces works too.
- Windows: no console window flashes up when the agent starts.
- Windows: with no folder open, Kiro was started in whatever directory VS Code itself was
  launched from — usually its own install folder — and file access was fenced to that.
  It now falls back to your home directory. The old fallback read `HOME`, which Windows
  does not set.
- Pressing Enter while Kiro was working started a second turn on top of the first. It no
  longer does.
- Long replies no longer flicker: the transcript repaints once per frame rather than once
  per streamed chunk.
- A code block opened part-way through a sentence rendered as raw placeholder text.

## 0.4.0

- Opening the panel now gives you a connected, empty chat straight away, instead of sitting
  at "Not connected" until you typed something.
- The panel can be moved. Drag its icon to the bottom panel or the secondary sidebar on the
  right, or run **Kiro Chat: Move Panel**. Your conversation survives the move.
- Dropping a file or folder now writes a reference into the message box at your cursor, so
  the text says what you mean, for example `explain @src/api/routes.ts`. The message box
  highlights as the drop target while you drag.

## 0.3.0

- The model list now shows each model's description, with its credit rate on the right.
  The rate appears only when Kiro reports one, never a guess.
- A usage strip shows credits spent in this chat and how full the context is, turning
  amber past 80%. The **Usage** button asks Kiro for your account picture.
- Paste a screenshot straight into the message box, or attach an image file.
- The code you highlight now shows as a live chip above the text box, with the file and
  line numbers, and goes with your message. Click the chip to leave it out.
- Attach files and folders with the **+** button, or right-click them in the Explorer and
  choose **Add to Chat Context**.
- Drag files and folders from the Explorer straight onto the panel.

## 0.2.0

- Pick your model from a dropdown at the bottom of the chat panel, or with
  **Kiro Chat: Change Model**. The list comes from your own Kiro account, and your choice
  is remembered.
- A guided setup screen now appears when Kiro is not installed or you are not signed in,
  with buttons that open a terminal with the right command already typed.
- Finds Kiro on Windows automatically, including the native install at
  `C:\Program Files\Kiro-Cli\` and installs that live inside WSL.
- Upgrading now keeps all your settings, and tells you what changed.
- If your saved path to Kiro stops working, the extension falls back to searching for it
  instead of just failing.
- Requests can no longer hang forever. A stale session used to freeze the panel with no
  error at all.

## 0.1.0

- First version. Chat sidebar, streaming replies, your open file and selection sent as
  context, explain-selection from the editor right-click menu.
