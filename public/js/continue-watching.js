// =========================================================================
// --- « CONTINUER » : UNE CARTE PAR ANIME (ACCUEIL) ---
// =========================================================================
//
// L'historique (history.js) garde une entrée par épisode (torrent + fichier). Sur l'accueil,
// on les regroupe par anime et on propose la suite logique :
//   - dernier épisode entamé    → « Reprendre ép. N à 12:34 » (même torrent, même position) ;
//   - dernier épisode terminé   → « Épisode N+1 » : lecture directe (fiche AniList + meilleure source) ;
//     sans source automatique, on reste sur la fiche, positionnée sur l'épisode ;
//   - épisode N+1 pas encore sorti → compte à rebours, un clic ouvre la fiche ;
//   - série terminée (liste AniList « En cours » le sait) → l'anime sort de la rangée.
// Regroupement : par ID AniList (correspondance « anilist_map_<nom> » posée à la lecture),
// sinon par nom + saison. L'onglet Historique reste, lui, la liste détaillée par épisode.
// « Retirer de Continuer » ne supprime rien de l'historique : l'anime est masqué jusqu'au
// prochain visionnage (propre au profil et à l'appareil).

(function () {
    const CONTINUE_HIDDEN_KEY_PREFIX = 'animflix_continue_hidden';
    const RESUME_MIN_SECONDS = 15;

    function normalizeKey(s) {
        return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');
    }

    function episodeNumberOf(item) {
        const raw = String(item?.episode || '');
        const m = raw.match(/(\d{1,4})\s*$/) || raw.match(/(\d{1,4})/);
        return m ? parseInt(m[1], 10) : null;
    }

    function airedCountOf(media) {
        if (!media) return null;
        if (media.status === 'NOT_YET_RELEASED') return 0;
        if (media.nextAiringEpisode?.episode) return media.nextAiringEpisode.episode - 1;
        return media.episodes || null;
    }

    /**
     * Regroupe l'historique par anime, du plus récent au plus ancien.
     * opts.resolveAnilistId(animeName) → id | null ; opts.watching : liste AniList « En cours »
     * ({ progress, media }) ; opts.hidden : { groupKey: horodatage du masquage }.
     * Chaque groupe : { key, anilistId, latest, episodeCount, action }, action.type parmi
     * resume | next | upcoming | finished | rewatch.
     */
    function groupContinueWatching(history, opts = {}) {
        const resolveId = typeof opts.resolveAnilistId === 'function' ? opts.resolveAnilistId : () => null;
        const watching = Array.isArray(opts.watching) ? opts.watching : [];
        const hidden = opts.hidden || {};

        const sorted = (Array.isArray(history) ? history : [])
            .filter(h => h && h.key)
            .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

        const groups = new Map();
        sorted.forEach(item => {
            const id = Number(resolveId(item.animeName)) || null;
            const key = id ? `al:${id}` : `n:${normalizeKey(item.animeName)}|${normalizeKey(item.season)}`;
            if (!groups.has(key)) groups.set(key, { key, anilistId: id, latest: item, episodes: new Set() });
            const ep = episodeNumberOf(item);
            if (ep) groups.get(key).episodes.add(ep);
        });

        return Array.from(groups.values())
            .filter(g => !(hidden[g.key] >= (g.latest.updatedAt || 0)))
            .map(g => {
                const entry = g.anilistId ? watching.find(e => e?.media && Number(e.media.id) === g.anilistId) : null;
                return {
                    key: g.key,
                    anilistId: g.anilistId,
                    latest: g.latest,
                    episodeCount: g.episodes.size,
                    action: nextActionFor(g.latest, entry)
                };
            });
    }

    function nextActionFor(latest, watchingEntry) {
        const ep = episodeNumberOf(latest);
        const started = (latest.currentTime || 0) >= RESUME_MIN_SECONDS;
        if (!latest.completed) {
            return { type: 'resume', ep, time: started ? latest.currentTime : 0, pct: started ? (latest.progressPct || 0) : 0 };
        }
        if (!ep) return { type: 'rewatch', ep: null };

        // Épisode suivant : AniList peut savoir que l'on est allé plus loin (autre appareil, autre app)
        const media = watchingEntry?.media || null;
        const nextEp = Math.max(ep, Number(watchingEntry?.progress) || 0) + 1;
        const aired = airedCountOf(media);
        if (media && aired !== null && nextEp > aired) {
            const airing = media.nextAiringEpisode;
            if (airing?.airingAt && airing.episode === nextEp) return { type: 'upcoming', ep: nextEp, airingAt: airing.airingAt };
            if (media.status === 'FINISHED' || (media.episodes && nextEp > media.episodes)) return { type: 'finished', ep: nextEp };
        }
        return { type: 'next', ep: nextEp };
    }

    // --- DONNÉES DU NAVIGATEUR ---

    function hiddenStorageKey() {
        const prof = typeof getActiveProfile === 'function' ? getActiveProfile() : { id: 'default' };
        return prof.id === 'default' ? CONTINUE_HIDDEN_KEY_PREFIX : `${CONTINUE_HIDDEN_KEY_PREFIX}_${prof.id}`;
    }

    function readHidden() {
        try {
            const parsed = JSON.parse(localStorage.getItem(hiddenStorageKey()) || '{}');
            return parsed && typeof parsed === 'object' ? parsed : {};
        } catch (e) {
            return {};
        }
    }

    // Anime de la liste AniList « En cours » dont un titre correspond au nom tiré du torrent
    function findWatchingIdByTitle(animeName, watching) {
        const name = normalizeKey(animeName);
        if (name.length < 4 || !Array.isArray(watching)) return null;
        const hit = watching.find(e => {
            const m = e?.media;
            if (!m) return false;
            return [m.title?.romaji, m.title?.english, m.title?.userPreferred, ...(m.synonyms || [])]
                .map(normalizeKey)
                .some(t => t.length >= 4 && (t === name || t.startsWith(name) || name.startsWith(t)));
        });
        return hit ? Number(hit.media.id) || null : null;
    }

    // ID AniList d'un anime de l'historique : correspondance connue, liste « En cours », sinon recherche AniList
    // (même requête que le suivi du lecteur, js/anilist/tracking.js) ; le résultat est mémorisé
    async function resolveAnilistIdForName(animeName) {
        const known = resolveAnilistIdFromMap(animeName);
        if (known) return known;
        const watching = (typeof anilistWatchingList !== 'undefined' && Array.isArray(anilistWatchingList)) ? anilistWatchingList : [];
        let id = findWatchingIdByTitle(animeName, watching);
        if (!id && animeName && typeof callAnilistGraphQL === 'function') {
            try {
                const data = await callAnilistGraphQL('query ($search: String) { Media(search: $search, type: ANIME) { id } }', { search: animeName });
                id = Number(data?.Media?.id) || null;
            } catch (e) {
                console.warn('[Continuer] Recherche AniList impossible :', e.message);
            }
        }
        if (id) {
            try { localStorage.setItem('anilist_map_' + animeName.toLowerCase(), id); } catch (e) {}
        }
        return id;
    }

    function resolveAnilistIdFromMap(animeName) {
        if (!animeName) return null;
        try {
            return parseInt(localStorage.getItem('anilist_map_' + animeName.toLowerCase()), 10) || null;
        } catch (e) {
            return null;
        }
    }

    /** Groupes à afficher dans « Continuer » (séries terminées exclues) */
    function getContinueWatchingGroups() {
        const history = typeof getPlaybackHistory === 'function' ? getPlaybackHistory() : [];
        const watching = (typeof anilistWatchingList !== 'undefined' && Array.isArray(anilistWatchingList)) ? anilistWatchingList : [];
        return groupContinueWatching(history, {
            resolveAnilistId: resolveAnilistIdFromMap,
            watching,
            hidden: readHidden()
        }).filter(g => g.action.type !== 'finished');
    }

    // --- RENDU ---

    function actionTexts(g) {
        const a = g.action;
        const latestLabel = g.latest.episode || (a.ep ? `Épisode ${a.ep}` : '');
        if (a.type === 'resume') {
            return a.time > 0
                ? { badge: a.ep ? `Ép. ${a.ep}` : 'En cours', cta: `▶ Reprendre${a.ep ? ` l'ép. ${a.ep}` : ''} à ${formatTimestamp(a.time)}`, status: `${a.pct}% regardé` }
                : { badge: a.ep ? `Ép. ${a.ep}` : 'En cours', cta: `▶ Regarder${a.ep ? ` l'ép. ${a.ep}` : ''}`, status: 'À peine commencé' };
        }
        if (a.type === 'next') {
            return { badge: `Ép. ${a.ep}`, cta: `▶ Épisode ${a.ep}`, status: `${latestLabel} terminé` };
        }
        if (a.type === 'upcoming') {
            return { badge: `Ép. ${a.ep}`, cta: 'Voir la fiche', status: `${latestLabel} terminé`, airingAt: a.airingAt };
        }
        return { badge: 'Vu', cta: '↺ Revoir', status: 'Terminé' };
    }

    function renderContinueWatchingCards(groups) {
        return groups.map(g => {
            const item = g.latest;
            const title = item.animeName || 'Anime';
            const poster = item.poster || posterFallback(title);
            const t = actionTexts(g);
            const pct = g.action.type === 'resume' ? g.action.pct : 0;
            const seenLabel = g.episodeCount > 1 ? `${g.episodeCount} épisodes vus` : (item.season || '');
            const airing = t.airingAt
                ? `<span class="continue-card-airing">⏳ Sortie dans <span class="airing-countdown-text" data-airing-at="${Number(t.airingAt)}">${escapeHtml(formatAiringCountdown(t.airingAt * 1000 - Date.now()))}</span></span>`
                : '';
            return `
                <div class="card card-history card-continue" role="button" tabindex="0"
                    data-anilist-id="${Number(g.anilistId) || ''}" data-action="${escapeHtml(g.action.type)}"
                    onclick="continueWatchingAnime(${jsArg(g.key)})"
                    onkeydown="if (!event.defaultPrevented && event.target === this && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); continueWatchingAnime(${jsArg(g.key)}); }"
                    title="${escapeHtml(`${title} : ${t.cta.replace(/^[▶↺]\s*/, '')}`)}">
                    <div class="card-img-wrap">
                        <img src="${escapeHtml(poster)}" loading="lazy" alt="${escapeHtml(title)}" ${posterOnErrorAttr('Anime')}>
                        <button class="card-btn-delete-history" onclick="hideContinueWatching(${jsArg(g.key)}, event)"
                            title="Retirer de « Continuer » (l'historique est conservé)" aria-label="Retirer ${escapeHtml(title)} de Continuer">✕</button>
                        <div class="card-overlay-hover">
                            <span class="btn-play-hover">${escapeHtml(t.cta)}</span>
                        </div>
                        <div class="card-badges-top">
                            <span class="badge-tag-mini badge-tag-ep continue-card-badge ${g.action.type === 'next' ? 'is-next' : ''}">${escapeHtml(t.badge)}</span>
                        </div>
                        ${pct > 0 ? `<div class="card-history-progress-wrap"><div class="card-history-progress-bar" style="width: ${Math.min(100, pct)}%;"></div></div>` : ''}
                    </div>
                    <div class="card-info">
                        <span class="card-title" title="${escapeHtml(title)}">${escapeHtml(title)}</span>
                        <div class="continue-card-meta">${escapeHtml(t.status)}${seenLabel ? ` · ${escapeHtml(seenLabel)}` : ''}</div>
                        ${airing}
                        <div class="continue-card-ago">${escapeHtml(formatTimeAgo(item.updatedAt))}</div>
                        <div class="card-next-ep-btn-pill continue-card-cta"><span>${escapeHtml(t.cta)}</span></div>
                    </div>
                </div>`;
        }).join('');
    }

    // --- ACTIONS ---

    async function continueWatchingAnime(groupKey) {
        const group = getContinueWatchingGroups().find(g => g.key === groupKey);
        if (!group) return;
        const { action, latest } = group;

        // Épisode entamé (ou revu sans numéro) : même torrent, même position
        if (action.type === 'resume' || action.type === 'rewatch') {
            resumeAnimeFromHistory(latest.key);
            return;
        }

        // Épisode suivant : fiche de l'anime (retour du lecteur) puis lecture directe s'il est diffusé ;
        // épisode à venir : la fiche seule, positionnée sur l'épisode
        const anilistId = group.anilistId || await resolveAnilistIdForName(latest.animeName);
        if (anilistId && typeof openAnimePage === 'function') {
            await openAnimeEpisodeFromHome(anilistId, action.ep, { play: action.type === 'next' });
            return;
        }

        // Aucune fiche AniList trouvée : recherche Nyaa ciblée sur l'épisode suivant
        if (typeof executeSearchForAnime === 'function') {
            executeSearchForAnime(latest.animeName, {
                animeName: latest.animeName,
                searchTitle: latest.animeName,
                nextEp: action.ep,
                coverImage: latest.poster || null
            });
        }
    }

    /**
     * Depuis l'accueil (« Continuer », « Nouveaux épisodes ») : fiche de l'anime positionnée sur l'épisode
     * (le retour du lecteur y ramène), puis lecture directe s'il est diffusé et si opts.play.
     * Sans source automatique, on reste sur la fiche au lieu d'ouvrir la liste des torrents.
     */
    async function openAnimeEpisodeFromHome(anilistId, ep, opts = {}) {
        if (!anilistId || typeof openAnimePage !== 'function') return;
        await openAnimePage(anilistId, { ep });
        if (!opts.play || !ep || window._currentAnimePageId !== anilistId) return;
        const media = typeof getCurrentAnimePageMedia === 'function' ? getCurrentAnimePageMedia() : null;
        const aired = airedCountOf(media);
        if (aired !== null && ep > aired) {
            showToast(`⏳ L'épisode ${ep} n'est pas encore sorti`);
            return;
        }
        if (typeof playAnimeEpisode === 'function') playAnimeEpisode(ep, { stayOnPageIfNoSource: true });
    }

    function hideContinueWatching(groupKey, event) {
        if (event) {
            event.stopPropagation();
            event.preventDefault();
        }
        const hidden = readHidden();
        hidden[groupKey] = Date.now();
        try { localStorage.setItem(hiddenStorageKey(), JSON.stringify(hidden)); } catch (e) {}
        showToast("Retiré de « Continuer » (l'historique est conservé)");
        if (typeof renderHomeScreen === 'function') renderHomeScreen();
    }

    window.groupContinueWatching = groupContinueWatching;
    window.findWatchingIdByTitle = findWatchingIdByTitle;
    window.getContinueWatchingGroups = getContinueWatchingGroups;
    window.renderContinueWatchingCards = renderContinueWatchingCards;
    window.continueWatchingAnime = continueWatchingAnime;
    window.openAnimeEpisodeFromHome = openAnimeEpisodeFromHome;
    window.hideContinueWatching = hideContinueWatching;
})();
