// =========================================================================
// --- « NOUVEAUX ÉPISODES » : RANGÉE DE L'ACCUEIL (COMPTE ANILIST LIÉ) ---
// =========================================================================
//
// Animes de la liste AniList « En cours » dont un épisode pas encore vu est sorti ces 7 derniers
// jours (planning AniList). Une carte par anime :
//   - « ▶ Épisode N » : le prochain à regarder (progression AniList + 1), lancé directement ;
//   - « Ép. 10 sorti il y a 3 h · 3 à voir » quand on a plusieurs épisodes de retard ;
//   - source : « ✓ Dispo en VOSTFR » / « ⏳ Pas encore de source », vérifiée par le serveur avec la
//     même règle que les notifications (POST /api/episodes/availability), pour l'épisode à regarder
//     s'il fait partie des sorties récentes (les plus anciens ont normalement déjà leurs sources).
// Planning et sources sont gardés 10 min (mémoire + localStorage) : l'accueil s'affiche tout de suite,
// puis la rangée est mise à jour seule (#homeNewEpisodesSection) sans redessiner le reste.

(function () {
    const LOOKBACK_S = 7 * 24 * 60 * 60;
    const CACHE_TTL_MS = 10 * 60 * 1000;
    const CACHE_KEY = 'animflix_new_episodes_cache';
    const SECTION_ID = 'homeNewEpisodesSection';
    const MAX_CARDS = 6;
    const LANG_LABELS = { vostfr: 'VOSTFR', vf: 'VF', multisub: 'Multi-Sub', sub: 'VOSTA' };

    const AIRINGS_QUERY = `
        query ($ids: [Int], $from: Int, $to: Int, $page: Int) {
            Page(page: $page, perPage: 50) {
                pageInfo { hasNextPage }
                airingSchedules(mediaId_in: $ids, airingAt_greater: $from, airingAt_lesser: $to, sort: TIME_DESC) {
                    mediaId
                    episode
                    airingAt
                }
            }
        }
    `;

    /**
     * Cartes à afficher, de la sortie la plus récente à la plus ancienne.
     * watching : [{ progress, media }] ; airings : [{ mediaId, episode, airingAt }] (s) ;
     * availability : { 'mediaId|episode': true|false } ; opts.showAdult, opts.nowS.
     */
    function buildNewEpisodeCards(watching, airings, availability = {}, opts = {}) {
        const nowS = opts.nowS || Math.floor(Date.now() / 1000);
        const byMedia = new Map();
        (airings || []).forEach(a => {
            if (!a || !a.mediaId || !a.episode || !(a.airingAt <= nowS)) return;
            if (!byMedia.has(a.mediaId)) byMedia.set(a.mediaId, []);
            byMedia.get(a.mediaId).push(a);
        });

        const cards = [];
        (watching || []).forEach(entry => {
            const media = entry?.media;
            if (!media?.id) return;
            if (!opts.showAdult && (media.isAdult === true || (media.genres || []).includes('Hentai'))) return;
            const progress = Number(entry.progress) || 0;
            const unseen = (byMedia.get(Number(media.id)) || []).filter(a => a.episode > progress);
            if (!unseen.length) return;

            const latest = unseen.reduce((a, b) => (b.episode > a.episode ? b : a));
            const nextEp = progress + 1;
            const nextAiring = unseen.find(a => a.episode === nextEp) || null;
            const availKey = `${media.id}|${nextEp}`;
            cards.push({
                mediaId: Number(media.id),
                media,
                nextEp,
                behind: latest.episode - progress,
                latestEp: latest.episode,
                latestAiringAt: latest.airingAt,
                // Disponibilité vérifiée seulement pour un épisode sorti ces 7 derniers jours
                nextEpAiringAt: nextAiring ? nextAiring.airingAt : null,
                available: nextAiring && Object.prototype.hasOwnProperty.call(availability, availKey) ? availability[availKey] : null
            });
        });
        return cards.sort((a, b) => b.latestAiringAt - a.latestAiringAt);
    }

    // --- ÉTAT ET CACHE ---

    let state = { key: null, at: 0, airings: [], availability: {} };
    let loading = null;

    function currentLang() {
        try { return localStorage.getItem('animflix_default_search_type') || 'vostfr'; } catch (e) { return 'vostfr'; }
    }

    function watchingList() {
        return (typeof anilistWatchingList !== 'undefined' && Array.isArray(anilistWatchingList)) ? anilistWatchingList : [];
    }

    function isLinked() {
        try {
            return !!(localStorage.getItem('anilist_token') && typeof currentAnilistUser !== 'undefined' && currentAnilistUser);
        } catch (e) {
            return false;
        }
    }

    // Clé du cache : compte, langue et animes suivis (un anime ajouté ou retiré relance la recherche)
    function stateKey() {
        const ids = watchingList().map(e => Number(e?.media?.id)).filter(Boolean).sort((a, b) => a - b);
        const user = (typeof currentAnilistUser !== 'undefined' && currentAnilistUser) ? (currentAnilistUser.id || currentAnilistUser.name) : '';
        return `${user}|${currentLang()}|${ids.join(',')}`;
    }

    function restoreCache() {
        if (state.key) return;
        try {
            const saved = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
            if (saved && saved.key && Array.isArray(saved.airings)) state = { key: saved.key, at: saved.at || 0, airings: saved.airings, availability: saved.availability || {} };
        } catch (e) {}
    }

    function saveCache() {
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(state)); } catch (e) {}
    }

    function showAdult() {
        return typeof getShowNsfwPreference === 'function' ? getShowNsfwPreference() : false;
    }

    /** Cartes connues tout de suite (cache), sans requête */
    function getNewEpisodeCards() {
        if (!isLinked()) return [];
        restoreCache();
        if (state.key !== stateKey()) return [];
        return buildNewEpisodeCards(watchingList(), state.airings, state.availability, { showAdult: showAdult() });
    }

    async function fetchRecentAirings(ids) {
        const nowS = Math.floor(Date.now() / 1000);
        const airings = [];
        for (let page = 1; page <= 3; page++) {
            const data = await callAnilistGraphQL(AIRINGS_QUERY, { ids, from: nowS - LOOKBACK_S, to: nowS, page });
            airings.push(...(data?.Page?.airingSchedules || []));
            if (!data?.Page?.pageInfo?.hasNextPage) break;
        }
        return airings.map(a => ({ mediaId: Number(a.mediaId), episode: Number(a.episode), airingAt: Number(a.airingAt) }));
    }

    async function fetchAvailability(cards, lang) {
        const toCheck = cards.filter(c => c.nextEpAiringAt).slice(0, 24);
        if (!toCheck.length) return {};
        const res = await fetch('/api/episodes/availability', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                lang,
                items: toCheck.map(c => ({
                    mediaId: c.mediaId,
                    episode: c.nextEp,
                    airingAt: c.nextEpAiringAt,
                    titles: { romaji: c.media.title?.romaji, english: c.media.title?.english, userPreferred: c.media.title?.userPreferred }
                }))
            })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const map = {};
        (data.items || []).forEach(it => { map[`${it.mediaId}|${it.episode}`] = !!it.available; });
        return map;
    }

    /** Planning puis sources ; ne fait rien si le cache est frais (sauf force) */
    function refreshNewEpisodes(force = false) {
        if (!isLinked() || typeof callAnilistGraphQL !== 'function') return Promise.resolve();
        restoreCache();
        const key = stateKey();
        const ids = watchingList().map(e => Number(e?.media?.id)).filter(Boolean);
        if (!ids.length) return Promise.resolve();
        if (!force && state.key === key && Date.now() - state.at < CACHE_TTL_MS) return Promise.resolve();
        if (loading) return loading;

        const lang = currentLang();
        loading = (async () => {
            try {
                const airings = await fetchRecentAirings(ids);
                // Planning affiché d'abord (sources de la fois précédente si même compte et même langue)
                const previous = state.key === key ? state.availability : {};
                state = { key, at: Date.now(), airings, availability: previous };
                renderNewEpisodesSection();
                const cards = buildNewEpisodeCards(watchingList(), airings, {}, { showAdult: true });
                state.availability = await fetchAvailability(cards, lang).catch(() => previous);
                saveCache();
                renderNewEpisodesSection();
            } catch (err) {
                console.warn('[Nouveaux épisodes] Chargement impossible :', err.message);
            } finally {
                loading = null;
            }
        })();
        return loading;
    }

    // --- RENDU ---

    // « sorti il y a 3h », « sorti hier », « sorti le 12 déc. »
    function timeAgoFromSeconds(airingAt) {
        const s = typeof formatTimeAgo === 'function' ? formatTimeAgo(airingAt * 1000) : '';
        if (!s) return '';
        if (/^\d/.test(s)) return `le ${s}`;
        return s.charAt(0).toLowerCase() + s.slice(1);
    }

    function renderNewEpisodeCards(cards) {
        const langLabel = LANG_LABELS[currentLang()] || 'VOSTFR';
        return cards.map(c => {
            const m = c.media;
            const title = m.title?.english || m.title?.userPreferred || m.title?.romaji || 'Anime';
            const poster = m.coverImage?.extraLarge || m.coverImage?.large || m.coverImage?.medium || posterFallback(title);
            const cta = `▶ Épisode ${c.nextEp}`;
            const meta = `Ép. ${c.latestEp} sorti ${timeAgoFromSeconds(c.latestAiringAt)}${c.behind > 1 ? ` · ${c.behind} à voir` : ''}`;
            const source = c.available === true
                ? `<span class="new-ep-source is-ok">✓ Dispo en ${escapeHtml(langLabel)}</span>`
                : c.available === false
                    ? `<span class="new-ep-source is-missing">⏳ Pas encore de source ${escapeHtml(langLabel)}</span>`
                    : '';
            const args = `${Number(c.mediaId)}, ${Number(c.nextEp)}, ${c.available === false ? 'false' : 'true'}`;
            return `
                <div class="card card-history card-new-ep" role="button" tabindex="0"
                    onclick="openNewEpisode(${args})"
                    onkeydown="if (!event.defaultPrevented && event.target === this && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); openNewEpisode(${args}); }"
                    title="${escapeHtml(`${title} : épisode ${c.nextEp}`)}">
                    <div class="card-img-wrap">
                        <img src="${escapeHtml(poster)}" loading="lazy" alt="${escapeHtml(title)}" ${posterOnErrorAttr(title)}>
                        <div class="card-overlay-hover">
                            <span class="btn-play-hover">${escapeHtml(c.available === false ? 'Voir la fiche' : cta)}</span>
                        </div>
                        <div class="card-badges-top">
                            <span class="badge-tag-mini new-ep-badge">Nouveau</span>
                        </div>
                    </div>
                    <div class="card-info">
                        <span class="card-title" title="${escapeHtml(title)}">${escapeHtml(title)}</span>
                        <div class="continue-card-meta">${escapeHtml(meta)}</div>
                        ${source}
                        <div class="card-next-ep-btn-pill continue-card-cta"><span>${escapeHtml(cta)}</span></div>
                    </div>
                </div>`;
        }).join('');
    }

    /** Contenu de la section (vide si rien de neuf) */
    function newEpisodesSectionInnerHtml(cards) {
        if (!cards.length) return '';
        return `
            <div class="home-section" style="margin-top: 36px;">
                <div class="home-section-header">
                    <div class="home-section-title-wrap">
                        <h2 class="home-section-title"><span>🆕</span> Nouveaux épisodes</h2>
                        <span class="home-section-badge">Sortis ces 7 derniers jours</span>
                    </div>
                </div>
                <div class="grid home-watching-grid">
                    ${renderNewEpisodeCards(cards.slice(0, MAX_CARDS))}
                </div>
            </div>`;
    }

    /** Section de l'accueil : à insérer dans le dashboard, puis mise à jour seule */
    function renderNewEpisodesSectionHtml() {
        return `<div id="${SECTION_ID}">${newEpisodesSectionInnerHtml(getNewEpisodeCards())}</div>`;
    }

    function renderNewEpisodesSection() {
        const el = document.getElementById(SECTION_ID);
        if (!el) return;
        const cards = getNewEpisodeCards();
        const html = newEpisodesSectionInnerHtml(cards);
        if (el.innerHTML !== html) el.innerHTML = html;
        dropDuplicateContinueCards(cards);
    }

    // Même règle que home.js au premier rendu : un anime de cette rangée n'a pas de 2e carte
    // « Épisode suivant » dans « Continuer » (une reprise en cours y reste)
    function dropDuplicateContinueCards(cards) {
        const ids = new Set(cards.map(c => String(c.mediaId)));
        if (!ids.size) return;
        document.querySelectorAll('.home-continue-section .card-continue').forEach(card => {
            if (ids.has(card.dataset.anilistId) && card.dataset.action !== 'resume') card.remove();
        });
        const section = document.querySelector('.home-continue-section');
        if (section && !section.querySelector('.card-continue')) section.remove();
    }

    function openNewEpisode(mediaId, ep, play) {
        if (typeof openAnimeEpisodeFromHome === 'function') {
            openAnimeEpisodeFromHome(Number(mediaId), Number(ep), { play: !!play });
        } else if (typeof openAnimePage === 'function') {
            openAnimePage(Number(mediaId), { ep: Number(ep) });
        }
    }

    window.buildNewEpisodeCards = buildNewEpisodeCards;
    window.getNewEpisodeCards = getNewEpisodeCards;
    window.refreshNewEpisodes = refreshNewEpisodes;
    window.renderNewEpisodesSectionHtml = renderNewEpisodesSectionHtml;
    window.openNewEpisode = openNewEpisode;
})();
