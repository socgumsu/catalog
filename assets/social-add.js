export default function mount({ ROOT, can, cdrop, clear, el, errText, fb, fcol, fdoc, isDenied, loadCatalogForm, myName, norm, state, toast, views, approvedPids, errorState, ghDispatch, loadingState, myNameForForm, ownPageUrl, plural, signInPrompt }) {
  /* ------------------------------------------------------------ дополнение номера
     Страница /add/. Любой вошедший может предложить дополнение к номеру: коллектив,
     участники, постановщики, время, обложка, описание. Заявка уходит документом в
     submissions/{id}; администратор принимает её в /admin/, после чего сборка на GitHub
     переносит поля в Google Таблицу (tools/apply_edits.py) и сайт пересобирается. */
  function initAdd() {
    var box = document.getElementById("add");
    if (!box) return;

    var OFFSTAGE = ["SMM", "Сценарка", "Админка", "Декор", "Рабы сцены", "Футажи"];
    var CTYPES = [["auto", "Определим по названию"], ["gala", "Гала-концерт"], ["debut", "Дебют"], ["vesna", "Весна"], ["lavash", "Лаваш / летняя Студвесна"]];
    var FIELDS = [
      { k: "collective", label: "Коллектив", ph: "Например: Limerence", hint: "Сольный номер — оставьте пустым." },
      { k: "performers", label: "Участники", type: "area", hint: "Через запятую, имена так же, как на странице человека: Алиев Марат, Куницына Арина." },
      { k: "choreographers", label: "Постановщики", type: "area", hint: "Через запятую." },
      { k: "about", label: "Описание", type: "area", hint: "Как проходит номер, откуда музыка — что важно знать зрителю." }
    ];
    var MEDIA_FIELDS = [
      { k: "cover", label: "Обложка", ph: "ссылка на картинку", hint: "Только ссылка — файл загружать не нужно. Обложка идёт первой на странице номера: без неё видео не показывается." },
      { k: "photos", label: "Фото номера", type: "area", rows: 2, hint: "Ссылки на фотографии через запятую — до 12 штук. Появятся блоком «Фото номера»." },
      { k: "video", label: "Видео номера", ph: "https://…", hint: "Запись репетиции или любая другая запись. Показывается поверх обложки — сначала фото, потом видео. Пусто — номер идёт из основной концертной записи по таймкоду выше." }
    ];
    var D = { data: null, dataErr: false, mode: "", team: false, qc: "", qcOpen: false, numsOpen: true, concert: "", cur: null, busy: false, done: false, patchId: "" };
    var MODES = {
      concert: ["Добавить концерт", "≈ 1 минута", "Название, дата, ссылка на запись, описание и обложка. Концерт появится в каталоге."],
      number: ["Добавить номер или команду направления", "≈ 2 минуты", "Новый номер к концерту или команда внесценического направления: SMM, сценарка, админка, декор, рабы сцены, футажи."],
      patch: ["Дополнить номер или работу направления", "≈ 2 минуты", "Дописать участников, постановщиков или замыкающих, время, обложку и описание — к номеру концерта или к работе внесценического направления."]
    };
    function modeNow() {
      var h = String(location.hash || "").replace("#", "");
      if (h.indexOf("patch=") === 0) { D.patchId = decodeURIComponent(h.slice(6)); return "patch"; }
      if (h === "concert" || h === "patch") return h;
      if (h === "number" || h === "team") return "number";
      return "";
    }
    function goMode(m, team) {
      D.mode = m;
      D.team = !!team;
      D.done = false;
      D.busy = false;
      try { history.replaceState(null, "", "#" + (m === "number" && team ? "team" : m || "add")); } catch (e) { }
      draw();
    }

    function loadData() {
      return loadCatalogForm(false).then(function (d) { D.data = d; D.dataErr = false; }, function (e) { D.dataErr = true; console.error(e); });
    }
    function concerts() { return (D.data && D.data.concerts) || []; }
    function allNumbers() { return (D.data && D.data.numbers) || []; }
    function numbersOf(name) { return allNumbers().filter(function (n) { return !name || n.concert === name; }); }
    function concertByName(name) { var c = concerts().filter(function (x) { return x.name === name; })[0]; return c || null; }
    function directions() { return (D.data && D.data.directions) || []; }
    function seasons() {
      var out = [], known = (D.data && D.data.concerts) || [];
      known.forEach(function (c) { if (c.season && out.indexOf(c.season) < 0) out.push(c.season); });
      ["2025–2026", "2026–2027"].forEach(function (s) { if (out.indexOf(s) < 0) out.push(s); });
      return out;
    }
    function has(n, k) { return String(n[k] || "").trim() !== ""; }
    function missing(n) {
      var out = [];
      var off = isOffstageDir(n.direction);
      if (!has(n, "collective")) out.push("нет коллектива");
      if (!has(n, "performers")) out.push("нет участников");
      if (!has(n, "choreographers")) out.push(off ? "нет замыкающих" : "нет постановщиков");
      if (!off && !has(n, "start") && !has(n, "end")) out.push("нет времени");
      if (!n.hasCover) out.push("нет обложки");
      if (!has(n, "about")) out.push("нет описания");
      return out;
    }
    function chips(list, cls) {
      var w = el("span", { class: "add-badges" });
      list.forEach(function (t) { w.append(el("span", { class: "add-chip" + (cls ? " " + cls : ""), text: t })); });
      return w;
    }

    /* Автор заявки берётся из аккаунта: имя из профиля, почта из входа,
       ссылка — на страницу пользователя в каталоге (её же видно в таблице). */
    function authorInfo() {
      var u = state.user || {};
      var page = "";
      try { if (u.uid && approvedPids().length) page = ownPageUrl(); } catch (e) { page = ""; }
      return {
        name: String(myName() || "").slice(0, 100),
        email: String(u.email || "").slice(0, 200),
        nick: String(myNameForForm(u.uid) || "").slice(0, 60),
        links: String(page || "").slice(0, 400)
      };
    }

    function input(k, ph, opts) {
      var i = el("input", { class: "add-in", type: "text", placeholder: ph || "" });
      i.dataset.fk = k;
      if (opts && opts.mode) i.setAttribute("inputmode", opts.mode);
      return i;
    }
    function area(k, ph, rows) {
      var t = el("textarea", { class: "add-in add-area", rows: rows || 3, placeholder: ph || "" });
      t.dataset.fk = k;
      return t;
    }
    function select(k, list, value) {
      var s = el("select", { class: "add-in" });
      list.forEach(function (o) { s.append(el("option", { value: o[0], text: o[1] })); });
      s.dataset.fk = k;
      if (value != null) s.value = value;
      return s;
    }
    function field(label, control, hint, wide) {
      return el("label", { class: "add-field" + (wide ? " add-field-wide" : "") },
        el("span", { class: "add-label", text: label }), control,
        hint ? el("span", { class: "add-hint", text: hint }) : null);
    }
    function collect(form) {
      var out = {};
      Array.prototype.forEach.call(form.querySelectorAll("[data-fk]"), function (inp) {
        out[inp.dataset.fk] = String(inp.value || "").trim();
      });
      return out;
    }
    function formMsg(form, text, isErr) {
      var m = form.querySelector(".msg");
      if (!m) return;
      m.className = "msg" + (isErr ? " msg-err" : "");
      m.textContent = text;
    }
    function busyForm(form, on) {
      Array.prototype.forEach.call(form.querySelectorAll("button"), function (b) { b.disabled = !!on; });
    }
    var TIME_RE = /^\d{1,2}(:\d{1,2}){1,2}$/;
    var DATE_RE = /^(\d{1,2}\.\d{1,2}\.\d{4}|\d{4}-\d{2}-\d{2})$/;
    var URL_RE = /^https?:\/\/\S+$/i;

    function subDoc(kind, fields, number, concert, target) {
      var who = authorInfo();
      var doc = {
        kind: kind, targetId: String(target || "new"),
        number: String(number || "").slice(0, 200), concert: String(concert || "").slice(0, 200),
        fields: fields,
        authorName: who.name || "Пользователь",
        authorEmail: who.email,
        authorNick: who.nick,
        authorLinks: who.links,
        uid: state.user.uid, createdAt: fb.f.serverTimestamp()
      };
      if (can("submissions")) {
        doc.status = "approved";
        doc.approvedBy = state.user.uid;
        doc.approvedAt = fb.f.serverTimestamp();
      } else {
        doc.status = "new";
      }
      return doc;
    }
    function afterSubmitMsg() {
      return "Заявка отправлена. Администратор проверит её и обновит сайт.";
    }
    /* Автоматически принятая заявка (у сотрудника есть право принимать) должна сразу уехать
       в таблицу. На страницах /add/ и /n/ метаданные сборки ещё не загружены — читаем их перед запуском. */
    function dispatchAfterSubmit() {
      if (!can("build")) return Promise.resolve("none");
      return ghDispatch();
    }
    function finishSubmit(after) {
      if (!can("submissions")) { toast(afterSubmitMsg()); after(); return; }
      if (!can("build")) {
        toast("Принято автоматически и ждёт сборки: применится при следующей сборке сайта — ночью или после обновления.");
        after();
        return;
      }
      dispatchAfterSubmit().then(function (res) {
        toast(res === "sent"
          ? "Принято автоматически: сборка запущена, сайт обновится через пару минут."
          : "Принято автоматически и ждёт сборки: применится при следующей сборке сайта — ночью или после обновления.");
        after();
      });
    }

    /* «Что отправится»: живёт под формой и показывает, какие поля уйдут в заявку */
    function sendSummary(form, labels, opts) {
      var boxEl = el("section", { class: "add-send" });
      var list = el("ul", { class: "add-send-list" });
      var note = el("p", { class: "add-hint" });
      var who = authorInfo();
      var keys = Object.keys(labels);
      function paint() {
        clear(list);
        var count = 0;
        keys.forEach(function (k) {
          var inp = form.querySelector('[data-k="' + k + '"]') || form.querySelector('[data-fk="' + k + '"]') || form.querySelector('[data-x="' + k + '"]');
          if (!inp) return;
          var val = String(inp.value || "").trim();
          if (!val) return;
          if (inp.dataset.was !== undefined && val === String(inp.dataset.was || "")) return;
          count++;
          list.append(el("li", { class: "add-send-row" },
            el("span", { class: "add-send-k", text: labels[k] }),
            el("span", { class: "add-send-v", text: val.length > 90 ? val.slice(0, 90) + "…" : val })));
        });
        var rels = form.querySelectorAll(".add-rel-row");
        if (rels.length) {
          var changedRels = 0;
          Array.prototype.forEach.call(rels, function (row) {
            var rid = row._relId ? row._relId() : "";
            if (!rid) return;
            var rcap = row._relCap ? row._relCap() : "";
            if (!row._relKnown) { changedRels++; return; }
            if (rcap !== (row._relWas || "")) changedRels++;
          });
          if (changedRels) { count++; list.append(el("li", { class: "add-send-row" }, el("span", { class: "add-send-k", text: "Связанные номера" }), el("span", { class: "add-send-v", text: changedRels + " шт." }))); }
        }
        list.hidden = !count;
        note.textContent = count
          ? "Отправится от имени " + (who.name || "вас") + " (" + (who.email || "почта аккаунта") + "). Администратор проверит и опубликует."
          : "Пока ничего не изменено — заполните поля выше.";
      }
      form.addEventListener("input", paint);
      form.addEventListener("change", paint);
      setTimeout(paint, 30);
      boxEl.append(el("h3", { class: "add-send-t", text: "Что отправится" }), list, note);
      if (opts && opts.before) boxEl.append(opts.before);
      return boxEl;
    }

    function consentRow() {
      var a1 = el("a", { href: ROOT + "terms/", target: "_blank", rel: "noopener", text: "Пользовательским соглашением" });
      var a2 = el("a", { href: ROOT + "privacy/", target: "_blank", rel: "noopener", text: "Политикой обработки персональных данных" });
      return el("label", { class: "legal-check" },
        el("input", { type: "checkbox", name: "consent", required: true }),
        el("span", null, "Принимаю ", a1, " и даю согласие на обработку данных по ", a2, "."));
    }

    function submitNew(kind, fields, form, doneTitle) {
      if (D.busy) return;
      D.busy = true;
      busyForm(form, true);
      formMsg(form, "Отправляем заявку…");
      fb.f.addDoc(fcol("submissions"), subDoc(kind, fields, fields.title || "", fields.concert || "")).then(function () {
        D.busy = false;
        D.done = true;
        try { cdrop("user:reqs:" + (state.user && state.user.uid)); } catch (e) { }
        finishSubmit(function () { draw(doneTitle); });
      }, function (e) {
        D.busy = false;
        busyForm(form, false);
        formMsg(form, isDenied(e)
          ? "Нет прав на отправку. Скорее всего, в базе ещё не опубликованы правила — напишите тому, кто ведёт сайт."
          : errText(e), true);
      });
    }

    function none(title, hint, mode, team) {
      return el("div", { class: "add-done" },
        el("h2", { class: "add-done-t", text: title }),
        el("p", { class: "add-hint", text: hint }),
        el("button", { type: "button", class: "btn", text: "Отправить ещё одну заявку", onclick: function () { D.done = false; D.cur = null; D.concert = ""; goMode(mode || "", team); } }));
    }
    function backLink(label) {
      return el("p", { class: "add-back" },
        el("button", { type: "button", class: "add-link", text: label, onclick: function () { D.done = false; D.cur = null; goMode(""); } }));
    }

    /* Иконка направления — та же логика, что в build.py (assets/dir-icons.svg) */
    function dirIconName(d) {
      var rules = [["вокально", "note"], ["вокал", "mic"], ["инструмент", "guitar"], ["барабан", "drum"], ["удар", "drum"],
        ["хореограф", "dance"], ["танц", "dance"], ["театр", "ticket"], ["актер", "star"], ["оригинал", "spiral"],
        ["smm", "megaphone"], ["сценар", "script"], ["админ", "clipboard"], ["раб", "hammer"], ["декор", "spray"],
        ["футаж", "video"], ["видео", "video"], ["фото", "photo"]];
      var k = norm(d);
      for (var i = 0; i < rules.length; i++) if (k.indexOf(rules[i][0]) >= 0) return rules[i][1];
      return "star";
    }
    function dirField(opts) {
      opts = opts || {};
      var chosen = opts.value || "", team = !!opts.team;
      var box = el("div", { class: "add-dirs" });
      var hidden = el("input", { type: "hidden", name: "direction", value: chosen });
      var list;
      if (team) {
        list = OFFSTAGE.filter(function (x) { return directions().indexOf(x) >= 0; });
        if (!list.length) list = OFFSTAGE.slice();
      } else {
        var all = directions();
        var STAGE_ORDER = ["Хореография", "Вокал", "Театр", "Оригинальный жанр", "Инструментал", "Вокально-инструментальное", "Актёрка"];
        var stage = all.filter(function (d) { return OFFSTAGE.indexOf(d) < 0; })
          .sort(function (a, b) {
            var ia = STAGE_ORDER.indexOf(a), ib = STAGE_ORDER.indexOf(b);
            if (ia < 0) ia = 99; if (ib < 0) ib = 99;
            return ia - ib || a.localeCompare(b, "ru");
          });
        var off = all.filter(function (d) { return OFFSTAGE.indexOf(d) >= 0; });
        list = stage.concat(off);
      }
      list.forEach(function (d) {
        var ic = el("span", { class: "add-dir-ic", "aria-hidden": "true" });
        ic.innerHTML = '<svg class="di" aria-hidden="true" focusable="false"><use href="' + ROOT + 'assets/dir-icons.svg#di-' + dirIconName(d) + '"/></svg>';
        var b = el("button", { type: "button", class: "add-dir" + (chosen === d ? " is-on" : "") }, ic, el("span", { text: d }));
        b.addEventListener("click", function () {
          chosen = d; hidden.value = d;
          Array.prototype.forEach.call(box.querySelectorAll(".add-dir"), function (x) { x.classList.toggle("is-on", x === b); });
          if (opts.onChange) opts.onChange(d);
          hidden.dispatchEvent(new Event("change", { bubbles: true }));
        });
        box.append(b);
      });
      box.append(hidden);
      if (opts.onChange) opts.onChange(chosen);
      return el("div", { class: "add-field add-field-wide" },
        el("span", { class: "add-label", text: "Направление" }),
        el("p", { class: "add-hint", text: team ? "Внесценические направления." : "Сначала сценические, ниже — внесценические." }),
        box);
    }
    function concertField(hintText) {
      var picked = "", sec = el("div", { class: "add-field add-field-wide" });
      var inp = el("input", { class: "add-in add-search", type: "search", placeholder: "Начните вводить: гала, студвесна, 2025" });
      var hidden = el("input", { type: "hidden", name: "concert", value: "" });
      var picks = el("div", { class: "add-picks" });
      function fill() {
        var q = norm(inp.value), items = concerts().filter(function (c) {
          return !q || norm((c.name || "") + " " + (c.season || "") + " " + (c.year || "")).indexOf(q) >= 0;
        }).slice(0, 8);
        clear(picks);
        if (!items.length) { picks.append(el("p", { class: "add-pick-empty", text: "Концерт не найден — возможно, его ещё нет в каталоге." })); return; }
        items.forEach(function (c) {
          var b = el("button", { type: "button", class: "add-pick" + (picked === c.name ? " is-on" : "") },
            el("span", { class: "add-pick-t", text: c.name }),
            el("span", { class: "add-pick-s", text: [c.season, c.year, plural((numbersOf(c.name) || []).length, "номер", "номера", "номеров")].filter(Boolean).join(" · ") }));
          b.addEventListener("click", function () { picked = c.name; hidden.value = c.name; inp.value = c.name; fill(); });
          picks.append(b);
        });
      }
      inp.addEventListener("input", function () { picked = ""; hidden.value = ""; fill(); });
      fill();
      sec.append(el("span", { class: "add-label", text: "Концерт" }), el("p", { class: "add-hint", text: hintText || "" }), inp, hidden, picks);
      return sec;
    }
    function chooseView() {
      var wrap = el("div", { class: "add-modes" });
      [["concert", "Концерт"], ["number", "Номер и команда направления"], ["patch", "Дополнить номер"]].forEach(function (pair) {
        var m = MODES[pair[0]];
        wrap.append(el("div", { class: "add-mode" },
          el("button", { type: "button", class: "add-mode-btn", onclick: function () { goMode(pair[0], false); } },
            el("span", { class: "add-mode-t", text: m[0] }),
            el("span", { class: "add-mode-d", text: m[2] }),
            el("span", { class: "add-mode-m", text: m[1] }))));
      });
      return wrap;
    }

    /* --- новый концерт ------------------------------------------------------------- */
    function concertFormView() {
      var wrap = el("div", { class: "add-work" });
      wrap.append(backLink("← Добавить в каталог"));
      var form = el("form", { class: "add-form" });
      var grid = el("div", { class: "add-grid" });
      var nameF = field("Название концерта", input("topic", "Например: Отель Соблазн"), "Необязательно — если пусто, соберём из типа и сезона.");
      nameF.classList.add("add-field-wide");
      grid.append(nameF);
      grid.append(field("Дата", input("date", "14.05.2026", { mode: "numeric" }), "Можно не заполнять — поставим, когда появятся номера."));
      grid.append(field("Ссылка на запись в VK", input("video", "https://vk.ru/video-227636138_456239051"), "Нужна ссылка на видео, а не на пост с анонсом. Если записи ещё нет — вставьте ссылку на пост: заменим позже."));
      grid.append(field("Тип концерта", select("ctype", CTYPES, "auto")));
      grid.append(field("Сезон", select("season", seasons().map(function (s) { return [s, s]; }), "2025–2026"), "Из типа и сезона соберём название, если не заполнить поле выше."));
      var seas = seasons().map(function (s) { return [s, s]; });

      grid.append(field("Аватарка", input("cover", "ссылка на картинку"), "Только ссылка — файл загружать не нужно."));
      grid.append(field("Описание", area("about", "Что это за концерт, для зрителя", 4), "Необязательно.", true));
      form.append(grid);
      var more = el("details", { class: "add-more" });
      more.append(el("summary", { text: "Вторая запись концерта — нужна редко" }));
      more.append(el("div", { class: "add-more-body" },
        el("label", { class: "add-field" },
          el("span", { class: "add-label", text: "Ссылка на вторую запись" }),
          input("video2", "если есть другая версия записи"),
          el("span", { class: "add-hint", text: "Например, запись с другой камеры. Обычно не нужна." }))));
      form.append(more);
      form.append(sendSummary(form, {
        topic: "Название", date: "Дата", video: "Ссылка на запись", video2: "Вторая запись",
        ctype: "Тип концерта", season: "Сезон", cover: "Аватарка", about: "Описание",
      }));
      form.append(consentRow());
      form.append(el("div", { class: "add-actions" },
        el("button", { type: "submit", class: "btn", text: "Отправить заявку" }),
        el("span", { class: "msg", role: "status" })));
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        var f = collect(form);
        var ctypeLabel = "";
        CTYPES.forEach(function (x) { if (x[0] === f.ctype) ctypeLabel = x[1]; });
        if (!f.topic) f.topic = (ctypeLabel && f.ctype !== "auto" ? ctypeLabel : "Концерт") + (f.season ? ", " + f.season : "");
        f.title = f.topic;
        if (!f.video || !URL_RE.test(f.video)) { formMsg(form, "Нужна ссылка на запись в VK — начните с https://", true); return; }
        if (f.video2 && !URL_RE.test(f.video2)) { formMsg(form, "Вторая запись тоже должна быть ссылкой.", true); return; }
        if (f.date && !DATE_RE.test(f.date)) { formMsg(form, "Дата — в виде 14.05.2026.", true); return; }
        if (f.cover && !URL_RE.test(f.cover) && !/^[^\s/]+\.(jpe?g|png|webp)$/i.test(f.cover)) { formMsg(form, "Обложка — ссылка на картинку.", true); return; }
        submitNew("concert-new", f, form, "Заявка на концерт отправлена");
      });
      wrap.append(form);
      return wrap;
    }

    /* --- новый номер или команда направления --------------------------------------- */
    function numberFormView() {
      var team = D.team;
      var wrap = el("div", { class: "add-work" });
      wrap.append(backLink("← Добавить в каталог"));
      var tabs = el("div", { class: "add-tabs" },
        el("button", { type: "button", class: "add-tab" + (team ? "" : " is-on"), text: "Новый номер", onclick: function () { if (team) goMode("number", false); } }),
        el("button", { type: "button", class: "add-tab" + (team ? " is-on" : ""), text: "Команда направления", onclick: function () { if (!team) goMode("number", true); } }));
      wrap.append(tabs);

      var conList = concerts().map(function (c) { return [c.name, c.name]; });
      var dirList = (team ? OFFSTAGE.filter(function (x) { return directions().indexOf(x) >= 0; }) : directions()).map(function (d) { return [d, d]; });
      if (team && !dirList.length) dirList = OFFSTAGE.map(function (d) { return [d, d]; });

      var form = el("form", { class: "add-form" });
      var grid = el("div", { class: "add-grid" });
      if (team) {
        grid.append(concertField("Команда относится к конкретному концерту."));
        grid.append(dirField({ team: true }));
        grid.append(field("Название", input("title", "оставьте пустым — будет «Команда СММ»"), "Можно не заполнять."));
        grid.append(field("Участники", area("performers", "Алиев Марат, Куницына Арина", 3), "Через запятую.", true));
        grid.append(field("Замыкающие", area("choreographers", "кто замыкает направление", 2), "Через запятую."));
        grid.append(field("Описание", area("about", "Чем занимается команда", 3), "Необязательно.", true));
        grid.append(field("Аватарка", input("cover", "ссылка на картинку"), "Только ссылка."));
      } else {
        var labels = {
          concert: "Концерт", direction: "Направление", title: "Название", collective: "Коллектив",
          performers: "Участники", choreographers: "Постановщики", start: "Начало", end: "Конец",
          start2: "Начало 2", end2: "Конец 2", links: "Ссылки", about: "Описание", cover: "Аватарка",
        };
        var chLabel = el("span", { class: "add-label", text: "Постановщики" });
        var chArea = area("choreographers", "ФИО постановщиков", 2);
        var syncRole = function (d) {
          var off = isOffstageDir(d);
          chLabel.textContent = off ? "Замыкающие" : "Постановщики";
          chArea.placeholder = off ? "кто замыкает направление" : "ФИО постановщиков";
          labels.choreographers = off ? "Замыкающие" : "Постановщики";
        };
        grid.append(concertField("Номер привяжется к этому концерту."));
        grid.append(dirField({ onChange: syncRole }));
        grid.append(field("Название номера", input("title", "Например: Ритм сердца")));
        grid.append(field("Коллектив", input("collective", "Например: Limerence"), "Сольный номер — оставьте пустым."));
        grid.append(field("Участники", area("performers", "Алиев Марат, Куницына Арина", 3), "Через запятую."));
        grid.append(el("label", { class: "add-field" }, chLabel, chArea, el("span", { class: "add-hint", text: "Через запятую." })));
        grid.append(field("Начало", input("start", "0:52:10", { mode: "numeric" }), "Время в записи концерта."));
        grid.append(field("Конец", input("end", "0:58:10", { mode: "numeric" })));
        grid.append(field("Начало 2", input("start2", "0:12:30", { mode: "numeric" }), "Если номер есть и во второй записи концерта."));
        grid.append(field("Конец 2", input("end2", "0:18:40", { mode: "numeric" }), "Можно не заполнять."));
        grid.append(field("Ссылки", input("links", "трек, группа — через запятую")));
        grid.append(field("Описание", area("about", "О чём номер, кто автор", 4), "Необязательно.", true));
        grid.append(field("Аватарка", input("cover", "ссылка на картинку"), "Только ссылка — файл загружать не нужно.", true));
      }
      form.append(grid);
      form.append(sendSummary(form, team ? {
        concert: "Концерт", direction: "Направление", title: "Название", performers: "Участники",
        choreographers: "Замыкающие", about: "Описание", cover: "Аватарка",
      } : labels));
      form.append(consentRow());
      form.append(el("div", { class: "add-actions" },
        el("button", { type: "submit", class: "btn", text: "Отправить заявку" }),
        el("span", { class: "msg", role: "status" })));
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        var f = collect(form);
        if (!f.concert) { formMsg(form, "Выберите концерт.", true); return; }
        if (!f.direction) { formMsg(form, team ? "Выберите направление команды." : "Выберите направление.", true); return; }
        if (team) {
          if (!f.performers) { formMsg(form, "Добавьте хотя бы одного участника.", true); return; }
          if (!f.title) f.title = "Команда " + f.direction;
        } else if (!f.title) { formMsg(form, "Напишите название номера.", true); return; }
        if (f.start && !TIME_RE.test(f.start)) { formMsg(form, "Начало — мм:сс или ч:мм:сс.", true); return; }
        if (f.end && !TIME_RE.test(f.end)) { formMsg(form, "Конец — мм:сс или ч:мм:сс.", true); return; }
        if (f.start2 && !TIME_RE.test(f.start2)) { formMsg(form, "Начало во второй записи — мм:сс или ч:мм:сс.", true); return; }
        if (f.end2 && !TIME_RE.test(f.end2)) { formMsg(form, "Конец во второй записи — мм:сс или ч:мм:сс.", true); return; }
        if (f.cover && !URL_RE.test(f.cover) && !/^[^\s/]+\.(jpe?g|png|webp)$/i.test(f.cover)) { formMsg(form, "Обложка — ссылка на картинку.", true); return; }
        submitNew(team ? "team" : "number-new", f, form, team ? "Заявка на команду направления отправлена" : "Заявка на новый номер отправлена");
      });
      wrap.append(form);
      return wrap;
    }

    /* --- «Дополнить номер»: поиск концерта, выбор номера, правка полей ---------------- */
    function stepHead(num, title, hint) {
      return el("div", { class: "add-step-head" },
        el("span", { class: "add-step-num", text: num }),
        el("h2", { class: "add-step-title", text: title }),
        hint ? el("span", { class: "add-step-hint", text: hint }) : null);
    }
    function concertPicks() {
      var q = norm(D.qc);
      var list = concerts().filter(function (c) { return !q || norm(c.name + " " + (c.season || "") + " " + (c.year || "")).indexOf(q) >= 0; });
      var ul = el("ul", { class: "add-picks" });
      if (!list.length) { ul.append(el("li", { class: "add-empty", text: "Ничего не нашлось. Попробуйте год или часть названия." })); return ul; }
      list.slice(0, 12).forEach(function (c) {
        var n = numbersOf(c.name).length;
        var b = el("button", { type: "button", class: "add-pick" + (D.concert === c.name ? " is-on" : ""),
          onclick: function () { D.concert = c.name; D.cur = null; D.done = false; D.qc = ""; D.qcOpen = false; D.numsOpen = true; draw(); } },
          el("span", { class: "add-pick-t", text: c.name || "Без названия" }),
          el("span", { class: "add-pick-s", text: [c.season ? "учебный год " + c.season : "", n ? n + " " + plural(n, "номер", "номера", "номеров") : "номера не заведены"].filter(Boolean).join(" · ") }));
        ul.append(el("li", null, b));
      });
      return ul;
    }
    function concertStep() {
      var sec = el("section", { class: "add-step" });
      sec.append(stepHead("1", "Концерт", "поиск по названию, году и направлению"));
      var open = !D.concert || D.qcOpen;
      if (!open) {
        sec.append(el("button", { type: "button", class: "add-pick is-on add-pick-single",
          title: "Нажмите, чтобы выбрать другой концерт",
          onclick: function () { D.qcOpen = true; draw(); } },
          el("span", { class: "add-pick-t", text: D.concert }),
          el("span", { class: "add-pick-s", text: "выбран · нажмите, чтобы изменить" })));
        sec.append(el("p", { class: "add-open-link" },
          el("button", { type: "button", class: "add-link", text: "Раскрыть все концерты", onclick: function () { D.qcOpen = true; draw(); } })));
        return sec;
      }
      var inp = el("input", { class: "add-in add-search", type: "search", placeholder: "Например: гала, студвесна, 2025" });
      inp.value = D.qc;
      inp.addEventListener("input", function () {
        D.qc = inp.value;
        var list = sec.querySelector(".add-picks");
        if (list) list.replaceWith(concertPicks());
      });
      sec.append(inp);
      sec.append(concertPicks());
      return sec;
    }
    function isOffstageDir(d) { return OFFSTAGE.indexOf(String(d || "")) >= 0; }
    function works() { return allNumbers().filter(function (n) { return isOffstageDir(n.direction); }); }

    function numberRow(n, extras) {
      var m = missing(n);
      var sub = [n.concert, n.direction, n.start ? "с " + n.start : ""].filter(Boolean).join(" · ");
      return el("li", null, el("button", { type: "button", class: "add-row" + (D.cur && D.cur.id === n.id ? " is-on" : ""),
        onclick: function () { D.cur = n; D.done = false; D.numsOpen = false; draw(); } },
        el("span", { class: "add-row-main" },
          el("b", { class: "add-row-t", text: n.title || "Без названия" }),
          el("span", { class: "add-row-s", text: sub + (extras ? " · " + extras : "") })),
        m.length ? chips(m) : el("span", { class: "add-chip add-chip-ok", text: "всё заполнено" })));
    }

    function numberStep() {
      var sec = el("section", { class: "add-step" });
      sec.append(stepHead("2", "Номер или команда направления", "бейджи показывают, чего не хватает"));
      if (!D.concert) {
        sec.append(el("p", { class: "add-hint", text: "Сначала выберите концерт — покажем его номера и команды направлений." }));
        return sec;
      }
      if (D.cur && !D.numsOpen) {
        sec.append(el("p", { class: "add-open-link" },
          el("button", { type: "button", class: "add-link", text: "Раскрыть номера и команды направлений", onclick: function () { D.numsOpen = true; draw(); } })));
        return sec;
      }
      var list = numbersOf(D.concert);
      if (list.length) {
        var ul = el("ul", { class: "add-rows" });
        list.forEach(function (n) { ul.append(numberRow(n)); });
        sec.append(ul);
      } else {
        sec.append(el("p", { class: "add-hint", text: "У этого концерта пока нет номеров на сайте. Напишите администратору — их добавят." }));
      }
      return sec;
    }
    function picked() {
      var n = D.cur;
      var card = el("article", { class: "add-picked" });
      var cover;
      if (n.hasCover) {
        var src = ROOT + "img/" + encodeURIComponent(n.id) + "/card.webp";
        cover = el("img", { class: "add-picked-img", src: src, alt: "" });
      } else {
        cover = el("button", { type: "button", class: "add-picked-img add-picked-img-empty", text: "нет обложки — добавить",
          title: "Перейти к обложке, фото и видео",
          onclick: function () {
            var media = document.getElementById("add-media");
            if (!media) return;
            media.scrollIntoView({ behavior: "smooth", block: "center" });
            var inp = media.querySelector('[data-k="cover"]');
            if (inp) setTimeout(function () { inp.focus({ preventScroll: true }); }, 350);
          } });
      }
      var body = el("div", { class: "add-picked-body" },
        el("h2", { class: "add-picked-t", text: n.title || "Без названия" }),
        el("p", { class: "add-picked-s", text: [isOffstageDir(n.direction) ? "работа направления" : "", n.direction, n.concert, [n.start, n.end].filter(Boolean).join("–")].filter(Boolean).join(" · ") }));
      var m = missing(n);
      if (m.length) body.append(chips(m, "add-chip-warn"));
      if (n.url) body.append(el("a", { class: "add-link", href: n.url, target: "_blank", rel: "noopener", text: "Открыть страницу на сайте ↗" }));
      card.append(cover, body);
      return card;
    }
    function patchForm() {
      var n = D.cur;
      var c = concertByName(n.concert);
      var offstage = isOffstageDir(n.direction);
      var fields = FIELDS;
      if (offstage) {
        fields = FIELDS.map(function (f) {
          return f.k === "choreographers" ? { k: f.k, label: "Замыкающие", type: "area", hint: "Через запятую — кто замыкает направление." } : f;
        });
      }
      var form = el("form", { class: "add-form" });
      var canTime = !!c && (!!c.video || has(n, "start") || has(n, "end"));
      if (canTime) {
        var timing = el("div", { class: "add-timing" });
        timing.append(
          el("div", { class: "add-timing-head" },
            el("b", { text: offstage ? "Время работы в записи концерта" : "Время номера в записи" }),
            c && c.video ? el("a", { class: "add-link", href: c.video, target: "_blank", rel: "noopener", text: "Открыть запись концерта ↗" }) : null));
        var row = el("div", { class: "add-time-row" });
        [["start", "Начало", "0:52:10"], ["end", "Конец", "0:58:10"]].forEach(function (x) {
          var inp = el("input", { class: "add-in add-time", type: "text", inputmode: "numeric", placeholder: x[2] });
          inp.dataset.k = x[0]; inp.dataset.was = n[x[0]] || ""; inp.value = n[x[0]] || "";
          row.append(el("label", { class: "add-field" }, el("span", { class: "add-label", text: x[1] }), inp));
        });
        timing.append(row);
        timing.append(el("p", { class: "add-hint", text: "Включите запись, остановите на начале номера и впишите время: принимаем 0:52:10 и 52:10." }));
        form.append(timing);
      }

      function patchGrid(defs) {
        var grid = el("div", { class: "add-grid" });
        defs.forEach(function (f) {
          var inp = f.type === "area"
            ? el("textarea", { class: "add-in add-area", rows: f.rows || (f.k === "about" ? 4 : 2) })
            : el("input", { class: "add-in", type: "text", placeholder: f.ph || "" });
          inp.dataset.k = f.k;
          inp.dataset.was = n[f.k] || "";
          inp.value = n[f.k] || "";
          grid.append(el("label", { class: "add-field" + (f.type === "area" ? " add-field-wide" : "") },
            el("span", { class: "add-label", text: f.label }), inp,
            f.hint ? el("span", { class: "add-hint", text: f.hint }) : null));
        });
        return grid;
      }

      form.append(patchGrid(fields));

      var media = el("section", { class: "add-media", id: "add-media" });
      media.append(el("h3", { class: "add-extra-t", text: "Обложка, фото и видео" }), patchGrid(MEDIA_FIELDS));
      form.append(media);

      if (c) {
        var others = allNumbers().filter(function (x) { return x.id !== n.id; })
          .sort(function (a, b) { return norm(a.title + " " + a.collective + " " + a.concert) < norm(b.title + " " + b.collective + " " + b.concert) ? -1 : 1; });

        function relRow(init) {
          if (relBox.querySelectorAll(".add-rel-row").length >= 3) return;
          function refreshSend() {
            try { form.dispatchEvent(new Event("input", { bubbles: true })); } catch (e) { }
          }
          var pickedId = init && init.id ? init.id : "";
          var pickedCap = init && init.caption ? init.caption : "";
          var picked = el("button", { type: "button", class: "add-rel-picked", hidden: true });
          var inp = el("input", { class: "add-in add-rel-search", type: "search", placeholder: "Название или коллектив" });
          var list = el("ul", { class: "add-rel-list", hidden: true });
          var cap = el("input", { class: "add-in add-rel-cap", type: "text", maxlength: "120", placeholder: "Почему связаны — заголовок блока" });
          function byId(id) { return others.filter(function (x) { return x.id === id; })[0] || null; }
          function paintPicked() {
            picked.hidden = !pickedId;
            if (!pickedId) { picked.textContent = ""; return; }
            var x = byId(pickedId);
            picked.textContent = "✓ " + (x ? (x.title || x.id) : pickedId) + " — нажмите, чтобы сменить";
          }
          function renderList(q) {
            clear(list);
            var nq = norm(q);
            var found = others.filter(function (x) {
              return !nq || norm((x.title || "") + " " + (x.collective || "") + " " + (x.concert || "")).indexOf(nq) >= 0;
            }).slice(0, 8);
            list.append(el("li", { class: "add-rel-empty", text: found.length ? "Выберите номер:" : "Ничего не нашлось — попробуйте другое слово." }));
            found.forEach(function (x) {
              list.append(el("li", null, el("button", { type: "button", class: "add-rel-opt",
                onclick: function () { pickedId = x.id; inp.value = ""; list.hidden = true; paintPicked(); refreshSend(); },
              }, el("b", { text: x.title || "Без названия" }),
                el("span", { text: [x.collective, x.concert, x.direction].filter(Boolean).join(" · ") }))));
            });
          }
          inp.addEventListener("focus", function () { renderList(inp.value); list.hidden = false; });
          inp.addEventListener("input", function () { renderList(inp.value); list.hidden = false; });
          inp.addEventListener("blur", function () { setTimeout(function () { list.hidden = true; }, 160); });
          picked.addEventListener("click", function () { pickedId = ""; paintPicked(); refreshSend(); inp.focus(); });
          cap.addEventListener("input", refreshSend);
          var s = el("div", { class: "add-rel-pick" },
            el("span", { class: "add-label", text: "Связанный номер" }), picked, inp, list);
          var row = el("div", { class: "add-rel-row" }, s,
            el("label", { class: "add-rel-cap-box" }, el("span", { class: "add-label", text: "Подпись (необязательно)" }), cap),
            el("button", { type: "button", class: "add-rel-x", "aria-label": "Убрать связку", text: "×", onclick: function () { row.remove(); refreshSend(); } }));
          if (pickedId) { cap.value = pickedCap; paintPicked(); }
          row._relId = function () { return pickedId; };
          row._relCap = function () { return String(cap.value || "").trim().slice(0, 120); };
          row._relKnown = !!(init && init.id);
          row._relWas = (init && init.caption) || "";
          relBox.append(row);
        }

        var relBox = el("div", { class: "add-rel" });
        var relSec = el("section", { class: "add-rel-sec" });
        relSec.append(el("h3", { class: "add-extra-t", text: "Связанные номера" }));
        var addRelBtn = el("button", { type: "button", class: "btn btn-s btn-ghost", text: "+ Добавить связанный номер" });
        addRelBtn.addEventListener("click", function () { relRow(); if (relBox.lastChild) relBox.lastChild.scrollIntoView({ block: "nearest" }); });
        (n.related || []).slice(0, 3).forEach(function (r) { relRow(r && r.id ? r : { id: r }); });
        relSec.append(relBox, addRelBtn,
          el("p", { class: "add-hint", text: "Другой номер, с которым этот связан — например, «Горе» и номер «Горе» коллектива «Сумрак» (подтанцовка). Подпись станет заголовком блока, а ваше имя подпишется под ним. Если подпись не заполнить, заголовком будет направление связанного номера — у каждой стороны связки оно своё." }));
        form.append(relSec);

        var more = el("details", { class: "add-more" });
        more.append(el("summary", { text: "Вторая запись концерта — нужна редко" }));
        var v2 = el("input", { class: "add-in", type: "text", placeholder: "https://vk.ru/video..." });
        v2.dataset.x = "video2"; v2.dataset.was = c.video2 || ""; v2.value = c.video2 || "";
        var v2s = el("input", { class: "add-in", type: "text", placeholder: "0:12:30", inputmode: "numeric" });
        v2s.dataset.k = "start2"; v2s.dataset.was = n.start2 || ""; v2s.value = n.start2 || "";
        var v2e = el("input", { class: "add-in", type: "text", placeholder: "0:18:40", inputmode: "numeric" });
        v2e.dataset.k = "end2"; v2e.dataset.was = n.end2 || ""; v2e.value = n.end2 || "";
        more.append(el("div", { class: "add-more-body" },
          el("label", { class: "add-field" },
            el("span", { class: "add-label", text: "Ссылка на вторую запись" }), v2,
            el("span", { class: "add-hint", text: "Если концерт выложен ещё раз отдельным видео — вставьте ссылку." })),
          el("label", { class: "add-field" },
            el("span", { class: "add-label", text: "Начало во второй записи" }), v2s,
            el("span", { class: "add-hint", text: "Где номер начинается в этой записи. Можно не заполнять." })),
          el("label", { class: "add-field" },
            el("span", { class: "add-label", text: "Конец во второй записи" }), v2e,
            el("span", { class: "add-hint", text: "Можно не заполнять." }))));
        form.append(more);
      }

      form.append(sendSummary(form, {
        collective: "Коллектив", performers: "Участники", choreographers: offstage ? "Замыкающие" : "Постановщики", about: "Описание",
        cover: "Обложка", photos: "Фото номера", video: "Видео номера", start: "Начало", end: "Конец",
        video2: "Вторая запись",
      }));
      form.append(consentRow());
      form.append(el("div", { class: "add-actions" },
        el("button", { type: "submit", class: "btn", text: "Отправить заявку" }),
        el("span", { class: "msg", role: "status" })));
      form.addEventListener("submit", function (e) { e.preventDefault(); sendPatch(form); });
      return form;
    }
    function sendPatch(form) {
      if (D.busy) return;
      var n = D.cur, fields = {}, changed = 0, bad = "";
      Array.prototype.forEach.call(form.querySelectorAll("[data-k]"), function (inp) {
        var k = inp.dataset.k, v = inp.value.trim();
        if (v === (inp.dataset.was || "")) return;
        fields[k] = v; changed++;
      });
      var extra = {};
      Array.prototype.forEach.call(form.querySelectorAll("[data-x]"), function (inp) {
        var k = inp.dataset.x, v = String(inp.value || "").trim();
        if (v === (inp.dataset.was || "")) return;
        extra[k] = v;
      });
      var rels = [];
      var curCover = Object.prototype.hasOwnProperty.call(fields, "cover") ? fields.cover : n.hasCover;
      var curVideo = Object.prototype.hasOwnProperty.call(fields, "video") ? fields.video : (n.video || "");
      Array.prototype.forEach.call(form.querySelectorAll(".add-rel-row"), function (row) {
        var id = row._relId ? row._relId() : "";
        if (!id) return;
        if (rels.some(function (r) { return r.id === id; })) return;
        rels.push({ id: id, caption: row._relCap ? row._relCap() : "", known: !!(row._relKnown) });
      });
      var knownCaps = {};
      (n.related || []).forEach(function (r) {
        if (r && typeof r === "object" && r.id) knownCaps[r.id] = r.caption || "";
        else if (typeof r === "string") knownCaps[r] = "";
      });
      var relOut = [];
      rels.forEach(function (r) {
        if (Object.prototype.hasOwnProperty.call(knownCaps, r.id)) {
          if ((knownCaps[r.id] || "") !== r.caption) relOut.push({ id: r.id, caption: r.caption, known: true });
        } else {
          relOut.push({ id: r.id, caption: r.caption });
        }
      });
      if (relOut.length) extra.related = relOut;
      var hasExtra = Object.keys(extra).length > 0;
      if (!changed && !hasExtra) { formMsg(form, "Ничего не изменили — заполните хотя бы одно поле."); return; }
      if (curVideo && !curCover) bad = "Видео показывать не с чем: первым на странице всегда идёт обложка, добавьте её.";
      else if (extra.video2 && !URL_RE.test(extra.video2)) bad = "Вторая запись — ссылка, начните с https://";
      else if (fields.start && !TIME_RE.test(fields.start)) bad = "Начало — мм:сс или ч:мм:сс.";
      else if (fields.end && !TIME_RE.test(fields.end)) bad = "Конец — мм:сс или ч:мм:сс.";
      else Object.keys(fields).forEach(function (k) {
        if (bad) return;
        if (k === "about" && fields[k].length > 4000) bad = "Описание слишком длинное.";
        else if (k !== "about" && fields[k].length > 1000) bad = "Одно из полей слишком длинное.";
      });
      if (bad) { formMsg(form, bad, true); return; }
      var jobs = [];
      if (changed) jobs.push(fb.f.addDoc(fcol("submissions"), subDoc("number", fields, n.title, n.concert, n.id)));
      if (hasExtra) jobs.push(fb.f.addDoc(fcol("submissions"), subDoc("number-extra", extra, n.title, n.concert, n.id)));
      D.busy = true;
      busyForm(form, true);
      formMsg(form, "Отправляем заявку…");
      Promise.all(jobs).then(function () {
        D.busy = false; D.done = true;
        try { cdrop("user:reqs:" + (state.user && state.user.uid)); } catch (e) { }
        finishSubmit(function () { draw(); });
      }, function (e) {
        D.busy = false;
        busyForm(form, false);
        formMsg(form, isDenied(e)
          ? "Нет прав на отправку. Скорее всего, в базе ещё не опубликованы правила — напишите тому, кто ведёт сайт."
          : errText(e), true);
      });
    }

    function draw(doneTitle) {
      clear(box);
      if (!state.ready) { box.append(loadingState("Проверяем вход…")); return; }
      if (!state.user) {
        box.append(signInPrompt("Войдите, чтобы добавить в каталог",
          "Так администратор узнает, кого спросить, а новые номера привяжутся к вашей странице. Смотреть каталог можно и без входа."));
        return;
      }
      if (!D.mode) D.mode = modeNow();
      if (!D.mode) { box.append(chooseView()); return; }

      if (D.dataErr) { box.append(errorState("Не удалось загрузить каталог.", function () { D.dataErr = false; loadData().then(function () { draw(); }); })); return; }
      if (!D.data) { box.append(loadingState("Загружаем каталог…")); loadData().then(function () { draw(doneTitle); }); return; }
      if (D.patchId && !D.cur) {
        var want = String(D.patchId);
        var found = allNumbers().filter(function (n) { return n.id === want; })[0];
        if (found) { D.cur = found; D.concert = found.concert || ""; D.qc = ""; D.numsOpen = false; }
        D.patchId = "";
        try { history.replaceState(null, "", "#patch"); } catch (e) { }
        draw(doneTitle);
        return;
      }
      if (D.mode === "concert") { box.append(concertFormView()); return; }
      if (D.mode === "number") {
        if (D.done) box.append(none(doneTitle || "Заявка отправлена",
          "Администратор проверит заявку и обновит сайт — обычно это занимает день.",
          "number", D.team));
        else box.append(numberFormView());
        return;
      }
      var wrap = el("div", { class: "add-work" });
      wrap.append(backLink("← Добавить в каталог"));
      wrap.append(concertStep());
      wrap.append(numberStep());
      if (D.cur && D.done) wrap.append(none("Заявка отправлена",
        "Администратор проверит дополнение и обновит страницу — правку увидят все.",
        "patch", false));
      else if (D.cur) { wrap.append(picked()); wrap.append(patchForm()); }
      box.append(wrap);
    }

    window.addEventListener("hashchange", function () {
      var m = modeNow();
      if (m && m !== D.mode) {
        D.mode = m; D.done = false;
        if (!D.patchId) { D.cur = null; D.concert = ""; D.qc = ""; D.qcOpen = false; D.numsOpen = true; }
        draw();
      }
    });
    views.push(draw);
    draw();
  }
  initAdd();
}
