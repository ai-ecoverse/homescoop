import re
import sys
import tarfile

tgz, top = sys.argv[1:3]
HEADING = "Licenses and Acknowledgements for Incorporated Software"
with tarfile.open(tgz) as t:
    rst = t.extractfile(f"{top}/Doc/license.rst").read().decode("utf-8")
    lines = rst.split("\n")
    if HEADING not in lines:
        sys.exit(f"homescoop wasix-python: no '{HEADING}' in Doc/license.rst")
    lines = lines[lines.index(HEADING):]
    out, i = [], 0
    while i < len(lines):
        m = re.match(r"^\.\. literalinclude:: \.\./(\S+)$", lines[i])
        if not m:
            out.append(lines[i])
            i += 1
            continue
        i += 1
        while i < len(lines) and re.match(r"^\s+:[\w-]+:", lines[i]):
            i += 1
        out.append(t.extractfile(f"{top}/{m[1]}").read().decode("utf-8").rstrip("\n"))
text = "\n".join(out)
if re.search(r"^\s*\.\. (literalinclude|include)::", text, re.M):
    sys.exit("homescoop wasix-python: Doc/license.rst still has an include directive")
if "Clark Cooper" not in text:
    sys.exit("homescoop wasix-python: no expat notice in the CPython licences")
sys.stdout.write(text)
