    // --- TÉLÉCHARGEMENT HORS-LIGNE (LOCAL EPISODE DOWNLOAD) ---
    function downloadCurrentEpisode() {
        if (!currentActiveMagnet) {
            showToast("⚠️ Aucun épisode actif à télécharger");
            return;
        }
        const parsed = currentAnimeItem ? getAnimeDetails(currentAnimeItem) : {};
        const animeTitle = currentAnimeItem?.animeName || parsed.animeName || currentAnimeItem?.titre || 'Anime';
        const ep = currentDetectedEpisode || parsed.episode || '';
        const cleanLabel = ep ? `${animeTitle} - Episode ${ep}` : animeTitle;

        const dlUrl = `/api/download?magnet=${encodeURIComponent(currentActiveMagnet)}&fileIndex=${encodeURIComponent(currentActiveFileIndex || 1)}&title=${encodeURIComponent(cleanLabel)}`;
        showToast("📥 Téléchargement local lancé en arrière-plan !");

        const a = document.createElement('a');
        a.href = dlUrl;
        a.target = '_blank';
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => a.remove(), 1000);
    }
    window.downloadCurrentEpisode = downloadCurrentEpisode;

    // --- GOOGLE CAST (CHROMECAST) / APPLE AIRPLAY / DIFFUSION SMART TV ---
    let cachedServerStatusIps = null;

    async function openCastModal() {
        const modal = document.getElementById('castModal');
        if (!modal) return;
        modal.style.display = 'flex';

        const statusMsg = document.getElementById('castNativeStatusMsg');
        if (statusMsg) statusMsg.textContent = '';

        // Récupérer l'adresse IP LAN réelle (ex: 192.168.x.x) et Tailscale du serveur pour les TV
        if (!cachedServerStatusIps) {
            try {
                const res = await fetch('/api/server/status');
                if (res.ok) {
                    cachedServerStatusIps = await res.json();
                }
            } catch (e) {}
        }

        const lanHost = cachedServerStatusIps?.lanIp || cachedServerStatusIps?.tailscaleIp || window.location.hostname;
        const appPort = cachedServerStatusIps?.port || window.location.port || 3000;

        const streamInput = document.getElementById('castLanStreamUrlInput');
        const appInput = document.getElementById('castLanAppUrlInput');

        if (streamInput && currentActiveMagnet) {
            // La TV n'a pas notre cookie de session : le lien porte le jeton de lecture du compte
            const token = await ensureMediaToken();
            streamInput.value = token
                ? externalStreamUrl(currentActiveMagnet, currentActiveFileIndex, token, `http://${lanHost}:${appPort}`)
                : '';
            streamInput.placeholder = token ? '' : 'Connectez-vous à votre compte Animflix pour obtenir le lien';
        }
        if (appInput) {
            appInput.value = `http://${lanHost}:${appPort}`;
        }
    }

    function closeCastModal() {
        const modal = document.getElementById('castModal');
        if (modal) modal.style.display = 'none';
    }

    async function triggerNativeCastOrAirPlay() {
        const video = document.getElementById('videoPlayer');
        const statusMsg = document.getElementById('castNativeStatusMsg');
        if (!video) return;

        // 1. Apple AirPlay natif (Safari / iOS / macOS)
        if (typeof video.webkitShowPlaybackTargetPicker === 'function') {
            try {
                video.webkitShowPlaybackTargetPicker();
                if (statusMsg) statusMsg.textContent = "📡 Sélecteur AirPlay ouvert.";
                return;
            } catch (e) {}
        }

        // 2. HTML5 Remote Playback API (Chromecast / Android / Chrome / Edge)
        if (video.remote && typeof video.remote.prompt === 'function') {
            try {
                if (statusMsg) statusMsg.textContent = "🔍 Recherche d'écrans Chromecast / Sans-fil...";
                await video.remote.prompt();
                if (statusMsg) statusMsg.textContent = "✅ Connecté à l'écran distant !";
                showToast("📺 Diffusion sur l'écran distant activée !");
                return;
            } catch (err) {
                if (statusMsg) {
                    statusMsg.textContent = "ℹ️ Astuce : Vous pouvez aussi utiliser le menu 'Caster...' de votre navigateur ou copier le lien réseau ci-dessous dans VLC sur votre TV.";
                }
                return;
            }
        }

        if (statusMsg) {
            statusMsg.textContent = "ℹ️ Utilisez l'option 'Caster' de votre navigateur ou copiez le lien réseau ci-dessous sur votre Smart TV / VLC TV.";
        }
    }

    function switchToHlsForCasting() {
        const detailSel = document.getElementById('detailStreamMode');
        if (detailSel) {
            detailSel.value = 'hls';
            if (typeof onDetailStreamModeChange === 'function') {
                onDetailStreamModeChange();
            }
        }
        closeCastModal();
    }

    function copyCastUrl(inputId) {
        const input = document.getElementById(inputId);
        if (!input || !input.value) return;
        navigator.clipboard.writeText(input.value).then(() => {
            showToast("📋 Lien réseau TV copié dans le presse-papier !");
        }).catch(() => {
            input.select();
            document.execCommand('copy');
            showToast("📋 Lien réseau TV copié !");
        });
    }

    window.openCastModal = openCastModal;
    window.closeCastModal = closeCastModal;
    window.triggerNativeCastOrAirPlay = triggerNativeCastOrAirPlay;
    window.switchToHlsForCasting = switchToHlsForCasting;
    window.copyCastUrl = copyCastUrl;

    // Raccourcis clavier : voir js/shortcuts.js

    window.addEventListener('beforeunload', () => {
        if (typeof savePlaybackProgress === 'function') {
            savePlaybackProgress(true);
        }
        destroyCurrentHlsInstance(true);
    });

    ['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange'].forEach(ev => {
        document.addEventListener(ev, () => {
            const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement);
            if (!isFs && screen.orientation && screen.orientation.unlock) {
                try { screen.orientation.unlock(); } catch (e) {}
            }
        });
    });

    window.togglePlayerP2pHud = togglePlayerP2pHud;
    window.startTorrServerP2pPolling = startTorrServerP2pPolling;
    window.stopTorrServerP2pPolling = stopTorrServerP2pPolling;
    window.fetchTorrServerP2pStats = fetchTorrServerP2pStats;



