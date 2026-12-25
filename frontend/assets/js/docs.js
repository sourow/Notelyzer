/** Live /docs Hub controller — pitch deck, telemetry, API catalog, team, and Admin Panel. */

const $ = (id) => document.getElementById(id);

const els = {
  signinLink: $("docs-signin-link"),
  adminToggleBtn: $("admin-toggle-btn"),
  previewBanner: $("admin-preview-banner"),
  previewText: $("admin-preview-text"),
  bannerOpenAdmin: $("banner-open-admin"),
  errorBanner: $("docs-error-banner"),
  errorText: $("docs-error-text"),
  errorDismiss: $("docs-error-dismiss"),

  heroTitle: $("docs-hero-title"),
  tagline: $("docs-tagline"),
  visibilityLabel: $("hero-visibility-label"),
  syncTime: $("hero-sync-time"),
  heroUsers: $("hero-stat-users"),
  heroDocs: $("hero-stat-docs"),
  heroApis: $("hero-stat-apis"),
  heroUptime: $("hero-stat-uptime"),

  modeToggleBtn: $("mode-toggle-btn"),
  slideControls: $("slide-controls"),
  slidePrev: $("slide-prev"),
  slideNext: $("slide-next"),
  slideCounter: $("slide-counter"),
  pitchContainer: $("pitch-deck-container"),

  refreshLiveBtn: $("refresh-live-btn"),
  lastRefreshLabel: $("last-refresh-label"),
  kpiUsers: $("kpi-users"),
  kpiDocs: $("kpi-docs"),
  kpiPages: $("kpi-pages"),
  kpiMemory: $("kpi-memory"),
  kpiTurns: $("kpi-turns"),
  kpiWhiteboard: $("kpi-whiteboard"),
  kpiHints: $("kpi-hints"),
  kpiTeam: $("kpi-team"),
  kpiDb: $("kpi-db"),
  runtimeBadges: $("runtime-badges"),
  runtimeDetails: $("runtime-details"),
  eventsFeed: $("events-feed"),
  limitsBody: $("limits-table-body"),
  apiSearch: $("api-search"),
  apiTableBody: $("api-table-body"),
  teamGrid: $("team-grid"),

  adminBackdrop: $("admin-backdrop"),
  adminDrawer: $("admin-drawer"),
  adminCloseBtn: $("admin-close-btn"),
  adminFeedback: $("admin-feedback"),

  visForm: $("visibility-form"),
  visEnabled: $("vis-enabled"),
  visTagline: $("vis-tagline"),
  visFrom: $("vis-from"),
  visUntil: $("vis-until"),
  visSummary: $("vis-current-summary"),
  visClearSchedule: $("vis-clear-schedule"),

  secForm: $("section-form"),
  secSelect: $("sec-select"),
  secSlugWrap: $("sec-slug-wrap"),
  secSlug: $("sec-slug"),
  secTitle: $("sec-title"),
  secSubtitle: $("sec-subtitle"),
  secBody: $("sec-body"),
  secOrder: $("sec-order"),
  secResetBtn: $("sec-reset-btn"),

  teamForm: $("team-form"),
  teamId: $("team-id"),
  teamAvatar: $("team-avatar"),
  teamAvatarPreview: $("team-avatar-preview"),
  teamRemoveAvatarWrap: $("team-remove-avatar-wrap"),
  teamRemoveAvatar: $("team-remove-avatar"),
  teamName: $("team-name"),
  teamRole: $("team-role"),
  teamEmail: $("team-email"),
  teamBio: $("team-bio"),
  teamOrder: $("team-order"),
  teamCancelEdit: $("team-cancel-edit"),
  teamSubmitBtn: $("team-submit-btn"),
  adminTeamList: $("admin-team-list"),
};

let hubData = null;
let slideMode = false;
let slideIndex = 0;
let authFilter = "all";
let avatarPreviewObjectUrl = null;
let refreshTimer = null;

