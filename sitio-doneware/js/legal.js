/* js/legal.js — comportamiento de las páginas legales (aviso de privacidad y derechos ARCO).
   Es independiente de main.js: solo maneja idioma, tema y el formulario ARCO.
   El formulario ARCO NO muestra éxito hasta que el backend confirme que registró la solicitud (responde {ok, folio, recibido}). */
(function () {
  "use strict";
  var root = document.documentElement, CFG = window.DONEWARE_CONFIG || {};
  function $(s, c) { return (c || document).querySelector(s); }
  function $$(s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) {} return null; }
  var lang = root.getAttribute("data-lang") === "en" ? "en" : "es";
  var EMAIL = CFG.email || "donewarecontacto@gmail.com";

  /* ---------- Idioma ---------- */
  function paintLang() {
    root.setAttribute("data-lang", lang); root.lang = lang === "en" ? "en" : "es-MX";
    $$(".lang button").forEach(function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-lang") === lang ? "true" : "false"); });
    var t = $("title"); if (t && t.getAttribute("data-" + lang)) document.title = t.getAttribute("data-" + lang);
    $$("[data-es-ph]").forEach(function (e) { e.setAttribute("placeholder", e.getAttribute("data-" + lang + "-ph")); });
    var tb = $(".theme-btn"); if (tb) { var s = tb.getAttribute("data-label-" + lang); tb.setAttribute("aria-label", s); tb.setAttribute("title", s); }
    if (form) { $$("[aria-invalid=true]", form).forEach(function (i) { validate(i); }); validateGroup(true); renderStatus(); }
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
  var submit = $("#arcoSubmit"), statusEl = $("#arcoStatus"), lastStatus = null, sending = false, pendingId = "";
  var fldTitular = $("#fldTitular"), fldAccesoTotal = $("#fldAccesoTotal"), grp = $("#grpDerechos");
  var desc = form.elements.descripcion;

  var MSG = {
    req: { es: "Este campo es obligatorio.", en: "This field is required." },
    mail: { es: "Escribe un correo válido.", en: "Enter a valid email address." },
    chk: { es: "Debes confirmar esta declaración para continuar.", en: "You must confirm this statement to continue." },
    der: { es: "Elige al menos un derecho.", en: "Choose at least one right." },
    desc: { es: "Describe tu solicitud (solo es opcional si pides únicamente Acceso).", en: "Describe your request (it is optional only if you ask for Access alone)." }
  };
  var NOMBRES = {
    "Acceso": { es: "Acceso", en: "Access" }, "Rectificación": { es: "Rectificación", en: "Rectification" },
    "Cancelación": { es: "Cancelación", en: "Cancellation" }, "Oposición": { es: "Oposición", en: "Opposition" },
    "Revocación del consentimiento": { es: "Revocación del consentimiento", en: "Withdrawal of consent" }
  };

  function derechosElegidos() { return $$("input[name=derechos]:checked", form).map(function (i) { return i.value; }); }
  // La descripción solo es obligatoria si se pide algo distinto de Acceso (art. 28 fr. III de la Ley: para acceso no se exige describir los datos)
  function necesitaDescripcion() { return derechosElegidos().some(function (d) { return d !== "Acceso"; }); }
  function esRepresentante() { var r = form.querySelector("input[name=calidad]:checked"); return !!r && r.value === "representante"; }

  /* Muestra / oculta lo que depende de otras respuestas */
  function sync() {
    var rep = esRepresentante();
    fldTitular.hidden = !rep;
    form.elements.titular.required = rep; form.elements.titular.setAttribute("aria-required", rep ? "true" : "false");
    if (!rep) setErr(form.elements.titular, "");
    var acceso = derechosElegidos().indexOf("Acceso") >= 0;
    fldAccesoTotal.hidden = !acceso;
    if (!acceso) form.elements.accesoTotal.checked = false;
    var obliga = necesitaDescripcion();
    desc.required = obliga; desc.setAttribute("aria-required", obliga ? "true" : "false");
    $("#descReq").hidden = !obliga; $("#descReqEn").hidden = !obliga;
    if (!obliga && desc.getAttribute("aria-invalid") === "true") setErr(desc, "");
  }

  /* Mensajes de error enlazados al campo (aria-describedby) */
  function errBox(i) {
    var h = i.closest(".fld") || i.closest(".check");
    if (!h) return null;
    var box = $(".err", h);
    if (!box) { box = document.createElement("small"); box.className = "err"; box.setAttribute("aria-live", "polite"); h.appendChild(box); }
    if (!box.id) box.id = "err-" + (i.name || Math.random().toString(36).slice(2, 7));
    return box;
  }
  function setErr(i, key) {
    var h = i.closest(".fld"), box = errBox(i);
    if (h) h.classList.toggle("bad", !!key);
    i.setAttribute("aria-invalid", key ? "true" : "false");
    if (box) {
      box.textContent = key ? MSG[key][lang] : "";
      var ids = (i.getAttribute("aria-describedby") || "").split(" ").filter(function (x) { return x && x !== box.id; });
      if (key) ids.push(box.id);
      if (ids.length) i.setAttribute("aria-describedby", ids.join(" ")); else i.removeAttribute("aria-describedby");
    }
  }
  function validate(i) {
    if (i.name === "web" || i.name === "derechos" || i.name === "calidad" || i.name === "accesoTotal") return true;
    var v = (i.value || "").trim(), key = "";
    if (i.type === "checkbox") { if (i.required && !i.checked) key = "chk"; }
    else if (i.required && !v) key = "req";
    else if (i.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) key = "mail";
    if (i.name === "descripcion" && !v && necesitaDescripcion()) key = "desc";
    setErr(i, key); return !key;
  }
  function validateGroup(soloSiYaHuboError) {
    var box = $(".err", grp), falta = derechosElegidos().length === 0;
    if (soloSiYaHuboError && !grp.classList.contains("bad")) return true;
    grp.classList.toggle("bad", falta);
    if (box) box.textContent = falta ? MSG.der[lang] : "";
    grp.setAttribute("aria-invalid", falta ? "true" : "false");
    return !falta;
  }

  $$("input:not([name=web]):not([type=radio]):not([name=derechos]), textarea", form).forEach(function (i) {
    i.addEventListener("blur", function () { if (i.type !== "checkbox" && (i.value || i.required)) validate(i); });
    i.addEventListener("input", function () { if (i.getAttribute("aria-invalid") === "true") validate(i); });
    i.addEventListener("change", function () { if (i.getAttribute("aria-invalid") === "true") validate(i); });
  });
  $$("input[name=calidad]", form).forEach(function (r) { r.addEventListener("change", sync); });
  $$("input[name=derechos]", form).forEach(function (c) {
    c.addEventListener("change", function () { sync(); validateGroup(true); if (desc.getAttribute("aria-invalid") === "true") validate(desc); });
  });

  function newId() { return "E-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function fmtFecha(iso) {
    var d = new Date(iso); if (isNaN(d)) return "";
    try { return d.toLocaleString(lang === "en" ? "en-US" : "es-MX", { dateStyle: "long", timeStyle: "short" }); } catch (e) { return d.toLocaleString(); }
  }

  var TXT = {
    check: { es: "Revisa los campos marcados.", en: "Please review the highlighted fields." },
    okTitle: { es: "Recibimos tu solicitud.", en: "We received your request." },
    folio: { es: "Folio:", en: "Tracking number:" },
    fecha: { es: "Fecha de recepción:", en: "Date of receipt:" },
    derechos: { es: "Derechos solicitados:", en: "Rights requested:" },
    okNext: {
      es: "Guarda este acuse. Te escribiremos al correo que indicaste para pedirte los documentos que acrediten tu identidad (el formulario no recibe archivos) y te responderemos en un máximo de 20 días hábiles contados desde la fecha de recepción.",
      en: "Keep this acknowledgement. We will write to the email you gave to ask for the documents that verify your identity (the form does not accept files) and we will reply within a maximum of 20 business days counted from the date of receipt."
    },
    copiar: { es: "Copiar acuse", en: "Copy acknowledgement" }, copiado: { es: "Acuse copiado", en: "Acknowledgement copied" },
    imprimir: { es: "Imprimir", en: "Print" },
    sinConfirmar: {
      es: "No pudimos confirmar que tu solicitud se registró; es posible que no haya llegado. Puedes volver a enviarla (no se duplicará si ya se había registrado) o escribirnos directamente a",
      en: "We could not confirm that your request was recorded; it may not have arrived. You can send it again (it will not be duplicated if it was already recorded) or write to us directly at"
    },
    rechazada: {
      es: "No se pudo registrar tu solicitud. Revisa los datos e inténtalo de nuevo, o escríbenos directamente a",
      en: "Your request could not be recorded. Please check the data and try again, or write to us directly at"
    },
    acuseTitulo: { es: "DoneWare Systems — Acuse de solicitud de derechos ARCO", en: "DoneWare Systems — ARCO rights request acknowledgement" }
  };

  function listaDerechos(arr) { return arr.map(function (d) { return (NOMBRES[d] || { es: d, en: d })[lang]; }).join(", "); }
  function textoAcuse(s) {
    return TXT.acuseTitulo[lang] + "\n" + TXT.folio[lang] + " " + s.folio + "\n" + TXT.fecha[lang] + " " + fmtFecha(s.recibido) + "\n" + TXT.derechos[lang] + " " + listaDerechos(s.derechos) + "\n" + location.origin;
  }

  function renderStatus() {
    statusEl.innerHTML = ""; statusEl.className = "form-status";
    if (!lastStatus) return;
    if (lastStatus.kind === "check") { statusEl.className = "form-status bad"; statusEl.textContent = TXT.check[lang]; return; }
    if (lastStatus.kind === "ok") {
      statusEl.className = "form-status ok";
      var b = document.createElement("b"); b.textContent = TXT.okTitle[lang];
      var f = document.createElement("span"); f.className = "folio"; f.textContent = TXT.folio[lang] + " " + lastStatus.folio;
      var f2 = document.createElement("span"); f2.className = "folio"; f2.textContent = TXT.fecha[lang] + " " + fmtFecha(lastStatus.recibido);
      var f3 = document.createElement("span"); f3.className = "folio"; f3.textContent = TXT.derechos[lang] + " " + listaDerechos(lastStatus.derechos);
      var p = document.createElement("p"); p.textContent = TXT.okNext[lang];
      var acts = document.createElement("div"); acts.className = "acuse-actions";
      var cp = document.createElement("button"); cp.type = "button"; cp.className = "btn btn-ghost"; cp.textContent = TXT.copiar[lang];
      cp.addEventListener("click", function () {
        var t = textoAcuse(lastStatus);
        var ok = function () { cp.textContent = TXT.copiado[lang]; setTimeout(function () { cp.textContent = TXT.copiar[lang]; }, 2500); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(ok, function () {});
      });
      var pr = document.createElement("button"); pr.type = "button"; pr.className = "btn btn-ghost"; pr.textContent = TXT.imprimir[lang];
      pr.addEventListener("click", function () { window.print(); });
      acts.appendChild(cp); acts.appendChild(pr);
      [b, f, f2, f3, p, acts].forEach(function (n) { statusEl.appendChild(n); });
      return;
    }
    statusEl.className = "form-status bad";
    statusEl.appendChild(document.createTextNode((lastStatus.kind === "rechazada" ? TXT.rechazada[lang] : TXT.sinConfirmar[lang]) + " "));
    var a = document.createElement("a"); a.href = "mailto:" + EMAIL; a.textContent = EMAIL;
    statusEl.appendChild(a); statusEl.appendChild(document.createTextNode("."));
  }

  /* Envío: devuelve la respuesta leída del backend ({ok, folio, recibido}); solo se muestra éxito si ok === true.
     · En producción las solicitudes van a la base Supabase de Donnie (función arco_submit, módulo «Solicitudes ARCO»), con la clave PÚBLICA del proyecto.
     · En localhost se usa SIEMPRE el servidor local (serve.mjs → bitacora/registros/arco.csv): las pruebas nunca llegan a la base real. */
  function send(rec) {
    var local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    var ctl = window.AbortController ? new AbortController() : null, timer = ctl ? setTimeout(function () { ctl.abort(); }, 20000) : 0;
    var url, opts;
    if (local) {
      url = CFG.formEndpointLocal;
      opts = { method: "POST", body: JSON.stringify(rec), headers: { "Content-Type": "application/json" } };
    } else {
      if (!CFG.supabaseUrl || !CFG.supabaseAnonKey) { clearTimeout(timer); return Promise.reject(new Error("sin supabaseUrl")); }
      url = CFG.supabaseUrl.replace(/\/$/, "") + "/rest/v1/rpc/arco_submit";
      var headers = { "Content-Type": "application/json", apikey: CFG.supabaseAnonKey };
      if (CFG.supabaseAnonKey.split(".").length === 3) headers.Authorization = "Bearer " + CFG.supabaseAnonKey;   // clave legacy (JWT); las nuevas sb_publishable_ van solo en apikey
      opts = { method: "POST", body: JSON.stringify({ p_payload: rec }), headers: headers };
    }
    if (!url) { clearTimeout(timer); return Promise.reject(new Error("sin endpoint")); }
    if (ctl) opts.signal = ctl.signal;
    return fetch(url, opts).then(function (r) {
      clearTimeout(timer);
      return r.json().catch(function () { return { ok: false, error: "respuesta_ilegible" }; });
    }, function (e) { clearTimeout(timer); throw e; });
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (sending) return;   // evita envíos duplicados por doble clic o Enter repetido
    sync();
    var ok = true, first = null;
    $$("input:not([name=web]):not([type=radio]):not([name=derechos]):not([name=accesoTotal]), textarea", form).forEach(function (i) {
      if (i.closest("[hidden]")) return;
      if (!validate(i)) { ok = false; if (!first) first = i; }
    });
    if (!validateGroup(false)) { ok = false; if (!first || (grp.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING)) first = $("input[name=derechos]", form); }   // el foco va al primer campo con error, en el orden de la página
    if (!ok) { lastStatus = { kind: "check" }; renderStatus(); if (first) first.focus(); return; }

    var fd = new FormData(form);
    if (fd.get("web")) { lastStatus = { kind: "ok", folio: "-", recibido: new Date().toISOString(), derechos: derechosElegidos() }; renderStatus(); return; } // trampa para bots
    if (!pendingId) pendingId = newId();   // el mismo ID en los reintentos: el backend no duplica la solicitud
    var rep = esRepresentante(), derechos = derechosElegidos();
    var rec = {
      formulario: "arco", idEnvio: pendingId, nombre: String(fd.get("nombre") || "").trim(), correo: String(fd.get("correo") || "").trim(),
      telefono: String(fd.get("telefono") || "").trim(), calidad: rep ? "representante" : "titular", titular: rep ? String(fd.get("titular") || "").trim() : "",
      derechos: derechos, accesoTotal: derechos.indexOf("Acceso") >= 0 && !!fd.get("accesoTotal"),
      descripcion: String(fd.get("descripcion") || "").trim(), idioma: lang, origen: location.href, avisoVersion: CFG.avisoVersion || "", web: ""
    };
    sending = true; submit.disabled = true; submit.setAttribute("aria-busy", "true"); lastStatus = null; renderStatus();
    send(rec).then(function (resp) {
      if (!resp || resp.ok !== true || !resp.folio) { lastStatus = { kind: "rechazada" }; return; }
      pendingId = "";
      lastStatus = { kind: "ok", folio: resp.folio, recibido: resp.recibido, derechos: derechos };
      form.reset(); sync();
      $$("input,textarea", form).forEach(function (i) { if (i.name !== "web" && i.name !== "derechos" && i.name !== "calidad" && i.name !== "accesoTotal") setErr(i, ""); });
      grp.classList.remove("bad"); grp.setAttribute("aria-invalid", "false"); $(".err", grp).textContent = "";
    }).catch(function () {
      lastStatus = { kind: "sinConfirmar" };   // sin respuesta legible: no se afirma que se registró
    }).then(function () {
      sending = false; submit.disabled = false; submit.removeAttribute("aria-busy");
      renderStatus(); statusEl.focus();
    });
  });

  sync(); paintLang();
})();
