/* ─────────────────────────────────────────────────────────────────
   UPLOAD & DRAG-DROP
───────────────────────────────────────────────────────────────── */
function updateFileName() {
  const input = document.getElementById("fileInput");
  const label = document.getElementById("fileNameLabel");
  if (input && label) {
    label.textContent = input.files.length
      ? input.files[0].name
      : "Drag & drop a PDF here or click to browse";
  }
}

async function uploadFile() {
  const input = document.getElementById("fileInput");
  const file = input.files[0];
  if (!file) return showToast("Please select a PDF file first.", true);

  const btn = document.getElementById("processBtn");
  const origText = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = "⏳ Processing...";

  const formData = new FormData();
  formData.append("file", file);

  try {
    const res = await fetch(`${API_BASE}/upload`, {
      method: "POST",
      headers: { "X-Client-Id": getClientId() },
      body: formData
    });
    if (!res.ok) throw new Error("Upload failed");
    const data = await res.json();

    topicsList = Object.values(data.structured_topics).flat();
    completedSet.clear();
    priorityMap = {};
    marksMap = {};
    timetableData = [];

    document.getElementById("topicCount").textContent =
      `✅ ${topicsList.length} study units generated from "${file.name}".`;

    renderTopicsTable();
    renderMarksTable();
    saveToHistory(file.name);
    saveWorkspaceState();
    updateProgress();
    showToast(`Generated ${topicsList.length} study units!`);

    addSystemNote(`📄 Syllabus loaded: ${topicsList.length} study units from "${file.name}". Ask me anything about your topics!`);
  } catch (e) {
    showToast("Could not connect to backend on port 8000.", true);
  } finally {
    btn.disabled = false;
    btn.innerHTML = origText;
  }
}

/* ─────────────────────────────────────────────────────────────────
   HISTORY
───────────────────────────────────────────────────────────────── */
function saveToHistory(filename) {
  let history = JSON.parse(localStorage.getItem("history")) || [];
  history.unshift({
    filename,
    topics: topicsList,
    timetable: timetableData,
    savedAt: new Date().toLocaleString()
  });
  localStorage.setItem("history", JSON.stringify(history.slice(0, 20)));
  loadHistory();
}

function loadHistory() {
  let history = JSON.parse(localStorage.getItem("history")) || [];
  const list = document.getElementById("historyList");
  if (!list) return;
  list.innerHTML = "";

  if (history.length === 0) {
    list.innerHTML = `<li style="color:var(--text-muted);font-style:italic;">No upload history yet.</li>`;
    return;
  }

  history.forEach((item, index) => {
    const li = document.createElement("li");
    li.className = "history-item";
    li.onclick = () => loadHistoryItem(index);
    li.innerHTML = `
  <div>
    <strong>📄 ${escapeHtml(item.filename)}</strong>
    <div class="history-meta">${(item.topics || []).length} units • ${escapeHtml(item.savedAt || "Saved")}</div>
  </div>
  <span style="color:var(--primary);font-weight:600;font-size:0.84rem;">Load →</span>
`;
    list.appendChild(li);
  });
}

function loadHistoryItem(index) {
  let history = JSON.parse(localStorage.getItem("history")) || [];
  let item = history[index];
  if (!item) return;
  topicsList = item.topics || [];
  timetableData = item.timetable || [];
  completedSet.clear();
  renderTopicsTable();
  renderMarksTable();
  renderTimetableFromData();
  saveWorkspaceState();
  updateProgress();
  show('upload');
  showToast(`Loaded "${item.filename}"`);
}

async function clearHistory() {
  if (!confirm("Are you sure you want to delete all the files!!")) return;
  try {
    const res = await fetch(`${API_BASE}/history`, {
      method: "DELETE",
      headers: { "X-Client-Id": getClientId() }
    });
    if (!res.ok) throw new Error(`Server error ${res.status}`);
    const data = await res.json();
    localStorage.removeItem("history");
    loadHistory();
    const total = (data.deleted_uploads || 0) + (data.deleted_text_files || 0);
    showToast(`Deleted ${total} file(s) permanently.`);
  } catch (e) {
    showToast("Could not delete backend files. Make sure FastAPI is running on port 8000.", true);
  }
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, m => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[m]));
}

