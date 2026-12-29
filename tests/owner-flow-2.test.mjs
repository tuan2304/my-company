/** Sửa thêm, ý tưởng, chỉ hỏi, gửi file, nhớ ý chủ, sao lưu, giới hạn hạn mức. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import { Backup } from '../server/backup.mjs';
import { openDb } from '../server/db.mjs';
import { excelText, wordText } from '../server/documents.mjs';
import { startServer } from '../server/index.mjs';
import { imagesOf, imagesPrompt, saveImages } from '../server/owner-images.mjs';
import { Settings } from '../server/settings.mjs';
import { git, makeProject, removeDir, testConfig, tmpDir, waitFor } from './helpers.mjs';

/** Gói zip tối thiểu, đủ để thử bộ đọc Word/Excel. */
function zip(files) {
  const parts = [];
  const dir = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = zlib.deflateRawSync(Buffer.from(text));
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(8, 8);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt16LE(Buffer.byteLength(name), 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(Buffer.byteLength(name), 28);
    entry.writeUInt32LE(at, 42);
    dir.push(entry, Buffer.from(name));
    parts.push(head, Buffer.from(name), data);
    at += 30 + Buffer.byteLength(name) + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...dir, end]);
}
const WORD = zip({ 'word/document.xml': '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:t>Bảng giá</w:t></w:p><w:p><w:t>Bánh &amp; trà</w:t></w:p>' });
const EXCEL = zip({
  'xl/workbook.xml': '<sheet name="Giá" sheetId="1" r:id="rId1"/>', 'xl/_rels/workbook.xml.rels': '<Relationship Id="rId1" Target="worksheets/sheet1.xml"/>',
  'xl/sharedStrings.xml': '<si><t>Món</t></si>', 'xl/worksheets/sheet1.xml': '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1"><v>50000</v></c></row>',
});
const b64 = (buf) => `data:application/octet-stream;base64,${buf.toString('base64')}`;

test('đọc chữ trong Word và Excel', () => {
  assert.equal(wordText(WORD), '# Bảng giá\nBánh & trà');
  assert.equal(excelText(EXCEL), '## Giá\nMón\t\t50000');
  assert.throws(() => wordText(Buffer.from('không phải zip')));
});

test('gửi file: đổi ra chữ, giữ tên gốc trong lời nhắc, từ chối loại lạ', () => {
  const dir = tmpDir();
  try {
    const images = saveImages(dir, [], [{ name: 'Bảng giá.docx', data: b64(WORD) }, { name: 'gia.xlsx', data: b64(EXCEL) }, { name: 'a.pdf', data: b64(Buffer.from('%PDF-1.7 ...')) }]);
    const found = imagesOf(dir, { images });
    assert.deepEqual([found.files.length, found.docs.map((d) => d.file)], [0, ['tep-1.txt', 'tep-2.txt', 'tep-3.pdf']]);
    assert.match(fs.readFileSync(path.join(found.dir, 'tep-1.txt'), 'utf8'), /Bánh & trà/);
    const prompt = imagesPrompt(found, 'x/y');
    assert.match(prompt, /x\/y\/tep-1\.txt \(Bảng giá\.docx\)/);
    assert.doesNotMatch(prompt, /Ảnh chủ gửi/);
    assert.throws(() => saveImages(dir, [], [{ name: 'a.exe', data: b64(Buffer.from('MZ')) }]), /Chưa nhận loại file/);
    assert.throws(() => saveImages(dir, [], [{ name: 'a.docx', data: b64(Buffer.from('hỏng')) }]), /Không đọc được/);
    assert.throws(() => saveImages(dir, [], [{ name: 'a.pdf', data: b64(Buffer.from('hỏng')) }]), /không phải file PDF/);
  } finally {
    removeDir(dir);
  }
});

test('cài đặt: nhớ, quên, giới hạn hạn mức; lưu lại qua lần mở sau', () => {
  const dir = tmpDir();
  try {
    const s = new Settings(dir);
    const note = s.remember('Đừng dùng màu tím');
    assert.equal(s.remember('đừng dùng màu tím').id, note.id, 'không nhớ trùng');
    assert.throws(() => s.remember('x'));
    assert.match(new Settings(dir).withMemory({ conventions: 'Quy ước cũ' }).conventions, /Quy ước cũ\n[\s\S]*- Đừng dùng màu tím/);
    s.forget(note.id);
    const project = { conventions: 'a' };
    assert.equal(s.withMemory(project), project);
    assert.throws(() => s.setCap({ five_hour: 5 }));
    s.setCap({ five_hour: 0.7 });
    const at = Date.now() + 1000_000;
    assert.equal(s.capHit({ windows: { five_hour: { utilization: 0.69, resetsAt: at } } }), null);
    assert.deepEqual(s.capHit({ windows: { five_hour: { utilization: 0.71, resetsAt: at } } }), { window: 'five_hour', used: 0.71, limit: 0.7, resetsAt: at });
    assert.equal(s.capHit({ windows: { five_hour: { utilization: 0.9, resetsAt: 5 } } }), null, 'khung đã hồi');
    fs.writeFileSync(path.join(dir, 'settings.json'), 'hỏng');
    assert.deepEqual(new Settings(dir).get('memory'), []);
  } finally {
    removeDir(dir);
  }
});

