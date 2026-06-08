/**
 * chat.js — AI Chat Panel for Casablanca Bus App
 *
 * Requires (globals set before this script loads):
 *   window.map        — Leaflet map instance  (set in map.html initMap())
 *   globalThis.BACKEND_URL — base URL         (set by app-common.js)
 *
 * Spring Boot endpoint this file calls:
 *   POST /api/ai/ask
 *   Body:   { question: string, user_lat: number, user_lon: number }
 *   Returns the FinalResponse shape from your FastAPI system (proxied through Spring Boot)
 */

const ChatPanel = (() => {
    // ── Config ──────────────────────────────────────────────────────────────────
    // The Spring Boot controller that proxies to your FastAPI /generate-sql
    const AI_ENDPOINT = () => `${globalThis.BACKEND_URL}/api/ai/ask`;

    // ── State ────────────────────────────────────────────────────────────────────
    let userLat = 0;
    let userLon = 0;
    let aiLayer = null;          // Leaflet layer group for AI-highlighted geometry
    let isLoading = false;
    let messageCount = 0;        // hides the intro placeholder after first message

    // ── Location ─────────────────────────────────────────────────────────────────
    function initLocation() {
        if (!navigator.geolocation) return;
        navigator.geolocation.watchPosition(
            ({ coords }) => {
                userLat = coords.latitude;
                userLon = coords.longitude;
            },
            () => {
                userLat = 0;
                userLon = 0;
            },
            { enableHighAccuracy: true, maximumAge: 15000, timeout: 10000 }
        );
    }

    // ── Panel toggle ──────────────────────────────────────────────────────────────
    function togglePanel() {
        const panel = document.getElementById('chatPanel');
        if (!panel) {
            console.error('[ChatPanel] #chatPanel element not found in DOM');
            return;
        }
        const navBtn = document.getElementById('chatToggleNavBtn');
        const icon = document.getElementById('chatToggleIcon');

        const isOpen = panel.classList.toggle('open');

        if (navBtn) navBtn.classList.toggle('panel-open', isOpen);
        if (icon) icon.className = isOpen ? 'bi bi-x-lg' : 'bi bi-robot';

        // Leaflet needs to know the map container resized
        setTimeout(() => globalThis.map?.invalidateSize(), 320);

        if (isOpen) {
            setTimeout(() => document.getElementById('chatInput')?.focus(), 320);
        }
    }

    // ── Send query ────────────────────────────────────────────────────────────────
    async function sendQuery() {
        if (isLoading) return;

        const input = document.getElementById('chatInput');
        const question = input.value.trim();
        if (!question) return;

        // Hide intro on first real message
        if (messageCount === 0) {
            const intro = document.getElementById('chatIntro');
            if (intro) intro.style.display = 'none';
        }
        messageCount++;

        input.value = '';
        appendUserBubble(question);
        showTyping();
        setLoading(true);

        try {
            const res = await fetch(AI_ENDPOINT(), {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...getAuthHeaders()
                },
                body: JSON.stringify({
                    question,
                    user_lat: userLat,
                    user_lon: userLon
                })
            });

          

            if (!res.ok) throw new Error(`Server returned ${res.status}`);

            const data = await res.json();
            removeTyping();

            const rawData = data.raw_data || [];
            const hasGeom = data.contains_routes_geom
                || data.contains_stations_geom
                || data.contains_reports_geom;

            appendAIBubble(data.answer || 'No answer received.', hasGeom, rawData);

            if (hasGeom && rawData.length > 0) {
                highlightOnMap(rawData);
            }

        } catch (err) {
            removeTyping();
            appendErrorBubble('Could not reach the server. Please try again.');
            console.error('[ChatPanel]', err);
        } finally {
            setLoading(false);
        }
    }

    function getAuthHeaders() {
        // Add your auth header here if needed — e.g. JWT from BusApp
        const token = globalThis.BusApp?.getToken?.();
        return token ? { 'Authorization': `Bearer ${token}` } : {};
    }

    // ── Map highlighting ──────────────────────────────────────────────────────────
    function highlightOnMap(rawData) {
        const leafletMap = window.map;
        if (!leafletMap) {
            console.warn('[ChatPanel] window.map not ready');
            return;
        }

        // Create or reuse the dedicated AI layer group
        if (!aiLayer) {
            aiLayer = L.layerGroup().addTo(leafletMap);
        } else {
            aiLayer.clearLayers();
        }

        const bounds = [];

        rawData.forEach(row => {
            if (!row.geom) return;

            let geojson;
            try {
                geojson = typeof row.geom === 'string' ? JSON.parse(row.geom) : row.geom;
            } catch {
                return; // skip unparseable geometry silently
            }

            try {
                switch (row.data_type) {

                    case 'station': {
                        const [lon, lat] = geojson.coordinates;
                        L.circleMarker([lat, lon], {
                            radius: 10,
                            color: '#FFD700',
                            weight: 3,
                            fillColor: '#FFD700',
                            fillOpacity: 0.85
                        })
                            .bindPopup(
                                `<b>${escapeHtml(row.name || 'Station')}</b>` +
                                (row.route_name ? `<br><small>${escapeHtml(row.route_name)}</small>` : '')
                            )
                            .addTo(aiLayer);
                        bounds.push([lat, lon]);
                        break;
                    }

                    case 'route': {
                        // Handle both LineString and MultiLineString
                        const segmentSets = geojson.type === 'MultiLineString'
                            ? geojson.coordinates
                            : [geojson.coordinates];

                        segmentSets.forEach(seg => {
                            const coords = seg.map(([ln, lt]) => [lt, ln]);
                            L.polyline(coords, {
                                color: '#FFD700',
                                weight: 6,
                                opacity: 0.9
                            })
                                .bindPopup(`<b>${escapeHtml(row.name || 'Route')}</b>`)
                                .addTo(aiLayer);
                            bounds.push(...coords);
                        });
                        break;
                    }

                    case 'report': {
                        const [lon, lat] = geojson.coordinates;
                        const icon = L.divIcon({
                            html: `<i class="bi bi-bus-front-fill"
                                      style="color:#FFD700;font-size:22px;
                                             text-shadow:0 2px 6px rgba(0,0,0,0.7);">
                                   </i>`,
                            className: 'bus-marker',
                            iconSize: [22, 22],
                            iconAnchor: [11, 11]
                        });
                        L.marker([lat, lon], { icon })
                            .bindPopup(`<b>${escapeHtml(row.currentstationname || 'Report')}</b>`)
                            .addTo(aiLayer);
                        bounds.push([lat, lon]);
                        break;
                    }

                    default:
                        break;
                }
            } catch (e) {
                console.warn('[ChatPanel] Could not render geometry row:', e, row);
            }
        });

        if (bounds.length) {
            leafletMap.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
        }
    }

    function clearHighlights() {
        aiLayer?.clearLayers();
    }

    // ── DOM helpers ───────────────────────────────────────────────────────────────
    function appendUserBubble(text) {
        getMessages().appendChild(makeBubble('user', escapeHtml(text)));
        scrollToBottom();
    }

    function appendAIBubble(text, hasGeom, rawData) {
        const el = makeBubble(`ai${hasGeom ? ' has-geom' : ''}`, escapeHtml(text).replace(/\n/g, '<br>'));

        if (hasGeom) {
            const badge = document.createElement('div');
            badge.className = 'geom-badge';
            badge.innerHTML = '<i class="bi bi-geo-alt-fill"></i> Shown on map — click to re-highlight';
            const snapshot = rawData.slice(); // capture by value
            badge.addEventListener('click', () => highlightOnMap(snapshot));
            el.appendChild(document.createElement('br'));
            el.appendChild(badge);
        }

        getMessages().appendChild(el);
        scrollToBottom();
    }

    function appendErrorBubble(text) {
        getMessages().appendChild(makeBubble('error', `<i class="bi bi-exclamation-triangle-fill me-2"></i>${escapeHtml(text)}`));
        scrollToBottom();
    }

    function makeBubble(className, htmlContent) {
        const el = document.createElement('div');
        el.className = `chat-bubble ${className}`;
        el.innerHTML = htmlContent;
        return el;
    }

    function showTyping() {
        const el = document.createElement('div');
        el.id = 'chatTyping';
        el.className = 'chat-typing';
        el.innerHTML = '<span></span><span></span><span></span>';
        getMessages().appendChild(el);
        scrollToBottom();
    }

    function removeTyping() {
        document.getElementById('chatTyping')?.remove();
    }

    function setLoading(state) {
        isLoading = state;
        const btn = document.getElementById('chatSendBtn');
        if (btn) btn.disabled = state;
    }

    function getMessages() {
        return document.getElementById('chatMessages');
    }

    function scrollToBottom() {
        const el = getMessages();
        el.scrollTop = el.scrollHeight;
    }

    function escapeHtml(str = '') {
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    // ── Keyboard: Enter to send ───────────────────────────────────────────────────
    function onKeydown(e) {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendQuery();
        }
    }

    // ── Init ──────────────────────────────────────────────────────────────────────
    function init() {
        initLocation();
        document.getElementById('chatInput')?.addEventListener('keydown', onKeydown);
    }

    // Fix: chat.js loads at bottom of <body>, so DOMContentLoaded has ALREADY
    // fired by the time this line runs. Check readyState and call init() directly.
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    // Public API (kept minimal — only what onclick handlers in HTML need)
    return { togglePanel, clearHighlights, sendQuery };
})();

// ── Global functions referenced by HTML onclick attributes ────────────────────
function toggleChat() { ChatPanel.togglePanel(); }
function clearChatHighlights() { ChatPanel.clearHighlights(); }
function submitChatQuery() { ChatPanel.sendQuery(); }