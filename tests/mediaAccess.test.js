import { describe, test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

// Base SQLite jetable : database.js lit DATABASE_PATH à l'import
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'animflix-access-'));
process.env.DATABASE_PATH = path.join(tmpDir, 'test.db');

const { createUser, createSession } = await import('../database.js');
const { createApp } = await import('../src/app.js');
const { hasMediaAccess, readPartyPass, createMediaAccessGuard, partyPassCookie, createMediaTokens, MEDIA_ACCESS_MESSAGE, MEDIA_TOKEN_TTL_MS } =
  await import('../src/utils/access.js');
const { withMediaToken } = await import('../src/routes/streamRoutes.js');
const { createPartyStore } = await import('../src/services/partyService.js');
const { activeClientFfmpegProcesses, activeHlsSessions, clientActiveHlsMap, buildStreamMeta, isTorrentStreamedByOthers } =
  await import('../src/utils/sessionManager.js');

const HEX = 'abcdef0123456789abcdef0123456789abcdef01';
const MAGNET = `magnet:?xt=urn:btih:${HEX}`;

// --- Fonctions pures ---

describe('Accès aux flux : compte ou invité de salle', () => {
  const reqWith = (cookie, user = null) => ({ user, headers: cookie ? { cookie } : {} });

  test('compte connecté : accès', () => {
    assert.equal(hasMediaAccess(reqWith(null, { id: 1 }), () => false), true);
  });

  test('anonyme sans laissez-passer : refusé', () => {
    assert.equal(hasMediaAccess(reqWith(null), () => true), false);
  });

  test('laissez-passer valide d’un membre connecté : accès', () => {
    const store = createPartyStore();
    const code = store.create();
    const leave = store.join(code, 'guest1234', 'Invité', () => {});
    const cookie = partyPassCookie(code, 'guest1234').split(';')[0];
    assert.equal(hasMediaAccess(reqWith(`other=1; ${cookie}`), store.hasMember), true);
    leave();
    assert.equal(hasMediaAccess(reqWith(cookie), store.hasMember), false, 'membre parti : plus d’accès');
  });

  test('laissez-passer mal formé ou salle inconnue : refusé', () => {
    const store = createPartyStore();
    assert.equal(readPartyPass(reqWith('animflix_party=abc')), null);
    assert.equal(readPartyPass(reqWith('animflix_party=ABCDEFGH.x')), null);
    assert.equal(hasMediaAccess(reqWith('animflix_party=ABCDEFGH.guest1234'), store.hasMember), false);
  });

  test('la garde répond 401 avec un message', () => {
    const guard = createMediaAccessGuard(() => false);
    const res = { headers: {}, statusCode: 200, body: null,
      setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    let nextCalled = false;
    guard(reqWith(null), res, () => { nextCalled = true; });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.error, MEDIA_ACCESS_MESSAGE);
  });
});

describe('Jeton de lecture (AirPlay / Chromecast)', () => {
  test('émis pour un compte, vérifié, puis expiré', () => {
    let t = 1_700_000_000_000;
    const tokens = createMediaTokens('secret-de-test', { now: () => t });
    const { token, expiresAt } = tokens.issue(42);
    assert.equal(expiresAt, t + MEDIA_TOKEN_TTL_MS);
    assert.equal(tokens.verify(token), 42);
    t += MEDIA_TOKEN_TTL_MS + 1;
    assert.equal(tokens.verify(token), null);
  });

  test('jeton modifié, d’un autre secret ou mal formé : refusé', () => {
    const tokens = createMediaTokens('secret-A');
    const { token } = tokens.issue(7);
    const [, exp, sig] = token.split('.');
    assert.equal(tokens.verify(`8.${exp}.${sig}`), null, 'autre compte');
    assert.equal(tokens.verify(`7.${Number(exp) + 1000}.${sig}`), null, 'expiration repoussée');
    assert.equal(createMediaTokens('secret-B').verify(token), null);
    assert.equal(tokens.verify('n importe quoi'), null);
    assert.equal(tokens.verify(undefined), null);
  });

  test('accès aux flux avec ?mt= valide, sans cookie', () => {
    const tokens = createMediaTokens('secret');
    const { token } = tokens.issue(1);
    assert.equal(hasMediaAccess({ headers: {}, query: { mt: token } }, null, tokens.verify), true);
    assert.equal(hasMediaAccess({ headers: {}, query: { mt: token + 'x' } }, null, tokens.verify), false);
  });

  test('playlist HLS : le jeton est ajouté aux segments, pas aux balises', () => {
    const playlist = '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\nseg_00000.ts\n#EXTINF:4.0,\nseg_00001.ts?x=1\n';
    const out = withMediaToken(playlist, 'a.b/c');
    assert.equal(out, '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\nseg_00000.ts?mt=a.b%2Fc\n#EXTINF:4.0,\nseg_00001.ts?x=1&mt=a.b%2Fc\n');
    assert.equal(withMediaToken(playlist, null), playlist);
  });
});

