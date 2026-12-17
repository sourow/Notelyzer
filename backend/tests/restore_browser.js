// Exercise the actual account forms and document viewer across full navigations.
window.addEventListener("load", async () => {
  const id = name => document.getElementById(name);
  const first = "first@example.com";
  const second = "second@example.com";
  const password = "browser-test-password";
  const stage = Number(sessionStorage.getItem("restore-test-stage") || 0);
  const advance = () => sessionStorage.setItem("restore-test-stage", String(stage + 1));
  const assert = (value, message) => { if (!value) throw Error(message); };

  async function wait(check, message) {
    for (let i = 0; i < 200; i++) {
      if (check()) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw Error(message);
  }

  async function upload(name) {
    const pdf = await (await fetch("/fixture.pdf")).blob();
    const input = id("document-file-input");
    let pickerRequests = 0;
    input.click = () => { pickerRequests++; }; // Avoid a native dialog in headless Chrome.
    id("upload-document-btn").click();
    assert(pickerRequests === 1, "Upload button did not request the file picker");
    const transfer = new DataTransfer();
    transfer.items.add(new File([pdf], name, { type: "application/pdf" }));
    input.files = transfer.files;
    input.dispatchEvent(new Event("change"));
    await wait(() => id("doc-title").textContent === name && !id("upload-document-btn").disabled,
      "Upload did not complete");
  }

  try {
    if (location.pathname === "/login.html") {
      assert([0, 4, 6].includes(stage), "Unexpected login redirect");
      const form = stage === 4 ? "login" : "register";
      id(form + "-email").value = stage === 6 ? second : first;
      id(form + "-password").value = password;
      advance();
      id(form + "-form").requestSubmit();
      return;
    }
    if (stage === 0) return; // The signed-out bootstrap redirects to the login form.
    await wait(() => document.documentElement.dataset.workspaceReady === "true", "Workspace unavailable");
    const title = id("doc-title").textContent;
    assert(id("account-email").textContent === (stage === 7 ? second : first), "Wrong account");
    if (stage === 1 || stage === 2) {
      assert(title === (stage === 1 ? "No document" : "first.pdf"), "Unexpected restored document");
      await upload(stage === 1 ? "first.pdf" : "second.pdf");
      advance();
      location.reload();
    } else if (stage === 3 || stage === 5) {
      assert(title === "second.pdf" && id("page-label").textContent === "1 / 2", "Latest document failed to render");
      if (stage === 3) id("ink-clear").click();
      advance();
      id("logout-btn").click();
    } else {
      assert(stage === 7 && title === "No document", "Account switch restored a foreign upload");
      await fetch("/result", { method: "POST", body: JSON.stringify("passed") });
    }
  } catch (err) {
    await fetch("/result", { method: "POST", body: JSON.stringify(String(err)) });
  }
});
