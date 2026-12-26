import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import express from 'express';

// Faux TorrServer : ses adresses et la base jetable sont lues à l'import des modules
const HEX = 'abcdef0123456789abcdef0123456789abcdef01';
const MAGNET = `magnet:?xt=urn:btih:${HEX}`;
const FILE = Buffer.from('0123456789');
const seen = [];
let upstreamClosed = null;

const torrserver = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  seen.push({ method: req.method, link: url.searchParams.get('link'), index: url.searchParams.get('index'), range: req.headers.range });
  const index = url.searchParams.get('index');
  if (index === '9') return; // aucun pair : jamais de réponse
  if (index === '8') { // flux sans fin
    res.writeHead(200, { 'Content-Type': 'video/x-matroska' });
    res.write('debut');
    upstreamClosed = new Promise(r => res.on('close', r));
    return;
  }
  if (index === '7') { // longue pause entre deux morceaux
    res.writeHead(200, { 'Content-Type': 'video/x-matroska' });
    res.write('un');
    setTimeout(() => res.end('deux'), 400);
    return;
  }
  const type = index === '2' ? 'text/html; charset=utf-8' : 'video/x-matroska';
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
  if (range && Number(range[1]) >= FILE.length) {
    res.writeHead(416, { 'Content-Range': `bytes */${FILE.length}`, 'Content-Type': 'text/plain' });
    return res.end();
  }
  const body = range ? FILE.subarray(Number(range[1]), range[2] ? Number(range[2]) + 1 : undefined) : FILE;
  res.writeHead(range ? 206 : 200, {
    'Content-Type': type, 'Content-Length': body.length, 'Accept-Ranges': 'bytes',
    ...(range ? { 'Content-Range': `bytes ${range[1]}-${Number(range[1]) + body.length - 1}/${FILE.length}` } : {})
  });
  res.end(req.method === 'HEAD' ? undefined : body);
});
await new Promise(r => torrserver.listen(0, '127.0.0.1', r));

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'animflix-original-'));
process.env.DATABASE_PATH = path.join(tmpDir, 'test.db');
process.env.TORRSERVER_URL = `http://127.0.0.1:${torrserver.address().port}`;

const { createUser, createSession } = await import('../database.js');
const { createApp } = await import('../src/app.js');
const { relayTorrentFile, safeMediaType } = await import('../src/services/originalStream.js');
const { isTorrentStreamedByOthers } = await import('../src/utils/sessionManager.js');

