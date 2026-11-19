/** Voice controls (Spec §5.5, demo slice): mic toggle → /api/voice/transcribe
 *  → ask through the normal chat flow → finished answer spoken via
 *  /api/voice/speak. Click once to start recording (button pulses red),
 *  click again to stop and send. Chrome/Edge WebM is the demo path (§3.1:
 *  Safari MP4 remux is a graduation item). */

import { transcribeAudio, speakText } from "./api.js";
import { chat } from "./tutor-chat.js";

const micBtn = document.getElementById("mic-btn");

let stream = null;
let recorder = null;
let chunks = [];
let starting = false;
let currentAudio = null;

function stopPlayback() {
  // §5.5: a new recording ducks/stops playback so the mic never picks up
  // the tutor's voice.
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.src = "";
    currentAudio = null;
  }
}

function cleanup() {
  if (stream) {
    for (const track of stream.getTracks()) track.stop();
    stream = null;
  }
  recorder = null;
  chunks = [];
  micBtn.classList.remove("recording");
  micBtn.title = "Ask by voice";
}

async function startRecording() {
  if (starting || recorder) return;
  if (!navigator.mediaDevices || !window.MediaRecorder) {
    alert("Voice recording needs Chrome or Edge.");
    return;
  }
  starting = true;
  try {
    stopPlayback();
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    chunks = [];
    const mimeType = MediaRecorder.isTypeSupported("audio/webm")
      ? "audio/webm"
      : "";
    recorder = mimeType
      ? new MediaRecorder(stream, { mimeType })
      : new MediaRecorder(stream);
    recorder.addEventListener("dataavailable", (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    });
    recorder.addEventListener("stop", onRecordingStop);
    recorder.start();
    micBtn.classList.add("recording");
    micBtn.title = "Recording — click to stop and ask";
  } catch (err) {
    alert(`Microphone unavailable: ${err.message}`);
    cleanup();
  } finally {
    starting = false;
  }
}

function stopRecording() {
  if (recorder && recorder.state !== "inactive") recorder.stop();
}

async function onRecordingStop() {
  const mimeType = (recorder && recorder.mimeType) || "audio/webm";
  const blob = new Blob(chunks, { type: mimeType });
  cleanup();
  if (blob.size === 0) return;
  micBtn.disabled = true;
  try {
    const { text } = await transcribeAudio(blob);
    const transcript = String(text || "").trim();
    if (!transcript) return;
    chat.ask(transcript); // busy → visible prefill in the input (not dropped)
  } catch (err) {
    alert(`Transcription failed: ${err.message}`);
  } finally {
    micBtn.disabled = false;
  }
}

/** Rough markdown/LaTeX → speakable text: math and code become words,
 *  decorations are dropped (TTS reading "$x^2$" aloud is noise). */
function stripForSpeech(text) {
  return String(text)
    .replace(/\$\$[^$]*\$\$/g, " formula. ")
    .replace(/\$[^$\n]*\$/g, " formula. ")
    .replace(/```[\s\S]*?```/g, " code block. ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/[*_#>~|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

async function speakAnswer(answerText) {
  stopPlayback();
  const spoken = stripForSpeech(answerText);
  if (!spoken) return;
  try {
    const blob = await speakText(spoken);
    currentAudio = new Audio(URL.createObjectURL(blob));
    const audio = currentAudio;
    audio.addEventListener("ended", () => {
      URL.revokeObjectURL(audio.src);
      if (currentAudio === audio) currentAudio = null;
    });
    await audio.play();
  } catch (err) {
    // The answer is already on screen; spoken playback is best-effort.
    console.warn("voice playback skipped:", err.message);
  }
}

micBtn.addEventListener("click", () => {
  if (recorder) stopRecording();
  else startRecording();
});

chat.onAnswerText = speakAnswer;
