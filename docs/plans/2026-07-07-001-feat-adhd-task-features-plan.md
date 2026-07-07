---
title: "feat: ADHD-focused task-management features for This Week"
type: feat
status: active
date: 2026-07-07
depth: standard
---

# feat: ADHD-focused task-management features for "This Week"

## Summary

Add twelve ADHD-oriented enhancements to the "This Week" new-tab todo extension. The
features cluster around four intents: **make time visible** (age tags, stale decay,
time-cost tags), **lower activation energy** (brain-dump add, break-down subtasks,
"pick one for me", on-open nudge), **reward progress** (micro-celebration, momentum
counter), and **reduce friction and guilt** (snooze instead of delete, undo, column cap
with overflow).

All work lives in the existing four-file, buildless extension (`app.js`, `style.css`,
`newtab.html`, `manifest.json`). No new dependencies, no build step. The one cross-cutting
prerequisite is a small task-schema evolution (new timestamps and optional fields) with a
backward-compatible migration for tasks already in storage.

---

## Problem Frame

The extension is a clean three-column (High/Med/Low) priority board with drag-reorder,
per-task notes, and a "Did Do" log. It works, but it is time-blind and friction-heavy for
ADHD users: nothing shows how long a task has languished, starting a vague task is hard,
finishing gives no immediate reward, and the only ways off the board are "complete" or a
permanent "delete" that triggers avoidance. The twelve features address these gaps without
changing the core three-column model or the calm visual language.

**Constraints carried from the current implementation:**
- Buildless: files load directly in the browser; no bundler, transpiler, or npm.
- State is a single JSON blob under `chrome.storage.local` key `thisWeekState`, with a
  `localStorage` fallback for file-preview mode (see `app.js:33-59`).
- Rendering is full-redraw per column (`renderTasks` clears and rebuilds `innerHTML`).
- Dark, muted aesthetic driven by CSS custom properties in `:root` (`style.css:1-13`).

---

## Requirements

Each requirement maps to one of the twelve requested features. IDs are referenced by the
implementation units below.

| ID | Requirement |
|----|-------------|
| R1 | **Stale-task decay** — tasks untouched for several days visually fade / shift color to fight out-of-sight-out-of-mind and time blindness. |
| R2 | **"Pick one for me"** — a button that randomly surfaces a single High task to break decision paralysis. |
| R3 | **Task age indicator** — a small "3 days old" tag per task, independent of priority. |
| R4 | **Quick time-cost tag** — mark a task 2 min / 15 min / big, shown at a glance, to lower start cost. |
| R5 | **Snooze instead of delete** — push a task to "Later" without losing it or feeling guilty; auto-returns when its snooze elapses. |
| R6 | **Brain-dump multi-line add** — paste/type several lines and split them into separate tasks in one action. |
| R7 | **Break-down / subtasks** — split a vague task into 2–3 concrete manual steps on demand, tracked as a checklist. |
| R8 | **Micro-celebration on complete** — a tiny animation (and optional muted sound) when checking a task off. |
| R9 | **Visible momentum counter** — "N done today" shown ambiently without opening the Did Do log. |
| R10 | **Column cap with overflow** — cap visible tasks per column (default 5) and collapse the rest behind a "show N more". |
| R11 | **Undo on complete/delete** — one-click reversal of the last complete or delete via a transient toast. |
| R12 | **Gentle on-open nudge** — on new-tab open, pin the single oldest High task at the very top so there is zero decision about where to look first. |

**Success criteria:** all twelve behaviors work in-browser on the new-tab page; existing
stored tasks (which lack the new fields) load and render without error; the calm visual
language and the three-column model are preserved; no new runtime dependencies are added.

---

## Key Technical Decisions

**KTD1 — One schema-evolution unit first, backward-compatible.** All time-aware features
(R1, R3, R12) and several others need per-task timestamps that current stored tasks do not
have. Rather than scatter defensive `?? fallback` reads across every feature, normalize the
whole state once on load (U1): backfill `createdAt`/`lastTouchedAt`, default new optional
fields, and drop the fields into the object shape. Every later unit then reads clean data.

