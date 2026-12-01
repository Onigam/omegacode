# Omega Code — UI/UX spec (alpha)

For the frontend engineer. One design, no options. Every custom property named here exists in `apps/desktop/src/renderer/src/styles/tokens.css`; use its Tailwind utility, never a raw colour or size.

## 1. Principles

1. **The answer is the content; the work is a receipt.** A finished turn is: user message, one collapsed work line, answer.
2. **What needs you is never collapsed and never modal.** Approvals and errors render in full, in a fixed place, and never take focus from the composer.
3. **Status is readable without opening anything.** Each thread's state is a shape plus a colour in the sidebar; `⌘J` jumps to the next one that needs you.
4. **Keyboard first, mouse equal.** Every action shows its shortcut. Granting the agent permission always requires `⌘`; no bare key approves.
5. **The diff is one action away** — from the turn footer, an edit row, or `⌥⌘1`.
6. **Say what leaves the machine.** The app sends nothing; agent network activity is marked `↗`; the privacy indicator is always visible.
7. **Native and quiet.** System fonts, 13px chrome, one accent. Colour means state, motion means cause.

## 2. Layout

Window: default 1280×800, minimum 960×600; `titleBarStyle: 'hiddenInset'`, `trafficLightPosition: { x: 16, y: 16 }`, `vibrancy: 'sidebar'`.

```
┌ sidebar 264 ──────────┬ thread (flexible, min 440) ────────────────────────┬ inspector 420 ──────────────┐
│ ● ● ●            ✎  ◧ │ Fix flaky auth test  api · main    Sonnet · Ask  ◨ │ Changes 3 · Terminal · Plan │ 44px
├───────────────────────┼────────────────────────────────────────────────────┼─────────────────────────────┤
│ ⌕ Filter threads      │                                                    │ Working tree · main         │
│ ◆ 1    ◌ 2    ● 1     │     ┌ timeline column, max 760 ┐                   │ M src/auth.ts  +30 −5       │
│ ▾ api                 │     │ user message             │                   │ A src/retry.ts +12          │
│   ◆ Fix flaky auth…   │     │ ▸ 14 steps · edited 3 …  │                   │ ─────────────────────────── │
│   ◌ Add rate limit    │     │ answer                   │                   │ @@ -12,7 +12,9 @@           │
│   ● Upgrade deps   2h │     │ 1m 12s · 18.4k · 3 files │                   │ - old line                  │
│ ▸ web               ◌ │     └──────────────────────────┘                   │ + new line                  │
│                       │     [ approval bar ]                               │                             │
│                       │     [ queued message ]                             │                             │
│ ⛨ Local only        ⚙ │     [ composer ]                                   │                             │
└───────────────────────┴────────────────────────────────────────────────────┴─────────────────────────────┘
```

| Element                                  | Size                                                                                                                                                                                        |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Title row, thread header, inspector tabs | `--titlebar-height` (44px); drag region, controls `no-drag`                                                                                                                                 |
| Sidebar                                  | `--sidebar-width` 264px, resizable `--sidebar-min-width`–`--sidebar-max-width` (220–360); top-left `--traffic-light-inset` (76px) kept clear                                                |
| Inspector                                | `--inspector-width` 420px, from `--inspector-min-width` (340px) to 60% of the window                                                                                                        |
| Timeline column                          | max `--timeline-max-width` (760px), centred, side padding `--timeline-gutter` (24px), never below `--timeline-min-width` (440px)                                                            |
| Rows                                     | sidebar, palette `--row-height` (28px); tool steps, file rows `--row-height-compact` (26px)                                                                                                 |
| Controls                                 | `--control-height` (28px); in-row icon buttons `--control-height-sm` (24px); icons `--icon-size` (16px), `--icon-size-sm` (14px) in compact rows; status glyphs `--status-glyph-size` (8px) |
| Spacing                                  | 24px between turns, 12px between blocks, 8px sidebar inset, 16px under the composer                                                                                                         |

