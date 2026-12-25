import { viewer } from "./document-viewer.js?v=20261226-handwritten";
import { renderMathIntoElement } from "./math.js?v=20261226-handwritten";

const messages = document.getElementById("chat-messages");
const input = document.getElementById("chat-input");
const pill = document.getElementById("selection-pill");
let answer = null;
let userVoice = null;
let lastUserText = "";
let lastUserPage = 0;

const collapseButton = document.getElementById("tutor-collapse");
const workspaceLayout = document.querySelector(".workspace-layout");
collapseButton.addEventListener("click", () => {
  const collapsed = collapseButton.getAttribute("aria-expanded") === "true";
  workspaceLayout.classList.toggle("chat-collapsed", collapsed);
  collapseButton.setAttribute("aria-expanded", String(!collapsed));
  const label = collapsed ? "Show conversation" : "Hide conversation";
  collapseButton.setAttribute("aria-label", label);
  collapseButton.title = label;
  if (!collapsed) messages.scrollTop = messages.scrollHeight;
});

function addBubble(role, text, label) {
  messages.querySelector(".chat-empty")?.remove();
  const bubble = document.createElement("div");
  bubble.className = "bubble " + role;
  if (label) {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.textContent = label;
    bubble.append(chip);
  }
  const body = document.createElement("div");
  body.className = "bubble-text";
  body.textContent = text;
  bubble.append(body);
  messages.append(bubble);
  messages.scrollTop = messages.scrollHeight;
  return body;
}

async function ask(question, selection = "", mark = null) {
  const text = question.trim();
  if (!text) return;
  if (!viewer.pageReady) {
    alert("Open a document and wait for the page to finish loading.");
    return;
  }
  const questionPage = mark?.page || viewer.currentPage;
  const label = ["Page " + questionPage, selection && "Selection", mark?.tool].filter(Boolean).join(" · ");
  const delivered = await chat.sendQuestion(text, selection, mark);
  if (delivered) {
    lastUserText = text;
    lastUserPage = questionPage;
    userVoice = null;
    addBubble("user", text, label);
  }
  return delivered;
}

const smallNumbers = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const tens = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const numberWord = "(?:" + [...smallNumbers, ...tens, "hundred", "thousand"].join("|") + ")\\b";
const pageReference = new RegExp("\\bpage\\s+(\\d+\\b|" + numberWord + "(?:[- ]+(?:and )?" + numberWord + ")*)", "g");

// Spoken transcripts can spell out a PDF page number. The lookup API supports pages 1–200.
function spokenNumber(n) {
  if (n < 20) return smallNumbers[n];
  if (n < 100) return tens[Math.floor(n / 10) - 2] + (n % 10 ? " " + smallNumbers[n % 10] : "");
  return smallNumbers[Math.floor(n / 100)] + " hundred" + (n % 100 ? " " + spokenNumber(n % 100) : "");
}

