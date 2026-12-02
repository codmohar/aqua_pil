// AquaPilot Optional Real-World Map View Controller (Phase 4: Pipeline Overlay & Canvas Mode)
// Loaded lazily ONLY when /api/map/config returns { enabled: true }.
// Wrapped in try/catch so Leaflet/tile/geocoder errors stay isolated inside #tab-map.

(function () {
  const LEAFLET_CSS_URL = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css';
  const LEAFLET_JS_URL = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js';
  const LEAFLET_FALLBACK_CSS_URL = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
  const LEAFLET_FALLBACK_JS_URL = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
  const APPROX_DISCLAIMER = 'Approximate placement. Verify against a GIS survey before field use';
  const M_PER_DEG_LAT = 111320.0;
  const JUNCTION_MIN_ZOOM = 14;
  const LABEL_MIN_ZOOM = 16;

  const mapState = {
    config: null,
    map: null,
    tileLayer: null,
    bboxRect: null,
    placementGroup: null,
    footprintPoly: null,
    centerMarker: null,
    swMarker: null,
    neMarker: null,
    tileOpacity: 0.60,
    pipeOpacity: 0.90,
    basemapStyle: 'streets',
    isMapHidden: false,
    tilesFailedCount: 0,
    leafletLoaded: false,
    initialized: false,
    pendingObserver: null,
    // Placement state
    placement: null,
    rawBounds: null,
    networkId: null,
    networkName: '',
    networkVersion: 1,
    areaName: '',
    mode: 'fit_to_area',
    draftBbox: null,
    initialDraftBbox: null,
    scaleMultiplier: 1.0,
    rotationDeg: 0.0,
    drawMode: false,
    drawFirstCorner: null,
    // Phase 4 overlay layers & performance state
    layersData: null,
    canvasRenderer: null,
    pipesGroup: null,
    junctionsGroup: null,
    sourcesGroup: null,
    valvesGroup: null,
    sensorsGroup: null,
    facilitiesGroup: null,
    labelsGroup: null,
    highlightGroup: null,
    liveAlertGroup: null,
    myLocationGroup: null,
    featureIndex: new Map(),
    pipeLayerEntries: [],
    networkBounds: null,
    drawGeneration: 0,
    fetchDebounceTimer: null,
    zoomDebounceTimer: null,
    livePollTimer: null,
    // Phase 5 live alert & engineer state
    burstPipeSet: new Set(),
    suspectedPipeSet: new Set(),
    engineerJobPipeSet: new Set(),
    engineerFocusPipeId: null,
    engineerJobs: [],
    hasAutoFocusedEngineerJob: false,
    myLocationEnabled: false,
    // Phase 7 2-point anchor & EPSG state
    hasUnsavedDraftFit: false,
    nodeOptions: [],
    twoPointPickingStep: null,
    anchorPt1: null,
    anchorPt2: null,
    anchorGroup: null,
    toggles: {
      pipes: true,
      junctions: true,
      sources: true,
      valves: true,
      sensors: true,
      facilities: true,
      zones: false
    }
  };

  function escapeHtml(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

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

  // --- Phase 3: Local Metric Aspect-Preserving Transform & Placement ---

  function metersPerDegLon(lat) {
    const clamped = Math.max(-85, Math.min(85, Number(lat) || 0));
    return M_PER_DEG_LAT * Math.max(0.05, Math.cos((clamped * Math.PI) / 180.0));
  }

  function shrinkGeocodeBbox(bb) {
    const cLat = (bb.south + bb.north) / 2.0;
    const cLon = (bb.west + bb.east) / 2.0;
    const halfLat = Math.max(0.004, Math.min(0.06, (bb.north - bb.south) * 0.22));
    const halfLon = Math.max(0.004, Math.min(0.06, (bb.east - bb.west) * 0.22));
    return {
      south: Number(Math.max(-85, cLat - halfLat).toFixed(6)),
      north: Number(Math.min(85, cLat + halfLat).toFixed(6)),
      west: Number(Math.max(-180, cLon - halfLon).toFixed(6)),
      east: Number(Math.min(180, cLon + halfLon).toFixed(6))
    };
  }

  function transformXYToLatLonLocal(x, y, bbox, rawBounds, scaleMult, rotDeg) {
    const rb = rawBounds || { min_x: 0, max_x: 100, min_y: 0, max_y: 100, width: 100, height: 100, cx: 50, cy: 50 };
    const cLat = (bbox.south + bbox.north) / 2.0;
    const cLon = (bbox.west + bbox.east) / 2.0;
    const mLon = metersPerDegLon(cLat);
    const bboxWm = Math.max(1.0, (bbox.east - bbox.west) * mLon);
    const bboxHm = Math.max(1.0, (bbox.north - bbox.south) * M_PER_DEG_LAT);
    const rawW = Math.max(Number(rb.width) || 1.0, 1e-6);
    const rawH = Math.max(Number(rb.height) || 1.0, 1e-6);

    const uniformScale = (Number(scaleMult) || 1.0) * Math.min(bboxWm / rawW, bboxHm / rawH);
    const rad = ((Number(rotDeg) || 0.0) * Math.PI) / 180.0;
    const cosR = Math.cos(rad);
    const sinR = Math.sin(rad);

    const dxRaw = x - Number(rb.cx || 0);
    const dyRaw = y - Number(rb.cy || 0);
    const eastM = uniformScale * (dxRaw * cosR - dyRaw * sinR);
    const northM = uniformScale * (dxRaw * sinR + dyRaw * cosR);

    return [
      Math.max(-85, Math.min(85, cLat + northM / M_PER_DEG_LAT)),
      Math.max(-180, Math.min(180, cLon + eastM / mLon))
    ];
  }

  function updatePlacementUIState() {
    const discEl = document.getElementById('mapApproxDisclaimer');
    const infoBadge = document.getElementById('mapPlacementInfoBadge');
    const editControls = document.getElementById('mapPlacementEditControls');
    const quickEditBtns = document.getElementById('mapQuickEditBtns');
    const burstCtrl = document.getElementById('mapBurstController');
    const readOnlyNote = document.getElementById('mapPlacementReadOnlyNote');
    const scaleSlider = document.getElementById('mapScaleSlider');
    const scaleVal = document.getElementById('mapScaleVal');
    const rotSlider = document.getElementById('mapRotationSlider');
    const rotVal = document.getElementById('mapRotationVal');

    const isDirect = mapState.mode === 'wgs84_direct';
    if (discEl) {
      discEl.classList.toggle('wgs84-exact', isDirect);
      discEl.textContent = isDirect
        ? '✅ WGS84 Direct'
        : `⚠️ ${APPROX_DISCLAIMER}`;
    }

    if (infoBadge) {
      const savedTxt = mapState.placement?.saved ? 'Saved' : (mapState.draftBbox ? 'Draft' : 'Unplaced');
      infoBadge.textContent = `${mapState.networkName || mapState.networkId || 'Network'} v${mapState.networkVersion} • ${savedTxt}`;
    }

    const canEdit = Boolean(mapState.config?.can_edit) && !isDirect;
    if (editControls) editControls.classList.toggle('hidden', !canEdit);
    if (quickEditBtns) quickEditBtns.classList.toggle('hidden', !canEdit);
    if (burstCtrl) burstCtrl.classList.toggle('hidden', !Boolean(mapState.config?.can_edit));
    if (readOnlyNote) {
      if (isDirect) {
        readOnlyNote.textContent = 'WGS84 direct coordinates';
        readOnlyNote.classList.remove('hidden');
      } else if (!mapState.config?.can_edit) {
        readOnlyNote.textContent = '🔒 Read-only view';
        readOnlyNote.classList.remove('hidden');
      } else {
        readOnlyNote.classList.add('hidden');
      }
    }

    if (scaleSlider) scaleSlider.value = String(Math.round((mapState.scaleMultiplier || 1.0) * 100));
    if (scaleVal) scaleVal.textContent = `${(mapState.scaleMultiplier || 1.0).toFixed(2)}x`;
    if (rotSlider) rotSlider.value = String(Math.round(mapState.rotationDeg || 0));
    if (rotVal) rotVal.textContent = `${Math.round(mapState.rotationDeg || 0)}°`;
  }

  function renderPlacementLayers(flyTo = false) {
    if (!mapState.map || typeof window.L === 'undefined') return;
    if (!mapState.placementGroup) {
      mapState.placementGroup = window.L.layerGroup().addTo(mapState.map);
    }
    mapState.placementGroup.clearLayers();
    mapState.bboxRect = null;
    mapState.footprintPoly = null;
    mapState.centerMarker = null;
    mapState.swMarker = null;
    mapState.neMarker = null;

    const bb = mapState.draftBbox;
    if (!bb) return;

    const bounds = window.L.latLngBounds([bb.south, bb.west], [bb.north, bb.east]);
    mapState.bboxRect = window.L.rectangle(bounds, {
      color: '#0284c7',
      weight: 1.5,
      dashArray: '6 4',
      fillOpacity: 0.03,
      interactive: false
    }).addTo(mapState.placementGroup);

    const rb = mapState.rawBounds;
    if (rb && mapState.mode !== 'wgs84_direct') {
      const cornersLatLng = [
        [rb.min_x, rb.min_y],
        [rb.max_x, rb.min_y],
        [rb.max_x, rb.max_y],
        [rb.min_x, rb.max_y]
      ].map(([x, y]) =>
        transformXYToLatLonLocal(x, y, bb, rb, mapState.scaleMultiplier, mapState.rotationDeg)
      );
      mapState.footprintPoly = window.L.polygon(cornersLatLng, {
        color: '#059669',
        weight: 1,
        dashArray: '3 3',
        fillColor: '#10b981',
        fillOpacity: 0.04,
        interactive: false
      }).addTo(mapState.placementGroup);
    }

    if (mapState.config?.can_edit && mapState.mode !== 'wgs84_direct') {
      const cLat = (bb.south + bb.north) / 2.0;
      const cLon = (bb.west + bb.east) / 2.0;

      const moveIcon = window.L.divIcon({
        className: 'aquapilot-drag-handle',
        html: '✋',
        iconSize: [22, 22],
        iconAnchor: [11, 11]
      });
      mapState.centerMarker = window.L.marker([cLat, cLon], { icon: moveIcon, draggable: true })
        .bindTooltip('Drag to move network placement')
        .addTo(mapState.placementGroup);

      mapState.centerMarker.on('drag', (ev) => {
        const pos = ev.target.getLatLng();
        const halfLat = (mapState.draftBbox.north - mapState.draftBbox.south) / 2.0;
        const halfLon = (mapState.draftBbox.east - mapState.draftBbox.west) / 2.0;
        mapState.draftBbox = {
          south: Number(Math.max(-85, pos.lat - halfLat).toFixed(6)),
          north: Number(Math.min(85, pos.lat + halfLat).toFixed(6)),
          west: Number(Math.max(-180, pos.lng - halfLon).toFixed(6)),
          east: Number(Math.min(180, pos.lng + halfLon).toFixed(6))
        };
        updatePlacementOverlayGeometryOnly();
      });
      mapState.centerMarker.on('dragend', () => {
        renderPlacementLayers(false);
        scheduleLayersRefresh();
      });

      const cornerIcon = window.L.divIcon({
        className: 'aquapilot-corner-handle',
        html: '',
        iconSize: [14, 14],
        iconAnchor: [7, 7]
      });

      mapState.swMarker = window.L.marker([bb.south, bb.west], { icon: cornerIcon, draggable: true })
        .bindTooltip('Drag SW corner to resize')
        .addTo(mapState.placementGroup);
      mapState.swMarker.on('drag', (ev) => {
        const pos = ev.target.getLatLng();
        const cur = mapState.draftBbox;
        mapState.draftBbox = {
          south: Number(Math.min(cur.north - 0.0005, Math.max(-85, pos.lat)).toFixed(6)),
          north: cur.north,
          west: Number(Math.min(cur.east - 0.0005, Math.max(-180, pos.lng)).toFixed(6)),
          east: cur.east
        };
        updatePlacementOverlayGeometryOnly();
      });
      mapState.swMarker.on('dragend', () => {
        renderPlacementLayers(false);
        scheduleLayersRefresh();
      });

      mapState.neMarker = window.L.marker([bb.north, bb.east], { icon: cornerIcon, draggable: true })
        .bindTooltip('Drag NE corner to resize')
        .addTo(mapState.placementGroup);
      mapState.neMarker.on('drag', (ev) => {
        const pos = ev.target.getLatLng();
        const cur = mapState.draftBbox;
        mapState.draftBbox = {
          south: cur.south,
          north: Number(Math.max(cur.south + 0.0005, Math.min(85, pos.lat)).toFixed(6)),
          west: cur.west,
          east: Number(Math.max(cur.west + 0.0005, Math.min(180, pos.lng)).toFixed(6))
        };
        updatePlacementOverlayGeometryOnly();
      });
      mapState.neMarker.on('dragend', () => {
        renderPlacementLayers(false);
        scheduleLayersRefresh();
      });
    }

    if (flyTo) {
      mapState.map.flyToBounds(bounds, { padding: [32, 32], maxZoom: 16 });
    }
  }

  function updatePlacementOverlayGeometryOnly() {
    const bb = mapState.draftBbox;
    if (!bb) return;
    if (mapState.bboxRect) {
      mapState.bboxRect.setBounds([[bb.south, bb.west], [bb.north, bb.east]]);
    }
    if (mapState.footprintPoly && mapState.rawBounds && mapState.mode !== 'wgs84_direct') {
      const rb = mapState.rawBounds;
      const cornersLatLng = [
        [rb.min_x, rb.min_y],
        [rb.max_x, rb.min_y],
        [rb.max_x, rb.max_y],
        [rb.min_x, rb.max_y]
      ].map(([x, y]) => transformXYToLatLonLocal(x, y, bb, rb, mapState.scaleMultiplier, mapState.rotationDeg));
      mapState.footprintPoly.setLatLngs(cornersLatLng);
    }
    if (mapState.centerMarker) {
      mapState.centerMarker.setLatLng([(bb.south + bb.north) / 2.0, (bb.west + bb.east) / 2.0]);
    }
    if (mapState.swMarker) mapState.swMarker.setLatLng([bb.south, bb.west]);
    if (mapState.neMarker) mapState.neMarker.setLatLng([bb.north, bb.east]);
  }

  // --- Phase 4: Pipeline & Infrastructure Overlay ---

  function ensureLayerGroups() {
    if (!mapState.map || typeof window.L === 'undefined') return;
    if (!mapState.pipesGroup) mapState.pipesGroup = window.L.layerGroup().addTo(mapState.map);
    if (!mapState.junctionsGroup) mapState.junctionsGroup = window.L.layerGroup();
    if (!mapState.sourcesGroup) mapState.sourcesGroup = window.L.layerGroup().addTo(mapState.map);
    if (!mapState.valvesGroup) mapState.valvesGroup = window.L.layerGroup().addTo(mapState.map);
    if (!mapState.sensorsGroup) mapState.sensorsGroup = window.L.layerGroup().addTo(mapState.map);
    if (!mapState.facilitiesGroup) mapState.facilitiesGroup = window.L.layerGroup().addTo(mapState.map);
    if (!mapState.labelsGroup) mapState.labelsGroup = window.L.layerGroup();
    if (!mapState.highlightGroup) mapState.highlightGroup = window.L.layerGroup().addTo(mapState.map);
    if (!mapState.liveAlertGroup) mapState.liveAlertGroup = window.L.layerGroup().addTo(mapState.map);
    if (!mapState.myLocationGroup) mapState.myLocationGroup = window.L.layerGroup().addTo(mapState.map);
  }

  function clearPipelineLayers() {
    mapState.drawGeneration += 1;
    mapState.featureIndex.clear();
    mapState.pipeLayerEntries = [];
    [
      mapState.pipesGroup,
      mapState.junctionsGroup,
      mapState.sourcesGroup,
      mapState.valvesGroup,
      mapState.sensorsGroup,
      mapState.facilitiesGroup,
      mapState.labelsGroup,
      mapState.highlightGroup,
      mapState.liveAlertGroup
    ].forEach((grp) => {
      if (grp) grp.clearLayers();
    });
  }

  function buildFeaturePopupHtml(props) {
    const ftype = props.feature_type || 'feature';
    if (ftype === 'pipe' || ftype === 'pump' || ftype === 'valve' && props.start) {
      const flowTxt = props.flow_lps != null ? `${props.flow_lps} L/s` : '—';
      return `
        <div style="min-width:190px; font-size:12px;">
          <strong>Pipe / Link: ${escapeHtml(props.id)}</strong> (${escapeHtml(ftype.toUpperCase())})<br>
          Route: <code>${escapeHtml(props.start)}</code> → <code>${escapeHtml(props.end)}</code><br>
          Diameter: <b>${escapeHtml(props.diameter_mm)} mm</b> • Length: <b>${escapeHtml(props.length_m)} m</b><br>
          Zone: ${escapeHtml(props.zone || 'General')}<br>
          Current Flow: <b>${escapeHtml(flowTxt)}</b> • Status: <b>${escapeHtml(props.status || 'OPEN')}</b>
        </div>
      `;
    }
    if (ftype === 'facility') {
      const pTxt = props.pressure_m != null ? `${props.pressure_m} m` : '—';
      return `
        <div style="min-width:190px; font-size:12px;">
          <strong>${escapeHtml(props.name || props.id)}</strong> (${escapeHtml(props.facility_type)})<br>
          Node: <code>${escapeHtml(props.node_id)}</code> • Priority: <b>${escapeHtml(props.priority_level || 'CRITICAL')}</b><br>
          Live Pressure: <b>${escapeHtml(pTxt)}</b> (Min: ${escapeHtml(props.min_pressure_m)} m)
        </div>
      `;
    }
    if (ftype === 'sensor') {
      const rTxt = props.reading != null ? `${props.reading} ${props.unit}` : '—';
      return `
        <div style="min-width:180px; font-size:12px;">
          <strong>Sensor ${escapeHtml(props.id)}</strong> (${escapeHtml(props.sensor_kind)})<br>
          Target: <code>${escapeHtml(props.target_id)}</code><br>
          Live Reading: <b>${escapeHtml(rTxt)}</b>
        </div>
      `;
    }
    if (ftype === 'valve') {
      return `
        <div style="min-width:180px; font-size:12px;">
          <strong>Valve ${escapeHtml(props.label || props.id)}</strong><br>
          Target Pipe: <code>${escapeHtml(props.target_pipe || '—')}</code><br>
          Type: ${props.is_native ? 'Native EPANET Valve' : 'Isolation Valve'} • Status: <b>${escapeHtml(props.status || 'OPEN')}</b>
        </div>
      `;
    }
    const pTxt = props.pressure_m != null ? `${props.pressure_m} m` : '—';
    return `
      <div style="min-width:180px; font-size:12px;">
        <strong>${escapeHtml(ftype.toUpperCase())}: ${escapeHtml(props.id)}</strong><br>
        Zone: ${escapeHtml(props.zone || 'General')}<br>
        Elevation: ${escapeHtml(props.elevation_m)} m • Demand: ${escapeHtml(props.base_demand_lps)} L/s<br>
        Current Pressure: <b>${escapeHtml(pTxt)}</b>
      </div>
    `;
  }

  function showSelectionDetails(props) {
    const card = document.getElementById('mapSelectionDetails');
    if (card && props) {
      card.classList.remove('hidden');
      card.innerHTML = buildFeaturePopupHtml(props);
    }
    if (props && (props.feature_type === 'pipe' || props.start)) {
      const sel = document.getElementById('mapBurstPipeSelect');
      if (sel && Array.from(sel.options).some((o) => o.value === String(props.id))) {
        sel.value = String(props.id);
      }
    }
  }

  function getPipeWeight(diameterMm) {
    const d = Number(diameterMm) || 150;
    return Math.max(1.8, Math.min(7.5, d / 110.0));
  }

  function getPipeColor(props) {
    const pid = String(props.id || '');
    if (props.is_burst || props.is_suspected || mapState.burstPipeSet.has(pid) || mapState.suspectedPipeSet.has(pid)) {
      return '#dc2626';
    }
    if (props.is_engineer_job || mapState.engineerJobPipeSet.has(pid)) {
      return '#f59e0b';
    }
    if (mapState.toggles.zones && props.zone_color) {
      return props.zone_color;
    }
    if (props.feature_type === 'pump') return '#7c3aed';
    if (props.feature_type === 'valve') return '#d97706';
    return '#0284c7';
  }

  function renderZoneLegend(zones) {
    const leg = document.getElementById('mapZoneLegend');
    if (!leg) return;
    if (!mapState.toggles.zones || !zones || zones.length === 0) {
      leg.classList.add('hidden');
      leg.innerHTML = '';
      return;
    }
    leg.classList.remove('hidden');
    leg.innerHTML = `<span class="text-xs font-bold">Zones:</span>` +
      zones.map((z) => `
        <span class="aquapilot-zone-chip">
          <span class="aquapilot-zone-swatch" style="background:${escapeHtml(z.color)};"></span>
          <span>${escapeHtml(z.name)} (${z.node_count})</span>
        </span>
      `).join('');
  }

  function syncZoomDependentLayers() {
    if (!mapState.map) return;
    const zoom = mapState.map.getZoom();

    if (mapState.junctionsGroup) {
      const shouldShowJunctions = mapState.toggles.junctions && zoom >= JUNCTION_MIN_ZOOM;
      const onMap = mapState.map.hasLayer(mapState.junctionsGroup);
      if (shouldShowJunctions && !onMap) mapState.junctionsGroup.addTo(mapState.map);
      if (!shouldShowJunctions && onMap) mapState.map.removeLayer(mapState.junctionsGroup);
    }

    if (mapState.labelsGroup) {
      const shouldShowLabels = zoom >= LABEL_MIN_ZOOM;
      const onMap = mapState.map.hasLayer(mapState.labelsGroup);
      if (shouldShowLabels && !onMap) mapState.labelsGroup.addTo(mapState.map);
      if (!shouldShowLabels && onMap) mapState.map.removeLayer(mapState.labelsGroup);
    }
  }

  function syncLayerGroupVisibility() {
    if (!mapState.map) return;
    const pairs = [
      [mapState.pipesGroup, mapState.toggles.pipes],
      [mapState.sourcesGroup, mapState.toggles.sources],
      [mapState.valvesGroup, mapState.toggles.valves],
      [mapState.sensorsGroup, mapState.toggles.sensors],
      [mapState.facilitiesGroup, mapState.toggles.facilities]
    ];
    pairs.forEach(([grp, visible]) => {
      if (!grp) return;
      const has = mapState.map.hasLayer(grp);
      if (visible && !has) grp.addTo(mapState.map);
      if (!visible && has) mapState.map.removeLayer(grp);
    });
    syncZoomDependentLayers();
  }

  function makeAssetIcon(emoji, borderColor) {
    return window.L.divIcon({
      className: 'aquapilot-asset-icon',
      html: `<span style="line-height:1;">${emoji}</span>`,
      iconSize: [22, 22],
      iconAnchor: [11, 11],
      bgPos: borderColor
    });
  }

  async function renderOverlayLayers(data, flyTo = false) {
    if (!mapState.map || typeof window.L === 'undefined') return;
    ensureLayerGroups();
    clearPipelineLayers();

    mapState.layersData = data;
    const gen = mapState.drawGeneration;
    const renderBadge = document.getElementById('mapRenderModeBadge');

    if (!data || !data.placed || !data.layers) {
      if (renderBadge) renderBadge.textContent = 'No overlay placed';
      renderZoneLegend([]);
      updateEngineerAndAlertBanners([]);
      return;
    }

    // Sync initial Phase 5 alert & engineer context from /api/map/layers
    const alertsObj = data.alerts || {};
    mapState.burstPipeSet = new Set(alertsObj.burst_pipe_ids || []);
    mapState.suspectedPipeSet = new Set(alertsObj.suspected_pipe_ids || []);
    const engObj = data.engineer_view || {};
    mapState.engineerJobPipeSet = new Set(engObj.job_pipe_ids || []);
    mapState.engineerFocusPipeId = engObj.focus_pipe_id || null;
    mapState.engineerJobs = engObj.jobs || [];

    const useCanvas = Boolean(data.use_canvas_recommended || (data.pipe_count || 0) > 2000);
    if (useCanvas && !mapState.canvasRenderer) {
      mapState.canvasRenderer = window.L.canvas({ padding: 0.5 });
    }
    const vectorOpts = useCanvas ? { renderer: mapState.canvasRenderer } : {};

    if (renderBadge) {
      renderBadge.textContent = useCanvas
        ? `Canvas Mode (${data.pipe_count} pipes)`
        : `Vector Mode (${data.pipe_count} pipes)`;
    }
    renderZoneLegend(data.zones || []);

    const layers = data.layers;
    const boundsPts = [];

    // 1. Pipes in chunked animation frames (with white halo contrast)
    const pipes = layers.pipes?.features || [];
    populateBurstPipeDropdown(pipes);
    const chunkSize = 350;
    for (let i = 0; i < pipes.length; i += chunkSize) {
      if (gen !== mapState.drawGeneration) return;
      const slice = pipes.slice(i, i + chunkSize);
      slice.forEach((feat) => {
        const coords = (feat.geometry?.coordinates || []).map(([lon, lat]) => [lat, lon]);
        if (coords.length < 2) return;
        boundsPts.push(...coords);

        const props = feat.properties || {};
        const pid = String(props.id || '');
        const isAlertPipe = Boolean(
          props.is_burst || props.is_suspected ||
          mapState.burstPipeSet.has(pid) || mapState.suspectedPipeSet.has(pid)
        );
        const isJobPipe = Boolean(props.is_engineer_job || mapState.engineerJobPipeSet.has(pid));
        const baseWeight = getPipeWeight(props.diameter_mm);
        const weight = isAlertPipe ? Math.max(baseWeight + 2.2, 5.5) : (isJobPipe ? baseWeight + 1.4 : baseWeight);
        const color = getPipeColor(props);

        // White halo for contrast over street basemaps
        const halo = window.L.polyline(coords, {
          ...vectorOpts,
          color: '#ffffff',
          weight: weight + 2.6,
          opacity: mapState.pipeOpacity * 0.85,
          interactive: false
        });
        halo.addTo(mapState.pipesGroup);

        const line = window.L.polyline(coords, {
          ...vectorOpts,
          color,
          weight,
          opacity: mapState.pipeOpacity,
          className: isAlertPipe ? 'aquapilot-burst-pipe' : ''
        });
        line.bindPopup(() => buildFeaturePopupHtml(props));
        line.on('click', () => showSelectionDetails(props));
        line.addTo(mapState.pipesGroup);

        const mid = coords[Math.floor(coords.length / 2)];
        mapState.pipeLayerEntries.push({ id: pid, line, props, mid, baseWeight });
        mapState.featureIndex.set(pid.toLowerCase(), {
          layer: line,
          latlng: mid,
          props
        });

        // Pipe ID label (hidden until zoom >= 16)
        if (!useCanvas && coords.length >= 2) {
          const lbl = window.L.tooltip({
            permanent: true,
            direction: 'center',
            className: 'aquapilot-pipe-label'
          }).setLatLng(mid).setContent(escapeHtml(props.id));
          lbl.addTo(mapState.labelsGroup);
        }
      });

      if (i + chunkSize < pipes.length) {
        await new Promise((r) => window.requestAnimationFrame(r));
      }
    }
    if (gen !== mapState.drawGeneration) return;

    // 2. Junctions (shown when zoomed in >= 14, rendered on Canvas if large)
    const junctions = layers.junctions?.features || [];
    for (let i = 0; i < junctions.length; i += 500) {
      if (gen !== mapState.drawGeneration) return;
      junctions.slice(i, i + 500).forEach((feat) => {
        const [lon, lat] = feat.geometry?.coordinates || [];
        if (lat == null || lon == null) return;
        const props = feat.properties || {};
        const color = mapState.toggles.zones && props.zone_color ? props.zone_color : '#0369a1';
        const dot = window.L.circleMarker([lat, lon], {
          ...vectorOpts,
          radius: 3.5,
          color: '#ffffff',
          weight: 1.2,
          fillColor: color,
          fillOpacity: mapState.pipeOpacity
        });
        dot.bindPopup(() => buildFeaturePopupHtml(props));
        dot.on('click', () => showSelectionDetails(props));
        dot.addTo(mapState.junctionsGroup);
        mapState.featureIndex.set(String(props.id).toLowerCase(), {
          layer: dot,
          latlng: [lat, lon],
          props
        });
      });
      if (i + 500 < junctions.length) {
        await new Promise((r) => window.requestAnimationFrame(r));
      }
    }
    if (gen !== mapState.drawGeneration) return;

    // 3. Reservoirs, Tanks, Pumps
    (layers.sources?.features || []).forEach((feat) => {
      const [lon, lat] = feat.geometry?.coordinates || [];
      if (lat == null || lon == null) return;
      const props = feat.properties || {};
      const icon = makeAssetIcon(props.feature_type === 'reservoir' ? '🟦' : '🛢️', '#1d4ed8');
      const m = window.L.marker([lat, lon], { icon });
      m.bindPopup(() => buildFeaturePopupHtml(props));
      m.on('click', () => showSelectionDetails(props));
      m.addTo(mapState.sourcesGroup);
      mapState.featureIndex.set(String(props.id).toLowerCase(), { layer: m, latlng: [lat, lon], props });
    });

    (layers.pumps?.features || []).forEach((feat) => {
      const [lon, lat] = feat.geometry?.coordinates || [];
      if (lat == null || lon == null) return;
      const props = feat.properties || {};
      const m = window.L.marker([lat, lon], { icon: makeAssetIcon('⚙️', '#7c3aed') });
      m.bindPopup(() => buildFeaturePopupHtml(props));
      m.on('click', () => showSelectionDetails(props));
      m.addTo(mapState.sourcesGroup);
    });

    // 4. Valves
    (layers.valves?.features || []).forEach((feat) => {
      const [lon, lat] = feat.geometry?.coordinates || [];
      if (lat == null || lon == null) return;
      const props = feat.properties || {};
      const m = window.L.marker([lat, lon], { icon: makeAssetIcon('🔧', '#d97706') });
      m.bindPopup(() => buildFeaturePopupHtml(props));
      m.on('click', () => showSelectionDetails(props));
      m.addTo(mapState.valvesGroup);
      mapState.featureIndex.set(String(props.id).toLowerCase(), { layer: m, latlng: [lat, lon], props });
    });

    // 5. Sensors
    (layers.sensors?.features || []).forEach((feat) => {
      const [lon, lat] = feat.geometry?.coordinates || [];
      if (lat == null || lon == null) return;
      const props = feat.properties || {};
      const m = window.L.marker([lat, lon], { icon: makeAssetIcon('📡', '#0891b2') });
      m.bindPopup(() => buildFeaturePopupHtml(props));
      m.on('click', () => showSelectionDetails(props));
      m.addTo(mapState.sensorsGroup);
      mapState.featureIndex.set(String(props.id).toLowerCase(), { layer: m, latlng: [lat, lon], props });
    });

    // 6. Facilities (hospitals, schools, fire stations)
    (layers.facilities?.features || []).forEach((feat) => {
      const [lon, lat] = feat.geometry?.coordinates || [];
      if (lat == null || lon == null) return;
      const props = feat.properties || {};
      let emoji = '🏛️';
      if (props.facility_type === 'hospital') emoji = '🏥';
      else if (props.facility_type === 'school') emoji = '🏫';
      else if (props.facility_type === 'fire_station') emoji = '🚒';
      const m = window.L.marker([lat, lon], { icon: makeAssetIcon(emoji, '#dc2626') });
      m.bindPopup(() => buildFeaturePopupHtml(props));
      m.on('click', () => showSelectionDetails(props));
      m.addTo(mapState.facilitiesGroup);
      mapState.featureIndex.set(String(props.id).toLowerCase(), { layer: m, latlng: [lat, lon], props });
    });

    if (boundsPts.length > 0) {
      mapState.networkBounds = window.L.latLngBounds(boundsPts);
      if (flyTo) {
        mapState.map.fitBounds(mapState.networkBounds, { padding: [32, 32], maxZoom: 16 });
      }
    } else if (data.bbox) {
      mapState.networkBounds = window.L.latLngBounds(
        [data.bbox.south, data.bbox.west],
        [data.bbox.north, data.bbox.east]
      );
    }

    syncLayerGroupVisibility();
    applyLiveAlertVisuals(alertsObj.active_incidents || [], true);
  }

  // --- Phase 5: Live Burst Pulsing, Polling & Engineer Focused View ---

  function populateBurstPipeDropdown(pipeFeatures) {
    const sel = document.getElementById('mapBurstPipeSelect');
    if (!sel) return;
    const prev = sel.value;
    const onlyPipes = (pipeFeatures || []).filter((f) => (f.properties?.feature_type || 'pipe') === 'pipe');
    if (onlyPipes.length === 0) {
      sel.innerHTML = '<option value="">Place network first...</option>';
      return;
    }
    sel.innerHTML = onlyPipes.map((f) => {
      const p = f.properties || {};
      return `<option value="${escapeHtml(p.id)}">Pipe ${escapeHtml(p.id)} (${p.diameter_mm} mm • ${p.length_m} m)</option>`;
    }).join('');
    if (prev && onlyPipes.some((f) => String(f.properties?.id) === prev)) {
      sel.value = prev;
    }
  }

  async function executeMapBurstTrigger(mode = 'click') {
    if (!mapState.config?.can_edit) return;
    const pipeSel = document.getElementById('mapBurstPipeSelect');
    const sevSel = document.getElementById('mapBurstSeveritySelect');
    const trigBtn = document.getElementById('mapTriggerBurstBtn');
    const randBtn = document.getElementById('mapRandomBurstBtn');

    const pipeId = pipeSel ? pipeSel.value : null;
    if (mode === 'click' && !pipeId) {
      setStatus('Select or click a pipe on the map first.', 'warning');
      return;
    }

    const coeff = sevSel ? (parseFloat(sevSel.value) || 0.035) : 0.035;
    const sizeName = sevSel?.selectedOptions?.[0]?.getAttribute('data-size') || 'large';

    if (trigBtn) trigBtn.disabled = true;
    if (randBtn) randBtn.disabled = true;
    setStatus('Simulating pipe burst in EPANET...', 'info');

    try {
      const res = await fetch('/api/simulation/burst/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          pipe_id: mode === 'random' ? null : pipeId,
          leak_coeff: coeff,
          leak_size: sizeName
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'Burst trigger failed');

      const primePipe = data.primary_injected_pipe;
      if (pipeSel && primePipe) pipeSel.value = primePipe;

      // Sync shared Digital Twin globals & global emergency banner seamlessly
      try {
        if (typeof state !== 'undefined') {
          state.currentBurst = data;
          state.arenaTarget = {
            incident_id: data.incident_id,
            pipe_id: primePipe,
            leak_coeff: data.leak_coeff || coeff,
            leak_flow_lps: data.leak_flow_lps
          };
          state.arenaResults = null;
          state.arenaComputedKey = null;
        }
        const banner = document.getElementById('alertBanner');
        const alertTitle = document.getElementById('alertTitle');
        const alertSummary = document.getElementById('alertSummary');
        if (banner) banner.classList.remove('hidden');
        if (alertTitle) alertTitle.textContent = `🚨 SUSPECTED BURST — PIPE ${primePipe} AREA`;
        if (alertSummary && data.priority) {
          alertSummary.textContent = `Flow loss: ${data.leak_flow_lps} L/s. Priority: ${data.priority.level} (${data.priority.score}/100)`;
        }
        const headerPill = document.getElementById('headerStatusPill');
        const headerText = document.getElementById('headerStatusText');
        const headerIcon = document.getElementById('headerStatusIcon');
        if (headerPill) headerPill.className = 'system-status-pill status-red';
        if (headerText) headerText.textContent = `Suspected Burst — Leak Flow: ${data.leak_flow_lps} L/s`;
        if (headerIcon) headerIcon.textContent = '🚨';
        if (typeof window.playEmergencySiren === 'function') window.playEmergencySiren();
        if (typeof window.highlightPipeBurst === 'function' && primePipe) window.highlightPipeBurst(primePipe);
        if (typeof window.loadIncidentsQueue === 'function') window.loadIncidentsQueue();
      } catch (_) {}

      if (primePipe) mapState.burstPipeSet.add(String(primePipe));
      (data.ground_truth_pipes || []).forEach((gp) => mapState.burstPipeSet.add(String(gp)));
      applyLiveAlertVisuals([{
        id: data.incident_id,
        status: 'DETECTED',
        priority: data.priority?.level || 'HIGH',
        suspected_pipe_id: primePipe
      }], false);
      if (primePipe) focusPipeById(primePipe);
      setStatus(`Burst active on Pipe ${primePipe} (${data.leak_flow_lps} L/s). Click "View Action Plan" to isolate.`, 'warning');
    } catch (err) {
      setStatus(err.message || 'Failed to trigger burst.', 'error');
    } finally {
      if (trigBtn) trigBtn.disabled = false;
      if (randBtn) randBtn.disabled = false;
    }
  }

  async function resetMapBurst() {
    try {
      if (typeof window.resetSimulationToBaseline === 'function') {
        await window.resetSimulationToBaseline();
      } else {
        await fetch('/api/simulation/reset', { method: 'POST' });
        const banner = document.getElementById('alertBanner');
        if (banner) banner.classList.add('hidden');
        const headerPill = document.getElementById('headerStatusPill');
        const headerText = document.getElementById('headerStatusText');
        const headerIcon = document.getElementById('headerStatusIcon');
        if (headerPill) headerPill.className = 'system-status-pill status-green';
        if (headerText) headerText.textContent = 'System Normal — All Pipes Pressurised';
        if (headerIcon) headerIcon.textContent = '🟢';
      }
      mapState.burstPipeSet.clear();
      mapState.suspectedPipeSet.clear();
      applyLiveAlertVisuals([], false);
      setStatus('Reset to normal baseline.', 'info');
    } catch (err) {
      setStatus(`Reset error: ${err.message}`, 'warning');
    }
  }

  function updateEngineerAndAlertBanners(activeIncidents = []) {
    const burstBar = document.getElementById('mapLiveBurstBanner');
    if (burstBar) {
      const alertIds = Array.from(new Set([...mapState.burstPipeSet, ...mapState.suspectedPipeSet]));
      if (alertIds.length > 0) {
        const firstId = alertIds[0];
        const incSummary = activeIncidents.length > 0
          ? ` • ${escapeHtml(activeIncidents[0].status || 'ACTIVE')} (${escapeHtml(activeIncidents[0].priority || 'HIGH')})`
          : '';
        burstBar.innerHTML = `
          <span>🚨 <strong>BURST:</strong> Pipe <code>${escapeHtml(alertIds.join(', '))}</code>${incSummary}</span>
          <div style="display:flex; gap:6px; align-items:center;">
            <button type="button" id="mapLocateBurstBtn" class="btn btn-outline btn-xs">🎯 Locate</button>
            <button type="button" id="mapViewPlanBtn" class="btn btn-danger btn-xs">⚖️ View Action Plan</button>
          </div>
        `;
        burstBar.classList.remove('hidden');
        const locBtn = document.getElementById('mapLocateBurstBtn');
        if (locBtn) locBtn.addEventListener('click', () => focusPipeById(firstId));
        const planBtn = document.getElementById('mapViewPlanBtn');
        if (planBtn) {
          planBtn.addEventListener('click', () => {
            if (typeof window.viewActionPlan === 'function') {
              window.viewActionPlan();
            } else if (typeof window.switchTab === 'function') {
              window.switchTab('arena');
            }
          });
        }
      } else {
        burstBar.classList.add('hidden');
        burstBar.innerHTML = '';
      }
    }

    const engBar = document.getElementById('mapEngineerBar');
    if (engBar) {
      if (mapState.config?.user_role === 'Engineer') {
        const focusId = mapState.engineerFocusPipeId;
        const jobInfo = mapState.engineerJobs?.[0];
        const label = focusId
          ? `🔧 <strong>Field Job Assigned:</strong> Pipe <code>${escapeHtml(focusId)}</code>` +
            (jobInfo ? ` • ${escapeHtml(jobInfo.id)} (${escapeHtml(jobInfo.status)})` : '')
          : '🔧 <strong>Engineer Read-Only Map:</strong> No active pipe workorder assigned yet.';
        const locBtnTxt = mapState.myLocationEnabled ? '🚫 Hide My Location' : '📍 Show My Location';
        engBar.innerHTML = `
          <span>${label}</span>
          <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
            ${focusId ? `<button type="button" id="mapFocusJobBtn" class="btn btn-primary btn-xs">🎯 Focus My Job Pipe</button>` : ''}
            <button type="button" id="mapMyLocationBtn" class="btn btn-outline btn-xs">${locBtnTxt}</button>
          </div>
        `;
        engBar.classList.remove('hidden');
        const focusBtn = document.getElementById('mapFocusJobBtn');
        if (focusBtn && focusId) {
          focusBtn.addEventListener('click', () => focusPipeById(focusId));
        }
        const locBtn = document.getElementById('mapMyLocationBtn');
        if (locBtn) {
          locBtn.addEventListener('click', toggleOptInMyLocation);
        }
      } else {
        engBar.classList.add('hidden');
        engBar.innerHTML = '';
      }
    }
  }

  function focusPipeById(pipeId) {
    if (!pipeId || !mapState.map) return;
    const hit = mapState.featureIndex.get(String(pipeId).toLowerCase());
    if (!hit) return;
    const targetZoom = Math.max(mapState.map.getZoom(), LABEL_MIN_ZOOM);
    if (hit.layer && typeof hit.layer.getBounds === 'function') {
      mapState.map.fitBounds(hit.layer.getBounds(), { padding: [55, 55], maxZoom: 17 });
    } else {
      mapState.map.setView(hit.latlng, targetZoom, { animate: true });
    }
    setTimeout(() => {
      if (hit.layer && typeof hit.layer.openPopup === 'function') {
        hit.layer.openPopup(hit.latlng);
      }
    }, 150);
    showSelectionDetails(hit.props);
  }

  function applyLiveAlertVisuals(activeIncidents = [], allowEngineerAutofocus = false) {
    if (!mapState.map || typeof window.L === 'undefined') return;
    ensureLayerGroups();
    if (mapState.liveAlertGroup) mapState.liveAlertGroup.clearLayers();

    mapState.pipeLayerEntries.forEach((entry) => {
      const pid = entry.id;
      const isAlert = mapState.burstPipeSet.has(pid) || mapState.suspectedPipeSet.has(pid);
      const isJob = mapState.engineerJobPipeSet.has(pid);
      entry.props.is_burst = mapState.burstPipeSet.has(pid);
      entry.props.is_suspected = mapState.suspectedPipeSet.has(pid);
      entry.props.is_engineer_job = isJob;

      const weight = isAlert ? Math.max(entry.baseWeight + 2.2, 5.5) : (isJob ? entry.baseWeight + 1.4 : entry.baseWeight);
      const color = getPipeColor(entry.props);
      entry.line.setStyle({ color, weight, opacity: mapState.pipeOpacity });

      const el = typeof entry.line.getElement === 'function' ? entry.line.getElement() : null;
      if (el && el.classList) {
        el.classList.toggle('aquapilot-burst-pipe', isAlert);
      }

      if (isAlert && entry.mid) {
        const beaconIcon = window.L.divIcon({
          className: 'aquapilot-burst-beacon',
          html: '🚨',
          iconSize: [28, 28],
          iconAnchor: [14, 14]
        });
        window.L.marker(entry.mid, { icon: beaconIcon, interactive: false })
          .addTo(mapState.liveAlertGroup);
      }
    });

    updateEngineerAndAlertBanners(activeIncidents);

    if (allowEngineerAutofocus && mapState.config?.user_role === 'Engineer' &&
        mapState.engineerFocusPipeId && !mapState.hasAutoFocusedEngineerJob) {
      mapState.hasAutoFocusedEngineerJob = true;
      focusPipeById(mapState.engineerFocusPipeId);
    }
  }

  function toggleOptInMyLocation() {
    if (!mapState.map || typeof window.L === 'undefined') return;
    ensureLayerGroups();
    if (mapState.myLocationEnabled) {
      mapState.myLocationEnabled = false;
      if (mapState.myLocationGroup) mapState.myLocationGroup.clearLayers();
      updateEngineerAndAlertBanners(mapState.layersData?.alerts?.active_incidents || []);
      setStatus('My Location hidden.', 'info');
      return;
    }

    if (!navigator.geolocation) {
      setStatus('Browser geolocation is unavailable in this environment.', 'warning');
      return;
    }

    setStatus('Requesting browser location permission (opt-in)...', 'info');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        mapState.myLocationEnabled = true;
        mapState.myLocationGroup.clearLayers();

        const dotIcon = window.L.divIcon({
          className: 'aquapilot-my-location-dot',
          html: '',
          iconSize: [16, 16],
          iconAnchor: [8, 8]
        });
        window.L.marker([lat, lon], { icon: dotIcon })
          .bindPopup('<strong>📍 My Location</strong> (Opt-in GPS)')
          .addTo(mapState.myLocationGroup);
        window.L.circle([lat, lon], {
          radius: Math.min(250, pos.coords.accuracy || 40),
          color: '#2563eb',
          weight: 1,
          fillOpacity: 0.10
        }).addTo(mapState.myLocationGroup);

        updateEngineerAndAlertBanners(mapState.layersData?.alerts?.active_incidents || []);
        setStatus(`Showing My Location (${lat.toFixed(4)}, ${lon.toFixed(4)}).`, 'success');
      },
      (err) => {
        mapState.myLocationEnabled = false;
        setStatus(`Location permission denied or unavailable (${err.message}).`, 'warning');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }

  async function pollLiveMapAlerts() {
    const tabEl = document.getElementById('tab-map');
    if (!tabEl || !tabEl.classList.contains('active') || !mapState.map) return;

    try {
      const reqs = [fetch('/api/incidents'), fetch('/api/sensors/live')];
      if (mapState.config?.user_role === 'Engineer') {
        reqs.push(fetch('/api/workorders/my-jobs'));
      }
      const resList = await Promise.all(reqs);
      const incList = resList[0].ok ? await resList[0].json() : [];
      const liveSnap = resList[1].ok ? await resList[1].json() : null;
      const jobsList = resList[2] && resList[2].ok ? await resList[2].json() : null;

      const newBursts = new Set();
      const newSuspected = new Set();
      const activeIncidents = [];

      const simBursts = liveSnap?.clock_state?.active_bursts || [];
      simBursts.forEach((b) => {
        if (b?.pipe_id) newBursts.add(String(b.pipe_id));
      });

      (Array.isArray(incList) ? incList : []).forEach((inc) => {
        if (String(inc.status || '').toUpperCase() === 'CLOSED') return;
        activeIncidents.push(inc);
        if (inc.suspected_pipe_id) newSuspected.add(String(inc.suspected_pipe_id));
        if (inc.actual_pipe_id) newSuspected.add(String(inc.actual_pipe_id));
      });

      // Update live telemetry numbers on cached nodes/pipes/sensors
      const telemetry = liveSnap?.telemetry || {};
      const pressures = telemetry.pressures || {};
      const flows = telemetry.flows || {};
      for (const entry of mapState.featureIndex.values()) {
        const p = entry.props;
        if (p.feature_type === 'pipe' && flows[p.id] !== undefined) p.flow_lps = Number(flows[p.id]).toFixed(2);
        else if ((p.feature_type === 'junction' || p.feature_type === 'tank' || p.feature_type === 'reservoir') && pressures[p.id] !== undefined) {
          p.pressure_m = Number(pressures[p.id]).toFixed(2);
        } else if (p.feature_type === 'sensor') {
          if (p.sensor_kind === 'pressure' && pressures[p.target_id] !== undefined) p.reading = Number(pressures[p.target_id]).toFixed(2);
          if (p.sensor_kind === 'flow' && flows[p.target_id] !== undefined) p.reading = Number(flows[p.target_id]).toFixed(2);
        }
      }

      if (Array.isArray(jobsList)) {
        const jobPipes = new Set();
        let firstFocus = null;
        const activeJobs = [];
        jobsList.forEach((w) => {
          if (['DONE', 'COMPLETED', 'VERIFIED', 'CANCELLED', 'DECLINED'].includes(w.normalized_status)) return;
          const pid = String(w.suspected_pipe_id || '').trim();
          if (pid) {
            jobPipes.add(pid);
            if (!firstFocus) firstFocus = pid;
          }
          activeJobs.push({ id: w.id, pipe_id: pid, status: w.normalized_status || w.status });
        });
        mapState.engineerJobPipeSet = jobPipes;
        mapState.engineerFocusPipeId = firstFocus;
        mapState.engineerJobs = activeJobs;
      }

      mapState.burstPipeSet = newBursts;
      mapState.suspectedPipeSet = newSuspected;
      applyLiveAlertVisuals(activeIncidents, false);
    } catch (_) {
      // Resilient on transient poll failure
    }
  }

  // --- Phase 6: Optional Server-Side Gemini Helpers (Text Only) ---

  function showAiSummaryCard(label, text) {
    const card = document.getElementById('mapAiSummaryCard');
    if (!card) return;
    card.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:4px;">
        <span class="badge" style="background:#7c3aed; color:#ffffff; font-size:0.7rem;">✨ ${escapeHtml(label || 'AI-generated summary')}</span>
        <button type="button" id="mapAiSummaryCloseBtn" class="btn btn-xs btn-outline">✕</button>
      </div>
      <div>${escapeHtml(text)}</div>
    `;
    card.classList.remove('hidden');
    const closeBtn = document.getElementById('mapAiSummaryCloseBtn');
    if (closeBtn) closeBtn.addEventListener('click', () => card.classList.add('hidden'));
  }

  async function runAiAreaQuery() {
    const input = document.getElementById('mapAiSentenceInput');
    const sentence = (input ? input.value : '').trim();
    if (sentence.length < 2) {
      setStatus('Describe your area in a short sentence first.', 'warning');
      return;
    }
    const btn = document.getElementById('mapAiConvertBtn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Thinking...';
    }
    try {
      const res = await fetch('/api/map/ai/describe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task: 'area_query', text: sentence })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'AI helper error');
      if (data.ok && data.search_query) {
        const searchIn = document.getElementById('mapSearchInput');
        if (searchIn) searchIn.value = data.search_query;
        showAiSummaryCard(data.label, `Converted to clean area search: "${data.search_query}"`);
        await runAreaSearch();
      } else {
        showAiSummaryCard(data.label, data.text || 'AI assistant unavailable. Enter area manually.');
      }
    } catch (err) {
      setStatus(`AI helper fallback: ${err.message}`, 'warning');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '✨ Find Area';
      }
    }
  }

  async function runAiExplainPlacement() {
    const btn = document.getElementById('mapAiExplainBtn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Explaining...';
    }
    try {
      const res = await fetch('/api/map/ai/describe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          task: 'explain_placement',
          area_name: mapState.areaName,
          mode: mapState.mode
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'AI summary failed');
      showAiSummaryCard(data.label || 'AI-generated summary', data.text || '');
    } catch (err) {
      setStatus(`AI explanation unavailable: ${err.message}`, 'warning');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '✨ Explain this placement';
      }
    }
  }

  function startLivePolling() {
    if (mapState.livePollTimer) return;
    mapState.livePollTimer = setInterval(pollLiveMapAlerts, 3500);
  }

  function stopLivePolling() {
    if (mapState.livePollTimer) {
      clearInterval(mapState.livePollTimer);
      mapState.livePollTimer = null;
    }
  }

  async function fetchAndRenderLayers(flyTo = false) {
    if (!mapState.map) return;
    let url = '/api/map/layers';
    if (mapState.hasUnsavedDraftFit && mapState.mode === 'fit_to_area' && mapState.draftBbox) {
      const bb = mapState.draftBbox;
      const params = new URLSearchParams({
        south: String(bb.south),
        north: String(bb.north),
        west: String(bb.west),
        east: String(bb.east),
        scale_multiplier: String(mapState.scaleMultiplier || 1.0),
        rotation_deg: String(mapState.rotationDeg || 0.0)
      });
      url = `/api/map/layers?${params.toString()}`;
    }

    try {
      const res = await fetch(url);
      if (!res.ok) return;
      const data = await res.json();
      await renderOverlayLayers(data, flyTo);
    } catch (_) {
      // Keep page resilient on transient network errors
    }
  }

  function scheduleLayersRefresh(delayMs = 220) {
    if (mapState.mode !== 'wgs84_direct') {
      mapState.hasUnsavedDraftFit = true;
      mapState.mode = 'fit_to_area';
    }
    if (mapState.fetchDebounceTimer) clearTimeout(mapState.fetchDebounceTimer);
    mapState.fetchDebounceTimer = setTimeout(() => {
      fetchAndRenderLayers(false);
    }, delayMs);
  }

  function searchFeatureById() {
    const input = document.getElementById('mapFeatureSearchInput');
    const q = (input ? input.value : '').trim().toLowerCase();
    if (!q) {
      setStatus('Enter a pipe, node, valve, or facility ID to locate.', 'warning');
      return;
    }
    if (!mapState.featureIndex.size) {
      setStatus('Place the network on the map first before searching features.', 'warning');
      return;
    }

    let match = mapState.featureIndex.get(q);
    if (!match) {
      for (const [k, v] of mapState.featureIndex.entries()) {
        if (k.includes(q)) {
          match = v;
          break;
        }
      }
    }

    if (!match) {
      setStatus(`No pipe, node, valve, or facility matched "${q}".`, 'warning');
      return;
    }

    if (mapState.highlightGroup) {
      mapState.highlightGroup.clearLayers();
      window.L.circleMarker(match.latlng, {
        radius: 14,
        color: '#ef4444',
        weight: 3,
        fillOpacity: 0.15
      }).addTo(mapState.highlightGroup);
    }

    if (mapState.map) {
      const targetZoom = Math.max(mapState.map.getZoom(), LABEL_MIN_ZOOM);
      mapState.map.setView(match.latlng, targetZoom, { animate: true });
      setTimeout(() => {
        if (match.layer && typeof match.layer.openPopup === 'function') {
          match.layer.openPopup(match.latlng);
        }
      }, 150);
    }
    showSelectionDetails(match.props);
    setStatus(`Located ${match.props.feature_type}: ${match.props.id}`, 'success');
  }

  function zoomToNetwork() {
    if (!mapState.map) return;
    if (mapState.networkBounds) {
      mapState.map.fitBounds(mapState.networkBounds, { padding: [32, 32], maxZoom: 16 });
    } else if (mapState.draftBbox) {
      const bb = mapState.draftBbox;
      mapState.map.fitBounds([[bb.south, bb.west], [bb.north, bb.east]], { padding: [32, 32], maxZoom: 16 });
    } else {
      setStatus('No network placement found yet to zoom to.', 'info');
    }
  }

  function populateAnchorNodeSelects(nodes) {
    const sel1 = document.getElementById('mapAnchorNode1');
    const sel2 = document.getElementById('mapAnchorNode2');
    if (!sel1 || !sel2) return;
    const list = Array.isArray(nodes) ? nodes : [];
    const optsHtml = list.map((n) =>
      `<option value="${escapeHtml(n.id)}">${escapeHtml(n.id)} (${escapeHtml(n.type)})</option>`
    ).join('');
    sel1.innerHTML = optsHtml;
    sel2.innerHTML = optsHtml;
    if (list.length >= 2) {
      sel1.selectedIndex = 0;
      sel2.selectedIndex = list.length - 1;
    }
  }

  function renderAnchorPins() {
    if (!mapState.map || typeof window.L === 'undefined') return;
    if (!mapState.anchorGroup) {
      mapState.anchorGroup = window.L.layerGroup().addTo(mapState.map);
    }
    mapState.anchorGroup.clearLayers();
    [
      [1, mapState.anchorPt1],
      [2, mapState.anchorPt2]
    ].forEach(([idx, pt]) => {
      if (!pt) return;
      const icon = window.L.divIcon({
        className: 'aquapilot-anchor-marker',
        html: `P${idx}`,
        iconSize: [24, 24],
        iconAnchor: [12, 12]
      });
      window.L.marker([pt.lat, pt.lon], { icon })
        .bindTooltip(`Anchor ${idx}: ${pt.node_id || ''}`)
        .addTo(mapState.anchorGroup);
    });
  }

  async function applyTwoPointAnchor() {
    const sel1 = document.getElementById('mapAnchorNode1');
    const sel2 = document.getElementById('mapAnchorNode2');
    const n1 = sel1 ? sel1.value : '';
    const n2 = sel2 ? sel2.value : '';
    if (!n1 || !n2 || n1 === n2) {
      setStatus('Select two different nodes for Two-Point Anchor.', 'warning');
      return;
    }
    if (!mapState.anchorPt1 || !mapState.anchorPt2) {
      setStatus('Pick both real-world points on the map before applying Two-Point Anchor.', 'warning');
      return;
    }

    const btn = document.getElementById('mapAnchorApplyBtn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Aligning...';
    }
    try {
      const res = await fetch('/api/map/placement', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'two_point_anchor',
          area_name: mapState.areaName,
          anchors: [
            { node_id: n1, lat: mapState.anchorPt1.lat, lon: mapState.anchorPt1.lon },
            { node_id: n2, lat: mapState.anchorPt2.lat, lon: mapState.anchorPt2.lon }
          ]
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'Two-point anchor alignment failed.');

      mapState.hasUnsavedDraftFit = false;
      mapState.mode = 'two_point_anchor';
      mapState.placement = data;
      mapState.draftBbox = { ...data.bbox };
      updatePlacementUIState();
      renderPlacementLayers(false);
      await fetchAndRenderLayers(true);

      const errs = data.transform?.anchor_errors_m || [];
      const errTxt = errs.length === 2 ? ` (anchor residuals: ${errs[0]} m, ${errs[1]} m)` : '';
      setStatus(`Saved Two-Point Anchor placement${errTxt}.`, 'success');
    } catch (err) {
      setStatus(err.message || 'Two-Point Anchor failed.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '✅ Apply & Save 2-Point';
      }
    }
  }

  async function applyEpsgPlacement() {
    const input = document.getElementById('mapEpsgInput');
    const code = (input ? input.value : '').trim();
    if (!code) {
      setStatus('Enter an EPSG code (for example 32643).', 'warning');
      return;
    }
    const btn = document.getElementById('mapEpsgApplyBtn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Projecting...';
    }
    try {
      const res = await fetch('/api/map/placement', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'epsg',
          epsg_code: code,
          area_name: mapState.areaName
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'EPSG projection failed.');

      mapState.hasUnsavedDraftFit = false;
      mapState.mode = 'epsg';
      mapState.placement = data;
      mapState.draftBbox = { ...data.bbox };
      updatePlacementUIState();
      renderPlacementLayers(false);
      await fetchAndRenderLayers(true);
      setStatus(`Projected & saved network using EPSG:${data.transform?.epsg_code || code}.`, 'success');
    } catch (err) {
      setStatus(err.message || 'EPSG projection failed.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '🌐 Apply EPSG';
      }
    }
  }

  async function loadPlacementState(flyIfSaved = true) {
    try {
      const res = await fetch('/api/map/placement');
      if (!res.ok) return;
      const data = await res.json();
      mapState.placement = data;
      mapState.hasUnsavedDraftFit = false;
      mapState.networkId = data.network_id;
      mapState.networkName = data.network_name || data.network_id;
      mapState.networkVersion = data.network_version || 1;
      mapState.areaName = data.area_name || '';
      mapState.mode = data.mode || 'fit_to_area';
      mapState.rawBounds = data.raw_bounds || null;
      mapState.nodeOptions = data.node_options || [];
      populateAnchorNodeSelects(mapState.nodeOptions);

      if (data.mode === 'wgs84_direct' && data.bbox) {
        mapState.draftBbox = { ...data.bbox };
        mapState.initialDraftBbox = { ...data.bbox };
        mapState.scaleMultiplier = 1.0;
        mapState.rotationDeg = 0.0;
        updatePlacementUIState();
        renderPlacementLayers(flyIfSaved);
        setStatus(`Native WGS84 coordinates detected for ${mapState.networkName}.`, 'success');
        await fetchAndRenderLayers(flyIfSaved);
      } else if (data.saved && data.bbox) {
        mapState.draftBbox = { ...data.bbox };
        mapState.initialDraftBbox = { ...data.bbox };
        mapState.scaleMultiplier = Number(data.transform?.scale_multiplier || 1.0);
        mapState.rotationDeg = Number(data.transform?.rotation_deg || 0.0);
        updatePlacementUIState();
        renderPlacementLayers(flyIfSaved);
        await fetchAndRenderLayers(flyIfSaved);
      } else {
        mapState.draftBbox = null;
        mapState.initialDraftBbox = null;
        mapState.scaleMultiplier = 1.0;
        mapState.rotationDeg = 0.0;
        updatePlacementUIState();
        renderPlacementLayers(false);
        clearPipelineLayers();
        setStatus(`No saved placement yet for "${mapState.networkName}". Search an area or click "Fit Here" to place.`, 'info');
      }
    } catch (err) {
      setStatus(`Could not load placement metadata (${err.message}).`, 'warning');
    }
  }

  async function saveCurrentPlacement() {
    if (!mapState.draftBbox) {
      setStatus('Please search an area, click "Fit Here", or draw a placement box first.', 'warning');
      return;
    }
    const saveBtn = document.getElementById('mapSavePlacementBtn');
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = '⏳ Saving...';
    }
    try {
      const res = await fetch('/api/map/placement', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: mapState.mode === 'wgs84_direct' ? 'wgs84_direct' : 'fit_to_area',
          area_name: mapState.areaName,
          bbox: mapState.draftBbox,
          transform: {
            bbox: mapState.draftBbox,
            scale_multiplier: mapState.scaleMultiplier,
            rotation_deg: mapState.rotationDeg
          }
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || `Failed to save placement (${res.status})`);
      }
      mapState.hasUnsavedDraftFit = false;
      mapState.placement = data;
      mapState.initialDraftBbox = { ...data.bbox };
      updatePlacementUIState();
      await fetchAndRenderLayers(false);
      if (typeof loadAndDrawTwinLayers === 'function') loadAndDrawTwinLayers(true);
      setStatus(`Saved placement for ${mapState.networkName} v${mapState.networkVersion}.`, 'success');
    } catch (err) {
      setStatus(err.message || 'Failed to save placement.', 'error');
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = '💾 Save Placement';
      }
    }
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
      ensureLayerGroups();

      mapState.map.on('zoomend', () => {
        if (mapState.zoomDebounceTimer) clearTimeout(mapState.zoomDebounceTimer);
        mapState.zoomDebounceTimer = setTimeout(syncZoomDependentLayers, 120);
      });

      mapState.map.on('click', (e) => {
        if (mapState.twoPointPickingStep === 1 || mapState.twoPointPickingStep === 2) {
          const step = mapState.twoPointPickingStep;
          const nodeSel = document.getElementById(step === 1 ? 'mapAnchorNode1' : 'mapAnchorNode2');
          const pt = { lat: Number(e.latlng.lat.toFixed(6)), lon: Number(e.latlng.lng.toFixed(6)), node_id: nodeSel?.value || '' };
          if (step === 1) {
            mapState.anchorPt1 = pt;
            const l1 = document.getElementById('mapAnchorPt1Lbl');
            if (l1) l1.textContent = `${pt.lat.toFixed(4)}, ${pt.lon.toFixed(4)}`;
          } else {
            mapState.anchorPt2 = pt;
            const l2 = document.getElementById('mapAnchorPt2Lbl');
            if (l2) l2.textContent = `${pt.lat.toFixed(4)}, ${pt.lon.toFixed(4)}`;
          }
          mapState.twoPointPickingStep = null;
          renderAnchorPins();
          setStatus(`Anchor point ${step} picked (${pt.lat}, ${pt.lon}).`, 'success');
          return;
        }
        if (!mapState.drawMode) return;
        if (!mapState.drawFirstCorner) {
          mapState.drawFirstCorner = e.latlng;
          setStatus('Click opposite corner on the map to complete placement box...', 'info');
        } else {
          const a = mapState.drawFirstCorner;
          const b = e.latlng;
          mapState.drawMode = false;
          mapState.drawFirstCorner = null;
          const drawBtn = document.getElementById('mapDrawBoxBtn');
          if (drawBtn) drawBtn.textContent = '✏️ Draw Box';
          if (Math.abs(a.lat - b.lat) < 0.0002 || Math.abs(a.lng - b.lng) < 0.0002) {
            setStatus('Drawn box was too tiny. Drag a larger rectangle.', 'warning');
            return;
          }
          mapState.draftBbox = {
            south: Number(Math.min(a.lat, b.lat).toFixed(6)),
            north: Number(Math.max(a.lat, b.lat).toFixed(6)),
            west: Number(Math.min(a.lng, b.lng).toFixed(6)),
            east: Number(Math.max(a.lng, b.lng).toFixed(6))
          };
          mapState.scaleMultiplier = 1.0;
          mapState.rotationDeg = 0.0;
          updatePlacementUIState();
          renderPlacementLayers(false);
          scheduleLayersRefresh(50);
          setStatus('Placement rectangle drawn. Drag handles/sliders to fine-tune, then click Save Placement.', 'success');
        }
      });

      setTimeout(() => {
        if (mapState.map) mapState.map.invalidateSize();
      }, 150);
      await loadPlacementState(true);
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
          ${escapeHtml(r.display_name.split(',').slice(0, 2).join(','))}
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
    mapState.areaName = item.display_name || mapState.areaName;

    if (mapState.mode !== 'wgs84_direct') {
      mapState.draftBbox = shrinkGeocodeBbox(bb);
      if (!mapState.initialDraftBbox) {
        mapState.initialDraftBbox = { ...mapState.draftBbox };
      }
      mapState.scaleMultiplier = 1.0;
      mapState.rotationDeg = 0.0;
      updatePlacementUIState();
      renderPlacementLayers(false);
      scheduleLayersRefresh(50);
    }

    if (mapState.map && typeof window.L !== 'undefined') {
      const target = mapState.draftBbox || bb;
      const bounds = window.L.latLngBounds([target.south, target.west], [target.north, target.east]);
      mapState.map.flyToBounds(bounds, { padding: [28, 28], maxZoom: 16 });
    }
  }

  function setupPanelControls() {
    const searchBtn = document.getElementById('mapSearchBtn');
    const searchInput = document.getElementById('mapSearchInput');
    const opacitySlider = document.getElementById('mapTileOpacity');
    const opacityVal = document.getElementById('mapTileOpacityVal');
    const basemapSelect = document.getElementById('mapBasemapSelect');
    const hideBtn = document.getElementById('mapToggleHideBtn');

    // Placement controls
    const fitHereBtn = document.getElementById('mapFitHereBtn');
    const drawBoxBtn = document.getElementById('mapDrawBoxBtn');
    const scaleSlider = document.getElementById('mapScaleSlider');
    const scaleVal = document.getElementById('mapScaleVal');
    const rotSlider = document.getElementById('mapRotationSlider');
    const rotVal = document.getElementById('mapRotationVal');
    const resetBtn = document.getElementById('mapPlacementResetBtn');
    const saveBtn = document.getElementById('mapSavePlacementBtn');

    // Phase 4 layer & search controls
    const pipeOpacitySlider = document.getElementById('mapPipeOpacity');
    const pipeOpacityVal = document.getElementById('mapPipeOpacityVal');
    const featSearchInput = document.getElementById('mapFeatureSearchInput');
    const featSearchBtn = document.getElementById('mapFeatureSearchBtn');
    const zoomNetBtn = document.getElementById('mapZoomNetworkBtn');
    const resetViewBtn = document.getElementById('mapResetMapViewBtn');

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

    if (pipeOpacitySlider) {
      pipeOpacitySlider.addEventListener('input', () => {
        const pct = parseInt(pipeOpacitySlider.value, 10);
        mapState.pipeOpacity = isNaN(pct) ? 0.90 : pct / 100.0;
        if (pipeOpacityVal) pipeOpacityVal.textContent = `${pct}%`;
        if (mapState.layersData) {
          renderOverlayLayers(mapState.layersData, false);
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

    if (fitHereBtn) {
      fitHereBtn.addEventListener('click', () => {
        if (!mapState.map || mapState.mode === 'wgs84_direct') return;
        const b = mapState.map.getBounds();
        mapState.draftBbox = shrinkGeocodeBbox({
          south: b.getSouth(),
          north: b.getNorth(),
          west: b.getWest(),
          east: b.getEast()
        });
        if (!mapState.initialDraftBbox) mapState.initialDraftBbox = { ...mapState.draftBbox };
        mapState.scaleMultiplier = 1.0;
        mapState.rotationDeg = 0.0;
        updatePlacementUIState();
        renderPlacementLayers(false);
        scheduleLayersRefresh(50);
        setStatus('Placed fit-to-area box in current view. Drag handles or adjust sliders, then Save Placement.', 'info');
      });
    }

    if (drawBoxBtn) {
      drawBoxBtn.addEventListener('click', () => {
        if (mapState.mode === 'wgs84_direct') return;
        mapState.drawMode = !mapState.drawMode;
        mapState.drawFirstCorner = null;
        drawBoxBtn.textContent = mapState.drawMode ? '❌ Cancel Draw' : '✏️ Draw Box';
        setStatus(mapState.drawMode ? 'Click first corner of placement rectangle on the map.' : '', 'info');
      });
    }

    if (scaleSlider) {
      scaleSlider.addEventListener('input', () => {
        const pct = parseInt(scaleSlider.value, 10);
        mapState.scaleMultiplier = isNaN(pct) ? 1.0 : pct / 100.0;
        if (scaleVal) scaleVal.textContent = `${mapState.scaleMultiplier.toFixed(2)}x`;
        updatePlacementOverlayGeometryOnly();
        scheduleLayersRefresh(220);
      });
    }

    if (rotSlider) {
      rotSlider.addEventListener('input', () => {
        const deg = parseInt(rotSlider.value, 10);
        mapState.rotationDeg = isNaN(deg) ? 0.0 : deg;
        if (rotVal) rotVal.textContent = `${Math.round(mapState.rotationDeg)}°`;
        updatePlacementOverlayGeometryOnly();
        scheduleLayersRefresh(220);
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        mapState.scaleMultiplier = 1.0;
        mapState.rotationDeg = 0.0;
        if (mapState.placement?.saved && mapState.placement.bbox) {
          mapState.draftBbox = { ...mapState.placement.bbox };
          mapState.scaleMultiplier = Number(mapState.placement.transform?.scale_multiplier || 1.0);
          mapState.rotationDeg = Number(mapState.placement.transform?.rotation_deg || 0.0);
        } else if (mapState.initialDraftBbox) {
          mapState.draftBbox = { ...mapState.initialDraftBbox };
        }
        updatePlacementUIState();
        renderPlacementLayers(true);
        scheduleLayersRefresh(50);
        setStatus('Placement reset.', 'info');
      });
    }

    if (saveBtn) saveBtn.addEventListener('click', saveCurrentPlacement);

    if (featSearchBtn) featSearchBtn.addEventListener('click', searchFeatureById);
    if (featSearchInput) {
      featSearchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          searchFeatureById();
        }
      });
    }

    if (zoomNetBtn) zoomNetBtn.addEventListener('click', zoomToNetwork);
    if (resetViewBtn) resetViewBtn.addEventListener('click', () => {
      if (mapState.highlightGroup) mapState.highlightGroup.clearLayers();
      if (mapState.networkBounds || mapState.draftBbox) {
        zoomToNetwork();
      } else if (mapState.map) {
        mapState.map.setView([20.5937, 78.9629], 5);
      }
    });

    const toggleMapping = [
      ['mapTogglePipes', 'pipes'],
      ['mapToggleJunctions', 'junctions'],
      ['mapToggleSources', 'sources'],
      ['mapToggleValves', 'valves'],
      ['mapToggleSensors', 'sensors'],
      ['mapToggleFacilities', 'facilities'],
      ['mapToggleZones', 'zones']
    ];
    toggleMapping.forEach(([id, key]) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('change', () => {
        mapState.toggles[key] = Boolean(el.checked);
        if (key === 'zones' && mapState.layersData) {
          renderOverlayLayers(mapState.layersData, false);
        } else {
          syncLayerGroupVisibility();
        }
      });
    });

    const aiToggleBtn = document.getElementById('mapAiDescribeToggleBtn');
    const aiBox = document.getElementById('mapAiDescribeBox');
    const aiConvertBtn = document.getElementById('mapAiConvertBtn');
    const aiSentenceInput = document.getElementById('mapAiSentenceInput');
    const aiExplainBtn = document.getElementById('mapAiExplainBtn');
    const twoPtToggleBtn = document.getElementById('mapTwoPointToggleBtn');
    const twoPtPanel = document.getElementById('mapTwoPointPanel');
    const pick1Btn = document.getElementById('mapAnchorPick1Btn');
    const pick2Btn = document.getElementById('mapAnchorPick2Btn');
    const anchorApplyBtn = document.getElementById('mapAnchorApplyBtn');
    const epsgApplyBtn = document.getElementById('mapEpsgApplyBtn');

    if (twoPtToggleBtn && twoPtPanel) {
      twoPtToggleBtn.addEventListener('click', () => {
        twoPtPanel.classList.toggle('hidden');
      });
    }
    if (pick1Btn) {
      pick1Btn.addEventListener('click', () => {
        mapState.drawMode = false;
        mapState.twoPointPickingStep = 1;
        setStatus('Click real-world location on map for Anchor Node 1.', 'info');
      });
    }
    if (pick2Btn) {
      pick2Btn.addEventListener('click', () => {
        mapState.drawMode = false;
        mapState.twoPointPickingStep = 2;
        setStatus('Click real-world location on map for Anchor Node 2.', 'info');
      });
    }
    if (anchorApplyBtn) anchorApplyBtn.addEventListener('click', applyTwoPointAnchor);
    if (epsgApplyBtn) epsgApplyBtn.addEventListener('click', applyEpsgPlacement);

    if (aiToggleBtn && aiBox) {
      aiToggleBtn.addEventListener('click', () => {
        aiBox.classList.toggle('hidden');
      });
    }
    if (aiConvertBtn) aiConvertBtn.addEventListener('click', runAiAreaQuery);
    if (aiSentenceInput) {
      aiSentenceInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          runAiAreaQuery();
        }
      });
    }
    if (aiExplainBtn) aiExplainBtn.addEventListener('click', runAiExplainPlacement);

    const toolsToggleBtn = document.getElementById('mapToolsToggleBtn');
    const toolsDrawer = document.getElementById('mapToolsDrawer');
    if (toolsToggleBtn && toolsDrawer) {
      toolsToggleBtn.addEventListener('click', () => {
        toolsDrawer.classList.toggle('hidden');
      });
    }

    const trigBurstBtn = document.getElementById('mapTriggerBurstBtn');
    const randBurstBtn = document.getElementById('mapRandomBurstBtn');
    const resetBurstBtn = document.getElementById('mapResetBurstBtn');
    if (trigBurstBtn) trigBurstBtn.addEventListener('click', () => executeMapBurstTrigger('click'));
    if (randBurstBtn) randBurstBtn.addEventListener('click', () => executeMapBurstTrigger('random'));
    if (resetBurstBtn) resetBurstBtn.addEventListener('click', resetMapBurst);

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
          loadPlacementState(false);
        }
        startLivePolling();
      } else {
        stopLivePolling();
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
            <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
              <h3 style="margin:0;">🌍 Real-World Map</h3>
              <span id="mapApproxDisclaimer" class="aquapilot-map-disclaimer" style="margin:0; padding:3px 9px; font-size:0.75rem;">⚠️ ${APPROX_DISCLAIMER}</span>
            </div>
            <div class="aquapilot-map-badges">
              <span id="mapTileOfflineBadge" class="badge badge-warning hidden">⚠️ Map tiles need internet</span>
              <span id="mapRenderModeBadge" class="badge badge-subtle">Ready</span>
              <span id="mapPlacementInfoBadge" class="badge badge-outline">Loading...</span>
              <span id="mapPlacementReadOnlyNote" class="text-xs text-muted hidden"></span>
            </div>
          </div>

          <!-- Streamlined Main Bar -->
          <div class="aquapilot-map-toolbar">
            <div class="aquapilot-map-search-group">
              <input type="text" id="mapSearchInput" class="input-text input-sm" placeholder="Search area or city...">
              <button type="button" id="mapSearchBtn" class="btn btn-primary btn-sm">🔍 Search</button>
              <button type="button" id="mapAiDescribeToggleBtn" class="btn btn-outline btn-sm ${config?.gemini_available ? '' : 'hidden'}">✨ AI</button>
              <button type="button" id="mapAiExplainBtn" class="btn btn-outline btn-sm ${config?.gemini_available ? '' : 'hidden'}">✨ Explain</button>
            </div>

            <div class="aquapilot-map-controls-group">
              <select id="mapBasemapSelect" class="form-select input-sm" title="Basemap style">
                <option value="streets">Streets</option>
                <option value="light">Light</option>
              </select>

              <label class="text-xs font-bold" for="mapTileOpacity">Map: <span id="mapTileOpacityVal">${defaultPct}%</span></label>
              <input type="range" id="mapTileOpacity" min="0" max="100" value="${defaultPct}" style="width:78px;">

              <button type="button" id="mapToggleHideBtn" class="btn btn-outline btn-sm">🙈 Hide map</button>

              <span id="mapQuickEditBtns" class="aquapilot-epsg-inline">
                <button type="button" id="mapFitHereBtn" class="btn btn-outline btn-sm">📐 Fit</button>
                <button type="button" id="mapSavePlacementBtn" class="btn btn-primary btn-sm">💾 Save</button>
              </span>

              <button type="button" id="mapZoomNetworkBtn" class="btn btn-outline btn-sm" title="Zoom to placed network">🎯</button>
              <button type="button" id="mapToolsToggleBtn" class="btn btn-outline btn-sm">⚙️ Tools</button>
            </div>
          </div>

          <!-- Digital-Twin-Style Burst Simulation Bar (Admin / Operator) -->
          <div id="mapBurstController" class="aquapilot-burst-controller ${config?.can_edit ? '' : 'hidden'}">
            <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center;">
              <strong class="text-xs">💥 Burst Simulation:</strong>
              <select id="mapBurstPipeSelect" class="form-select input-sm" style="min-width:190px;">
                <option value="">Select or click pipe on map...</option>
              </select>
              <select id="mapBurstSeveritySelect" class="form-select input-sm">
                <option value="0.015" data-size="small">Small (0.015)</option>
                <option value="0.025" data-size="medium">Medium (0.025)</option>
                <option value="0.035" data-size="large" selected>Large (0.035)</option>
              </select>
              <button type="button" id="mapTriggerBurstBtn" class="btn btn-danger btn-sm">💥 Trigger Burst</button>
              <button type="button" id="mapRandomBurstBtn" class="btn btn-outline btn-sm">🎲 Random</button>
              <button type="button" id="mapResetBurstBtn" class="btn btn-outline btn-sm">🔄 Reset</button>
            </div>
          </div>

          <!-- Collapsible Advanced Alignment, Layers & Search Drawer -->
          <div id="mapToolsDrawer" class="aquapilot-tools-drawer hidden">
            <div class="aquapilot-placement-bar">
              <div id="mapPlacementEditControls" class="aquapilot-placement-controls">
                <button type="button" id="mapDrawBoxBtn" class="btn btn-outline btn-sm">✏️ Draw Box</button>

                <label class="aquapilot-slider-pair" for="mapScaleSlider">
                  Scale: <span id="mapScaleVal">1.00x</span>
                  <input type="range" id="mapScaleSlider" min="25" max="300" value="100" style="width:75px;">
                </label>

                <label class="aquapilot-slider-pair" for="mapRotationSlider">
                  Rotate: <span id="mapRotationVal">0°</span>
                  <input type="range" id="mapRotationSlider" min="-180" max="180" value="0" style="width:75px;">
                </label>

                <button type="button" id="mapPlacementResetBtn" class="btn btn-outline btn-sm">↺ Reset</button>
                <button type="button" id="mapTwoPointToggleBtn" class="btn btn-outline btn-sm">📌 2-Point Anchor</button>
                <span id="mapEpsgControlGroup" class="aquapilot-epsg-inline ${config?.epsg_available ? '' : 'hidden'}">
                  <input type="text" id="mapEpsgInput" class="input-text input-sm" placeholder="EPSG" style="width:78px;">
                  <button type="button" id="mapEpsgApplyBtn" class="btn btn-outline btn-sm">EPSG</button>
                </span>
              </div>
            </div>

            <div id="mapTwoPointPanel" class="aquapilot-advanced-place hidden">
              <div style="display:flex; flex-wrap:wrap; gap:6px; align-items:center;">
                <strong>2-Point:</strong>
                <select id="mapAnchorNode1" class="form-select input-sm" style="max-width:130px;"></select>
                <button type="button" id="mapAnchorPick1Btn" class="btn btn-outline btn-xs">Pick 1</button>
                <span id="mapAnchorPt1Lbl" class="text-muted">Not set</span>
                <select id="mapAnchorNode2" class="form-select input-sm" style="max-width:130px;"></select>
                <button type="button" id="mapAnchorPick2Btn" class="btn btn-outline btn-xs">Pick 2</button>
                <span id="mapAnchorPt2Lbl" class="text-muted">Not set</span>
              </div>
              <button type="button" id="mapAnchorApplyBtn" class="btn btn-primary btn-xs">✅ Save 2-Point</button>
            </div>

            <div class="aquapilot-layers-bar">
              <div class="aquapilot-layer-toggles">
                <label class="text-xs font-bold" for="mapPipeOpacity">Pipes: <span id="mapPipeOpacityVal">90%</span></label>
                <input type="range" id="mapPipeOpacity" min="15" max="100" value="90" style="width:70px;">
                <label><input type="checkbox" id="mapTogglePipes" checked> Pipes</label>
                <label><input type="checkbox" id="mapToggleJunctions" checked> Junctions</label>
                <label><input type="checkbox" id="mapToggleSources" checked> Tanks/Pumps</label>
                <label><input type="checkbox" id="mapToggleValves" checked> Valves</label>
                <label><input type="checkbox" id="mapToggleSensors" checked> Sensors</label>
                <label><input type="checkbox" id="mapToggleFacilities" checked> Facilities</label>
                <label><input type="checkbox" id="mapToggleZones"> Zones</label>
              </div>

              <div class="aquapilot-feature-search">
                <input type="text" id="mapFeatureSearchInput" class="input-text input-sm" placeholder="Find ID..." style="width:120px;">
                <button type="button" id="mapFeatureSearchBtn" class="btn btn-outline btn-sm">Find</button>
                <button type="button" id="mapResetMapViewBtn" class="btn btn-outline btn-sm">🏠 Reset view</button>
              </div>
            </div>
          </div>

          <div id="mapAiDescribeBox" class="aquapilot-ai-box hidden">
            <input type="text" id="mapAiSentenceInput" class="input-text input-sm" style="flex:1; min-width:220px;" placeholder="Describe your area in plain words...">
            <button type="button" id="mapAiConvertBtn" class="btn btn-primary btn-sm">✨ Find Area</button>
          </div>
          <div id="mapAiSummaryCard" class="aquapilot-ai-summary hidden"></div>

          <div id="mapEngineerBar" class="aquapilot-engineer-bar hidden"></div>
          <div id="mapLiveBurstBanner" class="aquapilot-burst-banner hidden"></div>
          <div id="mapZoneLegend" class="aquapilot-zone-legend hidden"></div>
          <div id="mapSearchResults" class="aquapilot-map-results hidden"></div>
          <div id="mapStatusBanner" class="aquapilot-map-status hidden"></div>

          <!-- Leaflet Map Canvas -->
          <div id="mapLeafletCanvas" class="aquapilot-map-canvas-box"></div>

          <!-- Selected Pipe/Node Details Card -->
          <div id="mapSelectionDetails" class="aquapilot-selection-card hidden"></div>

          <div id="mapAttributionBar" class="aquapilot-map-footer text-xs text-muted">
            ${config?.attribution || '&copy; OpenStreetMap contributors'}
          </div>
        </div>
      `;

      setupPanelControls();
      observeTabActivation();
      mapState.initialized = true;
      // Merge Real-World Map directly into Digital Twin's Pipe Network Schematic card
      initTwinEmbeddedMap();
    } catch (err) {
      root.innerHTML = `
        <div class="aquapilot-map-error">
          Map view encountered an error: ${err.message || 'Unknown error'}. All other AquaPilot views remain unaffected.
        </div>
      `;
    }
  };

  // =========================================================================
  // MERGED DIGITAL TWIN EMBEDDED REAL-WORLD MAP (#twinLeafletCanvas)
  // =========================================================================
  const twinState = {
    viewMode: 'map', // 'map' | 'svg'
    basemapStyle: 'streets',
    map: null,
    tileLayer: null,
    pipesGroup: null,
    junctionsGroup: null,
    sourcesGroup: null,
    valvesGroup: null,
    sensorsGroup: null,
    facilitiesGroup: null,
    labelsGroup: null,
    alertGroup: null,
    pipeEntries: [],
    featureIndex: new Map(),
    bounds: null,
    selectedPipeId: null,
    burstPipeSet: new Set(),
    suspectedPipeSet: new Set(),
    observer: null,
  };

  window.isTwinMapModeActive = function isTwinMapModeActive() {
    return twinState.viewMode === 'map' && !!twinState.map;
  };

  function applyTwinBasemap() {
    if (!twinState.map || typeof window.L === 'undefined') return;
    if (twinState.tileLayer) {
      twinState.map.removeLayer(twinState.tileLayer);
      twinState.tileLayer = null;
    }
    const basemaps = mapState.config?.basemaps || {};
    const selected = basemaps[twinState.basemapStyle] || {
      url: mapState.config?.tile_url || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: mapState.config?.attribution || '&copy; OpenStreetMap contributors',
    };
    let failCount = 0;
    twinState.tileLayer = window.L.tileLayer(selected.url, {
      maxZoom: 19,
      opacity: 0.78,
      attribution: selected.attribution,
    });
    twinState.tileLayer.on('tileerror', () => {
      failCount += 1;
      if (failCount >= 4 && typeof window.showToast === 'function') {
        const banner = document.getElementById('schematicLayoutBanner');
        if (banner) {
          banner.textContent = '⚠️ Map tiles unavailable offline — overlay still interactive';
          banner.classList.remove('hidden');
        }
      }
    });
    twinState.tileLayer.addTo(twinState.map);
  }

  function ensureTwinGroups() {
    if (!twinState.map || typeof window.L === 'undefined') return;
    if (!twinState.pipesGroup) twinState.pipesGroup = window.L.layerGroup().addTo(twinState.map);
    if (!twinState.junctionsGroup) twinState.junctionsGroup = window.L.layerGroup();
    if (!twinState.sourcesGroup) twinState.sourcesGroup = window.L.layerGroup().addTo(twinState.map);
    if (!twinState.valvesGroup) twinState.valvesGroup = window.L.layerGroup().addTo(twinState.map);
    if (!twinState.sensorsGroup) twinState.sensorsGroup = window.L.layerGroup().addTo(twinState.map);
    if (!twinState.facilitiesGroup) twinState.facilitiesGroup = window.L.layerGroup().addTo(twinState.map);
    if (!twinState.labelsGroup) twinState.labelsGroup = window.L.layerGroup();
    if (!twinState.alertGroup) twinState.alertGroup = window.L.layerGroup().addTo(twinState.map);
  }

  function syncTwinZoomLayers() {
    if (!twinState.map) return;
    const z = twinState.map.getZoom();
    if (twinState.junctionsGroup) {
      const has = twinState.map.hasLayer(twinState.junctionsGroup);
      if (z >= JUNCTION_MIN_ZOOM && !has) twinState.junctionsGroup.addTo(twinState.map);
      if (z < JUNCTION_MIN_ZOOM && has) twinState.map.removeLayer(twinState.junctionsGroup);
    }
    if (twinState.labelsGroup) {
      const hasL = twinState.map.hasLayer(twinState.labelsGroup);
      if (z >= LABEL_MIN_ZOOM && !hasL) twinState.labelsGroup.addTo(twinState.map);
      if (z < LABEL_MIN_ZOOM && hasL) twinState.map.removeLayer(twinState.labelsGroup);
    }
  }

  function styleTwinPipes() {
    if (!twinState.map || typeof window.L === 'undefined') return;
    if (twinState.alertGroup) twinState.alertGroup.clearLayers();
    twinState.pipeEntries.forEach((entry) => {
      const pid = String(entry.id);
      const isBurst = twinState.burstPipeSet.has(pid) || twinState.suspectedPipeSet.has(pid);
      const isSelected = twinState.selectedPipeId && String(twinState.selectedPipeId) === pid;
      let color = '#0284c7';
      let weight = entry.baseWeight;
      if (entry.props.feature_type === 'pump') color = '#7c3aed';
      else if (entry.props.feature_type === 'valve') color = '#d97706';
      if (isSelected) {
        color = '#f59e0b';
        weight = Math.max(entry.baseWeight + 1.8, 4.8);
      }
      if (isBurst) {
        color = '#dc2626';
        weight = Math.max(entry.baseWeight + 2.4, 5.8);
      }
      entry.line.setStyle({ color, weight, opacity: 0.92 });
      const el = typeof entry.line.getElement === 'function' ? entry.line.getElement() : null;
      if (el && el.classList) {
        el.classList.toggle('aquapilot-burst-pipe', isBurst);
      }
      if (isBurst && entry.mid) {
        const beacon = window.L.divIcon({
          className: 'aquapilot-burst-beacon',
          html: '🚨',
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        });
        window.L.marker(entry.mid, { icon: beacon, interactive: false }).addTo(twinState.alertGroup);
      }
    });
  }

  function buildTwinPipePopup(props) {
    const base = buildFeaturePopupHtml(props);
    if ((props.feature_type || 'pipe') === 'pipe' && mapState.config?.can_edit) {
      const pidAttr = escapeHtml(props.id).replace(/'/g, "\\'");
      return `${base}
        <div style="margin-top:8px; display:flex; gap:6px;">
          <button type="button" class="btn btn-danger btn-xs" style="width:100%;" onclick="window.triggerBurstFromMapPipe && window.triggerBurstFromMapPipe('${pidAttr}')">
            💥 Trigger Burst on Pipe ${escapeHtml(props.id)}
          </button>
        </div>`;
    }
    return base;
  }

  async function refreshTwinMapAlertsImpl() {
    if (!twinState.map) return;
    try {
      const [incRes, liveRes] = await Promise.all([fetch('/api/incidents'), fetch('/api/sensors/live')]);
      const incList = incRes.ok ? await incRes.json() : [];
      const liveSnap = liveRes.ok ? await liveRes.json() : null;
      const newBursts = new Set();
      const newSuspected = new Set();
      (liveSnap?.clock_state?.active_bursts || []).forEach((b) => {
        if (b?.pipe_id) newBursts.add(String(b.pipe_id));
      });
      (Array.isArray(incList) ? incList : []).forEach((inc) => {
        if (String(inc.status || '').toUpperCase() === 'CLOSED') return;
        if (inc.suspected_pipe_id) newSuspected.add(String(inc.suspected_pipe_id));
        if (inc.actual_pipe_id) newSuspected.add(String(inc.actual_pipe_id));
      });
      const tel = liveSnap?.telemetry || {};
      const pressures = tel.pressures || {};
      const flows = tel.flows || {};
      for (const entry of twinState.featureIndex.values()) {
        const p = entry.props;
        if (p.feature_type === 'pipe' && flows[p.id] !== undefined) p.flow_lps = Number(flows[p.id]).toFixed(2);
        else if ((p.feature_type === 'junction' || p.feature_type === 'tank' || p.feature_type === 'reservoir') && pressures[p.id] !== undefined) {
          p.pressure_m = Number(pressures[p.id]).toFixed(2);
        } else if (p.feature_type === 'sensor') {
          if (p.sensor_kind === 'pressure' && pressures[p.target_id] !== undefined) p.reading = Number(pressures[p.target_id]).toFixed(2);
          if (p.sensor_kind === 'flow' && flows[p.target_id] !== undefined) p.reading = Number(flows[p.target_id]).toFixed(2);
        }
      }
      twinState.burstPipeSet = newBursts;
      twinState.suspectedPipeSet = newSuspected;
      styleTwinPipes();
    } catch (_) {}
  }

  async function loadAndDrawTwinLayers(flyTo = true) {
    if (!twinState.map || typeof window.L === 'undefined') return;
    ensureTwinGroups();
    try {
      const placeRes = await fetch('/api/map/placement');
      const place = placeRes.ok ? await placeRes.json() : {};
      const params = new URLSearchParams();
      if (place.mode === 'wgs84_direct' && place.bbox) {
        // Native real-world coordinates
      } else if (place.saved && place.bbox) {
        params.set('south', place.bbox.south);
        params.set('north', place.bbox.north);
        params.set('west', place.bbox.west);
        params.set('east', place.bbox.east);
        if (place.transform?.scale_multiplier != null) params.set('scale_multiplier', place.transform.scale_multiplier);
        if (place.transform?.rotation_deg != null) params.set('rotation_deg', place.transform.rotation_deg);
      } else {
        // Default local real-world placement box for schematic-only networks so every pipeline shows on map
        params.set('south', '12.290');
        params.set('north', '12.310');
        params.set('west', '76.625');
        params.set('east', '76.655');
      }

      const [layerRes, incRes, liveRes] = await Promise.all([
        fetch(`/api/map/layers?${params.toString()}`),
        fetch('/api/incidents'),
        fetch('/api/sensors/live'),
      ]);
      if (!layerRes.ok) return;
      const data = await layerRes.json();
      const incList = incRes.ok ? await incRes.json() : [];
      const liveSnap = liveRes.ok ? await liveRes.json() : null;
      const newBursts = new Set();
      const newSuspected = new Set();
      (liveSnap?.clock_state?.active_bursts || []).forEach((b) => {
        if (b?.pipe_id) newBursts.add(String(b.pipe_id));
      });
      (Array.isArray(incList) ? incList : []).forEach((inc) => {
        if (String(inc.status || '').toUpperCase() === 'CLOSED') return;
        if (inc.suspected_pipe_id) newSuspected.add(String(inc.suspected_pipe_id));
        if (inc.actual_pipe_id) newSuspected.add(String(inc.actual_pipe_id));
      });
      twinState.burstPipeSet = newBursts;
      twinState.suspectedPipeSet = newSuspected;

      [
        twinState.pipesGroup, twinState.junctionsGroup, twinState.sourcesGroup,
        twinState.valvesGroup, twinState.sensorsGroup, twinState.facilitiesGroup,
        twinState.labelsGroup, twinState.alertGroup
      ].forEach((g) => g && g.clearLayers());
      twinState.pipeEntries = [];
      twinState.featureIndex.clear();

      const layers = data.layers || {};
      const boundsPts = [];
      const pipeFeatures = (layers.pipes?.features || []).concat(layers.pumps?.features || [], layers.valves?.features || []);
      const pipes = layers.pipes?.features || [];
      pipes.forEach((feat) => {
        if (feat.geometry?.type !== 'LineString') return;
        const coords = (feat.geometry.coordinates || []).map(([lon, lat]) => [lat, lon]);
        if (coords.length < 2) return;
        coords.forEach((c) => boundsPts.push(c));
        const props = feat.properties || {};
        const pid = String(props.id || '');
        const baseWeight = getPipeWeight(props.diameter_mm);
        const line = window.L.polyline(coords, {
          color: '#0284c7',
          weight: baseWeight,
          opacity: 0.92,
        });
        line.bindPopup(() => buildTwinPipePopup(props));
        line.on('click', () => {
          if (typeof window.handlePipeClick === 'function') {
            window.handlePipeClick(pid);
          } else {
            window.highlightTwinMapPipe(pid);
          }
        });
        line.addTo(twinState.pipesGroup);

        const mid = coords[Math.floor(coords.length / 2)];
        twinState.pipeEntries.push({ id: pid, line, props, mid, baseWeight });
        twinState.featureIndex.set(pid.toLowerCase(), { layer: line, latlng: mid, props });

        if (coords.length >= 2) {
          window.L.tooltip({
            permanent: true,
            direction: 'center',
            className: 'aquapilot-pipe-label',
          }).setLatLng(mid).setContent(escapeHtml(pid)).addTo(twinState.labelsGroup);
        }
      });

      (layers.junctions?.features || []).forEach((feat) => {
        const [lon, lat] = feat.geometry?.coordinates || [];
        if (lat == null || lon == null) return;
        const props = feat.properties || {};
        const dot = window.L.circleMarker([lat, lon], {
          radius: 3.5,
          color: '#ffffff',
          weight: 1.2,
          fillColor: '#0369a1',
          fillOpacity: 0.9,
        });
        dot.bindPopup(() => buildFeaturePopupHtml(props));
        dot.on('click', () => typeof window.inspectElement === 'function' && window.inspectElement('node', props.id));
        dot.addTo(twinState.junctionsGroup);
        twinState.featureIndex.set(String(props.id).toLowerCase(), { layer: dot, latlng: [lat, lon], props });
      });

      (layers.sources?.features || []).forEach((feat) => {
        const [lon, lat] = feat.geometry?.coordinates || [];
        if (lat == null || lon == null) return;
        const props = feat.properties || {};
        const m = window.L.marker([lat, lon], { icon: makeAssetIcon(props.feature_type === 'reservoir' ? '🟦' : '🛢️', '#16a34a') });
        m.bindPopup(() => buildFeaturePopupHtml(props));
        m.on('click', () => typeof window.inspectElement === 'function' && window.inspectElement('node', props.id));
        m.addTo(twinState.sourcesGroup);
        twinState.featureIndex.set(String(props.id).toLowerCase(), { layer: m, latlng: [lat, lon], props });
      });

      (layers.valves?.features || []).forEach((feat) => {
        const [lon, lat] = feat.geometry?.coordinates || [];
        if (lat == null || lon == null) return;
        const props = feat.properties || {};
        const m = window.L.marker([lat, lon], { icon: makeAssetIcon('🔧', '#d97706') });
        m.bindPopup(() => buildFeaturePopupHtml(props));
        m.addTo(twinState.valvesGroup);
        twinState.featureIndex.set(String(props.id).toLowerCase(), { layer: m, latlng: [lat, lon], props });
      });

      (layers.sensors?.features || []).forEach((feat) => {
        const [lon, lat] = feat.geometry?.coordinates || [];
        if (lat == null || lon == null) return;
        const props = feat.properties || {};
        const m = window.L.marker([lat, lon], { icon: makeAssetIcon('📡', '#7c3aed') });
        m.bindPopup(() => buildFeaturePopupHtml(props));
        m.on('click', () => typeof window.inspectElement === 'function' && window.inspectElement('node', props.target_id || props.id));
        m.addTo(twinState.sensorsGroup);
        twinState.featureIndex.set(String(props.id).toLowerCase(), { layer: m, latlng: [lat, lon], props });
      });

      (layers.facilities?.features || []).forEach((feat) => {
        const [lon, lat] = feat.geometry?.coordinates || [];
        if (lat == null || lon == null) return;
        const props = feat.properties || {};
        const emoji = props.facility_type === 'hospital' ? '🏥' : (props.facility_type === 'fire_station' ? '🚒' : '🏫');
        const m = window.L.marker([lat, lon], { icon: makeAssetIcon(emoji, '#dc2626') });
        m.bindPopup(() => buildFeaturePopupHtml(props));
        m.on('click', () => typeof window.inspectElement === 'function' && window.inspectElement('node', props.node_id || props.id));
        m.addTo(twinState.facilitiesGroup);
        twinState.featureIndex.set(String(props.id).toLowerCase(), { layer: m, latlng: [lat, lon], props });
      });

      if (boundsPts.length > 0) {
        twinState.bounds = window.L.latLngBounds(boundsPts);
        if (flyTo) {
          twinState.map.fitBounds(twinState.bounds, { padding: [26, 26], maxZoom: 16 });
        }
      } else if (data.bbox) {
        twinState.bounds = window.L.latLngBounds([data.bbox.south, data.bbox.west], [data.bbox.north, data.bbox.east]);
        if (flyTo) twinState.map.fitBounds(twinState.bounds, { padding: [26, 26], maxZoom: 16 });
      }
      syncTwinZoomLayers();
      styleTwinPipes();
    } catch (_) {}
  }

  window.setTwinSchematicViewMode = function setTwinSchematicViewMode(mode) {
    twinState.viewMode = mode === 'svg' ? 'svg' : 'map';
    const canvas = document.getElementById('twinLeafletCanvas');
    const mapBtn = document.getElementById('twinModeMapBtn');
    const svgBtn = document.getElementById('twinModeSvgBtn');
    const baseSel = document.getElementById('twinBasemapSelect');
    const showMap = twinState.viewMode === 'map' && !!twinState.map;
    if (canvas) canvas.classList.toggle('hidden', !showMap);
    if (mapBtn) mapBtn.className = `btn btn-xs ${showMap ? 'btn-primary' : 'btn-outline'}`;
    if (svgBtn) svgBtn.className = `btn btn-xs ${!showMap ? 'btn-primary' : 'btn-outline'}`;
    if (baseSel) baseSel.classList.toggle('hidden', !showMap);
    if (showMap && twinState.map) {
      setTimeout(() => {
        twinState.map.invalidateSize();
        if (twinState.bounds) twinState.map.fitBounds(twinState.bounds, { padding: [26, 26], maxZoom: 16 });
      }, 60);
    }
  };

  window.setTwinBasemapStyle = function setTwinBasemapStyle(style) {
    twinState.basemapStyle = style || 'streets';
    applyTwinBasemap();
  };

  window.zoomTwinMap = function zoomTwinMap(factor) {
    if (!twinState.map) return;
    if (factor > 1) twinState.map.zoomIn();
    else twinState.map.zoomOut();
  };

  window.resetTwinMapView = function resetTwinMapView() {
    if (!twinState.map) return;
    if (twinState.bounds) {
      twinState.map.fitBounds(twinState.bounds, { padding: [26, 26], maxZoom: 16 });
    }
  };

  window.searchTwinMapFeature = function searchTwinMapFeature(query) {
    if (!twinState.map || !query) return;
    const hit = twinState.featureIndex.get(String(query).trim().toLowerCase());
    if (!hit) return;
    if (hit.layer && typeof hit.layer.getBounds === 'function') {
      twinState.map.fitBounds(hit.layer.getBounds(), { padding: [45, 45], maxZoom: 17 });
    } else if (hit.latlng) {
      twinState.map.setView(hit.latlng, Math.max(twinState.map.getZoom(), 16), { animate: true });
    }
    setTimeout(() => {
      if (hit.layer && typeof hit.layer.openPopup === 'function') hit.layer.openPopup(hit.latlng);
    }, 120);
  };

  window.highlightTwinMapPipe = function highlightTwinMapPipe(pipeId) {
    twinState.selectedPipeId = pipeId ? String(pipeId) : null;
    styleTwinPipes();
  };

  window.refreshTwinMapAlerts = function refreshTwinMapAlerts() {
    refreshTwinMapAlertsImpl();
    if (mapState.map) refreshLiveAlerts();
  };

  window.clearTwinMapAlerts = function clearTwinMapAlerts() {
    twinState.burstPipeSet.clear();
    twinState.suspectedPipeSet.clear();
    twinState.selectedPipeId = null;
    styleTwinPipes();
  };

  window.reloadTwinMapNetwork = function reloadTwinMapNetwork() {
    twinState.selectedPipeId = null;
    loadAndDrawTwinLayers(true);
    if (mapState.map) loadPlacementState(true);
  };

  async function initTwinEmbeddedMap() {
    const canvasEl = document.getElementById('twinLeafletCanvas');
    const toggleGroup = document.getElementById('twinMapToggleGroup');
    if (!canvasEl) return;

    try {
      await ensureLeafletLoaded();
      if (toggleGroup) toggleGroup.classList.remove('hidden');
      canvasEl.classList.remove('hidden');

      if (!twinState.map) {
        twinState.map = window.L.map(canvasEl, {
          center: [12.30, 76.64],
          zoom: 14,
          preferCanvas: false,
          zoomControl: false, // Controlled cleanly by schematic +/-/reset buttons
        });
        applyTwinBasemap();
        ensureTwinGroups();
        twinState.map.on('zoomend', syncTwinZoomLayers);
      }

      setTimeout(() => { if (twinState.map) twinState.map.invalidateSize(); }, 100);
      await loadAndDrawTwinLayers(true);

      const twinTab = document.getElementById('tab-twin');
      if (twinTab && !twinState.observer) {
        twinState.observer = new MutationObserver(() => {
          if (twinTab.classList.contains('active') && twinState.viewMode === 'map' && twinState.map) {
            setTimeout(() => twinState.map.invalidateSize(), 80);
            refreshTwinMapAlertsImpl();
          }
        });
        twinState.observer.observe(twinTab, { attributes: true, attributeFilter: ['class'] });
      }
    } catch (_) {
      // Fallback cleanly to dark SVG schematic if Leaflet cannot load offline
      twinState.viewMode = 'svg';
      canvasEl.classList.add('hidden');
    }
  }
})();
