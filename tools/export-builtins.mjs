// 导出内置来源为可分享的插件 JSON 文件（便于开源分发/手动导入）
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { builtinPlugins, builtinCatalog } from '../android/assets/www/js/engine.js';
import { serializePlugin } from '../android/assets/www/js/core.js';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'android', 'assets', 'www', 'plugins');
mkdirSync(outDir, { recursive: true });

let n = 0;
for (const p of builtinPlugins()) {
  const file = join(outDir, p.id + '.mangahub.json');
  writeFileSync(file, serializePlugin(p), 'utf8');
  n++;
  console.log('wrote', file);
}

// 远程源商店清单示例
const catalog = builtinCatalog().map((it) => it.plugin);
writeFileSync(join(outDir, 'store.json'), JSON.stringify({ schema: 'nangong.store/1', plugins: catalog }, null, 2), 'utf8');
console.log('wrote', join(outDir, 'store.json'), '| plugins:', n, '+ store list');
