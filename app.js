// This Week — a tiny priority todo list for the new tab page.
// State shape:
//   { tasks: [{id, text, priority, order, note, createdAt, lastTouchedAt,
//              timeCost, snoozedUntil, subtasks:[{id,text,done}]}],
//     done:  [{id, text, priority, note, completedAt}],
//     settings: { sound, columnCap } }

const STORAGE_KEY = "thisWeekState";
const PRIORITIES = ["high", "med", "low"];

// --- ADHD feature tuning constants ---
const STALE_1_DAYS = 3; // untouched this long -> first fade level
const STALE_2_DAYS = 7; // untouched this long -> deepest fade level
const DEFAULT_COLUMN_CAP = 5;
const UNDO_MS = 6000;
const FLASH_MS = 2500;
const COST_LABELS = { quick: "2m", medium: "15m", big: "big" };
const COST_CYCLE = [null, "quick", "medium", "big"];
const PRIORITY_NAMES = { high: "High", med: "Medium", low: "Low" };

let state = { tasks: [], done: [], settings: { sound: false, columnCap: DEFAULT_COLUMN_CAP } };

// Session-only UI state (never persisted).
const expandedCols = new Set();
let nudgeDismissed = false;
let undoTimer = null;
let audioCtx = null;

const els = {
  dayGreeting: document.getElementById("dayGreeting"),
  weekRange: document.getElementById("weekRange"),
  addForm: document.getElementById("addForm"),
  taskInput: document.getElementById("taskInput"),
  prioritySelect: document.getElementById("prioritySelect"),
  costSelect: document.getElementById("costSelect"),
  pickOneBtn: document.getElementById("pickOneBtn"),
  nudgeBanner: document.getElementById("nudgeBanner"),
  lists: {
    high: document.getElementById("list-high"),
    med: document.getElementById("list-med"),
    low: document.getElementById("list-low"),
  },
  toggleDone: document.getElementById("toggleDone"),
  toggleArrow: document.getElementById("toggleArrow"),
  doneSection: document.getElementById("doneSection"),
  doneList: document.getElementById("doneList"),
  doneCount: document.getElementById("doneCount"),
  doneEmpty: document.getElementById("doneEmpty"),
  clearDone: document.getElementById("clearDone"),
  momentum: document.getElementById("momentum"),
  soundToggle: document.getElementById("soundToggle"),
  toggleLater: document.getElementById("toggleLater"),
  laterArrow: document.getElementById("laterArrow"),
  laterSection: document.getElementById("laterSection"),
  laterList: document.getElementById("laterList"),
  laterCount: document.getElementById("laterCount"),
  laterEmpty: document.getElementById("laterEmpty"),
  undoToast: document.getElementById("undoToast"),
};

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function nowIso() {
  return new Date().toISOString();
}

function load() {
  return new Promise((resolve) => {
    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get([STORAGE_KEY], (result) => {
        if (result && result[STORAGE_KEY]) {
          state = result[STORAGE_KEY];
        }
        resolve();
      });
    } else {
      // Fallback for local file preview without extension APIs.
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) state = JSON.parse(raw);
      } catch (e) {}
      resolve();
    }
  });
}

function save() {
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
    chrome.storage.local.set({ [STORAGE_KEY]: state });
  } else {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }
}

// --- U1: backward-compatible normalization of stored state ---
function migrateState() {
  if (!state || typeof state !== "object") state = {};
  if (!Array.isArray(state.tasks)) state.tasks = [];
  if (!Array.isArray(state.done)) state.done = [];
  if (!state.settings || typeof state.settings !== "object") state.settings = {};
  if (typeof state.settings.sound !== "boolean") state.settings.sound = false;
  if (typeof state.settings.columnCap !== "number") state.settings.columnCap = DEFAULT_COLUMN_CAP;

  const iso = nowIso();
  state.tasks.forEach((t) => {
    if (typeof t.note !== "string") t.note = "";
    if (!t.createdAt) t.createdAt = iso;
    if (!t.lastTouchedAt) t.lastTouchedAt = t.createdAt;
    if (t.timeCost === undefined) t.timeCost = null;
    if (t.snoozedUntil === undefined) t.snoozedUntil = null;
    if (!Array.isArray(t.subtasks)) t.subtasks = [];
  });
}

