import ensurepip
import importlib.metadata
import json
import os
import pyexpat
import socket
import subprocess
import sys
import sysconfig
import tempfile
import time
import venv
import xml.etree.ElementTree as ET
from http import cookies


def row(name, value):
    print(json.dumps([name, value]), flush=True)


row("version", sys.version_info[:3])
row("expat", [pyexpat.EXPAT_VERSION, ET.fromstring("<a><b>x</b></a>").find("b").text])


def cookie(key, value):
    c = cookies.SimpleCookie()
    c["sid"] = "v"
    try:
        c["sid"][key] = value
        return ["ok", c.output()]
    except cookies.CookieError as e:
        return ["CookieError", str(e)]


row("cookie", {"path": cookie("path", "/; Secure"), "domain": cookie("domain", "example.com; HttpOnly"), "comment": cookie("comment", "a; b"), "plain": cookie("path", "/app")})


def gai(host, port):
    flags = socket.AI_NUMERICHOST | getattr(socket, "AI_NUMERICSERV", 0)
    try:
        return ["ok", sorted({tuple(a[4][:2]) for a in socket.getaddrinfo(host, port, socket.AF_INET, socket.SOCK_STREAM, 0, flags)})]
    except ValueError as e:
        return ["ValueError", str(e)]
    except OSError as e:
        return [type(e).__name__, str(e)]


row("getaddrinfo", {"host": gai("127.0.0.1\0.evil.example", 80), "port": gai("127.0.0.1", b"80\0x"), "plain": gai("127.0.0.1", 80)})
row("pip", [importlib.metadata.version("pip"), ensurepip.version()])

with open(os.path.join(sysconfig.get_path("stdlib"), "build-details.json")) as f:
    bd = json.load(f)
row("build_details", {"micro": bd["language"]["version_info"]["micro"], "extensions": bd["suffixes"]["extensions"], "extension_suffix": bd["abi"].get("extension_suffix"), "ext_suffix": sysconfig.get_config_var("EXT_SUFFIX")})

old = os.umask(0o077)
try:
    d = tempfile.mkdtemp(dir="/tmp")
    venv.create(os.path.join(d, "v"), with_pip=False)
    activate = os.stat(os.path.join(d, "v", "bin", "activate")).st_mode & 0o777
finally:
    os.umask(old)
template = os.stat(os.path.join(os.path.dirname(venv.__file__), "scripts", "common", "activate")).st_mode & 0o777
row("venv", {"activate": oct(activate), "template": oct(template)})

data = bytes(range(256)) * 1024
p = subprocess.Popen(["cat"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
out, _ = p.communicate(data, timeout=120)
row("communicate", {"same": out == data, "size": len(out), "rc": p.returncode})

p = subprocess.Popen(["sleep", "3"], stdin=subprocess.PIPE)
t0 = time.monotonic()
try:
    p.communicate(data * 4, timeout=0.5)
    outcome = "returned"
except subprocess.TimeoutExpired:
    outcome = "TimeoutExpired"
elapsed = round(time.monotonic() - t0, 2)
blocking = None if p.stdin.closed else os.get_blocking(p.stdin.fileno())
p.kill()
p.wait()
row("communicate_timeout", {"outcome": outcome, "seconds": elapsed, "blocking": blocking})
