// =========================================================================
// --- MENUS « ⋯ PLUS » (FICHE ÉPISODE ET FICHE ANIME) ---
// =========================================================================
//
// Les menus vivent à la racine de la page (index.html), hors des bannières à
// overflow: hidden : positionnés en fixed sous leur bouton, ou affichés en
// feuille ancrée en bas sur téléphone. Le bouton est recherché à chaque appel,
// car la fiche anime redessine le sien.

function createMoreMenu({ menuId, btnId, onOpen }) {
    const getMenu = () => document.getElementById(menuId);
    const getBtn = () => document.getElementById(btnId);

    function isOpen() {
        const menu = getMenu();
        return !!(menu && !menu.hidden);
    }

    function getItems() {
        const menu = getMenu();
        return menu ? Array.from(menu.querySelectorAll('.detail-more-item')) : [];
    }

    function position() {
        const menu = getMenu();
        const btn = getBtn();
        if (!menu || !btn) return;
        const asSheet = window.matchMedia('(max-width: 680px)').matches;
        menu.classList.toggle('is-sheet', asSheet);
        if (asSheet) {
            menu.style.left = menu.style.top = '';
            return;
        }
        const r = btn.getBoundingClientRect();
        const gap = 6, margin = 8;
        const w = menu.offsetWidth, h = menu.offsetHeight;
        const left = Math.max(margin, Math.min(r.left, window.innerWidth - w - margin));
        let top = r.bottom + gap;
        if (top + h > window.innerHeight - margin) top = Math.max(margin, r.top - h - gap);
        menu.style.left = left + 'px';
        menu.style.top = top + 'px';
    }

    function open() {
        const menu = getMenu();
        const btn = getBtn();
        if (!menu || !btn) return;
        if (onOpen) onOpen(menu);
        menu.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
        position();
        const first = getItems()[0];
        if (first) first.focus({ preventScroll: true });
    }

    function close(restoreFocus = false) {
        const menu = getMenu();
        if (!menu || menu.hidden) return;
        menu.hidden = true;
        const btn = getBtn();
        if (btn) {
            btn.setAttribute('aria-expanded', 'false');
            if (restoreFocus) btn.focus({ preventScroll: true });
        }
    }

    function toggle(event) {
        if (event) event.stopPropagation();
        if (isOpen()) close(true);
        else open();
    }

    function init() {
        const menu = getMenu();
        if (!menu) return;
        // Un choix ferme le menu. En phase de capture, donc avant l'action de l'entrée : le focus est déjà
        // revenu sur le bouton « Plus » si elle ouvre une fenêtre, qui l'y rendra en se fermant.
        menu.addEventListener('click', (e) => {
            if (e.target.closest('.detail-more-item')) close(true);
        }, true);
        // Flèches haut/bas entre les entrées, Tab referme le menu
        menu.addEventListener('keydown', (e) => {
            const items = getItems();
            const idx = items.indexOf(document.activeElement);
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                e.stopPropagation();
                const next = e.key === 'ArrowDown' ? (idx + 1) % items.length : (idx - 1 + items.length) % items.length;
                items[next].focus();
            } else if (e.key === 'Tab') {
                close();
            }
        });
        // Clic à l'extérieur : ferme le menu. En feuille (téléphone), le tap sur le voile ne doit pas
        // déclencher aussi l'élément situé dessous (lecture/pause, lien…) : phase de capture + arrêt.
        document.addEventListener('click', (e) => {
            if (!isOpen()) return;
            if (menu.contains(e.target) || e.target.closest('#' + btnId)) return;
            if (menu.classList.contains('is-sheet')) {
                e.preventDefault();
                e.stopPropagation();
            }
            close();
        }, true);
        window.addEventListener('resize', () => close());
        window.addEventListener('hashchange', () => close()); // retour arrière : la page a changé dessous
        window.addEventListener('scroll', () => {
            if (isOpen() && !menu.classList.contains('is-sheet')) position();
        }, { passive: true });
    }

    init();
    return { isOpen, open, close, toggle };
}

// Fiche épisode : entrées fixes, dans index.html
const detailMoreMenu = createMoreMenu({ menuId: 'detailMoreMenu', btnId: 'detailMoreBtn' });
function isDetailMoreMenuOpen() { return detailMoreMenu.isOpen(); }
function closeDetailMoreMenu(restoreFocus = false) { detailMoreMenu.close(restoreFocus); }
function toggleDetailMoreMenu(event) { detailMoreMenu.toggle(event); }

// Fiche anime : entrées propres à l'anime affiché, dessinées à l'ouverture (anilist/anime-page.js)
const animeMoreMenu = createMoreMenu({
    menuId: 'animeMoreMenu',
    btnId: 'animeMoreBtn',
    onOpen: (menu) => {
        menu.innerHTML = typeof renderAnimeMoreItems === 'function' ? renderAnimeMoreItems() : '';
    }
});
function isAnimeMoreMenuOpen() { return animeMoreMenu.isOpen(); }
function closeAnimeMoreMenu(restoreFocus = false) { animeMoreMenu.close(restoreFocus); }
function toggleAnimeMoreMenu(event) { animeMoreMenu.toggle(event); }