**KTD2 — "Touched" is an explicit signal, not inferred.** Stale decay (R1) needs a
`lastTouchedAt`. A `touch(task)` helper updates it on meaningful interaction (edit text,
edit note, reorder, change priority, change time-cost, add/toggle subtask). Merely opening
the tab or completing a task does not "touch" it. This keeps decay meaningful — it measures
neglect, not activity in general.

**KTD3 — Snooze is time-based with auto-wake, not a manual "Later" flag.** `snoozedUntil`
holds an ISO timestamp. Options: **Later today** (+3h), **Tomorrow** (next 9am), **Next
week** (+7d). A task is snoozed while `snoozedUntil > now`; it is hidden from its column and
listed in a collapsible **Later** section. On load and on render, any task whose
`snoozedUntil` has passed automatically returns to its column. This delivers "without losing
it or feeling guilty" while keeping the board clean.

**KTD4 — Break-down is manual, not AI-generated.** The extension has no network/model
access and adding one is out of scope and out of character. "Break down" reveals inline
inputs where the user types 2–3 subtasks. Subtasks render as a small checklist under the
parent; completing all subtasks does **not** auto-complete the parent (it only shows
progress) to avoid surprising state changes.

**KTD5 — Undo via a single-slot transient toast, not a full history stack.** Complete and
delete each capture a one-action snapshot; a bottom toast ("Task completed · Undo" /
"Task deleted · Undo") appears for ~6s and restores exact prior state (including original
column, order, note, and — for complete — removing the just-added Did Do entry). A single
slot matches the "mis-click reversal" need without the complexity of multi-level undo.

**KTD6 — Testing posture: extract pure logic + browser verification.** This is a buildless,
zero-dependency extension with **no existing test harness**, and introducing an npm/Jest
toolchain is out of scope for this feature work. Instead, pure decision logic (age
formatting, stale bucketing, brain-dump parsing, snooze-wake evaluation, pick-random
selection, nudge selection, momentum counting) is written as small pure functions so it is
*testable in principle* and easy to verify. Verification for every unit is done in-browser
on the new-tab page (the LFG pipeline runs a browser-test pass). Test scenarios below are
written as concrete behavioral checks — specific input, action, expected outcome — suitable
for manual/browser verification. If the user later wants automated coverage, a follow-up can
add a minimal harness; that is deferred (see Scope Boundaries).

**KTD7 — Respect `prefers-reduced-motion` and default sound off.** The micro-celebration
(R8) uses a lightweight CSS animation and an *optional, off-by-default, muted-friendly*
sound (a short WebAudio blip, no bundled asset). Motion is suppressed under
`prefers-reduced-motion: reduce`. Autoplaying sound on every new tab would be intrusive, so
sound is opt-in via a small toggle persisted in state.

**KTD8 — Preserve full-redraw rendering.** The existing model re-renders whole columns on
change. All new features keep that model (compute-then-rebuild) rather than introducing
incremental DOM diffing, to stay consistent and avoid drag-state bugs. The one exception is
transient UI (toast, celebration, pick-one highlight) which is layered on top and does not
participate in the redraw.

---

## Assumptions

These are inferred defaults chosen in the absence of interactive confirmation (pipeline
mode). Each is cheap to adjust later.

- **A1 — Stale thresholds:** a task begins to fade after **3 days** untouched and reaches
  maximum fade at **7 days** (a two-step opacity/desaturation shift). Snoozed tasks never
  appear stale.
- **A2 — Time-cost vocabulary:** three values — **2 min**, **15 min**, **big** — plus
  "unset". Stored as `timeCost: "quick" | "medium" | "big" | null`.
- **A3 — Column cap default is 5**, with overflow collapsed by default and per-column
  expand/collapse remembered for the session (not persisted).
- **A4 — "Pick one for me" draws only from High** (per the feature description) among
  non-snoozed tasks; if High is empty it falls back to the highest-priority non-empty column
  and says so.
- **A5 — On-open nudge** pins the oldest **High** task; if High is empty, the oldest task
  overall. It is a non-destructive banner above the board, dismissible for the session, not
  a reordering of the underlying list.
- **A6 — Momentum counter** counts Did Do entries whose `completedAt` falls on the local
  calendar today, and lives in the footer toggle area next to the existing count badge.
- **A7 — Undo window** is ~6 seconds; a second action replaces the toast (single slot).

---

## High-Level Technical Design

