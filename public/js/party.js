// =========================================================================
// --- REGARDER ENSEMBLE : LECTURE SYNCHRONISÉE ENTRE PLUSIEURS APPAREILS ---
// =========================================================================
//
// Bouton 👥 du lecteur : créer une salle, partager son lien (#/?party=CODE), voir qui est là.
// Serveur : src/routes/partyRoutes.js (flux SSE + actions). Ce qui est partagé :
//   - lecture / pause et sauts faits À LA MAIN (clic, clavier, toucher) ;
//   - changement d'épisode (choix manuel ou enchaînement automatique).
// Les actions automatiques propres à chaque appareil (reprise de l'historique, AniSkip,
// relance du flux) ne sont pas envoyées : sans geste de l'utilisateur, rien ne part.
// Un rattrapage corrige l'écart si un appareil prend plus de 4 s de retard ou d'avance.

(function () {
    const PARTY_SESSION_KEY = 'animflix_party';        // { code } : rejoindre après un rafraîchissement
    const PARTY_MEMBER_KEY = 'animflix_party_member';  // identifiant propre à l'onglet
    const APPLY_QUIET_MS = 1500;   // après un état reçu, les événements du lecteur ne sont pas renvoyés
    const DRIFT_MAX_S = 4;          // écart toléré avant rattrapage (constaté deux fois de suite)
    const DRIFT_CHECK_MS = 4000;

    const party = {
        code: null,
        source: null,        // EventSource
        state: null,         // dernier état reçu
        members: [],
        serverOffset: 0,     // horloge serveur − horloge locale (ms)
        quietUntil: 0,
        driftTimer: null,
        reconnectTimer: null,
        localIntentUntil: 0, // lecture / pause décidée ici à l'instant : ne pas la contrer
        driftStrikes: 0
    };

    function memberId() {
        let id = null;
        try { id = sessionStorage.getItem(PARTY_MEMBER_KEY); } catch (e) {}
        if (!id || !/^[A-Za-z0-9_-]{4,64}$/.test(id)) {
            id = 'm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
            try { sessionStorage.setItem(PARTY_MEMBER_KEY, id); } catch (e) {}
        }
        return id;
    }

    function displayName() {
        if (typeof currentAnimflixUser !== 'undefined' && currentAnimflixUser?.username) return currentAnimflixUser.username;
        const prof = typeof getActiveProfile === 'function' ? getActiveProfile() : null;
        return prof && prof.name && prof.name !== 'Principal' ? prof.name : 'Invité';
    }

    function partyLink(code) {
        return `${location.origin}${location.pathname}#/?party=${encodeURIComponent(code)}`;
    }

    function video() {
        return document.getElementById('videoPlayer');
    }

    function isPlayerLoading() {
        const status = document.getElementById('player-status');
        return !!status && status.style.display !== 'none' && status.style.display !== '';
    }

    function localPosition() {
        const v = video();
        if (!v) return 0;
        if (typeof pendingSeekTarget === 'number') return pendingSeekTarget;
        return Math.max(0, (typeof currentStreamOffset === 'number' ? currentStreamOffset : 0) + (v.currentTime || 0));
    }

    function serverNow() {
        return Date.now() + party.serverOffset;
    }

    function expectedPosition(state) {
        if (!state) return 0;
        const base = Number(state.position) || 0;
        return state.playing ? base + Math.max(0, serverNow() - state.at) / 1000 : base;
    }

    function quiet() {
        party.quietUntil = Date.now() + APPLY_QUIET_MS;
    }

    // Geste réel de l'utilisateur (clic, touche, toucher) dans les dernières secondes
    function userInitiated() {
        if (Date.now() < party.quietUntil) return false;
        const ua = navigator.userActivation;
        return ua ? ua.isActive : true;
    }

    function currentEpisodeKey() {
        if (typeof currentActiveMagnet === 'undefined' || !currentActiveMagnet) return null;
        return `${extractTorrentHash(currentActiveMagnet)}_${currentActiveFileIndex || 1}`;
    }

    function stateEpisodeKey(state) {
        return state?.torrent?.lienMagnet ? `${extractTorrentHash(state.torrent.lienMagnet)}_${state.fileIndex || 1}` : null;
    }

    // --- ENVOI DES ACTIONS ---

    async function sendAction(action) {
        if (!party.code) return;
        try {
            const res = await fetch(`/api/party/${party.code}/action`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ member: memberId(), ...action })
            });
            if (res.status === 404) {
                showToast('👥 La salle a expiré');
                leaveParty(true);
            }
        } catch (e) {
            console.warn('[Ensemble] Action non envoyée :', e.message);
        }
    }

    function sendPlaybackState(position) {
        const v = video();
        if (!v || !party.state) return;
        const pos = typeof position === 'number' ? position : localPosition();
        party.state = { ...party.state, playing: !v.paused, position: pos, at: serverNow(), by: memberId() };
        sendAction({ type: 'state', playing: !v.paused, position: pos });
    }

    function sendCurrentEpisode(position = 0) {
        if (typeof currentAnimeItem === 'undefined' || !currentAnimeItem?.lienMagnet) return;
        const v = video();
        sendAction({
            type: 'episode',
            torrent: currentAnimeItem,
            fileIndex: currentActiveFileIndex || 1,
            position,
            playing: !!v && !v.paused
        });
    }

    // Lecture / pause décidée par l'utilisateur ici (bouton, Espace, clic, casque) : le groupe suit
    function notifyPartyPlayback() {
        if (!party.code || Date.now() < party.quietUntil) return;
        party.localIntentUntil = Date.now() + 1500;
        sendPlaybackState();
    }

    // --- APPLICATION DE L'ÉTAT REÇU ---

    function applyPlayState(playing) {
        const v = video();
        if (!v) return;
        if (playing && v.paused) {
            quiet();
            v.play().catch(() => {
                // Lecture automatique refusée (aucun geste sur cet appareil) : on l'explique
                showToast('👥 Touchez ▶ pour suivre la lecture du groupe');
            });
        } else if (!playing && !v.paused) {
            quiet();
            v.pause();
        }
    }

    function applyState(state, { initial = false } = {}) {
        party.state = state;
        if (!state || !state.torrent) return;
        if (!initial && state.by === memberId()) return; // notre propre action, déjà appliquée

        const target = expectedPosition(state);
        if (stateEpisodeKey(state) !== currentEpisodeKey()) {
            // Autre épisode : l'ouvrir à la position du groupe
            quiet();
            if (typeof AppRouter !== 'undefined') AppRouter.rememberTorrent(state.torrent);
            const detail = document.getElementById('detailView');
            if (detail && detail.style.display !== 'none' && typeof closeDetailView === 'function') closeDetailView({ navigate: false });
            openAnimeDetail(state.torrent, state.fileIndex || 1, Math.floor(target));
            if (typeof AppRouter !== 'undefined') AppRouter.sync(AppRouter.watchPath(state.torrent.lienMagnet, state.fileIndex || 1));
            showToast(`👥 ${state.torrent.animeName || 'Épisode'}${state.torrent.episode ? ' · ép. ' + state.torrent.episode : ''}`);
            return;
        }

        if (Math.abs(localPosition() - target) > 2) {
            quiet();
            seekVideoTo(target, true);
        }
        applyPlayState(state.playing);
    }

    // Rattrapage : un appareil trop en retard (réseau, mise en mémoire tampon) rejoint le groupe
    function checkDrift() {
        const state = party.state;
        const v = video();
        if (!party.code || !state || !v || !state.playing || v.paused || isPlayerLoading()) return;
        if (stateEpisodeKey(state) !== currentEpisodeKey()) return;
        if (typeof pendingSeekTarget === 'number') return;
        const target = expectedPosition(state);
        if (Math.abs(localPosition() - target) <= DRIFT_MAX_S) {
            party.driftStrikes = 0;
            return;
        }
        // Un seul constat peut venir d'une mise en mémoire tampon passagère
        if (++party.driftStrikes < 2) return;
        party.driftStrikes = 0;
        quiet();
        seekVideoTo(target, true);
    }

    // --- CONNEXION ---

    function onServerMessage(event, handler) {
        party.source.addEventListener(event, (e) => {
            let data = null;
            try { data = JSON.parse(e.data); } catch (err) { return; }
            if (typeof data.now === 'number') party.serverOffset = data.now - Date.now();
            handler(data);
        });
    }

    function connect(code, { announce = true } = {}) {
        disconnect();
        party.code = code;
        try { sessionStorage.setItem(PARTY_SESSION_KEY, JSON.stringify({ code })); } catch (e) {}

        const url = `/api/party/${code}/events?member=${encodeURIComponent(memberId())}&name=${encodeURIComponent(displayName())}`;
        party.source = new EventSource(url, { withCredentials: true });
        let first = true;

        onServerMessage('state', (data) => {
            party.members = data.members || [];
            renderPartyButton();
            refreshPartyDialog();
            const wasFirst = first;
            first = false;
            if (wasFirst && announce) showToast(`👥 Salle ${code} : ${party.members.length} personne${party.members.length > 1 ? 's' : ''}`);
            // Salle sans épisode et nous regardons déjà quelque chose : on le propose au groupe
            if (wasFirst && !data.state && currentEpisodeKey()) {
                party.state = null;
                sendCurrentEpisode(localPosition());
                return;
            }
            applyState(data.state, { initial: wasFirst });
        });
        onServerMessage('members', (data) => {
            party.members = data.members || [];
            if (data.joined && data.joined.id !== memberId()) showToast(`👋 ${data.joined.name} a rejoint la salle`);
            if (data.left && data.left.id !== memberId()) showToast(`👋 ${data.left.name} est parti`);
            renderPartyButton();
            refreshPartyDialog();
        });
        onServerMessage('error', (data) => {
            showToast(`⚠️ ${data.error || 'Salle indisponible'}`);
            leaveParty(true);
        });
        party.source.onerror = () => {
            // Coupure réseau : EventSource se reconnecte seul ; salle disparue (redémarrage serveur) : on vérifie
            if (party.reconnectTimer || !party.code) return;
            party.reconnectTimer = setTimeout(async () => {
                party.reconnectTimer = null;
                if (!party.code) return;
                try {
                    const res = await fetch(`/api/party/${party.code}`, { cache: 'no-store' });
                    if (res.status === 404) {
                        showToast('👥 La salle n’existe plus');
                        leaveParty(true);
                    }
                } catch (e) { /* hors ligne : EventSource réessaiera */ }
            }, 5000);
        };

        party.driftTimer = setInterval(checkDrift, DRIFT_CHECK_MS);
        renderPartyButton();
    }

    function disconnect() {
        if (party.source) party.source.close();
        party.source = null;
        clearInterval(party.driftTimer);
        party.driftTimer = null;
        clearTimeout(party.reconnectTimer);
        party.reconnectTimer = null;
    }

    function leaveParty(silent = false) {
        const wasIn = !!party.code;
        disconnect();
        party.code = null;
        party.state = null;
        party.members = [];
        try { sessionStorage.removeItem(PARTY_SESSION_KEY); } catch (e) {}
        renderPartyButton();
        if (typeof isUiDialogOpen === 'function' && isUiDialogOpen() && document.querySelector('.party-dialog')) cancelUiDialog();
        if (wasIn && !silent) showToast('👥 Vous avez quitté la salle');
    }

    async function createParty() {
        try {
            const res = await fetch('/api/party', { method: 'POST', credentials: 'include' });
            const data = await res.json();
            if (!res.ok || !data.code) throw new Error(data.error || 'HTTP ' + res.status);
            connect(data.code, { announce: false });
            copyPartyLink(true);
            openPartyDialog();
        } catch (e) {
            showToast('⚠️ Impossible de créer la salle : ' + e.message);
        }
    }

    async function joinParty(rawCode) {
        const code = String(rawCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!/^[A-HJKMNP-Z2-9]{8}$/.test(code)) {
            showToast('⚠️ Code de salle invalide');
            return;
        }
        if (party.code === code) return;
        try {
            const res = await fetch(`/api/party/${code}`, { cache: 'no-store' });
            if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Salle introuvable');
            connect(code);
        } catch (e) {
            showToast('⚠️ ' + e.message);
        }
    }

    async function copyPartyLink(auto = false) {
        if (!party.code) return;
        const link = partyLink(party.code);
        try {
            await navigator.clipboard.writeText(link);
            showToast(auto ? '👥 Salle créée : lien copié, envoyez-le à vos amis' : '📋 Lien copié');
        } catch (e) {
            if (!auto) showToast('Lien : ' + link);
        }
    }

    // --- INTERFACE ---

    function renderPartyButton() {
        const btn = document.getElementById('playerPartyBtn');
        const count = document.getElementById('playerPartyCount');
        if (!btn) return;
        const on = !!party.code;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', String(on));
        const label = on ? `Regarder ensemble : ${party.members.length} dans la salle` : 'Regarder ensemble';
        btn.title = label;
        btn.setAttribute('aria-label', label);
        if (count) {
            count.textContent = on ? String(party.members.length) : '';
            count.hidden = !on;
        }
    }

    function partyDialogBody() {
        if (!party.code) {
            return `
                <div class="party-dialog">
                    <p class="party-intro">Lancez la lecture en même temps que vos amis : lecture, pause, sauts et épisode suivant sont partagés.</p>
                    <button type="button" class="btn-anime-play party-create-btn" onclick="createParty()">👥 Créer une salle</button>
                    <div class="party-join">
                        <label for="partyJoinInput">Ou rejoindre avec un code</label>
                        <div class="party-join-row">
                            <input id="partyJoinInput" type="text" maxlength="9" autocomplete="off" spellcheck="false" placeholder="ABCD2345"
                                onkeydown="if (event.key === 'Enter') { event.preventDefault(); joinParty(this.value); }">
                            <button type="button" class="btn-secondary" onclick="joinParty(document.getElementById('partyJoinInput').value)">Rejoindre</button>
                        </div>
                    </div>
                </div>`;
        }
        const me = memberId();
        return `
            <div class="party-dialog">
                <div class="party-code-row">
                    <span class="party-code-label">Code</span>
                    <span class="party-code">${escapeHtml(party.code)}</span>
                    <button type="button" class="btn-secondary" onclick="copyPartyLink()">📋 Copier le lien</button>
                </div>
                <div class="party-link">${escapeHtml(partyLink(party.code))}</div>
                <h4 class="party-members-title">Dans la salle (${party.members.length})</h4>
                <ul class="party-members">
                    ${party.members.map(m => `<li>${escapeHtml(m.name)}${m.id === me ? ' <span class="party-me">(vous)</span>' : ''}</li>`).join('')}
                </ul>
                <p class="party-hint">Chacun lit le torrent depuis ce serveur : la lecture reste synchronisée à quelques secondes près.</p>
                <button type="button" class="btn-reset-filters party-leave-btn" onclick="leaveParty()">Quitter la salle</button>
            </div>`;
    }

    function openPartyDialog() {
        if (typeof isUiDialogOpen === 'function' && isUiDialogOpen()) cancelUiDialog();
        openUiDialog({ title: '👥 Regarder ensemble', bodyHtml: partyDialogBody(), okLabel: 'Fermer' });
    }

    function refreshPartyDialog() {
        const box = document.querySelector('.ui-dialog .party-dialog');
        if (box) box.outerHTML = partyDialogBody();
    }

    // --- ÉCOUTE DU LECTEUR ---

    function hookPlayer() {
        const v = video();
        if (!v || v.dataset.partyHooked) return;
        v.dataset.partyHooked = '1';

        // Les événements play / pause de la vidéo ne sont pas envoyés : une relance du flux (saut,
        // changement de piste audio, fin de mise en mémoire tampon) en produit aussi. Seuls les gestes
        // (toggleCustomPlayPause, touches multimédia) comptent.
        // Le lecteur relance la vidéo seul dès qu'elle est prête (oncanplay) : si le groupe est en
        // pause et que personne n'a appuyé sur lecture ici, on la remet en pause.
        v.addEventListener('play', () => {
            const state = party.state;
            if (!party.code || !state || state.playing || Date.now() < party.localIntentUntil) return;
            if (stateEpisodeKey(state) !== currentEpisodeKey()) return;
            quiet();
            v.pause();
        });
    }

    // Sauts et changements d'épisode : on enveloppe les fonctions du lecteur
    function wrapPlayerFunctions() {
        if (typeof window.toggleCustomPlayPause === 'function' && !window.toggleCustomPlayPause._party) {
            const original = window.toggleCustomPlayPause;
            const wrapped = function () {
                const result = original.apply(this, arguments);
                notifyPartyPlayback();
                return result;
            };
            wrapped._party = true;
            window.toggleCustomPlayPause = wrapped;
        }
        if (typeof window.seekVideoTo === 'function' && !window.seekVideoTo._party) {
            const original = window.seekVideoTo;
            const wrapped = function (target, immediate) {
                const result = original.apply(this, arguments);
                if (party.code && userInitiated()) {
                    const totalDur = typeof currentTotalDuration === 'number' && currentTotalDuration > 0 ? currentTotalDuration : 1440;
                    sendPlaybackState(Math.max(0, Math.min(totalDur, Math.round(target))));
                }
                return result;
            };
            wrapped._party = true;
            window.seekVideoTo = wrapped;
        }
        if (typeof window.openAnimeDetail === 'function' && !window.openAnimeDetail._party) {
            const original = window.openAnimeDetail;
            const wrapped = function (anime, fileIndex, initialSeek) {
                const result = original.apply(this, arguments);
                // Épisode ouvert ici (choix ou enchaînement automatique) : le groupe suit
                if (party.code && Date.now() >= party.quietUntil && anime?.lienMagnet) {
                    sendAction({ type: 'episode', torrent: anime, fileIndex: fileIndex || 1, position: Number(initialSeek) || 0, playing: true });
                }
                return result;
            };
            wrapped._party = true;
            window.openAnimeDetail = wrapped;
        }
    }

    // Lien d'invitation #/?party=CODE (ou retour après rafraîchissement)
    function checkInviteInUrl() {
        const m = /[?&]party=([A-Za-z0-9]{8})\b/.exec(location.hash || '');
        if (m) {
            joinParty(m[1]);
            // Retirer le code de l'URL : un rafraîchissement rejoint via la session
            if (typeof AppRouter !== 'undefined') AppRouter.sync('/', { replace: true });
            return;
        }
        try {
            const saved = JSON.parse(sessionStorage.getItem(PARTY_SESSION_KEY) || 'null');
            if (saved && saved.code && !party.code) joinParty(saved.code);
        } catch (e) {}
    }

    function init() {
        hookPlayer();
        wrapPlayerFunctions();
        renderPartyButton();
        checkInviteInUrl();
        window.addEventListener('hashchange', () => {
            if (/[?&]party=/.test(location.hash || '')) checkInviteInUrl();
        });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else setTimeout(init, 0);

    window.togglePartyDialog = openPartyDialog;
    window.createParty = createParty;
    window.joinParty = joinParty;
    window.leaveParty = leaveParty;
    window.copyPartyLink = copyPartyLink;
    window.notifyPartyPlayback = notifyPartyPlayback;
})();
