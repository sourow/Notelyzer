// Injected only into the isolated headless test site. Actual PDF.js, Web Audio,
// getUserMedia (Chromium fake device), AudioWorklet and DOM handlers run.
const sent = [];
let calls = 0;
let tokens = 0;
let socket;
const originalFetch = window.fetch;
const hybrid = new URL(location.href).searchParams.get("mode") === "hybrid";
const hintRequests = [];
const hintReplies = [];
const lookups = [];
let stops = 0;
const stopSource = AudioBufferSourceNode.prototype.stop;
AudioBufferSourceNode.prototype.stop = function (...args) {
  stops++;
  return stopSource.apply(this, args);
};
let microphone;
const openMic = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
navigator.mediaDevices.getUserMedia = async constraints => {
  microphone = await openMic(constraints);
  return microphone;
};
window.fetch = async (url, options) => {
  const path = new URL(url, location.href).pathname;
  if (path === "/api/voice/live-token") {
    tokens++;
    return originalFetch(url, options);
  }
  if (path === "/api/tutor/term-hint" && hybrid) {
    hintRequests.push(JSON.parse(options.body));
    const response = await originalFetch(url, options);
    const readJson = response.json.bind(response);
    response.json = async () => {
      const data = await readJson();
      hintReplies.push(data.term);
      return data;
    };
    return response;
  }
  if (path.endsWith("/supporting-passage")) lookups.push(JSON.parse(options.body));
  if (path.startsWith("/api/tutor/") || path.startsWith("/api/voice/")) {
    throw new Error("Unexpected legacy request");
  }
  return originalFetch(url, options);
};
window.WebSocket = class {
  static OPEN = 1;
  readyState = 1;
  bufferedAmount = 0;
  constructor(url) {
    if (!url.includes("access_token=auth_tokens%2Fmock")) throw Error("Wrong auth");
    socket = this;
    calls++;
    setTimeout(() => this.onopen(), 0);
  }
  send(message) {
    const data = JSON.parse(message);
    sent.push(data);
    if (data.setup) setTimeout(() => this.emit({ setupComplete: {} }), 0);
  }
  emit(message) { this.onmessage({ data: new TextEncoder().encode(JSON.stringify(message)).buffer }); }
  close() { this.readyState = 3; }
};
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, description) {
  for (let i = 0; i < 200; i++) { if (check()) return; await delay(25); }
  throw Error(description + " / " + document.getElementById("live-status").textContent);
}
const assert = (ok, message) => { if (!ok) throw Error(message); };

async function scrollToPage(page) {
  const workspace = document.getElementById("workspace");
  const slot = document.querySelector(`.page-container[data-page="${page}"]`);
  assert(slot, "Missing page slot for PDF page " + page);
  workspace.scrollTop = slot.offsetTop;
  workspace.dispatchEvent(new Event("scroll"));
  await until(() => document.getElementById("page-label").textContent.startsWith(page + " / "),
    "scroll to PDF page " + page);
}

async function checkHybrid(id) {
  const rule = "The distributive property multiplies each term inside brackets.";
  await scrollToPage(6);
  assert(id("page-label").textContent === "6 / 6", "navigate to PDF page 6");
  async function ask(text) {
    const completed = () => sent.filter(m => m.clientContent?.turnComplete);
    const count = completed().length;
    id("chat-input").value = text;
    id("chat-form").requestSubmit();
    await until(() => completed().length === count + 1, "submit " + text);
    const parts = completed().at(-1).clientContent.turns[0].parts;
    const ref = parts.map(p => p.text || "").join("\n").match(/context_ref:\s*(r\d+)\b/);
    assert(ref, "Completed question missing workspace reference");
    return ref[1];
  }
  function requestSource(callId, ref) {
    socket.emit({ toolCall: { functionCalls: [{ name: "find_supporting_passage", id: callId,
      args: { query: "Where did we learn that?", scope: "earlier_pages", context_ref: ref } }] } });
  }
  function responses(callId) {
    return sent.flatMap(m => m.toolResponse?.functionResponses || []).filter(r => r.id === callId);
  }
  await ask("Explain this algebra step.");
  const transcript = "You used the distributive property.";
  socket.emit({ serverContent: { outputTranscription: { text: "You used the " } } });
  assert(id("chat-messages").textContent.includes("You used the "), "Transcript did not stream");
  socket.emit({ serverContent: { outputTranscription: { text: "distributive property." }, turnComplete: true } });
  await until(() => hintReplies[0] === "distributive property", "validated local hint");
  assert(hintRequests[0].transcript === transcript && lookups.length === 0, "Ordinary explanation lookup or wrong transcript");

  const ref = await ask("Where did we learn that?");
  requestSource("call_source", ref);
  await until(() => responses("call_source").length === 1, "source response");
  const lookup = lookups[0];
  assert(lookups.length === 1 && lookup.anchor_page === 6 && lookup.term_hint === "distributive property",
    "Lookup did not use the preceding answer's term and bound page");
  const output = responses("call_source")[0].response.output;
  assert(output.status === "found" && output.passages[0].page === 2 && output.passages[0].quote === rule,
    "Wrong source on original tool call");
  socket.emit({ serverContent: { outputTranscription: { text: "The rule appears on PDF page 2." }, turnComplete: true } });
  const answers = document.querySelectorAll("#chat-messages .assistant");
  assert(answers.length === 2 && !answers[0].textContent.includes("Source") &&
    /Source\s*·\s*PDF page 2/.test(answers[1].textContent) && answers[1].textContent.includes(rule),
    "Verified quote missing from originating answer");
  assert(id("page-label").textContent === "6 / 6", "Citation changed the student's page");

  const stale = await ask("Where did we learn that?");
  await scrollToPage(5);
  assert(id("page-label").textContent === "5 / 6", "invalidate original page");
  requestSource("call_stale", stale);
  await until(() => responses("call_stale").length === 1, "stale call did not settle");
  assert(lookups.length === 1 && responses("call_stale")[0].response.output.status === "context_changed",
    "Stale call retrieved evidence");
}

