# `@ai-ecoverse/wasm-patch`

[GNU patch](https://www.gnu.org/software/patch/) 2.8.1 for slicc's wasm realm.

```bash
pnpm add -g @ai-ecoverse/wasm-patch
patch -p1 < fix.diff
```

Since 2.8.1-2, for a patch whose dates name no time zone, `patch -T` reads them in
the zone that `TZ` names and `patch -Z` reads them as UTC. Older versions read
both in the browser's zone.