If both panels would squeeze the thread below 440px, the sidebar collapses and `⌘B` shows it as an overlay. Resize handles: 6px hit area on a 1px `--line`.

Surfaces: timeline `--surface-0`; inspector, user messages, code blocks `--surface-1`; inline code, inputs `--surface-2`; sidebar `--surface-sidebar` (translucent over vibrancy); popovers `--surface-overlay` + `--elevation-2`; palette and settings `--surface-overlay` + `--elevation-3`.

## 3. Sidebar

- **Title row**: traffic lights; New thread (`⌘N`) and Collapse (`⌘B`) at the right.
- **Filter** (`⌥⌘F`): placeholder `Filter threads`; matches titles and project names; `Esc` clears.
- **Attention strip** (28px, always present): toggle chips `◆ Needs you n`, `◌ Running n`, `● Unread n`. A chip filters the list. Zero counts use `--fg-disabled` and are inert. Below 250px the labels drop.
- **Projects**: one group per local folder. Header: chevron, folder name; on hover or focus `+` (new thread here) and `…` (Reveal in Finder, Remove). A collapsed project shows its most urgent child glyph.
- **Threads**: by last activity, six per project, then `Show n more`. Row: 16px status slot, title, relative time (`2m`, `3h`, `Tue`). `…` on hover: Rename, Delete. Selected: `--surface-selected`, `--corner-sm`.
- **Footer** (36px): privacy indicator left, Settings (`⌘,`) right.

| State          | Glyph               | Token               | Row                                     |
| -------------- | ------------------- | ------------------- | --------------------------------------- |
| Idle           | none                | —                   | —                                       |
| Running        | 270° ring, rotating | `--status-running`  | time hidden                             |
| Needs approval | diamond             | `--status-approval` | time becomes `Needs you` in `--warning` |
| Done, unread   | circle              | `--status-unread`   | title `--weight-semibold` until viewed  |
| Error          | triangle            | `--status-error`    | time becomes `Error` in `--danger`      |

Sidebar text uses only `--fg` and `--fg-muted`, because the surface is translucent.

**Privacy indicator**: shield icon + `Local only` (plus `· agent API calls only` when it fits). Opens a popover (`--popover-width`):

> **Local only** — Nothing leaves this Mac except your agent's own API calls.
> **Omega Code sends:** nothing. No telemetry, crash reports, account, update checks, or remote assets.
> **Your agent CLIs send:** your prompts, and the files and command output the agent reads, to their provider (Claude Code → Anthropic, Codex → OpenAI). Web requests the agent makes are marked ↗.
> **Stays on this Mac:** threads, settings, diffs, terminal output.
> CLI telemetry: asked to turn off · Open Privacy settings

With the telemetry toggle off, the icon turns `--warning` and the label reads `Local only · CLI telemetry on`.

## 4. Thread header

Left: title (`--font-size-base`, semibold), then project and branch in `--fg-muted`. Right: provider · model chip, mode chip, inspector toggle. Chips mirror the composer; clicking one opens that picker. `Full auto` is the only tinted chip (`--warning-subtle` / `--warning`).

## 5. Timeline

- **User message**: full-width block, `--surface-1`, `--corner-lg`, padding 10×12, clamped at 8 lines (`Show more`).
- **Answer**: plain markdown, no bubble, `--font-size-chat`. Code blocks: `--surface-1`, 1px `--line-subtle`, `--corner-md`, 28px header with language and `Copy`, `--font-size-code`, no wrapping, 360px max then `Show all n lines`.
- **Turn footer** (`--font-size-xs`, `--fg-subtle`, tabular numerals): `1m 12s · 18.4k tokens · 3 files changed +42 −7`. The files part opens Changes.

### Grouping rules

