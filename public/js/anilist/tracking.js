    /**
     * Fiche AniList connue avec certitude (lien enregistré depuis sa page) : son affiche remplace celle
     * trouvée d'après le nom du torrent (TMDB, sans numéro de saison : la saison 2 recevait l'affiche de
     * la saison 1). L'historique, donc la carte « Continuer » de l'accueil, la reprend ensuite.
     */
    function applyAnilistCoverToDetail(anime, media) {
        const cover = media?.coverImage?.large || media?.coverImage?.medium;
        if (!cover || !anime || anime !== currentAnimeItem || anime.poster === cover) return;
        // Torrent d'une autre saison rattaché au même nom : on garde son affiche
        if (typeof torrentExplicitSeason === 'function' && typeof animeMediaSeasonNumber === 'function') {
            const season = torrentExplicitSeason({ titre: anime.titre || '' });
            if (season !== null && season !== animeMediaSeasonNumber(media)) return;
        }
        anime.poster = cover;
        const img = document.getElementById('detailPosterImg');
        if (img) img.src = cover;
    }

    // Fichier du pack en cours de lecture (null hors pack, ou liste des fichiers pas encore chargée)
    function currentPackFile() {
        const files = window._currentPackFiles;
        return (Array.isArray(files) && files.find(f => f.id === currentActiveFileIndex)) || null;
    }

    /**
     * Numéro de l'épisode en cours. Pour un pack, le titre (« S02E01-13 ») ne dit pas lequel est lu :
     * le fichier fait foi, puis l'épisode demandé ; à défaut, le premier de la plage.
     */
    function detectCurrentEpisode(anime) {
        const file = currentPackFile();
        if (file?.episode) return file.episode;
        if (anime.targetEpisode) return anime.targetEpisode;
        if (Number.isInteger(anime.episode)) return anime.episode; // épisode gardé sur le serveur
        const label = anime.episode || getAnimeDetails(anime).episode;
        const range = String(label || '').match(/Épisodes\s*0*(\d+)\s*[-~]/i);
        return range ? parseInt(range[1], 10) : extractEpisodeNumber(label, anime.titre);
    }

    /** Pack dont l'épisode lu n'est pas identifié : le numéro affiché est une supposition, à ne pas enregistrer seul */
    function isCurrentEpisodeUncertain() {
        if (!currentAnimeItem) return false;
        if (Array.isArray(window._currentPackFiles)) return !currentPackFile()?.episode;
        if (currentAnimeItem.targetEpisode) return false;
        return /^(Épisodes\s|Intégrale|Saison Complète)/i.test(parseAnimeDetails(currentAnimeItem.titre).episode);
    }

    /** Change l'épisode en cours (fichier d'un pack) et tout ce qui affiche son numéro */
    function setCurrentEpisode(ep) {
        if (!ep) return;
        currentDetectedEpisode = ep;
        const badge = document.getElementById('detailEpisodeBadge');
        if (badge) badge.innerText = '🎬 Épisode ' + ep;
        const overlayBadge = document.getElementById('playerOverlayEpBadge');
        if (overlayBadge) overlayBadge.innerText = 'Ép. ' + ep;
        if (currentAnilistMedia) renderAnilistDetailCard();
        updatePlayerTrackButton();
    }

    // Synchronisation AniList pour la fiche détail
    async function syncAnilistForDetail(anime) {
        const container = document.getElementById('detailAnilistSection');
        if (!container) return;

        hasAutoTrackedCurrentEpisode = false;
        currentAnilistMedia = null;

        const parsed = getAnimeDetails(anime);
        const animeName = anime.animeName || parsed.animeName || anime.cleanTitle || 'Anime';
        currentDetectedEpisode = detectCurrentEpisode(anime);

        renderAnilistDetailCard(true);

        const token = getAnilistToken();

        try {
            const customId = localStorage.getItem('anilist_map_' + animeName.toLowerCase());
            let query, variables;
            if (customId) {
                query = `
                    query ($id: Int) {
                        Media(id: $id, type: ANIME) {
                            id
                            idMal
                            title { romaji english native userPreferred }
                            episodes
                            status
                            format
                            genres
                            isAdult
                            siteUrl
                            coverImage { large medium }
                            ${token ? 'mediaListEntry { id status progress score(format: POINT_100) }' : ''}
                        }
                    }
                `;
                variables = { id: parseInt(customId, 10) };
            } else {
                query = `
                    query ($search: String) {
                        Media(search: $search, type: ANIME) {
                            id
                            idMal
                            title { romaji english native userPreferred }
                            episodes
                            status
                            format
                            genres
                            isAdult
                            siteUrl
                            coverImage { large medium }
                            ${token ? 'mediaListEntry { id status progress score(format: POINT_100) }' : ''}
                        }
                    }
                `;
                variables = { search: animeName };
            }

            const data = await callAnilistGraphQL(query, variables);
            currentAnilistMedia = data?.Media || null;
            if (customId) applyAnilistCoverToDetail(anime, currentAnilistMedia);
            renderAnilistDetailCard();
            updatePlayerTrackButton();

            // Relancer AniSkip si rien n'est chargé ou si les intervalles concernent un autre anime / épisode
            if (typeof checkAniSkipForCurrentEpisode === 'function'
                && (typeof window.aniSkipNeedsRefresh !== 'function' || window.aniSkipNeedsRefresh())) {
                checkAniSkipForCurrentEpisode();
            }
        } catch (err) {
            console.warn("Recherche AniList:", err.message);
            renderAnilistDetailCard();
            updatePlayerTrackButton();
        }
    }

    // Affichage de la carte de tracking AniList
    function renderAnilistDetailCard(isLoading = false) {
        const container = document.getElementById('detailAnilistSection');
        if (!container) return;

        const token = getAnilistToken();
        if (!token) {
            container.innerHTML = `
                <div class="anilist-track-header">
                    <div class="anilist-track-title-wrap">
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="#02a9ff">
                            <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1.41 16.09h-2.82l.83-2.5h1.16l.83 2.5zm1.5-4.5h-4.32l2.16-6.5 2.16 6.5z"/>
                        </svg>
                        <span>Suivi de progression AniList</span>
                    </div>
                </div>
                <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 15px;">
                    <div style="font-size: 13.5px; color: var(--text-muted);">
                        Connectez votre compte AniList pour synchroniser automatiquement vos épisodes visionnés.
                    </div>
                    <button class="btn-anilist-nav" onclick="openAnilistAuthModal()">
                        🔗 Se connecter à AniList
                    </button>
                </div>
            `;
            return;
        }

        if (isLoading) {
            container.innerHTML = `
                <div style="display: flex; align-items: center; gap: 12px; color: var(--text-muted); font-size: 13.5px;">
                    <div class="spinner" style="width: 20px; height: 20px; border-width: 3px; margin: 0;"></div>
                    <span>Synchronisation avec AniList en cours... ⏳</span>
                </div>
            `;
            return;
        }

        if (!currentAnilistMedia) {
            container.innerHTML = `
                <div class="anilist-track-header">
                    <div class="anilist-track-title-wrap">
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="#02a9ff">
                            <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1.41 16.09h-2.82l.83-2.5h1.16l.83 2.5zm1.5-4.5h-4.32l2.16-6.5 2.16 6.5z"/>
                        </svg>
                        <span>Suivi AniList</span>
                    </div>
                    <div class="anilist-track-actions-top">
                        <button class="btn-secondary" onclick="openAnilistSearchModal()" style="font-size: 12px; padding: 5px 10px;">
                            🔍 Associer manuellement
                        </button>
                    </div>
                </div>
                <div style="font-size: 13px; color: var(--text-faint);">
                    Aucune correspondance trouvée automatiquement sur AniList. Cliquez sur <b>Associer manuellement</b> pour rechercher le titre exact.
                </div>
            `;
            return;
        }

        const entry = currentAnilistMedia.mediaListEntry;
        const currentProgress = entry ? (entry.progress || 0) : 0;
        const totalEpisodes = currentAnilistMedia.episodes || null;
        const progressPercent = totalEpisodes ? Math.min(100, Math.round((currentProgress / totalEpisodes) * 100)) : (currentProgress > 0 ? 50 : 0);
        const mediaTitle = currentAnilistMedia.title?.userPreferred || currentAnilistMedia.title?.romaji || currentAnilistMedia.title?.english || 'Anime';
        const status = entry ? entry.status : 'NOT_IN_LIST';

        const statusLabels = {
            'CURRENT': '📺 En cours',
            'COMPLETED': '✅ Terminé',
            'PLANNING': '📋 À voir',
            'PAUSED': '⏸️ En pause',
            'DROPPED': '❌ Abandonné',
            'NOT_IN_LIST': '➕ Non listé'
        };

        const isCurrentEpWatched = currentProgress >= currentDetectedEpisode;

        container.innerHTML = `
            <div class="anilist-track-header">
                <div class="anilist-track-title-wrap">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="#02a9ff">
                        <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1.41 16.09h-2.82l.83-2.5h1.16l.83 2.5zm1.5-4.5h-4.32l2.16-6.5 2.16 6.5z"/>
                    </svg>
                    <span>AniList :</span>
                    <span style="color: var(--text); font-weight: 600;">${escapeHtml(mediaTitle)}</span>
                    <span class="anilist-badge-status status-${escapeHtml(status)}">${escapeHtml(statusLabels[status] || status)}</span>
                </div>
                <div class="anilist-track-actions-top">
                    <a href="${escapeHtml(currentAnilistMedia.siteUrl)}" target="_blank" rel="noopener" class="btn-anilist-link">
                        ↗ Ouvrir sur AniList
                    </a>
                    <button class="btn-secondary" onclick="openAnilistSearchModal()" style="font-size: 12px; padding: 5px 10px;" title="Associer à une autre fiche si besoin">
                        🔍 Changer d'anime
                    </button>
                </div>
            </div>

            <div class="anilist-track-body">
                <!-- BARRE DE PROGRESSION -->
                <div class="anilist-progress-wrap">
                    <div class="anilist-progress-header">
                        <span>
                            Progression : <b style="color: var(--anilist-blue); font-size: 16px;">Épisode ${currentProgress}</b> / ${totalEpisodes ? totalEpisodes : '?'}
                        </span>
                        <span style="color: var(--text-faint); font-size: 12.5px;">${totalEpisodes ? progressPercent + '%' : ''}</span>
                    </div>
                    <div class="anilist-progress-bar-bg">
                        <div class="anilist-progress-fill" style="width: ${progressPercent}%;"></div>
                    </div>
                </div>

                <!-- ACTIONS RAPIDES DE TRACKING -->
                <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
                    <div class="anilist-stepper">
                        <button class="anilist-btn-step" onclick="changeAnilistProgress(-1)" ${currentProgress <= 0 ? 'disabled' : ''} title="Épisode précédent" aria-label="Reculer la progression d'un épisode">-</button>
                        <span style="font-weight: 700; font-size: 14px; min-width: 24px; text-align: center;">${currentProgress}</span>
                        <button class="anilist-btn-step" onclick="changeAnilistProgress(1)" ${(totalEpisodes && currentProgress >= totalEpisodes) ? 'disabled' : ''} title="Épisode suivant" aria-label="Avancer la progression d'un épisode">+</button>
                    </div>

                    <button onclick="setAnilistProgress(${currentDetectedEpisode})" class="btn-anilist-quick-ep ${isCurrentEpWatched ? 'synced' : ''}" title="Mettre à jour au numéro de l'épisode en cours">
                        ${isCurrentEpWatched ? '✓ Épisode ' + currentDetectedEpisode + ' vu' : '✅ Marquer Ép. ' + currentDetectedEpisode + ' vu'}
                    </button>

                    <select onchange="changeAnilistStatus(this.value)" style="padding: 7px 10px; font-size: 12px; background: #182330; border: 1px solid #283e58; border-radius: 6px;">
                        <option value="CURRENT" ${status === 'CURRENT' ? 'selected' : ''}>En cours</option>
                        <option value="COMPLETED" ${status === 'COMPLETED' ? 'selected' : ''}>Terminé</option>
                        <option value="PLANNING" ${status === 'PLANNING' ? 'selected' : ''}>À voir</option>
                        <option value="PAUSED" ${status === 'PAUSED' ? 'selected' : ''}>En pause</option>
                        <option value="DROPPED" ${status === 'DROPPED' ? 'selected' : ''}>Abandonné</option>
                    </select>
                </div>
            </div>
        `;
    }

    // Incrément / Décrément manuel
    async function changeAnilistProgress(delta) {
        if (!currentAnilistMedia) return;
        const entry = currentAnilistMedia.mediaListEntry;
        const cur = entry ? (entry.progress || 0) : 0;
        const nextVal = Math.max(0, cur + delta);
        await setAnilistProgress(nextVal);
    }

    // Définir la progression sur AniList
    async function setAnilistProgress(targetProgress) {
        if (!currentAnilistMedia) return;
        const mediaId = currentAnilistMedia.id;
        const total = currentAnilistMedia.episodes;
        let newStatus = currentAnilistMedia.mediaListEntry?.status || 'CURRENT';
        if (total && targetProgress >= total) {
            newStatus = 'COMPLETED';
        } else if (total && newStatus === 'COMPLETED') {
            newStatus = 'CURRENT'; // progression corrigée vers le bas : la série n'est plus terminée
        }

        try {
            const mutation = `
                mutation ($mediaId: Int, $progress: Int, $status: MediaListStatus) {
                    SaveMediaListEntry(mediaId: $mediaId, progress: $progress, status: $status) {
                        id
                        mediaId
                        status
                        progress
                    }
                }
            `;
            const data = await callAnilistGraphQL(mutation, {
                mediaId,
                progress: targetProgress,
                status: newStatus
            });

            if (data?.SaveMediaListEntry) {
                if (!currentAnilistMedia.mediaListEntry) {
                    currentAnilistMedia.mediaListEntry = {};
                }
                currentAnilistMedia.mediaListEntry.progress = data.SaveMediaListEntry.progress;
                currentAnilistMedia.mediaListEntry.status = data.SaveMediaListEntry.status;

                // Mettre à jour l'entrée correspondante dans la liste des animes en cours
                if (anilistWatchingList && anilistWatchingList.length > 0) {
                    const idx = anilistWatchingList.findIndex(e => e.media?.id === currentAnilistMedia.id);
                    if (idx !== -1) {
                        anilistWatchingList[idx].progress = data.SaveMediaListEntry.progress;
                        anilistWatchingList[idx].status = data.SaveMediaListEntry.status;
                        anilistWatchingList[idx].updatedAt = Math.floor(Date.now() / 1000);
                        try {
                            localStorage.setItem('anilist_watching_cache', JSON.stringify(anilistWatchingList));
                        } catch(e) {}
                    }
                }

                renderAnilistDetailCard();
                updatePlayerTrackButton();
                showToast(`🎉 AniList synchronisé : Épisode ${targetProgress} enregistré !`);
            }
        } catch(err) {
            showToast("⚠️ Échec mise à jour AniList : " + err.message);
        }
    }

    // Changer le statut sur AniList
    async function changeAnilistStatus(newStatus) {
        if (!currentAnilistMedia) return;
        const mediaId = currentAnilistMedia.id;
        try {
            const mutation = `
                mutation ($mediaId: Int, $status: MediaListStatus) {
                    SaveMediaListEntry(mediaId: $mediaId, status: $status) {
                        id
                        mediaId
                        status
                        progress
                    }
                }
            `;
            const data = await callAnilistGraphQL(mutation, { mediaId, status: newStatus });
            if (data?.SaveMediaListEntry) {
                if (!currentAnilistMedia.mediaListEntry) currentAnilistMedia.mediaListEntry = {};
                currentAnilistMedia.mediaListEntry.status = data.SaveMediaListEntry.status;

                // Mettre à jour le statut local
                if (anilistWatchingList && anilistWatchingList.length > 0) {
                    const idx = anilistWatchingList.findIndex(e => e.media?.id === currentAnilistMedia.id);
                    if (idx !== -1) {
                        if (newStatus === 'CURRENT') {
                            anilistWatchingList[idx].status = newStatus;
                        } else {
                            anilistWatchingList.splice(idx, 1);
                        }
                        try {
                            localStorage.setItem('anilist_watching_cache', JSON.stringify(anilistWatchingList));
                        } catch(e) {}
                    }
                }

                renderAnilistDetailCard();
                showToast(`✅ Statut AniList : ${newStatus}`);
            }
        } catch(err) {
            showToast("⚠️ Échec mise à jour statut : " + err.message);
        }
    }

    // Mise à jour du bouton de tracking dans le lecteur vidéo
    function updatePlayerTrackButton() {
        // Appelée à chaque changement d'épisode ou d'anime AniList : les boutons ⏮ / ⏭ suivent
        if (typeof refreshEpisodeNavButtons === 'function') refreshEpisodeNavButtons();
        const btn = document.getElementById('playerTrackBtn');
        if (!btn) return;
        if (!currentAnilistMedia || !getAnilistToken()) {
            btn.style.display = 'none';
            return;
        }
        btn.style.display = 'inline-flex';
        const curWatched = currentAnilistMedia.mediaListEntry?.progress || 0;
        if (curWatched >= currentDetectedEpisode) {
            btn.innerText = `✓ Ép. ${currentDetectedEpisode} suivi sur AniList`;
            btn.classList.add('synced');
        } else {
            btn.innerText = `⚡ Tracker Ép. ${currentDetectedEpisode} sur AniList`;
            btn.classList.remove('synced');
        }
    }

    // Action du bouton Tracker dans le lecteur vidéo
    async function trackCurrentPlayingEpisode(isAuto = false) {
        if (!currentAnilistMedia) {
            showToast("⚠️ Aucun anime AniList associé.");
            return;
        }
        const token = getAnilistToken();
        if (!token) {
            openAnilistAuthModal();
            return;
        }
        // Épisode revu : le suivi automatique ne fait jamais reculer la progression
        if (isAuto && (currentAnilistMedia.mediaListEntry?.progress || 0) >= currentDetectedEpisode) return;
        await setAnilistProgress(currentDetectedEpisode);
        if (isAuto) {
            showToast(`🎉 Progression automatique : Épisode ${currentDetectedEpisode} vu sur AniList !`);
        }
    }

    // Écouteur automatique sur le lecteur vidéo (85% de visionnage ou fin de vidéo)
    function setupVideoPlayerTracking() {
        const video = document.getElementById('videoPlayer');
        if (!video) return;

        video.addEventListener('timeupdate', () => {
            if (!hasAutoTrackedCurrentEpisode && currentAnilistMedia && getAnilistToken() && !isCurrentEpisodeUncertain()) {
                const totalDur = currentTotalDuration > 0 ? currentTotalDuration : 1440;
                const curTime = getPlaybackPosition();
                if (totalDur > 60) {
                    const percent = (curTime / totalDur) * 100;
                    if (percent >= 85) {
                        hasAutoTrackedCurrentEpisode = true;
                        trackCurrentPlayingEpisode(true);
                    }
                }
            }
        });

        video.addEventListener('ended', () => {
            if (isStreamSwitching) return; // fin de l'épisode précédent, le suivant est déjà demandé
            if (!hasAutoTrackedCurrentEpisode && currentAnilistMedia && getAnilistToken() && !isCurrentEpisodeUncertain()) {
                hasAutoTrackedCurrentEpisode = true;
                trackCurrentPlayingEpisode(true);
            }
        });
    }

    // Recherche et association manuelle d'un anime AniList
    function openAnilistSearchModal() {
        const modal = document.getElementById('anilistSearchModal');
        if (!modal) return;
        const queryInput = document.getElementById('anilistSearchQueryInput');
        if (currentAnimeItem) {
            const parsed = getAnimeDetails(currentAnimeItem);
            queryInput.value = currentAnimeItem.animeName || parsed.animeName || currentAnimeItem.cleanTitle || '';
        }
        modal.style.display = 'flex';
        searchAnilistCandidates();
    }

    function closeAnilistSearchModal() {
        const modal = document.getElementById('anilistSearchModal');
        if (modal) modal.style.display = 'none';
    }

    async function searchAnilistCandidates() {
        const query = document.getElementById('anilistSearchQueryInput').value.trim();
        const list = document.getElementById('anilistCandidatesList');
        if (!query) return;

        list.innerHTML = '<div style="color: var(--text-faint); font-size: 13px; text-align: center; padding: 20px;">Recherche sur AniList... ⏳</div>';

        try {
            const gql = `
                query ($search: String) {
                    Page(page: 1, perPage: 8) {
                        media(search: $search, type: ANIME) {
                            id
                            title { romaji english native userPreferred }
                            episodes
                            format
                            status
                            coverImage { medium }
                        }
                    }
                }
            `;
            const data = await callAnilistGraphQL(gql, { search: query });
            const items = data?.Page?.media || [];
            if (items.length === 0) {
                list.innerHTML = '<div style="color: var(--text-faint); font-size: 13px; text-align: center; padding: 20px;">Aucun résultat trouvé sur AniList.</div>';
                return;
            }

            list.innerHTML = '';
            items.forEach(it => {
                const title = it.title?.userPreferred || it.title?.romaji || it.title?.english || 'Anime';
                const itemEl = document.createElement('div');
                itemEl.className = 'anilist-candidate-item';
                itemEl.innerHTML = `
                    <img class="anilist-candidate-thumb" src="${escapeHtml(it.coverImage?.medium || '')}" alt="${escapeHtml(title)}">
                    <div style="flex: 1; min-width: 0;">
                        <div style="font-weight: 700; font-size: 14px; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(title)}</div>
                        <div style="font-size: 12px; color: var(--text-faint); margin-top: 3px;">
                            ${escapeHtml(it.format || 'TV')} • ${it.episodes ? Number(it.episodes) + ' épisodes' : 'Épisodes en cours'} • ${escapeHtml(it.status)}
                        </div>
                    </div>
                    <button class="btn-anilist-quick-ep" style="padding: 6px 12px; font-size: 12px;">Associer</button>
                `;
                itemEl.onclick = () => selectAnilistCandidate(it);
                list.appendChild(itemEl);
            });
        } catch(err) {
            list.innerHTML = `<div style="color: #ff4444; font-size: 13px; text-align: center; padding: 20px;">Erreur : ${escapeHtml(err.message)}</div>`;
        }
    }

    async function selectAnilistCandidate(candidate) {
        if (!currentAnimeItem) return;
        const parsed = getAnimeDetails(currentAnimeItem);
        const animeName = currentAnimeItem.animeName || parsed.animeName || currentAnimeItem.cleanTitle || 'Anime';

        localStorage.setItem('anilist_map_' + animeName.toLowerCase(), candidate.id);
        closeAnilistSearchModal();
        showToast(`✅ Associé à : ${candidate.title?.userPreferred || candidate.title?.romaji}`);
        await syncAnilistForDetail(currentAnimeItem);
    }

    // Export global pour interaction depuis le DOM HTML
    window.watchAnimeNextEpisode = watchAnimeNextEpisode;
    window.toggleNsfwFilter = toggleNsfwFilter;
    window.onNsfwContainerClick = onNsfwContainerClick;
    window.getShowNsfwPreference = getShowNsfwPreference;
    window.loadAnilistWatchingList = loadAnilistWatchingList;
    window.loadDemoWatchingList = loadDemoWatchingList;
    window.renderDiscoverTabHtml = renderDiscoverTabHtml;
    window.searchFromDiscover = searchFromDiscover;
    window.renderHomeScreen = renderHomeScreen;
    window.renderHomeMainDashboardHtml = renderHomeMainDashboardHtml;
    window.renderScheduleTabHtml = renderScheduleTabHtml;
    window.selectScheduleDay = selectScheduleDay;
    window.watchScheduleEpisode = watchScheduleEpisode;
    window.onDiscoverFilterChange = onDiscoverFilterChange;
    window.resetDiscoverFilters = resetDiscoverFilters;
    window.toggleDiscoverHideList = toggleDiscoverHideList;
    window.stepDiscoverSeason = stepDiscoverSeason;
    window.resetDiscoverSeason = resetDiscoverSeason;
    window.loadMoreDiscover = loadMoreDiscover;
    window.showAllDiscover = showAllDiscover;


