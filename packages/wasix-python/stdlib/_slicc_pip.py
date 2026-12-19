"""Refuse pip installs of packages homescoop ships as WASIX natives.

PyPI has no wasm32-wasix wheels for these; pip falls back to an sdist build
(cmake/ninja/cargo/…) that hangs or fails slowly. The working builds are the
@ai-ecoverse/py-* packages, discovered via slicc.python.sitePackages: the
data tools, exposed in seven as Python data tools (pydata /
slicc-py-datatools), and the native-crypto chain (cffi, cryptography, PyNaCl,
bcrypt), installed with pnpm add -g.

Source of truth for PyPI keys / npm / catalog membership:
`scripts/homescoop-pydata-map.json` (shared with wasi-uv). Keep the dict below
identical; `scripts/test/wasi-uv-pydata-map.test.mjs` checks both.

Pure-Python packages (six, formulas, …) are not in this map and keep working
through pip. When a mapped name is already installed (pydata / py-*), pip
treats it as satisfied so dependents can resolve without --no-deps.
"""
from __future__ import annotations

import sys

# PyPI project name (PEP 503 normalized) → {npm, catalog}.
# catalog "pydata" → seven Install/Update → Python data tools; null → still
# refuse, and the hint names the npm id (matplotlib's dependencies also say
# that pydata pulls them in, _VIA_MATPLOTLIB).
# Keys must match scripts/homescoop-pydata-map.json exactly.
HOMESCOOP_PIP_NATIVE = {
    "numpy": {"npm": "@ai-ecoverse/py-numpy", "catalog": "pydata"},
    "scipy": {"npm": "@ai-ecoverse/py-scipy", "catalog": "pydata"},
    "pandas": {"npm": "@ai-ecoverse/py-pandas", "catalog": "pydata"},
    "matplotlib": {"npm": "@ai-ecoverse/py-matplotlib", "catalog": "pydata"},
    "pillow": {"npm": "@ai-ecoverse/py-pillow", "catalog": None},
    "contourpy": {"npm": "@ai-ecoverse/py-contourpy", "catalog": None},
    "kiwisolver": {"npm": "@ai-ecoverse/py-kiwisolver", "catalog": None},
    "cffi": {"npm": "@ai-ecoverse/py-cffi", "catalog": None},
    "cryptography": {"npm": "@ai-ecoverse/py-cryptography", "catalog": None},
    "pynacl": {"npm": "@ai-ecoverse/py-pynacl", "catalog": None},
    "bcrypt": {"npm": "@ai-ecoverse/py-bcrypt", "catalog": None},
}

# Not in the pydata catalog, but py-matplotlib (and so pydata) brings them.
_VIA_MATPLOTLIB = frozenset({"pillow", "contourpy", "kiwisolver"})

_CATALOG = "Python data tools"
_CATALOG_ID = "pydata"


def canonicalize(name: str) -> str:
    """PEP 503 normalization: lowercase, `_` and `.` → `-`."""
    return name.lower().replace("_", "-").replace(".", "-")


def entry(name: str) -> dict | None:
    """Map entry for a PyPI project name, or None if pip may install it."""
    if not name:
        return None
    return HOMESCOOP_PIP_NATIVE.get(canonicalize(name.partition("[")[0]))


def lookup(name: str) -> str | None:
    """npm id for a PyPI project name, or None if pip may install it."""
    e = entry(name)
    return None if e is None else e["npm"]


