// =========================================================================
// --- « QUI REGARDE ? » : CHOIX DU PROFIL AU DÉMARRAGE ---
// =========================================================================
//
// Affiché à l'ouverture de l'appli quand il y a plusieurs profils (une fois par session),
// sauf si l'appareil a choisi « Ne plus demander » (réglable dans Paramètres > Profil & apparence),
// ou si l'appli s'ouvre sur un lien précis (lecteur, fiche, invitation à une watch party).

(function () {
    const PICKER_PREF_KEY = 'animflix_profile_picker';          // 'off' : ne plus demander sur cet appareil
    const PICKER_SESSION_KEY = 'animflix_profile_picker_shown';  // déjà proposé pendant cette session
    const OVERLAY_ID = 'profilePickerOverlay';

    function isProfilePickerEnabled() {
        try { return localStorage.getItem(PICKER_PREF_KEY) !== 'off'; } catch (e) { return true; }
    }

    function setProfilePickerEnabled(enabled) {
        try {
            if (enabled) localStorage.removeItem(PICKER_PREF_KEY);
            else localStorage.setItem(PICKER_PREF_KEY, 'off');
        } catch (e) {}
    }

    // Ouverture « neutre » : accueil ou un onglet de l'accueil, sans lecteur, fiche ni invitation
    function isNeutralLaunch(hash = window.location.hash || '', search = window.location.search || '') {
        if (/party=|access_token=/.test(hash + search)) return false;
        const path = hash.replace(/^#\/?/, '').split('?')[0];
        return !/^(watch|anime|search)\b/.test(path) && path !== 'detail';
    }

    function shouldShowAtLaunch({ profiles, enabled, alreadyShown, neutral }) {
        return profiles.length > 1 && enabled && !alreadyShown && neutral;
    }

    function isProfilePickerOpen() {
        return !!document.getElementById(OVERLAY_ID);
    }

    function pickerHtml(profiles, activeId) {
        const esc = typeof escapeHtml === 'function' ? escapeHtml : (s) => String(s);
        return `
            <div class="profile-picker">
                <h1 class="profile-picker-title" id="profilePickerTitle">Qui regarde ?</h1>
                <div class="profile-picker-list">
                    ${profiles.map(p => {
                        const uses = typeof profileUsesAnilist === 'function' && profileUsesAnilist(p)
                            && typeof getAnilistProfileState === 'function' && getAnilistProfileState(p) === 'on';
                        return `
                            <button type="button" class="profile-picker-item ${p.id === activeId ? 'is-current' : ''}" data-profile="${esc(p.id)}">
                                <span class="profile-picker-avatar" aria-hidden="true">${esc(p.avatar || '👤')}${(() => {
                                    const photo = typeof profileAnilistPhoto === 'function' ? profileAnilistPhoto(p) : '';
                                    return photo ? `<img src="${esc(photo)}" alt="" onerror="this.remove()">` : '';
                                })()}</span>
                                <span class="profile-picker-name">${esc(p.name)}</span>
                                <span class="profile-picker-tags">
                                    ${p.isKid ? '<span class="profile-chip-kid">Enfant</span>' : ''}
                                    ${uses ? '<span class="identity-anilist-mark" title="Suivi AniList">⚡ AniList</span>' : ''}
                                </span>
                            </button>`;
                    }).join('')}
                </div>
                <div class="profile-picker-footer">
                    <button type="button" class="btn-secondary" data-action="manage">⚙️ Gérer les profils</button>
                    <label><input type="checkbox" id="profilePickerSkip"> Ne plus demander sur cet appareil</label>
                </div>
            </div>`;
    }

    function closeProfilePicker() {
        const overlay = document.getElementById(OVERLAY_ID);
        if (!overlay) return;
        if (overlay.querySelector('#profilePickerSkip')?.checked) setProfilePickerEnabled(false);
        overlay.remove();
        document.body.classList.remove('profile-picker-open');
    }

    function pickProfile(profileId) {
        closeProfilePicker();
        const active = typeof getActiveProfile === 'function' ? getActiveProfile() : null;
        if (active && active.id !== profileId && typeof switchUserProfile === 'function') switchUserProfile(profileId);
        if (typeof renderSettingsProfiles === 'function') renderSettingsProfiles();
    }

    function showProfilePicker() {
        if (isProfilePickerOpen() || typeof getUserProfiles !== 'function') return;
        const profiles = getUserProfiles();
        const activeId = typeof getActiveProfile === 'function' ? getActiveProfile().id : 'default';
        try { sessionStorage.setItem(PICKER_SESSION_KEY, '1'); } catch (e) {}

        const overlay = document.createElement('div');
        overlay.id = OVERLAY_ID;
        overlay.className = 'profile-picker-overlay';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-labelledby', 'profilePickerTitle');
        overlay.innerHTML = pickerHtml(profiles, activeId);
        document.body.appendChild(overlay);
        document.body.classList.add('profile-picker-open');

        overlay.addEventListener('click', (e) => {
            const item = e.target.closest('.profile-picker-item');
            if (item) { pickProfile(item.dataset.profile); return; }
            if (e.target.closest('[data-action="manage"]')) {
                closeProfilePicker();
                if (typeof openProfileSettings === 'function') openProfileSettings();
            }
        });
        // Flèches entre les profils (hors mode TV, qui a sa navigation spatiale)
        overlay.addEventListener('keydown', (e) => {
            if (document.body.classList.contains('tv-mode')) return;
            if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
            const items = [...overlay.querySelectorAll('.profile-picker-item')];
            const idx = items.indexOf(document.activeElement);
            if (idx === -1) return;
            e.preventDefault();
            items[(idx + (e.key === 'ArrowRight' ? 1 : items.length - 1)) % items.length].focus();
        });

        const current = overlay.querySelector('.profile-picker-item.is-current') || overlay.querySelector('.profile-picker-item');
        current?.focus();
    }

    function maybeShowAtLaunch() {
        if (typeof getUserProfiles !== 'function') return;
        let alreadyShown = false;
        try { alreadyShown = sessionStorage.getItem(PICKER_SESSION_KEY) === '1'; } catch (e) {}
        if (shouldShowAtLaunch({
            profiles: getUserProfiles(),
            enabled: isProfilePickerEnabled(),
            alreadyShown,
            neutral: isNeutralLaunch()
        })) {
            showProfilePicker();
        }
    }

    window.showProfilePicker = showProfilePicker;
    window.closeProfilePicker = closeProfilePicker;
    window.isProfilePickerOpen = isProfilePickerOpen;
    window.isProfilePickerEnabled = isProfilePickerEnabled;
    window.setProfilePickerEnabled = setProfilePickerEnabled;
    window.profilePickerShouldShowAtLaunch = shouldShowAtLaunch;
    window.profilePickerIsNeutralLaunch = isNeutralLaunch;

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', maybeShowAtLaunch);
    else maybeShowAtLaunch();
})();