// --- U1: touch marks a task as interacted-with (drives stale decay) ---
function touch(task) {
  task.lastTouchedAt = nowIso();
}

// --- U1: pure time helpers ---
function daysBetween(isoFrom, dateTo) {
  const from = new Date(isoFrom).getTime();
  const to = dateTo instanceof Date ? dateTo.getTime() : new Date(dateTo).getTime();
  return Math.floor((to - from) / (1000 * 60 * 60 * 24));
}

function ageLabel(task, now = new Date()) {
  const days = daysBetween(task.createdAt, now);
  if (days <= 0) return null; // brand new -> no tag
  if (days === 1) return "1 day old";
  return `${days} days old`;
}

function staleLevel(task, now = new Date()) {
  if (isSnoozed(task, now)) return 0;
  const days = daysBetween(task.lastTouchedAt, now);
  if (days >= STALE_2_DAYS) return 2;
  if (days >= STALE_1_DAYS) return 1;
  return 0;
}

// --- U5: snooze helpers ---
function isSnoozed(task, now = new Date()) {
  return !!task.snoozedUntil && new Date(task.snoozedUntil) > now;
}

function snoozeUntil(preset) {
  const d = new Date();
  if (preset === "later") {
    d.setHours(d.getHours() + 3);
  } else if (preset === "tomorrow") {
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
  } else if (preset === "week") {
    d.setDate(d.getDate() + 7);
  }
  return d.toISOString();
}

function wakeSnoozed(now = new Date()) {
  let changed = false;
  state.tasks.forEach((t) => {
    if (t.snoozedUntil && new Date(t.snoozedUntil) <= now) {
      t.snoozedUntil = null;
      changed = true;
    }
  });
  return changed;
}

function formatWake(iso) {
  const d = new Date(iso);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const isTomorrow = d.toDateString() === tomorrow.toDateString();
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (isToday) return `today ${time}`;
  if (isTomorrow) return `tomorrow ${time}`;
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

// --- U4: split a multi-line brain dump into clean task lines ---
function parseBrainDump(raw) {
  return String(raw == null ? "" : raw)
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim())
    .filter((line) => line.length > 0);
}

// --- U3: time-cost helpers ---
function cycleCost(task) {
  const i = COST_CYCLE.indexOf(task.timeCost ?? null);
  task.timeCost = COST_CYCLE[(i + 1) % COST_CYCLE.length];
}

// --- U2 + U10: view helpers ---
function tasksForPriority(p) {
  return state.tasks.filter((t) => t.priority === p);
}

function visibleTasksForPriority(p, now = new Date()) {
  return state.tasks
    .filter((t) => t.priority === p && !isSnoozed(t, now))
    .sort((a, b) => a.order - b.order);
}

// --- U11: choose a random High task (falls back to next non-empty column) ---
function pickOne(tasks, now = new Date()) {
  for (const p of PRIORITIES) {
    const pool = tasks.filter((t) => t.priority === p && !isSnoozed(t, now));
    if (pool.length) {
      const chosen = pool[Math.floor(Math.random() * pool.length)];
      return { task: chosen, priority: p, fallback: p !== "high" };
    }
  }
  return { task: null, priority: null, fallback: false };
}

// --- U12: the single oldest High (or overall) task to point at on open ---
function computeNudge(tasks, now = new Date()) {
  const oldest = (arr) =>
    arr.slice().sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))[0] || null;
  const highs = tasks.filter((t) => t.priority === "high" && !isSnoozed(t, now));
  if (highs.length) return oldest(highs);
  const any = tasks.filter((t) => !isSnoozed(t, now));
  return oldest(any);
}

