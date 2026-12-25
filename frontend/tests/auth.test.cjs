const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const source = name => fs.readFileSync(path.join(__dirname, "../assets/js", name), "utf8")
  .replace(/^import .*;\r?\n/gm, "")
  .replaceAll("export async function", "async function")
  .replaceAll("export function", "function");

function response(status, body = null) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function authSandbox(handler) {
  const calls = [];
  const sandbox = vm.createContext({
    fetch: async (url, options) => {
      calls.push({ url, options });
      return handler(url, options);
    },
  });
  vm.runInContext(source("auth.js"), sandbox);
  return { calls, sandbox };
}

test("current user returns null only for an unauthenticated response", async () => {
  const h = authSandbox(() => response(401));

  const user = await vm.runInContext("getCurrentUser()", h.sandbox);

  assert.equal(user, null);
  assert.equal(h.calls[0].options.credentials, "same-origin");
});

test("login posts credentials and returns the public user", async () => {
  const expected = { id: "u1", email: "student@example.com" };
  const h = authSandbox(() => response(200, expected));

  const user = await vm.runInContext(
    'login("student@example.com", "secret-password")', h.sandbox,
  );

  assert.equal(JSON.parse(JSON.stringify(user)).email, expected.email);
  assert.equal(h.calls[0].url, "/api/auth/login");
  assert.equal(h.calls[0].options.method, "POST");
  assert.equal(h.calls[0].options.credentials, "same-origin");
  assert.deepEqual(JSON.parse(h.calls[0].options.body), {
    email: "student@example.com", password: "secret-password",
  });
});

test("registration uses the register route and surfaces server errors", async () => {
  const h = authSandbox(url => url.endsWith("/register")
    ? response(201, { id: "u1", email: "student@example.com" })
    : response(401, { detail: "Invalid email or password" }));

  const registered = await vm.runInContext(
    'register("student@example.com", "secret-password")', h.sandbox,
  );
  assert.equal(JSON.parse(JSON.stringify(registered)).id, "u1");

  h.sandbox.fetch = async () => response(401, { detail: "Invalid email or password" });
  await assert.rejects(
    vm.runInContext('login("student@example.com", "wrong")', h.sandbox),
    /Invalid email or password/,
  );
});

function elements(ids) {
  const result = new Map();
  for (const id of ids) {
    result.set(id, {
      id,
      textContent: "",
      hidden: false,
      disabled: false,
      value: "",
      listeners: {},
      addEventListener(name, fn) { this.listeners[name] = fn; },
    });
  }
  return result;
}

function bootstrapSandbox(user, logoutError = null) {
  const nodes = elements(["account-email", "logout-btn", "auth-error"]);
  nodes.get("auth-error").hidden = true;
  let imported = 0;
  let restored = 0;
  let loggedOut = 0;
  const locations = [];
  const sandbox = vm.createContext({
    document: {
      getElementById: id => nodes.get(id) || null,
      documentElement: { dataset: {} },
    },
    window: { location: { replace: url => locations.push(url) } },
    getCurrentUser: async () => user,
    logout: async () => {
      loggedOut++;
      if (logoutError) throw logoutError;
    },
    loadWorkspace: async () => {
      imported++;
      return { restoreCurrentDocument: async () => { restored++; } };
    },
  });
  return { nodes, sandbox, locations, counts: () => ({ imported, restored, loggedOut }) };
}

async function runBootstrap(h) {
  const code = source("auth-bootstrap.js")
    .replace(/await import\([^)]*\)/g, "await loadWorkspace()");
  await vm.runInContext(`(async () => { ${code} })()`, h.sandbox);
}

test("bootstrap redirects unauthenticated visitors without importing the workspace", async () => {
  const h = bootstrapSandbox(null);

  await runBootstrap(h);

  assert.deepEqual(h.locations, ["/login.html"]);
  assert.equal(h.counts().imported, 0);
});

test("bootstrap loads one workspace and logout revokes then redirects", async () => {
  const h = bootstrapSandbox({ id: "u1", email: "student@example.com" });

  await runBootstrap(h);
  assert.equal(h.counts().imported, 1);
  assert.equal(h.counts().restored, 1);
  assert.equal(h.sandbox.document.documentElement.dataset.workspaceReady, "true");
  assert.equal(h.nodes.get("account-email").textContent, "student@example.com");

  await h.nodes.get("logout-btn").listeners.click();
  assert.equal(h.counts().loggedOut, 1);
  assert.deepEqual(h.locations, ["/login.html"]);
});

test("failed logout stays on the workspace and offers a retry", async () => {
  const h = bootstrapSandbox(
    { id: "u1", email: "student@example.com" },
    new Error("Network offline"),
  );
  await runBootstrap(h);

  await h.nodes.get("logout-btn").listeners.click();

  assert.equal(h.counts().loggedOut, 1);
  assert.deepEqual(h.locations, []);
  assert.equal(h.nodes.get("logout-btn").disabled, false);
  assert.equal(h.nodes.get("auth-error").textContent, "Logout failed. Please try again.");
  assert.equal(h.nodes.get("auth-error").hidden, false);
});