def hint_message(hits: list[tuple[str, str]], installed: str | None = None) -> str:
    """User-facing InstallationError text for one or more blocked packages."""
    # Preserve first-seen order; dedupe by normalized PyPI name.
    seen: set[str] = set()
    ordered: list[tuple[str, dict]] = []
    for pypi, _npm in hits:
        key = canonicalize(pypi)
        if key in seen:
            continue
        e = HOMESCOOP_PIP_NATIVE.get(key)
        if e is None:
            continue
        seen.add(key)
        ordered.append((key, e))
    if not ordered:
        return "pip cannot install this package on WASIX."
    names = ", ".join(p for p, _ in ordered)
    npms = " ".join(sorted({e["npm"] for _, e in ordered}))
    plural = "these packages" if len(ordered) > 1 else "this package"
    wants_pydata = any(e.get("catalog") == _CATALOG_ID for _, e in ordered)
    via_matplotlib = all(k in _VIA_MATPLOTLIB for k, _ in ordered)
    lines = [
        f"pip cannot install {names} on WASIX (no wasm32-wasix wheel; "
        f"building from an sdist hangs or fails).",
        "",
    ]
    if installed:
        lines[1:1] = [installed]
    if wants_pydata:
        lines.append(
            f"Install {_CATALOG} ({_CATALOG_ID}) from seven's Install/Update, or:"
        )
    elif via_matplotlib:
        # pillow / contourpy / kiwisolver: catalog null, but py-matplotlib's.
        lines.append(
            f"Install {_CATALOG} ({_CATALOG_ID}), which pulls these in via "
            f"matplotlib, or:"
        )
    else:
        # cffi / cryptography / pynacl / bcrypt: in no seven catalog.
        lines.append(f"Install the homescoop build{'s' if len(ordered) > 1 else ''}:")
    lines.append(f"  pnpm add -g {npms}")
    if wants_pydata or via_matplotlib:
        after = (
            f"After {_CATALOG_ID} is installed, dependents that need {plural} "
            f"(e.g. formulas) resolve normally"
        )
    else:
        after = (
            f"Once {'it is' if len(ordered) == 1 else 'they are'} installed, "
            f"dependents (e.g. msal, paramiko) resolve normally"
        )
    lines.extend(
        [
            "",
            "Pure-Python packages from PyPI still work (e.g. pip install six). "
            f"{after} — pip sees the py-* copies as already satisfied.",
        ]
    )
    return "\n".join(lines)


def already_installed(name: str) -> bool:
    """True when importlib.metadata can see the distribution (e.g. py-numpy)."""
    if not name:
        return False
    key = canonicalize(name.partition("[")[0])
    try:
        from importlib.metadata import distribution

        distribution(key)
        return True
    except Exception:
        return False


def refuse(name: str) -> str | None:
    """If `name` is blocked and not already installed, return the hint; else None."""
    e = entry(name)
    if e is None or already_installed(name):
        return None
    key = canonicalize(name.partition("[")[0])
    return hint_message([(key, e["npm"])])


def _installed_version(key: str) -> str:
    try:
        from importlib.metadata import version

        return version(key)
    except Exception:
        return ""


def _specifier(identifier, requirements, constraint):
    try:
        spec = getattr(constraint, "specifier", None)
        for req in requirements[identifier] if requirements is not None else ():
            ireq = req.get_candidate_lookup()[1]
            if ireq is None or ireq.req is None:
                continue
            spec = ireq.req.specifier if spec is None else spec & ireq.req.specifier
        return spec
    except Exception:
        return None


def _upgrade_to(factory, identifier, requirements, constraint, spec, installed):
    hashes = getattr(constraint, "hashes", None)
    for req in requirements[identifier] if requirements is not None else ():
        ireq = req.get_candidate_lookup()[1]
        if ireq is not None and hashes is not None:
            hashes &= ireq.hashes(trust_internet=False)
    key = canonicalize(identifier.partition("[")[0])
    found = factory._finder.find_best_candidate(project_name=key, specifier=spec, hashes=hashes)
    icans = found.applicable_candidates
    all_yanked = all(c.link.is_yanked for c in icans)
    pinned = any(s.operator == "===" or (s.operator == "==" and not s.version.endswith(".*")) for s in spec or ())
    for c in reversed(icans):
        if c.link.is_yanked and not (all_yanked and pinned):
            continue
        return c if c.version > installed else None
    return None


