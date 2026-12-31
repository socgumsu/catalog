/* Каталог номеров СоцГума: фильтры и сортировка на главной, плеер VK с метками времени на странице номера.
   Без библиотек. Если скрипт не загрузился, каталог и страницы всё равно читаются. */
(function () {
  "use strict";

  function norm(s) {
    return String(s || "").trim().replace(/\s+/g, " ").toLowerCase().replace(/ё/g, "е");
  }
  /* для поиска: без регистра, «ё» = «е», «й» = «и» */
  function ruPlural(n, one, few, many) { var a = n % 10, b = n % 100; return a === 1 && b !== 11 ? one : (a >= 2 && a <= 4 && !(b >= 12 && b <= 14) ? few : many); }
  function nrm2(s) { return norm(s).replace(/й/g, "и"); }
  /* расстояние Дамерау — Левенштейна с остановкой, когда оно уже больше max */
  function lev(a, b, max) {
    var la = a.length, lb = b.length, i, j;
    if (Math.abs(la - lb) > max) return max + 1;
    var p2 = null, p = [], c = [];
    for (j = 0; j <= lb; j++) p[j] = j;
    for (i = 1; i <= la; i++) {
      c = [i]; var rowMin = i;
      for (j = 1; j <= lb; j++) {
        var v = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1));
        if (i > 1 && j > 1 && a.charAt(i - 1) === b.charAt(j - 2) && a.charAt(i - 2) === b.charAt(j - 1)) v = Math.min(v, p2[j - 2] + 1);
        c[j] = v; if (v < rowMin) rowMin = v;
      }
      if (rowMin > max) return max + 1;
      p2 = p; p = c;
    }
    return p[lb];
  }
  /* слово запроса похоже на слово из каталога с опечаткой (короткие слова ищутся только точно) */
  // Повторяющиеся имена и направления сравниваем один раз за запрос.
  var fuzzyQuery = null, fuzzy = new Map(), queryWords = [];
  function prepareQuery(q) {
    if (q !== fuzzyQuery) {
      fuzzyQuery = q;
      fuzzy.clear();
      queryWords = nrm2(q).split(" ").filter(Boolean);
    }
    return queryWords;
  }
  function nearWord(w, t) {
    if (w.length < 5) return false;
    var memo = fuzzy.get(w);
    if (!memo && fuzzy.size < 8) { memo = new Map(); fuzzy.set(w, memo); }
    if (memo && memo.has(t)) return memo.get(t);
    var result = closeToken(w, t);
    if (memo && memo.size < 12000) memo.set(t, result);
    return result;
  }
  function closeToken(w, t) {
    var k = w.length >= 9 ? 2 : (w.length >= 5 ? 1 : 0);
    if (!k) return false;
    if (lev(w, t, k) <= k) return true;
    return t.length > w.length && lev(w, t.slice(0, w.length), k) <= k;
  }
  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var HERO_FADE = 2500;            // мс: плавная смена фото на главной
  var HERO_EVERY = 10 * 60 * 1000; // мс: как часто меняется кадр

  /* ------------------------------------------------------------ главная: фильтры */
  var grid = document.getElementById("grid");
  if (grid && document.getElementById("q")) initCatalog();
  // на телефоне список участников свёрнут, на компьютере раскрыт
  var fold = document.getElementById("performers");
  if (fold && window.matchMedia && window.matchMedia("(max-width:820px)").matches) fold.removeAttribute("open");

  /* Новый кадр проявляется поверх старого: без белой вспышки и рывка.
     Лёгкое приближение делает смену мягче и не даёт картинке «дёрнуться». */
  function fadeHero(img, src, id) {
    if (reduceMotion) { img.src = src; img.setAttribute("data-hero", id); return; }
    var next = document.createElement("img");
    next.className = "hero3-bg hero3-bg-next";
    next.alt = "";
    next.decoding = "async";
    next.src = src;
    next.style.opacity = "0";
    next.style.transform = "scale(1.035)";
    next.style.transition = "opacity " + HERO_FADE + "ms ease, transform " + HERO_FADE + "ms ease";
    img.parentNode.insertBefore(next, img.nextSibling);
    void next.offsetWidth;
    requestAnimationFrame(function () { next.style.opacity = "1"; next.style.transform = "scale(1)"; });
    setTimeout(function () {
      img.src = src;
      img.setAttribute("data-hero", id);
      if (next.parentNode) next.parentNode.removeChild(next);
    }, HERO_FADE + 120);
  }
  function initHero() {
  var img = document.getElementById("hero-bg"), data = document.getElementById("hero-json");
  if (!img || !data) return;
  var ids;
  try { ids = JSON.parse(data.textContent || "[]"); } catch (e) { return; }
  if (!ids || !ids.length) return;
  var KEY = "sg:hero", root = document.documentElement.dataset.root || "";
  var current = img.getAttribute("data-hero") || "";
  var lastT = 0, timer = 0, warm = null, rotating = false;
  function srcOf(id) { return root + "img/" + id + "/cover.webp"; }
  function save(id) {
    try { localStorage.setItem(KEY, JSON.stringify({ id: id, t: Date.now() })); } catch (e) { }
  }
  function pickDifferent(except) {
    var pool = ids.filter(function (x) { return x !== except; });
    if (!pool.length) return "";
    return pool[Math.floor(Math.random() * pool.length)];
  }
  var cur = null;
  try { cur = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { cur = null; }
  if (cur && cur.id && ids.indexOf(cur.id) !== -1) {
    /* Уже выбранный кадр показываем сразу — без повторной анимации при загрузке. */
    current = cur.id;
    lastT = (typeof cur.t === "number" && cur.t > 0) ? cur.t : Date.now();
    if (current !== img.getAttribute("data-hero")) {
      img.src = srcOf(current);
      img.setAttribute("data-hero", current);
    }
    if (typeof cur.t !== "number" || !cur.t) save(current);
  } else {
    /* Первый заход: выбираем другой кадр и показываем его с анимацией. */
    current = img.getAttribute("data-hero") || ids[0];
    lastT = Date.now();
    var first = pickDifferent(current);
    if (first) {
      current = first;
      save(first);
      var pre = new Image();
      pre.onload = function () { fadeHero(img, srcOf(first), first); };
      pre.onerror = function () {
        current = img.getAttribute("data-hero") || ids[0];
        save(current);
        startTimer();
      };
      pre.src = srcOf(first);
    } else {
      save(current);
    }
  }
  /* Следующий кадр греем заранее: смена возьмёт его из кэша, без ожидания загрузки. */
  function warmNext() {
    if (ids.length < 2) return;
    var id = pickDifferent(current);
    if (!id) return;
    var im = new Image();
    im.onload = function () { if (im.naturalWidth) warm = { id: id, img: im }; };
    im.onerror = function () { warm = null; };
    im.src = srcOf(id);
  }
  function startTimer() {
    clearTimeout(timer);
    if (ids.length < 2) return;
    var left = HERO_EVERY - (Date.now() - lastT);
    if (left > HERO_EVERY) left = HERO_EVERY; // если часы перевели назад
    if (left < 700) left = 700;
    timer = setTimeout(tick, left);
  }
  function tick() {
    if (rotating) { timer = setTimeout(tick, 1000); return; }
    if (document.hidden) { timer = setTimeout(tick, 5000); return; }
    rotate();
  }
  function rotate() {
    if (rotating) return;
    rotating = true;
    var id = (warm && warm.id && warm.id !== current) ? warm.id : pickDifferent(current);
    if (!id) { rotating = false; startTimer(); return; }
    var im = (warm && warm.id === id) ? warm.img : new Image();
    function finish(ok) {
      rotating = false;
      warm = null;
      if (!ok) { startTimer(); return; }
      fadeHero(img, srcOf(id), id);
      current = id;
      lastT = Date.now();
      save(id);
      setTimeout(warmNext, 300);
      startTimer();
    }
    if (im.complete && im.naturalWidth) { finish(true); return; }
    im.onload = function () { finish(true); };
    im.onerror = function () { finish(false); };
    if (!im.src) im.src = srcOf(id);
  }
  document.addEventListener("visibilitychange", function () {
    if (document.hidden || rotating) return;
    if (Date.now() - lastT >= HERO_EVERY) { clearTimeout(timer); timer = setTimeout(rotate, 600); }
    else startTimer();
  });
  setTimeout(warmNext, 1200);
  startTimer();
}

function initCatalog() {
    initHero();
    var PAGE = 16;   // сколько номеров показываем сразу и сколько добавляет «Показать ещё»
    var cards = Array.prototype.slice.call(grid.children);
    var qInput = document.getElementById("q");
    var sortSel = document.getElementById("sort");
    var selType = document.getElementById("f-type");
    var selSeason = document.getElementById("f-season");
    var selConcert = document.getElementById("f-concert");
    var selDir = document.getElementById("f-direction");
    var count = document.getElementById("count");
    var empty = document.getElementById("empty");
    var more = document.getElementById("more");
    var panels = Array.prototype.slice.call(document.querySelectorAll(".concert-panel"));
    var total = cards.length;
    var params = new URLSearchParams(location.search);
    var state = { q: params.get("q") || "", scope: params.get("scope") || "all", t: params.get("t") || "", y: params.get("y") || "", c: params.get("c") || "", d: params.get("d") || "", s: params.get("s") || "concert" };
    if (!/^(new|concert|title|collective|comments|rating)$/.test(state.s)) state.s = "new";
    if (!/^(all|people|numbers|concerts)$/.test(state.scope)) state.scope = "all";
    var shown = PAGE;

    cards.forEach(function (c) {
      c._search = nrm2(c.dataset.search); c._dirs = (c.dataset.direction || "").split(" ");
      c._tokens = Array.from(new Set(c._search.split(/[^a-zа-я0-9]+/).filter(Boolean)));
    });

    /* Люди и концерты для области поиска. Данные лежат в самой странице — сервис не нужен. */
    var peopleData = [], concertsData = [];
    try { peopleData = JSON.parse(document.getElementById("people-json").textContent) || []; } catch (e) { peopleData = []; }
    try { concertsData = JSON.parse(document.getElementById("concerts-json").textContent) || []; } catch (e) { concertsData = []; }
    function prepSearch(obj, parts) {
      obj._hay = nrm2(parts.join(" "));
      obj._tokens = Array.from(new Set(obj._hay.split(/[^a-zа-я0-9]+/).filter(Boolean)));
    }
    peopleData.forEach(function (p) { prepSearch(p, [p.n || "", (p.r || []).join(" ")]); });
    concertsData.forEach(function (c) { prepSearch(c, [c.n || "", c.t || "", c.y || ""]); });

    /* Область поиска: подсказки и результаты зависят от того, что ищем */
    var SCOPE_META = {
      all: { ph: "Номер, концерт или имя", aria: "Поиск по номерам, концертам и людям" },
      people: { ph: "Имя, фамилия или ник", aria: "Поиск людей по имени, фамилии или нику" },
      numbers: { ph: "Название номера, коллектив, участник", aria: "Поиск номеров по названию, коллективу или участнику" },
      concerts: { ph: "Название концерта, тема или учебный год", aria: "Поиск концертов по названию, теме или учебному году" }
    };
    var scopeBtns = Array.prototype.slice.call(document.querySelectorAll(".scope-chip"));
    function syncScope() {
      scopeBtns.forEach(function (b) { b.setAttribute("aria-pressed", b.dataset.scope === state.scope ? "true" : "false"); });
      drawQuick();
      var m = SCOPE_META[state.scope] || SCOPE_META.all;
      qInput.placeholder = m.ph;
      qInput.setAttribute("aria-label", m.aria);
    }

    function textHit(hay, toks, q) {
      var words = prepareQuery(q);
      for (var i = 0; i < words.length; i++) {
        var w = words[i];
        if (hay.indexOf(w) !== -1) continue;
        if (!toks.some(function (t) { return nearWord(w, t); })) return false;
      }
      return true;
    }
    function matchPeople(q) {
      if (!q) return [];
      return peopleData.filter(function (p) { return textHit(p._hay, p._tokens, q); });
    }
    function matchConcerts(q) {
      if (!q) return [];
      return concertsData.filter(function (c) { return textHit(c._hay, c._tokens, q); });
    }
    function rolesText(roles) {
      var a = (roles || []).filter(Boolean);
      if (!a.length) return "";
      if (a.length === 1) return a[0];
      if (a.length === 2) return a[0] + " и " + a[1];
      return a.slice(0, -1).join(", ") + " и " + a[a.length - 1];
    }
    function peopleMeta(p) {
      var bits = [], r = rolesText(p.r);
      if (r) bits.push(r);
      var n = +p.c || 0;
      if (n) bits.push(n + " " + ruPlural(n, "номер", "номера", "номеров"));
      return bits.join(" · ");
    }
    function concertMeta(c) {
      var bits = [], n = +c.c || 0;
      if (c.y) bits.push(c.y);
      bits.push(n ? n + " " + ruPlural(n, "номер", "номера", "номеров") : "номеров пока нет");
      if (c.t) bits.push(c.t);
      return bits.join(" · ");
    }
    function numText(n) { return n + " " + ruPlural(n, "номер", "номера", "номеров"); }
    function peopleText(n) { return n + " " + ruPlural(n, "человек", "человека", "человек"); }
    function concertText(n) { return n + " " + ruPlural(n, "концерт", "концерта", "концертов"); }
    var sr = document.getElementById("sr");
    var srPeople = document.getElementById("sr-people");
    var srConcerts = document.getElementById("sr-concerts");
    var srPeopleList = document.getElementById("sr-people-list");
    var srConcertsList = document.getElementById("sr-concerts-list");
    var srPeopleN = document.getElementById("sr-people-n");
    var srConcertsN = document.getElementById("sr-concerts-n");
    var srEmpty = document.getElementById("sr-empty");
    var rootPath = document.documentElement.dataset.root || "";
    function fillResults(list, group, count, items, href, title, meta, image) {
      group.hidden = !items.length;
      count.textContent = items.length ? String(items.length) : "";
      while (list.firstChild) list.removeChild(list.firstChild);
      var showAll = group.querySelector(".sr-all");
      showAll.hidden = state.scope !== "all" || items.length <= 4;
      if (!showAll.hidden) items = items.slice(0, 4);
      items.forEach(function (it) {
        var li = document.createElement("li");
        var a = document.createElement("a");
        a.className = "sr-card";
        a.href = href(it);
        var src = image && image(it);
        if (src) {
          var art = document.createElement("span"); art.className = "sr-art";
          var im = document.createElement("img");
          im.src = src; im.alt = ""; im.width = 56; im.height = 56;
          im.loading = list.children.length < 8 ? "eager" : "lazy"; im.decoding = "async"; im.referrerPolicy = "no-referrer";
          im.addEventListener("error", function () { art.remove(); });
          art.appendChild(im); a.appendChild(art);
        }
        var body = document.createElement("span"); body.className = "sr-body";
        var t = document.createElement("span"); t.className = "sr-name"; t.textContent = title(it);
        var m = document.createElement("span"); m.className = "sr-meta"; m.textContent = meta(it);
        body.append(t, m);
        a.append(body);
        li.appendChild(a);
        list.appendChild(li);
      });
    }

    /* Два размера обложек. Предпочтение действует только в этом браузере. */
    var sizes = document.querySelectorAll(".catalog-view button");
    function setSize(size) {
      grid.dataset.size = size === "large" ? "large" : "small";
      sizes.forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.size === grid.dataset.size)); });
    }
    try { setSize(localStorage.getItem("sg:tiles")); } catch (e) { setSize("small"); }
    sizes.forEach(function (b) {
      b.addEventListener("click", function () {
        setSize(b.dataset.size);
        try { localStorage.setItem("sg:tiles", grid.dataset.size); } catch (e) { }
      });
    });

    var group = document.getElementById("filter-group");
    var showResults = document.getElementById("show-results");
    var beforeFilters, beforeShown;
    function openFilters() {
      clearTimeout(timer);
      if (qInput.value !== state.q) { state.q = qInput.value; apply(true); }
      beforeFilters = Object.assign({}, state);
      beforeShown = shown;
      drawQuick();
      group.showModal();
      group.querySelector(".sheet-scroll").scrollTop = 0;
    }
    function cancelFilters() {
      shown = beforeShown;
      Object.assign(state, beforeFilters);
      syncScope();
      group.close();
      apply(false, true);
    }
    document.getElementById("open-filters").addEventListener("click", openFilters);
    document.getElementById("close-filters").addEventListener("click", cancelFilters);
    group.addEventListener("cancel", function (e) { e.preventDefault(); cancelFilters(); });
    group.addEventListener("click", function (e) {
      if (e.target !== group) return;
      var rect = group.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) cancelFilters();
    });
    document.getElementById("clear-filters").addEventListener("click", function () {
      state.t = state.y = state.c = state.d = "";
      state.scope = "all"; syncScope();
      apply(false);
    });
    showResults.addEventListener("click", function () {
      group.close();
      ["c", "d", "t", "y"].forEach(function (key) {
        if (state[key] && state[key] !== beforeFilters[key]) remember(key, state[key]);
      });
      apply(true);
      goToResults();
    });
    function goToResults() {
      document.querySelector(".catalog-tools").scrollIntoView({block:"start"});
    }

    /* Дни локальные. Номер дня не зависит от перехода на летнее время. */
    var quickKey = "sg:quick-week";
    var controls = {c:selConcert, d:selDir, t:selType, y:selSeason};
    function dayNumber(d) {
      return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
    }
    function quickItems(today) {
      var items = [];
      try {
        var raw = localStorage.getItem(quickKey);
        if (!raw) {
          var old = JSON.parse(localStorage.getItem("sg:quick-day"));
          if (old && old.day === new Date().toDateString() && Array.isArray(old.items)) {
            items = old.items.map(function (x) { return {key:x.key, value:x.value, days:{[today]:x.n}}; });
          }
          localStorage.removeItem("sg:quick-day");
        } else items = JSON.parse(raw);
        if (!Array.isArray(items)) return [];
        items = items.filter(function (x) {
          if (!x || typeof x.value !== "string" || !/^(q|c|d|t|y|scope)$/.test(x.key) || !x.days) return false;
          if (x.key === "scope" && !Object.hasOwn(SCOPE_META, x.value)) return false;
          Object.keys(x.days).forEach(function (day) {
            if (!(day > today-7 && day <= today && Number.isInteger(x.days[day]))) delete x.days[day];
          });
          return Object.keys(x.days).length > 0;
        });
        if (items.length && JSON.stringify(items) !== raw) localStorage.setItem(quickKey, JSON.stringify(items));
        if (!items.length && raw) localStorage.removeItem(quickKey);
      } catch (e) { return []; }
      return items;
    }
    function remember(key, value) {
      value = value.trim().replace(/\s+/g, " ");
      if (!value || value.length > 150) return;
      var today = dayNumber(new Date()), items = quickItems(today);
      var i = items.findIndex(function (x) { return x.key === key && norm(x.value) === norm(value); });
      var item = i < 0 ? {key:key, value:value, days:{}} : items.splice(i, 1)[0];
      item.days[today] = (item.days[today] || 0) + 1;
      items.unshift(item);
      try { localStorage.setItem(quickKey, JSON.stringify(items.slice(0, 100))); } catch (e) { }
      drawQuick();
    }
    function drawQuick() {
      var today = dayNumber(new Date());
      var items = quickItems(today).filter(function (x) {
        var week = Object.values(x.days).reduce(function (sum, n) { return sum + n; }, 0);
        return x.days[today] >= 3 || week >= 5;
      });
      document.querySelectorAll(".quick-queries").forEach(function (row) {
        row.textContent = "";
        items.forEach(function (x) {
          var label = x.value;
          if (x.key === "scope") {
            if (group.contains(row)) return;
            label = scopeBtns.find(function (b) { return b.dataset.scope === x.value; }).textContent;
          } else if (x.key !== "q") {
            var control = controls[x.key];
            var option = control && Array.from(control.options).find(function (o) { return o.value === x.value; });
            if (!option) return;
            label = option.dataset.label || option.textContent;
          }
          var b = document.createElement("button");
          b.type = "button"; b.className = "chip"; b.textContent = label;
          if (x.key === "scope") b.setAttribute("aria-pressed", String(state.scope === x.value));
          b.addEventListener("click", function () {
            if (group.open) group.close();
            if (x.key !== "scope") {
              state.scope = "all";
              state.q = state.t = state.c = state.d = state.y = "";
            }
            state[x.key] = x.value;
            qInput.value = state.q;
            remember(x.key, x.value);
            syncScope(); apply(true); goToResults();
          });
          row.appendChild(b);
        });
        row.hidden = !row.children.length;
      });
      document.getElementById("clear-quick").hidden = !items.length;
    }
    document.getElementById("clear-quick").addEventListener("click", function () {
      try { localStorage.removeItem(quickKey); } catch (e) { }
      drawQuick();
    });
    document.addEventListener("visibilitychange", function () { if (!document.hidden) drawQuick(); });
    function nextDay() {
      var now = new Date();
      var midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      setTimeout(function () { drawQuick(); nextDay(); }, midnight - now + 50);
    }
    nextDay();

    /* Концерты в списке: только выбранного типа и учебного года */
    var concertOpts = selConcert ? Array.prototype.slice.call(selConcert.options).slice(1) : [];
    function syncConcertList() {
      if (!selConcert) return;
      concertOpts.forEach(function (o) {
        var ok = (!state.y || o.dataset.season === state.y) && (!state.t || o.dataset.type === state.t);
        o.hidden = !ok; o.disabled = !ok;
      });
      var cur = concertOpts.filter(function (o) { return o.value === state.c; })[0];
      if (state.c && (!cur || cur.disabled)) state.c = "";
      selConcert.value = state.c;
    }

    /* Направления: только те, что есть в выбранных типе, годе и концерте */
    var dirOpts = selDir ? Array.prototype.slice.call(selDir.querySelectorAll("option")).slice(1) : [];
    function syncDirList() {
      if (!selDir) return;
      var have = {};
      cards.forEach(function (card) {
        if (state.t && card.dataset.type !== state.t) return;
        if (state.y && card.dataset.season !== state.y) return;
        if (state.c && card.dataset.concert !== state.c) return;
        card._dirs.forEach(function (d) { have[d] = true; });
      });
      dirOpts.forEach(function (o) { var ok = !!have[o.value]; o.hidden = !ok; o.disabled = !ok; });
      Array.prototype.forEach.call(selDir.querySelectorAll("optgroup"), function (g) {
        g.hidden = !Array.prototype.some.call(g.querySelectorAll("option"), function (o) { return !o.disabled; });
      });
      if (state.d && !have[state.d]) state.d = "";
      selDir.value = state.d;
      syncChips();
    }

    /* Направления кнопками с иконками; скрытый список выше хранит значение и подсказывает, какие направления есть в выбранном */
    var dirChips = document.getElementById("dir-chips");
    function syncChips() {
      if (!dirChips || !selDir) return;
      Array.prototype.forEach.call(dirChips.querySelectorAll(".dchip"), function (b) {
        var v = b.dataset.v, opt = v ? selDir.querySelector('option[value="' + v + '"]') : null;
        b.hidden = !!(opt && opt.disabled);
        b.setAttribute("aria-pressed", state.d === v ? "true" : "false");
      });
      Array.prototype.forEach.call(dirChips.querySelectorAll(".dir-g"), function (g) { g.hidden = !g.querySelector(".dchip:not([hidden])"); });
    }
    if (dirChips) dirChips.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest(".dchip");
      if (!b) return;
      state.d = b.dataset.v && state.d === b.dataset.v ? "" : b.dataset.v;   // повторное нажатие снимает выбор
      apply(true);
    });

    function passesFilters(card) {
      if (state.t && card.dataset.type !== state.t) return false;
      if (state.y && card.dataset.season !== state.y) return false;
      if (state.c && card.dataset.concert !== state.c) return false;
      if (state.d && card._dirs.indexOf(state.d) === -1) return false;
      return true;
    }

    function sortKey(card) {
      if (state.s === "title") return norm(card.dataset.title);
      if (state.s === "collective") return norm(card.dataset.collective) || "я";
      return null;
    }

    var lastSort, ordered, lastFilters;
    function apply(pushUrl, keepShown) {
      if (!keepShown) shown = PAGE;
      var filters = JSON.stringify([state.t, state.y, state.c, state.d]);
      if (filters !== lastFilters) {
        syncConcertList();
        syncDirList();
        lastFilters = JSON.stringify([state.t, state.y, state.c, state.d]);
      }

      var q = state.q;
      var scopeOnly = state.scope === "people" || state.scope === "concerts";
      var peopleOn = state.scope !== "concerts" && state.scope !== "numbers";
      var concertsOn = state.scope !== "people" && state.scope !== "numbers";
      var limited = state.t || state.y || state.c || state.d;
      var eligible = limited ? cards.filter(passesFilters) : [];
      var ids = new Set(eligible.map(function (card) { return card.dataset.id; }));
      var concertIds = new Set(eligible.map(function (card) { return card.dataset.concert; }));
      var peopleHits = peopleOn ? (q ? matchPeople(q) : peopleData) : [];
      var concertHits = concertsOn ? (q ? matchConcerts(q) : concertsData) : [];
      if (limited) {
        peopleHits = peopleHits.filter(function (p) { return p.ids.some(function (id) { return ids.has(id); }); });
        // Наличие номеров важно лишь при отборе по направлению.
        concertHits = concertHits.filter(function (c) {
          return (!state.t || c.type === state.t) && (!state.y || c.y === state.y)
            && (!state.c || c.s === state.c) && (!state.d || concertIds.has(c.s));
        });
      }
      var numbersOn = state.scope === "all" || state.scope === "numbers";

      if (lastSort !== state.s) {
        lastSort = state.s;
        ordered = cards.slice().sort(function (a, b) {
          if (state.s === "new") return (+b.dataset.row) - (+a.dataset.row);   // чем ниже строка в таблице, тем новее номер
          if (state.s === "comments") return (+b.dataset.comments || 0) - (+a.dataset.comments || 0) || (+b.dataset.row) - (+a.dataset.row);
          if (state.s === "rating") return (+b.dataset.rating || 0) - (+a.dataset.rating || 0) || (+b.dataset.votes || 0) - (+a.dataset.votes || 0) || (+a.dataset.order) - (+b.dataset.order);
          var ka = sortKey(a), kb = sortKey(b);
          if (ka === null) return (+a.dataset.order) - (+b.dataset.order);
          return ka < kb ? -1 : ka > kb ? 1 : (+a.dataset.order) - (+b.dataset.order);
        });
        var fragment = document.createDocumentFragment();
        ordered.forEach(function (card) { fragment.appendChild(card); });
        grid.appendChild(fragment);
      }
      var visible = 0, drawn = 0;
      ordered.forEach(function (card) {
        var ok = passesFilters(card) && (!q || textHit(card._search, card._tokens, q));
        if (ok) visible++;
        var show = ok && drawn < shown;
        if (show) drawn++;
        if (card.hidden === show) card.hidden = !show;
      });

      var nSel = (state.t ? 1 : 0) + (state.y ? 1 : 0) + (state.c ? 1 : 0) + (state.d ? 1 : 0);
      var filtered = !!q || nSel;
      var numberHits = numbersOn ? visible : 0;
      var badge = document.getElementById("filter-n");
      if (badge) { badge.hidden = !nSel; badge.textContent = nSel ? String(nSel) : ""; }
      var hits = state.scope === "people" ? peopleHits.length : state.scope === "concerts" ? concertHits.length : numberHits;
      var label = state.scope === "people" ? "Люди" : state.scope === "concerts" ? "Концерты" : "Номера";
      count.textContent = label + " · " + hits;
      document.getElementById("number-tools").hidden = !numbersOn || !numberHits;
      document.getElementById("sort-name").textContent = {new:"Новые", comments:"Обсуждение", rating:"Оценка", concert:"По программе", title:"А–Я", collective:"Коллектив"}[state.s];
      var results = numberHits + peopleHits.length + concertHits.length;
      var onlyConcert = numbersOn && !q && state.c && !numberHits;
      var amount = state.scope === "people" ? peopleText(hits) : state.scope === "concerts" ? concertText(hits) : numText(hits);
      showResults.textContent = onlyConcert ? "К концерту" : !results ? "Нет совпадений" :
        state.scope === "all" ? "Показать результаты" : "Показать " + amount;
      showResults.disabled = !results && !onlyConcert;
      var left = visible - drawn;
      if (more) {
        more.hidden = !numbersOn || left <= 0;
        more.textContent = "Показать ещё" + (left > 0 ? " (" + Math.min(PAGE, left) + " из " + left + ")" : "");
      }
      document.body.classList.toggle("is-filtered", !!filtered);
      var resetBtn = document.querySelector(".linkbtn[data-reset]");
      if (resetBtn) resetBtn.hidden = !filtered && state.scope === "all";
      empty.hidden = !(numbersOn && visible === 0 && !peopleHits.length && !concertHits.length && (!state.c || q));
      grid.hidden = !(numbersOn && visible > 0);

      /* В общей выдаче без запроса сначала идут номера. При поиске короткие подборки идут перед сеткой. */
      var showPeople = peopleHits.length > 0;
      var showConcerts = concertHits.length > 0;
      var resultsBlock = scopeOnly || showPeople || showConcerts;
      var anchor = state.scope === "all" && !q ? more.parentNode : document.querySelector(".page-index .filters");
      if (sr.previousElementSibling !== anchor) anchor.after(sr);
      if (sr) {
        sr.hidden = !resultsBlock;
        fillResults(srPeopleList, srPeople, srPeopleN, peopleHits,
          function (p) { return rootPath + "p/" + p.s + "/"; },
          function (p) { return p.n || ""; },
          peopleMeta);
        fillResults(srConcertsList, srConcerts, srConcertsN, concertHits,
          function (c) { return rootPath + "concerts/#" + c.s; },
          function (c) { return c.n || ""; },
          concertMeta,
          function (c) { return c.i || ""; });
        /* в своём режиме число уже стоит в строке «Людей: …»/«Концертов: …» — не повторяем в заголовке */
        if (state.scope === "people") srPeopleN.textContent = "";
        if (state.scope === "concerts") srConcertsN.textContent = "";
        srEmpty.hidden = !(scopeOnly && !showPeople && !showConcerts);
        if (!srEmpty.hidden) {
          srEmpty.textContent = q
            ? (state.scope === "people" ? "Никого не нашлось. Попробуйте другое имя или смените область поиска." : "Концертов не нашлось. Попробуйте другое название или смените область поиска.")
            : (state.scope === "people" ? "Людей пока нет." : "Концертов пока нет.");
        }
      }

      /* запрос совпал с концертом, у которого ещё нет номеров: подсказываем, что концерт есть */
      var ec = document.getElementById("empty-concerts");
      if (ec) {
        ec.hidden = true; while (ec.firstChild) ec.removeChild(ec.firstChild);
        if (visible === 0 && numbersOn && !peopleHits.length && !concertHits.length && q && selConcert) {
          var ws = nrm2(q).split(" ").filter(Boolean);
          concertOpts.forEach(function (o) {
            var hay = nrm2((o.dataset.label || "") + " " + (o.dataset.topic || ""));
            if ((+o.dataset.n || 0) > 0 || !ws.length || !ws.every(function (w) { return hay.indexOf(w) !== -1; })) return;
            var b = document.createElement("button"); b.type = "button"; b.className = "linkbtn";
            b.textContent = "Концерт «" + (o.dataset.label || o.textContent.trim()) + "» есть в каталоге, но номеров в нём пока нет. Открыть концерт";
            b.addEventListener("click", function () { state.q = ""; qInput.value = ""; state.t = ""; state.y = ""; state.c = o.value; apply(true); });
            var p = document.createElement("p"); p.appendChild(b); ec.appendChild(p); ec.hidden = false;
          });
        }
      }

      /* Карточка выбранного концерта: обложка, тема, ссылка на запись */
      panels.forEach(function (panel) {
        panel.hidden = !numbersOn || (panel.dataset.concert ? !(state.c && panel.dataset.concert === state.c) : !(state.d && panel.dataset.direction === state.d));
      });

      if (selType) selType.value = state.t;
      if (selSeason) selSeason.value = state.y;
      if (selDir) { selDir.value = state.d; syncChips(); }
      if (pushUrl && !group.open) {
        var usp = new URLSearchParams();
        if (state.q) usp.set("q", state.q);
        if (state.scope !== "all") usp.set("scope", state.scope);
        if (state.t) usp.set("t", state.t);
        if (state.y) usp.set("y", state.y);
        if (state.c) usp.set("c", state.c);
        if (state.d) usp.set("d", state.d);
        if (state.s !== "concert") usp.set("s", state.s);
        var qs = usp.toString();
        try { history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "")); } catch (e) { /* file:// */ }
      }
    }

    syncScope();
    qInput.value = state.q;
    sortSel.value = state.s;
    var jump = document.querySelector(".hero3 a[href='#grid']");
    if (jump) jump.addEventListener("click", function (event) {
      if (!grid.hidden) return;
      event.preventDefault();
      state.scope = "numbers";
      state.q = qInput.value = state.t = state.y = state.c = state.d = "";
      syncScope(); apply(true); goToResults();
    });
    var timer;
    function applyQuery() {
      clearTimeout(timer);
      timer = setTimeout(function () { state.q = qInput.value; apply(true); }, 120);
    }
    qInput.addEventListener("input", applyQuery);
    /* выбор из автоподстановки браузера и вставка из его меню иногда не дают события «input» */
    qInput.addEventListener("change", applyQuery);
    qInput.addEventListener("paste", applyQuery);
    sortSel.addEventListener("change", function () { state.s = sortSel.value; apply(true); });
    /* Область поиска: «Всё», «Люди», «Номера», «Концерты» */
    scopeBtns.forEach(function (b) {
      b.addEventListener("click", function () {
        var v = b.getAttribute("data-scope");
        if (!/^(all|people|numbers|concerts)$/.test(v)) return;
        remember("scope", v);
        if (v === state.scope) return;
        state.scope = v;
        syncScope();
        apply(true);
      });
    });
    document.querySelectorAll(".sr-all").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.scope = btn.dataset.show;
        remember("scope", state.scope);
        syncScope(); apply(true); goToResults();
      });
    });
    if (selType) selType.addEventListener("change", function () { state.t = selType.value; apply(true); });
    if (selSeason) selSeason.addEventListener("change", function () { state.y = selSeason.value; apply(true); });
    if (selConcert) selConcert.addEventListener("change", function () {
      state.c = selConcert.value;
      apply(true);
    });
    if (selDir) selDir.addEventListener("change", function () { state.d = selDir.value; apply(true); });
    if (more) more.addEventListener("click", function () {
      if (more.disabled) return;
      more.disabled = true;
      more.setAttribute("aria-busy", "true");
      more.textContent = "Загружаем…";
      shown += PAGE;
      apply(false, true);
      more.disabled = false;
      more.removeAttribute("aria-busy");
    });
    document.querySelectorAll("[data-reset]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.q = ""; state.t = ""; state.y = ""; state.c = ""; state.d = ""; state.scope = "all";
        qInput.value = "";
        syncScope();
        apply(true);
      });
    });

    /* ---- подсказки и недавние запросы: всё из страницы и из памяти устройства, сервис не используется */
    (function suggest() {
      var box = document.getElementById("sugg"), KEY = "sg:recent", MONTH = 30 * 86400e3, MAXR = 8, MAXS = 10;
      if (!box) return;
      var people = peopleData;
      var items = [], seen = {}, concertCovers = {};
      concertsData.forEach(function (c) { if (c.s) concertCovers[c.s] = c.i || ""; });
      function add(kind, label, extra) {
        var k = kind + "|" + nrm2(label) + "|" + nrm2((extra && extra.sub) || "");
        if (!label || seen[k]) return; seen[k] = 1;
        var hay = nrm2(label + " " + ((extra && extra.hay) || ""));
        var o = { kind: kind, label: label, key: hay, toks: hay.split(/[^a-zа-я0-9]+/).filter(Boolean) };
        for (var x in extra) o[x] = extra[x];
        items.push(o);
      }
      /* направления: на сцене и вне сцены */
      if (selDir) Array.prototype.forEach.call(selDir.querySelectorAll("option"), function (o) {
        if (o.value) add("Направление", o.textContent.trim(), { dir: o.value, sub: "все концерты" });
      });
      cards.forEach(function (c) {
        var a = c.querySelector(".card-link");
        /* работа направления вне сцены (SMM, сценарка, админка…) подписывается как направление, а не как номер */
        add(c.dataset.off ? "Направление" : "Номер", c.dataset.title, { href: a ? a.getAttribute("href") : "", sub: c.dataset.cname || "", hay: c.dataset.search || "" });
      });
      people.forEach(function (p) { add("Человек", p.n, { href: rootPath + "p/" + p.s + "/" }); });
      cards.forEach(function (c) { add("Коллектив", c.dataset.collective, {}); });
      if (selConcert) Array.prototype.forEach.call(selConcert.options, function (o) {
        if (!o.value) return;
        var n = +o.dataset.n || 0;
        add("Концерт", o.dataset.label || o.textContent.trim(), { concert: o.value, n: n, cover: concertCovers[o.value] || "", hay: o.dataset.topic || "",
          sub: (o.dataset.topic ? o.dataset.topic + ", " : "") + (n ? n + " " + ruPlural(n, "номер", "номера", "номеров") : "номеров пока нет") });
      });
      var KIND_RANK = { "Направление": 0, "Номер": 1, "Человек": 2, "Коллектив": 3, "Концерт": 4 };
      var KIND_CAP = { "Направление": 3, "Номер": 4, "Человек": 3, "Коллектив": 2, "Концерт": 4 };

      function recents() {
        var r = []; try { r = JSON.parse(localStorage.getItem(KEY) || "[]"); } catch (e) { }
        if (!Array.isArray(r)) return [];
        var now = Date.now(); return r.filter(function (x) { return x && x.q && now - x.t < MONTH; });
      }
      function saveRecent(q) {
        q = String(q || "").trim().replace(/\s+/g, " ");
        if (!q) return;
        var r = recents().filter(function (x) { return nrm2(x.q) !== nrm2(q); });
        r.unshift({ q: q, t: Date.now() });
        try { localStorage.setItem(KEY, JSON.stringify(r.slice(0, MAXR))); } catch (e) { }
      }
      function clearRecents() {
        try { localStorage.removeItem(KEY); localStorage.removeItem(quickKey); } catch (e) { }
        drawQuick();
      }
      var edited = false;
      function commitQuery(explicit) {
        if (!edited && !explicit) return;
        edited = false;
        saveRecent(qInput.value);
        remember("q", qInput.value);
      }
      qInput.addEventListener("input", function () { edited = true; });

      function score(it, words) {
        var total = 0;
        for (var i = 0; i < words.length; i++) {
          var w = words[i], s;
          if (it.key.indexOf(w) === 0) s = 0;
          else if (it.toks.some(function (t) { return t.indexOf(w) === 0; })) s = 1;
          else if (it.key.indexOf(w) !== -1) s = 2;
          else if (it.toks.some(function (t) { return nearWord(w, t); })) s = 3;
          else return -1;
          total += s;
        }
        return total;
      }
      var list = [], active = -1, open = false;
      function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
      function close() { open = false; box.hidden = true; qInput.setAttribute("aria-expanded", "false"); qInput.removeAttribute("aria-activedescendant"); active = -1; }
      function setActive(i) {
        var nodes = box.querySelectorAll(".sg-item");
        if (!nodes.length) return;
        active = (i + nodes.length) % nodes.length;
        Array.prototype.forEach.call(nodes, function (n, k) { n.classList.toggle("is-on", k === active); n.setAttribute("aria-selected", k === active ? "true" : "false"); });
        qInput.setAttribute("aria-activedescendant", nodes[active].id);
        nodes[active].scrollIntoView({ block: "nearest" });
      }
      function pick(it) {
        edited = false;
        remember(it.concert ? "c" : it.dir ? "d" : "q", it.concert || it.dir || it.label);
        saveRecent(it.label);
        close();
        if (it.href && it.kind !== "Коллектив") { location.href = it.href; return; }
        if (it.dir) { state.q = ""; qInput.value = ""; state.t = ""; state.y = ""; state.c = ""; state.d = it.dir; apply(true); return; }
        if (it.concert) {
          if (state.scope === "concerts") { location.href = rootPath + "concerts/#" + it.concert; return; }
          state.q = ""; qInput.value = ""; state.t = ""; state.y = ""; state.c = it.concert; if (selConcert) selConcert.value = it.concert; apply(true); return;
        }
        qInput.value = it.label; state.q = it.label; apply(true);
      }
      function render() {
        var v = qInput.value.trim(), words = prepareQuery(v);
        clear();
        list = [];
        if (!words.length) {
          var r = recents();
          if (!r.length) { close(); return; }
          var head = el("div", "sg-head");
          head.append(el("span", "", "Недавние запросы"));
          var clr = el("button", "sg-clear", "Очистить"); clr.type = "button";
          clr.addEventListener("mousedown", function (e) { e.preventDefault(); clearRecents(); close(); });
          head.append(clr); box.append(head);
          r.forEach(function (x) { list.push({ kind: "Недавнее", label: x.q }); });
        } else {
          var pool = items;
          if (state.scope === "people") pool = items.filter(function (it) { return it.kind === "Человек"; });
          else if (state.scope === "numbers") pool = items.filter(function (it) { return it.kind === "Номер"; });
          else if (state.scope === "concerts") pool = items.filter(function (it) { return it.kind === "Концерт"; });
          var buckets = Object.create(null);
          var compare = function (a, b) { return a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || (b[3].n > 0) - (a[3].n > 0) || a[3].label.localeCompare(b[3].label, "ru"); };
          var concertFirst = v.length >= 3;
          pool.forEach(function (it) {
            var rank = score(it, words);
            if (rank < 0) return;
            var row = [it.kind === "Концерт" && concertFirst ? 0 : 1, rank, KIND_RANK[it.kind], it];
            var best = buckets[it.kind] || (buckets[it.kind] = []);
            var i = best.length;
            while (i && compare(row, best[i - 1]) < 0) i--;
            if (i >= KIND_CAP[it.kind]) return;
            best.splice(i, 0, row);
            if (best.length > KIND_CAP[it.kind]) best.pop();
          });
          list = Object.values(buckets).flat().sort(compare).slice(0, MAXS).map(function (row) { return row[3]; });
          if (!list.length) { close(); return; }
        }
        list.forEach(function (it, i) {
          var n = el("div", "sg-item"); n.id = "sg-" + i; n.setAttribute("role", "option"); n.setAttribute("aria-selected", "false");
          if (it.cover) {
            var im = el("img", "sg-avatar"); im.src = it.cover; im.alt = "";
            im.loading = "eager"; im.decoding = "async"; im.referrerPolicy = "no-referrer";
            im.addEventListener("error", function () { im.remove(); n.classList.remove("has-avatar"); });
            n.classList.add("has-avatar"); n.appendChild(im);
          }
          n.append(el("span", "sg-kind", it.kind), el("span", "sg-text", it.label), it.sub ? el("span", "sg-sub", it.sub) : document.createTextNode(""));
          n.addEventListener("mousedown", function (e) { e.preventDefault(); pick(it); });
          box.append(n);
        });
        open = true; box.hidden = false; qInput.setAttribute("aria-expanded", "true"); active = -1;
      }
      function clear() { while (box.firstChild) box.removeChild(box.firstChild); }
      qInput.addEventListener("input", render);
      qInput.addEventListener("focus", render);
      qInput.addEventListener("blur", function () { commitQuery(); setTimeout(close, 120); });
      /* Страховка для браузеров, которые при вставке из своего меню или выборе из автоподстановки
         не шлют события: пока поле в фокусе, раз в 0,3 с подхватываем изменение текста сами */
      var poll = null;
      qInput.addEventListener("focus", function () {
        if (poll) return;
        poll = setInterval(function () {
          if (qInput.value === state.q) return;
          state.q = qInput.value; apply(true); render();
        }, 300);
      });
      qInput.addEventListener("blur", function () { clearInterval(poll); poll = null; });
      qInput.addEventListener("keydown", function (e) {
        if (e.key === "ArrowDown") { if (!open) render(); else setActive(active + 1); e.preventDefault(); }
        else if (e.key === "ArrowUp" && open) { setActive(active < 0 ? -1 : active - 1); e.preventDefault(); }
        else if (e.key === "Enter") {
          if (open && active >= 0 && list[active]) { e.preventDefault(); pick(list[active]); }
          else { commitQuery(true); close(); }
        } else if (e.key === "Escape" && open) { close(); e.stopPropagation(); }
      });
    })();

    /* Значок поиска в шапке: на главной переводит в поле поиска, на других страницах ведёт на главную */
    function focusSearch() {
      qInput.scrollIntoView({ block: "center", behavior: reduceMotion ? "auto" : "smooth" });
      setTimeout(function () { try { qInput.focus({ preventScroll: true }); } catch (e) { qInput.focus(); } }, reduceMotion ? 0 : 250);
    }
    var sBtn = document.querySelector(".head-search");
    if (sBtn) sBtn.addEventListener("click", function (e) { e.preventDefault(); focusSearch(); });
    if (location.hash === "#search") { try { history.replaceState(null, "", location.pathname + location.search); } catch (e) { } focusSearch(); }

    apply(false);
  }

  /* ------------------------------------------------------------ страница номера: плеер */
  var stage = document.getElementById("stage");
  if (stage && stage.dataset.oid) initPlayer(stage);

  function initPlayer(stage) {
    var iframe = null, vk = null, vkApiState = 0; // 0 нет, 1 грузится, 2 готов

    function src(sec) {
      var u = "https://" + stage.dataset.host + "/video_ext.php?oid=" + stage.dataset.oid + "&id=" + stage.dataset.vid;
      if (stage.dataset.hash) u += "&hash=" + stage.dataset.hash;
      u += "&hd=2&autoplay=1&js_api=1";
      if (sec > 0) u += "&t=" + sec;
      return u;
    }

    function loadApi(then) {
      if (window.VK && window.VK.VideoPlayer) { vkApiState = 2; return then(); }
      if (vkApiState === 1) return;
      vkApiState = 1;
      var s = document.createElement("script");
      s.src = "https://vk.com/js/api/videoplayer.js";
      s.onload = function () { vkApiState = 2; then(); };
      s.onerror = function () { vkApiState = 0; };
      document.head.appendChild(s);
    }

    function bindApi() {
      loadApi(function () {
        try { vk = window.VK.VideoPlayer(iframe); } catch (e) { vk = null; }
        hookPos();
      });
    }

    /* ---- место в видео запоминается в браузере зрителя (сервис и лимиты не задействуются) ----
       Ключ — запись концерта целиком: её смотрят с разных страниц номеров, время считается по всей записи, как в ссылках ?t=. */
    var POS_KEY = "sg:pos:" + stage.dataset.oid + "_" + stage.dataset.vid;
    var POS_TTL = 90 * 864e5;
    var startSec = parseInt(stage.dataset.start, 10) || 0, endSec = parseInt(stage.dataset.end, 10) || 0;
    var resumeBox = document.getElementById("resume");
    function posGet() {
      try {
        var r = JSON.parse(window.localStorage.getItem(POS_KEY));
        if (!r || !(r.t > 0)) return null;
        if (Date.now() - (r.at || 0) > POS_TTL) { window.localStorage.removeItem(POS_KEY); return null; }
        return r;
      } catch (e) { return null; }
    }
    function posPut(t) {
      try { window.localStorage.setItem(POS_KEY, JSON.stringify({ t: Math.floor(t), at: Date.now(), nid: stage.dataset.nid || "", title: stage.dataset.title || "" })); } catch (e) { }
    }
    function posDrop() { try { window.localStorage.removeItem(POS_KEY); } catch (e) { } }
    function clock(sec) {
      sec = Math.max(0, Math.floor(sec));
      var h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
      return (h ? h + ":" + (m < 10 ? "0" : "") + m : m) + ":" + (s < 10 ? "0" : "") + s;
    }
    function hideResume() { if (resumeBox) resumeBox.hidden = true; }
    function showResume() {
      if (!resumeBox) return;
      var p = posGet();
      if (!p) return;
      var here = p.t >= startSec && (!endSec || p.t < endSec);
      if (here && p.t - startSec < 15) return;   // почти начало номера: хватит кнопки «Смотреть»
      var same = !p.nid || p.nid === stage.dataset.nid;
      var note = here ? "Вы остановились на этом номере" : same ? "Вы остановились здесь" : "Вы смотрели запись этого концерта" + (p.title ? ", остановились на номере «" + p.title + "»" : "");
      var go = document.createElement("button");
      go.type = "button"; go.className = "add-btn add-btn-s"; go.dataset.t = p.t; go.textContent = "Продолжить с " + clock(p.t);
      var txt = document.createElement("span"); txt.className = "resume-note"; txt.textContent = note;
      var no = document.createElement("button");
      no.type = "button"; no.className = "linkbtn"; no.textContent = "Забыть";
      no.addEventListener("click", function () { posDrop(); hideResume(); });
      resumeBox.textContent = "";
      resumeBox.append(go, txt, no);
      resumeBox.hidden = false;
    }
    function tnum(a) {   // время из ответа плеера: число или объект с полем времени
      if (Array.isArray(a)) a = a[0];
      if (a && typeof a === "object") a = a.time != null ? a.time : a.currentTime != null ? a.currentTime : a.position;
      a = +a;
      return isFinite(a) && a >= 0 ? a : null;
    }

    /* После окончания номера предлагаем оценить его в один тап. Показываем один раз за визит. */
    var endedCta = null, endedDone = false;
    function hideEndCta() { if (endedCta) { endedCta.remove(); endedCta = null; } }
    function openRate() {
      hideEndCta();
      var d = document.querySelector("details.rate-box");
      if (d) {
        d.open = true;
        d.scrollIntoView({ block: "center", behavior: reduceMotion ? "auto" : "smooth" });
        var r = d.querySelector("input[type=range]");
        if (r) setTimeout(function () { try { r.focus({ preventScroll: true }); } catch (e) { } }, 350);
      } else {
        var cm = document.getElementById("comments");
        if (cm) cm.scrollIntoView({ block: "start", behavior: reduceMotion ? "auto" : "smooth" });
      }
    }
    function showEndCta() {
      if (endedDone || endedCta) return;
      endedDone = true;
      endedCta = document.createElement("div");
      endedCta.className = "ended-cta";
      var t = document.createElement("p"); t.className = "ended-cta-t"; t.textContent = "Как вам номер?";
      var row = document.createElement("div"); row.className = "ended-cta-row";
      var b = document.createElement("button");
      b.type = "button"; b.className = "btn"; b.textContent = "Оценить в один тап";
      b.addEventListener("click", openRate);
      var later = document.createElement("button");
      later.type = "button"; later.className = "linkbtn"; later.textContent = "Позже";
      later.addEventListener("click", hideEndCta);
      row.append(b, later);
      endedCta.append(t, row);
      var anchor = (resumeBox && resumeBox.parentNode) ? resumeBox : stage;
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(endedCta, anchor.nextSibling);
    }
    function hookPos() {
      if (!vk || typeof vk.on !== "function") return;
      var last = 0, ticked = false, playing = false, poll = 0;
      // Длительность всего концерта не подходит для отдельного номера.
      var stop = endSec;
      function duration(d) {
        if (stage.dataset.own && isFinite(+d) && +d > 0) stop = +d;
      }
      function getLength() {
        if (stop || !stage.dataset.own || typeof vk.getDuration !== "function") return;
        try {
          var d = vk.getDuration(duration);
          if (d && typeof d.then === "function") d.then(duration, function () {});
          else duration(d);
        } catch (e) {}
      }
      getLength();
      function rec(t, force) {
        if (t !== null && stop > startSec) {
          document.dispatchEvent(new CustomEvent("sg:playback", { detail: {
            id: stage.dataset.nid, time: t, start: startSec, end: stop
          } }));
        }
        if (t === null || t < 5) return;
        var now = Date.now();
        if (!force && now - last < 4000) return;
        last = now; posPut(t);
      }
      function ask() {
        try {
          var r = vk.getCurrentTime(function (t) { rec(tnum(t), true); });
          if (r && typeof r.then === "function") r.then(function (t) { rec(tnum(t), true); }, function () { });
          else if (typeof r === "number") rec(r, true);
        } catch (e) { }
      }
      function on(ev, fn) { try { vk.on(ev, fn); } catch (e) { } }
      on("timeupdate", function (a) {
        ticked = true;
        var t = tnum(a);
        rec(t);
        // номер закончился: запись концерта длиннее, поэтому ловим конец таймкода
        if (endSec && t !== null && t >= endSec - 1) showEndCta();
      });
      on("started", function () { getLength(); playing = true; });
      on("resumed", function () { playing = true; });
      on("paused", function () { playing = false; ask(); });
      on("ended", function () { playing = false; posDrop(); showEndCta(); });
      // если плеер не присылает время сам, спрашиваем его раз в несколько секунд
      poll = setInterval(function () { if (!ticked) ask(); }, 5000);
      window.addEventListener("pagehide", function () { clearInterval(poll); if (!ticked || playing) ask(); });
    }

    function playAt(sec) {
      sec = Math.max(0, parseInt(sec, 10) || 0);
      hideResume();
      if (!iframe) {
        iframe = document.createElement("iframe");
        iframe.src = src(sec);
        iframe.title = "Запись концерта";
        iframe.allow = "autoplay; encrypted-media; fullscreen; picture-in-picture";
        iframe.setAttribute("allowfullscreen", "");
        iframe.addEventListener("load", bindApi, { once: true });
        stage.appendChild(iframe);
        var btn = stage.querySelector(".play");
        if (btn) btn.hidden = true;
      } else if (vk) {
        try { vk.seek(sec); vk.play(); } catch (e) { iframe.src = src(sec); }
      } else {
        iframe.src = src(sec); // запасной путь: перезапуск плеера с нужной секунды
      }
      stage.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" });
    }

    /* Одна обработка на весь документ: кнопки со временем появляются и позже (в комментариях). */
    document.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("button[data-t]");
      if (b) playAt(b.dataset.t);
    });

    /* Ссылка с временем открывает номер сразу с нужного места: ?t=135, ?t=2:15, ?t=1h2m3s или #t=2:15.
       Время считается по записи концерта целиком, как в плеере. */
    var want = new URLSearchParams(location.search).get("t") || (location.hash.match(/^#t=(.+)$/) || [])[1];
    var sec = parseTime(want);
    if (sec !== null) playAt(sec); else showResume();
  }

  /* ------------------------------------------------------------ похожие номера: данные на странице, список строится только при раскрытии */
  (function similar() {
    var box = document.getElementById("similar"), body = document.getElementById("similar-body"), raw = document.getElementById("similar-json");
    if (!box || !body || !raw) return;
    var built = false, root = document.documentElement.dataset.root || "";
    function build() {
      built = true;
      var data = []; try { data = JSON.parse(raw.textContent) || []; } catch (e) { }
      var ul = document.createElement("ul"); ul.className = "rel-list";
      data.forEach(function (x) {
        var li = document.createElement("li"), a = document.createElement("a"), img = document.createElement("img"), t = document.createElement("span");
        a.className = "rel-card"; a.href = root + "n/" + encodeURIComponent(x.id) + "/";
        img.src = root + "img/" + x.id + "/card.webp"; img.width = 96; img.height = 72; img.alt = ""; img.loading = "lazy"; img.decoding = "async";
        t.className = "rel-t";
        var b = document.createElement("b"); b.textContent = x.t; t.append(b);
        [x.c, x.w].forEach(function (line) { if (!line) return; var sm = document.createElement("small"); sm.textContent = line; t.append(sm); });
        a.append(img, t); li.append(a); ul.append(li);
      });
      body.append(ul);
    }
    box.addEventListener("toggle", function () { if (box.open && !built) build(); });
  })();

  function parseTime(v) {
    if (!v) return null;
    v = String(v).trim();
    var m;
    if ((m = v.match(/^(\d+)$/))) return +m[1];
    if ((m = v.match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/))) return (+m[1] || 0) * 3600 + (+m[2]) * 60 + (+m[3]);
    if ((m = v.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/)) && (m[1] || m[2] || m[3])) return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
    return null;
  }
})();