### Task state shape (after U1 migration)

```text
task = {
  id, text, priority, order, note,          // existing
  createdAt,        // ISO — set at creation; backfilled on migration
  lastTouchedAt,    // ISO — updated by touch(); backfilled = createdAt
  timeCost,         // "quick" | "medium" | "big" | null
  snoozedUntil,     // ISO | null  (task hidden from column while > now)
  subtasks,         // [{ id, text, done }]  (default [])
}

done entry = { id, text, priority, note, completedAt }   // unchanged; completedAt already present
settings   = { sound: false, columnCap: 5 }              // new top-level state.settings
```

State blob grows from `{ tasks, done }` to `{ tasks, done, settings }`.

### Load & render pipeline (where each feature hooks in)

```mermaid
flowchart TD
  A[load from storage] --> B[migrateState:\nbackfill fields, default settings]
  B --> C[wakeSnoozed:\nsnoozedUntil <= now -> clear]
  C --> D[renderHeader + momentum counter R9]
  C --> E[computeNudge R12 -> banner]
  C --> F[renderTasks per column]
  F --> G[filter out snoozed R5]
  G --> H[sort by order]
  H --> I[apply column cap + overflow R10]
  I --> J[buildTaskItem]
  J --> K[age tag R3 + stale class R1 + time-cost badge R4 + subtasks R7]
  C --> L[renderLater R5]
  M[user completes/deletes] --> N[snapshot -> toast R11]
  N --> O[celebration R8 on complete]
```

Directional guidance, not implementation specification — the exact function boundaries are
the implementer's call, but the sequence (migrate → wake → compute derived views → render →
transient effects) is the intended data flow.

---

## Scope Boundaries

**In scope:** the twelve features (R1–R12), the U1 schema migration that unblocks them, and
the CSS/markup needed to render them within the existing visual language.

### Deferred to Follow-Up Work
- A formal automated test harness (npm + Jest/Vitest, or a DOM test runner). Current work
  keeps logic pure and verifies in-browser (KTD6).
- Persisting per-column expand/collapse state across sessions (A3 keeps it session-only).
- Snooze scheduling beyond the three preset buckets (e.g., custom date/time picker).
- AI-assisted task break-down or auto-subtask suggestions (KTD4 keeps break-down manual).
- Configurable stale thresholds / column cap in a settings UI (values are constants for now).

### Non-goals (out of this product's identity)
- Multi-week planning, calendars, or due-date scheduling — the product is deliberately a
  single-week, size-not-deadline board (R4 replaces due dates rather than adding them).
- Sync across devices or accounts; storage stays local.
- Notifications outside the new-tab surface.

---

## Implementation Units

### U1. Task schema evolution and migration

**Goal:** Evolve the task/state shape to support all time-aware and optional-field features,
with a backward-compatible one-time normalization so existing stored tasks load cleanly.

**Requirements:** Foundation for R1, R3, R4, R5, R7, R12 (and `settings` for R8, R10).

**Dependencies:** none.

**Files:** `app.js` (add `migrateState`, `touch`, time helpers; extend `addTask`,
`completeTask`; call migration in `init`).

**Approach:**
- Add `migrateState(state)` run right after `load()` in `init` (`app.js:357-365`): for each
  task, default `createdAt`/`lastTouchedAt` (backfill both to "now" when absent — existing
  tasks have no reliable creation time), `timeCost: null`, `snoozedUntil: null`,
  `subtasks: []`. Default `state.settings = { sound: false, columnCap: 5 }` when missing.
  Save once after migrating so the normalized shape persists.
- Extend `addTask` (`app.js:250-257`) to stamp `createdAt`/`lastTouchedAt` and the new
  default fields on new tasks.
- Add `touch(task)` — sets `lastTouchedAt = new Date().toISOString()`; call it from the
  interaction points named in KTD2. (Wiring individual call sites lands in the units that
  own those interactions; U1 provides the helper and the note-edit + reorder call sites,
  which already exist.)
- Add small pure time helpers: `daysBetween(isoA, isoB)`, `staleLevel(task, now)` →
  `0 | 1 | 2` per A1, `ageLabel(task, now)` → `"new" | "1 day old" | "N days old"`.

**Patterns to follow:** existing `uid()`, `load()`/`save()` (`app.js:29-59`); keep helpers
pure and dependency-free.

