import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

const FRONT = path.join(process.cwd(), 'public/js');
const historySrc = fs.readFileSync(path.join(FRONT, 'history.js'), 'utf8');
const authSrc = fs.readFileSync(path.join(FRONT, 'auth.js'), 'utf8');
const pickerSrc = fs.readFileSync(path.join(FRONT, 'profile-picker.js'), 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));

// history.js (profils) + auth.js (menu d'identité) dans un contexte isolé
function loadApp({ profiles = null, active = 'default', anilistToken = null, user = null } = {}) {
  const storage = new Map();
  if (profiles) storage.set('animflix_user_profiles', JSON.stringify(profiles));
  storage.set('animflix_active_profile_id', active);
  if (anilistToken) storage.set('anilist_token', anilistToken);
  const nav = { innerHTML: '' };
  const calls = { profileChanged: 0, toasts: [] };
  const ctx = vm.createContext({
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    },
    window: { location: { hash: '', search: '' }, addEventListener() {} },
    document: { getElementById: (id) => (id === 'anilistNavContainer' ? nav : null), addEventListener() {} },
    URLSearchParams,
    console: { log() {}, warn() {} },
    showToast: (m) => calls.toasts.push(m),
    escapeHtml: (s) => String(s ?? ''),
    jsArg: (v) => JSON.stringify(v),
    onAnilistProfileChanged: () => { calls.profileChanged++; },
    getShowNsfwPreference: () => false
  });
  vm.runInContext(historySrc, ctx);
  vm.runInContext(authSrc, ctx);
  if (user) vm.runInContext(`currentAnimflixUser = ${JSON.stringify(user)};`, ctx);
  const run = (code) => vm.runInContext(code, ctx);
  return { ctx, run, storage, nav, calls };
}

const PROFILES = [
  { id: 'default', name: 'Simon', avatar: '🍿', isKid: false },
  { id: 'p_a', name: 'Léa', avatar: '🌸', isKid: false },
  { id: 'p_kid', name: 'Petit', avatar: '🐱', isKid: true },
  { id: 'p_b', name: 'Coloc', avatar: '🦊', isKid: false, anilist: true }
];

describe('Suivi AniList par profil', () => {
  test('par défaut : profil principal oui, autres non, Enfant jamais ; un choix explicite l\'emporte', () => {
    const { run } = loadApp({ profiles: PROFILES });
    const uses = (id) => run(`profileUsesAnilist(getUserProfiles().find(p => p.id === ${JSON.stringify(id)}))`);
    assert.equal(uses('default'), true);
    assert.equal(uses('p_a'), false);
    assert.equal(uses('p_kid'), false);
    assert.equal(uses('p_b'), true);
  });

  test('le jeton AniList n\'est donné qu\'au profil qui suit AniList', () => {
    assert.equal(loadApp({ profiles: PROFILES, active: 'default', anilistToken: 'tok' }).run('getAnilistToken()'), 'tok');
    assert.equal(loadApp({ profiles: PROFILES, active: 'p_a', anilistToken: 'tok' }).run('getAnilistToken()'), null);
    assert.equal(loadApp({ profiles: PROFILES, active: 'p_kid', anilistToken: 'tok' }).run('getAnilistToken()'), null);

    assert.equal(loadApp({ profiles: PROFILES, active: 'p_a', anilistToken: 'tok' }).run('getAnilistProfileState()'), 'off');
    assert.equal(loadApp({ profiles: PROFILES, active: 'p_kid', anilistToken: 'tok' }).run('getAnilistProfileState()'), 'kid');
    assert.equal(loadApp({ profiles: PROFILES, active: 'p_a' }).run('getAnilistProfileState()'), 'none');
  });

  test('activer le suivi du profil actif recharge AniList ; impossible pour un profil Enfant', () => {
    const app = loadApp({ profiles: PROFILES, active: 'p_a', anilistToken: 'tok' });
    assert.equal(app.run("setProfileAnilist('p_a', true)"), true);
    assert.equal(app.run('getAnilistToken()'), 'tok');
    assert.equal(app.calls.profileChanged, 1);
    assert.equal(plain(app.run('getUserProfiles()')).find(p => p.id === 'p_a').anilist, true);

    assert.equal(app.run("setProfileAnilist('p_kid', true)"), false);
    assert.equal(app.run("profileUsesAnilist(getUserProfiles().find(p => p.id === 'p_kid'))"), false);
  });

  test('changer de profil prévient AniList (liste rechargée ou retirée)', () => {
    const app = loadApp({ profiles: PROFILES, active: 'default', anilistToken: 'tok' });
    app.run("switchUserProfile('p_a')");
    assert.equal(app.calls.profileChanged, 1);
    assert.equal(app.run('getAnilistToken()'), null);
  });

  test('création : AniList seulement si demandé, jamais pour un profil Enfant', () => {
    const app = loadApp({ profiles: PROFILES });
    const kidId = app.run("createUserProfile('Mini', '🐱', true, true)");
    const adultId = app.run("createUserProfile('Ami', '🎮', false, true)");
    const list = plain(app.run('getUserProfiles()'));
    assert.equal(list.find(p => p.id === kidId).anilist, false);
    assert.equal(list.find(p => p.id === adultId).anilist, true);
  });
});