function loginSandbox(search = "") {
  const ids = [
    "login-form", "register-form", "login-email", "login-password",
    "register-email", "register-password", "auth-error",
  ];
  const nodes = elements(ids);
  const locations = [];
  const handlers = {
    login: async () => { throw new Error("Invalid email or password"); },
    register: async () => { throw new Error("Registration failed"); },
  };
  const sandbox = vm.createContext({
    URLSearchParams,
    document: { getElementById: id => nodes.get(id) || null },
    window: { location: { search, replace: url => locations.push(url) } },
    getCurrentUser: async () => null,
    login: (...args) => handlers.login(...args),
    register: (...args) => handlers.register(...args),
  });
  vm.runInContext(source("login.js"), sandbox);
  nodes.get("login-email").value = "student@example.com";
  nodes.get("login-password").value = "secret-password";
  nodes.get("register-email").value = "student@example.com";
  nodes.get("register-password").value = "secret-password";
  return { nodes, sandbox, locations, handlers };
}

test("login errors stay on the form without navigation", async () => {
  const h = loginSandbox();

  await h.nodes.get("login-form").listeners.submit({ preventDefault() {} });

  assert.equal(h.nodes.get("auth-error").textContent, "Invalid email or password");
  assert.deepEqual(h.locations, []);
});

test("successful login and registration enter the workspace", async () => {
  const h = loginSandbox();
  h.handlers.login = async () => ({ id: "u1", email: "student@example.com" });
  h.handlers.register = async () => ({ id: "u1", email: "student@example.com" });

  await h.nodes.get("login-form").listeners.submit({ preventDefault() {} });
  await h.nodes.get("register-form").listeners.submit({ preventDefault() {} });

  assert.deepEqual(h.locations, ["/", "/"]);
});

test("login honors a safe relative next parameter and rejects external redirects", async () => {
  const safe = loginSandbox("?next=%2Fdocs");
  safe.handlers.login = async () => ({ id: "u1", email: "admin@example.com" });
  await safe.nodes.get("login-form").listeners.submit({ preventDefault() {} });
  assert.deepEqual(safe.locations, ["/docs"]);

  const unsafe = loginSandbox("?next=%2F%2Fevil.example");
  unsafe.handlers.login = async () => ({ id: "u1", email: "admin@example.com" });
  await unsafe.nodes.get("login-form").listeners.submit({ preventDefault() {} });
  assert.deepEqual(unsafe.locations, ["/"]);
});

test("auth tabs show Sign in by default and swap to Register panel when tapped", () => {
  const ids = [
    "login-form", "register-form", "login-email", "login-password",
    "register-email", "register-password", "auth-error",
    "auth-heading", "auth-intro", "auth-tab-login", "auth-tab-register",
    "login-panel", "register-panel",
  ];
  const nodes = elements(ids);
  for (const node of nodes.values()) {
    node.classes = new Set();
    node.attrs = {};
    node.classList = {
      toggle(name, on) { if (on) node.classes.add(name); else node.classes.delete(name); },
    };
    node.setAttribute = (k, v) => { node.attrs[k] = String(v); };
    node.focus = () => { node.focused = true; };
  }
  nodes.get("login-panel").hidden = false;
  nodes.get("register-panel").hidden = true;
  nodes.get("auth-error").textContent = "Prior error";

  const sandbox = vm.createContext({
    URLSearchParams,
    document: { getElementById: id => nodes.get(id) || null },
    window: { location: { search: "", replace() {} } },
    getCurrentUser: async () => null,
    login: async () => null,
    register: async () => null,
  });
  vm.runInContext(source("login.js"), sandbox);

  // Tap Register -> replaces Sign in panel with Register panel and clears error.
  nodes.get("auth-tab-register").listeners.click();
  assert.equal(nodes.get("login-panel").hidden, true);
  assert.equal(nodes.get("register-panel").hidden, false);
  assert.equal(nodes.get("auth-tab-register").attrs["aria-selected"], "true");
  assert.equal(nodes.get("auth-tab-login").attrs["aria-selected"], "false");
  assert.equal(nodes.get("auth-error").textContent, "");
  assert.equal(nodes.get("register-email").focused, true);

  // Tap Sign in -> swaps back to Sign in panel.
  nodes.get("auth-tab-login").listeners.click();
  assert.equal(nodes.get("login-panel").hidden, false);
  assert.equal(nodes.get("register-panel").hidden, true);
  assert.equal(nodes.get("auth-tab-login").attrs["aria-selected"], "true");
  assert.equal(nodes.get("login-email").focused, true);
});