window.addEventListener("load", async () => {
  const id = name => document.getElementById(name);
  try {
    await until(() => document.documentElement.dataset.workspaceReady === "true", "workspace module failed to load");
    assert(id("account-email").textContent === "browser@example.com", "Fixture did not use its issued account cookie");
    const pdf = await (await fetch("/fixture.pdf")).blob();
    const transfer = new DataTransfer();
    transfer.items.add(new File([pdf], "study.pdf", { type: "application/pdf" }));
    id("document-file-input").files = transfer.files;
    id("document-file-input").dispatchEvent(new Event("change"));
    await until(() => !id("mic-btn").disabled, "PDF failed to open");
    if (hybrid) {
      await checkHybrid(id);
      await fetch("/result", { method: "POST", body: JSON.stringify("passed") });
      return;
    }
    id("chat-input").value = "Explain page one";
    id("chat-form").requestSubmit();
    await until(() => sent.some(m => m.clientContent?.turnComplete), "typed question");
    id("mic-btn").click();
    await until(() => sent.some(m => m.realtimeInput?.audio?.data), "PCM mic input");

    const span = document.querySelector(".textLayer span");
    const range = document.createRange();
    range.selectNodeContents(span);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    const matches = text => sent.some(m => m.clientContent?.turns[0].parts.some(p => p.text?.includes(text)));
    await until(() => matches("Current PDF selection: First selected passage"), "selection");
    id("tool-pen").click();
    const ink = id("ink-canvas");
    ink.setPointerCapture = () => {}; // synthetic events have no hardware pointer ID
    const rect = ink.getBoundingClientRect();
    for (const [type, x] of [["pointerdown", 30], ["pointermove", 90], ["pointerup", 90]]) {
      ink.dispatchEvent(new PointerEvent(type, { pointerType: "pen", pointerId: 4, isPrimary: true,
        clientX: rect.left + x, clientY: rect.top + 45 }));
    }
    await until(() => matches("Current pen mark"), "automatic mark");
    const updates = sent.filter(m => m.clientContent).map(m => m.clientContent);
    assert(updates.filter(m => m.turnComplete).length === 1, "Silent marks triggered a question");
    assert(updates.at(-1).turns[0].parts.some(p => p.inlineData?.mimeType === "image/jpeg"), "Missing crop");
    id("ink-undo").click();
    await until(() => matches("Current page mark cleared."), "clear mark");
    const clearMark = sent.filter(m => m.clientContent).at(-1).clientContent;
    assert(!clearMark.turnComplete && clearMark.turns[0].parts.length === 1,
      "Clearing ink should send only a silent mark update");
    const pcm = btoa("\0".repeat(24000));
    socket.emit({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: pcm } }] },
      outputTranscription: { text: "Spoken answer" } } });
    await until(() => id("chat-messages").textContent.includes("Spoken answer"), "transcript");
    socket.emit({ serverContent: { interrupted: true, turnComplete: true } });
    assert(stops === 1, "Interrupted audio still playing");
    await scrollToPage(2);
    await until(() => matches("page 2 of 2"), "page context");
    const audioCount = () => sent.filter(m => m.realtimeInput).length;
    const before = audioCount();
    await until(() => audioCount() > before, "mic stopped after interruption");
    assert(tokens === 1 && calls === 1, "Expected one session");
    id("mic-btn").click();
    const after = audioCount();
    await delay(200);
    assert(audioCount() === after && socket.readyState === 3, "hang-up leaked audio");
    assert(microphone.getTracks().every(track => track.readyState === "ended"), "mic still in use");
    let grant;
    navigator.mediaDevices.getUserMedia = () => new Promise(resolve => { grant = resolve; });
    id("mic-btn").click();
    await until(() => grant, "permission prompt");
    id("mic-btn").click();
    const late = await openMic({ audio: true });
    grant(late);
    await until(() => late.getTracks().every(track => track.readyState === "ended"), "late mic grant leaked");
    navigator.mediaDevices.getUserMedia = async () => { throw Error("Permission denied"); };
    id("mic-btn").click();
    await until(() => id("live-status").textContent.includes("Permission denied"), "permission denial");
    assert(id("mic-btn").getAttribute("aria-pressed") === "false", "mic stuck after denial");
    await fetch("/result", { method: "POST", body: JSON.stringify("passed") });
  } catch (error) {
    await fetch("/result", { method: "POST", body: JSON.stringify(String(error.stack)) });
  }
});
