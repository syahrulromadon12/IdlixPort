"use strict";
const $ = (id) => document.getElementById(id);
const safeStore = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* Storage is optional. */ } },
};
const saved = safeStore.get("idlixport.inspection");
const state = {
  csrf: "", ready: false, bootstrap: false, current: /^[a-f0-9]{32}$/.test(saved || "") ? saved : null,
  inspection: null, signature: "", submitting: false, inspecting: false, timer: null,
  polling: false, failures: 0, lastRequest: "", requestKey: "",
  draftChanged: false, preparedUrls: null,
  focusInspection: false,
  folder: safeStore.get("idlixport.folder") || "downloads",
};
const active = (job) => ["queued", "running", "cancelling", "pausing"].includes(job.state);
const phases = { extracting: "Memeriksa sumber", waiting_login: "Menunggu login IDLIX", waiting_source: "Menunggu sumber", downloading: "Mengunduh", merging: "Menggabungkan video dan audio", validating: "Memeriksa hasil", subtitles: "Menyiapkan subtitle" };
const statuses = { paused: "Dijeda", pausing: "Menjeda…", partial: "Belum lengkap", queued: "Antre", completed: "Selesai", failed: "Gagal", cancelled: "Dibatalkan", interrupted: "Terhenti", cancelling: "Menghentikan" };
function bytes(number) {
  if (!Number.isFinite(number)) return "Ukuran belum diketahui";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = number, index = 0;
  while (value >= 1024 && index < units.length - 1) { value /= 1024; index++; }
  return `${value.toLocaleString("id-ID", { maximumFractionDigits: index > 1 ? 1 : 0 })} ${units[index]}`;
}
function duration(number) {
  if (!Number.isFinite(number) || number <= 0) return "Durasi belum diketahui";
  const minutes = Math.ceil(number / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)} jam ${minutes % 60} menit` : `${minutes} menit`;
}
function notice(message = "", owner = "") {
  const box = $("notice");
  box.dataset.owner = owner;
  if (box.textContent !== message) box.textContent = message;
  box.hidden = !message;
}
function connection(online) {
  $("connection").textContent = online ? "Lokal siap" : "Terputus · mencoba lagi";
  $("connection").className = `connection ${online ? "online" : "offline"}`;
}
async function api(path, { method = "GET", body, key, retry = true } = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  const headers = {};
  if (method !== "GET") headers["X-CSRF-Token"] = state.csrf;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (key) headers["Idempotency-Key"] = key;
  try {
    const response = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal, cache: "no-store", credentials: "same-origin" });
    const data = response.status === 204 ? {} : await response.json();
    if (response.status === 403 && method !== "GET" && retry) {
      const session = await api("/api/session");
      state.csrf = session.csrf_token;
      return api(path, { method, body, key, retry: false });
    }
    if (!response.ok) {
      const error = new Error(data.message || "Permintaan belum dapat diproses.");
      error.code = data.code;
      error.action = data.action;
      throw error;
    }
    return data;
  } finally { clearTimeout(timeout); }
}
function errorMessage(error) {
  if (error.name === "AbortError" || error instanceof TypeError) return "Koneksi ke IdlixPort terputus. Pastikan aplikasi masih aktif; kami akan mencoba lagi.";
  return [error.message, error.action].filter(Boolean).join(" ");
}
function step(number) {
  $("inspect-button").classList.toggle("primary", number === 1);
  $("inspect-button").classList.toggle("secondary", number !== 1);
  ["link", "quality", "download"].forEach((name, index) => {
    const element = $(`step-${name}`);
    element.classList.toggle("current", index === number - 1);
    if (index === number - 1) element.setAttribute("aria-current", "step"); else element.removeAttribute("aria-current");
  });
}
function sourceUrls() {
  return [...new Set($("source-url").value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))];
}
let sourceListSignature = "";
function updateSourceList() {
  const urls = sourceUrls();
  const signature = JSON.stringify(urls);
  if (signature !== sourceListSignature) {
    sourceListSignature = signature;
    const rows = urls.map((url, index) => {
      const row = element("li", "source-item");
      row.append(element("span", "source-address", url));
      const remove = element("button", "button secondary", "Hapus");
      remove.type = "button";
      remove.setAttribute("aria-label", `Hapus tautan ${index + 1}`);
      remove.addEventListener("click", () => {
        $("source-url").value = urls.filter((_, position) => position !== index).join("\n");
        sourceChanged();
        $("source-url").focus();
      });
      row.append(remove);
      return row;
    });
    $("source-list").replaceChildren(...rows);
  }
  $("source-list").querySelectorAll("button").forEach((button) => {
    button.disabled = state.inspecting || state.submitting;
  });
  $("source-list").hidden = !urls.length;
  const count = urls.length ? `${urls.length} tautan${urls.length > 20 ? " · maksimal 20" : ""}` : state.current ? "Pemeriksaan terakhir dipulihkan" : "Belum ada tautan";
  if ($("source-count").textContent !== count) $("source-count").textContent = count;
  $("inspect-button").textContent = state.inspecting ? "Memeriksa…" : urls.length > 1 ? "Lanjutkan" : "Periksa tautan";
  $("inspect-button").disabled = !state.ready || state.inspecting || state.submitting || !urls.length || urls.length > 20;
  $("source-url").disabled = state.inspecting || state.submitting;
  updateSessionConnect();
}
function sourceChanged() {
  state.draftChanged = true;
  state.preparedUrls = null;
  state.current = null;
  state.inspection = null;
  state.signature = "";
  state.focusInspection = false;
  safeStore.set("idlixport.inspection", "");
  $("selection").hidden = true;
  $("series-selection").hidden = true;
  $("batch-panel").hidden = true;
  $("inspection-status").textContent = "";
  $("batch-status").textContent = "";
  $("source-url").setCustomValidity("");
  notice();
  step(1);
  updateSourceList();
}
$("source-url").addEventListener("input", sourceChanged);
function currentChoice() {
  const input = document.querySelector('input[name="quality"]:checked');
  return state.inspection?.metadata?.choices?.find((choice) => choice.choice_id === input?.value);
}
function updateSelection() {
  const choice = currentChoice();
  const expired = state.inspection && Date.now() / 1000 >= state.inspection.expires_at;
  const policy = $("policy").value;
  $("download-button").disabled = !state.ready || state.submitting || expired || !choice?.audio_available;
  $("selected-label").textContent = expired ? "Pemeriksaan kedaluwarsa" : policy === "best" ? "Terbaik saat mulai" : policy === "max_1080" ? "Maksimum 1080p" : choice ? `${choice.quality_class}p dipilih` : "Pilih resolusi";
  const estimate = state.inspection?.metadata?.estimates?.[choice?.choice_id];
  $("estimated-size").textContent = estimate ? `≈ ${bytes(estimate)} · perkiraan sumber` : "Ukuran belum diketahui";
  $("evidence").textContent = choice ? `Dimensi: ${choice.width || "?"} × ${choice.height}. Informasi: ${{label: "label sumber", probe: "sampel video", dimensions: "metadata sumber"}[choice.evidence] || "sumber"}.` : "";
}
let renderedSeries = null;
function renderSeries(job) {
  const metadata = job.metadata;
  step(2);
  $("series-selection").hidden = false;
  $("selection").hidden = true;
  if (renderedSeries === job.id) return;
  renderedSeries = job.id;
  $("series-title").textContent = metadata.title;
  const field = $("series-episodes");
  field.querySelectorAll("label").forEach((label) => label.remove());
  for (const {season, episode} of metadata.episodes) {
    const label = element("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = `${metadata.series_url}/season/${season}/episode/${episode}`;
    label.append(input, document.createTextNode(` Musim ${season}, episode ${episode}`));
    field.append(label);
  }
  updateEpisodeActions();
  if (state.focusInspection) {
    state.focusInspection = false;
    $("series-title").tabIndex = -1;
    $("series-title").focus({ preventScroll: true });
    $("series-selection").scrollIntoView({ block: "nearest" });
  }
}

function selectedEpisodes() {
  return [...$("series-episodes").querySelectorAll("input:checked")].map((input) => input.value);
}

function updateEpisodeActions() {
  const count = selectedEpisodes().length;
  const available = $("series-episodes").querySelectorAll("input").length;
  $("inspect-episode").disabled = count < 1 || count > 20;
  $("inspect-episode").textContent = count ? `Lanjutkan dengan ${count} episode` : "Pilih episode";
  $("series-status").textContent = available ? `${count} dipilih · maksimal 20 episode` : "Belum ada episode yang tersedia.";
}

$("series-episodes").addEventListener("change", updateEpisodeActions);
$("inspect-episode").addEventListener("click", () => {
  $("source-url").value = selectedEpisodes().join("\n");
  sourceChanged();
  $("inspect-form").requestSubmit();
});

function renderInspection(job) {
  if (state.draftChanged || state.preparedUrls) return;
  $("series-selection").hidden = true;
  state.inspection = job;
  state.inspecting = active(job);
  $("cancel-inspection").hidden = !active(job);
  $("cancel-inspection").disabled = job.state === "cancelling";
  updateSourceList();
  if (active(job)) {
    if ($("notice").dataset.owner === "inspection") notice();
    $("inspection-status").textContent = job.state === "queued" ? "Menunggu giliran pemeriksaan…" : `${phases[job.phase] || "Memeriksa sumber"}…`;
    $("selection").hidden = true;
    step(1);
    return;
  }
  if (job.state !== "completed") {
    $("inspection-status").textContent = "Pemeriksaan belum berhasil.";
    $("selection").hidden = true;
    if (job.error?.code === "VERIFICATION_REQUIRED" && job.used_browser_session === false) {
      guideNeedsAccount();
      const connecting = sessionState?.state === "connecting";
      if (connecting) {
        $("inspection-status").textContent = "Memeriksa sesi akun untuk mencoba ulang tautan…";
        if ($("notice").dataset.owner === "inspection") notice();
      } else {
        const next = sessionState?.profiles.length
          ? "Jika sudah login di browser, buka Akun IDLIX di atas form untuk menyambungkan akun."
          : "";
        const reason = "Unduhan tanpa akun untuk tautan yang memerlukan verifikasi IDLIX masih dalam pengembangan.";
        notice([reason, next].filter(Boolean).join(" "), "inspection");
      }
    } else if (job.error) {
      notice([job.error.message, job.error.action].filter(Boolean).join(" "), "inspection");
    }
    return;
  }
  if ($("notice").dataset.owner === "inspection") notice();
  if (job.metadata.episodes) {
    $("inspection-status").textContent = "";
    renderSeries(job);
    updateSessionConnect();
    return;
  }
  const signature = `${job.id}:${JSON.stringify(job.metadata)}`;
  $("inspection-status").textContent = "Pemeriksaan selesai.";
  if (state.signature !== signature) {
    state.signature = signature;
    $("selection").hidden = false;
    $("film-title").textContent = job.metadata.title || "Film";
    $("film-details").textContent = duration(job.metadata.duration);
    $("source-limit").textContent = job.metadata.session_max_height ? `Batas sesi ${job.metadata.session_max_height}p` : "Pilihan dari sumber";
    const available = job.metadata.choices.filter((choice) => choice.audio_available);
    const preferred = available.filter((choice) => choice.quality_class <= 1080).at(-1) || available[0];
    $("qualities").replaceChildren();
    for (const choice of job.metadata.choices) {
      const label = document.createElement("label"); label.className = "choice";
      const radio = document.createElement("input"); radio.type = "radio"; radio.name = "quality"; radio.value = choice.choice_id; radio.disabled = !choice.audio_available; radio.checked = choice.choice_id === preferred?.choice_id;
      radio.addEventListener("change", updateSelection);
      const title = document.createElement("strong"); title.textContent = `${choice.quality_class}p`;
      const detail = document.createElement("small"); detail.textContent = choice.audio_available ? `${choice.width || "?"} × ${choice.height}` : "Audio belum terkonfirmasi";
      label.append(radio, title, detail); $("qualities").append(label);
    }
    const languages=job.metadata.subtitles || [];
    $("subtitle-language").replaceChildren(...languages.map((language) => {
      const option=document.createElement("option"); option.value=language.code;option.textContent=language.label;return option;
    }));
    const indonesia=languages.find((language) => language.code==="id") || languages.find((language)=>language.code.startsWith("id-"));
    $("subtitle").value=indonesia ? "embed" : "off";
    if (indonesia) $("subtitle-language").value=indonesia.code;
    $("subtitle").disabled=!languages.length;
    $("subtitle-language").disabled=!languages.length || !indonesia;
    $("subtitle-hint").textContent=!languages.length ? "Sumber tidak menyediakan subtitle." : indonesia ? "Indonesia disertakan dalam video dan dapat dimatikan saat menonton." : "Indonesia tidak tersedia. Pilih bahasa lain atau unduh tanpa subtitle.";
    $("no-formats").hidden = available.length > 0;
    $("policy").value = "choice";
    $("policy").disabled = !available.length;
    $("refresh-button").hidden = false;
    step(2);
    if (state.focusInspection) {
      state.focusInspection = false;
      $("film-title").focus({ preventScroll: true });
      $("selection").scrollIntoView({ block: "nearest" });
    }
  } else { $("selection").hidden = false; }
  updateSelection();
}
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
async function action(button, path) {
  button.disabled = true;
  try { await api(path, { method: "POST" }); }
  catch (error) { notice(errorMessage(error)); }
  finally { button.disabled = false; }
}
function jobCard(job) {
  const card = element("article", `job ${job.state}`); card.dataset.jobId = job.id;
  const head = element("div", "job-head"), text = element("div");
  text.append(element("h3", "", job.title || "Film"));
  const created = element("time", "", new Date(job.created * 1000).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }));
  text.append(created); head.append(text, element("span", "job-state", statuses[job.state] || phases[job.phase] || "Memproses")); card.append(head);
  if (active(job)) {
    const progress = document.createElement("progress"); progress.max = 100;
    progress.setAttribute("aria-label", `Progres ${job.title || "film"}`);
    const metrics = [phases[job.phase] || "Menunggu giliran"];
    if (job.phase === "downloading") {
      const {total_bytes: total, total_bytes_estimate: estimate, downloaded_bytes: downloaded,
        fragment_index: fragment, fragment_count: fragments} = job.progress || {};
      const hasTotal = Number.isFinite(total) && total > 0;
      const hasEstimate = Number.isFinite(estimate) && estimate > 0;
      let percent;
      if (Number.isFinite(downloaded) && downloaded >= 0 && (hasTotal || hasEstimate)) {
        percent = 100 * downloaded / (hasTotal ? total : estimate);
      } else if (Number.isFinite(fragment) && fragment >= 0 && Number.isFinite(fragments) && fragments > 0) {
        percent = 100 * fragment / fragments;
      }
      if (percent !== undefined) {
        progress.value = Math.min(99, percent);
        metrics.push(`${hasTotal ? "" : "≈ "}${Math.floor(progress.value)}%`);
      } else {
        progress.hidden = true;
        metrics.push("Persentase belum tersedia");
      }
    }
    if (Number.isFinite(job.progress?.downloaded_bytes)) metrics.push(bytes(job.progress.downloaded_bytes));
    if (job.progress?.speed > 0) metrics.push(`${bytes(job.progress.speed)}/s`);
    if (Number.isFinite(job.progress?.eta)) metrics.push(`sisa ≈ ${Math.ceil(job.progress.eta / 60)} menit`);
    card.append(progress, element("p", "job-progress", metrics.join(" · ")));
  }
  const controls = element("div", "job-actions");
  if (job.can_pause || job.can_resume) {
    const operation = job.can_pause ? "pause" : "resume";
    const button = element("button", "button secondary", job.can_pause ? "Jeda" : "Lanjutkan");
    button.type = "button";
    button.addEventListener("click", () => jobAction(button, job, operation));
    controls.append(button);
  }
  if ((active(job) || job.can_resume) && job.state !== "pausing") {
    const cancel = element("button", "button secondary cancel-job", job.state === "cancelling" ? "Menghentikan…" : "Batalkan");
    cancel.type = "button"; cancel.disabled = job.state === "cancelling";
    cancel.addEventListener("click", () => jobAction(cancel, job, "cancel")); controls.append(cancel);
  }
  if (!active(job) && job.needs_reinspection && job.inspection_id) {
    const inspect = element("button", "button secondary reinspect-job", "Periksa ulang"); inspect.type="button";
    inspect.addEventListener("click", async () => {
      inspect.disabled=true;
      try {
        const result=await api(`/api/inspections/${job.inspection_id}/refresh`, {method:"POST",key:crypto.randomUUID()});
        state.current = result.id;
        state.signature = "";
        state.draftChanged = false;
        state.preparedUrls = null;
        state.focusInspection = true;
        $("batch-panel").hidden = true;
        safeStore.set("idlixport.inspection", result.id);
        setView("add");
        await refresh();
      } catch(error) {notice(errorMessage(error));}
      finally {inspect.disabled=false;}
    }); controls.append(inspect);
  }
  if (job.can_continue) {
    const proceed=element("button","button secondary continue-video","Lanjut tanpa subtitle");proceed.type="button";
    proceed.addEventListener("click",()=>jobAction(proceed,job,"continue-without-subtitles"));controls.append(proceed);
  }
  if (job.can_retry) {
    const retry = element("button", "button secondary retry-job", "Coba lagi"); retry.type = "button";
    retry.addEventListener("click", () => jobAction(retry, job, "retry")); controls.append(retry);
  }
  if (!active(job) && (job.storage?.bytes > 0 || job.files?.some((file) => file.available))) {
    const remove = element("button", "button secondary delete-results", "Hapus hasil"); remove.type = "button";
    remove.addEventListener("click", () => {
      if (window.confirm("Hapus semua hasil dan file parsial pekerjaan ini secara permanen? Riwayat tetap disimpan.")) jobAction(remove, job, "files");
    }); controls.append(remove);
  }
  if (controls.childElementCount) card.append(controls);
  if (job.state === "running" && job.phase === "downloading" && job.can_pause === false) {
    card.append(element("p", "field-hint", "Jeda hanya tersedia untuk unduhan MP4 langsung yang bisa dilanjutkan."));
  }
  const details = element("details", "job-details"); details.append(element("summary", "", "Detail unduhan"));
  const requested = job.requested_quality?.choice;
  const policy = job.requested_quality?.policy;
  const requestedLabel = requested ? `${requested.quality_class}p` : policy === "best" ? "Terbaik saat mulai" : "Maksimum 1080p";
  const effective = job.effective_quality;
  details.append(element("p", "field-hint", `Percobaan ${job.attempt || 1} dari 3 · Pilihan: ${requestedLabel}`));
  if (effective) details.append(element("p", "field-hint", `Hasil: ${effective.quality_class}p · ${effective.width || "?"} × ${effective.height}`));
  if (job.storage?.bytes > 0 && job.state !== "completed") details.append(element("p", "field-hint", `${bytes(job.storage.bytes)} sudah tersimpan. Melanjutkan unduhan bergantung pada dukungan sumber.`));
  if (job.storage?.files_deleted) details.append(element("p", "field-hint", "Hasil pekerjaan ini sudah dihapus."));
  if (job.resumed) details.append(element("p", "field-hint", "Unduhan dilanjutkan dari bagian yang sudah tersimpan."));
  card.append(details);
  if (job.error) {
    card.append(element("p", "job-error", job.error.message), element("p", "field-hint", job.error.action));
  }
  if (["completed","partial"].includes(job.state)) {
    const file = job.files?.find((entry) => entry.available);
    if (file) {
      card.append(element("p", "job-progress", `${job.effective_quality?.quality_class || "?"}p · ${bytes(file.size_bytes)} · tersimpan di perangkat`));
      const actions = element("div", "job-actions");
      const open = element("button", "button secondary open-file", "Buka file"); open.type = "button";
      open.addEventListener("click", () => action(open, `/api/artifacts/${file.id}/open`));
      const folder = element("button", "button secondary open-folder", "Buka folder"); folder.type = "button";
      folder.addEventListener("click", () => action(folder, `/api/jobs/${job.id}/open-folder`));
      actions.append(open, folder); card.append(actions);
      for (const subtitle of job.files.filter((entry)=>entry.available && entry.name.endsWith(".srt"))) {
        const link=element("a","copy-link","Subtitle · "+subtitle.name);link.href=`/api/artifacts/${subtitle.id}/file`;link.download="";card.append(link);
      }
      const sub=job.subtitle_status;
      const language = sub?.language === "id" ? "Indonesia" : sub?.language === "en" ? "Inggris" : sub?.language;
      if (sub) card.append(element("p","field-hint",sub.failed ? "Video tersedia; subtitle belum selesai." : sub.mode==="embed" ? `Subtitle ${language} disertakan dalam video.` : sub.mode==="separate" ? `Subtitle ${language} disimpan terpisah.` : "Tanpa subtitle."));
      const copy = element("a", "copy-link", "Simpan salinan"); copy.href = `/api/artifacts/${file.id}/file`; copy.download = ""; card.append(copy);
    } else { card.append(element("p", "field-hint", "File sudah dipindahkan atau tidak tersedia.")); }
  }
  return card;
}
function schedule(busy = false) {
  clearTimeout(state.timer);
  const delay = document.hidden ? 15000 : state.failures ? Math.min(30000, 5000 * state.failures) : busy ? 2000 : 5000;
  state.timer = setTimeout(refresh, delay);
}
async function refresh() {
  if (state.polling) return;
  if (!state.ready) return bootstrap();
  state.polling = true;
  const current = state.current;
  let busy = false;
  try {
    const data = await api("/api/jobs");
    connection(true); state.failures = 0;
    updateGuideJobs(data.jobs);
    const waiting = data.jobs.find((job) => job.state === "running" && job.phase === "waiting_login");
    $("login-reminder").hidden = !waiting;
    if (waiting) {
      const limit = waiting.kind === "download" ? "10 menit" : "45 detik";
      const message = `Muat ulang IDLIX di profil browser yang terhubung. Jika diminta, login lagi. IdlixPort menunggu hingga ${limit} dan otomatis melanjutkan saat sesi baru terbaca.`;
      if ($("login-reminder").textContent !== message) $("login-reminder").textContent = message;
    }
    observeCompletions(data.jobs);
    await loadLibrary("downloads", true);
    updateSelection();
    busy = data.jobs.some(active);
    if (state.current !== current) { busy = true; return; }
    let inspection = data.jobs.find((job) =>
      job.kind === "inspect" && (!current || job.id === current));
    if (!inspection && current) {
      try {
        inspection = await api(`/api/inspections/${current}`);
      } catch (error) {
        if (state.current !== current) { busy = true; return; }
        if (error.code !== "NOT_FOUND") throw error;
        state.current = null;
        safeStore.set("idlixport.inspection", "");
      }
    }
    if (inspection && state.current === current && !state.draftChanged && !state.preparedUrls) {
      state.current = inspection.id;
      safeStore.set("idlixport.inspection", inspection.id);
      renderInspection(inspection);
    } else if (state.current !== current) {
      busy = true;
    }
  } catch (error) { state.failures++; connection(false); }
  finally { state.polling = false; schedule(busy); }
}
async function bootstrap() {
  if (state.bootstrap) return;
  state.bootstrap = true;
  try {
    const [session, folders] = await Promise.all([api("/api/session"), api("/api/folders")]);
    state.csrf = session.csrf_token;
    $("folder").replaceChildren();
    for (const folder of folders.folders) {
      const option = document.createElement("option"); option.value = folder.id; option.textContent = folder.label; $("folder").append(option);
    }
    if (folders.folders.some((folder) => folder.id === state.folder)) $("folder").value = state.folder;
    $("batch-folder").replaceChildren(...[...$("folder").options].map((option)=>option.cloneNode(true)));
    $("batch-folder").value=$("folder").value;
    $("batch-submit").disabled = false;
    state.ready = true; state.failures = 0; connection(true); updateSourceList();
    await refresh();
    initializeGuide();
  } catch (error) { connection(false); state.failures++; notice(errorMessage(error)); schedule(); }
  finally { state.bootstrap = false; }
}
$("inspect-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!state.ready || state.inspecting || state.submitting) return;
  const urls = sourceUrls();
  const invalid = urls.findIndex((url) => {
    try { return !["http:", "https:"].includes(new URL(url).protocol) || url.length > 8192; }
    catch { return true; }
  });
  if (!urls.length || urls.length > 20 || invalid !== -1) {
    $("source-url").setCustomValidity(invalid !== -1 ? `Periksa tautan ${invalid + 1}. Gunakan alamat http:// atau https:// yang lengkap.` : "Masukkan 1 sampai 20 tautan.");
    $("source-url").reportValidity();
    return;
  }
  notice();
  if (urls.length > 1) {
    state.preparedUrls = urls;
    $("selection").hidden = true;
    $("series-selection").hidden = true;
    $("batch-panel").hidden = false;
    $("batch-title").textContent = `Pengaturan ${urls.length} film`;
    $("batch-submit").textContent = `Unduh ${urls.length} film`;
    $("batch-submit").disabled = false;
    $("batch-status").textContent = "";
    step(2);
    $("batch-title").focus({ preventScroll: true });
    $("batch-panel").scrollIntoView({ block: "nearest" });
    return;
  }
  state.draftChanged = true;
  state.preparedUrls = null;
  $("batch-panel").hidden = true;
  state.focusInspection = true;
  state.inspecting = true; state.signature = ""; $("selection").hidden = true;
  updateSourceList();
  try {
    const result = await api("/api/inspections", { method: "POST", body: { url: urls[0] }, key: crypto.randomUUID() });
    state.draftChanged = false;
    state.current = result.id; safeStore.set("idlixport.inspection", result.id);
    $("inspection-status").textContent = "Menunggu giliran pemeriksaan…"; step(1);
    await refresh();
  } catch (error) { state.inspecting = false; updateSourceList(); notice(errorMessage(error)); }
});
$("refresh-button").addEventListener("click", async () => {
  if (!state.current) return;
  notice(); $("refresh-button").disabled = true;
  try {
    const result = await api(`/api/inspections/${state.current}/refresh`, { method: "POST", key: crypto.randomUUID() });
    state.current = result.id; state.signature = ""; state.focusInspection = true; safeStore.set("idlixport.inspection", result.id); await refresh();
  } catch (error) { notice(errorMessage(error)); }
  finally { $("refresh-button").disabled = false; }
});
$("download-button").addEventListener("click", async () => {
  if (state.submitting || !state.inspection) return;
  state.submitting = true; notice(); updateSelection(); updateSourceList();
  const payload = { inspection_id: state.inspection.id, folder_id: $("folder").value, policy: $("policy").value };
  payload.subtitle_mode=$("subtitle").value;
  if (payload.subtitle_mode!=="off") payload.subtitle_language=$("subtitle-language").value;
  if (payload.policy === "choice") payload.choice_id = currentChoice()?.choice_id;
  const serialized = JSON.stringify(payload);
  if (state.lastRequest !== serialized) { state.lastRequest = serialized; state.requestKey = crypto.randomUUID(); }
  try {
    const result = await api("/api/jobs", { method: "POST", body: payload, key: state.requestKey });
    if (!libraryState.observed.has(result.id)) libraryState.observed.set(result.id, "queued");
    step(3); await refresh();
    setView("downloads");
    guideDownloadStarted();
  } catch (error) { notice(errorMessage(error)); }
  finally { state.submitting = false; updateSelection(); updateSourceList(); }
});
$("folder").addEventListener("change", () => { state.folder = $("folder").value; safeStore.set("idlixport.folder", state.folder); });
$("policy").addEventListener("change", updateSelection);
document.addEventListener("visibilitychange", () => { clearTimeout(state.timer); if (!document.hidden) refresh(); else schedule(); });
window.addEventListener("online", () => refresh());
bootstrap();

