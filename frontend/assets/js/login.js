import { getCurrentUser, login, register } from "./auth.js?v=20261225-auth-tabs";

const authError = document.getElementById("auth-error");
const authHeading = document.getElementById("auth-heading");
const authIntro = document.getElementById("auth-intro");
const loginTab = document.getElementById("auth-tab-login");
const registerTab = document.getElementById("auth-tab-register");
const loginPanel = document.getElementById("login-panel");
const registerPanel = document.getElementById("register-panel");

function setMode(mode) {
  const isRegister = mode === "register";
  if (loginPanel) loginPanel.hidden = isRegister;
  if (registerPanel) registerPanel.hidden = !isRegister;
  loginTab?.classList?.toggle?.("is-active", !isRegister);
  registerTab?.classList?.toggle?.("is-active", isRegister);
  loginTab?.setAttribute?.("aria-selected", String(!isRegister));
  registerTab?.setAttribute?.("aria-selected", String(isRegister));
  if (authHeading) authHeading.textContent = isRegister ? "Create your account" : "Welcome back";
  if (authIntro) {
    authIntro.textContent = isRegister
      ? "Create a local account to start studying."
      : "Sign in to open your study workspace.";
  }
  if (authError) authError.textContent = "";
  const focusTarget = document.getElementById(isRegister ? "register-email" : "login-email");
  focusTarget?.focus?.();
}

loginTab?.addEventListener("click", () => setMode("login"));
registerTab?.addEventListener("click", () => setMode("register"));

function safeNextPath() {
  const search = window.location?.search || "";
  if (!search || typeof URLSearchParams === "undefined") return "/";
  const next = new URLSearchParams(search).get("next") || "";
  return next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

function wireForm(formId, emailId, passwordId, authenticate) {
  const form = document.getElementById(formId);
  const email = document.getElementById(emailId);
  const password = document.getElementById(passwordId);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    authError.textContent = "";
    try {
      await authenticate(email.value, password.value);
      window.location.replace(safeNextPath());
    } catch (error) {
      authError.textContent = error.message;
    }
  });
}

wireForm("login-form", "login-email", "login-password", login);
wireForm("register-form", "register-email", "register-password", register);

getCurrentUser().then(user => {
  if (user) window.location.replace(safeNextPath());
}).catch(() => {
  // The form remains usable and displays any subsequent authentication error.
});
