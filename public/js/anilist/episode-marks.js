// =========================================================================
// --- ÉPISODES MARQUÉS VUS / NON VUS À LA MAIN (FICHE ANIME) ---
// =========================================================================
//
// Même logique qu'AniList, qui ne connaît qu'un compteur de progression :
//   - « Marquer vu » l'épisode N        -> progression = N (les précédents sont vus aussi)
//   - « Marquer non vu » l'épisode N    -> progression = N − 1, et les épisodes ≥ N terminés
//     dans l'historique local AVANT ce moment ne comptent plus comme vus (clearFrom / clearAt).
//     Un épisode regardé ensuite redevient vu normalement.
//
// Une entrée par anime et par profil : { key, mediaId, progress, clearFrom, clearAt, updatedAt }.
// Stockée dans le localStorage et synchronisée entre appareils (espace « marks:<profil> », sync.js).
// Avec AniList connecté, la progression AniList est mise à jour en plus (fiche anime).

const STORAGE_KEY_EPISODE_MARKS = 'animflix_episode_marks';
const EPISODE_MARKS_MAX = 500;

function episodeMarksStorageKeyFor(profileId) {
    return profileId === 'default' ? STORAGE_KEY_EPISODE_MARKS : `${STORAGE_KEY_EPISODE_MARKS}_${profileId}`;
}

function episodeMarksStorageKey() {
    const prof = (typeof getActiveProfile === 'function') ? getActiveProfile() : { id: 'default' };
    return episodeMarksStorageKeyFor(prof.id);
}

function readEpisodeMarks() {
    try {
        const parsed = JSON.parse(localStorage.getItem(episodeMarksStorageKey()) || '[]');
        return Array.isArray(parsed) ? parsed.filter(m => m && Number.isInteger(m.mediaId)) : [];
    } catch (e) {
        return [];
    }
}

function writeEpisodeMarks(list) {
    const trimmed = list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, EPISODE_MARKS_MAX);
    try {
        if (trimmed.length) localStorage.setItem(episodeMarksStorageKey(), JSON.stringify(trimmed));
        else localStorage.removeItem(episodeMarksStorageKey());
    } catch (e) {}
    if (typeof scheduleCloudSync === 'function') scheduleCloudSync();
}

/** Marquage manuel de l'anime (ou null) */
function getEpisodeMark(mediaId) {
    return readEpisodeMarks().find(m => m.mediaId === Number(mediaId)) || null;
}

/**
 * Calcule le nouveau marquage. `currentProgress` = progression affichée avant le clic.
 * Fonction pure (testée) : renvoie l'entrée à enregistrer.
 */
function computeEpisodeMark(prev, mediaId, ep, watched, currentProgress, now = Date.now()) {
    const base = prev || { key: String(mediaId), mediaId: Number(mediaId), progress: 0, clearFrom: null, clearAt: null };
    const next = { ...base, key: String(mediaId), mediaId: Number(mediaId), updatedAt: now };
    if (watched) {
        next.progress = Math.max(ep, currentProgress || 0, base.progress || 0);
        // Les épisodes réinitialisés couverts par la nouvelle progression n'ont plus besoin de l'être
        if (next.clearFrom && next.clearFrom <= next.progress) next.clearFrom = next.progress + 1;
    } else {
        next.progress = Math.min(ep - 1, Math.max(currentProgress || 0, base.progress || 0));
        next.clearFrom = ep;
        next.clearAt = now;
    }
    return next;
}

function saveEpisodeMark(entry) {
    const list = readEpisodeMarks().filter(m => m.mediaId !== entry.mediaId);
    list.push(entry);
    writeEpisodeMarks(list);
    return entry;
}

/** L'entrée d'historique `item` (épisode `ep`) a-t-elle été annulée par un « non vu » ? */
function isHistoryClearedByMark(mark, ep, item) {
    if (!mark || !mark.clearFrom || !mark.clearAt || !ep) return false;
    return ep >= mark.clearFrom && (item?.updatedAt || 0) <= mark.clearAt;
}

window.getEpisodeMark = getEpisodeMark;
window.computeEpisodeMark = computeEpisodeMark;
window.saveEpisodeMark = saveEpisodeMark;
window.isHistoryClearedByMark = isHistoryClearedByMark;
window.episodeMarksStorageKeyFor = episodeMarksStorageKeyFor;