describe('Retrait d’un torrent : pas pendant qu’un autre appareil le regarde', () => {
  const fakeProc = () => ({ exitCode: null, signalCode: null, kill() {} });
  beforeEach(() => {
    activeClientFfmpegProcesses.clear();
    activeHlsSessions.clear();
    clientActiveHlsMap.clear();
  });

  test('lecture d’un autre appareil : torrent utilisé ; la sienne seule : non', () => {
    const proc = fakeProc();
    proc.animflixMeta = buildStreamMeta({ headers: {} }, { clientId: 'deviceA', mode: 'direct', magnet: MAGNET });
    activeClientFfmpegProcesses.set('deviceA', proc);
    assert.equal(isTorrentStreamedByOthers(HEX, 'deviceB'), true);
    assert.equal(isTorrentStreamedByOthers(HEX, 'deviceA'), false);
    assert.equal(isTorrentStreamedByOthers('0'.repeat(40), 'deviceB'), false);
  });

  test('hash base32 et hexadécimal reconnus comme le même torrent', () => {
    // Même infohash en base32 (magnet) et en hexadécimal (hash demandé)
    const base32 = 'vpg66ajdivtytk6n54asgrlhrgv433yb';
    const proc = fakeProc();
    proc.animflixMeta = buildStreamMeta({ headers: {} }, { clientId: 'deviceA', mode: 'direct', magnet: `magnet:?xt=urn:btih:${base32}` });
    activeClientFfmpegProcesses.set('deviceA', proc);
    assert.equal(isTorrentStreamedByOthers(HEX, 'deviceB'), true);
  });
});

// --- Intégration HTTP : routes réellement protégées ---

