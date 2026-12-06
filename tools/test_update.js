'use strict';
// Проверка обновлений на локальном «поддельном GitHub»: разбор адреса, сравнение версий, выбор файла,
// загрузка с редиректом, SHA-256, отмена, ошибки 404/403.
const http = require('http'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const payload = crypto.randomBytes(300000), sha = crypto.createHash('sha256').update(payload).digest('hex');
let mode = 'ok';
const srv = http.createServer((req, res) => {
  const base = `http://127.0.0.1:${srv.address().port}`;
  if (req.url === '/repos/ivan/frameforge/releases/latest') {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ tag_name: 'v1.2.0', name: 'Новая версия', body: 'Что нового\n- 3D', html_url: 'https://github.com/ivan/frameforge/releases/tag/v1.2.0', published_at: '2026-12-01T00:00:00Z',
      assets: [{ name: 'FrameForge-Portable-1.2.0.exe', size: payload.length, browser_download_url: base + '/dl/p', digest: 'sha256:' + sha },
               { name: 'FrameForge-Setup-1.2.0.exe', size: payload.length, browser_download_url: base + '/redir', digest: 'sha256:' + (mode === 'badsum' ? '0'.repeat(64) : sha) }] }));
  } else if (req.url === '/repos/ivan/none/releases/latest') { res.statusCode = 404; res.end('{}'); }
  else if (req.url === '/repos/ivan/limited/releases/latest') { res.statusCode = 403; res.end('{}'); }
  else if (req.url === '/redir') { res.statusCode = 302; res.setHeader('location', '/dl/s'); res.end(); }
  else if (req.url.startsWith('/dl/')) { res.setHeader('content-length', payload.length); res.end(payload); }
  else { res.statusCode = 500; res.end(); }
});
srv.listen(0, '127.0.0.1', async () => {
  process.env.FF_GITHUB_API = `http://127.0.0.1:${srv.address().port}`;
  const upd = require('../src/updater.js');
  let bad = 0; const ok = (n, c, i = '') => { if (!c) bad++; console.log((c ? 'OK   ' : 'FAIL ') + n + (i ? ' — ' + i : '')); };
  const P = upd.parseRepo;
  ok('parseRepo: разные записи', P('ivan/frameforge') === 'ivan/frameforge' && P('https://github.com/ivan/frameforge.git') === 'ivan/frameforge' && P('github:ivan/frameforge') === 'ivan/frameforge' && P({ url: 'git+https://github.com/ivan/ff.git' }) === 'ivan/ff' && P('OWNER/REPO') === null && P('мусор') === null && P('') === null);
  const C = upd.compareVersions;
  ok('сравнение версий', C('1.2.0', '1.1.9') === 1 && C('v1.10.0', '1.9.0') === 1 && C('1.0.0', '1.0.0') === 0 && C('1.0.0', '1.0.1') === -1 && C('1.1.0-beta', '1.1.0') === -1 && C('2', '1.9.9') === 1);
  const l = await upd.fetchLatest('ivan/frameforge');
  ok('fetchLatest', l.version === '1.2.0' && l.assets.length === 2 && l.notes.includes('3D'));
  ok('pickAsset: установщик / portable', upd.pickAsset(l.assets, 'installer').name.includes('Setup') && upd.pickAsset(l.assets, 'portable').name.includes('Portable') && upd.pickAsset([{ name: 'a.zip' }], 'installer') === null);
  for (const [r, code] of [['ivan/none', 'NOT_FOUND'], ['ivan/limited', 'RATE_LIMIT'], ['', 'NO_REPO']]) {
    try { await upd.fetchLatest(r); ok('ошибка ' + code, false); } catch (e) { ok('ошибка ' + code, e.code === code, e.message.slice(0, 60)); }
  }
  const dest = path.join(os.tmpdir(), 'upd-test.exe'); const prog = [];
  const r = await upd.download(upd.pickAsset(l.assets, 'installer'), dest, { onProgress: (p) => prog.push(p.percent) });
  ok('загрузка с редиректом и проверкой SHA-256', r.verified && fs.statSync(dest).size === payload.length && prog[prog.length - 1] === 1);
  mode = 'badsum';
  const l2 = await upd.fetchLatest('ivan/frameforge');
  try { await upd.download(upd.pickAsset(l2.assets, 'installer'), dest + '2'); ok('неверная сумма отклоняется', false); } catch (e) { ok('неверная сумма отклоняется', e.code === 'CORRUPT' && !fs.existsSync(dest + '2') && !fs.existsSync(dest + '2.part')); }
  let cancelled = false;
  try { await upd.download(upd.pickAsset(l.assets, 'installer'), dest + '3', { shouldCancel: () => true }); } catch (e) { cancelled = e.code === 'CANCELLED'; }
  ok('отмена загрузки', cancelled);
  const sc = upd.portableScript('C:\\t\\new.exe', 'C:\\app\\FrameForge-Portable-1.0.0.exe', 'C:\\app\\FrameForge-Portable-1.2.0.exe');
  ok('скрипт замены portable', sc.includes('move /y "C:\\t\\new.exe" "C:\\app\\FrameForge-Portable-1.2.0.exe"') && sc.includes('del /f /q "C:\\app\\FrameForge-Portable-1.0.0.exe"'));
  srv.close(); console.log(bad ? 'ПРОВАЛЕНО ' + bad : 'Обновления: все проверки пройдены'); process.exit(bad ? 1 : 0);
});
