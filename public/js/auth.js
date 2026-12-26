// =========================================================================
// --- ANIMFLIX USER AUTHENTICATION & MULTI-DEVICE ANILIST SYNC ---
// =========================================================================

let currentAnimflixUser = null;

// En-têtes d'authentification pour les requêtes fetch
function getAuthHeaders(extraHeaders = {}) {
    const headers = {
        'Content-Type': 'application/json',
        ...extraHeaders
    };
    const sessionToken = localStorage.getItem('animflix_auth_token');
    if (sessionToken) {
        headers['Authorization'] = 'Bearer ' + sessionToken;
        headers['x-session-token'] = sessionToken;
    }
    return headers;
}

// --- JETON DE LECTURE (AirPlay / Chromecast) ---
// Ajouté aux URL de flux par le lecteur : l'écran distant charge la vidéo sans le cookie de session.
// Valable 12 h côté serveur ; renouvelé ici une heure avant son expiration.
let animflixMediaToken = null; // { token, expiresAt, userId }

// Jeton déjà en mémoire et encore valable au moins une heure, sinon null
function cachedMediaToken() {
    const t = animflixMediaToken;
    if (!currentAnimflixUser || !t || t.userId !== currentAnimflixUser.id) return null;
    return t.expiresAt - Date.now() > 60 * 60 * 1000 ? t.token : null;
}

async function ensureMediaToken() {
    if (!currentAnimflixUser) return null;
    const cached = cachedMediaToken();
    if (cached) return cached;
    try {
        const res = await fetch('/api/auth/media-token', { headers: getAuthHeaders(), credentials: 'include', cache: 'no-store' });
        if (!res.ok) return null;
        const data = await res.json();
        animflixMediaToken = { token: data.token, expiresAt: data.expiresAt, userId: currentAnimflixUser.id };
        return data.token;
    } catch (e) {
        return null;
    }
}

// Initialisation de la session utilisateur au démarrage
async function initAnimflixAuth() {
    try {
        const res = await fetch('/api/auth/me', {
            method: 'GET',
            headers: getAuthHeaders(),
            credentials: 'include'
        });
        const data = await res.json();
        
        if (data.loggedIn && data.user) {
            currentAnimflixUser = data.user;
            
            // Si le compte Animflix a un compte AniList lié, on synchronise l'environnement local
            if (data.user.anilist && data.user.anilist.token) {
                localStorage.setItem('anilist_token', data.user.anilist.token);
                const anilistUserObj = {
                    id: data.user.anilist.id,
                    name: data.user.anilist.name,
                    avatar: {
                        medium: data.user.anilist.avatar,
                        large: data.user.anilist.avatar
                    },
                    options: data.user.anilist.options || {}
                };
                localStorage.setItem('anilist_user', JSON.stringify(anilistUserObj));
                if (typeof window.currentAnilistUser !== 'undefined') {
                    window.currentAnilistUser = anilistUserObj;
                }
            } else {
                // Si l'utilisateur n'a pas encore lié AniList à son compte Animflix,
                // mais qu'un token AniList existe déjà dans ce navigateur, on propose ou synchronise automatiquement !
                const localToken = localStorage.getItem('anilist_token');
                if (localToken) {
                    tryAutoLinkExistingAnilist(localToken);
                }
            }
        } else {
            currentAnimflixUser = null;
        }
    } catch (e) {
        console.warn("Échec de vérification auth Animflix:", e.message);
        currentAnimflixUser = null;
    }

    window.animflixAuthReady = true;
    renderUserAccountNav();
    if (typeof onAnimflixAuthChanged === 'function') onAnimflixAuthChanged();
}

// Lier automatiquement un token AniList déjà présent dans le navigateur au compte connecté
async function tryAutoLinkExistingAnilist(localToken) {
    if (!currentAnimflixUser || (currentAnimflixUser.anilist && currentAnimflixUser.anilist.token)) return;
    try {
        const res = await fetch('/api/auth/anilist/link', {
            method: 'POST',
            headers: getAuthHeaders(),
            credentials: 'include',
            body: JSON.stringify({ token: localToken })
        });
        const data = await res.json();
        if (data.success && data.user) {
            currentAnimflixUser = data.user;
            renderUserAccountNav();
            if (typeof showToast === 'function') {
                showToast(`⚡ Compte AniList lié à votre compte ${currentAnimflixUser.username} !`);
            }
        }
    } catch (e) {
        console.warn("Auto-link AniList silencieux échoué:", e.message);
    }
}

