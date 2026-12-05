import { Router } from 'express';
import {
  getTorrentFiles,
  dropTorrent,
  cleanTorrServerCache,
  getTorrServerStats,
  listTorrents,
  preloadTorrentFile
} from '../services/torrserverService.js';
import { getTorrentHash, toHexInfoHash } from '../utils/network.js';
import { parseFileIndex } from '../utils/params.js';
import { logServerError } from '../services/errorLog.js';
import { requireAdmin } from '../utils/admin.js';
import { isTorrentStreamedByOthers } from '../utils/sessionManager.js';
import { getDownloadManager } from '../services/downloadService.js';

// Toutes ces routes passent d'abord par la garde d'accès aux flux (src/app.js, MEDIA_PATHS)

/** Torrent en cours de copie sur le serveur (« Garder sur le serveur ») : le retirer casserait la copie */
function isTorrentBeingDownloaded(hash) {
  const target = toHexInfoHash(String(hash).toLowerCase());
  const items = getDownloadManager()?.list() || [];
  return items.some(i => i.status === 'downloading' &&
    toHexInfoHash(String(i.id).split('_f')[0]) === target);
}

const router = Router();

router.get('/api/torrent/files', async (req, res) => {
  const { magnet } = req.query;
  if (!magnet) return res.status(400).json({ error: "Lien magnet manquant" });

  try {
    const data = await getTorrentFiles(magnet);
    res.json(data);
  } catch (err) {
    res.json({
      hash: getTorrentHash(magnet),
      isMultiFile: false,
      files: [{ id: 1, name: "Flux vidéo principal", episode: 1, label: "Épisode 1" }]
    });
  }
});

router.post('/api/torrserver/drop', async (req, res) => {
  const { magnet, hash } = { ...req.query, ...req.body };
  const torrentHash = hash || (magnet ? getTorrentHash(magnet) : null);
  if (!torrentHash) return res.status(400).json({ error: "Hash ou magnet manquant" });

  // Appelé par le lecteur qu'on quitte : ne pas couper un autre spectateur du même torrent
  // (ni une copie sur le serveur en cours), sinon n'importe qui interromprait la lecture des autres
  const clientId = typeof req.query.clientId === 'string' ? req.query.clientId
    : (typeof req.body?.clientId === 'string' ? req.body.clientId : null);
  if (isTorrentStreamedByOthers(torrentHash, clientId) || isTorrentBeingDownloaded(torrentHash)) {
    return res.json({ success: true, kept: true, message: 'Torrent encore utilisé : conservé dans TorrServer.' });
  }

  try {
    const result = await dropTorrent(torrentHash);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Préchargement de l'épisode suivant (appelé par le lecteur vers 80 % de l'épisode en cours)
 */
router.post('/api/torrserver/preload', (req, res) => {
  const { magnet } = req.body || {};
  if (!magnet) return res.status(400).json({ error: "Lien magnet manquant" });
  res.status(202).json(preloadTorrentFile(magnet, parseFileIndex(req.body.fileIndex)));
});

// Purge globale (tous les torrents, toutes les sessions HLS, caches disque) : administrateur seulement
router.post('/api/torrserver/clean', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  try {
    const result = await cleanTorrServerCache();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/torrserver/stats', async (req, res) => {
  const { hash, magnet } = req.query;
  const torrentHash = hash || (magnet ? getTorrentHash(magnet) : null);

  try {
    const stats = await getTorrServerStats(torrentHash);
    res.json(stats);
  } catch (err) {
    logServerError('torrserver', 'TorrServer injoignable', err.message);
    res.json({
      online: false,
      found: false,
      error: "TorrServer non accessible: " + err.message
    });
  }
});

// Liste de tout ce qui est ouvert dans TorrServer (ce que regardent les autres) : administrateur seulement
router.get('/api/torrserver/status', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  try {
    const listRes = await listTorrents();
    const torrents = listRes.data || [];
    res.json({
      activeCount: torrents.length,
      torrents: torrents.map(t => ({
        hash: t.hash,
        title: t.title || t.name,
        stat: t.stat_string || t.stat,
        size: t.torrent_size
      }))
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