test('sao lưu: đủ dữ liệu, không kèm PIN, giữ 7 bản, không đụng thư mục lạ', () => {
  const dir = tmpDir();
  try {
    const cfg = { sharedDataDir: path.join(dir, 'data'), sharedLocalDir: path.join(dir, 'local'), backupDir: path.join(dir, 'ban-sao') };
    openDb(path.join(cfg.sharedDataDir, 'company.db')).close();
    openDb(path.join(cfg.sharedDataDir, 'projects', 'p1', 'company.db')).close();
    fs.writeFileSync(path.join(cfg.sharedDataDir, 'auth.json'), 'PIN');
    fs.mkdirSync(cfg.sharedLocalDir);
    fs.writeFileSync(path.join(cfg.sharedLocalDir, 'project.md'), 'hồ sơ');
    fs.mkdirSync(path.join(cfg.backupDir, '2020-01-01'), { recursive: true }); // của chủ, không có file dấu
    let now = new Date(2026, 11, 1, 12).getTime();
    const settings = new Settings(cfg.sharedDataDir);
    const backup = new Backup({ cfg, settings, now: () => now });
    for (let i = 0; i < 9; i += 1) {
      backup.tick();
      backup.tick(); // trong ngày thì không chạy lại
      now += 24 * 3600_000;
    }
    assert.equal(backup.list().length, 7);
    const last = path.join(cfg.backupDir, backup.list()[0]);
    assert.ok(fs.existsSync(path.join(last, 'data', 'projects', 'p1', 'company.db')) && fs.existsSync(path.join(last, 'local', 'project.md')));
    assert.ok(!fs.existsSync(path.join(last, 'data', 'auth.json')));
    openDb(path.join(last, 'data', 'company.db')).close();
    assert.ok(fs.existsSync(path.join(cfg.backupDir, '2020-01-01')));
    assert.throws(() => backup.configure({ dir: 'tuong/doi' }), /đường dẫn đầy đủ/);
    assert.throws(() => backup.configure({ dir: path.join(cfg.sharedDataDir, 'x') }), /ngoài thư mục data/);
    assert.equal(backup.configure({ on: false }).on, false);
  } finally {
    removeDir(dir);
  }
});

// ---- Qua máy chủ ----

