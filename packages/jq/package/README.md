# `@ai-ecoverse/wasm-jq`

[jq](https://jqlang.org/) 1.8.2 for slicc, built with bundled oniguruma
(`test` / `match` / `sub` / `gsub`).

```bash
pnpm add -g @ai-ecoverse/wasm-jq
echo '{"a":1}' | jq '.a'
```

It handles JSON nested up to 1,800 levels (upstream: 10,000), fewer in Safari-based apps; a deeper file ends in an error.

Since 1.8.2-8 `strftime` and `strflocaltime` can print the zone's name with `%Z`, and
local times follow `TZ`: `TZ=Asia/Tokyo jq -n 'now | strflocaltime("%T %Z")'`.
Older versions fail on `%Z` and use the browser's zone.
