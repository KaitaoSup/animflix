import { episodeHasTorrent } from './episodeNotifier.js';
import { searchAllTorrents } from './torrentAggregator.js';
import { PUSH_LANGS } from './pushStore.js';

/**
 * Rangée « Nouveaux épisodes » de l'accueil : une source torrent existe-t-elle pour ces épisodes
 * tout juste diffusés ? Le navigateur fournit les épisodes (sa liste AniList « En cours » et le
 * planning AniList), le serveur répond avec la même règle que les notifications (episodeHasTorrent).
 *
 * Cache par épisode et par langue : une source trouvée le reste (6 h), une absence est revérifiée
 * au bout de 10 min. Les vérifications d'une même requête sont faites 3 par 3.
 */

export const NEW_EPISODES_LIMITS = {
  MAX_ITEMS: 24,
  MAX_TITLE_LENGTH: 200,
  FOUND_TTL_MS: 6 * 60 * 60 * 1000,
  MISSING_TTL_MS: 10 * 60 * 1000,
  CONCURRENCY: 3,
  MAX_CACHE_ENTRIES: 2000
};

const cleanTitle = (t) => (typeof t === 'string' ? t.trim().slice(0, NEW_EPISODES_LIMITS.MAX_TITLE_LENGTH) : '');

/**
 * Valide le corps de POST /api/episodes/availability.
 * → { lang, items: [{ mediaId, episode, airingAt, media: { title } }] } ou { error }
 */
export function normalizeAvailabilityRequest(body) {
  const lang = PUSH_LANGS.includes(body?.lang) ? body.lang : 'vostfr';
  if (!Array.isArray(body?.items)) return { error: 'items manquant' };
  if (body.items.length > NEW_EPISODES_LIMITS.MAX_ITEMS) return { error: `${NEW_EPISODES_LIMITS.MAX_ITEMS} épisodes au plus` };

  const seen = new Set();
  const items = [];
  for (const raw of body.items) {
    const mediaId = Number(raw?.mediaId);
    const episode = Number(raw?.episode);
    const airingAt = Number(raw?.airingAt);
    if (!Number.isInteger(mediaId) || mediaId <= 0) continue;
    if (!Number.isInteger(episode) || episode < 1 || episode > 5000) continue;
    if (!Number.isInteger(airingAt) || airingAt <= 0) continue;
    const title = {
      romaji: cleanTitle(raw?.titles?.romaji),
      english: cleanTitle(raw?.titles?.english),
      userPreferred: cleanTitle(raw?.titles?.userPreferred)
    };
    if (!title.romaji && !title.english && !title.userPreferred) continue;
    const key = `${mediaId}|${episode}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ mediaId, episode, airingAt, media: { id: mediaId, title } });
  }
  return { lang, items };
}

export function createEpisodeAvailability({
  searchTorrents = searchAllTorrents,
  hasTorrent = episodeHasTorrent,
  now = () => Date.now()
} = {}) {
  const cache = new Map(); // `${mediaId}|${episode}|${lang}` -> { available, at } ou { pending }

  function prune() {
    if (cache.size <= NEW_EPISODES_LIMITS.MAX_CACHE_ENTRIES) return;
    const t = now();
    for (const [key, v] of cache) {
      if (v.pending) continue;
      const ttl = v.available ? NEW_EPISODES_LIMITS.FOUND_TTL_MS : NEW_EPISODES_LIMITS.MISSING_TTL_MS;
      if (t - v.at > ttl) cache.delete(key);
    }
    // Toujours trop gros : on retire les plus anciennes entrées
    for (const key of cache.keys()) {
      if (cache.size <= NEW_EPISODES_LIMITS.MAX_CACHE_ENTRIES) break;
      cache.delete(key);
    }
  }

  function checkOne(item, lang) {
    const key = `${item.mediaId}|${item.episode}|${lang}`;
    const hit = cache.get(key);
    if (hit?.pending) return hit.pending;
    if (hit) {
      const ttl = hit.available ? NEW_EPISODES_LIMITS.FOUND_TTL_MS : NEW_EPISODES_LIMITS.MISSING_TTL_MS;
      if (now() - hit.at <= ttl) return Promise.resolve(hit.available);
    }
    const pending = hasTorrent({ media: item.media, episode: item.episode, airingAtS: item.airingAt, lang, searchTorrents })
      .then(available => {
        cache.set(key, { available: !!available, at: now() });
        prune();
        return !!available;
      })
      .catch(() => {
        cache.delete(key);
        return false;
      });
    cache.set(key, { pending });
    return pending;
  }

  /** → [{ mediaId, episode, available }] dans l'ordre des items */
  async function check(items, lang) {
    const results = new Array(items.length);
    let next = 0;
    const worker = async () => {
      while (next < items.length) {
        const i = next++;
        const item = items[i];
        results[i] = { mediaId: item.mediaId, episode: item.episode, available: await checkOne(item, lang) };
      }
    };
    await Promise.all(Array.from({ length: Math.min(NEW_EPISODES_LIMITS.CONCURRENCY, items.length) }, worker));
    return results;
  }

  return { check };
}
