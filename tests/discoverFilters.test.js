import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

const source = fs.readFileSync(path.join(process.cwd(), 'public/js/anilist/discover.js'), 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));

function loadDiscover({ store = {} } = {}) {
  const calls = [];
  const containers = { homeTabContent: { innerHTML: '' } };
  const ctx = vm.createContext({
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } },
    document: { getElementById: (id) => containers[id] || null, querySelector: () => null },
    window: { addEventListener() {} },
    console: { log() {}, warn() {}, error() {} },
    escapeHtml: (s) => String(s),
    getAnilistToken: () => store.anilist_token ?? null,
    jsArg: (s) => JSON.stringify(s),
    posterOnErrorAttr: () => '',
    renderSkeletonGrid: () => '',
    callAnilistGraphQL: async (query, variables) => {
      calls.push({ query, variables: plain(variables) });
      return { Page: { media: [], pageInfo: {} }, trending: { media: [] }, season: { media: [] } };
    }
  });
  vm.runInContext(source, ctx);
  return { ctx, calls, store, containers };
}

const baseState = { sort: 'popular', genre: 'all', format: 'all', status: 'all', year: 'all', minScore: 0, season: null, hideList: false, search: '' };

describe('Découverte — filtres année, statut, note, ma liste', () => {
  test('année et décennie : bornes de date de début AniList (mois inconnu inclus)', () => {
    const { ctx } = loadDiscover();
    assert.deepEqual(plain(ctx.discoverYearRange('2019')), { greater: 20189999, lesser: 20200000 });
    assert.deepEqual(plain(ctx.discoverYearRange('d1990')), { greater: 19899999, lesser: 20000000 });
    assert.equal(ctx.discoverYearRange('all'), null);
  });

  test('années proposées : de l\'an prochain à 2000, puis par décennie', () => {
    const ids = plain(loadDiscover().ctx.discoverYearOptions(2026).map(o => o.id));
    assert.equal(ids[0], 'all');
    assert.equal(ids[1], '2027');
    assert.equal(ids.at(-4), '2000');
    assert.deepEqual(ids.slice(-3), ['d1990', 'd1980', 'd1970']);
  });

  test('variables AniList : seuls les filtres actifs sont envoyés', () => {
    const { ctx } = loadDiscover();
    const vars = plain(ctx.buildDiscoverFilterVariables({
      ...baseState, format: 'OVA', status: 'FINISHED', year: '2019', minScore: 80, hideList: true
    }));
    assert.deepEqual(vars, {
      formatIn: ['OVA', 'ONA'], status: 'FINISHED',
      startGreater: 20189999, startLesser: 20200000, scoreGreater: 79, onList: false
    });
    assert.deepEqual(plain(ctx.buildDiscoverFilterVariables(baseState)), {});
  });

  test('« Par saison » : l\'année du filtre cède la place à la saison choisie', () => {
    const { ctx } = loadDiscover();
    const vars = plain(ctx.buildDiscoverFilterVariables({
      ...baseState, sort: 'season', year: '2010', season: { season: 'FALL', seasonYear: 2024 }
    }));
    assert.deepEqual(vars, { season: 'FALL', seasonYear: 2024 });
  });

  test('« Masquer ma liste » : seulement avec AniList connecté, bouton absent sinon', () => {
    const off = loadDiscover({ store: { animflix_discover_hide_list: '1' } });
    assert.equal(off.ctx.discoverHidesList(), false);
    assert.doesNotMatch(off.ctx.renderDiscoverExtraFiltersHtml(), /Masquer ma liste/);

    const on = loadDiscover({ store: { animflix_discover_hide_list: '1', anilist_token: 'tok' } });
    assert.equal(on.ctx.discoverHidesList(), true);
    assert.match(on.ctx.renderDiscoverExtraFiltersHtml(), /aria-pressed="true"/);
  });

  test('l\'accueil Découverte applique « Masquer ma liste » et ne reprend pas le cache de l\'autre état', async () => {
    const store = { anilist_token: 'tok' };
    const { ctx, calls } = loadDiscover({ store });
    await ctx.renderDiscoverTabHtml();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].variables.onList, undefined);

    await ctx.renderDiscoverTabHtml(); // cache valide : pas de nouvelle requête
    assert.equal(calls.length, 1);

    ctx.toggleDiscoverHideList();
    await new Promise(r => setImmediate(r));
    assert.equal(calls.length, 2);
    assert.equal(calls[1].variables.onList, false);
    assert.match(calls[1].query, /onList: \$onList/);
  });

  test('un filtre statut / année / note quitte la vue par défaut ; Réinitialiser y revient', () => {
    const { ctx } = loadDiscover();
    assert.equal(ctx.isDiscoverDefaultView(), true);
    ctx.onDiscoverFilterChange('score', '70');
    assert.equal(ctx.isDiscoverDefaultView(), false);
    ctx.resetDiscoverFilters();
    assert.equal(ctx.isDiscoverDefaultView(), true);
  });
});
