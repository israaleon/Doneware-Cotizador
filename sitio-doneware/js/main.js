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

  /* ---------- Idioma (ES / EN) ----------
     El HTML está escrito en español. El diccionario js/i18n.js trae las traducciones al inglés indexadas por el texto en español.
     · T("texto") devuelve la traducción si el idioma activo es inglés (para textos que genera este script).
     · Los textos fijos del HTML (nodos de texto y atributos alt / title / aria-label / placeholder) se traducen en applyLang().
     · Los elementos con data-en="…" cambian su HTML completo (títulos con partes de color, etc.).
     · data-i18n-skip excluye un elemento: sus textos los maneja este script con T(). */
  var DICT = (window.DW_I18N && window.DW_I18N.en) || {};
  var lang = store("dw_lang") === "en" ? "en" : "es";
  var langHooks = [];

  /* Contenido editado por el administrador (js/contenido.js, lo escribe el panel de administración local).
     es / en: texto original en español -> texto nuevo.  html: lo mismo para los títulos con partes de color.  images: ruta original -> ruta nueva. */
  var OV = window.DW_CONTENT || {};
  OV.es = OV.es || {}; OV.en = OV.en || {}; OV.html = OV.html || {}; OV.html.es = OV.html.es || {}; OV.html.en = OV.html.en || {}; OV.images = OV.images || {};
  function view(es, l) { var base = OV.es[es] || es; return l === "en" ? (OV.en[es] || DICT[es] || base) : base; }
  function T(es) { return view(es, lang); }
  function imgOv(p) { return OV.images[p] || p; }
  function onLang(fn) { langHooks.push(fn); }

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

  var soundBtns = $$(".sound-btn");
  function paintSound() {
    soundBtns.forEach(function (b) {
      b.setAttribute("aria-pressed", soundOn ? "true" : "false");
      b.setAttribute("aria-label", T(soundOn ? "Sonidos activados. Pulsa para silenciar" : "Sonidos silenciados. Pulsa para activar"));
    });
  }
  onLang(paintSound);
  soundBtns.forEach(function (b) {
    b.addEventListener("click", function () {
      soundOn = !soundOn; store("dw_sound", soundOn ? "1" : "0"); paintSound();
      if (soundOn) play("click");
    });
  });
  paintSound();

  /* Sonido + ondas al pulsar cualquier acción */
  var PRESS = ".btn, .fchip, .icon-btn, .seg button, .nl, .pcard, .link, .fab, .foot nav a, .soc, .pm-dots button, .lang button, .to-top";
  document.addEventListener("pointerdown", function (e) {
    var el = e.target.closest ? e.target.closest(PRESS) : null;
    if (!el || el.classList.contains("sound-btn") || el.disabled) return;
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

  var burger = $("#burger"), links = $("#navLinks"), wideNav = window.matchMedia("(min-width:1241px)");
  function paintBurger() { burger.setAttribute("aria-label", T(links.classList.contains("open") ? "Cerrar menú" : "Abrir menú")); }
  function setMenu(open) {
    links.classList.toggle("open", open);
    burger.setAttribute("aria-expanded", open ? "true" : "false");
    paintBurger();
    if (open) { play("open"); requestAnimationFrame(refreshGlass); }
  }
  onLang(paintBurger);
  burger.addEventListener("click", function () { setMenu(!links.classList.contains("open")); });
  document.addEventListener("click", function (e) { if (links.classList.contains("open") && !links.contains(e.target) && !burger.contains(e.target)) setMenu(false); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") setMenu(false); });
  // al pasar a escritorio (girar la tablet, cambiar el tamaño de la ventana) el menú móvil se reinicia
  function onWide(e) { if (e.matches && links.classList.contains("open")) setMenu(false); }
  if (wideNav.addEventListener) wideNav.addEventListener("change", onWide); else if (wideNav.addListener) wideNav.addListener(onWide);
  $$("a[href^='#']", links).forEach(function (a) { a.addEventListener("click", function () { setMenu(false); }); });

  /* Indicador de selección del menú (cristal líquido): una sola pieza que se desliza, se estira al moverse y deja un destello */
  var glass = $(".nl-glass", links), glassCur = null, glassTimer = 0;
  function moveGlass(el, snap) {
    if (!glass || !el || !el.offsetWidth) return;
    var first = !glass.classList.contains("ready");
    if (snap || first) glass.classList.add("snap");
    glass.style.width = el.offsetWidth + "px"; glass.style.height = el.offsetHeight + "px";
    glass.style.transform = "translate(" + el.offsetLeft + "px," + el.offsetTop + "px)";
    if (snap || first) { void glass.offsetWidth; glass.classList.remove("snap"); glass.classList.add("ready"); }
    else if (el !== glassCur && !reduce) {
      glass.classList.remove("go"); void glass.offsetWidth; glass.classList.add("go");
      clearTimeout(glassTimer); glassTimer = setTimeout(function () { glass.classList.remove("go"); }, 800);
    }
    glassCur = el;
  }
  function refreshGlass() { moveGlass($(".nl.active", links), true); }
  window.addEventListener("resize", refreshGlass);
  onLang(function () { requestAnimationFrame(refreshGlass); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(refreshGlass);

  // sección activa en el menú
  var navMap = {};
  $$(".nl[data-sec]").forEach(function (n) { navMap[n.dataset.sec] = n; });
  if ("IntersectionObserver" in window) {
    var secIO = new IntersectionObserver(function (es) {
      es.forEach(function (en) {
        if (!en.isIntersecting) return;
        $$(".nl.active").forEach(function (n) { n.classList.remove("active"); });
        var n = navMap[en.target.id]; if (n) { n.classList.add("active"); moveGlass(n); }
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
        if (en.isIntersecting && en.intersectionRatio >= 0.12) {
          if (!en.target.classList.contains("in")) {
            en.target.classList.add("in");
            $$("[data-count]", en.target).forEach(countUp);
            if (en.target.hasAttribute("data-count")) countUp(en.target);
          }
        } else if (!en.isIntersecting && !reduce) {
          en.target.classList.remove("in"); // fuera de pantalla (arriba o abajo): queda listo para animarse de nuevo al volver a entrar
        }
      });
    }, { threshold: [0, 0.12], rootMargin: "0px 0px -6% 0px" });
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
  // Las portadas de las tarjetas las maneja paintCovers(): foto 1 si existe (con el reemplazo del administrador, si lo hay) o la ilustración de respaldo
  function paintCovers() {
    PROJECTS.forEach(function (p, i) {
      var card = cards.filter(function (c) { return +c.dataset.i === i; })[0], cover = card && $("img", card);
      if (cover) cover.setAttribute("src", imgOv(p.fotosOrig && p.fotosOrig.length ? p.fotosOrig[0] : "assets/img/" + p.img + ".svg"));
    });
  }
  PROJECTS.forEach(function (p) {
    p.slug = CLAVES[p.img]; p.fotosOrig = []; // rutas ORIGINALES de las fotos que existen; imgOv() les aplica los reemplazos
    if (!CFG.fotosPortafolio) return; // sin fotos subidas: no se buscan (evita peticiones 404)
    var found = [], pending = FOTOS_MAX;
    for (var k = 1; k <= FOTOS_MAX; k++) (function (k) {
      var path = FOTOS_DIR + p.slug + "-" + k + ".jpg", im = new Image();
      im.onload = function () { found[k - 1] = path; done(); };
      im.onerror = function () { done(); };
      im.src = imgOv(path);
    })(k);
    function done() {
      if (--pending) return;
      p.fotosOrig = found.filter(Boolean);
      paintCovers();
    }
  });
  paintCovers();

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
    var srcs = (p.fotosOrig.length ? p.fotosOrig : ["assets/img/" + p.img + ".svg"]).map(imgOv);
    gSlides.innerHTML = ""; gDots.innerHTML = ""; gal.n = srcs.length;
    srcs.forEach(function (s, k) {
      var im = new Image(); im.src = s; im.alt = T(p.t) + " — " + T("imagen") + " " + (k + 1) + " / " + srcs.length; im.decoding = "async";
      gSlides.appendChild(im);
      if (srcs.length > 1) {
        var b = document.createElement("button"); b.type = "button"; b.setAttribute("aria-label", T("Ver imagen") + " " + (k + 1));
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
      $("#pmTag").textContent = T(p.tag); $("#pmTitle").textContent = T(p.t); $("#pmText").textContent = T(p.d);
      var ul = $("#pmRes"); ul.innerHTML = ""; p.r.forEach(function (x) { var li = document.createElement("li"); li.textContent = T(x); ul.appendChild(li); });
      // «Cotizar algo así» lleva al formulario con el interés y un mensaje inicial (ver sección Formulario)
      $("#pmQuote").setAttribute("data-interes", c.dataset.cat || "");
      $("#pmQuote").setAttribute("data-mensaje", lang === "en" ? "I am interested in a project similar to “" + T(p.t) + "”." : "Me interesa un proyecto similar a «" + p.t + "».");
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

  // Los valores guardados en la bitácora van SIEMPRE en español (el idioma de la página solo cambia lo que se ve)
  var TIPOS = { empresa: "Empresa privada", gobierno: "Gobierno federal", residencial: "Residencial / hogar" };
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
  var PLACEHOLDER_DEF = "Nombre de tu empresa, dependencia o «Particular»";

  function buildServices(tipo, keep, keepFirst) {
    servSel.innerHTML = "";
    var first = document.createElement("option"); first.value = "";
    if (!tipo || !SERVICIOS[tipo]) { first.textContent = T("Primero elige el tipo de cliente"); servSel.appendChild(first); servSel.disabled = true; return; }
    first.textContent = T("Selecciona…"); servSel.appendChild(first);
    SERVICIOS[tipo].forEach(function (s) { var o = document.createElement("option"); o.value = s; o.textContent = T(s); servSel.appendChild(o); });
    servSel.disabled = false;
    var want = keepFirst ? keep : ((INTERES[tipo] || {})[interes] || keep);
    if (want && SERVICIOS[tipo].indexOf(want) > -1) servSel.value = want;
  }
  function paintTipo() { empInput.placeholder = T(PLACEHOLDER[tipoSel.value] || PLACEHOLDER_DEF); }
  tipoSel.addEventListener("change", function () { buildServices(tipoSel.value, servSel.value); paintTipo(); fieldErr(servSel, ""); });

  /* Todos los botones «Cotizar» llevan aquí: preseleccionan lo que ya se sabe y resaltan el formulario */
  $$("[data-quote]").forEach(function (a) {
    a.addEventListener("click", function (e) {
      e.preventDefault();   // se controla el desplazamiento: va al formulario mismo, no al inicio de la sección de contacto
      interes = a.getAttribute("data-interes") || "";
      var tp = a.getAttribute("data-tipo");
      if (tp && SERVICIOS[tp]) tipoSel.value = tp;
      buildServices(tipoSel.value, servSel.value); paintTipo();
      var m = a.getAttribute("data-mensaje");
      if (m && !msgBox.value.trim()) msgBox.value = m;
      if (modal && modal.open) modal.close();
      form.classList.remove("flash"); void form.offsetWidth; form.classList.add("flash");
      form.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });   // el margen superior lo da scroll-margin-top del formulario
      // en pantallas táctiles / chicas no se enfoca ningún campo: abriría el teclado y movería la vista del formulario
      var chico = window.matchMedia("(pointer: coarse), (max-width: 900px)").matches;
      if (!chico) setTimeout(function () {
        var f = $$("input:not([name=web]):not([type=checkbox]), select:not(:disabled), textarea", form).filter(function (i) { return !i.value.trim(); })[0];
        if (f) { try { f.focus({ preventScroll: true }); } catch (err) {} }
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
    fieldErr(input, msg ? T(msg) : "");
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
  // Versiones anteriores guardaban aquí una copia de las solicitudes que fallaban y nunca la borraban: se elimina si existe.
  try { localStorage.removeItem("dw_leads"); } catch (e) {}
  var pendingFolio = "";
  function newFolio() { return "DW-" + Date.now().toString(36).toUpperCase().slice(-6) + Math.random().toString(36).slice(2, 4).toUpperCase(); }

  /* Mensaje de WhatsApp: plantilla según el tipo de cliente e idioma (se editan en js/config.js) */
  function waMessage(d) {
    var en = lang === "en";
    var tpls = (en ? CFG.plantillasWhatsAppEn : CFG.plantillasWhatsApp) || {};
    var tpl = tpls[d.tipoKey] || (en
      ? "Hello DoneWare Systems, my name is {nombre}. I visited your website and I am interested in {servicio}. {proyecto} My details are: {empresa}, {telefono} and {correo}."
      : "Hola DoneWare Systems, soy {nombre}. Visité tu sitio web y me interesa {servicio}. {proyecto} Mis datos son: {empresa}, {telefono} y {correo}.");
    var proj = (d.mensaje || "").trim() || (en ? CFG.proyectoPorDefectoEn : CFG.proyectoPorDefecto) || (en ? "I would like more information and a quote." : "Quiero más información y recibir una cotización.");
    if (!/[.!?…]$/.test(proj)) proj += ".";
    var view = { nombre: d.nombre, servicio: T(d.servicio), empresa: d.empresa, telefono: d.telefono, correo: d.correo };
    return tpl.replace(/\{(\w+)\}/g, function (m, k) { return k === "proyecto" ? proj : (view[k] !== undefined ? view[k] : m); });
  }
  function waButton(d) {
    var a = document.createElement("a");
    a.className = "btn btn-wa"; a.target = "_blank"; a.rel = "noopener"; a.setAttribute("data-wa", "1"); a.href = waUrl(waMessage(d));
    a.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-wa"/></svg> ';
    a.appendChild(document.createTextNode(T("Enviar también por WhatsApp")));
    return a;
  }

  /* Estado del formulario (se vuelve a dibujar si cambia el idioma) */
  var lastStatus = null; // { kind: "check" | "ok" | "fail", data, folio, recibido }
  function fmtFecha(iso) { var d = new Date(iso); if (isNaN(d)) return ""; try { return d.toLocaleString(lang === "en" ? "en-US" : "es-MX", { dateStyle: "medium", timeStyle: "short" }); } catch (e) { return d.toLocaleString(); } }
  function renderStatus() {
    status.innerHTML = "";
    if (!lastStatus) { status.className = "form-status"; return; }
    if (lastStatus.kind === "check") { status.className = "form-status bad"; status.textContent = T("Revisa los campos marcados."); return; }
    var d = lastStatus.data;
    if (lastStatus.kind === "ok") {
      status.className = "form-status ok";
      var b = document.createElement("b"); b.textContent = T("¡Gracias,") + " " + d.nombre.split(" ")[0] + "! " + T("Recibimos tu solicitud.");
      var f = document.createElement("span"); f.className = "folio"; f.textContent = T("Folio de seguimiento:") + " " + lastStatus.folio + (lastStatus.recibido ? " · " + T("Recibida el") + " " + fmtFecha(lastStatus.recibido) : "");
      var p = document.createElement("p"); p.textContent = T("Te contactaremos pronto. Si quieres agilizar la atención, también puedes enviarnos tus datos por WhatsApp.");
      status.appendChild(b); status.appendChild(f); status.appendChild(p); status.appendChild(waButton(d));
    } else {
      status.className = "form-status bad";
      var m = document.createElement("span"); m.textContent = T("No pudimos confirmar que tu solicitud se registró. Puedes intentarlo de nuevo (no se duplicará si ya se había registrado) o enviarla por WhatsApp para que nos llegue de inmediato.");
      status.appendChild(m); status.appendChild(document.createElement("br")); status.appendChild(waButton(d));
    }
  }
  onLang(function () {
    paintTipo();
    buildServicesKeep();
    $$("[aria-invalid=true]", form).forEach(validate);
    renderStatus();
  });
  function buildServicesKeep() { buildServices(tipoSel.value, servSel.value, true); }

  /* Envío a la bitácora. Devuelve la respuesta del backend ({ok, folio, recibido}); solo se muestra éxito si ok === true.
     En localhost se usa el servidor local (config.formEndpointLocal): las pruebas nunca llegan al sistema de producción. */
  function sendLead(rec) {
    var local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    var ep = local ? CFG.formEndpointLocal : CFG.formEndpoint;
    if (!ep) return Promise.reject(new Error("sin formEndpoint"));
    var same = false; try { same = new URL(ep, location.href).origin === location.origin; } catch (e) {}
    var ctl = window.AbortController ? new AbortController() : null, timer = ctl ? setTimeout(function () { ctl.abort(); }, 20000) : 0;
    var opts = { method: "POST", body: JSON.stringify(rec), signal: ctl ? ctl.signal : undefined };
    opts.headers = { "Content-Type": same ? "application/json" : "text/plain;charset=utf-8" };   // text/plain: petición simple, sin preflight (Apps Script)
    return fetch(ep, opts).then(function (r) {
      clearTimeout(timer);
      return r.json().catch(function () { return { ok: false, error: "respuesta_ilegible" }; });
    }, function (e) { clearTimeout(timer); throw e; });
  }

  function resetForm() {
    form.reset(); interes = ""; buildServices(""); paintTipo();
    $$("input, select, textarea", form).forEach(function (i) { fieldErr(i, ""); });
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var ok = true, first = null;
    $$("input:not([name=web]), select, textarea", form).forEach(function (i) { if (!validate(i)) { ok = false; if (!first) first = i; } });
    if (!ok) { play("error"); lastStatus = { kind: "check" }; renderStatus(); if (first && !first.disabled) first.focus(); return; }
    var fd = new FormData(form), data = {};
    ["nombre", "empresa", "telefono", "correo", "servicio", "mensaje"].forEach(function (k) { data[k] = String(fd.get(k) || "").trim(); });
    data.tipoKey = tipoSel.value; data.tipo = TIPOS[tipoSel.value] || "";
    if (fd.get("web")) { submit.classList.add("done"); return; } // trampa para bots: se simula éxito sin enviar nada
    // los datos van en español; si el cliente usó la página en inglés se indica en «origen» para responderle en su idioma
    if (!pendingFolio) pendingFolio = newFolio();   // el mismo folio en los reintentos: el backend no duplica la solicitud
    var rec = { folio: pendingFolio, acepto: fd.get("acepto") === "on", avisoVersion: CFG.avisoVersion || "", fecha: new Date().toISOString(), nombre: data.nombre, empresa: data.empresa, telefono: data.telefono, correo: data.correo, tipo: data.tipo, servicio: data.servicio, mensaje: data.mensaje, origen: location.href + (lang === "en" ? " [EN]" : ""), web: "" };
    submit.classList.add("loading"); submit.disabled = true; lastStatus = null; renderStatus();

    sendLead(rec).then(function (resp) {
      if (!resp || resp.ok !== true) throw new Error((resp && resp.error) || "rechazado");
      pendingFolio = "";
      submit.classList.remove("loading"); submit.classList.add("done"); play("ok"); confetti(submit);
      lastStatus = { kind: "ok", data: data, folio: resp.folio || rec.folio, recibido: resp.recibido }; renderStatus();
      resetForm();
      setTimeout(function () { submit.classList.remove("done"); submit.disabled = false; }, 4000);
    }).catch(function () {
      // sin respaldo en el navegador: el formulario conserva lo escrito para reintentar
      submit.classList.remove("loading"); submit.disabled = false; play("error");
      lastStatus = { kind: "fail", data: data }; renderStatus();
    });
  });

  /* ---------- Tema claro / oscuro ----------
     Al cargar se usa la preferencia guardada o, si no hay, la del navegador. El botón alterna y recuerda la elección. */
  var rootEl = document.documentElement, sysLight = window.matchMedia("(prefers-color-scheme: light)");
  function curTheme() { return rootEl.getAttribute("data-theme") === "light" ? "light" : "dark"; }
  function paintTheme() {
    var light = curTheme() === "light", label = T(light ? "Cambiar a modo oscuro" : "Cambiar a modo claro");
    $$(".theme-btn").forEach(function (b) { b.setAttribute("aria-label", label); b.setAttribute("title", label); });
    $$("meta[name=theme-color]").forEach(function (m) { m.removeAttribute("media"); m.setAttribute("content", light ? "#F4F6FA" : "#0E1116"); });
  }
  function setTheme(th, persist) { rootEl.setAttribute("data-theme", th); if (persist) store("dw_theme", th); paintTheme(); }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest(".theme-btn");
    if (b) setTheme(curTheme() === "light" ? "dark" : "light", true);
  });
  var onSys = function () { if (!store("dw_theme")) setTheme(sysLight.matches ? "light" : "dark", false); };
  if (sysLight.addEventListener) sysLight.addEventListener("change", onSys); else if (sysLight.addListener) sysLight.addListener(onSys);
  onLang(paintTheme);

  /* ---------- Idioma: recoger textos fijos, aplicar y cambiar ---------- */
  var textRecs = [], attrRecs = [], htmlRecs = [];
  (function collectI18n() {
    var skip = "svg,[data-i18n-skip],[data-en]";
    var w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        var p = n.parentElement;
        if (!p || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(p.tagName) || p.closest(skip) || !n.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var n;
    while ((n = w.nextNode())) { var es = n.nodeValue; textRecs.push({ n: n, es: es, key: es.replace(/\s+/g, " ").trim(), lead: es.match(/^\s*/)[0], trail: es.match(/\s*$/)[0] }); }
    $$("[alt],[title],[aria-label],[placeholder]").forEach(function (el) {
      if (el.closest("svg,[data-i18n-skip]")) return;
      ["alt", "title", "aria-label", "placeholder"].forEach(function (a) { if (el.hasAttribute(a)) attrRecs.push({ el: el, a: a, es: el.getAttribute(a) }); });
    });
    $$("[data-en]").forEach(function (el) { var h = el.innerHTML; htmlRecs.push({ el: el, es: h, key: h.replace(/\s+/g, " ").trim(), en: el.getAttribute("data-en") }); });
  })();
  var META = [
    { sel: "meta[name=description]", attr: "content" }, { sel: "meta[property='og:title']", attr: "content" }, { sel: "meta[property='og:description']", attr: "content" }
  ].map(function (m) { var el = $(m.sel); return el ? { el: el, attr: m.attr, es: el.getAttribute(m.attr) } : null; }).filter(Boolean);
  var TITLE_ES = document.title;

  function applyLang() {
    var en = lang === "en";
    textRecs.forEach(function (r) { var tr = view(r.key, lang); r.n.nodeValue = tr !== r.key ? r.lead + tr + r.trail : r.es; });
    attrRecs.forEach(function (r) { r.el.setAttribute(r.a, view(r.es, lang)); });
    htmlRecs.forEach(function (r) { r.el.innerHTML = en ? (OV.html.en[r.key] || r.en) : (OV.html.es[r.key] || r.es); });
    META.forEach(function (r) { r.el.setAttribute(r.attr, view(r.es, lang)); });
    document.title = view(TITLE_ES, lang);
    applyImages();
    $$("[data-wa]").forEach(function (a) { var m = a.getAttribute("data-wa"); if (m && m !== "1") a.href = waUrl(T(m)); });
    rootEl.lang = en ? "en" : "es-MX"; rootEl.setAttribute("data-lang", lang);
    $$("[data-lang]").forEach(function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-lang") === lang ? "true" : "false"); });
    langHooks.forEach(function (fn) { fn(); });
    window.dispatchEvent(new Event("resize")); // el texto cambia de ancho: recalcula la píldora de pestañas, etc.
  }
  // Imágenes fijas del HTML: se aplica el reemplazo del administrador (las portadas del portafolio las maneja paintCovers)
  function applyImages() {
    $$("img[src]").forEach(function (im) {
      if (im.closest(".pcard,#pmSlides")) return;
      if (!im.__src0) im.__src0 = im.getAttribute("src");
      im.setAttribute("src", imgOv(im.__src0));
    });
    paintCovers();
  }
  function setLang(l) { if (l !== "es" && l !== "en") return; lang = l; store("dw_lang", l); applyLang(); }
  // Interfaz de solo lectura para el panel de administración local (el panel NO existe en el sitio publicado)
  window.DW_SITE = { ov: OV, dict: DICT, texts: textRecs, attrs: attrRecs, htmls: htmlRecs, refresh: function () { applyLang(); }, lang: function () { return lang; }, setLang: setLang };
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-lang]");
    if (b && b.getAttribute("data-lang") !== lang) setLang(b.getAttribute("data-lang"));
  });

  // pistas pequeñas
  var fab = $(".fab");
  if (fab && !reduce) setTimeout(function () { fab.classList.add("hint"); setTimeout(function () { fab.classList.remove("hint"); }, 3600); }, 6000);

  paintTheme();
  applyLang();

  /* ---------- Logo del menú ----------
     · Al pasar el mouse resalta con suavidad la zona alrededor del puntero (resplandor limitado a la forma del logo).
     · Cada 20 s (y al hacer clic en el logo): el círculo azul de detrás del puntero desaparece y reaparece con fluidez, como una
       selección; al terminar se produce el efecto de clic. Después las letras cambian 1.5 s a «It's Done» y regresan.
     Funciona con cualquier imagen de logo (también la que reemplaces desde el panel): detecta solo dónde termina el círculo,
     dónde empiezan las letras y cuál es el disco azul del centro. */
  (function logoFx() {
    var box = $(".dwlogo"); if (!box) return;
    var INTERVALO = 20000, ESPERA = 1500, running = false, gx = 50, gy = 50, tx = 50, ty = 50, raf = 0, fx = [];

    function mk(cls, html) { var d = document.createElement("div"); d.className = cls; if (html) d.innerHTML = html; return d; }
    $$(".dwlogo-img", box).forEach(function (img) {
      var variante = img.classList.contains("lg-light") ? "lg-light" : "lg-dark";
      var glow = mk("dwl-glow " + variante), stage = mk("dwl-stage " + variante);
      glow.setAttribute("aria-hidden", "true"); stage.setAttribute("aria-hidden", "true");
      stage.innerHTML = '<div class="dwl-markbox"><div class="dwl-ring"></div><div class="dwl-ring"></div><div class="dwl-ring"></div><div class="dwl-d"></div><div class="dwl-sprite dwl-a"></div><div class="dwl-sprite dwl-c"></div></div>' +
        '<div class="dwl-textbox"><div class="dwl-sprite"></div></div><div class="dwl-its"><span class="dwl-its-in"><span class="it">It’s</span>&nbsp;<span class="dn">Done</span></span></div>';
      img.parentNode.appendChild(glow); img.parentNode.appendChild(stage);
      fx.push({ img: img, glow: glow, stage: stage, mark: $(".dwl-markbox", stage), text: $(".dwl-textbox", stage), its: $(".dwl-its", stage), itsIn: $(".dwl-its-in", stage),
        a: $(".dwl-a", stage), d: $(".dwl-d", stage), c: $(".dwl-c", stage), rings: $$(".dwl-ring", stage), textSprite: $(".dwl-textbox .dwl-sprite", stage), geo: null });
    });

    /* ----- análisis del logo: hueco círculo/letras y disco azul del centro ----- */
    function analizar(f, listo) {
      var img = f.img;
      function run() {
        var geo = { split: 0.25, disc: null };
        try {
          // 1) dónde termina el círculo: la columna más «vacía» entre el 15 % y el 42 % del ancho
          var w = 600, h = Math.max(1, Math.round(600 * img.naturalHeight / img.naturalWidth)), c = document.createElement("canvas");
          c.width = w; c.height = h; var cx = c.getContext("2d", { willReadFrequently: true }); cx.drawImage(img, 0, 0, w, h);
          var d = cx.getImageData(0, 0, w, h).data, cols = [], x, y, lo = Math.round(w * 0.15), hi = Math.round(w * 0.42);
          for (x = lo; x < hi; x++) { var n = 0; for (y = 0; y < h; y++) if (d[(y * w + x) * 4 + 3] > 40) n++; cols.push(n); }
          var min = Math.min.apply(null, cols), umbral = Math.max(min, Math.round(h * 0.01)), best = -1, bestLen = 0, runStart = -1;
          for (var i = 0; i <= cols.length; i++) {
            var vacio = i < cols.length && cols[i] <= umbral;
            if (vacio && runStart < 0) runStart = i;
            if (!vacio && runStart >= 0) { if (i - runStart > bestLen) { bestLen = i - runStart; best = runStart + (i - runStart) / 2; } runStart = -1; }
          }
          geo.split = (lo + (best >= 0 ? best : cols.indexOf(min))) / w;
          geo.disc = analizarDisco(img, geo.split);
        } catch (e) { /* imagen no legible: se usa 25 % y sin efecto de disco */ }
        listo(geo);
      }
      if (img.complete && img.naturalWidth) run(); else img.addEventListener("load", run, { once: true });
    }
    // 2) el disco azul de detrás del puntero: centro, radio, degradado y una capa solo con el puntero
    function analizarDisco(img, split) {
      var W = img.naturalWidth, H = img.naturalHeight, mw = Math.max(8, Math.round(split * W));
      var c = document.createElement("canvas"); c.width = mw; c.height = H;
      var cx = c.getContext("2d", { willReadFrequently: true }); cx.drawImage(img, 0, 0, mw, H, 0, 0, mw, H);
      var id = cx.getImageData(0, 0, mw, H), d = id.data, i, x, y;
      var x0 = mw, x1 = 0, y0 = H, y1 = 0;
      for (y = 0; y < H; y++) for (x = 0; x < mw; x++) if (d[(y * mw + x) * 4 + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      var ccx = (x0 + x1) / 2, ccy = (y0 + y1) / 2;
      function px(xx, yy) { var j = (Math.round(yy) * mw + Math.round(xx)) * 4; return [d[j], d[j + 1], d[j + 2], d[j + 3]]; }
      function azul(p) { return p[3] > 200 && p[2] > 140 && (p[2] - p[0]) > 50; }
      // radio del disco con rayos hacia arriba y a la izquierda (el puntero queda abajo a la derecha)
      var rs = [], pts = [], ang;
      for (ang = 95; ang <= 200; ang += 7) {
        var t = ang * Math.PI / 180, dx = Math.cos(t), dy = -Math.sin(t), seen = false, miss = 0, rr, found = 0;
        for (rr = 1; rr < Math.min(mw, H) / 2; rr++) {
          if (azul(px(ccx + dx * rr, ccy + dy * rr))) { seen = true; miss = 0; } else if (seen) { if (++miss >= 2) { found = rr - 2; break; } }
        }
        if (found > 0) { rs.push(found); pts.push([ccx + dx * found, ccy + dy * found]); }
      }
      if (rs.length < 6) return null;
      rs.sort(function (a, b) { return a - b; });
      var r = rs[Math.floor(rs.length / 2)];
      if (r < mw * 0.08 || r > mw * 0.45) return null;
      // ajuste de círculo por mínimos cuadrados (Kåsa) a los puntos del borde: centro y radio exactos del disco
      (function () {
        var n = pts.length, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sz = 0, sxz = 0, syz = 0, k;
        for (k = 0; k < n; k++) { var X = pts[k][0], Y = pts[k][1], Z = X * X + Y * Y; sx += X; sy += Y; sxx += X * X; syy += Y * Y; sxy += X * Y; sz += Z; sxz += X * Z; syz += Y * Z; }
        function det(a, b, c, d2, e, f2, g, h2, i2) { return a * (e * i2 - f2 * h2) - b * (d2 * i2 - f2 * g) + c * (d2 * h2 - e * g); }
        var D = det(sxx, sxy, sx, sxy, syy, sy, sx, sy, n);
        if (Math.abs(D) < 1e-6) return;
        var A = det(sxz, sxy, sx, syz, syy, sy, sz, sy, n) / D, B = det(sxx, sxz, sx, sxy, syz, sy, sx, sz, n) / D, C = det(sxx, sxy, sxz, sxy, syy, syz, sx, sy, sz) / D;
        var fx = A / 2, fy = B / 2, fr = Math.sqrt(Math.max(0, C + fx * fx + fy * fy));
        if (Math.abs(fr - r) < r * 0.25 && Math.hypot(fx - ccx, fy - ccy) < r * 0.5) { ccx = fx; ccy = fy; r = fr; }
      })();
      function muestra(deg) {
        var t = deg * Math.PI / 180, mx = ccx + Math.cos(t) * r * 0.6, my = ccy - Math.sin(t) * r * 0.6, R = 0, G = 0, B = 0, k = 0, ox, oy;
        for (oy = -2; oy <= 2; oy++) for (ox = -2; ox <= 2; ox++) { var p = px(mx + ox, my + oy); R += p[0]; G += p[1]; B += p[2]; k++; }
        return "rgb(" + Math.round(R / k) + "," + Math.round(G / k) + "," + Math.round(B / k) + ")";
      }
      // capa del puntero: todo lo que NO es azul dentro del disco (relleno y contorno del puntero)
      var rc = r + Math.max(5, Math.round(mw * 0.016)), out = cx.createImageData(mw, H), o = out.data, r2 = rc * rc;
      for (y = Math.max(0, Math.floor(ccy - rc - 2)); y < Math.min(H, Math.ceil(ccy + rc + 2)); y++) {
        for (x = Math.max(0, Math.floor(ccx - rc - 2)); x < Math.min(mw, Math.ceil(ccx + rc + 2)); x++) {
          if ((x - ccx) * (x - ccx) + (y - ccy) * (y - ccy) > r2) continue;
          i = (y * mw + x) * 4;
          var blue = Math.max(0, Math.min(1, ((d[i + 2] - d[i]) - 40) / 60)) * Math.max(0, Math.min(1, (d[i + 2] - 100) / 60));
          o[i] = d[i]; o[i + 1] = d[i + 1]; o[i + 2] = d[i + 2]; o[i + 3] = Math.round(d[i + 3] * (1 - blue));
        }
      }
      var oc = document.createElement("canvas"); oc.width = mw; oc.height = H; oc.getContext("2d").putImageData(out, 0, 0);
      return { cx: ccx / mw, cy: ccy / H, r: r / mw, margen: (rc - 1) / mw, R: Math.max(x1 - x0, y1 - y0) / 2 / mw, hi: muestra(45), lo: muestra(215), cursor: oc.toDataURL("image/png") };
    }

    function sincronizar() {
      fx.forEach(function (f) {
        var src = imgOv(f.img.__src0 || f.img.getAttribute("src")), url = 'url("' + src + '")';
        // la variable CSS se resuelve respecto a css/styles.css, así que necesita la dirección completa
        f.glow.style.setProperty("--dwl-src", 'url("' + new URL(src, location.href).href + '")');
        if (f.src === src && f.geo) return;
        f.src = src; f.geo = null;
        analizar(f, function (geo) {
          f.geo = geo; var s = geo.split * 100;
          f.mark.style.width = s + "%"; f.text.style.width = (100 - s) + "%"; f.its.style.width = (100 - s) + "%";
          f.a.style.backgroundImage = url; f.a.style.backgroundSize = (10000 / s) + "% 100%";
          f.textSprite.style.backgroundImage = url; f.textSprite.style.backgroundSize = (10000 / (100 - s)) + "% 100%";
          f.mark.classList.toggle("sin-disco", !geo.disc);
          if (geo.disc) {
            f.c.style.backgroundImage = 'url("' + geo.disc.cursor + '")'; f.c.style.backgroundSize = "100% 100%";
            f.d.style.background = "linear-gradient(to bottom left," + geo.disc.hi + "," + geo.disc.lo + ")";
          }
          f.its.classList.toggle("stroke", /contorno\.png$/.test(src)); // el logo original lleva contorno oscuro
          f.its.style.setProperty("--dwl-fg", f.img.classList.contains("lg-light") ? "#0E1116" : "#fff");
        });
      });
    }
    function visible() { return fx.filter(function (f) { return getComputedStyle(f.img).display !== "none"; })[0]; }

    /* resplandor al pasar el mouse (solo con mouse; sigue al puntero con suavidad) */
    function ciclo() {
      gx += (tx - gx) * 0.16; gy += (ty - gy) * 0.16;
      fx.forEach(function (f) { f.glow.style.setProperty("--gx", gx.toFixed(2) + "%"); f.glow.style.setProperty("--gy", gy.toFixed(2) + "%"); });
      raf = (Math.abs(tx - gx) + Math.abs(ty - gy) > 0.05) ? requestAnimationFrame(ciclo) : 0;
    }
    function mover(e) {
      var f = visible(); if (!f) return;
      var r = f.img.getBoundingClientRect();
      tx = (e.clientX - r.left) / r.width * 100; ty = (e.clientY - r.top) / r.height * 100;
      fx.forEach(function (g) { g.glow.style.setProperty("--dwl-r", (r.height * 0.95).toFixed(0) + "px"); });
      if (!raf) raf = requestAnimationFrame(ciclo);
    }
    box.addEventListener("pointerenter", function (e) { if (e.pointerType !== "mouse" || running) return; var f = visible(); if (f) { var r = f.img.getBoundingClientRect(); gx = tx = (e.clientX - r.left) / r.width * 100; gy = ty = (e.clientY - r.top) / r.height * 100; } box.classList.add("hover"); mover(e); });
    box.addEventListener("pointermove", function (e) { if (e.pointerType === "mouse") mover(e); });
    box.addEventListener("pointerleave", function () { box.classList.remove("hover"); });

    /* ----- secuencia ----- */
    // fill:"forwards" (sin relleno hacia atrás): cada animación solo actúa desde que empieza; antes, el elemento conserva su estilo normal
    function ev(el, frames, opts) { return el.animate(frames, Object.assign({ fill: "forwards" }, opts)); }
    function reproducir() {
      if (running || reduce || document.hidden) return;
      var f = visible(); if (!f || !f.geo) return;
      running = true; box.classList.remove("hover");
      var H = f.img.getBoundingClientRect().height, anims = [], disc = f.geo.disc;

      // «It's Done» nunca más grande que las letras del logo: altura máxima = la del texto original y ancho dentro de su caja
      f.its.style.fontSize = (H * 0.7).toFixed(1) + "px";
      var disp = f.text.offsetWidth * 0.94, ancho = f.itsIn.getBoundingClientRect().width;
      if (ancho > disp) f.its.style.fontSize = (H * 0.7 * disp / ancho).toFixed(1) + "px";

      // posición del disco azul (en píxeles de la caja del círculo)
      var mx = 0, my = 0, mr = 0;
      if (disc) {
        var bw = f.mark.offsetWidth, bh = f.mark.offsetHeight;
        mx = disc.cx * bw; my = disc.cy * bh; mr = disc.r * bw;
        var rh = disc.margen * bw;                                              // hueco = disco + franja de borde suavizado
        var hole = "radial-gradient(circle at " + mx.toFixed(2) + "px " + my.toFixed(2) + "px, transparent 0, transparent " + rh.toFixed(2) + "px, #000 " + (rh + 0.4).toFixed(2) + "px)";
        f.a.style.webkitMaskImage = hole; f.a.style.maskImage = hole;       // el anillo conserva su hueco donde va el disco
        f.d.style.left = (mx - rh) + "px"; f.d.style.top = (my - rh) + "px"; f.d.style.width = (rh * 2) + "px"; f.d.style.height = (rh * 2) + "px";
        f.rings.forEach(function (rg) { rg.style.left = (mx - mr) + "px"; rg.style.top = (my - mr) + "px"; rg.style.width = (mr * 2) + "px"; rg.style.height = (mr * 2) + "px"; });
      }
      // el escenario sustituye a la imagen con un fundido corto (así no se nota ninguna diferencia)
      f.stage.style.opacity = "0"; f.stage.classList.add("on");
      anims.push(ev(f.stage, [{ opacity: 0 }, { opacity: 1 }], { duration: 140 }));
      f.img.style.transition = "opacity .14s"; f.img.style.opacity = "0";

      var easeOut = "cubic-bezier(.2,.8,.2,1)", T0 = 160, tClick;
      // 1) el disco azul desaparece y el puntero queda solo
      if (disc) {
        anims.push(ev(f.d, [{ transform: "scale(1)" }, { transform: "scale(0)" }], { duration: 300, delay: T0, easing: "cubic-bezier(.5,0,.9,.4)" }));
        tClick = T0 + 300 + 140;
      } else tClick = T0 + 300;

      // 2) EN EL MISMO INSTANTE (tClick): reaparece el disco, efecto de clic con ondas suaves y aparece «It's Done»
      if (disc) anims.push(ev(f.d, [{ transform: "scale(0)" }, { transform: "scale(1)" }], { duration: 620, delay: tClick, easing: "cubic-bezier(.22,.9,.28,1)" }));
      anims.push(ev(f.mark, [{ transform: "scale(1)" }, { transform: "scale(.93)", offset: 0.3 }, { transform: "scale(1.03)", offset: 0.66 }, { transform: "scale(1)" }], { duration: 560, delay: tClick, easing: "cubic-bezier(.3,1.3,.5,1)" }));
      // ondas (ripples): salen del centro del disco, se agrandan hasta pasar el borde del círculo y se desvanecen
      var escalaOnda = disc ? Math.min(5.5, Math.max(2.4, disc.R * 1.5 / disc.r)) : 2.4;
      f.rings.forEach(function (rg, i) {
        anims.push(ev(rg, [{ opacity: 0, transform: "scale(1)" }, { opacity: 0.6 - i * 0.1, transform: "scale(" + (1.3).toFixed(2) + ")", offset: 0.16 }, { opacity: 0, transform: "scale(" + escalaOnda.toFixed(2) + ")" }], { duration: 1200, delay: tClick + i * 150, easing: "cubic-bezier(.2,.6,.3,1)" }));
      });
      var cambia = tClick;
      anims.push(ev(f.text, [{ opacity: 1, filter: "blur(0px)", transform: "translateY(0)" }, { opacity: 0, filter: "blur(8px)", transform: "translateY(-8%)" }], { duration: 480, delay: cambia, easing: "ease-in" }));
      anims.push(ev(f.its, [{ opacity: 0, filter: "blur(8px)", transform: "translateY(12%) scale(.94)" }, { opacity: 1, filter: "blur(0px)", transform: "translateY(0) scale(1)" }], { duration: 620, delay: cambia + 70, easing: easeOut }));
      // 3) «It's Done» se queda 1.5 s y las letras originales regresan
      var vuelve = cambia + 70 + 620 + ESPERA;
      anims.push(ev(f.its, [{ opacity: 1, filter: "blur(0px)", transform: "translateY(0) scale(1)" }, { opacity: 0, filter: "blur(8px)", transform: "translateY(-10%) scale(1.04)" }], { duration: 520, delay: vuelve, easing: "ease-in" }));
      anims.push(ev(f.text, [{ opacity: 0, filter: "blur(8px)", transform: "translateY(8%)" }, { opacity: 1, filter: "blur(0px)", transform: "translateY(0)" }], { duration: 680, delay: vuelve + 130, easing: easeOut }));
      var fin = vuelve + 130 + 680;
      // regreso a la imagen original con otro fundido corto
      anims.push(ev(f.stage, [{ opacity: 1 }, { opacity: 0 }], { duration: 160, delay: fin }));
      setTimeout(function () { f.img.style.opacity = ""; }, fin);
      setTimeout(function () {
        anims.forEach(function (a) { try { a.cancel(); } catch (e) {} });
        f.stage.classList.remove("on"); f.stage.style.opacity = ""; f.img.style.opacity = ""; f.img.style.transition = ""; running = false;
      }, fin + 200);
    }
    setInterval(reproducir, INTERVALO);
    box.addEventListener("click", reproducir);
    window.DW_LOGO_PLAY = reproducir;
    onLang(sincronizar); sincronizar();
  })();

  /* ---------- Selector de idioma: aviso en inglés ----------
     Se muestra 2.5 s cada vez que se carga (o recarga) la página; no aparece al pasar el mouse. */
  (function langHint() {
    var wrap = $(".lang-wrap"); if (!wrap) return;
    if (lang === "es") {
      setTimeout(function () {
        if (lang !== "es") return;
        wrap.classList.add("hint");
        setTimeout(function () { wrap.classList.remove("hint"); }, 2500);
      }, 1200);
    }
  })();

  /* ---------- Volver arriba: aparece al llegar al final de la página ---------- */
  (function toTop() {
    var btn = $("#toTop"); if (!btn) return;
    function check() {
      var alFinal = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 160 && window.scrollY > 300;
      btn.classList.toggle("show", alFinal);
    }
    window.addEventListener("scroll", check, { passive: true });
    window.addEventListener("resize", check);
    btn.addEventListener("click", function () { window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" }); });
    check();
  })();

  refreshGlass();
})();
