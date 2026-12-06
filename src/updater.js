'use strict';
// Проверка и загрузка обновлений из GitHub Releases. Не зависит от Electron — поэтому проверяется самотестом.
const https = require('https');
const http = require('http');
const fs = require('fs');
const crypto = require('crypto');

const TEST_API = process.env.FF_GITHUB_API || ''; // для самотеста: адрес «поддельного GitHub»
const apiBase = () => TEST_API || 'https://api.github.com';

class UpdateError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** «owner/name» из строки вида owner/name, https://github.com/owner/name(.git), github:owner/name, git+https://… */
function parseRepo(input) {
  if (!input) return null;
  let s = String(typeof input === 'object' ? input.url || '' : input).trim();
  s = s.replace(/^git\+/, '').replace(/^github:/, '').replace(/^(https?|ssh|git):\/\/(www\.)?github\.com[/:]/i, '').replace(/^git@github\.com:/, '').replace(/\.git$/i, '').replace(/\/+$/, '');
  const m = s.match(/^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})/);
  if (!m || /^(OWNER|ВАШ_ЛОГИН|USER|USERNAME)$/i.test(m[1])) return null;
  return m[1] + '/' + m[2];
}

/** Сравнение версий: 1 — a новее, −1 — b новее, 0 — равны. Предрелиз (1.2.0-beta) старше релиза 1.2.0. */
function compareVersions(a, b) {
  const norm = (v) => {
    const [core, pre] = String(v || '0').trim().replace(/^v/i, '').split(/[-+]/, 2);
    return { n: core.split('.').map((x) => parseInt(x, 10) || 0), pre: String(v).includes('-') ? pre || 'pre' : '' };
  };
  const A = norm(a), B = norm(b);
  for (let i = 0; i < Math.max(A.n.length, B.n.length, 3); i++) {
    const d = (A.n[i] || 0) - (B.n[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  if (A.pre && !B.pre) return -1;
  if (!A.pre && B.pre) return 1;
  return A.pre === B.pre ? 0 : A.pre > B.pre ? 1 : -1;
}

const allowedHost = (h) => TEST_API ? true : /(^|\.)github\.com$|(^|\.)githubusercontent\.com$/i.test(h);

function get(url, { headers = {}, redirects = 6, timeout = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { reject(new UpdateError('BAD_URL', 'Некорректный адрес.')); return; }
    if (!(u.protocol === 'https:' || (TEST_API && u.protocol === 'http:')) || !allowedHost(u.hostname)) { reject(new UpdateError('BAD_URL', 'Адрес загрузки не принадлежит GitHub.')); return; }
    const lib = u.protocol === 'http:' ? http : https;
    const req = lib.get(u, { headers: { 'User-Agent': 'FrameForge-Updater', Accept: 'application/vnd.github+json', ...headers }, timeout }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirects <= 0) { reject(new UpdateError('NETWORK', 'Слишком много перенаправлений.')); return; }
        resolve(get(new URL(res.headers.location, u).toString(), { headers: { ...headers, Accept: 'application/octet-stream' }, redirects: redirects - 1, timeout }));
        return;
      }
      resolve(res);
    });
    req.on('timeout', () => req.destroy(new UpdateError('NETWORK', 'Сервер не отвечает.')));
    req.on('error', (e) => reject(e instanceof UpdateError ? e : new UpdateError('NETWORK', 'Нет соединения с GitHub.')));
  });
}

async function getJson(url) {
  const res = await get(url);
  const chunks = [];
  for await (const c of res) chunks.push(c);
  const body = Buffer.concat(chunks).toString('utf8');
  if (res.statusCode === 404) throw new UpdateError('NOT_FOUND', 'Репозиторий или релизы не найдены. Проверьте название (владелец/репозиторий) — для приватных репозиториев проверка не работает.');
  if (res.statusCode === 403 || res.statusCode === 429) throw new UpdateError('RATE_LIMIT', 'GitHub временно ограничил число запросов. Попробуйте через несколько минут.');
  if (res.statusCode !== 200) throw new UpdateError('HTTP', 'GitHub ответил ошибкой ' + res.statusCode + '.');
  try { return JSON.parse(body); } catch (e) { throw new UpdateError('HTTP', 'GitHub вернул непонятный ответ.'); }
}