/* ─────────────────────────────────────────────────────────────────
   SYLLABUS TABLE & FILTERS
───────────────────────────────────────────────────────────────── */
function renderTopicsTable() {
  const table = document.getElementById("topicsTable");
  const filterBar = document.getElementById("topicFilterBar");
  if (!table) return;

  if (topicsList.length === 0) {
    table.innerHTML = `<tr><td style="text-align:center;color:var(--text-muted);padding:26px;">Upload a syllabus PDF above to generate your 36 study units.</td></tr>`;
    if (filterBar) filterBar.style.display = "none";
    return;
  }

  if (filterBar) filterBar.style.display = "flex";
  table.innerHTML = "<thead><tr><th>#</th><th>Study Unit</th><th>Priority</th><th>Done</th></tr></thead><tbody></tbody>";
  const tbody = table.querySelector("tbody");

  topicsList.forEach((topic, index) => {
    const row = tbody.insertRow();
    const isRevision = topic.toLowerCase().startsWith("revision");
    const isDone = completedSet.has(index);
    const prio = priorityMap[index] || (isRevision ? "Low" : "High");

    if (isRevision) row.classList.add("revision-row");
    if (isDone) row.classList.add("completed-row");
    row.dataset.index = index;
    row.dataset.topic = topic.toLowerCase();
    row.dataset.priority = prio;
    row.dataset.done = isDone ? "1" : "0";

    row.insertCell(0).innerText = index + 1;
    row.insertCell(1).innerText = topic;

    const select = document.createElement("select");
    select.className = `priority-select priority-${prio}`;
    ["High", "Medium", "Low"].forEach(level => {
      const opt = document.createElement("option");
      opt.text = level;
      opt.value = level;
      select.add(opt);
    });
    select.value = prio;
    select.onchange = () => {
      priorityMap[index] = select.value;
      select.className = `priority-select priority-${select.value}`;
      row.dataset.priority = select.value;
      saveWorkspaceState();
      applyTopicFilters();
    };
    row.insertCell(2).appendChild(select);

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "topic-checkbox";
    checkbox.checked = isDone;
    checkbox.onchange = () => {
      if (checkbox.checked) {
        completedSet.add(index);
        row.classList.add("completed-row");
        row.dataset.done = "1";
        bumpStreakForToday();
      } else {
        completedSet.delete(index);
        row.classList.remove("completed-row");
        row.dataset.done = "0";
      }
      saveWorkspaceState();
      updateProgress();
      applyTopicFilters();
    };
    row.insertCell(3).appendChild(checkbox);
  });

  applyTopicFilters();
}

function applyTopicFilters() {
  const q = (document.getElementById("topicSearch")?.value || "").trim().toLowerCase();
  const pFilt = document.getElementById("priorityFilter")?.value || "all";
  const sFilt = document.getElementById("statusFilter")?.value || "all";
  const rows = document.querySelectorAll("#topicsTable tbody tr");

  rows.forEach(row => {
    const matchText = !q || row.dataset.topic.includes(q);
    const matchPrio = pFilt === "all" || row.dataset.priority === pFilt;
    const matchStatus = sFilt === "all" || (sFilt === "done" ? row.dataset.done === "1" : row.dataset.done === "0");
    row.style.display = (matchText && matchPrio && matchStatus) ? "" : "none";
  });
}

function renderMarksTable() {
  const table = document.getElementById("marksTable");
  if (!table) return;
  table.innerHTML = "<thead><tr><th>Study Unit</th><th>Max Marks</th><th>Obtained</th><th>%</th></tr></thead><tbody></tbody>";
  const tbody = table.querySelector("tbody");

  if (topicsList.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" style="text-align:center;color:var(--text-muted);padding:16px;">No study units loaded yet.</td></tr>`;
    return;
  }

  topicsList.slice(0, 5).forEach((topic, i) => {
    const row = tbody.insertRow();
    row.insertCell(0).innerText = topic;
    row.insertCell(1).innerText = "100";

    const obtainedCell = row.insertCell(2);
    const input = document.createElement("input");
    input.type = "number";
    input.min = "0";
    input.max = "100";
    input.value = marksMap[i] !== undefined ? marksMap[i] : "0";
    input.className = "num-input";
    input.style.width = "74px";
    input.dataset.row = i;
    input.oninput = () => updateMarksPercent(input);
    obtainedCell.appendChild(input);

    const pctCell = row.insertCell(3);
    pctCell.id = `marksPct_${i}`;
    pctCell.style.fontWeight = "700";
    updateMarksPercent(input, false);
  });
}