// Message d'erreur affiché directement dans la modale de connexion
// (le toast est masqué derrière la modale)
function showAuthError(message, field) {
    const box = document.getElementById('authErrorMessage');
    if (box) {
        box.innerText = "❌ " + message;
        box.style.display = 'block';
    } else if (typeof showToast === 'function') {
        showToast("❌ " + message);
    }
    const input = field === 'username'
        ? document.getElementById('authUsernameInput')
        : field === 'password' ? document.getElementById('authPasswordInput') : null;
    if (input) {
        input.style.borderColor = 'var(--danger)';
        input.focus();
        if (field === 'password') input.select();
    }
}

function clearAuthError() {
    const box = document.getElementById('authErrorMessage');
    if (box) {
        box.innerText = '';
        box.style.display = 'none';
    }
    ['authUsernameInput', 'authPasswordInput'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.borderColor = '';
    });
}

// Connexion à un compte Animflix
async function loginAnimflix(username, password) {
    clearAuthError();
    if (!username || !password) {
        showAuthError("Veuillez renseigner votre identifiant et mot de passe.");
        return;
    }

    try {
        const res = await fetch('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ username, password })
        });
        const data = await res.json();

        if (!res.ok || !data.success) {
            showAuthError(data.error || "Identifiant ou mot de passe incorrect.", data.field);
            return;
        }

        if (data.sessionToken) {
            localStorage.setItem('animflix_auth_token', data.sessionToken);
        }
        currentAnimflixUser = data.user;

        // Synchroniser le token AniList lié si existant
        if (data.user.anilist && data.user.anilist.token) {
            localStorage.setItem('anilist_token', data.user.anilist.token);
            const anilistUserObj = {
                id: data.user.anilist.id,
                name: data.user.anilist.name,
                avatar: {
                    medium: data.user.anilist.avatar,
                    large: data.user.anilist.avatar
                },
                options: data.user.anilist.options || {}
            };
            localStorage.setItem('anilist_user', JSON.stringify(anilistUserObj));
            if (typeof window.currentAnilistUser !== 'undefined') {
                window.currentAnilistUser = anilistUserObj;
            }
        }

        closeAnimflixAuthModal();
        renderUserAccountNav();
        if (typeof onAnimflixAuthChanged === 'function') onAnimflixAuthChanged();

        if (typeof showToast === 'function') {
            showToast(`🎉 Bienvenue ${currentAnimflixUser.username} !`);
        }

        // Rafraîchir les listes AniList si la fonction existe
        if (typeof loadAnilistWatchingList === 'function' && data.user.anilist) {
            loadAnilistWatchingList(true);
        }
    } catch (err) {
        showAuthError(err.message);
    }
}

// Inscription d'un nouveau compte Animflix
async function registerAnimflix(username, password, linkLocalAnilist = true) {
    clearAuthError();
    if (!username || !password) {
        showAuthError("Remplissez tous les champs obligatoires.");
        return;
    }

    try {
        const payload = { username, password };
        if (linkLocalAnilist) {
            const localToken = localStorage.getItem('anilist_token');
            if (localToken) payload.anilistToken = localToken;
        }

        const res = await fetch('/api/auth/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(payload)
        });
        const data = await res.json();

        if (!res.ok || !data.success) {
            throw new Error(data.error || "Impossible de créer ce compte.");
        }

        if (data.sessionToken) {
            localStorage.setItem('animflix_auth_token', data.sessionToken);
        }
        currentAnimflixUser = data.user;

        if (data.user.anilist && data.user.anilist.token) {
            localStorage.setItem('anilist_token', data.user.anilist.token);
            const anilistUserObj = {
                id: data.user.anilist.id,
                name: data.user.anilist.name,
                avatar: {
                    medium: data.user.anilist.avatar,
                    large: data.user.anilist.avatar
                },
                options: data.user.anilist.options || {}
            };
            localStorage.setItem('anilist_user', JSON.stringify(anilistUserObj));
            if (typeof window.currentAnilistUser !== 'undefined') {
                window.currentAnilistUser = anilistUserObj;
            }
        }

        closeAnimflixAuthModal();
        renderUserAccountNav();
        if (typeof onAnimflixAuthChanged === 'function') onAnimflixAuthChanged();

        if (typeof showToast === 'function') {
            showToast(`🎉 Compte créé ! Bienvenue ${currentAnimflixUser.username} 🍿`);
        }

        if (typeof loadAnilistWatchingList === 'function' && data.user.anilist) {
            loadAnilistWatchingList(true);
        }
    } catch (err) {
        showAuthError(err.message);
    }
}

