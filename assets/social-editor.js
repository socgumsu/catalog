export default function mount({ ROOT, can, cdrop, clear, el, errText, fb, fcol, fdoc, isDenied, loadCatalogForm, myName, norm, state, toast, views, OFFSTAGE, ghDispatch, namesEditor }) {
  /* ------------------------------------------------------------ правка прямо на странице номера
     Администратор на /n/<id>/ жмёт «Править номер» и меняет то, что видно из Google Таблицы:
     название, коллектив, концерт, учебный год, направления, участников, постановщиков, описание.
     Изменения уходят документами в очередь edits (как у /admin/), а на сайт попадают по кнопке
     «Обновить сайт»: сборка переносит правки в таблицу и пересобирает страницы. */
  function initNumberEdit() {
    var cm = document.getElementById("comments");
    var mainEl = document.querySelector(".number-main");
    var side = document.querySelector(".number-side");
    if (!cm || !mainEl || !side) return;
    var nid = cm.dataset.number;
    var E = { open: false, busy: false, publishing: false, data: null, num: null, con: null, orig: null, in: {}, lists: {}, status: null, pubBtn: null };
    var bar = el("div", { class: "ed-bar", hidden: true });
    mainEl.insertBefore(bar, mainEl.querySelector(".num-actions") || null);

    function adminOn() { return !!(state.ready && state.user && can("catalog")); }
    function toggleAddLink() {
      var a = document.getElementById("num-add");
      if (a) a.hidden = adminOn();
    }
    function splitNames(v) { return String(v || "").split(/[,;]+/).map(function (s) { return s.trim(); }).filter(Boolean); }
    function cName(c) { return (c && (c.name || c.title)) || ""; }
    function dirNames(d) {
      return ((d && d.directions) || []).map(function (x) { return typeof x === "string" ? x : ((x && x.name) || ""); }).filter(Boolean);
    }
    function findConcert(d, name) {
      var list = (d && d.concerts) || [];
      for (var i = 0; i < list.length; i++) if (cName(list[i]) === name) return list[i];
      return null;
    }
    function note(msg, kind) {
      if (!E.status) return;
      E.status.textContent = msg;
      E.status.className = "ed-status" + (kind === "ok" ? " ed-ok" : kind === "err" ? " ed-err" : "");
    }

    function drawBar() {
      toggleAddLink();
      if (!adminOn()) { bar.hidden = true; return; }
      bar.hidden = false;
      if (E.open) return;
      clear(bar);
      bar.className = "ed-bar";
      bar.append(
        el("button", { type: "button", class: "btn btn-s", text: "Править номер", onclick: function () { enter(); } }),
        el("span", { class: "ed-hint", text: "Видите это только вы. Правки уйдут в Google Таблицу, а на сайт — " + (can("build") ? "по кнопке «Обновить сайт»." : "после сборки, которую запускает администратор.") }));
    }

    function loadData() {
      var uid = state.user.uid, editor = can("catalog");
      return loadCatalogForm(editor).then(function (d) {
        if (!state.user || uid !== state.user.uid || editor !== can("catalog")) throw new Error("Сменился аккаунт");
        E.data = d;
        return d;
      });
    }

    function enter() {
      if (E.busy || E.open) return;
      E.busy = true;
      loadData().then(function (d) {
        E.busy = false;
        var num = null, list = (d.numbers || []);
        for (var i = 0; i < list.length; i++) if (list[i].id === nid) { num = list[i]; break; }
        if (!num) { toast("Номера нет в данных для правки. Обновите страницу после ближайшей сборки."); return; }
        E.num = num;
        E.con = findConcert(d, num.concert || "");
        E.orig = {
          title: num.title || "",
          collective: num.collective || "",
          concert: num.concert || "",
          direction: num.direction || "",
          direction2: num.direction2 || "",
          season: (E.con && E.con.season) || "",
          about: num.about || "",
          performers: splitNames(num.performers),
          choreographers: splitNames(num.choreographers)
        };
        buildEdit(d);
      }, function () { E.busy = false; toast("Не удалось загрузить данные для правки. Проверьте соединение и обновите страницу."); });
    }

    function optSelect(list, value, emptyText) {
      var s = el("select", { class: "ed-in" });
      if (emptyText) s.append(el("option", { value: "", text: emptyText }));
      list.forEach(function (v) { s.append(el("option", { value: v, text: v })); });
      s.value = value || "";
      return s;
    }

    function buildEdit(d) {
      E.open = true;
      var h1 = mainEl.querySelector("h1");
      var titleInp = el("input", { class: "ed-in ed-title", type: "text", "aria-label": "Название номера" });
      titleInp.value = E.orig.title;
      if (h1) { mainEl.insertBefore(titleInp, h1); h1.hidden = true; } else mainEl.prepend(titleInp);
      E.in.title = titleInp;

      var colP = mainEl.querySelector(".collective");
      var colInp = el("input", { class: "ed-in ed-collective", type: "text", placeholder: "Коллектив (если есть)", "aria-label": "Название коллектива" });
      colInp.value = E.orig.collective;
      mainEl.insertBefore(colInp, titleInp.nextSibling);
      if (colP) colP.hidden = true;
      E.in.collective = colInp;

      var people = (d.people || []).map(function (p) { return p && p.name; }).filter(Boolean);
      var concerts = ((d.concerts || []).map(cName)).filter(Boolean).sort(function (a, b) { return a.localeCompare(b, "ru"); });
      var dirs = dirNames(d);
      var seasons = [];
      (d.concerts || []).forEach(function (c) { if (c.season && seasons.indexOf(c.season) < 0) seasons.push(c.season); });

      var dl = el("dl", { class: "facts ed-facts" });
      var conSel = optSelect(concerts, E.orig.concert);
      E.in.concert = conSel;
      dl.append(el("div", null, el("dt", { text: "Концерт" }), el("dd", null, conSel)));
      var seasonInp = el("input", { class: "ed-in", type: "text", list: "ed-seasons", placeholder: "2025–2026", "aria-label": "Учебный год" });
      seasonInp.value = E.orig.season;
      E.in.season = seasonInp;
      dl.append(el("div", null, el("dt", { text: "Учебный год" }), el("dd", null, seasonInp)));
      var dirSel = optSelect(dirs, E.orig.direction, "— нет —");
      E.in.direction = dirSel;
      dl.append(el("div", null, el("dt", { text: "Направление" }), el("dd", null, dirSel)));
      var dir2Sel = optSelect(dirs, E.orig.direction2, "— нет —");
      E.in.direction2 = dir2Sel;
      dl.append(el("div", null, el("dt", { text: "Ещё направление" }), el("dd", null, dir2Sel)));

      var oldDl = side.querySelector(".facts");
      if (oldDl) oldDl.replaceWith(dl); else side.insertBefore(dl, side.firstChild);
      var oldAbout = side.querySelector(".about");
      var ta = el("textarea", { class: "ed-in ed-about", rows: "5", placeholder: "Описание номера (если нужно)", "aria-label": "Описание" });
      ta.value = E.orig.about;
      E.in.about = ta;
      var aboutWrap = el("div", { class: "about ed-about-wrap" }, ta);
      if (oldAbout) oldAbout.replaceWith(aboutWrap); else dl.parentNode.insertBefore(aboutWrap, dl.nextSibling);

      var chSec = side.querySelector("section.people");
      if (!chSec) {
        chSec = el("section", { class: "people" }, el("h2", { text: OFFSTAGE ? "Замыкающие" : "Постановщики" }), el("ul"));
        side.insertBefore(chSec, side.querySelector("#performers") || null);
      }
      var chEditor = namesEditor(E.orig.choreographers, null, people);
      var chUl = chSec.querySelector("ul");
      if (chUl) chUl.replaceWith(chEditor.el); else chSec.append(chEditor.el);
      E.lists.choreographers = chEditor.get;

      var pf = side.querySelector("#performers");
      if (!pf) {
        pf = el("details", { class: "people people-fold", id: "performers", open: true },
          el("summary", null, el("h2", { id: "pf-h" }, "Участники ", el("span", { class: "people-n" }))));
        side.insertBefore(pf, chSec.nextSibling);
      }
      pf.open = true;
      var cntN = pf.querySelector(".people-n");
      var pfEditor = namesEditor(E.orig.performers, function (l) { if (cntN) cntN.textContent = String(l.length); }, people);
      var pfUl = pf.querySelector("ul");
      if (pfUl) pfUl.replaceWith(pfEditor.el); else pf.append(pfEditor.el);
      E.lists.performers = pfEditor.get;

      var dls = document.getElementById("ed-seasons");
      if (!dls) { dls = el("datalist", { id: "ed-seasons" }); document.body.append(dls); }
      clear(dls);
      seasons.forEach(function (s) { dls.append(el("option", { value: s })); });

      clear(bar);
      bar.className = "ed-bar is-editing";
      var status = el("span", { class: "ed-status", text: "Правка включена: меняйте поля и нажмите «Сохранить»." });
      E.status = status;
      var saveBtn = el("button", { type: "button", class: "btn btn-s", text: "Сохранить" });
      saveBtn.addEventListener("click", function () { save(saveBtn); });
      var pub = el("button", { type: "button", class: "btn btn-ghost btn-s", text: "Обновить сайт", hidden: true });
      pub.addEventListener("click", function () { publish(pub); });
      E.pubBtn = pub;
      bar.append(saveBtn, el("button", { type: "button", class: "btn btn-ghost btn-s", text: "Отмена", onclick: function () { location.reload(); } }), pub, status);
    }

    function currentValues() {
      var pf = E.lists.performers ? E.lists.performers() : E.orig.performers.slice();
      var ch = E.lists.choreographers ? E.lists.choreographers() : E.orig.choreographers.slice();
      return {
        title: E.in.title.value.trim(),
        collective: E.in.collective.value.trim(),
        concert: E.in.concert.value,
        season: E.in.season.value.trim(),
        direction: E.in.direction.value,
        direction2: E.in.direction2.value,
        about: E.in.about.value.trim(),
        performers: pf,
        choreographers: ch
      };
    }

    function save(btn) {
      var cur = currentValues();
      if (!cur.title) { note("Название не может быть пустым.", "err"); return; }
      if (!cur.concert) { note("Выберите концерт — без него правка не уйдёт.", "err"); return; }
      var nf = {};
      function num(k, now, was) { if (String(now) !== String(was == null ? "" : was)) nf[k] = now; }
      num("title", cur.title, E.orig.title);
      num("collective", cur.collective, E.orig.collective);
      num("concert", cur.concert, E.orig.concert);
      num("direction", cur.direction, E.orig.direction);
      num("direction2", cur.direction2, E.orig.direction2);
      num("about", cur.about, E.orig.about);
      if (cur.performers.join(", ") !== E.orig.performers.join(", ")) nf.performers = cur.performers.join(", ");
      if (cur.choreographers.join(", ") !== E.orig.choreographers.join(", ")) nf.choreographers = cur.choreographers.join(", ");
      var cf = {};
      if (cur.season !== String(E.orig.season || "")) cf.season = cur.season;
      var con = findConcert(E.data, cur.concert);
      if (Object.keys(cf).length && !con) cf = {};
      if (!Object.keys(nf).length && !Object.keys(cf).length) { note("Ничего не изменено — правка не отправлена.", ""); return; }

      btn.disabled = true;
      note("Сохраняем…", "");
      var chain = Promise.resolve();
      if (Object.keys(nf).length) chain = chain.then(function () {
        return fb.f.addDoc(fcol("edits"), {
          kind: "number", targetId: nid, fields: nf,
          uid: state.user.uid, email: state.user.email || "",
          createdAt: fb.f.serverTimestamp(), status: "new"
        });
      });
      if (Object.keys(cf).length && con) chain = chain.then(function () {
        return fb.f.addDoc(fcol("edits"), {
          kind: "concert", targetId: con.id, fields: cf,
          uid: state.user.uid, email: state.user.email || "",
          createdAt: fb.f.serverTimestamp(), status: "new"
        });
      });
      chain.then(function () {
        btn.disabled = false;
        E.orig.title = cur.title;
        E.orig.collective = cur.collective;
        E.orig.concert = cur.concert;
        E.orig.direction = cur.direction;
        E.orig.direction2 = cur.direction2;
        E.orig.season = cur.season;
        E.orig.about = cur.about;
        E.orig.performers = cur.performers.slice();
        E.orig.choreographers = cur.choreographers.slice();
        if (E.pubBtn && can("build")) E.pubBtn.hidden = false;
        note(can("build") ? "Сохранено в очередь. Нажмите «Обновить сайт», чтобы правки появились у всех (1–2 минуты)." : "Сохранено в очередь. Сборку запустит администратор — правки появятся у всех после неё.", "ok");
      }, function (e) {
        btn.disabled = false;
        if (isDenied(e)) note("Нет прав на правку: в базе, скорее всего, ещё не опубликованы обновлённые правила.", "err");
        else note(errText(e), "err");
      });
    }

    function publish(btn) {
      if (!can("build")) { note("Запускать сборку может только администратор.", "err"); return; }
      if (E.publishing) return;
      E.publishing = true;
      btn.disabled = true;
      note("Запускаем сборку…", "");
      ghDispatch().then(function (r) {
        E.publishing = false;
        btn.disabled = false;
        if (r === "sent") note("Сборка запущена: обычно 1–2 минуты. Потом обновите страницу — правки будут у всех.", "ok");
        else if (r === "no-token") note("Нужен токен GitHub: откройте «Правку каталога» (/admin/), блок «Сборка сайта», вставьте токен и сохраните.", "err");
        else note("Не удалось запустить сборку (" + r + "). Попробуйте ещё раз через минуту.", "err");
      });
    }

    views.push(drawBar);
    drawBar();
    return enter;
  }
  return initNumberEdit();
}