describe('Menu d\'identité', () => {
  const user = { id: 1, username: 'simon', anilist: { name: 'SimonAL' } };

  test('affiche le profil actif, la liste des profils, le compte et le compte AniList lié', () => {
    const app = loadApp({ profiles: PROFILES, active: 'p_a', anilistToken: 'tok', user });
    app.run('renderUserAccountNav()');
    const html = app.nav.innerHTML;
    assert.match(html, /class="anilist-username">Léa</);
    for (const name of ['Simon', 'Léa', 'Petit', 'Coloc']) assert.match(html, new RegExp(`identity-profile-name">${name}<`));
    assert.match(html, /<b>simon<\/b>/);
    assert.match(html, /AniList : <b>SimonAL<\/b>/);
    assert.match(html, /Suivi AniList pour ce profil/);
    assert.doesNotMatch(html, /identity-anilist-mark/); // Léa ne suit pas AniList
  });

  test('photo du compte AniList sur le profil principal qui le suit, emoji pour les autres', () => {
    const withPhoto = { ...user, anilist: { name: 'SimonAL', avatar: 'https://img.anili.st/simon.png' } };
    const main = loadApp({ profiles: PROFILES, active: 'default', anilistToken: 'tok', user: withPhoto });
    main.run('renderUserAccountNav()');
    const badge = main.nav.innerHTML.split('<div class="anilist-dropdown')[0];
    assert.match(badge, /identity-avatar has-photo[^>]*>🍿<img src="https:\/\/img\.anili\.st\/simon\.png"/);

    const other = loadApp({ profiles: PROFILES, active: 'p_a', anilistToken: 'tok', user: withPhoto });
    other.run('renderUserAccountNav()');
    assert.doesNotMatch(other.nav.innerHTML.split('<div class="anilist-dropdown')[0], /<img/);

    // Principal avec le suivi AniList coupé : son emoji
    const off = loadApp({ profiles: [{ ...PROFILES[0], anilist: false }, PROFILES[1]], active: 'default', anilistToken: 'tok', user: withPhoto });
    off.run('renderUserAccountNav()');
    assert.doesNotMatch(off.nav.innerHTML.split('<div class="anilist-dropdown')[0], /<img/);
  });

  test('profil Enfant : ni interrupteur AniList ni filtre 18+', () => {
    const app = loadApp({ profiles: PROFILES, active: 'p_kid', anilistToken: 'tok', user });
    app.run('renderUserAccountNav()');
    assert.match(app.nav.innerHTML, /Profil Enfant : pas de suivi AniList/);
    assert.doesNotMatch(app.nav.innerHTML, /Suivi AniList pour ce profil/);
    assert.doesNotMatch(app.nav.innerHTML, /Contenu 18\+/);
  });

  test('sans compte Animflix : un seul bouton de connexion (plus de session AniList « invité »)', () => {
    const app = loadApp({ profiles: PROFILES, anilistToken: 'tok' });
    app.run('renderUserAccountNav()');
    assert.match(app.nav.innerHTML, /Mon Compte/);
    assert.doesNotMatch(app.nav.innerHTML, /Invité|AniList/);
  });

  test('compte sans AniList lié : proposition de lier un compte', () => {
    const app = loadApp({ profiles: PROFILES, user: { id: 1, username: 'simon', anilist: null } });
    app.run('renderUserAccountNav()');
    assert.match(app.nav.innerHTML, /Lier un compte AniList/);
  });
});

describe('« Qui regarde ? » au démarrage', () => {
  function loadPicker() {
    const ctx = vm.createContext({
      window: { location: { hash: '', search: '' } },
      document: { readyState: 'complete', getElementById: () => null },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      sessionStorage: { getItem: () => null, setItem() {} }
    });
    vm.runInContext(pickerSrc, ctx);
    return ctx.window;
  }

  test('proposé seulement avec plusieurs profils, une fois par session, sauf « Ne plus demander »', () => {
    const w = loadPicker();
    const base = { profiles: PROFILES, enabled: true, alreadyShown: false, neutral: true };
    assert.equal(w.profilePickerShouldShowAtLaunch(base), true);
    assert.equal(w.profilePickerShouldShowAtLaunch({ ...base, profiles: PROFILES.slice(0, 1) }), false);
    assert.equal(w.profilePickerShouldShowAtLaunch({ ...base, alreadyShown: true }), false);
    assert.equal(w.profilePickerShouldShowAtLaunch({ ...base, enabled: false }), false);
  });

  test('pas proposé quand l\'appli s\'ouvre sur un lecteur, une fiche ou une invitation', () => {
    const w = loadPicker();
    assert.equal(w.profilePickerIsNeutralLaunch('', ''), true);
    assert.equal(w.profilePickerIsNeutralLaunch('#/discover', ''), true);
    assert.equal(w.profilePickerIsNeutralLaunch('#/watch/abcdef0123456789abcdef0123456789abcdef01/1', ''), false);
    assert.equal(w.profilePickerIsNeutralLaunch('#/anime/21', ''), false);
    assert.equal(w.profilePickerIsNeutralLaunch('#/', '?party=ABCD'), false);
    assert.equal(w.profilePickerIsNeutralLaunch('#access_token=xyz', ''), false);
  });
});