const NEW_SECTION_OPTION = "__new__";

function showError(message) {
  els.errorText.textContent = message;
  els.errorBanner.hidden = false;
}

function hideError() {
  els.errorBanner.hidden = true;
}

function setAdminFeedback(message, tone = "ok") {
  if (!message) {
    els.adminFeedback.hidden = true;
    return;
  }
  els.adminFeedback.className = `admin-feedback ${tone}`;
  els.adminFeedback.textContent = message;
  els.adminFeedback.hidden = false;
}

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MiB`;
}

function formatUptime(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds || 0)));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  if (h < 24) return `${h}h ${remM}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

function formatLocalTime(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function isoToDatetimeLocal(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (v) => String(v).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function datetimeLocalToIso(value) {
  const cleaned = String(value || "").trim();
  if (!cleaned) return null;
  const date = new Date(cleaned);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function initialsOf(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function parseErrorBody(response) {
  return response.json().then((body) => {
    if (body?.detail) {
      return typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
    }
    return `${response.status} ${response.statusText}`;
  }).catch(() => `${response.status} ${response.statusText}`);
}

/* ---------- Renderers (textContent only — zero raw innerHTML) ---------- */

function statusDisplay(status) {
  switch (status) {
    case "disabled": return "Hidden (OFF)";
    case "scheduled_upcoming": return "Scheduled (Upcoming)";
    case "scheduled_expired": return "Scheduled (Expired)";
    case "scheduled_active": return "Scheduled (Live Now)";
    default: return "Public";
  }
}

function renderVisibility() {
  const { visibility, is_admin: isAdmin, is_authenticated: isAuthenticated } = hubData;
  els.tagline.textContent = visibility.product_tagline || "Read, mark, and ask questions right on the page.";
  els.visibilityLabel.textContent = statusDisplay(visibility.status);
  els.syncTime.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;

  els.adminToggleBtn.hidden = !isAdmin;
  els.signinLink.hidden = Boolean(isAdmin || isAuthenticated);

  if (isAdmin && visibility.status !== "public") {
    const windowParts = [];
    if (visibility.visible_from) windowParts.push(`from ${formatLocalTime(visibility.visible_from)}`);
    if (visibility.visible_until) windowParts.push(`until ${formatLocalTime(visibility.visible_until)}`);
    const detail = windowParts.length ? ` (${windowParts.join(" ")})` : "";
    els.previewText.textContent = `Admin preview — current status: ${statusDisplay(visibility.status)}${detail}.`;
    els.previewBanner.hidden = false;
  } else {
    els.previewBanner.hidden = true;
  }
}

function renderRichBody(container, rawText) {
  const lines = String(rawText || "").split(/\r?\n/);
  let list = null;
  let paragraphLines = [];

  const flushParagraph = () => {
    if (!paragraphLines.length) return;
    const p = document.createElement("p");
    p.textContent = paragraphLines.join(" ");
    container.append(p);
    paragraphLines = [];
  };
  const flushList = () => {
    if (!list) return;
    container.append(list);
    list = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      flushList();
      continue;
    }
    const bulletMatch = line.match(/^(?:•|-|\*)\s+(.*)$/);
    if (bulletMatch) {
      flushParagraph();
      if (!list) list = document.createElement("ul");
      const li = document.createElement("li");
      li.textContent = bulletMatch[1];
      list.append(li);
    } else {
      flushList();
      paragraphLines.push(line);
    }
  }
  flushParagraph();
  flushList();
}

function renderPitchDeck() {
  const sections = hubData.sections || [];
  const hero = sections.find((s) => s.slug === "hero");
  if (hero?.title) els.heroTitle.textContent = hero.title;

  if (!sections.length) {
    const empty = document.createElement("p");
    empty.className = "docs-placeholder";
    empty.textContent = "No pitch deck sections published yet.";
    els.pitchContainer.replaceChildren(empty);
    els.slideControls.hidden = true;
    return;
  }

  slideIndex = Math.max(0, Math.min(slideIndex, sections.length - 1));
  els.pitchContainer.classList.toggle("is-slide-mode", slideMode);
  els.modeToggleBtn.setAttribute("aria-pressed", String(slideMode));
  els.modeToggleBtn.textContent = slideMode ? "Reading View" : "Slide Focus Mode";
  els.slideControls.hidden = !slideMode;

  const toRender = slideMode ? [sections[slideIndex]] : sections;
  const cards = toRender.map((section, idx) => {
    const displayNum = slideMode ? slideIndex + 1 : idx + 1;
    const card = document.createElement("article");
    card.className = "pitch-card";

    const kicker = document.createElement("span");
    kicker.className = "pitch-card-kicker";
    kicker.textContent = `${String(displayNum).padStart(2, "0")} · ${section.slug.replace(/[_-]+/g, " ")}`;
    card.append(kicker);

    const title = document.createElement("h3");
    title.textContent = section.title;
    card.append(title);

    if (section.subtitle) {
      const sub = document.createElement("p");
      sub.className = "pitch-card-subtitle";
      sub.textContent = section.subtitle;
      card.append(sub);
    }

    const body = document.createElement("div");
    body.className = "pitch-card-body";
    renderRichBody(body, section.body);
    card.append(body);
    return card;
  });

  els.pitchContainer.replaceChildren(...cards);
  els.slideCounter.textContent = `${slideIndex + 1} / ${sections.length}`;
  els.slidePrev.disabled = slideIndex <= 0;
  els.slideNext.disabled = slideIndex >= sections.length - 1;
}

function makeBadge(label, tone = "") {
  const span = document.createElement("span");
  span.className = tone ? `badge badge-${tone}` : "badge";
  span.textContent = label;
  return span;
}

function renderLiveDashboard() {
  const { metrics, runtime, apis, events } = hubData.live;
  const fmt = (n) => Number(n || 0).toLocaleString();

  els.heroUsers.textContent = fmt(metrics.users_count);
  els.heroDocs.textContent = fmt(metrics.active_documents_count);
  els.heroApis.textContent = fmt(apis.length);
  els.heroUptime.textContent = formatUptime(runtime.uptime_seconds);

  els.kpiUsers.textContent = fmt(metrics.users_count);
  els.kpiDocs.textContent = fmt(metrics.active_documents_count);
  els.kpiPages.textContent = fmt(metrics.total_pages_indexed);
  els.kpiMemory.textContent = fmt(metrics.memory_summaries_count);
  els.kpiTurns.textContent = fmt(metrics.tutor_turns_count);
  if (els.kpiWhiteboard) els.kpiWhiteboard.textContent = fmt(metrics.whiteboard_pages_count);
  els.kpiHints.textContent = fmt(metrics.term_hints_count);
  els.kpiTeam.textContent = fmt(metrics.team_count);
  els.kpiDb.textContent = formatBytes(metrics.db_size_bytes);

  els.lastRefreshLabel.textContent = `Last synced ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })} · auto every 30 s`;

  els.runtimeBadges.replaceChildren(
    makeBadge(runtime.gemini_configured ? "Gemini Live: Configured" : "Gemini Live: Key Unset", runtime.gemini_configured ? "ok" : "warn"),
    makeBadge(runtime.gemini_configured ? "White Page: Ready" : "White Page: Key Unset", runtime.gemini_configured ? "accent" : "warn"),
    makeBadge(runtime.local_evidence_enabled ? "Local Evidence: ON" : "Local Evidence: OFF", runtime.local_evidence_enabled ? "accent" : ""),
    makeBadge(runtime.local_term_helper_enabled ? "Term Helper: ON" : "Term Helper: OFF", runtime.local_term_helper_enabled ? "accent" : ""),
    makeBadge(runtime.local_memory_enabled ? "Study Memory: ON" : "Study Memory: OFF", runtime.local_memory_enabled ? "accent" : ""),
    makeBadge(runtime.ollama_reachable ? "Ollama: Reachable" : "Ollama: Offline", runtime.ollama_reachable ? "ok" : ""),
  );

  const pairs = [
    ["Whiteboard model", runtime.whiteboard_model || "—"],
    ["Ollama model", runtime.ollama_model || "—"],
    ["Memory cadence", `Every ${runtime.memory_update_every_turns} turns`],
    ["Max upload", `${runtime.max_upload_mb} MiB`],
    ["Server uptime", formatUptime(runtime.uptime_seconds)],
  ];
  els.runtimeDetails.replaceChildren(...pairs.map(([k, v]) => {
    const wrap = document.createElement("div");
    const dt = document.createElement("dt");
    dt.textContent = k;
    const dd = document.createElement("dd");
    dd.textContent = v;
    wrap.append(dt, dd);
    return wrap;
  }));

  if (!events.length) {
    const li = document.createElement("li");
    li.className = "docs-muted-sm";
    li.textContent = "No recent activity recorded yet.";
    els.eventsFeed.replaceChildren(li);
  } else {
    els.eventsFeed.replaceChildren(...events.map((ev) => {
      const li = document.createElement("li");
      const msg = document.createElement("span");
      msg.textContent = ev.summary;
      const ts = document.createElement("span");
      ts.className = "event-time";
      ts.textContent = formatLocalTime(ev.created_at);
      li.append(msg, ts);
      return li;
    }));
  }

  const limits = [
    ["Max upload size", `${runtime.max_upload_mb} MiB`],
    ["SQLite chunk size", formatBytes(runtime.db_chunk_size_bytes)],
    ["Whiteboard timeout", `${runtime.whiteboard_timeout_seconds ?? 45} s`],
    ["Memory update interval", `${runtime.memory_update_every_turns} completed chats`],
    ["Team avatar size", "256 × 256 JPEG (≤5 MiB)"],
    ["Local evidence bounds", "2 MiB sidecar · 200 pages · 4 s"],
    ["Live token lifetime", "1 use · 1 min setup · 30 min max"],
  ];
  els.limitsBody.replaceChildren(...limits.map(([name, value]) => {
    const tr = document.createElement("tr");
    const tdName = document.createElement("td");
    tdName.textContent = name;
    const tdVal = document.createElement("td");
    const code = document.createElement("code");
    code.textContent = value;
    tdVal.append(code);
    tr.append(tdName, tdVal);
    return tr;
  }));
}

function renderApiCatalog() {
  const query = els.apiSearch.value.trim().toLowerCase();
  const apis = (hubData?.live?.apis || []).filter((item) => {
    if (authFilter !== "all" && item.auth !== authFilter) return false;
    if (!query) return true;
    return `${item.method} ${item.path} ${item.summary} ${item.auth}`.toLowerCase().includes(query);
  });

  if (!apis.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 4;
    td.className = "docs-muted-sm";
    td.textContent = "No API routes match the current filter.";
    tr.append(td);
    els.apiTableBody.replaceChildren(tr);
    return;
  }

  els.apiTableBody.replaceChildren(...apis.map((api) => {
    const tr = document.createElement("tr");

    const tdMethod = document.createElement("td");
    const pill = document.createElement("span");
    pill.className = `method-pill method-${api.method.toLowerCase()}`;
    pill.textContent = api.method;
    tdMethod.append(pill);

    const tdPath = document.createElement("td");
    const code = document.createElement("code");
    code.textContent = api.path;
    tdPath.append(code);

    const tdAuth = document.createElement("td");
    const tone = api.auth === "admin" ? "warn" : api.auth === "user" ? "accent" : "ok";
    tdAuth.append(makeBadge(api.auth, tone));

    const tdDesc = document.createElement("td");
    tdDesc.textContent = api.summary;

    tr.append(tdMethod, tdPath, tdAuth, tdDesc);
    return tr;
  }));
}

function renderTeam() {
  const team = hubData.team || [];
  if (!team.length) {
    const empty = document.createElement("div");
    empty.className = "team-empty";
    empty.textContent = hubData.is_admin
      ? "No team members added yet. Open Admin Panel → Team to add profiles and photos."
      : "Team profiles have not been published yet.";
    els.teamGrid.replaceChildren(empty);
    return;
  }

  els.teamGrid.replaceChildren(...team.map((member) => {
    const card = document.createElement("article");
    card.className = "team-card";

    if (member.has_avatar && member.avatar_url) {
      const img = document.createElement("img");
      img.className = "team-avatar";
      img.src = member.avatar_url;
      img.alt = `${member.name} portrait`;
      img.loading = "lazy";
      card.append(img);
    } else {
      const fallback = document.createElement("div");
      fallback.className = "team-avatar";
      fallback.setAttribute("aria-hidden", "true");
      fallback.textContent = initialsOf(member.name);
      card.append(fallback);
    }

    const name = document.createElement("h3");
    name.textContent = member.name;
    card.append(name);

    const role = document.createElement("p");
    role.className = "team-role";
    role.textContent = member.role;
    card.append(role);

    if (member.bio) {
      const bio = document.createElement("p");
      bio.className = "team-bio";
      bio.textContent = member.bio;
      card.append(bio);
    }

    if (member.email) {
      const link = document.createElement("a");
      link.className = "team-email";
      link.href = `mailto:${member.email}`;
      link.textContent = member.email;
      card.append(link);
    }
    return card;
  }));
}

/* ---------- Admin Panel sync ---------- */

function syncVisibilityForm() {
  const v = hubData.visibility;
  els.visEnabled.checked = Boolean(v.is_enabled);
  els.visTagline.value = v.product_tagline || "";
  els.visFrom.value = isoToDatetimeLocal(v.visible_from);
  els.visUntil.value = isoToDatetimeLocal(v.visible_until);
  els.visSummary.textContent = `Current state: ${statusDisplay(v.status)}`;
}

function populateSectionSelect(preferredSlug = null) {
  const sections = hubData.sections || [];
  const options = sections.map((s) => {
    const opt = document.createElement("option");
    opt.value = s.slug;
    opt.textContent = `${s.sort_order}. ${s.title} (${s.slug})`;
    return opt;
  });
  const createOpt = document.createElement("option");
  createOpt.value = NEW_SECTION_OPTION;
  createOpt.textContent = "+ Add custom section…";
  options.push(createOpt);

  const selected = preferredSlug && (preferredSlug === NEW_SECTION_OPTION || sections.some((s) => s.slug === preferredSlug))
    ? preferredSlug
    : (sections[0]?.slug || NEW_SECTION_OPTION);
  els.secSelect.replaceChildren(...options);
  els.secSelect.value = selected;
  loadSelectedSectionIntoForm();
}

function loadSelectedSectionIntoForm() {
  const val = els.secSelect.value;
  const isNew = val === NEW_SECTION_OPTION;
  els.secSlugWrap.hidden = !isNew;
  if (isNew) {
    els.secSlug.value = "";
    els.secTitle.value = "";
    els.secSubtitle.value = "";
    els.secBody.value = "";
    els.secOrder.value = String((hubData.sections?.length || 0) + 1);
    return;
  }
  const section = (hubData.sections || []).find((s) => s.slug === val);
  if (!section) return;
  els.secTitle.value = section.title;
  els.secSubtitle.value = section.subtitle || "";
  els.secBody.value = section.body;
  els.secOrder.value = String(section.sort_order);
}

function resetTeamAvatarPreview(member = null) {
  if (avatarPreviewObjectUrl) {
    URL.revokeObjectURL(avatarPreviewObjectUrl);
    avatarPreviewObjectUrl = null;
  }
  if (member?.has_avatar && member.avatar_url) {
    const img = document.createElement("img");
    img.id = "team-avatar-preview";
    img.className = "team-avatar-preview";
    img.src = member.avatar_url;
    img.alt = "";
    els.teamAvatarPreview.replaceWith(img);
    els.teamAvatarPreview = img;
    return;
  }
  const div = document.createElement("div");
  div.id = "team-avatar-preview";
  div.className = "team-avatar-preview";
  div.setAttribute("aria-hidden", "true");
  div.textContent = member ? initialsOf(member.name) : "?";
  els.teamAvatarPreview.replaceWith(div);
  els.teamAvatarPreview = div;
}

function resetTeamForm() {
  els.teamId.value = "";
  els.teamName.value = "";
  els.teamRole.value = "";
  els.teamEmail.value = "";
  els.teamBio.value = "";
  els.teamOrder.value = "";
  els.teamAvatar.value = "";
  els.teamRemoveAvatar.checked = false;
  els.teamRemoveAvatarWrap.hidden = true;
  els.teamCancelEdit.hidden = true;
  els.teamSubmitBtn.textContent = "Add member";
  resetTeamAvatarPreview(null);
}

function startEditMember(member) {
  els.teamId.value = member.id;
  els.teamName.value = member.name;
  els.teamRole.value = member.role;
  els.teamEmail.value = member.email || "";
  els.teamBio.value = member.bio || "";
  els.teamOrder.value = String(member.sort_order);
  els.teamAvatar.value = "";
  els.teamRemoveAvatar.checked = false;
  els.teamRemoveAvatarWrap.hidden = !member.has_avatar;
  els.teamCancelEdit.hidden = false;
  els.teamSubmitBtn.textContent = "Save changes";
  resetTeamAvatarPreview(member);
  setAdminFeedback("");
}

function renderAdminTeamList() {
  const team = hubData.team || [];
  if (!team.length) {
    const li = document.createElement("li");
    li.className = "docs-muted-sm";
    li.textContent = "No team profiles yet.";
    els.adminTeamList.replaceChildren(li);
    return;
  }

  els.adminTeamList.replaceChildren(...team.map((member) => {
    const li = document.createElement("li");
    li.className = "admin-team-item";

    const meta = document.createElement("div");
    meta.className = "admin-team-meta";
    const name = document.createElement("strong");
    name.textContent = member.name;
    const role = document.createElement("span");
    role.textContent = member.role;
    meta.append(name, role);

    const btns = document.createElement("div");
    btns.className = "admin-team-btns";
    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "btn btn-sm";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => startEditMember(member));

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn btn-sm btn-ghost-danger";
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", () => void handleDeleteMember(member));

    btns.append(editBtn, delBtn);
    li.append(meta, btns);
    return li;
  }));
}

function renderAll(preferredSlug = null, { syncAdminForms = true } = {}) {
  renderVisibility();
  renderPitchDeck();
  renderLiveDashboard();
  renderApiCatalog();
  renderTeam();
  if (hubData.is_admin) {
    if (syncAdminForms) {
      syncVisibilityForm();
      populateSectionSelect(preferredSlug);
    }
    renderAdminTeamList();
  }
}

async function fetchHub({ silent = false, preferredSlug = null } = {}) {
  try {
    const response = await fetch("/api/docs-hub/public", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (response.status === 404) {
      window.location.reload();
      return;
    }
    if (!response.ok) {
      throw new Error(await parseErrorBody(response));
    }
    hubData = await response.json();
    hideError();
    const syncAdminForms = !(silent && !els.adminDrawer.hidden);
    renderAll(preferredSlug, { syncAdminForms });
  } catch (err) {
    if (!silent) showError(`Unable to load live docs: ${err.message}`);
  }
}

/* ---------- Admin Drawer controls ---------- */

function openAdminDrawer() {
  if (!hubData?.is_admin) return;
  els.adminBackdrop.hidden = false;
  els.adminDrawer.hidden = false;
  els.adminToggleBtn.setAttribute("aria-expanded", "true");
  syncVisibilityForm();
  populateSectionSelect(els.secSelect.value || null);
  renderAdminTeamList();
}

function closeAdminDrawer() {
  els.adminBackdrop.hidden = true;
  els.adminDrawer.hidden = true;
  els.adminToggleBtn.setAttribute("aria-expanded", "false");
  setAdminFeedback("");
}

function switchTab(tabName) {
  for (const btn of document.querySelectorAll(".admin-tab")) {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  }
  for (const pane of document.querySelectorAll(".admin-pane")) {
    pane.hidden = pane.dataset.pane !== tabName;
  }
  setAdminFeedback("");
}

/* ---------- Mutations ---------- */

async function handleDeleteMember(member) {
  const response = await fetch(`/api/docs-hub/team/${encodeURIComponent(member.id)}`, {
    method: "DELETE",
    credentials: "same-origin",
  });
  if (!response.ok) {
    setAdminFeedback(`Delete failed: ${await parseErrorBody(response)}`, "error");
    return;
  }
  if (els.teamId.value === member.id) resetTeamForm();
  setAdminFeedback(`Removed "${member.name}".`, "ok");
  await fetchHub();
}

els.visForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const payload = {
    is_enabled: els.visEnabled.checked,
    visible_from: datetimeLocalToIso(els.visFrom.value),
    visible_until: datetimeLocalToIso(els.visUntil.value),
    product_tagline: els.visTagline.value.trim(),
  };
  const response = await fetch("/api/docs-hub/settings", {
    method: "PUT",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    setAdminFeedback(`Could not save visibility: ${await parseErrorBody(response)}`, "error");
    return;
  }
  setAdminFeedback("Visibility settings saved.", "ok");
  await fetchHub();
});

els.visClearSchedule.addEventListener("click", () => {
  els.visFrom.value = "";
  els.visUntil.value = "";
});

els.secSelect.addEventListener("change", loadSelectedSectionIntoForm);

els.secForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const rawSlug = els.secSelect.value === NEW_SECTION_OPTION ? els.secSlug.value : els.secSelect.value;
  const slug = rawSlug.trim().toLowerCase();
  if (!slug) {
    setAdminFeedback("Enter a valid section slug.", "error");
    return;
  }
  const orderVal = els.secOrder.value.trim();
  const payload = {
    title: els.secTitle.value,
    subtitle: els.secSubtitle.value,
    body: els.secBody.value,
    sort_order: orderVal === "" ? null : Number(orderVal),
  };
  const response = await fetch(`/api/docs-hub/sections/${encodeURIComponent(slug)}`, {
    method: "PUT",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    setAdminFeedback(`Could not save section: ${await parseErrorBody(response)}`, "error");
    return;
  }
  setAdminFeedback(`Saved "${slug}" section.`, "ok");
  await fetchHub({ preferredSlug: slug });
});

els.secResetBtn.addEventListener("click", async () => {
  if (!window.confirm("Reset all pitch deck sections to defaults? Custom edits will be lost.")) {
    return;
  }
  const response = await fetch("/api/docs-hub/sections/reset", {
    method: "POST",
    credentials: "same-origin",
  });
  if (!response.ok) {
    setAdminFeedback(`Reset failed: ${await parseErrorBody(response)}`, "error");
    return;
  }
  setAdminFeedback("Pitch deck reset to defaults.", "ok");
  await fetchHub({ preferredSlug: "hero" });
});

els.teamAvatar.addEventListener("change", () => {
  const file = els.teamAvatar.files?.[0];
  if (!file) return;
  if (avatarPreviewObjectUrl) URL.revokeObjectURL(avatarPreviewObjectUrl);
  avatarPreviewObjectUrl = URL.createObjectURL(file);
  const img = document.createElement("img");
  img.id = "team-avatar-preview";
  img.className = "team-avatar-preview";
  img.src = avatarPreviewObjectUrl;
  img.alt = "Selected avatar preview";
  els.teamAvatarPreview.replaceWith(img);
  els.teamAvatarPreview = img;
  els.teamRemoveAvatar.checked = false;
});

els.teamCancelEdit.addEventListener("click", () => {
  resetTeamForm();
  setAdminFeedback("");
});

els.teamForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const editingId = els.teamId.value.trim();
  const form = new FormData();
  form.append("name", els.teamName.value);
  form.append("role", els.teamRole.value);
  form.append("email", els.teamEmail.value);
  form.append("bio", els.teamBio.value);
  if (els.teamOrder.value.trim() !== "") form.append("sort_order", els.teamOrder.value.trim());
  if (editingId && els.teamRemoveAvatar.checked) form.append("remove_avatar", "true");
  const file = els.teamAvatar.files?.[0];
  if (file) form.append("avatar", file, file.name);

  const url = editingId ? `/api/docs-hub/team/${encodeURIComponent(editingId)}` : "/api/docs-hub/team";
  const method = editingId ? "PUT" : "POST";
  const response = await fetch(url, {
    method,
    credentials: "same-origin",
    body: form,
  });
  if (!response.ok) {
    setAdminFeedback(`Save failed: ${await parseErrorBody(response)}`, "error");
    return;
  }
  resetTeamForm();
  setAdminFeedback(editingId ? "Team member updated." : "Team member added.", "ok");
  await fetchHub();
});

