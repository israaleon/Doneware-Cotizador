/* admin/admin.js — Panel de administración del sitio (SOLO LOCAL).
   Lo inyecta serve.mjs cuando abres  http://localhost:4173/?admin  desde esta computadora. No existe en el sitio publicado.
   Edita textos (español e inglés) e imágenes; los cambios se ven al instante y se guardan en js/contenido.js y assets/img/uploads/. */
(function () {
  "use strict";
  var SITE = window.DW_SITE;
  if (!SITE || document.getElementById("dwAdmin")) return;

  var token = "";
  try { token = sessionStorage.getItem("dw_admin_token") || ""; } catch (e) {}
  var ov = SITE.ov;                       // el MISMO objeto que usa main.js: al editarlo, la página cambia en vivo
  ov.auto = ov.auto || {};                // texto -> español con el que se tradujo automáticamente (para saber si el inglés quedó desactualizado)
  var clone = function (o) { return JSON.parse(JSON.stringify(o)); };
  var saved = clone(ov);                  // último estado guardado (para detectar cambios y descartar)
  var rows = [], byEl = new WeakMap(), pick = false, tab = "textos", imagenes = null, timer = 0;

  /* ---------- utilidades ---------- */
  function h(tag, attrs, kids) {
    var el = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === "class") el.className = attrs[k]; else if (k === "text") el.textContent = attrs[k]; else if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2), attrs[k]); else el.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) el.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return el;
  }
  function api(path, opts) {
    opts = opts || {}; opts.headers = Object.assign({ "x-dw-token": token }, opts.headers || {});
    return fetch("/admin/api/" + path, opts).then(function (r) { return r.json().then(function (j) { j.__status = r.status; return j; }); });
  }
  function isDirty() { return JSON.stringify(ov) !== JSON.stringify(saved); }
  function toast(msg, bad) {
    var t = h("div", { class: "dwa-toast" + (bad ? " bad" : ""), text: msg }); root.appendChild(t);
    setTimeout(function () { t.classList.add("out"); setTimeout(function () { t.remove(); }, 400); }, bad ? 5200 : 3200);
  }

  /* ---------- filas de texto ---------- */
  function buildRows() {
    var map = {}; rows = []; byEl = new WeakMap();
    function add(key, kind, el, enDef) {
      var r = map[key + "|" + (kind === "html" ? "h" : "t")];
      if (!r) { r = { key: key, kinds: {}, els: [], enDef: enDef || "" }; map[key + "|" + (kind === "html" ? "h" : "t")] = r; rows.push(r); }
      r.kinds[kind] = true; if (el && r.els.indexOf(el) < 0) { r.els.push(el); if (!byEl.has(el)) byEl.set(el, r); }
      if (kind === "html" && enDef) r.enDef = enDef;
    }
    SITE.texts.forEach(function (x) { add(x.key, "text", x.n.parentElement); });
    SITE.htmls.forEach(function (x) { add(x.key, "html", x.el, x.el.getAttribute("data-en")); });
    SITE.attrs.forEach(function (x) { add(x.es, "attr", x.el); });
    Object.keys(SITE.dict).forEach(function (k) { add(k, "dyn", null); });
    Object.keys(ov.es).concat(Object.keys(ov.en)).forEach(function (k) { if (!map[k + "|t"]) add(k, "dyn", null); });
    rows.forEach(function (r) { r.isHtml = !!r.kinds.html; });
  }
  function getVal(r, l) {
    if (r.isHtml) return l === "es" ? (ov.html.es[r.key] != null ? ov.html.es[r.key] : r.key) : (ov.html.en[r.key] != null ? ov.html.en[r.key] : r.enDef);
    if (l === "es") return ov.es[r.key] != null ? ov.es[r.key] : r.key;
    return ov.en[r.key] != null ? ov.en[r.key] : (SITE.dict[r.key] || "");
  }
  function defVal(r, l) { return l === "es" ? r.key : (r.isHtml ? r.enDef : (SITE.dict[r.key] || "")); }
  function setVal(r, l, v) {
    var bag = r.isHtml ? ov.html[l] : ov[l];
    if (v === defVal(r, l) || v.trim() === "") delete bag[r.key]; else bag[r.key] = v;
  }
  function modified(r) { return getVal(r, "es") !== defVal(r, "es") || getVal(r, "en") !== defVal(r, "en"); }
  /* ---------- traducción de los cambios hechos en español ---------- */
  function enOverride(r) { return r.isHtml ? ov.html.en[r.key] : ov.en[r.key]; }
  function esChanged(r) { return getVal(r, "es") !== defVal(r, "es"); }
  function needsTranslation(r, overwrite) {
    if (!esChanged(r)) return false;
    if (enOverride(r) == null) return true;                                   // español cambiado y el inglés sigue siendo el original
    if (ov.auto[r.key] != null) return ov.auto[r.key] !== getVal(r, "es");    // traducción automática ya desactualizada
    return !!overwrite;                                                       // inglés escrito a mano: solo si se pide expresamente
  }
  function chipInfo(r) {
    if (needsTranslation(r)) return { cls: "warn", text: "EN sin actualizar" };
    if (ov.auto[r.key] != null && ov.auto[r.key] === getVal(r, "es") && esChanged(r)) return { cls: "auto", text: "EN automático · revisa" };
    return null;
  }
  function paintChip(rowEl, r) {
    var box = rowEl.querySelector(".dwa-chip-box"); if (!box) return; box.innerHTML = "";
    var c = chipInfo(r); if (c) box.appendChild(h("span", { class: "dwa-chip " + c.cls, text: c.text }));
  }
  function pendingRows(overwrite) { return rows.filter(function (r) { return needsTranslation(r, overwrite); }); }
  var transBtn = null;
  function paintTransBtn() {
    if (!transBtn) return; var n = pendingRows(false).length;
    transBtn.textContent = n ? "Traducir cambios al inglés (" + n + ")" : "Inglés al día ✓";
    transBtn.classList.toggle("pri", n > 0);
  }
  // 1) traductor integrado de Chrome (en el dispositivo, gratis); 2) servidor local -> servicio gratuito MyMemory
  function conLimite(p, ms) { return Promise.race([p, new Promise(function (_, rej) { setTimeout(function () { rej(new Error("tiempo agotado")); }, ms); })]); }
  function translatorChrome(onMsg) {
    if (!("Translator" in window)) return Promise.resolve(null);
    var par = { sourceLanguage: "es", targetLanguage: "en" };
    return conLimite(Translator.availability(par), 3500).then(function (av) {
      if (av === "unavailable") return null;
      var espera = av === "available" ? 15000 : 120000;     // si hay que descargar el modelo, se espera más
      return conLimite(Translator.create(Object.assign({ monitor: function (m) { m.addEventListener("downloadprogress", function (e) { onMsg("Descargando el traductor del navegador… " + Math.round(e.loaded * 100) + " %"); }); } }, par)), espera);
    }).catch(function () { return null; });                  // sin traductor del navegador: se usa el servicio de respaldo
  }
  function traducirServidor(text) {
    return api("traducir", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ textos: [text] }) }).then(function (j) {
      if (!j.ok) throw new Error(j.error || "no se pudo traducir");
      return j.textos[0];
    });
  }
  function translateOne(tr, text) {
    if (!tr) return traducirServidor(text);
    return conLimite(tr.translate(text), 20000).catch(function () { return traducirServidor(text); });
  }
  function translateValue(tr, r, esText) {
    if (!r.isHtml) return translateOne(tr, esText);
    // textos con formato: se traduce cada tramo de texto y se conservan las etiquetas (revisa el resultado)
    var parts = esText.split(/(<[^>]+>)/);
    return parts.reduce(function (p, part) {
      return p.then(function (acc) {
        if (/^<[^>]+>$/.test(part) || !/[A-Za-zÁÉÍÓÚáéíóúñÑ]/.test(part)) return acc + part;
        var lead = part.match(/^s*/)[0], trail = part.match(/s*$/)[0];
        return translateOne(tr, part.trim()).then(function (t) { return acc + lead + t + trail; });
      });
    }, Promise.resolve(""));
  }
  function traducirCambios(overwrite) {
    var list = pendingRows(overwrite);
    if (!list.length) return toast("El inglés ya está al día con tus cambios en español.");
    if (overwrite && !confirm("Se volverán a traducir automáticamente " + list.length + " texto(s), incluidos los que escribiste a mano en inglés. ¿Continuar?")) return;
    var done = 0, fail = 0;
    toast("Traduciendo " + list.length + " texto(s)…");
    translatorChrome(function (m) { toast(m); }).then(function (tr) {
      return list.reduce(function (p, r) {
        return p.then(function () {
          var esText = getVal(r, "es");
          return translateValue(tr, r, esText).then(function (en) {
            en = String(en || "").trim(); if (!en) throw new Error("vacío");
            (r.isHtml ? ov.html.en : ov.en)[r.key] = en; ov.auto[r.key] = esText; done++;
          }).catch(function () { fail++; });
        });
      }, Promise.resolve());
    }).then(function () {
      SITE.refresh(); updateState(); paintTransBtn(); if (listEl) renderList();
      toast(done ? "Traducidos " + done + " texto(s) al inglés" + (fail ? " (" + fail + " fallaron)" : "") + ". Revisa los marcados «EN automático» y guarda." : "No se pudo traducir. Revisa tu conexión a internet.", !done);
    });
  }

  function refreshSoon() { clearTimeout(timer); timer = setTimeout(function () { SITE.refresh(); updateState(); }, 160); }

  /* ---------- resaltado en la página ---------- */
  function hl(els, on) { (els || []).forEach(function (e) { e.classList.toggle("dwa-hl", on); }); }
  function visibleEl(r) { return r.els.filter(function (e) { return e.getClientRects().length; })[0]; }

  /* ---------- interfaz ---------- */
  var root = h("div", { id: "dwAdmin" });
  var fab = h("button", { class: "dwa-fab", type: "button", title: "Panel de administración", onclick: function () { open(true); } }, ["⚙ Admin"]);
  var panel = h("aside", { class: "dwa-panel", role: "dialog", "aria-label": "Panel de administración" });
  root.appendChild(fab); root.appendChild(panel); document.body.appendChild(root);
  document.documentElement.classList.add("dwa-on");

  function open(v) { panel.classList.toggle("open", v); fab.style.display = v ? "none" : ""; if (v) start(); else { pick = false; document.body.classList.remove("dwa-pick"); } }

  function start() {
    api("estado").then(function (e) {
      if (!e.configurado) return viewSetup();
      if (!token || !e.activo) return viewLogin();
      viewMain();
    }).catch(function () { panel.innerHTML = ""; panel.appendChild(h("p", { class: "dwa-pad", text: "No se pudo conectar con el servidor local. ¿Sigue corriendo serve.mjs?" })); });
  }
  function head(title, extra) {
    return h("div", { class: "dwa-head" }, [h("b", { text: title }), h("span", { class: "dwa-sp" }), extra, h("button", { class: "dwa-x", type: "button", "aria-label": "Cerrar panel", onclick: function () { open(false); } }, ["×"])]);
  }
  function viewSetup() {
    panel.innerHTML = ""; panel.appendChild(head("Administrador"));
    var a = h("input", { type: "password", autocomplete: "new-password", placeholder: "Contraseña (mín. 8 caracteres)" });
    var b = h("input", { type: "password", autocomplete: "new-password", placeholder: "Repite la contraseña" });
    var msg = h("p", { class: "dwa-msg" });
    panel.appendChild(h("form", { class: "dwa-pad", onsubmit: function (ev) {
      ev.preventDefault();
      if (a.value !== b.value) { msg.textContent = "Las contraseñas no coinciden."; return; }
      api("clave", { method: "POST", body: JSON.stringify({ clave: a.value }) }).then(function (j) {
        if (!j.ok) { msg.textContent = j.error || "No se pudo guardar."; return; }
        token = j.token; try { sessionStorage.setItem("dw_admin_token", token); } catch (e) {} viewMain();
      });
    } }, [h("p", { text: "Primera vez: crea la contraseña del administrador. Solo se guarda en esta computadora (cifrada) y sirve para entrar a este panel." }), a, b, h("button", { class: "dwa-btn pri", type: "submit" }, ["Crear contraseña y entrar"]), msg]));
    a.focus();
  }
  function viewLogin() {
    panel.innerHTML = ""; panel.appendChild(head("Administrador"));
    var a = h("input", { type: "password", autocomplete: "current-password", placeholder: "Contraseña" });
    var msg = h("p", { class: "dwa-msg" });
    panel.appendChild(h("form", { class: "dwa-pad", onsubmit: function (ev) {
      ev.preventDefault();
      api("entrar", { method: "POST", body: JSON.stringify({ clave: a.value }) }).then(function (j) {
        if (!j.ok) { msg.textContent = j.error || "No se pudo entrar."; return; }
        token = j.token; try { sessionStorage.setItem("dw_admin_token", token); } catch (e) {} viewMain();
      });
    } }, [h("p", { text: "Escribe tu contraseña de administrador." }), a, h("button", { class: "dwa-btn pri", type: "submit" }, ["Entrar"]), msg]));
    a.focus();
  }
  function logout() {
    if (isDirty() && !confirm("Hay cambios sin guardar. ¿Salir de todos modos?")) return;
    api("salir", { method: "POST" }).finally(function () { token = ""; try { sessionStorage.removeItem("dw_admin_token"); } catch (e) {} open(false); });
  }

  var stateEl, listEl, searchEl, filterEl;
  function viewMain() {
    panel.innerHTML = "";
    stateEl = h("span", { class: "dwa-state" });
    panel.appendChild(head("Administrador", stateEl));
    var tabs = h("div", { class: "dwa-tabs", role: "tablist" }, ["textos", "imagenes", "ayuda"].map(function (t) {
      return h("button", { type: "button", role: "tab", "data-t": t, class: tab === t ? "on" : "", onclick: function () { tab = t; viewMain(); } }, [t === "textos" ? "Textos" : t === "imagenes" ? "Imágenes" : "Publicar"]);
    }));
    panel.appendChild(tabs);
    var bar = h("div", { class: "dwa-bar" }, [
      h("button", { class: "dwa-btn pri", type: "button", onclick: save }, ["Guardar cambios"]),
      h("button", { class: "dwa-btn", type: "button", onclick: discard }, ["Descartar"]),
      h("span", { class: "dwa-sp" }),
      h("button", { class: "dwa-btn ghost", type: "button", onclick: logout }, ["Salir"])
    ]);
    panel.appendChild(bar);
    var body = h("div", { class: "dwa-body" }); panel.appendChild(body);
    if (tab === "textos") viewTextos(body); else if (tab === "imagenes") viewImagenes(body); else viewAyuda(body);
    updateState();
  }
  function updateState() { if (stateEl) { var d = isDirty(); stateEl.textContent = d ? "● Cambios sin guardar" : "✓ Todo guardado"; stateEl.className = "dwa-state" + (d ? " dirty" : ""); } }

  /* ----- pestaña Textos ----- */
  function viewTextos(body) {
    buildRows();
    searchEl = h("input", { type: "search", placeholder: "Buscar texto…", "aria-label": "Buscar texto", oninput: renderList });
    filterEl = h("select", { "aria-label": "Filtrar", onchange: renderList }, [
      h("option", { value: "all", text: "Todos los textos" }), h("option", { value: "mod", text: "Solo modificados" }),
      h("option", { value: "vis", text: "Visibles en la página" }), h("option", { value: "dyn", text: "Formulario, portafolio y mensajes" }), h("option", { value: "attr", text: "Accesibilidad (alt, etiquetas)" })
    ]);
    var pickBtn = h("button", { class: "dwa-btn" + (pick ? " pri" : ""), type: "button", onclick: function () {
      pick = !pick; document.body.classList.toggle("dwa-pick", pick); pickBtn.classList.toggle("pri", pick);
      pickBtn.textContent = pick ? "Haz clic en un texto de la página…" : "Elegir un texto en la página";
    } }, [pick ? "Haz clic en un texto de la página…" : "Elegir un texto en la página"]);
    transBtn = h("button", { class: "dwa-btn wide", type: "button", title: "Traduce al inglés los textos que cambiaste en español y que aún no tienen su versión en inglés actualizada", onclick: function () { traducirCambios(false); } }, ["Traducir cambios al inglés"]);
    var retrans = h("button", { class: "dwa-btn ghost small", type: "button", title: "Vuelve a traducir TODO lo modificado, incluso lo que escribiste a mano en inglés", onclick: function () { traducirCambios(true); } }, ["Retraducir todo lo modificado"]);
    body.appendChild(h("div", { class: "dwa-tools" }, [pickBtn, searchEl, filterEl]));
    body.appendChild(h("div", { class: "dwa-tools trans" }, [transBtn, retrans]));
    paintTransBtn();
    body.appendChild(h("p", { class: "dwa-hint", text: "Edita el texto en español y en inglés. Los cambios se ven al instante en la página; pulsa «Guardar cambios» para conservarlos. Si un texto aparece en varios lugares, se cambia en todos. Cuando cambies un texto en español, usa «Traducir cambios al inglés» para que la versión en inglés no quede desactualizada." }));
    listEl = h("div", { class: "dwa-list" }); body.appendChild(listEl); renderList();
  }
  function renderList() {
    var q = (searchEl.value || "").toLowerCase().trim(), f = filterEl.value; listEl.innerHTML = "";
    var n = 0;
    rows.forEach(function (r) {
      var kind = r.kinds.text || r.kinds.html ? "vis" : (r.kinds.attr ? "attr" : "dyn");
      if (f === "vis" && kind !== "vis") return; if (f === "dyn" && kind !== "dyn") return; if (f === "attr" && kind !== "attr") return;
      if (f === "mod" && !modified(r)) return;
      if (q && (r.key + " " + getVal(r, "es") + " " + getVal(r, "en")).toLowerCase().indexOf(q) < 0) return;
      listEl.appendChild(rowEl(r)); n++;
    });
    if (!n) listEl.appendChild(h("p", { class: "dwa-hint", text: "No hay textos con ese criterio." }));
  }
  function field(r, l) {
    var ta = h("textarea", { rows: 1, "aria-label": (l === "es" ? "Español: " : "Inglés: ") + r.key.slice(0, 60), spellcheck: "true", lang: l });
    ta.value = getVal(r, l);
    var fit = function () { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight + 2, 220) + "px"; };
    ta.addEventListener("input", function () {
      if (l === "en") delete ov.auto[r.key];
      setVal(r, l, ta.value); fit(); refreshSoon();
      var rr = ta.closest(".dwa-row"); if (rr) { rr.classList.toggle("mod", modified(r)); paintChip(rr, r); }
      paintTransBtn();
    });
    ta.addEventListener("focus", function () { var e = visibleEl(r); if (e) { e.scrollIntoView({ block: "center", behavior: "smooth" }); hl(r.els, true); } });
    ta.addEventListener("blur", function () { hl(r.els, false); });
    setTimeout(fit, 0);
    return ta;
  }
  function rowEl(r) {
    var kinds = Object.keys(r.kinds).map(function (k) { return { text: "texto", html: "título con color", attr: "etiqueta", dyn: "dinámico" }[k]; }).join(" · ");
    var el = h("div", { class: "dwa-row" + (modified(r) ? " mod" : ""), "data-key": r.key }, [
      h("div", { class: "dwa-k" }, [h("span", { text: kinds + (r.els.length > 1 ? " · en " + r.els.length + " lugares" : "") }), h("span", { class: "dwa-chip-box" }),
        h("button", { class: "dwa-undo", type: "button", title: "Restaurar el texto original", onclick: function () {
          delete (r.isHtml ? ov.html.es : ov.es)[r.key]; delete (r.isHtml ? ov.html.en : ov.en)[r.key]; delete ov.auto[r.key]; paintTransBtn();
          var rep = rowEl(r); el.replaceWith(rep); refreshSoon();
        } }, ["↺"])]),
      h("label", {}, [h("small", { text: "ES" }), field(r, "es")]),
      h("label", {}, [h("small", { text: "EN" }), field(r, "en")])
    ]);
    if (r.isHtml) el.appendChild(h("p", { class: "dwa-hint", text: "Formato: <span class=\"grad\">…</span> es la parte con color; <b>…</b> negrita. No quites esas marcas." }));
    el.addEventListener("mouseenter", function () { hl(r.els, true); }); el.addEventListener("mouseleave", function () { hl(r.els, false); });
    paintChip(el, r);
    return el;
  }
  // elegir un texto en la página
  document.addEventListener("click", function (e) {
    if (!pick || !panel.classList.contains("open") || root.contains(e.target)) return;
    var el = e.target, row = null;
    while (el && el !== document.body && !(row = byEl.get(el))) el = el.parentElement;
    if (!row) return;
    e.preventDefault(); e.stopPropagation();
    pick = false; document.body.classList.remove("dwa-pick"); filterEl.value = "all"; searchEl.value = ""; renderList();
    var target = listEl.querySelector('[data-key="' + (window.CSS && CSS.escape ? CSS.escape(row.key) : row.key.replace(/"/g, '\\"')) + '"]');
    if (target) { target.scrollIntoView({ block: "center" }); target.classList.add("flash"); var ta = target.querySelector("textarea"); if (ta) ta.focus(); setTimeout(function () { target.classList.remove("flash"); }, 1600); }
    var btn = panel.querySelector(".dwa-tools .dwa-btn"); if (btn) { btn.classList.remove("pri"); btn.textContent = "Elegir un texto en la página"; }
  }, true);

  /* ----- pestaña Imágenes ----- */
  function viewImagenes(body) {
    body.appendChild(h("p", { class: "dwa-hint", text: "Cambia una imagen subiendo otra (JPG, PNG, WEBP o SVG, máx. 12 MB). Se optimiza sola y la original no se borra: puedes restaurarla. Fotos del portafolio: proporción 4:3 o 3:2. El logo del menú se anima con cualquier logo que subas (círculo a la izquierda, letras a la derecha); si no se ve bien, usa un PNG con fondo transparente." }));
    var grid = h("div", { class: "dwa-grid" }); body.appendChild(grid);
    var pintar = function () {
      grid.innerHTML = "";
      imagenes.forEach(function (ruta) {
        var actual = ov.images[ruta] || ruta, cambiada = !!ov.images[ruta];
        var input = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp,image/svg+xml", style: "display:none", onchange: function () { subir(ruta, input.files[0], pintar); input.value = ""; } });
        grid.appendChild(h("figure", { class: "dwa-img" + (cambiada ? " mod" : "") }, [
          h("div", { class: "dwa-th" }, [h("img", { src: "/" + actual + "?v=" + (cambiada ? "n" : "o"), alt: "" })]),
          h("figcaption", {}, [h("code", { text: ruta.replace(/^assets\//, "") }),
            h("div", { class: "dwa-acts" }, [
              h("button", { class: "dwa-btn", type: "button", onclick: function () { input.click(); } }, [cambiada ? "Cambiar otra vez" : "Cambiar"]),
              cambiada ? h("button", { class: "dwa-btn ghost", type: "button", onclick: function () { delete ov.images[ruta]; SITE.refresh(); updateState(); pintar(); } }, ["Restaurar"]) : null, input
            ])])
        ]));
      });
    };
    if (imagenes) return pintar();
    api("imagenes").then(function (j) { if (j.__status === 401) return viewLogin(); imagenes = j.imagenes || []; pintar(); });
  }
  function subir(ruta, file, done) {
    if (!file) return;
    if (file.size > 12 * 1024 * 1024) { toast("La imagen pesa más de 12 MB.", true); return; }
    toast("Subiendo y optimizando…");
    fetch("/admin/api/imagen?destino=" + encodeURIComponent(ruta), { method: "POST", headers: { "x-dw-token": token, "content-type": file.type }, body: file })
      .then(function (r) { return r.json(); }).then(function (j) {
        if (!j.ok) return toast(j.error || "No se pudo subir la imagen.", true);
        ov.images[ruta] = j.ruta; SITE.refresh(); updateState(); done(); toast("Imagen cambiada (" + Math.round(j.bytes / 1024) + " KB). Recuerda guardar.");
      }).catch(function () { toast("No se pudo subir la imagen.", true); });
  }

  /* ----- pestaña Publicar ----- */
  function viewAyuda(body) {
    body.appendChild(h("div", { class: "dwa-help" }, [
      h("h4", { text: "1. Guarda tus cambios" }), h("p", { text: "Pulsa «Guardar cambios». Se escriben en js/contenido.js y assets/img/uploads/ (con respaldo automático en admin/respaldos/)." }),
      h("h4", { text: "2. Prepara el sitio para publicar" }), h("p", {}, ["En la terminal, desde la carpeta del proyecto: ", h("code", { text: "node sitio-doneware/publicar/construir.mjs" }), ". Crea la carpeta lista para subir SIN este panel."]),
      h("h4", { text: "3. Publica" }), h("p", {}, ["Vercel: ", h("code", { text: "node sitio-doneware/publicar/desplegar-vercel.mjs" }), ". GoDaddy: sube el contenido de ", h("code", { text: "sitio-doneware/vercel/public" }), " a la carpeta del dominio."]),
      h("p", { class: "dwa-hint", text: "El panel solo existe en tu computadora (http://localhost:4173/?admin). El sitio publicado no lo incluye ni lo muestra." })
    ]));
  }

  /* ----- guardar / descartar ----- */
  function save() {
    api("contenido", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(ov) }).then(function (j) {
      if (j.__status === 401) { toast("La sesión caducó. Entra otra vez.", true); return viewLogin(); }
      if (!j.ok) return toast(j.error || "No se pudo guardar.", true);
      saved = clone(ov); updateState(); toast("Guardado ✓  (" + j.textos + " textos, " + j.imagenes + " imágenes modificadas)");
    }).catch(function () { toast("No se pudo guardar.", true); });
  }
  function discard() {
    if (!isDirty()) return toast("No hay cambios que descartar.");
    if (!confirm("¿Descartar todos los cambios sin guardar?")) return;
    ["es", "en", "images", "auto"].forEach(function (k) { Object.keys(ov[k]).forEach(function (x) { delete ov[k][x]; }); Object.assign(ov[k], saved[k]); });
    ["es", "en"].forEach(function (k) { Object.keys(ov.html[k]).forEach(function (x) { delete ov.html[k][x]; }); Object.assign(ov.html[k], saved.html[k]); });
    SITE.refresh(); viewMain();
  }

  window.addEventListener("beforeunload", function (e) { if (isDirty()) { e.preventDefault(); e.returnValue = ""; } });
  document.addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && panel.classList.contains("open") && token) { e.preventDefault(); save(); }
    if (e.key === "Escape" && panel.classList.contains("open") && !pick) open(false);
  });

  if (/[?&]admin\b/.test(location.search)) open(true);
})();
