import { viewer } from "./document-viewer.js?v=20261123-document-zoom";

const messages = document.getElementById("chat-messages");
const input = document.getElementById("chat-input");
const pill = document.getElementById("selection-pill");
let answer = null;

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
  const label = ["Page " + viewer.currentPage, selection && "Selection", mark?.tool].filter(Boolean).join(" · ");
  const delivered = await chat.sendQuestion(text, selection, mark);
  if (delivered) addBubble("user", text, label);
  return delivered;
}

function receive(content) {
  const delta = content.outputTranscription?.text;
  if (delta) {
    answer ??= addBubble("assistant", "", "");
    answer.append(document.createTextNode(delta));
    messages.scrollTop = messages.scrollHeight;
  }
  if (content.interrupted || content.turnComplete) finishAnswer();
}

function finishAnswer() {
  if (answer) window.renderMathInElement?.(answer, {
    delimiters: [{ left: "$$", right: "$$", display: true }, { left: "$", right: "$", display: false }],
    throwOnError: false,
  });
  answer = null;
}

function setDocument() {
  answer = null;
  pill.hidden = true;
  const hint = document.createElement("p");
  hint.className = "chat-empty";
  hint.textContent = "Ask a question about the current page.";
  messages.replaceChildren(hint);
}

document.getElementById("chat-form").addEventListener("submit", async event => {
  event.preventDefault();
  const question = input.value;
  input.value = "";
  if (!await ask(question, viewer.getSelection()) && !input.value) input.value = question;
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
export const chat = { ask, receive, setDocument, finishAnswer, sendQuestion: null };