**Test scenarios:**
- Load state saved by the current version (tasks with only `{id,text,priority,order,note}`):
  every task renders and gains `createdAt`, `lastTouchedAt`, `timeCost:null`,
  `snoozedUntil:null`, `subtasks:[]`; no console errors. Covers R-foundation.
- Load empty/first-run state: `state.settings` is created with defaults; board renders empty.
- `daysBetween`/`ageLabel`/`staleLevel` return expected values for 0, 1, 3, 7, 10 day gaps
  (boundary check at the 3-day and 7-day thresholds).
- `touch(task)` updates `lastTouchedAt` and nothing else; `save()` persists it.

**Verification:** Open the new tab with pre-existing tasks → all appear unchanged visually;
inspect stored JSON → new fields present with correct defaults.

---

### U2. Task age indicator and stale-task decay

**Goal:** Show a per-task age tag (R3) and fade/desaturate tasks untouched for several days
(R1).

**Requirements:** R3, R1.

**Dependencies:** U1.

**Files:** `app.js` (`buildTaskItem` — add age tag element and stale class), `style.css`
(age tag styling, `.stale-1` / `.stale-2` treatments).

**Approach:**
- In `buildTaskItem` (`app.js:93-193`), append a small muted `.age-tag` showing
  `ageLabel(task, now)`; hide it for brand-new tasks (< 1 day) to avoid noise.
- Add `staleLevel(task, now)` → apply `stale-1` (≥3 days) or `stale-2` (≥7 days) class to
  the `li`. CSS reduces opacity and desaturates (e.g., `stale-1` ~0.7 opacity, `stale-2`
  ~0.45 + slight grayscale). Snoozed tasks are excluded from staleness (they are not on the
  board anyway).
- Age/staleness derive from `lastTouchedAt` for decay and `createdAt` for the age label —
  age is "how old is this task", decay is "how long since I touched it".

**Patterns to follow:** existing dot/badge styling and `--text-dim`; hover affordances in
`style.css:190-233`.

**Test scenarios:**
- Task with `createdAt` 3 days ago shows "3 days old"; created today shows no age tag.
- Task with `lastTouchedAt` 4 days ago gets `stale-1` (visibly faded); 8 days ago gets
  `stale-2` (more faded/desaturated). Covers R1.
- Touching a stale task (edit note / reorder) clears the stale class on next render.
- A snoozed task does not render on the board and therefore shows no stale styling.

**Verification:** Seed tasks with backdated `lastTouchedAt` in storage → confirm the two
fade levels and the age tag render as specified.

---

### U3. Quick time-cost tag (2 min / 15 min / big)

**Goal:** Let a task carry a size tag shown at a glance, and let the user set it quickly.

**Requirements:** R4.

**Dependencies:** U1.

**Files:** `newtab.html` (optional size control in add row), `app.js` (`buildTaskItem`
badge + per-task cycle control; `addTask` reads chosen size), `style.css` (badge styles for
the three sizes).

**Approach:**
- Render a `.cost-badge` on each task showing `2m` / `15m` / `big` when `timeCost` is set.
  Clicking it cycles `null → quick → medium → big → null` and `touch()`es + saves.
- Add an optional size selector to the add form (default unset) so new tasks can be sized on
  creation without extra clicks; keep it visually minor so it doesn't crowd the add row.
- Distinct low-saturation colors per size (small=green-ish, medium=amber-ish, big=red-ish)
  reusing existing priority palette tokens to stay on-brand — but visually lighter than the
  priority dots so size and priority read as separate signals.

**Patterns to follow:** the note-button cycle/toggle pattern (`app.js:143-176`); palette
tokens in `style.css:6-11`.

**Test scenarios:**
- New task added with size "15 min" shows a `15m` badge.
- Clicking a task's badge cycles through all three sizes then back to unset; state persists
  across reload. Covers R4.
- Setting a size counts as a touch (`lastTouchedAt` updates).
- A task with no size shows no badge (no empty placeholder).

**Verification:** Add tasks of each size, reload → badges persist; cycle a badge → visible
change and persisted value.

---

### U4. Brain-dump multi-line add

**Goal:** Paste or type several lines and split them into separate tasks in one submit.