// Déconnexion complète
async function logoutAnimflix() {
    // Avant la fin de session : cet appareil ne doit plus recevoir les notifications de ce compte
    if (typeof unbindPushSubscription === 'function') {
        await unbindPushSubscription().catch(() => {});
    }
    try {
        await fetch('/api/auth/logout', {
            method: 'POST',
            headers: getAuthHeaders(),
            credentials: 'include'
        });
    } catch (e) {}

    localStorage.removeItem('animflix_auth_token');
    localStorage.removeItem('anilist_token');
    localStorage.removeItem('anilist_user');
    localStorage.removeItem('anilist_watching_cache');

    currentAnimflixUser = null;
    if (typeof window.currentAnilistUser !== 'undefined') {
        window.currentAnilistUser = null;
    }

    renderUserAccountNav();
    if (typeof onAnimflixAuthChanged === 'function') onAnimflixAuthChanged();
    if (typeof renderHomeScreen === 'function') renderHomeScreen();

    if (typeof showToast === 'function') {
        showToast("👋 Déconnexion réussie.");
    }
}

// Lier un compte AniList au compte Animflix connecté
async function linkAnilistToAnimflix(token, notify = true) {
    if (!currentAnimflixUser) {
        // Si non connecté à Animflix, on enregistre localement comme avant
        localStorage.setItem('anilist_token', token);
        return;
    }

    try {
        const res = await fetch('/api/auth/anilist/link', {
            method: 'POST',
            headers: getAuthHeaders(),
            credentials: 'include',
            body: JSON.stringify({ token })
        });
        const data = await res.json();

        if (!res.ok || !data.success) {
            throw new Error(data.error || "Échec de liaison du compte AniList.");
        }

        currentAnimflixUser = data.user;
        localStorage.setItem('anilist_token', token);

        if (data.anilist) {
            const anilistUserObj = {
                id: data.anilist.id,
                name: data.anilist.name,
                avatar: {
                    medium: data.anilist.avatar,
                    large: data.anilist.avatar
                },
                options: data.anilist.options || {}
            };
            localStorage.setItem('anilist_user', JSON.stringify(anilistUserObj));
            if (typeof window.currentAnilistUser !== 'undefined') {
                window.currentAnilistUser = anilistUserObj;
            }
        }

        renderUserAccountNav();
        if (typeof loadAnilistWatchingList === 'function') {
            loadAnilistWatchingList(true);
        }

        if (notify && typeof showToast === 'function') {
            showToast(`🎉 Compte AniList lié avec succès à ${currentAnimflixUser.username} !`);
        }
    } catch (err) {
        if (notify && typeof showToast === 'function') {
            showToast("❌ " + err.message);
        }
        throw err;
    }
}

// Dissocier AniList du compte Animflix connecté
async function unlinkAnilistFromAnimflix() {
    if (!currentAnimflixUser) return;
    const ok = await uiConfirm("Voulez-vous vraiment dissocier votre compte AniList de votre compte Animflix ?", {
        title: 'Dissocier AniList', okLabel: 'Dissocier', danger: true
    });
    if (!ok) return;

    try {
        const res = await fetch('/api/auth/anilist/unlink', {
            method: 'POST',
            headers: getAuthHeaders(),
            credentials: 'include'
        });
        const data = await res.json();

        if (!res.ok || !data.success) {
            throw new Error(data.error || "Échec de dissociation.");
        }

        currentAnimflixUser = data.user;
        localStorage.removeItem('anilist_token');
        localStorage.removeItem('anilist_user');
        localStorage.removeItem('anilist_watching_cache');

        if (typeof window.currentAnilistUser !== 'undefined') {
            window.currentAnilistUser = null;
        }

        renderUserAccountNav();
        if (typeof renderHomeScreen === 'function') renderHomeScreen();

        if (typeof showToast === 'function') {
            showToast("✂️ Compte AniList dissocié.");
        }
    } catch (err) {
        if (typeof showToast === 'function') {
            showToast("❌ " + err.message);
        }
    }
}

