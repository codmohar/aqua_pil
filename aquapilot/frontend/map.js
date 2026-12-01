// AquaPilot Optional Map View Controller (Phase 1 Skeleton)
// Loaded lazily ONLY when /api/map/config returns { enabled: true }.
// Wrapped in try/catch so any map error stays strictly inside #mapPanelContainer.

(function () {
  window.initAquaMapView = function initAquaMapView(config) {
    const root = document.getElementById('mapViewRoot');
    if (!root) return;
    try {
      root.innerHTML = `
        <div class="aquapilot-map-panel">
          <div class="aquapilot-map-header">
            <div>
              <h3 style="margin:0;">🌍 Real-World Map View (Phase 1 Ready)</h3>
              <p class="text-xs text-muted" style="margin:4px 0 0 0;">
                Lazy map module loaded cleanly. Placement, geocoding, and vector pipe overlay arrive in Phases 2–7.
              </p>
            </div>
            <span class="badge badge-info">MAP_ENABLED = true</span>
          </div>
          <div id="mapCanvasPlaceholder" class="aquapilot-map-canvas-box">
            <div style="text-align:center; color:#64748b; padding:32px;">
              <div style="font-size:2rem; margin-bottom:8px;">🗺️</div>
              <strong>Map Container Mounted Safely</strong>
              <div class="text-xs" style="margin-top:6px;">
                Attribution: ${config?.attribution || '&copy; OpenStreetMap contributors'} |
                Gemini Helper: ${config?.gemini_available ? 'Configured' : 'Hidden'} |
                EPSG/pyproj: ${config?.epsg_available ? 'Available' : 'Hidden'}
              </div>
            </div>
          </div>
        </div>
      `;
    } catch (err) {
      root.innerHTML = `
        <div class="aquapilot-map-error">
          Map view could not be initialized: ${err.message || 'Unknown error'}. Other console tools remain unaffected.
        </div>
      `;
    }
  };
})();
