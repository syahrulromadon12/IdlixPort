"use strict";

const guide = {
  initialized: false,
  automatic: false,
  index: -1,
  target: null,
  waitingForLogin: false,
};
const guideMotion = matchMedia("(prefers-reduced-motion: no-preference)");

function captureGuidePosition(element) {
  const bounds = element.hidden ? null : element.getBoundingClientRect();
  for (const animation of element.getAnimations()) animation.cancel();
  return bounds;
}

function animateGuidePosition(element, previous, spotlight = false) {
  const current = element.getBoundingClientRect();
  const x = previous ? previous.left - current.left : 0;
  const y = previous ? previous.top - current.top : 10;
  const options = { duration: 320, easing: "cubic-bezier(.22, .8, .24, 1)" };
  if (spotlight && previous && element.classList.contains("has-target")) {
    element.animate([
      {
        transformOrigin: "top left",
        transform: `translate(${x}px, ${y}px) scale(${previous.width / current.width}, ${previous.height / current.height})`,
      },
      { transformOrigin: "top left", transform: "none" },
    ], options);
  } else if (spotlight) {
    element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: "ease-out" });
  } else {
    element.animate([
      { opacity: previous ? .88 : 0, transform: `translate(${x}px, ${y || 6}px)` },
      { opacity: 1, transform: "translateY(-2px)", offset: .82 },
      { opacity: 1, transform: "none" },
    ], options);
  }
}

function guideVisible(id) {
  return !$(id).closest("[hidden]");
}

const guideSteps = [
  {
    view: "add",
    content: () => ["source-url", "Tambahkan tautan",
      "Tempel tautan film atau serial, lalu pilih Periksa tautan. Untuk unduhan massal, tempel satu tautan per baris, maksimal 20."],
  },
  {
    view: "add",
    content: () => ["browser-session-panel", "Sambungkan akun bila diminta",
      "Setelah menempel tautan IDLIX, buka Akun IDLIX. Pilih profil yang sudah login, centang izin cookies, lalu pilih Sambungkan akun. Tunggu status Terhubung."],
  },
  {
    view: "add",
    content: () => {
      if (guideVisible("series-selection")) {
        return ["series-selection", "Pilih episode",
          "Centang hingga 20 episode, lalu pilih Lanjutkan. Satu episode diperiksa dahulu. Beberapa episode memakai pengaturan bersama."];
      }
      if (guideVisible("batch-panel")) {
        return ["batch-panel", "Atur unduhan massal",
          "Pilih batas kualitas, subtitle, dan lokasi hasil untuk semua tautan. IdlixPort memilih kualitas tiap video saat gilirannya mulai."];
      }
      if (guideVisible("selection")) {
        return ["selection", "Atur unduhan",
          "Pilih resolusi yang tersedia, subtitle jika tersedia, dan lokasi hasil. Pilih Unduh untuk memasukkan video ke antrean."];
      }
      return ["inspect-form", "Pilih episode atau kualitas",
        "Setelah tautan diperiksa, pilih episode jika sumbernya serial. Saat pengaturan unduhan muncul, pilih kualitas, subtitle, dan lokasi hasil."];
    },
  },
  {
    view: "downloads",
    content: () => ["queue-title", "Pantau unduhan",
      guide.waitingForLogin
        ? "Muat ulang IDLIX pada profil yang terhubung. Unduhan lanjut otomatis saat sesi baru terbaca dalam batas waktu."
        : "Buka detail unduhan untuk melihat progres dan kendala. Jika tersedia, pilih Coba lagi atau Lanjut tanpa subtitle sesuai pesan di detail."],
  },
  {
    view: "history",
    content: () => ["history-title", "Temukan hasil",
      "Setelah unduhan selesai, pilih Lihat hasil atau buka Riwayat. Buka detail hasil, lalu pilih Buka folder atau Simpan salinan."],
  },
];

async function initializeGuide() {
  if (guide.initialized || guide.index >= 0 || !$("guide-welcome").showModal) return;
  guide.initialized = true;
  try {
    const result = await api("/api/onboarding/start", { method: "POST" });
    if (!result.show_onboarding || guide.index >= 0) return;
    guide.automatic = true;
    $("guide-welcome").showModal();
  } catch {
    // An unavailable preference must not interrupt the app.
  }
}

function finishGuide(status) {
  const automatic = guide.automatic;
  guide.automatic = false;
  guide.index = -1;
  $("guide-card").hidden = true;
  $("guide-spotlight").hidden = true;
  guide.target?.classList.remove("guide-target");
  guide.target = null;
  $("guide-open").focus({ preventScroll: true });
  if (automatic) api("/api/onboarding", { method: "PUT", body: { status } }).catch(() => {});
}

