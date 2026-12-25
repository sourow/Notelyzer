import { getCurrentUser, login, register } from "./auth.js?v=20261225-editorial";

const authError = document.getElementById("auth-error");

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
