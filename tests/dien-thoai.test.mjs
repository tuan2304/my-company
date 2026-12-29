import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { readStatus } from '../bin/dien-thoai.mjs';
import { loadConfig, savedRemoteHost, saveRemoteHost } from '../server/config.mjs';
import { findTailscale } from '../server/tailscale.mjs';
import { removeDir, tmpDir } from './helpers.mjs';

test('đọc trạng thái Tailscale: tên máy bỏ dấu chấm cuối, chỉ lấy điện thoại', () => {
  const info = readStatus(JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'Laptop.tail1a.ts.net.' }, Peer: { a: { HostName: 'iPhone', OS: 'iOS', Online: true }, b: { HostName: 'pc', OS: 'windows' } } }));
  assert.deepEqual(info, { running: true, host: 'laptop.tail1a.ts.net', phones: [{ name: 'iPhone', online: true }] });
  assert.deepEqual(readStatus('{}'), { running: false, host: '', phones: [] });
});

test('tìm thấy tailscale.exe ở thư mục cài mặc định dù chưa có trong PATH', () => {
  const dir = tmpDir();
  try {
    assert.equal(findTailscale({ PATH: '', ProgramFiles: dir }, true), null);
    fs.mkdirSync(path.join(dir, 'Tailscale'));
    fs.writeFileSync(path.join(dir, 'Tailscale', 'tailscale.exe'), '');
    assert.equal(findTailscale({ PATH: '', ProgramFiles: dir }, true), path.join(dir, 'Tailscale', 'tailscale.exe'));
  } finally {
    removeDir(dir);
  }
});

test('tên máy đã lưu bật cổng từ xa; file hỏng hoặc chưa có thì coi như chưa bật', () => {
  const dir = tmpDir();
  const dataDir = path.join(dir, 'data');
  try {
    assert.equal(savedRemoteHost(dataDir), '');
    assert.throws(() => saveRemoteHost(dataDir, '100.64.0.1'));
    saveRemoteHost(dataDir, 'may.tail1a.ts.net');
    assert.equal(loadConfig({ projectRoot: dir, overrides: { dataDir, localDir: path.join(dir, 'local') } }).publicHost, 'may.tail1a.ts.net');
    fs.writeFileSync(path.join(dataDir, 'remote.json'), 'hỏng');
    assert.equal(savedRemoteHost(dataDir), '');
  } finally {
    removeDir(dir);
  }
});
