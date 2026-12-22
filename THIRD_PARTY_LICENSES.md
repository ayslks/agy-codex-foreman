# Third-Party Licenses & Notices

This repository (`agy-codex-foreman`) is licensed by its author under **MITNC-1.0** (see [`LICENSE`](./LICENSE)).

The pre-built single-file UI bundle [`ui/monitor.html`](./ui/monitor.html) statically bundles third-party open-source code, which remains strictly governed by its own upstream license(s):

## `@modelcontextprotocol/ext-apps` (v2.2.0)

- **Repository**: https://github.com/modelcontextprotocol/ext-apps
- **License**: MIT License
- **Usage**: Bundled into `ui/monitor.html` via `ui/src/build.mjs` (`legalComments: 'inline'`) for MCP Apps host handshake, theming, tool invocation, and `sendMessage` transport.

## `esbuild` (build-time only)

- **Repository**: https://github.com/evanw/esbuild
- **License**: MIT License
- **Usage**: Build-time bundler invoked by `ui/src/build.mjs`; not distributed in `ui/monitor.html`.
