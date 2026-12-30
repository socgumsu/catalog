export default function mount({ ROOT, can, cdrop, clear, el, errText, fb, fcol, fdoc, isDenied, loadCatalogForm, myName, norm, state, toast, views, approveClaim, emptyState, errorState, isStaff, loadMe, loadingState, normPerms, recountBuzz, recountWhen, refreshViews, signInPrompt, tsMs }) {
  /* ------------------------------------------------------------ правка каталога
     Страница /admin/. Администратор меняет поля номера, концерта или человека.
     Правка уходит документом в edits/{id}; её переносит в Google Таблицу сборка на GitHub
     (tools/apply_edits.py), после чего сайт пересобирается — и правку видят все. */
  function initAdmin() {
    var box = document.getElementById("admin");
    if (!box) return;
    var REPO = "socgumsu/catalog";
    var KIND = { numbers: "number", concerts: "concert", people: "person" };
    var A = { tab: "numbers", q: "", qBy: {}, open: {}, listHost: null, data: null, dataErr: false, cur: null, busy: false,
              meta: null, metaErr: false, queue: [], queueErr: false,
              subs: [], subsErr: false, subsBusy: false, reports: [], reportsErr: false, userPhotos: [], photosErr: false,
              editors: [], invites: [], editorsErr: false, editorsBusy: false, roleChecked: false, booted: "",
              claimsPending: [], claimsApproved: [], claimsAppeals: [], claimsErr: false, claimsBusy: false,
              catalog: null, syncMsg: "", syncBusy: false, buzzMsg: "", buzzBusy: false, synced: false };

    /* свернуть/развернуть секцию админки, сохраняя состояние между перерисовками */
    function foldSection(id, title, opts) {
      opts = opts || {};
      var det = el("details", { class: "adm-card adm-fold" });
      det.id = opts.id || ("adm-" + id);
      det.open = A.open[id] !== undefined ? A.open[id] : !!opts.open;
      det.addEventListener("toggle", function () { A.open[id] = det.open; });
      var sum = el("summary", { class: "adm-sum" }, el("span", { class: "adm-sum-t", text: title }));
      if (opts.count != null && opts.count !== "") sum.append(el("span", { class: "adm-chip adm-chip-count", text: String(opts.count) }));
      if (opts.hint) sum.append(el("span", { class: "c-hint adm-sum-hint", text: opts.hint }));
      var body = el("div", { class: "adm-fold-body" });
      det.append(sum, body);
      return { root: det, body: body };
    }
    function fmtVal(v) {
      if (v == null) return "";
      if (Array.isArray(v)) return v.join(", ");
      if (typeof v === "object") { try { return JSON.stringify(v); } catch (e) { return ""; } }
      return String(v);
    }
    function fieldLabel(kind, k) {
      var defs = tabOfKind(kind) === "numbers" ? NUM_FIELDS : tabOfKind(kind) === "concerts" ? CON_FIELDS : PPL_FIELDS;
      for (var i = 0; i < defs.length; i++) if (defs[i].k === k) return defs[i].label;
      var map = { start2: "Начало 2", end2: "Конец 2", video2: "Видео 2", direction2: "Ещё направление" };
      return map[k] || k;
    }
    function tabOfKind(kind) {
      if (kind === "number" || kind === "number-new" || kind === "number-extra") return "numbers";
      if (kind === "concert" || kind === "concert-new") return "concerts";
      return "people";
    }
    function adminItem(kind, id) {
      var arr = (A.data && A.data[tabOfKind(kind)]) || [];
      for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i];
      return null;
    }
    /* «было → станет» для правки/истории: значения из каталога против полей правки */
    function diffBlock(kind, before, after) {
      after = after || {};
      var keys = Object.keys(after);
      if (!keys.length) return null;
      var box = el("div", { class: "adm-diff" });
      keys.forEach(function (k) {
        var bv = fmtVal(before ? before[k] : ""), av = fmtVal(after[k]);
        if (bv === av) return;
        box.append(el("div", { class: "adm-diff-row" },
          el("span", { class: "adm-diff-k", text: fieldLabel(kind, k) }),
          el("span", { class: "adm-diff-v" },
            bv ? el("s", { class: "adm-diff-old", text: bv }) : el("span", { class: "c-hint", text: "пусто" }),
            el("span", { class: "adm-diff-arr", "aria-hidden": "true", text: "→" }),
            el("b", { class: "adm-diff-new", text: av || "пусто" }))));
      });
      return box.childNodes.length ? box : null;
    }
    var NUM_FIELDS = [
      { k: "title", label: "Название", req: true },
      { k: "collective", label: "Коллектив" },
      { k: "concert", label: "Концерт", type: "select", opts: "concerts" },
      { k: "direction", label: "Направление", type: "select", opts: "directions" },
      { k: "direction2", label: "Ещё направление", type: "select", opts: "directions" },
      { k: "order", label: "№ в концерте", hint: "Порядок номера внутри концерта: 1, 2, 3… Если пусто — сайт поставит по времени начала." },
      { k: "performers", label: "Участники", type: "area", hint: "Имена через запятую — так же, как на странице человека: по ним строятся связи и похожие номера." },
      { k: "choreographers", label: "Постановщики / замыкающие", type: "area", hint: "Имена через запятую." },
      { k: "about", label: "Описание", type: "area" },
      { k: "cover", label: "Обложка", hint: "Имя файла в папке covers (например vs26-svyazany.jpg) или прямая ссылка на картинку." },
      { k: "start", label: "Начало", hint: "мм:сс или ч:мм:сс — с этого места начнётся запись концерта." },
      { k: "end", label: "Конец", hint: "Можно оставить пустым." },
      { k: "links", label: "Ссылки", type: "area", hint: "Соцсети через запятую, пробел или с новой строки." },
      { k: "track", label: "Трек", type: "area", hint: "Ссылка на аудио ВКонтакте." },
      { k: "old_url", label: "Старый адрес" },
    ];
    var CON_FIELDS = [
      { k: "name", label: "Название", req: true },
      { k: "date", label: "Дата", hint: "ГГГГ-ММ-ДД, например 2026-05-14." },
      { k: "video", label: "Видео", hint: "Ссылка на запись концерта. Ссылка на пост ВК тоже подойдёт." },
      { k: "video2", label: "Видео 2", hint: "Запасная ссылка: используется, если основная не открылась." },
      { k: "topic", label: "Тема" },
      { k: "season", label: "Учебный год", hint: "25-26 или 2025–2026." },
      { k: "year", label: "Год", hint: "Четыре цифры." },
      { k: "ctype", label: "Тип концерта" },
      { k: "playlist", label: "Плейлист", hint: "Ссылка на плейлист ВКонтакте или альбом Яндекс Музыки." },
      { k: "cover", label: "Обложка" },
      { k: "about", label: "Описание", type: "area" },
    ];
    var PPL_FIELDS = [
      { k: "name", label: "Имя", req: true, hint: "Меняйте осторожно: в номерах люди записаны этими именами. После переименования поправьте и номера." },
      { k: "about", label: "О себе", type: "area" },
      { k: "link", label: "Ссылка" },
    ];
    function fieldDefs() { return A.tab === "numbers" ? NUM_FIELDS : A.tab === "concerts" ? CON_FIELDS : PPL_FIELDS; }
    function items() { return (A.data && A.data[A.tab]) || []; }
    function titleOf(it) { return A.tab === "people" ? it.name : it.title || it.name || ""; }
    function subOf(it) {
      if (A.tab === "numbers") return [it.concert, it.direction].filter(Boolean).join(" · ");
      if (A.tab === "concerts") return [it.date, it.topic].filter(Boolean).join(" · ");
      return it.link || "";
    }
    /* Публичные страницы: номер и человек. У концертов отдельной страницы нет. */
    function pageHref(kind, id) {
      var tab = tabOfKind(kind);
      id = String(id || "");
      if (!id || id === "new") return "";
      if (tab === "numbers") return ROOT + "n/" + encodeURIComponent(id) + "/";
      if (tab === "people") return ROOT + "p/" + encodeURIComponent(id) + "/";
      return "";
    }
    function pageTitle(kind, item, fields) {
      var t = item ? (item.title || item.name || "") : "";
      if (!t && fields) t = fields.title || fields.name || "";
      if (tabOfKind(kind) === "numbers") {
        var c = (item && item.collective) || (fields && fields.collective) || "";
        if (c) t = (t || "Без названия") + " — " + c;
      }
      return t;
    }
    function pageLink(kind, id, text, cls) {
      var href = pageHref(kind, id);
      if (!href) return el("span", { class: cls || "", text: text });
      return el("a", { class: (cls ? cls + " " : "") + "adm-page-link", href: href, target: "_blank", rel: "noopener", text: text });
    }
    function kindLabel(k) {
      if (k === "number") return "Номер";
      if (k === "number-extra") return "Ссылки номера";
      if (k === "concert") return "Концерт";
      if (k === "number-new") return "Новый номер";
      if (k === "team") return "Команда направления";
      if (k === "concert-new") return "Новый концерт";
      return "Человек";
    }

    function loadData() {
      var uid = state.user.uid;
      return loadCatalogForm(true).then(function (d) {
        if (state.user && uid === state.user.uid && can("catalog")) { A.data = d; A.dataErr = false; }
      }, function (e) { A.dataErr = true; console.error(e); });
    }
    function loadMeta() {
      A.metaErr = false;
      return fb.f.getDoc(fdoc("meta/sync")).then(function (s) { A.meta = s.exists() ? s.data() : {}; },
        function () { A.meta = {}; A.metaErr = true; });
    }
    function loadQueue() {
      A.queueErr = false;
      return fb.f.getDocs(fb.f.query(fcol("edits"), fb.f.orderBy("createdAt", "desc"), fb.f.limit(20))).then(function (sn) {
        A.queue = [];
        sn.forEach(function (d) { var v = d.data(); v.id = d.id; A.queue.push(v); });
      }, function (e) { A.queueErr = true; console.error(e); });
    }
    /* заявки с /add/: ждут проверки (new) или ждут переноса в таблицу (approved) */
    function loadSubs() {
      A.subsErr = false;
      return fb.f.getDocs(fb.f.query(fcol("submissions"), fb.f.where("status", "in", ["new", "approved"]), fb.f.limit(30))).then(function (sn) {
        A.subs = [];
        sn.forEach(function (d) { var v = d.data(); v.id = d.id; A.subs.push(v); });
        A.subs.sort(function (a, b) {
          var ta = a.createdAt && a.createdAt.toMillis ? a.createdAt.toMillis() : 0;
          var tb = b.createdAt && b.createdAt.toMillis ? b.createdAt.toMillis() : 0;
          return tb - ta;
        });
      }, function (e) { A.subsErr = true; console.error(e); });
    }
    function loadReports() {
      A.reportsErr = false;
      return fb.f.getDocs(fb.f.query(fcol("reports"), fb.f.where("status", "==", "new"), fb.f.limit(20))).then(function (snap) {
        var list = [];
        snap.forEach(function (d) { var o = d.data(); o.id = d.id; list.push(o); });
        list.sort(function (a, b) { return tsMs(b.createdAt) - tsMs(a.createdAt); });
        return Promise.all(list.map(function (r) {
          return fb.f.getDoc(fdoc("comments/" + r.commentId)).then(function (cd) {
            r.comment = cd.exists() ? cd.data() : null;
            return r;
          }, function () { r.comment = null; return r; });
        }));
      }).then(function (list) { A.reports = list; draw(); }, function () { A.reportsErr = true; draw(); });
    }
    function reasonLabel(k) { return k === "abuse" ? "оскорбления" : k === "ads" ? "реклама и ссылки" : k === "other" ? "другое" : "спам"; }
    function resolveReport(r, status, commentStatus) {
      var jobs = [];
      if (commentStatus) jobs.push(fb.f.updateDoc(fdoc("comments/" + r.commentId), { status: commentStatus }));
      jobs.push(fb.f.updateDoc(fdoc("reports/" + r.id), { status: status, resolvedBy: state.user.uid, resolvedAt: fb.f.serverTimestamp() }));
      return Promise.all(jobs).then(function () {
        toast(status === "resolved" ? "Комментарий скрыт." : "Жалоба отклонена.");
      }).then(reload, function (e) { toast(errText(e)); });
    }
    function renderReports() {
      var live = (A.reports || []).filter(function (r) { return r.status === "new"; });
      var f = foldSection("reports", "Жалобы", { open: !!live.length, count: live.length });
      f.body.append(el("p", { class: "c-hint", text: "Приходят с кнопки «⋯» под комментарием. «Скрыть» убирает комментарий с сайта." }));
      if (A.reportsErr) { f.body.append(el("p", { class: "c-hint", text: "Не удалось прочитать жалобы. Проверьте правила базы." })); return f.root; }
      if (!live.length) { f.body.append(el("p", { class: "c-hint", text: "Жалоб нет." })); return f.root; }
      live.forEach(function (r) {
        var c = r.comment;
        var row = el("div", { class: "adm-report" });
        row.append(el("p", { class: "adm-report-t", text: (c && c.authorName ? c.authorName + ": " : "") + (c ? c.text : "комментарий не найден") }));
        row.append(el("p", { class: "c-hint", text: "Причина: " + reasonLabel(r.reason) + (r.numberId ? " · номер " + r.numberId : "") }));
        var hide = el("button", { type: "button", class: "btn btn-s", text: "Скрыть комментарий" });
        hide.addEventListener("click", function () { hide.disabled = true; resolveReport(r, "resolved", "hidden"); });
        var skip = el("button", { type: "button", class: "btn btn-s btn-ghost", text: "Отклонить" });
        skip.addEventListener("click", function () { skip.disabled = true; resolveReport(r, "rejected", ""); });
        row.append(el("div", { class: "adm-admin-actions" }, hide, skip));
        f.body.append(row);
      });
      return f.root;
    }
    /* Заявки на страницы, апелляции и подтверждённые страницы: только для администратора. */
    function loadClaims() {
      A.claimsErr = false;
      return Promise.all([
        fb.f.getDocs(fcol("claims")),
        fb.f.getDocs(fb.f.query(fcol("appeals"), fb.f.where("status", "==", "pending"))).catch(function () { return null; })
      ]).then(function (r) {
        A.claimsPending = []; A.claimsApproved = []; A.claimsAppeals = []; A.claimByUid = {};
        r[0].forEach(function (d) {
          var x = d.data(); x.id = d.id;
          (x.status === "pending" ? A.claimsPending : A.claimsApproved).push(x);
          if (x.status === "approved" && x.uid) A.claimByUid[x.uid] = d.id;
        });
        if (r[1]) r[1].forEach(function (d) { var x = d.data(); x.id = d.id; A.claimsAppeals.push(x); });
        function byName(a, b) { return claimName(a.id).localeCompare(claimName(b.id), "ru"); }
        A.claimsPending.sort(byName); A.claimsApproved.sort(byName); A.claimsAppeals.sort(byName);
      }, function (e) { A.claimsErr = true; console.error(e); });
    }
    /* Карта uid → подтверждённая страница для ссылок с фото. Сами заявки читает только админ,
       для модератора фильтруем только подтверждённые страницы. */
    function loadClaimsMap() {
      return fb.f.getDocs(fb.f.query(fcol("claims"), fb.f.where("status", "==", "approved"))).then(function (sn) {
        var map = {};
        sn.forEach(function (d) { var x = d.data(); if (x.status === "approved" && x.uid) map[x.uid] = d.id; });
        A.claimByUid = map;
      }, function () { A.claimByUid = A.claimByUid || {}; });
    }
    function claimName(pid) {
      var arr = (A.data && A.data.people) || [];
      for (var i = 0; i < arr.length; i++) if (arr[i].id === pid) return arr[i].name || pid;
      return pid;
    }
    function claimFresh() { cdrop("admin:"); return reload(); }

    /* Редактор читает только разделы, на которые у него есть права: иначе правила базы вернут отказ. */
    function reload() {
      var jobs = [];
      if (state.admin || can("build")) jobs.push(loadMeta());
      if (state.admin) jobs.push(loadEditors(), loadClaims());
      else if (can("submissions")) jobs.push(loadClaimsMap());
      if (can("catalog")) jobs.push(loadQueue());
      if (can("submissions")) jobs.push(loadSubs());
      if (can("reports")) jobs.push(loadReports());
      if (can("submissions")) jobs.push(loadAvatarList());
      return Promise.all(jobs).then(function () {
        draw();
        /* один раз за вход подтягиваем список людей и номеров из catalog.json */
        if (state.admin && !A.synced) { A.synced = true; syncList(false, true); }
      });
    }

    /* Фото пользователей: новые фото приходят со статусом pending и ждут проверки.
       approved — видно на сайте, rejected — скрыто, у человека растёт счётчик отклонений. */
    function loadAvatarList() {
      A.userPhotos = [];
      A.photosErr = false;
      return fb.f.getDocs(fb.f.query(fcol("users"), fb.f.limit(300))).then(function (sn) {
        sn.forEach(function (d) {
          var x = d.data() || {};
          var st = x.avatarStatus || "";
          if (!x.avatar && st === "approved") return;
          if (st !== "pending" && st !== "rejected" && !x.avatar) return;
          A.userPhotos.push({
            uid: d.id, avatar: x.avatar || "", avatarBig: x.avatarBig || "",
            status: st, rejects: x.avatarRejects || 0,
            name: x.name || "", nick: x.nick || ""
          });
        });
        A.userPhotos.sort(function (a, b) {
          var rank = { pending: 0, rejected: 1, approved: 2 };
          var dr = (rank[a.status] || 9) - (rank[b.status] || 9);
          if (dr) return dr;
          return String(a.name || a.nick).localeCompare(String(b.name || b.nick), "ru");
        });
      }, function (e) { A.photosErr = true; console.error(e); });
    }
    function setProfilesAvatar(uid, val) {
      /* uid в профиле не хранится: страницу владельца находим по подтверждённой заявке profiles/{pid} */
      return fb.f.getDocs(fb.f.query(fcol("claims"), fb.f.where("uid", "==", uid), fb.f.where("status", "==", "approved"))).then(function (sn) {
        var pids = [];
        sn.forEach(function (d) { if ((d.data().status || "") === "approved") pids.push(d.id); });
        if (!pids.length) return;
        return Promise.all(pids.map(function (pid) {
          return fb.f.getDoc(fdoc("profiles/" + pid)).then(function (d) { return d.exists() ? pid : ""; });
        })).then(function (list) {
          var exist = list.filter(Boolean);
          if (!exist.length) return;
          var b = fb.f.writeBatch(fb.db);
          exist.forEach(function (pid) { b.set(fdoc("profiles/" + pid), { avatar: val }, { merge: true }); });
          return b.commit();
        });
      }, function () { });
    }
    function approveUserAvatar(u) {
      return fb.f.updateDoc(fdoc("users/" + u.uid), { avatarStatus: "approved", approveCheckedAt: fb.f.serverTimestamp() })
        .then(function () { return setProfilesAvatar(u.uid, u.avatarBig || u.avatar); })
        .then(function () { toast("Фото одобрено — появится на сайте после обновления."); return reload(); },
          function (e) { toast(errText(e)); });
    }
    function rejectUserAvatar(u) {
      return fb.f.updateDoc(fdoc("users/" + u.uid), {
        avatarStatus: "rejected",
        avatarRejects: fb.f.increment(1),
        rejectCheckedAt: fb.f.serverTimestamp()
      }).then(function () { return setProfilesAvatar(u.uid, ""); })
        .then(function () { toast("Фото отклонено. У человека это учтено."); return reload(); },
          function (e) { toast(errText(e)); });
    }
    function removeUserAvatar(uid) {
      return fb.f.updateDoc(fdoc("users/" + uid), { avatar: "", avatarBig: "", avatarStatus: "", updatedAt: fb.f.serverTimestamp() })
        .then(function () { return setProfilesAvatar(uid, ""); })
        .then(function () { toast("Фото убрано."); return reload(); },
          function (e) { toast(errText(e)); });
    }
    function avatarGroupBox(title, arr, kind) {
      var box = el("div", { class: "adm-ava-group" });
      box.append(el("h3", { class: "adm-ava-h", text: title + " · " + arr.length }));
      if (!arr.length) { box.append(el("p", { class: "c-hint", text: "Пусто." })); return box; }
      var wrap = el("div", { class: "adm-avas" });
      arr.forEach(function (u) {
        var acts = el("div", { class: "adm-ava-acts" });
        if (u.status !== "approved") acts.append(el("button", { type: "button", class: "btn btn-s", text: "Одобрить", onclick: function () { approveUserAvatar(u); } }));
        if (u.status !== "rejected") acts.append(el("button", { type: "button", class: "btn btn-s btn-ghost", text: "Отклонить", onclick: function () { rejectUserAvatar(u); } }));
        acts.append(el("button", { type: "button", class: "linkbtn", text: "Убрать", onclick: function () { if (confirm("Убрать фото совсем?")) removeUserAvatar(u.uid); } }));
        var img = (u.avatar || (u.status === "pending" && u.avatarBig))
          ? el("img", { class: "adm-ava-img", src: u.status === "pending" ? (u.avatarBig || u.avatar) : u.avatar, alt: "" })
          : el("span", { class: "adm-ava-img adm-ava-none", text: "—" });
        var nm = el("span", { class: "adm-ava-nm", text: u.name || u.nick || u.uid });
        var pid = A.claimByUid && A.claimByUid[u.uid];
        var who = pid
          ? el("a", { class: "adm-ava-who", href: ROOT + "p/" + encodeURIComponent(pid) + "/", target: "_blank", rel: "noopener", title: "Открыть подтверждённую страницу" }, img, nm)
          : el("span", { class: "adm-ava-who" }, img, nm);
        wrap.append(el("div", { class: "adm-ava adm-ava-" + u.status },
          who,
          el("span", { class: "c-hint", text: u.status === "pending" ? "ждёт проверки" : u.status === "rejected" ? "отклонено" + (u.rejects ? " · всего " + u.rejects : "") : "одобрено" }),
          acts));
      });
      box.append(wrap);
      return box;
    }
    function renderAvatars() {
      var list = A.userPhotos || [];
      var pend = list.filter(function (u) { return u.status === "pending"; });
      var rej = list.filter(function (u) { return u.status === "rejected"; });
      var appr = list.filter(function (u) { return u.status !== "pending" && u.status !== "rejected"; });
      var f = foldSection("photos", "Фото пользователей", { open: !!pend.length, count: pend.length ? pend.length + " ждут" : list.length });
      f.body.append(el("p", { class: "adm-hint-text", text: "Новое фото сначала ждёт проверки: «Одобрить» — появится у комментариев и на странице человека, «Отклонить» — скрыто, человек увидит статус и сможет загрузить другое. Счётчик отклонений копится у человека." }));
      if (A.photosErr) { f.body.append(el("p", { class: "c-hint", text: "Не удалось прочитать список фото." })); return f.root; }
      if (!list.length) { f.body.append(el("p", { class: "c-hint", text: "Фотографий пока нет." })); return f.root; }
      if (pend.length) f.body.append(avatarGroupBox("Ждут проверки", pend, "pending"));
      if (rej.length) f.body.append(avatarGroupBox("Отклонены", rej, "rejected"));
      f.body.append(avatarGroupBox("Одобрены", appr, "approved"));
      return f.root;
    }

    /* ------------------------------------------------ редакторы
       Администратор выдаёт права по e-mail. Приглашённый входит тем же адресом —
       загрузка профиля сама превращает приглашение в запись admins со списком прав. */
    var PERM_LIST = [
      { k: "catalog", t: "Каталог", h: "правит номера, концерты и людей; правки уходят в Google Таблицу" },
      { k: "submissions", t: "Заявки и фото", h: "принимает и отклоняет заявки с сайта, проверяет фото пользователей" },
      { k: "reports", t: "Жалобы", h: "разбирает жалобы и скрывает комментарии" },

    ];
    function permText(p) {
      if (p === "photos") return "Заявки и фото";
      for (var i = 0; i < PERM_LIST.length; i++) if (PERM_LIST[i].k === p) return PERM_LIST[i].t;
      return p;
    }
    function permChips(perms, all) {
      var box = el("span", { class: "adm-perms" });
      var list = all ? PERM_LIST.map(function (p) { return p.k; }) : normPerms(perms);
      if (!list.length) box.append(el("span", { class: "c-hint", text: "без прав" }));
      list.forEach(function (p) { box.append(el("span", { class: "adm-chip", text: permText(p) })); });
      return box;
    }
    function permPicker(cur) {
      var wrap = el("div", { class: "adm-perm-pick" });
      var boxes = {};
      PERM_LIST.forEach(function (p) {
        var inp = el("input", { type: "checkbox", value: p.k });
        inp.checked = (cur || []).indexOf(p.k) >= 0;
        boxes[p.k] = inp;
        wrap.append(el("label", { class: "adm-perm" }, inp,
          el("span", null, el("b", { text: p.t }), el("span", { class: "c-hint", text: " — " + p.h }))));
      });
      return { root: wrap, get: function () { return PERM_LIST.map(function (p) { return p.k; }).filter(function (k) { return boxes[k].checked; }); } };
    }
    function loadEditors() {
      A.editorsErr = false;
      return Promise.all([fb.f.getDocs(fcol("admins")), fb.f.getDocs(fcol("invites"))]).then(function (res) {
        A.editors = []; A.invites = [];
        res[0].forEach(function (d) {
          var v = d.data() || {}; v.uid = d.id;
          A.editors.push(v);
        });
        res[1].forEach(function (d) {
          var v = d.data() || {}; v.email = d.id;
          A.invites.push(v);
        });
        A.editors.sort(function (a, b) {
          var da = a.role === "admin" ? 0 : 1, db = b.role === "admin" ? 0 : 1;
          if (da !== db) return da - db;
          return String(a.name || a.email || "").localeCompare(String(b.name || b.email || ""), "ru");
        });
      }, function (e) { A.editorsErr = true; console.error(e); });
    }
    function renderEditors() {
      var f = foldSection("editors", "Редакторы", { open: false, count: (A.editors || []).length });
      f.body.append(el("p", { class: "adm-hint-text", text: "Редактор входит на сайт своим аккаунтом и видит только отмеченные разделы. Права можно менять и отзывать в любой момент — они применятся сразу." }));
      if (A.editorsErr) { f.body.append(el("p", { class: "c-hint", text: "Не удалось прочитать список редакторов. Проверьте права и правила базы." })); return f.root; }

      var mail = el("input", { class: "adm-in", type: "email", placeholder: "почта редактора", autocomplete: "off", autocapitalize: "off", spellcheck: "false" });
      var pick = permPicker(["catalog"]);
      var msg = el("p", { class: "msg", role: "status", hidden: true });
      var inviteBtn = el("button", { type: "button", class: "btn adm-save", text: "Пригласить" });
      inviteBtn.addEventListener("click", function () {
        if (A.editorsBusy) return;
        msg.hidden = true;
        var email = mail.value.trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { msg.hidden = false; msg.textContent = "Проверьте адрес почты."; return; }
        var perms = pick.get();
        if (!perms.length) { msg.hidden = false; msg.textContent = "Отметьте хотя бы одно право."; return; }
        var busy = (A.editors || []).some(function (x) { return (x.email || "").toLowerCase() === email; });
        if (busy) { msg.hidden = false; msg.textContent = "Этот адрес уже есть в списке."; return; }
        A.editorsBusy = true; inviteBtn.disabled = true;
        msg.hidden = false; msg.textContent = "Приглашаем…";
        fb.f.setDoc(fdoc("invites/" + email), {
          email: email, role: "editor", perms: perms,
          invitedBy: state.user.uid, invitedByName: myName(),
          createdAt: fb.f.serverTimestamp(), status: "pending"
        }).then(function () {
          A.editorsBusy = false; inviteBtn.disabled = false; mail.value = "";
          toast("Приглашение готово. Человеку нужно войти на сайт этой почтой — права включатся сами.");
          return reload();
        }, function (e) {
          A.editorsBusy = false; inviteBtn.disabled = false;
          msg.textContent = isDenied(e) ? "Нет прав на приглашение. Проверьте правила базы." : errText(e);
        });
      });
      f.body.append(el("div", { class: "adm-invite" },
        el("h3", { class: "adm-sub-t", text: "Пригласить редактора" }),
        el("div", { class: "adm-row" }, mail, inviteBtn),
        pick.root,
        el("p", { class: "c-hint", text: "Человек должен войти на сайт тем же e-mail (Google или пароль) — роль включится автоматически. Ссылку отправьте ему сами." }),
        msg));

      var list = el("div", { class: "adm-eds" });
      (A.editors || []).forEach(function (ed) {
        var isEd = ed.role !== "admin";
        var row = el("div", { class: "adm-ed" },
          el("div", { class: "adm-ed-who" },
            el("b", { text: ed.name || ed.email || ed.uid }),
            el("span", { class: "c-hint", text: [ed.email || "", isEd ? "редактор" : "администратор"].filter(Boolean).join(" · ") }),
            permChips(ed.perms, !isEd)));
        if (isEd) {
          var pick2 = permPicker(normPerms(ed.perms));
          var saveBtn = el("button", { type: "button", class: "btn btn-s btn-ghost", text: "Сохранить права" });
          saveBtn.addEventListener("click", function () {
            var next = pick2.get();
            if (!next.length) { toast("Оставьте хотя бы одно право или уберите доступ."); return; }
            saveBtn.disabled = true;
            fb.f.updateDoc(fdoc("admins/" + ed.uid), { perms: next }).then(function () {
              toast("Права обновлены."); return reload();
            }, function (e) { saveBtn.disabled = false; toast(isDenied(e) ? "Нет прав на это действие." : errText(e)); });
          });
          var delBtn = el("button", { type: "button", class: "linkbtn", text: "Убрать доступ", onclick: function () {
            if (!confirm("Снять права с «" + (ed.name || ed.email) + "»?")) return;
            fb.f.deleteDoc(fdoc("admins/" + ed.uid)).then(function () { toast("Доступ снят."); return reload(); }, function (e) { toast(errText(e)); });
          } });
          row.append(el("details", { class: "adm-ed-edit" }, el("summary", { text: "Права и доступ" }), pick2.root,
            el("div", { class: "adm-admin-actions" }, saveBtn, delBtn)));
        }
        list.append(row);
      });
      if (!(A.editors || []).length) list.append(el("p", { class: "c-hint", text: "Кроме вас — никого." }));
      f.body.append(list);

      if ((A.invites || []).length) {
        var inv = el("div", { class: "adm-eds" });
        inv.append(el("h3", { class: "adm-sub-t", text: "Ждут входа" }));
        A.invites.forEach(function (x) {
          inv.append(el("div", { class: "adm-ed" },
            el("div", { class: "adm-ed-who" },
              el("b", { text: x.email }),
              el("span", { class: "c-hint", text: "приглашение отправлено" }),
              permChips(x.perms)),
            el("button", { type: "button", class: "linkbtn", text: "Отменить", onclick: function () {
              fb.f.deleteDoc(fdoc("invites/" + x.email)).then(function () { toast("Приглашение отменено."); return reload(); }, function (e) { toast(errText(e)); });
            } })));
        });
        f.body.append(inv);
      }
      return f.root;
    }

    function dispatchBuild() {
      var pat = (A.meta && A.meta.ghPat) || "";
      if (!pat) return Promise.resolve("cron");
      return fetch("https://api.github.com/repos/" + REPO + "/actions/workflows/build.yml/dispatches", {
        method: "POST",
        headers: { "Authorization": "Bearer " + pat, "Accept": "application/vnd.github+json", "Content-Type": "application/json" },
        body: JSON.stringify({ ref: "main" })
      }).then(function (r) { return r.status === 204 || r.status === 201 ? "sent" : "fail:" + r.status; },
        function () { return "fail:net"; });
    }

    function fieldRow(f, value) {
      var input;
      if (f.type === "select") {
        var list = f.opts === "concerts"
          ? ((A.data && A.data.concerts) || []).map(function (c) { return c.name; })
          : ((A.data && A.data[f.opts]) || []);
        input = el("select", { class: "adm-in", name: f.k });
        input.append(el("option", { value: "", text: "— не выбрано —" }));
        list.forEach(function (v) {
          var o = el("option", { value: v, text: v });
          if (v === value) o.selected = true;
          input.append(o);
        });
        if (value && list.indexOf(value) < 0) {   // значение из таблицы, которого нет в списке
          var extra = el("option", { value: value, text: value + " (нет в списке)" });
          extra.selected = true;
          input.append(extra);
        }
      } else if (f.type === "area") {
        input = el("textarea", { class: "adm-in adm-area", name: f.k, rows: f.k === "about" ? 4 : 2 });
        input.value = value || "";
      } else {
        input = el("input", { class: "adm-in", name: f.k, type: "text" });
        input.value = value || "";
      }
      input.dataset.k = f.k;
      input.dataset.was = value || "";
      return el("label", { class: "adm-field" + (f.k === "about" || f.type === "area" ? " adm-wide" : "") },
        el("span", { class: "adm-label", text: f.label + (f.req ? " *" : "") }),
        input,
        f.hint ? el("span", { class: "adm-hint", text: f.hint }) : null);
    }

    function renderForm() {
      var it = A.cur;
      var wrap = el("div", { class: "adm-card" });
      wrap.append(
        el("div", { class: "adm-card-head" },
          el("button", { type: "button", class: "linkbtn adm-back", text: "← к списку", onclick: function () { A.cur = null; draw(); } }),
          el("h2", { class: "adm-title", text: titleOf(it) || "Без названия" }),
          el("span", { class: "c-hint", text: "ID: " + it.id })),
        it.url ? el("p", { class: "adm-sub" }, el("a", { class: "linkbtn", href: it.url, target: "_blank", rel: "noopener", text: "Открыть страницу на сайте" })) : null);
      var form = el("form", { class: "adm-form", onsubmit: function (e) { e.preventDefault(); save(form); } });
      fieldDefs().forEach(function (f) {
        var row = fieldRow(f, it[f.k]);
        if (A.tab === "concerts" && f.k === "name") row.append(el("span", { class: "adm-warn", text: "Имя концерта указано в каждом номере — после переименования проверьте номера этого концерта." }));
        form.append(row);
      });
      form.append(el("div", { class: "adm-actions" },
        el("button", { type: "submit", class: "btn adm-save", text: "Сохранить правку" }),
        el("button", { type: "button", class: "btn btn-ghost", text: "Отмена", onclick: function () { A.cur = null; draw(); } }),
        el("span", { class: "adm-msg", role: "status" })));
      wrap.append(form);
      return wrap;
    }

    function checkValues(fields, form) {
      var defs = fieldDefs();
      for (var i = 0; i < defs.length; i++) {
        var f = defs[i], v = fields[f.k];
        if (v == null) continue;
        if (f.req && !String(v).trim()) return "Заполните поле «" + f.label + "».";
        if (String(v).length > (f.k === "about" ? 4000 : 1000)) return "Поле «" + f.label + "» слишком длинное.";
      }
      if (A.tab === "concerts") {
        if (fields.date && !/^\d{4}-\d{2}-\d{2}$/.test(fields.date.trim())) return "Дата — в виде ГГГГ-ММ-ДД.";
        if (fields.year && !/^\d{4}$/.test(fields.year.trim())) return "Год — четыре цифры.";
      }
      if (A.tab === "numbers") {
        var t = /^\d{1,2}(:\d{1,2}){1,2}$/;
        if (fields.start && fields.start.trim() && !t.test(fields.start.trim())) return "Начало — мм:сс или ч:мм:сс.";
        if (fields.end && fields.end.trim() && !t.test(fields.end.trim())) return "Конец — мм:сс или ч:мм:сс.";
      }
      return "";
    }

    function save(form) {
      if (A.busy) return;
      var msg = form.querySelector(".adm-msg");
      var fields = {}, changed = 0;
      Array.prototype.forEach.call(form.querySelectorAll("[data-k]"), function (inp) {
        var k = inp.dataset.k, v = inp.value;
        if (v !== (inp.dataset.was || "")) { fields[k] = v; changed++; }
      });
      var bad = checkValues(fields, form);
      if (bad) { if (msg) msg.textContent = bad; return; }
      if (!changed) { toast("Ничего не изменилось"); return; }
      A.busy = true;
      Array.prototype.forEach.call(form.querySelectorAll("button"), function (b) { b.disabled = true; });
      if (msg) msg.textContent = "Отправляем правку…";
      fb.f.addDoc(fcol("edits"), {
        kind: KIND[A.tab], targetId: A.cur.id, fields: fields,
        uid: state.user.uid, email: state.user.email || "",
        createdAt: fb.f.serverTimestamp(), status: "new"
      }).then(function () {
        if (msg) msg.textContent = "Правка отправлена. Обновляем таблицу…";
        return dispatchBuild().then(function (res) {
          A.busy = false;
          toast(res === "sent" ? "Правка отправлена. Сайт обновится через 1–2 минуты."
            : res === "cron" ? "Правка в очереди. Применится при следующей сборке сайта — ночью или после обновления."
              : "Правка в очереди, но запустить сборку не удалось. Применится при следующей сборке — ночью или после обновления.");
          A.cur = null;
          return reload();
        });
      }, function (e) {
        A.busy = false;
        Array.prototype.forEach.call(form.querySelectorAll("button"), function (b) { b.disabled = false; });
        if (msg) msg.textContent = isDenied(e)
          ? "Нет прав на запись правки. Скорее всего, в базе ещё не опубликованы обновлённые правила — напишите тому, кто ведёт сайт."
          : errText(e);
      });
    }

    function renderList() {
      var q = norm(A.q);
      var all = items();
      var list = all.filter(function (it) {
        if (!q) return true;
        return norm([titleOf(it), it.collective || "", subOf(it), it.id].join(" ")).indexOf(q) >= 0;
      });
      var wrap = el("div", { class: "adm-list-wrap" });
      if (q) {
        wrap.append(el("div", { class: "adm-bar" },
          el("span", { class: "adm-count", text: "Найдено: " + list.length + " из " + all.length }),
          el("button", { type: "button", class: "linkbtn", text: "Сбросить поиск", onclick: function () { A.q = ""; draw(); } })));
      }
      if (!list.length) {
        if (q) {
          wrap.append(emptyState("Ничего не найдено", "По запросу «" + A.q + "» нет совпадений. Проверьте раскладку или сбросьте поиск.",
            el("button", { type: "button", class: "btn btn-s btn-ghost", text: "Сбросить поиск", onclick: function () { A.q = ""; draw(); } }), "⌕"));
        } else {
          var hint = A.tab === "concerts"
            ? { icon: "▤", title: "Концертов пока нет", text: "Концерт появляется после заявки или правки в таблице. Начните с концерта — потом добавите его номера.", href: "add/#concert", action: "Добавить концерт" }
            : A.tab === "people"
            ? { icon: "☺", title: "Людей пока нет", text: "Люди появляются из номеров: постановщики, участники и замыкающие. Если в таблице они уже есть — обновите список в разделе «Сервис и сборка».", href: "admin/#adm-sync", action: "Открыть сервис" }
            : { icon: "♪", title: "Номеров пока нет", text: "Номер можно добавить заявкой: название, направление и участники. После проверки он появится в каталоге.", href: "add/#number", action: "Добавить номер" };
          wrap.append(emptyState(hint.title, hint.text, el("a", { class: "btn btn-s", href: ROOT + hint.href, text: hint.action }), hint.icon));
        }
        return wrap;
      }
      var ul = el("ul", { class: "adm-list" });
      list.slice(0, 400).forEach(function (it) {
        var base = titleOf(it) || "Без названия";
        var label = A.tab === "numbers" && it.collective ? base + " — " + it.collective : base;
        var kind = A.tab === "numbers" ? "number" : A.tab === "people" ? "person" : "concert";
        var href = pageHref(kind, it.id);
        var card = [el("span", { class: "adm-item-t", text: label || "Без названия" }),
          subOf(it) ? el("span", { class: "adm-item-s", text: subOf(it) }) : null,
          A.tab === "concerts" ? el("span", { class: "adm-item-id", text: it.id }) : null];
        var li = el("li", { class: "adm-list-li" });
        if (href) {
          var link = el("a", { class: "adm-item", href: href, target: "_blank", rel: "noopener", "aria-label": "Открыть страницу: " + (label || "Без названия") });
          card.forEach(function (c) { if (c) link.append(c); });
          li.append(link, el("button", { type: "button", class: "btn btn-s btn-ghost adm-item-edit", text: "Править", onclick: function () { A.cur = it; draw(); } }));
        } else {
          var btn = el("button", { type: "button", class: "adm-item", onclick: function () { A.cur = it; draw(); } });
          card.forEach(function (c) { if (c) btn.append(c); });
          li.append(btn);
        }
        ul.append(li);
      });
      wrap.append(ul);
      return wrap;
    }

    function statusChip(st) {
      var map = { new: "в очереди", applied: "применено", error: "ошибка", approved: "принята · ждёт сборки", rejected: "отклонена", cancelled: "отменена" };
      return el("span", { class: "adm-chip adm-chip-" + (st || "new"), text: map[st] || st || "—" });
    }
    function fmtStamp(ts) {
      try { if (ts && ts.toDate) { var d = ts.toDate(); return d.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); } } catch (e) { }
      return "";
    }

    function renderOverview() {
      var f = foldSection("overview", "Сводка", { open: true });
      function cell(n, t, note) {
        return el("div", { class: "adm-ov-box" }, el("b", { class: "adm-ov-n", text: String(n) }), el("span", { class: "adm-ov-t", text: t }), el("span", { class: "c-hint", text: note || "" }));
      }
      var cells = [];
      if (can("submissions")) cells.push(cell((A.subs || []).filter(function (s) { return s.status === "new"; }).length, "новые заявки", "ждут проверки"));
      if (can("catalog")) cells.push(cell((A.queue || []).filter(function (q) { return q.status === "new"; }).length, "правки в очереди", "уйдут при сборке"));
      if (can("reports")) cells.push(cell((A.reports || []).filter(function (r) { return r.status === "new"; }).length, "жалобы", "на разбор"));
      if (can("submissions")) cells.push(cell((A.userPhotos || []).filter(function (u) { return u.status === "pending"; }).length, "фото на проверке", "в разделе «Фото пользователей»"));
      if (state.admin) cells.push(cell(claimsCount(), "страницы ждут решения", "заявки и споры"));
      var ov = el("div", { class: "adm-ov" });
      cells.forEach(function (c) { ov.append(c); });
      f.body.append(ov);
      f.body.append(el("p", { class: "c-hint", text: state.admin || can("build") ? "Правки и заявки применяются кнопкой «Собрать сайт сейчас» в разделе «Сборка сайта»." : "Правки и заявки применятся при следующей сборке сайта; её запускает администратор." }));
      return f.root;
    }

    function renderQueue() {
      /* В очереди — только новые и ошибочные правки. Применённые живут в «Истории правок»,
         иначе счётчик и название раздела обманывают. */
      var active = (A.queue || []).filter(function (q) { return q.status === "new" || q.status === "error"; });
      var f = foldSection("queue", "Очередь правок", { open: true, count: active.length });
      if (A.queueErr) {
        f.body.append(el("p", { class: "c-hint", text: "Не удалось прочитать очередь. Проверьте права администратора и правила базы." }));
        return f.root;
      }
      if (!active.length) {
        f.body.append(el("p", { class: "c-hint", text: "Правок в очереди нет. Всё, что вы сохраните выше, появится здесь; применённые — в истории ниже." }));
        return f.root;
      }
      var ul = el("ul", { class: "adm-queue-list" });
      active.forEach(function (q) {
        var item = adminItem(q.kind, q.targetId);
        var named = pageTitle(q.kind, item, q.fields);
        var nf = q.fields ? Object.keys(q.fields).length : 0;
        var right = el("span", { class: "adm-queue-r" },
          statusChip(q.status),
          el("span", { class: "c-hint", text: fmtStamp(q.createdAt) }));
        if (q.status === "new") {
          right.append(el("button", { type: "button", class: "btn btn-s btn-ghost", text: "Отменить", onclick: function () {
            if (!confirm("Отменить эту правку? В таблицу она не попадёт.")) return;
            fb.f.updateDoc(fdoc("edits/" + q.id), { status: "cancelled", cancelledAt: fb.f.serverTimestamp(), cancelledBy: state.user.uid })
              .then(function () { toast("Правка отменена."); return reload(); }, function (e) { toast(errText(e)); });
          } }));
        }
        var before = {};
        if (item) Object.keys(q.fields || {}).forEach(function (k) { before[k] = item[k]; });
        ul.append(el("li", { class: "adm-queue-item" },
          el("div", { class: "adm-q-head" },
            el("span", { class: "adm-queue-t" }, kindLabel(q.kind), named ? ": " : null, named ? pageLink(q.kind, q.targetId, named) : null)),
          diffBlock(q.kind, before, q.fields),
          el("div", { class: "adm-q-foot" },
            el("span", { class: "c-hint", text: nf + " пол." + (q.error ? " · ошибка: " + q.error : "") })),
          right));
      });
      f.body.append(ul);
      f.body.append(el("p", { class: "c-hint", text: "Сверху — что было в каталоге, снизу строки — какой станет запись после сборки." }));
      return f.root;
    }

    function renderHistory() {
      var done = (A.queue || []).filter(function (q) { return q.status === "applied"; });
      var f = foldSection("history", "История правок", { open: false, count: done.length });
      if (A.queueErr) {
        f.body.append(el("p", { class: "c-hint", text: "Не удалось прочитать историю. Проверьте права администратора." }));
        return f.root;
      }
      if (!done.length) {
        f.body.append(el("p", { class: "c-hint", text: "Применённых правок пока нет. После первой сборки здесь появится история с откатом." }));
        return f.root;
      }
      var ul = el("ul", { class: "adm-queue-list" });
      done.forEach(function (q) {
        var item = adminItem(q.kind, q.targetId);
        var named = pageTitle(q.kind, item, q.fields);
        var prev = q.prev || {}, keys = Object.keys(prev);
        var after = {};
        if (item) keys.forEach(function (k) { after[k] = item[k]; });
        var right = el("span", { class: "adm-queue-r" },
          statusChip("applied"),
          el("span", { class: "c-hint", text: fmtStamp(q.appliedAt || q.createdAt) }));
        if (keys.length) {
          right.append(el("button", { type: "button", class: "btn btn-s btn-ghost", text: "Откатить", onclick: function () {
            if (!confirm("Вернуть прежние значения? Изменение уйдёт в таблицу после сборки.")) return;
            var back = {};
            keys.forEach(function (k) { back[k] = prev[k]; });
            fb.f.addDoc(fcol("edits"), {
              kind: q.kind, targetId: q.targetId, fields: back,
              uid: state.user.uid, email: state.user.email || "",
              createdAt: fb.f.serverTimestamp(), status: "new",
              reverts: q.id, label: "Откат правки"
            }).then(function () {
              toast("Откат отправлен. Сайт обновится после сборки.");
              dispatchBuild();
              return reload();
            }, function (e) { toast(errText(e)); });
          } }));
        } else {
          right.append(el("span", { class: "c-hint", text: "без сохранённых значений" }));
        }
        ul.append(el("li", { class: "adm-queue-item" },
          el("div", { class: "adm-q-head" },
            el("span", { class: "adm-queue-t" }, kindLabel(q.kind), named ? ": " : null, named ? pageLink(q.kind, q.targetId, named) : null)),
          diffBlock(q.kind, Object.keys(after).length ? after : null, prev),
          el("div", { class: "adm-q-foot" }, el("span", { class: "c-hint", text: "сейчас → было" })),
          right));
      });
      f.body.append(ul);
      return f.root;
    }

    function renderSubs() {
      var all = A.subs || [];
      var fresh = all.filter(function (x) { return x.status === "new"; });
      var waiting = all.filter(function (x) { return x.status === "approved"; });
      var f = foldSection("subs", "Заявки с сайта", { open: !!fresh.length || !!waiting.length, count: fresh.length });
      if (A.subsErr) {
        f.body.append(el("p", { class: "c-hint", text: "Не удалось прочитать заявки. Проверьте права администратора и правила базы." }));
        return f.root;
      }
      if (!all.length) {
        f.body.append(emptyState("Заявок пока нет", "Всё, что пришлют через «Добавить в каталог» или «Дополнить номер», появится здесь до проверки.",
          el("a", { class: "btn btn-s btn-ghost", href: ROOT + "add/#patch", text: "Дополнить номер" }), "✎"));
        return f.root;
      }
      var ul = el("ul", { class: "adm-queue-list adm-subs-list" });
      var search = el("input", { class: "c-input adm-subs-search", type: "search", placeholder: "Поиск: номер, концерт, автор, почта", "aria-label": "Поиск по заявкам" });
      search.addEventListener("input", function () {
        var q = norm(search.value);
        Array.prototype.forEach.call(ul.children, function (li) {
          li.hidden = !!q && norm(li.getAttribute("data-s") || "").indexOf(q) < 0;
        });
      });
      function subRow(s) {
        var flds = s.fields || {}, keys = Object.keys(flds);
        var det = keys.map(function (k) { return fieldLabel(s.kind, k) + ": " + String(flds[k]).slice(0, 80); }).join("; ");
        var right = el("span", { class: "adm-queue-r" });
        if (s.status === "new") {
          right.append(
            el("button", { type: "button", class: "btn btn-s", text: "Принять", onclick: function () { decide(s, "approved"); } }),
            el("button", { type: "button", class: "btn btn-s btn-ghost", text: "Отклонить", onclick: function () { decide(s, "rejected"); } }));
        } else {
          right.append(statusChip(s.status));
        }
        right.append(el("span", { class: "c-hint", text: fmtStamp(s.createdAt) }));
        var item = adminItem(s.kind, s.targetId);
        var title = pageTitle(s.kind, item, flds) || s.number || s.targetId || "";
        if (!title || title === "new") {
          title = s.number || flds.title || flds.name || flds.direction || "заявка";
        }
        ul.append(el("li", { class: "adm-queue-item", "data-s": norm([kindLabel(s.kind), title, s.concert, s.authorName, s.authorEmail, det].filter(Boolean).join(" ")) },
          el("div", { class: "adm-q-head" }, el("span", { class: "adm-queue-t" }, kindLabel(s.kind), ": ", pageLink(s.kind, s.targetId, title))),
          el("span", { class: "c-hint", text: [s.concert, s.authorName, s.authorEmail].filter(Boolean).join(" · ") + (keys.length ? " · " + keys.length + " пол." : "") }),
          det ? el("span", { class: "c-hint adm-sub-det", text: det }) : null,
          right));
      }
      fresh.forEach(subRow);
      if (waiting.length) {
        ul.append(el("li", { class: "adm-sub-sep", text: "Принятые — ждут сборки" }));
        waiting.forEach(subRow);
      }
      f.body.append(search);
      if (!fresh.length) f.body.append(el("p", { class: "c-hint", text: "Новых заявок нет." }));
      f.body.append(ul);
      return f.root;
    }

    function decide(s, status) {
      if (A.subsBusy) return;
      A.subsBusy = true;
      fb.f.setDoc(fdoc("submissions/" + s.id), {
        status: status,
        approvedBy: state.user.email || state.user.uid,
        approvedAt: fb.f.serverTimestamp()
      }, { merge: true }).then(function () {
        A.subsBusy = false;
        if (status === "approved") {
          /* Принятая заявка должна сразу уехать в таблицу: без этого она висела в разделе
             «Заявки с сайта» до ручной сборки. Запускаем сборку только с правом «Сборка». */
          if (can("build")) {
            dispatchBuild().then(function (res) {
              toast(res === "sent"
                ? "Заявка принята. Сборка запущена — сайт обновится через пару минут."
                : "Заявка принята и ждёт сборки: применится при следующей сборке сайта — ночью или после обновления.");
              reload();
            });
            return;
          }
          toast("Заявка принята и ждёт сборки: её запустит администратор или следующая сборка сайта.");
          return reload();
        }
        toast("Заявка отклонена.");
        return reload();
      }, function (e) {
        A.subsBusy = false;
        toast(isDenied(e) ? "Нет прав на это действие. Проверьте правила базы." : errText(e));
      });
    }

    /* Заявки на страницы: подтверждение, отзыв доступа и споры. Данные приходят из loadClaims. */
    function claimsCount() { return A.claimsPending.length + A.claimsAppeals.length; }
    function claimsWho(name) { return name || "без имени"; }
    function claimsActionBtn(text, cls, fn) {
      var b = el("button", { type: "button", class: cls, text: text });
      b.addEventListener("click", function () {
        if (A.claimsBusy) return;
        A.claimsBusy = true; b.disabled = true;
        Promise.resolve().then(fn).catch(function (e) {
          toast(isDenied(e) ? "Нет прав на это действие. Проверьте правила базы." : errText(e));
        }).then(function () { A.claimsBusy = false; if (b.isConnected) b.disabled = false; });
      });
      return b;
    }
    function claimsRow(pid, sub, acts) {
      var box = el("div", { class: "acc-item-acts" });
      (acts || []).forEach(function (b) { if (b) box.append(b); });
      return el("li", { class: "acc-item" },
        el("div", { class: "acc-item-main" },
          el("a", { class: "acc-item-t", href: ROOT + "p/" + pid + "/", text: claimName(pid) }),
          el("span", { class: "acc-item-s", text: sub })),
        box);
    }
    function claimsHead(f, title, list) {
      f.body.append(el("h3", { class: "adm-sub-t", text: title + (list.length ? " · " + list.length : "") }));
    }
    function renderClaims() {
      var f = foldSection("claims", "Страницы и заявки", { open: claimsCount() > 0, count: claimsCount() });
      f.body.append(el("p", { class: "adm-hint-text", text: "Заявка появляется, когда человек нажимает «Это моя страница». Проверьте, что аккаунт действительно его: откройте страницу и сравните имя. Здесь же отзывается доступ и решаются споры." }));
      if (A.claimsErr) {
        f.body.append(el("p", { class: "c-hint", text: "Не удалось прочитать заявки. Проверьте права администратора и правила базы." }));
        return f.root;
      }

      claimsHead(f, "Ждут подтверждения", A.claimsPending);
      if (!A.claimsPending.length) f.body.append(el("p", { class: "c-hint", text: "Новых заявок нет. Когда кто-то нажмёт «Это моя страница», заявка появится здесь." }));
      else {
        var pl = el("ul", { class: "acc-rows" });
        A.claimsPending.forEach(function (c) {
          pl.append(claimsRow(c.id, "аккаунт «" + claimsWho(c.name) + "»", [
            claimsActionBtn("Подтвердить", "btn btn-s", function () {
              if (!confirm("Подтвердить страницу «" + claimName(c.id) + "» для аккаунта «" + claimsWho(c.name) + "»?")) return;
              return approveClaim(c.id, c.uid).then(claimFresh);
            }),
            claimsActionBtn("Отклонить", "linkbtn", function () {
              if (!confirm("Отклонить заявку на страницу «" + claimName(c.id) + "»?")) return;
              return fb.f.deleteDoc(fdoc("claims/" + c.id)).then(claimFresh);
            })
          ]));
        });
        f.body.append(pl);
      }

      claimsHead(f, "Спорные страницы", A.claimsAppeals);
      if (!A.claimsAppeals.length) f.body.append(el("p", { class: "c-hint", text: "Спорных страниц нет — все заявки поданы с одного аккаунта." }));
      else {
        var al = el("ul", { class: "acc-rows" });
        A.claimsAppeals.forEach(function (a) {
          var owner = A.claimsPending.concat(A.claimsApproved).filter(function (c) { return c.id === a.id; })[0];
          var meta = "апелляция «" + claimsWho(a.name) + "»" + (a.email ? " · " + a.email : "") + (owner ? " · сейчас заявлена «" + claimsWho(owner.name) + "»" : "");
          al.append(claimsRow(a.id, meta, [
            claimsActionBtn("Передать страницу", "btn btn-s", function () {
              if (!confirm("Передать «" + claimName(a.id) + "» аккаунту «" + claimsWho(a.name) + "»? Прежняя заявка будет заменена.")) return;
              return fb.f.updateDoc(fdoc("claims/" + a.id), { uid: a.uid, name: a.name, status: "approved" })
                .then(function () { return fb.f.deleteDoc(fdoc("appeals/" + a.id)); })
                .then(function () { cdrop("admin:"); cdrop("pub:claim:" + a.id); return reload(); });
            }),
            claimsActionBtn("Отклонить", "linkbtn", function () {
              if (!confirm("Отклонить апелляцию на страницу «" + claimName(a.id) + "»?")) return;
              return fb.f.deleteDoc(fdoc("appeals/" + a.id)).then(claimFresh);
            })
          ]));
        });
        f.body.append(al);
      }

      claimsHead(f, "Подтверждённые страницы", A.claimsApproved);
      if (!A.claimsApproved.length) f.body.append(el("p", { class: "c-hint", text: "Подтверждённых страниц пока нет. Подтвердите заявку — и страница появится здесь, чтобы можно было отозвать доступ." }));
      else {
        var apl = el("ul", { class: "acc-rows" });
        A.claimsApproved.forEach(function (c) {
          apl.append(claimsRow(c.id, "аккаунт «" + claimsWho(c.name) + "»", [
            claimsActionBtn("Отозвать доступ", "linkbtn", function () {
              if (!confirm("Отозвать доступ у «" + claimsWho(c.name) + "» к странице «" + claimName(c.id) + "»?")) return;
              return fb.f.deleteDoc(fdoc("claims/" + c.id)).then(claimFresh);
            })
          ]));
        });
        f.body.append(apl);
      }
      return f.root;
    }

    /* Список людей и номеров из catalog.json: по нему правила узнают постановщиков. */
    function loadCatalog(fresh) {
      if (A.catalog && !fresh) return Promise.resolve(A.catalog);
      return fetch(ROOT + "catalog.json", { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (j) { A.catalog = j; return j; });
    }
    function syncList(force, quiet) {
      if (A.syncBusy) return Promise.resolve();
      A.syncBusy = true;
      if (!quiet) { A.syncMsg = "Обновляем…"; draw(); }
      return loadCatalog(force).then(function (cat) {
        if (!cat || !cat.people) throw new Error("Не удалось прочитать catalog.json.");
        return fb.f.getDoc(fdoc("meta/sync")).then(function (m) {
          if (!force && m.exists() && m.data().hash === cat.sync_hash) return "Список уже актуален.";
          var people = cat.people || [], nums = cat.numbers || [];
          return Promise.all([fb.f.getDocs(fcol("people")), fb.f.getDocs(fcol("numbers"))]).then(function (old) {
            var ops = [];
            people.forEach(function (p) { ops.push(["set", "people/" + p.id, { name: p.name, nameKey: norm(p.name), isDirector: !!p.director }]); });
            nums.forEach(function (n) { ops.push(["set", "numbers/" + n.id, { title: n.title, directors: n.director_ids || [] }]); });
            var keepP = {}, keepN = {};
            people.forEach(function (p) { keepP[p.id] = 1; }); nums.forEach(function (n) { keepN[n.id] = 1; });
            old[0].forEach(function (d) { if (!keepP[d.id]) ops.push(["del", "people/" + d.id]); });
            old[1].forEach(function (d) { if (!keepN[d.id]) ops.push(["del", "numbers/" + d.id]); });
            ops.push(["set", "meta/sync", { hash: cat.sync_hash, generated: cat.generated || "", at: fb.f.serverTimestamp() }]);
            var chunks = [];
            for (var i = 0; i < ops.length; i += 400) chunks.push(ops.slice(i, i + 400));
            return chunks.reduce(function (p, chunk) {
              return p.then(function () {
                var b = fb.f.writeBatch(fb.db);
                chunk.forEach(function (o) {
                  if (o[0] === "set") b.set(fdoc(o[1]), o[2], o[1] === "meta/sync" ? { merge: true } : undefined);
                  else b.delete(fdoc(o[1]));
                });
                return b.commit();
              });
            }, Promise.resolve()).then(function () { return "Список обновлён: людей " + people.length + ", номеров " + nums.length + "."; });
          });
        });
      }).then(function (msg) {
        if (!quiet || /обновлён/.test(msg)) A.syncMsg = msg;
      }, function (e) {
        if (!quiet) A.syncMsg = isDenied(e) ? "Нет прав на это действие. Проверьте правила базы." : errText(e);
      }).then(function () {
        A.syncBusy = false;
        if (!quiet || A.syncMsg) draw();
      });
    }
    function recountCounters() {
      if (A.buzzBusy) return;
      if (!confirm("Сервис прочитает все видимые комментарии и все оценки сайта. Чем их больше, тем больше расход бесплатного лимита чтений. " + recountWhen() + " Пересчитать сейчас?")) return;
      A.buzzBusy = true; A.buzzMsg = "Считаем…"; draw();
      recountBuzz().then(function (m) { A.buzzMsg = m; }, function (e) {
        A.buzzMsg = isDenied(e) ? "Нет прав на это действие." : errText(e);
      }).then(function () { cdrop("hot:"); A.buzzBusy = false; draw(); });
    }

    function renderSync() {
      var f = foldSection("sync", "Сервис", { open: false });
      var syncMsg = el("p", { class: "adm-msg", role: "status", text: A.syncMsg, hidden: !A.syncMsg });
      f.body.append(
        el("h3", { class: "adm-sub-t", text: "Список людей и номеров" }),
        el("p", { class: "adm-hint-text", text: "Сервис узнаёт постановщиков и замыкающих из таблицы. Нажмите кнопку после правок в таблице и обновления сайта — например, когда добавили нового человека." }),
        el("div", { class: "adm-row" },
          el("button", { type: "button", class: "btn", text: A.syncBusy ? "Обновляем…" : "Обновить список", disabled: !!A.syncBusy, onclick: function () { syncList(true, false); } })),
        syncMsg);

      f.body.append(
        el("h3", { class: "adm-sub-t", text: "Счётчики комментариев и оценок" }),
        el("p", { class: "adm-hint-text", text: "Один пересчёт читает все видимые комментарии и все оценки сайта. Это самое дорогое действие для бесплатного лимита Firebase (50 000 чтений в сутки) — не чаще раза в неделю." }),
        el("p", { class: "c-hint", text: recountWhen() }),
        el("div", { class: "adm-row" },
          el("button", { type: "button", class: "btn", text: A.buzzBusy ? "Считаем…" : "Пересчитать обсуждаемое и оценки", disabled: !!A.buzzBusy, onclick: recountCounters })),
        el("p", { class: "adm-msg", role: "status", text: A.buzzMsg, hidden: !A.buzzMsg }));
      return f.root;
    }

    /* Сборка — отдельное право: каталог можно править, не публикуя. Ключ GitHub лежит в meta/sync,
       читают его только администратор, но поле ввода показываем только администратору. */
    function renderBuild() {
      var f = foldSection("build", "Сборка сайта", { open: false });
      var pat = (A.meta && A.meta.ghPat) || "";
      var msg = el("span", { class: "adm-msg", role: "status" });
      if (A.metaErr) f.body.append(el("p", { class: "c-hint", text: "Не удалось прочитать настройки сборки. Проверьте правила базы." }));
      if (state.admin) {
        var inp = el("input", { class: "adm-in adm-secret", type: "text", name: "gh-token", placeholder: pat ? "токен сохранён — вставьте новый, чтобы заменить" : "github_pat_…", autocomplete: "off", autocapitalize: "off", spellcheck: "false", "data-1p-ignore": "1", "data-lpignore": "true" });
        f.body.append(
          el("p", { class: "adm-hint-text", text: "Чтобы правка была на сайте через минуту, нужен токен GitHub (право Actions: write). Он хранится в базе и доступен только администраторам; на странице поле пустое — сохранённый токен не показывается." }),
          el("div", { class: "adm-row" }, inp,
            el("button", { type: "button", class: "btn adm-save", text: "Сохранить токен", onclick: function () {
              var v = inp.value.trim();
              fb.f.setDoc(fdoc("meta/sync"), { ghPat: v, ghPatUpdated: fb.f.serverTimestamp(), by: state.user.uid }, { merge: true }).then(function () {
                if (A.meta) A.meta.ghPat = v;
                msg.textContent = v ? "Токен сохранён." : "Токен удалён.";
                toast(v ? "Токен сохранён" : "Токен удалён");
              }, function (e) { msg.textContent = isDenied(e) ? "Нет прав на это действие." : errText(e); });
            } })),
          el("p", { class: "adm-hint-text", text: "Где взять токен: GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → новый токен с доступом к репозиторию catalog и правом Actions: Read and write." }));
      } else {
        f.body.append(el("p", { class: "adm-hint-text", text: "Ключ GitHub задаёт администратор. Кнопка запускает сборку с ним; сам ключ здесь не показывается." }));
      }
      f.body.append(
        el("p", { class: "c-hint", text: pat ? "Сборка настроена: запускайте её после правок в каталоге, заявках или таблице." : "Ключ ещё не задан: сборку кнопкой запустить нельзя, но принятые правки применятся при следующей сборке." }),
        el("div", { class: "adm-row" },
          el("button", { type: "button", class: "btn", text: "Собрать сайт сейчас", onclick: function () {
            msg.textContent = "Запускаем сборку…";
            dispatchBuild().then(function (res) {
              msg.textContent = res === "sent" ? "Сборка запущена — сайт обновится через пару минут."
                : res === "cron" ? (state.admin ? "Токен не задан — кнопка не может запустить сборку. Принятые правки применятся при следующей сборке: ночью или после обновления сайта." : "Ключ не настроен: попросите администратора добавить токен.")
                  : "Не получилось запустить сборку: проверьте токен или права.";
            });
          } })),
        msg);
      return f.root;
    }

    function draw() {
      clear(box);
      /* вход пришёл после запуска страницы: разделы админки ещё не читались */
      if (!state.user) { A.data = null; A.cur = null; A.booted = ""; A.synced = false; }
      else if (state.ready && isStaff() && A.booted !== state.user.uid) {
        A.data = null; A.cur = null; A.booted = state.user.uid;
        A.synced = false;
        A.claimsPending = []; A.claimsApproved = []; A.claimsAppeals = [];
        reload();
      }
      if (window.SGSlow && window.SGSlow.done && state.ready) window.SGSlow.done();
      if (!state.ready) { box.append(loadingState("Проверяем вход…")); return; }
      if (!state.user) {
        box.append(signInPrompt("Войдите в кабинет", "Кабинет доступен администраторам и редакторам сайта. Войти можно через Google или по e-mail."));
        return;
      }
      if (!isStaff()) {
        /* свежий вход по приглашению: если роль ещё не подтянулась, перечитываем её один раз */
        if (state.user && !A.roleChecked) {
          A.roleChecked = true;
          box.append(loadingState("Проверяем доступ…"));
          loadMe(state.user, true).then(refreshViews);
          return;
        }
        box.append(emptyState("Кабинет только для администраторов и редакторов",
          "Ваш аккаунт не отмечен как администратор или редактор. Если вам выдавали права — войдите той почтой, на которую пришло приглашение, или напишите тому, кто ведёт каталог.",
          el("a", { class: "btn btn-s", href: ROOT + "settings/", text: "Настройки профиля" })));
        return;
      }
      if (can("catalog")) {
      if (A.dataErr) {
        box.append(errorState("Не удалось загрузить каталог.", function () { A.dataErr = false; loadData().then(draw); }));
        return;
      }
      if (!A.data) { box.append(loadingState("Загружаем каталог…")); loadData().then(draw); return; }

      var head = el("div", { class: "adm-tools" });
      var tabs = el("nav", { class: "adm-tabs", "aria-label": "Что правим" });
      [["numbers", "Номера"], ["concerts", "Концерты"], ["people", "Люди"]].forEach(function (t) {
        tabs.append(el("button", {
          type: "button", class: "adm-tab" + (A.tab === t[0] ? " is-on" : ""), text: t[1],
          onclick: function () { if (A.tab === t[0]) return; A.tab = t[0]; A.cur = null; A.q = ""; draw(); }
        }));
      });
      var search = el("input", { class: "adm-in adm-search", type: "search", placeholder: "Поиск по названию или ID" });
      search.value = A.q;
      search.addEventListener("input", function () {
        A.q = search.value;
        if (A.cur) return;   // не перерисовываем форму из-под руки
        var slotEl = document.getElementById("adm-list-slot");
        if (slotEl) { clear(slotEl); slotEl.append(renderList()); }
      });
      head.append(tabs, search);
      box.append(head);
      if (A.cur) {
        box.append(renderForm());
      } else {
        var tabTitles = { numbers: "Номера", concerts: "Концерты", people: "Люди" };
        var totalItems = items().length;
        var listFold = foldSection("list-" + A.tab, tabTitles[A.tab] + " каталога", { open: false, count: totalItems });
        var slotEl = el("div", { class: "adm-list-slot", id: "adm-list-slot" });
        slotEl.append(renderList());
        listFold.body.append(slotEl);
        box.append(listFold.root);
      }
      }
      /* каждый видит только свои разделы: права приходят из admins/{uid}.perms */
      var parts = [renderOverview()];
      if (can("submissions")) parts.push(renderSubs());
      if (can("reports")) parts.push(renderReports());
      if (can("submissions")) parts.push(renderAvatars());
      if (can("catalog")) parts.push(renderQueue(), renderHistory());
      if (can("build")) parts.push(renderBuild());
      if (state.admin) parts.push(renderClaims(), renderEditors(), renderSync());
      box.append.apply(box, parts);
    }

    views.push(draw);
    draw();
  }
  initAdmin();
}
