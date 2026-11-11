/* js/main.js — comportamiento del sitio de DoneWare Systems (sin dependencias).
   Secciones: utilidades · WhatsApp · sonidos · botones (ondas) · navegación · revelado y contadores · tilt · servicios (pestañas) · portafolio · reseñas · gelatina del logo · formulario. */
(function () {
  "use strict";

  var CFG = window.DONEWARE_CONFIG || {};
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }

  /* ---------- WhatsApp: todos los [data-wa] reciben el número configurado ---------- */
  function waUrl(text) {
    var num = String(CFG.whatsapp || "").replace(/\D/g, "");
    return "https://wa.me/" + num + "?text=" + encodeURIComponent(text);
  }
  $$("[data-wa]").forEach(function (a) { var t = a.getAttribute("data-wa"); if (t) a.href = waUrl(t); });
  var mail = $("#mailLink");
  if (mail && CFG.email) { mail.href = "mailto:" + CFG.email; mail.textContent = CFG.email; }

  /* ---------- Sonidos (WebAudio, sin archivos). Solo suenan tras una acción del usuario ---------- */
  var actx = null;
  var soundOn = store("dw_sound") !== "0";
  function ac() {
    if (!soundOn) return null;
    var C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    if (!actx) { try { actx = new C(); } catch (e) { return null; } }
    if (actx.state === "suspended") actx.resume();
    return actx;
  }
  function blip(c, o) {
    var t0 = c.currentTime + (o.delay || 0), osc = c.createOscillator(), g = c.createGain();
    osc.type = o.type || "sine";
    osc.frequency.setValueAtTime(o.f, t0);
    if (o.f2) osc.frequency.exponentialRampToValueAtTime(o.f2, t0 + o.t);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(o.v || 0.07, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.t);
    osc.connect(g); g.connect(c.destination);
    osc.start(t0); osc.stop(t0 + o.t + 0.02);
  }
  var SOUNDS = {
    click: function (c) { blip(c, { f: 620, f2: 380, t: 0.09, v: 0.07 }); blip(c, { f: 1240, f2: 760, t: 0.05, v: 0.025, type: "triangle" }); },
    tab:   function (c) { blip(c, { f: 520, f2: 880, t: 0.12, v: 0.06, type: "triangle" }); },
    wa:    function (c) { blip(c, { f: 880, t: 0.09, v: 0.06 }); blip(c, { f: 1320, t: 0.14, v: 0.05, delay: 0.07 }); },
    open:  function (c) { blip(c, { f: 280, f2: 640, t: 0.18, v: 0.05, type: "sawtooth" }); },
    jelly: function (c) { blip(c, { f: 300, f2: 180, t: 0.22, v: 0.05 }); blip(c, { f: 420, f2: 260, t: 0.18, v: 0.03, delay: 0.06 }); },
    ok:    function (c) { [523, 659, 784, 1047].forEach(function (f, i) { blip(c, { f: f, t: 0.22, v: 0.06, delay: i * 0.09, type: "triangle" }); }); },
    error: function (c) { blip(c, { f: 220, f2: 150, t: 0.2, v: 0.06, type: "square" }); }
  };
  function play(n) { var c = ac(); if (c && SOUNDS[n]) SOUNDS[n](c); }

  var soundBtn = $("#soundBtn");
  function paintSound() {
    soundBtn.setAttribute("aria-pressed", soundOn ? "true" : "false");
    soundBtn.setAttribute("aria-label", soundOn ? "Sonidos activados. Pulsa para silenciar" : "Sonidos silenciados. Pulsa para activar");
  }
  soundBtn.addEventListener("click", function () {
    soundOn = !soundOn; store("dw_sound", soundOn ? "1" : "0"); paintSound();
    if (soundOn) play("click");
  });
  paintSound();

  /* Sonido + ondas al pulsar cualquier acción */
  var PRESS = ".btn, .fchip, .icon-btn, .seg button, .nl, .pcard, .link, .fab, .foot nav a, .soc, .pm-dots button";
  document.addEventListener("pointerdown", function (e) {
    var el = e.target.closest ? e.target.closest(PRESS) : null;
    if (!el || el.id === "soundBtn" || el.disabled) return;
    if (el.classList.contains("btn")) {
      if (!reduce) {
        var r = el.getBoundingClientRect(), d = Math.max(r.width, r.height) * 2.2, s = document.createElement("span");
        s.className = "ripple";
        s.style.cssText = "width:" + d + "px;height:" + d + "px;left:" + (e.clientX - r.left - d / 2) + "px;top:" + (e.clientY - r.top - d / 2) + "px";
        el.appendChild(s);
        setTimeout(function () { s.remove(); }, 650);
      }
    }
    var isWa = el.classList.contains("btn-wa") || el.classList.contains("fab") || el.hasAttribute("data-wa");
    play(isWa ? "wa" : (el.matches(".seg button, .fchip") ? "tab" : "click"));
  }, { passive: true });

  /* ---------- Navegación ---------- */
  var nav = $("#nav"), progress = $(".progress");
  function onScroll() {
    nav.classList.toggle("scrolled", window.scrollY > 20);
    var h = document.documentElement.scrollHeight - window.innerHeight;
    progress.style.setProperty("--p", h > 0 ? (window.scrollY / h).toFixed(4) : 0);
    if (!reduce) {
      $$("[data-par]").forEach(function (b) { b.style.transform = "translate3d(0," + (window.scrollY * parseFloat(b.dataset.par)).toFixed(1) + "px,0)"; });
    }
  }
  var ticking = false;
  window.addEventListener("scroll", function () { if (!ticking) { ticking = true; requestAnimationFrame(function () { onScroll(); ticking = false; }); } }, { passive: true });
  onScroll();

  var burger = $("#burger"), links = $("#navLinks"), wideNav = window.matchMedia("(min-width:1081px)");
  function setMenu(open) {
    links.classList.toggle("open", open);
    burger.setAttribute("aria-expanded", open ? "true" : "false");
    burger.setAttribute("aria-label", open ? "Cerrar menú" : "Abrir menú");
    if (open) play("open");
  }
  burger.addEventListener("click", function () { setMenu(!links.classList.contains("open")); });
  document.addEventListener("click", function (e) { if (links.classList.contains("open") && !links.contains(e.target) && !burger.contains(e.target)) setMenu(false); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") setMenu(false); });
  // al pasar a escritorio (girar la tablet, cambiar el tamaño de la ventana) el menú móvil se reinicia
  function onWide(e) { if (e.matches && links.classList.contains("open")) { links.classList.remove("open"); burger.setAttribute("aria-expanded", "false"); burger.setAttribute("aria-label", "Abrir menú"); } }
  if (wideNav.addEventListener) wideNav.addEventListener("change", onWide); else if (wideNav.addListener) wideNav.addListener(onWide);
  $$("a[href^='#']", links).forEach(function (a) { a.addEventListener("click", function () { setMenu(false); }); });

  // sección activa en el menú
  var navMap = {};
  $$(".nl[data-sec]").forEach(function (n) { navMap[n.dataset.sec] = n; });
  if ("IntersectionObserver" in window) {
    var secIO = new IntersectionObserver(function (es) {
      es.forEach(function (en) {
        if (!en.isIntersecting) return;
        $$(".nl.active").forEach(function (n) { n.classList.remove("active"); });
        var n = navMap[en.target.id]; if (n) n.classList.add("active");
      });
    }, { rootMargin: "-45% 0px -50% 0px" });
    $$("main > section[id]").forEach(function (s) { secIO.observe(s); });
  }

  /* ---------- Revelado al hacer scroll + contadores ---------- */
  function countUp(el) {
    var to = parseFloat(el.dataset.count), suf = el.dataset.suf || "", t0 = null, dur = 1400;
    if (reduce) { el.textContent = to + suf; return; }
    (function f(t) { if (t0 === null) t0 = t; var p = clamp((t - t0) / dur, 0, 1), e = 1 - Math.pow(1 - p, 3); el.textContent = Math.round(to * e) + suf; if (p < 1) requestAnimationFrame(f); })(performance.now());
  }
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (en) {
        if (!en.isIntersecting) return;
        en.target.classList.add("in");
        $$("[data-count]", en.target).forEach(countUp);
        if (en.target.hasAttribute("data-count")) countUp(en.target);
        io.unobserve(en.target);
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -6% 0px" });
    $$(".reveal").forEach(function (el) { io.observe(el); });
  } else {
    $$(".reveal").forEach(function (el) { el.classList.add("in"); });
    $$("[data-count]").forEach(countUp);
  }

  /* ---------- Inclinación 3D de tarjetas (solo mouse) ---------- */
  if (!reduce) {
    $$(".tilt").forEach(function (c) {
      c.addEventListener("pointermove", function (e) {
        if (e.pointerType !== "mouse") return;
        var r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
        c.style.setProperty("--ry", ((x - 0.5) * 9).toFixed(2) + "deg");
        c.style.setProperty("--rx", ((0.5 - y) * 9).toFixed(2) + "deg");
        c.style.setProperty("--mx", (x * 100).toFixed(1) + "%");
        c.style.setProperty("--my", (y * 100).toFixed(1) + "%");
      });
      c.addEventListener("pointerleave", function () { c.style.setProperty("--rx", "0deg"); c.style.setProperty("--ry", "0deg"); });
    });
  }

  /* ---------- Servicios: pestañas Empresarial / Residencial ---------- */
  var seg = $("#seg"), pill = $(".seg-pill", seg), tabs = $$("[role=tab]", seg), cur = "empresarial", pillReady = false;
  function placePill(animate) {
    var t = tabs.filter(function (b) { return b.dataset.tab === cur; })[0];
    if (!t) return;
    pill.style.transition = animate && !reduce ? "" : "none";
    pill.style.width = t.offsetWidth + "px";
    pill.style.transform = "translateX(" + t.offsetLeft + "px)";
    if (!animate) { void pill.offsetWidth; pill.style.transition = ""; }
  }
  function activateTab(name, focus) {
    if (name !== "empresarial" && name !== "residencial") return;
    var changed = name !== cur; cur = name;
    tabs.forEach(function (b) { var on = b.dataset.tab === name; b.setAttribute("aria-selected", on ? "true" : "false"); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); });
    ["empresarial", "residencial"].forEach(function (n) { var p = $("#panel-" + n); if (p) p.hidden = n !== name; });
    placePill(pillReady && changed);
  }
  tabs.forEach(function (b) {
    b.addEventListener("click", function () { activateTab(b.dataset.tab); });
    b.addEventListener("keydown", function (e) {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); activateTab(cur === "empresarial" ? "residencial" : "empresarial", true); }
    });
  });
  $$("a[data-tab]").forEach(function (a) { a.addEventListener("click", function () { activateTab(a.dataset.tab); }); });
  placePill(false); pillReady = true;
  window.addEventListener("resize", function () { placePill(false); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { placePill(false); });

  /* ---------- Portafolio: filtros y detalle ---------- */
  // Casos ilustrativos: reemplazar por proyectos reales cuando existan.
  var PROJECTS = [
    { img: "port-cctv-corp", tag: "CCTV · Empresarial", t: "Videovigilancia para planta industrial", d: "Diseño e instalación de un sistema de cámaras IP con grabación centralizada y visualización remota para las áreas de producción, almacén y accesos.", r: ["Cobertura de áreas críticas", "Consulta remota desde celular", "Grabación centralizada con respaldo"] },
    { img: "port-accesos", tag: "Accesos · Gobierno", t: "Control de acceso en oficinas públicas", d: "Lectores biométricos y de tarjeta con bitácora de entradas y salidas, integrados al sistema de videovigilancia del inmueble.", r: ["Registro de entradas y salidas", "Permisos por área y horario", "Documentación técnica completa"] },
    { img: "port-soporte", tag: "Soporte · Empresarial", t: "Póliza de soporte y red para corporativo", d: "Mesa de ayuda, mantenimiento preventivo y renovación de la red local para un corporativo con varias áreas.", r: ["Atención remota y en sitio", "Red ordenada y documentada", "Reportes periódicos"] },
    { img: "port-sitio", tag: "Sitio web", t: "Sitio corporativo con cotizador en línea", d: "Sitio web rápido y adaptable a celular con formulario de contacto, catálogo de servicios y solicitud de cotización.", r: ["Diseño adaptable a celular", "Formulario de contacto", "Carga rápida"] },
    { img: "port-app", tag: "Aplicación móvil", t: "App para seguimiento de servicios", d: "Aplicación a la medida para que el cliente consulte el estado de sus servicios y reciba avisos.", r: ["Estado de servicios en tiempo real", "Avisos al cliente", "Panel de administración"] },
    { img: "port-cctv-res", tag: "CCTV · Residencial", t: "Cámaras y alarma para casa habitación", d: "Kit de cámaras con visión nocturna, sensores y vista en vivo desde el celular, con capacitación al usuario.", r: ["Vista en vivo desde la app", "Visión nocturna", "Capacitación al usuario"] }
  ];
  var chips = $$(".fchip"), cards = $$(".pcard");
  chips.forEach(function (ch) {
    ch.addEventListener("click", function () {
      chips.forEach(function (c) { var on = c === ch; c.classList.toggle("on", on); c.setAttribute("aria-pressed", on ? "true" : "false"); });
      var f = ch.dataset.f, n = 0;
      cards.forEach(function (c) {
        var show = f === "all" || c.dataset.cat === f;
        c.classList.toggle("is-hidden", !show);
        c.classList.remove("pop");
        if (show) { void c.offsetWidth; c.style.animationDelay = (n++ * 60) + "ms"; c.classList.add("pop"); }
      });
    });
  });
  /* Fotos del portafolio (generadas con IA): assets/img/portafolio/<clave>-1.jpg … -4.jpg  (ver assets/img/portafolio/LEEME.md).
     La portada de cada tarjeta es la foto 1 y el detalle rota todas las que existan. Si no hay fotos se muestra la ilustración de respaldo. */
  var FOTOS_DIR = "assets/img/portafolio/", FOTOS_MAX = 3; // 3 fotos por proyecto; si agregas más, sube este número
  var CLAVES = { "port-cctv-corp": "cctv-planta", "port-accesos": "accesos-gobierno", "port-soporte": "soporte-corporativo", "port-sitio": "sitio-corporativo", "port-app": "app-servicios", "port-cctv-res": "cctv-residencial" };
  PROJECTS.forEach(function (p, i) {
    p.slug = CLAVES[p.img]; p.fotos = [];
    if (!CFG.fotosPortafolio) return; // sin fotos subidas: no se buscan (evita peticiones 404)
    var found = [], pending = FOTOS_MAX;
    for (var k = 1; k <= FOTOS_MAX; k++) (function (k) {
      var im = new Image();
      im.onload = function () { found[k - 1] = im.src; done(); };
      im.onerror = function () { done(); };
      im.src = FOTOS_DIR + p.slug + "-" + k + ".jpg";
    })(k);
    function done() {
      if (--pending) return;
      p.fotos = found.filter(Boolean);
      var card = cards.filter(function (c) { return +c.dataset.i === i; })[0], cover = card && $("img", card);
      if (cover && p.fotos.length) { cover.src = p.fotos[0]; cover.alt = p.t; }
    }
  });

  var modal = $("#projModal"), gSlides = $("#pmSlides"), gDots = $("#pmDots"), gal = { i: 0, n: 0, timer: 0, paused: false };
  function galShow(k) {
    gal.i = k;
    $$("img", gSlides).forEach(function (im, j) { im.classList.toggle("on", j === k); });
    $$("button", gDots).forEach(function (b, j) { b.classList.toggle("on", j === k); b.setAttribute("aria-current", j === k ? "true" : "false"); });
  }
  function galStop() { clearInterval(gal.timer); gal.timer = 0; }
  function galStart() {
    galStop();
    if (gal.n > 1 && !reduce) gal.timer = setInterval(function () { if (!gal.paused && !document.hidden) galShow((gal.i + 1) % gal.n); }, 3500);
  }
  function galOpen(p) {
    var srcs = p.fotos.length ? p.fotos : ["assets/img/" + p.img + ".svg"];
    gSlides.innerHTML = ""; gDots.innerHTML = ""; gal.n = srcs.length;
    srcs.forEach(function (s, k) {
      var im = new Image(); im.src = s; im.alt = p.t + " — imagen " + (k + 1) + " de " + srcs.length; im.decoding = "async";
      gSlides.appendChild(im);
      if (srcs.length > 1) {
        var b = document.createElement("button"); b.type = "button"; b.setAttribute("aria-label", "Ver imagen " + (k + 1));
        b.addEventListener("click", function () { galShow(k); galStart(); });
        gDots.appendChild(b);
      }
    });
    galShow(0); galStart();
  }
  var gGal = $("#pmGal"), tx0 = null;
  gGal.addEventListener("touchstart", function (e) { tx0 = e.touches[0].clientX; }, { passive: true });
  gGal.addEventListener("touchend", function (e) {
    if (tx0 === null || gal.n < 2) return;
    var dx = e.changedTouches[0].clientX - tx0; tx0 = null;
    if (Math.abs(dx) > 40) { galShow((gal.i + (dx < 0 ? 1 : gal.n - 1)) % gal.n); galStart(); }
  }, { passive: true });
  modal.addEventListener("close", galStop);
  cards.forEach(function (c) {
    c.addEventListener("click", function () {
      var p = PROJECTS[+c.dataset.i]; if (!p) return;
      galOpen(p);
      $("#pmTag").textContent = p.tag; $("#pmTitle").textContent = p.t; $("#pmText").textContent = p.d;
      var ul = $("#pmRes"); ul.innerHTML = ""; p.r.forEach(function (x) { var li = document.createElement("li"); li.textContent = x; ul.appendChild(li); });
      // «Cotizar algo así» lleva al formulario con el interés y un mensaje inicial (ver sección Formulario)
      $("#pmQuote").setAttribute("data-interes", c.dataset.cat || "");
      $("#pmQuote").setAttribute("data-mensaje", "Me interesa un proyecto similar a «" + p.t + "».");
      if (modal.showModal) { modal.showModal(); play("open"); }
    });
  });
  $("#pmClose").addEventListener("click", function () { modal.close(); });
  modal.addEventListener("click", function (e) { if (e.target === modal) modal.close(); });

  /* ---------- Reseñas: carrusel ---------- */
  var track = $("#revTrack"), revs = $$(".rev", track), dotsBox = $("#revDots"), auto = null, userTouched = false;
  revs.forEach(function () { dotsBox.appendChild(document.createElement("i")); });
  var dots = $$("i", dotsBox);
  function step() { var c = revs[0]; return c ? c.offsetWidth + parseFloat(getComputedStyle(track).columnGap || 22) : 400; }
  function idx() { return clamp(Math.round(track.scrollLeft / step()), 0, revs.length - 1); }
  function paintDots() { var i = idx(); dots.forEach(function (d, k) { d.classList.toggle("on", k === i); }); }
  function go(i) { track.scrollTo({ left: clamp(i, 0, revs.length - 1) * step(), behavior: reduce ? "auto" : "smooth" }); }
  $("#revPrev").addEventListener("click", function () { userTouched = true; go(idx() - 1); });
  $("#revNext").addEventListener("click", function () { userTouched = true; go(idx() + 1); });
  track.addEventListener("scroll", function () { requestAnimationFrame(paintDots); }, { passive: true });
  track.addEventListener("pointerdown", function () { userTouched = true; }, { passive: true });
  paintDots();
  var revVisible = false;
  if ("IntersectionObserver" in window) new IntersectionObserver(function (es) { revVisible = es[0].isIntersecting; }, { threshold: 0.4 }).observe(track);
  if (!reduce) {
    auto = setInterval(function () {
      if (userTouched || !revVisible || document.hidden) return;
      var i = idx(); go(i >= revs.length - 1 ? 0 : i + 1);
    }, 5200);
  }

  /* ---------- Gelatina del logo ---------- */
  function makeJelly(el, strong) {
    var s = { x: 0, vx: 0, k: 0, vk: 0, tx: 0, vtx: 0, ty: 0, vty: 0 };
    var K = strong ? 92 : 115, C = strong ? 5.4 : 6.6, raf = 0, last = 0, lx = null, ly = null, lastSound = 0;
    el.style.transformOrigin = "50% 85%"; el.style.willChange = "transform";
    function apply() {
      el.style.transform = "translate(" + s.tx.toFixed(2) + "px," + s.ty.toFixed(2) + "px) scale(" + (1 + s.x).toFixed(4) + "," + (1 - s.x * 0.92).toFixed(4) + ") skewX(" + s.k.toFixed(2) + "deg)";
    }
    function loop(t) {
      var dt = Math.min(0.032, (t - last) / 1000 || 0.016); last = t;
      ["x", "k", "tx", "ty"].forEach(function (a) {
        var acc = -K * s[a] - C * s["v" + a];
        s["v" + a] += acc * dt; s[a] += s["v" + a] * dt;
      });
      s.x = clamp(s.x, -0.2, 0.2); s.k = clamp(s.k, -11, 11); s.tx = clamp(s.tx, -14, 14); s.ty = clamp(s.ty, -12, 12);
      apply();
      var e = Math.abs(s.x) + Math.abs(s.vx) * 0.05 + Math.abs(s.k) * 0.02 + Math.abs(s.vk) * 0.005 + Math.abs(s.tx) * 0.02 + Math.abs(s.ty) * 0.02;
      if (e > 0.0015) raf = requestAnimationFrame(loop);
      else { raf = 0; s.x = s.k = s.tx = s.ty = s.vx = s.vk = s.vtx = s.vty = 0; el.style.transform = ""; }
    }
    function kick() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(loop); } }
    function impulse(vx, vk, vtx, vty) { s.vx += vx; s.vk += vk; s.vtx += vtx; s.vty += vty; kick(); }
    if (reduce) return;
    el.addEventListener("pointerenter", function (e) {
      lx = e.clientX; ly = e.clientY;
      var r = el.getBoundingClientRect(), side = e.clientX < r.left + r.width / 2 ? 1 : -1;
      impulse(strong ? 2.1 : 1.5, side * (strong ? 55 : 40), side * 40, -26);
      var n = performance.now(); if (strong && n - lastSound > 900) { lastSound = n; play("jelly"); }
    });
    el.addEventListener("pointermove", function (e) {
      if (lx === null) { lx = e.clientX; ly = e.clientY; return; }
      var dx = clamp(e.clientX - lx, -40, 40), dy = clamp(e.clientY - ly, -40, 40); lx = e.clientX; ly = e.clientY;
      impulse((Math.abs(dx) - Math.abs(dy)) * 0.045, dx * 0.9, dx * 1.1, dy * 1.1);
    });
    el.addEventListener("pointerleave", function () { lx = ly = null; impulse(-0.9, 0, 0, 14); });
    el.addEventListener("pointerdown", function () { impulse(strong ? -3.6 : -2.4, 0, 0, 40); if (strong) play("jelly"); });
    el.addEventListener("focus", function () { impulse(1.4, 30, 0, -20); });
  }
  $$("[data-jelly]").forEach(function (el) { makeJelly(el, el.dataset.jelly === "strong"); });

  /* ---------- Formulario de contacto ---------- */
  var form = $("#leadForm"), status = $("#formStatus"), submit = $(".submit", form);
  var tipoSel = $("#fTipo"), servSel = $("#fServicio"), empInput = $("#fEmpresa"), msgBox = $("textarea[name=mensaje]", form);
  var interes = ""; // línea de interés elegida desde una tarjeta (cctv, accesos, soporte, web)

  // Servicios que se ofrecen en el formulario según el tipo de cliente
  var SERVICIOS = {
    empresa: ["CCTV Empresarial", "Seguridad y Accesos Empresarial", "Soporte Técnico Empresarial", "Redes y Cableado Estructurado", "Diseño y construcción de Sitios y Aplicaciones", "Otro / no estoy seguro"],
    residencial: ["CCTV Residencial", "Seguridad y Accesos Residencial", "Wi-Fi y redes para el hogar", "Soporte técnico a domicilio", "Sitio web para mi negocio", "Mantenimiento programado", "Otro / no estoy seguro"],
    gobierno: ["Ingeniería e Integración de Centros de Comando (C4, C5, C7)", "Sistemas de Monitoreo Inteligente y Analítica Urbana", "Conectividad y Redes de Comunicaciones Críticas", "Ciberseguridad y Protección de Infraestructura Crítica", "Servicios Administrados y Pólizas de Continuidad Operativa"]
  };
  // Qué servicio se preselecciona cuando el cliente llega desde una tarjeta de producto
  var INTERES = {
    empresa: { cctv: "CCTV Empresarial", accesos: "Seguridad y Accesos Empresarial", soporte: "Soporte Técnico Empresarial", web: "Diseño y construcción de Sitios y Aplicaciones" },
    residencial: { cctv: "CCTV Residencial", accesos: "Seguridad y Accesos Residencial", soporte: "Soporte técnico a domicilio", web: "Sitio web para mi negocio" }
  };
  var PLACEHOLDER = { empresa: "Nombre de tu empresa", gobierno: "Dependencia o institución", residencial: "«Particular» o el nombre de tu negocio" };
  var PLACEHOLDER_DEF = empInput.getAttribute("placeholder");

  function buildServices(tipo, keep) {
    servSel.innerHTML = "";
    var first = document.createElement("option"); first.value = "";
    if (!tipo || !SERVICIOS[tipo]) { first.textContent = "Primero elige el tipo de cliente"; servSel.appendChild(first); servSel.disabled = true; return; }
    first.textContent = "Selecciona…"; servSel.appendChild(first);
    SERVICIOS[tipo].forEach(function (s) { var o = document.createElement("option"); o.value = s; o.textContent = s; servSel.appendChild(o); });
    servSel.disabled = false;
    var want = (INTERES[tipo] || {})[interes] || keep;
    if (want && SERVICIOS[tipo].indexOf(want) > -1) servSel.value = want;
  }
  function paintTipo() { empInput.placeholder = PLACEHOLDER[tipoSel.value] || PLACEHOLDER_DEF; }
  tipoSel.addEventListener("change", function () { buildServices(tipoSel.value, servSel.value); paintTipo(); fieldErr(servSel, ""); });

  /* Todos los botones «Cotizar» llevan aquí: preseleccionan lo que ya se sabe y resaltan el formulario */
  $$("[data-quote]").forEach(function (a) {
    a.addEventListener("click", function () {
      interes = a.getAttribute("data-interes") || "";
      var t = a.getAttribute("data-tipo");
      if (t && SERVICIOS[t]) tipoSel.value = t;
      buildServices(tipoSel.value, servSel.value); paintTipo();
      var m = a.getAttribute("data-mensaje");
      if (m && !msgBox.value.trim()) msgBox.value = m;
      if (modal && modal.open) modal.close();
      form.classList.remove("flash"); void form.offsetWidth; form.classList.add("flash");
      setTimeout(function () {
        var f = $$("input:not([name=web]):not([type=checkbox]), select:not(:disabled), textarea", form).filter(function (i) { return !i.value.trim(); })[0];
        if (f) { try { f.focus({ preventScroll: true }); } catch (e) {} }
      }, reduce ? 0 : 700);
    });
  });

  var MSG = { req: "Este campo es obligatorio.", srv: "Primero elige el tipo de cliente.", mail: "Escribe un correo válido (ej. nombre@empresa.com).", tel: "Escribe un teléfono de al menos 10 dígitos.", chk: "Necesitamos tu autorización para contactarte." };
  function fieldErr(input, text) {
    var box = input.closest(".fld") || input.closest(".check"), err = $(".err", box);
    if (box && box.classList) box.classList.toggle("bad", !!text);
    if (err) err.textContent = text || "";
    input.setAttribute("aria-invalid", text ? "true" : "false");
  }
  function validate(input) {
    var v = (input.type === "checkbox" ? input.checked : input.value.trim()), msg = "";
    if (input.required && !v) msg = input.type === "checkbox" ? MSG.chk : (input === servSel && servSel.disabled ? MSG.srv : MSG.req);
    else if (input.type === "email" && v && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) msg = MSG.mail;
    else if (input.type === "tel" && v && String(v).replace(/\D/g, "").length < 10) msg = MSG.tel;
    fieldErr(input, msg);
    return !msg;
  }
  $$("input, select, textarea", form).forEach(function (i) {
    i.addEventListener("blur", function () { if (i.name !== "web") validate(i); });
    i.addEventListener("input", function () { if (i.getAttribute("aria-invalid") === "true") validate(i); });
    i.addEventListener("change", function () { if (i.getAttribute("aria-invalid") === "true") validate(i); });
  });

  function confetti(host) {
    if (reduce || !host.animate) return;
    var r = host.getBoundingClientRect(), cols = ["#19C3F7", "#2D68FA", "#FF7A1A", "#7A4DFF", "#35E08A", "#FFB020"];
    for (var i = 0; i < 28; i++) {
      var p = document.createElement("i"), a = Math.random() * Math.PI * 2, d = 80 + Math.random() * 150;
      p.style.cssText = "position:fixed;z-index:400;pointer-events:none;width:9px;height:9px;border-radius:" + (Math.random() > .5 ? "50%" : "2px") + ";background:" + cols[i % cols.length] + ";left:" + (r.left + r.width / 2) + "px;top:" + (r.top + r.height / 2) + "px";
      document.body.appendChild(p);
      p.animate([{ transform: "translate(0,0) rotate(0)", opacity: 1 }, { transform: "translate(" + Math.cos(a) * d + "px," + (Math.sin(a) * d - 60) + "px) rotate(" + (Math.random() * 540) + "deg)", opacity: 0 }], { duration: 900 + Math.random() * 500, easing: "cubic-bezier(.2,.7,.3,1)" }).onfinish = (function (el) { return function () { el.remove(); }; })(p);
    }
  }
  function saveLocal(rec) {
    try { var all = JSON.parse(localStorage.getItem("dw_leads") || "[]"); all.push(rec); localStorage.setItem("dw_leads", JSON.stringify(all)); return true; } catch (e) { return false; }
  }
  function newFolio() { return "DW-" + Date.now().toString(36).toUpperCase().slice(-6) + Math.random().toString(36).slice(2, 4).toUpperCase(); }

  /* Mensaje de WhatsApp: plantilla según el tipo de cliente (se edita en js/config.js) */
  function waMessage(d) {
    var tpls = CFG.plantillasWhatsApp || {};
    var tpl = tpls[d.tipoKey] || "Hola DoneWare Systems, soy {nombre}. Visité tu sitio web y me interesa {servicio}. {proyecto} Mis datos son: {empresa}, {telefono} y {correo}.";
    var proj = (d.mensaje || "").trim() || CFG.proyectoPorDefecto || "Quiero más información y recibir una cotización.";
    if (!/[.!?…]$/.test(proj)) proj += ".";
    return tpl.replace(/\{(\w+)\}/g, function (m, k) { return k === "proyecto" ? proj : (d[k] !== undefined ? d[k] : m); });
  }
  function waButton(d) {
    var a = document.createElement("a");
    a.className = "btn btn-wa"; a.target = "_blank"; a.rel = "noopener"; a.setAttribute("data-wa", "1"); a.href = waUrl(waMessage(d));
    a.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-wa"/></svg> Enviar también por WhatsApp';
    return a;
  }

  /* Envío a la bitácora (config.formEndpoint). Mismo origen: respuesta legible. Otro origen (Google Apps Script, etc.): "no-cors", solo se detectan fallos de red. */
  function sendLead(rec) {
    // Drive (Apps Script) si está configurado; si no, y solo en local, la bitácora CSV de serve.mjs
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

  function resetForm() {
    form.reset(); interes = ""; buildServices(""); paintTipo();
    $$("input, select, textarea", form).forEach(function (i) { fieldErr(i, ""); });
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var ok = true, first = null;
    $$("input:not([name=web]), select, textarea", form).forEach(function (i) { if (!validate(i)) { ok = false; if (!first) first = i; } });
    if (!ok) { play("error"); status.className = "form-status bad"; status.textContent = "Revisa los campos marcados."; if (first && !first.disabled) first.focus(); return; }
    var fd = new FormData(form), data = {};
    ["nombre", "empresa", "telefono", "correo", "servicio", "mensaje"].forEach(function (k) { data[k] = String(fd.get(k) || "").trim(); });
    data.tipoKey = tipoSel.value; data.tipo = tipoSel.options[tipoSel.selectedIndex].text;
    if (fd.get("web")) { submit.classList.add("done"); return; } // trampa para bots: se simula éxito sin enviar nada
    var rec = { folio: newFolio(), fecha: new Date().toISOString(), nombre: data.nombre, empresa: data.empresa, telefono: data.telefono, correo: data.correo, tipo: data.tipo, servicio: data.servicio, mensaje: data.mensaje, origen: location.href, web: "" };
    submit.classList.add("loading"); submit.disabled = true; status.className = "form-status"; status.textContent = "";

    sendLead(rec).then(function () {
      submit.classList.remove("loading"); submit.classList.add("done"); play("ok"); confetti(submit);
      status.className = "form-status ok"; status.innerHTML = "";
      var b = document.createElement("b"); b.textContent = "¡Gracias, " + data.nombre.split(" ")[0] + "! Recibimos tu solicitud.";
      var f = document.createElement("span"); f.className = "folio"; f.textContent = "Folio de seguimiento: " + rec.folio;
      var p = document.createElement("p"); p.textContent = "Te contactaremos pronto. Si quieres agilizar la atención, también puedes enviarnos tus datos por WhatsApp.";
      status.appendChild(b); status.appendChild(f); status.appendChild(p); status.appendChild(waButton(data));
      resetForm();
      setTimeout(function () { submit.classList.remove("done"); submit.disabled = false; }, 4000);
    }).catch(function () {
      saveLocal(rec); // respaldo en este navegador; el formulario conserva lo escrito para reintentar
      submit.classList.remove("loading"); submit.disabled = false; play("error");
      status.className = "form-status bad"; status.innerHTML = "";
      var m = document.createElement("span"); m.textContent = "No pudimos enviar tu solicitud en este momento. Puedes intentarlo de nuevo o enviarla por WhatsApp para que nos llegue de inmediato.";
      status.appendChild(m); status.appendChild(document.createElement("br")); status.appendChild(waButton(data));
    });
  });

  // pistas pequeñas
  var privacy = $("[data-privacy]"); if (privacy) privacy.addEventListener("click", function (e) { e.preventDefault(); });
  var fab = $(".fab");
  if (fab && !reduce) setTimeout(function () { fab.classList.add("hint"); setTimeout(function () { fab.classList.remove("hint"); }, 3600); }, 6000);
})();
