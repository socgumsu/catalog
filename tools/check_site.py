"""Проверка артефакта Pages до публикации. Не выводит содержимое данных."""
import hashlib
import re
import json
import os
import sys
from pathlib import Path

SITE = Path(__file__).resolve().parents[1] / "site"


def check(ok, label):
    if not ok:
        raise ValueError(f"Недопустимый артефакт: {label}")


def check_site(site, published=False):
    sheet = os.environ.get("SHEET_ID", "").strip().encode()
    forbidden = [b"-----BEGIN PRIVATE KEY-----", b"-----BEGIN RSA PRIVATE KEY-----"]
    if sheet:
        forbidden.append(sheet)
    for path in site.rglob("*"):
        check(not path.is_symlink(), path.name)
        if not path.is_file():
            continue
        check(path.name not in {"admin.json", "editor.json", ".env", "service-account.json"}, path.name)
        check(path.suffix.lower() not in {".xlsx", ".key", ".pem", ".rules"}, path.name)
        if path.suffix in {".html", ".js", ".json", ".txt", ".xml", ".webmanifest", ".css"}:
            body = path.read_bytes()
            check(not any(item in body for item in forbidden), path.name)
        if path.suffix == ".json":
            check(path.parent == site and path.name in {
                "forms.json", "catalog.json", "rate.json", "avatars.json"}, path.name)
            json.loads(body)
    forms = json.loads((site / "forms.json").read_bytes())
    catalog = json.loads((site / "catalog.json").read_bytes())
    check(set(forms) == {"numbers", "people", "concerts", "directions"}, "forms")
    allowed = {
        "people": "id name",
        "concerts": "id name season date topic ctype year video video2",
        "numbers": ("id url title concert collective direction direction2 performers choreographers "
                    "about start end start2 end2 related rehearsal hasCover photos video"),
    }
    for kind, keys in allowed.items():
        check(all(set(row) == set(keys.split()) for row in forms[kind]), kind)
    check({n["id"] for n in forms["numbers"]} == {n["id"] for n in catalog["numbers"]}, "numbers")
    check(all("old_url" not in row and "row" not in row for row in catalog["numbers"]), "catalog")
    if published or (site / "avatars.json").exists():
        users = json.loads((site / "avatars.json").read_bytes())
        check(all(set(item) == {"a", "n", "m", "l"} for item in users.values()), "avatars")
        expected = {item["a"] for item in users.values() if item["a"]}
        actual = {p.name for p in (site / "avatars").glob("*")}
        check(expected == actual, "avatar files")
        for key in expected:
            check(re.fullmatch(r"[a-f0-9]{64}\.(jpg|png|webp)", key), "avatar path")
            check(hashlib.sha256((site / "avatars" / key).read_bytes()).hexdigest() == key[:64], "avatar hash")
    if published:
        check(b'demo-note' not in (site / "index.html").read_bytes(), "demo")
    print("Артефакт Pages проверен")


if __name__ == "__main__":
    check_site(SITE, "--published" in sys.argv)
