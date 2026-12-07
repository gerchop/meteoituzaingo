(function () {
  "use strict";
  const VERSION = Object.freeze({
    product: "1.18.0",
    frontend: "1.18.0",
    releaseDate: "2026-12-07",
    buildId: "frontend-1.18.0-20261207",
    backendUrl: "https://meteoituzaingo-history.meteoituzaingo.workers.dev/api/version"
  });
  let backendPromise;
  function backendVersion() {
    if (!backendPromise) backendPromise = fetch(VERSION.backendUrl, { cache: "no-store" }).then(function (response) {
      if (!response.ok) throw new Error("backend unavailable");
      return response.json();
    });
    return backendPromise;
  }
  function ensureDialog() {
    let dialog = document.getElementById("versionDetails");
    if (dialog) return dialog;
    dialog = document.createElement("dialog");
    dialog.id = "versionDetails";
    dialog.className = "version-dialog";
    dialog.setAttribute("aria-labelledby", "versionTitle");
    dialog.innerHTML = '<div class="version-dialog-content"><h2 id="versionTitle">Versión de Meteo Ituzaingó</h2><dl><dt>Producto</dt><dd data-version-product></dd><dt>Frontend</dt><dd data-version-frontend></dd><dt>Publicado</dt><dd data-version-date></dd><dt>Backend</dt><dd data-version-backend>Consultando…</dd></dl><button type="button" data-version-close>Cerrar</button></div>';
    document.body.append(dialog);
    dialog.querySelector("[data-version-close]").addEventListener("click", function () { dialog.close(); });
    dialog.addEventListener("click", function (event) { if (event.target === dialog) dialog.close(); });
    return dialog;
  }
  async function openDetails() {
    const dialog = ensureDialog();
    dialog.querySelector("[data-version-product]").textContent = VERSION.product;
    dialog.querySelector("[data-version-frontend]").textContent = VERSION.frontend + " · " + VERSION.buildId;
    dialog.querySelector("[data-version-date]").textContent = VERSION.releaseDate;
    const backend = dialog.querySelector("[data-version-backend]");
    backend.textContent = "Consultando…";
    dialog.showModal();
    try {
      const data = await backendVersion();
      backend.textContent = data.backendVersion + " · " + data.release + (data.buildId ? " · " + data.buildId : "");
    } catch {
      backend.textContent = "no disponible";
    }
  }
  window.MeteoVersion = VERSION;
  document.addEventListener("DOMContentLoaded", function () {
    document.querySelectorAll("[data-version-trigger]").forEach(function (button) { button.addEventListener("click", openDetails); });
  });
}());