/* ---------- General UI listeners ---------- */

els.errorDismiss.addEventListener("click", hideError);
els.refreshLiveBtn.addEventListener("click", () => void fetchHub());
els.adminToggleBtn.addEventListener("click", () => {
  if (els.adminDrawer.hidden) openAdminDrawer();
  else closeAdminDrawer();
});
els.bannerOpenAdmin.addEventListener("click", openAdminDrawer);
els.adminBackdrop.addEventListener("click", closeAdminDrawer);
els.adminCloseBtn.addEventListener("click", closeAdminDrawer);

for (const btn of document.querySelectorAll(".admin-tab")) {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
}

els.modeToggleBtn.addEventListener("click", () => {
  slideMode = !slideMode;
  renderPitchDeck();
});

els.slidePrev.addEventListener("click", () => {
  if (slideIndex > 0) {
    slideIndex--;
    renderPitchDeck();
  }
});

els.slideNext.addEventListener("click", () => {
  const max = (hubData?.sections?.length || 1) - 1;
  if (slideIndex < max) {
    slideIndex++;
    renderPitchDeck();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !els.adminDrawer.hidden) {
    closeAdminDrawer();
    return;
  }
  if (!slideMode || !els.adminDrawer.hidden) return;
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  if (event.key === "ArrowLeft" && slideIndex > 0) {
    slideIndex--;
    renderPitchDeck();
  } else if (event.key === "ArrowRight" && slideIndex < (hubData?.sections?.length || 1) - 1) {
    slideIndex++;
    renderPitchDeck();
  }
});

els.apiSearch.addEventListener("input", renderApiCatalog);
for (const btn of document.querySelectorAll("[data-auth-filter]")) {
  btn.addEventListener("click", () => {
    authFilter = btn.dataset.authFilter;
    for (const other of document.querySelectorAll("[data-auth-filter]")) {
      other.classList.toggle("active", other === btn);
    }
    renderApiCatalog();
  });
}

await fetchHub();
refreshTimer = setInterval(() => {
  if (!document.hidden) void fetchHub({ silent: true });
}, 30000);
window.addEventListener("pagehide", () => {
  if (refreshTimer) clearInterval(refreshTimer);
  if (avatarPreviewObjectUrl) URL.revokeObjectURL(avatarPreviewObjectUrl);
});
