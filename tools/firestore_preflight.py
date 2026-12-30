"""Сверка индексов и одноразовая подготовка старых комментариев. По умолчанию только чтение."""
import argparse
import json
from pathlib import Path
from urllib.parse import quote, urlencode

import apply_edits as ae

ROOT = Path(__file__).resolve().parents[1]


def signature(group, fields):
    return group, tuple((f["fieldPath"], f.get("order")) for f in fields if f["fieldPath"] != "__name__")


def check_indexes(base, token):
    required = json.loads((ROOT / "firebase/firestore.indexes.json").read_text())["indexes"]
    needed = {signature(x["collectionGroup"], x["fields"]) for x in required}
    url = base + "/collectionGroups/-/indexes"
    page = ""
    while True:
        response = ae.api(url + ("?" + urlencode({"pageToken": page}) if page else ""), token)
        for x in response.get("indexes", []):
            if x["state"] == "READY" and x["queryScope"] == "COLLECTION":
                needed.discard(signature(x["name"].split("/")[-3], x["fields"]))
        page = response.get("nextPageToken")
        if not page:
            break
    if needed:
        raise SystemExit(f"Отсутствуют или строятся индексы: {sorted(needed)}")
    print("Составные индексы готовы")


def prepare_comments(base, token, apply):
    page = ""
    count = 0
    while True:
        params = {"pageSize": 100, "mask.fieldPaths": "likeCount"}
        if page:
            params["pageToken"] = page
        result = ae.api(base + "/documents/comments?" + urlencode(params), token)
        for doc in result.get("documents", []):
            if "likeCount" in doc.get("fields", {}):
                continue
            count += 1
            if apply:
                # Только отсутствующее поле. При конкурентном изменении остановиться.
                params = {"updateMask.fieldPaths": "likeCount", "currentDocument.updateTime": doc["updateTime"]}
                path = quote(doc["name"].rsplit("/", 1)[1], safe="")
                ae.api(base + "/documents/comments/" + path + "?" + urlencode(params), token,
                       method="PATCH", data={"fields": {"likeCount": {"integerValue": "0"}}})
        page = result.get("nextPageToken")
        if not page:
            break
    print("Записей без likeCount:", count)
    if count and not apply:
        raise SystemExit("Требуется подготовка комментариев до переключения сортировки")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--comments", action="store_true", help="Проверить также все старые комментарии")
    parser.add_argument("--apply", action="store_true", help="Заполнить отсутствующие likeCount нулями")
    args = parser.parse_args()
    sa = ae.service_account()
    if not sa or sa["project_id"] != json.loads((ROOT / "config.json").read_text())["firebase"]["projectId"]:
        raise SystemExit("Проверьте проект сервисного аккаунта")
    token = ae.access_token(sa)
    base = f"{ae.FS}/projects/{sa['project_id']}/databases/(default)"
    check_indexes(base, token)
    if args.comments or args.apply:
        prepare_comments(base, token, args.apply)
