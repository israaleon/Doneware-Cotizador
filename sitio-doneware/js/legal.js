/* js/legal.js — comportamiento de las páginas legales (aviso de privacidad y derechos ARCO).
   Es independiente de main.js: solo maneja idioma, tema y el formulario ARCO. */
(function () {
  "use strict";
  var root = document.documentElement, CFG = window.DONEWARE_CONFIG || {};
  function $(s, c) { return (c || document).querySelector(s); }
  function $$(s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) {} return null; }
  var lang = root.getAttribute("data-lang") === "en" ? "en" : "es";

  /* ---------- Idioma ---------- */
  function paintLang() {
    root.setAttribute("data-lang", lang); root.lang = lang === "en" ? "en" : "es-MX";
    $$(".lang button").forEach(function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-lang") === lang ? "true" : "false"); });
    var t = $("title"); if (t && t.getAttribute("data-" + lang)) document.title = t.getAttribute("data-" + lang);
    $$("option[data-es]").forEach(function (o) { o.textContent = o.getAttribute("data-" + lang); });
    $$("[data-es-ph]").forEach(function (e) { e.setAttribute("placeholder", e.getAttribute("data-" + lang + "-ph")); });
    var tb = $(".theme-btn"); if (tb) { var s = tb.getAttribute("data-label-" + lang); tb.setAttribute("aria-label", s); tb.setAttribute("title", s); }
    $$(".fld.bad").forEach(function (f) { var i = $("input,select,textarea", f); if (i) validate(i); });
    if (lastStatus) renderStatus();
  }
  $$(".lang button").forEach(function (b) {
    b.addEventListener("click", function () { lang = b.getAttribute("data-lang"); store("dw_lang", lang); paintLang(); });
  });

  /* ---------- Tema ---------- */
  var tbtn = $(".theme-btn");
  if (tbtn) tbtn.addEventListener("click", function () {
    var next = root.getAttribute("data-theme") === "light" ? "dark" : "light";
    root.setAttribute("data-theme", next); store("dw_theme", next);
  });

  /* ---------- Menú: sombra al desplazar ---------- */
  var nav = $("#nav");
  function onScroll() { if (nav) nav.classList.toggle("scrolled", window.scrollY > 8); }
  window.addEventListener("scroll", onScroll, { passive: true }); onScroll();

  /* ---------- Formulario ARCO ---------- */
  var form = $("#arcoForm");
  if (!form) { paintLang(); return; }
  var submit = $("#arcoSubmit"), statusEl = $("#arcoStatus"), lastStatus = null;

  var MSG = {
    req: { es: "Este campo es obligatorio.", en: "This field is required." },
    mail: { es: "Escribe un correo válido.", en: "Enter a valid email address." },
    chk: { es: "Debes aceptar esta declaración para continuar.", en: "You must accept this declaration to continue." },
    min: { es: "Describe tu solicitud con un poco más de detalle.", en: "Please describe your request in a bit more detail." }
  };
  function errBox(i) { var h = i.closest(".fld") || i.closest(".check"); return h ? $(".err", h) || (function () { var s = document.createElement("small"); s.className = "err"; s.setAttribute("aria-live", "polite"); h.appendChild(s); return s; })() : null; }
  function setErr(i, key) {
    var h = i.closest(".fld"), box = errBox(i);
    if (h) h.classList.toggle("bad", !!key);
    i.setAttribute("aria-invalid", key ? "true" : "false");
    if (box) box.textContent = key ? MSG[key][lang] : "";
  }
  function validate(i) {
    if (i.name === "web") return true;
    var v = (i.value || "").trim(), key = "";
    if (i.type === "checkbox") { if (!i.checked) key = "chk"; }
    else if (i.required && !v) key = "req";
    else if (i.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) key = "mail";
    else if (i.name === "descripcion" && v.length < 10) key = "min";
    setErr(i, key); return !key;
  }
  $$("input:not([name=web]), select, textarea", form).forEach(function (i) {
    i.addEventListener("blur", function () { if (i.type !== "checkbox" && (i.value || i.required)) validate(i); });
    i.addEventListener("input", function () { if (i.getAttribute("aria-invalid") === "true") validate(i); });
    i.addEventListener("change", function () { if (i.getAttribute("aria-invalid") === "true") validate(i); });
  });

  function newFolio() { return "ARCO-" + Date.now().toString(36).toUpperCase().slice(-6) + Math.random().toString(36).slice(2, 4).toUpperCase(); }

  var TXT = {
    check: { es: "Revisa los campos marcados.", en: "Please review the highlighted fields." },
    okTitle: { es: "Recibimos tu solicitud.", en: "We received your request." },
    folio: { es: "Folio de seguimiento:", en: "Tracking number:" },
    okNext: {
      es: "Te responderemos al correo que indicaste con los siguientes pasos y te pediremos una copia de tu identificación para acreditar tu identidad. La respuesta se da en un máximo de 20 días hábiles.",
      en: "We will reply to the email you gave with the next steps and ask for a copy of your ID to verify your identity. We reply within a maximum of 20 business days."
    },
    fail: { es: "No pudimos enviar tu solicitud en este momento. Inténtalo de nuevo o escríbenos directamente a", en: "We could not send your request right now. Please try again or write to us directly at" },
    sending: { es: "Enviando…", en: "Sending…" }
  };
  function renderStatus() {
    statusEl.innerHTML = ""; statusEl.className = "form-status";
    if (!lastStatus) return;
    if (lastStatus.kind === "check") { statusEl.className = "form-status bad"; statusEl.textContent = TXT.check[lang]; return; }
    if (lastStatus.kind === "ok") {
      statusEl.className = "form-status ok";
      var b = document.createElement("b"); b.textContent = TXT.okTitle[lang];
      var f = document.createElement("span"); f.className = "folio"; f.textContent = TXT.folio[lang] + " " + lastStatus.folio;
      var p = document.createElement("p"); p.textContent = TXT.okNext[lang];
      statusEl.appendChild(b); statusEl.appendChild(f); statusEl.appendChild(p);
    } else {
      statusEl.className = "form-status bad";
      statusEl.appendChild(document.createTextNode(TXT.fail[lang] + " "));
      var a = document.createElement("a"); a.href = "mailto:" + (CFG.email || "donewarecontacto@gmail.com"); a.textContent = CFG.email || "donewarecontacto@gmail.com";
      statusEl.appendChild(a); statusEl.appendChild(document.createTextNode("."));
    }
  }

  function send(rec) {
    var local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    var ep = CFG.formEndpoint || (local ? CFG.formEndpointLocal : "");
    if (!ep) return Promise.reject(new Error("sin formEndpoint"));
    var same = false; try { same = new URL(ep, location.href).origin === location.origin; } catch (e) {}
    var ctl = window.AbortController ? new AbortController() : null, timer = ctl ? setTimeout(function () { ctl.abort(); }, 15000) : 0;
    var opts = { method: "POST", body: JSON.stringify(rec), signal: ctl ? ctl.signal : undefined };
    if (same) opts.headers = { "Content-Type": "application/json" };
    else { opts.mode = "no-cors"; opts.headers = { "Content-Type": "text/plain;charset=utf-8" }; }
    return fetch(ep, opts).then(function (r) { clearTimeout(timer); if (same && !r.ok) throw new Error("http " + r.status); }, function (e) { clearTimeout(timer); throw e; });
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var ok = true, first = null;
    $$("input:not([name=web]), select, textarea", form).forEach(function (i) { if (!validate(i)) { ok = false; if (!first) first = i; } });
    if (!ok) { lastStatus = { kind: "check" }; renderStatus(); if (first) first.focus(); return; }
    var fd = new FormData(form);
    if (fd.get("web")) { lastStatus = { kind: "ok", folio: newFolio() }; renderStatus(); return; } // trampa para bots
    var rec = {
      formulario: "arco", folio: newFolio(), fecha: new Date().toISOString(),
      nombre: String(fd.get("nombre") || "").trim(), correo: String(fd.get("correo") || "").trim(),
      telefono: String(fd.get("telefono") || "").trim(), derecho: String(fd.get("derecho") || ""),
      descripcion: String(fd.get("descripcion") || "").trim(), idioma: lang, origen: location.href, web: ""
    };
    submit.disabled = true; submit.classList.add("loading"); lastStatus = null; renderStatus();
    send(rec).then(function () {
      submit.classList.remove("loading"); submit.disabled = false;
      lastStatus = { kind: "ok", folio: rec.folio }; renderStatus();
      form.reset(); $$("input,select,textarea", form).forEach(function (i) { setErr(i, ""); });
    }).catch(function () {
      submit.classList.remove("loading"); submit.disabled = false;
      lastStatus = { kind: "fail" }; renderStatus();
    });
  });

  paintLang();
})();
