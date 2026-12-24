import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

const read = (p) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

// Faux DOM : le menu et son bouton, avec suivi du focus et des écouteurs
function makeDom(ids) {
  const els = {};
  const doc = { activeElement: null, listeners: {} };
  for (const id of ids) {
    const listeners = {};
    els[id] = {
      id, hidden: true, innerHTML: '', style: {}, attrs: {}, listeners, items: [],
      offsetWidth: 250, offsetHeight: 200,
      classList: { toggle() {}, contains: () => false },
      setAttribute(k, v) { this.attrs[k] = v; },
      addEventListener(type, fn) { listeners[type] = fn; },
      querySelectorAll() { return this.items; },
      getBoundingClientRect: () => ({ left: 10, top: 100, bottom: 140 }),
      contains: () => false,
      focus() { doc.activeElement = this; }
    };
  }
  doc.getElementById = id => els[id] || null;
  doc.addEventListener = (type, fn) => { (doc.listeners[type] ||= []).push(fn); };
  return { els, doc };
}

function loadMenus() {
  const { els, doc } = makeDom(['detailMoreMenu', 'detailMoreBtn', 'animeMoreMenu', 'animeMoreBtn']);
  const win = { listeners: {}, innerWidth: 1200, innerHeight: 800, matchMedia: () => ({ matches: false }) };
  win.addEventListener = (type, fn) => { (win.listeners[type] ||= []).push(fn); };
  const ctx = vm.createContext({ document: doc, window: win, renderAnimeMoreItems: () => '<b>entrées</b>' });
  vm.runInContext(read('public/js/more-menu.js'), ctx);
  return { ctx, els, doc, win };
}

describe('Menu « Plus »', () => {
  test('la fiche anime dessine ses entrées à l’ouverture, sans toucher au menu de l’épisode', () => {
    const { ctx, els } = loadMenus();
    ctx.toggleAnimeMoreMenu();
    assert.equal(ctx.isAnimeMoreMenuOpen(), true);
    assert.equal(ctx.isDetailMoreMenuOpen(), false);
    assert.equal(els.animeMoreMenu.innerHTML, '<b>entrées</b>');
    assert.equal(els.animeMoreBtn.attrs['aria-expanded'], 'true');
  });

  test('un choix ferme le menu et rend le focus au bouton', () => {
    const { ctx, els, doc } = loadMenus();
    ctx.toggleAnimeMoreMenu();
    els.animeMoreMenu.listeners.click({ target: { closest: () => ({}) } });
    assert.equal(ctx.isAnimeMoreMenuOpen(), false);
    assert.equal(doc.activeElement, els.animeMoreBtn);
    assert.equal(els.animeMoreBtn.attrs['aria-expanded'], 'false');
  });

  test('clic à l’extérieur et retour arrière ferment le menu', () => {
    const { ctx, doc, win } = loadMenus();
    ctx.toggleAnimeMoreMenu();
    doc.listeners.click.forEach(fn => fn({ target: { closest: () => null } }));
    assert.equal(ctx.isAnimeMoreMenuOpen(), false);
    ctx.toggleDetailMoreMenu();
    win.listeners.hashchange.forEach(fn => fn());
    assert.equal(ctx.isDetailMoreMenuOpen(), false);
  });
});

describe('Fiche anime allégée', () => {
  // Rendu réel de la fiche, avec un DOM réduit au conteneur
  async function renderPage({ favorites = [], auto = false, trailer = null } = {}) {
    const media = {
      id: 42, title: { english: 'Frieren', romaji: 'Frieren' }, episodes: 12, status: 'FINISHED',
      format: 'TV', coverImage: {}, genres: [], trailer
    };
    const view = { id: 'animeView', style: {}, innerHTML: '', querySelector: () => null };
    const ctx = vm.createContext({
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      document: { getElementById: id => (id === 'animeView' ? view : null), querySelector: () => null },
      scrollTo() {},
      escapeHtml: s => String(s ?? ''),
      getAnilistToken: () => null,
      getFavorites: () => favorites,
      getHistory: () => [],
      posterFallback: () => '',
      posterOnErrorAttr: () => '',
      showToast() {},
      isTorrentPack: () => false,
      isAutoDownloadOn: () => auto,
      renderAutoDownloadToggle: () => '<button id="autoDownloadToggle"></button>',
      callAnilistGraphQL: async () => ({ data: { Media: media }, Media: media }),
      fetch: async () => { throw new Error('hors ligne'); },
      setTimeout, clearTimeout, console
    });
    ctx.window = ctx;
    vm.runInContext(read('public/js/release-prefs.js'), ctx);
    vm.runInContext(read('public/js/anilist/anime-page.js'), ctx);
    await ctx.openAnimePage(42, { syncUrl: false });
    return { ctx, html: view.innerHTML };
  }
  const actionsOf = html => html.slice(html.indexOf('class="anime-actions"'), html.indexOf('id="animeSourceStatus"'));

  test('la ligne d’actions ne garde que lecture, langue et « Plus »', async () => {
    const { html } = await renderPage();
    const actions = actionsOf(html);
    assert.match(actions, /id="animePlayCta"/);
    assert.match(actions, /anime-lang-select/);
    assert.match(actions, /id="animeMoreBtn"/);
    assert.equal((actions.match(/<button/g) || []).length, 2);
    assert.doesNotMatch(actions, /<a /);
  });

  test('le menu reprend toutes les actions déplacées', async () => {
    const { ctx } = await renderPage({ trailer: { id: 'abcdefghijk', site: 'youtube' } });
    const items = ctx.renderAnimeMoreItems();
    for (const re of [/openAnimeSourcePicker\(\d+\)/, /toggleAnimePageFavorite/, /autoDownloadToggle/, /openAnimeTrailer/, /anilist\.co\/anime\/42/]) {
      assert.match(items, re);
    }
  });

  test('sans bande-annonce, pas d’entrée vide', async () => {
    const { ctx } = await renderPage();
    assert.doesNotMatch(ctx.renderAnimeMoreItems(), /openAnimeTrailer/);
  });

  test('favori et téléchargement auto restent visibles sur la fiche', async () => {
    const off = await renderPage();
    assert.doesNotMatch(off.html, /anime-state-pill /);
    const on = await renderPage({ favorites: [{ anilistId: 42 }], auto: true });
    assert.match(on.html, /anime-state-fav/);
    assert.match(on.html, /anime-state-auto/);
    assert.match(on.ctx.renderAnimeMoreItems(), /Retirer des favoris/);
  });
});