// --- U9: how many things got done on today's calendar day ---
function countDoneToday(done, now = new Date()) {
  const today = now.toDateString();
  return done.filter((d) => d.completedAt && new Date(d.completedAt).toDateString() === today).length;
}

function renderHeader() {
  const now = new Date();
  const hour = now.getHours();
  const greetWord = hour < 12 ? "Morning" : hour < 18 ? "Afternoon" : "Evening";
  const dayName = now.toLocaleDateString(undefined, { weekday: "long" });
  els.dayGreeting.textContent = `${greetWord}, ${dayName}`;

  const monday = new Date(now);
  const dow = (now.getDay() + 6) % 7; // 0 = Monday
  monday.setDate(now.getDate() - dow);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  const fmt = (d) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  els.weekRange.textContent = `Week of ${fmt(monday)} – ${fmt(sunday)}`;
}

function renderAll() {
  // Clear elapsed snoozes so tasks re-enter their columns (and drop out of
  // Later) even during a long-lived session, keeping stored state consistent.
  if (wakeSnoozed()) save();
  renderNudge();
  renderTasks();
  renderLater();
  renderDone();
  renderMomentum();
}

// --- U2 + U10: render each column, capped, snoozed filtered out ---
function renderTasks() {
  const now = new Date();
  PRIORITIES.forEach((p) => {
    const ul = els.lists[p];
    ul.innerHTML = "";
    const all = visibleTasksForPriority(p, now);
    const cap = state.settings.columnCap;
    const expanded = expandedCols.has(p);
    const shown = expanded ? all : all.slice(0, cap);

    shown.forEach((task) => ul.appendChild(buildTaskItem(task, now)));

    if (all.length > cap) {
      const li = document.createElement("li");
      li.className = "overflow-row";
      const btn = document.createElement("button");
      btn.className = "overflow-btn";
      btn.type = "button";
      btn.textContent = expanded ? "show less" : `show ${all.length - cap} more`;
      btn.addEventListener("click", () => {
        if (expanded) expandedCols.delete(p);
        else expandedCols.add(p);
        renderTasks();
      });
      li.appendChild(btn);
      ul.appendChild(li);
    }
  });
}

function syncCostBadge(badge, task) {
  const label = task.timeCost ? COST_LABELS[task.timeCost] : "size";
  badge.textContent = label;
  badge.className = "cost-badge";
  if (!task.timeCost) {
    badge.classList.add("unset");
  } else {
    badge.classList.add("cost-" + task.timeCost);
  }
  badge.title = task.timeCost ? "Change time cost" : "Set time cost";
}

