import express from 'express';
import path from 'path';
import { ROOT_DIR } from './config/constants.js';
import authRoutes, { authMiddleware, mediaTokens } from './routes/authRoutes.js';
import searchRoutes from './routes/searchRoutes.js';
import streamRoutes from './routes/streamRoutes.js';
import torrserverRoutes from './routes/torrserverRoutes.js';
import systemRoutes from './routes/systemRoutes.js';
import syncRoutes from './routes/syncRoutes.js';
import pushRoutes from './routes/pushRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import downloadRoutes from './routes/downloadRoutes.js';
import calendarRoutes from './routes/calendarRoutes.js';
import sourceRoutes from './routes/sourceRoutes.js';
import autoDownloadRoutes from './routes/autoDownloadRoutes.js';
import partyRoutes, { partyStore } from './routes/partyRoutes.js';
import newEpisodesRoutes from './routes/newEpisodesRoutes.js';
import { validateTorrentParams } from './utils/network.js';
import { createMediaAccessGuard } from './utils/access.js';

// Routes qui font travailler le serveur (FFmpeg, TorrServer, téléchargement BitTorrent) : compte
// Animflix ou invité connecté à une salle « Regarder ensemble » (voir src/utils/access.js).
// Préfixes : '/api/hls' couvre playlists, segments et /api/hls/stop ; '/api/torrserver' couvre
// stats, preload, drop (et clean / status, réservés en plus à l'administrateur).
export const MEDIA_PATHS = [
  '/play',
  '/stream',
  '/api/streams',
  '/api/subtitles',
  '/api/fonts',
  '/api/play-sync',
  '/api/hls',
  '/api/thumbnail',
  '/api/download',
  '/api/torrent/files',
  '/api/torrserver'
];

export function createApp() {
  const app = express();
  const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

  // Parser JSON pour les requêtes API
  app.use(express.json());

  // En-têtes no-cache pour fichiers HTML et JS principaux
  app.use((req, res, next) => {
    if (req.path === '/' || req.path.endsWith('.html') || req.path.endsWith('.js')) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
    next();
  });

  // Middleware d'authentification utilisateur
  app.use(authMiddleware);

  // Validation des liens magnet / hash avant tout appel à TorrServer ou FFmpeg
  app.use(validateTorrentParams);

  // Routes système AVANT les fichiers statiques : index.html et sw.js y reçoivent la version des
  // ressources ({{ASSET_VERSION}}) ; servis bruts par express.static, le marqueur resterait tel quel
  app.use(systemRoutes);

  // Servir les fichiers statiques (CSS, JS, Icônes, Vendor) mis en cache par le navigateur
  app.use(express.static(PUBLIC_DIR, { maxAge: '1h', index: false }));

  // Garde d'accès des flux (compte, jeton de lecture `mt` ou invité de salle). /api/streams/capacity reste ouvert : le lecteur y apprend pourquoi une
  // lecture est refusée (serveur saturé, coupure par l'administrateur, connexion requise)
  const requireMediaAccess = createMediaAccessGuard(partyStore.hasMember, mediaTokens.verify);
  app.use(MEDIA_PATHS, (req, res, next) => {
    if (req.baseUrl === '/api/streams' && req.path === '/capacity') return next();
    return requireMediaAccess(req, res, next);
  });

  // Montage des routes modulaires
  app.use(authRoutes);
  app.use(searchRoutes);
  app.use(streamRoutes);
  app.use(torrserverRoutes);
  app.use(syncRoutes);
  app.use(pushRoutes);
  app.use(adminRoutes);
  app.use(downloadRoutes);
  app.use(calendarRoutes);
  app.use(sourceRoutes);
  app.use(autoDownloadRoutes);
  app.use(partyRoutes);
  app.use(newEpisodesRoutes);

  return app;
}

export default createApp;
