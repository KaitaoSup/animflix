// =========================================================================
// --- RECHERCHE TEXTE : FICHES ANIME D'ABORD, TORRENTS EN VUE AVANCÉE ---
// =========================================================================
//
// Une recherche dans la barre du haut affiche les fiches AniList (un clic : épisodes et
// lecture). La liste brute des torrents Nyaa (search.js) reste à un clic, onglet « Torrents ».
// Les deux vues partagent #results ; leur adresse diffère : #/search?q=… et #/search?q=…&view=torrents

const ANIME_SEARCH_MAX = 24;

// Numéro de la recherche en cours, toutes vues confondues : une réponse lente ne doit pas écraser la suivante
let searchRequestId = 0;
function nextSearchRequest() { return ++searchRequestId; }
function isCurrentSearch(id) { return id === searchRequestId; }

/** En-tête « Fiches anime | Torrents ». `view` null : recherche ciblée (épisode précis), pas d'en-tête. */
function renderSearchHeader(query, view) {
    const header = document.getElementById('searchHeader');
    if (!header) return;
    header.style.display = view ? 'flex' : 'none';
    if (!view) {
        header.innerHTML = '';
        return;
    }
    const tab = (id, label, title) => `
        <button type="button" class="filter-chip ${view === id ? 'active' : ''}" aria-pressed="${view === id}"
            onclick="showSearchView('${id}')" title="${title}">${label}</button>`;
    header.dataset.query = query;
    header.innerHTML = `
        <h2 class="search-header-title">Résultats pour « ${escapeHtml(query)} »</h2>
        <div class="search-view-switch" role="group" aria-label="Type de résultats">
            ${tab('anime', 'Fiches anime', 'Choisir un anime, puis un épisode')}
            ${tab('torrents', 'Torrents', 'Vue avancée : liste brute des torrents')}
        </div>`;
}

function showSearchView(view) {
    const query = document.getElementById('searchHeader')?.dataset.query;
    if (!query) return;
    if (view === 'torrents') searchTorrents(query);
    else searchAnimeSheets(query);
}

/** Recherche libre de torrents (vue avancée), sans épisode visé. */
function searchTorrents(query) {
    closeDetailForSearch();
    currentTargetNextEpisode = null;
    return executeSearchForAnime(query, null);
}

function closeDetailForSearch() {
    if (typeof AppRouter !== 'undefined' && AppRouter.isDetailOpen()) closeDetailView({ navigate: false });
}

async function searchAnimeSheets(query) {
    closeDetailForSearch();
    currentTargetNextEpisode = null;
    const requestId = nextSearchRequest();
    showCatalogSubView('search');

    const route = AppRouter.searchPath(query);
    window._lastSearchRoute = route;
    window._renderedSearchRoute = null;
    AppRouter.sync(route);

    for (const id of ['searchTargetBanner', 'searchFilterBar']) {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
    }
    renderSearchHeader(query, 'anime');
    const results = document.getElementById('results');
    results.innerHTML = renderSkeletonCards(12);

    try {
        const list = await fetchAnimeSheets(query);
        if (!isCurrentSearch(requestId)) return;
        results.innerHTML = list.length
            ? list.map(animeSheetCardHtml).join('')
            : animeSearchEmptyHtml(`Aucune fiche anime pour « ${query} ».`, 'Vérifiez le titre, ou cherchez directement parmi les torrents.');
        window._renderedSearchRoute = route;
    } catch (e) {
        if (!isCurrentSearch(requestId)) return;
        results.innerHTML = animeSearchEmptyHtml('AniList ne répond pas.', 'La recherche de torrents fonctionne toujours.');
    }
}

async function fetchAnimeSheets(query) {
    const showAdult = typeof getShowNsfwPreference === 'function' && getShowNsfwPreference();
    const token = typeof getAnilistToken === 'function' && getAnilistToken();
    const data = await callAnilistGraphQL(`
        query ($search: String) {
            Page(page: 1, perPage: ${ANIME_SEARCH_MAX}) {
                media(type: ANIME, search: $search, sort: [SEARCH_MATCH, POPULARITY_DESC]${showAdult ? '' : ', isAdult: false'}) {
                    id format status seasonYear episodes averageScore
                    title { english romaji userPreferred }
                    coverImage { large }
                    nextAiringEpisode { episode }
                    ${token ? 'mediaListEntry { status progress }' : ''}
                }
            }
        }`, { search: query });
    return data?.Page?.media || [];
}