1. In a turn, the **last assistant text block is the answer**. Everything before it — reasoning, tool calls, and text that is followed by more tool activity ("notes") — forms one **work group**.
2. **Finished turn**: one collapsed line, `▸ 14 steps · edited 3 files, ran 3 commands, read 6 files`. Categories in this order: edited, ran, read, searched, fetched, agents; show the first three non-zero. A failed step appends `· 1 failed` in `--danger`. A single-step group renders as that step row.
3. **Running turn**: header `Working · 6 steps · 0:48` plus the **last three** step rows, the active one with a spinner and present-tense verb. Text streams below at full size; when a tool call follows, it folds into the group as a note.
4. In an expanded group, **three or more consecutive** reads, searches or fetches merge into one row (`Read 6 files`). Edits and shell commands never merge.
5. **Auto-expand** only: (a) running turn — the tail of three; (b) a step awaiting approval — it leaves the group and becomes an approval card; (c) turn ended in error — group open, failing step expanded to its last 20 output lines. A manual toggle is kept for the session and never overridden.

Step rows (`--row-height-compact`, `--font-size-sm`: icon, verb, target in mono, result right-aligned in `--fg-subtle`):

| Step      | Summary                                                      | Expanded                                    |
| --------- | ------------------------------------------------------------ | ------------------------------------------- |
| Shell     | `$ pnpm test` · `exit 0 · 4.2s` (non-zero in `--danger`)     | cwd, last 12 output lines, `Show all`, Copy |
| Edit      | `Edit src/auth.ts` · `+12 −3` (also `Create`, `Delete`)      | unified diff, 14 lines, `Open in Changes`   |
| Read      | `Read src/auth.ts` · `L1–120`                                | excerpt with line numbers                   |
| Search    | `Search "useThread" in src/` · `14 matches in 5 files`       | `file:line` list                            |
| Web fetch | `↗ Fetch example.com/docs` · `200 · 14 kB` (`↗` in `--info`) | URL, response excerpt                       |
| Plan      | `Plan updated` · `3 of 7 done`                               | checklist                                   |
| Sub-agent | `Agent: explore auth flow` · `12 steps · 48s`                | nested group indented 16px, then its report |
| Reasoning | `Thought for 8s`                                             | text in `--fg-muted`                        |
| Note      | first line                                                   | full text                                   |

## 6. Approvals

A request appears in two synchronized places: an **inline card** in the timeline (full command or diff) and the **approval bar** docked above the composer (`--warning-subtle`, 1px `--warning-solid`, `--corner-lg`):

```
◆ Run command · 1 of 2                                          in ~/dev/api
$ pnpm test auth
[Deny ⌘D] [Deny with feedback ⇧⌘D]    [Always allow pnpm test ⇧⌘↵] [Allow once ⌘↵]
```

- The bar never takes focus. Its shortcuts work anywhere in the window, including while typing. They arm 400ms after the bar appears, so a keystroke already in flight cannot approve an unseen request.
- `Allow once` is the only accent button. `Always allow …` names exactly what it allows, for this thread; granted rules are listed and removable in the mode chip's popover.
- `Deny with feedback` swaps the buttons for one field, `Tell the agent what to do instead`; `↵` sends, `Esc` goes back. The composer keeps its normal meaning.
- `⌘I` scrolls the inline card into view. Several requests queue: `1 of n`, advancing after each answer.
- Once answered, the card becomes a step row prefixed `Allowed once`, `Always allowed` or `Denied — "feedback"`.
- A plan-mode proposal is an approval whose body is the plan; buttons read `Keep planning` / `Approve plan`.

## 7. Composer

Card: `--surface-overlay`, 1px `--line`, `--corner-xl`, `--elevation-1`; focus 2px `--focus-ring`. Two lines minimum, grows to 40% of window height, then scrolls.

```
[ attachment chips, when present ]
Ask for a change, a fix or an explanation — @ for files, / for commands
[+]  [Claude Code · Sonnet ▾]  [Ask ▾]  [Effort: Medium ▾]                 [↑]
```

