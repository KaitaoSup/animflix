// =========================================================================
// --- ANIMFLIX CORE APP (GLOBALS, ROUTING, TOASTS & UTILS) ---
// =========================================================================

const TORR_HOST = window.location.hostname || '127.0.0.1';
let streamTimeout = null;
let currentActiveMagnet = null;
let currentActiveFileIndex = 1;
let currentActiveAudioIndex = null;
let currentManualAudioOffset = 0.0;
let currentStreamOffset = 0;
let currentTotalDuration = 1440; // Durée totale en secondes (défaut 24 min)
let isScrubbing = false;
let controlsHideTimeout = null;
let currentSubAbort = null;
let currentTextTrack = null;
let currentAnimeItem = null;
let currentPlaySessionId = null;
// Vrai entre la demande d'une lecture et l'attache de son flux : la balise vidéo contient encore l'ancien
let isStreamSwitching = false;

/**
 * Position réelle dans l'épisode en cours (secondes). Pendant un changement de flux, `video.currentTime` est
 * encore celui du flux précédent : l'ajouter ferait croire que le nouvel épisode est déjà presque fini.
 */
function getPlaybackPosition() {
    const video = document.getElementById('videoPlayer');
    return Math.max(0, currentStreamOffset + (isStreamSwitching ? 0 : (video?.currentTime || 0)));
}