function buildTaskItem(task, now = new Date()) {
  const li = document.createElement("li");
  li.className = "task-item";
  const sl = staleLevel(task, now);
  if (sl === 1) li.classList.add("stale-1");
  if (sl === 2) li.classList.add("stale-2");
  li.draggable = true;
  li.dataset.id = task.id;

  const main = document.createElement("div");
  main.className = "task-main";

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.title = "Mark as done";
  checkbox.addEventListener("change", () => {
    const rect = li.getBoundingClientRect();
    completeTask(task.id, rect);
  });

  const text = document.createElement("span");
  text.className = "task-text";
  text.textContent = task.text;

  // U3: time-cost badge (cycles null -> quick -> medium -> big).
  const cost = document.createElement("button");
  cost.type = "button";
  syncCostBadge(cost, task);
  cost.addEventListener("click", () => {
    cycleCost(task);
    touch(task);
    save();
    renderTasks();
  });

  // U2: age tag.
  const age = ageLabel(task, now);
  let ageEl = null;
  if (age) {
    ageEl = document.createElement("span");
    ageEl.className = "age-tag";
    ageEl.textContent = age;
  }

  // U6: break-down button (reveals the subtask input).
  const breakBtn = document.createElement("button");
  breakBtn.type = "button";
  breakBtn.className = "icon-btn";
  breakBtn.textContent = "⑃";
  breakBtn.title = "Break into steps";

  const noteBtn = document.createElement("button");
  noteBtn.className = "icon-btn note-btn";
  noteBtn.type = "button";
  noteBtn.textContent = "✎";

  // U5: snooze button (toggles inline snooze options).
  const snoozeBtn = document.createElement("button");
  snoozeBtn.type = "button";
  snoozeBtn.className = "icon-btn";
  snoozeBtn.textContent = "💤";
  snoozeBtn.title = "Snooze to Later";

  const del = document.createElement("button");
  del.className = "icon-btn del-btn";
  del.type = "button";
  del.textContent = "✕";
  del.title = "Delete";
  del.addEventListener("click", () => deleteTask(task.id));

  main.appendChild(checkbox);
  main.appendChild(text);
  if (ageEl) main.appendChild(ageEl);
  main.appendChild(cost);
  main.appendChild(breakBtn);
  main.appendChild(noteBtn);
  main.appendChild(snoozeBtn);
  main.appendChild(del);

  // U5: inline snooze options row.
  const snoozeRow = document.createElement("div");
  snoozeRow.className = "snooze-row hidden";
  [["Later today", "later"], ["Tomorrow", "tomorrow"], ["Next week", "week"]].forEach(
    ([label, preset]) => {
      const opt = document.createElement("button");
      opt.type = "button";
      opt.className = "snooze-opt";
      opt.textContent = label;
      opt.addEventListener("click", () => {
        task.snoozedUntil = snoozeUntil(preset);
        save();
        renderAll();
      });
      snoozeRow.appendChild(opt);
    }
  );
  snoozeBtn.addEventListener("click", () => snoozeRow.classList.toggle("hidden"));

  // Inline note: a collapsed preview and an editable textarea (existing feature).
  const noteWrap = document.createElement("div");
  noteWrap.className = "task-note";

  const preview = document.createElement("div");
  preview.className = "note-preview";

  const textarea = document.createElement("textarea");
  textarea.className = "note-input";
  textarea.placeholder = "Add a note…";
  textarea.rows = 2;
  textarea.maxLength = 500;
  textarea.value = task.note || "";

  noteWrap.appendChild(preview);
  noteWrap.appendChild(textarea);

  const syncNoteUI = () => {
    const value = textarea.value;
    const hasNote = value.trim().length > 0;
    const open = noteWrap.classList.contains("open");
    preview.textContent = value;
    preview.style.display = !open && hasNote ? "block" : "none";
    textarea.style.display = open ? "block" : "none";
    noteBtn.classList.toggle("has-note", hasNote);
    noteBtn.title = hasNote ? "Edit note" : "Add note";
  };

  const openNote = () => {
    noteWrap.classList.add("open");
    syncNoteUI();
    textarea.focus();
  };

  noteBtn.addEventListener("click", openNote);
  preview.addEventListener("click", openNote);

  textarea.addEventListener("focus", () => {
    li.draggable = false;
  });
  textarea.addEventListener("blur", () => {
    li.draggable = true;
    noteWrap.classList.remove("open");
    syncNoteUI();
  });
  textarea.addEventListener("input", () => {
    task.note = textarea.value;
    touch(task);
    noteBtn.classList.toggle("has-note", textarea.value.trim().length > 0);
    save();
  });

  syncNoteUI();

  // U6: subtasks checklist + add input.
  const subtasks = buildSubtasks(task, li, breakBtn);

  li.appendChild(main);
  li.appendChild(snoozeRow);
  li.appendChild(noteWrap);
  li.appendChild(subtasks);

  li.addEventListener("dragstart", (e) => {
    li.classList.add("dragging");
    e.dataTransfer.setData("text/plain", task.id);
    e.dataTransfer.effectAllowed = "move";
  });
  li.addEventListener("dragend", () => {
    li.classList.remove("dragging");
    // Persist whatever order the DOM now shows. `drop` already commits on a
    // valid target; this also covers drags that end off any task-list (dropped
    // on the header/footer/toast or outside the window), which would otherwise
    // be silently reverted by the next re-render. Idempotent after a real drop.
    commitOrderFromDOM();
  });

  return li;
}

