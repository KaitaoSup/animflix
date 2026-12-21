import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

const source = fs.readFileSync(path.join(process.cwd(), 'public/js/mobile-nav.js'), 'utf8');

// Barre d'onglets et menu « Plus » du téléphone, sans navigateur : on lit le HTML produit
function loadMobileNav({ anilistUser = null } = {}) {
  const sheetContent = { innerHTML: '' };
  const elements = {
    mobileTabBar: { innerHTML: '', addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] },
    mobileMoreSheet: { hidden: true, classList: { add() {}, remove() {}, contains: () => false }, addEventListener() {}, querySelector: () => sheetContent }
  };
  const store = anilistUser ? { anilist_token: 'tok' } : {};
  const ctx = vm.createContext({
    window: { matchMedia: () => ({ matches: true }), addEventListener() {}, scrollTo() {} },
    document: {
      readyState: 'complete',
      getElementById: (id) => elements[id] || null,
      addEventListener() {},
      body: { classList: { toggle() {}, remove() {}, add() {}, contains: () => false } }
    },
    localStorage: { getItem: (k) => store[k] ?? null },
    getAnilistToken: () => store.anilist_token ?? null,
    MutationObserver: class { observe() {} },
    requestAnimationFrame: (fn) => fn(),
    uiIcon: (name) => `<i data-icon="${name}"></i>`,
    currentAnilistUser: anilistUser
  });
  vm.runInContext(source, ctx);
  const tabs = [...elements.mobileTabBar.innerHTML.matchAll(/data-tab="([^"]+)" aria-label="([^"]+)"/g)].map(m => [m[1], m[2]]);
  const openMore = () => { ctx.window.openMobileMoreSheet(); return sheetContent.innerHTML; };
  return { tabs, openMore };
}

describe('Barre du bas (téléphone)', () => {
  test('« En cours » à la place d\'« Historique » quand AniList est relié', () => {
    const { tabs } = loadMobileNav({ anilistUser: { name: 'demo' } });
    assert.deepEqual(tabs, [
      ['home', 'Accueil'], ['discover', 'Découvrir'], ['schedule', 'Planning'], ['anilist', 'En cours'], ['more', 'Plus']
    ]);
  });

  test('sans AniList, l\'onglet s\'appelle « AniList » (il mène à la connexion)', () => {
    const { tabs } = loadMobileNav();
    assert.deepEqual(tabs[3], ['anilist', 'AniList']);
  });

  test('« Historique » passe dans le menu « Plus », AniList n\'y est plus', () => {
    const html = loadMobileNav({ anilistUser: { name: 'demo' } }).openMore();
    assert.match(html, /data-tab="history"[\s\S]*Historique/);
    assert.doesNotMatch(html, /data-tab="anilist"/);
  });
});
