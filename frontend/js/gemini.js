/* ═══════════════════════════════════════════════════════════════
       COPILOT PANEL
    ═══════════════════════════════════════════════════════════════ */
    function toggleCopilot(forceState) {
      isCopilotOpen = typeof forceState === "boolean" ? forceState : !isCopilotOpen;
      const panel = document.getElementById("copilotPanel");
      const fab = document.getElementById("geminiFab");
      if (panel) panel.classList.toggle("collapsed", !isCopilotOpen);
      if (fab) fab.style.display = isCopilotOpen ? "none" : "inline-flex";
      localStorage.setItem("study_gemini_open", isCopilotOpen ? "1" : "0");
    }

    function saveCopilotSessions() {
      try {
        localStorage.setItem("study_copilot_sessions", JSON.stringify({ sessions, activeSession }));
      } catch (_) { }
    }

    function loadCopilotSessions() {
      try {
        const raw = localStorage.getItem("study_copilot_sessions");
        if (!raw) return;
        const data = JSON.parse(raw);
        if (Array.isArray(data.sessions) && data.sessions.length > 0) {
          sessions = data.sessions;
          activeSession = Math.min(Math.max(0, data.activeSession || 0), sessions.length - 1);
        }
      } catch (_) { }
    }

    let editingSessionIndex = -1;
    let contextSessionIndex = -1;

    function openSessionMenu(e, i) {
      e.preventDefault();
      e.stopPropagation();
      contextSessionIndex = i;
      const menu = document.getElementById("cpContextMenu");
      if (!menu) return;
      menu.style.display = "block";
      const menuW = menu.offsetWidth || 150;
      const menuH = menu.offsetHeight || 80;
      const x = Math.min(e.clientX, window.innerWidth - menuW - 8);
      const y = Math.min(e.clientY, window.innerHeight - menuH - 8);
      menu.style.left = x + "px";
      menu.style.top = y + "px";
    }

    function closeSessionMenu() {
      const menu = document.getElementById("cpContextMenu");
      if (menu) menu.style.display = "none";
      contextSessionIndex = -1;
    }

    function handleContextRename() {
      const idx = contextSessionIndex;
      closeSessionMenu();
      if (idx >= 0) startRenameSession(idx);
    }

    function handleContextDelete() {
      const idx = contextSessionIndex;
      closeSessionMenu();
      if (idx >= 0) deleteSession(idx);
    }

    document.addEventListener("click", () => closeSessionMenu());
    document.addEventListener("keydown", e => {
      if (e.key === "Escape") closeSessionMenu();
      if (contextSessionIndex >= 0 && (e.key === "r" || e.key === "R")) {
        e.preventDefault();
        handleContextRename();
      }
    });

    function renderSessions() {
      const bar = document.getElementById("cpSessions");
      if (!bar) return;
      bar.innerHTML = "";

      sessions.forEach((s, i) => {
        const tab = document.createElement("div");
        tab.className = "cp-tab" + (i === activeSession ? " active" : "");
        tab.title = "Right-click to rename or delete";
        tab.onclick = () => {
          closeSessionMenu();
          if (editingSessionIndex !== i) switchSession(i);
        };
        tab.oncontextmenu = e => openSessionMenu(e, i);

        if (editingSessionIndex === i) {
          const inp = document.createElement("input");
          inp.type = "text";
          inp.className = "cp-tab-rename";
          inp.value = s.name;
          inp.maxLength = 32;
          inp.onclick = e => e.stopPropagation();
          let committed = false;
          const commit = () => {
            if (committed) return;
            committed = true;
            const val = inp.value.trim();
            if (val) sessions[i].name = val;
            editingSessionIndex = -1;
            saveCopilotSessions();
            renderSessions();
          };
          inp.onkeydown = e => {
            if (e.key === "Enter") { e.preventDefault(); commit(); }
            if (e.key === "Escape") { committed = true; editingSessionIndex = -1; renderSessions(); }
          };
          inp.onblur = commit;
          tab.appendChild(inp);
          setTimeout(() => { inp.focus(); inp.select(); }, 0);
        } else {
          const nameSpan = document.createElement("span");
          nameSpan.className = "cp-tab-name";
          nameSpan.textContent = s.name;
          tab.appendChild(nameSpan);
        }

        bar.appendChild(tab);
      });

      const newBtn = document.createElement("button");
      newBtn.className = "cp-new-tab";
      newBtn.textContent = "+ New";
      newBtn.onclick = newSession;
      bar.appendChild(newBtn);
    }

    function startRenameSession(i) {
      editingSessionIndex = i;
      renderSessions();
    }

    function deleteSession(i) {
      if (sessions.length === 1) {
        sessions[0] = { id: 1, name: "Session 1", messages: [] };
        activeSession = 0;
        editingSessionIndex = -1;
        saveCopilotSessions();
        renderSessions();
        renderMessages();
        showToast("Session reset.");
        return;
      }
      const removedName = sessions[i].name;
      sessions.splice(i, 1);
      if (editingSessionIndex === i) editingSessionIndex = -1;
      else if (editingSessionIndex > i) editingSessionIndex--;

      if (activeSession >= sessions.length) {
        activeSession = sessions.length - 1;
      } else if (activeSession > i) {
        activeSession--;
      }
      saveCopilotSessions();
      renderSessions();
      renderMessages();
      showToast(`Deleted "${removedName}".`);
    }

    function switchSession(i) {
      activeSession = i;
      saveCopilotSessions();
      renderSessions();
      renderMessages();
    }

    function newSession() {
      const nextId = Math.max(...sessions.map(s => s.id || 0), 0) + 1;
      sessions.push({ id: nextId, name: `Session ${nextId}`, messages: [] });
      activeSession = sessions.length - 1;
      editingSessionIndex = -1;
      saveCopilotSessions();
      renderSessions();
      renderMessages();
    }

    function clearChat() {
      sessions[activeSession].messages = [];
      saveCopilotSessions();
      renderMessages();
    }

    function formatGeminiMarkdown(raw) {
      let html = escapeHtml(raw);
      html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
      html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
      html = html.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");

      const lines = html.split("\n");
      const out = [];
      let inUl = false;
      let inOl = false;

      const closeLists = () => {
        if (inUl) { out.push("</ul>"); inUl = false; }
        if (inOl) { out.push("</ol>"); inOl = false; }
      };

      for (const line of lines) {
        const trimmed = line.trim();
        const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
        const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
        const hMatch = trimmed.match(/^#{1,3}\s+(.+)$/);

        if (ulMatch) {
          if (inOl) { out.push("</ol>"); inOl = false; }
          if (!inUl) { out.push("<ul>"); inUl = true; }
          out.push(`<li>${ulMatch[1]}</li>`);
        } else if (olMatch) {
          if (inUl) { out.push("</ul>"); inUl = false; }
          if (!inOl) { out.push("<ol>"); inOl = true; }
          out.push(`<li>${olMatch[1]}</li>`);
        } else if (hMatch) {
          closeLists();
          out.push(`<div style="font-weight:700;margin:6px 0 3px;color:#a8c7fa;">${hMatch[1]}</div>`);
        } else if (!trimmed) {
          closeLists();
          out.push("<div style='height:6px;'></div>");
        } else {
          closeLists();
          out.push(`<div>${trimmed}</div>`);
        }
      }
      closeLists();
      return out.join("");
    }

    function renderMessages() {
      const container = document.getElementById("cpMessages");
      if (!container) return;
      container.innerHTML = "";

      const msgs = sessions[activeSession].messages;

      if (msgs.length === 0) {
        container.innerHTML = `
      <div class="cp-welcome">
        <div class="cp-welcome-hero">
          <div class="cp-welcome-sparkle">✦</div>
          <h4>Hello, Learner</h4>
        </div>
        <p class="cp-welcome-sub">Ask anything about your syllabus, study plan, or exam prep.</p>
        <div class="cp-suggestions">
          <button class="cp-chip" onclick="quickAsk('How should I prioritize my study units?')">
            <span class="cp-chip-icon">🎯</span>
            <span>Prioritize my study units</span>
          </button>
          <button class="cp-chip" onclick="quickAsk('Give me memory techniques for my topics.')">
            <span class="cp-chip-icon">🧠</span>
            <span>Memory &amp; recall tricks</span>
          </button>
          <button class="cp-chip" onclick="quickAsk('What is the best daily study routine?')">
            <span class="cp-chip-icon">🗓️</span>
            <span>Build a daily routine</span>
          </button>
          <button class="cp-chip" onclick="quickAsk('Summarize my current syllabus topics.')">
            <span class="cp-chip-icon">📝</span>
            <span>Summarize my syllabus</span>
          </button>
        </div>
      </div>`;
        return;
      }

      msgs.forEach(m => appendBubble(m.role, m.content, false));
      scrollToBottom();
    }

    /* ── Hands-Free Voice & Audio Revision ────────────────────────── */
    let isAutoVoice = localStorage.getItem("study_auto_voice") === "1";
    let isListening = false;
    let speechRec = null;
    let activeSpeakBtn = null;

    function updateAutoVoiceUI() {
      const btn = document.getElementById("cpAutoVoiceBtn");
      if (!btn) return;
      btn.textContent = isAutoVoice ? "🔊" : "🔇";
      btn.classList.toggle("active-voice", isAutoVoice);
      btn.title = isAutoVoice ? "Auto-read aloud: ON (click to turn off)" : "Auto-read aloud: OFF (click to turn on)";
    }

    function toggleAutoVoice() {
      isAutoVoice = !isAutoVoice;
      localStorage.setItem("study_auto_voice", isAutoVoice ? "1" : "0");
      updateAutoVoiceUI();
      if (!isAutoVoice && window.speechSynthesis) {
        window.speechSynthesis.cancel();
        if (activeSpeakBtn) {
          activeSpeakBtn.classList.remove("speaking");
          activeSpeakBtn.textContent = "🔊 Listen";
          activeSpeakBtn = null;
        }
      }
      showToast(isAutoVoice ? "Hands-free Auto-Voice ON 🔊" : "Auto-Voice OFF 🔇");
    }

    function stripMarkdownForSpeech(text) {
      return String(text)
        .replace(/`([^`]+)`/g, "$1")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/\*([^*]+)\*/g, "$1")
        .replace(/^#{1,6}\s+/gm, "")
        .replace(/^[-*•]\s+/gm, "")
        .trim();
    }

    function speakText(text, btn = null) {
      if (!("speechSynthesis" in window)) {
        return showToast("Audio playback is not supported in this browser.", true);
      }

      const wasSameBtn = btn && activeSpeakBtn === btn && window.speechSynthesis.speaking;
      window.speechSynthesis.cancel();

      if (activeSpeakBtn) {
        activeSpeakBtn.classList.remove("speaking");
        activeSpeakBtn.textContent = "🔊 Listen";
        activeSpeakBtn = null;
      }
      if (wasSameBtn) return;

      const clean = stripMarkdownForSpeech(text);
      if (!clean) return;

      const utter = new SpeechSynthesisUtterance(clean);
      utter.rate = 1.05;

      if (btn) {
        activeSpeakBtn = btn;
        btn.classList.add("speaking");
        btn.textContent = "⏹ Stop";
      }

      utter.onend = utter.onerror = () => {
        if (activeSpeakBtn) {
          activeSpeakBtn.classList.remove("speaking");
          activeSpeakBtn.textContent = "🔊 Listen";
          activeSpeakBtn = null;
        }
      };

      window.speechSynthesis.speak(utter);
    }

    function toggleVoiceInput() {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRecognition) {
        return showToast("Voice input requires Chrome or Edge.", true);
      }

      if (isListening && speechRec) {
        speechRec.stop();
        return;
      }

      if (window.speechSynthesis) window.speechSynthesis.cancel();

      const micBtn = document.getElementById("cpMicBtn");
      const input = document.getElementById("cpInput");
      let finalTranscript = "";

      speechRec = new SpeechRecognition();
      speechRec.lang = "en-US";
      speechRec.interimResults = true;
      speechRec.continuous = false;

      speechRec.onstart = () => {
        isListening = true;
        if (micBtn) micBtn.classList.add("listening");
        if (input) input.placeholder = "Listening… speak your question";
      };

      speechRec.onresult = event => {
        let interim = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const t = event.results[i][0].transcript;
          if (event.results[i].isFinal) finalTranscript += t + " ";
          else interim += t;
        }
        if (input) {
          input.value = (finalTranscript + interim).trim().slice(0, 500);
          updateCharCount();
        }
      };

      speechRec.onerror = e => {
        if (e.error !== "aborted") showToast(`Mic error: ${e.error}`, true);
      };

      speechRec.onend = () => {
        isListening = false;
        if (micBtn) micBtn.classList.remove("listening");
        if (input) input.placeholder = "Ask about your syllabus, timetable, study tips…";
        if (input && input.value.trim()) {
          sendMessage();
        }
      };

      speechRec.start();
    }

    function appendBubble(role, content, animate = true) {
      const container = document.getElementById("cpMessages");
      const welcome = container.querySelector(".cp-welcome");
      if (welcome) welcome.remove();

      const wrap = document.createElement("div");
      wrap.className = `cp-msg ${role}`;
      if (!animate) wrap.style.animation = "none";

      const label = document.createElement("div");
      label.className = "cp-msg-label";
      const av = document.createElement("span");
      av.className = "cp-avatar";
      av.textContent = role === "user" ? "U" : "✦";
      label.appendChild(av);
      label.appendChild(document.createTextNode(role === "user" ? "You" : "Gemini"));

      if (role === "ai") {
        const speakBtn = document.createElement("button");
        speakBtn.type = "button";
        speakBtn.className = "cp-speak-btn";
        speakBtn.title = "Listen to response";
        speakBtn.textContent = "🔊 Listen";
        speakBtn.onclick = () => speakText(content, speakBtn);
        label.appendChild(speakBtn);

        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "cp-copy-btn";
        copyBtn.title = "Copy response";
        copyBtn.textContent = "📋 Copy";
        copyBtn.onclick = () => {
          navigator.clipboard?.writeText(content);
          copyBtn.textContent = "✓ Copied";
          setTimeout(() => { copyBtn.textContent = "📋 Copy"; }, 1400);
        };
        label.appendChild(copyBtn);
      }

      const bubble = document.createElement("div");
      bubble.className = "cp-bubble";
      if (role === "ai") {
        bubble.innerHTML = formatGeminiMarkdown(content);
      } else {
        bubble.textContent = content;
      }

      wrap.appendChild(label);
      wrap.appendChild(bubble);
      container.appendChild(wrap);

      if (animate) scrollToBottom();
      return wrap;
    }

    function addSystemNote(text) {
      const container = document.getElementById("cpMessages");
      if (!container) return;
      const note = document.createElement("div");
      note.className = "cp-system-note";
      note.textContent = text;
      container.appendChild(note);
      scrollToBottom();
    }

    function showTyping() {
      const container = document.getElementById("cpMessages");
      const wrap = document.createElement("div");
      wrap.className = "cp-msg ai cp-typing";
      wrap.id = "cpTyping";
      wrap.innerHTML = `
    <div class="cp-msg-label"><span class="cp-avatar">✦</span>Gemini</div>
    <div class="cp-bubble">
      <div class="cp-dot-bounce"></div>
      <div class="cp-dot-bounce"></div>
      <div class="cp-dot-bounce"></div>
    </div>`;
      container.appendChild(wrap);
      scrollToBottom();
    }

    function removeTyping() {
      const el = document.getElementById("cpTyping");
      if (el) el.remove();
    }

    function scrollToBottom() {
      const c = document.getElementById("cpMessages");
      if (c) c.scrollTop = c.scrollHeight;
    }

    function updateCharCount() {
      const ta = document.getElementById("cpInput");
      const cnt = document.getElementById("cpCharCount");
      if (ta && cnt) cnt.textContent = `${ta.value.length} / 500`;
    }

    function handleCpKey(e) {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    }

    function quickAsk(text) {
      const inp = document.getElementById("cpInput");
      if (inp) { inp.value = text; updateCharCount(); }
      sendMessage();
    }

    async function sendMessage() {
      const input = document.getElementById("cpInput");
      const text = input.value.trim();
      if (!text || isAITyping) return;

      sessions[activeSession].messages.push({ role: "user", content: text });
      saveCopilotSessions();
      appendBubble("user", text);
      input.value = "";
      updateCharCount();

      isAITyping = true;
      document.getElementById("cpSendBtn").disabled = true;
      showTyping();

      const syllabusCtx = topicsList.length > 0
        ? `The student's syllabus has these ${topicsList.length} study units:\n${topicsList.map((t, i) => `${i + 1}. ${t}`).join("\n")}`
        : "No syllabus has been uploaded yet.";

      const systemPrompt = `You are Gemini, a smart, concise study assistant embedded in an AI Study Planner.
Help the student understand their syllabus, academic concepts, plan timetables, and study effectively.
Be practical, encouraging, and keep answers under 200 words unless a detailed breakdown is needed.
STRICT RULE: Only answer study, academic, syllabus, or learning-related questions. If the user asks about anything unrelated to studying (such as movies, Avengers, sports, entertainment, or non-academic trivia), reply with ONLY: "I am only here to answer study related questions."

${syllabusCtx}`;

      const apiMessages = sessions[activeSession].messages.map(m => ({
        role: m.role === "user" ? "user" : "assistant",
        content: m.content
      }));

      try {
        const res = await fetch(`${API_BASE}/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ system: systemPrompt, messages: apiMessages })
        });

        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.detail || `Server error ${res.status}`);
        }

        const data = await res.json();
        const reply = data.reply || "Sorry, I couldn't get a response.";

        removeTyping();
        sessions[activeSession].messages.push({ role: "assistant", content: reply });
        saveCopilotSessions();
        const msgWrap = appendBubble("ai", reply);
        if (isAutoVoice) {
          const sb = msgWrap ? msgWrap.querySelector(".cp-speak-btn") : null;
          speakText(reply, sb);
        }
      } catch (err) {
        removeTyping();
        sessions[activeSession].messages.pop();
        saveCopilotSessions();
        appendBubble("ai",
          `⚠️ ${err.message || "Could not reach the backend."}\n\n` +
          `Make sure:\n1. FastAPI is running at ${API_BASE}\n2. Your GEMINI_API_KEY is configured in backend/.env`
        );
      }

      isAITyping = false;
      document.getElementById("cpSendBtn").disabled = false;
    }