async function withServer(body) {
  const root = tmpDir();
  const { project, local } = makeProject(root);
  const log = path.join(root, 'claude.log');
  process.env.FAKE_CLAUDE_LOG = log;
  const app = await startServer({ cfg: testConfig(root, project, local), withUi: false, log: () => {} });
  const call = async (url, payload) => {
    const res = await fetch(app.url + url, payload === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    return { status: res.status, body: await res.json() };
  };
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  try {
    await body({ app, call, calls, project });
  } finally {
    await app.close();
    for (const k of ['FAKE_CLAUDE_LOG', 'FAKE_CLAUDE_TRIAGE', 'FAKE_CLAUDE_SCENARIO']) delete process.env[k];
    removeDir(root);
  }
}
const done = (app, id) => waitFor(() => { const t = app.store.getTask(id); if (t.status === 'failed') throw new Error(t.error); return t.status === 'done' && t; }, { label: `việc #${id} xong` });

test('sửa thêm: làm trên đúng bản cũ, xong thì nằm luôn trong kết quả gốc; đã nhận rồi vẫn nhận thêm được', () => withServer(async ({ app, call, calls, project }) => {
  process.env.FAKE_CLAUDE_TRIAGE = '{"who":"backend/backend-dev","level":"easy","title":"abc","small":true}';
  const { body } = await call('/api/quick', { prompt: 'Tạo file hello' });
  const first = await done(app, body.task.id);
  assert.equal((await call(`/api/integrate/task/${first.id}`, {})).status, 200);
  const old = git(project, 'rev-parse', first.branch);
  assert.equal((await call(`/api/followup/task/${first.id}`, { text: 'x' })).status, 400);

  // Lần sửa thêm ghi một file khác để thấy nhánh gốc có cả hai.
  process.env.FAKE_CLAUDE_FILE = 'src/them.txt';
  try {
    const { body: more } = await call(`/api/followup/task/${first.id}`, { text: 'Lần nào cũng phải thêm dấu chấm cuối câu nhé' });
    assert.equal((await call(`/api/followup/task/${first.id}`, { text: 'nữa' })).status, 400, 'đang sửa thì chưa nhận lời mới');
    const second = await done(app, more.tasks[0].id);
    assert.equal(second.member, first.member);
    assert.equal(second.base_commit, old);
    await waitFor(() => git(project, 'rev-parse', first.branch) !== old, { label: 'nhánh gốc nhận bản mới' });
    assert.match(calls().filter((c) => !c.isTriage).at(-1).prompt, /## Lời chủ\nLần nào cũng phải thêm dấu chấm/);
    assert.match(git(project, 'ls-tree', '-r', '--name-only', first.branch), /src\/them\.txt/);
    assert.equal((await call(`/api/integrate/task/${first.id}`)).body.state, 'ready', 'phần mới đưa vào tiếp được');
    assert.equal((await call(`/api/integrate/task/${second.id}`)).body.state, 'not_ready');
  } finally {
    delete process.env.FAKE_CLAUDE_FILE;
  }
}));

test('chỉ hỏi: Giám đốc trả lời, không tạo nhánh; câu trả lời lưu trong việc', () => withServer(async ({ app, call, calls, project }) => {
  const { status, body } = await call('/api/ask', { prompt: 'Trang này lưu giỏ hàng ở đâu?', docs: [{ name: 'a.txt', data: b64(Buffer.from('ghi chú')) }] });
  assert.equal(status, 201);
  const t = await done(app, body.task.id);
  assert.equal(t.kind, 'answer');
  assert.ok(t.result.length > 0);
  assert.equal(git(project, 'branch', '--list', 'company/*'), '');
  const run = calls().find((c) => !c.isTriage);
  assert.match(run.prompt, /tep-1\.txt \(a\.txt\)/);
  assert.equal(run.guard.mode, 'readonly');
}));

test('nhớ ý chủ: rút từ lời chê, chỉ khi là sở thích lâu dài; tắt được', () => withServer(async ({ app, call }) => {
  process.env.FAKE_CLAUDE_TRIAGE = '{"rule":"Không dùng màu tím trên giao diện."}';
  const epic = app.store.createEpic({ title: 'x', prompt: 'x', director: 'Minh' });
  const reject = async () => {
    app.store.updateEpic(epic.id, { status: 'awaiting_result' });
    await call(`/api/epics/${epic.id}/reject-result`, { feedback: 'Tôi không thích màu tím, đừng bao giờ dùng' });
  };
  await reject();
  await waitFor(async () => (await call('/api/settings')).body.memory.length === 1, { label: 'ghi nhớ' });
  assert.equal((await call('/api/settings')).body.memory[0].auto, true);
  assert.match(app.runner.getProject().conventions, /Không dùng màu tím/);
  await call('/api/settings/forget', { id: 1 });
  await call('/api/settings/learn', { on: false });
  await reject();
  await new Promise((r) => setTimeout(r, 500));
  assert.equal((await call('/api/settings')).body.memory.length, 0);
}));

test('giới hạn hạn mức: chạm mức thì không nhận việc mới, bỏ giới hạn thì chạy ngay', () => withServer(async ({ app, call }) => {
  app.store.setState('rate_limit', { windows: { five_hour: { utilization: 0.75, resetsAt: Date.now() + 3600_000 } }, seenAt: Date.now() });
  assert.equal((await call('/api/settings/cap', { five_hour: 0.7 })).body.capNow.limit, 0.7);
  const { body } = await call('/api/quick', { prompt: 'Tạo file hello' });
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(app.store.getTask(body.task.id).status, 'queued');
  assert.equal((await call('/api/settings/cap', { five_hour: null })).body.capNow, null);
  await done(app, body.task.id);
}));

test('ý tưởng: thêm, sửa, xóa, không thêm trùng ý công ty tự thấy', () => withServer(async ({ app, call }) => {
  assert.equal((await call('/api/ideas', { text: 'x' })).status, 400);
  const { ideas } = (await call('/api/ideas', { text: 'Thêm trang khuyến mãi' })).body;
  assert.equal((await call(`/api/ideas/${ideas[0].id}/edit`, { text: 'Trang khuyến mãi Tết' })).body.ideas[0].text, 'Trang khuyến mãi Tết');
  assert.ok(app.store.addIdea({ text: 'a', source: 'check', mark: 'm1' }));
  assert.equal(app.store.addIdea({ text: 'a', source: 'check', mark: 'm1' }), null);
  assert.equal((await call(`/api/ideas/${ideas[0].id}/drop`, {})).body.ideas.length, 1);
}));