**Requirements:** R6.

**Dependencies:** U1 (new tasks get default fields via `addTask`).

**Files:** `newtab.html` (allow multi-line entry — e.g., Shift+Enter grows a textarea, or a
"brain dump" affordance), `app.js` (parse-and-split in the submit handler).

**Approach:**
- Add `parseBrainDump(raw)` → split on newlines, trim, drop blank lines, strip common
  leading bullet/numbering prefixes (`- `, `* `, `1. `). Pure function.
- On submit, if the input contains newlines, create one task per parsed line (all at the
  selected priority, sequential `order`), instead of a single task. Single-line input keeps
  today's behavior exactly.
- Keep the input a single line by default; support pasting multi-line text and Shift+Enter to
  add lines without submitting, so a rapid thought isn't lost mid-typing. Clear on submit and
  refocus (mirrors `app.js:334-340`).

**Patterns to follow:** existing add-form submit flow (`app.js:335-340`, `addTask`).

**Test scenarios:**
- Pasting three lines and submitting creates three separate tasks in order. Covers R6.
- Lines with `- ` / `1. ` prefixes are stripped to clean text.
- Blank lines and whitespace-only lines are ignored; no empty tasks created.
- Single-line submit still creates exactly one task (no regression).
- `parseBrainDump("")` and whitespace-only input create zero tasks.

**Verification:** Paste a multi-line list into the add box → correct number of clean tasks
appears; single-line add unchanged.

---

### U5. Snooze instead of delete (Later bucket with auto-wake)

**Goal:** Push a task to "Later" with a time-based snooze that auto-returns it, instead of
forcing delete.

**Requirements:** R5.

**Dependencies:** U1.

**Files:** `newtab.html` (Later section container + toggle), `app.js` (snooze action on
tasks, `wakeSnoozed`, `renderLater`, filter snoozed out of columns), `style.css` (Later
section + snooze menu styling).

**Approach:**
- Add a snooze control to each task (a small "💤"/"Later" button next to delete). It offers
  the three presets (KTD3); choosing one sets `snoozedUntil` and re-renders.
- `renderTasks` filters out tasks where `snoozedUntil > now`.
- Add a collapsible **Later** section (styled like the Did Do footer) listing snoozed tasks
  with their wake time and a "wake now" action that clears `snoozedUntil`.
- `wakeSnoozed(state, now)` (pure-ish) clears elapsed `snoozedUntil`; call it in `init`
  after migration and before each render so tasks reappear on their own.
- Snooze is presented alongside delete but positioned as the gentler default; delete remains
  available (and gains undo in U7).

**Patterns to follow:** Did Do collapsible section (`newtab.html:41-54`,
`app.js:342-345`, `renderDone`); button styling in `style.css:190-233`.

**Test scenarios:**
- Snoozing a task with "Tomorrow" removes it from its column and lists it under Later with
  the correct wake time. Covers R5.
- On reload after the wake time has passed, the task automatically returns to its original
  column and priority.
- "Wake now" immediately returns a snoozed task to its column.
- Snoozed tasks are excluded from column cap counting (U10), stale styling (U2), pick-one
  (U11), and nudge (U12) — they are off-board.
- A task snoozed for "Later today" (+3h) is still snoozed on a reload 1h later.

**Verification:** Snooze a task, confirm it moves to Later; backdate `snoozedUntil` in
storage and reload → it returns to the board.

---

### U6. Break-down / subtasks

**Goal:** Split a vague task into 2–3 concrete manual steps, tracked as a checklist under the
task.

**Requirements:** R7.

**Dependencies:** U1.

**Files:** `app.js` (`buildTaskItem` — break-down button, subtask inputs, subtask checklist
render + toggle), `style.css` (subtask list, progress hint).

**Approach:**
- Add a "break down" affordance on each task. Clicking reveals a small inline input to add a
  subtask; Enter adds it and keeps focus for the next (encouraging 2–3 quick steps).
- Subtasks persist in `task.subtasks` as `{id, text, done}`; render as a compact checklist
  under the task text with checkboxes. Toggling a subtask `touch()`es the parent and saves.
- Show a subtle progress hint (e.g., "1/3") when subtasks exist. Completing all subtasks does
  **not** auto-complete the parent (KTD4).