async function jobAction(button, job, operation) {
  button.disabled = true; notice();
  try {
    await api(`/api/jobs/${job.id}/${operation}`, {
      method: operation === "files" ? "DELETE" : "POST",
      key: operation === "retry" ? crypto.randomUUID() : undefined,
    });
    if (["retry", "resume"].includes(operation)) setView("downloads");
    await refresh();
    if (libraryState.view === "history") { resetLibrary("history"); await loadLibrary("history"); }
  } catch (error) { notice(errorMessage(error)); }
  finally { button.disabled = false; }
}
$("cancel-inspection").addEventListener("click", async () => {
  const button = $("cancel-inspection"); button.disabled = true;
  try { await api(`/api/jobs/${state.current}/cancel`, {method: "POST"}); await refresh(); }
  catch (error) { notice(errorMessage(error)); }
  finally { button.disabled = false; }
});

let sessionState = null, sessionBusy = false, sessionActionBusy = false, sessionTimer = null, sessionRevision = null;
const sessionMessages = {
  connecting: "Menunggu login. Setelah login di profil pilihan, kembali ke tab ini; sesi diperiksa otomatis hingga dua menit.",
  connected: "Akun diterima sumber dan format media siap dipilih.",
  disconnecting: "Menghentikan pekerjaan terkait sebelum membuang salinan sesi…",
  expired: "Sesi kedaluwarsa atau ditolak. Periksa akses di situs lalu coba lagi.",
  error: "Sesi belum siap. Periksa petunjuk berikut.",
};
function sessionSourceUrl() {
  const episode = !$("series-selection").hidden && $("series-episodes").querySelector("input");
  return (episode && (selectedEpisodes()[0] || episode.value)) || sourceUrls()[0];
}
function updateSessionConnect() {
  if (sessionState?.state !== "disconnected") return;
  const url = sessionSourceUrl();
  const consent = $("session-consent").checked;
  const profiles = sessionState.profiles.length;
  $("session-connect").disabled = sessionActionBusy || !profiles;
  const message = !profiles ? "" : !url ? "Tempel tautan film atau serial IDLIX di kolom bawah, lalu klik Sambungkan akun."
    : !consent ? "Centang izin membaca cookies untuk menyambungkan akun." : "";
  if ($("session-status").textContent !== message) $("session-status").textContent = message;
}
function renderSession(data) {
  const changed = sessionRevision !== null && sessionRevision !== data.revision;
  const stateChanged = sessionState?.state !== data.state;
  sessionState = data; sessionRevision = data.revision;
  const locked = data.state !== "disconnected";
  const selected = $("session-profile").value || data.profile_id;
  $("session-profile").replaceChildren(...data.profiles.map((profile) => {
    const option = document.createElement("option"); option.value = profile.id; option.textContent = profile.label; return option;
  }));
  if (data.profiles.some((profile) => profile.id === selected)) $("session-profile").value = selected;
  $("session-profile").disabled = locked;
  $("session-consent").disabled = locked;
  if (locked) $("session-consent").checked = true;
  $("session-no-profiles").hidden = data.profiles.length > 0;
  $("session-connect").hidden = locked;
  $("session-disconnect").hidden = !locked;
  $("session-disconnect").disabled = data.state === "disconnecting";
  $("session-retry").hidden = !["error", "expired"].includes(data.state);
  $("session-badge").textContent = data.state === "connected" ? "Terhubung" : data.account_verified ? "Akun dikenali" : data.state === "connecting" ? "Menunggu login" : data.state === "expired" ? "Sesi kedaluwarsa" : data.state === "error" ? "Koneksi bermasalah" : "Tanpa akun";
  const messages = [sessionMessages[data.state]];
  if (data.account_verified && !data.media_ready) messages.push("Akun dikenali; akses media belum siap.");
  if (data.error) messages.push(data.error.message, data.error.action);
  if (locked) $("session-status").textContent = messages.filter(Boolean).join(" ");
  else updateSessionConnect();
  $("session-manual").hidden = !data.manual_login || !locked || ["connected","disconnecting"].includes(data.state);
  if (data.login_url) $("session-login-link").href = data.login_url;
  if (changed && state.current) {
    state.signature = ""; $("selection").hidden = true;
    if (data.state === "connected") {
      const previous = state.current;
      const revision = data.revision;
      api(`/api/inspections/${previous}/refresh`, {method:"POST",key:crypto.randomUUID()})
        .then((result) => {
          if (state.current !== previous || sessionRevision !== revision) return;
          state.current = result.id;
          safeStore.set("idlixport.inspection", result.id);
          refresh();
        })
        .catch((error) => notice(errorMessage(error)));
    } else { refresh(); }
  } else if (stateChanged && state.inspection?.id === state.current &&
      state.inspection?.error?.code === "VERIFICATION_REQUIRED") {
    renderInspection(state.inspection);
  }
}
async function sessionRefresh(focused = false) {
  if (sessionBusy || sessionActionBusy) return;
  sessionBusy = true; clearTimeout(sessionTimer);
  try {
    const probe = focused && (sessionState?.state === "connecting" ||
      (sessionState?.state === "error" && sessionState.error?.code === "SESSION_EXPIRED"));
    const data = await api(probe ? "/api/browser-session/probe" : "/api/browser-session", {
      method: probe ? "POST" : "GET",
    });
    renderSession(data);
  } catch (error) { $("session-status").textContent = errorMessage(error); }
  finally {
    sessionBusy = false;
    sessionTimer = setTimeout(sessionRefresh, sessionState?.state === "connecting" ? 5000 : 15000);
  }
}
async function sessionAction(operation) {
  if (sessionActionBusy) return;
  sessionActionBusy = true;
  while (sessionBusy) await new Promise((resolve) => setTimeout(resolve, 25));
  sessionBusy = true; clearTimeout(sessionTimer); notice();
  ["session-connect","session-retry","session-disconnect"].forEach((id) => {$(id).disabled=true;});
  try {
    const options = {method:operation === "disconnect" ? "DELETE" : "POST"};
    if (operation === "connect") {
      const url = sessionSourceUrl();
      if (!url) throw new Error("Tempel tautan film IDLIX terlebih dahulu.");
      options.body = {profile_id:$("session-profile").value,url,consent:$("session-consent").checked};
    }
    const data = await api(operation === "disconnect" ? "/api/browser-session" : `/api/browser-session/${operation}`, options);
    renderSession(data);
    if (operation === "disconnect") $("session-consent").checked=false;
  } catch (error) { notice(errorMessage(error)); }
  finally {
    sessionBusy=false; sessionActionBusy=false;
    ["session-connect","session-retry","session-disconnect"].forEach((id) => {$(id).disabled=false;});
    if (sessionState) renderSession(sessionState);
    sessionTimer=setTimeout(sessionRefresh,5000);
  }
}
$("session-consent").addEventListener("change", updateSessionConnect);
$("session-connect").addEventListener("click", () => {
  if (!sessionSourceUrl()) {
    $("source-url").focus();
    $("source-url").reportValidity();
    return;
  }
  if (!$("session-consent").checked) {
    $("session-consent").focus();
    return;
  }
  sessionAction("connect");
});
$("session-retry").addEventListener("click", () => sessionAction("retry"));
$("session-disconnect").addEventListener("click", () => sessionAction("disconnect"));
window.addEventListener("focus", () => sessionRefresh(true));
document.addEventListener("visibilitychange", () => {if (!document.hidden) sessionRefresh(true);});
sessionRefresh();

