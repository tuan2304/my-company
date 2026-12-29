import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { openDb } from '../server/db.mjs';
import { startServer } from '../server/index.mjs';
import { Notes } from '../server/notes.mjs';
import { decide } from '../server/path-guard.mjs';
import { makeProject, removeDir, testConfig, tmpDir } from './helpers.mjs';

test('ghi chú: tự lưu, hai máy cùng sửa thì không đè mất chữ, xóa lấy lại được trong 30 ngày', () => {
  const root = tmpDir();
  const store = openDb(path.join(root, 'company.db'));
  try {
    let now = 1_000;
    const notes = new Notes(store.db, { now: () => now });
    assert.throws(() => notes.save({ text: '   ' }), /trống/);
    const { note } = notes.save({ text: 'Ý cho menu' });
    now += 1;
    const phone = notes.save({ id: note.id, rev: note.rev, text: 'Ý cho menu\nThêm trà' });
    assert.deepEqual([phone.note.id, phone.copied], [note.id, false]);
    // Máy tính vẫn đang cầm bản cũ.
    const desk = notes.save({ id: note.id, rev: note.rev, text: 'Ý cho menu\nThêm bánh' });
    assert.equal(desk.copied, true);
    assert.deepEqual(notes.list().map((n) => n.text).sort(), ['Ý cho menu\nThêm bánh', 'Ý cho menu\nThêm trà']);
    assert.equal(notes.save({ id: note.id, rev: 1, text: 'Ý cho menu\nThêm trà' }).copied, false, 'gửi lại đúng chữ đã lưu thì không tạo bản thừa');

    notes.pin(note.id, true);
    assert.equal(notes.list()[0].id, note.id, 'ghim thì lên đầu');
    notes.drop(note.id);
    assert.equal(notes.list().length, 1);
    notes.restore(note.id);
    assert.equal(notes.list().length, 2);
    notes.drop(note.id);
    now += 31 * 24 * 3600_000;
    new Notes(store.db, { now: () => now });
    notes.restore(note.id);
    assert.equal(notes.list().length, 1, 'quá 30 ngày thì xóa hẳn');
  } finally {
    store.close();
    removeDir(root);
  }
});

test('ghi chú qua máy chủ; nhân viên không mở được kho của công ty và mã của nhân viên không đọc được ghi chú', async () => {
  const root = tmpDir();
  const { project, local } = makeProject(root);
  const app = await startServer({ cfg: testConfig(root, project, local), withUi: false, log: () => {} });
  const url = `http://127.0.0.1:${app.port}`;
  const call = async (route, body) => (await fetch(`${url}${route}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  try {
    const { note } = await call('/api/notes', { text: 'Bí mật của chủ' });
    assert.equal((await call('/api/notes')).notes[0].text, 'Bí mật của chủ');
    await call(`/api/notes/${note.id}/pin`, { on: true });
    assert.equal((await call('/api/notes')).notes[0].pinned, 1);
    assert.equal((await call(`/api/notes/${note.id}/drop`, {})).notes.length, 0);
    assert.equal((await call(`/api/notes/${note.id}/restore`, {})).notes.length, 1);
    const agent = await fetch(`${app.runner.apiUrl}/api/notes`);
    assert.equal(agent.status, 404, 'cổng dành cho nhân viên không có ghi chú');
    for (const name of ['company.db', 'company.db-wal']) assert.equal(decide({ toolName: 'Read', toolInput: { file_path: path.join(root, 'data', name) }, root }).allowed, false);
  } finally {
    await app.close();
    removeDir(root);
  }
});