describe('Routes protégées (serveur HTTP)', () => {
  let server;
  let base;
  let adminCookie;
  let userCookie;

  before(async () => {
    const admin = createUser('AdminAcces', 'motdepasse1');   // premier compte = administrateur
    const user = createUser('AmiAcces', 'motdepasse2');
    adminCookie = `animflix_session=${createSession(admin.id).token}`;
    userCookie = `animflix_session=${createSession(user.id).token}`;
    server = http.createServer(createApp());
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    server.closeAllConnections?.();
    await new Promise(r => server.close(r));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const call = (method, url, { cookie, body } = {}) => fetch(base + url, {
    method,
    headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });

  test('anonyme : lecture, sous-titres, miniatures, téléchargement et TorrServer refusés (401)', async () => {
    const m = encodeURIComponent(MAGNET);
    const routes = [
      ['GET', `/play?magnet=${m}`],
      ['GET', `/stream?magnet=${m}`],
      ['GET', `/api/streams?magnet=${m}`],
      ['GET', `/api/subtitles?magnet=${m}`],
      ['GET', `/api/fonts?magnet=${m}`],
      ['GET', '/api/fonts/abc'],
      ['GET', '/api/play-sync?playId=abcd1234'],
      ['GET', `/api/hls/abcd1234/index.m3u8?magnet=${m}`],
      ['GET', '/api/hls/abcd1234/seg_00001.ts'],
      ['POST', '/api/hls/stop'],
      ['GET', `/api/thumbnail?magnet=${m}`],
      ['GET', `/api/download?magnet=${m}`],
      ['GET', `/api/torrent/files?magnet=${m}`],
      ['GET', `/api/torrserver/stats?magnet=${m}`],
      ['GET', '/api/torrserver/status'],
      ['POST', '/api/torrserver/preload'],
      ['POST', `/api/torrserver/drop?magnet=${m}`],
      ['POST', '/api/torrserver/clean']
    ];
    for (const [method, url] of routes) {
      const res = await call(method, url);
      assert.equal(res.status, 401, `${method} ${url}`);
    }
  });

  test('anonyme : l’interface, la recherche des sources et la page Serveur restent séparées', async () => {
    assert.equal((await call('GET', '/api/ping')).status, 200);
    // /api/downloads (bibliothèque du serveur) n'est pas capturé par le préfixe /api/download
    const dl = await call('GET', '/api/downloads');
    assert.equal(dl.status, 401);
    assert.match((await dl.json()).error, /garder des épisodes/);
  });

  test('anonyme : /api/streams/capacity répond et signale la connexion requise', async () => {
    const res = await call('GET', '/api/streams/capacity');
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.stopped.reason, 'auth');
    assert.equal(data.stopped.message, MEDIA_ACCESS_MESSAGE);
  });

  test('compte connecté : la garde laisse passer', async () => {
    const res = await call('POST', '/api/hls/stop', { cookie: userCookie, body: {} });
    assert.equal(res.status, 200);
    const cap = await (await call('GET', '/api/streams/capacity', { cookie: userCookie })).json();
    assert.equal(cap.stopped, null);
  });

  test('jeton de lecture : émis aux comptes, accepté sans cookie (écran AirPlay / Chromecast)', async () => {
    assert.equal((await call('GET', '/api/auth/media-token')).status, 401);
    const res = await call('GET', '/api/auth/media-token', { cookie: userCookie });
    assert.equal(res.status, 200);
    const { token } = await res.json();
    assert.equal((await call('GET', `/api/play-sync?playId=abcd1234&mt=${encodeURIComponent(token)}`)).status, 200);
    assert.equal((await call('GET', `/api/play-sync?playId=abcd1234&mt=${encodeURIComponent(token)}x`)).status, 401);
    // Le jeton ne vaut que pour les flux : pas de session, pas d'administration
    const me = await (await call('GET', `/api/auth/me?mt=${encodeURIComponent(token)}`)).json();
    assert.equal(me.loggedIn, false);
  });

  test('purge et liste TorrServer : administrateur seulement', async () => {
    assert.equal((await call('POST', '/api/torrserver/clean', { cookie: userCookie })).status, 403);
    assert.equal((await call('GET', '/api/torrserver/status', { cookie: userCookie })).status, 403);
  });

  test('salle « Regarder ensemble » : création avec un compte, invité autorisé tant qu’il est connecté', async () => {
    assert.equal((await call('POST', '/api/party')).status, 401, 'création anonyme refusée');
    const created = await call('POST', '/api/party', { cookie: adminCookie });
    assert.equal(created.status, 200);
    const { code } = await created.json();

    // L'invité (sans compte) ouvre le flux d'événements : il reçoit le cookie de laissez-passer
    const controller = new AbortController();
    const events = await fetch(`${base}/api/party/${code}/events?member=guest1234&name=Invit%C3%A9`, { signal: controller.signal });
    assert.equal(events.status, 200);
    const passCookie = (events.headers.get('set-cookie') || '').split(';')[0];
    assert.equal(passCookie, `animflix_party=${code}.guest1234`);

    assert.equal((await call('POST', '/api/hls/stop', { cookie: passCookie, body: {} })).status, 200);
    // Un laissez-passer ne donne pas les droits d'administration
    assert.equal((await call('POST', '/api/torrserver/clean', { cookie: passCookie })).status, 401);

    // L'invité quitte la salle : le laissez-passer ne vaut plus rien
    controller.abort();
    let status = 200;
    for (let i = 0; i < 20 && status === 200; i++) {
      await new Promise(r => setTimeout(r, 25));
      status = (await call('POST', '/api/hls/stop', { cookie: passCookie, body: {} })).status;
    }
    assert.equal(status, 401);
  });
});
