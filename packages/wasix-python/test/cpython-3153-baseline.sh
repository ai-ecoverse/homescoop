set -euo pipefail
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
url=https://registry.npmjs.org/@ai-ecoverse/wasix-python/-/wasix-python-3.15.2-2.tgz
curl -fsSL --retry 3 "$url" -o "$work/python.tgz"
printf '%s  %s\n' 4c526badc2ece3e07f117bef2fe918f6995355fd1b0cef8114a73dc35413ece1 "$work/python.tgz" | shasum -a 256 -c -
export HOMESCOOP_CERT_NODE_MODULES="${HOMESCOOP_CERT_NODE_MODULES:-$RUNNER_TEMP/homescoop-browser-cert-nm/node_modules}"
node scripts/gate.mjs cert-run -- node scripts/browser-cert/run.mjs --package wasix-python \
  --cert packages/wasix-python/cert/baseline --spec cpython-3153.mjs --tarball "$work/python.tgz" \
  --kernel @ai-ecoverse/slicc-kernel@1.195.29