function citedPassages(text, passages) {
  const normalized = value => value.toLowerCase().replace(/\s+/g, " ").trim();
  const transcript = normalized(text);
  const quoted = Array.from(transcript.matchAll(/["“]([^"”]+)["”]/g), match => match[1].trim()).filter(Boolean);
  // Compare the full number, so e.g. "page twenty-one" cannot select page twenty.
  const references = new Set(Array.from(transcript.matchAll(pageReference),
    match => match[1].replace(/-/g, " ").replace(/ and /g, " ")));
  const pages = [...new Set(passages.map(p => p.page))].filter(page =>
    Number.isInteger(page) && page >= 1 && page <= 200 &&
    (references.has(String(page)) || references.has(spokenNumber(page))));
  const cited = [];
  for (const page of pages) {
    const candidates = passages.filter(p => p.page === page);
    if (pages.length === 1 && candidates.length === 1) {
      cited.push(candidates[0]);
      continue;
    }
    const matches = candidates.filter(({ quote }) => {
      const source = normalized(quote);
      return source && (transcript.includes(source) || quoted.some(words => source.includes(words)));
    });
    if (matches.length === 1) cited.push(matches[0]);
  }
  return cited;
}

function receive(content, onComplete) {
  const spoken = content.inputTranscription?.text;
  if (spoken) {
    if (!userVoice) {
      lastUserPage = viewer.currentPage;
      userVoice = addBubble("user", "", "Page " + viewer.currentPage + " · Voice");
    }
    userVoice.append(document.createTextNode(spoken));
    messages.scrollTop = messages.scrollHeight;
  }
  const delta = content.outputTranscription?.text;
  if (delta) {
    if (userVoice) {
      lastUserText = (userVoice.textContent || "").trim();
      userVoice = null;
    }
    answer ??= addBubble("assistant", "", "");
    answer.append(document.createTextNode(delta));
    messages.scrollTop = messages.scrollHeight;
  }
  if (!content.interrupted && !content.turnComplete) return;
  const body = answer;
  const transcript = body?.textContent || "";
  const userText = (lastUserText || userVoice?.textContent || "").trim();
  const exchangePage = lastUserPage || viewer.currentPage;
  userVoice = null;
  lastUserText = "";
  lastUserPage = 0;
  finishAnswer();
  if (content.interrupted) return;
  if (onComplete) {
    const passages = onComplete(transcript);
    if (body && passages?.length) {
      for (const { page, quote } of citedPassages(transcript, passages)) {
        const label = document.createElement("button");
        label.type = "button";
        label.className = "citation-btn";
        label.textContent = "Source · PDF page " + page;
        label.title = "Jump to PDF page " + page;
        label.addEventListener?.("click", () => {
          if (viewer.docType === "pdf" && viewer.currentPage !== page) {
            void viewer.setPage(page);
          }
        });
        const excerpt = document.createElement("blockquote");
        excerpt.textContent = quote;
        body.parentElement.append(label, excerpt);
      }
      messages.scrollTop = messages.scrollHeight;
    }
  }
  if (userText && transcript.trim()) {
    chat.onExchangeComplete?.(userText, transcript.trim(), exchangePage);
  }
}

function renderBubbleMath(element, text) {
  if (typeof renderMathIntoElement === "function") {
    renderMathIntoElement(element, text);
  } else {
    globalThis.window?.renderMathInElement?.(element, {
      delimiters: [{ left: "$$", right: "$$", display: true }, { left: "$", right: "$", display: false }],
      throwOnError: false,
    });
  }
}

function finishAnswer() {
  if (answer) renderBubbleMath(answer, answer.textContent);
  answer = null;
}

function loadHistory(turns) {
  if (!Array.isArray(turns) || !turns.length) return;
  for (const turn of turns) {
    const role = turn?.role === "user" ? "user" : turn?.role === "assistant" ? "assistant" : null;
    const content = typeof turn?.content === "string" ? turn.content.trim() : "";
    if (!role || !content) continue;
    const body = addBubble(role, content, "");
    if (role === "assistant") renderBubbleMath(body, content);
  }
  messages.scrollTop = messages.scrollHeight;
}

function setDocument() {
  answer = null;
  userVoice = null;
  lastUserText = "";
  lastUserPage = 0;
  pill.hidden = true;
  const hint = document.createElement("p");
  hint.className = "chat-empty";
  hint.textContent = "Select text or draw a mark on the page, then ask a question or start a live call.";
  messages.replaceChildren(hint);
}

const chatForm = document.getElementById("chat-form");
chatForm?.addEventListener("submit", async event => {
  event.preventDefault();
  const question = input.value;
  input.value = "";
  if (!await ask(question, viewer.getSelection()) && !input.value) input.value = question;
});

input?.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    chatForm?.requestSubmit?.();
  }
});

// Keep the PDF selection when a finger or stylus taps the action.
pill.addEventListener("pointerdown", event => event.preventDefault());
pill.addEventListener("click", () => {
  const selection = viewer.getSelection();
  pill.hidden = true;
  if (selection) void ask("Explain this selection", selection);
});

document.addEventListener("selectionchange", () => {
  const selection = viewer.getSelection();
  pill.hidden = !selection;
  if (!selection) return;
  const rect = window.getSelection().getRangeAt(0).getBoundingClientRect();
  pill.style.left = Math.round(rect.left + rect.width / 2) + "px";
  pill.style.top = Math.max(8, Math.round(rect.top - 44)) + "px";
});

setDocument();
export const chat = { ask, receive, setDocument, loadHistory, finishAnswer, sendQuestion: null, onExchangeComplete: null };
