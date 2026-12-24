// =========================================================================
// --- RACCOURCIS CLAVIER (LECTEUR + GLOBAUX) ET AIDE « ? » ---
// =========================================================================
//
// Une seule table décrit chaque raccourci : la touche, l'action et le texte
// de l'aide. La fenêtre d'aide (touche ? ou Paramètres) est générée depuis
// cette table, elle reste donc toujours à jour.
//
// Les raccourcis du lecteur ne s'activent que sur la vue détail (lecteur
// ouvert), jamais pendant la saisie dans un champ, ni avec Ctrl / Alt / Cmd
// (Ctrl+F, Ctrl+C… restent ceux du navigateur).

(function () {
    const key = (k) => (e) => e.key.toLowerCase() === k;

    function nudgeVolume(delta) {
        const video = document.getElementById('videoPlayer');
        if (!video) return;
        video.volume = Math.min(1, Math.max(0, Math.round((video.volume + delta) * 100) / 100));
        if (delta > 0) video.muted = false;
        updateVolumeIcon();
        showToast(`Volume : ${Math.round(video.volume * 100)}%`);
    }

    // keys : libellés affichés dans l'aide ; bindings : [test de l'événement, action]
    const PLAYER_SHORTCUTS = [
        // Avant M, P, N… : Maj+N / Maj+P ne doivent pas déclencher le boost vocal ni l'image dans l'image
        { keys: ['Maj+P', 'Maj+N'], label: 'Épisode précédent / suivant', bindings: [
            [e => e.shiftKey && e.key.toLowerCase() === 'p', () => { if (typeof playPreviousEpisode === 'function') playPreviousEpisode(); }],
            [e => e.shiftKey && e.key.toLowerCase() === 'n', () => { if (typeof playNextEpisodeDirect === 'function') playNextEpisodeDirect(); }]
        ] },
        { keys: ['Espace'], label: 'Lecture / pause', bindings: [[e => e.code === 'Space', () => toggleCustomPlayPause()]] },
        { keys: ['←', '→'], label: 'Reculer / avancer de 10 s', bindings: [
            [e => e.key === 'ArrowLeft', () => jumpSeekRelative(-10)],
            [e => e.key === 'ArrowRight', () => jumpSeekRelative(10)]
        ] },
        { keys: ['↑', '↓'], label: 'Volume + / − 5 %', bindings: [
            [e => e.key === 'ArrowUp', () => nudgeVolume(0.05)],
            [e => e.key === 'ArrowDown', () => nudgeVolume(-0.05)]
        ] },
        { keys: ['M'], label: 'Couper / remettre le son', bindings: [[key('m'), () => toggleCustomMute()]] },
        { keys: ['F'], label: 'Plein écran', bindings: [[key('f'), () => togglePlayerFullscreen()]] },
        { keys: ['P'], label: 'Image dans l’image', bindings: [[key('p'), () => togglePictureInPicture()]] },
        { keys: ['<', '>'], label: 'Vitesse de lecture suivante', bindings: [
            [e => e.key === '>' || e.key === ']' || e.key === '<' || e.key === '[', () => cyclePlaybackSpeed()]
        ] },
        { keys: ['N'], label: 'Boost vocal (normalisation)', bindings: [[key('n'), () => toggleAudioNormalization()]] },
        { keys: ['C'], label: 'Afficher / masquer les sous-titres', bindings: [[key('c'), () => toggleSubtitles()]] },
        { keys: ['S'], label: 'Style des sous-titres', bindings: [[key('s'), () => toggleSubStyleMenu()]] },
        { keys: ['G', 'H'], label: 'Sous-titres : décaler de −0,1 s / +0,1 s', bindings: [
            [key('g'), () => { if (typeof adjustSubtitleSync === 'function') adjustSubtitleSync(-0.1); }],
            [key('h'), () => { if (typeof adjustSubtitleSync === 'function') adjustSubtitleSync(0.1); }]
        ] },
        { keys: ['J', 'K'], label: 'Audio : décaler de −0,1 s / +0,1 s', bindings: [
            [key('j'), () => { if (typeof adjustAudioSync === 'function') adjustAudioSync(-0.1); }],
            [key('k'), () => { if (typeof adjustAudioSync === 'function') adjustAudioSync(0.1); }]
        ] }
    ];

    const GLOBAL_SHORTCUTS = [
        { keys: ['?'], label: 'Afficher cette aide', bindings: [[e => e.key === '?', () => showShortcutsHelp()]] },
        { keys: ['/'], label: 'Aller à la recherche', bindings: [[e => e.key === '/', () => focusSearch()]] },
        { keys: ['Échap'], label: 'Fermer le menu, la fenêtre ou le lecteur', bindings: [] }
    ];

    function focusSearch() {
        const input = document.getElementById('searchInput');
        if (!input) return;
        input.focus();
        input.select();
    }

    function isTyping(e) {
        const t = e.target;
        if (!t || !t.tagName) return false;
        return t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable;
    }

    function isDetailActive() {
        const detailView = document.getElementById('detailView');
        return !!detailView && detailView.style.display === 'block';
    }

    function runTable(table, e) {
        for (const row of table) {
            for (const [test, action] of row.bindings) {
                if (test(e)) {
                    e.preventDefault();
                    action();
                    return true;
                }
            }
        }
        return false;
    }

    // Échap : ferme d'abord ce qui est par-dessus (menu, fenêtre), puis le plein écran, puis le lecteur
    function handleEscape() {
        if (typeof isProfilePickerOpen === 'function' && isProfilePickerOpen()) {
            closeProfilePicker();
            return;
        }
        const anilistBadge = document.getElementById('anilistUserBadge');
        if (anilistBadge && anilistBadge.classList.contains('active')) {
            anilistBadge.classList.remove('active');
            return;
        }
        if (typeof isSleepTimerMenuOpen === 'function' && isSleepTimerMenuOpen()) {
            closeSleepTimerMenu();
            return;
        }
        if (typeof isQuickMenuOpen === 'function' && isQuickMenuOpen()) {
            closeQuickMenu(true);
            return;
        }
        if (typeof isDetailMoreMenuOpen === 'function' && isDetailMoreMenuOpen()) {
            closeDetailMoreMenu(true);
            return;
        }
        if (typeof isAnimeMoreMenuOpen === 'function' && isAnimeMoreMenuOpen()) {
            closeAnimeMoreMenu(true);
            return;
        }
        const castModal = document.getElementById('castModal');
        if (castModal && castModal.style.display === 'flex') {
            closeCastModal();
            return;
        }
        const settingsModal = document.getElementById('settingsModal');
        if (settingsModal && settingsModal.style.display === 'flex') {
            if (typeof closeSettingsModal === 'function') closeSettingsModal();
            return;
        }
        const menu = document.getElementById('subStyleMenu');
        if (menu && menu.style.display === 'block') {
            menu.style.display = 'none';
            return;
        }
        if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
            return;
        }
        if (isDetailActive()) closeDetailView();
    }

    window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            handleEscape();
            return;
        }
        // Un dialogue ouvert garde le clavier (Espace / Entrée valident son bouton)
        if (typeof isUiDialogOpen === 'function' && isUiDialogOpen()) return;
        if (typeof isProfilePickerOpen === 'function' && isProfilePickerOpen()) return;
        if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e)) return;

        if (runTable(GLOBAL_SHORTCUTS, e)) return;
        if (isDetailActive()) runTable(PLAYER_SHORTCUTS, e);
    });

    function renderShortcutRows(table) {
        return table.map(row => `
            <div class="shortcut-row">
                <span class="shortcut-keys">${row.keys.map(k => `<kbd>${escapeHtml(k)}</kbd>`).join('')}</span>
                <span class="shortcut-label">${escapeHtml(row.label)}</span>
            </div>`).join('');
    }

    function showShortcutsHelp() {
        if (typeof isUiDialogOpen === 'function' && isUiDialogOpen()) return;
        const bodyHtml = `
            <div class="shortcuts-help">
                <section>
                    <h4 class="shortcuts-section-title">Lecteur</h4>
                    ${renderShortcutRows(PLAYER_SHORTCUTS)}
                </section>
                <section>
                    <h4 class="shortcuts-section-title">Partout</h4>
                    ${renderShortcutRows(GLOBAL_SHORTCUTS)}
                    <p class="shortcuts-hint">Sur mobile : double-tap à gauche / à droite pour −10 s / +10 s, au centre pour lecture / pause.</p>
                </section>
            </div>`;
        openUiDialog({ title: 'Raccourcis clavier', bodyHtml, okLabel: 'Fermer', wide: true });
    }

    window.showShortcutsHelp = showShortcutsHelp;
})();
