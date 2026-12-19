import { Router } from 'express';
import { createEpisodeAvailability, normalizeAvailabilityRequest } from '../services/newEpisodesService.js';

const router = Router();
const availability = createEpisodeAvailability();

/**
 * Rangée « Nouveaux épisodes » de l'accueil : sources torrent des épisodes tout juste diffusés.
 * Corps : { lang, items: [{ mediaId, episode, airingAt, titles: { romaji, english, userPreferred } }] }
 * Réponse : { items: [{ mediaId, episode, available }] }
 * Ouvert comme la recherche (/api/search) : seuls des titres publics sont cherchés.
 */
router.post('/api/episodes/availability', async (req, res) => {
  const parsed = normalizeAvailabilityRequest(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  try {
    res.json({ items: await availability.check(parsed.items, parsed.lang) });
  } catch (err) {
    console.warn('⚠️ Nouveaux épisodes : vérification des sources impossible :', err.message);
    res.status(500).json({ error: 'Vérification des sources impossible' });
  }
});

export default router;