// Nettoyeur intelligent de titre d'anime (identique au backend)
function cleanAnimeTitle(raw) {
    if (!raw) return '';
    return raw
        .replace(/\[.*?\]/g, ' ')
        .replace(/\(.*?\)/g, ' ')
        .replace(/\b\d\s*[._]\s*\d\b/g, ' ')
        .replace(/\b(1080p|720p|480p|2160p|4k|x264|x265|x\.265|x\.264|hevc|av1|aac|flac|web-dl|webrip|bdrip|bd|bluray|dvd|vostfr|vf|multi|multisubs?|sub|mkv|mp4|avi|cr|crunchyroll|10bit|8bit|remux|uncensored|dual audio|final)\b/gi, ' ')
        .replace(/\b(s\d+e\d+|s\d+|e\d+|ep\s*\d+|episode\s*\d+|saison\s*\d+|season\s*\d+)\b/gi, ' ')
        .replace(/\s*-\s*\d{1,4}\b/g, ' ')
        .replace(/\b\d{1,3}\b(?=\s*$)/g, ' ')
        .replace(/[._\-\+\/\\:~]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

// --- FORMATAGE ET ANALYSE D'ANIMES (DRY) ---
function getAnimeDetails(anime) {
    if (!anime) {
        return { animeName: 'Anime', season: 'Saison 1', episode: 'Épisode 1', resolution: '1080p Full HD', audioLang: 'VOSTFR' };
    }
    if (typeof anime === 'string') {
        return parseAnimeDetails(anime);
    }
    if (anime.animeName && anime.season && anime.episode) {
        return {
            animeName: anime.animeName,
            season: anime.season,
            episode: anime.episode,
            resolution: anime.resolution || '1080p Full HD',
            audioLang: anime.audioLang || 'VOSTFR'
        };
    }
    return parseAnimeDetails(anime.titre || anime.title || '');
}

function parseAnimeDetails(rawTitle) {
    if (!rawTitle) {
        return { animeName: 'Anime', season: 'Saison 1', episode: 'Épisode 1', resolution: '1080p Full HD', audioLang: 'VOSTFR' };
    }
    let resolution = '1080p Full HD';
    if (/2160p|4k\b/i.test(rawTitle)) resolution = '4K Ultra HD';
    else if (/1080p/i.test(rawTitle)) resolution = '1080p Full HD';
    else if (/720p/i.test(rawTitle)) resolution = '720p HD';
    else if (/480p/i.test(rawTitle)) resolution = '480p SD';

    let audioLang = 'VOSTFR';
    if (/multi/i.test(rawTitle)) audioLang = 'MULTI (VF / VOSTFR)';
    else if (/\bvf\b/i.test(rawTitle)) audioLang = 'VF';
    else if (/vostfr/i.test(rawTitle)) audioLang = 'VOSTFR';
    else if (/vosta|sub\b/i.test(rawTitle)) audioLang = 'VOSTA';

    let season = null;
    // Plages de saisons : « S01 + S02 », « S01-02 », « S1 - S3 », « Saisons 1 à 3 ».
    // « S2 - 05 » / « Saison 2 - 05 » sont des épisodes : sans « S » des deux côtés, le tiret doit être collé.
    const sMultiMatch = rawTitle.match(/\bS0*(\d{1,2})\s*[+&]\s*S?0*(\d{1,2})\b/i) ||
                        rawTitle.match(/\bS0*(\d{1,2})-S?0*(\d{1,2})\b/i) ||
                        rawTitle.match(/\bS0*(\d{1,2})\s*[-~]\s*S0*(\d{1,2})\b/i) ||
                        rawTitle.match(/\bSaisons\s*0*(\d{1,2})\s*(?:[-&~+]|à)\s*0*(\d{1,2})\b/i) ||
                        rawTitle.match(/\bSaison\s*0*(\d{1,2})(?:\s*[&+]\s*|-|\s+à\s+)0*(\d{1,2})\b/i);
    if (sMultiMatch) {
        const separator = /[-~]|\sà\s/.test(sMultiMatch[0]) ? ' à ' : ' & ';
        season = `Saisons ${parseInt(sMultiMatch[1], 10)}${separator}${parseInt(sMultiMatch[2], 10)}`;
    } else {
        const seMatch = rawTitle.match(/\bS0*(\d{1,2})E\d+/i);
        if (seMatch) {
            season = `Saison ${parseInt(seMatch[1], 10)}`;
        } else {
            const sMatch = rawTitle.match(/\bS(?:aison|eason)?\s*0*(\d{1,2})(?=[^\w]|$)/i) ||
                           rawTitle.match(/\b(\d{1,2})(?:st|nd|rd|th)\s+Season\b/i) ||
                           rawTitle.match(/\bSeason\s*0*(\d{1,2})\b/i) ||
                           rawTitle.match(/\bSaison\s*0*(\d{1,2})\b/i);
            if (sMatch) {
                season = `Saison ${parseInt(sMatch[1], 10)}`;
            }
        }
    }
    // Saison explicitement indiquée dans le titre (S01, Season 1…) : sans numéro d'épisode, c'est un pack de saison
    const seasonExplicit = !!season;
    if (!season) season = 'Saison 1';

    let episode = null;
    // « S02E01-13 » / « S02E01-E13 » : plage d'épisodes (pack), pas l'épisode 1
    const epMultiMatch = rawTitle.match(/\bS\d{1,2}\s*E0*(\d{1,4})\s*[-~]\s*E?0*(\d{1,4})\b/i) ||
                         rawTitle.match(/\b(?:E|EP|Episode|Épisode)\s*0*(\d{1,4})\s*[-~]\s*0*(\d{1,4})\b/i) ||
                         rawTitle.match(/[-_]\s*0*(\d{1,4})\s*[-~]\s*0*(\d{1,4})\b/);
    if (epMultiMatch) {
        episode = `Épisodes ${parseInt(epMultiMatch[1], 10)}-${parseInt(epMultiMatch[2], 10)}`;
    } else {
        const seMatch = rawTitle.match(/S\d{1,2}\s*E0*(\d{1,4})\b/i);
        if (seMatch) {
            episode = `Épisode ${parseInt(seMatch[1], 10)}`;
        } else {
            const epMatch = rawTitle.match(/\b(?:E|EP|Episode|Épisode)\s*0*(\d{1,4})\b/i) ||
                            rawTitle.match(/\s-\s0*(\d{1,4})(?:v\d+)?(?:\s|$|\[|\()/);
            if (epMatch) {
                episode = `Épisode ${parseInt(epMatch[1], 10)}`;
            }
        }
    }

    if (!episode) {
        if (/complete|intégrale|integrale|batch|s\d+[-+]s\d+/i.test(rawTitle)) {
            episode = 'Intégrale / Pack';
        } else if (/\bmovie\b|\bfilm\b/i.test(rawTitle)) {
            episode = 'Film';
        } else if (seasonExplicit) {
            episode = 'Saison Complète';
        } else {
            episode = 'Épisode 1';
        }
    }

    let name = rawTitle.replace(/^\[.*?\]\s*/g, '');
    const cutPattern = /(\bS\d+|\bSeason\s*\d+|\bSaison\s*\d+|\b\d+(?:st|nd|rd|th)\s+Season|\s-\s\d+|\bE\d{1,4}\b|\bEP\s*\d+|\bEpisode\s*\d+|\bÉpisode\s*\d+|\b1080p\b|\b720p\b|\b4k\b|\b2160p\b|\bVOSTFR\b|\bVF\b|\bMULTI\b)/i;
    const matchCut = name.search(cutPattern);
    if (matchCut > 2) {
        name = name.substring(0, matchCut);
    }
    name = name
        .replace(/\(.*?\)/g, ' ')
        .replace(/\[.*?\]/g, ' ')
        .replace(/[-_.~]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    if (!name || name.length < 2) {
        name = cleanAnimeTitle(rawTitle) || 'Anime';
    }

    return {
        animeName: name,
        season,
        episode,
        resolution,
        audioLang
    };
}

// --- UTILITAIRES DIVERS ---
function formatTimestamp(sec) {
    if (!sec || isNaN(sec) || sec < 0) return "00:00";
    const total = Math.floor(sec);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) {
        return `${h}:${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
    }
    return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
}

function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// Argument chaîne pour un gestionnaire inline (onclick="fn(${jsArg(titre)})").
// escapeHtml seul ne suffit PAS : le navigateur redécode &#039; en ' avant d'exécuter l'attribut,
// donc un titre comme « JoJo's » cassait le clic (et un titre piégé pouvait injecter du code).
// JSON.stringify produit un littéral JS valide, escapeHtml le protège dans l'attribut HTML.
function jsArg(value) {
    return escapeHtml(JSON.stringify(value === null || value === undefined ? '' : String(value)));
}

function showToast(msg) {
    const t = document.getElementById('toast');
    if (!t) return;
    t.innerText = msg;
    t.style.display = 'block';
    setTimeout(() => { t.style.display = 'none'; }, 3000);
}

function copyToClipboard(text) {
    if (!text) return false;
    if (navigator.clipboard && window.isSecureContext) {
        try {
            navigator.clipboard.writeText(text).catch(() => fallbackCopyText(text));
            return true;
        } catch (e) {
            return fallbackCopyText(text);
        }
    }
    return fallbackCopyText(text);
}

function fallbackCopyText(text) {
    const textArea = document.createElement("textarea");
    textArea.value = text;
    textArea.style.position = "fixed";
    textArea.style.left = "-999999px";
    textArea.style.top = "-999999px";
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    try {
        document.execCommand('copy');
        textArea.remove();
        return true;
    } catch (err) {
        textArea.remove();
        return false;
    }
}

// --- NAVIGATION PRINCIPALE ET ROUTING SIMPLE ---
function handleLogoClick() {
    closeDetailView({ navigate: false });
    const searchInput = document.getElementById('searchInput');
    if (searchInput) searchInput.value = '';
    if (typeof switchHomeTab === 'function') {
        switchHomeTab('home');
    } else {
        showHomeScreen();
    }
}

function focusSearchInput() {
    const input = document.getElementById('searchInput');
    if (input) {
        input.focus();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }
}
window.focusSearchInput = focusSearchInput;

// Une seule sous-vue du catalogue visible à la fois : accueil, résultats de recherche ou fiche anime
function showCatalogSubView(name) {
    const views = { home: 'homeView', search: 'searchView', anime: 'animeView' };
    Object.entries(views).forEach(([key, id]) => {
        const el = document.getElementById(id);
        if (el) el.style.display = key === name ? 'block' : 'none';
    });
    if (name !== 'search') {
        const filterBar = document.getElementById('searchFilterBar');
        if (filterBar) filterBar.style.display = 'none';
    }
    const detailView = document.getElementById('detailView');
    if (detailView) detailView.style.display = 'none';
    const catalogView = document.getElementById('catalogView');
    if (catalogView) catalogView.style.display = 'block';
}
window.showCatalogSubView = showCatalogSubView;

function showHomeScreen(opts = {}) {
    showCatalogSubView('home');
    if (typeof renderHomeScreen === 'function') {
        renderHomeScreen();
    }
    if (opts.syncUrl !== false && typeof AppRouter !== 'undefined') {
        const tab = (typeof getActiveHomeTab === 'function') ? getActiveHomeTab() : 'home';
        AppRouter.sync(AppRouter.homePath(tab));
    }
}

// --- PROGRESSIVE WEB APP (PWA, SERVICE WORKER & INSTALL BANNER) ---
let deferredPwaPrompt = null;

function initPwa() {
    if ('serviceWorker' in navigator) {
        // Nouvelle version du front prise en main par un nouveau service worker : rechargement pour
        // l'afficher tout de suite, sauf pendant une lecture (elle sera prise au prochain lancement)
        const hadController = !!navigator.serviceWorker.controller;
        let reloadingForUpdate = false;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
            if (!hadController || reloadingForUpdate) return;
            const detail = document.getElementById('detailView');
            if (detail && detail.style.display === 'block') return;
            reloadingForUpdate = true;
            window.location.reload();
        });
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('/sw.js')
                .then((reg) => {
                    reg.update();
                    console.log('[PWA] Service Worker actif, scope:', reg.scope);
                })
                .catch((err) => {
                    console.warn('[PWA] Erreur enregistrement Service Worker:', err);
                });
        });
    }

    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredPwaPrompt = e;
        const btn = document.getElementById('pwaInstallBtn');
        if (btn) {
            btn.style.display = 'inline-flex';
        }
    });

    window.addEventListener('appinstalled', () => {
        deferredPwaPrompt = null;
        const btn = document.getElementById('pwaInstallBtn');
        if (btn) btn.style.display = 'none';
        showToast('🎉 Animflix a été installée avec succès !');
    });
}

function triggerPwaInstall() {
    if (!deferredPwaPrompt) {
        showToast("💡 Pour installer : utilisez l'option 'Ajouter à l'écran d'accueil' ou 'Installer' de votre navigateur.");
        return;
    }
    deferredPwaPrompt.prompt();
    deferredPwaPrompt.userChoice.then((choiceResult) => {
        if (choiceResult && choiceResult.outcome === 'accepted') {
            showToast("⏳ Installation d'Animflix en cours...");
        }
        deferredPwaPrompt = null;
        const btn = document.getElementById('pwaInstallBtn');
        if (btn) btn.style.display = 'none';
    });
}

window.triggerPwaInstall = triggerPwaInstall;

// --- GESTION DES PARAMÈTRES ET PRÉFÉRENCES UTILISATEUR ---

// Mode de lecture : choix fait sur une fiche pendant la session, sinon préférence par défaut (⚙️)
const SESSION_STREAM_MODE_KEY = 'animflix_session_stream_mode';
const STREAM_MODES = ['direct', 'hls', 'transcode'];

function getCurrentStreamMode() {
    let mode = null;
    try { mode = sessionStorage.getItem(SESSION_STREAM_MODE_KEY); } catch (e) {}
    if (!STREAM_MODES.includes(mode)) mode = localStorage.getItem('animflix_default_stream_mode');
    return STREAM_MODES.includes(mode) ? mode : 'direct';
}

function setSessionStreamMode(mode) {
    if (!STREAM_MODES.includes(mode)) return;
    try { sessionStorage.setItem(SESSION_STREAM_MODE_KEY, mode); } catch (e) {}
}
window.getCurrentStreamMode = getCurrentStreamMode;
window.setSessionStreamMode = setSessionStreamMode;

function loadUserSettings() {
    const searchType = localStorage.getItem('animflix_default_search_type') || 'vostfr';
    const streamMode = localStorage.getItem('animflix_default_stream_mode') || 'direct';
    const aniSkipMode = localStorage.getItem('animflix_aniskip_mode') || 'button';
    const autoplayNext = localStorage.getItem('animflix_autoplay_next') || 'enabled';
    const defaultSpeed = localStorage.getItem('animflix_default_speed') || '1';
    const voiceBoost = localStorage.getItem('animflix_default_voice_boost') || 'disabled';

    const elSearch = document.getElementById('searchType');
    if (elSearch) elSearch.value = searchType;

    const elDetailStream = document.getElementById('detailStreamMode');
    if (elDetailStream) elDetailStream.value = getCurrentStreamMode();

    // Remplissage des contrôles dans la modale
    const prefSearch = document.getElementById('prefDefaultSearchType');
    if (prefSearch) prefSearch.value = searchType;

    const prefStream = document.getElementById('prefDefaultStreamMode');
    if (prefStream) prefStream.value = streamMode;

    const prefSkip = document.getElementById('prefAniSkipMode');
    if (prefSkip) prefSkip.value = aniSkipMode;

    const prefAuto = document.getElementById('prefAutoplayNext');
    if (prefAuto) prefAuto.value = autoplayNext;

    const prefSpeed = document.getElementById('prefDefaultSpeed');
    if (prefSpeed) prefSpeed.value = defaultSpeed;

    const prefVoice = document.getElementById('prefDefaultVoiceBoost');
    if (prefVoice) prefVoice.value = voiceBoost;

    const prefTv = document.getElementById('prefTvMode');
    if (prefTv) prefTv.value = localStorage.getItem('animflix_tv_mode') || 'auto';

    if (typeof loadReleasePrefsIntoSettings === 'function') loadReleasePrefsIntoSettings();

    // Couleur d'interface (peut avoir changé via la synchro depuis un autre appareil)
    if (typeof applyThemeColor === 'function') applyThemeColor(getThemeColor());
    if (typeof renderThemeColorSettings === 'function') renderThemeColorSettings();
    const prefBg = document.getElementById('prefBackgroundTheme');
    if (prefBg && typeof getBackgroundTheme === 'function') prefBg.value = getBackgroundTheme();
    const prefAccent = document.getElementById('prefAnimeAccent');
    if (prefAccent && typeof isAnimeAccentEnabled === 'function') prefAccent.checked = isAnimeAccentEnabled();

    renderSettingsProfiles();
}

// --- GESTION DES PROFILS DANS L'INTERFACE ---
let selectedNewAvatar = '🍿';

function renderSettingsProfiles() {
    const listEl = document.getElementById('settingsProfileList');
    if (!listEl) return;
    const profiles = (typeof getUserProfiles === 'function') ? getUserProfiles() : [{ id: 'default', name: 'Principal', avatar: '🍿', isKid: false }];
    const active = (typeof getActiveProfile === 'function') ? getActiveProfile() : { id: 'default' };
    const anilistState = typeof getAnilistProfileState === 'function' ? getAnilistProfileState(active) : 'none';
    const anilistLinked = anilistState !== 'none';

    // Suivi AniList du profil actif : grisé pour un profil Enfant ou sans compte AniList lié
    const anilistBox = document.getElementById('prefProfileAnilist');
    if (anilistBox) {
        anilistBox.checked = anilistState === 'on';
        anilistBox.disabled = anilistState === 'kid' || anilistState === 'none';
    }
    const anilistHint = document.getElementById('prefProfileAnilistHint');
    if (anilistHint) {
        anilistHint.textContent = anilistState === 'none'
            ? 'Aucun compte AniList lié : liez-en un depuis le menu du compte (en haut à droite).'
            : anilistState === 'kid'
                ? 'Un profil Enfant ne suit jamais AniList.'
                : `Les profils sans suivi gardent leur historique Animflix mais ne modifient pas la liste AniList.`;
    }
    const pickerBox = document.getElementById('prefProfilePicker');
    if (pickerBox && typeof isProfilePickerEnabled === 'function') pickerBox.checked = isProfilePickerEnabled();

    listEl.innerHTML = profiles.map(p => {
        const isActive = p.id === active.id;
        const isDefault = p.id === 'default';
        return `
            <div class="settings-profile-chip ${isActive ? 'active' : ''}" onclick="onSelectProfileClick(${jsArg(p.id)})" title="${isActive ? 'Profil actif' : 'Basculer sur ce profil'}">
                <span class="profile-chip-avatar">${escapeHtml(p.avatar || '👤')}</span>
                <span class="profile-chip-name">${escapeHtml(p.name)}</span>
                ${p.isKid ? '<span class="profile-chip-kid">Enfant</span>' : ''}
                ${anilistLinked && typeof profileUsesAnilist === 'function' && profileUsesAnilist(p) ? '<span class="identity-anilist-mark" title="Suivi AniList">⚡</span>' : ''}
                ${!isDefault ? `<span class="profile-chip-del" onclick="event.stopPropagation(); onDeleteProfileClick(${jsArg(p.id)}, ${jsArg(p.name)})" title="Supprimer ce profil">&times;</span>` : ''}
            </div>
        `;
    }).join('');
}

function selectProfileAvatar(av) {
    selectedNewAvatar = av;
    document.querySelectorAll('.btn-avatar-choice').forEach(b => {
        if (b.innerText.trim() === av) b.classList.add('active');
        else b.classList.remove('active');
    });
}

// Profil Enfant : jamais de suivi AniList ; sans compte AniList lié, l'option n'a pas de sens
function syncNewProfileAnilistCheckbox() {
    const kid = !!document.getElementById('newProfileKidCheckbox')?.checked;
    const box = document.getElementById('newProfileAnilistCheckbox');
    const row = document.getElementById('newProfileAnilistRow');
    const linked = typeof getAnilistProfileState === 'function' && getAnilistProfileState({ id: '', isKid: false }) !== 'none';
    if (row) row.style.display = linked ? 'flex' : 'none';
    if (box) {
        box.disabled = kid;
        if (kid) box.checked = false;
    }
}

function openAddProfileModal() {
    const m = document.getElementById('addProfileModal');
    if (m) {
        const kidBox = document.getElementById('newProfileKidCheckbox');
        if (kidBox) kidBox.checked = false;
        const anilistBox = document.getElementById('newProfileAnilistCheckbox');
        if (anilistBox) anilistBox.checked = false;
        syncNewProfileAnilistCheckbox();
        m.style.display = 'flex';
        const inp = document.getElementById('newProfileNameInput');
        if (inp) {
            inp.value = '';
            inp.focus();
        }
    }
}

function closeAddProfileModal() {
    const m = document.getElementById('addProfileModal');
    if (m) m.style.display = 'none';
}

function submitCreateProfile() {
    const inp = document.getElementById('newProfileNameInput');
    const name = inp?.value.trim();
    if (!name) {
        if (typeof showToast === 'function') showToast("⚠️ Veuillez entrer un nom de profil");
        return;
    }
    const isKid = !!document.getElementById('newProfileKidCheckbox')?.checked;
    const useAnilist = !isKid && !!document.getElementById('newProfileAnilistCheckbox')?.checked;
    if (typeof createUserProfile === 'function') {
        createUserProfile(name, selectedNewAvatar, isKid, useAnilist);
        closeAddProfileModal();
        renderSettingsProfiles();
    }
}

function onSelectProfileClick(profileId) {
    if (typeof switchUserProfile === 'function') {
        switchUserProfile(profileId);
        renderSettingsProfiles();
    }
}

async function onDeleteProfileClick(profileId, name) {
    const ok = await uiConfirm(`Supprimer définitivement le profil « ${name} » et son historique ?`, {
        title: 'Supprimer le profil', okLabel: 'Supprimer', danger: true
    });
    if (ok) {
        if (typeof deleteUserProfile === 'function') {
            deleteUserProfile(profileId);
            renderSettingsProfiles();
        }
    }
}

function saveUserSettings() {
    const prefSearch = document.getElementById('prefDefaultSearchType')?.value;
    const prefStream = document.getElementById('prefDefaultStreamMode')?.value;
    const prefSkip = document.getElementById('prefAniSkipMode')?.value;
    const prefAuto = document.getElementById('prefAutoplayNext')?.value;
    const prefSpeed = document.getElementById('prefDefaultSpeed')?.value;
    const prefVoice = document.getElementById('prefDefaultVoiceBoost')?.value;

    if (prefSearch) {
        localStorage.setItem('animflix_default_search_type', prefSearch);
        const el = document.getElementById('searchType');
        if (el) el.value = prefSearch;
    }
    if (prefStream) {
        localStorage.setItem('animflix_default_stream_mode', prefStream);
        // Un nouveau choix par défaut remplace celui fait sur une fiche pendant la session
        try { sessionStorage.removeItem(SESSION_STREAM_MODE_KEY); } catch (e) {}
        const elDetail = document.getElementById('detailStreamMode');
        if (elDetail) elDetail.value = prefStream;
    }
    if (prefSkip) {
        localStorage.setItem('animflix_aniskip_mode', prefSkip);
        if (typeof syncManualSkipOpButtons === 'function') syncManualSkipOpButtons();
    }
    if (prefAuto) localStorage.setItem('animflix_autoplay_next', prefAuto);
    if (prefSpeed) localStorage.setItem('animflix_default_speed', prefSpeed);
    if (prefVoice) localStorage.setItem('animflix_default_voice_boost', prefVoice);
    if (typeof saveReleasePrefsFromSettings === 'function') saveReleasePrefsFromSettings();
    if (typeof scheduleCloudSync === 'function') scheduleCloudSync();
    // Langue des sources utilisée par le serveur pour vérifier qu'un nouvel épisode est disponible
    if (typeof refreshPushSubscription === 'function') refreshPushSubscription();

    showToast("💾 Préférences enregistrées !");
}

async function fetchServerStatus() {
    const content = document.getElementById('settingsServerStatusContent');
    if (!content) return;
    try {
        const res = await fetch('/api/server/status');
        const data = await res.json();
        
        let hwBadge = '';
        if (data.hwAccel === 'vaapi') {
            hwBadge = `<span style="color: #46d369; font-weight: bold;">🚀 VAAPI Matériel Actif (${data.vaapiDevice || 'Intel/AMD'})</span>`;
        } else if (data.hwAccel === 'nvenc') {
            hwBadge = `<span style="color: #76b900; font-weight: bold;">🚀 Nvidia NVENC Actif</span>`;
        } else {
            hwBadge = `<span style="color: var(--text-muted);">⚙️ CPU Logiciel (libx264 ultrafast)</span>`;
        }

        const torrBadge = data.torrserverOnline
            ? `<span style="color: #46d369;">● En ligne</span>`
            : `<span style="color: #ff4757;">● Déconnecté</span>`;

        const sources = data.torrentSources?.sources || {};
        const sourcesText = [
            `Nyaa (<span style="color:#46d369;">${escapeHtml(data.nyaaUrl || 'https://nyaa.si')}</span>)`,
            sources.tokyoTosho?.enabled ? `<span style="color:#38bdf8;">TokyoTosho</span>` : null,
            sources.torznab?.configured ? `<span style="color:#c084fc;">Torznab/Prowlarr</span>` : null
        ].filter(Boolean).join(' • ');

        content.innerHTML = `
            <div><b>Transcodage vidéo :</b> ${hwBadge}</div>
            <div style="margin-top: 5px;"><b>TorrServer P2P :</b> ${torrBadge}</div>
            <div style="margin-top: 5px;"><b>Sources actives :</b> ${sourcesText}</div>
            <div style="margin-top: 5px; font-size: 11px; color: var(--text-faint);">Version Animflix : v${data.version || '1.1.0'}</div>
        `;

        const activeMirrorLabel = document.getElementById('activeNyaaMirrorLabel');
        if (activeMirrorLabel && data.nyaaUrl) {
            activeMirrorLabel.textContent = data.nyaaUrl;
        }
    } catch (e) {
        content.innerHTML = `<span style="color: #ff4757;">⚠️ Erreur récupération état serveur</span>`;
    }
}

// --- GESTION DES SOURCES TORRENT (RÉSILIENCE & TORZNAB) ---
async function loadTorrentSettings() {
    try {
        const res = await fetch('/api/torrent/settings', { headers: getAuthHeaders(), credentials: 'include' });
        const data = await res.json();
        const modeEl = document.getElementById('prefTorrentSourceMode');
        const urlEl = document.getElementById('prefTorznabUrl');
        const keyEl = document.getElementById('prefTorznabApiKey');

        if (modeEl && data.mode) modeEl.value = data.mode;
        if (urlEl) urlEl.value = data.torznabUrl || '';
        if (keyEl) {
            keyEl.value = data.hasTorznabApiKey ? '********' : '';
        }

        // Réglages communs à tout le serveur : modifiables par l'administrateur seulement
        const canEdit = data.canEdit === true;
        [modeEl, urlEl, keyEl, document.getElementById('torznabTestBtn')].forEach(el => { if (el) el.disabled = !canEdit; });
        const lockNote = document.getElementById('torrentSettingsLockNote');
        if (lockNote) lockNote.style.display = canEdit ? 'none' : 'block';
        // Purge de TorrServer (coupe la lecture de tout le monde) : administrateur seulement
        const serverActions = document.getElementById('settingsServerActions');
        if (serverActions) serverActions.hidden = !canEdit;
    } catch (e) {
        console.warn('Impossible de charger les paramètres torrents:', e);
    }
}

async function saveTorrentSourceSettings() {
    const mode = document.getElementById('prefTorrentSourceMode')?.value;
    const torznabUrl = document.getElementById('prefTorznabUrl')?.value;
    const torznabApiKey = document.getElementById('prefTorznabApiKey')?.value;

    try {
        const res = await fetch('/api/torrent/settings', {
            method: 'POST',
            headers: getAuthHeaders(),
            credentials: 'include',
            body: JSON.stringify({ mode, torznabUrl, torznabApiKey })
        });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            showToast("⚠️ " + (data.error || "Échec enregistrement torrents"), { isError: true });
            loadTorrentSettings();
            return;
        }
        showToast("💾 Paramètres torrents enregistrés !");
        fetchServerStatus();
    } catch (e) {
        showToast("⚠️ Échec enregistrement torrents", { isError: true });
    }
}

async function testTorznabUI() {
    const statusEl = document.getElementById('torznabTestStatus');
    const url = document.getElementById('prefTorznabUrl')?.value?.trim();
    const apiKey = document.getElementById('prefTorznabApiKey')?.value?.trim();

    if (!url) {
        if (statusEl) {
            statusEl.innerHTML = `<span style="color: #ff4757;">⚠️ Renseignez d'abord l'URL Torznab.</span>`;
        }
        return;
    }

    if (statusEl) {
        statusEl.innerHTML = `<span style="color: #ffa033;">⏳ Test de connexion en cours...</span>`;
    }

    try {
        const res = await fetch('/api/torrent/test-torznab', {
            method: 'POST',
            headers: getAuthHeaders(),
            credentials: 'include',
            body: JSON.stringify({ url, apiKey })
        });
        const data = await res.json();
        if (!res.ok) {
            statusEl.innerHTML = `<span style="color: #ff4757;">❌ ${escapeHtml(data.error || 'Test refusé')}</span>`;
        } else if (data.success) {
            statusEl.innerHTML = `<span style="color: #46d369; font-weight: bold;">✅ ${escapeHtml(data.message)}</span>`;
        } else {
            statusEl.innerHTML = `<span style="color: #ff4757;">❌ ${escapeHtml(data.message)}</span>`;
        }
    } catch (e) {
        if (statusEl) {
            statusEl.innerHTML = `<span style="color: #ff4757;">❌ Erreur réseau : ${escapeHtml(e.message)}</span>`;
        }
    }
}

async function testNyaaMirrorsUI() {
    const listEl = document.getElementById('nyaaMirrorsList');
    if (!listEl) return;
    listEl.innerHTML = `⏳ Test des miroirs en cours (latence & disponibilité)...`;

    try {
        const res = await fetch('/api/torrent/mirrors');
        const mirrors = await res.json();
        if (!Array.isArray(mirrors) || mirrors.length === 0) {
            listEl.innerHTML = `<span style="color: #ff4757;">Aucun miroir joignable.</span>`;
            return;
        }

        let html = '<div style="display: flex; flex-direction: column; gap: 4px;">';
        mirrors.forEach(m => {
            const badge = m.ok 
                ? `<span style="color: #46d369; font-weight: bold;">● En ligne (${m.latencyMs}ms)</span>`
                : `<span style="color: #ff4757;">● Hors ligne (${m.error || 'Erreur'})</span>`;
            const currentBadge = m.isCurrent ? ` <span style="background: rgba(70,211,105,0.2); color:#46d369; padding:1px 5px; border-radius:3px; font-size:10px;">Actif</span>` : '';
            html += `<div style="display: flex; justify-content: space-between; align-items: center;">
                <span>${escapeHtml(m.url)}${currentBadge}</span>
                <span>${badge}</span>
            </div>`;
        });
        html += '</div>';
        listEl.innerHTML = html;
    } catch (e) {
        listEl.innerHTML = `<span style="color: #ff4757;">⚠️ Erreur test miroirs : ${escapeHtml(e.message)}</span>`;
    }
}

function toggleSettingsModal() {
    const modal = document.getElementById('settingsModal');
    if (!modal) return;
    if (modal.style.display === 'flex') {
        closeSettingsModal();
    } else {
        loadUserSettings();
        loadTorrentSettings();
        fetchServerStatus();
        if (typeof renderNotificationSettings === 'function') renderNotificationSettings();
        if (typeof prepareSettingsModal === 'function') prepareSettingsModal();
        modal.style.display = 'flex';
    }
}

function closeSettingsModal() {
    const modal = document.getElementById('settingsModal');
    if (modal) modal.style.display = 'none';
}

window.toggleSettingsModal = toggleSettingsModal;
window.closeSettingsModal = closeSettingsModal;
window.saveUserSettings = saveUserSettings;
window.loadUserSettings = loadUserSettings;
window.loadTorrentSettings = loadTorrentSettings;
window.saveTorrentSourceSettings = saveTorrentSourceSettings;
window.testTorznabUI = testTorznabUI;
window.testNyaaMirrorsUI = testNyaaMirrorsUI;
window.renderSettingsProfiles = renderSettingsProfiles;
window.selectProfileAvatar = selectProfileAvatar;
window.openAddProfileModal = openAddProfileModal;
window.syncNewProfileAnilistCheckbox = syncNewProfileAnilistCheckbox;
window.closeAddProfileModal = closeAddProfileModal;
window.submitCreateProfile = submitCreateProfile;
window.onSelectProfileClick = onSelectProfileClick;
window.onDeleteProfileClick = onDeleteProfileClick;
window.syncNavbarHeight = syncNavbarHeight;

// Synchronisation dynamique de la hauteur de la barre de navigation (évite tout chevauchement sur tablette et mobile)
function syncNavbarHeight() {
    const nav = document.querySelector('.navbar');
    if (nav) {
        const height = nav.offsetHeight;
        if (height > 0) {
            document.documentElement.style.setProperty('--navbar-height', `${height}px`);
        }
    }
}

// --- INITIALISATION DE L'APPLICATION ---
function initApp() {
    initPwa();
    syncNavbarHeight();
    if (typeof initAnimflixAuth === 'function') initAnimflixAuth();
    loadUserSettings();
    if (typeof loadSavedSubStyle === 'function') loadSavedSubStyle();
    if (typeof initAnilistSession === 'function') initAnilistSession();
    if (typeof setupVideoPlayerTracking === 'function') setupVideoPlayerTracking();
    if (typeof initCustomPlayerControls === 'function') initCustomPlayerControls();

    // Surveillance continue des changements de taille de la navbar (rotation tablette, zoom, wrap)
    window.addEventListener('resize', syncNavbarHeight);
    window.addEventListener('orientationchange', () => setTimeout(syncNavbarHeight, 150));
    if (typeof ResizeObserver !== 'undefined') {
        const nav = document.querySelector('.navbar');
        if (nav) new ResizeObserver(syncNavbarHeight).observe(nav);
    }

    // Gestion des raccourcis d'application PWA (Shortcuts de l'icône d'accueil)
    const urlParams = new URLSearchParams(window.location.search);
    const requestedTab = urlParams.get('tab');
    if (requestedTab && typeof switchHomeTab === 'function') {
        setTimeout(() => switchHomeTab(requestedTab), 150);
    }
    if (urlParams.get('action') === 'search') {
        const searchInput = document.getElementById('searchInput');
        if (searchInput) {
            setTimeout(() => {
                searchInput.focus();
                searchInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }, 300);
        }
    }
}

if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', initApp);
} else {
    initApp();
}