function updateMarksPercent(input, persist = true) {
  const val = Math.min(100, Math.max(0, parseFloat(input.value) || 0));
  const idx = input.dataset.row;
  if (persist) {
    marksMap[idx] = val;
    saveWorkspaceState();
  }
  const pctCell = document.getElementById(`marksPct_${idx}`);
  if (pctCell) {
    pctCell.textContent = val + "%";
    pctCell.style.color = val >= 75 ? "#1cc88a" : val >= 40 ? "#f6c23e" : "#e74a3b";
  }
}

/* ─────────────────────────────────────────────────────────────────
   TIMETABLE & CALENDAR
───────────────────────────────────────────────────────────────── */
function getLocalDayStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function dayDiff(fromStr, toStr) {
  const [fy, fm, fd] = fromStr.split("-").map(Number);
  const [ty, tm, td] = toStr.split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000);
}

function generateTimetable() {
  if (topicsList.length === 0) return showToast("Please upload and process a syllabus PDF first.", true);

  const days = Math.max(1, Math.min(365, parseInt(document.getElementById("days").value) || 36));
  const units = topicsList;
  const base = Math.floor(units.length / days);
  const extras = units.length % days;

  let idx = 0;
  timetableData = [];

  for (let d = 1; d <= days && idx < units.length; d++) {
    const count = base + (d <= extras ? 1 : 0);
    const dayUnits = units.slice(idx, idx + count);
    idx += count;
    if (dayUnits.length > 0) timetableData.push({ day: d, topics: dayUnits });
  }

  const insights = document.getElementById("rebalanceInsights");
  if (insights) insights.style.display = "none";

  saveWorkspaceState();
  renderTimetableFromData();
  updateStatsStrip();
  showToast(`Timetable generated across ${timetableData.length} days!`);
}

function rebalanceTimetable() {
  if (topicsList.length === 0) return showToast("Please upload and process a syllabus PDF first.", true);

  const pending = [];
  topicsList.forEach((topic, i) => {
    if (completedSet.has(i)) return;
    const prio = priorityMap[i] || (topic.toLowerCase().startsWith("revision") ? "Low" : "High");
    const hasMark = marksMap[i] !== undefined && marksMap[i] !== "" && !isNaN(parseFloat(marksMap[i]));
    const mark = hasMark ? parseFloat(marksMap[i]) : null;
    const isWeak = mark !== null && mark < 60;

    let weight = prio === "High" ? 20 : prio === "Medium" ? 10 : 0;
    if (isWeak) weight += 100 + (60 - mark);

    pending.push({ index: i, topic, prio, mark, isWeak, weight });
  });

  if (pending.length === 0) {
    return showToast("All study units are already completed! 🎉");
  }

  // Sort weakest & highest-priority units first
  pending.sort((a, b) => b.weight - a.weight || a.index - b.index);

  // Determine target days (from Exam Date if provided, else Study Days input)
  let days = Math.max(1, Math.min(365, parseInt(document.getElementById("days").value, 10) || 36));
  let examDaysLeft = null;
  const examVal = document.getElementById("examDateInput")?.value;
  if (examVal) {
    const diff = dayDiff(getLocalDayStr(), examVal);
    if (diff >= 1) {
      examDaysLeft = Math.min(365, diff);
      days = examDaysLeft;
      const daysEl = document.getElementById("days");
      if (daysEl) daysEl.value = days;
    } else {
      showToast("Exam date must be in the future; using Study Days instead.", true);
    }
  }

  // Build main schedule + spaced-repetition reviews for weak units
  const dayBuckets = Array.from({ length: days }, () => []);
  const weakUnits = pending.filter(u => u.isWeak);
  const base = Math.floor(pending.length / days);
  const extras = pending.length % days;

  let cursor = 0;
  const weakPlacement = [];
  for (let d = 0; d < days && cursor < pending.length; d++) {
    const count = base + (d < extras ? 1 : 0);
    for (let k = 0; k < count && cursor < pending.length; k++) {
      const item = pending[cursor++];
      const label = item.isWeak ? `${item.topic} [WEAK:${Math.round(item.mark)}%]` : item.topic;
      dayBuckets[d].push(label);
      if (item.isWeak) weakPlacement.push({ dayIdx: d, topic: item.topic });
    }
  }

  // Schedule spaced-repetition review 2-3 days after each weak unit
  weakPlacement.forEach(w => {
    const revDay = Math.min(days - 1, w.dayIdx + 2);
    dayBuckets[revDay].push(`Spaced Review - ${w.topic} [REVIEW]`);
  });

  timetableData = [];
  dayBuckets.forEach((items, idx) => {
    if (items.length > 0) timetableData.push({ day: idx + 1, topics: items });
  });

  // Render Weakness & Rebalance Insights banner
  const insights = document.getElementById("rebalanceInsights");
  if (insights) {
    insights.style.display = "grid";
    insights.innerHTML = `
      <div class="rb-stat">
        <span class="rb-label">Pending Units</span>
        <span class="rb-val">${pending.length} left</span>
      </div>
      <div class="rb-stat">
        <span class="rb-label">Weak Units (&lt;60%)</span>
        <span class="rb-val" style="color:#e74a3b;">${weakUnits.length} prioritized</span>
      </div>
      <div class="rb-stat">
        <span class="rb-label">Spaced Reviews</span>
        <span class="rb-val" style="color:#10b981;">+${weakPlacement.length} added</span>
      </div>
      <div class="rb-stat">
        <span class="rb-label">${examDaysLeft ? "Exam Countdown" : "Plan Span"}</span>
        <span class="rb-val">${days} day${days > 1 ? "s" : ""}</span>
      </div>
    `;
  }

  saveWorkspaceState();
  renderTimetableFromData();
  updateStatsStrip();
  showToast(`Rebalanced ${pending.length} pending units (+${weakPlacement.length} spaced reviews)!`);
}

