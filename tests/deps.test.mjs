import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { installMissing, missingPackages } from '../server/deps.mjs';
import { REPO, removeDir, tmpDir } from './helpers.mjs';

test('biết thư viện nào còn thiếu, đủ rồi thì không chạy gì', async (t) => {
  assert.deepEqual(missingPackages(REPO), []);
  const dir = tmpDir();
  t.after(() => removeDir(dir));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'thu', dependencies: { co: '1', '@x/thieu': '1' } }));
  fs.mkdirSync(path.join(dir, 'node_modules', 'co'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', 'co', 'package.json'), '{}');
  assert.deepEqual(missingPackages(dir), ['@x/thieu']);
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"thu"}');
  assert.equal(await installMissing(dir), true);
});

test('app mở được cả khi chưa cài thư viện làm file: chỉ nạp lúc cần', () => {
  const lazy = ['docx', 'marked', 'mediabunny', 'pptxgenjs'];
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file) || !fs.existsSync(file)) return; // chữ "import" trong chuỗi mã mẫu
    seen.add(file);
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/^import\s[^;]*?from '([^']+)'/gm)) {
      assert.ok(!lazy.includes(m[1]), `${path.basename(file)} nạp ${m[1]} ngay lúc mở app`);
      if (m[1].startsWith('.')) walk(path.resolve(path.dirname(file), m[1]));
    }
  };
  walk(path.join(REPO, 'bin', 'cli.mjs'));
  assert.ok(seen.size > 30);
});
