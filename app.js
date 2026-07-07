// This Week — a tiny priority todo list for the new tab page.
// State shape: { tasks: [{id, text, priority, order}], done: [{id, text, priority, completedAt}] }

const STORAGE_KEY = "thisWeekState";
const PRIORITIES = ["high", "med", "low"];

let state = { tasks: [], done: [] };

const els = {
  dayGreeting: document.getElementById("dayGreeting"),
  weekRange: document.getElementById("weekRange"),
  addForm: document.getElementById("addForm"),
  taskInput: document.getElementById("taskInput"),
  prioritySelect: document.getElementById("prioritySelect"),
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
};

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function load() {
  return new Promise((resolve) => {
    if (chrome?.storage?.local) {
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
  if (chrome?.storage?.local) {
    chrome.storage.local.set({ [STORAGE_KEY]: state });
  } else {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }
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

function tasksForPriority(p) {
  return state.tasks
    .filter((t) => t.priority === p)
    .sort((a, b) => a.order - b.order);
}

function renderTasks() {
  PRIORITIES.forEach((p) => {
    const ul = els.lists[p];
    ul.innerHTML = "";
    tasksForPriority(p).forEach((task) => {
      ul.appendChild(buildTaskItem(task));
    });
  });
}

function buildTaskItem(task) {
  const li = document.createElement("li");
  li.className = "task-item";
  li.draggable = true;
  li.dataset.id = task.id;

  const main = document.createElement("div");
  main.className = "task-main";

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.title = "Mark as done";
  checkbox.addEventListener("change", () => completeTask(task.id));

  const text = document.createElement("span");
  text.className = "task-text";
  text.textContent = task.text;

  const noteBtn = document.createElement("button");
  noteBtn.className = "note-btn";
  noteBtn.textContent = "✎";

  const del = document.createElement("button");
  del.className = "del-btn";
  del.textContent = "✕";
  del.title = "Delete";
  del.addEventListener("click", () => deleteTask(task.id));

  main.appendChild(checkbox);
  main.appendChild(text);
  main.appendChild(noteBtn);
  main.appendChild(del);

  // Inline note: a collapsed preview and an editable textarea.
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

  // Disable dragging while typing so text selection works inside the note.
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
    noteBtn.classList.toggle("has-note", textarea.value.trim().length > 0);
    save();
  });

  syncNoteUI();

  li.appendChild(main);
  li.appendChild(noteWrap);

  li.addEventListener("dragstart", (e) => {
    li.classList.add("dragging");
    e.dataTransfer.setData("text/plain", task.id);
    e.dataTransfer.effectAllowed = "move";
  });
  li.addEventListener("dragend", () => {
    li.classList.remove("dragging");
  });

  return li;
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
  PRIORITIES.forEach((p) => {
    const ul = els.lists[p];
    [...ul.children].forEach((li, index) => {
      const task = state.tasks.find((t) => t.id === li.dataset.id);
      if (task) {
        task.priority = p;
        task.order = index;
      }
    });
  });
  save();
}

function addTask(text, priority) {
  const trimmed = text.trim();
  if (!trimmed) return;
  const maxOrder = tasksForPriority(priority).length;
  state.tasks.push({ id: uid(), text: trimmed, priority, order: maxOrder, note: "" });
  save();
  renderTasks();
}

function deleteTask(id) {
  state.tasks = state.tasks.filter((t) => t.id !== id);
  save();
  renderTasks();
}

function completeTask(id) {
  const idx = state.tasks.findIndex((t) => t.id === id);
  if (idx === -1) return;
  const [task] = state.tasks.splice(idx, 1);
  state.done.unshift({
    id: task.id,
    text: task.text,
    priority: task.priority,
    note: task.note || "",
    completedAt: new Date().toISOString(),
  });
  save();
  renderTasks();
  renderDone();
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

function setupStaticListeners() {
  els.addForm.addEventListener("submit", (e) => {
    e.preventDefault();
    addTask(els.taskInput.value, els.prioritySelect.value);
    els.taskInput.value = "";
    els.taskInput.focus();
  });

  els.toggleDone.addEventListener("click", () => {
    const hidden = els.doneSection.classList.toggle("hidden");
    els.toggleArrow.textContent = hidden ? "▾" : "▴";
  });

  els.clearDone.addEventListener("click", () => {
    if (state.done.length === 0) return;
    if (confirm("Clear your entire Did Do log? This can't be undone.")) {
      state.done = [];
      save();
      renderDone();
    }
  });
}

async function init() {
  await load();
  renderHeader();
  renderTasks();
  renderDone();
  setupDragTargets();
  setupStaticListeners();
  els.taskInput.focus();
}

init();
