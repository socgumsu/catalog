"""Статистика номеров для карточек и сортировок: data/stats.json.

Запускается в GitHub Actions ДО сборки сайта (секрет GOOGLE_SA_JSON).
Читает из Firestore агрегаты (одно чтение на документ, без чтения
комментариев и оценок):
  * buzz/<номер>     — поле total: сколько комментариев у номера;
  * rateAgg/<номер>  — n: сколько оценок, overall: сумма «общего впечатления».

Пишет `data/stats.json`:
  {"updated": "2026-...", "numbers": {"<id>": {"c": 12, "r": 4.5, "n": 3}}}

Файл читает build.py при рендере карточек: число комментариев и звёзды,
плюс сортировки «по обсуждению» и «по оценке». Клиент Firestore не трогает.
"""
import json
from urllib.parse import urlencode
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import apply_edits as ae  # noqa: E402

import os  # noqa: E402

_SA = ae.service_account() or {}
PROJECT = os.environ.get("FIREBASE_PROJECT") or _SA.get("project_id") or "socgum-catalog-sandbox"
ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
BASE = f"{ae.FS}/projects/{PROJECT}/databases/(default)/documents"


def list_docs(token, coll, page=300):
    """Только используемые поля. Держим в памяти одну страницу."""
    masks = {"buzz": ["total"], "rateAgg": ["n", "idea", "comp", "perf", "stage", "overall"]}
    params = {"pageSize": page, "mask.fieldPaths": masks[coll]}
    while True:
        data = ae.api(f"{BASE}/{coll}?" + urlencode(params, doseq=True), token)
        yield from data.get("documents", [])
        if not data.get("nextPageToken"):
            break
        params["pageToken"] = data["nextPageToken"]


def doc_id(doc):
    return doc.get("name", "").rsplit("/", 1)[-1]


def num(fields, key):
    v = (fields or {}).get(key) or {}
    try:
        if "integerValue" in v:
            return int(v["integerValue"])
        if "doubleValue" in v:
            return int(float(v["doubleValue"]))
    except (TypeError, ValueError):
        pass
    return 0


def main():
    sa = ae.service_account()
    if not sa:
        print("Секрет GOOGLE_SA_JSON не задан — статистику пропускаю…")
        return 0
    token = ae.access_token(sa)
    stats = {}

    for d in list_docs(token, "buzz"):
        nid = doc_id(d)
        total = num(d.get("fields"), "total")
        if total:
            stats.setdefault(nid, {})["c"] = total

    rated = 0
    existing = []
    for d in list_docs(token, "rateAgg"):
        nid = doc_id(d)
        existing.append(nid)
        f = d.get("fields")
        n = num(f, "n")
        overall = num(f, "overall")
        idea = num(f, "idea")
        comp = num(f, "comp")
        perf = num(f, "perf")
        stage = num(f, "stage")
        if n <= 0:
            continue
        # средняя сумма по 30-балльной шкале сайта:
        # 4 критерия по 5 + «общее впечатление» x2 (OVERALL_W в social.js), максимум 30
        avg = round((idea + comp + perf + stage + overall * 2) / n, 1)
        if avg <= 0:
            continue
        item = stats.setdefault(nid, {})
        item["r"] = avg
        item["n"] = n
        rated += 1

    if os.getenv("GITHUB_RUN_ID"):
        path = ROOT / "_tmp" / "rate-existing.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps([PROJECT, os.environ["GITHUB_RUN_ID"], os.getenv("GITHUB_RUN_ATTEMPT"), existing]))
    DATA.mkdir(parents=True, exist_ok=True)
    out = DATA / "stats.json"
    payload = {"updated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "numbers": stats}
    out.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Статистика: {len(stats)} номеров (с оценками {rated}) → data/stats.json ({out.stat().st_size} байт)")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print(f"::error::Ошибка обязательного шага {Path(__file__).name}: {type(exc).__name__}")
        sys.exit(1)