/** Последний опубликованный релиз репозитория (без черновиков и предрелизов). */
async function fetchLatest(repo) {
  const r = parseRepo(repo);
  if (!r) throw new UpdateError('NO_REPO', 'Не указан репозиторий GitHub.');
  const j = await getJson(`${apiBase()}/repos/${r}/releases/latest`);
  const tag = String(j.tag_name || '');
  if (!/\d/.test(tag)) throw new UpdateError('HTTP', 'У релиза нет номера версии.');
  return {
    repo: r, tag, version: tag.replace(/^v/i, ''), name: j.name || tag, notes: String(j.body || '').trim(), url: j.html_url || `https://github.com/${r}/releases`,
    published: j.published_at || null,
    assets: (j.assets || []).map((a) => ({ name: a.name, size: a.size, url: a.browser_download_url, digest: a.digest || null })),
  };
}

/** Выбирает файл обновления: установщик (…Setup….exe) или portable-версию. */
function pickAsset(assets, mode) {
  const exe = assets.filter((a) => /\.exe$/i.test(a.name));
  const find = (re) => exe.find((a) => re.test(a.name));
  if (mode === 'portable') return find(/portable/i) || null;
  return find(/setup|install/i) || exe.find((a) => !/portable/i.test(a.name)) || null;
}

/** Скачивает файл с проверкой размера и SHA-256 (если GitHub его сообщил). */
async function download(asset, dest, { onProgress, shouldCancel } = {}) {
  const res = await get(asset.url, { headers: { Accept: 'application/octet-stream' }, timeout: 30000 });
  if (res.statusCode !== 200) { res.resume(); throw new UpdateError('HTTP', 'Не удалось скачать файл (ошибка ' + res.statusCode + ').'); }
  const total = +res.headers['content-length'] || asset.size || 0, hash = crypto.createHash('sha256');
  let got = 0, last = 0;
  const tmp = dest + '.part';
  const out = fs.createWriteStream(tmp);
  try {
    await new Promise((resolve, reject) => {
      res.on('data', (c) => {
        if (shouldCancel && shouldCancel()) { reject(new UpdateError('CANCELLED', 'Загрузка отменена.')); res.destroy(); return; }
        got += c.length; hash.update(c);
        if (!out.write(c)) { res.pause(); out.once('drain', () => res.resume()); }
        const now = Date.now();
        if (onProgress && now - last > 120) { last = now; onProgress({ got, total, percent: total ? got / total : 0 }); }
      });
      res.on('end', () => out.end(resolve));
      res.on('error', reject);
      res.on('aborted', () => reject(new UpdateError('NETWORK', 'Соединение прервано.')));
      out.on('error', reject);
    });
  } catch (e) {
    out.destroy(); try { fs.unlinkSync(tmp); } catch (_) { /* нет файла */ }
    throw e instanceof UpdateError ? e : new UpdateError('NETWORK', 'Ошибка при загрузке: ' + e.message);
  }
  if (asset.size && got !== asset.size) { try { fs.unlinkSync(tmp); } catch (_) { /* */ } throw new UpdateError('CORRUPT', 'Файл скачан не полностью. Попробуйте ещё раз.'); }
  const sum = hash.digest('hex'), want = asset.digest && /^sha256:/i.test(asset.digest) ? asset.digest.slice(7).toLowerCase() : null;
  if (want && want !== sum) { try { fs.unlinkSync(tmp); } catch (_) { /* */ } throw new UpdateError('CORRUPT', 'Контрольная сумма файла не совпала — загрузка отклонена.'); }
  fs.renameSync(tmp, dest);
  if (onProgress) onProgress({ got, total: total || got, percent: 1 });
  return { file: dest, sha256: sum, verified: !!want };
}

/** Текст .cmd для замены portable-версии: ждёт выхода программы, подменяет файл, запускает новую. */
function portableScript(newFile, oldExe, targetExe) {
  const q = (s) => '"' + String(s).replace(/"/g, '') + '"';
  return [
    '@echo off', 'chcp 65001 >nul', 'set /a n=0', ':wait', 'set /a n+=1', 'if %n% gtr 60 goto fail', 'timeout /t 1 /nobreak >nul',
    `move /y ${q(newFile)} ${q(targetExe)} >nul 2>&1`, 'if errorlevel 1 goto wait',
    oldExe.toLowerCase() !== targetExe.toLowerCase() ? `del /f /q ${q(oldExe)} >nul 2>&1` : 'rem старый файл заменён на месте',
    `start "" ${q(targetExe)}`, 'goto end', ':fail', `echo Не удалось заменить файл. Скачанная версия: ${String(newFile).replace(/"/g, '')}`, 'pause', ':end', '(goto) 2>nul & del "%~f0"', '',
  ].join('\r\n');
}

module.exports = { parseRepo, compareVersions, fetchLatest, pickAsset, download, portableScript, UpdateError };
