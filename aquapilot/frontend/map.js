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
    featureIndex: new Map(),
    networkBounds: null,
    drawGeneration: 0,
    fetchDebounceTimer: null,
    zoomDebounceTimer: null,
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
    const readOnlyNote = document.getElementById('mapPlacementReadOnlyNote');
    const scaleSlider = document.getElementById('mapScaleSlider');
    const scaleVal = document.getElementById('mapScaleVal');
    const rotSlider = document.getElementById('mapRotationSlider');
    const rotVal = document.getElementById('mapRotationVal');

    const isDirect = mapState.mode === 'wgs84_direct';
    if (discEl) {
      discEl.classList.toggle('wgs84-exact', isDirect);
      discEl.innerHTML = isDirect
        ? `<span>✅ Native WGS84 coordinates detected — placed directly without scaling.</span>`
        : `<span>⚠️ <strong>${APPROX_DISCLAIMER}</strong></span>`;
    }

    if (infoBadge) {
      const savedTxt = mapState.placement?.saved
        ? `Saved (${mapState.placement.created_by || 'Admin'})`
        : (mapState.draftBbox ? 'Draft (unsaved)' : 'Needs area placement');
      infoBadge.textContent = `${mapState.networkName || mapState.networkId || 'Active Network'} • v${mapState.networkVersion} • ${savedTxt}`;
    }

    const canEdit = Boolean(mapState.config?.can_edit) && !isDirect;
    if (editControls) editControls.classList.toggle('hidden', !canEdit);
    if (readOnlyNote) {
      if (isDirect) {
        readOnlyNote.textContent = 'WGS84 direct coordinates';
        readOnlyNote.classList.remove('hidden');
      } else if (!mapState.config?.can_edit) {
        readOnlyNote.textContent = '🔒 Read-only placement (Admin/Operator can adjust)';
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
  }

  function clearPipelineLayers() {
    mapState.drawGeneration += 1;
    mapState.featureIndex.clear();
    [
      mapState.pipesGroup,
      mapState.junctionsGroup,
      mapState.sourcesGroup,
      mapState.valvesGroup,
      mapState.sensorsGroup,
      mapState.facilitiesGroup,
      mapState.labelsGroup,
      mapState.highlightGroup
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
    if (!card || !props) return;
    card.classList.remove('hidden');
    card.innerHTML = buildFeaturePopupHtml(props);
  }

  function getPipeWeight(diameterMm) {
    const d = Number(diameterMm) || 150;
    return Math.max(1.8, Math.min(7.5, d / 110.0));
  }

  function getPipeColor(props) {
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
      return;
    }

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
    const chunkSize = 350;
    for (let i = 0; i < pipes.length; i += chunkSize) {
      if (gen !== mapState.drawGeneration) return;
      const slice = pipes.slice(i, i + chunkSize);
      slice.forEach((feat) => {
        const coords = (feat.geometry?.coordinates || []).map(([lon, lat]) => [lat, lon]);
        if (coords.length < 2) return;
        boundsPts.push(...coords);

        const props = feat.properties || {};
        const weight = getPipeWeight(props.diameter_mm);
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
          opacity: mapState.pipeOpacity
        });
        line.bindPopup(() => buildFeaturePopupHtml(props));
        line.on('click', () => showSelectionDetails(props));
        line.addTo(mapState.pipesGroup);

        const mid = coords[Math.floor(coords.length / 2)];
        mapState.featureIndex.set(String(props.id).toLowerCase(), {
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
  }

  async function fetchAndRenderLayers(flyTo = false) {
    if (!mapState.map) return;
    let url = '/api/map/layers';
    if (mapState.mode !== 'wgs84_direct' && mapState.draftBbox) {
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

  async function loadPlacementState(flyIfSaved = true) {
    try {
      const res = await fetch('/api/map/placement');
      if (!res.ok) return;
      const data = await res.json();
      mapState.placement = data;
      mapState.networkId = data.network_id;
      mapState.networkName = data.network_name || data.network_id;
      mapState.networkVersion = data.network_version || 1;
      mapState.areaName = data.area_name || '';
      mapState.mode = data.mode || 'fit_to_area';
      mapState.rawBounds = data.raw_bounds || null;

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
      mapState.placement = data;
      mapState.initialDraftBbox = { ...data.bbox };
      updatePlacementUIState();
      await fetchAndRenderLayers(false);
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
                Place the active pipeline network onto any area, inspect live pipes/sensors/valves, or toggle zones.
              </p>
            </div>
            <div class="aquapilot-map-badges">
              <span id="mapTileOfflineBadge" class="badge badge-warning hidden">⚠️ Map tiles need internet</span>
              <span id="mapRenderModeBadge" class="badge badge-subtle">Ready</span>
              <span id="mapPlacementInfoBadge" class="badge badge-outline">Loading network...</span>
            </div>
          </div>

          <!-- Approximate Placement Disclaimer -->
          <div id="mapApproxDisclaimer" class="aquapilot-map-disclaimer">
            <span>⚠️ <strong>${APPROX_DISCLAIMER}</strong></span>
          </div>

          <!-- Area Search & Map Transparency Bar -->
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
              <input type="range" id="mapTileOpacity" min="0" max="100" value="${defaultPct}" style="width:90px;">

              <label class="text-xs font-bold" for="mapPipeOpacity">Pipe Opacity: <span id="mapPipeOpacityVal">90%</span></label>
              <input type="range" id="mapPipeOpacity" min="15" max="100" value="90" style="width:90px;">

              <button type="button" id="mapToggleHideBtn" class="btn btn-outline btn-sm">🙈 Hide map</button>
            </div>
          </div>

          <!-- Placement Fine-Tune & Save Toolbar -->
          <div class="aquapilot-placement-bar">
            <div id="mapPlacementEditControls" class="aquapilot-placement-controls">
              <button type="button" id="mapFitHereBtn" class="btn btn-outline btn-sm">📐 Fit Here</button>
              <button type="button" id="mapDrawBoxBtn" class="btn btn-outline btn-sm">✏️ Draw Box</button>

              <label class="aquapilot-slider-pair" for="mapScaleSlider">
                Scale: <span id="mapScaleVal">1.00x</span>
                <input type="range" id="mapScaleSlider" min="25" max="300" value="100" style="width:80px;">
              </label>

              <label class="aquapilot-slider-pair" for="mapRotationSlider">
                Rotate: <span id="mapRotationVal">0°</span>
                <input type="range" id="mapRotationSlider" min="-180" max="180" value="0" style="width:80px;">
              </label>

              <button type="button" id="mapPlacementResetBtn" class="btn btn-outline btn-sm">↺ Reset</button>
              <button type="button" id="mapSavePlacementBtn" class="btn btn-primary btn-sm">💾 Save Placement</button>
            </div>
            <span id="mapPlacementReadOnlyNote" class="text-xs text-muted hidden"></span>
          </div>

          <!-- Phase 4: Layers Toggle & Feature Search Bar -->
          <div class="aquapilot-layers-bar">
            <div class="aquapilot-layer-toggles">
              <label><input type="checkbox" id="mapTogglePipes" checked> Pipes</label>
              <label><input type="checkbox" id="mapToggleJunctions" checked> Junctions (zoom ≥14)</label>
              <label><input type="checkbox" id="mapToggleSources" checked> Tanks/Pumps</label>
              <label><input type="checkbox" id="mapToggleValves" checked> Valves</label>
              <label><input type="checkbox" id="mapToggleSensors" checked> Sensors</label>
              <label><input type="checkbox" id="mapToggleFacilities" checked> Facilities</label>
              <label><input type="checkbox" id="mapToggleZones"> Zone Colours</label>
            </div>

            <div class="aquapilot-feature-search">
              <input type="text" id="mapFeatureSearchInput" class="input-text input-sm" placeholder="Find Pipe / Node ID..." style="width:150px;">
              <button type="button" id="mapFeatureSearchBtn" class="btn btn-outline btn-sm">Find</button>
              <button type="button" id="mapZoomNetworkBtn" class="btn btn-outline btn-sm">🎯 Zoom to network</button>
              <button type="button" id="mapResetMapViewBtn" class="btn btn-outline btn-sm">🏠 Reset view</button>
            </div>
          </div>

          <div id="mapZoneLegend" class="aquapilot-zone-legend hidden"></div>
          <div id="mapSearchResults" class="aquapilot-map-results hidden"></div>
          <div id="mapStatusBanner" class="aquapilot-map-status hidden"></div>

          <!-- Leaflet Canvas Box (explicit height, strictly bounded z-index) -->
          <div id="mapLeafletCanvas" class="aquapilot-map-canvas-box"></div>

          <!-- Selected Pipe/Node Details Panel -->
          <div id="mapSelectionDetails" class="aquapilot-selection-card hidden"></div>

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