$("subtitle").addEventListener("change",()=>{$("subtitle-language").disabled=$("subtitle").value==="off";});
$("batch-subtitle").addEventListener("change",()=>{$("batch-language").disabled=["auto","off"].includes($("batch-subtitle").value);});
let batchKey=null,batchRequest=null;
$("batch-form").addEventListener("submit",async(event)=>{
  event.preventDefault();
  if (!state.ready || state.submitting || !state.preparedUrls) return;
  state.submitting=true;$("batch-submit").disabled=true;notice();updateSourceList();
  try {
    const urls=state.preparedUrls;
    if (!urls.length || urls.length>20) throw new Error("Masukkan 1–20 tautan, satu per baris.");
    const body={urls,policy:$("batch-policy").value,folder_id:$("batch-folder").value,subtitle_mode:$("batch-subtitle").value};
    if (["embed","separate"].includes(body.subtitle_mode)) body.subtitle_language=$("batch-language").value;
    const serialized=JSON.stringify(body);
    if (serialized!==batchRequest) {batchKey=crypto.randomUUID();batchRequest=serialized;}
    const result=await api("/api/batches",{method:"POST",body,key:batchKey});
    $("batch-status").textContent=`${urls.length} film masuk antrean unduhan.`;
    step(3);
    await refresh();
    setView("downloads");
    guideDownloadStarted();
  } catch(error) {notice(errorMessage(error));}
  finally {state.submitting=false;$("batch-submit").disabled=false;updateSourceList();}
});
