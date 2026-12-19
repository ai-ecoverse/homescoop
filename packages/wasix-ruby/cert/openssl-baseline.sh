set -euo pipefail
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl -fsSL https://registry.npmjs.org/@ai-ecoverse/wasix-ruby/-/wasix-ruby-3.4.11-27.tgz -o "$work/ruby.tgz"
printf '%s  %s\n' c186eaabfb35d564243190788e0fc06f779c565e6d5893c2a7c517278cc4d073 "$work/ruby.tgz" | sha256sum -c -
export HOMESCOOP_CERT_NODE_MODULES="${HOMESCOOP_CERT_NODE_MODULES:-${RUNNER_TEMP:?}/homescoop-browser-cert-nm/node_modules}"
node scripts/gate.mjs cert-run -- node scripts/browser-cert/run.mjs --package wasix-ruby --tarball "$work/ruby.tgz" --cert packages/wasix-ruby/cert/baseline --spec openssl.mjs
