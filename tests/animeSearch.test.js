import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

const read = (p) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

function load({ query = 'Frieren', anilist, detailOpen = false } = {}) {
  const els = {};
  for (const id of ['searchInput', 'searchHeader', 'searchTargetBanner', 'searchFilterBar', 'results', 'homeView', 'searchView', 'animeView']) {
    els[id] = { id, style: { display: 'none' }, dataset: {}, innerHTML: '', value: '' };
  }
  els.searchInput.value = query;
  const calls = [];
  const ctx = vm.createContext({
    document: { getElementById: id => els[id] || null },
    escapeHtml: s => String(s ?? '').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
    posterFallback: () => '', posterOnErrorAttr: () => '', renderSkeletonCards: () => 'SQUELETTE',
    getShowNsfwPreference: () => false, getAnilistToken: () => null,
    FORMAT_LABELS: { TV: 'Série TV' }, LIST_STATUS_LABELS: { CURRENT: '▶ En cours' },
    callAnilistGraphQL: anilist || (async () => ({ Page: { media: [{ id: 7, format: 'TV', seasonYear: 2023, episodes: 28, title: { english: 'Frieren <3' } }] } })),
    AppRouter: {
      isDetailOpen: () => detailOpen,
      searchPath: (q, type, view) => `/search?q=${q}${view ? '&view=' + view : ''}`,
      sync: p => calls.push(['sync', p])
    },
    closeDetailView: () => calls.push(['closeDetail']),
    showHomeScreen: () => calls.push(['home']),
    refreshAnimePageSources: () => calls.push(['refreshAnime']),
    executeSearchForAnime: (q, t) => calls.push(['torrents', q, t]),
    showCatalogSubView: name => {
      for (const [k, id] of [['home', 'homeView'], ['search', 'searchView'], ['anime', 'animeView']]) els[id].style.display = k === name ? 'block' : 'none';
    }
  });
  ctx.window = ctx;
  vm.runInContext('var currentTargetNextEpisode = { nextEp: 5 };' + read('public/js/anime-search.js'), ctx);
  return { ctx, els, calls };
}
const tick = () => new Promise(r => setTimeout(r, 0));

describe('Recherche : fiches anime d’abord', () => {
  test('« Chercher » affiche les fiches sans interroger les torrents', async () => {
    const { ctx, els, calls } = load();
    ctx.handleSearchClick();
    await tick();
    assert.match(els.results.innerHTML, /openAnimePage\(7\)/);
    assert.match(els.results.innerHTML, /Frieren &lt;3/);
    assert.match(els.results.innerHTML, /Série TV · 2023 · 28 ép\./);
    assert.deepEqual(calls, [['sync', '/search?q=Frieren']]);
    assert.equal(ctx.currentTargetNextEpisode, null);
  });

  test('l’onglet Torrents relance la même recherche en vue avancée', async () => {
    const { ctx, calls } = load();
    ctx.handleSearchClick();
    await tick();
    ctx.showSearchView('torrents');
    assert.deepEqual(calls.at(-1), ['torrents', 'Frieren', null]);
  });

  test('aucune fiche ou AniList en panne : les torrents restent proposés', async () => {
    for (const anilist of [async () => ({ Page: { media: [] } }), async () => { throw new Error('503'); }]) {
      const { ctx, els } = load({ anilist });
      ctx.handleSearchClick();
      await tick();
      assert.match(els.results.innerHTML, /showSearchView\('torrents'\)/);
    }
  });

  test('une réponse lente n’écrase pas la recherche suivante', async () => {
    let release;
    const { ctx, els } = load({ anilist: () => new Promise(r => { release = r; }) });
    ctx.handleSearchClick();
    ctx.nextSearchRequest(); // recherche de torrents lancée entre-temps
    els.results.innerHTML = 'TORRENTS';
    release({ Page: { media: [] } });
    await tick();
    assert.equal(els.results.innerHTML, 'TORRENTS');
  });
});

describe('Recherche : changement de langue', () => {
  test('sans effet sur l’accueil, les fiches et le lecteur', async () => {
    const home = load();
    home.ctx.showCatalogSubView('home');
    home.ctx.onSearchTypeChange();
    assert.deepEqual(home.calls, []);

    const sheets = load();
    sheets.ctx.handleSearchClick();
    await tick();
    sheets.ctx.onSearchTypeChange();
    assert.equal(sheets.calls.length, 1);

    const player = load({ detailOpen: true });
    player.ctx.showCatalogSubView('anime');
    player.ctx.onSearchTypeChange();
    assert.deepEqual(player.calls, []);
  });

  test('recharge la fiche anime ou la liste de torrents affichée', () => {
    const { ctx, calls } = load();
    ctx.showCatalogSubView('anime');
    ctx.onSearchTypeChange();
    assert.deepEqual(calls, [['refreshAnime']]);
    ctx.showCatalogSubView('search');
    const target = { nextEp: 3 };
    ctx._lastSearchRoute = '/r';
    ctx._lastTorrentSearch = { title: 'Bleach', target, route: '/r' };
    ctx.onSearchTypeChange();
    assert.deepEqual(calls.at(-1), ['torrents', 'Bleach', target]);
  });
});
