// =========================================================================
// --- MINUTERIE DE SOMMEIL (LECTEUR) ---
// =========================================================================
//
// Bouton lune de la barre du lecteur : désactivée, « fin de l'épisode », ou une durée.
//   - durée : à l'échéance, le son baisse sur les 15 dernières secondes puis la lecture
//     se met en pause (position enregistrée, épisode suivant annulé) ;
//   - fin de l'épisode : l'enchaînement automatique est bloqué (next-episode.js), la
//     lecture s'arrête à la fin de l'épisode en cours.
// La minuterie vaut pour la séance : elle s'annule à la fermeture du lecteur.

(function () {
    const SLEEP_FADE_MS = 15000;
    const SLEEP_OPTIONS = [
        { id: 'off', label: 'Désactivée' },
        { id: 'episode', label: 'Fin de l’épisode' },
        { id: 15, label: '15 min' },
        { id: 30, label: '30 min' },
        { id: 45, label: '45 min' },
        { id: 60, label: '1 h' },
        { id: 90, label: '1 h 30' }
    ];

    // mode : null | 'episode' | 'time' ; endsAt (ms) pour 'time'
    const sleepState = { mode: null, endsAt: 0, minutes: 0, ticker: null, fadeFrom: null, firedAt: 0 };

    function video() {
        return document.getElementById('videoPlayer');
    }

    function isPlayerOpen() {
        const detail = document.getElementById('detailView');
        return !!detail && detail.style.display === 'block';
    }

    function remainingMs() {
        return sleepState.mode === 'time' ? Math.max(0, sleepState.endsAt - Date.now()) : 0;
    }

    function formatRemaining(ms) {
        const min = Math.ceil(ms / 60000);
        if (min > 1) return `${min} min`;
        return `${Math.max(1, Math.ceil(ms / 1000))} s`;
    }

    function restoreVolume() {
        const v = video();
        if (v && sleepState.fadeFrom !== null) v.volume = sleepState.fadeFrom;
        sleepState.fadeFrom = null;
    }

    function renderSleepButton() {
        const btn = document.getElementById('playerSleepBtn');
        const label = document.getElementById('playerSleepLabel');
        if (!btn || !label) return;
        const on = !!sleepState.mode;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', String(on));
        label.textContent = sleepState.mode === 'episode' ? 'Fin ép.' : (sleepState.mode === 'time' ? formatRemaining(remainingMs()) : '');
        label.hidden = !on;
        const title = sleepState.mode === 'episode' ? 'Minuterie : arrêt à la fin de l’épisode'
            : sleepState.mode === 'time' ? `Minuterie : pause dans ${formatRemaining(remainingMs())}`
            : 'Minuterie de sommeil';
        btn.title = title;
        btn.setAttribute('aria-label', title);
    }

    function stopTicker() {
        if (sleepState.ticker) clearInterval(sleepState.ticker);
        sleepState.ticker = null;
    }

    function cancelSleepTimer(silent = true) {
        const wasOn = !!sleepState.mode;
        stopTicker();
        restoreVolume();
        sleepState.mode = null;
        sleepState.endsAt = 0;
        renderSleepButton();
        if (wasOn && !silent) showToast('⏾ Minuterie désactivée');
    }

    // Échéance : pause, position enregistrée, pas d'épisode suivant
    function fireSleepTimer(reason) {
        const v = video();
        stopTicker();
        if (typeof dismissNextEpisodeCountdown === 'function') dismissNextEpisodeCountdown();
        if (v && !v.paused) v.pause();
        restoreVolume();
        if (typeof savePlaybackProgress === 'function') savePlaybackProgress(true);
        sleepState.mode = null;
        sleepState.firedAt = Date.now(); // l'événement « ended » du lecteur arrive juste après
        renderSleepButton();
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        showToast(reason === 'episode' ? '💤 Fin de l’épisode : lecture arrêtée, bonne nuit !' : '💤 Minuterie terminée : lecture en pause');
    }

    function tick() {
        if (!sleepState.mode) return stopTicker();
        if (!isPlayerOpen()) return cancelSleepTimer(true);
        if (sleepState.mode !== 'time') return;

        const left = remainingMs();
        const v = video();
        // Baisse progressive du son sur les dernières secondes (lecture en cours uniquement)
        if (v && left <= SLEEP_FADE_MS && !v.paused) {
            if (sleepState.fadeFrom === null) sleepState.fadeFrom = v.volume;
            v.volume = Math.max(0, sleepState.fadeFrom * (left / SLEEP_FADE_MS));
        }
        if (left <= 0) {
            fireSleepTimer('time');
            return;
        }
        renderSleepButton();
    }

    function setSleepTimer(option) {
        closeSleepTimerMenu();
        if (option === 'off') {
            cancelSleepTimer(false);
            return;
        }
        stopTicker();
        restoreVolume();
        if (option === 'episode') {
            sleepState.mode = 'episode';
            showToast('⏾ La lecture s’arrêtera à la fin de cet épisode');
        } else {
            const minutes = Number(option);
            if (!minutes) return;
            sleepState.mode = 'time';
            sleepState.minutes = minutes;
            sleepState.endsAt = Date.now() + minutes * 60000;
            showToast(`⏾ Pause automatique dans ${formatRemaining(minutes * 60000)}`);
        }
        sleepState.ticker = setInterval(tick, 1000);
        renderSleepButton();
    }

    // --- MENU ---

    function closeSleepTimerMenu() {
        const menu = document.getElementById('sleepTimerMenu');
        if (menu) menu.remove();
        document.removeEventListener('pointerdown', onOutsidePointer, true);
        const btn = document.getElementById('playerSleepBtn');
        if (btn) btn.setAttribute('aria-expanded', 'false');
    }

    function onOutsidePointer(e) {
        if (e.target.closest('#sleepTimerMenu, #playerSleepBtn')) return;
        closeSleepTimerMenu();
    }

    function isSleepTimerMenuOpen() {
        return !!document.getElementById('sleepTimerMenu');
    }

    function toggleSleepTimerMenu(event) {
        if (event) event.stopPropagation();
        if (isSleepTimerMenuOpen()) {
            closeSleepTimerMenu();
            return;
        }
        if (typeof closeQuickMenu === 'function') closeQuickMenu(false);
        const btn = document.getElementById('playerSleepBtn');
        const host = btn?.closest('.player-bar-right') || btn?.parentElement;
        if (!btn || !host) return;

        const current = sleepState.mode === 'episode' ? 'episode' : (sleepState.mode === 'time' ? sleepState.minutes : 'off');
        const menu = document.createElement('div');
        menu.id = 'sleepTimerMenu';
        menu.className = 'sleep-timer-menu';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', 'Minuterie de sommeil');
        menu.innerHTML = `
            <div class="sleep-timer-title">⏾ Minuterie de sommeil</div>
            ${sleepState.mode === 'time' ? `<div class="sleep-timer-left">Pause dans ${escapeHtml(formatRemaining(remainingMs()))}</div>` : ''}
            ${SLEEP_OPTIONS.map(o => `
                <button type="button" role="menuitemradio" aria-checked="${o.id === current}"
                    class="sleep-timer-option ${o.id === current ? 'active' : ''}" data-option="${o.id}">
                    ${escapeHtml(o.label)}
                </button>`).join('')}`;
        menu.addEventListener('click', (e) => {
            const opt = e.target.closest('.sleep-timer-option');
            if (opt) setSleepTimer(opt.dataset.option);
        });
        menu.addEventListener('keydown', (e) => {
            const items = Array.from(menu.querySelectorAll('.sleep-timer-option'));
            const idx = items.indexOf(document.activeElement);
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                e.stopPropagation();
                const next = e.key === 'ArrowDown' ? (idx + 1) % items.length : (idx - 1 + items.length) % items.length;
                items[next].focus();
            } else if (e.key === 'Escape') {
                e.stopPropagation();
                closeSleepTimerMenu();
                btn.focus();
            }
        });
        host.appendChild(menu);
        btn.setAttribute('aria-expanded', 'true');
        document.addEventListener('pointerdown', onOutsidePointer, true);
        (menu.querySelector('.sleep-timer-option.active') || menu.querySelector('.sleep-timer-option')).focus({ preventScroll: true });
    }

    // --- LIENS AVEC L'ENCHAÎNEMENT AUTOMATIQUE (next-episode.js) ---

    /** Vrai si l'épisode suivant ne doit pas démarrer tout seul */
    function sleepTimerBlocksNextEpisode() {
        return sleepState.mode === 'episode' || (Date.now() - sleepState.firedAt) < 5000;
    }

    // Fin réelle de l'épisode en mode « fin de l'épisode »
    document.addEventListener('ended', (e) => {
        if (e.target && e.target.id === 'videoPlayer' && sleepState.mode === 'episode') fireSleepTimer('episode');
    }, true);

    window.toggleSleepTimerMenu = toggleSleepTimerMenu;
    window.closeSleepTimerMenu = closeSleepTimerMenu;
    window.isSleepTimerMenuOpen = isSleepTimerMenuOpen;
    window.setSleepTimer = setSleepTimer;
    window.cancelSleepTimer = cancelSleepTimer;
    window.sleepTimerBlocksNextEpisode = sleepTimerBlocksNextEpisode;
})();
