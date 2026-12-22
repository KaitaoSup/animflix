// =========================================================================
// --- ANIMFLIX SEARCH & CATALOG (NYAA SEARCH, DETAIL VIEW, PACKS, VLC) ---
// =========================================================================

    function updateVlcLinks(vlcUrl) {
        const detailVlcBtn = document.getElementById('detailVlcBtn');
        if (detailVlcBtn) {
            detailVlcBtn.href = vlcUrl;
            detailVlcBtn.onclick = () => openInVlc(vlcUrl);
        }
        const detailCopyVlcBtn = document.getElementById('detailCopyVlcBtn');
        if (detailCopyVlcBtn) {
            detailCopyVlcBtn.onclick = (e) => {
                if (e) e.preventDefault();
                copyVlcLink(vlcUrl);
            };
        }
        const vlcLink = document.getElementById('vlcLink');
        if (vlcLink) {
            vlcLink.href = vlcUrl;
            vlcLink.onclick = () => openInVlc(vlcUrl);
        }
        const playerCopyVlcBtn = document.getElementById('playerCopyVlcBtn');
        if (playerCopyVlcBtn) {
            playerCopyVlcBtn.onclick = (e) => {
                if (e) e.preventDefault();
                copyVlcLink(vlcUrl);
            };
        }
    }

    // Chargement de la liste des épisodes si le torrent contient plusieurs vidéos (Packs / Batches)
    async function loadPackEpisodes(anime) {
        const packSection = document.getElementById('detailPackEpisodesSection');
        const packCount = document.getElementById('packEpisodesCount');
        const packList = document.getElementById('packEpisodesList');
        if (!packSection || !packList) return;

        packSection.style.display = 'none';
        packList.innerHTML = '';

        try {
            const res = await fetch('/api/torrent/files?magnet=' + encodeURIComponent(anime.lienMagnet));
            const data = await res.json();
            const files = data.files || [];

            // Page quittée (ou autre torrent lancé) pendant le chargement : ne surtout pas relancer la lecture
            if (currentActiveMagnet !== anime.lienMagnet) return;

            if (data.isMultiFile && files.length > 1) {
                window._currentPackFiles = files;
                if (typeof refreshEpisodeNavButtons === 'function') refreshEpisodeNavButtons();
                packCount.innerText = files.length;
                packSection.style.display = 'block';

                // Trouver l'épisode correspondant le mieux à la cible actuelle
                const parsed = getAnimeDetails(anime);
                const targetEp = currentDetectedEpisode || extractEpisodeNumber(anime.episode || parsed.episode, anime.titre);
                // Priorité : fichier explicitement ouvert (fiche anime, reprise, lien), puis épisode demandé, puis détection
                const initialIndex = currentActiveFileIndex;
                let selectedFile = (initialIndex !== 1 && files.find(f => f.id === initialIndex))
                    || (anime.targetEpisode && files.find(f => f.episode === anime.targetEpisode))
                    || files.find(f => f.episode === targetEp)
                    || files[0];
                currentActiveFileIndex = selectedFile.id;
                // Toujours recaler le numéro sur le fichier lu, même s'il est déjà lancé : sinon l'épisode
                // déduit du titre du pack partait dans l'historique et sur AniList
                setCurrentEpisode(selectedFile.episode);
                if (typeof repairPackHistoryEpisodes === 'function') repairPackHistoryEpisodes(anime.lienMagnet, files);

                files.forEach(f => {
                    const btn = document.createElement('button');
                    btn.className = 'btn-pack-ep' + (f.id === currentActiveFileIndex ? ' active' : '');

                    // Vérifier si cet épisode a une progression enregistrée
                    const resumeInfo = (typeof getPlaybackResume === 'function') 
                        ? getPlaybackResume(anime.lienMagnet, f.id, anime.animeName || parsed.animeName, f.episode)
                        : null;
                    const resumeBadge = resumeInfo 
                        ? `<span class="badge-pack-resume" title="Reprendre à ${formatTimestamp(resumeInfo.currentTime)}">⏱️ ${formatTimestamp(resumeInfo.currentTime)}</span>`
                        : '';

                    btn.innerHTML = `<span>▶</span> <span>${escapeHtml(f.label)}</span> ${resumeBadge}`;
                    btn.title = f.name;
                    btn.onclick = () => {
                        document.querySelectorAll('.btn-pack-ep').forEach(b => b.classList.remove('active'));
                        btn.classList.add('active');
                        currentActiveFileIndex = f.id;
                        currentStreamOffset = 0;
                        setCurrentEpisode(f.episode);
                        const newVlcUrl = "http://" + TORR_HOST + ":8090/stream?link=" + encodeURIComponent(anime.lienMagnet) + "&index=" + f.id + "&play";
                        updateVlcLinks(newVlcUrl);
                        showToast(`🎬 Lecture : ${f.label}`);
                        if (typeof checkAndShowResumeBanner === 'function') {
                            checkAndShowResumeBanner(anime.lienMagnet, f.id, anime);
                        }
                        startStreamingInPlayer(anime.lienMagnet, anime.titre, newVlcUrl, f.id, 0);
                        if (typeof AppRouter !== 'undefined') AppRouter.sync(AppRouter.watchPath(anime.lienMagnet, f.id), { replace: true });
                    };
                    packList.appendChild(btn);
                });

                // Si le fichier retenu n'est pas celui déjà lancé, basculer immédiatement le lecteur dessus
                if (selectedFile.id !== initialIndex) {
                    if (typeof AppRouter !== 'undefined') AppRouter.sync(AppRouter.watchPath(anime.lienMagnet, selectedFile.id), { replace: true });
                    const matchedVlcUrl = "http://" + TORR_HOST + ":8090/stream?link=" + encodeURIComponent(anime.lienMagnet) + "&index=" + selectedFile.id + "&play";
                    updateVlcLinks(matchedVlcUrl);
                    if (typeof checkAndShowResumeBanner === 'function') {
                        checkAndShowResumeBanner(anime.lienMagnet, selectedFile.id, anime);
                    }
                    startStreamingInPlayer(anime.lienMagnet, anime.titre, matchedVlcUrl, selectedFile.id, 0);
                } else if (selectedFile.episode && selectedFile.episode !== targetEp) {
                    // Déjà lancé avec un numéro supposé : AniSkip et la reprise dépendent du bon épisode
                    if (typeof checkAniSkipForCurrentEpisode === 'function') checkAniSkipForCurrentEpisode();
                    if (!currentStreamOffset && typeof checkAndShowResumeBanner === 'function') {
                        checkAndShowResumeBanner(anime.lienMagnet, selectedFile.id, anime);
                    }
                }
            }
        } catch (e) {
            console.warn("Erreur chargement des épisodes du pack:", e);
        }
    }

    // --- NAVIGATION ET REDIRECTION VERS LA PAGE DE DÉTAIL ---
    function openAnimeDetail(anime, initialFileIndex = 1, initialSeek = 0) {
        if (typeof resetSubtitlesState === 'function') {
            resetSubtitlesState();
        }
        currentAnimeItem = anime;
        currentActiveFileIndex = initialFileIndex || 1;
        window._currentPackFiles = null; // fichiers du torrent précédent (rechargés par loadPackEpisodes)
        currentActiveAudioIndex = null;
        currentStreamOffset = initialSeek || 0;

        // Bascule des vues
        document.getElementById('catalogView').style.display = 'none';
        const detailView = document.getElementById('detailView');
        detailView.style.display = 'block';
        window.scrollTo({ top: 0, behavior: 'smooth' });

        // Mise à jour de l'URL (#/watch/<hash>/<fichier>) : remplace l'entrée si on enchaîne depuis un autre épisode
        if (typeof AppRouter !== 'undefined') {
            AppRouter.rememberTorrent(anime);
            const watchPath = AppRouter.watchPath(anime.lienMagnet, currentActiveFileIndex);
            if (watchPath) AppRouter.sync(watchPath, { replace: AppRouter.currentPath().startsWith('/watch/') });
        }

        // Extraction et assignation des métadonnées
        const parsed = getAnimeDetails(anime);
        const animeName = anime.animeName || parsed.animeName || anime.cleanTitle || 'Anime';
        const season = anime.season || parsed.season || 'Saison 1';
        const episode = anime.episode || parsed.episode || 'Épisode 1';
        const resolution = anime.resolution || parsed.resolution || '1080p Full HD';
        const audioLang = anime.audioLang || parsed.audioLang || 'VOSTFR';
        const posterSrc = anime.poster || posterFallback(animeName);

        // Mise à jour du fil d'Ariane
        document.getElementById('detailBreadcrumb').innerText = `Animflix > ${animeName} > ${season} > ${episode}`;

        // Remplissage des éléments de la page de détail
        document.getElementById('detailAnimeName').innerText = animeName;
        document.getElementById('detailSeasonBadge').innerText = '🏷️ ' + season;
        document.getElementById('detailEpisodeBadge').innerText = '🎬 ' + episode;
        document.getElementById('detailAudioBadge').innerText = '🎧 ' + audioLang;
        document.getElementById('detailQualityBadge').innerText = '📺 ' + resolution;
        document.getElementById('detailRatingBadge').innerText = '⭐ ' + (anime.rating || 'N/A') + ' / 10';
        document.getElementById('detailSize').innerText = anime.taille || 'N/A';
        document.getElementById('detailSeeders').innerText = (anime.seeders || 0) + ' seeders actifs';
        document.getElementById('detailRawTitle').innerText = anime.titre;

        const posterImg = document.getElementById('detailPosterImg');
        posterImg.src = posterSrc;
        posterImg.onerror = function() {
            this.onerror = null;
            this.src = posterFallback(animeName);
        };

        // Configuration initiale des liens VLC et Magnet
        const vlcUrl = "http://" + TORR_HOST + ":8090/stream?link=" + encodeURIComponent(anime.lienMagnet) + "&index=" + currentActiveFileIndex + "&play";
        updateVlcLinks(vlcUrl);

        const detailMagnetBtn = document.getElementById('detailMagnetBtn');
        if (detailMagnetBtn) {
            detailMagnetBtn.href = anime.lienMagnet;
            detailMagnetBtn.onclick = () => {
                copyToClipboard(anime.lienMagnet);
                showToast("🧲 Ouverture du torrent & lien copié !");
            };
        }
        const detailCopyMagnetBtn = document.getElementById('detailCopyMagnetBtn');
        if (detailCopyMagnetBtn) {
            detailCopyMagnetBtn.onclick = (e) => {
                if (e) e.preventDefault();
                copyToClipboard(anime.lienMagnet);
                showToast("📋 Lien Magnet copié dans le presse-papier !");
            };
        }

        // Synchronisation de l'état favori
        if (typeof updateFavoriteButtonState === 'function' && typeof isAnimeFavorite === 'function') {
            updateFavoriteButtonState(isAnimeFavorite(animeName));
        }

        // Synchronisation du mode de lecture de la fiche
        const streamModeSelect = document.getElementById('detailStreamMode');
        if (streamModeSelect) {
            streamModeSelect.value = getCurrentStreamMode();
        }

        // Synchronisation du suivi de progression AniList
        syncAnilistForDetail(anime);

        // Vérification de reprise de lecture si pas de seek forcé
        if (initialSeek === 0 && typeof checkAndShowResumeBanner === 'function') {
            checkAndShowResumeBanner(anime.lienMagnet, currentActiveFileIndex, anime);
        } else if (initialSeek > 0) {
            const detailResumeBtn = document.getElementById('detailResumeBtn');
            if (detailResumeBtn) detailResumeBtn.style.display = 'none';
        }

        // Lancement immédiat de la vidéo
        startStreamingInPlayer(anime.lienMagnet, anime.titre, vlcUrl, currentActiveFileIndex, initialSeek);

        // Analyse des fichiers du pack en arrière-plan pour afficher les épisodes disponibles
        loadPackEpisodes(anime);
    }

    /**
     * Ferme le lecteur. navigate=false quand l'appelant fixe lui-même l'URL suivante
     * (recherche, logo, enchaînement d'épisode, routeur) ; sinon on revient à la page précédente.
     */
    function closeDetailView(opts = {}) {
        const navigate = opts.navigate !== false;
        const detailViewEl = document.getElementById('detailView');
        if (!detailViewEl || detailViewEl.style.display === 'none') {
            if (navigate && typeof AppRouter !== 'undefined') AppRouter.leaveWatch();
            return;
        }
        if (typeof savePlaybackProgress === 'function') {
            savePlaybackProgress(true);
        }
        if (typeof dismissPlayerRatingPrompt === 'function') dismissPlayerRatingPrompt();
        if (typeof clearSourceStallReport === 'function') clearSourceStallReport();
        if (typeof dismissResumeBanner === 'function') {
            dismissResumeBanner(false);
        }
        const detailResumeBtn = document.getElementById('detailResumeBtn');
        if (detailResumeBtn) detailResumeBtn.style.display = 'none';
        closeDetailMoreMenu();

        if (streamTimeout) clearTimeout(streamTimeout);
        if (currentSubAbort) currentSubAbort.abort();
        
        const menu = document.getElementById('subStyleMenu');
        if (menu) menu.style.display = 'none';

        // Plus aucune session de lecture : invalide toutes les relances asynchrones encore en vol
        // (bascule Direct -> HLS sur erreur, nouvel essai serveur saturé, reprise HLS expirée…)
        currentPlaySessionId = null;
        if (typeof seekDebounceTimeout !== 'undefined' && seekDebounceTimeout) {
            clearTimeout(seekDebounceTimeout);
            seekDebounceTimeout = null;
        }
        if (typeof audioSyncDebounceTimeout !== 'undefined' && audioSyncDebounceTimeout) {
            clearTimeout(audioSyncDebounceTimeout);
            audioSyncDebounceTimeout = null;
        }
        if (typeof resetStreamCapacityRetry === 'function') resetStreamCapacityRetry();

        const video = document.getElementById('videoPlayer');
        // Détacher les gestionnaires de l'épisode AVANT de vider la source : `video.src = ""` déclenche
        // un événement `error`, que l'ancien onerror prenait pour un codec non supporté et qui relançait
        // l'épisode en HLS… en arrière-plan, sur la page d'accueil.
        video.onerror = null;
        video.oncanplay = null;
        video.onplaying = null;
        video.onwaiting = null;
        if (typeof destroyCurrentHlsInstance === 'function') {
            destroyCurrentHlsInstance(true);
        }
        video.pause();
        // Vider la source sans déclencher d'erreur et libérer réellement le flux
        video.removeAttribute('src');
        video.load();
        for (let i = 0; i < video.textTracks.length; i++) {
            video.textTracks[i].mode = 'disabled';
        }
        currentTextTrack = null;
        if (typeof resetSubtitlesState === 'function') {
            resetSubtitlesState();
        }

        // Purge automatique du torrent quitté dans TorrServer et arrêt du monitoring P2P
        if (typeof stopTorrServerP2pPolling === 'function') {
            stopTorrServerP2pPolling();
        }
        if (currentActiveMagnet) {
            // clientId : le serveur garde le torrent si un autre appareil le regarde encore
            const dropClientId = typeof getOrCreateClientId === 'function' ? getOrCreateClientId() : '';
            fetch('/api/torrserver/drop?magnet=' + encodeURIComponent(currentActiveMagnet) + '&clientId=' + encodeURIComponent(dropClientId),
                { method: 'POST', credentials: 'include' }).catch(() => {});
        }

        if (typeof resetMediaSession === 'function') {
            resetMediaSession();
        }

        currentActiveMagnet = null;
        currentActiveFileIndex = 1;
        currentActiveAudioIndex = null;
        currentManualAudioOffset = 0.0;
        if (typeof updateAudioSyncDisplay === 'function') updateAudioSyncDisplay();
        if (typeof resetSubtitleSync === 'function') resetSubtitleSync();
        currentStreamOffset = 0;
        currentTotalDuration = 1440;
        const curLabel = document.getElementById('playerDisplayCurrent');
        const totalLabel = document.getElementById('playerDisplayTotal');
        const prog = document.getElementById('playerScrubberProgress');
        const buf = document.getElementById('playerScrubberBuffered');
        const markers = document.getElementById('playerScrubberMarkers');
        if (curLabel) curLabel.textContent = "00:00";
        if (totalLabel) totalLabel.textContent = "--:--";
        if (prog) prog.style.width = "0%";
        if (buf) buf.style.width = "0%";
        if (markers) markers.innerHTML = "";
        currentAnimeItem = null;
        currentAnilistMedia = null;
        hasAutoTrackedCurrentEpisode = false;
        window._currentPackFiles = null;

        if (typeof dismissNextEpisodeCountdown === 'function') dismissNextEpisodeCountdown();
        const aniSkipBtn = document.getElementById('aniSkipOverlayBtn');
        if (aniSkipBtn) aniSkipBtn.style.display = 'none';
        const nextEpOverlay = document.getElementById('playerNextEpOverlay');
        if (nextEpOverlay) nextEpOverlay.style.display = 'none';

        const packSection = document.getElementById('detailPackEpisodesSection');
        if (packSection) packSection.style.display = 'none';

        document.getElementById('detailView').style.display = 'none';
        document.getElementById('catalogView').style.display = 'block';

        // Rafraîchit la vue d'origine (progression d'historique, épisodes vus)
        const subView = (typeof AppRouter !== 'undefined') ? AppRouter.catalogSubView() : 'search';
        const query = document.getElementById('searchInput')?.value.trim();
        if (subView === 'anime' && window._currentAnimePageId && typeof openAnimePage === 'function') {
            openAnimePage(window._currentAnimePageId, { syncUrl: false });
        } else if (subView === 'home' || !query) {
            showHomeScreen({ syncUrl: false });
        }

        if (navigate && typeof AppRouter !== 'undefined') AppRouter.leaveWatch();
    }

    function scrollToPlayer() {
        const playerArea = document.getElementById('detailPlayerArea');
        if (playerArea) {
            playerArea.scrollIntoView({ behavior: 'smooth' });
        }
    }

    // --- MENU « PLUS » DE LA FICHE ÉPISODE ---
    // Le menu vit hors de .detail-hero (overflow: hidden) et de .detail-actions (défilante sur mobile) :
    // il est positionné en fixed sous le bouton, ou affiché en feuille ancrée en bas sur téléphone.

    function isDetailMoreMenuOpen() {
        const menu = document.getElementById('detailMoreMenu');
        return !!(menu && !menu.hidden);
    }

    function getDetailMoreItems() {
        const menu = document.getElementById('detailMoreMenu');
        return menu ? Array.from(menu.querySelectorAll('.detail-more-item')) : [];
    }

    function positionDetailMoreMenu() {
        const menu = document.getElementById('detailMoreMenu');
        const btn = document.getElementById('detailMoreBtn');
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

    function openDetailMoreMenu() {
        const menu = document.getElementById('detailMoreMenu');
        const btn = document.getElementById('detailMoreBtn');
        if (!menu || !btn) return;
        menu.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
        positionDetailMoreMenu();
        const first = getDetailMoreItems()[0];
        if (first) first.focus({ preventScroll: true });
    }

    function closeDetailMoreMenu(restoreFocus = false) {
        const menu = document.getElementById('detailMoreMenu');
        const btn = document.getElementById('detailMoreBtn');
        if (!menu || menu.hidden) return;
        menu.hidden = true;
        if (btn) {
            btn.setAttribute('aria-expanded', 'false');
            if (restoreFocus) btn.focus({ preventScroll: true });
        }
    }

    function toggleDetailMoreMenu(event) {
        if (event) event.stopPropagation();
        if (isDetailMoreMenuOpen()) closeDetailMoreMenu(true);
        else openDetailMoreMenu();
    }

    (function initDetailMoreMenu() {
        const menu = document.getElementById('detailMoreMenu');
        if (!menu) return;
        // Un choix ferme le menu (après l'exécution de son propre onclick)
        menu.addEventListener('click', (e) => {
            if (e.target.closest('.detail-more-item')) closeDetailMoreMenu();
        });
        // Flèches haut/bas entre les entrées, Tab referme le menu
        menu.addEventListener('keydown', (e) => {
            const items = getDetailMoreItems();
            const idx = items.indexOf(document.activeElement);
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                e.stopPropagation();
                const next = e.key === 'ArrowDown' ? (idx + 1) % items.length : (idx - 1 + items.length) % items.length;
                items[next].focus();
            } else if (e.key === 'Tab') {
                closeDetailMoreMenu();
            }
        });
        // Clic à l'extérieur : ferme le menu. En feuille (téléphone), le tap sur le voile ne doit pas
        // déclencher aussi l'élément situé dessous (lecture/pause, lien…) : phase de capture + arrêt.
        document.addEventListener('click', (e) => {
            if (!isDetailMoreMenuOpen()) return;
            if (menu.contains(e.target) || e.target.closest('#detailMoreBtn')) return;
            if (menu.classList.contains('is-sheet')) {
                e.preventDefault();
                e.stopPropagation();
            }
            closeDetailMoreMenu();
        }, true);
        window.addEventListener('resize', () => closeDetailMoreMenu());
        window.addEventListener('scroll', () => {
            if (isDetailMoreMenuOpen() && !menu.classList.contains('is-sheet')) positionDetailMoreMenu();
        }, { passive: true });
    })();

    function onDetailStreamModeChange() {
        if (!currentAnimeItem) return;
        const newMode = document.getElementById('detailStreamMode').value;
        setSessionStreamMode(newMode);
        const video = document.getElementById('videoPlayer');
        const curPos = Math.max(0, Math.round(currentStreamOffset + (video?.currentTime || 0)));
        const vlcUrl = "http://" + TORR_HOST + ":8090/stream?link=" + encodeURIComponent(currentAnimeItem.lienMagnet) + "&index=" + currentActiveFileIndex + "&play";
        startStreamingInPlayer(currentAnimeItem.lienMagnet, currentAnimeItem.titre, vlcUrl, currentActiveFileIndex, curPos);
        const modeLabel = newMode === 'direct' ? '⚡ Direct (0% CPU)' : (newMode === 'hls' ? '📡 HLS Adaptatif (.m3u8)' : '🔄 Transcodage H.264');
        showToast("Mode de lecture mis à jour : " + modeLabel);
    }

    function handleSearchClick() {
        // Si l'utilisateur est sur la page de détail, revenir au catalogue pour afficher les nouveaux résultats
        const detailView = document.getElementById('detailView');
        if (detailView && detailView.style.display === 'block') {
            closeDetailView({ navigate: false });
        }
        const query = document.getElementById('searchInput').value.trim();
        if (!query) {
            // Changement de langue depuis la barre du haut sur une fiche anime : on recharge ses sources
            const animeView = document.getElementById('animeView');
            if (animeView && animeView.style.display !== 'none' && typeof refreshAnimePageSources === 'function') {
                refreshAnimePageSources();
                return;
            }
            showHomeScreen();
            return;
        }
        if (currentTargetNextEpisode && (
            (currentTargetNextEpisode.animeName && currentTargetNextEpisode.animeName.toLowerCase().includes(query.toLowerCase())) ||
            (currentTargetNextEpisode.english && currentTargetNextEpisode.english.toLowerCase().includes(query.toLowerCase())) ||
            (currentTargetNextEpisode.romaji && currentTargetNextEpisode.romaji.toLowerCase().includes(query.toLowerCase())) ||
            (currentTargetNextEpisode.userPreferred && currentTargetNextEpisode.userPreferred.toLowerCase().includes(query.toLowerCase())) ||
            (currentTargetNextEpisode.searchTitle && currentTargetNextEpisode.searchTitle.toLowerCase().includes(query.toLowerCase()))
        )) {
            executeSearchForAnime(query, currentTargetNextEpisode);
        } else {
            currentTargetNextEpisode = null;
            executeSearchForAnime(query, null);
        }
    }

    // Le bouton précédent du navigateur est géré par le routeur (router.js)

    // --- RECHERCHE SUR NYAA & CIBLAGE D'ÉPISODE ---
    async function searchNyaa() {
        const query = document.getElementById('searchInput').value.trim();
        if (!query) {
            showHomeScreen();
            return;
        }
        if (currentTargetNextEpisode && !(
            (currentTargetNextEpisode.animeName && currentTargetNextEpisode.animeName.toLowerCase().includes(query.toLowerCase())) ||
            (currentTargetNextEpisode.english && currentTargetNextEpisode.english.toLowerCase().includes(query.toLowerCase())) ||
            (currentTargetNextEpisode.romaji && currentTargetNextEpisode.romaji.toLowerCase().includes(query.toLowerCase())) ||
            (currentTargetNextEpisode.userPreferred && currentTargetNextEpisode.userPreferred.toLowerCase().includes(query.toLowerCase())) ||
            (currentTargetNextEpisode.searchTitle && currentTargetNextEpisode.searchTitle.toLowerCase().includes(query.toLowerCase()))
        )) {
            currentTargetNextEpisode = null;
        }
        executeSearchForAnime(query, currentTargetNextEpisode);
    }

    function playTargetEpisodeDirectly() {
        if (window._currentExactMatchTorrent) {
            openAnimeDetail(window._currentExactMatchTorrent);
        }
    }

    // État global pour la recherche, le filtrage et le tri
    window._currentRawTorrents = [];
    window._currentSearchTargetInfo = null;
    window._currentSearchFilter = 'all';
    window._currentSearchSort = 'seeders';

    function parseSizeToBytes(str) {
        if (!str || typeof str !== 'string') return 0;
        const match = str.trim().match(/^([\d.,]+)\s*([a-zA-Z]+)?$/);
        if (!match) return 0;
        const val = parseFloat(match[1].replace(',', '.'));
        if (isNaN(val)) return 0;
        const unit = (match[2] || '').toLowerCase();
        if (unit.startsWith('t')) return val * 1024 * 1024 * 1024 * 1024;
        if (unit.startsWith('g')) return val * 1024 * 1024 * 1024;
        if (unit.startsWith('m')) return val * 1024 * 1024;
        if (unit.startsWith('k')) return val * 1024;
        return val;
    }

    function isTorrentPack(t) {
        if (!t) return false;
        const epStr = (t.episode || '').toLowerCase();
        const titleStr = (t.titre || '').toLowerCase();
        return /integrale|intégrale|pack|batch|saison complète|complete/i.test(epStr) ||
               /integrale|intégrale|pack|batch|complete|s\d+[-+]s\d+/i.test(titleStr) ||
               /épisodes?\s*0*(\d+)\s*[-~]\s*0*(\d+)/i.test(epStr) ||
               /\b(?:e|ep|épisode|episode)\s*0*(\d+)\s*[-~]\s*0*(\d+)\b/i.test(titleStr) ||
               /\bs\d{1,2}\s*e0*(\d+)\s*[-~]\s*e?0*(\d+)\b/i.test(titleStr); // « S02E01-13 »
    }

    function setSearchFilter(filterType) {
        window._currentSearchFilter = filterType;
        document.querySelectorAll('#searchFilterBar .filter-chip').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.filter === filterType);
        });
        renderFilteredSortedResults();
    }

    function onSearchSortChange(sortType) {
        window._currentSearchSort = sortType;
        renderFilteredSortedResults();
    }

    function renderFilteredSortedResults() {
        const resultsDiv = document.getElementById('results');
        const countEl = document.getElementById('searchResultsCount');
        if (!resultsDiv) return;

        const torrents = window._currentRawTorrents || [];
        const targetInfo = window._currentSearchTargetInfo;
        const nextEp = targetInfo ? targetInfo.nextEp : null;
        const activeFilter = window._currentSearchFilter || 'all';
        const activeSort = window._currentSearchSort || 'seeders';

        // 1. Filtrage
        const filtered = torrents.filter(t => {
            if (activeFilter === 'all') return true;
            if (activeFilter === '1080p') {
                return (t.resolution && t.resolution.includes('1080')) || /1080p|1080i/i.test(t.titre || '');
            }
            if (activeFilter === '720p') {
                return (t.resolution && t.resolution.includes('720')) || /720p/i.test(t.titre || '');
            }
            if (activeFilter === 'pack') {
                return isTorrentPack(t);
            }
            return true;
        });

        if (countEl) {
            countEl.textContent = `${filtered.length} torrent${filtered.length > 1 ? 's' : ''}`;
        }

        if (filtered.length === 0) {
            resultsDiv.innerHTML = `
                <div class="empty-state" style="grid-column: 1 / -1;">
                    Aucun torrent ne correspond au filtre sélectionné (<b>${escapeHtml(activeFilter)}</b>).<br>
                    <div style="margin-top: 15px;">
                        <button class="btn-secondary" onclick="setSearchFilter('all')">Réinitialiser les filtres (Afficher tous)</button>
                    </div>
                </div>
            `;
            return;
        }

        // 2. Classification & MatchType
        const mappedTorrents = filtered.map(t => {
            let matchType = null;
            if (nextEp) {
                const epNum = extractEpisodeNumber(t.episode, t.titre);
                if (epNum === nextEp) {
                    matchType = 'exact';
                } else {
                    const rangeMatch = (t.episode || '').match(/Épisodes?\s*0*(\d+)\s*[-~]\s*0*(\d+)/i) ||
                                       (t.titre || '').match(/\bS\d{1,2}\s*E0*(\d+)\s*[-~]\s*E?0*(\d+)\b/i) ||
                                       (t.titre || '').match(/\b(?:E|EP|Épisode|Episode)\s*0*(\d+)\s*[-~]\s*0*(\d+)\b/i);
                    if (rangeMatch) {
                        const start = parseInt(rangeMatch[1], 10);
                        const end = parseInt(rangeMatch[2], 10);
                        if (nextEp >= start && nextEp <= end) matchType = 'pack';
                    } else if (isTorrentPack(t)) {
                        matchType = 'batch';
                    }
                }
            }
            return { torrent: t, matchType };
        });

        // 3. Tri
        const releasePrefs = getReleasePrefs();
        mappedTorrents.sort((a, b) => {
            if (activeSort === 'preferred') {
                // L'épisode visé passe d'abord, puis l'ordre des préférences de release
                if (nextEp && (a.matchType === 'exact') !== (b.matchType === 'exact')) {
                    return a.matchType === 'exact' ? -1 : 1;
                }
                return compareByReleasePrefs(a.torrent, b.torrent, releasePrefs);
            }
            if (activeSort === 'size_desc') {
                return parseSizeToBytes(b.torrent.taille) - parseSizeToBytes(a.torrent.taille);
            }
            if (activeSort === 'size_asc') {
                return parseSizeToBytes(a.torrent.taille) - parseSizeToBytes(b.torrent.taille);
            }
            if (activeSort === 'relevance' && nextEp) {
                const rank = (m) => (m === 'exact' ? 3 : (m === 'pack' || m === 'batch' ? 2 : 1));
                const rankDiff = rank(b.matchType) - rank(a.matchType);
                if (rankDiff !== 0) return rankDiff;
                if (!!a.torrent.reported !== !!b.torrent.reported) return a.torrent.reported ? 1 : -1;
                return (b.torrent.seeders || 0) - (a.torrent.seeders || 0);
            }
            // Par défaut: seeders desc
            if (nextEp && (a.matchType === 'exact' || b.matchType === 'exact')) {
                if (a.matchType === 'exact' && b.matchType !== 'exact') return -1;
                if (b.matchType === 'exact' && a.matchType !== 'exact') return 1;
            }
            if (!!a.torrent.reported !== !!b.torrent.reported) return a.torrent.reported ? 1 : -1;
            return (b.torrent.seeders || 0) - (a.torrent.seeders || 0);
        });

        let exactMatchTorrent = null;
        const firstExact = mappedTorrents.find(m => m.matchType === 'exact');
        if (firstExact) exactMatchTorrent = targetInfo?.coverImage ? { ...firstExact.torrent, poster: targetInfo.coverImage } : firstExact.torrent;

        // Mise à jour de la bannière directe si présente
        const directActionContainer = document.getElementById('targetEpDirectAction');
        if (directActionContainer) {
            if (exactMatchTorrent) {
                window._currentExactMatchTorrent = exactMatchTorrent;
                directActionContainer.innerHTML = `
                    <button class="btn-play-target-direct" onclick="playTargetEpisodeDirectly()">
                        ▶ Lancer l'Épisode ${nextEp} direct
                    </button>
                `;
            } else {
                directActionContainer.innerHTML = '';
            }
        }

        // 4. Rendu DOM
        resultsDiv.innerHTML = '';
        mappedTorrents.forEach(({ torrent: raw, matchType }) => {
            // Recherche lancée depuis une fiche AniList : son affiche plutôt que celle trouvée d'après le nom
            // du torrent (TMDB, sans numéro de saison : la saison 2 recevait l'affiche de la saison 1)
            const t = targetInfo?.coverImage ? { ...raw, poster: targetInfo.coverImage } : raw;
            const parsed = getAnimeDetails(t);
            const animeName = t.animeName || parsed.animeName || t.cleanTitle || 'Anime';
            const season = t.season || parsed.season || 'Saison 1';
            const episode = t.episode || parsed.episode || 'Épisode 1';
            const resolution = (t.resolution || parsed.resolution || '1080p').split(' ')[0];
            const audioLang = t.audioLang || parsed.audioLang || 'VOSTFR';
            const posterSrc = t.poster || posterFallback(animeName);

            const isTargetMatch = matchType === 'exact';
            const isPackMatch = matchType === 'pack' || matchType === 'batch';
            const isPreferredGroup = releaseGroupRank(t, releasePrefs) !== -1;

            const card = document.createElement('div');
            card.className = 'card' + (isTargetMatch ? ' card-target-highlight' : '');
            
            let highlightBadgeHtml = '';
            if (isTargetMatch) {
                highlightBadgeHtml = `<span class="badge-tag-mini badge-target-direct-match">⭐ ÉPISODE ${nextEp}</span>`;
            } else if (isPackMatch) {
                highlightBadgeHtml = `<span class="badge-tag-mini badge-target-pack-match">📦 PACK (ÉP. ${nextEp})</span>`;
            }

            card.innerHTML = `
                <div class="card-img-wrap">
                    <img src="${escapeHtml(posterSrc)}" loading="lazy" alt="${escapeHtml(animeName)}" ${posterOnErrorAttr(animeName)}>
                    <div class="card-overlay-hover">
                        <span class="btn-play-hover" style="${isTargetMatch ? 'background:var(--accent-green);color:#000;font-weight:800;' : ''}">
                            ▶ ${isTargetMatch ? `Regarder l'Épisode ${nextEp}` : 'Voir la fiche & Regarder'}
                        </span>
                    </div>
                    <div class="card-badges-top">
                        <div style="display:flex; gap:4px; flex-wrap:wrap;">
                            <span class="badge-tag-mini">${escapeHtml(resolution)}</span>
                            <span class="badge-tag-mini badge-tag-audio">${audioLang.includes('MULTI') ? 'MULTI' : (audioLang.includes('VF') ? 'VF' : 'VOSTFR')}</span>
                            ${isPreferredGroup ? `<span class="badge-tag-mini badge-tag-preferred" title="Groupe de release préféré">💜 ${escapeHtml(extractReleaseGroup(t.titre))}</span>` : ''}
                            ${t.reported ? `<span class="badge-tag-mini badge-tag-reported" title="Signalée par ${Number(t.reported.fails) || 1} lecteur(s) : ${escapeHtml(t.reported.reasonLabel || 'ne fonctionne pas')}. Passe après les autres dans le choix automatique.">⚠️ ${escapeHtml(t.reported.reasonLabel || 'Signalée')}</span>` : ''}
                            ${t.source && t.source !== 'nyaa' ? `<span class="badge-tag-mini badge-tag-source" title="Source: ${escapeHtml(t.source)}">🌐 ${escapeHtml(t.source === 'tokyotosho' ? 'TokyoTosho' : 'Torznab')}</span>` : ''}
                        </div>
                        ${highlightBadgeHtml}
                    </div>
                </div>
                <div class="card-info">
                    <span class="card-title" title="${escapeHtml(t.titre)}">${escapeHtml(animeName)}</span>
                    <div class="card-ep-season">
                        <span class="card-season-pill">${escapeHtml(season)}</span>
                        <span class="card-episode-pill" style="${isTargetMatch ? 'background:rgba(70,211,105,0.2);color:#5eff88;border-color:rgba(70,211,105,0.5);font-weight:bold;' : ''}">
                            ${escapeHtml(episode)}
                        </span>
                    </div>
                    <div class="stats">
                        <span class="badge-rating">⭐ ${escapeHtml(t.rating || 'N/A')}</span>
                        <span>${escapeHtml(t.taille)}</span>
                        <span class="seeders">🌱 ${escapeHtml(t.seeders)}</span>
                    </div>
                </div>
            `;

            card.onclick = () => openAnimeDetail(t);
            card.tabIndex = 0;
            card.setAttribute('role', 'button');
            card.setAttribute('aria-label', `${animeName}, ${episode}, ${resolution}, ${t.seeders || 0} seeders`);
            card.onkeydown = (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openAnimeDetail(t);
                }
            };
            resultsDiv.appendChild(card);
        });
    }

    /**
     * Torrent retenu pour l'épisode `nextEp` : celui du groupe préféré s'il y a des préférences de release,
     * sinon le premier résultat Nyaa. Même choix pour le préchargement et pour l'enchaînement automatique.
     */
    function pickNextEpisodeTorrent(torrents, nextEp) {
        const candidates = (torrents || []).filter(t => extractEpisodeNumber(t.episode, t.titre) === nextEp);
        const releasePrefs = getReleasePrefs();
        if (hasReleasePrefs(releasePrefs)) candidates.sort((a, b) => compareByReleasePrefs(a, b, releasePrefs));
        // Sources signalées (ne démarrent pas / illisibles) en dernier ; l'ordre Nyaa est gardé sinon
        else candidates.sort((a, b) => (a.reported ? 1 : 0) - (b.reported ? 1 : 0));
        return candidates[0] || null;
    }

    // Recherche Nyaa de l'épisode suivant sans toucher à l'affichage (préchargement pendant la lecture)
    async function searchNextEpisodeTorrent(animeName, nextEp) {
        const type = document.getElementById('searchType')?.value || 'vostfr';
        const res = await fetch('/api/search?q=' + encodeURIComponent(animeName) + '&type=' + type);
        if (!res.ok) return null;
        return pickNextEpisodeTorrent(await res.json(), nextEp);
    }

    async function executeSearchForAnime(searchTitle, targetInfo = null) {
        const homeView = document.getElementById('homeView');
        const searchView = document.getElementById('searchView');
        const targetBanner = document.getElementById('searchTargetBanner');
        const filterBar = document.getElementById('searchFilterBar');
        const resultsDiv = document.getElementById('results');

        const isAutoPlay = !!(targetInfo && targetInfo.autoPlayDirect);
        const detailOpen = typeof AppRouter !== 'undefined' && AppRouter.isDetailOpen();
        if (typeof showCatalogSubView === 'function' && !detailOpen) {
            showCatalogSubView('search');
        } else {
            if (homeView) homeView.style.display = 'none';
            if (searchView) searchView.style.display = 'block';
            const animeView = document.getElementById('animeView');
            if (animeView) animeView.style.display = 'none';
        }
        if (filterBar) filterBar.style.display = 'none';

        const type = document.getElementById('searchType')?.value || 'vostfr';
        const nextEp = targetInfo ? targetInfo.nextEp : null;
        const animeDisplayName = targetInfo ? targetInfo.animeName : searchTitle;

        // URL de la recherche (pas pendant un enchaînement automatique : l'URL suivante sera celle du lecteur)
        const routeKey = (typeof AppRouter !== 'undefined') ? AppRouter.searchPath(searchTitle, type) : null;
        window._lastSearchRoute = routeKey;
        window._renderedSearchRoute = null;
        const syncSearchUrl = () => {
            if (routeKey && typeof AppRouter !== 'undefined' && !AppRouter.isDetailOpen()) AppRouter.sync(routeKey);
        };
        if (!isAutoPlay) syncSearchUrl();

        // Recherche libre : propose aussi les fiches AniList correspondantes
        const matchesBox = document.getElementById('searchAnimeMatches');
        if (!targetInfo && typeof renderSearchAnimeMatches === 'function') {
            renderSearchAnimeMatches(searchTitle);
        } else if (matchesBox) {
            matchesBox.style.display = 'none';
            matchesBox.innerHTML = '';
        }

        // Mise à jour de la bannière de ciblage
        if (targetInfo && targetBanner) {
            targetBanner.style.display = 'block';
            if (targetInfo.isNextEpUnreleased) {
                targetBanner.innerHTML = `
                    <div class="next-ep-target-banner" style="border-left-color: #f59e0b;">
                        <div class="next-ep-banner-left">
                            <button class="btn-back-watching" onclick="showHomeScreen()" title="Revenir aux animes en cours">
                                ← Mes animes en cours
                            </button>
                            <div class="next-ep-banner-info">
                                <div class="next-ep-banner-anime">🍿 ${escapeHtml(animeDisplayName)}</div>
                                <div class="next-ep-banner-subtitle">
                                    ⏳ Épisode <b>${nextEp}</b> pas encore sorti (diffusion dans : 
                                    <span class="next-ep-badge-highlight" style="background:rgba(245,158,11,0.2);border-color:rgba(245,158,11,0.5);color:#fbbf24;" data-airing-at="${targetInfo.airingTimestamp}">
                                        ${targetInfo.airingCountdownStr}
                                    </span>)
                                    <span style="font-size:12.5px;color:var(--text-faint);">— Épisodes précédents ci-dessous :</span>
                                </div>
                            </div>
                        </div>
                        <div class="next-ep-banner-right" id="targetEpDirectAction"></div>
                    </div>
                `;
                startAiringCountdownTicker();
            } else {
                targetBanner.innerHTML = `
                    <div class="next-ep-target-banner">
                        <div class="next-ep-banner-left">
                            <button class="btn-back-watching" onclick="showHomeScreen()" title="Revenir aux animes en cours">
                                ← Mes animes en cours
                            </button>
                            <div class="next-ep-banner-info">
                                <div class="next-ep-banner-anime">🍿 ${escapeHtml(animeDisplayName)}</div>
                                <div class="next-ep-banner-subtitle">
                                    Prochain épisode à visionner : 
                                    <span class="next-ep-badge-highlight">Épisode ${nextEp}</span>
                                    ${targetInfo.totalEpisodes ? `<span style="color:var(--text-faint);">(sur ${targetInfo.totalEpisodes})</span>` : ''}
                                </div>
                            </div>
                        </div>
                        <div class="next-ep-banner-right" id="targetEpDirectAction"></div>
                    </div>
                `;
            }
        } else if (targetBanner) {
            targetBanner.style.display = 'none';
        }

        resultsDiv.innerHTML = `
            <div class="search-loading-label" style="grid-column: 1 / -1;" role="status">
                Recherche des vidéos pour « <b>${escapeHtml(animeDisplayName)}</b> »${nextEp ? ` (Épisode ${nextEp})` : ''}…
            </div>
            ${renderSkeletonCards(12)}
        `;

        try {
            let response = await fetch('/api/search?q=' + encodeURIComponent(searchTitle) + '&type=' + type);
            let torrents = await response.json();

            // Fallback automatique si aucun résultat avec le titre utilisé
            if ((!torrents || torrents.length === 0) && targetInfo) {
                // Si la recherche initiale était le titre anglais, essayer le titre romaji ou japonais, et inversement
                const candidateFallback = (searchTitle.toLowerCase() === (targetInfo.english || '').toLowerCase())
                    ? (targetInfo.romaji || targetInfo.userPreferred)
                    : (targetInfo.english || targetInfo.romaji);
                if (candidateFallback && candidateFallback.toLowerCase() !== searchTitle.toLowerCase()) {
                    const fallbackQuery = candidateFallback.replace(/[:]/g, ' ').replace(/\s+/g, ' ').trim();
                    console.log(`[Search] Aucun résultat pour "${searchTitle}", tentative de repli avec "${fallbackQuery}"...`);
                    const fallbackRes = await fetch('/api/search?q=' + encodeURIComponent(fallbackQuery) + '&type=' + type);
                    const fallbackTorrents = await fallbackRes.json();
                    if (fallbackTorrents && fallbackTorrents.length > 0) {
                        torrents = fallbackTorrents;
                    }
                }
            }

            // Nyaa ne répond plus mais l'épisode a été préparé (et préchargé) pendant le précédent : on le lance quand même
            if ((!torrents || torrents.length === 0) && targetInfo && targetInfo.autoPlayDirect && targetInfo.preparedTorrent) {
                showToast(`🚀 Lancement automatique de l'Épisode ${nextEp} !`);
                openAnimeDetail(targetInfo.preparedTorrent);
                return;
            }

            if (isAutoPlay) syncSearchUrl();

            if (!torrents || torrents.length === 0) {
                if (filterBar) filterBar.style.display = 'none';
                resultsDiv.innerHTML = `
                    <div class="empty-state" style="grid-column: 1 / -1;">
                        Aucun torrent trouvé pour "${escapeHtml(searchTitle)}".<br>
                        <span style="font-size: 13.5px; color: var(--text-faint); margin-top: 8px; display: inline-block;">
                            Essayez de changer de langue (ex: VF ou Multi-Sub) ci-dessus.
                        </span>
                        <div style="margin-top: 18px;">
                            <button class="btn-secondary" onclick="showHomeScreen()">← Revenir à mes animes en cours</button>
                        </div>
                    </div>
                `;
                return;
            }

            // Enregistrement des torrents bruts pour filtrage et tri dynamiques
            window._currentRawTorrents = torrents;
            window._currentSearchTargetInfo = targetInfo;
            window._currentSearchFilter = 'all';
            window._currentSearchSort = getDefaultSearchSort();

            // Affichage et réinitialisation de la barre de filtres
            if (filterBar) {
                filterBar.style.display = 'flex';
                const sortSelect = document.getElementById('searchSortSelect');
                if (sortSelect) sortSelect.value = window._currentSearchSort;
                document.querySelectorAll('#searchFilterBar .filter-chip').forEach(btn => {
                    btn.classList.toggle('active', btn.dataset.filter === 'all');
                });
            }

            // Si autoPlayDirect demandé (Binge-watching) et qu'un torrent exact est disponible
            if (targetInfo && targetInfo.autoPlayDirect && nextEp) {
                // Le torrent préchargé pendant l'épisode précédent est repris s'il figure toujours dans les résultats
                const prepared = targetInfo.preparedTorrent;
                const exactTorrent = (prepared && torrents.find(t => t.lienMagnet === prepared.lienMagnet))
                    || pickNextEpisodeTorrent(torrents, nextEp);
                if (exactTorrent) {
                    showToast(`🚀 Lancement automatique de l'Épisode ${nextEp} !`);
                    openAnimeDetail(exactTorrent);
                    return;
                }
            }

            if (isAutoPlay) syncSearchUrl();
            renderFilteredSortedResults();
            window._renderedSearchRoute = routeKey;
        } catch (err) { 
            if (isAutoPlay) syncSearchUrl();
            const filterBar = document.getElementById('searchFilterBar');
            if (filterBar) filterBar.style.display = 'none';
            resultsDiv.innerHTML = `
                <div class="empty-state" style="grid-column: 1 / -1; color:#ff4444;">
                    Erreur de connexion au serveur : ${escapeHtml(err.message)}
                    <div style="margin-top: 15px;">
                        <button class="btn-secondary" onclick="showHomeScreen()">← Revenir à mes animes en cours</button>
                    </div>
                </div>
            `; 
        }
    }


    async function cleanTorrServerCache() {
        const ok = await uiConfirm("Voulez-vous purger tous les torrents et données en mémoire de TorrServer ?\n(Libère immédiatement la RAM, le cache de streaming, les sous-titres et miniatures en cache)", {
            title: 'Purger TorrServer', okLabel: 'Purger', danger: true
        });
        if (!ok) return;
        showToast("Purge du cache TorrServer en cours... ⏳");
        try {
            const res = await fetch('/api/torrserver/clean', { method: 'POST', credentials: 'include' });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
            showToast(`✅ ${data.message || 'Cache TorrServer nettoyé !'}`);
        } catch (e) {
            showToast("❌ Erreur lors du nettoyage : " + e.message);
        }
    }


    function openInVlc(vlcUrl) {
        copyToClipboard(vlcUrl);
        showToast("🟠 Lancement de VLC... (Lien copié dans le presse-papier !)");
        try {
            const a = document.createElement('a');
            a.href = "vlc://" + vlcUrl;
            a.style.display = 'none';
            document.body.appendChild(a);
            a.click();
            setTimeout(() => a.remove(), 1000);
        } catch(err) {
            console.warn("Erreur protocole vlc://", err);
        }
    }

    function copyVlcLink(url) {
        copyToClipboard(url);
        showToast("✅ Lien copié ! Ouvrez VLC > Média > Ouvrir un flux réseau (Ctrl+N)");
    }

    // Fermeture des menus lors d'un clic en dehors
    document.addEventListener('click', (e) => {
        const menu = document.getElementById('subStyleMenu');
        const btn = document.getElementById('subStyleBtn');
        if (menu && menu.style.display === 'block') {
            if (!menu.contains(e.target) && (!btn || !btn.contains(e.target))) {
                menu.style.display = 'none';
            }
        }

        const anilistBadge = document.getElementById('anilistUserBadge');
        if (anilistBadge && !anilistBadge.contains(e.target)) {
            anilistBadge.classList.remove('active');
        }
    });

    // Export global pour interaction DOM et autres modules
    window.setSearchFilter = setSearchFilter;
    window.onSearchSortChange = onSearchSortChange;
    window.renderFilteredSortedResults = renderFilteredSortedResults;
    window.executeSearchForAnime = executeSearchForAnime;
    window.playTargetEpisodeDirectly = playTargetEpisodeDirectly;
    window.parseSizeToBytes = parseSizeToBytes;
    window.isTorrentPack = isTorrentPack;
    window.handleSearchClick = handleSearchClick;
    window.searchNyaa = searchNyaa;
    window.openAnimeDetail = openAnimeDetail;
    window.closeDetailView = closeDetailView;