function positionGuide() {
  const card = $("guide-card");
  const spotlight = $("guide-spotlight");
  card.style.removeProperty("--guide-left");
  card.style.removeProperty("--guide-top");
  const target = guide.target?.getBoundingClientRect();
  const visible = target && target.height > 0 && target.bottom > 0 && target.top < innerHeight;
  spotlight.classList.toggle("has-target", Boolean(visible));
  if (!visible) return;

  const padding = 6;
  const left = Math.max(0, target.left - padding);
  const top = Math.max(0, target.top - padding);
  const right = Math.min(document.documentElement.clientWidth, target.right + padding);
  const bottom = Math.min(innerHeight, target.bottom + padding);
  spotlight.style.setProperty("--spotlight-left", `${left}px`);
  spotlight.style.setProperty("--spotlight-top", `${top}px`);
  spotlight.style.setProperty("--spotlight-width", `${right - left}px`);
  spotlight.style.setProperty("--spotlight-height", `${bottom - top}px`);

  if (!matchMedia("(min-width: 651px)").matches) return;
  const gap = 14;
  const maxLeft = document.documentElement.clientWidth - card.offsetWidth - gap;
  const maxTop = innerHeight - card.offsetHeight - gap;
  const beside = [right + gap, left - card.offsetWidth - gap]
    .find((value) => value >= gap && value <= maxLeft);
  const cardLeft = beside ?? Math.max(gap, Math.min(left, maxLeft));
  const cardTop = beside !== undefined
    ? Math.max(gap, Math.min(top, maxTop))
    : [bottom + gap, top - card.offsetHeight - gap].find((value) => value >= gap && value <= maxTop);
  if (cardTop === undefined) return;
  card.style.setProperty("--guide-left", `${cardLeft}px`);
  card.style.setProperty("--guide-top", `${cardTop}px`);
}

function renderGuide({ navigate = false, focus = false } = {}) {
  const step = guideSteps[guide.index];
  if (!step) return;
  if (navigate && libraryState.view !== step.view) setView(step.view, false);
  const [id, title, description] = step.content();
  const target = libraryState.view === step.view ? $(id) : null;
  const targetChanged = target !== guide.target;
  const card = $("guide-card");
  const spotlight = $("guide-spotlight");
  const animate = guideMotion.matches && (focus || targetChanged || card.hidden);
  const previousCard = animate ? captureGuidePosition(card) : null;
  const spotlightHadTarget = spotlight.classList.contains("has-target");
  const previousSpotlight = animate ? captureGuidePosition(spotlight) : null;
  if (targetChanged) {
    guide.target?.classList.remove("guide-target");
    target?.classList.add("guide-target");
    guide.target = target;
  }
  $("guide-step").textContent = `Langkah ${guide.index + 1} dari ${guideSteps.length}`;
  if ($("guide-title").textContent !== title) $("guide-title").textContent = title;
  $("guide-text").textContent = description;
  $("guide-back").disabled = guide.index === 0;
  $("guide-next").textContent = guide.index === guideSteps.length - 1 ? "Selesai" : "Lanjut";
  card.hidden = false;
  spotlight.hidden = false;
  if (focus || targetChanged) {
    target?.scrollIntoView({ block: "center" });
    if (target && matchMedia("(max-width: 650px)").matches) {
      const bounds = target.getBoundingClientRect();
      const cardTop = $("guide-card").getBoundingClientRect().top;
      const actionBottom = id === "source-url"
        ? $("inspect-button").getBoundingClientRect().bottom
        : bounds.bottom;
      const overlap = Math.min(actionBottom, bounds.top + cardTop / 2) - cardTop + 16;
      if (overlap > 0) window.scrollBy(0, overlap);
    }
  }
  if (focus) $("guide-title").focus({ preventScroll: true });
  positionGuide();
  if (animate) {
    animateGuidePosition(card, previousCard);
    animateGuidePosition(spotlight, spotlightHadTarget ? previousSpotlight : null, true);
  }
}

function moveGuide(index) {
  guide.index = index;
  renderGuide({ navigate: true, focus: true });
}

function guideNeedsAccount() {
  if (guide.index === 0 || guide.index === 2) {
    guide.index = 1;
    renderGuide();
  }
}

function guideDownloadStarted() {
  if (guide.index >= 0 && guide.index < 3) moveGuide(3);
}

function updateGuideJobs(jobs) {
  const waiting = jobs.some((job) => job.state === "running" && job.phase === "waiting_login");
  if (guide.waitingForLogin === waiting) return;
  guide.waitingForLogin = waiting;
  if (guide.index === 3) renderGuide();
}

document.addEventListener("DOMContentLoaded", () => {
  const welcome = $("guide-welcome");
  welcome.addEventListener("close", () => {
    if (welcome.returnValue === "start") moveGuide(0);
    else finishGuide("skipped");
  });
  $("guide-open").addEventListener("click", () => moveGuide(0));
  $("guide-back").addEventListener("click", () => moveGuide(guide.index - 1));
  $("guide-next").addEventListener("click", () => {
    if (guide.index === guideSteps.length - 1) finishGuide("completed");
    else moveGuide(guide.index + 1);
  });
  $("guide-skip").addEventListener("click", () => finishGuide("skipped"));
  guideMotion.addEventListener("change", () => {
    if (guideMotion.matches) return;
    for (const element of [$("guide-card"), $("guide-spotlight")]) {
      for (const animation of element.getAnimations()) animation.cancel();
    }
  });
  for (const event of ["scroll", "resize"]) {
    window.addEventListener(event, () => {
      if (guide.index >= 0) positionGuide();
    }, { passive: true });
  }
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.defaultPrevented && guide.index >= 0) {
      finishGuide("skipped");
    }
  });

  const observer = new MutationObserver(() => {
    if ((guide.index === 0 || guide.index === 1) && (guideVisible("series-selection") ||
        guideVisible("batch-panel") || guideVisible("selection"))) {
      guide.index = 2;
    }
    renderGuide();
  });
  for (const id of ["view-add", "view-downloads", "history", "series-selection", "batch-panel", "selection"]) {
    observer.observe($(id), { attributes: true, attributeFilter: ["hidden"] });
  }
});