// --- U6: manual break-down into 2-3 subtasks, tracked as a checklist ---
function buildSubtasks(task, li, breakBtn) {
  const wrap = document.createElement("div");
  wrap.className = "subtasks";

  const progress = document.createElement("div");
  progress.className = "subtask-progress";

  const list = document.createElement("ul");
  list.className = "subtask-list";

  const addWrap = document.createElement("div");
  addWrap.className = "subtask-add";
  const input = document.createElement("input");
  input.type = "text";
  input.className = "subtask-input";
  input.placeholder = "Add a step, press Enter…";
  input.maxLength = 140;
  addWrap.appendChild(input);

  const syncProgress = () => {
    if (!task.subtasks.length) {
      progress.style.display = "none";
      return;
    }
    const done = task.subtasks.filter((s) => s.done).length;
    progress.style.display = "block";
    progress.textContent = `${done}/${task.subtasks.length} steps`;
  };

  const addSubtaskRow = (sub) => {
    const row = document.createElement("li");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = !!sub.done;
    const label = document.createElement("span");
    label.className = "subtask-text" + (sub.done ? " done" : "");
    label.textContent = sub.text;
    cb.addEventListener("change", () => {
      sub.done = cb.checked;
      label.classList.toggle("done", sub.done);
      touch(task);
      save();
      syncProgress();
    });
    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "subtask-del";
    rm.textContent = "✕";
    rm.title = "Remove step";
    rm.addEventListener("click", () => {
      task.subtasks = task.subtasks.filter((x) => x !== sub);
      row.remove();
      touch(task);
      save();
      syncProgress();
    });
    row.appendChild(cb);
    row.appendChild(label);
    row.appendChild(rm);
    list.appendChild(row);
  };

  task.subtasks.forEach(addSubtaskRow);
  syncProgress();

  // Reveal the input on demand; keep it open when steps already exist.
  breakBtn.addEventListener("click", () => {
    addWrap.classList.add("open");
    input.focus();
  });
  if (task.subtasks.length) addWrap.classList.add("open");

  input.addEventListener("focus", () => {
    li.draggable = false;
  });
  input.addEventListener("blur", () => {
    li.draggable = true;
    if (!task.subtasks.length) addWrap.classList.remove("open");
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      const value = input.value.trim();
      if (!value) return;
      const sub = { id: uid(), text: value, done: false };
      task.subtasks.push(sub);
      addSubtaskRow(sub);
      input.value = "";
      touch(task);
      save();
      syncProgress();
      input.focus();
    } else if (e.key === "Escape") {
      input.value = "";
      input.blur();
    }
  });

  wrap.appendChild(progress);
  wrap.appendChild(list);
  wrap.appendChild(addWrap);
  return wrap;
}

function getDragAfterElement(container, y) {
  const items = [...container.querySelectorAll(".task-item:not(.dragging)")];
  return items.reduce(
    (closest, child) => {
      const box = child.getBoundingClientRect();
      const offset = y - box.top - box.height / 2;
      if (offset < 0 && offset > closest.offset) {
        return { offset, element: child };
      }
      return closest;
    },
    { offset: Number.NEGATIVE_INFINITY, element: null }
  ).element;
}

function setupDragTargets() {
  PRIORITIES.forEach((p) => {
    const ul = els.lists[p];
    ul.addEventListener("dragover", (e) => {
      e.preventDefault();
      ul.classList.add("drag-over");
      const afterEl = getDragAfterElement(ul, e.clientY);
      const dragging = document.querySelector(".task-item.dragging");
      if (!dragging) return;
      if (afterEl == null) {
        ul.appendChild(dragging);
      } else {
        ul.insertBefore(dragging, afterEl);
      }
    });
    ul.addEventListener("dragleave", () => {
      ul.classList.remove("drag-over");
    });
    ul.addEventListener("drop", (e) => {
      e.preventDefault();
      ul.classList.remove("drag-over");
      commitOrderFromDOM();
    });
  });
}