- Adding/editing subtasks disables drag on the `li` while focused, mirroring the note editor
  (`app.js:164-171`).

**Patterns to follow:** inline note editor open/close/focus/blur/draggable handling
(`app.js:126-178`); checkbox styling (`style.css:177-181`).

**Test scenarios:**
- Break down a task into 3 subtasks → they render as a checklist; state persists on reload.
  Covers R7.
- Checking a subtask marks it done (strikethrough or check) and updates the "x/3" hint;
  parent is **not** auto-completed when all are checked.
- Subtasks travel with the task across drag-reorder and priority change.
- A task with zero subtasks shows no checklist and no progress hint.
- Editing subtasks does not break drag-and-drop of the parent after blur.

**Verification:** Add subtasks to a task, toggle them, reload → checklist and states persist;
drag the parent → subtasks follow.

---

### U7. Undo on complete/delete

**Goal:** One-click reversal of the last complete or delete via a transient toast.

**Requirements:** R11.

**Dependencies:** U1. Coordinates with U8 (both wrap `completeTask`).

**Files:** `newtab.html` (toast container), `app.js` (snapshot + `showUndoToast` +
restore for both `completeTask` and `deleteTask`), `style.css` (toast styling + fade).

**Approach:**
- On `deleteTask` (`app.js:259-263`): capture the removed task object (full shape) before
  filtering; show a toast "Task deleted · Undo". Undo re-inserts it at its original
  `priority`/`order` and re-renders.
- On `completeTask` (`app.js:265-279`): capture the task plus the index of the Did Do entry
  just unshifted; show "Task completed · Undo". Undo removes that Did Do entry and restores
  the task to its original column/order/note.
- Single-slot toast (KTD5): a new action replaces the current toast and its snapshot. Toast
  auto-dismisses after ~6s. Undo restores exact prior state and saves.
- Keep the snapshot minimal and self-contained so restore is deterministic regardless of
  intervening renders.

**Patterns to follow:** transient/layered UI kept out of the column redraw (KTD8); existing
`completeTask`/`deleteTask` structure.

**Test scenarios:**
- Delete a task → toast appears → Undo restores it to the same column and position. Covers
  R11.
- Complete a task → toast appears → Undo returns it to the board **and** removes the Did Do
  entry it created (Did Do count returns to prior value).
- Undo restores the task's note, time-cost, subtasks, and snooze fields intact.
- Performing a second complete/delete before undoing replaces the toast; only the most recent
  action is undoable.
- Toast auto-dismisses after the window with no state change.

**Verification:** Complete then Undo → task back, Did Do count unchanged; delete then Undo →
task back in place.

---

### U8. Micro-celebration on complete

**Goal:** A tiny animation (and optional muted sound) when a task is checked off, for
immediate dopamine.

**Requirements:** R8.

**Dependencies:** U1 (`settings.sound`). Coordinates with U7 (shared completion path).

**Files:** `app.js` (trigger celebration in `completeTask`; small WebAudio blip gated on
`settings.sound`; sound toggle wiring), `newtab.html` (sound toggle control),
`style.css` (celebration animation, `prefers-reduced-motion` guard).

**Approach:**
- On complete, play a short CSS animation near the checkbox / task (e.g., a check-pop or a
  few lightweight confetti dots created and auto-removed). Layered, not part of column
  redraw (KTD8).
- Under `@media (prefers-reduced-motion: reduce)`, suppress motion (fall back to a simple
  static check flash or nothing).
- Optional sound: a short WebAudio oscillator blip generated at runtime (no bundled asset),
  played only when `state.settings.sound === true`. Add a small, unobtrusive sound on/off
  toggle (persisted) — **default off** (KTD7).
- Ensure the celebration fires cleanly alongside the undo toast (U7) without visual conflict.

**Patterns to follow:** CSS transitions already used for hover (`style.css:199,219`);
settings persisted through existing `save()`.

**Test scenarios:**
- Completing a task plays the animation once; the element it spawns is removed afterward (no
  DOM leak on repeated completes). Covers R8.
- With `prefers-reduced-motion: reduce`, no motion animation plays.
- Sound toggle on → completing plays the blip; toggle off (default) → silent; toggle state
  persists across reload.
- Celebration and undo toast both appear on complete without overlapping/clobbering.

