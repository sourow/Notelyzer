// Run from the repository root with: node demo/backend/check_gemini_key.mjs
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const envFile = fileURLToPath(new URL("./.env", import.meta.url));
const host = "generativelanguage.googleapis.com";
const model = "models/gemini-3.8-live";

async function check() {
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new Error("GEMINI_API_KEY is empty. Set it in demo/backend/.env.");

  let response;
  try {
    response = await fetch(`https://${host}/v1beta/auth_tokens`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({ uses: 1, bidiGenerateContentSetup: {
        model, generationConfig: { responseModalities: ["AUDIO"] },
      } }),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new Error("Could not reach Google's token endpoint. Check network access.");
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const invalid = body.error?.details?.some(detail => detail.reason === "API_KEY_INVALID");
    if (invalid) throw new Error("Google rejected the API key as invalid.");
    throw new Error(`Google rejected the token request (HTTP ${response.status}).`);
  }
  if (!body.name?.startsWith("auth_tokens/")) throw new Error("Google returned no Live token.");
  console.log("Google accepted the key and issued a Live token.");

  const url = new URL(`wss://${host}/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained`);
  url.searchParams.set("access_token", body.name);
  const ws = new WebSocket(url);
  ws.binaryType = "arraybuffer";
  let timer;
  try {
    await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Timed out waiting for Live setup.")), 15000);
      ws.onopen = () => ws.send(JSON.stringify({ setup: { model } }));
      ws.onerror = () => reject(new Error("Live WebSocket connection failed."));
      ws.onclose = event => reject(new Error(`Session closed before setup (code ${event.code}).`));
      ws.onmessage = ({ data }) => {
        try {
          const msg = JSON.parse(typeof data === "string" ? data : new TextDecoder().decode(data));
          if (msg.error) reject(new Error("Google rejected the Live session setup."));
          if (msg.setupComplete) resolve();
        } catch {
          reject(new Error("Unexpected Live server response."));
        }
      };
    });
  } finally {
    clearTimeout(timer);
    ws.close();
  }
  console.log("PASS: Gemini accepted a gemini-3.8-live session.");
}

check().catch(error => {
  console.error("Check failed:", error.message);
  process.exitCode = 1;
});