function animeSheetCardHtml(m) {
    const title = m.title?.english || m.title?.userPreferred || m.title?.romaji || 'Anime';
    const alt = m.title?.romaji && m.title.romaji !== title ? m.title.romaji : '';
    const aired = m.nextAiringEpisode?.episode ? m.nextAiringEpisode.episode - 1 : 0;
    const meta = [
        FORMAT_LABELS[m.format] || m.format,
        m.seasonYear,
        m.episodes ? `${m.episodes} ép.` : (aired ? `${aired} ép. diffusés` : null)
    ].filter(Boolean).join(' · ');
    const entry = m.mediaListEntry;
    const watching = entry && (entry.status === 'CURRENT' || entry.status === 'REPEATING') && entry.progress > 0;
    const listLabel = entry ? (LIST_STATUS_LABELS[entry.status] || '') + (watching ? ` · ép. ${Number(entry.progress)}` : '') : '';
    const stateLabel = m.status === 'RELEASING' ? 'En diffusion' : (m.status === 'NOT_YET_RELEASED' ? 'À venir' : '');
    return `
        <div class="card anime-sheet-card" role="button" tabindex="0" onclick="openAnimePage(${Number(m.id)})"
            onkeydown="if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); this.click(); }"
            aria-label="${escapeHtml(`${title}, ${meta}`)}">
            <div class="card-img-wrap">
                <img src="${escapeHtml(m.coverImage?.large || posterFallback(title))}" loading="lazy" alt="" ${posterOnErrorAttr(title)}>
                <div class="card-overlay-hover"><span class="btn-play-hover">Voir les épisodes</span></div>
                <div class="card-badges-top">
                    ${m.averageScore ? `<span class="badge-tag-mini">⭐ ${(m.averageScore / 10).toFixed(1)}</span>` : ''}
                    ${stateLabel ? `<span class="badge-tag-mini">${stateLabel}</span>` : ''}
                </div>
            </div>
            <div class="card-info">
                <span class="card-title" title="${escapeHtml(title)}">${escapeHtml(title)}</span>
                ${alt ? `<span class="anime-sheet-alt">${escapeHtml(alt)}</span>` : ''}
                <span class="anime-sheet-meta">${escapeHtml(meta)}</span>
                ${listLabel ? `<span class="anime-sheet-list">${escapeHtml(listLabel)}</span>` : ''}
            </div>
        </div>`;
}

function animeSearchEmptyHtml(title, hint) {
    return `
        <div class="empty-state" style="grid-column: 1 / -1;">
            ${escapeHtml(title)}<br>
            <span class="anime-search-empty-hint">${escapeHtml(hint)}</span><br>
            <button type="button" class="btn-secondary" onclick="showSearchView('torrents')">Chercher parmi les torrents</button>
        </div>`;
}

/** Entrée ou bouton « Chercher » : toujours les fiches anime. */
function handleSearchClick() {
    const query = document.getElementById('searchInput').value.trim();
    if (query) {
        searchAnimeSheets(query);
        return;
    }
    closeDetailForSearch();
    showHomeScreen();
}

/**
 * Langue des sources changée dans la barre du haut : ne recharge que ce qui en dépend à l'écran
 * (sources de la fiche anime ou liste de torrents), sans lancer de recherche ni fermer le lecteur.
 */
function onSearchTypeChange() {
    if (typeof AppRouter !== 'undefined' && AppRouter.isDetailOpen()) return;
    const visible = id => {
        const el = document.getElementById(id);
        return !!el && el.style.display !== 'none';
    };
    if (visible('animeView')) {
        refreshAnimePageSources();
    } else if (visible('searchView') && window._lastTorrentSearch && window._lastTorrentSearch.route === window._lastSearchRoute) {
        const { title, target } = window._lastTorrentSearch;
        executeSearchForAnime(title, target);
    }
}