def refusal(factory, identifier: str, requirements=None, constraint=None, prefers_installed=True) -> str | None:
    e = entry(identifier)
    if e is None:
        return None
    dists = getattr(factory, "_installed_dists", None)
    if not isinstance(dists, dict):
        return refuse(identifier)
    key = canonicalize(identifier.partition("[")[0])
    dist = dists.get(key)
    if dist is None:
        if not already_installed(identifier):
            return hint_message([(key, e["npm"])])
        version = _installed_version(key)
        why = "--target and --ignore-installed look for another copy, as pip download and pip wheel do; a package that only needs it installs with --no-deps"
    elif getattr(factory, "_force_reinstall", False):
        version = str(dist.version)
        why = "--force-reinstall looks for another copy"
    elif not prefers_installed:
        version = str(dist.version)
        spec = _specifier(identifier, requirements, constraint)
        try:
            if spec is not None and not spec.contains(dist.version, prereleases=True):
                why = f"this install asks for {key}{spec}"
            else:
                newer = _upgrade_to(factory, identifier, requirements, constraint, spec, dist.version)
                if newer is None:
                    return None
                how = "would replace it" if newer.link.is_wheel else "pip would build from source"
                why = f"--upgrade finds {key} {newer.version}, which {how}"
        except Exception:
            why = "--upgrade looks for a newer copy"
    else:
        spec = _specifier(identifier, requirements, constraint)
        try:
            if spec is None or spec.contains(dist.version, prereleases=True):
                return None
        except Exception:
            return None
        version = str(dist.version)
        why = f"this install asks for {key}{spec}"
    have = f"{key} {version}" if version else key
    return hint_message([(key, e["npm"])], f"{have} is installed ({e['npm']}), but pip can't use it: {why}.")


_patched = False


def _patch_factory(factory_mod) -> None:
    """Wrap Factory.find_candidates so blocked names fail before any download."""
    Factory = getattr(factory_mod, "Factory", None)
    if Factory is None or getattr(Factory, "_slicc_pip_guard", False):
        return
    orig = Factory.find_candidates

    def find_candidates(self, identifier, *args, **kwargs):
        names = ("requirements", "incompatibilities", "constraint", "prefers_installed")
        given = dict(zip(names, args))
        given.update({k: v for k, v in kwargs.items() if k in names})
        msg = refusal(
            self,
            identifier,
            given.get("requirements"),
            given.get("constraint"),
            given.get("prefers_installed", True),
        )
        if msg is not None:
            from pip._internal.exceptions import InstallationError

            raise InstallationError(msg)
        return orig(self, identifier, *args, **kwargs)

    Factory.find_candidates = find_candidates
    Factory._slicc_pip_guard = True


def _wrap_factory_import() -> None:
    """Install a meta-path finder that wraps the factory module's loader."""
    import importlib.abc

    class FactoryFinder(importlib.abc.MetaPathFinder):
        def find_spec(self, fullname, path, target=None):
            mod = sys.modules.get("pip._internal.resolution.resolvelib.factory")
            if mod is not None:
                _patch_factory(mod)
            if fullname != "pip._internal.resolution.resolvelib.factory":
                return None
            for finder in sys.meta_path:
                if finder is self:
                    continue
                try:
                    spec = finder.find_spec(fullname, path, target)
                except (AttributeError, ValueError):
                    continue
                if spec is None or spec.loader is None:
                    continue
                orig_exec = getattr(spec.loader, "exec_module", None)
                if orig_exec is None:
                    return spec

                def exec_module(module, _orig=orig_exec):
                    _orig(module)
                    _patch_factory(module)

                spec.loader.exec_module = exec_module  # type: ignore[method-assign]
                return spec
            return None

    if any(isinstance(f, FactoryFinder) for f in sys.meta_path):
        return
    sys.meta_path.insert(0, FactoryFinder())


def install() -> None:
    """Idempotent: arm the pip guard for this interpreter process."""
    global _patched
    if _patched:
        return
    _patched = True
    mod = sys.modules.get("pip._internal.resolution.resolvelib.factory")
    if mod is not None:
        _patch_factory(mod)
        return
    _wrap_factory_import()
