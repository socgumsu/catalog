"""После сборки с demo.xlsx. Внешние подключения не используются."""
import base64
import io
import os
import json
from PIL import Image
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import check_site
import export_public as ep
import firestore_preflight as pre

check_site.check_site(ROOT / "site")
with tempfile.TemporaryDirectory() as tmp:
    path = Path(tmp)
    (path / "admin.json").write_text("{}")
    try:
        check_site.check_site(path)
    except ValueError as exc:
        assert "admin.json" in str(exc)
    else:
        raise AssertionError("admin.json не обнаружен")

for state in ["", "pending", "rejected", "approved"]:
    fields = {k: {"stringValue": v} for k, v in
              [("avatar", "small"), ("avatarBig", "large"), ("avatarStatus", state)]}
    result = ep.public_user(fields)
    assert result["a"] == ("small" if state == "approved" else "")
    assert "large" not in json.dumps(result)

with tempfile.TemporaryDirectory() as tmp:
    path = Path(tmp)
    buf = io.BytesIO()
    Image.new("RGB", (96,96), "orange").save(buf, "JPEG")
    data = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()
    key = ep.thumbnail(data, path)
    assert (path / "avatars" / key).read_bytes() == buf.getvalue()
    assert ep.thumbnail("https://example.invalid", path) == ""
    assert ep.thumbnail("data:image/jpeg;base64,QQ==", path) == ""
    assert ep.thumbnail(ep.public_user({"avatar":{"stringValue":data}, "avatarStatus":{"stringValue":"pending"}})["a"], path) == ""
    (path / "_tmp").mkdir()
    with patch.object(ep, "ROOT", path), patch.dict(os.environ, GITHUB_RUN_ID="42", GITHUB_RUN_ATTEMPT="1"):
        (path / "_tmp/rate-existing.json").write_text(json.dumps([ep.PROJECT,"42","1",["rated","zero"]]))
        with patch.object(ep.ae,"api",side_effect=AssertionError):
            assert ep.existing_ratings("test") == {"rated","zero"}
        with patch.dict(os.environ, GITHUB_RUN_ATTEMPT="2"), patch.object(ep.ae,"api",return_value={}) as api:
            assert not ep.existing_ratings("test")
            api.assert_called_once()
with patch.object(ep.ae, "api", return_value={"_error": 404}) as api:
    ep.publish_editor("test")
    writes = api.call_args.kwargs["data"]["writes"]
    raw = "".join(w["update"]["fields"]["text"]["stringValue"] for w in writes[:-1])
    assert json.loads(raw) == json.loads((ROOT / "_tmp/editor.json").read_text())
    assert writes[-1]["update"]["name"].endswith("/editorData/current")

cfg = json.loads((ROOT / "firebase/firestore.indexes.json").read_text())
entries = [{"name": "collectionGroups/" + x["collectionGroup"] + "/indexes/test",
            "queryScope": x["queryScope"], "fields": x["fields"], "state": "READY"} for x in cfg["indexes"]]
with patch.object(pre.ae, "api", return_value={"indexes": entries}):
    pre.check_indexes("demo", "test")
    entries[0]["state"] = "CREATING"
    try:
        pre.check_indexes("demo", "test")
    except SystemExit:
        pass
    else:
        raise AssertionError("Пропущен неготовый индекс")

docs = [{"name": "comments/1", "updateTime": "test"}, {"name": "comments/2", "fields": {"likeCount": {"integerValue": "7"}}}]
with patch.object(pre.ae, "api", return_value={"documents": docs}) as api:
    pre.prepare_comments("demo", "test", True)
    assert api.call_count == 2
    assert "/comments/1?" in api.call_args.args[0]
    assert "currentDocument.updateTime" in api.call_args.args[0]
print("OK")
