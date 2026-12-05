import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createPartyStore, isValidPartyCode, sanitizePartyTorrent, expectedPosition, cleanMemberName, PARTY_LIMITS
} from '../src/services/partyService.js';

const HASH = 'a'.repeat(40);
const torrent = { titre: '[SubsPlease] Frieren - 05', animeName: 'Frieren', episode: '05', lienMagnet: `magnet:?xt=urn:btih:${HASH}`, seeders: 40 };

function setup() {
  let t = 1_000_000;
  const store = createPartyStore({ now: () => t });
  const inbox = { a: [], b: [] };
  const sender = (name) => (event, data) => inbox[name].push({ event, data });
  return { store, inbox, sender, tick: (ms) => { t += ms; }, now: () => t };
}

describe('Regarder ensemble : salles', () => {
  test('code de 8 caractères sans lettres ambiguës', () => {
    const { store } = setup();
    const code = store.create();
    assert.ok(isValidPartyCode(code), code);
    assert.ok(!/[01ILO]/.test(code));
    assert.equal(isValidPartyCode('abcd2345'), false);
  });

  test('rejoindre envoie l’état, les autres sont prévenus', () => {
    const { store, inbox, sender } = setup();
    const code = store.create();
    store.join(code, 'memberA', 'Alice', sender('a'));
    assert.equal(inbox.a[0].event, 'state');
    assert.equal(inbox.a[0].data.state, null);
    store.join(code, 'memberB', 'Bob', sender('b'));
    const notice = inbox.a.find(m => m.event === 'members');
    assert.deepEqual(notice.data.joined, { id: 'memberB', name: 'Bob' });
    assert.equal(notice.data.members.length, 2);
  });

  test('épisode puis pause : diffusé à tous avec la position et le membre', () => {
    const { store, inbox, sender, tick } = setup();
    const code = store.create();
    store.join(code, 'memberA', 'Alice', sender('a'));
    store.join(code, 'memberB', 'Bob', sender('b'));
    store.act(code, 'memberA', { type: 'episode', torrent: { ...torrent, evil: '<script>' }, fileIndex: 2, position: 0 });
    let last = inbox.b.at(-1).data.state;
    assert.equal(last.torrent.lienMagnet, torrent.lienMagnet);
    assert.equal(last.torrent.evil, undefined);
    assert.equal(last.fileIndex, 2);
    assert.equal(last.playing, true);
    assert.equal(last.by, 'memberA');

    tick(30_000);
    store.act(code, 'memberB', { type: 'state', playing: false, position: 30.5 });
    last = inbox.a.at(-1).data.state;
    assert.equal(last.playing, false);
    assert.equal(last.position, 30.5);
    assert.equal(last.seq, 2);
  });

  test('pause / lecture refusées tant qu’aucun épisode n’est lancé, et pour un non-membre', () => {
    const { store, sender } = setup();
    const code = store.create();
    store.join(code, 'memberA', 'Alice', sender('a'));
    assert.throws(() => store.act(code, 'memberA', { type: 'state', playing: true, position: 1 }), /Aucun épisode/);
    assert.throws(() => store.act(code, 'intruder', { type: 'episode', torrent, position: 0 }), /Rejoignez/);
    assert.throws(() => store.act(code, 'memberA', { type: 'episode', torrent: { lienMagnet: 'http://x' } }), /invalide/);
  });

  test('reconnexion du même membre : pas de doublon, l’ancien flux ne le retire pas', () => {
    const { store, inbox, sender } = setup();
    const code = store.create();
    const leaveOld = store.join(code, 'memberA', 'Alice', sender('a'));
    store.join(code, 'memberA', 'Alice', sender('a'));
    leaveOld();
    assert.equal(store.get(code).members.size, 1);
    assert.equal(inbox.a.filter(m => m.event === 'members').length, 0);
  });

  test('salle vide oubliée après le délai, salle complète refusée', () => {
    const { store, sender, tick } = setup();
    const code = store.create();
    const leave = store.join(code, 'memberA', 'Alice', sender('a'));
    leave();
    tick(PARTY_LIMITS.EMPTY_TTL_MS + 1);
    assert.equal(store.get(code), null);

    const full = store.create();
    for (let i = 0; i < PARTY_LIMITS.MAX_MEMBERS; i++) store.join(full, `member${i}`, 'x', () => {});
    assert.throws(() => store.join(full, 'memberLate', 'y', () => {}), /complète/);
  });

  test('position attendue : avance avec le temps seulement pendant la lecture', () => {
    assert.equal(expectedPosition({ position: 10, playing: true, at: 1000 }, 6000), 15);
    assert.equal(expectedPosition({ position: 10, playing: false, at: 1000 }, 6000), 10);
  });

  test('nettoyage du torrent et du nom', () => {
    assert.equal(sanitizePartyTorrent({ lienMagnet: 'magnet:?xt=urn:btih:zz' }), null);
    assert.deepEqual(sanitizePartyTorrent({ lienMagnet: torrent.lienMagnet, episode: 5, extra: 1, poster: { x: 1 } }),
      { lienMagnet: torrent.lienMagnet, episode: 5 });
    assert.equal(cleanMemberName('  <b>Alice</b>\n'), 'bAlice/b');
    assert.equal(cleanMemberName(''), 'Invité');
  });
});