// Gestion de la modale de connexion / inscription
let currentAuthTab = 'login';

function openAnimflixAuthModal(tab = 'login') {
    const modal = document.getElementById('animflixAuthModal');
    if (!modal) return;
    switchAnimflixAuthTab(tab);
    modal.style.display = 'flex';
    setTimeout(() => {
        const input = document.getElementById('authUsernameInput');
        if (input) input.focus();
    }, 100);
}

function closeAnimflixAuthModal() {
    const modal = document.getElementById('animflixAuthModal');
    if (modal) modal.style.display = 'none';
}

function switchAnimflixAuthTab(tab) {
    currentAuthTab = tab;
    clearAuthError();
    const tabLogin = document.getElementById('tabAuthLogin');
    const tabRegister = document.getElementById('tabAuthRegister');
    const title = document.getElementById('animflixAuthModalTitle');
    const submitBtn = document.getElementById('authSubmitBtn');
    const registerNotice = document.getElementById('authRegisterAnilistNotice');

    if (tab === 'register') {
        if (tabLogin) tabLogin.classList.remove('active');
        if (tabRegister) tabRegister.classList.add('active');
        if (title) title.innerText = "✨ Créer un compte Animflix";
        if (submitBtn) submitBtn.innerText = "Créer mon compte";

        // Détecter si un compte AniList est déjà en local
        const localUserRaw = localStorage.getItem('anilist_user');
        if (localUserRaw && registerNotice) {
            try {
                const u = JSON.parse(localUserRaw);
                const nameEl = document.getElementById('authDetectedAnilistName');
                if (nameEl) nameEl.innerText = u.name || 'Connecté';
                registerNotice.style.display = 'block';
            } catch (e) {
                if (registerNotice) registerNotice.style.display = 'none';
            }
        } else if (registerNotice) {
            registerNotice.style.display = 'none';
        }
    } else {
        if (tabLogin) tabLogin.classList.add('active');
        if (tabRegister) tabRegister.classList.remove('active');
        if (title) title.innerText = "👤 Connexion Animflix";
        if (submitBtn) submitBtn.innerText = "Se connecter";
        if (registerNotice) registerNotice.style.display = 'none';
    }
}

function handleAnimflixAuthSubmit(event) {
    if (event) event.preventDefault();
    const usernameInput = document.getElementById('authUsernameInput');
    const passwordInput = document.getElementById('authPasswordInput');
    const username = usernameInput ? usernameInput.value.trim() : '';
    const password = passwordInput ? passwordInput.value : '';

    if (currentAuthTab === 'register') {
        const linkAnilist = !!document.getElementById('authAutoLinkAnilistCheckbox')?.checked;
        registerAnimflix(username, password, linkAnilist);
    } else {
        loginAnimflix(username, password);
    }
}

// Rendu unifié de la zone compte / AniList dans la barre de navigation
// --- MENU D'IDENTITÉ (BARRE DU HAUT) ---
// Une seule entrée pour « qui regarde » : le profil actif est affiché ; le menu permet de changer de
// profil, montre le compte Animflix et le compte AniList lié, et le suivi AniList du profil.
// Photo du compte AniList pour le profil principal quand il suit AniList ; sinon '' (emoji du profil)
function profileAnilistPhoto(profile) {
    if (!profile || profile.id !== 'default') return '';
    if (typeof getAnilistProfileState !== 'function' || getAnilistProfileState(profile) !== 'on') return '';
    const anilistUser = window.currentAnilistUser;
    return currentAnimflixUser?.anilist?.avatar || anilistUser?.avatar?.medium || anilistUser?.avatar?.large || '';
}

// Avatar d'un profil : photo AniList (principal) par-dessus l'emoji, qui reste visible si l'image ne charge pas
function profileAvatarHtml(profile, escape, extraClass = '') {
    const emoji = escape(profile?.avatar || '👤');
    const photo = profileAnilistPhoto(profile);
    if (!photo) return `<span class="identity-avatar ${extraClass}" aria-hidden="true">${emoji}</span>`;
    return `<span class="identity-avatar has-photo ${extraClass}" aria-hidden="true">${emoji}<img src="${escape(photo)}" alt="" onerror="this.remove()"></span>`;
}

