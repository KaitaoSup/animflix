// =========================================================================
// --- SOUS-TITRES EXTERNES (FICHIER .SRT / .VTT / .ASS / .SSA DE L'APPAREIL) ---
// =========================================================================
//
// Pour un épisode sans piste française intégrée : bouton « 📂 Fichier » à côté du choix
// de piste, ou glisser-déposer du fichier sur le lecteur. Tout se passe dans le navigateur
// (rien n'est envoyé au serveur). Le fichier vaut pour l'épisode en cours.
//   - .ass / .ssa avec le moteur libass : rendu complet (styles, positions, polices par défaut) ;
//   - sinon : converti en répliques et affiché par le moteur WebVTT de l'app
//     (style personnalisé, décalage G / H, synchronisation au point clé, etc.).

    const EXTERNAL_SUB_VALUE = 'ext';
    const EXTERNAL_SUB_MAX_BYTES = 8 * 1024 * 1024;
    const EXTERNAL_SUB_EXT_RE = /\.(srt|vtt|ass|ssa)$/i;

    // { key: `${magnet}_${fileIndex}`, name, isAss, content, cues }
    let externalSubtitle = null;

    // --- LECTURE DU FICHIER ---

    // UTF-8 d'abord ; beaucoup de .srt français sont en Windows-1252 (accents illisibles sinon)
    function decodeSubtitleBytes(buffer) {
        const utf8 = new TextDecoder('utf-8').decode(buffer);
        const broken = (utf8.match(/�/g) || []).length;
        if (broken === 0) return utf8.replace(/^﻿/, '');
        try {
            return new TextDecoder('windows-1252').decode(buffer);
        } catch (e) {
            return utf8;
        }
    }

    // --- CONVERSION EN RÉPLIQUES (MÊME FORMAT QUE cachedEpisodeCues) ---

    function subTimeToSeconds(str) {
        return parseVttTime(String(str || '').trim().replace(',', '.'));
    }

    // Balises ASS d'une réplique -> texte du moteur WebVTT ({\i1} -> <i>, \N -> saut de ligne)
    function assTextToCueText(text) {
        return String(text || '')
            .replace(/\{\\i1\}/g, '<i>').replace(/\{\\i0?\}/g, '</i>')
            .replace(/\{\\b1\}/g, '<b>').replace(/\{\\b0?\}/g, '</b>')
            .replace(/\{[^}]*\}/g, '')
            .replace(/\\h/g, ' ')
            .trim();
    }

    function parseSrtOrVttCues(text) {
        const cues = [];
        const blocks = String(text || '').replace(/\r\n?/g, '\n').split(/\n\s*\n/);
        const timing = /((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})/;
        for (const block of blocks) {
            const lines = block.split('\n');
            const idx = lines.findIndex(l => timing.test(l));
            if (idx === -1) continue;
            const m = lines[idx].match(timing);
            const rawStart = subTimeToSeconds(m[1]);
            const rawEnd = subTimeToSeconds(m[2]);
            let body = lines.slice(idx + 1).join('\n');
            // Position « en haut » des .srt ({\an8}) et des .vtt (line:0 à 30 %)
            const isTop = /\{\\an[789]\}/.test(body) || /line:(?:[0-9]|[12][0-9]|30)%/.test(lines[idx]);
            body = body.replace(/<\/?font[^>]*>/gi, '').replace(/\{[^}]*\}/g, '').trim();
            if (!body || !(rawEnd > rawStart)) continue;
            cues.push({ rawStart, rawEnd, text: body, isTop, explicitAlign: null });
        }
        return cues;
    }

    function parseAssCues(text) {
        const cues = [];
        const seen = new Set();
        const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
        let fields = ['Layer', 'Start', 'End', 'Style', 'Name', 'MarginL', 'MarginR', 'MarginV', 'Effect', 'Text'];
        let inEvents = false;
        for (const line of lines) {
            if (/^\[Events\]/i.test(line)) { inEvents = true; continue; }
            if (/^\[/.test(line)) { inEvents = false; continue; }
            if (!inEvents) continue;
            const fmt = line.match(/^Format\s*:\s*(.*)$/i);
            if (fmt) { fields = fmt[1].split(',').map(f => f.trim()); continue; }
            const dlg = line.match(/^Dialogue\s*:\s*(.*)$/i);
            if (!dlg) continue;
            // Le texte est le dernier champ : il peut contenir des virgules
            const parts = dlg[1].split(',');
            const values = parts.slice(0, fields.length - 1).concat(parts.slice(fields.length - 1).join(','));
            const get = (name) => values[fields.findIndex(f => f.toLowerCase() === name.toLowerCase())];
            const raw = get('Text') || '';
            if (/\\p[1-9]/.test(raw)) continue; // dessins vectoriels : illisibles en texte
            const rawStart = subTimeToSeconds(get('Start'));
            const rawEnd = subTimeToSeconds(get('End'));
            const body = assTextToCueText(raw);
            if (!body || !(rawEnd > rawStart)) continue;
            const isTop = /\\an[789]/.test(raw);
            const key = `${rawStart}_${rawEnd}_${body}`;
            if (seen.has(key)) continue;
            seen.add(key);
            cues.push({ rawStart, rawEnd, text: body.replace(/\\N/gi, '\n'), isTop, explicitAlign: null });
        }
        return cues.sort((a, b) => a.rawStart - b.rawStart);
    }

    function parseExternalSubtitle(name, content) {
        const isAss = /\.(ass|ssa)$/i.test(name) || /^\s*\[Script Info\]/i.test(content);
        const cues = isAss ? parseAssCues(content) : parseSrtOrVttCues(content);
        return { isAss, cues };
    }

    // --- APPLICATION AU LECTEUR ---

    function currentExternalKey() {
        return (typeof currentActiveMagnet !== 'undefined' && currentActiveMagnet)
            ? `${currentActiveMagnet}_${currentActiveFileIndex || 1}` : null;
    }

    /** Sous-titre externe chargé pour l'épisode en cours (ou null) */
    function getActiveExternalSubtitle() {
        return externalSubtitle && externalSubtitle.key === currentExternalKey() ? externalSubtitle : null;
    }

    function isExternalSubtitleSelected() {
        const sel = document.getElementById('subSelect');
        return !!sel && sel.value === EXTERNAL_SUB_VALUE && !!getActiveExternalSubtitle();
    }

    /** Ajoute l'option « 📄 fichier » au sélecteur si un fichier est chargé pour cet épisode */
    function appendExternalSubOption(subSelect) {
        const ext = getActiveExternalSubtitle();
        if (!subSelect || !ext) return false;
        let opt = subSelect.querySelector(`option[value="${EXTERNAL_SUB_VALUE}"]`);
        if (!opt) {
            opt = document.createElement('option');
            opt.value = EXTERNAL_SUB_VALUE;
            subSelect.insertBefore(opt, subSelect.firstChild);
        }
        opt.textContent = `📄 ${ext.name}`;
        return true;
    }

    function applyExternalSubtitle() {
        const ext = getActiveExternalSubtitle();
        if (!ext) return;
        const subStatus = document.getElementById('sub-status');
        const toggleBtn = document.getElementById('toggleSubBtn');

        if (currentSubAbort) {
            currentSubAbort.abort();
            currentSubAbort = null;
        }
        destroyJassub();
        currentLoadedSubKey = `ext:${ext.key}:${ext.name}`;
        subtitlesHidden = false;
        if (toggleBtn) {
            toggleBtn.innerText = 'CC ON';
            toggleBtn.style.background = 'var(--primary)';
        }

        if (ext.isAss && isLibassActive() && typeof window.JASSUB !== 'undefined') {
            cachedEpisodeCues = [];
            if (currentTextTrack) currentTextTrack.mode = 'disabled';
            initOrUpdateJassub(ext.content);
        } else {
            currentRawAssContent = null;
            cachedEpisodeCues = ext.cues.slice();
            applySubtitleCuesToTrack(currentActualStartOffset);
            if (currentTextTrack) currentTextTrack.mode = 'showing';
        }
        if (subStatus) {
            subStatus.innerText = `📄 ${ext.name} (${ext.cues.length} répliques)`;
            subStatus.style.color = '#46d369';
        }
    }

    // Saut dans la vidéo : réaligner sans relire le fichier
    function realignExternalSubtitle() {
        if (isLibassActive() && jassubInstance) {
            jassubInstance.timeOffset = currentActualStartOffset - currentManualSubOffset;
            safeJassubRender(true);
        } else {
            applySubtitleCuesToTrack(currentActualStartOffset);
        }
    }

    async function loadExternalSubtitleFile(file) {
        if (!file) return;
        const key = currentExternalKey();
        if (!key) {
            showToast('⚠️ Lancez d’abord un épisode');
            return;
        }
        if (!EXTERNAL_SUB_EXT_RE.test(file.name)) {
            showToast('⚠️ Format non pris en charge (.srt, .vtt, .ass ou .ssa)');
            return;
        }
        if (file.size > EXTERNAL_SUB_MAX_BYTES) {
            showToast('⚠️ Fichier trop volumineux pour des sous-titres');
            return;
        }
        try {
            const content = decodeSubtitleBytes(await file.arrayBuffer());
            const { isAss, cues } = parseExternalSubtitle(file.name, content);
            if (!cues.length) {
                showToast('⚠️ Aucune réplique lisible dans ce fichier');
                return;
            }
            externalSubtitle = { key, name: file.name, isAss, content, cues };
            const subSelect = document.getElementById('subSelect');
            if (subSelect) {
                // « Aucun sous-titre intégré » : l'option -1 reste comme « Désactiver »
                const lone = subSelect.querySelector('option[value="-1"]');
                if (lone && subSelect.options.length === 1) lone.textContent = 'Désactiver les sous-titres';
                appendExternalSubOption(subSelect);
                subSelect.value = EXTERNAL_SUB_VALUE;
            }
            if (typeof userPickedSubTrack !== 'undefined') userPickedSubTrack = true;
            applyExternalSubtitle();
            showToast(`📄 Sous-titres chargés : ${file.name}`);
        } catch (err) {
            console.warn('[Sous-titres] Lecture du fichier impossible :', err);
            showToast('⚠️ Impossible de lire ce fichier de sous-titres');
        }
    }

    function openExternalSubtitlePicker() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.srt,.vtt,.ass,.ssa,text/vtt,application/x-subrip';
        input.addEventListener('change', () => loadExternalSubtitleFile(input.files && input.files[0]), { once: true });
        input.click();
    }

    // Glisser-déposer d'un fichier de sous-titres sur le lecteur
    function initExternalSubtitleDrop() {
        const wrapper = document.getElementById('playerVideoWrapper');
        if (!wrapper || wrapper.dataset.subDrop) return;
        wrapper.dataset.subDrop = '1';
        const hasFile = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
        wrapper.addEventListener('dragover', (e) => {
            if (!hasFile(e)) return;
            e.preventDefault();
            wrapper.classList.add('is-sub-drop');
        });
        wrapper.addEventListener('dragleave', () => wrapper.classList.remove('is-sub-drop'));
        wrapper.addEventListener('drop', (e) => {
            if (!hasFile(e)) return;
            e.preventDefault();
            wrapper.classList.remove('is-sub-drop');
            loadExternalSubtitleFile(e.dataTransfer.files[0]);
        });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initExternalSubtitleDrop);
    else initExternalSubtitleDrop();

    window.openExternalSubtitlePicker = openExternalSubtitlePicker;
    window.loadExternalSubtitleFile = loadExternalSubtitleFile;
