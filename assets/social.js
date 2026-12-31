/* Вход через Google, комментарии с метками времени, кабинет постановщика.
   Подключается только если в config.json заполнен блок "firebase". Без него сайт остаётся статическим. */
(function () {
  "use strict";

  var cfgEl = document.getElementById("fb-config");
  if (!cfgEl) return;
  var CFG = JSON.parse(cfgEl.textContent);
  var ROOT = document.documentElement.dataset.root || "";
  /* SDK лежит рядом с сайтом (assets/vendor/firebasejs): так первый экран не зависит
     от gstatic — в России он иногда отвечает десятки секунд или недоступен. */
  var SDK = "./vendor/firebasejs/";
  var SDK_FALLBACK = "https://www.gstatic.com/firebasejs/11.0.2/";

  function $(sel, ctx) { return (ctx || document).querySelector(sel); }
  function norm(s) { return String(s || "").trim().replace(/\s+/g, " ").toLowerCase().replace(/ё/g, "е"); }
  function el(tag, attrs) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === "class") n.className = attrs[k];
      else if (k === "text") n.textContent = attrs[k];
      else if (k.slice(0, 2) === "on") n.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] === true) n.setAttribute(k, "");
      else if (attrs[k] !== false && attrs[k] != null) n.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c == null || c === false) continue;
      n.append(c.nodeType ? c : document.createTextNode(c));
    }
    return n;
  }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); return n; }

  /* ------------------------------------------------------------ кеш чтений
     Ответы сервиса держатся в памяти и в localStorage на ограниченное время, чтобы не ходить на сервер при каждом заходе.
     Без localStorage всё работает, только без запоминания между страницами. */
  /* Единая таблица TTL. Что сбрасывает кэш раньше срока:
     me — вход/выход и действия администратора со страницами;
     pub — сохранение профиля, заявки, админ-действия, свои комментарии/оценки;
     comments — отправка/правка/удаление комментария, лайк, смена фото или ника;
     commentsOld — то же, что comments, но для номеров старше 7 дней;
     note — сохранение слова постановщика;
     avatar — смена фото, ника или соцсетей, вход/выход;
     likers — постановка или снятие лайка у этого комментария. */
  var TTL = { me: 3 * 86400e3, pub: 10 * 60e3, comments: 10 * 60e3, commentsOld: 3600e3, note: 2 * 60e3, avatar: 14 * 86400e3, likers: 30e3,
    cmtFresh: 30 * 60e3, cmtMid: 6 * 3600e3, cmtDay: 24 * 3600e3, userPage: 6 * 3600e3, requests: 3600e3 };
  var MEM = {};
  function store() { try { return window.localStorage; } catch (e) { return null; } }
  function pack(v) {
    if (v && typeof v === "object") {
      if (typeof v.toMillis === "function") return { __t: v.toMillis() };
      if (Array.isArray(v)) return v.map(pack);
      var o = {}; Object.keys(v).forEach(function (k) { o[k] = pack(v[k]); }); return o;
    }
    return v;
  }
  function unpack(v) {
    if (v && typeof v === "object") {
      if (typeof v.__t === "number") { var ms = v.__t; return { toMillis: function () { return ms; }, toDate: function () { return new Date(ms); } }; }
      if (Array.isArray(v)) return v.map(unpack);
      var o = {}; Object.keys(v).forEach(function (k) { o[k] = unpack(v[k]); }); return o;
    }
    return v;
  }
  function cget(key, ttl) {
    var now = Date.now(), r = MEM[key];
    if (!r) {
      var st = store();
      try { r = st && JSON.parse(st.getItem("sg:" + key)); } catch (e) { r = null; }
      if (r) MEM[key] = r;
    }
    return r && now - r.t < ttl ? { v: unpack(r.v) } : null;
  }
  function cput(key, v) {
    var r = { t: Date.now(), v: pack(v) };
    MEM[key] = r;
    try { var st = store(); if (st) st.setItem("sg:" + key, JSON.stringify(r)); } catch (e) { }
  }
  function cdrop(prefix) {
    Object.keys(MEM).forEach(function (k) { if (k.indexOf(prefix) === 0) delete MEM[k]; });
    try {
      var st = store();
      if (st) for (var i = st.length - 1; i >= 0; i--) { var k = st.key(i); if (k && k.indexOf("sg:" + prefix) === 0) st.removeItem("sg:" + k.slice(3)); }
    } catch (e) { }
  }
  /* прочитать через кеш: fetchFn возвращает обещание значения */
  function cached(key, ttl, fresh, fetchFn) {
    if (!fresh) { var hit = cget(key, ttl); if (hit) return Promise.resolve(hit.v); }
    return fetchFn().then(function (v) { cput(key, v); return v; }, function (e) {
      /* нет сети или сервис не отвечает: показываем сохранённое раньше, каким бы старым оно ни было */
      if (e.code === "permission-denied" || e.code === "failed-precondition") throw e;
      var old = cget(key, Infinity);
      if (old) return old.v;
      throw e;
    });
  }

  /* ------------------------------------------------------------ фильтр мата
     Проверка в браузере до отправки комментария. Понимает замену букв латиницей и цифрами, повтор букв,
     пробелы и знаки между буквами. Корни ищутся с начала слова (с приставками),
     чтобы не ловить обычные слова вроде «небо», «хлеб», «скипидар». Слова с буквой, закрытой звёздочкой, пропускаются. Список правится только здесь. */
  /* PROFANITY BEGIN */
  var LATMAP = { a: "а", b: "в", c: "с", e: "е", h: "н", k: "к", m: "м", o: "о", p: "р", t: "т", x: "х", y: "у" };
  var BAD_CYR = [
    /^(?:[а-я]{0,2}|раз|рас|при|под|про|над|пере|недо)?ху(?:й|ю|я|е|ил)/,
    /пизд/,
    /^пид[оае]р|^пидр/,
    /^(?:за|вы|на|по|до|про|у|раз|объ|подъ|отъ|съ|сь|недо|долбо|мудо|дебило)?[ъь]?еб(?:а|у|л|н|и|ы|ет|ешь|ем|ете|ут)/,
    /^(?:долбо|мудо|дебило|у|за|на|вы|съ|сь)[ъь]?еб(?:ок|ки|ан|$)/,
    /^бля$|бляд|блят/,
    /^сук(?:а|и|у|е|ой|ам|ами)$|^сучар/,
    /мудак|мудил|мудозв|мудох/,
    /залуп/,
    /^г[ао]ндон/,
    /^шлюх|^шлюшк/,
    /^хули$/
  ];
  var BAD_LAT = /^(?:[xh]u[yij]|xy[ijyu]|pizd|pezd|ebat|ebal|eban|ebu|blya|blyat|blyad|pidor|pidar|pidr|mudak|gandon|zalup)/;
  function badCyr(w) { for (var i = 0; i < BAD_CYR.length; i++) if (BAD_CYR[i].test(w)) return true; return false; }
  function badWord(raw) {
    var w = raw.toLowerCase().replace(/ё/g, "е");
    if (/[а-яa-z][*#@%$&]+[а-яa-z]/.test(w)) return false;   // слово с буквой, закрытой звёздочкой, пропускаем
    var cyr = /[а-я]/.test(w);
    if (cyr) w = w.replace(/[a-z]/g, function (c) { return LATMAP[c] || c; }).replace(/0/g, "о").replace(/3/g, "з").replace(/6/g, "б").replace(/4/g, "ч");
    w = w.replace(/[^а-яa-z]/g, "").replace(/(.)\1+/g, "$1");
    if (w.length < 2) return false;
    return cyr ? badCyr(w) : BAD_LAT.test(w);
  }
  /* Возвращает найденное слово (как написал человек) или "" */
  function findProfanity(text) {
    var toks = String(text || "").split(/[\s.,;:!?()\[\]{}"«»…\/\\|<>=+~^_—–]+/).filter(Boolean), i, k;
    for (i = 0; i < toks.length; i++) {
      var t = toks[i];
      if (badWord(t)) return t;
      if (t.indexOf("-") !== -1) {
        var ps = t.split(/-+/);
        for (k = 0; k < ps.length; k++) if (ps[k] && badWord(ps[k])) return t;
      }
    }
    // буквы по одной: «х у й», «х.у.й»
    var run = [];
    for (i = 0; i <= toks.length; i++) {
      var s = toks[i];
      if (s && /^[A-Za-zА-Яа-яЁё]$/.test(s)) { run.push(s); continue; }
      if (run.length >= 3 && badWord(run.join(""))) return run.join(" ");
      run = [];
    }
    return "";
  }
  /* PROFANITY END */

  /* ------------------------------------------------------------ метки времени в тексте */
  var TC = /(^|[^\d:])((?:\d{1,2}:)?[0-5]?\d:[0-5]\d)(?![\d:])/g;
  function tcSeconds(s) {
    var p = s.split(":").map(Number);
    return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
  }
  function tcList(text) {
    var out = [], m;
    TC.lastIndex = 0;
    while ((m = TC.exec(text))) { out.push({ label: m[2], sec: tcSeconds(m[2]) }); TC.lastIndex = m.index + m[1].length + m[2].length; }
    return out;
  }
  /* Текст → узлы. Время превращается в кнопку, которая перематывает запись (её слушает app.js). */
  function richText(text, canSeek) {
    var frag = document.createDocumentFragment(), last = 0, m;
    TC.lastIndex = 0;
    while ((m = TC.exec(text))) {
      var start = m.index + m[1].length, tc = m[2];
      frag.append(text.slice(last, start));
      frag.append(canSeek
        ? el("button", { type: "button", class: "tc", "data-t": tcSeconds(tc), title: "Открыть запись с этого места", text: tc })
        : tc);
      last = start + tc.length;
      TC.lastIndex = last;
    }
    frag.append(text.slice(last));
    return frag;
  }

  /* ------------------------------------------------------------ загрузка SDK */
  var fb = null;          // { auth, db, a, f } после загрузки
  var state = { user: null, admin: false, role: null, perms: [], member: null, claims: {}, ready: false };
  var views = [];         // функции перерисовки страниц

  /* Роли. Администратор может всё; редактор — только те права, что выдал администратор.
     Права живут в одном месте: панель редакторов на /admin/ и правила Firestore знают те же слова.
     Фото — часть права «Заявки»; старое право photos не расширяет доступ. */
  var PERMS = { catalog: "каталог", submissions: "заявки", reports: "жалобы", build: "сборка", photos: "фото" };
  function normPerms(list) {
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (p) {
      if (p === "photos" || p === "build") return;
      if (PERMS[p] && out.indexOf(p) < 0) out.push(p);
    });
    return out;
  }
  function can(perm) { return state.role === "admin" || normPerms(state.perms).indexOf(perm) >= 0; }
  function isStaff() { return !!state.role; }
  function roleLabel(role) { return role === "admin" ? "Администратор" : role === "editor" ? "Редактор" : ""; }

  function refreshViews() { views.forEach(function (v) { try { v(); } catch (e) { console.error(e); } }); }

  function load() {
    function sdk(base) {
      return Promise.all([
        import(base + "firebase-app.js"),
        import(base + "firebase-auth.js"),
        import(base + "firebase-firestore.js")
      ]);
    }
    /* Сначала свои файлы; если их нет (старая сборка) — запасной вариант с gstatic. */
    return sdk(SDK).catch(function (e) {
      if (window.console) console.warn("Локальный Firebase SDK не загрузился, беру gstatic", e);
      return sdk(SDK_FALLBACK);
    }).then(function (m) {
      var app = m[0].initializeApp(CFG);
      // Не оставляем приватные документы и снимок редактора в IndexedDB на общем устройстве.
      var db = m[2].initializeFirestore(app, { localCache: m[2].memoryLocalCache() });
      fb = { a: m[1], f: m[2], auth: m[1].getAuth(app), db: db };
    });
  }

  function fdoc(path) { return fb.f.doc.apply(null, [fb.db].concat(path.split("/"))); }
  function loadCatalogForm(editor) {
    if (!editor) return fetch(ROOT + "forms.json", { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("forms.json " + r.status);
      return r.json();
    });
    // Только сервер, без отката к ранее сохранённой копии после отзыва прав.
    function get(id) {
      return fb.f.getDocFromServer(fdoc("editorData/" + id)).then(function (s) {
        if (!s.exists()) throw new Error("Данные редактора ещё не опубликованы");
        return s.data();
      });
    }
    return get("current").then(function (meta) {
      return Promise.all(Array.from({ length: meta.parts }, function (_, i) {
        return get("part-" + i).then(function (part) {
          if (part.version !== meta.version) throw new Error("Каталог обновился. Повторите загрузку.");
          return part.text;
        });
      }));
    }).then(function (parts) { return JSON.parse(parts.join("")); });
  }
  function fcol(name) { return fb.f.collection(fb.db, name); }

  /* ------------------------------------------------------------ лимиты
     Счётчики лежат в usage/{аккаунт}_d{день} (комментарии, лайки, добавления в плейлисты) и usage/{аккаунт}_m{месяц} (фото, смена имени).
     День и месяц считаются по времени Самары (UTC+4), так же, как в правилах базы. */
  var LIM = { comments: 10, likes: 50, plAdds: 50, avatars: 3, renames: 5 };
  /* Минимальная длина комментария: короткие отзывы не принимаются (те же границы в firestore.rules). */
  var COMMENT_MIN = 100;
  function sTime() { return new Date(Date.now() + 4 * 3600e3); }
  function dayStamp() { var d = sTime(); return d.getUTCFullYear() + "-" + (d.getUTCMonth() + 1) + "-" + d.getUTCDate(); }
  function monthStamp() { var d = sTime(); return d.getUTCFullYear() + "-" + (d.getUTCMonth() + 1); }
  function usageRef(kind) { return fdoc("usage/" + state.user.uid + "_" + (kind === "d" ? "d" + dayStamp() : "m" + monthStamp())); }
  function readUsage(kind) { return fb.f.getDoc(usageRef(kind)).then(function (s) { return s.exists() ? s.data() : {}; }); }
  function bumpUsage(batch, kind, cur, field) {
    var d = { uid: state.user.uid, updatedAt: fb.f.serverTimestamp() };
    (kind === "d" ? ["comments", "likes", "plAdds"] : ["avatars", "renames"]).forEach(function (f) { d[f] = (cur[f] || 0) + (f === field ? 1 : 0); });
    batch.set(usageRef(kind), d);
  }

  /* ------------------------------------------------------------ обсуждаемое
     Счётчики комментариев по номерам лежат в buzz/{номер}: total (всего) и wkn (неделя*10000 + число комментариев недели).
     Неделя идёт с понедельника по времени Самары. Так главную и страницу «Самое обсуждаемое» собирают 5–25 чтениями,
     а не чтением всех комментариев. Счётчик меняется в том же пакете, что и комментарий; если правила базы ещё
     не обновлены, комментарий всё равно сохраняется, а счёт поправит кнопка «Пересчитать обсуждаемое» в кабинете. */
  var WEEK_MS = 604800000;
  function weekOf(ms) { return Math.floor((ms + 4 * 3600e3 + 3 * 86400e3) / WEEK_MS); }
  function buzzRef(nid) { return fdoc("buzz/" + nid); }
  function readBuzz(nid) { return fb.f.getDoc(buzzRef(nid)).then(function (s) { return s.exists() ? s.data() : null; }, function () { return null; }); }
  function buzzNext(old, delta, createdMs) {
    var o = old || {}, total = Math.max(0, (o.total || 0) + delta), wkn = o.wkn || 0;
    var cw = weekOf(createdMs), bw = Math.floor(wkn / 10000), nw = weekOf(Date.now());
    if (cw === bw) wkn = Math.max(cw * 10000, wkn + delta);
    else if (delta > 0 && cw === nw && cw > bw) wkn = cw * 10000 + 1;
    return { total: total, wkn: wkn };
  }
  function buzzSet(batch, nid, old, delta, createdMs, cid) {
    var v = buzzNext(old, delta, createdMs);
    if (cid) v.ref = cid;
    batch.set(buzzRef(nid), v);
  }
  function isDenied(e) { return !!e && e.code === "permission-denied"; }

  /* Сводка оценок номера: rateAgg/номер = { n — сколько оценок, absent — сколько «не был(а) на концерте», idea, comp, perf, stage, overall — суммы }.
     Меняется на разницу «новая оценка минус прежняя» в том же пакете, что и сама оценка. Правила базы проверяют эту разницу по самим документам оценок. */
  var AGG_KEYS = ["idea", "comp", "perf", "stage", "overall"];
  function aggWrite(b, newR, oldR, aggDoc, canCreate, aref, refId) {
    if (aggDoc === undefined || oldR === undefined) return;   // не удалось прочитать: сводку не трогаем
    var num = function (r, k) { return (r && r[k]) || 0; };
    var abs = function (r) { return r && r.ctx === "absent" ? 1 : 0; };
    var d = { n: (newR ? 1 : 0) - (oldR ? 1 : 0), absent: abs(newR) - abs(oldR) };
    AGG_KEYS.forEach(function (k) { d[k] = num(newR, k) - num(oldR, k); });
    if (!d.n && !d.absent && AGG_KEYS.every(function (k) { return !d[k]; })) return;
    if (aggDoc) {
      var u = { ref: refId, n: fb.f.increment(d.n), absent: fb.f.increment(d.absent) };
      AGG_KEYS.forEach(function (k) { u[k] = fb.f.increment(d[k]); });
      b.update(aref, u);
    } else if (canCreate && newR && !oldR) {
      var c = { ref: refId, n: 1, absent: abs(newR) };
      AGG_KEYS.forEach(function (k) { c[k] = num(newR, k); });
      b.set(aref, c);
    }
  }

  /* ------------------------------------------------------------ вход: окно с двумя способами */
  /* Черновик окна входа: имя и e-mail переживают случайное закрытие и перезагрузку вкладки.
     Пароль не сохраняется никогда — он живёт только в памяти, пока окно открыто. */
  var AUTH_DRAFT_KEY = "sg:auth-draft";
  function readAuthDraft() {
    try {
      var raw = window.sessionStorage.getItem(AUTH_DRAFT_KEY);
      var d = raw ? JSON.parse(raw) : null;
      return d && typeof d === "object" ? d : null;
    } catch (e) { return null; }
  }
  function saveAuthDraft(mode, first, last, email) {
    try {
      first = String(first || "").trim();
      last = String(last || "").trim();
      if (!first && !last && !email) window.sessionStorage.removeItem(AUTH_DRAFT_KEY);
      else window.sessionStorage.setItem(AUTH_DRAFT_KEY, JSON.stringify({ m: mode, f: first, l: last, e: email }));
    } catch (e) { }
  }
  function clearAuthDraft() {
    try { window.sessionStorage.removeItem(AUTH_DRAFT_KEY); } catch (e) { }
  }

  function authError(e) {
    var c = e && e.code || "";
    var map = {
      "auth/email-already-in-use": "Этот e-mail уже зарегистрирован. Войдите или восстановите пароль.",
      "auth/invalid-credential": "Неверный e-mail или пароль.",
      "auth/wrong-password": "Неверный e-mail или пароль.",
      "auth/user-not-found": "Неверный e-mail или пароль.",
      "auth/invalid-email": "Проверьте e-mail: он записан с ошибкой.",
      "auth/weak-password": "Пароль слишком короткий: нужно не меньше 6 символов.",
      "auth/too-many-requests": "Слишком много попыток. Подождите немного и повторите.",
      "auth/network-request-failed": "Нет связи с сервисом. Проверьте интернет и повторите.",
      "auth/popup-blocked": "Браузер заблокировал окно входа. Разрешите всплывающие окна для этого сайта и повторите.",
      "auth/unauthorized-domain": "Вход с этого адреса запрещён в настройках Firebase. Администратору: добавьте домен сайта в Authentication → Settings → Authorized domains.",
      "auth/operation-not-allowed": "Этот способ входа сейчас выключен. Попробуйте другой или напишите администратору.",
      "auth/invalid-action-code": "Ссылка устарела или уже использована. Запросите новую.",
      "auth/expired-action-code": "Ссылка устарела. Запросите новую.",
      "auth/missing-email": "Укажите e-mail."
    };
    return map[c] || ("Не удалось войти: " + ((e && e.message) || c));
  }

  function signInGoogle() {
    var provider = new fb.a.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    // Вход «с переходом на другую страницу» между разными адресами браузеры ломают, поэтому только окно входа.
    return fb.a.signInWithPopup(fb.auth, provider);
  }

  function signIn() {
    if (window.SGLegal && !window.SGLegal.ok()) { window.SGLegal.gate(signIn); return; }
    var old = document.getElementById("auth-dialog");
    if (old) old.remove();

    var draft = readAuthDraft();
    var mode = draft && (draft.m === "register" || draft.m === "reset") ? draft.m : "login";
    var saved = { first: "", last: "", email: (draft && draft.e) || "" };
    if (draft) {
      if (draft.f != null || draft.l != null) {
        saved.first = draft.f || "";
        saved.last = draft.l || "";
      } else if (draft.n) {
        // черновик старого образца: одно поле «имя и фамилия» — раскладываем по первому пробелу
        var oldName = String(draft.n).trim().split(/\s+/);
        saved.first = oldName.shift() || "";
        saved.last = oldName.join(" ");
      }
    }
    var restored = !!(draft && (saved.first || saved.last || saved.email));
    var passMemory = "";
    var dirty = !!(saved.first || saved.last || saved.email);   // восстановленный черновик тоже считаем введённым
    var confirmBar = null;
    var saveTimer = 0;

    var dlg = el("dialog", { id: "auth-dialog", class: "auth-dialog", "aria-label": "Вход на сайт" });
    var body = el("div", { class: "auth-body" });
    dlg.append(body);
    document.body.append(dlg);

    function saveNow() { clearTimeout(saveTimer); saveAuthDraft(mode, saved.first, saved.last, saved.email); }
    function queueSave() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 400); }
    function hideConfirm() { if (confirmBar) { confirmBar.remove(); confirmBar = null; } }
    function closeDialog() { saveNow(); dlg.close(); }
    /* Случайный клик по затемнению и Esc не выбрасывают введённое: спрашиваем и сохраняем черновик. */
    function askClose() {
      if (!dirty || confirmBar) { closeDialog(); return; }
      var q = mode === "register" ? "Прервать регистрацию?" : mode === "reset" ? "Прервать восстановление пароля?" : "Закрыть окно входа?";
      confirmBar = el("div", { class: "auth-confirm", role: "alertdialog", "aria-label": q },
        el("p", { class: "auth-confirm-text", text: q + " Введённое сохранится — откроете окно снова и продолжите. Пароль придётся ввести заново." }),
        el("div", { class: "auth-confirm-acts" },
          el("button", { type: "button", class: "btn btn-s", text: "Продолжить", onclick: function () { hideConfirm(); } }),
          el("button", { type: "button", class: "btn btn-s btn-ghost", text: "Всё равно закрыть", onclick: closeDialog })));
      dlg.append(confirmBar);
      var stay = confirmBar.querySelector("button");
      if (stay) stay.focus();
    }

    dlg.addEventListener("click", function (e) { if (e.target === dlg) askClose(); });
    dlg.addEventListener("cancel", function (e) { e.preventDefault(); askClose(); });
    dlg.addEventListener("close", function () { clearTimeout(saveTimer); hideConfirm(); dlg.remove(); });

    function finish(p) {
      return p.then(function () { clearAuthDraft(); dirty = false; dlg.close(); }, function (e) {
        var c = e && e.code || "";
        if (c === "auth/popup-closed-by-user" || c === "auth/cancelled-popup-request") return;
        console.warn("Вход не удался:", c, e && e.message);
        note(body, authError(e), "err");
        busy(false);
      });
    }
    var buttons = [];
    function busy(on) { buttons.forEach(function (b) { b.disabled = on; }); }

    function draw() {
      hideConfirm();
      clear(body); buttons = [];
      var reg = mode === "register", reset = mode === "reset";
      body.append(el("h2", { text: reset ? "Восстановление пароля" : reg ? "Регистрация" : "Вход" }));
      if (restored) { body.append(el("p", { class: "c-hint", text: "Черновик сохранён: можно продолжить с этого места." })); restored = false; }
      if (!reset) {
        var g = el("button", { type: "button", class: "btn btn-wide", text: "Продолжить с Google", onclick: function () { busy(true); finish(signInGoogle()); } });
        buttons.push(g);
        body.append(g, el("p", { class: "c-hint auth-or", text: "или по e-mail" }));
      }
      var first = reg ? el("input", { class: "c-input", type: "text", autocomplete: "given-name", maxlength: "50", required: true, "aria-label": "Имя", value: saved.first }) : null;
      var last = reg ? el("input", { class: "c-input", type: "text", autocomplete: "family-name", maxlength: "60", required: true, "aria-label": "Фамилия", value: saved.last }) : null;
      var email = el("input", { class: "c-input", type: "email", autocomplete: "email", required: true, "aria-label": "E-mail", value: saved.email });
      var pass = el("input", { class: "c-input", type: "password", autocomplete: reg ? "new-password" : "current-password", minlength: "6", required: true, "aria-label": "Пароль" });
      pass.value = passMemory;
      function sync(ev) {
        dirty = true;
        var t = ev.target;
        if (t === first) saved.first = t.value;
        else if (t === last) saved.last = t.value;
        else if (t === email) saved.email = t.value;
        else if (t === pass) passMemory = t.value;
        queueSave();
      }
      [first, last, email, pass].forEach(function (inp) { if (inp) inp.addEventListener("input", sync); });
      var submit = el("button", { type: "submit", class: "btn btn-wide", text: reset ? "Отправить письмо" : reg ? "Зарегистрироваться" : "Войти" });
      buttons.push(submit);
      var f = el("form", { class: "auth-form", onsubmit: function (ev) {
        ev.preventDefault();
        busy(true); note(body, "");
        var em = email.value.trim();
        var fn = first ? first.value.trim().replace(/\s+/g, " ") : "";
        var ln = last ? last.value.trim().replace(/\s+/g, " ") : "";
        saved.email = em;
        if (reg) { saved.first = fn; saved.last = ln; }
        queueSave();
        if (reset) {
          fb.a.sendPasswordResetEmail(fb.auth, em).then(function () { busy(false); note(body, "Если такой e-mail зарегистрирован, мы отправили на него письмо со ссылкой для нового пароля.", "ok"); },
            function (e) { busy(false); note(body, authError(e), "err"); });
        } else if (reg) {
          if (fn.length < 2) { busy(false); note(body, "Укажите имя.", "err"); first.focus(); return; }
          if (ln.length < 2) { busy(false); note(body, "Укажите фамилию.", "err"); last.focus(); return; }
          var nm = (fn + " " + ln).replace(/\s+/g, " ");
          finish(fb.a.createUserWithEmailAndPassword(fb.auth, em, pass.value).then(function (cred) {
            return fb.a.updateProfile(cred.user, { displayName: nm })
              .then(function () { return cred.user.getIdToken(true); })   // имя попадает в токен, по нему работают правила
              .then(function () { fb.a.sendEmailVerification(cred.user).catch(function () { }); return loadMe(cred.user, true); })
              .then(refreshViews);
          }));
        } else {
          finish(fb.a.signInWithEmailAndPassword(fb.auth, em, pass.value));
        }
      } },
        reg && el("div", { class: "auth-names" },
          el("label", null, "Имя", first),
          el("label", null, "Фамилия", last)),
        reg && el("p", { class: "c-hint", text: "Сначала имя, потом фамилия — так вас увидят в комментариях. Постановщикам и замыкающим лучше писать имя как в таблице." }),
        el("label", null, "E-mail", email),
        !reset && el("label", null, "Пароль" + (reg ? " (не меньше 6 символов)" : ""), pass),
        submit);
      body.append(f);
      var links = el("p", { class: "auth-links" });
      if (mode !== "login") links.append(el("button", { type: "button", class: "linkbtn", text: "Уже есть аккаунт: войти", onclick: function () { saveNow(); mode = "login"; draw(); } }));
      if (mode !== "register") links.append(el("button", { type: "button", class: "linkbtn", text: "Зарегистрироваться", onclick: function () { saveNow(); mode = "register"; draw(); } }));
      if (mode === "login") links.append(el("button", { type: "button", class: "linkbtn", text: "Забыли пароль?", onclick: function () { saveNow(); mode = "reset"; draw(); } }));
      body.append(links, el("button", { type: "button", class: "linkbtn auth-close", text: "Закрыть", onclick: function () {
        closeDialog();
        if (saved.first || saved.last || saved.email) toast("Черновик сохранён: можно продолжить с этого места.");
      } }));
      note(body, "");
    }
    draw();
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", "");
  }

  function toast(text) {
    var t = document.getElementById("toast");
    if (!t) { t = el("p", { id: "toast", class: "toast", role: "alert" }); document.body.append(t); }
    t.textContent = text; t.hidden = false;
    clearTimeout(t._h); t._h = setTimeout(function () { t.hidden = true; }, 9000);
  }
  function clearPrivateState() {
    dropPlaylists();
    avatars = {}; avatarsBig = {}; avatarStatus = {}; nicks = {}; realNames = {}; userLinks = {};
    ["me:", "ua:", "pub:claim:", "user:claims:", "admin:", "comments:"].forEach(cdrop);
    avatarPending = {};
    try {
      var st = store();
      for (var i = st.length - 1; i >= 0; i--) {
        var k = st.key(i);
        if (k && k.startsWith("sg:draft:")) st.removeItem(k);
      }
    } catch (e) { }
  }
  // Старые общие записи claims больше не читаем и убираем из кэша.
  try {
    var legacyStore = store();
    for (var oldIndex = legacyStore.length - 1; oldIndex >= 0; oldIndex--) {
      var oldKey = legacyStore.key(oldIndex);
      if (oldKey && /^sg:(pub:claim:|user:claims:)/.test(oldKey)) legacyStore.removeItem(oldKey);
    }
  } catch (e) { }
  function signOut() { return fb.a.signOut(fb.auth).then(clearPrivateState); }

  var avatars = {};   // uid → картинка (строка) или "" если фото нет
  var avatarsBig = {}; // uid → крупное фото (300 px) для страницы человека; маленькое — в avatars
  var avatarStatus = {}; // uid → "pending" | "approved" | "rejected"
  var avatarPending = {}; // uid → фото на проверке: видно только владельцу
  var nicks = {};     // uid → ник из кабинета или "" (если не менялся)
  var realNames = {}; // uid → имя аккаунта (публичное поле users/{uid}.name)
  var userLinks = {};     // uid → ссылки на соцсети { vk, tg, ig, yt, web }
  var peopleNames = {};   // id страницы человека → имя на странице (из каталога)
  function nrm(s) { return String(s || "").trim().replace(/\s+/g, " ").toLowerCase().replace(/ё/g, "е"); }
  function myName() { var u = state.user; return u ? (nicks[u.uid] || u.displayName || "Без имени") : "Без имени"; }
  /* Имя на странице не меняется. Если ник отличается от него, рядом в скобках стоит имя со страницы. */
  function fullName(name, pid) {
    var n = name || "Без имени", pn = pid && peopleNames[pid];
    return pn && nrm(pn) !== nrm(n) ? n + " (" + pn + ")" : n;
  }
  function putUA(u) { cput("ua:" + u, { a: avatars[u] || "", s: avatarStatus[u] || "", n: nicks[u] || "", m: realNames[u] || "", l: userLinks[u] || {} }); }

  /* Приглашение редактора: администратор пишет в invites/{e-mail}, а человек при входе сам
     заводит себе запись admins/{uid} и стирает приглашение. Так права выдаются без консоли Firebase. */
  function claimInvite(user) {
    var email = (user && user.email ? user.email : "").toLowerCase();
    if (!email) return Promise.resolve(null);
    if (!user.emailVerified) return Promise.resolve(null);
    return fb.f.runTransaction(fb.db, async function (tx) {
      var ref = fdoc("invites/" + email), snap = await tx.get(ref);
      if (!snap.exists()) return null;
      var inv = snap.data();
      if (inv.status !== "pending" || inv.role !== "editor") return null;
      var member = { role: "editor", email: email, name: String(user.displayName || "").slice(0, 100),
        perms: inv.perms, addedAt: fb.f.serverTimestamp() };
      tx.set(fdoc("admins/" + user.uid), member);
      tx.delete(ref);
      return member;
    });
  }
  function applyMember(v) {
    if (!v || !["admin", "editor"].includes(v.role)) v = null;
    state.member = v || null;
    state.role = v ? v.role : null;
    state.admin = state.role === "admin";
    state.perms = normPerms(v && v.perms);
  }
  function loadMe(user, fresh) {
    if (state.user && (!user || user.uid !== state.user.uid)) clearPrivateState();
    state.user = user; applyMember(null); state.claims = {};
    /* запоминаем, что человек входил: при следующем заходе кружок аватарки виден сразу, ещё до ответа сервиса */
    try { if (user) { window.localStorage.setItem("sg:signed", "1"); document.documentElement.setAttribute("data-signed", "1"); } else { window.localStorage.removeItem("sg:signed"); document.documentElement.removeAttribute("data-signed"); } } catch (e) { }
    if (!user) { state.ready = true; return Promise.resolve(); }
    var uid = user.uid;
    /* имя могли поправить в кабинете Firebase: подтягиваем свежий профиль, иначе в меню останется старое */
    var refreshed = user.reload ? user.reload().catch(function () { }) : Promise.resolve();
    return refreshed.then(function () {
    return Promise.all([
      Promise.resolve().then(function () {
        return fb.f.getDocFromServer(fdoc("admins/" + uid)).then(function (s) {
          return s.exists() ? s.data() : claimInvite(user);
        }).then(function (d) {
          if (!d) return null;
          return {
            role: d.role,
            perms: normPerms(d.perms)
          };
        });
      }).then(applyMember, function () { applyMember(null); }),
      cached("me:" + uid + ":claims", TTL.pub, fresh, function () {
        return fb.f.getDocs(fb.f.query(fcol("claims"), fb.f.where("uid", "==", uid))).then(function (s) {
          var o = {}; s.forEach(function (d) { o[d.id] = d.data(); }); return o;
        });
      }).then(function (v) { state.claims = v || {}; }, function () { }),
      loadAvatars([uid], true)   /* статус фото меняется после проверки: читаем его при каждом входе */
    ]).then(function () {
      state.ready = true;
      /* публичное имя аккаунта нужно, чтобы у страницы пользователя было имя, даже если он ещё ничего не писал */
      var nm = user.displayName || "";
      if (nm && realNames[uid] !== nm) {
        fb.f.setDoc(fdoc("users/" + uid), { name: nm.slice(0, 100), updatedAt: fb.f.serverTimestamp() }, { merge: true })
          .then(function () { realNames[uid] = nm; putUA(uid); }, function () { });
      }
    });
    });
  }

  /* Файл avatars.json собирается при сборке сайта (tools/export_public.py):
     в нём имена файлов миниатюр, ники, имена и ссылки всех пользователей. Читаем один раз,
     поэтому страницы не делают по запросу в Firestore на каждого автора.
     До первой выгрузки показываем инициалы. */
  var staticUsers = null, staticUsersJob = null;
  function loadStaticUsers() {
    if (staticUsers) return Promise.resolve(staticUsers);
    if (!staticUsersJob) {
      staticUsersJob = fetch(ROOT + "avatars.json", { cache: "no-cache" })
        .then(function (r) { return r.ok ? r.json() : {}; })
        .then(function (j) { staticUsers = j || {}; return staticUsers; }, function () { staticUsers = {}; return staticUsers; });
    }
    return staticUsersJob;
  }
  function useUser(u, a, n, m, l, s) {
    avatars[u] = a || ""; nicks[u] = n || ""; realNames[u] = m || ""; userLinks[u] = l || {};
    if (s !== undefined) avatarStatus[u] = s || "";
  }
  /* фото пользователей: users/{uid}.avatar, маленькая картинка. Из публичной выгрузки. */
  function loadAvatars(uids, fresh) {
    var self = state.user && state.user.uid;
    var ids = Array.from(new Set(uids.filter(Boolean)));
    var tasks = [];
    if (self && ids.includes(self) && (fresh || avatars[self] === undefined)) {
      tasks.push(fb.f.getDocFromServer(fdoc("users/" + self)).then(function (doc) {
        if (!state.user || self !== state.user.uid) return;
        var x = doc.exists() ? doc.data() : {}, st = x.avatarStatus || "";
        avatarPending[self] = st === "pending" ? (x.avatarBig || x.avatar || "") : "";
        avatarsBig[self] = st === "approved" ? (x.avatarBig || x.avatar || "") : "";
        useUser(self, st === "approved" ? x.avatar : "", x.nick, x.name, x.links, st);
      }).catch(function () { /* сеть недоступна: не используем чужую копию */ }));
    }
    var others = ids.filter(function (id) { return id !== self && (fresh || avatars[id] === undefined); });
    if (others.length) tasks.push(loadStaticUsers().then(function (fixed) {
      others.forEach(function (id) {
        var f = fixed[id] || {};
        var src = /^[a-f0-9]{64}\.(jpg|png|webp)$/.test(f.a) ? ROOT + "avatars/" + f.a : "";
        useUser(id, src, f.n, f.m, f.l);
      });
    }));
    return Promise.all(tasks);
  }
  function hue(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return h; }
  /* круглая картинка: фото или первая буква имени */

  function avatarNode(uid, name, size) {
    var cls = "avatar avatar-" + (size || "s");
    if (avatars[uid]) return el("img", { class: cls, src: avatars[uid], loading: "lazy", decoding: "async", alt: "", "data-photo": avatars[uid] });
    var ch = (String(name || "?").trim().charAt(0) || "?").toUpperCase();
    var n = el("span", { class: cls + " avatar-init", "aria-hidden": "true", text: ch });
    n.style.background = "hsl(" + hue(String(uid || name)) + ",35%,32%)";
    return n;
  }

  /* ссылки на соцсети в профиле: ВКонтакте, Telegram, Instagram, YouTube, сайт */
  var SOC = [
    { k: "vk", label: "ВКонтакте", ph: "https://vk.com/ваш_адрес" },
    { k: "tg", label: "Telegram", ph: "https://t.me/ваш_ник" },
    { k: "ig", label: "Instagram", ph: "https://instagram.com/ваш_ник" },
    { k: "yt", label: "YouTube", ph: "https://youtube.com/@ваш_канал" },
    { k: "web", label: "Сайт", ph: "https://" }
  ];
  var SOC_SVG = {
    vk: '<svg class="soc-i" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="2" width="20" height="20" rx="5" fill="currentColor"/><path d="M5.5 8.5h2c.1 3 1.4 4.3 2.4 4.6V8.5h1.9v2.6c1-.1 2.1-1.3 2.5-2.6h1.9c-.3 1.6-1.4 2.7-2.2 3.2.8.4 2.1 1.4 2.6 3.3h-2.1c-.4-1.3-1.4-2.3-2.7-2.4v2.4h-.3c-4 0-6.2-2.8-6.3-6.5z" fill="#0b0a08"/></svg>',
    tg: '<svg class="soc-i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M5.8 11.8l11.3-4.4c.5-.2 1 .1.8.9l-1.9 9c-.1.6-.5.8-1 .5l-2.9-2.1-1.4 1.4c-.2.2-.3.3-.6.3l.2-3 5.4-4.9c.2-.2 0-.3-.4-.1l-6.7 4.2-2.9-.9c-.6-.2-.6-.6.1-.9z" fill="#0b0a08"/></svg>',
    ig: '<svg class="soc-i" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5.5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="17.2" cy="6.8" r="1.2" fill="currentColor"/></svg>',
    yt: '<svg class="soc-i" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="4.5" fill="currentColor"/><path d="M10 9l5.5 3-5.5 3z" fill="#0b0a08"/></svg>',
    web: '<svg class="soc-i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>'
  };
  /* значок: готовая разметка из константы выше, пользовательский текст сюда не попадает */
  function socIcon(kind) { var w = el("span", { class: "soc-ic" }); w.innerHTML = SOC_SVG[kind] || SOC_SVG.web; return w; }
  function socialRow(links) {
    var row = el("p", { class: "social-links" });
    SOC.forEach(function (s) {
      var u = links && links[s.k];
      if (!u || !/^https?:\/\/\S+$/i.test(u)) return;
      row.append(el("a", { class: "add-btn add-btn-s soc soc-" + s.k, href: u, rel: "noopener nofollow ugc", target: "_blank" }, socIcon(s.k), el("span", { text: s.label })));
    });
    return row.firstChild ? row : null;
  }
  /* адрес из поля: добавляем https://, пустое остаётся пустым, непохожее на адрес — null */
  function cleanUrl(v) {
    v = String(v || "").trim();
    if (!v) return "";
    if (!/^https?:\/\//i.test(v)) v = "https://" + v;
    return v.length <= 200 && /^https?:\/\/[^\s\/]+\.[^\s\/]{2,}\S*$/i.test(v) ? v : null;
  }
  function plural(n, one, few, many) {
    var a = n % 10, b = n % 100;
    return a === 1 && b !== 11 ? one : (a >= 2 && a <= 4 && !(b >= 12 && b <= 14) ? few : many);
  }
  function statItem(n, one, few, many) { return el("li", null, el("b", { text: String(n) }), " " + plural(n, one, few, many)); }
  /* число комментариев пользователя: считает сервис без загрузки самих комментариев, ответ держится в кеше */
  function commentCount(uid, fresh) {
    return cached("user:ccount:" + uid, TTL.userPage, fresh === true, function () {
      var q = fb.f.query(fcol("comments"), fb.f.where("uid", "==", uid), fb.f.where("status", "==", "visible"));
      return fb.f.getCountFromServer(q).then(function (s) { return s.data().count; });
    });
  }

  /* ------------------------------------------------------------ единая страница человека
     Подтверждённый владелец ведёт одну страницу: описание и ссылка лежат в profiles/{pid}, а фото одно на аккаунт.
     Фото аккаунта (users) и фото страниц, которыми он владеет (profiles), меняются вместе. */
  function readProfile(pid) { return fb.f.getDoc(fdoc("profiles/" + pid)).then(function (s) { return s.exists() ? s.data() : null; }); }
  function profileCached(pid, fresh) { return cached("pub:profile:" + pid, TTL.userPage, fresh === true, function () { return readProfile(pid); }); }
  function writeProfile(pid, patch) {
    return readProfile(pid).then(function (cur) {
      cur = cur || {};
      var d = { bio: cur.bio || "", link: cur.link || "", avatar: cur.avatar || "", updatedAt: fb.f.serverTimestamp() };
      Object.keys(patch).forEach(function (k) { d[k] = patch[k]; });
      return fb.f.setDoc(fdoc("profiles/" + pid), d);
    }).then(function () { cdrop("pub:profile:" + pid); });
  }
  function approvedPids() {
    return Object.keys(state.claims).filter(function (p) { return state.claims[p].status === "approved"; });
  }
  /* Фото у аккаунта одно: если у аккаунта есть снимок, страница получает его же
     (в том числе вместо старого, оставшегося до подтверждения). Пустое фото страницу
     не затирает: снимок, загруженный администратором, остаётся запасным. */
  function ownProfile(pid) {
    return profileCached(pid).then(function (p) {
      var a = state.user && (avatarsBig[state.user.uid] || avatars[state.user.uid] || "") || "";
      if (!a || (p && (p.avatar || "") === a)) return p;
      return writeProfile(pid, { avatar: a }).then(function () { return profileCached(pid, true); }, function () { return p; });
    });
  }
  /* Подтверждение заявки администратором: фото аккаунта сразу переходит на страницу,
     даже если там уже лежал старый снимок. */
  function approveClaim(pid, uid) {
    return fb.f.updateDoc(fdoc("claims/" + pid), { status: "approved" }).then(function () {
      cdrop("me:"); cdrop("pub:"); cdrop("admin:");
      return fb.f.getDocFromServer(fdoc("users/" + uid)).then(function (snap) {
        var user = snap.exists() ? snap.data() : {};
        var a = user.avatarStatus === "approved" && (user.avatarBig || user.avatar);
        if (a) return writeProfile(pid, { avatar: a });
      }).catch(function () { });
    });
  }
  /* Лимит фото проверяем до выбора и обрезки, чтобы человек не делал лишнюю работу */
  function avatarLimitLeft() {
    return readUsage("m").then(function (cur) {
      if ((cur.avatars || 0) >= LIM.avatars) throw new Error("Фото можно менять " + LIM.avatars + " раза в месяц. На этот месяц лимит исчерпан.");
      return cur;
    });
  }
  function setMyAvatar(file) {
    var u = state.user;
    return avatarLimitLeft().then(function (cur) {
      return Promise.all([shrink(file, 128, 30000), shrink(file, 192, 100000)]).then(function (r) {
        var b = fb.f.writeBatch(fb.db);
        b.set(fdoc("users/" + u.uid), { avatar: r[0], avatarStatus: "pending", avatarBig: r[1], updatedAt: fb.f.serverTimestamp() }, { merge: true });
        bumpUsage(b, "m", cur, "avatars");
        return b.commit().then(function () {
          avatarsBig[u.uid] = ""; avatars[u.uid] = ""; avatarStatus[u.uid] = "pending"; avatarPending[u.uid] = r[1]; putUA(u.uid); cdrop("comments:");
          toast("Фото отправлено на проверку администратору. После одобрения появится у комментариев и на вашей странице.");
        }).then(function () { refreshViews(); return r[1]; });
      });
    });
  }
  function clearMyAvatar() {
    var u = state.user;
    return fb.f.setDoc(fdoc("users/" + u.uid), { avatar: "", avatarBig: "", avatarStatus: "", updatedAt: fb.f.serverTimestamp() }, { merge: true }).then(function () {
      avatarsBig[u.uid] = ""; avatars[u.uid] = ""; avatarStatus[u.uid] = ""; avatarPending[u.uid] = ""; putUA(u.uid); cdrop("comments:");
      return Promise.all(approvedPids().map(function (pid) { return writeProfile(pid, { avatar: "" }); }));
    }).then(function () { refreshViews(); });
  }
  /* Смена имени в кабинете: имя на странице не меняется, в комментариях появится новое (ник) */
  function setMyNick(nm) {
    var u = state.user;
    if (nm === myName()) return Promise.resolve();
    return readUsage("m").then(function (cur) {
      if ((cur.renames || 0) >= LIM.renames) throw new Error("Имя можно менять " + LIM.renames + " раз в месяц. На этот месяц лимит исчерпан.");
      var nick = nm === (u.displayName || "") ? "" : nm;
      var b = fb.f.writeBatch(fb.db);
      b.set(fdoc("users/" + u.uid), { nick: nick, updatedAt: fb.f.serverTimestamp() }, { merge: true });
      bumpUsage(b, "m", cur, "renames");
      return b.commit().then(function () { nicks[u.uid] = nick; putUA(u.uid); cdrop("comments:"); refreshViews(); });
    });
  }
  /* Аккаунт, созданный по почте, приходит без имени, а правила базы требуют, чтобы подпись
     комментария совпадала с ником в профиле. Поэтому имя спрашиваем ровно в момент отправки
     комментария или рецензии — до этого человек просто смотрит сайт, ничего не требуя. */
  function nameMissing() {
    var u = state.user;
    return !!(u && !nicks[u.uid] && !u.displayName);
  }
  function promptName(container, done) {
    var old = container.querySelector(".name-ask");
    if (old) { var oi = old.querySelector("input"); if (oi) oi.focus(); return; }
    var inp = el("input", { type: "text", class: "c-input", maxlength: "40", placeholder: "Например: Аня Тестова", "aria-label": "Как вас показать рядом с комментарием" });
    var btn = el("button", { type: "button", class: "btn", text: "Сохранить имя", onclick: save });
    var box = el("div", { class: "name-ask" },
      el("p", { class: "name-ask-t", text: "Как вас показать?" }),
      el("p", { class: "c-hint", text: "Имя видно рядом с комментариями и оценками. Поменять можно в кабинете." }),
      inp,
      el("div", { class: "c-row" }, btn));
    function save() {
      var nm = inp.value.trim();
      if (nm.length < 2) { note(box, "Напишите имя — хотя бы две буквы.", "err"); inp.focus(); return; }
      btn.disabled = true; btn.textContent = "Сохраняем…";
      setMyNick(nm).then(function () {
        box.remove();
        done();
      }, function (e) {
        btn.disabled = false; btn.textContent = "Сохранить имя";
        note(box, errText(e), "err");
      });
    }
    inp.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); save(); } });
    container.prepend(box);
    inp.focus();
  }
  function pageUrl(pid) { return new URL(ROOT + "p/" + pid + "/", location.href).href; }
  function shareButton(pid, title, urlOverride, label) {
    var url = urlOverride || pageUrl(pid), b = el("button", { type: "button", class: "btn btn-s", text: label || "Поделиться страницей", onclick: function () {
      if (navigator.share) { navigator.share({ title: title, url: url }).catch(function () { }); return; }
      var copy = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(url) : Promise.reject();
      copy.then(function () { b.textContent = "Ссылка скопирована"; setTimeout(function () { b.textContent = label || "Поделиться страницей"; }, 2500); },
        function () { window.prompt("Скопируйте ссылку", url); });
    } });
    return b;
  }
  /* Редактор страницы: описание, ссылка, фото. own: владелец правит свою страницу;
     фото у него одно с аккаунтом, поэтому отдельной загрузки здесь нет. */
  function profileEditor(pid, profile, aboutDefault, own, done) {
    var ta = el("textarea", { class: "c-input", rows: "5", maxlength: "2000", "aria-label": "О себе", placeholder: "Коротко о себе" });
    ta.value = profile && profile.bio || aboutDefault || "";
    var link = el("input", { class: "c-input", type: "url", maxlength: "300", "aria-label": "Ссылка", placeholder: "https://vk.com/…" });
    link.value = profile && profile.link || "";
    var avatar = profile && profile.avatar || "";
    var wrap;
    var photo;
    if (own) {
      photo = el("p", { class: "c-hint" }, "Фото одно на аккаунт и на эту страницу. Заменить его можно в ",
        el("a", { href: ROOT + "settings/", text: "настройках профиля" }), ".");
    } else {
      var prev = el("img", { class: "avatar avatar-l", alt: "", hidden: !avatar, src: avatar || null });
      var file = el("input", { type: "file", accept: "image/*", "aria-label": "Фото", hidden: true, onchange: function () {
        var f = file.files[0]; if (!f) return;
        file.value = "";
        cropDialog(f).then(function (blob) {
          return shrink(blob).then(function (data) { avatar = data; prev.src = data; prev.hidden = false; });
        }).catch(function (e) {
          if (e && e.cancelled) return;
          note(wrap, e && e.code ? errText(e) : (e && e.message) || "Не удалось загрузить фото.", "err");
        });
      } });
      var removeBtn = el("button", { type: "button", class: "linkbtn", text: "Убрать фото", onclick: function () {
        avatar = ""; prev.hidden = true;
      } });
      photo = el("div", { class: "c-row" }, prev,
        el("button", { type: "button", class: "btn btn-s", text: "Загрузить фото", onclick: function () { file.click(); } }), removeBtn, file);
    }
    wrap = el("div", { class: "edit-box" },
      el("label", null, "О себе", ta), el("label", null, "Ссылка (сайт или страница)", link), photo,
      el("div", { class: "c-row" }, el("button", { type: "button", class: "btn", text: "Сохранить", onclick: function () {
        var l = link.value.trim();
        if (l && !/^https?:\/\//i.test(l)) { note(wrap, "Ссылка должна начинаться с https://", "err"); return; }
        var patch = { bio: ta.value.trim(), link: l };
        if (!own) patch.avatar = avatar;
        writeProfile(pid, patch).then(function () { note(wrap, "Сохранено.", "ok"); done && done(); }, function (e) { note(wrap, errText(e), "err"); });
      } })));
    return wrap;
  }

  /* ------------------------------------------------------------ шапка: вход */
  /* Страница самого пользователя: подтверждённая страница человека, иначе временная страница аккаунта */
  function ownPageUrl() {
    var ids = approvedPids();
    return ids.length ? ROOT + "p/" + ids[0] + "/" : ROOT + "u/?id=" + encodeURIComponent(state.user.uid);
  }
  /* число новых заявок: видит только администратор */
  function adminPending() {
    return cached("admin:pending", TTL.comments, false, function () {
      return fb.f.getDocs(fb.f.query(fcol("claims"), fb.f.where("status", "==", "pending"))).then(function (q) { return q.size; });
    });
  }
  var menuOpen = false;
  function setMenu(on, focusBtn) {
    menuOpen = on; drawAuth();
    var b = document.querySelector(".head-me");
    if (on) { var f = document.querySelector(".user-menu .um-item"); if (f) f.focus(); } else if (focusBtn && b) b.focus();
  }
  /* путь клика берём заранее: к моменту обработки кнопка меню уже перерисована и из документа убрана */
  document.addEventListener("click", function (e) {
    if (!menuOpen) return;
    var path = e.composedPath ? e.composedPath() : [], inside = path.some(function (n) { return n && n.id === "auth-slot"; });
    if (!inside) setMenu(false);
  });
  document.addEventListener("keydown", function (e) { if (menuOpen && e.key === "Escape") setMenu(false, true); });
  var UM_ICON = {
    list: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="4" cy="6" r="1.6" fill="currentColor"/><circle cx="4" cy="12" r="1.6" fill="currentColor"/><circle cx="4" cy="18" r="1.6" fill="currentColor"/></svg>',
    page: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="8" r="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4.5 20c.8-3.6 3.7-5.5 7.5-5.5s6.7 1.9 7.5 5.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    gear: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    admin: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 3l7.5 3v5.5c0 4.6-3.1 8.2-7.5 9.5-4.4-1.3-7.5-4.9-7.5-9.5V6z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
    pencil: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 20h4L18.5 9.5l-4-4L4 16v4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M13.5 6.5l4 4" stroke="currentColor" stroke-width="2"/></svg>',
    plus: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 8v8M8 12h8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
  };
  function umItem(href, icon, text, extra) {
    var a = el("a", { class: "um-item", role: "menuitem", href: href });
    var ic = el("span", { class: "um-ic" }); ic.innerHTML = UM_ICON[icon];
    a.append(ic, el("span", { class: "um-text", text: text }));
    if (extra) a.append(extra);
    return a;
  }
  function drawAuth() {
    var slot = document.getElementById("auth-slot");
    if (!slot) return;
    if (!state.ready) return;   // до ответа сервиса остаётся кружок из страницы
    clear(slot);
    if (!state.user) {
      menuOpen = false;
      slot.append(el("button", { type: "button", class: "head-link head-btn", text: "Войти", title: "Войти, чтобы писать комментарии и ставить оценки", onclick: signIn }));
      return;
    }
    var uid = state.user.uid, nm = myName();
    var btn = el("button", { type: "button", class: "head-link head-me", "aria-haspopup": "menu", "aria-expanded": menuOpen ? "true" : "false",
      "aria-label": "Меню профиля: " + nm, title: nm, onclick: function () { setMenu(!menuOpen); } }, avatarNode(uid, nm, "s"));
    slot.append(btn);
    if (menuOpen) {
      var menu = el("div", { class: "user-menu", role: "menu", "aria-label": "Профиль" },
        el("div", { class: "um-head" }, avatarNode(uid, nm, "s"),
          el("div", { class: "um-who" }, el("b", { text: nm }), isStaff() ? el("span", { class: "c-hint", text: roleLabel(state.role) }) : null)),
        umItem(ownPageUrl(), "page", "Моя страница"),
        umItem(ROOT + "settings/", "gear", "Настройки профиля"));
      var admItem = null;
      if (isStaff()) { admItem = umItem(ROOT + "admin/", "admin", "Кабинет"); menu.append(admItem); }
      slot.append(menu);
    }
    if (state.admin) {
      adminPending().then(function (n) {
        if (n > 0 && btn.isConnected) {
          btn.append(el("span", { class: "head-badge", title: "Заявки на подтверждение страниц", text: String(n) }));
          var it = slot.querySelector(".um-item[href$='admin/']");
          if (it) it.append(el("span", { class: "head-badge", text: String(n) }));
        }
      }, function () { });
    }
  }

  function note(container, text, kind) {
    var n = container.querySelector(".msg");
    if (!n) { n = el("p", { class: "msg", role: "status" }); container.append(n); }
    n.className = "msg" + (kind ? " msg-" + kind : "");
    n.textContent = text || "";
    n.hidden = !text;
  }
  function errText(e) {
    var c = e && e.code || "";
    if (c.indexOf("permission-denied") !== -1) return "Нет прав на это действие.";
    if (c.indexOf("unavailable") !== -1) return "Нет связи с сервисом. Попробуйте ещё раз.";
    return (e && e.message) || "Что-то пошло не так.";
  }

  /* ------------------------------------------------------------ страница номера: оценки и комментарии */
  /* Критерии оценки 1–5: ключ в базе, название, подсказка, короткое название для строки под комментарием */
  var RATE_DEFAULT = [
    ["idea", "Замысел", "идея, образы, история номера", "замысел"],
    ["comp", "Постановка", "что придумал постановщик: рисунок, переходы, ритм, музыка", "постановка"],
    ["perf", "Исполнение", "как выступили артисты: техника, синхронность, игра", "исполнение"],
    ["stage", "Сценическое воплощение", "свет, костюмы, видео, реквизит", "сцена"],
    ["overall", "Общее впечатление", "эмоции, атмосфера, вайб", "впечатление"]
  ];
  var RATE = RATE_DEFAULT;   // на странице направления вне сцены заменяется критериями из листа «Направления»
  var OFFSTAGE = false;
  var CTX = [["team", "Я участвовал(а) в концерте или в команде"], ["hall", "Я был(а) на концерте зрителем"], ["absent", "Меня не было на концерте, сужу по тому, что видел(а) со стороны"]];
  /* Вес общего впечатления в сумме: четыре критерия по 1, общее впечатление ×2. Каждая оценка по-прежнему от 1 до 5. */
  var OVERALL_W = 2;
  var TOTAL_MAX = 4 * 5 + 5 * OVERALL_W;   // 30
  /* ------------------------------------------------------------ состояния: пусто, загрузка, ошибка, нужен вход */
  function emptyState(title, text, action, icon) {
    return el("div", { class: "empty-state" },
      el("span", { class: "empty-icon", "aria-hidden": "true", text: icon || "○" }),
      el("p", { class: "empty-title", text: title }), text ? el("p", { class: "c-hint", text: text }) : null, action || null);
  }
  function loadingState(text) {
    return el("div", { class: "loading-state", role: "status", "aria-live": "polite" },
      el("span", { class: "spinner", "aria-hidden": "true" }), el("span", { text: text || "Загружаем…" }));
  }
  /* Скелетоны: держат место списка, пока данные грузятся (страница не «прыгает») */
  function skelRow(kind) {
    var row = el("div", { class: "skel-row" + (kind ? " skel-" + kind : "") });
    if (kind === "comment") row.append(el("span", { class: "skel-ava" }));
    var lines = el("span", { class: "skel-lines" });
    lines.append(el("span", { class: "skel-line skel-w40" }));
    lines.append(el("span", { class: "skel-line skel-w90" }));
    if (kind === "comment") lines.append(el("span", { class: "skel-line skel-w60" }));
    row.append(lines);
    return row;
  }
  function skeletonList(rows, kind) {
    var box = el("div", { class: "skeleton-list", role: "status", "aria-label": "Загружаем…" });
    for (var i = 0, n = rows || 3; i < n; i++) box.append(skelRow(kind));
    return box;
  }
  function setLoading(btn, on, label) {
    btn.disabled = !!on;
    btn.setAttribute("aria-busy", on ? "true" : "false");
    btn.textContent = on ? "Загружаем…" : (label || "Показать ещё");
  }
  /* Одна кнопка догрузки на все списки. Видимый текст один, aria-label уточняет, что именно подгружается. */
  function moreBtn(onClick, label) {
    var b = el("button", { type: "button", class: "btn btn-s btn-more", text: "Показать ещё", "aria-label": label || "Показать ещё" });
    b.addEventListener("click", function () {
      if (b.disabled) return;
      setLoading(b, true);
      Promise.resolve().then(onClick).catch(function (e) {
        setLoading(b, false);
        toast(errText(e));
      });
    });
    return el("div", { class: "c-more more-row" }, b);
  }
  function errorState(text, retry) {
    var offline = typeof navigator !== "undefined" && navigator.onLine === false;
    var box = el("div", { class: "error-state", role: "alert" }, el("span", { class: "empty-icon", "aria-hidden": "true", text: "!" }), el("p", { class: "empty-title", text: "Не получилось загрузить" }),
      el("p", { class: "c-hint", text: offline ? "Нет соединения с интернетом. Проверьте сеть и повторите." : text }));
    if (retry) {
      var b = el("button", { type: "button", class: "btn btn-s", text: "Повторить" });
      b.addEventListener("click", function () { setLoading(b, true, "Повторить"); retry(); });
      box.append(b);
    }
    return box;
  }
  function signInPrompt(title, text) {
    return el("div", { class: "login-card" }, el("span", { class: "empty-icon", "aria-hidden": "true", text: "→" }), el("p", { class: "empty-title", text: title }),
      el("p", { class: "c-hint", text: text || "Войдите через Google или по e-mail. Так мы знаем, кто пишет: можно оставлять комментарии и оценки, ставить лайки, собирать плейлисты и вести свою страницу. Читать каталог можно и без входа." }),
      el("button", { type: "button", class: "btn", text: "Войти", onclick: signIn }));
  }
  function fmtT(x) { var s = fmt1(x); return s.slice(-2) === ",0" ? s.slice(0, -2) : s; }
  var SORTS = [["old", "Сначала старые"], ["new", "Сначала новые"], ["top", "Популярные"]];
  function fmt1(x) { return (Math.round(x * 10) / 10).toFixed(1).replace(".", ","); }
  function plRate(n) {
    var m = n % 100, d = n % 10;
    return n + " " + (m > 10 && m < 20 ? "оценок" : d === 1 ? "оценка" : d > 1 && d < 5 ? "оценки" : "оценок");
  }

  /* Сумма пяти оценок: четыре критерия плюс общее впечатление ×2 (от 6 до 30). Считается только если поставлены все пять. */
  function ratingTotal(r, K) {
    K = K || RATE;
    var t = 0;
    for (var i = 0; i < K.length; i++) {
      var v = r && r[K[i][0]];
      if (!v) return null;
      t += K[i][0] === "overall" ? v * OVERALL_W : v;
    }
    return Math.round(t * 10) / 10;
  }
  function tipText(k, v) { return k[1] + ": " + v + " из 5" + (k[2] ? " (" + k[2] + ")" : ""); }
  function closeTips(except) { Array.prototype.forEach.call(document.querySelectorAll(".rt-chip.is-open,.rt-total.is-open"), function (n) { if (n !== except) n.classList.remove("is-open"); }); }
  document.addEventListener("click", function (e) { if (!e.target.closest || !e.target.closest(".rt-chip,.rt-total")) closeTips(); });
  /* Компактная строка оценки у комментария: сумма и пять цифр, подсказка по наведению или нажатию */
  function ratingNode(r, K) {
    K = K || RATE;
    var wrap = el("div", { class: "rt", role: "group", "aria-label": "Оценка" });
    var tot = ratingTotal(r, K);
    var toggle = function (ev) { var b = ev.currentTarget; closeTips(b); b.classList.toggle("is-open"); };
    if (tot !== null) wrap.append(el("button", { type: "button", class: "rt-total", "data-tip": "Сумма: четыре критерия и общее впечатление ×2. " + fmtT(tot) + " из " + TOTAL_MAX, "aria-label": "Сумма оценок: " + fmtT(tot) + " из " + TOTAL_MAX, onclick: toggle }, el("b", { text: fmtT(tot) }), "/" + TOTAL_MAX));
    K.forEach(function (k) {
      var v = r[k[0]];
      if (!v) return;
      wrap.append(el("button", { type: "button", class: "rt-chip v" + v + (k[0] === "overall" ? " vibe" : ""), "data-tip": tipText(k, v), "aria-label": tipText(k, v), onclick: toggle, text: String(v) }));
    });
    if (r.ctx === "absent") wrap.append(el("span", { class: "rt-ctx", text: "не был(а) на концерте" }));
    return wrap;
  }

  function initNumber() {
    var root = document.getElementById("comments");
    if (!root) return;
    var nid = root.dataset.number;
    var numNavOn = true;
    try { numNavOn = localStorage.getItem("sg:numNav") !== "0"; } catch (e) { }
    var pnNav = document.querySelector(".num-prev-next");
    if (pnNav && !numNavOn) pnNav.hidden = true;
    if (pnNav && numNavOn) {
      document.addEventListener("keydown", function (e) {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.isContentEditable)) return;
        var link = pnNav.querySelector(e.key === "ArrowLeft" ? ".pn-prev" : ".pn-next");
        if (link) { e.preventDefault(); location.href = link.href; }
      });
    }
    OFFSTAGE = !!root.dataset.offstage;
    RATE = RATE_DEFAULT;
    if (root.dataset.rate) {
      try { var pr = JSON.parse(root.dataset.rate); if (Array.isArray(pr) && pr.length === 5) RATE = pr; } catch (e) { }
    }
    var rateNote = root.dataset.rateNote || "";
    var directors = (root.dataset.directors || "").split(" ").filter(Boolean);
    var stage = document.getElementById("stage");
    var canSeek = !!(stage && stage.dataset.oid);
    var comments = [], loaded = false, replyTo = null, noteData = null, fail = "", justDone = null;
    var editing = {}, editSess = {}, editDraft = {};   // правка комментария: открыта сейчас / начата на этой странице (после обновления страницы сбрасывается) / несохранённый текст
    var EDIT_MIN = 15;                                  // сколько минут после отправки можно начать правку
    var myLikes = {}, openLikers = {};   // мои лайки на этой странице; комментарии с раскрытым списком лайкнувших
    var PHOTO_MAX = 3;                  // сколько ссылок на фото можно приложить к отзыву
    var photoInput = null;               // поле со ссылками на фото в форме отзыва
    var ratings = [], ratingBy = {}, firstTop = {};   // оценки зрителей этого номера; они же по аккаунтам; первый комментарий каждого автора (под ним показываем оценку)
    var sortMode = "old";
    try { var sv = store() && store().getItem("sg:sort"); if (sv === "new" || sv === "old" || sv === "top") sortMode = sv; } catch (e) { }
    var PAGE = 5;                 // сколько комментариев подгружаем за раз
    var commentsDone = false;     // «Показать ещё» больше нечего грузить
    var cursor = null; // точный курсор последнего документа
    /* Кэш комментариев зависит от активности номера: свежие отзывы — 30 минут,
       были в этом веке, но не на этой неделе — 6 часов, совсем тихие — сутки.
       Время последнего отзыва запоминаем сами при загрузке, поэтому лишних чтений нет. */
    var nAge = parseInt(root.dataset.age || "0", 10) || 0;
    function lastCommentKey() { return "sg:lastc:" + nid; }
    function markLastComment(list) {
      try {
        var st = store(); if (!st) return;
        var best = 0;
        (list || []).forEach(function (c) { var v = ms(c); if (v > best) best = v; });
        var prev = parseInt(st.getItem(lastCommentKey()) || "0", 10) || 0;
        if (!prev || (best && best - prev > 60000)) st.setItem(lastCommentKey(), String(best || prev || Date.now()));
      } catch (e) { }
    }
    function commentsTTL() {
      var t = 0;
      try { var st = store(); t = st ? parseInt(st.getItem(lastCommentKey()) || "0", 10) || 0 : 0; } catch (e) { }
      if (!t) return TTL.cmtDay;
      var age = Date.now() - t;
      return age < 86400e3 ? TTL.cmtFresh : age < 7 * 86400e3 ? TTL.cmtMid : TTL.cmtDay;
    }

    var sumBox = el("div", { class: "rate-sum", hidden: true });
    var sortBar = el("div", { class: "c-sort", hidden: true });
    var list = el("div", { class: "c-list" });
    var photosBox = el("section", { class: "c-photos", hidden: true });

    var form = el("div", { class: "c-form" });
    var moments = el("details", { class: "moments", open: true });
    var noteBox = document.getElementById("director-note");
    /* Порядок: оценка и поле комментария → итоги оценок → сами комментарии. */
    var commentsTitle = document.getElementById("cm-h");
    root.append(form, sumBox, moments, sortBar, list, photosBox);
    if (commentsTitle) root.insertBefore(commentsTitle, sortBar);

    var pageGeneration = 0;
    function commentsKey() {
      return "comments:" + nid + ":v6:" + sortMode + ":" +
        (state.admin ? "admin:" : "public:") + (state.user ? state.user.uid : "");
    }
    function docToComment(d) { var x = d.data(); x.id = d.id; return x; }
    function fetchPage(limit, cursor) {
      var f = fb.f, top = sortMode === "top", dir = sortMode === "new" ? "desc" : "asc";
      var q = f.query(fcol("comments"), f.where("numberId", "==", nid));
      if (!state.admin) q = f.query(q, f.where("status", "==", "visible"));
      if (!top) return orderedPage(q, "createdAt", dir, false, cursor, limit, docToComment);
      // orderBy исключает старые документы без likeCount. Сначала положительные
      // счётчики, затем хронологическая выборка нулевых и отсутствующих.
      // Не более двух запросов по limit за нажатие, даже если страница целиком из повторов.
      function byTime(after, size) {
        return orderedPage(q, "createdAt", "asc", false, after, size, docToComment);
      }
      function zeros(after, prefix, first) {
        var room = limit - prefix.length;
        return (first ? Promise.resolve(first) : byTime(after, room)).then(function (page) {
          var rest = page.list.filter(function (c) { return !(c.likeCount > 0); });
          var next = page.list.length === (first ? limit : room) ? page.cursor : null;
          if (rest.length > room) {
            var last = rest[room - 1];
            next = {sec:last.createdAt.seconds, ns:last.createdAt.nanoseconds, id:last.id};
          }
          return {list: prefix.concat(rest.slice(0,room)), cursor: next ? {zeros:next} : null};
        });
      }
      if (cursor && cursor.zeros) return zeros(cursor.zeros, []);
      // Если всё обсуждение помещается на одной неполной странице, достаточно одного чтения страницы.
      return (cursor ? Promise.resolve(null) : byTime(null, limit)).then(function (first) {
        if (first && first.list.length < limit) return {list:first.list.sort(cmpFor("top")), cursor:null};
        var ranked = f.query(q, f.where("likeCount", ">", 0), f.orderBy("likeCount", "desc"));
        return orderedPage(ranked, "createdAt", "asc", true, cursor, limit, docToComment).then(function (page) {
          return page.list.length === limit ? page : zeros(null, page.list, first);
        });
      });
    }
    function loadComments(fresh) {
      var generation = ++pageGeneration, key = commentsKey();
      comments = []; commentsDone = false; cursor = null;
      var fetchFn = function () { return fetchPage(PAGE, null); };
      var result = state.admin ? fetchFn() : cached(key, commentsTTL(), fresh, fetchFn);
      return result.then(function (p) {
        if (generation !== pageGeneration || key !== commentsKey()) return;
        comments = p.list;
        markLastComment(comments);
        cursor = p.cursor;
        commentsDone = !cursor || (sortMode !== "top" && comments.length < PAGE);
        loaded = true; fail = "";
        return Promise.all([loadAvatars(comments.map(function (c) { return c.uid; })), loadMyLikes(fresh), loadRatings(fresh)]);
      }).catch(function (e) {
        if (generation !== pageGeneration) return;
        loaded = true; fail = errText(e);
        if (e.code === "failed-precondition") fail = "index";
      });
    }
    function loadMoreComments() {
      if (commentsDone || !cursor) return Promise.resolve();
      var generation = pageGeneration, key = commentsKey();
      return fetchPage(PAGE, cursor).then(function (p) {
        if (generation !== pageGeneration || key !== commentsKey()) return;
        var seen = new Set(comments.map(function (c) { return c.id; }));
        var list = p.list.filter(function (c) { return !seen.has(c.id); });
        comments = comments.concat(list);
        cursor = p.cursor;
        commentsDone = !cursor || (sortMode !== "top" && p.list.length < PAGE);
        markLastComment(list);
        if (!list.length) return;
        var who = list.map(function (c) { return c.uid; });
        return Promise.all([loadAvatars(who), agg ? ratingsOf(who).then(function (rows) {
          if (generation !== pageGeneration) return;
          rows.forEach(function (r) { ratingBy[r.uid] = r; });
        }) : Promise.resolve()]);
      });
    }
    /* Лайки читаются одним документом на аккаунт: likesByUser/{uid} = { ids: {id комментария: 1} }.
       Старые лайки ещё лежат в коллекции likes (по документу), поэтому при первом заходе
       без свёртки собираем их один раз и сохраняем — дальше только одно чтение. */
    function loadMyLikes(fresh) {
      myLikes = {};
      if (!state.user) return Promise.resolve();
      var uid = state.user.uid;
      return cached("likes:" + nid + ":" + uid, TTL.comments, fresh, function () {
        return fb.f.getDoc(fdoc("likesByUser/" + uid)).then(function (s) {
          if (s.exists()) return Object.keys((s.data() || {}).ids || {});
          return fb.f.getDocs(fb.f.query(fcol("likes"), fb.f.where("uid", "==", uid), fb.f.where("numberId", "==", nid))).then(function (q) {
            var ids = q.docs.map(function (d) { return d.data().commentId; }).filter(Boolean);
            if (ids.length) {
              var map = {};
              ids.forEach(function (id) { map[id] = 1; });
              fb.f.setDoc(fdoc("likesByUser/" + uid), { ids: map, updatedAt: fb.f.serverTimestamp() }, { merge: true }).catch(function () { });
            }
            return ids;
          });
        });
      }).then(function (ids) { (ids || []).forEach(function (id) { myLikes[id] = true; }); }, function () { });
    }
    /* Оценки: по одному документу на человека и номер (ratings/номер_аккаунт).
       Итоги номера лежат одним документом rateAgg/номер: читаем его (одно чтение), а сами оценки берём только у авторов
       комментариев на странице и мою. Если сводки ещё нет (номер без оценок), полный список оценок не читаем. */
    var agg = null;
    function ratingFrom(d) {
      var x = d.data(), o = { uid: x.uid };
      if (x.ctx) o.ctx = x.ctx;
      RATE.forEach(function (r) { if (typeof x[r[0]] === "number") o[r[0]] = x[r[0]]; });
      return o;
    }
    function ratingsOf(uids) {
      var ids = [], seen = {};
      uids.forEach(function (u) { if (u && !seen[u]) { seen[u] = 1; ids.push(nid + "_" + u); } });
      var jobs = [];
      for (var i = 0; i < ids.length; i += 30) {
        jobs.push(fb.f.getDocs(fb.f.query(fcol("ratings"), fb.f.where(fb.f.documentId(), "in", ids.slice(i, i + 30)))).then(function (s) { return s.docs.map(ratingFrom); }));
      }
      return Promise.all(jobs).then(function (parts) { return [].concat.apply([], parts); });
    }
    function loadRatings(fresh) {
      var me = state.user ? state.user.uid : "";
      return cached("ragg:" + nid, TTL.comments, fresh, function () {
        return fb.f.getDoc(fdoc("rateAgg/" + nid)).then(function (s) { return s.exists() ? s.data() : null; });
      }).then(function (a) { agg = a || null; }, function () { agg = null; }).then(function () {
        if (!agg) return [];
        var who = comments.map(function (c) { return c.uid; }); if (me) who.push(me);
        return cached("ratings:" + nid + ":" + me + ":" + sortMode + ":" + JSON.stringify(who), TTL.comments, fresh, function () { return ratingsOf(who); });
      }).then(function (arr) {
        ratings = arr || []; ratingBy = {};
        ratings.forEach(function (r) { ratingBy[r.uid] = r; });
      }, function () { ratings = []; ratingBy = {}; });
    }
    function dropComments() { cdrop("comments:" + nid); cdrop("likes:" + nid); cdrop("ratings:" + nid); cdrop("ragg:" + nid); cdrop("hot:"); cdrop("user:ccount:"); cdrop("user:comments4:"); }
    function likesLabel(n) {
      var m = n % 100, d = n % 10;
      return n + " " + (m > 10 && m < 20 ? "лайков" : d === 1 ? "лайк" : d > 1 && d < 5 ? "лайка" : "лайков");
    }
    function toggleLike(c) {
      if (!state.user) { toast("Войдите, чтобы ставить лайки."); return Promise.resolve(); }
      var uid = state.user.uid, on = !myLikes[c.id], b = fb.f.writeBatch(fb.db), ref = fdoc("likes/" + c.id + "_" + uid), cref = fdoc("comments/" + c.id), mine = fdoc("likesByUser/" + uid);
      return (on ? readUsage("d") : Promise.resolve({})).then(function (cur) {
        if (on && (cur.likes || 0) >= LIM.likes) throw new Error("Лимит: " + LIM.likes + " лайков в день. Продолжить можно завтра.");
        if (on) {
          var addMap = {}; addMap[c.id] = 1;
          b.set(ref, { commentId: c.id, numberId: nid, uid: uid, userName: myName(), createdAt: fb.f.serverTimestamp() });
          b.update(cref, { likeCount: fb.f.increment(1) });
          b.set(mine, { ids: addMap, updatedAt: fb.f.serverTimestamp() }, { merge: true });
          bumpUsage(b, "d", cur, "likes");
        } else {
          var delMap = {}; delMap[c.id] = fb.f.deleteField();
          b.delete(ref);
          b.update(cref, { likeCount: fb.f.increment(-1) });
          b.set(mine, { ids: delMap, updatedAt: fb.f.serverTimestamp() }, { merge: true });
        }
        return b.commit();
      }).then(function () {
        myLikes[c.id] = on;
        c.likeCount = Math.max(0, (c.likeCount || 0) + (on ? 1 : -1));
        dropComments(); cdrop("likers:" + c.id);
        drawList();
      }, function (e) { toast(errText(e)); });
    }
    /* список лайкнувших: один запрос, только после раскрытия */
    function likersBox(c) {
      var box = el("div", { class: "like-list" });
      function fill() {
        clear(box).append(loadingState("Загружаем лайки…"));
        cached("likers:" + c.id, TTL.likers, false, function () {
          return fb.f.getDocs(fb.f.query(fcol("likes"), fb.f.where("commentId", "==", c.id), fb.f.limit(200))).then(function (s) {
            return s.docs.map(function (d) { var x = d.data(); return { uid: x.uid, userName: x.userName, createdAt: x.createdAt }; });
          });
        }).then(function (arr) {
          arr.sort(function (a, b) { return ms(a) - ms(b); });
          return loadAvatars(arr.map(function (a) { return a.uid; })).then(function () { return arr; });
        }).then(function (arr) {
          clear(box);
          if (!arr.length) { box.append(el("p", { class: "c-hint", text: "Лайков пока нет." })); return; }
          arr.forEach(function (a) {
            box.append(el("a", { class: "c-who", href: ROOT + "u/?id=" + encodeURIComponent(a.uid), title: "Страница пользователя" },
              avatarNode(a.uid, a.userName, "xs"), el("span", { text: a.userName || "Без имени" })));
          });
        }, function (e) { clear(box).append(errorState(errText(e), fill)); });
      }
      fill();
      return box;
    }
    /* комментарий удаляется вместе со своими лайками одним пакетом */
    function deleteComment(c) {
      return fb.f.getDocs(fb.f.query(fcol("likes"), fb.f.where("commentId", "==", c.id), fb.f.limit(450))).then(function (s) {
        return (c.status === "visible" ? readBuzz(nid) : Promise.resolve(null)).then(function (buz) {
          var run = function (withBuzz) {
            var b = fb.f.writeBatch(fb.db);
            s.forEach(function (d) { b.delete(d.ref); });
            b.delete(fdoc("comments/" + c.id));
            if (withBuzz && buz) buzzSet(b, nid, buz, -1, ms(c), c.id);
            return b.commit().catch(function (e) { if (withBuzz && buz && isDenied(e)) return run(false); throw e; });
          };
          return run(true);
        });
      }).then(function () { cdrop("likers:" + c.id); cdrop("photos:" + nid); });
    }
    /* скрыть или показать комментарий (администратор); счётчик обсуждаемого меняется вместе с ним */
    function toggleHidden(c) {
      var show = c.status === "hidden", upd = { status: show ? "visible" : "hidden" };
      return readBuzz(nid).then(function (buz) {
        var b = fb.f.writeBatch(fb.db);
        b.update(fdoc("comments/" + c.id), upd);
        if (buz) buzzSet(b, nid, buz, show ? 1 : -1, ms(c), null);
        return b.commit().catch(function (e) {
          if (buz && isDenied(e)) return fb.f.updateDoc(fdoc("comments/" + c.id), upd);
          throw e;
        });
      }).then(function () { cdrop("photos:" + nid); });
    }
    function ms(c) { return c.createdAt && c.createdAt.toMillis ? c.createdAt.toMillis() : Date.now(); }
    function when(c) {
      if (!c.createdAt || !c.createdAt.toDate) return "только что";
      return c.createdAt.toDate().toLocaleString("ru-RU", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
    }

    /* Страница, от имени которой пишется комментарий: подтверждённая страница автора (постановщика этого номера — в первую очередь) */
    function myPersonForComment() { return myDirectorPerson() || approvedPids()[0] || null; }
    function myDirectorPerson() {
      var ids = Object.keys(state.claims).filter(function (p) { return state.claims[p].status === "approved" && directors.indexOf(p) !== -1; });
      return ids[0] || null;
    }

    function drawMoments() {
      clear(moments);
      var items = [];
      comments.forEach(function (c) {
        if (c.status !== "visible") return;
        tcList(c.text).forEach(function (t) { items.push({ sec: t.sec, label: t.label, c: c }); });
      });
      if (noteData) tcList(noteData.text).forEach(function (t) { items.push({ sec: t.sec, label: t.label, c: null }); });
      moments.hidden = items.length === 0;
      if (!items.length) return;
      items.sort(function (a, b) { return a.sec - b.sec; });
      moments.append(el("summary", { text: "Моменты, о которых пишут (" + items.length + ")" }));
      // один человек: все его моменты рядом, по времени
      var groups = [], byKey = {};
      items.forEach(function (it) {
        var key = it.c ? "u:" + it.c.uid : "note";
        if (!byKey[key]) { byKey[key] = { c: it.c, items: [] }; groups.push(byKey[key]); }
        byKey[key].items.push(it);
      });
      groups.sort(function (a, b) { return a.items[0].sec - b.items[0].sec; });
      var ul = el("ul", { class: "moment-list" });
      groups.forEach(function (g) {
        var line = el("span", { class: "who" });
        var seen = {};
        g.items.forEach(function (it) {
          if (seen[it.sec]) return;
          seen[it.sec] = true;
          line.append(canSeek ? el("button", { type: "button", class: "tc", "data-t": it.sec, text: it.label }) : el("span", { class: "tc", text: it.label }));
        });
        ul.append(el("li", null, line,
          g.c ? el("a", { href: "#c-" + g.items[0].c.id, text: " " + g.c.authorName }) : el("span", { text: OFFSTAGE ? " слово замыкающего" : " слово постановщика" })));
      });
      moments.append(ul);
    }

    function canEdit(c) {
      if (!state.user || c.uid !== state.user.uid || c.status === "hidden") return false;
      return !!editSess[c.id] || Date.now() - ms(c) < EDIT_MIN * 60e3;
    }
    /* Первая правка записывает «окно» (editUntil) — оно нужно правилам базы, чтобы пустить сохранение и после 15 минут.
       Кнопка «Править» после обновления страницы пропадает, когда 15 минут уже прошли. */
    function startEdit(c) {
      if (editSess[c.id]) { editing[c.id] = true; drawList(); return; }
      fb.f.updateDoc(fdoc("comments/" + c.id), { editUntil: new Date(Date.now() + 5 * 3600e3) }).then(function () {
        editSess[c.id] = true; editing[c.id] = true; drawList();
      }, function (e) { toast(errText(e)); });
    }
    function editBox(c) {
      var ta = el("textarea", { class: "c-input", rows: "3", maxlength: "2000", "aria-label": "Текст комментария" });
      ta.value = editDraft[c.id] != null ? editDraft[c.id] : c.text;
      ta.addEventListener("input", function () { editDraft[c.id] = ta.value; });
      var msg = el("p", { class: "msg msg-err", hidden: true });
      var save = el("button", { type: "button", class: "btn btn-s", text: "Сохранить" });
      var fail = function (t) { msg.textContent = t; msg.hidden = false; };
      save.addEventListener("click", function () {
        var t = ta.value.trim();
        if (!t) { fail("Комментарий не может быть пустым. Чтобы убрать его, нажмите «Удалить»."); return; }
        var bad = findProfanity(t);
        if (bad) { fail("Мат не проходит: слово «" + bad + "». Уберите его и сохраните снова."); return; }
        if (t === c.text) { editing[c.id] = false; delete editDraft[c.id]; drawList(); return; }
        if (t.length < COMMENT_MIN) { fail("Рецензия слишком короткая: нужно не меньше " + COMMENT_MIN + " символов."); return; }
        save.disabled = true;
        fb.f.updateDoc(fdoc("comments/" + c.id), { text: t, editedAt: fb.f.serverTimestamp() }).then(function () {
          editing[c.id] = false; delete editDraft[c.id]; dropComments(); return loadComments(true);
        }).then(draw, function (e) { save.disabled = false; fail(errText(e)); });
      });
      return el("div", { class: "c-edit" }, ta, msg, el("div", { class: "c-row" }, save,
        el("button", { type: "button", class: "linkbtn", text: "Отмена", onclick: function () { editing[c.id] = false; delete editDraft[c.id]; drawList(); } })));
    }
    /* ---- фото к отзывам (ссылками) -----------------------------------------
       Фото не загружаем файлом: в отзыве сохраняем ссылки. Каждая ссылка —
       отдельный документ commentPhotos/{id комментария}_{номер ссылки}, чтобы
       сам комментарий оставался лёгким. Галерея внизу страницы номера читает
       до 30 последних ссылок и показывает 12. */
    function photoUrlList() {
      var raw = photoInput ? String(photoInput.value || "") : "";
      var list = raw.split(/[\s,;]+/).filter(function (s) { return !!s; });
      return list.slice(0, PHOTO_MAX);
    }
    /* Одно окно просмотра на весь сайт (app.js): картинки, счётчик, стрелки. */
    function openPhoto(items, index, opts) {
      if (!items || !items.length) return;
      if (window.SGPhoto) window.SGPhoto.open(items, index || 0, opts || {});
      else window.open(items[index || 0].url, "_blank", "noopener");
    }
    function openLightbox(src) { if (src) openPhoto([{ url: src }], 0, {}); }
    /* Фото номера: клик по плитке сразу открывает снимок, между снимками можно листать */
    var numPhotoEls = Array.prototype.slice.call(document.querySelectorAll(".num-photo"));
    var numPhotoItems = numPhotoEls.map(function (b) { return { url: b.dataset.src, alt: "Фото номера" }; });
    numPhotoEls.forEach(function (b, idx) {
      b.addEventListener("click", function () { openPhoto(numPhotoItems, idx, {}); });
    });
    function drawPhotos() {
      clear(photosBox);
      var arr = [];
      comments.forEach(function (c) {
        if (c.status === "hidden" || !c.photos || !c.photos.length) return;
        c.photos.forEach(function (u) { if (arr.length < 12) arr.push({ url: u, author: fullName(c.authorName, c.authorPersonId) }); });
      });
      photosBox.hidden = !arr.length;
      if (!arr.length) return;
      photosBox.append(
        el("h2", { class: "c-photos-h", text: "Фото зрителей" }),
        el("p", { class: "c-photos-sub", text: arr.length + " " + plural(arr.length, "снимок", "снимка", "снимков") + " к отзывам об этом номере" }));
      var grid = el("div", { class: "c-photos-grid" });
      arr.forEach(function (p, idx) {
        grid.append(el("button", { type: "button", class: "c-photo", title: p.author ? "Фото: " + p.author : "Открыть фото", "aria-label": "Открыть фото", onclick: function () { openPhoto(arr, idx, { author: true }); } },
          el("img", { src: p.url, alt: "Фото зрителя", loading: "lazy", decoding: "async", onerror: function () { if (this.parentNode) this.parentNode.hidden = true; } }),
          p.author ? el("span", { class: "c-photo-by", text: p.author }) : null));
      });
      var prev = el("button", { type: "button", class: "c-car-prev", "aria-label": "Предыдущие фото", text: "‹", hidden: true, onclick: function () { step(-1); } });
      var next = el("button", { type: "button", class: "c-car-next", "aria-label": "Следующие фото", text: "›", hidden: true, onclick: function () { step(1); } });
      function step(dir) {
        var card = grid.querySelector(".c-photo");
        var w = card ? card.getBoundingClientRect().width + 12 : 240;
        grid.scrollBy({ left: dir * w * 2, behavior: "smooth" });
      }
      function syncArrows() {
        var over = grid.scrollWidth > grid.clientWidth + 4;
        prev.hidden = next.hidden = !over;
        if (!over) return;
        prev.disabled = grid.scrollLeft < 4;
        next.disabled = grid.scrollLeft + grid.clientWidth >= grid.scrollWidth - 4;
      }
      grid.addEventListener("scroll", syncArrows, { passive: true });
      window.addEventListener("resize", syncArrows);
      setTimeout(syncArrows, 60);
      photosBox.append(el("div", { class: "c-carousel" }, prev, grid, next));
    }

    function imgsNode(c) {
      var urls = (c.photos || []).filter(function (u) { return typeof u === "string" && u.indexOf("http") === 0; });
      if (!urls.length || c.status === "hidden") return null;
      var wrap = el("div", { class: "c-imgs" });
      var photoItems = urls.map(function (u) { return { url: u, alt: "Фото к отзыву" }; });
      urls.forEach(function (u, idx) {
        var img = el("img", { src: u, alt: "Фото к отзыву", loading: "lazy", decoding: "async", onerror: function () { if (img.parentNode) img.parentNode.hidden = true; } });
        wrap.append(el("button", { type: "button", class: "c-img", onclick: function () { openPhoto(photoItems, idx, {}); } }, img));
      });
      return wrap;
    }
    /* Пожаловаться на комментарий: кебаб -> причины -> reports/{autoId} */
    function closeReportMenu() {
      var ws = document.querySelectorAll(".c-kebab-wrap.is-open");
      for (var i = 0; i < ws.length; i++) {
        ws[i].classList.remove("is-open");
        var mm = ws[i].querySelector(".c-menu");
        if (mm) mm.hidden = true;
      }
    }
    document.addEventListener("click", function (e) {
      if (!e.target.closest || !e.target.closest(".c-kebab-wrap")) closeReportMenu();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      closeReportMenu();
      var d0 = document.getElementById("rep-dlg");
      if (d0) d0.remove();
    });
    function openReportDialog(c) {
      closeReportMenu();
      var reasons = [["spam", "Спам или реклама"], ["abuse", "Оскорбления или травля"], ["ads", "Реклама и ссылки"], ["other", "Другое"]];
      var cur = "spam";
      var old = document.getElementById("rep-dlg");
      if (old) old.remove();
      var dlg = el("div", { class: "rep-dlg", id: "rep-dlg", role: "dialog", "aria-modal": "true", "aria-labelledby": "rep-t" });
      var card = el("div", { class: "rep-card" },
        el("p", { class: "rep-t", id: "rep-t", text: "Что не так с комментарием?" }),
        el("p", { class: "rep-sub", text: "Жалоба уйдёт модератору. Автор не увидит, кто её отправил." }));
      reasons.forEach(function (r) {
        var inp = el("input", { type: "radio", name: "rep-reason", value: r[0], checked: r[0] === cur });
        inp.addEventListener("change", function () { cur = r[0]; });
        card.append(el("label", { class: "rep-reason" }, inp, el("span", { text: r[1] })));
      });
      var btn = el("button", { type: "button", class: "btn", text: "Отправить жалобу" });
      var cancel = el("button", { type: "button", class: "btn btn-ghost", text: "Отмена" });
      cancel.addEventListener("click", function () { dlg.remove(); });
      dlg.addEventListener("click", function (e) { if (e.target === dlg) dlg.remove(); });
      btn.addEventListener("click", function () {
        if (!state.user) { dlg.remove(); signIn(); return; }
        btn.disabled = true;
        fb.f.addDoc(fcol("reports"), { commentId: c.id, numberId: nid, uid: state.user.uid, reason: cur, createdAt: fb.f.serverTimestamp(), status: "new" })
          .then(function () { dlg.remove(); toast("Спасибо, жалоба отправлена модератору."); },
            function (e) {
              btn.disabled = false;
              toast(isDenied(e) ? "Нет прав на жалобу: скорее всего, в базе ещё не опубликованы обновлённые правила." : errText(e));
            });
      });
      card.append(el("div", { class: "rep-actions" }, btn, cancel));
      dlg.append(card);
      document.body.append(dlg);
    }
    function reportKebab(c) {
      var menu = el("div", { class: "c-menu", hidden: true },
        el("button", { type: "button", class: "c-menu-item", text: "Пожаловаться", onclick: function () { openReportDialog(c); } }));
      var btn = el("button", { type: "button", class: "c-kebab", "aria-label": "Действия с комментарием", "aria-haspopup": "menu", text: "⋯" });
      var wrap = el("span", { class: "c-kebab-wrap" }, btn, menu);
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        var open = !menu.hidden;
        closeReportMenu();
        if (!open) { menu.hidden = false; wrap.classList.add("is-open"); }
      });
      return wrap;
    }
    function commentNode(c, isReply) {
      var isDir = c.authorPersonId && directors.indexOf(c.authorPersonId) !== -1;
      var mine = state.user && c.uid === state.user.uid;
      var head = el("p", { class: "c-head" },
        el("a", { class: "c-who", href: c.authorPersonId ? ROOT + "p/" + c.authorPersonId + "/" : ROOT + "u/?id=" + encodeURIComponent(c.uid), title: "Страница автора" },
          avatarNode(c.uid, c.authorName, "xs"), el("strong", { text: fullName(c.authorName, c.authorPersonId) })),
        isDir && el("span", { class: "badge", text: OFFSTAGE ? "Замыкающий" : "Постановщик" }),
        c.status === "hidden" && el("span", { class: "badge badge-off", text: "Скрыт" }),
        el("a", { class: "c-date", href: "#c-" + c.id, text: when(c) }),
        c.editedAt && el("span", { class: "c-date", text: "изменён" }));
      var actions = el("p", { class: "c-actions" });
      var n = c.likeCount || 0, liked = !!myLikes[c.id];
      if (c.status !== "hidden") actions.append(el("button", { type: "button", class: "like-btn" + (liked ? " is-on" : ""), "aria-pressed": liked ? "true" : "false",
        "aria-label": liked ? "Убрать лайк" : "Поставить лайк", title: liked ? "Убрать лайк" : "Нравится", onclick: function () { toggleLike(c); } },
        el("span", { "aria-hidden": "true", text: "♥" })));
      if (n > 0) actions.append(el("button", { type: "button", class: "linkbtn like-count", "aria-expanded": openLikers[c.id] ? "true" : "false", text: likesLabel(n),
        onclick: function () { openLikers[c.id] = !openLikers[c.id]; drawList(); } }));
      if (!isReply && state.user) actions.append(el("button", { type: "button", class: "linkbtn", text: "Ответить", onclick: function () { replyTo = c; drawForm(); form.scrollIntoView({ block: "center" }); } }));
      if (state.admin) actions.append(el("button", { type: "button", class: "linkbtn", text: c.status === "hidden" ? "Показать" : "Скрыть", onclick: function () { act(toggleHidden(c)); } }));
      if (canEdit(c) && !editing[c.id]) actions.append(el("button", { type: "button", class: "linkbtn", text: "Править", onclick: function () { startEdit(c); } }));
      if (mine || state.admin) actions.append(el("button", { type: "button", class: "linkbtn", text: "Удалить", onclick: function () { if (confirm("Удалить комментарий насовсем?")) act(deleteComment(c)); } }));
      if (state.user && c.uid !== state.user.uid && c.status !== "hidden") actions.append(reportKebab(c));
      var rt = !isReply && firstTop[c.uid] === c.id && ratingBy[c.uid], rline = rt ? ratingNode(rt) : null;
      return el("article", { class: "comment" + (isReply ? " reply" : "") + (c.status === "hidden" ? " is-hidden" : "") + (justDone && justDone.cid === c.id ? " is-new" : ""), id: "c-" + c.id, tabindex: justDone && justDone.cid === c.id ? "-1" : null },
        head, editing[c.id] ? editBox(c) : el("p", { class: "c-text" }, richText(c.text, canSeek)), imgsNode(c), rline, actions, n > 0 && openLikers[c.id] ? likersBox(c) : null);
    }
    function act(p) { return p.then(function () { dropComments(); return loadComments(true); }).then(draw, function (e) { toast(errText(e)); }); }

    /* Сводка: средняя сумма крупно, пять средних полосками (четыре критерия и общее впечатление) */
    function drawSummary() {
      clear(sumBox);
      var sum = {}, cnt = {}, tsum = 0, tcnt = 0, absentN = 0, nAll = 0;
      if (agg) {
        /* итоги из одного документа rateAgg: в нём все оценки полные (пять из пяти) */
        nAll = Math.max(0, agg.n || 0);
        if (!nAll) { sumBox.hidden = true; root.classList.add("no-ratings"); return; }
        absentN = Math.max(0, agg.absent || 0);
        RATE.forEach(function (k) {
          sum[k[0]] = Math.max(0, agg[k[0]] || 0); cnt[k[0]] = nAll;
          tsum += sum[k[0]] * (k[0] === "overall" ? OVERALL_W : 1);
        });
        tcnt = nAll;
      } else {
        if (!ratings.length) { sumBox.hidden = true; root.classList.add("no-ratings"); return; }
        nAll = ratings.length;
        ratings.forEach(function (r) {
          if (r.ctx === "absent") absentN++;
          RATE.forEach(function (k) { if (r[k[0]]) { sum[k[0]] = (sum[k[0]] || 0) + r[k[0]]; cnt[k[0]] = (cnt[k[0]] || 0) + 1; } });
          var t = ratingTotal(r); if (t !== null) { tsum += t; tcnt++; }
        });
      }
      var bars = el("ul", { class: "rate-bars" });
      RATE.forEach(function (k) {
        var v = cnt[k[0]] ? sum[k[0]] / cnt[k[0]] : null;
        bars.append(el("li", { class: k[0] === "overall" ? "vibe" : null, title: k[2] ? k[1] + ": " + k[2] : k[1] },
          el("span", { class: "rate-bar-name", text: k[1] }),
          el("span", { class: "rate-bar", role: "img", "aria-label": v === null ? "нет оценок" : fmt1(v) + " из 5" }, el("i", { style: "width:" + (v === null ? 0 : Math.round(v / 5 * 100)) + "%" })),
          el("span", { class: "rate-bar-val", text: v === null ? "–" : fmt1(v) })));
      });
      sumBox.append(el("h3", { text: OFFSTAGE ? "Оценки" : "Оценки зрителей" }),
        el("div", { class: "rate-sum-grid" },
          tcnt ? el("p", { class: "rate-big" }, el("strong", { text: fmtT(tsum / tcnt) }), el("span", { text: " из " + TOTAL_MAX }),
            el("small", { text: "средняя сумма, " + plRate(tcnt) })) : el("p", { class: "rate-big" }, el("small", { text: plRate(nAll) + ", полных нет" })),
          bars),
        OFFSTAGE && absentN ? el("p", { class: "rate-ctx-note", text: "Не были на концерте: " + absentN + " из " + nAll }) : "");
      sumBox.hidden = false;
      root.classList.remove("no-ratings");
    }
    function drawSort(topCount) {
      clear(sortBar);
      sortBar.hidden = topCount < 2;
      if (topCount < 2) return;
      sortBar.append(el("span", { class: "c-sort-label", text: "Порядок:" }));
      SORTS.forEach(function (s) {
        sortBar.append(el("button", { type: "button", class: "chip", "aria-pressed": sortMode === s[0] ? "true" : "false", text: s[1],
          onclick: function () {
            sortMode = s[0];
            try { store() && store().setItem("sg:sort", sortMode); } catch (e) { }
            if (loaded && commentsDone && !fail) { drawList(); return; }
            dropComments();
            loadComments(true).then(draw);
          } }));
      });
    }
    function cmpFor(mode) {
      if (mode === "new") return function (a, b) { return ms(b) - ms(a); };
      if (mode === "top") return function (a, b) { return (b.likeCount || 0) - (a.likeCount || 0) || ms(a) - ms(b); };
      return function (a, b) { return ms(a) - ms(b); };
    }

    function drawList() {
      clear(list);
      if (!loaded) { sortBar.hidden = true; list.append(skeletonList(3, "comment")); return; }
      if (fail) {
        drawSort(2);
        var needLogin = /permission|insufficient|denied/i.test(fail);
        list.append(errorState(
          fail === "index" ? "Индекс ещё не готов. Выберите другой порядок или повторите позже." : needLogin ? "Комментарии временно недоступны: опубликуйте актуальные правила базы." : "Не удалось загрузить комментарии. Проверьте соединение и попробуйте снова.",
          function () { loadComments(true).then(draw); }));
        if (!drawList.onlineBound) {
          drawList.onlineBound = true;
          window.addEventListener("online", function () {
            if (fail) { fail = ""; loadComments(true).then(draw); }
          });
        }
        return;
      }
      var top = comments.filter(function (c) { return !c.parentId; });
      var byParent = {};
      comments.forEach(function (c) { if (c.parentId) (byParent[c.parentId] = byParent[c.parentId] || []).push(c); });
      var ids = {}; comments.forEach(function (c) { ids[c.id] = 1; });
      comments.forEach(function (c) { if (c.parentId && !ids[c.parentId]) top.push(c); }); // ответ на удалённый
      firstTop = {};
      top.slice().sort(function (a, b) { return ms(a) - ms(b); }).forEach(function (c) { if (!firstTop[c.uid]) firstTop[c.uid] = c.id; });
      top.sort(cmpFor(sortMode));
      drawSort(commentsDone ? top.length : Math.max(2, top.length));
      if (!top.length) {
        list.append(emptyState("Пока нет комментариев", "Напишите первым: что запомнилось в номере, что понравилось, кому спасибо.",
          el("button", { type: "button", class: "btn btn-s", text: state.user ? "Написать первым" : "Войти и написать", onclick: function () {
            var ta = form.querySelector("textarea");
            if (ta) { ta.focus(); form.scrollIntoView({ block: "center", behavior: "smooth" }); } else signIn();
          } }), "✎"));
        return;
      }
      top.forEach(function (c) {
        list.append(commentNode(c, false));
        (byParent[c.id] || []).forEach(function (r) { list.append(commentNode(r, true)); });
      });
      if (!commentsDone) list.append(moreBtn(function () { return loadMoreComments().then(draw); }, "Показать ещё комментарии"));
    }

    /* Итог после отправки: крупная сумма и «Спасибо», исчезает через 20 секунд */
    function thanksNode() {
      var d = justDone;
      if (!d || Date.now() - d.t > 20000) return null;
      var n = el("div", { class: "rate-thanks", role: "status" });
      if (d.rate) {
        n.append(el("p", { class: "rate-thanks-big" }, el("b", { text: d.tot !== null ? fmtT(d.tot) : "✓" }), d.tot !== null ? el("span", { text: " из " + TOTAL_MAX }) : null),
          el("p", { class: "empty-title", text: "Спасибо, оценка учтена" }),
          el("p", { class: "c-hint", text: (d.text ? "Комментарий опубликован. " : "") + "Оценку можно изменить в любой момент: откройте блок «Ваша оценка»." }));
      } else if (d.clear) {
        n.append(el("p", { class: "empty-title", text: "Оценка убрана" }), el("p", { class: "c-hint", text: d.text ? "Комментарий опубликован." : "Поставить новую можно в любой момент." }));
      } else {
        n.append(el("p", { class: "empty-title", text: "Комментарий опубликован" }));
      }
      setTimeout(function () { if (n.parentNode) n.remove(); }, Math.max(1000, 20000 - (Date.now() - d.t)));
      return n;
    }

    /* Форма: необязательные оценки (ползунки, выпадающий блок), потом комментарий */
    function drawForm() {
      clear(form);
      if (!state.ready) return;
      if (!state.user) {
        form.append(el("h2", { class: "rate-title", text: "Оценить номер" }),
          signInPrompt("Хотите оценить номер или написать комментарий?"));
        return;
      }
      var uid = state.user.uid;
      var thanks = thanksNode();
      if (thanks) form.append(thanks);
      var prev = ratingBy[uid] || null;                // уже сохранённая оценка этого человека
      var draft = {}; RATE.forEach(function (k) { if (prev && prev[k[0]]) draft[k[0]] = prev[k[0]]; });
      var cleared = false;                              // человек нажал «Убрать оценку»
      var ctxv = (prev && prev.ctx) || "";              // откуда человек знает работу направления (только вне сцены)

      var ta = el("textarea", { class: "c-input", rows: "3", maxlength: "2000", placeholder: canSeek ? "От 100 символов. Ваш комментарий. Время вида 1:23:45 станет ссылкой на этот момент записи." : "От 100 символов. Ваш комментарий", "aria-label": "Комментарий" });
      var send = el("button", { type: "submit", class: "btn", text: "Отправить" });

      /* Черновик комментария: текст хранится в браузере (не в базе) и переживает уход со страницы.
         Ключ привязан к номеру и к тому, ответ это или обычный комментарий. После отправки черновик стирается. */
      var draftKey = "sg:draft:" + JSON.stringify([uid, nid, replyTo ? replyTo.id : null]);
      (function () {
        try {
          var st = store(); if (!st) return;
          var saved = JSON.parse(st.getItem(draftKey) || "null");
          saved = saved && Date.now() - saved.t < 7 * 86400e3 ? saved.text : "";
          if (saved && !ta.value) { ta.value = saved; toast("Черновик восстановлен — текст сохранился на этом устройстве."); }
        } catch (e) { }
      })();
      var draftTimer = 0;
      function saveDraft() {
        clearTimeout(draftTimer);
        draftTimer = setTimeout(function () {
          try {
            var st = store(); if (!st) return;
            if (!fb.auth.currentUser || fb.auth.currentUser.uid !== uid) return;
            if (ta.value.trim()) st.setItem(draftKey, JSON.stringify({ t: Date.now(), text: ta.value })); else st.removeItem(draftKey);
          } catch (e) { }
        }, 400);
      }
      function clearDraft() {
        clearTimeout(draftTimer);
        try { var st = store(); if (st) st.removeItem(draftKey); } catch (e) { }
      }

      function setCount() { return Object.keys(draft).length; }
      function same() { return RATE.every(function (k) { return (draft[k[0]] || 0) === ((prev && prev[k[0]]) || 0); }) && (!OFFSTAGE || ctxv === ((prev && prev.ctx) || "")); }
      function rateChanged() { return !same(); }
      function syncSend() {
        var hasText = !!ta.value.trim(), rc = rateChanged() && setCount() > 0;
        send.textContent = hasText ? (rc ? "Отправить с оценкой" : "Отправить") : (rc ? "Сохранить оценку" : (cleared ? "Убрать оценку" : "Отправить"));
      }

      var rateBox = null, rateTitle = null;
      if (!replyTo) {
        rateTitle = el("h2", { class: "rate-title", text: "Оценить номер" });
        var sumLine = el("span", { class: "rate-state" }), totalLine = el("p", { class: "rate-total" });
        var painters = [];
        var showState = function () {
          var n = setCount(), tot = ratingTotal(draft);
          sumLine.textContent = cleared ? "оценку уберём" : prev && same() && tot !== null ? "сохранена" : n ? "выбрано " + n + " из " + RATE.length : "необязательно";
          totalLine.textContent = tot !== null ? "Сумма: " + fmtT(tot) + " из " + TOTAL_MAX + " (общее впечатление считается с множителем 2)" : "Сумма появится, когда поставите все пять оценок";
          totalLine.classList.toggle("is-full", tot !== null);
        };
        var sliderRow = function (k) {
          var out = el("span", { class: "rate-val", "aria-hidden": "true", text: "–" });
          var inp = el("input", { type: "range", class: "rate-range", min: "1", max: "5", step: "1", value: String(draft[k[0]] || 3), "aria-label": k[1] + (k[2] ? " (" + k[2] + ")" : "") + ", от 1 до 5" });
          var paint = function () {
            var v = draft[k[0]];
            inp.classList.toggle("is-unset", !v);
            inp.style.setProperty("--p", v ? ((v - 1) / 4 * 100) + "%" : "0%");
            out.textContent = v ? String(v) : "–";
            inp.setAttribute("aria-valuetext", v ? v + " из 5" : "не выбрано");
          };
          var take = function () { draft[k[0]] = Number(inp.value); cleared = false; paint(); showState(); syncSend(); };
          inp.addEventListener("input", take);
          inp.addEventListener("pointerup", take);     // нажать на среднюю тройку без сдвига тоже считается выбором
          painters.push(function () { inp.value = String(draft[k[0]] || 3); paint(); });
          paint();
          return el("div", { class: "rate-row" },
            el("div", { class: "rate-head" }, el("span", { class: "rate-name" }, k[1], k[2] ? el("small", { text: k[2] }) : null), out),
            inp, el("span", { class: "rate-ticks", "aria-hidden": "true" }, el("i", { text: "1" }), el("i", { text: "2" }), el("i", { text: "3" }), el("i", { text: "4" }), el("i", { text: "5" })));
        };
        var grpCrit = el("div", { class: "rate-grp" }), grpVibe = el("div", { class: "rate-grp rate-vibe" });
        RATE.forEach(function (k) { (k[0] === "overall" ? grpVibe : grpCrit).append(sliderRow(k)); });
        grpVibe.append(el("p", { class: "rate-feel", text: OFFSTAGE ? "Общее впечатление: ощущение от работы направления в целом. В сумме оно весит больше остальных (×2). Своими словами расскажите об этом в комментарии ниже." : "Эмоциональный отклик: что вы почувствовали? Этот пункт про ощущение от номера в целом, и в сумме он весит больше остальных (×2). Своими словами расскажите об этом в комментарии ниже." }));
        var ctxSel = null, ctxBox = null;
        if (OFFSTAGE) {
          ctxSel = el.apply(null, ["select", { class: "rate-ctx-sel", "aria-label": "Откуда вы знаете работу направления" }, el("option", { value: "", text: "Выберите…" })]
            .concat(CTX.map(function (c) { return el("option", { value: c[0], text: c[1] }); })));
          ctxSel.value = ctxv;
          ctxSel.addEventListener("change", function () { ctxv = ctxSel.value; cleared = false; showState(); syncSend(); });
          ctxBox = el("label", { class: "rate-ctx" }, el("span", { text: "Откуда вы знаете работу направления?" }), ctxSel);
        }
        var reset = el("button", { type: "button", class: "linkbtn", text: prev ? "Убрать мою оценку" : "Сбросить", onclick: function () {
          draft = {}; cleared = !!prev; ctxv = "";
          if (ctxSel) ctxSel.value = "";
          painters.forEach(function (f) { f(); });
          showState(); syncSend();
        } });
        rateBox = el("details", { class: "rate-box" },
          el("summary", null, el("span", { text: prev ? "Ваша оценка" : "Оценить" }), " ", sumLine),
          el("p", { class: "c-hint", text: "От 1 до 5, ползунком. Нужны все пять пунктов, сумма считается по ним. Если оценка не нужна, оставьте блок закрытым." }),
          OFFSTAGE && rateNote ? el("p", { class: "c-hint rate-note", text: rateNote }) : null, ctxBox,
          grpCrit, grpVibe, totalLine, el("div", { class: "c-row" }, reset));
        showState();
      }

      /* Правила — шапка самого поля комментария, а не отдельная плашка.
         Один визуальный контейнер с textarea: общий фон, рамка и разделитель. */
      /* Фото к отзыву — ссылками (файлом не загружаем): ссылки уходят в базу после сохранения текста. */
      photoInput = el("input", { type: "url", class: "c-input", placeholder: "https://… (до " + PHOTO_MAX + " ссылок)", "aria-label": "Ссылки на фото" });
      var photosField = el("label", { class: "c-photo-field" },
        el("span", { class: "c-label", text: "Фото к отзыву" }),
        photoInput,
        el("span", { class: "c-hint", text: "Вставьте ссылки на фотографии — они появятся внизу страницы в блоке «Фото зрителей»." }));

      var rules = el("div", { class: "c-rules" },
        el("div", { class: "c-rules-h" },
          el("span", { class: "c-rules-ico", "aria-hidden": "true" }),
          el("strong", { text: "Правила написания рецензий" })),
        el("ul", { class: "c-rules-list" },
          el("li", { text: "без мата" }),
          el("li", { text: "без оскорблений" }),
          el("li", { text: "без рекламы" }),
          el("li", { text: "без нейрослопа, пишите самостоятельно" }),
          el("li", { text: "содержательные — от 100 символов" })));

      ta.addEventListener("input", function () { syncSend(); saveDraft(); });
      var f = el("form", { class: "c-form", onsubmit: function (ev) {
        ev.preventDefault();
        var text = ta.value.trim(), full = setCount() === RATE.length;
        var photoList = photoUrlList();
        var badPhoto = photoList.filter(function (u) { return !/^https?:\/\/\S+$/i.test(u); })[0];
        if (badPhoto) { note(form, "Ссылка на фото должна начинаться с http:// или https://", "err"); photoInput.focus(); return; }

        if (photoList.length && !text) { note(form, "Коротко опишите, чем запомнился номер: фото прикладываются к отзыву.", "err"); ta.focus(); return; }
        if (text && text.length < COMMENT_MIN) { note(form, "Рецензия слишком короткая: нужно не меньше " + COMMENT_MIN + " символов.", "err"); ta.focus(); return; }
        if (setCount() && !full && rateChanged()) { note(form, "Оцените все пять пунктов или нажмите «Сбросить».", "err"); return; }
        if (OFFSTAGE && full && rateChanged() && !ctxv) { note(form, "Выберите, откуда вы знаете работу направления.", "err"); return; }
        var wantRate = full && rateChanged(), wantClear = cleared && !!prev && !wantRate;
        if (!text && !wantRate && !wantClear) { note(form, replyTo ? "Напишите текст ответа." : "Напишите комментарий или поставьте оценку.", "err"); return; }
        if (text) {
          var bad = findProfanity(text);
          if (bad) { note(form, "Мат не проходит: слово «" + bad + "». Уберите его и отправьте снова.", "err"); ta.focus(); return; }
        }
        /* Имя спрашиваем только здесь, когда человек уже что-то отправляет. */
        if (text && nameMissing()) { promptName(f, function () { send.click(); }); return; }
        var doneInfo = { rate: wantRate, clear: wantClear, text: !!text, tot: wantRate ? ratingTotal(draft) : null };
        var newComment = null;
        justDone = null;
        send.disabled = true;
        var buz = null;
        (text ? readUsage("d") : Promise.resolve({})).then(function (cur) {
          return (text ? readBuzz(nid) : Promise.resolve(null)).then(function (b0) { buz = b0; return cur; });
        }).then(function (cur) {
          var rref = fdoc("ratings/" + nid + "_" + uid), aref = fdoc("rateAgg/" + nid);
          /* Перед сохранением оценки читаем её прежнюю версию и сводку номера: итоги меняются на разницу (старая → новая) */
          var pre = (wantRate || wantClear) ? Promise.all([
            fb.f.getDoc(rref).then(function (s) { return s.exists() ? s.data() : null; }, function () { return undefined; }),
            fb.f.getDoc(aref).then(function (s) { return s.exists() ? s.data() : null; }, function () { return undefined; })
          ]).then(function (pv) {
            // сводки нет: создать её можно, только если у номера вообще нет других оценок (иначе итоги стали бы неполными, их соберёт пересчёт)
            if (pv[1] === null && wantRate && pv[0] === null) {
              return fb.f.getDocs(fb.f.query(fcol("ratings"), fb.f.where("numberId", "==", nid), fb.f.limit(1))).then(function (s) { pv[2] = s.empty; return pv; }, function () { pv[2] = false; return pv; });
            }
            return pv;
          }) : Promise.resolve([null, null]);
          return pre.then(function (pv) {
            var oldR = pv[0], aggDoc = pv[1], canCreateAgg = !!pv[2];
            /* Данные комментария собираются заново перед каждой попыткой: имя и страница автора могли устареть */
            var prepare = function (cur) {
              var data = { cdata: null, cref: null };
              if (!text) return data;
              var n = (cur.comments || 0) + 1;
              if (n > LIM.comments) throw new Error("Лимит: " + LIM.comments + " комментариев в день. Следующий можно оставить завтра.");
              /* номер комментария за день входит в его ключ: так правила базы не дают обойти лимит */
              data.cref = fdoc("comments/" + dayStamp() + "_" + uid + "_" + n);
              var cdata = { likeCount: 0, numberId: nid, uid: uid, authorName: myName(), text: text, createdAt: fb.f.serverTimestamp(), status: "visible" };
              if (replyTo) cdata.parentId = replyTo.id;
              if (photoList.length) cdata.photos = photoList;
              var pid = myPersonForComment();
              if (pid) cdata.authorPersonId = pid;
              data.cdata = cdata;
              return data;
            };
            /* Один пакет: комментарий, оценка и сводка вместе. withCtx — с пометкой «откуда знаю работу» (для направлений вне сцены) */
            var go = function (cur, data, withCtx, withBuzz, withAgg) {
              var b = fb.f.writeBatch(fb.db), cref = data.cref, cdata = data.cdata;
              if (text) {
                b.set(cref, cdata); bumpUsage(b, "d", cur, "comments");
                if (withBuzz) buzzSet(b, nid, buz, 1, Date.now(), cref.path.split("/").pop());
              }
              var rd = null;
              if (wantRate) {
                rd = { numberId: nid, uid: uid, updatedAt: fb.f.serverTimestamp() };
                RATE.forEach(function (k) { rd[k[0]] = draft[k[0]]; });
                if (withCtx && OFFSTAGE && ctxv) rd.ctx = ctxv;
                b.set(rref, rd);
              } else if (wantClear) b.delete(rref);
              if (withAgg && (wantRate || wantClear)) aggWrite(b, rd, oldR, aggDoc, canCreateAgg, aref, nid + "_" + uid);
              return b.commit();
            };
            var run = function (cur, data, withCtx, withBuzz, withAgg) {
              return go(cur, data, withCtx, withBuzz, withAgg).catch(function (e) {
                /* пока правила базы не обновлены, сводка оценок, счётчик обсуждаемого и поле ctx отклоняются: сохраняем без них */
                if (isDenied(e) && withAgg) return run(cur, data, withCtx, withBuzz, false);
                if (isDenied(e) && withBuzz && text) return run(cur, data, withCtx, false, false);
                if (isDenied(e) && withCtx && wantRate && OFFSTAGE) return run(cur, data, false, false, false);
                throw e;
              });
            };
            /* Правила проверяют имя и подтверждённую страницу автора по базе. В памяти браузера они могут быть
               устаревшими (например, старая заявка после переименования страницы), поэтому при отказе перечитываем
               профиль, заявки и лимиты и пробуем ещё раз. Последняя попытка — без привязки к странице автора:
               лучше опубликовать текст, чем не опубликовать его вовсе. */
            var attempt = function (cur, step) {
              var data;
              try { data = prepare(cur); } catch (e) { return Promise.reject(e); }
              var ok = function () { return data; };
              return run(cur, data, true, true, true).then(ok, function (e) {
                if (!text || !isDenied(e) || !state.user) throw e;
                if (step === 0) {
                  return loadMe(state.user, true)
                    .then(function () { return readUsage("d"); })
                    .then(function (cur2) { return attempt(cur2, 1); });
                }
                if (step === 1 && data.cdata.authorPersonId) {
                  delete data.cdata.authorPersonId;
                  return run(cur, data, true, true, true).then(ok);
                }
                throw e;
              });
            };
            return attempt(cur, 0).then(function (data) {
              if (data.cdata) {
                newComment = data.cdata;
                newComment.id = data.cref.path.split("/").pop();
              }

            });
          });
        }).then(function () {
          clearDraft();
          replyTo = null;
          justDone = { k: 1, t: Date.now(), rate: doneInfo.rate, clear: doneInfo.clear, text: doneInfo.text, tot: doneInfo.tot, cid: newComment ? newComment.id : "" };
          dropComments();
          drawPhotos();
          return loadComments(true).then(function () {
            if (newComment && !comments.some(function (c) { return c.id === newComment.id; })) comments.push(newComment);
          });
        }).then(draw, function (e) {
          send.disabled = false;
          if (text && isDenied(e) && nameMissing()) {
            note(form, "Укажите имя — без него сервер не принимает комментарий.", "err");
            promptName(f, function () { send.click(); });
            return;
          }
          note(form, errText(e), "err");
        });
      } },
        replyTo && el("p", { class: "c-replyto" }, "Ответ для " + replyTo.authorName + " ",
          el("button", { type: "button", class: "linkbtn", text: "отменить", onclick: function () { replyTo = null; drawForm(); } })),
        rateTitle, rateBox, el("div", { class: "c-compose" }, rules, ta),
        photosField,
        el("div", { class: "c-row" }, send,
          el("span", { class: "c-hint", text: "От 100 символов. Не больше " + LIM.comments + " комментариев в день." })));
      form.append(f);
      syncSend();
      note(form, "");
    }

    /* слово постановщика */
    function loadNote(fresh) {
      return cached("note:" + nid, TTL.note, fresh, function () {
        return fb.f.getDoc(fdoc("notes/" + nid)).then(function (s) { return s.exists() ? s.data() : null; });
      }).then(function (v) { noteData = v; }, function () { noteData = null; });
    }
    function drawNote() {
      if (!noteBox) return;
      clear(noteBox);
      var pid = myDirectorPerson();
      var editorPid = pid || (state.admin ? directors[0] : null);
      if (noteData && noteData.text) {
        noteBox.append(el("h2", { text: OFFSTAGE ? "Слово замыкающего" : "Слово постановщика" }), el("p", { class: "c-text" }, richText(noteData.text, canSeek)));
      }
      if (editorPid) {
        var ta = el("textarea", { class: "c-input", rows: "4", maxlength: "3000", placeholder: "Что вы хотите сказать о номере: замысел, благодарности, важные моменты (время вида 1:23:45 станет ссылкой)", "aria-label": OFFSTAGE ? "Слово замыкающего" : "Слово постановщика" });
        ta.value = noteData ? noteData.text : "";
        var box = el("details", { class: "edit-box" }, el("summary", { text: noteData ? (OFFSTAGE ? "Изменить слово замыкающего" : "Изменить слово постановщика") : (OFFSTAGE ? "Добавить слово замыкающего" : "Добавить слово постановщика") }),
          ta, el("div", { class: "c-row" },
            el("button", { type: "button", class: "btn", text: "Сохранить", onclick: function () {
              var t = ta.value.trim();
              var p = t ? fb.f.setDoc(fdoc("notes/" + nid), { text: t, personId: editorPid, updatedAt: fb.f.serverTimestamp() }) : fb.f.deleteDoc(fdoc("notes/" + nid));
              p.then(function () { cdrop("note:" + nid); return loadNote(true); }).then(function () { drawNote(); drawMoments(); }, function (e) { note(box, errText(e), "err"); });
            } })));
        noteBox.append(box);
      }
      noteBox.hidden = !noteBox.firstChild;
    }

    function revealNewComment() {
      var cid = justDone && justDone.cid;
      if (!cid) return;
      justDone.cid = "";
      setTimeout(function () {
        var n = document.getElementById("c-" + cid);
        if (!n) return;
        try { history.replaceState(null, "", location.pathname + location.search + "#c-" + cid); } catch (e) { }
        n.scrollIntoView({ block: "center", behavior: "smooth" });
        try { n.focus({ preventScroll: true }); } catch (e) { n.focus(); }
      }, 0);
    }
    function draw() { drawSummary(); drawMoments(); drawList(); drawForm(); drawNote(); drawPhotos(); revealNewComment(); }
    /* Комментарии, оценки и мои лайки читаются из базы только когда блок почти виден на экране (или в него нажали):
       тот, кто просто смотрит видео и уходит, не тратит ни одного чтения. Слово постановщика стоит рядом с видео, его читаем сразу. */
    var armed = false, armCb = null, armObs = null;
    function arm() {
      if (armed) return;
      armed = true;
      if (armObs) { armObs.disconnect(); armObs = null; }
      root.removeEventListener("focusin", arm); root.removeEventListener("pointerdown", arm);
      var cb = armCb; armCb = null;
      if (cb) cb();
    }
    function whenNear(cb) {
      if (armed) return cb();
      armCb = cb;
      if (armObs) return;
      if (!("IntersectionObserver" in window)) return arm();
      armObs = new IntersectionObserver(function (es) { if (es.some(function (e) { return e.isIntersecting; })) arm(); }, { rootMargin: "600px 0px" });
      armObs.observe(root);
      root.addEventListener("focusin", arm); root.addEventListener("pointerdown", arm);
    }
    views.push(function () {
      loaded = false; replyTo = null; draw();
      loadNote().then(function () { drawNote(); drawMoments(); });
      whenNear(function () { loadComments().then(draw); });
    });
    catalogInfo().then(function () { draw(); });   // имена на страницах людей нужны для подписи «ник (имя)»
  }

  /* ------------------------------------------------------------ страница человека */
  function initPerson() {
    var box = document.getElementById("claim");
    if (!box) return;
    var pid = box.dataset.person, pname = box.dataset.name, isDirector = box.dataset.director === "1";
    var claim = null, profile = null, profileLoaded = false;
    var aboutEl = document.getElementById("p-about"), linkEl = document.getElementById("p-link"), avatarEl = document.getElementById("p-avatar");

    function approved() { return !!(claim && claim.status === "approved"); }
    function loadPublic(fresh) {
      fresh = fresh === true;
      return Promise.all([
        fb.f.getDocFromServer(fdoc("claims/" + pid)).then(function (s) { return s.exists() ? s.data() : null; })
          .then(function (v) { claim = v; }, function () { claim = null; }),
        profileCached(pid, fresh).then(function (v) { profile = v; }, function () { profile = null; })
      ]).then(function () {
        if (!approved()) return;
        // фото владельца: подтягиваем на страницу; фото аккаунта — главное, фото профиля запасное
        return loadAvatars([claim.uid]).then(function () {
          if (mine()) return ownProfile(pid).then(function (p) { profile = p; });
        }).catch(function () { });
      }).then(function () { profileLoaded = true; });
    }
    function reloadPublic() { cdrop("pub:"); return loadPublic(true); }
    function applyProfile() {
      var h1 = document.getElementById("p-name");
      if (h1) {
        var nk = approved() ? nicks[claim.uid] : "";
        h1.textContent = nk && nrm(nk) !== nrm(pname) ? nk + " (" + pname + ")" : pname;
      }
      if (profile && profile.bio && aboutEl) { aboutEl.textContent = profile.bio; aboutEl.hidden = false; }
      if (profile && profile.link && linkEl) {
        var pl = String(profile.link || "");
        if (/^https?:\/\//i.test(pl)) {
          clear(linkEl).append(el("a", { href: pl, rel: "noopener ugc", text: pl.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "") }));
        } else {
          /* ссылка с другой схемой (javascript:, data: …) — только текстом, без клика */
          clear(linkEl).append(el("span", { text: pl }));
        }
        linkEl.hidden = false;
      }
      /* фото одно: страница хранит крупную копию (profiles.avatar), аккаунт — маленькую.
         Если копии ещё нет, показываем фото аккаунта; старое фото владелец заменяет при заходе. */
      var av = (profile && profile.avatar) || (approved() && (avatarsBig[claim.uid] || avatars[claim.uid])) || "";
      if (avatarEl) { if (av) { avatarEl.src = av; avatarEl.hidden = false; } else avatarEl.hidden = true; }
      var socEl = document.getElementById("p-social");
      if (socEl) {
        clear(socEl);
        var row = approved() ? socialRow(userLinks[claim.uid]) : null;
        if (row) socEl.append(row);
        socEl.hidden = !row;
      }
      var commEl = document.getElementById("p-st-comm");
      if (commEl) {
        if (!approved()) commEl.hidden = true;
        else commentCount(claim.uid).then(function (n) {
          clear(commEl).append(el("b", { text: String(n) }), " " + plural(n, "комментарий", "комментария", "комментариев"));
          commEl.hidden = false;
        }, function () { });
      }
    }

    function mine() { return !!(state.user && claim && claim.uid === state.user.uid && claim.status === "approved"); }
    function claimPerson() {
      var u = state.user;
      return submitClaim(pid, "").then(reloadPublic).then(draw, function (e) {
          note(box, e && e.code === "permission-denied"
            ? "Не удалось подать заявку. Проверьте свои заявки или обратитесь к администратору."
            : errText(e), "err");
        });
    }

    function draw() {
      clear(box);
      if (!state.ready || !profileLoaded) return;
      applyProfile();
      box.hidden = false;
      var u = state.user;
      var tabsHost = document.getElementById("p-tabs");
      if (tabsHost) { if (approved()) mountTabs(tabsHost, { uid: claim.uid, name: pname, self: mine() }); else unmountTabs(tabsHost); }
      if (approved()) box.append(el("p", { class: "c-hint", text: "Страница подтверждена владельцем." }));
      if (!u) {
        if (!claim) box.append(signInPrompt("Это ваша страница?", "Войдите, чтобы вести эту страницу: добавить фото и ссылки, писать комментарии под своим именем. Заявку проверит администратор."));
      } else if (!claim) {
        box.append(el("button", { type: "button", class: "btn", text: "Это моя страница", onclick: claimPerson }),
          el("p", { class: "c-hint", text: "Заявку проверит и подтвердит администратор." }));
      } else if (claim.uid === u.uid && claim.status === "pending") {
        box.append(el("p", { class: "msg", text: "Заявка отправлена. Администратор подтвердит её, и здесь появится редактирование." }),
          el("button", { type: "button", class: "linkbtn", text: "Отозвать заявку", onclick: function () { fb.f.deleteDoc(fdoc("claims/" + pid)).then(function () { return loadMe(u, true); }).then(reloadPublic).then(draw); } }));
      }
      if (mine()) {
        box.append(el("div", { class: "c-row" }, shareButton(pid, pname),
            el("a", { class: "btn btn-s btn-ghost", href: ROOT + "settings/", text: "Настройки профиля" })),
          el("button", { type: "button", class: "linkbtn", text: "Отказаться от страницы", onclick: function () { if (confirm("Отвязать аккаунт от этой страницы?")) fb.f.deleteDoc(fdoc("claims/" + pid)).then(function () { return loadMe(u, true); }).then(reloadPublic).then(draw); } }));
      }
      if (state.admin) {
        var adm = el("div", { class: "admin-box" }, el("p", { class: "c-hint", text: claim ? "Аккаунт: " + claim.name + ", статус: " + (claim.status === "approved" ? "подтверждён" : "ждёт подтверждения") : "Страницу пока никто не занял." }));
        if (claim && claim.status === "pending") adm.append(el("button", { type: "button", class: "btn", text: "Подтвердить", onclick: function () { approveClaim(pid, claim.uid).then(reloadPublic).then(draw, function (e) { toast(errText(e)); }); } }));
        if (claim) adm.append(el("button", { type: "button", class: "linkbtn", text: "Отозвать доступ", onclick: function () { if (confirm("Отозвать доступ у «" + claim.name + "»?")) fb.f.deleteDoc(fdoc("claims/" + pid)).then(reloadPublic).then(draw); } }));
        if (!mine()) adm.append(el("details", { class: "edit-box" }, el("summary", { text: "Править страницу как администратор" }),
          profileEditor(pid, profile, aboutEl ? aboutEl.textContent.trim() : "", false, function () { reloadPublic().then(draw); })));
        box.append(adm);
      }
    }
    views.push(function () { draw(); loadPublic().then(draw); });
  }

  /* ------------------------------------------------------------ вкладки профиля
     Номера (у людей со страницей), комментарии с оценками внутри, все оценки, плейлисты.
     Данные читаются лениво: вкладка загружается, когда её открыли. */
  var catP = null;
  function catalogInfo() {
    if (!catP) catP = Promise.all([
      fetch(ROOT + "catalog.json").then(function (r) { return r.json(); }).catch(function () { return {}; }),
      fetch(ROOT + "rate.json").then(function (r) { return r.json(); }).catch(function () { return {}; })
    ]).then(function (r) {
      var titles = {}; ((r[0] && r[0].numbers) || []).forEach(function (n) { titles[n.id] = n.title; });
      ((r[0] && r[0].people) || []).forEach(function (p) { peopleNames[p.id] = p.name; });
      return { titles: titles, rate: r[1] || {}, numbers: (r[0] && r[0].numbers) || [], people: (r[0] && r[0].people) || [] };
    });
    return catP;
  }
  /* Обложка номера, как на главной (card.webp), с отложенной загрузкой */
  function numCover(id) {
    var img = el("img", { src: ROOT + "img/" + encodeURIComponent(id) + "/card.webp", alt: "", width: "640", height: "480", loading: "lazy", decoding: "async" });
    img.addEventListener("error", function () { img.style.visibility = "hidden"; });
    return el("a", { class: "pcard-cover", href: ROOT + "n/" + encodeURIComponent(id) + "/", tabindex: "-1", "aria-hidden": "true" }, img);
  }
  function pcard(id, body) { return el("article", { class: "comment user-comment pcard" }, numCover(id), el.apply(null, ["div", { class: "pcard-body" }].concat(body))); }
  /* Маленькое превью номера для строк списков; битая обложка убирает себя, чтобы не оставлять пустую рамку */
  function numThumb(id) {
    var img = el("img", { src: ROOT + "img/" + encodeURIComponent(id) + "/card.webp", alt: "", width: "640", height: "480", loading: "lazy", decoding: "async" });
    var a = el("a", { class: "pl-thumb", href: ROOT + "n/" + encodeURIComponent(id) + "/", tabindex: "-1", "aria-hidden": "true" }, img);
    img.addEventListener("error", function () { a.remove(); });
    return a;
  }
  /* Стопка обложек плейлиста: до max штук, остальные — счётчиком «+N» */
  function plStack(ids, max) {
    ids = ids || []; max = max || 3;
    if (!ids.length) return null;
    var stack = el("span", { class: "pl-stack", "aria-hidden": "true" });
    ids.slice(0, max).forEach(function (id) {
      var img = el("img", { src: ROOT + "img/" + encodeURIComponent(id) + "/card.webp", alt: "", width: "640", height: "480", loading: "lazy", decoding: "async" });
      img.addEventListener("error", function () { img.remove(); });
      stack.append(img);
    });
    if (ids.length > max) stack.append(el("span", { class: "pl-more", text: "+" + (ids.length - max) }));
    return stack;
  }
  /* Обложка плейлиста крупным планом: первая обложка, сзади «листы», если номеров несколько */
  function plDeck(ids) {
    ids = ids || [];
    var deck = el("span", { class: "pl-deck" + (ids.length > 2 ? " lot" : ids.length > 1 ? " many" : ""), "aria-hidden": "true" });
    if (!ids.length) return deck;
    var img = el("img", { src: ROOT + "img/" + encodeURIComponent(ids[0]) + "/card.webp", alt: "", width: "640", height: "480", loading: "lazy", decoding: "async" });
    img.addEventListener("error", function () { img.remove(); deck.classList.add("is-empty"); });
    deck.append(img, el("span", { class: "pl-count", text: String(ids.length) }));
    return deck;
  }
  function numLink(info, id, cls) { return el("a", { class: cls || null, href: ROOT + "n/" + encodeURIComponent(id) + "/", text: info.titles[id] || "Номер" }); }
  function tsMs(t) { return t && t.toMillis ? t.toMillis() : 0; }
  function tsText(t) {
    return t && t.toDate ? t.toDate().toLocaleString("ru-RU", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
  }
  function critOf(info, nid) { var r = info.rate[nid]; return r && r.k && r.k.length === 5 ? r.k : RATE_DEFAULT; }
  var USER_PAGE = 5;
  function mapComment(d) {
    var x = d.data();
    return { id: d.id, numberId: x.numberId, text: x.text, authorName: x.authorName, createdAt: x.createdAt, likeCount: x.likeCount || 0, parentId: x.parentId || "", photos: Array.isArray(x.photos) ? x.photos : [] };
  }
  function mapRating(d) {
    var x = d.data(), o = { numberId: x.numberId, updatedAt: x.updatedAt };
    if (x.ctx) o.ctx = x.ctx;
    RATE_DEFAULT.forEach(function (k) { if (typeof x[k[0]] === "number") o[k[0]] = x[k[0]]; });
    return o;
  }
  // Сохраняем наносекунды и ID отдельно: округление времени теряет соседние документы.
  function orderedPage(q, field, dir, top, cursor, limit, mapFn) {
    var f = fb.f;
    q = f.query(q, f.orderBy(field, dir), f.orderBy(f.documentId(), dir), f.limit(limit));
    if (cursor) {
      var time = new f.Timestamp(cursor.sec, cursor.ns);
      q = f.query(q, top ? f.startAfter(cursor.likes, time, cursor.id) : f.startAfter(time, cursor.id));
    }
    return f.getDocs(q).then(function (s) {
      var last = s.docs[s.docs.length - 1], next = null;
      if (last) {
        var t = last.get(field);
        if (t) next = { sec: t.seconds, ns: t.nanoseconds, id: last.id, likes: last.get("likeCount") || 0 };
      }
      return { list: s.docs.map(mapFn), cursor: next, all: !next };
    });
  }
  function fetchUserPage(col, uid, extraWhere, orderField, mapFn, limit, cursor) {
    var f = fb.f, q = f.query(fcol(col), f.where("uid", "==", uid));
    extraWhere.forEach(function (a) { q = f.query(q, f.where(a[0], a[1], a[2])); });
    return orderedPage(q, orderField, "desc", false, cursor, limit, mapFn);
  }
  function loadUserComments(uid, fresh) {
    return cached("user:comments4:" + uid, TTL.userPage, fresh === true, function () {
      return fetchUserPage("comments", uid, [["status", "==", "visible"]], "createdAt", mapComment, USER_PAGE, 0);
    });
  }
  function loadUserCommentsMore(uid, afterCursor) {
    return fetchUserPage("comments", uid, [["status", "==", "visible"]], "createdAt", mapComment, USER_PAGE, afterCursor);
  }
  function loadUserRatings(uid, fresh) {
    return cached("user:ratings:" + uid, TTL.userPage, fresh === true, function () {
      return fb.f.getDocs(fb.f.query(fcol("ratings"), fb.f.where("uid", "==", uid), fb.f.limit(300))).then(function (s) { return s.docs.map(mapRating); });
    });
  }
  function loadUserRatingsFirst(uid, fresh) {
    return cached("user:ratingspage4:" + uid, TTL.userPage, fresh === true, function () {
      return fetchUserPage("ratings", uid, [], "updatedAt", mapRating, USER_PAGE, 0);
    });
  }
  function loadUserRatingsMore(uid, afterCursor) {
    return fetchUserPage("ratings", uid, [], "updatedAt", mapRating, USER_PAGE, afterCursor);
  }
  function plCollection(hidden) { return hidden ? "privatePlaylists" : "playlists"; }
  function plRef(p) { return fdoc(plCollection(p.hidden) + "/" + p.id); }
  function loadUserPlaylists(uid, includePrivate) {
    // Не сохраняем в localStorage ни закрытые списки, ни устаревшие публичные копии.
    function read(hidden) {
      var q = fb.f.query(fcol(plCollection(hidden)), fb.f.where("uid", "==", uid), fb.f.limit(PL_MAX));
      return fb.f.getDocsFromServer(q).then(function (s) {
        return s.docs.map(function (d) {
          var x = d.data();
          return {id:d.id, hidden:hidden, name:x.name, numberIds:x.numberIds || [], createdAt:x.createdAt};
        });
      });
    }
    if (!includePrivate || !mine(uid)) return read(false);
    return Promise.all([read(false), read(true)]).then(function (parts) {
      return mine(uid) ? parts[0].concat(parts[1]) : [];
    });
  }
  function dropPlaylists() { cdrop("user:pl:"); }
  function privacyField(input) {
    return el("label", {class:"set-check"}, input, el("span", {text:"Виден только мне"}));
  }
  function switchVisibility(p, uid) {
    var from = plRef(p), to = plRef({id:p.id, hidden:!p.hidden});
    return fb.f.runTransaction(fb.db, async function (tx) {
      var snap = await tx.get(from);
      if (!mine(uid) || !snap.exists() || snap.data().uid !== uid) throw new Error("Список недоступен.");
      tx.set(to, Object.assign({}, snap.data(), {updatedAt:fb.f.serverTimestamp()}));
      tx.delete(from);
    }).then(dropPlaylists);
  }
  var PL_MAX = 30, PL_ITEMS = 200;
  function plCreate(name, ids, hidden) {
    ids = ids || [];
    var data = {
      uid: state.user.uid, ownerName: state.user.displayName || "Без имени", name: name, numberIds: ids,
      createdAt: fb.f.serverTimestamp(), updatedAt: fb.f.serverTimestamp()
    };
    if (!ids.length) return fb.f.addDoc(fcol(plCollection(hidden)), data).then(function (r) { dropPlaylists(); return r; });
    /* Создание сразу с номером — это тоже добавление: тот же дневной лимит, что и у plAddNumber */
    return readUsage("d").then(function (cur) {
      if ((cur.plAdds || 0) + ids.length > LIM.plAdds) throw new Error("Лимит: " + LIM.plAdds + " добавлений в плейлисты в день. Продолжить можно завтра.");
      var b = fb.f.writeBatch(fb.db), ref = fb.f.doc(fcol(plCollection(hidden)));
      b.set(ref, data);
      bumpUsage(b, "d", cur, "plAdds");
      return b.commit().then(function () { dropPlaylists(); return ref; });
    });
  }
  function plSetItems(p, ids) {
    return fb.f.updateDoc(plRef(p), { numberIds: ids, updatedAt: fb.f.serverTimestamp() }).then(function () { dropPlaylists(); p.numberIds = ids; });
  }
  /* Добавление номера в плейлист — с дневным лимитом, как у лайков: счётчик usage растёт в том же пакете */
  function plAddNumber(p, ids) {
    return readUsage("d").then(function (cur) {
      if ((cur.plAdds || 0) + 1 > LIM.plAdds) throw new Error("Лимит: " + LIM.plAdds + " добавлений в плейлисты в день. Продолжить можно завтра.");
      var b = fb.f.writeBatch(fb.db);
      b.update(plRef(p), { numberIds: ids, updatedAt: fb.f.serverTimestamp() });
      bumpUsage(b, "d", cur, "plAdds");
      return b.commit();
    }).then(function () { dropPlaylists(); p.numberIds = ids; });
  }
  function plNameError(v) {
    v = (v || "").trim();
    if (!v) return "Введите название плейлиста.";
    if (norm(v) === "смотреть позже") return "Это название занято личным плейлистом.";
    var bad = findProfanity(v);
    return bad ? "Мат не проходит: слово «" + bad + "»." : "";
  }

  /* «Показать ещё» создаётся общим moreBtn() выше: одинаковый вид, состояние загрузки и aria-label. */
  /* Выборка по владельцу охватывает и старые лайки, которых может ещё не быть в likesByUser.
     Тексты читаем постранично, только для видимых комментариев. */
  function panelLikedComments(panel, uid, info) {
    var f = fb.f, ids = [], offset = 0, list = [];
    function loadMore() {
      if (offset >= ids.length) { draw(); return Promise.resolve(); }
      var page = ids.slice(offset, offset + USER_PAGE);
      return f.getDocs(f.query(fcol("comments"), f.where("status", "==", "visible"),
        f.where(f.documentId(), "in", page))).then(function (snapshot) {
        var visible = new Map(snapshot.docs.map(function (d) { return [d.id, mapComment(d)]; }));
        offset += page.length;
        page.forEach(function (id) { if (visible.has(id)) list.push(visible.get(id)); });
        if (!visible.size && offset < ids.length) return loadMore();
        draw();
      });
    }
    function draw() {
      clear(panel);
      if (!list.length) {
        panel.append(emptyState("Пока нет понравившихся комментариев",
          "Здесь появятся комментарии, которым вы поставите лайк.", null, "♡"));
        return;
      }
      var ul = el("div", { class: "c-list" });
      list.forEach(function (c) {
        var href = ROOT + "n/" + encodeURIComponent(c.numberId) + "/#c-" + encodeURIComponent(c.id);
        ul.append(pcard(c.numberId, [
          el("p", { class: "c-head" }, numLink(info, c.numberId),
            el("b", { text: c.authorName || "Зритель" }),
            el("a", { class: "c-date", href: href, text: tsText(c.createdAt) || "К комментарию" })),
          el("p", { class: "c-text", text: c.text })]));
      });
      panel.append(ul);
      if (offset < ids.length) panel.append(moreBtn(loadMore, "Показать ещё понравившиеся комментарии"));
    }
    return f.getDocs(f.query(fcol("likes"), f.where("uid", "==", uid))).then(function (snapshot) {
      ids = snapshot.docs.map(function (d) { return d.data(); })
        .sort(function (a,b) { return tsMs(b.createdAt) - tsMs(a.createdAt); })
        .map(function (item) { return item.commentId; })
        .filter(function (id) { return typeof id === "string" && id && !id.includes("/"); });
      return loadMore();
    });
  }

  function panelComments(panel, uid, info, self) {
    if (!self) return panelWrittenComments(panel, uid, info, false);
    var bar = el("div", { class: "comment-views", role: "group", "aria-label": "Вид комментариев" });
    var views = [
      { label: "Мои", load: function (target) { return panelWrittenComments(target, uid, info, true); } },
      { label: "Понравившиеся", load: function (target) { return panelLikedComments(target, uid, info); } }
    ];
    function show(view) {
      views.forEach(function (item) {
        item.button.setAttribute("aria-pressed", String(item === view));
        item.body.hidden = item !== view;
      });
      if (view.loaded) return;
      view.loaded = true;
      clear(view.body).append(skeletonList(3, "row"));
      return view.load(view.body).catch(function (e) {
        view.loaded = false;
        clear(view.body).append(errorState(errText(e), function () { show(view); }));
      });
    }
    clear(panel).append(bar);
    views.forEach(function (item) {
      item.button = el("button", { class: "chip", type: "button", text: item.label, onclick: function () { show(item); } });
      item.body = el("div", { hidden: true });
      bar.append(item.button);
      panel.append(item.body);
    });
    return show(views[0]);
  }
  function panelWrittenComments(panel, uid, info, self) {
    var all = [], rbn = {}, cursor = 0, done = false, loadErr = "";
    function loadMore() {
      return loadUserCommentsMore(uid, cursor).then(function (p) {
        var list2 = p.list || [];
        loadErr = "";
        if (list2.length) { all = all.concat(list2); cursor = p.cursor || 0; done = p.all || list2.length < USER_PAGE; }
        else done = true;
        draw();
      }, function (e) { loadErr = errText(e); draw(); });
    }
    function draw() {
      var list = all.slice().sort(function (a, b) { return tsMs(b.createdAt) - tsMs(a.createdAt); });
      var first = {};   // оценка под самым первым комментарием человека к номеру
      list.slice().sort(function (a, b) { return tsMs(a.createdAt) - tsMs(b.createdAt); }).forEach(function (c) { if (!c.parentId && !first[c.numberId]) first[c.numberId] = c.id; });
      clear(panel);
      if (!list.length) {
        panel.append(self
          ? emptyState("Вы пока ничего не писали", "Откройте номер и напишите первый комментарий.", el("a", { class: "btn btn-s", href: ROOT || "./", text: "Выбрать номер" }), "✎")
          : emptyState("Комментариев пока нет", "Когда человек напишет о номерах, комментарии появятся здесь.", el("a", { class: "btn btn-s", href: ROOT || "./", text: "Выбрать номер" }), "✎"));
        return;
      }
      panel.append(el("p", { class: "c-hint", text: "Порядок: сначала новые." }));
      var ul = el("div", { class: "c-list" });
      list.forEach(function (c) {
        var rt = first[c.numberId] === c.id && rbn[c.numberId];
        ul.append(pcard(c.numberId, [
          el("p", { class: "c-head" }, numLink(info, c.numberId),
            el("a", { class: "c-date", href: ROOT + "n/" + encodeURIComponent(c.numberId) + "/#c-" + c.id, text: tsText(c.createdAt) }),
            c.likeCount ? el("span", { class: "c-date", text: "♥ " + c.likeCount }) : null),
          el("p", { class: "c-text", text: c.text }),
          rt ? ratingNode(rt, critOf(info, c.numberId)) : null]));
      });
      panel.append(ul);
      if (loadErr) panel.append(errorState(loadErr, function () { loadErr = ""; loadMore(); }));
      else if (!done) panel.append(moreBtn(loadMore, "Показать ещё комментарии"));
    }
    return Promise.all([loadUserComments(uid), loadUserRatings(uid).catch(function () { return []; })]).then(function (r) {
      var p = r[0]; all = p.list || []; cursor = p.cursor || 0; done = p.all || all.length < USER_PAGE;
      (r[1] || []).forEach(function (x) { rbn[x.numberId] = x; });
      draw();
    });
  }
  function panelRatings(panel, uid, info, self) {
    var all = [], cursor = 0, done = false, loadErr = "";
    function loadMore() {
      return loadUserRatingsMore(uid, cursor).then(function (p) {
        var list2 = p.list || [];
        loadErr = "";
        if (list2.length) { all = all.concat(list2); cursor = p.cursor || 0; done = p.all || list2.length < USER_PAGE; }
        else done = true;
        draw();
      }, function (e) { loadErr = errText(e); draw(); });
    }
    function reloadFirst() {
      loadErr = "";
      clear(panel).append(loadingState("Загружаем оценки…"));
      return loadUserRatingsFirst(uid, true).then(function (p) {
        all = p.list || []; cursor = p.cursor || 0; done = p.all || all.length < USER_PAGE;
        draw();
      }, function (e) { loadErr = errText(e); draw(); });
    }
    function draw() {
      var list = all.slice().sort(function (a, b) { return tsMs(b.updatedAt) - tsMs(a.updatedAt); });
      clear(panel);
      if (loadErr && !all.length) { panel.append(errorState("Оценки не загрузились: " + loadErr, reloadFirst)); return; }
      if (!list.length && !loadErr) {
        panel.append(self
          ? emptyState("Вы пока ничего не оценили", "Откройте номер и нажмите «Оценить».", el("a", { class: "btn btn-s", href: ROOT || "./", text: "Выбрать номер" }), "☆")
          : emptyState("Оценок пока нет", "Когда человек оценит номера, они появятся здесь.", el("a", { class: "btn btn-s", href: ROOT || "./", text: "Выбрать номер" }), "☆"));
        return;
      }
      panel.append(el("p", { class: "c-hint", text: "Порядок: сначала новые." }));
      var ul = el("div", { class: "c-list" });
      list.forEach(function (x) {
        ul.append(pcard(x.numberId, [
          el("p", { class: "c-head" }, numLink(info, x.numberId), el("span", { class: "c-date", text: tsText(x.updatedAt) })),
          ratingNode(x, critOf(info, x.numberId))]));
      });
      panel.append(ul);
      if (loadErr) panel.append(errorState(loadErr, function () { loadErr = ""; return all.length ? loadMore() : reloadFirst(); }));
      else if (!done) panel.append(moreBtn(loadMore, "Показать ещё оценки"));
    }
    loadUserRatingsFirst(uid).then(function (p) {
      all = p.list || []; cursor = p.cursor || 0; done = p.all || all.length < USER_PAGE;
      draw();
    }, function (e) { loadErr = errText(e); draw(); });
  }
  function dateShort(ts) {
    try {
      var d = ts && ts.toDate ? ts.toDate() : (ts ? new Date(ts) : null);
      if (!d || isNaN(d.getTime())) return "";
      var p = function (n) { return (n < 10 ? "0" : "") + n; };
      return p(d.getDate()) + "." + p(d.getMonth() + 1) + "." + d.getFullYear() + " " + p(d.getHours()) + ":" + p(d.getMinutes());
    } catch (e) { return ""; }
  }
  /* «Мои заявки»: что человек отправил на сайт и на каком это этапе */
  function panelRequests(panel) {
    var uid = state.user && state.user.uid;
    if (!uid) { clear(panel).append(signInPrompt("Войдите, чтобы увидеть свои заявки")); return Promise.resolve(); }
    clear(panel).append(skeletonList(3, "row"));
    var KIND = { "number": "Номер", "number-new": "Новый номер", "number-extra": "Ссылки номера", "team": "Команда направления", "concert-new": "Новый концерт" };
    var STATUS = {
      "new": ["На проверке", "adm-chip-new"],
      "approved": ["Одобрено", "adm-chip-new"],
      "applied": ["Принято", "adm-chip-applied"],
      "error": ["Ошибка переноса", "adm-chip-error"],
      "rejected": ["Отклонено", "adm-chip-error"]
    };
    return cached("user:reqs:" + uid, TTL.requests, false, function () {
      return fb.f.getDocs(fb.f.query(fcol("submissions"), fb.f.where("uid", "==", uid), fb.f.limit(30))).then(function (q) {
        return q.docs.map(function (d) {
          var x = d.data() || {};
          return { id: d.id, kind: x.kind, number: x.number, concert: x.concert, status: x.status, createdAt: x.createdAt, fields: x.fields || {}, error: x.error || "" };
        }).sort(function (a, b) { return tsMs(b.createdAt) - tsMs(a.createdAt); });
      });
    }).then(function (list) {
      clear(panel);
      if (!list.length) {
        panel.append(emptyState("Заявок пока нет", "Дополните номер или добавьте концерт — заявка появится здесь и будет видна, на каком она этапе.",
          el("a", { class: "btn btn-s", href: ROOT + "add/", text: "Добавить в каталог" }), "✎"));
        return;
      }
      var box = el("div", { class: "req-list" });
      list.forEach(function (r) {
        var st = STATUS[r.status] || ["В обработке", "adm-chip-new"];
        var title = r.number || r.concert || (r.fields && (r.fields.title || r.fields.name)) || "заявка";
        var fields = Object.keys(r.fields || {}).filter(function (k) { return r.fields[k]; }).length;
        box.append(el("article", { class: "req" },
          el("div", { class: "req-top" },
            el("p", { class: "req-t" }, el("b", { text: title })),
            el("span", { class: "adm-chip " + st[1], text: st[0] })),
          el("p", { class: "req-s", text: [KIND[r.kind] || "Заявка", r.concert || "", fields ? "полей: " + fields : ""].filter(Boolean).join(" · ") }),
          r.status === "error" && r.error ? el("p", { class: "req-err", text: r.error }) : null,
          el("p", { class: "req-date", text: dateShort(r.createdAt) })));
      });
      panel.append(box);
      panel.append(el("p", { class: "c-hint", text: "Заявку проверяет администратор. После проверки она уходит в таблицу и появляется на сайте." }));
    }, function (e) {
      clear(panel).append(errorState(errText(e), function () { cdrop("user:reqs:" + uid); panelRequests(panel); }));
    });
  }
  // Отдельный документ владельца. Публичные плейлисты и их экспорт не используются.
  function laterRef(uid) { return fdoc("watchLater/" + uid); }
  function mine(uid) { return state.user && state.user.uid === uid; }
  function laterIds(data) {
    return (data.numberIds || []).filter(function (id) { return typeof id === "string" && id.length > 0; });
  }
  function laterControl(host, nid) {
    var uid = state.user.uid, pref = !nid;
    var cb = el("input", { type: "checkbox", disabled: true });
    var label = el("span", { text: pref ? "Автоматически убирать из «Смотреть позже» после просмотра 80% номера" : "Смотреть позже · только я" });
    host.append(el("label", { class: pref ? "set-check" : "pl-row" }, cb, label));
    fb.f.getDoc(laterRef(uid)).then(function (snap) {
      if (!mine(uid)) return;
      var data = snap.data() || {};
      cb.checked = pref ? data.autoRemove === true : laterIds(data).includes(nid);
      cb.disabled = false;
    }, function () { label.textContent += " — не удалось загрузить"; });
    cb.addEventListener("change", function () {
      if (!mine(uid)) return;
      cb.disabled = true;
      var change = pref ? {autoRemove: cb.checked} : {numberIds: cb.checked ? fb.f.arrayUnion(nid) : fb.f.arrayRemove(nid)};
      fb.f.setDoc(laterRef(uid), change, {merge: true}).catch(function (e) {
        cb.checked = !cb.checked; toast(errText(e));
      }).finally(function () { cb.disabled = false; });
    });
    return cb;
  }
  function laterPanel(panel, uid, info) {
    var box = el("details", {class: "pl"});
    var summary = el("summary", {text: "Смотреть позже · только я"});
    var items = el("ol", {class: "pl-items"});
    box.append(summary, items); panel.append(box);
    box.addEventListener("toggle", function () {
      if (!box.open || !mine(uid)) return;
      clear(items).append(loadingState("Загружаем…"));
      fb.f.getDoc(laterRef(uid)).then(function (snap) {
        if (!mine(uid) || !box.isConnected) return;
        clear(items);
        function empty() { if (!items.children.length) items.append(el("li", {text:"Добавляйте номера через «В плейлист»."})); }
        laterIds(snap.data() || {}).forEach(function (id) {
          var remove = el("button", {type:"button", class:"linkbtn", text:"Убрать", onclick:function () {
            if (!mine(uid)) return;
            remove.disabled = true;
            fb.f.updateDoc(laterRef(uid), {numberIds:fb.f.arrayRemove(id)}).then(function () {
              row.remove(); empty();
            }, function (e) { remove.disabled = false; toast(errText(e)); });
          }});
          var row = el("li", {class:"pl-item"}, numThumb(id), numLink(info,id,"pl-link"), remove);
          items.append(row);
        });
        empty();
      }, function () { clear(items).append(el("li", {text:"Не удалось загрузить список. Откройте его ещё раз."})); });
    });
  }

  // Учитываем только воспроизведённые отрезки одного визита, без перемоток и повторов.
  function laterProgress(nid, done) {
    var owner, last, ranges, sent;
    function reset() { owner = state.user && state.user.uid; last = null; ranges = []; sent = false; }
    reset();
    views.push(function () { if (owner !== (state.user && state.user.uid)) reset(); });
    document.addEventListener("sg:playback", function (ev) {
      var p = ev.detail;
      if (!owner || !mine(owner) || sent || p.id !== nid || !(p.end > p.start)) return;
      var prev = last;
      last = {t:p.time, at:performance.now()};
      if (!prev || p.time <= prev.t || p.time-prev.t > Math.min(12, (last.at-prev.at)/1000*2.1+0.6)) return;
      var a = Math.max(prev.t,p.start), b = Math.min(p.time,p.end);
      if (a >= b) return;
      var merged = [], total = 0;
      ranges.push([a,b]);
      ranges.sort(function (x,y) {return x[0]-y[0];}).forEach(function (r) {
        var tail = merged[merged.length-1];
        if (tail && r[0] <= tail[1]) tail[1] = Math.max(tail[1], r[1]);
        else merged.push(r);
      });
      ranges = merged;
      ranges.forEach(function (r) { total += r[1]-r[0]; });
      if (total < (p.end-p.start)*0.8) return;
      sent = true;
      var uid = owner, ref = laterRef(uid);
      fb.f.runTransaction(fb.db, function (tx) {
        return tx.get(ref).then(function (snap) {
          var data = snap.data() || {};
          if (!mine(uid) || data.autoRemove !== true || !laterIds(data).includes(nid)) return false;
          tx.update(ref, {numberIds:fb.f.arrayRemove(nid)});
          return true;
        });
      }).then(function (removed) { if (removed && mine(uid)) done(); }, function () { /* При сбое оставляем номер в списке. */ });
    });
  }

  function panelPlaylists(panel, uid, self, info) {
    var menuOpen = {}, editMode = {}, orderMode = {}, openState = {}, curList = [], loadErr = "";   // состояния по id переживают перерисовку   // состояния по id переживают перерисовку
    function closeMenus() {
      if (!Object.keys(menuOpen).some(function (id) { return menuOpen[id]; })) return;
      menuOpen = {}; draw(curList);
    }
    if (!panel._plDocBound) {
      panel._plDocBound = true;
      document.addEventListener("click", function (e) {
        if (!e.target.closest || !e.target.closest(".pl-wrap")) closeMenus();
      });
      document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeMenus(); });
    }
    function moveItem(p, idx, dir, list) {
      var ids = (p.numberIds || []).slice();
      var j = idx + dir;
      if (idx < 0 || j < 0 || j >= ids.length) return;
      var t = ids[idx]; ids[idx] = ids[j]; ids[j] = t;
      plSetItems(p, ids).then(function () { draw(list); }, function (e) { toast(errText(e)); });
    }
    function reload() {
      loadErr = "";
      clear(panel).append(loadingState("Загружаем плейлисты…"));
      return loadUserPlaylists(uid, true).then(draw, function (e) { loadErr = errText(e); draw([]); });
    }
    function draw(list) {
      if (self && !mine(uid)) { clear(panel); return; }
      curList = list || [];
      clear(panel);
      list = curList.slice().sort(function (a, b) { return tsMs(b.createdAt) - tsMs(a.createdAt); });
      if (self && mine(uid)) laterPanel(panel, uid, info);
      if (loadErr) { panel.append(errorState("Плейлисты не загрузились: " + loadErr, reload)); return; }
      if (self) {
        var hidden = el("input", {type:"checkbox", checked:true});
        var inp = el("input", { class: "c-input", type: "text", maxlength: "80", placeholder: "Название нового плейлиста", "aria-label": "Название плейлиста" });
        var msg = el("p", { class: "msg msg-err", hidden: true });
        var go = el("button", { type: "submit", class: "btn btn-s", text: "Создать" });
        panel.append(el("form", { class: "pl-new", onsubmit: function (ev) {
          ev.preventDefault();
          var er = plNameError(inp.value);
          if (!er && list.length >= PL_MAX) er = "Можно создать до " + PL_MAX + " плейлистов.";
          if (er) { msg.textContent = er; msg.hidden = false; return; }
          go.disabled = true;
          plCreate(inp.value.trim(), [], hidden.checked).then(function () { return loadUserPlaylists(uid, true); }).then(draw, function (e) { go.disabled = false; msg.textContent = errText(e); msg.hidden = false; });
        } }, el("div", { class: "c-row" }, inp, go), privacyField(hidden), msg));
      }
      if (!list.length) {
        panel.append(self
          ? emptyState("Других плейлистов пока нет", "Создайте первый, а номера добавляйте кнопкой «В плейлист» на странице номера.", null, "≡")
          : emptyState("Плейлистов пока нет", "Когда человек соберёт плейлисты, они появятся здесь.", el("a", { class: "btn btn-s", href: ROOT || "./", text: "Выбрать номер" }), "≡"));
        return;
      }
      var MAX_ROWS = 6;   // длинные плейлисты показываем частично; все номера — на странице плейлиста
      var grid = el("div", { class: "pl-grid" });
      list.forEach(function (p) {
        var ids = p.numberIds || [];
        var items = el("ol", { class: "pl-items" });
        (ids.length > MAX_ROWS ? ids.slice(0, MAX_ROWS) : ids).forEach(function (id) {
          items.append(el("li", { class: "pl-item" }, numThumb(id), numLink(info, id, "pl-link"),
            self && editMode[p.id] ? el("button", { type: "button", class: "linkbtn", text: "убрать", "aria-label": "Убрать из плейлиста", onclick: function () {
              plSetItems(p, p.numberIds.filter(function (x) { return x !== id; })).then(function () { draw(list); }, function (e) { toast(errText(e)); });
            } }) : null,
            self && orderMode[p.id] ? el("span", { class: "pl-move" },
              el("button", { type: "button", class: "pl-move-btn", text: "↑", "aria-label": "Выше", onclick: function () { moveItem(p, ids.indexOf(id), -1, list); } }),
              el("button", { type: "button", class: "pl-move-btn", text: "↓", "aria-label": "Ниже", onclick: function () { moveItem(p, ids.indexOf(id), 1, list); } })) : null));
        });
        var card = el("details", { class: "pl", open: openState[p.id] ? true : null },
          el("summary", { "aria-label": "Плейлист «" + p.name + "», " + (ids.length ? ids.length + " " + plural(ids.length, "номер", "номера", "номеров") : "пустой") }, plDeck(ids),
            el("span", { class: "pl-face" },
              el("span", { class: "pl-face-top" },
                el("span", { class: "pl-name", text: p.name + (p.hidden ? " · только я" : "") }),
                el("span", { class: "pl-caret", "aria-hidden": "true", text: "▾" })),
              el("span", { class: "people-n", text: ids.length ? ids.length + " " + plural(ids.length, "номер", "номера", "номеров") : "пустой" }))),
          ids.length ? items : el("p", { class: "c-hint", text: "В плейлисте пока нет номеров." }),
          ids.length > MAX_ROWS ? el("p", { class: "pl-all" }, el("a", { class: "btn btn-s", href: ROOT + "list/?id=" + encodeURIComponent(p.id) + (p.hidden ? "&private=1" : ""), text: "Открыть полностью — все " + ids.length + " " + plural(ids.length, "номер", "номера", "номеров") })) : null);
        /* раскрытие карточки переживает перерисовки (меню «⋯», режим правки, «убрать») */
        card.addEventListener("toggle", function () { openState[p.id] = card.open; });
        if (!self) { grid.append(card); return; }
        /* Меню «⋯»: режим «убрать номера» и удаление плейлиста */
        var menuId = "pl-menu-" + p.id;
        var kebab = el("button", { type: "button", class: "pl-kebab", text: "⋯", title: "Действия с плейлистом", "aria-label": "Действия с плейлистом «" + p.name + "»", "aria-haspopup": "menu", "aria-controls": menuId, "aria-expanded": menuOpen[p.id] ? "true" : "false", onclick: function () {
          menuOpen[p.id] = !menuOpen[p.id]; draw(curList);
        } });
        var menu = menuOpen[p.id] ? el("div", { class: "pl-menu", id: menuId, role: "menu", "aria-label": "Действия с плейлистом" },
          el("button", { type: "button", class: "pl-menu-item", role: "menuitem", text: editMode[p.id] ? "Готово" : "Убрать номера", onclick: function () {
            editMode[p.id] = !editMode[p.id]; menuOpen[p.id] = false; draw(list);
          } }),
          el("button", { type: "button", class: "pl-menu-item", role: "menuitem", text: orderMode[p.id] ? "Готово с порядком" : "Порядок номеров", onclick: function () {
            orderMode[p.id] = !orderMode[p.id]; menuOpen[p.id] = false; draw(list);
          } }),
          el("button", {type:"button", class:"pl-menu-item", role:"menuitem",
            text:p.hidden ? "Сделать публичным" : "Сделать приватным", onclick:function (ev) {
              if (!mine(uid) || (p.hidden && !confirm("Открыть доступ к плейлисту всем, в том числе по прежней ссылке?"))) return;
              var button = ev.currentTarget;
              button.disabled = true;
              menuOpen[p.id] = false;
              switchVisibility(p, uid).then(reload, function (e) { button.disabled = false; toast(errText(e)); });
            }}),
          p.hidden ? null : el("button", { type: "button", class: "pl-menu-item", role: "menuitem", text: "Скопировать ссылку", onclick: function () {
            menuOpen[p.id] = false;
            shareButton(null, p.name || "Плейлист", location.origin + ROOT + "list/?id=" + encodeURIComponent(p.id), "Скопировать ссылку");
            draw(list);
          } }),
          el("button", { type: "button", class: "pl-menu-item danger", role: "menuitem", text: "Удалить плейлист", onclick: function () {
            menuOpen[p.id] = false;
            if (!confirm("Удалить плейлист «" + p.name + "»?")) { draw(list); return; }
            fb.f.deleteDoc(plRef(p)).then(function () { dropPlaylists(); return loadUserPlaylists(uid, true); }).then(draw, function (e) { toast(errText(e)); });
          } })) : null;
        grid.append(el("div", { class: "pl-wrap" }, card, kebab, menu));
      });
      panel.append(grid);
    }
    return loadUserPlaylists(uid, self).then(draw, function (e) { loadErr = errText(e); draw([]); });
  }

  /* host — блок страницы. Если внутри уже лежит панель «Номера» (#p-nums), она становится первой вкладкой. */
  function unmountTabs(host) {
    if (!host._st) return;
    host._st.nodes.forEach(function (n) { n.remove(); });
    var nums = host.querySelector("#p-nums"); if (nums) nums.hidden = false;
    host._st = null;
  }
  function mountTabs(host, o) {
    var st = host._st;
    if (st && st.uid === o.uid) {
      var was = st.self; st.self = !!o.self;
      /* человек вошёл (или вышел) уже после открытия страницы: набор вкладок меняется, пересобираем */
      if (was !== st.self) { unmountTabs(host); return mountTabs(host, o); }
      /* уже загруженные вкладки перерисовываем с подсказками для владельца */
      ["comments", "ratings", "playlists"].forEach(function (id) { if (st.loaded[id] && id === "playlists") st.show(id, true); });
      return;
    }
    unmountTabs(host);
    var nums = host.querySelector("#p-nums");
    st = host._st = { uid: o.uid, self: !!o.self, loaded: {}, nodes: [], cur: "" };
    var defs = [];
    if (nums) defs.push({ id: "nums", label: "Номера", panel: nums });
    defs.push({ id: "comments", label: "Комментарии" }, { id: "ratings", label: "Оценки" }, { id: "playlists", label: "Плейлисты" });
    if (o.self) defs.push({ id: "requests", label: "Мои заявки" });
    var bar = el("div", { class: "ptabs-bar", role: "tablist" });
    host.insertBefore(bar, host.firstChild); st.nodes.push(bar);
    defs.forEach(function (d) {
      if (!d.panel) { d.panel = el("div", { class: "ptabs-panel", id: "pt-" + d.id, role: "tabpanel", hidden: true }); host.append(d.panel); st.nodes.push(d.panel); }
      d.tabId = "ptab-" + d.id;
      d.panel.setAttribute("aria-labelledby", d.tabId);
      d.btn = el("button", { type: "button", class: "ptab", id: d.tabId, role: "tab", "aria-controls": d.panel.id, "aria-selected": "false", tabindex: "-1", text: d.label, onclick: function () { st.show(d.id); } });
      bar.append(d.btn);
    });
    bar.addEventListener("keydown", function (e) {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      var i = defs.map(function (d) { return d.id; }).indexOf(st.cur);
      i = (i + (e.key === "ArrowRight" ? 1 : -1) + defs.length) % defs.length;
      st.show(defs[i].id); defs[i].btn.focus();
    });
    st.show = function (id, force) {
      if (!force) st.cur = id;
      defs.forEach(function (d) {
        var on = d.id === st.cur;
        d.btn.setAttribute("aria-selected", on ? "true" : "false");
        d.btn.setAttribute("tabindex", on ? "0" : "-1");
        d.btn.classList.toggle("is-on", on);
        d.panel.hidden = !on;
      });
      var d = defs.filter(function (x) { return x.id === id; })[0];
      if (!d || d.id === "nums" || (st.loaded[id] && !force)) return;
      st.loaded[id] = true;
      clear(d.panel).append(skeletonList(4, "row"));
      catalogInfo().then(function (info) {
        if (id === "requests") return panelRequests(d.panel);
        if (id === "comments") return panelComments(d.panel, st.uid, info, st.self);
        if (id === "ratings") return panelRatings(d.panel, st.uid, info, st.self);
        return panelPlaylists(d.panel, st.uid, st.self, info);
      }).catch(function (e) { st.loaded[id] = false; clear(d.panel).append(errorState(errText(e), function () { st.show(id, true); })); });
    };
    var h = (location.hash || "").replace("#", ""), start = defs[0].id;
    defs.forEach(function (d) { if (d.id === h) start = d.id; });
    st.show(start);
  }

  /* Кнопка «В плейлист» на странице номера */
  function initPlaylistAdd() {
    var host = document.getElementById("pl-add");
    if (!host) return;
    var nid = host.dataset.number, open = false, lists = null, busy = false, owner = "";
    laterProgress(nid, function () { laterBox = null; toast("Номер убран из «Смотреть позже»."); if (open) draw(); });
    var laterBox = null, listError = false;
    function setOpen(v) { open = v; draw(); }
    /* Клик, которым попап только что открыли, не должен сразу его закрыть:
       кнопка пересоздаётся в draw(), и к моменту всплытия до document её уже нет в host. */
    function onDocClick(e) {
      if (!open) return;
      if (e.target && document.documentElement.contains(e.target) && host.contains(e.target)) return;
      if (e.target && !document.documentElement.contains(e.target)) return;
      setOpen(false);
    }
    function onKey(e) { if (open && e.key === "Escape") { e.stopPropagation(); setOpen(false); } }
    function draw() {
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onKey);
      clear(host);
      var btn = el("button", { type: "button", class: "add-btn add-btn-s", "aria-expanded": open ? "true" : "false", "aria-haspopup": "dialog", "aria-controls": "pl-pop", text: "В плейлист", onclick: function (e) {
        if (!state.user) { toast("Войдите, чтобы собирать плейлисты."); return; }
        e.stopPropagation();
        open = !open;
        if (open) {
          listError = false;
          lists = null;
          var uid = state.user.uid;
          loadUserPlaylists(uid, true).then(function (l) { if (mine(uid)) { lists = l; draw(); } },
            function (e) { if (mine(uid)) { listError = true; draw(); } });
        }
        draw();
      } });
      host.append(btn);
      if (!open || !state.user) { laterBox = null; return; }
      var box = el("div", { class: "pl-pop pop-panel", id: "pl-pop", role: "dialog", "aria-label": "В плейлист" },
        el("div", { class: "pop-head" }, el("strong", { text: "В плейлист" }),
          el("button", { type: "button", class: "pop-close", "aria-label": "Закрыть", text: "×", onclick: function () { setOpen(false); } })));
      if (!laterBox) {
        laterBox = el("div");
        laterControl(laterBox, nid);
      }
      box.append(laterBox);
      if (listError) {
        box.append(el("p", {class:"c-hint", text:"Другие плейлисты не загрузились. Откройте меню ещё раз."}));
        host.append(box);
        document.addEventListener("click", onDocClick);
        document.addEventListener("keydown", onKey);
        return;
      }
      if (!lists) { box.append(loadingState("Загружаем плейлисты…")); host.append(box); document.addEventListener("click", onDocClick); document.addEventListener("keydown", onKey); return; }
      lists.forEach(function (p) {
        var has = (p.numberIds || []).indexOf(nid) !== -1;
        var cb = el("input", { type: "checkbox", "aria-label": "Сохранить в плейлист «" + p.name + "»" }); cb.checked = has;
        cb.addEventListener("change", function () {
          if (busy) { cb.checked = !cb.checked; return; }
          var adding = cb.checked;
          var ids = (p.numberIds || []).filter(function (x) { return x !== nid; });
          if (adding) { if (ids.length >= PL_ITEMS) { cb.checked = false; toast("В плейлисте может быть до " + PL_ITEMS + " номеров."); return; } ids.push(nid); }
          busy = true;
          /* добавление идёт через лимит, убирание — без него */
          (adding ? plAddNumber(p, ids) : plSetItems(p, ids)).then(function () { busy = false; draw(); }, function (e) { busy = false; cb.checked = !cb.checked; toast(errText(e)); });
        });
        box.append(el("label", { class: "pl-row" }, cb, plStack(p.numberIds), el("span", { text: p.name + (p.hidden ? " · только я" : "") })));
      });
      if (!lists.length) box.append(el("p", { class: "c-hint", text: "У вас пока нет плейлистов. Создайте первый:" }));
      var hidden = el("input", {type:"checkbox", checked:true});
      var inp = el("input", { class: "c-input", type: "text", maxlength: "80", placeholder: "Новый плейлист", "aria-label": "Название нового плейлиста" });
      var msg = el("p", { class: "msg msg-err", hidden: true });
      var go = el("button", { type: "submit", class: "btn btn-s", text: "Создать и добавить" });
      box.append(el("form", { class: "pl-new", onsubmit: function (ev) {
        ev.preventDefault();
        var er = plNameError(inp.value);
        if (!er && lists.length >= PL_MAX) er = "Можно создать до " + PL_MAX + " плейлистов.";
        if (er) { msg.textContent = er; msg.hidden = false; return; }
        go.disabled = true;
        var uid = state.user.uid;
        plCreate(inp.value.trim(), [nid], hidden.checked).then(function () { return loadUserPlaylists(uid, true); }).then(function (l) { if (mine(uid)) { lists = l; draw(); } },
          function (e) { go.disabled = false; msg.textContent = errText(e); msg.hidden = false; });
      } }, el("div", { class: "c-row" }, inp, go), privacyField(hidden), msg));
      host.append(box);
      document.addEventListener("click", onDocClick);
      document.addEventListener("keydown", onKey);
    }
    views.push(function () {
      var next = state.user ? state.user.uid : "";
      if (owner !== next) { open = false; lists = null; owner = next; }
      draw();
    });
    draw();
  }

  /* ------------------------------------------------------------ страница плейлиста
     Закрытые списки читаются с сервера только после входа. */
  function initPlPage() {
    var box = document.getElementById("pl-page");
    if (!box) return;
    var params = new URLSearchParams(location.search), pid = params.get("id") || "";
    var hidden = params.get("private") === "1", generation = 0;
    function load() {
      var request = ++generation, uid = state.user && state.user.uid;
      clear(box);
      if (hidden && !uid) { box.append(signInPrompt("Личный плейлист", "Войдите как владелец плейлиста.")); return; }
      if (pid.includes("/")) pid = "";
      if (!pid) { clear(box).append(emptyState("Нет ссылки на плейлист", "Откройте страницу человека и выберите плейлист там.", el("a", { class: "btn btn-s", href: ROOT || "./", text: "Выбрать номер" }), "≡")); return Promise.resolve(); }
      return Promise.all([fb.f.getDocFromServer(plRef({id:pid, hidden:hidden})), catalogInfo()]).then(function (r) {
        if (generation !== request || (hidden && !mine(uid))) return;
        var s = r[0], info = r[1];
        if (!s.exists()) { clear(box).append(emptyState("Плейлист не найден", "Возможно, владелец удалил его.", el("a", { class: "btn btn-s", href: ROOT || "./", text: "Выбрать номер" }), "≡")); return; }
        var p = s.data(), ids = p.numberIds || [], byId = {};
        p.id = pid; p.hidden = hidden;
        (info.numbers || []).forEach(function (n) { byId[n.id] = n; });
        clear(box);
        box.append(
          el("h2", { class: "pl-page-title", text: p.name || "Плейлист" }),
          el("p", { class: "c-hint" }, "Плейлист пользователя ",
            el("a", { href: ROOT + "u/?id=" + encodeURIComponent(p.uid), text: p.ownerName || "Без имени" }),
            " · " + ids.length + " " + plural(ids.length, "номер", "номера", "номеров")));
        if (!ids.length) { box.append(emptyState("В плейлисте пока нет номеров", "Номера добавляются кнопкой «В плейлист» на странице номера.", el("a", { class: "btn btn-s", href: ROOT || "./", text: "Выбрать номер" }), "≡")); return; }
        var owner = !!(state.user && state.user.uid === p.uid);
        var tools = el("div", { class: "pl-page-tools" });
        if (!hidden) tools.append(shareButton(null, p.name || "Плейлист", location.href, "Поделиться плейлистом"));
        var orderBox = null;
        if (owner && ids.length > 1) {
          var ordered = ids.slice();
          var orderOn = false;
          orderBox = el("div", { class: "pl-order", hidden: true });
          var tog = el("button", { type: "button", class: "btn btn-s btn-ghost", text: "Изменить порядок", onclick: function () {
            orderOn = !orderOn; tog.textContent = orderOn ? "Готово" : "Изменить порядок"; orderBox.hidden = !orderOn;
          } });
          tools.append(tog);
          function swapOrder(i, d) {
            var j = i + d; if (j < 0 || j >= ordered.length) return;
            var t = ordered[i]; ordered[i] = ordered[j]; ordered[j] = t;
            plSetItems(p, ordered.slice()).then(function () { paintOrder(); }, function (e) { toast(errText(e)); });
          }
          function paintOrder() {
            clear(orderBox);
            ordered.forEach(function (id, i) {
              orderBox.append(el("div", { class: "pl-order-row" },
                el("span", { class: "pl-order-t", text: (byId[id] && byId[id].title) || info.titles[id] || id }),
                el("span", { class: "pl-order-b" },
                  el("button", { type: "button", class: "pl-move-btn", text: "↑", "aria-label": "Выше", disabled: i === 0, onclick: function () { swapOrder(i, -1); } }),
                  el("button", { type: "button", class: "pl-move-btn", text: "↓", "aria-label": "Ниже", disabled: i === ordered.length - 1, onclick: function () { swapOrder(i, 1); } }))));
            });
          }
          paintOrder();
        }
        box.append(tools);
        if (orderBox) box.append(orderBox);
        var grid = el("div", { class: "grid pl-page-grid" });
        ids.forEach(function (id) {
          var img = el("img", { src: ROOT + "img/" + encodeURIComponent(id) + "/card.webp", alt: "", width: "640", height: "480", loading: "lazy", decoding: "async" });
          img.addEventListener("error", function () { img.style.visibility = "hidden"; });
          var sub = byId[id] ? (byId[id].collective || byId[id].concert || "") : "";
          grid.append(el("div", { class: "card" },
            el("a", { class: "card-link", href: ROOT + "n/" + encodeURIComponent(id) + "/" },
              el("span", { class: "card-cover" }, img),
              el("span", { class: "card-title", text: (byId[id] && byId[id].title) || info.titles[id] || "Номер" })),
            sub ? el("p", { class: "card-sub", text: sub }) : null));
        });
        box.append(grid);
      }, function (e) {
        if (generation !== request) return;
        if (hidden && isDenied(e)) { clear(box).append(emptyState("Плейлист недоступен", "Проверьте аккаунт владельца.")); return; }
        clear(box).append(errorState("Плейлист не загрузился: " + errText(e), function () { clear(box).append(loadingState("Загружаем плейлист…")); load(); }));
      });
    }
    views.push(function () { if (state.ready) load(); });
  }

  /* ------------------------------------------------------------ страница пользователя
     Создаётся сама для каждого, кто оставил комментарий: имя, фото и его комментарии.
     Если аккаунт подтверждён владельцем страницы человека, ссылка ведёт сразу на ту страницу. */
  function initUserPage() {
    var box = document.getElementById("user-page");
    if (!box) return;
    var uid = new URLSearchParams(location.search).get("id") || "";
    var data = null, info = null, claimsOf = {}, done = false, moved = false, loadErr = "";
    var tabsHost = el("div", { class: "ptabs" });

    function load(fresh) {
      if (!uid) { done = true; return Promise.resolve(); }
      return Promise.all([
        Promise.resolve().then(function () {
          return fb.f.getDocs(fb.f.query(fcol("claims"), fb.f.where("uid", "==", uid), fb.f.where("status", "==", "approved"))).then(function (s) {
            var o = {}; s.forEach(function (d) { o[d.id] = d.data(); }); return o;
          });
        }).catch(function () { return {}; }),
        loadUserComments(uid).catch(function (e) { loadErr = errText(e); return null; }),
        loadAvatars([uid]),
        catalogInfo()
      ]).then(function (r) {
        claimsOf = r[0] || {}; data = r[1]; info = r[3];
        var pids = Object.keys(claimsOf).filter(function (p) { return claimsOf[p].status === "approved"; });
        if (pids.length && (location.hash || "") !== "#requests") { moved = true; location.replace(ROOT + "p/" + pids[0] + "/"); return; }
        done = true;
      });
    }
    function dismissed(pid) { try { return window.localStorage.getItem("sg:nomatch:" + uid + ":" + pid) === "1"; } catch (e) { return false; } }
    function dismiss(pid) { try { window.localStorage.setItem("sg:nomatch:" + uid + ":" + pid, "1"); } catch (e) { } }
    function refresh() { cdrop("user:claims:" + uid); return load(true).then(draw); }

    /* «Это ваша страница?»: в каталоге нашёлся человек с таким же именем */
    function matchCard(p, taken, ambiguous, appealed) {
      var nums = numbersOfPerson(info, p.name);
      var patr = el("input", { class: "c-input", type: "text", maxlength: "40", "aria-label": "Отчество", placeholder: ambiguous ? "Отчество (в каталоге есть тёзки)" : "Отчество (по желанию)" });
      var card = el("section", { class: "match-card" },
        el("h2", { text: "Это ваша страница?" }),
        el("p", { class: "match-name" }, el("a", { href: ROOT + "p/" + p.id + "/", text: p.name }),
          el("span", { class: "c-hint", text: nums.length ? " · номеров: " + nums.length : "" })));
      var ul = el("div", { class: "c-list match-nums" });
      nums.slice(0, 4).forEach(function (n) { ul.append(pcard(n.id, [el("p", { class: "c-head" }, numLink(info, n.id)), el("p", { class: "c-hint", text: n.concert || "" })])); });
      card.append(ul);
      if (nums.length > 4) card.append(el("p", { class: "c-hint" }, el("a", { href: ROOT + "p/" + p.id + "/", text: "Все номера на странице" })));
      var mine = !!taken && taken.uid === (state.user && state.user.uid);
      if (taken) {
        card.append(el("p", { class: "msg", text: mine
          ? "Вы уже подали заявку на эту страницу — она ждёт подтверждения администратора."
          : appealed
            ? "Вы подали апелляцию: администратор проверит, кому принадлежит страница."
            : "На эту страницу уже подана заявка с другого аккаунта. Если вы тот человек, подайте апелляцию — администратор разберётся. Если нет, нажмите «Нет, не моя»." }));
      } else {
        card.append(patr);
      }
      var row = el("div", { class: "c-row" });
      if (!taken) row.append(el("button", { type: "button", class: "btn", text: "Да, это моя страница", onclick: function (ev) {
        var pt = patr.value.trim().replace(/\s+/g, " ");
        if (ambiguous && !pt) { note(card, "Впишите отчество: в каталоге есть человек с таким же именем и фамилией.", "err"); patr.focus(); return; }
        ev.target.disabled = true;
        submitClaim(p.id, pt).then(function () { toast("Заявка отправлена администратору."); return refresh(); },
          function (e) { ev.target.disabled = false; note(card, e && e.code === "permission-denied" ? "Не удалось подать заявку. Обратитесь к администратору." : errText(e), "err"); });
      } }));
      if (taken && !mine && !appealed) row.append(el("button", { type: "button", class: "btn btn-ghost", text: "Подать апелляцию", onclick: function (ev) {
        if (!confirm("Страница уже заявлена другим аккаунтом. Отправить администратору апелляцию?")) return;
        ev.target.disabled = true;
        submitAppeal(p.id).then(function () {
          toast("Апелляция отправлена администратору.");
          return refresh();
        }, function (e) { ev.target.disabled = false; note(card, errText(e), "err"); });
      } }));
      if (!mine) row.append(el("button", { type: "button", class: "btn btn-ghost", text: "Нет, не моя", onclick: function () { dismiss(p.id); card.remove(); } }));
      card.append(row);
      if (!taken) card.append(el("p", { class: "c-hint", text: "После заявки страница будет «не подтверждена», пока её не проверит администратор." }));
      return card;
    }
    function drawMatches(host) {
      var ms = matchPeople(info, state.user.displayName || "").filter(function (p) { return !dismissed(p.id); });
      if (!ms.length) return;
      Promise.all(ms.map(function (p) {
        return fb.f.getDocFromServer(fdoc("claims/" + p.id)).then(function (d) { return d.exists() ? d.data() : null; }, function () { return null; });
      })).then(function (taken) {
        return Promise.all(ms.map(function (p) {
          return fb.f.getDoc(fdoc("appeals/" + p.id)).then(function (d) {
            return d.exists() && d.data().uid === (state.user && state.user.uid) ? d.data() : null;
          }, function () { return null; });
        })).then(function (appeals) {
          ms.forEach(function (p, i) { host.append(matchCard(p, taken[i], ms.length > 1, appeals[i])); });
        });
      });
    }
    function searchBox() {
      var inp = el("input", { class: "c-input", type: "text", list: "pu-people", placeholder: "Фамилия и имя", "aria-label": "Найти свою страницу", autocomplete: "off" });
      var dl = el("datalist", { id: "pu-people" });
      (info.people || []).forEach(function (p) { dl.append(el("option", { value: p.name })); });
      var msg = el("p", { class: "msg msg-err", hidden: true });
      var go = function () {
        var v = nrm(inp.value), hit = (info.people || []).filter(function (p) { return nrm(p.name) === v; })[0] || matchPeople(info, inp.value)[0];
        if (hit) { location.href = ROOT + "p/" + hit.id + "/"; return; }
        msg.textContent = "Такой страницы нет. Выберите имя из подсказки."; msg.hidden = false;
      };
      return el("details", { class: "edit-box" }, el("summary", { text: "Найти свою страницу среди участников" }),
        el("p", { class: "c-hint", text: "Выступали под другой фамилией? Найдите страницу по прежнему имени и нажмите «Это моя страница»." }),
        el("div", { class: "c-row" }, inp, dl, el("button", { type: "button", class: "btn btn-s", text: "Открыть", onclick: go })), msg);
    }

    function draw() {
      clear(box);
      if (!uid) { box.append(el("p", { class: "c-hint", text: "Не указан пользователь." })); return; }
      if (!done || moved) { box.append(loadingState("Загружаем страницу…")); return; }
      if (loadErr) {
        box.append(errorState("Страница не загрузилась: " + loadErr, function () {
          loadErr = ""; cdrop("user:comments4:" + uid); load(true).then(draw);
        }));
        return;
      }
      var self = !!(state.user && state.user.uid === uid);
      if (self && !state.ready) { box.append(loadingState("Загружаем страницу…")); return; }
      if (self && approvedPids().length) { location.replace(ownPageUrl()); return; }
      var cl = self ? state.claims : claimsOf;
      var pend = Object.keys(cl || {}).filter(function (p) { return cl[p].status === "pending"; });
      var list = ((data && data.list) || []).slice().sort(function (a, b) { return tsMs(b.createdAt) - tsMs(a.createdAt); });
      var name = nicks[uid] || realNames[uid] || (list.length && list[0].authorName) || (self && myName()) || "Пользователь";
      document.title = document.title.replace(/^[^:]*:/, name + ":");
      var ttl = el("div", null, el("h1", { text: name }));
      if (pend.length) {
        ttl.append(el("p", { class: "user-pend" }, el("span", { class: "badge badge-off", text: "Не подтверждено" }), " ",
          el("a", { href: ROOT + "p/" + pend[0] + "/", text: "страница «" + (peopleNames[pend[0]] || pend[0]) + "»" })));
      } else if (self) ttl.append(el("p", { class: "c-hint", text: "Это ваша страница. Её видят все, кто нажмёт на ваше имя." }));
      var stats = el("ul", { class: "pstats" }), commLi = el("li", { hidden: true });
      stats.append(commLi); ttl.append(stats);
      commentCount(uid).then(function (n) {
        clear(commLi).append(el("b", { text: String(n) }), " " + plural(n, "комментарий", "комментария", "комментариев"));
        commLi.hidden = false;
      }, function () { });
      var soc = socialRow(userLinks[uid]); if (soc) ttl.append(soc);
      box.append(el("div", { class: "user-head" }, avatarNode(uid, name, "l"), ttl));

      if (self) {
        if (pend.length) {
          box.append(el("p", { class: "msg", text: "Заявка на страницу «" + (peopleNames[pend[0]] || pend[0]) + "» отправлена администратору. Пока она не подтверждена, у вас эта временная страница. После подтверждения они объединятся." }),
            el("button", { type: "button", class: "linkbtn", text: "Отозвать заявку", onclick: function () { withdrawClaim(pend[0]).then(refresh, function (e) { toast(errText(e)); }); } }));
        } else {
          var mh = el("div", { class: "match-host" });
          box.append(mh); drawMatches(mh);
          box.append(searchBox());
        }
        box.append(el("div", { class: "c-row" }, shareButton("", name, location.href),
          el("a", { class: "btn btn-s btn-ghost", href: ROOT + "settings/", text: "Настройки профиля" })));
      }
      box.append(tabsHost);
      mountTabs(tabsHost, { uid: uid, name: name, self: self });
    }
    views.push(draw);
    load().then(draw);
  }

  /* ------------------------------------------------------------ страница пользователя: общие части */
  /* Имя и фамилия сравниваются по первым двум словам, в любом порядке («Белоусова Виктория» = «Виктория Белоусова») */
  function nameKeys(full) {
    var t = nrm(full).split(" ").filter(Boolean);
    if (t.length < 2) return [nrm(full)];
    var a = t.slice(0, 2);
    return [a.join(" "), a.slice().reverse().join(" ")];
  }
  function matchPeople(info, name) {
    if (nrm(name).split(" ").filter(Boolean).length < 2) return [];
    var keys = nameKeys(name);
    return (info.people || []).filter(function (p) { return nameKeys(p.name).some(function (k) { return keys.indexOf(k) !== -1; }); });
  }
  function numbersOfPerson(info, name) {
    var key = nrm(name);
    return (info.numbers || []).filter(function (n) {
      return (n.performers || []).concat(n.choreographers || []).some(function (x) { return nrm(x) === key; });
    });
  }
  /* Заявка «это моя страница»: отчество (если нужно) дописывается к имени заявки, чтобы администратор мог отличить тёзок */
  function submitClaim(pid, patronymic) {
    var u = state.user, nm = (u.displayName || "Без имени") + (patronymic ? " " + patronymic : "");
    return fb.f.setDoc(fdoc("claims/" + pid), { uid: u.uid, name: nm.slice(0, 100), status: "pending", createdAt: fb.f.serverTimestamp() })
      .then(function () { cdrop("admin:"); return loadMe(u, true); }).then(function () { drawAuth(); });
  }
  /* Апелляция: страница уже заявлена другим аккаунтом, человек считает, что она его. Администратор разбирает. */
  function submitAppeal(pid) {
    var u = state.user;
    return fb.f.setDoc(fdoc("appeals/" + pid), {
      uid: u.uid,
      name: (u.displayName || "Без имени").slice(0, 100),
      email: u.email || "",
      status: "pending",
      createdAt: fb.f.serverTimestamp()
    }).then(function () { cdrop("user:claims:" + u.uid); });
  }
  function withdrawClaim(pid) {
    return fb.f.deleteDoc(fdoc("claims/" + pid)).then(function () { cdrop("admin:"); return loadMe(state.user, true); }).then(function () { drawAuth(); });
  }
  /* Окно обрезки фото: двигать пальцем или мышью, менять размер ползунком, колесом или щипком. Результат — квадрат 512 px. */
  function cropDialog(file) {
    return new Promise(function (ok, bad) {
      var url = URL.createObjectURL(file), img = new Image();
      var cancel = function () { var e = new Error("cancel"); e.cancelled = true; bad(e); };
      img.onerror = function () { URL.revokeObjectURL(url); bad(new Error("Не удалось открыть изображение.")); };
      img.onload = function () {
        var W = img.naturalWidth, H = img.naturalHeight;
        var S = Math.max(220, Math.min(320, Math.floor(Math.min(window.innerWidth, window.innerHeight) * 0.78)));
        var base = S / Math.min(W, H), zoom = 1, x = 0, y = 0;
        var pic = el("img", { class: "crop-img", alt: "", draggable: "false", src: url, style: "width:" + W + "px;height:" + H + "px" });
        var frame = el("div", { class: "crop-frame" });
        var stage = el("div", { class: "crop-stage", style: "width:" + S + "px;height:" + S + "px", tabindex: "0", "aria-label": "Область фото: перетащите, чтобы сдвинуть" }, pic, frame);
        var range = el("input", { type: "range", class: "crop-zoom", min: "1", max: "4", step: "0.01", value: "1", "aria-label": "Масштаб" });
        var okBtn = el("button", { type: "button", class: "btn", text: "Готово" });
        var noBtn = el("button", { type: "button", class: "btn btn-ghost", text: "Отмена" });
        var ov = el("div", { class: "crop-ov", role: "dialog", "aria-modal": "true", "aria-label": "Настройка фото" },
          el("div", { class: "crop-box" }, el("h2", { text: "Фото профиля" }),
            el("p", { class: "c-hint", text: "Подвиньте фото и выберите размер. В круге останется то, что будет видно." }),
            stage, el("div", { class: "crop-zoom-row" }, el("span", { "aria-hidden": "true", text: "−" }), range, el("span", { "aria-hidden": "true", text: "+" })),
            el("div", { class: "c-row" }, okBtn, noBtn)));
        function clamp() {
          var sc = base * zoom;
          x = Math.min(0, Math.max(S - W * sc, x));
          y = Math.min(0, Math.max(S - H * sc, y));
        }
        function paint() { clamp(); pic.style.transform = "translate(" + x + "px," + y + "px) scale(" + (base * zoom) + ")"; range.value = String(zoom); }
        function setZoom(z, px, py) {   // масштаб вокруг точки (px, py) внутри окна
          z = Math.min(4, Math.max(1, z));
          var o = base * zoom, n = base * z;
          x = px - (px - x) * n / o; y = py - (py - y) * n / o;
          zoom = z; paint();
        }
        x = (S - W * base) / 2; y = (S - H * base) / 2; paint();
        var ptr = {}, last = null;
        function dist() { var k = Object.keys(ptr); return Math.hypot(ptr[k[0]].x - ptr[k[1]].x, ptr[k[0]].y - ptr[k[1]].y); }
        stage.addEventListener("pointerdown", function (e) {
          try { stage.setPointerCapture(e.pointerId); } catch (er) { }
          ptr[e.pointerId] = { x: e.clientX, y: e.clientY };
          last = Object.keys(ptr).length === 2 ? { d: dist(), z: zoom } : null;
          stage.classList.add("is-drag");
        });
        stage.addEventListener("pointermove", function (e) {
          var p = ptr[e.pointerId]; if (!p) return;
          var n = Object.keys(ptr).length;
          if (n === 1) { x += e.clientX - p.x; y += e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; paint(); }
          else if (n === 2) {
            p.x = e.clientX; p.y = e.clientY;
            if (last && last.d > 0) setZoom(last.z * dist() / last.d, S / 2, S / 2);
          }
        });
        function up(e) { delete ptr[e.pointerId]; last = null; if (!Object.keys(ptr).length) stage.classList.remove("is-drag"); }
        stage.addEventListener("pointerup", up); stage.addEventListener("pointercancel", up);
        stage.addEventListener("wheel", function (e) { e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08), S / 2, S / 2); }, { passive: false });
        stage.addEventListener("keydown", function (e) {
          var st = 12, k = e.key;
          if (k === "ArrowLeft") x += st; else if (k === "ArrowRight") x -= st; else if (k === "ArrowUp") y += st; else if (k === "ArrowDown") y -= st;
          else if (k === "+" || k === "=") { setZoom(zoom * 1.1, S / 2, S / 2); e.preventDefault(); return; }
          else if (k === "-") { setZoom(zoom / 1.1, S / 2, S / 2); e.preventDefault(); return; }
          else return;
          e.preventDefault(); paint();
        });
        range.addEventListener("input", function () { setZoom(Number(range.value), S / 2, S / 2); });
        var prevFocus = document.activeElement, prevOverflow = document.body.style.overflow;
        function close() { document.removeEventListener("keydown", onKey, true); ov.remove(); document.body.style.overflow = prevOverflow; URL.revokeObjectURL(url); try { prevFocus && prevFocus.focus(); } catch (er) { } }
        function onKey(e) { if (e.key === "Escape") { e.stopPropagation(); close(); cancel(); } }
        noBtn.addEventListener("click", function () { close(); cancel(); });
        ov.addEventListener("pointerdown", function (e) { if (e.target === ov) { close(); cancel(); } });
        okBtn.addEventListener("click", function () {
          var sc = base * zoom, c = document.createElement("canvas"); c.width = c.height = 512;
          var g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, 512, 512);
          g.drawImage(img, -x / sc, -y / sc, S / sc, S / sc, 0, 0, 512, 512);
          c.toBlob(function (b) {
            close();
            if (b) ok(b); else bad(new Error("Не удалось обработать фото."));
          }, "image/jpeg", 0.92);
        });
        document.addEventListener("keydown", onKey, true);
        document.body.style.overflow = "hidden";
        document.body.append(ov);
        okBtn.focus();
      };
      img.src = url;
    });
  }

  /* уменьшаем фото до 192 px: Storage не нужен, картинка хранится строкой в профиле */
  function shrink(file, side, limit) {
    side = side || 192; limit = limit || 100000;
    return new Promise(function (ok, bad) {
      var img = new Image(), url = URL.createObjectURL(file);
      img.onload = function () {
        var s = side, c = document.createElement("canvas"); c.width = c.height = s;
        var sq = Math.min(img.width, img.height), sx = (img.width - sq) / 2, sy = (img.height - sq) / 3;
        c.getContext("2d").drawImage(img, sx, Math.max(0, sy), sq, sq, 0, 0, s, s);
        URL.revokeObjectURL(url);
        var q = 0.85, d = c.toDataURL("image/jpeg", q);
        while (d.length > limit && q > 0.3) { q -= 0.15; d = c.toDataURL("image/jpeg", q); }
        d.length > limit * 1.2 ? bad(new Error("Фото слишком тяжёлое. Выберите другое.")) : ok(d);
      };
      img.onerror = function () { URL.revokeObjectURL(url); bad(new Error("Не удалось открыть изображение.")); };
      img.src = url;
    });
  }

  /* пересчёт счётчиков по всем видимым комментариям и сводок по всем оценкам (только администратор).
     Читает ВСЕ видимые комментарии и ВСЕ оценки сайта: это самое дорогое действие для бесплатного лимита, нажимать редко. */
  var RECOUNT_KEY = "sg:lastRecount";
  function lastRecount() { try { var t = +store().getItem(RECOUNT_KEY); return t ? t : 0; } catch (e) { return 0; } }
  function recountWhen() {
    var t = lastRecount();
    if (!t) return "Пересчёт на этом устройстве ещё не запускали.";
    var d = new Date(t), p = function (x) { return (x < 10 ? "0" : "") + x; };
    return "Последний пересчёт с этого устройства: " + p(d.getDate()) + "." + p(d.getMonth() + 1) + "." + d.getFullYear() + " " + p(d.getHours()) + ":" + p(d.getMinutes()) + ".";
  }
  function recountBuzz() {
    var cw = weekOf(Date.now()), by = {}, n = 0, rated = {}, rn = 0, reads = 0;
    return fb.f.getDocs(fb.f.query(fcol("comments"), fb.f.where("status", "==", "visible"))).then(function (s) {
      reads += s.size;
      s.forEach(function (d) {
        var x = d.data(); if (!x.numberId) return;
        var o = by[x.numberId] || (by[x.numberId] = { total: 0, w: 0 });
        o.total++; n++;
        if (x.createdAt && x.createdAt.toMillis && weekOf(x.createdAt.toMillis()) === cw) o.w++;
      });
      return fb.f.getDocs(fcol("buzz"));
    }).then(function (old) {
      reads += old.size;
      old.forEach(function (d) { if (!by[d.id]) by[d.id] = { total: 0, w: 0 }; });
      var ids = Object.keys(by), jobs = [];
      for (var i = 0; i < ids.length; i += 400) {
        var b = fb.f.writeBatch(fb.db);
        ids.slice(i, i + 400).forEach(function (id) { b.set(buzzRef(id), { total: by[id].total, wkn: cw * 10000 + Math.min(by[id].w, 9999) }); });
        jobs.push(b.commit());
      }
      return Promise.all(jobs);
    }).then(function () {
      return fb.f.getDocs(fcol("ratings"));
    }).then(function (rs) {
      reads += rs.size;
      rs.forEach(function (d) {
        var x = d.data(), id = x.numberId;
        if (!id || !AGG_KEYS.every(function (k) { return typeof x[k] === "number" && x[k] >= 1 && x[k] <= 5; })) return;   // неполные оценки в сводку не входят
        var o = rated[id] || (rated[id] = { n: 0, absent: 0, idea: 0, comp: 0, perf: 0, stage: 0, overall: 0 });
        o.n++; rn++;
        if (x.ctx === "absent") o.absent++;
        AGG_KEYS.forEach(function (k) { o[k] += x[k]; });
      });
      return fb.f.getDocs(fcol("rateAgg"));
    }).then(function (old) {
      reads += old.size;
      old.forEach(function (d) { if (!rated[d.id]) rated[d.id] = { n: 0, absent: 0, idea: 0, comp: 0, perf: 0, stage: 0, overall: 0 }; });
      var ids = Object.keys(rated), jobs = [];
      for (var i = 0; i < ids.length; i += 400) {
        var b = fb.f.writeBatch(fb.db);
        ids.slice(i, i + 400).forEach(function (id) { b.set(fdoc("rateAgg/" + id), rated[id]); });
        jobs.push(b.commit());
      }
      return Promise.all(jobs);
    }).then(function () {
      try { store().setItem(RECOUNT_KEY, String(Date.now())); } catch (e) { }
      cdrop("ragg:");
      return "Готово: комментариев — " + n + " (номеров " + Object.keys(by).length + "), оценок — " + rn + " (номеров " + Object.keys(rated).length + "). Прочитано документов: " + reads + ".";
    });
  }

  /* ------------------------------------------------------------ самое обсуждаемое: полоса на главной и страница /hot/ */
  function hotMeta() { try { return JSON.parse(document.getElementById("hot-json").textContent) || {}; } catch (e) { return {}; } }
  function loadHot(kind, lim, fresh) {
    var base = weekOf(Date.now()) * 10000;
    return cached("hot:" + kind + lim + (kind === "w" ? ":" + weekOf(Date.now()) : ""), TTL.pub, fresh === true, function () {
      var q = kind === "w"
        ? fb.f.query(fcol("buzz"), fb.f.where("wkn", ">", base), fb.f.orderBy("wkn", "desc"), fb.f.limit(lim))
        : fb.f.query(fcol("buzz"), fb.f.where("total", ">", 0), fb.f.orderBy("total", "desc"), fb.f.limit(lim));
      return fb.f.getDocs(q).then(function (s) {
        return s.docs.map(function (d) { var x = d.data(); return { id: d.id, n: kind === "w" ? (x.wkn || 0) - base : x.total || 0 }; });
      });
    });
  }
  function hotWord(n) { return n + " " + plural(n, "комментарий", "комментария", "комментариев"); }
  function hotCard(meta, it, tag) {
    var m = meta[it.id];
    if (!m) return null;
    var img = el("img", { src: ROOT + "img/" + encodeURIComponent(it.id) + "/card.webp", width: "160", height: "120", alt: "", loading: "lazy", decoding: "async" });
    return el("a", { class: "hot-card", href: ROOT + "n/" + encodeURIComponent(it.id) + "/" }, img,
      el("span", { class: "hot-t" }, el("b", { text: m[0] }), m[1] ? el("small", { text: m[1] }) : null, el("small", { text: m[2] || "" }),
        el("span", { class: "hot-n", text: hotWord(it.n) })));
  }
  function initHot() {
    var strip = document.getElementById("hot-strip"), page = document.getElementById("hot-page");
    if (!strip && !page) return;
    var meta = hotMeta();
    if (strip) {
      /* данные берутся с сервера только когда человек раскрыл блок; после обновления страницы блок снова свёрнут */
      var row = document.getElementById("hot-row"), done = false;
      var openStrip = function () {
        if (done || !strip.open) return;
        done = true;
        clear(row).append(el("li", { class: "hot-wait" }, skeletonList(2, "hot")));
        loadHot("a", 5).then(function (arr) {
          var cards = (arr || []).map(function (it) { return hotCard(meta, it); }).filter(Boolean);
          clear(row);
          if (!cards.length) { row.append(el("li", { class: "hot-wait" }, emptyState("Пока никто не комментировал", "Откройте номер и напишите первым.", el("a", { class: "btn btn-s", href: ROOT || "./", text: "Выбрать номер" }), "✎"))); return; }
          cards.forEach(function (c) { row.append(el("li", null, c)); });
        }, function (e) {
          done = false;
          clear(row).append(el("li", { class: "hot-wait" }, errorState("Не удалось загрузить: " + errText(e), openStrip)));
        });
      };
      strip.addEventListener("toggle", openStrip);
    }
    if (page) {
      var wk = document.getElementById("hot-week"), all = document.getElementById("hot-all");
      var fill = function (box, kind, lim, emptyTitle, emptyText) {
        clear(box).append(skeletonList(3, "hot"));
        return loadHot(kind, lim).then(function (arr) {
          var items = (arr || []).filter(function (it) { return meta[it.id]; }).map(function (it, i) {
            return el("li", null, el("span", { class: "hot-rank", text: String(i + 1) }), hotCard(meta, it));
          });
          clear(box);
          if (!items.length) { box.append(emptyState(emptyTitle, emptyText, el("a", { class: "btn btn-s", href: ROOT || "./", text: "Выбрать номер" }), "✎")); return; }
          var ol = el("ol", { class: "hot-list" });
          items.forEach(function (li) { ol.append(li); });
          box.append(ol);
        }, function (e) { clear(box).append(errorState("Не удалось загрузить: " + errText(e), function () { fill(box, kind, lim, emptyTitle, emptyText); })); });
      };
      fill(wk, "w", 5, "На этой неделе пока тихо", "Комментарии, оставленные с понедельника, появятся здесь. Откройте номер и напишите первым.");
      fill(all, "a", 20, "Пока никто не комментировал", "Когда появятся комментарии, здесь будут самые обсуждаемые номера.");
    }
  }

  /* ------------------------------------------------------------ настройки профиля
     Здесь всё личное: фото, ник, соцсети, «о себе», лимиты и выход. Публичное (номера, комментарии, оценки) лежит на странице человека. */
  function initSettings() {
    var box = document.getElementById("settings");
    if (!box) return;
    var tab = location.hash === "#limits" ? "limits" : "main";
    var usage = null, usageErr = false, prof = null, started = false;

    function loadUsage() {
      usageErr = false;
      return Promise.all([readUsage("d"), readUsage("m")]).then(function (r) { usage = { d: r[0], m: r[1] }; },
        function () { usage = null; usageErr = true; });
    }
    function loadProf() {
      var ids = approvedPids();
      if (!ids.length) { prof = null; return Promise.resolve(); }
      return ownProfile(ids[0]).then(function (p) { prof = p || {}; }, function () { prof = {}; });
    }
    function left(kind, field, max) { return usage ? Math.max(0, max - ((usage[kind] && usage[kind][field]) || 0)) : null; }
    function card(title, hint) {
      return el("section", { class: "set-card" }, el("h2", { text: title }), hint ? el("p", { class: "c-hint", text: hint }) : null);
    }
    function prefsCard() {
      var on = true;
      try { on = localStorage.getItem("sg:numNav") !== "0"; } catch (e) { }
      var c = card("Просмотр номеров", "Когда включено, на странице номера есть стрелки «предыдущий / следующий» между номерами одного концерта и работают клавиши ← и →.");
      var inp = el("input", { type: "checkbox", checked: on, id: "set-num-nav" });
      inp.addEventListener("change", function () {
        try { localStorage.setItem("sg:numNav", inp.checked ? "1" : "0"); } catch (e) { }
        toast(inp.checked ? "Переключение между номерами включено." : "Переключение между номерами выключено.");
      });
      c.append(el("label", { class: "set-check", for: "set-num-nav" }, inp, el("span", { text: "Переключаться между номерами в концерте" })));
      laterControl(c);
      return c;
    }
    function reloadAll() { usage = null; return Promise.all([loadUsage(), loadProf()]).then(draw); }

    function avatarCard() {
      var u = state.user, c = card("Фото", "Фото можно менять " + LIM.avatars + " раза в месяц. Оно одно на аккаунт и на подтверждённую страницу: после одобрения появится рядом с комментариями и на странице. Подойдёт любая картинка: окно поможет выбрать, что войдёт в круг.");
      var l = left("m", "avatars", LIM.avatars);
      if (l !== null) c.append(el("p", { class: "c-hint", text: "Осталось смен в этом месяце: " + l + " из " + LIM.avatars + "." }));
      c.append(el("p", { class: "c-hint", text: "На другом устройстве фото в вашем аккаунте может поменяться не сразу, а через какое-то время (до двух недель). Чтобы увидеть новое фото быстрее, выйдите из профиля и войдите снова." }));
      var file = el("input", { type: "file", accept: "image/*", "aria-label": "Выбрать фото", hidden: true, onchange: function () {
        var f = file.files[0]; if (!f) return;
        file.value = "";
        avatarLimitLeft().then(function () { return cropDialog(f); }).then(function (blob) {
          note(c, "Загружаем…");
          return setMyAvatar(blob).then(function () { return reloadAll(); });
        }).catch(function (e) {
          if (e && e.cancelled) return;
          note(c, e && e.code ? errText(e) : (e && e.message) || "Не удалось загрузить фото.", "err");
        });
      } });
      c.append(el("div", { class: "set-photo" }, avatarNode(u.uid, myName(), "xl"),
        el("div", { class: "set-photo-btns" },
          el("button", { type: "button", class: "btn", text: avatars[u.uid] ? "Заменить фото" : "Выбрать изображение", onclick: function () { file.click(); } }),
          avatars[u.uid] && el("button", { type: "button", class: "linkbtn", text: "Убрать фото", onclick: function () {
            clearMyAvatar().then(function () { draw(); }, function (e) { note(c, errText(e), "err"); }); } }))), file);
      return c;
    }
    function nameCard() {
      var u = state.user, ids = approvedPids(), shown = (ids.length && peopleNames[ids[0]]) || u.displayName || "Без имени";
      var c = card("Имя", "Имя нельзя изменить: оно остаётся таким же на вашей странице и в каталоге. Менять можно только ник.");
      c.append(el("input", { class: "c-input", type: "text", value: shown, readonly: true, "aria-label": "Имя" }));
      return c;
    }
    function nickCard() {
      var c = card("Ник", "Ник виден в комментариях и на вашей странице. Если он отличается от имени, имя стоит рядом в скобках. Если пишете настоящие имя и фамилию, сначала имя: «Марат Алиев». Менять можно до " + LIM.renames + " раз в месяц.");
      var l = left("m", "renames", LIM.renames);
      if (l !== null) c.append(el("p", { class: "c-hint", text: "Осталось смен в этом месяце: " + l + " из " + LIM.renames + "." }));
      var inp = el("input", { class: "c-input", type: "text", maxlength: "40", placeholder: "Например: Марат Алиев", "aria-label": "Ник" });
      inp.value = myName();
      c.append(inp, el("div", { class: "c-row" }, el("button", { type: "button", class: "btn", text: "Сохранить ник", onclick: function () {
        var nm = inp.value.trim().replace(/\s+/g, " ");
        if (nm.length < 2) { note(c, "Ник слишком короткий.", "err"); return; }
        var bad = findProfanity(nm);
        if (bad) { note(c, "Мат не проходит: слово «" + bad + "».", "err"); return; }
        setMyNick(nm).then(function () { return reloadAll(); }, function (e) { note(c, errText(e), "err"); });
      } })));
      return c;
    }
    function socialCard() {
      var u = state.user, cur = userLinks[u.uid] || {}, c = card("Соцсети", "Ссылки покажутся на вашей странице. Оставьте поле пустым, если ссылка не нужна.");
      var ins = {};
      SOC.forEach(function (sc) {
        ins[sc.k] = el("input", { class: "c-input", type: "url", inputmode: "url", maxlength: "200", placeholder: sc.ph, "aria-label": sc.label });
        ins[sc.k].value = cur[sc.k] || "";
        c.append(el("label", { class: "soc-field" }, el("span", { class: "soc-field-name soc" }, socIcon(sc.k), el("span", { text: sc.label })), ins[sc.k]));
      });
      c.append(el("div", { class: "c-row" }, el("button", { type: "button", class: "btn", text: "Сохранить ссылки", onclick: function () {
        var out = {}, bad = "";
        SOC.forEach(function (sc) { var v = cleanUrl(ins[sc.k].value); if (v === null) bad = bad || sc.label; else out[sc.k] = v; });
        if (bad) { note(c, "Ссылка «" + bad + "» не похожа на адрес сайта.", "err"); return; }
        fb.f.setDoc(fdoc("users/" + u.uid), { links: out, updatedAt: fb.f.serverTimestamp() }, { merge: true }).then(function () {
          userLinks[u.uid] = out; putUA(u.uid);
          SOC.forEach(function (sc) { ins[sc.k].value = out[sc.k]; });
          note(c, "Сохранено.", "ok");
        }, function (e) { note(c, e && e.code === "permission-denied" ? "Сервис пока не принимает ссылки. Попробуйте позже." : errText(e), "err"); });
      } })));
      return c;
    }
    function bioCard() {
      var ids = approvedPids();
      if (!ids.length) return null;
      var c = card("Страница в каталоге", "Описание и ссылка на вашей странице. Их видно всем, кто открыл страницу.");
      var ta = el("textarea", { class: "c-input", rows: "5", maxlength: "2000", "aria-label": "О себе", placeholder: "Коротко о себе" });
      ta.value = (prof && prof.bio) || "";
      var link = el("input", { class: "c-input", type: "url", maxlength: "300", "aria-label": "Ссылка на странице", placeholder: "https://vk.com/…" });
      link.value = (prof && prof.link) || "";
      c.append(
        el("label", { class: "soc-field" }, el("span", { class: "soc-field-name", text: "О себе" }), ta),
        el("label", { class: "soc-field" }, el("span", { class: "soc-field-name", text: "Ссылка" }), link),
        el("div", { class: "c-row" }, el("button", { type: "button", class: "btn", text: "Сохранить", onclick: function () {
          var l = link.value.trim();
          if (l && !/^https?:\/\//i.test(l)) { note(c, "Ссылка должна начинаться с https://", "err"); return; }
          writeProfile(ids[0], { bio: ta.value.trim(), link: l }).then(function () { return loadProf(); }).then(function () { note(c, "Сохранено.", "ok"); }, function (e) { note(c, errText(e), "err"); });
        } })));
      return c;
    }
    function footer() {
      var u = state.user, out = el("div", { class: "set-foot" });
      var viaPass = u.providerData && u.providerData.some(function (p) { return p.providerId === "password"; });
      if (viaPass && !u.emailVerified) {
        out.append(el("p", { class: "c-hint", text: "E-mail " + u.email + " пока не подтверждён." }),
          el("button", { type: "button", class: "linkbtn", text: "Отправить письмо ещё раз", onclick: function (ev) {
            fb.a.sendEmailVerification(u).then(function () { ev.target.textContent = "Письмо отправлено"; }, function (e) { toast(errText(e)); }); } }));
      }
      if (isStaff()) out.append(el("a", { class: "btn btn-ghost", href: ROOT + "admin/", text: "Кабинет" }));
      out.append(el("button", { type: "button", class: "btn btn-out", text: "Выйти из профиля", onclick: function () { signOut().then(function () { location.href = ROOT || "./"; }); } }));
      return out;
    }

    function limitRow(label, used, max, reset) {
      var rest = Math.max(0, max - used), full = rest === 0;
      return el("div", { class: "lim-row" + (full ? " is-full" : "") },
        el("div", { class: "lim-top" }, el("span", { class: "lim-name", text: label }), el("span", { class: "lim-num", text: used + " из " + max })),
        el("div", { class: "lim-bar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(max), "aria-valuenow": String(Math.min(used, max)), "aria-label": label },
          el("span", { style: "width:" + Math.min(100, Math.round(used / max * 100)) + "%" })),
        el("p", { class: "c-hint", text: (full ? "Лимит исчерпан. " : "Осталось: " + rest + ". ") + reset }));
    }
    function limitsPanel() {
      var wrap = el("div", { class: "set-panel" });
      if (usageErr) {
        var bad = card("Лимиты", "Не удалось загрузить лимиты.");
        bad.append(el("button", { type: "button", class: "btn btn-s", text: "Повторить", onclick: function () { usageErr = false; usage = null; loadUsage().then(draw); } }));
        wrap.append(bad);
        return wrap;
      }
      if (!usage) { wrap.append(loadingState("Загружаем лимиты…")); return wrap; }
      var day = card("Сегодня", "Счётчики дня обнуляются в полночь по времени Самары (UTC+4).");
      day.append(limitRow("Комментарии", usage.d.comments || 0, LIM.comments, "Новые комментарии и ответы."),
        limitRow("Лайки комментариям", usage.d.likes || 0, LIM.likes, "Лайки комментариям других людей."),
        limitRow("Добавления в плейлисты", usage.d.plAdds || 0, LIM.plAdds, "Добавление номеров в свои плейлисты."));
      var mon = card("В этом месяце", "Счётчики месяца обнуляются первого числа.");
      mon.append(limitRow("Смена фото", usage.m.avatars || 0, LIM.avatars, "Загрузка нового фото."),
        limitRow("Смена ника", usage.m.renames || 0, LIM.renames, "Имя на странице не меняется."));
      wrap.append(day, mon);
      return wrap;
    }

    function tabBtn(id, label) {
      return el("button", { type: "button", class: "set-tab" + (tab === id ? " is-on" : ""), "aria-current": tab === id ? "page" : null, text: label, onclick: function () {
        tab = id;
        try { history.replaceState(null, "", id === "limits" ? "#limits" : location.pathname + location.search); } catch (e) { }
        if (id === "limits") { usage = null; loadUsage().then(draw); }
        draw();
      } });
    }
    function draw() {
      clear(box);
      if (!state.ready) { box.append(loadingState("Загружаем настройки…")); return; }
      if (!state.user) {
        box.append(signInPrompt("Войдите, чтобы открыть настройки профиля", "Здесь фото, ник, соцсети и лимиты вашего профиля. Войти можно через Google или по e-mail."));
        return;
      }
      if (!started) { started = true; catalogInfo().then(draw, function () { }); reloadAll(); }
      var arrow = el("span", { class: "set-tab-ic" }); arrow.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      box.append(el("nav", { class: "set-tabs", "aria-label": "Разделы настроек" }, tabBtn("main", "Основные"), tabBtn("limits", "Лимиты"),
        el("a", { class: "set-tab set-tab-link", href: ownPageUrl() }, "Моя страница", arrow)));
      if (tab === "limits") { box.append(limitsPanel()); return; }
      var main = el("div", { class: "set-panel" }, avatarCard(), nameCard(), nickCard(), socialCard(), bioCard(), prefsCard(), footer());
      box.append(main);
    }
    views.push(draw);
    draw();
  }

  /* ------------------------------------------------------------ сборка сайта по кнопке
     Запускает GitHub Actions (workflow build.yml) с токеном из meta/sync. Нужна там, где
     правки должны попасть на сайт не сразу, а когда администратор сам нажмёт кнопку. */
  function ghDispatch() {
    var repo = "socgumsu/catalog";
    return fb.f.getDoc(fdoc("meta/sync")).then(function (s) {
      var pat = (s.exists() && s.data() && s.data().ghPat) || "";
      if (!pat) return "no-token";
      return fetch("https://api.github.com/repos/" + repo + "/actions/workflows/build.yml/dispatches", {
        method: "POST",
        headers: { "Authorization": "Bearer " + pat, "Accept": "application/vnd.github+json", "Content-Type": "application/json" },
        body: JSON.stringify({ ref: "main" })
      }).then(function (r) { return (r.status === 204 || r.status === 201) ? "sent" : "fail:" + r.status; },
        function () { return "fail:net"; });
    }, function () { return "fail:read"; });
  }

  /* Выбор людей: чипсы и выпадающий поиск по имени с трёх букв.
     Один и тот же редактор используется в админской правке номера и в панели «Дополнить номер». */
  function namesEditor(values, onChange, people) {
    var list = (values || []).slice();
    var pool = (people || []).filter(Boolean);
    var ul = el("ul", { class: "ed-chips" });
    var inp = el("input", {
      class: "ed-in ed-name-in", type: "text", placeholder: "Имя Фамилия",
      autocomplete: "off", "aria-autocomplete": "list", "aria-expanded": "false"
    });
    var box = el("ul", { class: "ed-suggest", hidden: true, role: "listbox" });
    var found = [], active = -1;
    function same(a, b) { return norm(a) === norm(b); }
    function has(nm) { for (var i = 0; i < list.length; i++) if (same(list[i], nm)) return true; return false; }
    function closeBox() { box.hidden = true; active = -1; inp.setAttribute("aria-expanded", "false"); }
    function paintChips() {
      clear(ul);
      if (!list.length) ul.append(el("li", { class: "ed-empty", text: "пока никого" }));
      list.forEach(function (nm, idx) {
        ul.append(el("li", { class: "ed-chip" },
          el("span", { text: nm }),
          el("button", {
            type: "button", class: "ed-x", title: "Убрать", "aria-label": "Убрать " + nm, text: "×",
            onclick: function () { list.splice(idx, 1); paintChips(); }
          })));
      });
      if (onChange) onChange(list);
    }
    function paintActive() {
      var items = box.querySelectorAll(".ed-suggest-item");
      for (var i = 0; i < items.length; i++) items[i].classList.toggle("is-active", i === active);
      if (items[active] && items[active].scrollIntoView) items[active].scrollIntoView({ block: "nearest" });
    }
    function suggest() {
      var q = norm(inp.value.trim());
      if (q.length < 3) { closeBox(); return; }
      found = pool.filter(function (nm) { return !has(nm) && norm(nm).indexOf(q) >= 0; }).slice(0, 8);
      clear(box);
      if (!found.length) {
        box.append(el("li", { class: "ed-suggest-empty", text: "Никого не нашли — имя добавится как введено." }));
      } else {
        found.forEach(function (nm, i) {
          box.append(el("li", { role: "option" },
            el("button", { type: "button", class: "ed-suggest-item", "data-i": i, text: nm })));
        });
      }
      box.hidden = false;
      active = -1;
      inp.setAttribute("aria-expanded", "true");
    }
    function pick(nm) {
      if (!nm || has(nm)) { closeBox(); return; }
      list.push(nm);
      inp.value = "";
      paintChips();
      closeBox();
      inp.focus();
    }
    function add() {
      var v = inp.value.trim();
      if (!v) { inp.focus(); return; }
      if (has(v)) { inp.value = ""; closeBox(); return; }
      pick(v);
    }
    box.addEventListener("mousedown", function (e) { e.preventDefault(); });
    box.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest(".ed-suggest-item") : null;
      if (b) pick(b.textContent);
    });
    inp.addEventListener("input", suggest);
    inp.addEventListener("focus", function () { if (inp.value.trim().length >= 3) suggest(); });
    inp.addEventListener("blur", function () { setTimeout(closeBox, 140); });
    inp.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        if (!box.hidden && active >= 0 && found[active]) pick(found[active]); else add();
      } else if (e.key === "ArrowDown") {
        if (box.hidden) suggest();
        if (found.length) { e.preventDefault(); active = (active + 1) % found.length; paintActive(); }
      } else if (e.key === "ArrowUp") {
        if (found.length) { e.preventDefault(); active = (active - 1 + found.length) % found.length; paintActive(); }
      } else if (e.key === "Escape") {
        closeBox();
      }
    });
    paintChips();
    var wrap = el("div", { class: "ed-names" }, ul,
      el("div", { class: "ed-add" },
        el("div", { class: "ed-add-field" }, inp, box),
        el("button", { type: "button", class: "btn btn-ghost btn-s", text: "Добавить", onclick: add })));
    return { el: wrap, get: function () { return list.slice(); } };
  }


  // Код дополнительных страниц загружаем после проверки роли или явного действия.
  function myNameForForm(uid) { return nicks[uid]; }
  function moduleContext() {
    return { ROOT, can, cdrop, clear, el, errText, fb, fcol, fdoc, isDenied, loadCatalogForm, myName, norm, state, toast, views,
      approveClaim, emptyState, errorState, isStaff, loadMe, loadingState, normPerms, recountBuzz, recountWhen, refreshViews,
      signInPrompt, tsMs, approvedPids, ghDispatch, myNameForForm, ownPageUrl, plural, OFFSTAGE, namesEditor };
  }
  function initOptionalPages() {
    var admin = document.getElementById("admin"), add = document.getElementById("add");
    var number = document.querySelector(".number-main");
    if (!admin && !add && !number) return;
    var script = document.querySelector('script[src*="/social.js"],script[src^="social.js"]');
    var version = script ? new URL(script.src).search : "";
    var jobs = {}, identity = "", checked = "";
    function current() {
      return state.user ? JSON.stringify([state.user.uid, state.role, state.perms]) : "";
    }
    function mount(name, box) {
      if (jobs[name]) return jobs[name];
      identity = current();
      var key = identity;
      if (box) clear(box).append(loadingState("Загружаем…"));
      jobs[name] = import("./social-" + name + ".js" + version).then(function (mod) {
        if (key !== current()) { delete jobs[name]; return; }
        return mod.default(moduleContext());
      }).catch(function (e) {
        delete jobs[name];
        if (key !== current()) return;
        console.error(e);
        if (box) clear(box).append(errorState("Не удалось открыть раздел.", function () { location.reload(); }));
        else toast("Не удалось загрузить форму. Обновите страницу.");
      });
      return jobs[name];
    }
    function checkAccess() {
      if (!state.ready) return;
      // После смены аккаунта не оставляем открытые формы с данными прошлого владельца.
      if (identity && identity !== current()) { location.reload(); return; }
      if (admin || add) {
        var box = admin || add;
        if (!state.user) {
          checked = "";
          clear(box).append(signInPrompt(admin ? "Войдите в кабинет" : "Войдите, чтобы добавить в каталог",
            admin ? "Кабинет доступен администраторам и редакторам сайта." : "Войти можно через Google или по e-mail."));
        } else if (admin && !isStaff()) {
          if (checked !== state.user.uid) {
            checked = state.user.uid;
            clear(box).append(loadingState("Проверяем доступ…"));
            loadMe(state.user, true).then(refreshViews);
            return;
          }
          clear(box).append(emptyState("Кабинет только для администраторов и редакторов", "Проверьте, что вошли с адресом из приглашения."));
        } else { mount(admin ? "admin" : "add", box); return; }
        if (window.SGSlow && window.SGSlow.done) window.SGSlow.done();
      }
      if (number && state.user && can("catalog")) mount("editor");
    }
    views.push(checkAccess);
    if (number) document.querySelectorAll("[data-inline-add]").forEach(function (a) {
      a.addEventListener("click", function (event) {
        if (!state.ready || !state.user) return;
        event.preventDefault();
        var key = current();
        mount(can("catalog") ? "editor" : "suggest").then(function (open) {
          if (open && key === current()) open();
        });
      });
    });
  }

  /* ------------------------------------------------------------ запуск */
  var slot = document.getElementById("auth-slot");
  load().then(function () {
    initNumber(); initOptionalPages(); initPlaylistAdd(); initPerson(); initUserPage(); initPlPage(); initSettings(); initHot();
    views.unshift(drawAuth);
    fb.a.onAuthStateChanged(fb.auth, function (user) { loadMe(user).then(refreshViews); });
  }, function (e) {
    console.error(e);
    if (slot) slot.textContent = "";
    var cm = document.getElementById("comments");
    if (cm) cm.append(errorState("Сервис комментариев сейчас недоступен.", function () { location.reload(); }));
  });
})();