- `↵` sends, `⇧↵` newline. `⌘↵` never sends; it is reserved for approvals.
- **Model** (`⇧⌘M`): grouped by provider, type to filter. The provider locks after a thread's first message; the other's models show `Start a new thread to use Codex`. Signed-out providers show `Not signed in`.
- **Mode** (`⇧Tab` cycles): `Ask` — Asks before edits and commands. `Accept edits` — Edits freely, asks before commands. `Plan` — Reads and plans, changes nothing. `Full auto` — Never asks. Use where you can undo.
- **Effort** (`⇧⌘E`): Low / Medium / High; hidden when the model has none.
- **Attach** (`+`, `⇧⌘A`, paste, drop): images as 48px thumbnails, files as name chips.
- **`@`** opens a fuzzy project-file list (`↑↓`, `↵`/`Tab` inserts a chip, `Esc` dismisses). **`/`** at message start lists the provider's slash commands.
- **Send button**: empty → disabled; text → accent `↑`; running and empty → `Stop` (`⌘.`); running with text → `Queue` plus a secondary Stop.
- **Queued message**: one slot, a chip above the composer — `Queued · "also update the tests…"`, `Edit`, `✕`, caption `Sends when this turn ends.` Sending again appends. Stopping returns the text to the composer unsent. Placeholder while running: `Queue a follow-up…`.

## 8. Inspector

Toggle `⌥⌘B`; tabs sit in the title row; an open tab's shortcut closes the inspector.

