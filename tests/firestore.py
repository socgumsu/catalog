"""Проверка прав только в локальном эмуляторе, с вымышленными аккаунтами."""
import base64
import json
import time
from urllib.request import Request, urlopen
from urllib.error import HTTPError

ROOT = "projects/demo-catalog/databases/(default)/documents"
URL = "http://127.0.0.1:8791/v1/" + ROOT


def encode(value):
    return base64.urlsafe_b64encode(json.dumps(value).encode()).decode().strip("=")


def request(path, user="", data=None, expected=200, verified=True):
    headers = {"Content-Type": "application/json"}
    if user:
        t = int(time.time())
        payload = dict(sub=user, user_id=user, email=user + "@example.invalid", email_verified=verified,
                       iat=t, exp=t + 3600, aud="demo-catalog", iss="https://securetoken.google.com/demo-catalog",
                       firebase={"sign_in_provider": "password"})
        token = "owner" if user == "seed" else encode({"alg": "none"}) + "." + encode(payload) + "."
        headers["Authorization"] = "Bearer " + token
    body = json.dumps(data).encode() if data is not None else None
    try:
        with urlopen(Request(URL + path, body, headers), timeout=15) as result:
            status, details = result.status, result.read()
    except HTTPError as exc:
        status, details = exc.code, exc.read()
    assert status == expected, (path, user, status, expected, details[:400])
    print(status, user or "guest", path)
    if status == 200:
        return json.loads(details)


def field(x):
    if isinstance(x, list):
        return {"arrayValue": {"values": list(map(field, x))}}
    if isinstance(x, int):
        return {"integerValue": str(x)}
    return {"stringValue": x}


def write(path, fields, stamp=None):
    item = {"update": {"name": ROOT + "/" + path, "fields": {k: field(v) for k, v in fields.items()}}}
    if stamp:
        item["updateTransforms"] = [{"fieldPath": stamp, "setToServerValue": "REQUEST_TIME"}]
    return item


def commit(user, *writes, expected=200, verified=True):
    request(":commit", user, {"writes": writes}, expected, verified)


def invite(user, perms, expected, delete=True, verified=True):
    email = user + "@example.invalid"
    path = "invites/" + email
    commit("seed", write(path, dict(status="pending", role="editor", perms=["catalog", "reports"])))
    ops = [write("admins/" + user, dict(role="editor", email=email, name=user, perms=perms), "addedAt")]
    if delete:
        ops.append({"delete": ROOT + "/" + path})
    commit(user, *ops, expected=expected, verified=verified)


invite("extra", ["reports", "catalog", "build"], 403)
invite("missing", ["catalog"], 403)
invite("unverified", ["catalog", "reports"], 403, verified=False)
invite("reuse", ["catalog", "reports"], 403, delete=False)
invite("editor", ["reports", "catalog"], 200)
request("/invites/editor@example.invalid", "editor", expected=404)
commit("seed",
       write("admins/admin", dict(role="admin")),
       write("admins/legacy", dict(perms=["catalog"])),
       write("admins/mod", dict(role="editor", perms=["submissions"])),
       write("editorData/current", dict(parts=1)),
       write("users/alice", dict(avatar="small", avatarBig="big", avatarStatus="pending")),
       write("claims/p", dict(uid="alice", name="Alice", status="pending")),
       write("claims/q", dict(uid="alice", name="Alice", status="approved")),
       write("submissions/s", dict(uid="alice", status="new")),
       write("numbers/n", dict(directors=["q"])))
for user in ["", "bob", "legacy", "editor", "mod", "admin", "alice"]:
    for path, allowed in [("users/alice", ["alice", "admin", "mod"]),
                          ("claims/p", ["alice", "admin"]),
                          ("submissions/s", ["alice", "admin", "mod"]),
                          ("editorData/current", ["admin", "editor"])]:
        request("/" + path, user, expected=200 if user in allowed else 403)
    request("/claims/q", user)
for collection in ["claims", "users", "submissions"]:
    for user in ["", "bob"]:
        request("/" + collection, user, expected=403)
for user in ["alice", "bob"]:
    commit(user, write("notes/n", dict(text="test", personId="q"), "updatedAt"),
           expected=200 if user == "alice" else 403)
