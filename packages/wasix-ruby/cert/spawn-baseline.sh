set -euo pipefail
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl -fsSL https://registry.npmjs.org/@ai-ecoverse/wasix-ruby/-/wasix-ruby-3.4.11-26.tgz -o "$work/ruby.tgz"
printf '%s  %s\n' b5ffcedad9f5bdfd239bf0ccbba9e7aba48c6f0ecaebb8904dbda78d2a844dfe "$work/ruby.tgz" | sha256sum -c -
export HOMESCOOP_CERT_NODE_MODULES="${HOMESCOOP_CERT_NODE_MODULES:-${RUNNER_TEMP:?}/homescoop-browser-cert-nm/node_modules}"
node scripts/gate.mjs cert-run -- node scripts/browser-cert/run.mjs --package wasix-ruby --tarball "$work/ruby.tgz" --cert packages/wasix-ruby/cert/baseline --spec spawn-attributes.mjs