- **Changes** (`⌥⌘1`): header `Working tree · main`, totals, `Unified | Split` (Split needs ≥ 640px, otherwise disabled). File list, five rows before scrolling: status letter, path with directory in `--fg-muted`, `+n −n`; files this thread edited first, the rest under `Other changes`. Below, every diff in one scroll with sticky 28px file headers. Rows `--diff-add` / `--diff-remove`, changed words `--diff-add-strong` / `--diff-remove-strong`, gutters `--diff-add-gutter` / `--diff-remove-gutter` with numbers in `--fg-muted`, hunk headers `--diff-hunk`. Diffs over 1,500 lines start collapsed (`Large diff — Show`). Read-only: Copy path, Reveal in Finder.
- **Terminal** (`⌥⌘2`, `` ⌃` ``): PTY tabs in the project folder, login shell, first tab created on open; `⌘T` new, `⌘W` close (confirms if a process is running). Colours from the ANSI tokens (`--ansi-red` …). Agent commands never run here.
- **Plan** (`⌥⌘3`): the latest task list, header `3 of 7 done`; pending `○`, in progress a ring in `--accent`, done `✓` in `--fg-muted`.

## 9. Command palette

`⌘K`: `cmdk` in a Radix Dialog, `--palette-width` (640px), 96px from the top, 44px input, 32px rows, `--elevation-3` over `--scrim`. Groups: **Needs you**, **Threads**, **Projects**, **Actions** (New thread, Open folder, panel toggles, Change model…, Change mode…, Settings), each row showing its shortcut. Empty query: Needs you, five recent threads, actions. `>` limits to actions. `Change model…` and `Change mode…` open a second page; `⌫` on an empty input goes back.

## 10. Settings

`⌘,`: Radix Dialog, `--settings-width` × `--settings-height` (760×540), 180px section list. Changes apply immediately.

- **General**: Theme `System | Light | Dark`, written to `<html data-theme="system|light|dark">`; Font size `Small | Default | Large`, written to `data-font-size="small|large"` (absent = default), which changes reading text only (`--font-size-chat`, `--font-size-code`).
- **Providers**: a card each for Claude Code and Codex — binary path (`Choose…`), version, login state, default model, `Detect again`. No vendor logos.
- **Privacy**: the popover's statement, then the toggle `Ask agent CLIs to disable their own telemetry` (default on). Help: `Sets each CLI's documented opt-out variables when Omega Code starts it. The CLIs still call their model APIs.` A disclosure lists the variables.
- **Keyboard shortcuts**: searchable, read-only copy of section 12.
- **About**: mark, name, version, licences.

## 11. Empty, loading and error states

| Where           | Copy                                                                                                                                                                                                                                                                   | Actions                             |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| No project      | **Open a folder to start** / Omega Code runs your coding agent in a local folder. The app itself uploads nothing.                                                                                                                                                      | `Open folder… ⌘O`, or drop a folder |
| No provider     | **No coding agent found** / Install Claude Code or Codex on this Mac, then detect again.                                                                                                                                                                               | `Detect again`, `Choose binary…`    |
| Empty thread    | **What should change in {project}?** Starters fill the composer without sending: `Explain how this codebase is organised` · `Find and fix a failing test` · `Review my uncommitted changes` (dirty tree only) · `Plan a change before writing code` (switches to Plan) | —                                   |
| Not signed in   | **Claude Code isn't signed in** / Run `claude auth login` in a terminal, then try again.                                                                                                                                                                               | `Open Terminal`, `Try again`        |
| Binary missing  | **Claude Code not found** at `/path/to/claude`                                                                                                                                                                                                                         | `Open Providers settings`           |
| Turn error      | **The agent stopped with an error.** + one mono detail line                                                                                                                                                                                                            | `Retry`, `Copy details`             |
| Process exited  | **The agent process exited (code 1).**                                                                                                                                                                                                                                 | `Restart session`                   |
| Stopped by user | `Stopped.` (neutral row, not an error)                                                                                                                                                                                                                                 | —                                   |
| Folder missing  | project greyed, `Folder not found`                                                                                                                                                                                                                                     | `Locate…`, `Remove`                 |
| Changes, clean  | **No changes.** The working tree matches HEAD.                                                                                                                                                                                                                         | —                                   |
| Changes, no Git | **Not a Git repository.** Changes can't be shown for this folder.                                                                                                                                                                                                      | —                                   |
| Plan, empty     | **No plan yet.** The agent's task list appears here.                                                                                                                                                                                                                   | —                                   |
| No match        | `No matches.`                                                                                                                                                                                                                                                          | —                                   |
| Loading         | skeleton rows after 150ms (thread, diff); providers: `Looking for agent CLIs…`                                                                                                                                                                                         | —                                   |

Errors are inline cards at the end of the turn (`--danger-subtle`, 1px `--danger-solid`); auth cards use `--info-subtle` / `--info-solid`. No toasts.

## 12. Keyboard map

| Shortcut                            | Action                                                 |
| ----------------------------------- | ------------------------------------------------------ |
| `⌘K`                                | Command palette                                        |
| `⌘N` / `⌘O`                         | New thread in current project / open folder as project |
| `⌘1`–`⌘9`                           | Go to the nth visible thread                           |
| `⌥⌘↑` / `⌥⌘↓`                       | Previous / next thread                                 |
| `⌘J`                                | Next thread that needs you (approval, error, unread)   |
| `⌥⌘F`                               | Filter threads                                         |
| `⌘B` / `⌥⌘B`                        | Toggle sidebar / inspector                             |
| `⌥⌘1` / `⌥⌘2` or `` ⌃` `` / `⌥⌘3`   | Changes / Terminal / Plan                              |
| `⌘,`                                | Settings                                               |
| `⌘L`                                | Focus composer                                         |
| `F6` / `⇧F6`                        | Cycle focus: sidebar, timeline, composer, inspector    |
| `Esc`                               | Close popover, else focus composer                     |
| `↵` / `⇧↵`                          | Send or queue / newline                                |
| `⌘.`                                | Stop the turn                                          |
| `↑` in empty composer               | Focus last timeline item                               |
| `⇧Tab` in composer                  | Cycle permission mode                                  |
| `⇧⌘M` / `⇧⌘E` / `⇧⌘A`               | Model / effort / attach                                |
| `@` / `/`                           | Mention file / slash command                           |
| `⌘↵` / `⇧⌘↵`                        | Approval: allow once / always allow                    |
| `⌘D` / `⇧⌘D`                        | Approval: deny / deny with feedback                    |
| `⌘I`                                | Approval: show full request                            |
| Timeline: `↑↓`, `→←`, `↵`, `⌘C`     | Move, expand / collapse, toggle, copy item             |
| Changes: `↑↓`, `N` / `P`, `V`       | Select file, next / previous hunk, unified ↔ split     |
| Terminal: `⌘T`, `⌘W`, `⇧⌘[` / `⇧⌘]` | New tab, close tab, previous / next tab                |

Tooltips show the shortcut in a `kbd` chip (`--font-size-2xs`, `--surface-3`, `--corner-xs`).

## 13. Motion

- Hover and press `--duration-instant`; popovers and fades `--duration-fast`; sidebar, inspector, approval bar `--duration-base`; dialogs `--duration-slow`. Enter `--easing-enter`, leave `--easing-exit`, otherwise `--easing-standard`.
- Animate opacity and transform only. Heights never animate; disclosures open instantly.
- Only two loops: the running ring (`animate-status-spin`) and skeletons (`animate-skeleton`).
- The timeline follows the stream only while the user is at the bottom; otherwise show a `↓ Latest` pill. When a turn collapses, anchor scroll on the answer.
- `prefers-reduced-motion`: duration tokens are 0ms; add `motion-reduce:animate-none` to both loops.

## 14. Accessibility

- Focus: 2px `--focus-ring`, 2px offset, on `:focus-visible`. On selected rows use `--fg-muted`, not `--fg-subtle`. `--fg-disabled` is for disabled controls only.
- Roles: sidebar `tree`, with state in the accessible name ("Fix flaky auth test, needs approval"); timeline `log`, steps as `button[aria-expanded]`; approval bar `region` "Approval required"; dialogs trap and restore focus.
- One live region announces `Turn finished`, `Error`, and (assertive) `Approval needed: Run command pnpm test`. Streaming text is not announced.
- Targets ≥ 24×24px. Input outlines `--line-control`. Diffs carry `+` / `−`, status has shapes, exit codes are text: nothing relies on colour alone.
- `prefers-reduced-transparency` makes the sidebar opaque (`--surface-sidebar-solid`). Selection colour: `--selection`.

## 15. Contrast check

WCAG 2.x ratios computed from the values in `tokens.css`. Text needs 4.5, graphics and outlines 3.

| Pair                                                                         | Light         | Dark          | Needs |
| ---------------------------------------------------------------------------- | ------------- | ------------- | ----- |
| `--fg` on `--surface-0`                                                      | 17.38         | 15.62         | 4.5   |
| `--fg-muted` on `--surface-0`                                                | 7.68          | 8.53          | 4.5   |
| `--fg-subtle` on `--surface-0`                                               | 6.09          | 6.71          | 4.5   |
| `--fg-muted` on `--surface-sidebar-solid`                                    | 6.57          | 7.77          | 4.5   |
| `--fg-muted` on selected sidebar row                                         | 5.60          | 5.75          | 4.5   |
| `--fg-subtle` on hovered `--surface-overlay` row                             | 5.51          | 4.76          | 4.5   |
| `--fg-on-accent` on `--accent`                                               | 5.59          | 6.69          | 4.5   |
| `--danger` on `--danger-subtle`                                              | 5.66          | 6.08          | 4.5   |
| `--fg` on `--diff-add` / `--diff-remove`                                     | 15.26 / 14.95 | 14.39 / 14.64 | 4.5   |
| `--syntax-comment` on `--diff-add-strong` (lowest syntax pair)               | 4.62          | 4.67          | 4.5   |
| `--line-control` on `--surface-2`                                            | 3.33          | 3.67          | 3     |
| `--status-unread` / `--status-error` on selected sidebar row (lowest glyphs) | 3.18 / 3.62   | 4.60 / 3.44   | 3     |

Not covered: the sidebar is a 78% tint over macOS vibrancy, so its real background depends on the wallpaper. Over mid-grey `--fg-muted` measures 5.24 (light) and 5.84 (dark); over pure black in light theme, or pure white in dark, it falls to about 3.9 and 3.8. Test on a real display; if it fails, raise `--sidebar-opacity`.
