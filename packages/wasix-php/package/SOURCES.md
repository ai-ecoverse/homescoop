# Sources

bin/php.wasm is built from these sources, with `patches/` applied to PHP:

| source | sha256 |
| --- | --- |
| [php-8.5.14.tar.xz](https://www.php.net/distributions/php-8.5.14.tar.xz) | `1aa2b57cb65747377cb76c54c21780b6fb5b1906af431f8e2812e5ab3435e17e` |
| [libxml2-2.15.4.tar.xz](https://download.gnome.org/sources/libxml2/2.15/libxml2-2.15.4.tar.xz) | `98087fd181d9070724f3fbc65c7377db03038eb92bd882374daff44940138821` |
| [sqlite-amalgamation-3550000.zip](https://www.sqlite.org/2026/sqlite-amalgamation-3550000.zip) | `c3408626159420e3096ff78825648787eb92e3e1250ecbae1ea096cfeb1fd782` |
| [@ai-ecoverse/wasix-zlib 1.4.0-1](https://registry.npmjs.org/@ai-ecoverse/wasix-zlib/-/wasix-zlib-1.4.0-1.tgz) | `0fdc6988647260b484f97675fc2824abb6771848124e2354601b57a4d121d553` |
| [@ai-ecoverse/wasix-openssl 3.5.10-1](https://registry.npmjs.org/@ai-ecoverse/wasix-openssl/-/wasix-openssl-3.5.10-1.tgz) | `15894d085fb76dcddb5b215dda1b00206fd5397aecbe423bcb6e28249c75cddf` |

SQLite has upstream's fixes for seven CVEs in FTS5 applied: [five](https://github.com/ai-ecoverse/homescoop/blob/main/packages/sqlite3/fts5-cve-fixes.patch), and [CVE-2026-161338 and CVE-2026-161339](https://github.com/ai-ecoverse/homescoop/blob/main/packages/sqlite3/fts5-flush-fixes.patch).

Build recipe: https://github.com/ai-ecoverse/homescoop/tree/main/packages/wasix-php
