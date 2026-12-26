// =========================================================================
// --- FICHIER VIDÉO D'ORIGINE (VLC, LECTEUR DE TV, TÉLÉCHARGEMENT) ---
// =========================================================================
//
// TorrServer n'a pas d'authentification : il n'écoute que sur la machine (127.0.0.1) et c'est Animflix
// qui relaie le fichier, derrière la même garde d'accès que les autres flux (compte ou jeton `mt`).
// Aucun transcodage : les octets sont transmis tels quels, avec les plages (Range) pour l'avance rapide.

import path from 'path';
import { pipeline } from 'stream';
import axios from 'axios';
import { TORRSERVER_LOCAL_URL } from '../config/constants.js';
import { trackOriginalStream } from '../utils/sessionManager.js';

// Attente maximale de la réponse de TorrServer (recherche des pairs d'un torrent pas encore ouvert)
const RESPONSE_TIMEOUT_MS = 60 * 1000;
const FORWARDED_HEADERS = ['content-length', 'content-range', 'accept-ranges'];
const VIDEO_TYPES = {
  '.mkv': 'video/x-matroska', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm',
  '.avi': 'video/x-msvideo', '.ts': 'video/mp2t', '.mov': 'video/quicktime'
};

/**
 * Type à annoncer : seulement de la vidéo ou de l'audio. Un torrent peut contenir une page HTML ; servie
 * telle quelle depuis l'adresse d'Animflix, elle s'exécuterait avec la session de l'utilisateur.
 */
export function safeMediaType(type) {
  const value = String(type || '').split(';')[0].trim().toLowerCase();
  return /^(video|audio)\/[a-z0-9.+-]+$/.test(value) ? value : 'application/octet-stream';
}

export function mediaTypeForFile(fileName) {
  return VIDEO_TYPES[path.extname(String(fileName || '')).toLowerCase()] || 'application/octet-stream';
}

/**
 * Relaie le fichier d'un torrent depuis TorrServer. `headers` : en-têtes de réponse imposés (téléchargement).
 */
export async function relayTorrentFile(req, res, { magnet, fileIndex, headers = {}, baseUrl = TORRSERVER_LOCAL_URL, timeoutMs = RESPONSE_TIMEOUT_MS }) {
  // Lecteur parti (même pendant l'attente des pairs) : TorrServer cesse aussitôt de télécharger pour lui
  const controller = new AbortController();
  const release = trackOriginalStream(magnet);
  res.on('close', () => {
    release();
    controller.abort();
  });
  // Ce délai ne couvre que la réponse : ensuite, une vidéo en pause peut rester longtemps sans rien lire
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let upstream;
  try {
    upstream = await axios({
      method: req.method === 'HEAD' ? 'head' : 'get',
      url: `${baseUrl}/stream?link=${encodeURIComponent(magnet)}&index=${fileIndex}&play`,
      headers: req.headers.range ? { Range: req.headers.range } : {},
      responseType: 'stream',
      decompress: false,
      signal: controller.signal,
      validateStatus: (status) => (status >= 200 && status < 300) || status === 416
    });
  } catch (err) {
    if (res.destroyed) return;
    console.error('⚠️ Fichier d\'origine indisponible :', err.message);
    res.status(502).send('Impossible de récupérer le fichier vidéo depuis TorrServer');
    return;
  } finally {
    clearTimeout(timer);
  }

  res.status(upstream.status);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', safeMediaType(upstream.headers['content-type']));
  for (const name of FORWARDED_HEADERS) {
    if (upstream.headers[name]) res.setHeader(name, upstream.headers[name]);
  }
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);

  if (req.method === 'HEAD') {
    upstream.data.destroy();
    res.end();
    return;
  }
  pipeline(upstream.data, res, () => {}); // coupure d'un côté : pipeline ferme l'autre
}