function commitOrderFromDOM() {
  // Phase 1: collect the DOM-visible order for every column BEFORE reassigning
  // any priority, so a task dragged between columns is attributed to exactly one
  // column (its new DOM home) rather than lingering in its old column's bucket.
  const domOrder = {};
  const inDom = new Set();
  PRIORITIES.forEach((p) => {
    domOrder[p] = [...els.lists[p].children]
      .filter((li) => li.classList.contains("task-item")) // skip overflow row
      .map((li) => li.dataset.id);
    domOrder[p].forEach((id) => inDom.add(id));
  });

  // Phase 2: for each column append that priority's not-in-DOM tasks (cap-hidden
  // or snoozed) after the visible ones, preserving their prior relative order,
  // then reassign contiguous order indices across the whole bucket. Reindexing
  // only the visible tasks would collide their order values with the hidden ones.
  PRIORITIES.forEach((p) => {
    const hidden = state.tasks
      .filter((t) => t.priority === p && !inDom.has(t.id))
      .sort((a, b) => a.order - b.order)
      .map((t) => t.id);
    [...domOrder[p], ...hidden].forEach((id, index) => {
      const task = state.tasks.find((t) => t.id === id);
      if (!task) return;
      const changed = task.priority !== p || task.order !== index;
      task.priority = p;
      task.order = index;
      if (changed) touch(task);
    });
  });
  save();
  renderTasks();
}

function addTasksFromLines(lines, priority, cost) {
  let added = 0;
  lines.forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const maxOrder = tasksForPriority(priority).length;
    const iso = nowIso();
    state.tasks.push({
      id: uid(),
      text: trimmed,
      priority,
      order: maxOrder,
      note: "",
      createdAt: iso,
      lastTouchedAt: iso,
      timeCost: cost || null,
      snoozedUntil: null,
      subtasks: [],
    });
    added++;
  });
  if (added) {
    save();
    renderAll();
  }
  return added;
}

// --- U7: delete with undo ---
function deleteTask(id) {
  const idx = state.tasks.findIndex((t) => t.id === id);
  if (idx === -1) return;
  const [removed] = state.tasks.splice(idx, 1);
  save();
  renderAll();
  showUndoToast("Task deleted", () => {
    state.tasks.push(removed);
    save();
    renderAll();
  });
}

// --- U7 + U8: complete with undo and a micro-celebration ---
function completeTask(id, anchorRect) {
  const idx = state.tasks.findIndex((t) => t.id === id);
  if (idx === -1) return;
  const [task] = state.tasks.splice(idx, 1);
  const doneEntry = {
    id: task.id,
    text: task.text,
    priority: task.priority,
    note: task.note || "",
    completedAt: nowIso(),
  };
  state.done.unshift(doneEntry);
  save();
  renderAll();
  celebrate(anchorRect);
  showUndoToast("Task completed", () => {
    state.done = state.done.filter((d) => d !== doneEntry);
    state.tasks.push(task);
    save();
    renderAll();
  });
}

// --- U8: confetti + optional sound, reduced-motion aware ---
function celebrate(anchorRect) {
  const reduce =
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!reduce && anchorRect) spawnConfetti(anchorRect);
  if (state.settings.sound) playBlip();
}

function spawnConfetti(rect) {
  const colors = ["#ef6a5f", "#f0b93d", "#5fbf7a", "#7c9eff"];
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const count = 12;
  for (let i = 0; i < count; i++) {
    const dot = document.createElement("div");
    dot.className = "confetti";
    dot.style.left = cx + "px";
    dot.style.top = cy + "px";
    dot.style.background = colors[i % colors.length];
    const angle = (Math.PI * 2 * i) / count;
    const dist = 34 + Math.random() * 34;
    dot.style.setProperty("--dx", Math.cos(angle) * dist + "px");
    dot.style.setProperty("--dy", Math.sin(angle) * dist - 22 + "px");
    document.body.appendChild(dot);
    setTimeout(() => dot.remove(), 720);
  }
}

