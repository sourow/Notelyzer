/** Small same-origin account API wrapper. */

async function parseResponse(response) {
  let body = null;
  try {
    body = await response.json();
  } catch (_) {
    /* Empty responses and non-JSON errors use the HTTP status below. */
  }
  if (!response.ok) {
    throw new Error(body?.detail || `${response.status} ${response.statusText}`);
  }
  return body;
}

export async function getCurrentUser() {
  const response = await fetch("/api/auth/me", { credentials: "same-origin" });
  if (response.status === 401) return null;
  return parseResponse(response);
}

async function authenticate(path, email, password) {
  const response = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  return parseResponse(response);
}

export function login(email, password) {
  return authenticate("/api/auth/login", email, password);
}

export function register(email, password) {
  return authenticate("/api/auth/register", email, password);
}

export async function logout() {
  const response = await fetch("/api/auth/logout", {
    method: "POST",
    credentials: "same-origin",
  });
  if (!response.ok) await parseResponse(response);
}
