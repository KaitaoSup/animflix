// =========================================================================
// --- VISIONNAGE À PLUSIEURS (« REGARDER ENSEMBLE ») : SALLES EN MÉMOIRE ---
// =========================================================================
//
// Une salle = un code partageable + l'état de lecture commun :
//   { torrent, fileIndex, position, playing, at, by, seq }
// `position` est la position (s) au moment `at` (horloge du serveur) : la position attendue
// à l'instant t vaut position + (t − at) / 1000 si la lecture est en cours.
// Les membres reçoivent l'état par un flux d'événements (SSE) et envoient leurs actions
// (lecture, pause, saut, changement d'épisode). Rien n'est écrit sur disque : une salle
// vide est oubliée après PARTY_EMPTY_TTL_MS.

import crypto from 'crypto';
import { isValidMagnet } from '../utils/network.js';

export const PARTY_LIMITS = {
  MAX_PARTIES: 50,
  MAX_MEMBERS: 12,
  EMPTY_TTL_MS: 10 * 60 * 1000,
  MAX_NAME_LENGTH: 32,
  MAX_TORRENT_BYTES: 8 * 1024
};

// Sans 0/O/1/I/L : code lisible à voix haute ou recopié à la main
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_RE = /^[A-HJKMNP-Z2-9]{8}$/;
const MEMBER_RE = /^[A-Za-z0-9_-]{4,64}$/;

// Champs du torrent utiles pour relancer l'épisode chez les autres (pas de données arbitraires)
const TORRENT_FIELDS = ['titre', 'animeName', 'cleanTitle', 'season', 'episode', 'resolution', 'audioLang',
  'lienMagnet', 'taille', 'seeders', 'poster', 'rating', 'anilistId'];

export function isValidPartyCode(code) {
  return typeof code === 'string' && CODE_RE.test(code);
}

export function isValidMemberId(id) {
  return typeof id === 'string' && MEMBER_RE.test(id);
}

export function cleanMemberName(name) {
  const clean = String(name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, PARTY_LIMITS.MAX_NAME_LENGTH);
  return clean || 'Invité';
}

/** Torrent réduit aux champs connus, ou null s'il est invalide */
export function sanitizePartyTorrent(torrent) {
  if (!torrent || typeof torrent !== 'object' || !isValidMagnet(torrent.lienMagnet)) return null;
  const out = {};
  for (const key of TORRENT_FIELDS) {
    const v = torrent[key];
    if (typeof v === 'string') out[key] = v.slice(0, 2048);
    else if (typeof v === 'number' && Number.isFinite(v)) out[key] = v;
  }
  if (JSON.stringify(out).length > PARTY_LIMITS.MAX_TORRENT_BYTES) return null;
  return out;
}

function generateCode(exists) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const bytes = crypto.randomBytes(8);
    let code = '';
    for (const b of bytes) code += CODE_ALPHABET[b % CODE_ALPHABET.length];
    if (!exists(code)) return code;
  }
  throw new Error('Impossible de générer un code de salle');
}

/** Position attendue d'un état de lecture à l'instant `now` (horloge serveur) */
export function expectedPosition(state, now) {
  if (!state) return 0;
  const base = Number(state.position) || 0;
  return state.playing ? base + Math.max(0, now - (state.at || now)) / 1000 : base;
}

export function createPartyStore({ now = () => Date.now() } = {}) {
  const parties = new Map(); // code -> { code, createdAt, emptySince, state, members: Map(id -> { name, send, joinedAt }) }

  function prune() {
    const t = now();
    for (const [code, p] of parties) {
      if (p.members.size === 0 && p.emptySince && t - p.emptySince > PARTY_LIMITS.EMPTY_TTL_MS) parties.delete(code);
    }
  }

  function snapshot(p) {
    const t = now();
    return {
      code: p.code,
      now: t,
      state: p.state,
      members: [...p.members.entries()].map(([id, m]) => ({ id, name: m.name }))
    };
  }

  function broadcast(p, event, extra = {}, exceptId = null) {
    const payload = { ...snapshot(p), ...extra };
    for (const [id, m] of p.members) {
      if (id === exceptId) continue;
      try { m.send(event, payload); } catch (e) { /* connexion fermée : retirée à sa fermeture */ }
    }
  }

  function create() {
    prune();
    if (parties.size >= PARTY_LIMITS.MAX_PARTIES) throw Object.assign(new Error('Trop de salles ouvertes'), { status: 503 });
    const code = generateCode(c => parties.has(c));
    parties.set(code, { code, createdAt: now(), emptySince: now(), state: null, members: new Map() });
    return code;
  }

  function get(code) {
    prune();
    return parties.get(code) || null;
  }

  /**
   * Ajoute (ou reconnecte) un membre. `send(event, data)` écrit sur son flux.
   * Renvoie une fonction de départ à appeler à la fermeture de la connexion.
   */
  function join(code, memberId, name, send) {
    const p = get(code);
    if (!p) throw Object.assign(new Error('Salle introuvable ou expirée'), { status: 404 });
    const rejoining = p.members.has(memberId);
    if (!rejoining && p.members.size >= PARTY_LIMITS.MAX_MEMBERS) {
      throw Object.assign(new Error('Salle complète'), { status: 409 });
    }
    const member = { name: cleanMemberName(name), send, joinedAt: now() };
    p.members.set(memberId, member);
    p.emptySince = null;
    send('state', snapshot(p));
    // Le nouveau venu a déjà la liste dans l'état reçu : seuls les autres sont prévenus
    if (!rejoining) broadcast(p, 'members', { joined: { id: memberId, name: member.name } }, memberId);

    return function leave() {
      // Une reconnexion a remplacé ce flux : ne pas retirer le membre
      if (p.members.get(memberId) !== member) return;
      p.members.delete(memberId);
      if (p.members.size === 0) p.emptySince = now();
      else broadcast(p, 'members', { left: { id: memberId, name: member.name } });
    };
  }

  /**
   * Action d'un membre : { type: 'state', playing, position } ou { type: 'episode', torrent, fileIndex, position }
   */
  function act(code, memberId, action) {
    const p = get(code);
    if (!p) throw Object.assign(new Error('Salle introuvable ou expirée'), { status: 404 });
    if (!p.members.has(memberId)) throw Object.assign(new Error('Rejoignez la salle avant d’agir'), { status: 403 });
    const position = Math.max(0, Math.min(24 * 3600, Number(action?.position) || 0));
    const t = now();
    const seq = (p.state?.seq || 0) + 1;

    if (action?.type === 'episode') {
      const torrent = sanitizePartyTorrent(action.torrent);
      if (!torrent) throw Object.assign(new Error('Épisode invalide'), { status: 400 });
      const fileIndex = Math.max(1, Math.min(10000, parseInt(action.fileIndex, 10) || 1));
      p.state = { torrent, fileIndex, position, playing: action.playing !== false, at: t, by: memberId, seq };
    } else if (action?.type === 'state') {
      if (!p.state) throw Object.assign(new Error('Aucun épisode lancé dans la salle'), { status: 409 });
      p.state = { ...p.state, position, playing: !!action.playing, at: t, by: memberId, seq };
    } else {
      throw Object.assign(new Error('Action inconnue'), { status: 400 });
    }
    broadcast(p, 'state');
    return p.state;
  }

  /** Membre connecté (flux d'événements ouvert) à la salle : sert de laissez-passer aux invités sans compte */
  function hasMember(code, memberId) {
    const p = isValidPartyCode(code) ? get(code) : null;
    return !!(p && p.members.has(memberId));
  }

  return { create, get, join, act, hasMember, size: () => parties.size };
}