**Verification:** Check off a task → see the animation; toggle sound and complete → hear the
blip; enable reduced-motion in the OS/devtools → motion suppressed.

---

### U9. Visible momentum counter

**Goal:** Show "N done today" ambiently without opening the Did Do log.

**Requirements:** R9.

**Dependencies:** U1. Reads existing `done[].completedAt`.

**Files:** `app.js` (`countDoneToday`, render into footer area; refresh on complete/undo),
`newtab.html` (counter element near the Did Do toggle), `style.css` (counter styling).

**Approach:**
- `countDoneToday(done, now)` (pure) → number of Did Do entries whose `completedAt` is on the
  local calendar today (reuse the `toDateString()` comparison already in `formatDoneDate`,
  `app.js:281-292`).
- Render "N done today" next to the existing Did Do toggle/count badge
  (`newtab.html:42-45`); update it on complete (U8 path) and on undo (U7 path).
- When zero, show a gentle empty state (e.g., a faint "nothing done yet today") rather than
  "0 done today", to avoid a guilt signal — or simply hide the counter at zero (implementer's
  call, kept encouraging).

**Patterns to follow:** existing `count-badge` (`style.css:289-295`); `formatDoneDate`
date-boundary logic.

**Test scenarios:**
- With two Did Do entries completed today and one yesterday, the counter reads "2 done
  today". Covers R9.
- Completing another task increments the counter immediately (no page reload).
- Undoing a completion (U7) decrements the counter.
- At midnight boundary, an entry from yesterday is not counted (date comparison, not 24h
  window).

**Verification:** Complete a couple of tasks → counter shows the right number live; reload →
still correct; undo → decrements.

---

### U10. Column cap with overflow tucked away

**Goal:** Cap visible tasks per column (default 5) and collapse the rest behind a "show N
more".

**Requirements:** R10.

**Dependencies:** U1 (`settings.columnCap`), U5 (snoozed tasks excluded from the count).

**Files:** `app.js` (`renderTasks` — cap + "show N more" / "show less" control per column),
`style.css` (overflow control styling).

**Approach:**
- In `renderTasks` (`app.js:83-91`), after filtering out snoozed tasks and sorting, render
  only the first `settings.columnCap` items; if more remain, append a "show N more" control
  that expands the column for the session. Expanded state is tracked in an in-memory
  per-column set (not persisted — A3).
- Dragging onto a collapsed column still works (drop targets unchanged); after a drop that
  changes counts, re-render respects the cap.
- The pinned nudge task (U12) is a separate banner and does not count against the cap.

**Patterns to follow:** existing per-column render loop and drag targets
(`app.js:83-91`, `210-234`).

**Test scenarios:**
- A column with 7 tasks shows 5 plus "show 2 more"; expanding reveals all 7; "show less"
  re-collapses. Covers R10.
- A column with ≤5 tasks shows no overflow control.
- Snoozed tasks do not count toward the cap.
- After completing/deleting a task in an expanded column, the column re-renders without
  losing the expanded state within the session.
- Reload resets columns to collapsed (session-only expand state).

**Verification:** Seed 7 tasks in High → see cap + "show more"; expand/collapse works;
reload → collapsed again.

---

### U11. "Pick one for me" button

**Goal:** Randomly surface a single High task to break decision paralysis.

**Requirements:** R2.

**Dependencies:** U1, U5 (exclude snoozed).

**Files:** `newtab.html` (button, likely near the High column header or the add row),
`app.js` (`pickOne` selection + highlight/scroll), `style.css` (highlight/pulse styling).

**Approach:**
- `pickOne(tasks)` (pure) → choose a random task among non-snoozed High tasks; if none,
  fall back to the highest-priority non-empty column (A4) and indicate the fallback.
