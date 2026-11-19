/** Voice controls (Spec §5.5, demo slice): mic toggle → /api/voice/transcribe
 *  → ask through the normal chat flow → the answer is spoken LIVE,
 *  sentence-by-sentence while it streams (§5.5.6). On recording start the
 *  watcher provides the context snapshot (§4.2.10): a recent ink mark (crop
 *  + text) or the current text selection travels with the spoken question. */

import { transcribeAudio, speakText } from "./api.js";
import { chat } from "./tutor-chat.js";
import { watcher } from "./watcher.js";

const micBtn = document.getElementById("mic-btn");

let stream = null;
let recorder = null;
let chunks = [];
let starting = false;
let currentAudio = null;
let voiceContext = null; // watcher snapshot taken at recording start
let utterGen = 0; // bumps on stopPlayback → queued sentences stop
let speakQueue = Promise.resolve();

function stopPlayback() {
  // §5.5: a new recording ducks/stops playback so the mic never picks up
  // the tutor's voice; queued sentence speech is dropped too.
  utterGen++;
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
    // §4.2.10: snapshot immediately — the in-progress stroke's bounds if the
    // student is mid-stroke, else the most recent cluster, else page text.
    voiceContext = watcher.contextSnapshot();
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
    if (voiceContext && voiceContext.mark) {
      // Spoken question about the inked mark: crop + text travel with it.
      const crop = await watcher.cropForBounds(voiceContext.mark.bounds);
      chat.askCrop({
        question: transcript,
        crop,
        textUnderMark: voiceContext.mark.text,
        tool: voiceContext.mark.tool,
      });
    } else {
      chat.ask(transcript, voiceContext ? voiceContext.selection : "");
    }
    voiceContext = null;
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

function playTts(text, gen) {
  return speakText(text)
    .then((blob) => {
      if (gen !== utterGen) return; // superseded while synthesizing
      return new Promise((resolve) => {
        const audio = new Audio(URL.createObjectURL(blob));
        currentAudio = audio;
        audio.addEventListener("ended", () => {
          URL.revokeObjectURL(audio.src);
          if (currentAudio === audio) currentAudio = null;
          resolve();
        });
        audio.addEventListener("error", () => resolve());
        audio.play().catch(() => resolve());
      });
    })
    .catch((err) => {
      // The answer is already on screen; spoken playback is best-effort.
      console.warn("voice playback skipped:", err.message);
    });
}

/** Queue one streamed sentence; playback stays in order and stops the
 *  moment a new recording starts (gen bump). */
function enqueueSpeech(sentence) {
  const gen = utterGen;
  const spoken = stripForSpeech(sentence);
  if (!spoken) return;
  speakQueue = speakQueue.then(() => {
    if (gen !== utterGen) return; // superseded
    return playTts(spoken, gen);
  });
}

micBtn.addEventListener("click", () => {
  if (recorder) stopRecording();
  else startRecording();
});

chat.onAnswerSentence = enqueueSpeech;