function renderTimetableFromData() {
  const table = document.getElementById("timetableTable");
  const summary = document.getElementById("timetableSummary");
  if (!table) return;

  if (timetableData.length === 0) {
    table.innerHTML = `<tr><td style="text-align:center;color:var(--text-muted);padding:22px;">Click "Generate Timetable" to schedule your study units.</td></tr>`;
    if (summary) summary.textContent = "";
    renderTimetableMarks();
    return;
  }

  table.innerHTML = "<thead><tr><th>Day</th><th>#</th><th>Study Unit</th></tr></thead><tbody></tbody>";
  const tbody = table.querySelector("tbody");

  timetableData.forEach(day => {
    day.topics.forEach((topic, i) => {
      const row = tbody.insertRow();
      if (topic.toLowerCase().startsWith("revision") || topic.includes("[REVIEW]")) {
        row.classList.add("revision-row");
      }

      if (i === 0) {
        const dayCell = row.insertCell(0);
        dayCell.innerText = "Day " + day.day;
        dayCell.rowSpan = day.topics.length;
        dayCell.style.fontWeight = "700";
        dayCell.style.textAlign = "center";
      }

      row.insertCell(i === 0 ? 1 : 0).innerText = i + 1;
      const unitCell = row.insertCell(i === 0 ? 2 : 1);

      const weakMatch = topic.match(/^(.*)\s+\[WEAK:(\d+)%\]$/);
      if (weakMatch) {
        unitCell.innerHTML = `${escapeHtml(weakMatch[1])} <span class="unit-badge badge-weak">⚠️ Weak (${weakMatch[2]}%)</span>`;
      } else if (topic.endsWith(" [REVIEW]")) {
        const clean = topic.replace(/ \[REVIEW\]$/, "");
        unitCell.innerHTML = `${escapeHtml(clean)} <span class="unit-badge badge-review">🔁 Spaced Review</span>`;
      } else {
        unitCell.innerText = topic;
      }
    });
  });

  const total = timetableData.reduce((s, d) => s + d.topics.length, 0);
  if (summary) summary.innerHTML = `<strong>${total} study units</strong> scheduled across <strong>${timetableData.length} days</strong>.`;
  renderTimetableMarks();
}

function renderTimetableMarks() {
  const table = document.getElementById("timetableMarks");
  if (!table) return;
  table.innerHTML = "<thead><tr><th>Day</th><th>Units</th><th>Completion %</th></tr></thead><tbody></tbody>";
  const tbody = table.querySelector("tbody");

  if (timetableData.length === 0) {
    tbody.innerHTML = `<tr><td colspan="3" style="text-align:center;color:var(--text-muted);padding:14px;">Generate a timetable to review day-by-day completion.</td></tr>`;
    return;
  }

  let unitCursor = 0;
  timetableData.forEach(day => {
    let doneCount = 0;
    day.topics.forEach(() => {
      if (completedSet.has(unitCursor)) doneCount++;
      unitCursor++;
    });
    const pct = day.topics.length ? Math.round((doneCount / day.topics.length) * 100) : 0;
    const row = tbody.insertRow();
    row.insertCell(0).innerText = `Day ${day.day}`;
    row.insertCell(1).innerText = `${doneCount} / ${day.topics.length}`;
    const pctCell = row.insertCell(2);
    pctCell.textContent = pct + "%";
    pctCell.style.fontWeight = "700";
    pctCell.style.color = pct === 100 ? "#1cc88a" : pct > 0 ? "#4e73df" : "var(--text-muted)";
  });
}

