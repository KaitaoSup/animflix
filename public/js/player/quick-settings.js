// =========================================================================
// --- MENU RÉGLAGES DU LECTEUR (⚙️) : PISTES, VITESSE, SYNCHRO, STYLE ---
// =========================================================================
//
// Le bouton ⚙️ est dans la barre du lecteur, donc dans #playerVideoWrapper : le menu
// reste utilisable en plein écran, contrairement à la barre sous la vidéo.
//   - Sous-titres / Audio : relit les <select> #subSelect / #audioSelect (remplis par
//     subtitles/tracks.js) et passe par onSubtitleChange / onAudioChange, pour que les
//     deux interfaces restent d'accord ;
//   - Vitesse : setPlaybackSpeed (player/features.js) ;
//   - Décalage des sous-titres : adjustSubtitleSync (G / H) ;
//   - Style : la fenêtre #subStyleMenu ; en plein écran elle est déplacée dans le lecteur.

(function () {
    const QUICK_SPEEDS = [0.75, 1, 1.25, 1.5, 2];
    const MENU_ID = 'playerQuickMenu';
    const BTN_ID = 'playerSettingsBtn';

    let quickView = 'main';

    // Options d'un <select> sous forme de liste (les lignes « Analyse… ⏳ » ne sont pas des choix)
    function readSelectOptions(select) {
        if (!select || !select.options) return [];
        return Array.from(select.options)
            .filter(o => !o.disabled && !/⏳/.test(o.textContent || ''))
            .map(o => ({ value: o.value, label: (o.textContent || '').trim(), selected: o.value === select.value }));
    }

    function selectedLabel(select, fallback) {
        const opts = readSelectOptions(select);
        const cur = opts.find(o => o.selected);
        return cur ? cur.label : fallback;
    }

    function speedLabel(speed) {
        return speed === 1 ? 'Normale' : `${speed}x`;
    }

    function currentSpeed() {
        const v = document.getElementById('videoPlayer');
        return v ? v.playbackRate : 1;
    }

    function subOffsetText() {
        const el = document.getElementById('subSyncDisplay');
        return (el && el.textContent.trim()) || '0.0s';
    }

    function sleepLabel() {
        const label = document.getElementById('playerSleepLabel');
        return label && !label.hidden && label.textContent.trim() ? label.textContent.trim() : 'Désactivée';
    }

    function isQuickMenuOpen() {
        return !!document.getElementById(MENU_ID);
    }

    // --- RENDU ---

    function rowHtml(view, label, value) {
        return `
            <button type="button" class="pq-item pq-row" role="menuitem" aria-haspopup="menu" data-view="${view}">
                <span class="pq-row-label">${escapeHtml(label)}</span>
                <span class="pq-row-value">${escapeHtml(value)}</span>
                <span class="pq-row-arrow" aria-hidden="true">›</span>
            </button>`;
    }

    function optionHtml(o, kind) {
        return `
            <button type="button" class="pq-item pq-option ${o.selected ? 'active' : ''}" role="menuitemradio"
                aria-checked="${o.selected}" data-kind="${kind}" data-value="${escapeHtml(String(o.value))}">
                ${escapeHtml(o.label)}
            </button>`;
    }

    function backHtml(title) {
        return `
            <button type="button" class="pq-item pq-back" data-view="main" aria-label="Retour">
                <span aria-hidden="true">‹</span> ${escapeHtml(title)}
            </button>`;
    }

    function renderMain() {
        const subSelect = document.getElementById('subSelect');
        const audioSelect = document.getElementById('audioSelect');
        const subsOff = !subSelect || subSelect.value === '-1';
        return `
            <div class="pq-title">Réglages de lecture</div>
            ${rowHtml('subs', 'Sous-titres', selectedLabel(subSelect, 'Aucun'))}
            ${rowHtml('audio', 'Audio', selectedLabel(audioSelect, 'Automatique'))}
            ${rowHtml('speed', 'Vitesse', speedLabel(currentSpeed()))}
            <div class="pq-sync ${subsOff ? 'is-disabled' : ''}" role="group" aria-label="Décalage des sous-titres">
                <span class="pq-row-label">Décalage sous-titres</span>
                <button type="button" class="pq-item pq-step" data-sync="-0.1" title="Reculer de 0,1 s [G]" aria-label="Reculer les sous-titres de 0,1 seconde" ${subsOff ? 'disabled' : ''}>−</button>
                <span class="pq-sync-value" aria-live="polite">${escapeHtml(subOffsetText())}</span>
                <button type="button" class="pq-item pq-step" data-sync="0.1" title="Avancer de 0,1 s [H]" aria-label="Avancer les sous-titres de 0,1 seconde" ${subsOff ? 'disabled' : ''}>+</button>
            </div>
            ${typeof toggleSleepTimerMenu === 'function' ? `
            <button type="button" class="pq-item pq-row" role="menuitem" aria-haspopup="menu" data-action="sleep">
                <span class="pq-row-label">Minuterie de sommeil</span>
                <span class="pq-row-value">${escapeHtml(sleepLabel())}</span>
                <span class="pq-row-arrow" aria-hidden="true">›</span>
            </button>` : ''}
            <button type="button" class="pq-item pq-row" role="menuitem" data-action="style">
                <span class="pq-row-label">Style des sous-titres</span>
                <span class="pq-row-value">Taille, couleur, audio…</span>
                <span class="pq-row-arrow" aria-hidden="true">›</span>
            </button>`;
    }

    function renderSubs() {
        const opts = readSelectOptions(document.getElementById('subSelect'));
        return `
            ${backHtml('Sous-titres')}
            ${opts.length ? opts.map(o => optionHtml(o, 'sub')).join('') : '<div class="pq-empty">Pistes en cours d’analyse…</div>'}
            ${typeof openExternalSubtitlePicker === 'function' ? `
                <button type="button" class="pq-item pq-option pq-file" data-action="file">Charger un fichier (.srt, .vtt, .ass)…</button>` : ''}`;
    }

    function renderAudio() {
        const opts = readSelectOptions(document.getElementById('audioSelect'));
        return `
            ${backHtml('Audio')}
            ${opts.length ? opts.map(o => optionHtml(o, 'audio')).join('') : '<div class="pq-empty">Pistes en cours d’analyse…</div>'}`;
    }

    function renderSpeed() {
        const cur = currentSpeed();
        return `
            ${backHtml('Vitesse')}
            ${QUICK_SPEEDS.map(s => optionHtml({ value: s, label: speedLabel(s), selected: s === cur }, 'speed')).join('')}`;
    }

    function renderQuickMenu(focusView) {
        const menu = document.getElementById(MENU_ID);
        if (!menu) return;
        const html = quickView === 'subs' ? renderSubs()
            : quickView === 'audio' ? renderAudio()
            : quickView === 'speed' ? renderSpeed()
            : renderMain();
        menu.innerHTML = html;
        menu.setAttribute('aria-label', quickView === 'main' ? 'Réglages de lecture' : (menu.querySelector('.pq-back')?.textContent.trim() || ''));
        // Focus : l'option active d'un sous-menu, ou la ligne d'où l'on revient
        const target = (focusView && menu.querySelector(`.pq-row[data-view="${focusView}"]`))
            || menu.querySelector('.pq-option.active')
            || menu.querySelector('.pq-item:not([disabled])');
        if (target) target.focus({ preventScroll: true });
    }

    function fitQuickMenu(menu, btn) {
        const wrapper = document.getElementById('playerVideoWrapper');
        if (!wrapper) return;
        const room = btn.getBoundingClientRect().top - wrapper.getBoundingClientRect().top - 16;
        menu.style.maxHeight = `${Math.max(140, Math.round(room))}px`;
    }

    // --- ACTIONS ---

    function goToView(view) {
        const from = quickView;
        quickView = view;
        renderQuickMenu(view === 'main' ? from : null);
    }

    function pickOption(kind, value) {
        if (kind === 'sub') {
            const sel = document.getElementById('subSelect');
            if (sel) sel.value = value;
            if (typeof onSubtitleChange === 'function') onSubtitleChange(value);
        } else if (kind === 'audio') {
            const sel = document.getElementById('audioSelect');
            if (sel && sel.value === value) return closeQuickMenu(true);
            if (sel) sel.value = value;
            if (typeof onAudioChange === 'function') onAudioChange(value);
        } else if (kind === 'speed') {
            if (typeof setPlaybackSpeed === 'function') setPlaybackSpeed(Number(value));
        }
        closeQuickMenu(true);
    }

    function openSubStyleFromPlayer(event) {
        closeQuickMenu(false);
        placeSubStyleMenu();
        const styleMenu = document.getElementById('subStyleMenu');
        if (styleMenu && styleMenu.style.display !== 'block' && typeof toggleSubStyleMenu === 'function') {
            toggleSubStyleMenu(event); // stopPropagation : le clic ne doit pas la refermer aussitôt
        }
    }

    function onQuickMenuClick(e) {
        const item = e.target.closest('.pq-item');
        if (!item || item.disabled) return;
        e.stopPropagation();
        if (item.dataset.view) return goToView(item.dataset.view);
        if (item.dataset.kind) return pickOption(item.dataset.kind, item.dataset.value);
        if (item.dataset.sync) {
            if (typeof adjustSubtitleSync === 'function') adjustSubtitleSync(Number(item.dataset.sync));
            const val = document.querySelector(`#${MENU_ID} .pq-sync-value`);
            if (val) val.textContent = subOffsetText();
            return;
        }
        if (item.dataset.action === 'style') return openSubStyleFromPlayer(e);
        if (item.dataset.action === 'sleep') {
            closeQuickMenu(false);
            toggleSleepTimerMenu(e); // stopPropagation : le clic ne doit pas le refermer aussitôt
            return;
        }
        if (item.dataset.action === 'file') {
            closeQuickMenu(false);
            openExternalSubtitlePicker();
        }
    }

    function onQuickMenuKeydown(e) {
        const menu = document.getElementById(MENU_ID);
        if (!menu) return;
        const items = Array.from(menu.querySelectorAll('.pq-item:not([disabled])'));
        const idx = items.indexOf(document.activeElement);
        const active = document.activeElement;

        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const next = e.key === 'ArrowDown' ? (idx + 1) % items.length : (idx - 1 + items.length) % items.length;
            if (items[next]) items[next].focus();
        } else if (e.key === 'ArrowRight' && active?.dataset.view && active.dataset.view !== 'main') {
            e.preventDefault();
            goToView(active.dataset.view);
        } else if ((e.key === 'ArrowLeft' || e.key === 'Backspace') && quickView !== 'main') {
            e.preventDefault();
            goToView('main');
        } else if (e.key === 'Escape') {
            if (quickView !== 'main') goToView('main');
            else closeQuickMenu(true);
        } else if (e.key !== ' ' && e.key !== 'Enter' && e.key !== 'Tab') {
            return; // les autres touches gardent leur raccourci (F, M, C…)
        }
        // Flèches, Échap, Espace, Entrée : pour le menu seulement, pas pour les raccourcis du lecteur
        e.stopPropagation();
    }

    function onOutsidePointer(e) {
        if (e.target.closest(`#${MENU_ID}, #${BTN_ID}`)) return;
        closeQuickMenu(false);
    }

    function closeQuickMenu(restoreFocus = false) {
        const menu = document.getElementById(MENU_ID);
        if (!menu) return;
        menu.remove();
        document.removeEventListener('pointerdown', onOutsidePointer, true);
        const btn = document.getElementById(BTN_ID);
        if (btn) {
            btn.setAttribute('aria-expanded', 'false');
            if (restoreFocus) btn.focus({ preventScroll: true });
        }
        quickView = 'main';
        if (typeof resetControlsTimer === 'function') resetControlsTimer();
    }

    function toggleQuickMenu(event) {
        if (event) event.stopPropagation();
        if (isQuickMenuOpen()) {
            closeQuickMenu(false);
            return;
        }
        if (typeof closeSleepTimerMenu === 'function') closeSleepTimerMenu();
        const btn = document.getElementById(BTN_ID);
        const host = btn?.closest('.player-bar-right') || btn?.parentElement;
        if (!btn || !host) return;

        const menu = document.createElement('div');
        menu.id = MENU_ID;
        menu.className = 'player-quick-menu';
        menu.setAttribute('role', 'menu');
        menu.addEventListener('click', onQuickMenuClick);
        menu.addEventListener('keydown', onQuickMenuKeydown);
        host.appendChild(menu);
        fitQuickMenu(menu, btn);
        quickView = 'main';
        renderQuickMenu();
        btn.setAttribute('aria-expanded', 'true');
        document.addEventListener('pointerdown', onOutsidePointer, true);
        if (typeof showControls === 'function') showControls();
    }

    // --- FENÊTRE « STYLE DES SOUS-TITRES » EN PLEIN ÉCRAN ---
    // Elle vit sous la vidéo ; en plein écran, seul #playerVideoWrapper est affiché :
    // on l'y déplace le temps du plein écran, puis on la remet à sa place.

    let styleMenuHome = null;

    function placeSubStyleMenu() {
        const styleMenu = document.getElementById('subStyleMenu');
        const wrapper = document.getElementById('playerVideoWrapper');
        if (!styleMenu || !wrapper) return;
        if (!styleMenuHome) styleMenuHome = { parent: styleMenu.parentElement, next: styleMenu.nextSibling };

        const fsEl = document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement;
        const inPlayerFs = !!fsEl && (fsEl === wrapper || fsEl.contains(wrapper));
        if (inPlayerFs && styleMenu.parentElement !== wrapper) {
            wrapper.appendChild(styleMenu);
            styleMenu.classList.add('in-player');
        } else if (!inPlayerFs && styleMenu.parentElement === wrapper) {
            styleMenuHome.parent.insertBefore(styleMenu, styleMenuHome.next && styleMenuHome.next.parentNode === styleMenuHome.parent ? styleMenuHome.next : null);
            styleMenu.classList.remove('in-player');
        }
    }

    ['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange'].forEach(ev => {
        document.addEventListener(ev, () => {
            closeQuickMenu(false);
            placeSubStyleMenu();
        });
    });

    window.toggleQuickMenu = toggleQuickMenu;
    window.closeQuickMenu = closeQuickMenu;
    window.isQuickMenuOpen = isQuickMenuOpen;
    window.readSelectOptions = readSelectOptions;
})();
