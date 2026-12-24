// =========================================================================
// --- SUGGESTIONS DE LA BARRE DE RECHERCHE (FICHES ANIME ANILIST) ---
// =========================================================================
//
// Pendant la saisie, une liste de fiches AniList s'ouvre sous la barre du haut.
// Clic ou Entrée sur une suggestion : ouvre la fiche anime. Entrée sans suggestion
// sélectionnée : toutes les fiches correspondantes. Dernière ligne : liste brute des torrents. La liste vit dans <body> en
// position fixe, car la barre de recherche mobile coupe ce qui déborde (overflow: hidden).

(function initSearchSuggest() {
    const MIN_CHARS = 2;
    const DEBOUNCE_MS = 250;
    const MAX_RESULTS = 6;
    const CACHE_MAX = 50;

    const input = document.getElementById('searchInput');
    const box = input && input.closest('.search-box');
    if (!input || !box) return;

    const menu = document.createElement('div');
    menu.id = 'searchSuggest';
    menu.className = 'search-suggest';
    menu.setAttribute('role', 'listbox');
    menu.hidden = true;
    document.body.appendChild(menu);

    input.setAttribute('autocomplete', 'off');
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-controls', 'searchSuggest');
    input.setAttribute('aria-expanded', 'false');

    const cache = new Map(); // `${adulte}|${requête}` -> liste de médias
    let items = [];          // médias affichés
    let activeIndex = -1;    // -1 = aucune suggestion sélectionnée
    let debounceTimer = null;
    let requestId = 0;

    const isOpen = () => !menu.hidden;

    function position() {
        const r = box.getBoundingClientRect();
        const margin = 8;
        const width = Math.min(Math.max(r.width, 340), window.innerWidth - margin * 2);
        const left = Math.max(margin, Math.min(r.left, window.innerWidth - width - margin));
        menu.style.left = left + 'px';
        menu.style.top = (r.bottom + 6) + 'px';
        menu.style.width = width + 'px';
    }

    function open() {
        if (isOpen()) return;
        menu.hidden = false;
        input.setAttribute('aria-expanded', 'true');
        position();
    }

    function close() {
        clearTimeout(debounceTimer);
        requestId++; // ignore les réponses encore en vol
        if (!isOpen()) return;
        menu.hidden = true;
        activeIndex = -1;
        input.setAttribute('aria-expanded', 'false');
        input.removeAttribute('aria-activedescendant');
    }

    function mediaTitle(m) {
        return m.title?.english || m.title?.userPreferred || m.title?.romaji || 'Anime';
    }

    function highlight(text, query) {
        const safe = escapeHtml(text);
        const q = query.trim();
        if (!q) return safe;
        const idx = text.toLowerCase().indexOf(q.toLowerCase());
        if (idx === -1) return safe;
        return escapeHtml(text.slice(0, idx)) +
            '<mark>' + escapeHtml(text.slice(idx, idx + q.length)) + '</mark>' +
            escapeHtml(text.slice(idx + q.length));
    }

    function render(query, state) {
        if (state === 'loading' && !items.length) {
            menu.innerHTML = `<div class="search-suggest-status">Recherche de fiches…</div>`;
        } else if (state === 'empty') {
            menu.innerHTML = `<div class="search-suggest-status">Aucune fiche trouvée</div>`;
        } else if (state === 'error') {
            menu.innerHTML = `<div class="search-suggest-status">AniList indisponible</div>`;
        } else {
            const formats = (typeof FORMAT_LABELS !== 'undefined') ? FORMAT_LABELS : {};
            menu.innerHTML = items.map((m, i) => {
                const t = mediaTitle(m);
                const alt = [m.title?.romaji, m.title?.native].find(x => x && x !== t) || '';
                const meta = [
                    formats[m.format] || m.format,
                    m.seasonYear,
                    m.episodes ? m.episodes + ' ép.' : null,
                    m.averageScore ? '⭐ ' + m.averageScore + '%' : null
                ].filter(Boolean).join(' · ');
                return `
                    <div class="search-suggest-item${i === activeIndex ? ' is-active' : ''}" id="searchSuggestItem${i}"
                         role="option" aria-selected="${i === activeIndex}" data-index="${i}">
                        <img src="${escapeHtml(m.coverImage?.medium || posterFallback(t))}" alt="" loading="lazy" ${posterOnErrorAttr(t)}>
                        <span class="search-suggest-text">
                            <span class="search-suggest-title">${highlight(t, query)}</span>
                            ${alt ? `<span class="search-suggest-alt">${escapeHtml(alt)}</span>` : ''}
                            <span class="search-suggest-meta">${escapeHtml(meta)}</span>
                        </span>
                    </div>`;
            }).join('');
        }
        menu.insertAdjacentHTML('beforeend', `
            <div class="search-suggest-item search-suggest-torrents${activeIndex === items.length ? ' is-active' : ''}"
                 id="searchSuggestItem${items.length}" role="option" aria-selected="${activeIndex === items.length}" data-index="${items.length}">
                <span class="search-suggest-torrents-icon" aria-hidden="true">🔍</span>
                <span>Chercher les torrents « <b>${escapeHtml(query)}</b> »</span>
            </div>`);
        open();
    }

    async function fetchSuggestions(query) {
        const showAdult = (typeof getShowNsfwPreference === 'function') && getShowNsfwPreference();
        const key = (showAdult ? '1|' : '0|') + query.toLowerCase();
        if (cache.has(key)) return cache.get(key);
        const gql = `
            query ($search: String) {
                Page(page: 1, perPage: ${MAX_RESULTS}) {
                    media(type: ANIME, search: $search, sort: [SEARCH_MATCH, POPULARITY_DESC]${showAdult ? '' : ', isAdult: false'}) {
                        id format seasonYear episodes averageScore
                        title { english romaji native userPreferred }
                        coverImage { medium }
                    }
                }
            }`;
        const data = await callAnilistGraphQL(gql, { search: query });
        const list = data?.Page?.media || [];
        cache.set(key, list);
        if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
        return list;
    }

    async function update() {
        const query = input.value.trim();
        if (query.length < MIN_CHARS) {
            items = [];
            close();
            return;
        }
        const id = ++requestId;
        activeIndex = -1;
        render(query, 'loading');
        try {
            const list = await fetchSuggestions(query);
            if (id !== requestId) return;
            items = list;
            render(query, list.length ? null : 'empty');
        } catch (e) {
            if (id !== requestId) return;
            items = [];
            render(query, 'error');
        }
    }

    function setActive(index) {
        const total = items.length + 1; // + ligne « Chercher les torrents »
        activeIndex = ((index % total) + total) % total;
        menu.querySelectorAll('.search-suggest-item').forEach(el => {
            const on = Number(el.dataset.index) === activeIndex;
            el.classList.toggle('is-active', on);
            el.setAttribute('aria-selected', String(on));
            if (on) el.scrollIntoView({ block: 'nearest' });
        });
        input.setAttribute('aria-activedescendant', 'searchSuggestItem' + activeIndex);
    }

    function choose(index) {
        const media = items[index];
        close();
        if (media) {
            input.blur();
            if (typeof openAnimePage === 'function') openAnimePage(media.id);
        } else if (typeof searchTorrents === 'function') {
            searchTorrents(input.value.trim());
        }
    }

    input.addEventListener('input', () => {
        clearTimeout(debounceTimer);
        if (input.value.trim().length < MIN_CHARS) {
            items = [];
            close();
            return;
        }
        debounceTimer = setTimeout(update, DEBOUNCE_MS);
    });

    input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (!isOpen()) {
                if (input.value.trim().length >= MIN_CHARS) update();
                return;
            }
            e.preventDefault();
            setActive(activeIndex + (e.key === 'ArrowDown' ? 1 : -1));
        } else if (e.key === 'Enter') {
            if (isOpen() && activeIndex >= 0) {
                // Empêche aussi le onkeypress du champ (page de résultats)
                e.preventDefault();
                choose(activeIndex);
            } else {
                close(); // la page de résultats s'ouvre via le onkeypress du champ
            }
        } else if (e.key === 'Escape' && isOpen()) {
            e.preventDefault();
            close();
        } else if (e.key === 'Tab') {
            close();
        }
    });

    // mousedown : garder le focus dans le champ jusqu'au clic
    menu.addEventListener('mousedown', (e) => e.preventDefault());
    menu.addEventListener('click', (e) => {
        const el = e.target.closest('.search-suggest-item');
        if (el) choose(Number(el.dataset.index));
    });
    menu.addEventListener('mousemove', (e) => {
        const el = e.target.closest('.search-suggest-item');
        if (el && Number(el.dataset.index) !== activeIndex) setActive(Number(el.dataset.index));
    });

    input.addEventListener('blur', () => close());
    // Bouton « Chercher » et choix de la langue : la liste n'a plus lieu d'être
    box.querySelectorAll('button, select').forEach(el => el.addEventListener('pointerdown', () => close()));
    window.addEventListener('resize', () => { if (isOpen()) position(); });
    window.addEventListener('scroll', () => { if (isOpen()) position(); }, { passive: true });

    window.isSearchSuggestOpen = isOpen;
    window.closeSearchSuggest = close;
})();