commit("alice", write("profiles/q", dict(avatar="big", bio="", link=""), "updatedAt"), expected=403)
commit("alice", write("profiles/q", dict(avatar="", bio="", link=""), "updatedAt"))
commit("seed", write("admins/photo", dict(role="editor", perms=["photos"])),
       write("admins/build", dict(role="editor", perms=["build"])), write("meta/sync", dict(sample="test")))
request("/submissions/s", "photo", expected=403)
request("/meta/sync", "build", expected=403)
commit("alice", write("watchLater/alice", dict(numberIds=["n"])))
request("/watchLater/alice", "alice")
for user in ["", "bob", "admin", "mod"]:
    request("/watchLater/alice", user, expected=403)
    commit(user, write("watchLater/alice", dict(numberIds=[])), expected=403)
request("/watchLater", "alice", expected=403)
for bad in [dict(numberIds=["n","n"]), dict(numberIds=list(range(201))), dict(autoRemove="yes"), dict(extra="x")]:
    commit("alice", write("watchLater/alice", bad), expected=403)
# Первый лайк для старого комментария без счётчика, затем снятие лайка.
day = time.gmtime(time.time() + 4*3600)
usage = f"usage/bob_d{day.tm_year}-{day.tm_mon}-{day.tm_mday}"
commit("seed", write("comments/old", dict(uid="alice", numberId="n", status="visible")),
       write("users/bob", dict(nick="Bob")))
def change(delta):
    return {"transform": {"document": ROOT + "/comments/old", "fieldTransforms": [
        {"fieldPath":"likeCount", "increment":field(delta)}]}}
commit("bob", write("likes/old_bob", dict(uid="bob", userName="Bob", commentId="old", numberId="n"), "createdAt"),
       change(1), write(usage, dict(uid="bob", likes=1), "updatedAt"))
assert request("/comments/old", "bob")["fields"]["likeCount"] == field(1)
commit("bob", {"delete": ROOT + "/likes/old_bob"}, change(-1))
assert request("/comments/old", "bob")["fields"]["likeCount"] == field(0)
# Владелец создаёт личный плейлист с пустым списком, выдачу по uid проверяем отдельно.
def playlist(path, ids, create=False):
    item = write(path, dict(uid="alice", name="Test", ownerName="Alice", numberIds=ids), "updatedAt")
    if create:
        item["updateTransforms"].append({"fieldPath":"createdAt", "setToServerValue":"REQUEST_TIME"})
    return item


private = "privatePlaylists/sample"
public = "playlists/sample"
commit("alice", playlist(private, [], True))
request("/" + private, "alice")
for user in ["", "bob", "admin", "mod"]:
    request("/" + private, user, expected=403)
    request("/privatePlaylists", user, expected=403)
    commit(user, {"delete":ROOT+"/"+private}, expected=403)
    commit(user, playlist(private, [], True), expected=403)
for user in ["alice", "bob"]:
    request(":runQuery", user, {"structuredQuery":{"from":[{"collectionId":"privatePlaylists"}],
        "where":{"fieldFilter":{"field":{"fieldPath":"uid"},"op":"EQUAL","value":field("alice")}}, "limit":30}},
        expected=200 if user=="alice" else 403)
# Не расходуем квоту на смену видимости. Несколько номеров и порядок должны сохраняться.
seed = playlist(public, ["n2","n1"], True)
commit("seed", seed)
def move(src, dst, uid="alice", expected=200, tamper=False):
    item = playlist(dst, [])
    item["update"]["fields"] = request("/"+src, "alice")["fields"]
    del item["update"]["fields"]["updatedAt"]
    if tamper:
        item["update"]["fields"]["numberIds"] = field(["extra"])
    commit(uid, item, {"delete": ROOT+"/"+src}, expected=expected)


commit("alice", {"delete": ROOT+"/"+private})
move(public, private, "bob", 403)
move(public, private, expected=403, tamper=True)
move(public, private)
request("/"+public, expected=404)
request("/"+private, "bob", expected=403)
assert request("/"+private, "alice")["fields"]["numberIds"] == field(["n2","n1"])
move(private, public)
assert request("/"+public)["fields"]["numberIds"] == field(["n2","n1"])
print("OK")