function identityProfileRowsHtml(escape) {
    const profiles = typeof getUserProfiles === 'function' ? getUserProfiles() : [];
    const active = typeof getActiveProfile === 'function' ? getActiveProfile() : null;
    return profiles.map(p => {
        const isActive = active && p.id === active.id;
        return `
            <button type="button" class="identity-profile ${isActive ? 'active' : ''}" onclick="onIdentityProfileClick(${jsArg(p.id)})" ${isActive ? 'aria-current="true"' : ''}>
                ${profileAvatarHtml(p, escape, 'identity-avatar-sm')}
                <span class="identity-profile-name">${escape(p.name)}</span>
                ${p.isKid ? '<span class="profile-chip-kid">Enfant</span>' : ''}
                ${isActive ? '<span class="identity-check" aria-hidden="true">✓</span>' : ''}
            </button>`;
    }).join('');
}

function identityAnilistHtml(escape) {
    const linkedName = currentAnimflixUser?.anilist?.name
        || (localStorage.getItem('anilist_token') && window.currentAnilistUser?.name) || '';
    if (!linkedName) {
        return `<button type="button" onclick="openAnilistAuthModal()" class="identity-link-anilist">⚡ Lier un compte AniList</button>`;
    }
    const profile = typeof getActiveProfile === 'function' ? getActiveProfile() : { isKid: false };
    const on = typeof profileUsesAnilist === 'function' ? profileUsesAnilist(profile) : true;
    return `
        <div class="identity-line"><span class="identity-dot ${on ? 'on' : ''}"></span> AniList : <b>${escape(linkedName)}</b></div>
        ${profile.isKid
            ? `<div class="identity-note">Profil Enfant : pas de suivi AniList</div>`
            : `<div class="anilist-dropdown-nsfw" onclick="setActiveProfileAnilist(!profileUsesAnilist(getActiveProfile()))">
                   <span style="font-size: 12px; font-weight: 600;">Suivi AniList pour ce profil</span>
                   <label class="switch-nsfw" onclick="event.stopPropagation()">
                       <input type="checkbox" ${on ? 'checked' : ''} onchange="setActiveProfileAnilist(this.checked)" aria-label="Suivi AniList pour ce profil">
                       <span class="slider-nsfw"></span>
                   </label>
               </div>`}
        <a href="https://anilist.co/user/${encodeURIComponent(linkedName)}" target="_blank" rel="noopener">🔗 Profil AniList</a>
        <button type="button" onclick="unlinkAnilistFromAnimflix()" style="color: #f87171;">✂️ Dissocier AniList</button>`;
}