function renderCalendar() {
  const grid = document.getElementById("calendarView");
  const title = document.getElementById("calendarMonthTitle");
  if (!grid) return;

  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const todayDate = now.getDate();
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  if (title) title.textContent = now.toLocaleString("default", { month: "long", year: "numeric" });
  grid.innerHTML = "";

  for (let i = 0; i < firstDay; i++) {
    const empty = document.createElement("div");
    empty.className = "cal-cell empty";
    grid.appendChild(empty);
  }

  const scheduledDays = timetableData.length;
  for (let d = 1; d <= daysInMonth; d++) {
    const cell = document.createElement("div");
    cell.className = "cal-cell";
    if (d === todayDate) cell.classList.add("today");

    const dayOffset = d - todayDate;
    const isStudyDay = scheduledDays > 0 && dayOffset >= 0 && dayOffset < scheduledDays;
    if (isStudyDay) cell.classList.add("highlight");

    cell.innerHTML = `<span>${d}</span>` + (isStudyDay ? `<span class="cal-tag">Day ${dayOffset + 1}</span>` : "");
    grid.appendChild(cell);
  }
}

/* ─────────────────────────────────────────────────────────────────
   PROGRESS
───────────────────────────────────────────────────────────────── */
function updateProgress() {
  const total = topicsList.length;
  const done = completedSet.size;
  const percent = total ? Math.round((done / total) * 100) : 0;

  document.getElementById("progressFill").style.width = percent + "%";
  document.getElementById("progressText").innerText = `${percent}% Completed (${done}/${total})`;
  updateStatsStrip();
  renderCompletedTopics();
}

function renderCompletedTopics() {
  const list = document.getElementById("completedTopicsList");
  const noMsg = document.getElementById("noCompletedMsg");
  const countEl = document.getElementById("completedTopicsCount");
  if (!list) return;

  const completed = Array.from(completedSet)
    .sort((a, b) => a - b)
    .map(idx => topicsList[idx])
    .filter(Boolean);

  list.innerHTML = "";
  if (completed.length === 0) {
    noMsg.style.display = "block";
    countEl.textContent = "";
  } else {
    noMsg.style.display = "none";
    countEl.textContent = `${completed.length} of ${topicsList.length} topics completed`;
    completed.forEach(t => {
      const li = document.createElement("li");
      li.textContent = t;
      list.appendChild(li);
    });
  }
}

/* ─────────────────────────────────────────────────────────────────
   INIT
───────────────────────────────────────────────────────────────── */
document.addEventListener("DOMContentLoaded", () => {
  // Restore color theme & dark mode
  const savedTheme = localStorage.getItem("study_theme") || "violet";
  setColorTheme(savedTheme);

  if (localStorage.getItem("study_dark") === "1") {
    document.body.classList.add("dark");
    const btn = document.getElementById("darkToggleBtn");
    if (btn) btn.textContent = "☀️ Light Mode";
  }

  // Drag & drop PDF support
  const dz = document.getElementById("uploadDropzone");
  const fi = document.getElementById("fileInput");
  if (dz && fi) {
    ["dragenter", "dragover"].forEach(ev => dz.addEventListener(ev, e => {
      e.preventDefault();
      dz.classList.add("drag-over");
    }));
    ["dragleave", "drop"].forEach(ev => dz.addEventListener(ev, e => {
      e.preventDefault();
      dz.classList.remove("drag-over");
    }));
    dz.addEventListener("drop", e => {
      if (e.dataTransfer.files.length) {
        fi.files = e.dataTransfer.files;
        updateFileName();
      }
    });
  }

  // Timetable days input
  const daysInput = document.getElementById("days");
  const unitsPerDay = document.getElementById("unitsPerDay");
  function refreshUnitsPerDay() {
    const d = Math.max(1, parseInt(daysInput.value) || 1);
    unitsPerDay.value = Math.ceil(TOTAL_UNITS / d);
  }
  daysInput.addEventListener("input", refreshUnitsPerDay);
  refreshUnitsPerDay();

  // Restore saved workspace & render
  loadWorkspaceState();
  renderTopicsTable();
  renderMarksTable();
  renderTimetableFromData();
  updateProgress();
  loadHistory();
  loadCopilotSessions();
  updateAutoVoiceUI();
  renderSessions();
  renderMessages();
  if (localStorage.getItem("study_gemini_open") === "0") toggleCopilot(false);
  show('upload');
});
