"""Статические данные для сайта: аватары пользователей и пустые сводки оценок.

Запускается в GitHub Actions после сборки сайта (секрет GOOGLE_SA_JSON):

1. Выгружает users/* (аватар, ник, имя, ссылки) в site/avatars.json — страницы
   берут фото и имена из одного файла, а не читают документы из Firestore.
   Раз в сутки при сборке этого достаточно: смена аватара появится на сайте
   после ближайшей сборки.
2. Создаёт rateAgg/<номер> с нулями там, где сводки ещё нет: страница номера
   читает один документ вместо всех оценок.

Скрипт идемпотентный: повторный запуск ничего не ломает и не перезаписывает
существующие сводки.
"""
import base64
import hashlib
import io
from PIL import Image
import json
from urllib.parse import urlencode, quote
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import apply_edits as ae  # noqa: E402

_SA = ae.service_account() or {}
PROJECT = os.environ.get("FIREBASE_PROJECT") or _SA.get("project_id") or "socgum-catalog-sandbox"
ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
BASE = f"{ae.FS}/projects/{PROJECT}/databases/(default)/documents"


def list_docs(token, coll, page=300):
    """Только используемые поля. Держим в памяти одну страницу."""
    masks = {"users": ["avatar", "avatarStatus", "name", "nick", "links"], "rateAgg": ["n"]}
    params = {"pageSize": page, "mask.fieldPaths": masks[coll]}
    while True:
        data = ae.api(f"{BASE}/{coll}?" + urlencode(params, doseq=True), token)
        yield from data.get("documents", [])
        if not data.get("nextPageToken"):
            break
        params["pageToken"] = data["nextPageToken"]


def doc_id(doc):
    return doc.get("name", "").rsplit("/", 1)[-1]


def text(fields, key):
    v = (fields or {}).get(key) or {}
    return v.get("stringValue", "")


def publish_editor(token):
    # Один атомарный commit, чтобы части от разных сборок не смешивались.
    text = (ROOT / "_tmp" / "editor.json").read_text(encoding="utf-8")
    version = hashlib.sha256(text.encode()).hexdigest()
    prefix = f"projects/{PROJECT}/databases/(default)/documents/editorData/"
    current = ae.api(f"{BASE}/editorData/current", token, quiet=True)
    if current.get("_error") not in (None, 404):
        raise RuntimeError("Не удалось проверить версию редактора")
    old = current.get("fields", {})
    if old.get("version", {}).get("stringValue") == version:
        return
    parts = [text[i:i + 180000] for i in range(0, len(text), 180000)]
    writes = []
    for i, part in enumerate(parts):
        fields = {"version": {"stringValue": version}, "text": {"stringValue": part}}
        writes.append({"update": {"name": prefix + f"part-{i}", "fields": fields}})
    for i in range(len(parts), int(old.get("parts", {}).get("integerValue", 0))):
        writes.append({"delete": prefix + f"part-{i}"})
    fields = {"version": {"stringValue": version}, "parts": {"integerValue": str(len(parts))}}
    writes.append({"update": {"name": prefix + "current", "fields": fields}})
    ae.api(BASE + ":commit", token, method="POST", data={"writes": writes})


def public_user(f):
    return {
        "a": text(f, "avatar") if text(f, "avatarStatus") == "approved" else "",
        "n": text(f, "nick"), "m": text(f, "name"),
        "l": ae.plain(f.get("links") or {}) or {},
    }


def thumbnail(value, site):
    """Не публикуем исходники и внешние URL. В JSON остаётся имя файла."""
    if not value.startswith("data:image/") or ";base64," not in value or len(value) > 40000:
        return ""
    try:
        raw = base64.b64decode(value.split(",", 1)[1], validate=True)
        with Image.open(io.BytesIO(raw), formats=["JPEG", "PNG", "WEBP"]) as img:
            if max(img.size) > 512:
                return ""
            suffix = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp"}[img.format]
            img.verify()
    except (ValueError, SyntaxError, OSError, Image.DecompressionBombError):
        return ""
    key = hashlib.sha256(raw).hexdigest() + "." + suffix
    folder = site / "avatars"
    folder.mkdir(exist_ok=True)
    (folder / key).write_bytes(raw)
    return key


def existing_ratings(token):
    path = ROOT / "_tmp" / "rate-existing.json"
    if os.getenv("GITHUB_RUN_ID") and path.exists():
        project, run, attempt, ids = json.loads(path.read_text())
        if (project, run, attempt) == (PROJECT, os.environ["GITHUB_RUN_ID"], os.getenv("GITHUB_RUN_ATTEMPT")):
            return set(ids)
    return {doc_id(d) for d in list_docs(token, "rateAgg")}


def main():
    sa = ae.service_account()
    if not sa:
        print("Секрет GOOGLE_SA_JSON не задан — статические данные пропускаю…")
        return 0
    token = ae.access_token(sa)

    # 1. Аватары и имена: users/{uid} -> avatars.json
    SITE.mkdir(parents=True, exist_ok=True)
    users = {}
    for d in list_docs(token, "users"):
        uid = doc_id(d)
        f = d.get("fields", {})
        users[uid] = public_user(f)
        users[uid]["a"] = thumbnail(users[uid]["a"], SITE)
    avatars = SITE / "avatars.json"
    avatars.write_text(json.dumps(users, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Аватары: {len(users)} пользователей → site/avatars.json ({avatars.stat().st_size} байт)")

    # 2. Пустые сводки оценок для номеров, у которых их ещё нет
    catalog = json.loads((SITE / "catalog.json").read_text(encoding="utf-8"))
    numbers = [n["id"] for n in catalog["numbers"]]
    have = existing_ratings(token)
    zeros = {"n": 0, "absent": 0, "idea": 0, "comp": 0, "perf": 0, "stage": 0, "overall": 0}
    made = 0
    for nid in numbers:
        if nid in have:
            continue
        body = {"fields": {k: {"integerValue": str(v)} for k, v in zeros.items()}}
        # Конкурентная оценка между экспортами уже создала сводку. Не затираем её.
        result = ae.api(f"{BASE}/rateAgg?documentId={quote(nid, safe='')}", token, method="POST", data=body, quiet=True)
        if result.get("_error") == 409:
            continue
        if result.get("_error"):
            raise RuntimeError("Не удалось создать сводку оценок")
        made += 1
    publish_editor(token)
    print(f"Сводки оценок: создано {made}, было {len(have)}, всего номеров {len(numbers)}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print(f"::error::Ошибка обязательного шага {Path(__file__).name}: {type(exc).__name__}")
        sys.exit(1)
