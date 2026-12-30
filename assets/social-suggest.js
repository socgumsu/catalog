export default function mount({ ROOT, can, cdrop, clear, el, errText, fb, fcol, fdoc, isDenied, loadCatalogForm, myName, norm, state, toast, views, OFFSTAGE, approvedPids, myNameForForm, namesEditor, ownPageUrl }) {
    var cm = document.getElementById("comments");
    var mainEl = document.querySelector(".number-main");
    var side = document.querySelector(".number-side");
    if (!cm || !mainEl || !side) return;
    var nid = cm.dataset.number;
    function splitNames(v) { return String(v || "").split(/[,;]+/).map(function (s) { return s.trim(); }).filter(Boolean); }
    function cName(c) { return (c && (c.name || c.title)) || ""; }
    function findConcert(d, name) {
      var list = (d && d.concerts) || [];
      for (var i = 0; i < list.length; i++) if (cName(list[i]) === name) return list[i];
      return null;
    }
    function loadData() {
      var uid = state.user.uid, editor = can("catalog");
      return loadCatalogForm(editor).then(function (d) {
        if (!state.user || uid !== state.user.uid || editor !== can("catalog")) throw new Error("Сменился аккаунт");
        return d;
      });
    }

    /* ---------------------------------------------------------- «Дополнить номер» для зрителя
       Вошедший пользователь открывает панель прямо на странице номера: люди, описание,
       фото и видео, репетиции, время, связанные номера и вторая запись концерта.
       Заявка уходит в submissions; номер и страница остаются на месте. */
    var U = { open: false, busy: false, data: null, num: null, con: null, orig: null, lists: {}, relRows: [], panel: null, summary: null, status: null, submit: null, consent: null, in: {} };
    var T_RE = /^\d{1,2}(:\d{1,2}){1,2}$/;

    function splitLinks(v) {
      if (Array.isArray(v)) return v.map(function (x) { return String(x || "").trim(); }).filter(Boolean);
      return String(v || "").split(/[\s,;]+/).map(function (s) { return s.trim(); }).filter(Boolean);
    }
    function vkHash(u) { var m = String(u || "").match(/[?&]hash=([^&#]+)/); return m ? m[1] : ""; }
    function parseVk(u) {
      u = String(u || "").trim();
      if (!u) return null;
      var host = /vkvideo\.ru/i.test(u) ? "vkvideo.ru" : "vk.com";
      var m = u.match(/video(-?\d+)_(\d+)/);
      if (m) return { oid: m[1], id: m[2], host: host, hash: vkHash(u) };
      var oid = u.match(/[?&]oid=(-?\d+)/i), vid = u.match(/[?&]id=(\d+)/i);
      if (oid && vid) return { oid: oid[1], id: vid[1], host: host, hash: vkHash(u) };
      return null;
    }
    function secOf(v) {
      v = String(v || "").trim();
      if (!v) return 0;
      if (/^\d+$/.test(v)) return parseInt(v, 10);
      var m = v.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
      if (m) return m[3] != null ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : (+m[1]) * 60 + (+m[2]);
      m = v.match(/^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?\s*(?:(\d+)\s*s)?$/i);
      if (m && (m[1] || m[2] || m[3])) return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
      return 0;
    }
    function coverPreview(c) {
      c = String(c || "").trim();
      if (/^https?:\/\//i.test(c)) return c;
      return ROOT + "img/" + encodeURIComponent(nid) + "/cover.webp";
    }
    function playerCard(video, start, end, label) {
      var wrap = el("div", { class: "ue-player" });
      var raw = String(video || "").trim();
      if (!raw) {
        wrap.append(el("p", { class: "add-hint", text: "Ссылки на запись пока нет — поле можно заполнить ниже." }));
        return wrap;
      }
      var pv = parseVk(raw);
      if (!pv) {
        wrap.append(el("a", { class: "btn btn-ghost btn-s", href: raw, target: "_blank", rel: "noopener", text: "Открыть запись по ссылке" }));
        return wrap;
      }
      var box = el("div", { class: "ue-frame-box", hidden: true });
      var btn = el("button", { type: "button", class: "btn btn-s", text: label || ("Смотреть запись" + (start ? " с " + start : "")) });
      btn.addEventListener("click", function () {
        if (!box.hidden) { box.hidden = true; btn.textContent = label || "Смотреть запись"; return; }
        clear(box);
        var src = "https://" + pv.host + "/video_ext.php?oid=" + encodeURIComponent(pv.oid) + "&id=" + encodeURIComponent(pv.id) +
          (pv.hash ? "&hash=" + encodeURIComponent(pv.hash) : "") + "&hd=2&autoplay=1&js_api=1&t=" + secOf(start);
        box.append(el("iframe", {
          class: "ue-frame", src: src, title: "Запись концерта", loading: "lazy",
          allow: "autoplay; encrypted-media; fullscreen; picture-in-picture", allowfullscreen: "true"
        }));
        box.hidden = false;
        btn.textContent = "Свернуть запись";
      });
      wrap.append(btn, box);
      if (start || end) wrap.append(el("p", { class: "add-hint", text: "Номер идёт " + (start ? "с " + start : "с начала") + (end ? " до " + end : "") + "." }));
      return wrap;
    }
    function urlList(values, max, ph, addText, hint) {
      var list = (values || []).slice();
      var rows = el("div", { class: "ue-rows" });
      function render() {
        clear(rows);
        if (!list.length) rows.append(el("p", { class: "add-hint", text: "Пока пусто." }));
        list.forEach(function (v, i) {
          var inp = el("input", { class: "add-in ue-url", type: "text", placeholder: ph });
          inp.value = v || "";
          inp.addEventListener("input", function () { list[i] = inp.value; if (U.touch) U.touch(); });
          rows.append(el("div", { class: "ue-row" }, inp,
            el("button", {
              type: "button", class: "add-rel-x", title: "Убрать", "aria-label": "Убрать ссылку", text: "×",
              onclick: function () { list.splice(i, 1); render(); if (U.touch) U.touch(); }
            })));
        });
      }
      render();
      var addBtn = el("button", { type: "button", class: "btn btn-ghost btn-s", text: addText || "+ Добавить ссылку" });
      addBtn.addEventListener("click", function () {
        if (list.length >= max) { toast("Можно добавить не больше " + max + "."); return; }
        list.push("");
        render();
        var inputs = rows.querySelectorAll(".ue-url");
        if (inputs.length) inputs[inputs.length - 1].focus();
      });
      var wrap = el("div", { class: "ue-urls" }, rows, addBtn, hint ? el("p", { class: "add-hint", text: hint }) : null);
      return { el: wrap, get: function () { return list.map(function (v) { return String(v || "").trim(); }).filter(Boolean); } };
    }
    function timeInput(val, label) {
      var inp = el("input", { class: "add-in", type: "text", inputmode: "numeric", placeholder: "0:02:10", "aria-label": label, autocomplete: "off" });
      inp.value = val || "";
      inp.addEventListener("input", function () { if (U.touch) U.touch(); });
      return inp;
    }
    function authorFor() {
      var u = state.user || {}, page = "";
      try { if (u.uid && approvedPids().length) page = ownPageUrl(); } catch (e) { page = ""; }
      return {
        name: String(myName() || "").slice(0, 100),
        email: String(u.email || "").slice(0, 200),
        nick: String(myNameForForm(u.uid) || "").slice(0, 60),
        links: String(page || "").slice(0, 400)
      };
    }
    function userMissing(n) {
      var out = [];
      if (!String(n.collective || "").trim()) out.push("нет коллектива");
      if (!String(n.performers || "").trim()) out.push("нет участников");
      if (!String(n.choreographers || "").trim()) out.push(OFFSTAGE ? "нет замыкающих" : "нет постановщиков");
      if (!OFFSTAGE && !String(n.start || "").trim() && !String(n.end || "").trim()) out.push("нет времени");
      if (!n.hasCover && !String(n.cover || "").trim()) out.push("нет обложки");
      if (!String(n.about || "").trim()) out.push("нет описания");
      if (!splitLinks(n.photos).length) out.push("нет фото");
      if (!String(n.video || "").trim()) out.push("нет видео");
      if (!splitLinks(n.rehearsal).length) out.push("нет репетиций");
      if (!(n.related || []).length) out.push("нет связанных номеров");
      return out;
    }

    function enterUser() {
      if (U.busy || U.open) return;
      U.busy = true;
      loadData().then(function (d) {
        U.busy = false;
        var num = null, list = (d.numbers || []);
        for (var i = 0; i < list.length; i++) if (list[i].id === nid) { num = list[i]; break; }
        if (!num) { toast("Номера нет в данных для дополнения. Обновите страницу после ближайшей сборки."); return; }
        U.data = d; U.num = num; U.con = findConcert(d, num.concert || "");
        U.orig = {
          title: num.title || "",
          concert: num.concert || "",
          collective: num.collective || "",
          about: num.about || "",
          cover: num.cover || "",
          video: num.video || "",
          photos: splitLinks(num.photos),
          rehearsal: splitLinks(num.rehearsal),
          start: num.start || "",
          end: num.end || "",
          video2: (U.con && U.con.video2) || "",
          start2: num.start2 || "",
          end2: num.end2 || "",
          related: (num.related || []).slice(0, 3).map(function (r) {
            return r && r.id ? { id: r.id, caption: r.caption || "" } : { id: String(r || ""), caption: "" };
          }),
          performers: splitNames(num.performers),
          choreographers: splitNames(num.choreographers)
        };
        buildUser(d);
      }, function () { U.busy = false; toast("Не удалось загрузить данные. Проверьте соединение и обновите страницу."); });
    }

    function buildUser(d) {
      U.open = true;
      document.body.classList.add("is-number-edit");
      var people = (d.people || []).map(function (p) { return p && p.name; }).filter(Boolean);
      var con = U.con, orig = U.orig;
      var panel = el("div", { class: "ue", id: "ue" });
      U.panel = panel;
      var anchor = mainEl.querySelector("#stage");
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(panel, anchor.nextSibling);
      else mainEl.append(panel);

      var miss = userMissing(U.num);
      var missBox = el("div", { class: "ue-miss" }, el("span", { class: "ue-miss-t", text: "Чего не хватает:" }));
      if (miss.length) miss.forEach(function (t) { missBox.append(el("span", { class: "ue-miss-i", text: t })); });
      else missBox.append(el("span", { class: "ue-miss-ok", text: "всё основное на месте — можно уточнить детали" }));

      var head = el("section", { class: "ue-head" },
        el("p", { class: "ue-kicker", text: "Дополнение номера" }),
        el("h2", { class: "ue-title", text: "Дополнить «" + orig.title + "»" }),
        el("p", { class: "ue-lead", text: "Меняйте только то, что знаете. Заявку проверит администратор: номер останется на месте, а страница обновится после публикации." }),
        el("p", { class: "ue-meta", text: "Фото и видео попадут на страницу номера и в концерт «" + (con ? cName(con) : (orig.title || "без концерта")) + "»." }),
        missBox,
        el("button", { type: "button", class: "btn btn-ghost btn-s ue-back", text: "Вернуться к номеру", onclick: function () { location.reload(); } }));

      var concertSrc = (con && con.video) || "";
      var playSec = el("section", { class: "add-media ue-sec", id: "ue-concert" },
        el("h3", { class: "add-extra-t", text: "Запись концерта" }),
        el("p", { class: "add-hint", text: "Так номер выглядит в записи концерта. Начало и конец уточняются ниже." }),
        playerCard(concertSrc, orig.start, orig.end, "Смотреть запись концерта" + (orig.start ? " с " + orig.start : "")));

      var touch = function () { if (U.touch) U.touch(); };
      var chEditor = namesEditor(orig.choreographers, touch, people);
      U.lists.choreographers = chEditor.get;
      var pfEditor = namesEditor(orig.performers, touch, people);
      U.lists.performers = pfEditor.get;
      var peopleSec = el("section", { class: "add-media ue-sec", id: "ue-people" },
        el("h3", { class: "add-extra-t", text: "Люди" }),
        el("div", { class: "add-field" }, el("span", { class: "add-label", text: OFFSTAGE ? "Замыкающие" : "Постановщики" }), chEditor.el,
          el("span", { class: "add-hint", text: "Начните вводить имя — с трёх букв откроется поиск по людям каталога." })),
        el("div", { class: "add-field" }, el("span", { class: "add-label", text: OFFSTAGE ? "Участники направления" : "Участники" }), pfEditor.el));

      var collInp = el("input", { class: "add-in", type: "text", placeholder: "Например: Limerence", "aria-label": "Коллектив" });
      collInp.value = orig.collective;
      var aboutTa = el("textarea", { class: "add-in add-area", rows: "4", placeholder: "Что важно знать зрителю: как проходит номер, откуда музыка.", "aria-label": "Описание" });
      aboutTa.value = orig.about;
      U.in.collective = collInp; U.in.about = aboutTa;
      var aboutSec = el("section", { class: "add-media ue-sec", id: "ue-about" },
        el("h3", { class: "add-extra-t", text: "Название и описание" }),
        el("label", { class: "add-field" }, el("span", { class: "add-label", text: "Коллектив" }), collInp,
          el("span", { class: "add-hint", text: "Сольный номер — оставьте пустым." })),
        el("label", { class: "add-field" }, el("span", { class: "add-label", text: "Описание" }), aboutTa));

      var coverInp = el("input", { class: "add-in", type: "text", placeholder: "https://… (ссылка на картинку)", "aria-label": "Обложка" });
      coverInp.value = /^https?:\/\//i.test(orig.cover) ? orig.cover : "";
      var coverImg = el("img", { class: "ue-cover-prev", src: coverPreview(orig.cover), alt: "Текущая обложка номера", loading: "eager" });
      coverImg.addEventListener("error", function () {
        coverImg.hidden = true;
        if (coverImg.parentNode && coverImg.parentNode.classList) coverImg.parentNode.classList.add("ue-cover-empty");
      });
      var videoInp = el("input", { class: "add-in", type: "text", placeholder: "https://vk.com/video…", "aria-label": "Видео номера" });
      videoInp.value = orig.video;
      U.in.cover = coverInp; U.in.video = videoInp;
      var photosList = urlList(orig.photos, 12, "https://…", "+ Добавить фото", "До 12 ссылок. Первое фото станет первым в блоке «Фото номера».");
      U.photos = photosList;
      var mediaSec = el("section", { class: "add-media ue-sec", id: "ue-media" },
        el("h3", { class: "add-extra-t", text: "Фото и видео" }),
        el("div", { class: "ue-cover-row" }, coverImg,
          el("label", { class: "add-field" }, el("span", { class: "add-label", text: "Обложка" }), coverInp,
            el("span", { class: "add-hint", text: "Новая ссылка заменит обложку. Пусто — оставить как есть." }))),
        el("label", { class: "add-field" }, el("span", { class: "add-label", text: "Видео номера" }), videoInp,
          el("span", { class: "add-hint", text: "Запись репетиции или другая запись. Показывается поверх обложки." })),
        el("div", { class: "add-field" }, el("span", { class: "add-label", text: "Фото номера" }), photosList.el));

      var rehList = urlList(orig.rehearsal, 6, "https://…", "+ Добавить репетицию", "Ссылки на репетиции — до 6. Появятся в «Доп. материалах» номера.");
      U.rehearsal = rehList;
      var rehSec = el("section", { class: "add-media ue-sec", id: "ue-reh" },
        el("h3", { class: "add-extra-t", text: "Репетиции" }),
        el("p", { class: "add-hint", text: "Если репетиция выложена отдельно, вставьте ссылку — она появится в материалах номера." }),
        rehList.el);

      var startInp = timeInput(orig.start, "Начало номера"), endInp = timeInput(orig.end, "Конец номера");
      U.in.start = startInp; U.in.end = endInp;
      var timeSec = el("section", { class: "add-media ue-sec", id: "ue-time" },
        el("h3", { class: "add-extra-t", text: "Время в записи концерта" }),
        el("p", { class: "add-hint", text: "Когда номер начинается и заканчивается в основной записи. Формат: 0:02:10 или 2:10." }),
        el("div", { class: "add-grid add-time-row" },
          el("label", { class: "add-field" }, el("span", { class: "add-label", text: "Начало" }), startInp),
          el("label", { class: "add-field" }, el("span", { class: "add-label", text: "Конец" }), endInp)));

      var relBox = el("div", { class: "add-rel" });
      var relSec = el("section", { class: "add-media ue-sec", id: "ue-rel" },
        el("h3", { class: "add-extra-t", text: "Связанные номера" }),
        relBox,
        el("p", { class: "add-hint", text: "До трёх номеров: другое исполнение, продолжение или подтанцовка. Подпись станет заголовком блока." }));
      function numTitle(id) {
        var arr = d.numbers || [];
        for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i].title || id;
        return id;
      }
      function addKnownRel(r) {
        var cap = el("input", { class: "add-in", type: "text", maxlength: "120", placeholder: "Почему связаны — заголовок блока" });
        cap.value = r.caption || "";
        cap.addEventListener("input", function () { if (U.touch) U.touch(); });
        var row = el("div", { class: "add-rel-row ue-rel-known" },
          el("div", { class: "add-rel-pick" },
            el("span", { class: "add-label", text: "Связанный номер" }),
            el("p", { class: "ue-rel-title", text: numTitle(r.id) }),
            el("span", { class: "add-hint", text: "Связка уже есть; можно изменить подпись." })),
          el("label", { class: "add-rel-cap-box" }, el("span", { class: "add-label", text: "Подпись (необязательно)" }), cap));
        row._relId = r.id;
        row._relOrig = r.caption || "";
        row._relCap = function () { return String(cap.value || "").trim().slice(0, 120); };
        U.relRows.push(row);
        relBox.append(row);
      }
      (orig.related || []).forEach(addKnownRel);
      function addNewRel() {
        if (U.relRows.length >= 3) { toast("Можно добавить не больше трёх связанных номеров."); return; }
        var others = (d.numbers || []).filter(function (x) { return x.id !== nid; });
        var pickedId = "";
        var picked = el("button", { type: "button", class: "add-rel-picked", hidden: true });
        var inp = el("input", { class: "add-in add-rel-search", type: "search", placeholder: "Название или коллектив" });
        var list = el("ul", { class: "add-rel-list", hidden: true });
        var cap = el("input", { class: "add-in", type: "text", maxlength: "120", placeholder: "Почему связаны — заголовок блока" });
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
              onclick: function () { pickedId = x.id; inp.value = ""; list.hidden = true; paintPicked(); if (U.touch) U.touch(); }
            }, el("b", { text: x.title || "Без названия" }),
              el("span", { text: [x.collective, x.concert, x.direction].filter(Boolean).join(" · ") }))));
          });
        }
        inp.addEventListener("focus", function () { renderList(inp.value); list.hidden = false; });
        inp.addEventListener("input", function () { renderList(inp.value); list.hidden = false; });
        inp.addEventListener("blur", function () { setTimeout(function () { list.hidden = true; }, 160); });
        picked.addEventListener("click", function () { pickedId = ""; paintPicked(); inp.focus(); if (U.touch) U.touch(); });
        cap.addEventListener("input", function () { if (U.touch) U.touch(); });
        var s = el("div", { class: "add-rel-pick" },
          el("span", { class: "add-label", text: "Связанный номер" }), picked, inp, list);
        var row = el("div", { class: "add-rel-row" }, s,
          el("label", { class: "add-rel-cap-box" }, el("span", { class: "add-label", text: "Подпись (необязательно)" }), cap),
          el("button", { type: "button", class: "add-rel-x", "aria-label": "Убрать связку", text: "×",
            onclick: function () { row.remove(); U.relRows = U.relRows.filter(function (x) { return x !== row; }); if (U.touch) U.touch(); } }));
        row._relId = function () { return pickedId; };
        row._relCap = function () { return String(cap.value || "").trim().slice(0, 120); };
        row._relOrig = null;
        U.relRows.push(row);
        relBox.append(row);
      }
      var addRelBtn = el("button", { type: "button", class: "btn btn-ghost btn-s", text: "+ Добавить связанный номер" });
      addRelBtn.addEventListener("click", addNewRel);
      relSec.insertBefore(addRelBtn, relSec.lastChild);

      var v2 = el("input", { class: "add-in", type: "text", placeholder: "https://vk.com/video…", "aria-label": "Вторая запись" });
      v2.value = orig.video2;
      var v2s = timeInput(orig.start2, "Начало во второй записи"), v2e = timeInput(orig.end2, "Конец во второй записи");
      U.in.video2 = v2; U.in.start2 = v2s; U.in.end2 = v2e;
      var v2Slot = el("div", { class: "ue-player-slot" });
      function refreshV2() { clear(v2Slot); v2Slot.append(playerCard(v2.value, v2s.value, v2e.value, "Смотреть вторую запись")); }
      v2.addEventListener("change", refreshV2);
      v2s.addEventListener("change", refreshV2);
      v2e.addEventListener("change", refreshV2);
      refreshV2();
      var more = el("details", { class: "add-more ue-more" },
        el("summary", { text: "Вторая запись концерта — нужна редко" }),
        el("div", { class: "add-more-body" },
          el("label", { class: "add-field" }, el("span", { class: "add-label", text: "Ссылка на вторую запись" }), v2,
            el("span", { class: "add-hint", text: "Если концерт выложен ещё раз отдельным видео." })),
          el("div", { class: "add-grid add-time-row" },
            el("label", { class: "add-field" }, el("span", { class: "add-label", text: "Начало" }), v2s),
            el("label", { class: "add-field" }, el("span", { class: "add-label", text: "Конец" }), v2e)),
          v2Slot));

      var sumSec = el("section", { class: "add-send", id: "ue-summary" });
      var sumList = el("ul", { class: "add-send-list" });
      var sumNote = el("p", { class: "add-hint" });
      U.summary = sumList;
      sumSec.append(el("h3", { class: "add-send-t", text: "Что отправится" }), sumList, sumNote);

      var consent = el("label", { class: "legal-check" },
        el("input", { type: "checkbox", name: "consent", required: "required" }),
        el("span", null, "Принимаю ", el("a", { href: ROOT + "terms/", target: "_blank", rel: "noopener", text: "Пользовательским соглашением" }),
          " и даю согласие на обработку данных по ", el("a", { href: ROOT + "privacy/", target: "_blank", rel: "noopener", text: "Политикой обработки персональных данных" }), "."));
      U.consent = consent.querySelector("input");
      var status = el("span", { class: "msg", role: "status" });
      U.status = status;
      var submit = el("button", { type: "submit", class: "btn", text: "Отправить заявку" });
      U.submit = submit;
      var form = el("form", { class: "ue-form" },
        sumSec, consent,
        el("div", { class: "add-actions" }, submit, status,
          el("button", { type: "button", class: "btn btn-ghost", text: "Отмена", onclick: function () { location.reload(); } })));

      function setStatus(msg, err) { status.className = "msg" + (err ? " msg-err" : ""); status.textContent = msg; }
      function origFor(k) { return orig[k]; }
      function collect() {
        var fields = {}, extra = {}, labels = {};
        function put(k, now, label, bucket) {
          if (String(now == null ? "" : now) === String(origFor(k) == null ? "" : origFor(k))) return;
          if (!String(now || "").trim() && k !== "photos") return;
          bucket[k] = String(now || "");
          labels[k] = label;
        }
        put("collective", collInp.value.trim(), "Коллектив", fields);
        put("about", aboutTa.value.trim(), "Описание", fields);
        put("cover", coverInp.value.trim(), "Обложка", fields);
        put("video", videoInp.value.trim(), "Видео номера", fields);
        var pf = U.lists.performers().join(", "), ch = U.lists.choreographers().join(", ");
        if (pf !== orig.performers.join(", ")) { fields.performers = pf; labels.performers = "Участники"; }
        if (ch !== orig.choreographers.join(", ")) { fields.choreographers = ch; labels.choreographers = OFFSTAGE ? "Замыкающие" : "Постановщики"; }
        var photos = U.photos.get();
        if (photos.join(", ") !== orig.photos.join(", ")) { fields.photos = photos.join(", "); labels.photos = "Фото номера"; }
        put("start", startInp.value.trim(), "Начало", fields);
        put("end", endInp.value.trim(), "Конец", fields);
        put("start2", v2s.value.trim(), "Начало второй записи", fields);
        put("end2", v2e.value.trim(), "Конец второй записи", fields);
        var reh = U.rehearsal.get();
        if (reh.join(", ") !== orig.rehearsal.join(", ")) { extra.rehearsal = reh; labels.rehearsal = "Репетиции"; }
        var v2v = v2.value.trim();
        if (v2v && v2v !== orig.video2) { extra.video2 = v2v; labels.video2 = "Вторая запись"; }
        var rels = [];
        U.relRows.forEach(function (row) {
          var id = typeof row._relId === "function" ? row._relId() : row._relId;
          if (!id) return;
          var cap = row._relCap();
          if (row._relOrig != null && cap === row._relOrig) return;
          rels.push({ id: id, caption: cap, known: row._relOrig != null });
        });
        if (rels.length) { extra.related = rels; labels.related = "Связанные номера"; }
        return { fields: fields, extra: extra, labels: labels };
      }
      function paintSummary() {
        var c = collect();
        clear(sumList);
        var keys = Object.keys(c.labels);
        keys.forEach(function (k) {
          var v = c.fields[k] != null ? c.fields[k] : c.extra[k];
          var text = Array.isArray(v) ? (v.length + " шт.") : String(v);
          sumList.append(el("li", { class: "add-send-row" },
            el("span", { class: "add-send-k", text: c.labels[k] }),
            el("span", { class: "add-send-v", text: text.length > 90 ? text.slice(0, 90) + "…" : text })));
        });
        sumList.hidden = !keys.length;
        var who = authorFor();
        sumNote.textContent = keys.length
          ? "Отправится от имени " + (who.name || "вас") + " (" + (who.email || "почта аккаунта") + "). Администратор проверит и опубликует."
          : "Пока ничего не изменено — заполните поля выше.";
      }
      U.touch = paintSummary;
      panel.addEventListener("input", paintSummary);
      panel.addEventListener("change", paintSummary);
      setTimeout(paintSummary, 30);

      function validate(c) {
        var all = [];
        ["cover", "video", "video2"].forEach(function (k) { if (c.fields[k]) all.push(c.fields[k]); });
        if (c.extra.video2) all.push(c.extra.video2);
        (U.photos.get()).forEach(function (u) { all.push(u); });
        (c.extra.rehearsal || []).forEach(function (u) { all.push(u); });
        for (var i = 0; i < all.length; i++) if (!/^https?:\/\/\S+$/i.test(all[i])) return "Ссылка должна начинаться с http:// или https://: " + all[i];
        if (U.photos.get().length > 12) return "Фото номера — не больше 12 ссылок.";
        if ((c.extra.rehearsal || []).length > 6) return "Репетиций — не больше 6 ссылок.";
        var times = [["start", "Начало"], ["end", "Конец"], ["start2", "Начало второй записи"], ["end2", "Конец второй записи"]];
        for (var j = 0; j < times.length; j++) if (c.fields[times[j][0]] && !T_RE.test(c.fields[times[j][0]])) return times[j][1] + ": нужен формат 0:02:10 или 2:10.";
        var s = c.fields.start || orig.start, e = c.fields.end || orig.end;
        if (s && e && secOf(e) <= secOf(s)) return "Конец номера должен быть позже начала.";
        var s2 = c.fields.start2 || orig.start2, e2 = c.fields.end2 || orig.end2;
        if (s2 && e2 && secOf(e2) <= secOf(s2)) return "Конец второй записи должен быть позже начала.";
        var curVideo = c.fields.video || orig.video, curCover = c.fields.cover || orig.cover || U.num.hasCover;
        if (curVideo && !curCover) return "Видео показывается поверх обложки: сначала добавьте обложку.";
        if ((c.extra.related || []).some(function (r) { return r.id === nid; })) return "Нельзя связать номер с ним же.";
        if (collInp.value.trim().length > 200) return "Коллектив слишком длинный.";
        if (aboutTa.value.trim().length > 4000) return "Описание слишком длинное.";
        return "";
      }
      function showDone() {
        clear(panel);
        panel.append(el("section", { class: "ue-head ue-done" },
          el("p", { class: "ue-kicker", text: "Готово" }),
          el("h2", { class: "ue-title", text: "Заявка отправлена" }),
          el("p", { class: "ue-lead", text: can("submissions") ? "У вас есть право принимать заявки: правка уйдёт в таблицу при ближайшей сборке." : "Администратор проверит дополнение и обновит страницу номера." }),
          el("div", { class: "ue-actions" },
            el("button", { type: "button", class: "btn", text: "Вернуться к номеру", onclick: function () { location.reload(); } }),
            el("a", { class: "btn btn-ghost", href: ROOT, text: "На главную" }))));
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
      function sendUser() {
        if (U.busy) return;
        var c = collect();
        var err = validate(c);
        if (err) { setStatus(err, true); return; }
        if (!Object.keys(c.fields).length && !Object.keys(c.extra).length) { setStatus("Ничего не изменено — заполните хотя бы одно поле.", true); return; }
        if (!U.consent.checked) { setStatus("Поставьте галочку согласия — без неё заявка не уйдёт.", true); return; }
        U.busy = true;
        U.submit.disabled = true;
        setStatus("Отправляем заявку…");
        var who = authorFor();
        var base = {
          targetId: nid, number: orig.title, concert: orig.concert || "",
          authorName: who.name || "Пользователь", authorEmail: who.email,
          authorNick: who.nick, authorLinks: who.links, uid: state.user.uid,
          createdAt: fb.f.serverTimestamp(), status: "new"
        };
        var jobs = [];
        if (Object.keys(c.fields).length) jobs.push(fb.f.addDoc(fcol("submissions"), Object.assign({}, base, { kind: "number", fields: c.fields })));
        if (Object.keys(c.extra).length) jobs.push(fb.f.addDoc(fcol("submissions"), Object.assign({}, base, { kind: "number-extra", fields: c.extra })));
        Promise.all(jobs).then(function () {
          U.busy = false;
          try { cdrop("user:reqs:" + state.user.uid); } catch (e) { }
          toast("Заявка отправлена.");
          showDone();
        }, function (e) {
          U.busy = false;
          U.submit.disabled = false;
          setStatus(isDenied(e) ? "Нет прав на отправку: в базе, скорее всего, ещё не опубликованы обновлённые правила." : errText(e), true);
        });
      }
      form.addEventListener("submit", function (e) { e.preventDefault(); sendUser(); });
      panel.append(head, playSec, peopleSec, aboutSec, mediaSec, rehSec, timeSec, relSec, more, form);
      panel.scrollIntoView({ block: "start", behavior: "smooth" });
    }

    return enterUser;
}