/* Онбординг первого визита: три подсказки на главной, показывается один раз */
(function () {
  var box = document.getElementById("onboard");
  if (!box) return;
  var KEY = "sg:onboarded";
  try { if (window.localStorage.getItem(KEY)) return; } catch (e) { }
  box.hidden = false;
  var btn = document.getElementById("onboard-x");
  function dismiss() {
    box.hidden = true;
    try { window.localStorage.setItem(KEY, "1"); } catch (e) { }
  }
  if (btn) btn.addEventListener("click", dismiss);
})();

/* Доп. материалы: фото-галерея (листается свайпом, кнопками и стрелками) и просмотр на весь экран */
(function () {
  function init(g) {
    var track = g.querySelector(".gal-track");
    if (!track || g.dataset.ready) return;
    g.dataset.ready = "1";
    var items = track.querySelectorAll(".gal-item");
    var prev = g.querySelector(".gal-prev"), next = g.querySelector(".gal-next"), cnt = g.querySelector(".gal-count");
    function cur() { var w = track.clientWidth || 1; return Math.max(0, Math.min(items.length - 1, Math.round(track.scrollLeft / w))); }
    function show() {
      var i = cur();
      if (cnt) cnt.textContent = (i + 1) + " / " + items.length;
      if (prev) prev.hidden = i === 0;
      if (next) next.hidden = i >= items.length - 1;
    }
    function go(d) { track.scrollTo({ left: (cur() + d) * track.clientWidth, behavior: "smooth" }); }
    var raf;
    track.addEventListener("scroll", function () { cancelAnimationFrame(raf); raf = requestAnimationFrame(show); }, { passive: true });
    if (prev) prev.addEventListener("click", function () { go(-1); });
    if (next) next.addEventListener("click", function () { go(1); });
    track.addEventListener("keydown", function (e) {
      if (e.key === "ArrowLeft") { go(-1); e.preventDefault(); }
      if (e.key === "ArrowRight") { go(1); e.preventDefault(); }
    });
    track.addEventListener("click", function (e) {
      var img = e.target.closest && e.target.closest("img");
      if (img) big(img);
    });
    window.addEventListener("resize", show);
    show();
  }
  function big(img) {
    var box = document.createElement("div");
    box.className = "lightbox";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-label", "Фото на весь экран");
    var im = document.createElement("img");
    im.src = img.currentSrc || img.src;
    im.alt = img.alt;
    var x = document.createElement("button");
    x.type = "button"; x.className = "lightbox-x"; x.setAttribute("aria-label", "Закрыть"); x.textContent = "\u00d7";
    box.appendChild(im); box.appendChild(x);
    function close() { box.remove(); document.removeEventListener("keydown", key); }
    function key(e) { if (e.key === "Escape") close(); }
    box.addEventListener("click", close);
    document.addEventListener("keydown", key);
    document.body.appendChild(box);
    x.focus();
  }
  function all() { document.querySelectorAll("[data-gal]").forEach(init); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", all); else all();
})();

/* Поделиться номером: открытка (картинка), текст и ссылка на точное время записи */
(function () {
  var box0 = document.getElementById("share"); if (!box0) return;
  var btn = document.getElementById("share-btn"), box = document.getElementById("share-box"), d = box0.dataset, built = false;
  var W = 1080, H = 1350, PIC = 810;
  function link() { var u = location.origin + location.pathname; return d.t ? u + "?t=" + d.t : u; }
  function message() {
    var head = "«" + d.title + "»" + (d.collective ? ", " + d.collective : "") + ". " + d.concert + ".";
    return head + (d.tl ? "\nСмотреть с " + d.tl + ": " : "\n") + link();
  }
  function wrap(ctx, text, maxW, maxLines) {
    var words = String(text).split(/\s+/), lines = [], cur = "";
    words.forEach(function (w) {
      var t = cur ? cur + " " + w : w;
      if (ctx.measureText(t).width <= maxW || !cur) cur = t; else { lines.push(cur); cur = w; }
    });
    if (cur) lines.push(cur);
    if (lines.length > maxLines) { lines = lines.slice(0, maxLines); var l = lines[maxLines - 1]; while (ctx.measureText(l + "…").width > maxW && l.length > 1) l = l.slice(0, -1); lines[maxLines - 1] = l + "…"; }
    return lines;
  }
  function draw(canvas, img) {
    var ctx = canvas.getContext("2d");
    ctx.fillStyle = "#090500"; ctx.fillRect(0, 0, W, H);
    if (img) {
      var k = Math.max(W / img.width, PIC / img.height), w = img.width * k, h = img.height * k;
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, PIC); ctx.clip(); ctx.drawImage(img, (W - w) / 2, (PIC - h) * 0.35, w, h); ctx.restore();
    }
    var g = ctx.createLinearGradient(0, PIC - 160, 0, PIC); g.addColorStop(0, "rgba(9,5,0,0)"); g.addColorStop(1, "#090500");
    ctx.fillStyle = g; ctx.fillRect(0, PIC - 160, W, 160);
    ctx.textBaseline = "alphabetic"; ctx.fillStyle = "#ff8b36";
    ctx.font = '700 62px "Unbounded", "Arial Black", sans-serif';
    var y = PIC + 40, lines = wrap(ctx, d.title, W - 120, 3);
    lines.forEach(function (l, i) { ctx.fillText(l, 60, y + i * 76); });
    y += lines.length * 76 + 4;
    ctx.fillStyle = "#f6ebdd"; ctx.font = '600 38px "Golos Text", system-ui, sans-serif';
    if (d.collective) { wrap(ctx, d.collective, W - 120, 1).forEach(function (l) { ctx.fillText(l, 60, y + 24); }); y += 52; }
    ctx.fillStyle = "#a8978a"; ctx.font = '400 32px "Golos Text", system-ui, sans-serif';
    wrap(ctx, d.concert, W - 120, 2).forEach(function (l, i) { ctx.fillText(l, 60, y + 24 + i * 42); });
    ctx.fillStyle = "#a8978a"; ctx.font = '400 28px "Golos Text", system-ui, sans-serif';
    ctx.fillText(d.site || "", 60, H - 48);
    if (d.tl) {
      var label = "Смотреть с " + d.tl; ctx.font = '600 30px "Golos Text", system-ui, sans-serif';
      var pw = ctx.measureText(label).width + 48;
      ctx.fillStyle = "#ff8b36"; ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(W - 60 - pw, H - 92, pw, 56, 28); else ctx.rect(W - 60 - pw, H - 92, pw, 56);
      ctx.fill(); ctx.fillStyle = "#1a0f05"; ctx.fillText(label, W - 60 - pw + 24, H - 53);
    }
  }
  function blobOf(canvas) { return new Promise(function (res) { canvas.toBlob(res, "image/png"); }); }
  function mk(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function build() {
    built = true;
    var canvas = mk("canvas", "share-card"); canvas.width = W; canvas.height = H;
    canvas.setAttribute("role", "img"); canvas.setAttribute("aria-label", "Открытка номера «" + d.title + "»");
    var ta = mk("textarea", "c-input share-text"); ta.readOnly = true; ta.rows = 4; ta.value = message(); ta.setAttribute("aria-label", "Текст для отправки");
    var status = mk("p", "c-hint share-status"); status.setAttribute("role", "status");
    var row = mk("div", "c-row share-row");
    function say(t) { status.textContent = t; }
    function act(label, fn, primary) { var b = mk("button", primary ? "btn btn-s" : "add-btn add-btn-s", label); b.type = "button"; b.addEventListener("click", fn); row.appendChild(b); return b; }
    var ready = Promise.all([
      document.fonts ? document.fonts.load('700 62px "Unbounded"', d.title).catch(function () { }) : null,
      document.fonts ? document.fonts.load('400 32px "Golos Text"', (d.collective || "") + d.concert + (d.tl || "") + "Смотреть с").catch(function () { }) : null,
      new Promise(function (res) { var im = new Image(); im.onload = function () { res(im); }; im.onerror = function () { res(null); }; im.src = d.cover; })
    ]).then(function (r) { draw(canvas, r[2]); });
    if (navigator.share) act("Отправить", function () {
      ready.then(function () { return blobOf(canvas); }).then(function (blob) {
        var file = blob && new File([blob], "nomer.png", { type: "image/png" });
        var data = { title: d.title, text: message() };
        if (file && navigator.canShare && navigator.canShare({ files: [file] })) data.files = [file]; else data.url = link();
        if (data.files) data.text = message(); else data.text = message().replace(link(), "").trim();
        return navigator.share(data);
      }).catch(function (e) { if (e && e.name !== "AbortError") say("Не удалось открыть меню отправки. Скопируйте текст."); });
    }, true);
    act("Скопировать текст", function () {
      var done = function () { say("Текст со ссылкой скопирован."); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(message()).then(done, function () { ta.select(); say("Выделили текст: нажмите «Копировать» в меню."); });
      else { ta.select(); try { document.execCommand("copy"); done(); } catch (e) { say("Выделили текст: скопируйте его."); } }
    }, !navigator.share);
    act("Сохранить открытку", function () {
      ready.then(function () { return blobOf(canvas); }).then(function (blob) {
        if (!blob) { say("Не удалось собрать открытку."); return; }
        var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "nomer-" + (location.pathname.split("/").filter(Boolean).pop() || "card") + ".png";
        document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000); say("Открытка сохранена.");
      });
    });
    var head = mk("div", "pop-head");
    var title = mk("strong", "", "Поделиться номером");
    var closeBtn = mk("button", "pop-close", "×");
    closeBtn.type = "button"; closeBtn.setAttribute("aria-label", "Закрыть"); closeBtn.addEventListener("click", function () { setOpen(false); });
    head.appendChild(title); head.appendChild(closeBtn);
    box.appendChild(head); box.appendChild(canvas); box.appendChild(ta); box.appendChild(row); box.appendChild(status);
  }
  function setOpen(open) {
    if (open && !built) build();
    box.hidden = !open;
    btn.setAttribute("aria-expanded", open ? "true" : "false");
    document.removeEventListener("click", outside);
    document.removeEventListener("keydown", esc);
    if (open) {
      document.addEventListener("click", outside);
      document.addEventListener("keydown", esc);
      var x = box.querySelector(".pop-close"); if (x) x.focus();
    }
  }
  function outside(e) { if (!box.hidden && !box0.contains(e.target)) setOpen(false); }
  function esc(e) { if (!box.hidden && e.key === "Escape") { e.stopPropagation(); setOpen(false); btn.focus(); } }
  btn.addEventListener("click", function () { setOpen(box.hidden); });
})();
