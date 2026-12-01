set -euo pipefail
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
url=https://registry.npmjs.org/@ai-ecoverse/wasix-python/-/wasix-python-3.15.2-1.tgz
curl -fsSL --retry 3 "$url" -o "$work/python.tgz"
printf '%s  %s\n' 0335d524455f0117d1abaf3daaa8d5d864c58d50268f40c9205e6f7c262aa2f0 "$work/python.tgz" | shasum -a 256 -c -
export HOMESCOOP_CERT_NODE_MODULES="${HOMESCOOP_CERT_NODE_MODULES:-$RUNNER_TEMP/homescoop-browser-cert-nm/node_modules}"
node scripts/gate.mjs cert-run -- node scripts/browser-cert/run.mjs --package wasix-python \
  --cert packages/wasix-python/cert/baseline --spec spawn.mjs --tarball "$work/python.tgz" \
  --kernel @ai-ecoverse/slicc-kernel@1.195.29
