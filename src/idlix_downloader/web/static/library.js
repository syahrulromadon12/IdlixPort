"use strict";
const libraryState = {
  view: "add", observed: new Map(),
  downloads: { offset: 0, next: null, total: 0, loading: false, revision: 0, nodes: new Map(), loaded: false },
  history: { offset: 0, next: null, total: 0, loading: false, revision: 0, nodes: new Map(), loaded: false, snapshot: null, query: "", status: "" },
};
const themeMedia = matchMedia("(prefers-color-scheme: dark)");
function applyTheme(value) {
  document.documentElement.dataset.theme = value === "system" ? (themeMedia.matches ? "dark" : "light") : value;
  document.documentElement.style.colorScheme = document.documentElement.dataset.theme;
}
let chosenTheme = "system";
try { const savedTheme = localStorage.getItem("idlixport.theme"); if (["dark", "light", "system"].includes(savedTheme)) chosenTheme = savedTheme; } catch {}
applyTheme(chosenTheme);
themeMedia.addEventListener("change", () => { if (chosenTheme === "system") applyTheme("system"); });

function setView(view, focus = true) {
  if (!["add", "downloads", "history"].includes(view)) return;
  const changed = libraryState.view !== view;
  libraryState.view = view;
  for (const name of ["add", "downloads", "history"]) {
    $(name === "history" ? "history" : `view-${name}`).hidden = name !== view;
    const button = document.querySelector(`[data-view="${name}"]`);
    if (name === view) button.setAttribute("aria-current", "page"); else button.removeAttribute("aria-current");
  }
  if (focus) {
    const heading = $(view === "history" ? "history-title" : view === "downloads" ? "queue-title" : "add-title");
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: "nearest" });
  }
  if (view === "history" && changed) resetLibrary("history");
  else if (view !== "add") loadLibrary(view);
}
function resetLibrary(view) {
  libraryState[view].snapshot = null;
  goToListPage(view, 0);
}
function goToListPage(view, offset) {
  const list = libraryState[view];
  list.offset = offset;
  list.revision++;
  if (list.loading) list.queued = true; else loadLibrary(view);
}
function listPrefix(view) { return view === "history" ? "history" : "queue"; }
function listBusy(view) {
  const list = libraryState[view], prefix = listPrefix(view);
  const busy = list.loading && !list.quiet;
  $(prefix + "-prev").disabled = busy || list.offset === 0;
  $(prefix + "-next").disabled = busy || list.next === null;
  $(prefix + "-refresh").disabled = busy;
  $(view === "history" ? "history-jobs" : "jobs").setAttribute("aria-busy", String(busy));
}
async function loadLibrary(view, quiet = false) {
  if (!state.ready) return;
  const list = libraryState[view], prefix = listPrefix(view);
  if (list.loading) return;
  list.loading = true; list.quiet = quiet && list.loaded; listBusy(view);
  const revision = list.revision;
  if (!quiet || !list.loaded) $(prefix + "-status").textContent = view === "history" ? "Memuat riwayat…" : "Memuat unduhan…";
  const params = new URLSearchParams({ view, offset: list.offset, limit: 10 });
  if (view === "history") {
    if (list.query) params.set("q", list.query);
    if (list.status) params.set("status", list.status);
    if (list.jobId) params.set("job_id", list.jobId);
    if (list.snapshot) params.set("snapshot", list.snapshot);
  } else if ($("queue-filter").value) params.set("status", $("queue-filter").value);
  try {
    const data = await api(`/api/library?${params}`);
    if (revision !== list.revision) return;
    list.offset = data.offset; list.next = data.next_offset; list.total = data.total;
    list.snapshot = data.snapshot; list.loaded = true;
    renderLibrary(view, data.items);
    if (view === "downloads") {
      $("queue-count").textContent = `${data.total} item`;
      $("nav-count").textContent = data.pending_total ? String(data.pending_total) : "";
    }
    const message = data.total ? `${data.offset + 1}–${Math.min(data.offset + data.items.length, data.total)} dari ${data.total} item` : view === "history" ? "Belum ada hasil yang cocok." : "Tidak ada unduhan pada daftar ini.";
    if ($(prefix + "-status").textContent !== message) $(prefix + "-status").textContent = message;
  } catch (error) {
    if (revision === list.revision) $(prefix + "-status").textContent = `Gagal memuat ${view === "history" ? "riwayat" : "unduhan"}. ${errorMessage(error)} Pilih Muat ulang untuk mencoba lagi.`;
  } finally {
    list.loading = false; listBusy(view);
    if (list.queued) { list.queued = false; loadLibrary(view); }
  }
}
function rowSignature(job) {
  const { progress, updated, storage, ...rest } = job;
  return JSON.stringify({ ...rest, storage: storage ? { ...storage, bytes: active(job) ? 0 : storage.bytes } : storage });
}
function qualityLabel(job) {
  const quality = job.effective_quality?.quality_class || job.requested_quality?.choice?.quality_class;
  return quality ? `${quality}p` : active(job) ? "Kualitas sesuai sumber" : "Kualitas tidak tercatat";
}
function progressLabel(job) {
  if (!active(job)) return statuses[job.state] || "Perlu diperiksa";
  const p = job.progress || {};
  const total = p.total_bytes || p.total_bytes_estimate;
  const fraction = total > 0 && Number.isFinite(p.downloaded_bytes) ? p.downloaded_bytes / total : p.fragment_count > 0 ? p.fragment_index / p.fragment_count : null;
  const percent = Number.isFinite(fraction) ? `${Math.min(99, Math.floor(fraction * 100))}% · ` : "";
  return percent + (phases[job.phase] || statuses[job.state] || "Menunggu giliran");
}
function updateProgress(node, job) {
  const label = node.querySelector(".row-progress");
  if (label && label.textContent !== progressLabel(job)) label.textContent = progressLabel(job);
  const progress = node.querySelector(".row-meter");
  if (progress) {
    const p = job.progress || {}, total = p.total_bytes || p.total_bytes_estimate;
    const fraction = total > 0 && Number.isFinite(p.downloaded_bytes) ? p.downloaded_bytes / total : p.fragment_count > 0 ? p.fragment_index / p.fragment_count : null;
    if (Number.isFinite(fraction)) progress.value = Math.min(99, fraction * 100); else progress.removeAttribute("value");
  }
  const detailProgress = node.querySelector(".job-body .job-progress");
  if (detailProgress && active(job)) detailProgress.textContent = [progressLabel(job), bytes(job.progress?.downloaded_bytes), job.progress?.speed > 0 ? `${bytes(job.progress.speed)}/s` : ""].filter(Boolean).join(" · ");
}
function compactJob(job, attempts = true) {
  const row = element("article", `job-row ${job.state}`); row.dataset.jobId = job.id;
  const detail = element("details", "row-details");
  const summary = element("summary", "row-summary");
  const title = element("span", "row-title", job.title || "Film");
  const meta = element("span", "row-meta", `${qualityLabel(job)} · ${new Date(job.created * 1000).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" })}`);
  const label = element("span", "row-progress", progressLabel(job));
  summary.append(title, meta, label);
  if (active(job)) {
    const progress = document.createElement("progress"); progress.className = "row-meter"; progress.max = 100;
    progress.setAttribute("aria-label", `Progres ${job.title || "film"}`); summary.append(progress);
  }
  const body = element("div", "job-body"); body.append(jobCard(job));
  if (attempts && job.attempt > 1) {
    const button = element("button", "button secondary attempts-button", `Lihat ${job.attempt} percobaan`); button.type = "button";
    const content = element("div", "attempt-list"); content.hidden = true;
    button.onclick = async () => {
      if (!content.hidden) { content.hidden = true; button.setAttribute("aria-expanded", "false"); return; }
      button.disabled = true;
      try {
        const data = await api(`/api/jobs/${job.id}/attempts`);
        content.replaceChildren(element("h4", "", "Percobaan sebelumnya"), ...data.jobs.filter((item) => item.id !== job.id).map((item) => compactJob(item, false)));
        content.hidden = false; button.setAttribute("aria-expanded", "true");
      } catch (error) { notice(errorMessage(error)); }
      finally { button.disabled = false; }
    };
    button.setAttribute("aria-expanded", "false"); body.append(button, content);
  }
  detail.append(summary, body); row.append(detail);
  const file = job.files?.find((entry) => entry.available && !entry.name.endsWith(".srt"));
  if (file) {
    const open = element("button", "button secondary row-primary open-file", "Buka file"); open.type = "button";
    open.onclick = () => action(open, `/api/artifacts/${file.id}/open`); row.append(open);
  } else if (job.can_resume || job.can_retry) {
    const operation = job.can_resume ? "resume" : "retry";
    const button = element("button", `button secondary row-primary ${operation}-job`, job.can_resume ? "Lanjutkan" : "Coba lagi"); button.type = "button";
    button.onclick = () => jobAction(button, job, operation); row.append(button);
  }
  updateProgress(row, job);
  return row;
}
function reconcileJob(container, job, cache) {
  const signature = rowSignature(job), previous = cache.get(job.id);
  if (previous?.signature === signature) {
    updateProgress(previous.node, job); return previous.node;
  }
  const node = compactJob(job);
  if (previous) {
    const old = previous.node;
    const opened = [...old.querySelectorAll("details")].map((item) => item.open);
    node.querySelectorAll("details").forEach((item, index) => { item.open = opened[index] || false; });
    const focused = old.contains(document.activeElement) ? document.activeElement : null;
    old.replaceWith(node);
    if (focused) {
      const replacement = [...node.querySelectorAll("button,summary,a")].find((item) => item.tagName === focused.tagName && item.textContent === focused.textContent && !item.disabled);
      (replacement || node.querySelector("summary")).focus({ preventScroll: true });
    }
  }
  cache.set(job.id, { node, signature });
  return node;
}
function groupNode(item, cache) {
  let stored = cache.get(item.id);
  if (!stored) {
    const node = element("details", "batch-summary"); node.dataset.batchId = item.id;
    const summary = element("summary", "batch-detail");
    summary.append(element("span", "row-title"), element("span", "row-meta"));
    const children = element("div", "batch-children");
    const pages = element("div", "pagination");
    const previous = element("button", "button secondary", "Film sebelumnya"), next = element("button", "button secondary", "Film berikutnya");
    previous.type = next.type = "button";
    const status = element("span", "batch-page", "");
    pages.append(previous, status, next);
    const cancel = element("button", "button secondary cancel-batch", "Batalkan grup"); cancel.type = "button";
    node.append(summary, cancel, children, pages);
    stored = { node, children, page: 0, rows: new Map(), item, previous, next, status, pages, cancel };
    previous.onclick = () => { stored.page = Math.max(0, stored.page - 1); updateGroup(stored); };
    next.onclick = () => { stored.page++; updateGroup(stored); };
    cancel.onclick = async () => { await action(cancel, `/api/batches/${item.id}/cancel`); await refresh(); };
    cache.set(item.id, stored);
  }
  stored.item = item; updateGroup(stored); return stored.node;
}
function updateGroup(stored) {
  const { item, node, children } = stored;
  const counts = item.counts;
  node.querySelector(".row-title").textContent = `Grup · ${item.total} film`;
  const labels = { running: "berjalan", queued: "antre", completed: "selesai", failed: "gagal", partial: "belum lengkap", paused: "dijeda", cancelled: "dibatalkan", interrupted: "terhenti", cancelling: "membatalkan", pausing: "menjeda" };
  const description = Object.entries(labels).filter(([key]) => counts[key] > 0).map(([key, label]) => `${counts[key]} ${label}`).join(" · ");
  node.querySelector(".row-meta").textContent = `${item.jobs.length} hasil ditampilkan · ${description}`;
  stored.cancel.hidden = !["running", "queued"].includes(item.state);
  stored.page = Math.min(stored.page, Math.floor((Math.max(item.jobs.length, 1) - 1) / 10));
  const jobs = item.jobs.slice(stored.page * 10, stored.page * 10 + 10);
  reconcileRows(children, jobs, stored.rows);
  stored.pages.hidden = item.jobs.length <= 10;
  stored.previous.disabled = stored.page === 0;
  stored.next.disabled = (stored.page + 1) * 10 >= item.jobs.length;
  stored.status.textContent = `${stored.page * 10 + 1}–${Math.min((stored.page + 1) * 10, item.jobs.length)} dari ${item.jobs.length} film`;
}
function reconcileRows(container, jobs, cache) {
  const ids = new Set(jobs.map((job) => job.id));
  for (const [id, stored] of cache) if (!ids.has(id)) { stored.node.remove(); cache.delete(id); }
  let previous = null;
  for (const job of jobs) {
    const node = reconcileJob(container, job, cache);
    const expected = previous ? previous.nextElementSibling : container.firstElementChild;
    if (node !== expected) container.insertBefore(node, expected);
    previous = node;
  }
}
function renderLibrary(view, items) {
  const list = libraryState[view], container = $(view === "history" ? "history-jobs" : "jobs");
  const focused = container.contains(document.activeElement);
  const ids = new Set(items.map((item) => item.id));
  for (const [id, stored] of list.nodes) if (!ids.has(id)) { stored.node.remove(); list.nodes.delete(id); }
  container.querySelector(".list-empty")?.remove();
  let previous = null;
  for (const item of items) {
    const node = item.kind === "batch" ? groupNode(item, list.nodes) : reconcileJob(container, item.job, list.nodes);
    const expected = previous ? previous.nextElementSibling : container.firstElementChild;
    if (node !== expected) container.insertBefore(node, expected);
    previous = node;
  }
  if (!items.length) {
    const empty = element("div", "list-empty");
    const filtered = view === "history" ? Boolean(list.query || list.status) : Boolean($("queue-filter").value);
    empty.append(element("p", "", filtered ? "Tidak ada hasil yang sesuai pencarian atau filter." : view === "history" ? "Belum ada riwayat unduhan." : "Belum ada unduhan yang berjalan atau perlu tindakan."));
    const button = element("button", "button secondary", filtered ? view === "history" ? "Hapus pencarian dan filter" : "Hapus filter" : "Tambah film"); button.type = "button";
    button.onclick = () => {
      if (view === "history" && filtered) { $("history-query").value = ""; $("history-filter").value = ""; list.query = list.status = ""; list.jobId = null; resetLibrary(view); }
      else if (view === "downloads" && filtered) { $("queue-filter").value = ""; resetLibrary(view); }
      else setView("add");
    };
    empty.append(button); container.append(empty);
  }
  if (focused && document.activeElement === document.body) $(view === "history" ? "history-title" : "queue-title").focus({ preventScroll: true });
}
function observeCompletions(jobs) {
  const completed = [];
  const observed = new Map();
  for (const job of jobs.filter((item) => item.kind === "download")) {
    const old = libraryState.observed.get(job.id);
    if (job.state === "completed" && (old && old !== "completed" || clientDownloads.has(job.id))) completed.push(job);
    observed.set(job.id, job.state);
  }
  libraryState.observed = observed;
  if (completed.length) {
    $("completion-text").textContent = completed.length === 1 ? `${completed[0].title} selesai.` : `${completed.length} unduhan selesai.`;
    $("completion").hidden = false;
    $("completion-open").onclick = () => {
      $("history-query").value = completed.length === 1 ? completed[0].title : "";
      $("history-filter").value = "completed";
      libraryState.history.query = ""; libraryState.history.status = "completed";
      libraryState.history.jobId = completed.length === 1 ? completed[0].id : null;
      if (libraryState.view === "history") resetLibrary("history");
      setView("history"); $("completion").hidden = true;
    };
  }
}
document.addEventListener("DOMContentLoaded", () => {
  $("theme").value = chosenTheme;
  $("theme").addEventListener("change", () => { chosenTheme = $("theme").value; safeStore.set("idlixport.theme", chosenTheme); applyTheme(chosenTheme); });
  document.querySelectorAll("[data-view]").forEach((button) => { button.onclick = () => setView(button.dataset.view); });
  for (const view of ["downloads", "history"]) {
    const prefix = listPrefix(view), list = libraryState[view];
    $(prefix + "-prev").onclick = () => goToListPage(view, Math.max(0, list.offset - 10));
    $(prefix + "-next").onclick = () => { if (list.next !== null) goToListPage(view, list.next); };
    $(prefix + "-refresh").onclick = () => resetLibrary(view);
  }
  $("queue-filter").onchange = () => resetLibrary("downloads");
  const searchHistory = () => {
    libraryState.history.jobId = null;
    libraryState.history.query = $("history-query").value.trim();
    libraryState.history.status = $("history-filter").value;
    resetLibrary("history");
  };
  $("history-search").onsubmit = (event) => { event.preventDefault(); searchHistory(); };
  $("history-filter").onchange = searchHistory;
});
