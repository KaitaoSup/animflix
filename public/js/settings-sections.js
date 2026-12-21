// =========================================================================
// --- PARAMÈTRES : ONGLETS ET REPÈRES « SYNCHRONISÉ / CET APPAREIL » ---
// =========================================================================
//
// La modale des paramètres (index.html, #settingsModal) est rangée en sections
// (Profil & apparence, Lecture, Sources, Notifications, Serveur). Chaque réglage
// porte data-scope :
//   - synced : suit le compte Animflix sur tous les appareils (SYNCED_PREF_KEYS de js/sync.js, profils)
//   - device : propre à cet appareil (mode de lecture, vitesse, fond, mode TV, notifications…)
//   - server : commun à tout le serveur (modifiable par l'administrateur)

(function () {
    const SECTIONS = ['general', 'playback', 'sources', 'notifications', 'server'];
    const LAST_SECTION_KEY = 'animflix_settings_section';

    const SCOPE_LABELS = {
        synced: { text: 'Synchronisé', title: 'Suit votre compte Animflix sur tous vos appareils' },
        device: { text: 'Cet appareil', title: 'Propre à cet appareil (navigateur)' },
        server: { text: 'Tout le serveur', title: 'Commun à tous les utilisateurs du serveur' }
    };

    function isLoggedIn() {
        return typeof isCloudSyncEnabled === 'function'
            ? isCloudSyncEnabled()
            : !!(typeof currentAnimflixUser !== 'undefined' && currentAnimflixUser);
    }

    function readLastSection() {
        try {
            const v = sessionStorage.getItem(LAST_SECTION_KEY);
            return SECTIONS.includes(v) ? v : 'general';
        } catch (e) { return 'general'; }
    }

    // Repère de portée d'un réglage. Sans compte connecté, rien n'est synchronisé :
    // les réglages « synchronisés » restent alors sur cet appareil.
    function scopeLabel(scope, loggedIn) {
        if (scope === 'synced' && !loggedIn) return SCOPE_LABELS.device;
        return SCOPE_LABELS[scope] || null;
    }

    function scopeNoteText(loggedIn) {
        return loggedIn
            ? 'Les réglages « Synchronisé » suivent votre compte sur tous vos appareils ; « Cet appareil » reste propre à ce navigateur.'
            : 'Réglages enregistrés sur cet appareil. Connectez-vous à un compte Animflix pour synchroniser couleur, langue, sources et lecture entre vos appareils.';
    }

    function renderScopeBadges(root = document.getElementById('settingsModal')) {
        if (!root) return;
        const loggedIn = isLoggedIn();
        root.querySelectorAll('[data-scope]').forEach(el => {
            const label = scopeLabel(el.dataset.scope, loggedIn);
            let badge = el.querySelector(':scope > .settings-scope');
            if (!label) { badge?.remove(); return; }
            if (!badge) {
                badge = document.createElement('span');
                el.appendChild(badge);
            }
            const kind = el.dataset.scope === 'synced' && !loggedIn ? 'device' : el.dataset.scope;
            badge.className = `settings-scope settings-scope-${kind}`;
            badge.textContent = label.text;
            badge.title = label.title;
        });
        const note = document.getElementById('settingsScopeNote');
        if (note) note.textContent = scopeNoteText(loggedIn);
    }

    function showSettingsSection(section, { focus = false } = {}) {
        if (!SECTIONS.includes(section)) section = 'general';
        const modal = document.getElementById('settingsModal');
        if (!modal) return;
        modal.querySelectorAll('.settings-nav-btn').forEach(btn => {
            const on = btn.dataset.section === section;
            btn.classList.toggle('active', on);
            btn.setAttribute('aria-selected', on ? 'true' : 'false');
            btn.tabIndex = on ? 0 : -1;
            if (on && focus) btn.focus();
            if (on) btn.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        });
        modal.querySelectorAll('.settings-section').forEach(sec => {
            sec.hidden = sec.dataset.section !== section;
        });
        const body = modal.querySelector('.settings-modal-body');
        if (body) body.scrollTop = 0;
        try { sessionStorage.setItem(LAST_SECTION_KEY, section); } catch (e) {}
    }

    // À chaque ouverture : dernière section consultée (ou celle demandée), repères à jour
    function prepareSettingsModal(section) {
        showSettingsSection(section || readLastSection());
        renderScopeBadges();
    }

    function bindNav() {
        const nav = document.querySelector('#settingsModal .settings-nav');
        if (!nav) return;
        nav.addEventListener('click', (e) => {
            const btn = e.target.closest('.settings-nav-btn');
            if (btn) showSettingsSection(btn.dataset.section);
        });
        // Flèches gauche / droite, Début / Fin entre les onglets (motif ARIA « tabs »)
        nav.addEventListener('keydown', (e) => {
            const current = SECTIONS.indexOf(readLastSection());
            let next = null;
            if (e.key === 'ArrowRight') next = (current + 1) % SECTIONS.length;
            else if (e.key === 'ArrowLeft') next = (current - 1 + SECTIONS.length) % SECTIONS.length;
            else if (e.key === 'Home') next = 0;
            else if (e.key === 'End') next = SECTIONS.length - 1;
            if (next === null) return;
            // En mode TV, les flèches servent à la navigation spatiale (js/tv.js)
            if (document.body.classList.contains('tv-mode')) return;
            e.preventDefault();
            e.stopPropagation();
            showSettingsSection(SECTIONS[next], { focus: true });
        });
    }

    window.showSettingsSection = showSettingsSection;
    window.prepareSettingsModal = prepareSettingsModal;
    window.renderSettingsScopeBadges = renderScopeBadges;
    window.settingsScopeLabel = scopeLabel;

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindNav);
    else bindNav();
})();