- On click, briefly highlight/pulse the chosen task (and expand its column if the cap hid it,
  reusing U10's expand) so the single task is unmistakable. Highlight is transient/layered
  (KTD8).
- If there are no tasks at all, show a gentle message instead of erroring.

**Patterns to follow:** transient highlight like the pick-one pulse; button styling from the
add row (`style.css:86-99`).

**Test scenarios:**
- With several High tasks, clicking picks exactly one and highlights it; repeated clicks vary
  the selection. Covers R2.
- With High empty but Medium populated, it picks from Medium and signals the fallback.
- Snoozed High tasks are never chosen.
- With no tasks at all, a gentle empty message shows (no crash).
- If the chosen task was hidden under a column cap, its column expands so it is visible.

**Verification:** Click "Pick one for me" with a full High column → one task highlighted;
empty High → picks from next column with a note.

---

### U12. Gentle on-open nudge

**Goal:** On new-tab open, pin the single oldest High task at the very top so there is zero
decision about where to look first.

**Requirements:** R12.

**Dependencies:** U1 (`createdAt`), U5 (exclude snoozed).

**Files:** `newtab.html` (nudge banner container above the board), `app.js`
(`computeNudge` + render banner + dismiss), `style.css` (banner styling).

**Approach:**
- `computeNudge(tasks, now)` (pure) → the oldest non-snoozed High task by `createdAt`; if
  High is empty, the oldest task overall (A5). Returns null when there are no tasks.
- Render a calm, non-destructive banner above the columns ("Start here: <task text>") with a
  quick "done" checkbox and a session dismiss. It does **not** reorder the underlying task
  list — it is a pointer, not a mutation (A5).
- Dismiss hides it for the session; it recomputes on next open. Completing the nudged task
  from the banner runs the normal complete path (celebration U8 + undo U7 + momentum U9).

**Patterns to follow:** header/banner layout (`newtab.html:10-24`); complete path reuse.

**Test scenarios:**
- On open with High populated, the banner names the oldest High task. Covers R12.
- With High empty, the banner names the oldest task overall; with no tasks, no banner shows.
- Dismissing the banner hides it for the session; reopening the tab recomputes and shows it
  again.
- The nudge never selects a snoozed task.
- Completing the task from the banner triggers the normal complete flow (counter increments,
  undo available).

**Verification:** Open the new tab with High tasks of varying `createdAt` → banner pins the
oldest; dismiss → gone until reload; complete from banner → normal completion behavior.

---

## Risks & Dependencies

- **R-A: Storage-shape drift.** Every feature reads new fields. Mitigation: U1 normalizes
  once on load and must land before all others; later units assume clean data. If U1 is
  skipped, features must not crash on legacy tasks — U1's migration is the single guard.
- **R-B: Transient UI colliding with full-redraw.** Toast (U7), celebration (U8), pick-one
  highlight (U11), and nudge banner (U12) are layered outside the column redraw (KTD8). Risk
  if a redraw wipes them mid-animation; keep them in containers outside the `.task-list`
  elements.
- **R-C: Drag-and-drop regressions.** Subtasks (U6) and inline controls add focusable inputs
  inside draggable `li`s; follow the existing disable-drag-on-focus pattern
  (`app.js:164-171`) or reorder breaks.
- **R-D: "No test harness" honesty.** Per KTD6 there is no automated test layer; correctness
  rests on in-browser verification (the LFG browser-test pass). Pure helpers reduce this risk
  but do not eliminate it. Flagged rather than hidden.
- **R-E: Visual crowding.** Twelve features add badges, tags, and controls to each task card.
  Mitigation: reuse the existing muted palette, keep new affordances hover-revealed or small,
  and treat size (R4) vs priority as visually distinct signals (U3).
- **R-F: Time correctness at day boundaries.** Momentum (R9), age (R3), and decay (R1) use
  local calendar-day / day-difference logic. Reuse the existing `toDateString()` boundary
  approach (`app.js:281-292`) rather than 24h arithmetic.

---

## System-Wide Impact

- **State schema** grows (`settings` added; five new per-task fields) — the only persistent
  contract change; covered by U1's migration. Existing users' data is preserved and upgraded
  in place on first load.
- **`manifest.json`** is unchanged — no new permissions (all features are local UI; WebAudio
  needs no permission).
- **Visual language** is extended, not replaced — new elements reuse `:root` tokens.
- **No external consumers, APIs, or network** are touched; the extension remains offline and
  local-only.

---

## Sources & Research

No external research was required: the work is a self-contained, dependency-free vanilla-JS
UI feature set with strong existing local patterns in `app.js`/`style.css`, and no
high-risk (auth/payments/network/migration-of-external-data) surface. All decisions derive
from the current codebase and the twelve-feature request.