function renderUserAccountNav() {
    const container = document.getElementById('anilistNavContainer');
    if (!container) return;

    const escape = (typeof escapeHtml === 'function') ? escapeHtml : (s => s || '');

    // Sans compte Animflix : rien à afficher d'autre (lecture, synchro et AniList passent par le compte)
    if (!currentAnimflixUser) {
        container.innerHTML = `
            <button class="btn-anilist-nav" onclick="openAnimflixAuthModal('login')" title="Connexion ou création d'un compte Animflix">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/>
                </svg>
                <span>Mon Compte</span>
            </button>
        `;
        return;
    }

    const profile = typeof getActiveProfile === 'function' ? getActiveProfile() : { name: currentAnimflixUser.username, avatar: '🍿', isKid: false };
    const anilistOn = typeof getAnilistProfileState === 'function' && getAnilistProfileState(profile) === 'on';
    const showNsfw = (typeof getShowNsfwPreference === 'function') ? getShowNsfwPreference() : false;

    container.innerHTML = `
        <div id="anilistUserBadge" class="anilist-user-badge identity-badge" onclick="toggleAnilistDropdown(event)" tabindex="0" aria-haspopup="menu"
             title="Profil : ${escape(profile.name)} · Compte : ${escape(currentAnimflixUser.username)}">
            ${profileAvatarHtml(profile, escape)}
            <span class="anilist-username">${escape(profile.name)}</span>
            ${anilistOn ? `<span class="identity-anilist-mark" title="Suivi AniList actif pour ce profil">⚡</span>` : ''}
            <span style="font-size: 10px; color: var(--text-faint);">▼</span>

            <div class="anilist-dropdown identity-dropdown" onclick="event.stopPropagation()">
                <div class="identity-section-title">Qui regarde ?</div>
                ${identityProfileRowsHtml(escape)}
                <button type="button" onclick="openProfileSettings()">⚙️ Gérer les profils</button>

                <div class="identity-divider"></div>
                <div class="identity-section-title">Compte Animflix</div>
                <div class="identity-line">👤 <b>${escape(currentAnimflixUser.username)}</b></div>
                ${identityAnilistHtml(escape)}

                ${profile.isKid ? '' : `
                    <div class="anilist-dropdown-nsfw" onclick="toggleNsfwFilter(!getShowNsfwPreference())">
                        <span style="font-size: 12px; font-weight: 600;">🔞 Contenu 18+</span>
                        <label class="switch-nsfw" onclick="event.stopPropagation()">
                            <input type="checkbox" id="nsfwDropdownToggle" ${showNsfw ? 'checked' : ''} onchange="toggleNsfwFilter(this.checked)">
                            <span class="slider-nsfw"></span>
                        </label>
                    </div>`}

                <button type="button" onclick="logoutAnimflix()" style="border-top: 1px solid rgba(255,255,255,0.06); margin-top: 4px;">
                    🚪 Se déconnecter d'Animflix
                </button>
            </div>
        </div>
    `;
}

function closeIdentityMenu() {
    document.getElementById('anilistUserBadge')?.classList.remove('active');
}

function onIdentityProfileClick(profileId) {
    closeIdentityMenu();
    const active = typeof getActiveProfile === 'function' ? getActiveProfile() : null;
    if (!active || active.id === profileId || typeof switchUserProfile !== 'function') return;
    switchUserProfile(profileId);
    if (typeof renderSettingsProfiles === 'function') renderSettingsProfiles();
}

function setActiveProfileAnilist(enabled) {
    if (typeof setProfileAnilist !== 'function' || typeof getActiveProfile !== 'function') return;
    const profile = getActiveProfile();
    if (!setProfileAnilist(profile.id, enabled)) return;
    if (typeof showToast === 'function') {
        showToast(enabled
            ? `⚡ Suivi AniList activé pour ${profile.name}`
            : `Suivi AniList désactivé pour ${profile.name} : sa liste AniList n'est plus modifiée`);
    }
    if (typeof renderSettingsProfiles === 'function') renderSettingsProfiles();
}

function openProfileSettings() {
    closeIdentityMenu();
    const modal = document.getElementById('settingsModal');
    if (modal && modal.style.display !== 'flex' && typeof toggleSettingsModal === 'function') toggleSettingsModal();
    if (typeof showSettingsSection === 'function') showSettingsSection('general');
}

// Exposer globalement pour l'interopérabilité
// Accesseur vivant : une simple copie figerait la valeur initiale (null) et
// session.js ne verrait jamais l'utilisateur connecté (liaison AniList ignorée).
Object.defineProperty(window, 'currentAnimflixUser', {
    configurable: true,
    get: () => currentAnimflixUser,
    set: (v) => { currentAnimflixUser = v; }
});
window.initAnimflixAuth = initAnimflixAuth;
window.loginAnimflix = loginAnimflix;
window.registerAnimflix = registerAnimflix;
window.logoutAnimflix = logoutAnimflix;
window.linkAnilistToAnimflix = linkAnilistToAnimflix;
window.unlinkAnilistFromAnimflix = unlinkAnilistFromAnimflix;
window.openAnimflixAuthModal = openAnimflixAuthModal;
window.closeAnimflixAuthModal = closeAnimflixAuthModal;
window.switchAnimflixAuthTab = switchAnimflixAuthTab;
window.handleAnimflixAuthSubmit = handleAnimflixAuthSubmit;
window.renderUserAccountNav = renderUserAccountNav;
window.profileAnilistPhoto = profileAnilistPhoto;
window.onIdentityProfileClick = onIdentityProfileClick;
window.setActiveProfileAnilist = setActiveProfileAnilist;
window.openProfileSettings = openProfileSettings;
window.closeIdentityMenu = closeIdentityMenu;
