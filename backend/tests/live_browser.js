// Injected only into the isolated headless test site. Actual PDF.js, Web Audio,
// getUserMedia (Chromium fake device), AudioWorklet and DOM handlers run.
const sent = [];
let calls = 0;
let tokens = 0;
let socket;
const originalFetch = window.fetch;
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
  if (url === "/api/voice/live-token") {
    tokens++;
    return Response.json({ token: "auth_tokens/mock", model: "models/gemini-3.8-live" });
  }
  if (String(url).startsWith("/api/tutor/") || String(url).startsWith("/api/voice/")) {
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

window.addEventListener("load", async () => {
  const id = name => document.getElementById(name);
  try {
    const pdf = await (await fetch("/fixture.pdf")).blob();
    const transfer = new DataTransfer();
    transfer.items.add(new File([pdf], "study.pdf", { type: "application/pdf" }));
    id("file-input").files = transfer.files;
    id("file-input").dispatchEvent(new Event("change"));
    await until(() => !id("mic-btn").disabled, "PDF failed to open");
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
    id("next-page").click();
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
