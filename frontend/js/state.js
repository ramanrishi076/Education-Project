/* ── Environment & Client Isolation ────────────────────────────── */
const IS_LOCAL = ["127.0.0.1", "localhost"].includes(window.location.hostname);
// In production, defaults to same-origin (or replace with your deployed backend URL)
const API_BASE = IS_LOCAL ? "http://127.0.0.1:8000" : window.location.origin;

function getClientId() {
  let cid = localStorage.getItem("study_client_id");
  if (!cid) {
    cid = (window.crypto && crypto.randomUUID)
      ? crypto.randomUUID()
      : "cli_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
    localStorage.setItem("study_client_id", cid);
  }
  return cid;
}

/* ── App State ─────────────────────────────────────────────────── */
let topicsList = [];
let timetableData = [];
let completedSet = new Set();
let priorityMap = {};
let marksMap = {};
let streak = parseInt(localStorage.getItem("study_streak") || "0", 10);
const TOTAL_UNITS = 36;

/* ── Copilot State ─────────────────────────────────────────────── */
let sessions = [{ id: 1, name: "Session 1", messages: [] }];
let activeSession = 0;
let isCopilotOpen = true;
let isAITyping = false;

const SECTION_META = {
  upload: { title: "Syllabus & Study Units", sub: "Upload your course PDF to generate 36 structured study units." },
  timetable: { title: "AI Timetable Generator", sub: "Spread your 36 study units across your target study days." },
  calendar: { title: "Study Calendar", sub: "Visual overview of your scheduled study days this month." },
  progress: { title: "Progress & Streak", sub: "Track completed study units and maintain your daily momentum." },
  history: { title: "Upload History", sub: "Revisit previously processed syllabi and timetables." }
};

/* ─────────────────────────────────────────────────────────────────
   TOAST & PERSISTENCE
───────────────────────────────────────────────────────────────── */
function showToast(message, isError = false) {
  const container = document.getElementById("toastContainer");
  if (!container) return;
  const el = document.createElement("div");
  el.className = "toast" + (isError ? " error" : "");
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transform = "translateY(8px)";
    el.style.transition = "all 0.25s ease";
    setTimeout(() => el.remove(), 260);
  }, 3000);
}

function saveWorkspaceState() {
  localStorage.setItem("study_state", JSON.stringify({
    topicsList,
    timetableData,
    completed: Array.from(completedSet),
    priorityMap,
    marksMap
  }));
}

function loadWorkspaceState() {
  try {
    const raw = localStorage.getItem("study_state");
    if (!raw) return;
    const s = JSON.parse(raw);
    topicsList = s.topicsList || [];
    timetableData = s.timetableData || [];
    completedSet = new Set(s.completed || []);
    priorityMap = s.priorityMap || {};
    marksMap = s.marksMap || {};
  } catch (_) { }
}

/* ─────────────────────────────────────────────────────────────────
   NAVIGATION & THEME
───────────────────────────────────────────────────────────────── */
function show(id) {
  document.querySelectorAll('.section').forEach(s => s.style.display = 'none');
  const sec = document.getElementById(id);
  if (sec) sec.style.display = 'block';

  document.querySelectorAll('.sidebar .nav-btn').forEach(b => b.classList.remove('active'));
  const btn = document.getElementById('btn-' + id);
  if (btn) btn.classList.add('active');

  const meta = SECTION_META[id];
  if (meta) {
    document.getElementById("sectionHeading").textContent = meta.title;
    document.getElementById("sectionSubheading").textContent = meta.sub;
  }

  if (id === "calendar") renderCalendar();
  if (id === "timetable") renderTimetableMarks();
}

function toggleDark() {
  const isDark = document.body.classList.toggle("dark");
  localStorage.setItem("study_dark", isDark ? "1" : "0");
  const btn = document.getElementById("darkToggleBtn");
  if (btn) btn.textContent = isDark ? "☀️ Light Mode" : "🌙 Dark Mode";
}

function setColorTheme(theme) {
  if (theme === "violet") {
    document.documentElement.removeAttribute("data-theme");
  } else {
    document.documentElement.setAttribute("data-theme", theme);
  }
  localStorage.setItem("study_theme", theme);
  document.querySelectorAll(".theme-swatch").forEach(el => {
    el.classList.toggle("active", el.dataset.themeOpt === theme);
  });
}

function updateStatsStrip() {
  const total = topicsList.length;
  const done = completedSet.size;
  const pct = total ? Math.round((done / total) * 100) : 0;

  document.getElementById("statUnits").textContent = total;
  document.getElementById("statDone").textContent = pct + "%";
  document.getElementById("statDoneSub").textContent = `${done} of ${total} done`;
  document.getElementById("statDays").textContent = (timetableData.length || 0) + "d";
  document.getElementById("statStreak").textContent = `${streak} 🔥`;
  document.getElementById("streakText").textContent = `🔥 Streak: ${streak} Days`;
}

function bumpStreakForToday() {
  const today = new Date().toISOString().slice(0, 10);
  const last = localStorage.getItem("study_last_day");
  if (last !== today) {
    streak += 1;
    localStorage.setItem("study_streak", String(streak));
    localStorage.setItem("study_last_day", today);
  }
}
