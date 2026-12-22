import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT_HTML = join(HERE, '..', 'monitor.html');

const result = await build({
  entryPoints: [join(HERE, 'app.js')],
  bundle: true,
  minify: true,
  legalComments: 'inline',
  format: 'iife',
  target: 'es2022',
  write: false,
  platform: 'browser',
  alias: {
    '@modelcontextprotocol/ext-apps': '@modelcontextprotocol/ext-apps/app-with-deps',
  },
});

const js = result.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');
const tpl = readFileSync(join(HERE, 'template.html'), 'utf-8');
const html = tpl.replace('/*__INLINE_BUNDLE__*/', () => js);
writeFileSync(OUT_HTML, html, 'utf-8');
console.log(`Built ${OUT_HTML} (${Buffer.byteLength(html, 'utf-8')} bytes)`);