function playBlip() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(660, audioCtx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(990, audioCtx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.2);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.2);
  } catch (e) {}
}

// --- Toast (shared by undo and transient flashes) ---
function showToast(message, actionLabel, actionFn, ms) {
  clearTimeout(undoTimer);
  const toast = els.undoToast;
  toast.innerHTML = "";
  const span = document.createElement("span");
  span.textContent = message;
  toast.appendChild(span);
  if (actionLabel) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "undo-btn";
    btn.textContent = actionLabel;
    btn.addEventListener("click", () => {
      clearTimeout(undoTimer);
      hideToast();
      if (actionFn) actionFn();
    });
    toast.appendChild(btn);
  }
  toast.classList.add("show");
  undoTimer = setTimeout(hideToast, ms || UNDO_MS);
}

function hideToast() {
  els.undoToast.classList.remove("show");
}

function showUndoToast(message, restoreFn) {
  showToast(message, "Undo", restoreFn, UNDO_MS);
}

function flash(message) {
  showToast(message, null, null, FLASH_MS);
}

// --- U9: ambient "N done today" ---
function renderMomentum() {
  const n = countDoneToday(state.done, new Date());
  if (n <= 0) {
    els.momentum.textContent = "";
    els.momentum.classList.add("hidden");
    return;
  }
  els.momentum.classList.remove("hidden");
  els.momentum.textContent = `🔥 ${n} done today`;
}

// --- U12: on-open nudge banner ---
function renderNudge() {
  const banner = els.nudgeBanner;
  banner.innerHTML = "";
  if (nudgeDismissed) {
    banner.classList.add("hidden");
    return;
  }
  const task = computeNudge(state.tasks, new Date());
  if (!task) {
    banner.classList.add("hidden");
    return;
  }
  banner.classList.remove("hidden");

  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.title = "Mark as done";
  cb.addEventListener("change", () => {
    const rect = banner.getBoundingClientRect();
    completeTask(task.id, rect);
  });

  const label = document.createElement("span");
  label.className = "nudge-label";
  label.textContent = "Start here";

  const txt = document.createElement("span");
  txt.className = "nudge-text";
  txt.textContent = task.text;

  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.className = "nudge-dismiss";
  dismiss.textContent = "✕";
  dismiss.title = "Dismiss for now";
  dismiss.addEventListener("click", () => {
    nudgeDismissed = true;
    banner.classList.add("hidden");
  });

  banner.appendChild(cb);
  banner.appendChild(label);
  banner.appendChild(txt);
  banner.appendChild(dismiss);
}

// --- U5: Later (snoozed) section ---
function renderLater() {
  const now = new Date();
  const snoozed = state.tasks
    .filter((t) => isSnoozed(t, now))
    .sort((a, b) => new Date(a.snoozedUntil) - new Date(b.snoozedUntil));

  els.laterList.innerHTML = "";
  els.laterCount.textContent = snoozed.length;
  els.laterEmpty.classList.toggle("hidden", snoozed.length > 0);

  snoozed.forEach((task) => {
    const li = document.createElement("li");
    li.className = "later-item";

    const text = document.createElement("span");
    text.className = "later-text";
    text.textContent = task.text;

    const when = document.createElement("span");
    when.className = "later-when";
    when.textContent = "until " + formatWake(task.snoozedUntil);

    const wake = document.createElement("button");
    wake.type = "button";
    wake.className = "text-btn";
    wake.textContent = "wake now";
    wake.addEventListener("click", () => {
      task.snoozedUntil = null;
      touch(task);
      save();
      renderAll();
    });

    li.appendChild(text);
    li.appendChild(when);
    li.appendChild(wake);
    els.laterList.appendChild(li);
  });
}

