import { getCurrentUser, logout } from "./auth.js?v=20261226-handwritten";

const accountEmail = document.getElementById("account-email");
const logoutButton = document.getElementById("logout-btn");
const authError = document.getElementById("auth-error");

try {
  const user = await getCurrentUser();
  if (!user) {
    window.location.replace("/login.html");
  } else {
    accountEmail.textContent = user.email;
    logoutButton.hidden = false;
    logoutButton.addEventListener("click", async () => {
      logoutButton.disabled = true;
      try {
        await logout();
        window.location.replace("/login.html");
      } catch (_) {
        authError.textContent = "Logout failed. Please try again.";
        authError.hidden = false;
        logoutButton.disabled = false;
      }
    });
    const workspace = await import("./app.js?v=20261226-handwritten");
    try {
      await workspace.restoreCurrentDocument();
    } catch (_) {
      authError.textContent = "Unable to reopen your saved document. You can still upload a file.";
      authError.hidden = false;
    }
    document.documentElement.dataset.workspaceReady = "true";
  }
} catch (_) {
  authError.textContent = "Unable to load your session. Please try again.";
  authError.hidden = false;
}
