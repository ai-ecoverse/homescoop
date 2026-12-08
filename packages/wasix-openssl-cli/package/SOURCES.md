# Sources

| source | sha256 |
| --- | --- |
| https://github.com/openssl/openssl/releases/download/openssl-3.5.10/openssl-3.5.10.tar.gz | `809c73022dfbda5dc7c6c6908cb838d59cbbace61c02f4e6b5cbf0b3c456ca03` |
| https://curl.se/ca/cacert-2026-09-25.pem | `a41b5d356aea97a529fe27e0f7316d2f9d946d75927476cf9cf1b90637d00505` |

Toolchain: wasixcc with @ai-ecoverse/wasix-sysroot 2025.9.30-44. `patches/` are applied to the OpenSSL tree.

Build recipe: https://github.com/ai-ecoverse/homescoop/tree/main/packages/wasix-openssl-cli
