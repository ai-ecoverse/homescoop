# Sources

| source | sha256 |
| --- | --- |
| https://github.com/openssl/openssl/releases/download/openssl-3.5.10/openssl-3.5.10.tar.gz | `809c73022dfbda5dc7c6c6908cb838d59cbbace61c02f4e6b5cbf0b3c456ca03` |
| https://curl.se/ca/cacert-2026-12-03.pem | `e356a5219f234da64b8589947e3a6f1ed9fc0906358c8d354d804bf3c0ff2f12` |

Toolchain: wasixcc with @ai-ecoverse/wasix-sysroot 2025.9.30-44. `patches/` are applied to the OpenSSL tree.

Build recipe: https://github.com/ai-ecoverse/homescoop/tree/main/packages/wasix-openssl-cli
