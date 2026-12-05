// =========================================================================
// --- ACCÈS AUX FLUX : COMPTE ANIMFLIX OU INVITÉ D'UNE SALLE « REGARDER ENSEMBLE » ---
// =========================================================================
//
// Lecture, transcodage, sous-titres, miniatures, téléchargement et commandes TorrServer font travailler
// le serveur (FFmpeg, téléchargement BitTorrent avec son adresse IP) : ils demandent un compte.
// Exception : un ami invité dans une salle « Regarder ensemble » peut suivre sans compte, tant qu'il
// est connecté à la salle. Le flux d'événements de la salle lui pose un cookie de laissez-passer
// (code de salle + identifiant de membre), vérifié ici à chaque requête.

import crypto from 'crypto';

export const PARTY_PASS_COOKIE = 'animflix_party';
const PARTY_PASS_RE = /^([A-HJKMNP-Z2-9]{8})\.([A-Za-z0-9_-]{4,64})$/;

export const MEDIA_ACCESS_MESSAGE = 'Connectez-vous à votre compte Animflix pour lancer la lecture.';

/** Valeur du cookie de laissez-passer pour un membre de salle */
export function partyPassValue(code, memberId) {
  return `${code}.${memberId}`;
}

/** Cookie de session (sans Max-Age) : il disparaît à la fermeture du navigateur */
export function partyPassCookie(code, memberId) {
  return `${PARTY_PASS_COOKIE}=${partyPassValue(code, memberId)}; Path=/; HttpOnly; SameSite=Lax`;
}

function readCookie(req, name) {
  const header = req?.headers?.cookie;
  if (typeof header !== 'string') return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

/** { code, memberId } lus dans le cookie de laissez-passer, ou null */
export function readPartyPass(req) {
  const m = PARTY_PASS_RE.exec(readCookie(req, PARTY_PASS_COOKIE) || '');
  return m ? { code: m[1], memberId: m[2] } : null;
}

// --- JETON DE LECTURE (paramètre `mt`) ---
// AirPlay et Chromecast (Remote Playback) font charger l'URL du flux par l'écran distant, qui n'a pas
// le cookie de session. Le lecteur ajoute donc aux URL de flux un jeton signé (HMAC), de courte durée,
// qui ne vaut QUE pour les routes de flux : ce n'est pas un jeton de session.
export const MEDIA_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const MEDIA_TOKEN_RE = /^(\d{1,12})\.(\d{10,15})\.([A-Za-z0-9_-]{43})$/;

export function createMediaTokens(secret, { now = () => Date.now(), ttlMs = MEDIA_TOKEN_TTL_MS } = {}) {
  if (!secret) throw new Error('Secret des jetons de lecture manquant');
  const sign = (payload) => crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return {
    /** { token, expiresAt } pour un compte */
    issue(userId) {
      const expiresAt = now() + ttlMs;
      const payload = `${userId}.${expiresAt}`;
      return { token: `${payload}.${sign(payload)}`, expiresAt };
    },
    /** Identifiant du compte si le jeton est authentique et non expiré, sinon null */
    verify(token) {
      const m = typeof token === 'string' ? MEDIA_TOKEN_RE.exec(token) : null;
      if (!m || Number(m[2]) < now()) return null;
      const expected = Buffer.from(sign(`${m[1]}.${m[2]}`));
      const given = Buffer.from(m[3]);
      if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
      return Number(m[1]);
    }
  };
}

/**
 * Accès aux flux : compte connecté, jeton de lecture valide (`?mt=`), ou membre actuellement connecté
 * à une salle. `isPartyMember(code, memberId)` et `verifyMediaToken(token)` sont injectés pour rester testables.
 */
export function hasMediaAccess(req, isPartyMember, verifyMediaToken = null) {
  if (req.user) return true;
  const mt = req.query?.mt;
  if (mt && typeof verifyMediaToken === 'function' && verifyMediaToken(mt) !== null) return true;
  const pass = readPartyPass(req);
  return !!(pass && typeof isPartyMember === 'function' && isPartyMember(pass.code, pass.memberId));
}

/** Middleware Express : 401 sans compte, jeton de lecture ni laissez-passer de salle */
export function createMediaAccessGuard(isPartyMember, verifyMediaToken = null) {
  return function requireMediaAccess(req, res, next) {
    if (hasMediaAccess(req, isPartyMember, verifyMediaToken)) return next();
    res.setHeader('Cache-Control', 'no-store');
    res.status(401).json({ error: MEDIA_ACCESS_MESSAGE });
  };
}