function formatDoneDate(iso) {
  const d = new Date(iso);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday = d.toDateString() === yesterday.toDateString();
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (isToday) return `Today, ${time}`;
  if (isYesterday) return `Yesterday, ${time}`;
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

function renderDone() {
  els.doneList.innerHTML = "";
  els.doneCount.textContent = state.done.length;
  els.doneEmpty.classList.toggle("hidden", state.done.length > 0);

  state.done.forEach((item) => {
    const li = document.createElement("li");
    li.className = "done-item";

    const row = document.createElement("div");
    row.className = "done-main";

    const check = document.createElement("span");
    check.className = "check";
    check.textContent = "✓";

    const text = document.createElement("span");
    text.className = "done-text";
    text.textContent = item.text;

    const date = document.createElement("span");
    date.className = "done-date";
    date.textContent = formatDoneDate(item.completedAt);

    row.appendChild(check);
    row.appendChild(text);
    row.appendChild(date);
    li.appendChild(row);

    if (item.note && item.note.trim()) {
      const note = document.createElement("div");
      note.className = "done-note";
      note.textContent = item.note;
      li.appendChild(note);
    }

    els.doneList.appendChild(li);
  });
}

function syncSoundToggle() {
  els.soundToggle.textContent = state.settings.sound ? "🔊 Sound: on" : "🔈 Sound: off";
}

// --- U11: highlight a chosen task, expanding its column if hidden ---
function highlightTask(id) {
  const li = document.querySelector(`.task-item[data-id="${id}"]`);
  if (!li) return;
  li.classList.add("picked");
  li.scrollIntoView({ behavior: "smooth", block: "center" });
  setTimeout(() => li.classList.remove("picked"), 2000);
}

function setupStaticListeners() {
  // U4: brain-dump — Enter submits, Shift+Enter adds a newline.
  els.taskInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      els.addForm.requestSubmit();
    }
  });

  els.addForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const lines = parseBrainDump(els.taskInput.value);
    const priority = els.prioritySelect.value;
    const cost = els.costSelect.value || null;
    addTasksFromLines(lines, priority, cost);
    els.taskInput.value = "";
    els.costSelect.value = "";
    els.taskInput.focus();
  });

  // U11: pick one for me.
  els.pickOneBtn.addEventListener("click", () => {
    const now = new Date();
    const { task, priority, fallback } = pickOne(state.tasks, now);
    if (!task) {
      flash("No tasks to pick — add one first.");
      return;
    }
    const all = visibleTasksForPriority(priority, now);
    const idx = all.findIndex((t) => t.id === task.id);
    if (idx >= state.settings.columnCap) expandedCols.add(priority);
    renderTasks();
    highlightTask(task.id);
    if (fallback) flash(`High is empty — picked from ${PRIORITY_NAMES[priority]}.`);
  });

  els.toggleDone.addEventListener("click", () => {
    const hidden = els.doneSection.classList.toggle("hidden");
    els.toggleArrow.textContent = hidden ? "▾" : "▴";
  });

  els.toggleLater.addEventListener("click", () => {
    const hidden = els.laterSection.classList.toggle("hidden");
    els.laterArrow.textContent = hidden ? "▾" : "▴";
  });

  els.soundToggle.addEventListener("click", () => {
    state.settings.sound = !state.settings.sound;
    save();
    syncSoundToggle();
    if (state.settings.sound) playBlip();
  });

  els.clearDone.addEventListener("click", () => {
    if (state.done.length === 0) return;
    if (confirm("Clear your entire Did Do log? This can't be undone.")) {
      state.done = [];
      save();
      renderDone();
      renderMomentum();
    }
  });
}

async function init() {
  await load();
  migrateState();
  wakeSnoozed();
  save(); // persist normalized shape + any auto-wakes
  renderHeader();
  renderAll();
  syncSoundToggle();
  setupDragTargets();
  setupStaticListeners();
  els.taskInput.focus();
}

init();
