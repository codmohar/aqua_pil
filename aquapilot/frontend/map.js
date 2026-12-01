// AquaPilot Optional Real-World Map View Controller (Phase 2)
// Loaded lazily ONLY when /api/map/config returns { enabled: true }.
// Wrapped in try/catch so Leaflet/tile/geocoder errors stay isolated inside #tab-map.

(function () {
  const LEAFLET_CSS_URL = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css';
  const LEAFLET_JS_URL = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js';
  const LEAFLET_FALLBACK_CSS_URL = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
  const LEAFLET_FALLBACK_JS_URL = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';

  const mapState = {
    config: null,
    map: null,
    tileLayer: null,
    bboxRect: null,
    tileOpacity: 0.60,
    basemapStyle: 'streets',
    isMapHidden: false,
    tilesFailedCount: 0,
    leafletLoaded: false,
    initialized: false,
    pendingObserver: null
  };

  function setStatus(msg, type = 'info') {
    const el = document.getElementById('mapStatusBanner');
    if (!el) return;
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    el.className = `aquapilot-map-status aquapilot-map-status-${type}`;
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  function setOfflineTileWarning(show, customMsg = null) {
    const el = document.getElementById('mapTileOfflineBadge');
    if (!el) return;
    if (show) {
      el.textContent = customMsg || '⚠️ Map tiles need internet (showing schematic background)';
      el.classList.remove('hidden');
    } else {
      el.classList.add('hidden');
    }
  }

  function loadExternalAsset(tag, attrs, timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      const el = document.createElement(tag);
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          reject(new Error('Timed out loading map library'));
        }
      }, timeoutMs);

      Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
      el.onload = () => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve();
        }
      };
      el.onerror = () => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          reject(new Error('Failed to load map library (check internet connection)'));
        }
      };
      document.head.appendChild(el);
    });
  }

  async function ensureLeafletLoaded() {
    if (typeof window.L !== 'undefined' && mapState.leafletLoaded) return true;
    try {
      await loadExternalAsset('link', { rel: 'stylesheet', href: LEAFLET_CSS_URL });
      await loadExternalAsset('script', { src: LEAFLET_JS_URL });
    } catch (_) {
      await loadExternalAsset('link', { rel: 'stylesheet', href: LEAFLET_FALLBACK_CSS_URL });
      await loadExternalAsset('script', { src: LEAFLET_FALLBACK_JS_URL });
    }
    if (typeof window.L === 'undefined') {
      throw new Error('Leaflet library failed to initialize');
    }
    mapState.leafletLoaded = true;
    return true;
  }

  function updateAttributionBar() {
    const bar = document.getElementById('mapAttributionBar');
    if (!bar || !mapState.config) return;
    const basemaps = mapState.config.basemaps || {};
    const entry = basemaps[mapState.basemapStyle] || {};
    const attrHtml = entry.attribution || mapState.config.attribution || '&copy; OpenStreetMap contributors';
    bar.innerHTML = mapState.isMapHidden
      ? `Schematic Blank Canvas (Basemap hidden) • ${attrHtml}`
      : `Basemap Attribution: ${attrHtml}`;
  }

  function applyBasemapLayer() {
    if (!mapState.map || typeof window.L === 'undefined') return;
    if (mapState.tileLayer) {
      mapState.map.removeLayer(mapState.tileLayer);
      mapState.tileLayer = null;
    }

    const basemaps = mapState.config?.basemaps || {};
    const selected = basemaps[mapState.basemapStyle] || {
      url: mapState.config?.tile_url || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: mapState.config?.attribution || '&copy; OpenStreetMap contributors'
    };

    mapState.tilesFailedCount = 0;
    setOfflineTileWarning(!navigator.onLine);

    mapState.tileLayer = window.L.tileLayer(selected.url, {
      maxZoom: 19,
      opacity: mapState.isMapHidden ? 0 : mapState.tileOpacity,
      attribution: selected.attribution
    });

    mapState.tileLayer.on('tileerror', () => {
      mapState.tilesFailedCount += 1;
      if (mapState.tilesFailedCount >= 3 || !navigator.onLine) {
        setOfflineTileWarning(true, '⚠️ Map tiles need internet');
      }
    });
    mapState.tileLayer.on('load', () => {
      if (navigator.onLine && mapState.tilesFailedCount === 0) {
        setOfflineTileWarning(false);
      }
    });

    mapState.tileLayer.addTo(mapState.map);
    updateAttributionBar();
  }

  async function initLeafletInstance() {
    const canvasEl = document.getElementById('mapLeafletCanvas');
    if (!canvasEl || mapState.map) return;

    try {
      await ensureLeafletLoaded();
      mapState.map = window.L.map(canvasEl, {
        center: [20.5937, 78.9629],
        zoom: 5,
        preferCanvas: false,
        zoomControl: true
      });
      applyBasemapLayer();
      setTimeout(() => {
        if (mapState.map) mapState.map.invalidateSize();
      }, 150);
    } catch (err) {
      setOfflineTileWarning(true, '⚠️ Map tiles need internet (Leaflet unavailable offline)');
      setStatus(`Map library could not load (${err.message}). Other AquaPilot screens continue working normally.`, 'warning');
      canvasEl.innerHTML = `
        <div class="aquapilot-map-offline-fallback">
          <div style="font-size:2rem; margin-bottom:8px;">🗺️</div>
          <strong>Map tiles need internet</strong>
          <p class="text-xs text-muted" style="margin-top:6px;">
            Offline fallback active. Existing SVG Digital Twin and all operational workflows remain fully available.
          </p>
        </div>
      `;
    }
  }

  async function runAreaSearch() {
    const input = document.getElementById('mapSearchInput');
    const q = (input ? input.value : '').trim();
    if (!q || q.length < 2) {
      setStatus('Please enter an area, ward, or city name (at least 2 characters).', 'warning');
      return;
    }

    const btn = document.getElementById('mapSearchBtn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Searching...';
    }
    setStatus(`Searching "${q}" via geocoder...`, 'info');

    try {
      const res = await fetch(`/api/map/geocode?q=${encodeURIComponent(q)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || 'Area search failed.');
      }
      if (!data.ok || !data.results || data.results.length === 0) {
        setStatus(data.message || `No matching location found for "${q}".`, 'warning');
        renderSearchResults([]);
        return;
      }

      renderSearchResults(data.results);
      focusGeocodeResult(data.results[0]);
      setStatus(`Centered on: ${data.results[0].display_name}${data.cached ? ' (cached)' : ''}`, 'success');
    } catch (err) {
      setStatus(err.message || 'Geocoding failed. Check internet connection.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '🔍 Search Area';
      }
    }
  }

  function renderSearchResults(results) {
    const box = document.getElementById('mapSearchResults');
    if (!box) return;
    if (!results || results.length <= 1) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    box.classList.remove('hidden');
    box.innerHTML = `<span class="text-xs text-muted">Matches:</span>` +
      results.map((r, idx) => `
        <button type="button" class="btn btn-xs btn-outline" data-geo-idx="${idx}">
          ${r.display_name.split(',').slice(0, 2).join(',')}
        </button>
      `).join('');

    box.querySelectorAll('button[data-geo-idx]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.getAttribute('data-geo-idx'), 10);
        if (results[idx]) focusGeocodeResult(results[idx]);
      });
    });
  }

  function focusGeocodeResult(item) {
    if (!item || !item.bbox) return;
    const bb = item.bbox;
    if (mapState.map && typeof window.L !== 'undefined') {
      const bounds = window.L.latLngBounds([bb.south, bb.west], [bb.north, bb.east]);
      mapState.map.flyToBounds(bounds, { padding: [24, 24], maxZoom: 16 });
      if (mapState.bboxRect) {
        mapState.map.removeLayer(mapState.bboxRect);
      }
      mapState.bboxRect = window.L.rectangle(bounds, {
        color: '#0284c7',
        weight: 2,
        dashArray: '6 4',
        fillOpacity: 0.06
      }).addTo(mapState.map);
    }
  }

  function setupPanelControls() {
    const searchBtn = document.getElementById('mapSearchBtn');
    const searchInput = document.getElementById('mapSearchInput');
    const opacitySlider = document.getElementById('mapTileOpacity');
    const opacityVal = document.getElementById('mapTileOpacityVal');
    const basemapSelect = document.getElementById('mapBasemapSelect');
    const hideBtn = document.getElementById('mapToggleHideBtn');

    if (searchBtn) searchBtn.addEventListener('click', runAreaSearch);
    if (searchInput) {
      searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          runAreaSearch();
        }
      });
    }

    if (opacitySlider) {
      opacitySlider.addEventListener('input', () => {
        const pct = parseInt(opacitySlider.value, 10);
        mapState.tileOpacity = isNaN(pct) ? 0.60 : pct / 100.0;
        if (opacityVal) opacityVal.textContent = `${pct}%`;
        if (mapState.tileLayer && !mapState.isMapHidden) {
          mapState.tileLayer.setOpacity(mapState.tileOpacity);
        }
      });
    }

    if (basemapSelect) {
      basemapSelect.addEventListener('change', () => {
        mapState.basemapStyle = basemapSelect.value || 'streets';
        applyBasemapLayer();
      });
    }

    if (hideBtn) {
      hideBtn.addEventListener('click', () => {
        mapState.isMapHidden = !mapState.isMapHidden;
        hideBtn.textContent = mapState.isMapHidden ? '🗺️ Show map' : '🙈 Hide map';
        const canvasEl = document.getElementById('mapLeafletCanvas');
        if (canvasEl) {
          canvasEl.classList.toggle('aquapilot-map-blank-bg', mapState.isMapHidden);
        }
        if (mapState.tileLayer) {
          mapState.tileLayer.setOpacity(mapState.isMapHidden ? 0 : mapState.tileOpacity);
        }
        updateAttributionBar();
      });
    }

    window.addEventListener('online', () => setOfflineTileWarning(false));
    window.addEventListener('offline', () => setOfflineTileWarning(true, '⚠️ Map tiles need internet'));
  }

  function observeTabActivation() {
    const tabEl = document.getElementById('tab-map');
    if (!tabEl || mapState.pendingObserver) return;

    const activateIfVisible = () => {
      if (tabEl.classList.contains('active')) {
        if (!mapState.map) {
          initLeafletInstance();
        } else {
          setTimeout(() => {
            if (mapState.map) mapState.map.invalidateSize();
          }, 80);
        }
      }
    };

    mapState.pendingObserver = new MutationObserver(activateIfVisible);
    mapState.pendingObserver.observe(tabEl, { attributes: true, attributeFilter: ['class'] });
    activateIfVisible();
  }

  window.initAquaMapView = function initAquaMapView(config) {
    const root = document.getElementById('mapViewRoot');
    if (!root) return;

    try {
      mapState.config = config || {};
      mapState.tileOpacity = typeof config?.default_tile_opacity === 'number' ? config.default_tile_opacity : 0.60;
      const defaultPct = Math.round(mapState.tileOpacity * 100);

      root.innerHTML = `
        <div class="aquapilot-map-panel">
          <div class="aquapilot-map-header">
            <div>
              <h3 style="margin:0;">🌍 Real-World Map View</h3>
              <p class="text-xs text-muted" style="margin:3px 0 0 0;">
                Search any municipal area, switch basemaps, adjust map opacity, or hide tiles for schematic contrast.
              </p>
            </div>
            <div class="aquapilot-map-badges">
              <span id="mapTileOfflineBadge" class="badge badge-warning hidden">⚠️ Map tiles need internet</span>
              <span class="badge badge-outline">Approximate overlay</span>
            </div>
          </div>

          <!-- Controls & Area Search Bar -->
          <div class="aquapilot-map-toolbar">
            <div class="aquapilot-map-search-group">
              <input type="text" id="mapSearchInput" class="input-text" placeholder="Search area, ward, or city (e.g. Indiranagar, Bengaluru)">
              <button type="button" id="mapSearchBtn" class="btn btn-primary btn-sm">🔍 Search Area</button>
            </div>

            <div class="aquapilot-map-controls-group">
              <label class="text-xs font-bold" for="mapBasemapSelect">Basemap:</label>
              <select id="mapBasemapSelect" class="form-select input-sm">
                <option value="streets">Streets</option>
                <option value="light">Light</option>
              </select>

              <label class="text-xs font-bold" for="mapTileOpacity">Map Opacity: <span id="mapTileOpacityVal">${defaultPct}%</span></label>
              <input type="range" id="mapTileOpacity" min="0" max="100" value="${defaultPct}" style="width:110px;">

              <button type="button" id="mapToggleHideBtn" class="btn btn-outline btn-sm">🙈 Hide map</button>
            </div>
          </div>

          <div id="mapSearchResults" class="aquapilot-map-results hidden"></div>
          <div id="mapStatusBanner" class="aquapilot-map-status hidden"></div>

          <!-- Leaflet Canvas Box (explicit height, strictly bounded z-index) -->
          <div id="mapLeafletCanvas" class="aquapilot-map-canvas-box"></div>

          <div id="mapAttributionBar" class="aquapilot-map-footer text-xs text-muted">
            Basemap Attribution: ${config?.attribution || '&copy; OpenStreetMap contributors'}
          </div>
        </div>
      `;

      setupPanelControls();
      observeTabActivation();
      mapState.initialized = true;
    } catch (err) {
      root.innerHTML = `
        <div class="aquapilot-map-error">
          Map view encountered an error: ${err.message || 'Unknown error'}. All other AquaPilot views remain unaffected.
        </div>
      `;
    }
  };
})();