describe('Route /stream (VLC, TV)', () => {
  let server, base, mt;

  before(async () => {
    const user = createUser('SpectateurVlc', 'motdepasse1');
    server = http.createServer(createApp());
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
    const cookie = `animflix_session=${createSession(user.id).token}`;
    mt = (await (await fetch(`${base}/api/auth/media-token`, { headers: { cookie } })).json()).token;
  });

  after(async () => {
    server.closeAllConnections();
    torrserver.closeAllConnections();
    await Promise.all([new Promise(r => server.close(r)), new Promise(r => torrserver.close(r))]);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const stream = (fileIndex, options = {}, token = mt) =>
    fetch(`${base}/stream?magnet=${encodeURIComponent(MAGNET)}&fileIndex=${fileIndex}&mt=${encodeURIComponent(token)}`, options);

  test('sans jeton ou avec un jeton faux : refusé, TorrServer pas appelé', async () => {
    seen.length = 0;
    assert.equal((await stream(1, {}, '')).status, 401);
    assert.equal((await stream(1, {}, mt + 'x')).status, 401);
    assert.equal(seen.length, 0);
  });

  test('un lien http à la place du magnet est refusé', async () => {
    const res = await fetch(`${base}/stream?magnet=${encodeURIComponent('http://192.168.1.1/')}&mt=${encodeURIComponent(mt)}`);
    assert.equal(res.status, 400);
  });

  test('fichier complet, puis plage (avance rapide)', async () => {
    const full = await stream(3);
    assert.equal(full.status, 200);
    assert.equal(full.headers.get('content-type'), 'video/x-matroska');
    assert.equal(await full.text(), '0123456789');
    assert.deepEqual(seen.at(-1), { method: 'GET', link: MAGNET, index: '3', range: undefined });

    const part = await stream(1, { headers: { Range: 'bytes=4-6' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), 'bytes 4-6/10');
    assert.equal(await part.text(), '456');
  });

  test('plage hors du fichier : 416 transmis ; HEAD : en-têtes sans télécharger', async () => {
    const out = await stream(1, { headers: { Range: 'bytes=50-' } });
    assert.equal(out.status, 416);
    assert.equal(out.headers.get('content-range'), 'bytes */10');
    const head = await stream(1, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-length'), '10');
    assert.equal(seen.at(-1).method, 'HEAD');
  });

  test('page HTML dans un torrent : jamais servie comme une page', async () => {
    const res = await stream(2);
    assert.equal(res.headers.get('content-type'), 'application/octet-stream');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(safeMediaType('image/svg+xml'), 'application/octet-stream');
    assert.equal(safeMediaType('video/mp4; codecs=x'), 'video/mp4');
  });

  test('VLC ouvert : torrent conservé ; VLC fermé : TorrServer cesse de télécharger', async () => {
    const controller = new AbortController();
    const res = await stream(8, { signal: controller.signal });
    assert.equal(res.status, 200);
    assert.equal(isTorrentStreamedByOthers(HEX, 'nimporte'), true);
    controller.abort();
    await upstreamClosed;
    for (let i = 0; i < 40 && isTorrentStreamedByOthers(HEX, null); i++) await new Promise(r => setTimeout(r, 25));
    assert.equal(isTorrentStreamedByOthers(HEX, null), false);
  });

  test('téléchargement : même relais, nom de fichier conservé', async () => {
    const res = await fetch(`${base}/api/download?magnet=${encodeURIComponent(MAGNET)}&fileIndex=1&title=Mon%20Anime&mt=${encodeURIComponent(mt)}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition'), /^attachment; filename="/);
    assert.equal(await res.text(), '0123456789');
  });

  test('délai : coupe une attente sans réponse, pas une vidéo déjà commencée', async () => {
    const relay = http.createServer(express().use((req, res) =>
      relayTorrentFile(req, res, { magnet: MAGNET, fileIndex: Number(req.url.slice(1)), timeoutMs: 150 })));
    await new Promise(r => relay.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${relay.address().port}`;
    try {
      assert.equal((await fetch(`${url}/9`)).status, 502);
      assert.equal(await (await fetch(`${url}/7`)).text(), 'undeux');
    } finally {
      relay.closeAllConnections();
      await new Promise(r => relay.close(r));
    }
  });
});

describe('Liens VLC du lecteur', () => {
  function load({ user = { id: 1 }, token = 'jeton+1' } = {}) {
    const elements = {};
    const calls = { opened: [], copied: [], toasts: [] };
    const source = fs.readFileSync(new URL('../public/js/search.js', import.meta.url), 'utf8');
    const start = source.indexOf('    let vlcTarget');
    const end = source.indexOf('    // Chargement de la liste des épisodes si le torrent');
    const ctx = vm.createContext({
      window: { location: { origin: 'https://anime.exemple' } },
      document: { getElementById: id => (elements[id] ||= {}) },
      currentAnimflixUser: user,
      cachedMediaToken: () => token,
      ensureMediaToken: async () => token,
      openInVlc: u => calls.opened.push(u),
      copyVlcLink: u => calls.copied.push(u),
      showToast: m => calls.toasts.push(m)
    });
    vm.runInContext(source.slice(start, end), ctx);
    return { ctx, elements, calls };
  }

  test('le lien passe par Animflix avec le jeton de lecture', async () => {
    const { ctx, elements, calls } = load();
    ctx.updateVlcLinks(MAGNET, 4);
    await new Promise(r => setImmediate(r));
    const url = new URL(elements.detailVlcBtn.href);
    assert.equal(url.origin + url.pathname, 'https://anime.exemple/stream');
    assert.deepEqual(Object.fromEntries(url.searchParams), { magnet: MAGNET, fileIndex: '4', mt: 'jeton+1' });
    elements.vlcLink.onclick({ preventDefault() {} });
    elements.playerCopyVlcBtn.onclick({ preventDefault() {} });
    assert.deepEqual([calls.opened[0], calls.copied[0]], [url.href, url.href]);
  });

  test('sans compte : message au lieu d’un lien mort', async () => {
    const { ctx, elements, calls } = load({ user: null, token: null });
    ctx.updateVlcLinks(MAGNET, 1);
    let prevented = false;
    elements.detailVlcBtn.onclick({ preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(calls.opened.length, 0);
    assert.match(calls.toasts[0], /Connectez-vous/);
  });
});
