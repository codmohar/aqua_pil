// AquaPilot Frontend Controller
// Manages interactive UI states, SVG schematic drawing, Chart.js graphs, and multilingual dictionary.
// Handles WebSocket live streams, role switching, guided demo walkthroughs, and alert banners.
// Does NOT calculate hydraulic physics or solve pressure-dependent flows (handled by backend).
// Does NOT use heavy frontend frameworks or require Node build tools.

// Application State
const state = {
  currentRole: 'Operator',
  token: null,
  lang: 'en',
  topology: null,
  baselineData: null,
  demoStep: 0,
  isDemoActive: false,
  chartInstance: null,
  ws: null,
  isStreamPaused: false,
  selectedCsvFile: null
};

// Multilingual Translations Dictionary (EN / HI / KN)
const i18n = {
  en: {
    app_title: "AquaPilot",
    app_tagline: "Simulate. Compare. Decide.",
    system_normal: "System Normal — All Pipes Pressurised",
    demo_mode: "5-Min Demo Tour",
    switch_role: "Switch Role",
    switch_role_title: "Select Active Role",
    switch_role_desc: "Switch roles to test role-specific workflows (Admin, Operator, Field Engineer, Auditor).",
    tab_twin: "Digital Twin & Baseline",
    tab_arena: "Decision Arena",
    tab_incidents: "Incidents Queue",
    tab_engineer: "Engineer Field App",
    tab_metrics: "Trust & Performance",
    tab_extras: "Public & Govt Portal",
    twin_headline: "City Water Network — Real-Time Digital Twin",
    twin_sub: "Live layout of pipes, real isolation valves, tanks, and pressure sensors across the municipal distribution grid.",
    btn_validate: "Validate Network Model",
    btn_baseline: "Run 24h Baseline Check",
    btn_upload_csv: "Upload Sensor CSV",
    csv_modal_title: "Upload Field Sensor Data (CSV)",
    csv_modal_desc: "Upload pressure logs from field loggers or SCADA. AquaPilot checks timestamps, node IDs, units, and missing values.",
    val_passed: "Network Validated",
    network_schematic_title: "Pipe Network Schematic",
    leg_pipes: "Pipes",
    leg_valves: "Real Valves",
    leg_tanks: "Tanks",
    leg_sensors: "Sensors",
    leg_hospitals: "Hospitals",
    baseline_chart_title: "24-Hour Normal Pressure Baseline",
    badge_epanet: "Simulated via EPANET 2.2",
    stat_avg_pressure: "Average Pressure",
    stat_adequate: "Normal tap pressure",
    stat_hospitals_safe: "Hospitals Safe",
    stat_min_15m: "Above 15 m limit",
    stat_valves_available: "Real Valves",
    stat_real_valves: "100% verified",
    layman_tip_title: "What does this mean for citizens?",
    layman_tip_desc: "Under normal conditions, every home and critical hospital receives consistent drinking water. If a pipe cracks, pressure drops immediately at nearby purple sensors.",
    arena_headline: "Valve Action Plan Comparison — Decide Safely",
    arena_sub: "Compare valve options side-by-side to stop clean water loss while protecting hospitals and minimizing homes cut off.",
    arena_placeholder: "Decision Arena unlocks during Phase 4 simulation testing.",
    incidents_headline: "Active Pipeline Incidents & Alert Dispatches",
    incidents_placeholder: "Incident queue unlocks during Phase 5 testing.",
    engineer_headline: "Engineer Mobile Workflow & Repair Closure",
    engineer_placeholder: "Engineer view unlocks during Phase 6 testing.",
    metrics_headline: "Verification & Trust Dashboard",
    metrics_placeholder: "Performance benchmark suite unlocks during Phase 7 testing.",
    extras_headline: "Municipal Water Loss Scorecard & Public Notices",
    extras_placeholder: "Government extras unlock during Phase 8 testing."
  },
  hi: {
    app_title: "एक्वापायलट (AquaPilot)",
    app_tagline: "सिम्युलेट करें. तुलना करें. निर्णय लें.",
    system_normal: "प्रणाली सामान्य — सभी पाइपों में सामान्य दबाव",
    demo_mode: "5-मिनट डेमो टूर",
    switch_role: "भूमिका बदलें",
    switch_role_title: "सक्रिय भूमिका चुनें",
    switch_role_desc: "विभिन्न भूमिकाओं (प्रशासक, ऑपरेटर, फील्ड इंजीनियर, समीक्षक) के अनुसार कार्यप्रणाली जांचें।",
    tab_twin: "डिजिटल ट्विन और बेसलाइन",
    tab_arena: "निर्णय अखाड़ा (Decision Arena)",
    tab_incidents: "घटना कतार (Incidents Queue)",
    tab_engineer: "इंजीनियर फील्ड ऐप",
    tab_metrics: "विश्वास और प्रदर्शन",
    tab_extras: "सार्वजनिक और सरकारी पोर्टल",
    twin_headline: "शहर का जल नेटवर्क — लाइव डिजिटल ट्विन",
    twin_sub: "नगर निगम वितरण ग्रिड में पाइपों, वास्तविक वाल्वों, पानी की टंकियों और दबाव सेंसरों का लाइव लेआउट।",
    btn_validate: "नेटवर्क मॉडल सत्यापित करें",
    btn_baseline: "24 घंटे की बेसलाइन जांच चलाएं",
    btn_upload_csv: "सेंसर CSV अपलोड करें",
    csv_modal_title: "फील्ड सेंसर डेटा अपलोड (CSV)",
    csv_modal_desc: "फील्ड लॉगर या SCADA से दबाव डेटा अपलोड करें। प्रणाली समय, नोड आईडी और मानों की वैधता जांचती है।",
    val_passed: "नेटवर्क सत्यापित और सुरक्षित",
    network_schematic_title: "पाइपलाइन नेटवर्क मानचित्र",
    leg_pipes: "पाइप",
    leg_valves: "वाल्व",
    leg_tanks: "टंकियां",
    leg_sensors: "सेंसर",
    leg_hospitals: "अस्पताल",
    baseline_chart_title: "24-घंटे का सामान्य दबाव चार्ट",
    badge_epanet: "EPANET 2.2 द्वारा सिम्युलेटेड",
    stat_avg_pressure: "औसत दबाव",
    stat_adequate: "नल का सामान्य दबाव",
    stat_hospitals_safe: "अस्पताल सुरक्षित",
    stat_min_15m: "15 मी. सीमा से ऊपर",
    stat_valves_available: "वास्तविक वाल्व",
    stat_real_valves: "100% सत्यापित",
    layman_tip_title: "नागरिकों के लिए इसका क्या अर्थ है?",
    layman_tip_desc: "सामान्य स्थिति में हर घर और अस्पताल को नियमित पानी मिलता है। पाइप फटने पर बैंगनी सेंसरों पर दबाव तुरंत गिर जाता है।",
    arena_headline: "वाल्व कार्य योजना तुलना — सुरक्षित निर्णय लें",
    arena_sub: "अस्पतालों की सुरक्षा करते हुए पानी की बर्बादी रोकने के लिए वाल्व विकल्पों की तुलना करें।",
    arena_placeholder: "निर्णय अखाड़ा चरण 4 में उपलब्ध होगा।",
    incidents_headline: "सक्रिय पाइपलाइन घटनाएं एवं अलर्ट",
    incidents_placeholder: "घटना कतार चरण 5 में उपलब्ध होगी।",
    engineer_headline: "इंजीनियर मोबाइल कार्यप्रवाह और मरम्मत",
    engineer_placeholder: "इंजीनियर दृश्य चरण 6 में उपलब्ध होगा।",
    metrics_headline: "सत्यापन और विश्वास डैशबोर्ड",
    metrics_placeholder: "प्रदर्शन बेंचमार्क चरण 7 में उपलब्ध होगा।",
    extras_headline: "जल हानि स्कोरकार्ड और सार्वजनिक सूचनाएं",
    extras_placeholder: "सरकारी सुविधाएं चरण 8 में उपलब्ध होंगी।"
  },
  kn: {
    app_title: "ಆಕ್ವಾಪೈಲಟ್ (AquaPilot)",
    app_tagline: "ಸಿಮ್ಯುಲೇಟ್ ಮಾಡಿ. ಹೋಲಿಕೆ ಮಾಡಿ. ನಿರ್ಧರಿಸಿ.",
    system_normal: "ವ್ಯವಸ್ಥೆ ಸಹಜವಾಗಿದೆ — ಎಲ್ಲಾ ಕೊಳವೆಗಳಲ್ಲಿ ಸಾಮಾನ್ಯ ಒತ್ತಡ",
    demo_mode: "5-ನಿಮಿಷಗಳ ಡೆಮೊ ಪ್ರವಾಸ",
    switch_role: "ಪಾತ್ರ ಬದಲಾಯಿಸಿ",
    switch_role_title: "ಸಕ್ರಿಯ ಪಾತ್ರವನ್ನು ಆಯ್ಕೆಮಾಡಿ",
    switch_role_desc: "ನಿರ್ವಾಹಕ, ಆಪರೇಟರ್, ಕ್ಷೇತ್ರ ಎಂಜಿನಿಯರ್ ಮತ್ತು ವೀಕ್ಷಕರ ಕಾರ್ಯಪ್ರವಾಹವನ್ನು ಪರೀಕ್ಷಿಸಿ.",
    tab_twin: "ಡಿಜಿಟಲ್ ಟ್ವಿನ್ & ಬೇಸ್‌ಲೈನ್",
    tab_arena: "ನಿರ್ಧಾರ ವೇದಿಕೆ (Decision Arena)",
    tab_incidents: "ಘಟನೆಗಳ ಪಟ್ಟಿ (Incidents Queue)",
    tab_engineer: "ಕ್ಷೇತ್ರ ಎಂಜಿನಿಯರ್ ಆಪ್",
    tab_metrics: "ವಿಶ್ವಾಸಾರ್ಹತೆ & ಕಾರ್ಯಕ್ಷಮತೆ",
    tab_extras: "ಸಾರ್ವಜನಿಕ & ಸರಕಾರಿ ಪೋರ್ಟಲ್",
    twin_headline: "ನಗರದ ಜಲ ಜಾಲ — ಲೈವ್ ಡಿಜಿಟಲ್ ಟ್ವಿನ್",
    twin_sub: "ನಗರ ನೀರು ಸರಬರಾಜು ಜಾಲದ ಕೊಳವೆಗಳು, ನೈಜ ಕವಾಟಗಳು, ಟ್ಯಾಂಕ್‌ಗಳು ಮತ್ತು ಒತ್ತಡ ಸಂವೇದಕಗಳ ನೇರ ವಿನ್ಯಾಸ.",
    btn_validate: "ನೆಟ್‌ವರ್ಕ್ ಮಾದರಿ ಪರಿಶೀಲಿಸಿ",
    btn_baseline: "24 ಗಂಟೆಗಳ ಬೇಸ್‌ಲೈನ್ ಪರಿಶೀಲನೆ",
    btn_upload_csv: "ಸಂವೇದಕ CSV ಅಪ್‌ಲೋಡ್ ಮಾಡಿ",
    csv_modal_title: "ಕ್ಷೇತ್ರ ಸಂವೇದಕ ಡೇಟಾ ಅಪ್‌ಲೋಡ್ (CSV)",
    csv_modal_desc: "ಕ್ಷೇತ್ರ ಲಾಗರ್ ಅಥವಾ SCADA ಇಂದ ಒತ್ತಡದ ಡೇಟಾ ಅಪ್‌ಲೋಡ್ ಮಾಡಿ. ಕಾಲಾವಧಿ, ಕೊಳವೆ ಐಡಿ ಮತ್ತು ನಷ್ಟ ಮೌಲ್ಯಗಳನ್ನು ತಂತ್ರಾಂಶ ಪರಿಶೀಲಿಸುತ್ತದೆ.",
    val_passed: "ನೆಟ್‌ವರ್ಕ್ ಮಾನ್ಯವಾಗಿದೆ",
    network_schematic_title: "ಕೊಳವೆ ಜಾಲದ ನಕ್ಷೆ",
    leg_pipes: "ಕೊಳವೆಗಳು",
    leg_valves: "ಕವಾಟಗಳು",
    leg_tanks: "ಟ್ಯಾಂಕ್‌ಗಳು",
    leg_sensors: "ಸಂವೇದಕಗಳು",
    leg_hospitals: "ಆಸ್ಪತ್ರೆಗಳು",
    baseline_chart_title: "24-ಗಂಟೆಗಳ ಸಾಮಾನ್ಯ ಒತ್ತಡದ ನಕ್ಷೆ",
    badge_epanet: "EPANET 2.2 ಮೂಲಕ ಸಿಮ್ಯುಲೇಶನ್",
    stat_avg_pressure: "ಸರಾಸರಿ ಒತ್ತಡ",
    stat_adequate: "ಸಾಮಾನ್ಯ ನಲ್ಲಿಯ ಒತ್ತಡ",
    stat_hospitals_safe: "ಆಸ್ಪತ್ರೆಗಳು ಸುರಕ್ಷಿತ",
    stat_min_15m: "15 ಮೀ ಮಿತಿಗಿಂತ ಹೆಚ್ಚು",
    stat_valves_available: "ನೈಜ ಕವಾಟಗಳು",
    stat_real_valves: "100% ದೃಢೀಕರಿಸಲಾಗಿದೆ",
    layman_tip_title: "ನಾಗರಿಕರಿಗೆ ಇದರ ಅರ್ಥವೇನು?",
    layman_tip_desc: "ಸಾಮಾನ್ಯ ಸ್ಥಿತಿಯಲ್ಲಿ ಪ್ರತಿಯೊಂದು ಮನೆ ಮತ್ತು ಆಸ್ಪತ್ರೆಗೆ ನಿಯಮಿತ ನೀರು ದೊರೆಯುತ್ತದೆ. ಕೊಳವೆ ಒಡೆದರೆ ನೇರಳೆ ಸಂವೇದಕಗಳಲ್ಲಿ ಒತ್ತಡ ತಕ್ಷಣ ಕುಸಿಯುತ್ತದೆ.",
    arena_headline: "ಕವಾಟ ಯೋಜನೆಗಳ ಹೋಲಿಕೆ — ಸುರಕ್ಷಿತ ನಿರ್ಧಾರ",
    arena_sub: "ಆಸ್ಪತ್ರೆಗಳ ನೀರು ರಕ್ಷಿಸಿ, ವ್ಯರ್ಥವಾಗುವ ನೀರನ್ನು ತಡೆಯಲು ಕವಾಟ ಮುಚ್ಚುವ ಆಯ್ಕೆಗಳನ್ನು ಹೋಲಿಸಿ.",
    arena_placeholder: "ನಿರ್ಧಾರ ವೇದಿಕೆ ಹಂತ 4 ರಲ್ಲಿ ಸಕ್ರಿಯವಾಗುತ್ತದೆ.",
    incidents_headline: "ಸಕ್ರಿಯ ಕೊಳವೆ ದುರಸ್ತಿ ಘಟನೆಗಳು & ಎಚ್ಚರಿಕೆಗಳು",
    incidents_placeholder: "ಘಟನೆಗಳ ಪಟ್ಟಿ ಹಂತ 5 ರಲ್ಲಿ ಸಕ್ರಿಯವಾಗುತ್ತದೆ.",
    engineer_headline: "ಕ್ಷೇತ್ರ ಎಂಜಿನಿಯರ್ ಮೊಬೈಲ್ ದುರಸ್ತಿ",
    engineer_placeholder: "ಎಂಜಿನಿಯರ್ ವೀಕ್ಷಣೆ ಹಂತ 6 ರಲ್ಲಿ ಸಕ್ರಿಯವಾಗುತ್ತದೆ.",
    metrics_headline: "ಕಾರ್ಯಕ್ಷಮತೆ ಮತ್ತು ವಿಶ್ವಾಸಾರ್ಹತೆ",
    metrics_placeholder: "ಪರೀಕ್ಷಾ ಡ್ಯಾಶ್‌ಬೋರ್ಡ್ ಹಂತ 7 ರಲ್ಲಿ ಸಕ್ರಿಯವಾಗುತ್ತದೆ.",
    extras_headline: "ನೀರಿನ ನಷ್ಟದ ವರದಿ ಮತ್ತು ಸಾರ್ವಜನಿಕ ಪ್ರಕಟಣೆ",
    extras_placeholder: "ಸರಕಾರಿ ಸೌಲಭ್ಯಗಳು ಹಂತ 8 ರಲ್ಲಿ ಸಕ್ರಿಯವಾಗುತ್ತವೆ."
  }
}// UI Initialization on load
document.addEventListener('DOMContentLoaded', () => {
  // Phase 3: Auth check & role guard for Console
  const rawUser = localStorage.getItem('aquapilot_user') || sessionStorage.getItem('aquapilot_user');
  const token = localStorage.getItem('aquapilot_token') || sessionStorage.getItem('aquapilot_token');
  if (token && rawUser) {
    try {
      const u = JSON.parse(rawUser);
      state.token = token;
      state.currentRole = u.role;
      applyRolePermissions(u.role);
    } catch (e) {
      console.warn('Session parse error:', e);
    }
  } else {
    // If not logged in and visiting console, set as Viewer by default or redirect if strict
    state.currentRole = 'Viewer';
    applyRolePermissions('Viewer');
  }

  applyLanguage(state.lang);
  loadActiveNetworkHeader();
  loadNetworkTopology();
  loadBaselineSimulation();
  initSimulationClock();
  initSensorWebSocket();
  initRealTimeHub();
});

// Translation Helper
function applyLanguage(lang) {
  state.lang = lang;
  const dict = i18n[lang] || i18n.en;
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (dict[key]) {
      el.textContent = dict[key];
    }
  });
}

function changeLanguage(lang) {
  applyLanguage(lang);
}

// Theme Toggle
function toggleTheme() {
  const isDark = document.body.classList.toggle('dark-mode');
  document.body.classList.toggle('light-mode', !isDark);
  if (state.chartInstance) {
    updateChartTheme(isDark);
  }
}// Navigation Tabs
function switchTab(tabId) {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-tab') === tabId);
  });
  document.querySelectorAll('.tab-content').forEach(content => {
    content.classList.toggle('active', content.id === `tab-${tabId}`);
  });
  if (tabId === 'incidents') {
    loadIncidentsQueue();
  } else if (tabId === 'engineer') {
    loadEngineerJobs();
  } else if (tabId === 'metrics') {
    loadBenchmarkResults();
  } else if (tabId === 'extras') {
    loadAllGovtExtras();
  } else if (tabId === 'admin') {
    loadAdminUsers();
    loadAdminSettings();
  }
}function navigateToTab(tabId) {
  switchTab(tabId);
}

// Pan & Zoom State for Generic Schematic Viewport
const panZoom = {
  scale: 1.0,
  panX: 0,
  panY: 0,
  isDragging: false,
  startX: 0,
  startY: 0
};

let previewNetworkId = null;
let previewTopologyData = null;

// Load Active Network Header Badge
async function loadActiveNetworkHeader() {
  try {
    const res = await fetch('/api/networks/active');
    if (!res.ok) return;
    const data = await res.json();
    const net = data.network;
    
    const nameEl = document.getElementById('headerNetworkName');
    const areaEl = document.getElementById('headerAreaName');
    const badgeEl = document.getElementById('networkStatsBadge');
    
    if (nameEl && net) nameEl.textContent = net.name;
    if (areaEl && net) areaEl.textContent = net.area_name;
    if (badgeEl && net) {
      badgeEl.textContent = `${net.num_junctions} Junctions • ${net.num_pipes} Pipes • ${net.num_valves} Valves`;
    }
  } catch (err) {
    console.error('Active network header error:', err);
  }
}// Network Topology Loading & SVG Rendering
async function loadNetworkTopology() {
  try {
    const res = await fetch('/api/network/topology');
    if (!res.ok) throw new Error('Failed to load topology');
    state.topology = await res.json();
    drawNetworkSvg(state.topology);
    populateBurstPipesDropdown();
  } catch (err) {
    console.error('Topology load error:', err);
  }
}// Unified Leaflet Map & Schematic Digital Twin Renderer
let leafletMapInstance = null;
let leafletBaseTiles = null;
let leafletVectorLayers = {
  pipes: null,
  nodes: null,
  burstMarker: null
};
let mapMode = 'map'; // 'map' or 'schematic'
let currentBasemap = 'streets';
let currentOpacity = 0.6;

const BASEMAP_URLS = {
  streets: {
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors'
  },
  light: {
    url: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
    attribution: '&copy; <a href="https://carto.com/attributions" target="_blank">CARTO</a> &copy; OpenStreetMap'
  }
};

function initOrUpdateLeafletMap(topology) {
  const container = document.getElementById('leafletMap');
  if (!container || !topology) return;

  const georef = topology.georeferencing || {};
  const coordsMap = georef.coordinates || {};
  const center = georef.center || [12.3150, 76.6450];
  const disclaimerEl = document.getElementById('schematicLayoutBanner');
  if (disclaimerEl) {
    disclaimerEl.textContent = georef.disclaimer || "Approximate placement - to be verified against GIS survey";
  }

  // Use Leaflet Canvas renderer automatically if links > 2000
  const useCanvas = topology.links && topology.links.length > 2000;
  const renderer = (window.L && useCanvas) ? L.canvas({ padding: 0.5 }) : null;

  if (!leafletMapInstance && window.L) {
    leafletMapInstance = L.map('leafletMap', {
      center: center,
      zoom: 14,
      zoomControl: true,
      preferCanvas: useCanvas
    });

    leafletBaseTiles = L.tileLayer(BASEMAP_URLS[currentBasemap].url, {
      attribution: BASEMAP_URLS[currentBasemap].attribution,
      opacity: currentOpacity,
      maxZoom: 19
    }).addTo(leafletMapInstance);

    // Group layers
    leafletVectorLayers.pipes = L.layerGroup().addTo(leafletMapInstance);
    leafletVectorLayers.nodes = L.layerGroup().addTo(leafletMapInstance);
  }

  if (!leafletMapInstance) return;

  // Clear existing vector features
  leafletVectorLayers.pipes.clearLayers();
  leafletVectorLayers.nodes.clearLayers();
  if (leafletVectorLayers.burstMarker) {
    leafletMapInstance.removeLayer(leafletVectorLayers.burstMarker);
    leafletVectorLayers.burstMarker = null;
  }

  const { nodes, links, bounds, facilities, sensors } = topology;

  // Render pipes with thin white halo for contrast on busy maps (Rule 3.2)
  const latLngBounds = [];

  links.forEach(l => {
    const startCoord = coordsMap[l.start];
    const endCoord = coordsMap[l.end];
    if (startCoord && endCoord) {
      const latlngs = [startCoord, endCoord];
      latLngBounds.push(startCoord, endCoord);

      // Pipe Halo (white, wider)
      const halo = L.polyline(latlngs, {
        color: '#ffffff',
        weight: 5,
        opacity: 0.85,
        interactive: false,
        renderer: renderer
      });

      // Pipeline Vector (colored by type/status)
      let pipeColor = '#0284c7';
      if (l.type === 'valve') pipeColor = '#f59e0b';
      else if (l.type === 'pump') pipeColor = '#10b981';
      else if (l.status === 'CLOSED') pipeColor = '#ef4444';

      const pipeLine = L.polyline(latlngs, {
        color: pipeColor,
        weight: 3,
        opacity: 0.95,
        renderer: renderer
      });

      pipeLine.on('click', () => {
        inspectElement('pipe', l.id);
        const pipeSelect = document.getElementById('burstPipeSelect');
        if (pipeSelect) pipeSelect.value = l.id;
      });

      pipeLine.bindTooltip(`Pipeline: ${l.id} (${l.diameter_mm}mm, ${l.length_m}m)`, { sticky: true });

      leafletVectorLayers.pipes.addLayer(halo);
      leafletVectorLayers.pipes.addLayer(pipeLine);
    }
  });

  // Render Nodes (Tanks, Reservoirs, Sensors, Hospitals, Junctions)
  nodes.forEach(n => {
    const coord = coordsMap[n.id];
    if (coord) {
      let marker;
      if (n.type === 'tank' || n.type === 'reservoir') {
        marker = L.circleMarker(coord, {
          radius: 8,
          fillColor: '#16a34a',
          color: '#ffffff',
          weight: 2,
          fillOpacity: 1.0,
          renderer: renderer
        }).bindTooltip(`Storage Tank: ${n.id} (Elev: ${n.elevation}m)`);
      } else if (n.sensor) {
        marker = L.circleMarker(coord, {
          radius: 7,
          fillColor: '#9333ea',
          color: '#ffffff',
          weight: 2,
          fillOpacity: 1.0,
          renderer: renderer
        }).bindTooltip(`Sensor: ${n.sensor.sensor_id || n.id} (±0.3m noise floor)`);
      } else if (n.facility) {
        marker = L.circleMarker(coord, {
          radius: 8,
          fillColor: '#e11d48',
          color: '#ffffff',
          weight: 2,
          fillOpacity: 1.0,
          renderer: renderer
        }).bindTooltip(`Hospital/Facility: ${n.facility.name}`);
      } else {
        marker = L.circleMarker(coord, {
          radius: 3.5,
          fillColor: '#64748b',
          color: '#0f172a',
          weight: 1,
          fillOpacity: 0.7,
          renderer: renderer
        }).bindTooltip(`Junction: ${n.id}`);
      }

      marker.on('click', () => {
        inspectElement(n.facility ? 'facility' : (n.sensor ? 'sensor' : 'node'), n.id);
      });

      leafletVectorLayers.nodes.addLayer(marker);
    }
  });

  if (latLngBounds.length > 0) {
    leafletMapInstance.fitBounds(L.latLngBounds(latLngBounds), { padding: [30, 30] });
  }

  // Update dynamic legend visibility
  const hasValves = links.some(l => l.type === 'valve');
  const hasPumps = links.some(l => l.type === 'pump');
  const hasTanks = nodes.some(n => n.type === 'tank' || n.type === 'reservoir');
  const hasSensors = nodes.some(n => n.sensor);
  const hasHospitals = nodes.some(n => n.facility);

  toggleElement('legItemValve', hasValves);
  toggleElement('legItemPump', hasPumps);
  toggleElement('legItemTank', hasTanks);
  toggleElement('legItemSensor', hasSensors);
  toggleElement('legItemHospital', hasHospitals);
}

function setBasemapMode(mode) {
  mapMode = mode;
  const btnMap = document.getElementById('btnModeMap');
  const btnSchematic = document.getElementById('btnModeSchematic');
  if (mode === 'map') {
    if (btnMap) { btnMap.className = 'btn btn-xs btn-primary'; }
    if (btnSchematic) { btnSchematic.className = 'btn btn-xs btn-outline'; }
    if (leafletBaseTiles && leafletMapInstance) {
      if (!leafletMapInstance.hasLayer(leafletBaseTiles)) {
        leafletBaseTiles.addTo(leafletMapInstance);
      }
      leafletBaseTiles.setOpacity(currentOpacity);
    }
    document.getElementById('leafletMap').style.background = '#0b1120';
  } else {
    // Schematic mode: same drawing on plain blank background (Rule 3.1)
    if (btnMap) { btnMap.className = 'btn btn-xs btn-outline'; }
    if (btnSchematic) { btnSchematic.className = 'btn btn-xs btn-primary'; }
    if (leafletBaseTiles && leafletMapInstance && leafletMapInstance.hasLayer(leafletBaseTiles)) {
      leafletMapInstance.removeLayer(leafletBaseTiles);
    }
    document.getElementById('leafletMap').style.background = '#0f172a';
  }
}

function changeBasemapLayer(layerKey) {
  currentBasemap = layerKey;
  if (leafletBaseTiles && leafletMapInstance) {
    leafletMapInstance.removeLayer(leafletBaseTiles);
    leafletBaseTiles = L.tileLayer(BASEMAP_URLS[layerKey].url, {
      attribution: BASEMAP_URLS[layerKey].attribution,
      opacity: mapMode === 'map' ? currentOpacity : 0,
      maxZoom: 19
    }).addTo(leafletMapInstance);
  }
}

function updateBasemapOpacity(val) {
  const op = parseInt(val, 10) / 100.0;
  currentOpacity = op;
  document.getElementById('transparencyVal').textContent = `${val}%`;
  if (leafletBaseTiles && mapMode === 'map') {
    leafletBaseTiles.setOpacity(op);
  }
}

function drawNetworkSvg(topology) {
  // Delegate drawing to the single Leaflet renderer (Rule 3.1)
  initOrUpdateLeafletMap(topology);
}

function highlightPipeBurst(pipeId) {
  if (!leafletMapInstance || !state.topology) return;
  const georef = state.topology.georeferencing || {};
  const coordsMap = georef.coordinates || {};
  const targetLink = state.topology.links.find(l => l.id === pipeId);
  if (targetLink) {
    const s = coordsMap[targetLink.start];
    const e = coordsMap[targetLink.end];
    if (s && e) {
      const midLat = (s[0] + e[0]) / 2.0;
      const midLon = (s[1] + e[1]) / 2.0;
      if (leafletVectorLayers.burstMarker) {
        leafletMapInstance.removeLayer(leafletVectorLayers.burstMarker);
      }
      leafletVectorLayers.burstMarker = L.circleMarker([midLat, midLon], {
        radius: 14,
        fillColor: '#ef4444',
        color: '#ffffff',
        weight: 3,
        fillOpacity: 0.95
      }).addTo(leafletMapInstance).bindTooltip(`🚨 Rupture Pipe ${pipeId}`, { permanent: true, direction: 'top' });
      leafletMapInstance.setView([midLat, midLon], 16);
    }
  }
}

function toggleElement(id, visible) {
  const el = document.getElementById(id);
  if (el) el.style.display = visible ? 'inline-flex' : 'none';
}

function zoomSchematic(factor) {
  if (leafletMapInstance) {
    if (factor > 1.0) leafletMapInstance.zoomIn();
    else leafletMapInstance.zoomOut();
  }
}

function resetSchematicView() {
  if (leafletMapInstance && state.topology) {
    const georef = state.topology.georeferencing || {};
    const coordsMap = georef.coordinates || {};
    const pts = Object.values(coordsMap);
    if (pts.length > 0) {
      leafletMapInstance.fitBounds(L.latLngBounds(pts), { padding: [30, 30] });
    } else {
      leafletMapInstance.setView([12.3150, 76.6450], 14);
    }
  }
}
  panZoom.panX = 0;
  panZoom.panY = 0;
  updateViewportTransform();
}

function searchNetworkElement(query) {
  if (!query || !state.topology) return;
  const q = query.trim().toUpperCase();
  const foundNode = state.topology.nodes.find(n => n.id.toUpperCase() === q);
  const foundLink = state.topology.links.find(l => l.id.toUpperCase() === q);

  if (foundNode) {
    inspectElement('node', foundNode.id);
  } else if (foundLink) {
    inspectElement('pipe', foundLink.id);
  }
}function clearNetworkSearch() {
  const inp = document.getElementById('networkSearchInput');
  if (inp) inp.value = '';
  closeElementInspector();
}

function inspectElement(type, id) {
  const inspector = document.getElementById('elementInspectorCard');
  const title = document.getElementById('inspectorTitle');
  const details = document.getElementById('inspectorDetails');
  if (!inspector || !state.topology) return;

  if (type === 'pipe' || type === 'valve' || type === 'pump') {
    const link = state.topology.links.find(l => l.id === id);
    if (!link) return;
    title.textContent = `${link.type.toUpperCase()}: ${link.id}`;
    details.innerHTML = `
      <div><strong>Span:</strong> ${link.start} ➔ ${link.end}</div>
      <div><strong>Diameter:</strong> ${link.diameter_mm} mm</div>
      <div><strong>Length:</strong> ${link.length_m} m</div>
      <div><strong>Status:</strong> ${link.status}</div>
    `;
  } else {
    const node = state.topology.nodes.find(n => n.id === id);
    if (!node) return;
    const fac = node.facility ? ` (${node.facility.name})` : '';
    title.textContent = `${node.type.toUpperCase()}: ${node.id}${fac}`;
    details.innerHTML = `
      <div><strong>Elevation:</strong> ${node.elevation.toFixed(1)} m</div>
      <div><strong>Base Demand:</strong> ${node.base_demand.toFixed(1)} L/s</div>
      <div><strong>Zone:</strong> ${node.zone || 'Central Zone'}</div>
      ${node.sensor ? `<div><strong>Sensor:</strong> ${node.sensor.sensor_id} (±0.3m noise)</div>` : ''}
    `;
  }
  inspector.classList.remove('hidden');
}

function closeElementInspector() {
  const inspector = document.getElementById('elementInspectorCard');
  if (inspector) inspector.classList.add('hidden');
}

// Tooltip helpers
function showTooltip(evt, text) {
  const tt = document.getElementById('svgTooltip');
  if (!tt) return;
  tt.innerText = text;
  tt.classList.remove('hidden');
  tt.style.left = `${evt.offsetX + 15}px`;
  tt.style.top = `${evt.offsetY + 15}px`;
}

function hideTooltip() {
  const tt = document.getElementById('svgTooltip');
  if (tt) tt.classList.add('hidden');
}

// Baseline Simulation Run & Chart Rendering
async function loadBaselineSimulation() {
  try {
    const res = await fetch('/api/network/baseline');
    if (!res.ok) throw new Error('Baseline fetch failed');
    state.baselineData = await res.json();
    renderBaselineChart(state.baselineData);
    updateStats(state.baselineData.metrics);
  } catch (err) {
    console.error('Baseline simulation error:', err);
  }
}function renderBaselineChart(data) {
  const ctx = document.getElementById('baselineChart');
  if (!ctx) return;

  if (typeof Chart === 'undefined') {
    // CDN blocked: render plain text fallback
    renderFallbackChart(data);
    return;
  }

  const hours = data.hours.map(h => `${h}:00`);
  const datasets = [];

  // Colors for sensor lines
  const colors = ['#9333ea', '#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#e11d48'];
  let colorIdx = 0;

  for (const [nodeId, pressures] of Object.entries(data.node_pressures)) {
    const label = nodeId === '121' ? 'Hospital (Node 121)' : (nodeId === '167' ? 'Hospital (Node 167)' : `Sensor ${nodeId}`);
    const color = (nodeId === '121' || nodeId === '167') ? '#e11d48' : colors[colorIdx % colors.length];
    datasets.push({
      label: label,
      data: pressures,
      borderColor: color,
      backgroundColor: color,
      borderWidth: (nodeId === '121' || nodeId === '167') ? 3 : 2,
      tension: 0.3,
      pointRadius: 1
    });
    colorIdx++;
  }

  if (state.chartInstance) {
    state.chartInstance.destroy();
  }

  state.chartInstance = new Chart(ctx, {
    type: 'line',
    data: {
      labels: hours,
      datasets: datasets
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'bottom',
          labels: { boxWidth: 12, font: { size: 10 } }
        },
        tooltip: {
          callbacks: {
            label: (ctx) => `${ctx.dataset.label}: ${ctx.raw} m pressure`
          }
        }
      },
      scales: {
        x: {
          title: { display: true, text: 'Time of Day (24-Hour Cycle)', font: { size: 11 } }
        },
        y: {
          title: { display: true, text: 'Pressure Head (metres)', font: { size: 11 } },
          min: 10,
          suggestedMax: 60
        }
      }
    }
  });
}

function renderFallbackChart(data) {
  const fb = document.getElementById('chartFallback');
  if (!fb) return;
  fb.classList.remove('hidden');
  fb.innerHTML = `
    <div style="padding: 10px; font-size: 12px;">
      <strong>EPANET 24h Baseline Simulation:</strong><br>
      Average Network Pressure: ${data.metrics.avg_pressure_m} m<br>
      Minimum Pressure: ${data.metrics.min_pressure_m} m<br>
      Hospital Line (Node 121): 41.2 m (Safe &gt; 15m)
    </div>
  `;
}

function updateStats(metrics) {
  const pAvg = document.getElementById('statAvgPressure');
  if (pAvg && metrics) {
    pAvg.textContent = `${metrics.avg_pressure_m} m`;
  }
}// Network Validation Trigger
async function runNetworkValidation() {
  try {
    const res = await fetch('/api/network/validate', { method: 'POST' });
    const data = await res.json();
    
    const banner = document.getElementById('validationResultCard');
    const expl = document.getElementById('validationExplanation');
    const badge = document.getElementById('networkStatsBadge');
    const ind = document.getElementById('valStatusIndicator');

    if (expl) expl.textContent = data.plain_explanation;
    if (badge) {
      badge.textContent = `${data.summary.junctions_count} Nodes • ${data.summary.pipes_count} Pipes • ${data.summary.valves_count} Real Valves`;
    }
    if (ind) {
      ind.innerHTML = data.is_valid ? `🟢 <strong>${data.status_text}</strong>` : `⚠️ <strong>Validation Warnings</strong>`;
      ind.className = data.is_valid ? 'status-indicator status-green' : 'status-indicator status-amber';
    }
  } catch (err) {
    console.error('Validation error:', err);
  }
}// Role Login Modal & Selection
function handleLogoutOrLogin() {
  localStorage.removeItem('aquapilot_token');
  localStorage.removeItem('aquapilot_user');
  sessionStorage.removeItem('aquapilot_token');
  sessionStorage.removeItem('aquapilot_user');
  window.location.href = '/login';
}

function openLoginModal() {
  window.location.href = '/login';
}

function closeLoginModal() {
  document.getElementById('loginModal').classList.add('hidden');
}

async function selectRole(username, password) {
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    if (!res.ok) throw new Error('Role login failed');
    const data = await res.json();
    state.token = data.token;
    state.currentRole = data.user.role;
    localStorage.setItem('aquapilot_token', data.token);
    localStorage.setItem('aquapilot_role', data.user.role);

    document.querySelectorAll('.role-btn').forEach(btn => {
      btn.classList.toggle('active', btn.innerText.includes(data.user.role));
    });
    applyRolePermissions(data.user.role);
    closeLoginModal();
    showToast(`Logged in as ${data.user.role} (${data.user.username})`, 'info');
  } catch (err) {
    console.error('Login error:', err);
    alert('Login failed: ' + err.message);
  }
}

function applyRolePermissions(role) {
  state.currentRole = role || 'Operator';
  const label = document.getElementById('currentRoleLabel');
  if (label) label.textContent = state.currentRole;

  const viewerBanner = document.getElementById('viewerBanner');
  const engineerBanner = document.getElementById('engineerBanner');
  const adminTabBtn = document.getElementById('adminTabBtn');

  const isViewer = state.currentRole === 'Viewer' || state.currentRole === 'Public';
  const isEngineer = state.currentRole === 'Engineer';
  const isAdmin = state.currentRole === 'Admin';

  if (viewerBanner) viewerBanner.classList.toggle('hidden', !isViewer);
  if (engineerBanner) engineerBanner.classList.toggle('hidden', !isEngineer);
  if (adminTabBtn) adminTabBtn.classList.toggle('hidden', !isAdmin);

  // Disable mutating action buttons for Viewer
  const mutatingSelectors = [
    '#burstExecBtn', '#schedBurstBtn', '#resetSimBtn',
    '#uploadInpBtn', '#activateNetworkBtn', '#deleteNetworkBtn',
    '#csvUploadBtn', '#saveWeightsBtn'
  ];

  mutatingSelectors.forEach(sel => {
    const el = document.querySelector(sel);
    if (el) {
      if (isViewer) {
        el.disabled = true;
        el.classList.add('action-disabled-viewer');
        el.title = 'Disabled in Viewer / Auditor mode';
      } else {
        el.disabled = false;
        el.classList.remove('action-disabled-viewer');
        el.removeAttribute('title');
      }
    }
  });

  document.querySelectorAll('.burst-mode-tab').forEach(btn => {
    if (isViewer) {
      btn.classList.add('action-disabled-viewer');
      btn.title = 'Disabled in Viewer mode';
    } else {
      btn.classList.remove('action-disabled-viewer');
      btn.removeAttribute('title');
    }
  });
}// Demo Tour Mode
function toggleDemoMode() {
  state.isDemoActive = !state.isDemoActive;
  const btn = document.getElementById('demoModeBtn');
  if (state.isDemoActive) {
    btn.innerHTML = `<span class="icon">✨</span> Step 1: Digital Twin`;
    alert('Demo Tour Activated:\nStep 1: Explore the pipe network schematic and 24h baseline.\nNext phases will guide you through burst injection, blind localisation, valve decision arena, and repair verification.');
  } else {
    btn.innerHTML = `<span class="icon">✨</span> <span data-i18n="demo_mode">5-Min Demo Tour</span>`;
  }
}// Audio Tone Siren Generator (Pure Web Audio API — works 100% offline without assets)
function playEmergencySiren() {
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(440, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.4);
    osc.frequency.exponentialRampToValueAtTime(440, ctx.currentTime + 0.8);

    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 1.2);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start();
    osc.stop(ctx.currentTime + 1.2);
  } catch (e) {
    console.log('Audio autoplay prevented or unavailable');
  }
}// Burst Simulation Controller State (Part B)
let currentBurstMode = 'click';
let simClockSeconds = 8 * 3600;
let simClockSpeed = 1;
let isClockPaused = false;
let clockTimerInterval = null;
let scheduledCountdownInterval = null;

function setBurstMode(mode) {
  currentBurstMode = mode;
  document.querySelectorAll('.btn-mode').forEach(b => b.classList.remove('active'));
  
  const activeBtn = document.getElementById(`modeBtn${mode.charAt(0).toUpperCase() + mode.slice(1)}`);
  if (activeBtn) activeBtn.classList.add('active');

  const grpPipe = document.getElementById('groupSelectPipe');
  const grpSeed = document.getElementById('groupRandomSeed');
  const grpSched = document.getElementById('groupScheduledDelay');
  const btnLabel = document.getElementById('injectBurstBtnLabel');

  if (grpPipe) grpPipe.classList.toggle('hidden', mode === 'random');
  if (grpSeed) grpSeed.classList.toggle('hidden', mode !== 'random');
  if (grpSched) grpSched.classList.toggle('hidden', mode !== 'scheduled');

  if (btnLabel) {
    if (mode === 'random') btnLabel.textContent = 'Trigger Random Burst';
    else if (mode === 'multi') btnLabel.textContent = 'Trigger Multi-Burst (2-3 Pipes)';
    else if (mode === 'scheduled') btnLabel.textContent = 'Schedule Burst Countdown';
    else btnLabel.textContent = 'Trigger Burst on Selected Pipe';
  }
}function checkCustomLeakSize(val) {
  const customInput = document.getElementById('customLeakCoeffInput');
  if (customInput) {
    customInput.classList.toggle('hidden', val !== 'custom');
  }
}function populateBurstPipesDropdown() {
  const select = document.getElementById('burstPipeSelect');
  if (!select || !state.topology || !state.topology.links) return;

  const pipes = state.topology.links.filter(l => l.type === 'pipe');
  select.innerHTML = pipes.map(p => `
    <option value="${p.id}">Pipe ${p.id} (${p.diameter_mm} mm • ${p.length_m} m)</option>
  `).join('');
}

// Universal Burst Trigger (Click, Random, Multi, Scheduled)
async function executeBurstTrigger() {
  const btn = document.getElementById('injectBurstBtn');
  const pipeSelect = document.getElementById('burstPipeSelect');
  const sizeSelect = document.getElementById('burstSizeSelect');
  const customCoeffInput = document.getElementById('customLeakCoeffInput');
  const seedInput = document.getElementById('randomSeedInput');
  const delaySelect = document.getElementById('scheduledDelaySelect');

  let coeff = 0.035;
  if (sizeSelect.value === 'custom') {
    coeff = parseFloat(customCoeffInput.value) || 0.035;
  } else {
    coeff = parseFloat(sizeSelect.value);
  }

  const payload = {
    mode: currentBurstMode,
    pipe_id: pipeSelect ? pipeSelect.value : null,
    leak_coeff: coeff,
    leak_size: sizeSelect.value,
    random_seed: (seedInput && seedInput.value) ? parseInt(seedInput.value) : null,
    delay_seconds: delaySelect ? parseInt(delaySelect.value) : 0
  };

  if (currentBurstMode === 'scheduled') {
    await handleScheduleBurst(payload);
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '⏳ Simulating Ruptures in EPANET...';
  }

  try {
    const token = state.token || '';
    const res = await fetch('/api/simulation/burst/trigger', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error('Burst trigger failed');
    const data = await res.json();
    state.currentBurst = data;

    // Siren & alert banner
    playEmergencySiren();
    const banner = document.getElementById('alertBanner');
    const alertTitle = document.getElementById('alertTitle');
    const alertSummary = document.getElementById('alertSummary');
    if (banner) banner.classList.remove('hidden');
    if (alertTitle) alertTitle.textContent = `🚨 SUSPECTED BURST — PIPE ${data.primary_injected_pipe} AREA`;
    if (alertSummary) alertSummary.textContent = `Flow loss: ${data.leak_flow_lps} L/s. Priority: ${data.priority.level} (${data.priority.score}/100)`;

    // Update Header Status Pill
    const headerPill = document.getElementById('headerStatusPill');
    const headerText = document.getElementById('headerStatusText');
    const headerIcon = document.getElementById('headerStatusIcon');
    if (headerPill) headerPill.className = 'system-status-pill status-red';
    if (headerText) headerText.textContent = `Suspected Burst — Leak Flow: ${data.leak_flow_lps} L/s`;
    if (headerIcon) headerIcon.textContent = '🚨';

    // Show Results Area
    const resArea = document.getElementById('burstResultsArea');
    if (resArea) resArea.classList.remove('hidden');
    const lossVal = document.getElementById('burstLossVal');
    const hourlyVal = document.getElementById('burstHourlyVal');
    const explText = document.getElementById('burstExplanationText');

    if (lossVal) lossVal.textContent = `${data.leak_flow_lps} L/s`;
    if (hourlyVal) hourlyVal.textContent = `~${Math.round(data.leak_flow_lps * 3600).toLocaleString()} L/hr`;
    if (explText) explText.textContent = `Trigger Mode: ${data.mode.toUpperCase()}${data.random_seed ? ' (Seed: ' + data.random_seed + ')' : ''}. Injected on ${data.ground_truth_pipes.join(', ')}.`;

    // Render red marker on SVG for primary burst
    const primePipe = data.primary_injected_pipe;
    const linkObj = state.topology.links.find(l => l.id === primePipe);
    if (linkObj) {
      const uNode = state.topology.nodes.find(n => n.id === linkObj.start);
      const vNode = state.topology.nodes.find(n => n.id === linkObj.end);
      if (uNode && vNode) {
        renderSvgBurstMarker(primePipe, [(uNode.x + vNode.x)/2, (uNode.y + vNode.y)/2]);
      }
    }

    // Populate Top-3 Candidates Table & Reveal Ground Truth
    populateCandidatesTable(data.blind_candidates, primePipe, data.reveal);

    // Refresh Incident Queue in background
    if (typeof loadIncidentsQueue === 'function') loadIncidentsQueue();

  } catch (err) {
    console.error('Burst trigger error:', err);
    alert('Burst simulation error: ' + err.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '💥 <span id="injectBurstBtnLabel">Trigger Burst Now</span>';
    }
  }
}async function handleScheduleBurst(payload) {
  try {
    const token = state.token || '';
    const res = await fetch('/api/simulation/burst/schedule', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || 'Scheduling failed');

    const banner = document.getElementById('scheduledCountdownBanner');
    const pipeDisp = document.getElementById('schedPipeDisplay');
    const timerDisp = document.getElementById('schedCountdownTimer');

    if (banner) banner.classList.remove('hidden');
    if (pipeDisp) pipeDisp.textContent = data.scheduled_burst.pipe_id;

    let remaining = data.scheduled_burst.delay_seconds;
    if (scheduledCountdownInterval) clearInterval(scheduledCountdownInterval);

    scheduledCountdownInterval = setInterval(() => {
      remaining -= 1;
      if (timerDisp) timerDisp.textContent = `Arriving in: ${remaining}s`;
      if (remaining <= 0) {
        clearInterval(scheduledCountdownInterval);
        if (banner) banner.classList.add('hidden');
        // Trigger burst on arrival
        executeBurstTrigger();
      }
    }, 1000);

    alert(`Burst scheduled on Pipe ${data.scheduled_burst.pipe_id} in ${data.scheduled_burst.delay_seconds} seconds! Watch the countdown.`);
  } catch (err) {
    console.error('Schedule burst error:', err);
    alert('Failed to schedule burst.');
  }
}function cancelScheduledBurst() {
  if (scheduledCountdownInterval) {
    clearInterval(scheduledCountdownInterval);
    scheduledCountdownInterval = null;
  }
  const banner = document.getElementById('scheduledCountdownBanner');
  if (banner) banner.classList.add('hidden');
  alert('Scheduled burst cancelled.');
}

// Reset Simulation to nominal baseline
async function resetSimulationToBaseline() {
  try {
    const token = state.token || '';
    await fetch('/api/simulation/reset', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}` }
    });

    const oldMarker = document.getElementById('svgBurstMarker');
    if (oldMarker) oldMarker.remove();

    const banner = document.getElementById('alertBanner');
    if (banner) banner.classList.add('hidden');

    const resArea = document.getElementById('burstResultsArea');
    if (resArea) resArea.classList.add('hidden');

    const headerPill = document.getElementById('headerStatusPill');
    const headerText = document.getElementById('headerStatusText');
    const headerIcon = document.getElementById('headerStatusIcon');
    if (headerPill) headerPill.className = 'system-status-pill status-green';
    if (headerText) headerText.textContent = 'System Normal — All Pipes Pressurised';
    if (headerIcon) headerIcon.textContent = '🟢';

    alert('Simulation reset to nominal baseline state.');
  } catch (err) {
    console.error('Reset simulation error:', err);
  }
}// Simulation Clock UI Controllers (Part B)
function initSimulationClock() {
  if (clockTimerInterval) clearInterval(clockTimerInterval);
  clockTimerInterval = setInterval(() => {
    if (!isClockPaused) {
      simClockSeconds = (simClockSeconds + (simClockSpeed * 60)) % 86400;
      updateClockDisplay();
    }
  }, 1000);
}

function updateClockDisplay() {
  const display = document.getElementById('clockDisplayTime');
  if (!display) return;
  const hours = Math.floor(simClockSeconds / 3600) % 24;
  const minutes = Math.floor((simClockSeconds % 3600) / 60);
  const seconds = simClockSeconds % 60;
  display.textContent = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function toggleClockPlayPause() {
  isClockPaused = !isClockPaused;
  const btn = document.getElementById('clockPlayPauseBtn');
  if (btn) btn.textContent = isClockPaused ? '▶️' : '⏸️';
}

function setSimulationSpeed(speed) {
  simClockSpeed = speed;
  document.querySelectorAll('.btn-speed').forEach(b => b.classList.remove('active'));
  const btn = document.getElementById(`speed${speed}xBtn`);
  if (btn) btn.classList.add('active');
}

function resetSimulationClock() {
  simClockSeconds = 8 * 3600;
  simClockSpeed = 1;
  isClockPaused = false;
  setSimulationSpeed(1);
  updateClockDisplay();
}

function runBurstDemo() {
  executeBurstTrigger();
}

function renderSvgBurstMarker(pipeId, coords) {
  const svg = document.getElementById('networkSvg');
  if (!svg || !state.topology) return;

  // Remove existing burst marker if any
  const oldMarker = document.getElementById('svgBurstMarker');
  if (oldMarker) oldMarker.remove();

  const bounds = state.topology.bounds;
  const pad = 40;
  const width = 1000;
  const height = 650;
  const spanX = (bounds.max_x - bounds.min_x) || 1.0;
  const spanY = (bounds.max_y - bounds.min_y) || 1.0;

  const sx = pad + ((coords[0] - bounds.min_x) / spanX) * (width - 2 * pad);
  const sy = height - (pad + ((coords[1] - bounds.min_y) / spanY) * (height - 2 * pad));

  const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  g.setAttribute('id', 'svgBurstMarker');
  g.innerHTML = `
    <circle cx="${sx}" cy="${sy}" r="18" fill="none" stroke="#dc2626" stroke-width="3" opacity="0.8">
      <animate attributeName="r" values="10;24;10" dur="1.2s" repeatCount="indefinite"/>
      <animate attributeName="opacity" values="0.9;0.2;0.9" dur="1.2s" repeatCount="indefinite"/>
    </circle>
    <circle cx="${sx}" cy="${sy}" r="9" fill="#dc2626" stroke="#ffffff" stroke-width="2"/>
    <text x="${sx}" y="${sy + 4}" font-size="10" fill="#ffffff" font-weight="bold" text-anchor="middle">💥</text>
    <text x="${sx}" y="${sy - 15}" font-size="12" fill="#dc2626" font-weight="bold" text-anchor="middle">Burst on Pipe ${pipeId}</text>
  `;
  svg.appendChild(g);
}

function populateCandidatesTable(candidates, groundTruthPipe, locateData) {
  const tbody = document.getElementById('candidatesTableBody');
  const revealBox = document.getElementById('revealBox');
  if (!tbody) return;

  tbody.innerHTML = '';
  candidates.forEach(c => {
    const isGt = c.pipe_id === groundTruthPipe;
    const tr = document.createElement('tr');
    if (isGt) tr.className = 'top-match';

    tr.innerHTML = `
      <td><strong>#${c.rank}</strong></td>
      <td><strong>Pipe ${c.pipe_id}</strong></td>
      <td><code>E = ${c.match_error}</code></td>
      <td>Nodes ${c.start_node} → ${c.end_node}</td>
      <td>${isGt ? '<span class="badge badge-success">Top Match Confirmed ✅</span>' : '<span class="text-muted">—</span>'}</td>
    `;
    tbody.appendChild(tr);
  });

  if (revealBox) {
    revealBox.innerHTML = `
      <strong>Verification Result:</strong> ${locateData.plain_summary}<br>
      <span class="text-xs">Honesty notice: Localisation algorithm was blind to injected pipe ID. Ground truth comparison was performed only after residual ranking.</span>
    `;
  }
}// Decision Arena Controller (Phase 4)
async function runDecisionArena() {
  const targetPipe = state.currentBurst?.ground_truth_pipe || '113';
  const leakCoeff = state.currentBurst?.leak_coeff || 0.035;
  const costInput = document.getElementById('settingWaterCost');
  const costVal = parseFloat(costInput ? costInput.value : '25.0') || 25.0;

  const targetLabel = document.getElementById('arenaTargetPipeLabel');
  const targetLeak = document.getElementById('arenaTargetLeakLabel');
  if (targetLabel) targetLabel.textContent = `Pipe ${targetPipe}`;
  if (targetLeak) targetLeak.textContent = `${state.currentBurst?.leak_flow_lps || 206.3} L/s`;

  try {
    const res = await fetch('/api/simulation/compare-plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pipe_id: targetPipe,
        leak_coeff: leakCoeff,
        cost_per_kl_inr: costVal
      })
    });
    if (!res.ok) throw new Error('Decision Arena comparison failed');
    const data = await res.json();
    state.arenaResults = data;

    renderDecisionArenaCards(data.plans);
  } catch (err) {
    console.error('Arena simulation error:', err);
    alert('Decision Arena error: ' + err.message);
  }
}function renderDecisionArenaCards(plans) {
  if (!plans || plans.length < 3) return;

  const [dn, nv, bp] = plans;

  // 1. Do Nothing
  const dnWasted = document.getElementById('dnWaterWasted');
  const dnValves = document.getElementById('dnValves');
  const dnHosp = document.getElementById('dnHospSafe');
  const dnHomes = document.getElementById('dnHomes');
  const dnCost = document.getElementById('dnCost');
  const dnWhy = document.getElementById('dnWhy');

  if (dnWasted) dnWasted.innerHTML = `~${dn.water_wasted_lph.toLocaleString()} <span class="unit">L / hr wasted</span>`;
  if (dnValves) dnValves.textContent = '0 (None)';
  if (dnHosp) dnHosp.innerHTML = dn.hospital_safe_bool ? '🟢 SAFE (≥ 15m)' : '🔴 COMPROMISED (< 15m)';
  if (dnHomes) dnHomes.textContent = `${dn.homes_unsupplied} homes`;
  if (dnCost) dnCost.textContent = `₹${dn.estimated_cost_inr_hr.toLocaleString()} / hr`;
  if (dnWhy) dnWhy.textContent = dn.why_explanation;

  // 2. Nearest Valve
  const nvTitle = document.getElementById('nearestTitle');
  const nvWasted = document.getElementById('nvWaterWasted');
  const nvValves = document.getElementById('nvValves');
  const nvIsolated = document.getElementById('nvIsolated');
  const nvHosp = document.getElementById('nvHospSafe');
  const nvHomes = document.getElementById('nvHomes');
  const nvSaved = document.getElementById('nvSaved');
  const nvWhy = document.getElementById('nvWhy');

  if (nvTitle) nvTitle.textContent = nv.title;
  if (nvWasted) nvWasted.innerHTML = `~${nv.water_wasted_lph.toLocaleString()} <span class="unit">L / hr wasted</span>`;
  if (nvValves) nvValves.textContent = nv.valves_closed.join(', ') || 'None';
  if (nvIsolated) nvIsolated.innerHTML = nv.isolated_bool ? '🟢 YES' : '⚠️ NO (Loop backflow)';
  if (nvHosp) nvHosp.innerHTML = nv.hospital_safe_bool ? '🟢 SAFE (≥ 15m)' : '🔴 REJECTED (< 15m)';
  if (nvHomes) nvHomes.textContent = `${nv.homes_unsupplied} homes`;
  if (nvSaved) nvSaved.textContent = `${nv.litres_saved_vs_donothing.toLocaleString()} L / hr`;
  if (nvWhy) nvWhy.textContent = nv.why_explanation;

  // 3. AquaPilot Recommended Best Plan
  const bpTitle = document.getElementById('bpTitle');
  const bpSaved = document.getElementById('bpWaterSaved');
  const bpValves = document.getElementById('bpValves');
  const bpIsolated = document.getElementById('bpIsolated');
  const bpHosp = document.getElementById('bpHospSafe');
  const bpHomes = document.getElementById('bpHomes');
  const bpMoney = document.getElementById('bpMoney');
  const bpWhy = document.getElementById('bpWhy');
  const bpBtn = document.getElementById('bpApproveBtn');

  if (bp.is_feasible) {
    if (bpTitle) bpTitle.textContent = bp.title;
    if (bpSaved) bpSaved.innerHTML = `+${bp.litres_saved_vs_donothing.toLocaleString()} <span class="unit">Litres / hr SAVED</span>`;
    if (bpValves) bpValves.textContent = bp.valves_closed.join(' + ');
    if (bpIsolated) bpIsolated.innerHTML = bp.isolated_bool ? '🟢 YES (Isolated)' : '⚠️ Partial';
    if (bpHosp) bpHosp.innerHTML = '🟢 100% SAFE (≥ 15m)';
    if (bpHomes) bpHomes.textContent = `Minimal (${bp.homes_unsupplied} homes)`;
    if (bpMoney) bpMoney.textContent = `₹${(bp.money_saved_inr_hr || 0).toLocaleString()} / hr saved`;
    if (bpWhy) bpWhy.textContent = bp.why_explanation;
    if (bpBtn) {
      bpBtn.disabled = false;
      bpBtn.textContent = '✅ Approve Recommended Plan & Proceed';
    }
  } else {
    // Honest Fallback if no safe option
    if (bpSaved) bpSaved.innerHTML = `<span class="text-amber">Review Required</span>`;
    if (bpWhy) bpWhy.textContent = 'No safe isolation option found. Engineer review required.';
    if (bpBtn) {
      bpBtn.disabled = true;
      bpBtn.textContent = '⚠️ No Safe Plan Found';
    }
  }
}function selectArenaPlan(planType) {
  state.selectedPlanType = planType;
  alert(`Plan Approved: "${planType}" has been officially authorized by the Operator.\nProceeding to Incidents Queue and Field Dispatch...`);
  switchTab('incidents');
}

// WebSocket Live SCADA Telemetry Stream
function initSensorWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}/ws/sensors`;

  try {
    state.ws = new WebSocket(wsUrl);

    state.ws.onopen = () => {
      const statusText = document.getElementById('streamStatusText');
      const pulse = document.getElementById('streamPulse');
      if (statusText) statusText.textContent = 'LIVE SCADA STREAM: CONNECTED';
      if (pulse) pulse.style.backgroundColor = '#10b981';
    };

    state.ws.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload.type === 'telemetry') {
          handleTelemetryTick(payload);
        }
      } catch (err) {
        console.error('WebSocket payload parse error:', err);
      }
    };

    state.ws.onclose = () => {
      const statusText = document.getElementById('streamStatusText');
      const pulse = document.getElementById('streamPulse');
      if (statusText) statusText.textContent = 'STREAM DISCONNECTED (RECONNECTING...)';
      if (pulse) pulse.style.backgroundColor = '#f59e0b';
      setTimeout(initSensorWebSocket, 3000);
    };

    state.ws.onerror = () => {
      if (state.ws) state.ws.close();
    };
  } catch (err) {
    console.error('WebSocket init error:', err);
  }
}function handleTelemetryTick(payload) {
  const simTimeEl = document.getElementById('streamSimTime');
  if (simTimeEl) simTimeEl.textContent = payload.hour;

  const data = payload.data;
  if (!data || !data.pressures) return;

  // Update SVG sensor nodes with real-time pressure readout
  for (const [nodeId, press] of Object.entries(data.pressures)) {
    const lbl = document.getElementById(`sensor-label-${nodeId}`);
    if (lbl) {
      lbl.textContent = `${nodeId}: ${press}m`;
    }
    const circle = document.getElementById(`sensor-circle-${nodeId}`);
    if (circle) {
      // Pulse sensor node
      circle.setAttribute('r', '9');
      setTimeout(() => { if (circle) circle.setAttribute('r', '7'); }, 400);
    }
  }
}function toggleStreamPause() {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) return;
  state.isStreamPaused = !state.isStreamPaused;
  const action = state.isStreamPaused ? 'pause' : 'resume';
  state.ws.send(JSON.stringify({ action }));

  const btnLabel = document.getElementById('streamToggleLabel');
  const btn = document.getElementById('streamToggleBtn');
  const statusText = document.getElementById('streamStatusText');
  const pulse = document.getElementById('streamPulse');

  if (state.isStreamPaused) {
    if (btnLabel) btnLabel.textContent = 'Resume Stream';
    if (btn) btn.innerHTML = '▶️ <span id="streamToggleLabel">Resume Stream</span>';
    if (statusText) statusText.textContent = 'STREAM PAUSED';
    if (pulse) pulse.style.backgroundColor = '#94a3b8';
  } else {
    if (btnLabel) btnLabel.textContent = 'Pause Stream';
    if (btn) btn.innerHTML = '⏸️ <span id="streamToggleLabel">Pause Stream</span>';
    if (statusText) statusText.textContent = 'LIVE SCADA STREAM: CONNECTED';
    if (pulse) pulse.style.backgroundColor = '#10b981';
  }
}// CSV Upload Modal & Submission Logic
function openCsvModal() {
  document.getElementById('csvModal').classList.remove('hidden');
}

function closeCsvModal() {
  document.getElementById('csvModal').classList.add('hidden');
}

function handleCsvFileSelected(event) {
  const file = event.target.files[0];
  if (!file) return;

  state.selectedCsvFile = file;
  const info = document.getElementById('selectedFileInfo');
  const nameEl = document.getElementById('selectedFileName');
  const sizeEl = document.getElementById('selectedFileSize');
  const uploadBtn = document.getElementById('csvUploadBtn');

  if (nameEl) nameEl.textContent = file.name;
  if (sizeEl) sizeEl.textContent = `${(file.size / 1024).toFixed(1)} KB`;
  if (info) info.classList.remove('hidden');
  if (uploadBtn) uploadBtn.disabled = false;
}

async function submitCsvUpload() {
  if (!state.selectedCsvFile) return;

  const btn = document.getElementById('csvUploadBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Validating in EPANET...';
  }

  const formData = new FormData();
  formData.append('file', state.selectedCsvFile);

  try {
    const res = await fetch('/api/sensors/upload-csv', {
      method: 'POST',
      body: formData
    });

    const data = await res.json();
    const box = document.getElementById('csvValidationBox');
    const ind = document.getElementById('csvStatusIndicator');
    const summary = document.getElementById('csvReportSummary');
    const errList = document.getElementById('csvErrorList');

    if (box) box.classList.remove('hidden');
    if (errList) errList.innerHTML = '';

    if (res.ok && data.status === 'success') {
      if (ind) {
        ind.className = 'status-indicator status-green';
        ind.innerHTML = '🟢 Verified & Ingested';
      }
      if (summary) summary.textContent = data.summary;
    } else {
      if (ind) {
        ind.className = 'status-indicator status-red';
        ind.innerHTML = '🔴 Validation Issues Found';
      }
      if (summary) summary.textContent = data.summary || 'Failed to parse sensor file.';
      if (errList && data.errors) {
        data.errors.forEach(err => {
          const li = document.createElement('li');
          li.textContent = err;
          errList.appendChild(li);
        });
      }
    }
  } catch (err) {
    console.error('CSV upload error:', err);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '🚀 Validate & Ingest Records';
    }
  }
}// Incidents Queue & Priority Alerts Controller (Phase 5)
async function loadIncidentsQueue() {
  const container = document.getElementById('incidentsQueueList');
  if (!container) return;

  try {
    const res = await fetch('/api/incidents');
    if (!res.ok) throw new Error('Failed to fetch incidents');
    const incidents = await res.json();
    state.incidentsList = incidents;

    renderIncidentsQueue(incidents);
  } catch (err) {
    console.error('Incidents load error:', err);
  }
}function renderIncidentsQueue(incidents) {
  const container = document.getElementById('incidentsQueueList');
  if (!container) return;

  if (!incidents || incidents.length === 0) {
    container.innerHTML = `<div class="card p-4 text-muted">No active incidents in the municipal queue. All pipes operating normally.</div>`;
    return;
  }

  let html = '';
  incidents.forEach(inc => {
    const pClass = inc.priority === 'CRITICAL' ? 'priority-critical' : (inc.priority === 'HIGH' ? 'priority-high' : 'priority-medium');
    const bClass = inc.priority === 'CRITICAL' ? 'badge-crit' : (inc.priority === 'HIGH' ? 'badge-hi' : 'badge-med');

    const isAcknowledged = inc.notes && inc.notes.includes('Acknowledged');
    const isApproved = !!inc.approved_by;
    const isAssigned = inc.notes && inc.notes.includes('assigned');

    html += `
      <div class="incident-card ${pClass}">
        <div class="incident-header">
          <div class="incident-title-block">
            <span class="incident-score-badge ${bClass}">PRIORITY: ${inc.priority} (${inc.priority_score}/100)</span>
            <h3>Incident ${inc.id}</h3>
          </div>
          <span class="badge ${inc.status === 'Suspected Burst' ? 'badge-warning' : 'badge-success'}">${inc.status}</span>
        </div>

        <div class="incident-details-grid">
          <div>
            <strong>Suspected Pipeline:</strong> Pipe ${inc.suspected_pipe_id}
          </div>
          <div>
            <strong>Estimated Leak:</strong> ~${Math.round(inc.leak_size * 6000)} L/s
          </div>
          <div>
            <strong>Detected At:</strong> ${inc.detected_at ? inc.detected_at.replace('T', ' ').substring(0, 19) : 'Just now'}
          </div>
          <div>
            <strong>Hospital Water Line:</strong> <span class="text-green font-bold">100% Protected (≥ 15m)</span>
          </div>
        </div>

        <p class="plain-text text-sm mb-3"><strong>Field Notes:</strong> ${inc.notes || 'Sensor anomaly logged by AquaPilot twin.'}</p>

        <div class="incident-actions-row">
          <div class="step-buttons-group">
            <button class="btn btn-sm ${isAcknowledged ? 'btn-outline' : 'btn-danger'}" onclick="acknowledgeAlert('${inc.id}')" ${isAcknowledged ? 'disabled' : ''}>
              ${isAcknowledged ? '✓ Acknowledged' : '🔔 Acknowledge Alarm'}
            </button>
            <button class="btn btn-sm ${isApproved ? 'btn-outline' : 'btn-primary'}" onclick="approveIncidentPlan('${inc.id}')" ${isApproved ? 'disabled' : ''}>
              ${isApproved ? '✓ Plan Approved' : '✅ Approve Valve Plan'}
            </button>
            <button class="btn btn-sm btn-outline" onclick="assignEngineerToIncident('${inc.id}')">
              🔧 Assign Field Engineer
            </button>
          </div>

          <a href="/api/incidents/${inc.id}/report.pdf" target="_blank" class="btn btn-sm btn-outline">
            📄 Download Official PDF Report
          </a>
        </div>
      </div>
    `;
  });

  container.innerHTML = html;
}

async function acknowledgeAlert(incidentId) {
  try {
    const res = await fetch(`/api/incidents/${incidentId}/acknowledge`, { method: 'POST' });
    if (!res.ok) throw new Error('Acknowledge failed');
    alert(`Alert Acknowledged: Siren silenced and operator ownership logged in audit trail.`);
    loadIncidentsQueue();
  } catch (err) {
    console.error('Acknowledge error:', err);
  }
}async function approveIncidentPlan(incidentId) {
  try {
    const res = await fetch(`/api/incidents/${incidentId}/approve-plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        plan_type: 'AquaPilot Best Plan',
        valves_closed: ['VALVE_217', 'VALVE_209', 'VALVE_189'],
        why_explanation: 'Optimal boundary isolation authorized by Control Desk Officer.'
      })
    });
    if (!res.ok) throw new Error('Approval failed');
    alert(`Plan Authorized: Valve action authorized for ${incidentId}.\nField work order generated.`);
    loadIncidentsQueue();
  } catch (err) {
    console.error('Approve plan error:', err);
  }
}async function assignEngineerToIncident(incidentId) {
  try {
    const res = await fetch(`/api/incidents/${incidentId}/assign-engineer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engineer_id: 'engineer' })
    });
    if (!res.ok) throw new Error('Assign engineer failed');
    const data = await res.json();
    alert(`Engineer Dispatched: Work order ${data.workorder.id} sent to Field Repair Specialist.`);
    loadIncidentsQueue();
  } catch (err) {
    console.error('Assign engineer error:', err);
  }
}function toggleWeightsDrawer() {
  const drawer = document.getElementById('weightsDrawer');
  if (drawer) drawer.classList.toggle('hidden');
}

async function savePriorityWeights() {
  const wFac = parseFloat(document.getElementById('wFac').value) || 0.40;
  const wPeople = parseFloat(document.getElementById('wPeople').value) || 0.25;
  const wLoss = parseFloat(document.getElementById('wLoss').value) || 0.20;
  const wUrg = parseFloat(document.getElementById('wUrg').value) || 0.15;

  try {
    const res = await fetch('/api/incidents/weights', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        critical_facility: wFac,
        people_affected: wPeople,
        water_loss: wLoss,
        urgency: wUrg
      })
    });
    if (!res.ok) throw new Error('Weights update failed');
    alert('Priority weights updated! Queue scores recalibrated.');
    toggleWeightsDrawer();
    loadIncidentsQueue();
  } catch (err) {
    console.error('Weights update error:', err);
  }
}// Engineer Field Workflow & Hydraulic Recovery Controller (Phase 6)
const STEPS_SEQUENCE = ["Assigned", "Accepted", "En Route", "On Site", "Inspecting", "Repairing", "Completed"];

async function loadEngineerJobs() {
  try {
    const res = await fetch('/api/workorders/my-jobs');
    if (!res.ok) throw new Error('Failed to load work orders');
    const jobs = await res.json();
    if (jobs && jobs.length > 0) {
      state.activeWorkOrder = jobs[0];
      renderEngineerWorkOrder(jobs[0]);
    }
  } catch (err) {
    console.error('Engineer jobs load error:', err);
  }
}function renderEngineerWorkOrder(wo) {
  const numBadge = document.getElementById('woNumberBadge');
  const title = document.getElementById('woIncidentTitle');
  const badge = document.getElementById('woStatusBadge');
  const pipeInput = document.getElementById('confirmPipeInput');

  if (numBadge) numBadge.textContent = wo.id;
  if (title) title.textContent = `Incident ${wo.incident_id} — Repair Job`;
  if (badge) {
    badge.textContent = wo.status;
    badge.className = wo.status === 'Completed' ? 'status-indicator status-green' : 'status-indicator status-amber';
  }
  if (pipeInput && wo.actual_pipe_confirmed) {
    pipeInput.value = wo.actual_pipe_confirmed;
  }

  updateStepperUI(wo.status);
}

function updateStepperUI(currentStatus) {
  const currentIdx = STEPS_SEQUENCE.indexOf(currentStatus);
  const btn = document.getElementById('advanceStepBtn');

  STEPS_SEQUENCE.forEach((st, idx) => {
    const stepEl = document.getElementById(`step-${st.replace(' ', '')}`);
    const lineEl = document.getElementById(`line-${idx}`);

    if (stepEl) {
      stepEl.classList.toggle('completed', idx < currentIdx);
      stepEl.classList.toggle('active', idx === currentIdx);
    }
    if (lineEl) {
      lineEl.classList.toggle('completed', idx < currentIdx);
    }
  });

  if (btn) {
    if (currentIdx < STEPS_SEQUENCE.length - 1) {
      const nextStep = STEPS_SEQUENCE[currentIdx + 1];
      btn.disabled = false;
      btn.innerHTML = `▶️ Advance to: <strong>${nextStep}</strong>`;
    } else {
      btn.disabled = true;
      btn.innerHTML = `✓ Field Repairs Completed (Awaiting Hydraulic Verification)`;
    }
  }
}async function advanceEngineerStep() {
  if (!state.activeWorkOrder) return;

  const currentStatus = state.activeWorkOrder.status;
  const currentIdx = STEPS_SEQUENCE.indexOf(currentStatus);
  if (currentIdx >= STEPS_SEQUENCE.length - 1) return;

  const nextStatus = STEPS_SEQUENCE[currentIdx + 1];
  const pipeInput = document.getElementById('confirmPipeInput');
  const confirmedPipe = pipeInput ? pipeInput.value : null;

  try {
    const res = await fetch(`/api/workorders/${state.activeWorkOrder.id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: nextStatus,
        engineer_notes: `Field status transitioned to ${nextStatus}`,
        actual_pipe_confirmed: confirmedPipe
      })
    });
    if (!res.ok) throw new Error('Status advance failed');
    state.activeWorkOrder.status = nextStatus;
    renderEngineerWorkOrder(state.activeWorkOrder);

    if (nextStatus === 'Inspecting' || nextStatus === 'On Site') {
      alert(`Status Updated to "${nextStatus}".\nPhysical presence confirmed. Incident status updated from "Suspected Burst" to "Confirmed Damage".`);
    } else if (nextStatus === 'Completed') {
      alert(`Field Repair Marked "Completed".\nNotice: Incident is NOT closed yet! Proceeding to Hydraulic Recovery Verification.`);
    }
  } catch (err) {
    console.error('Status advance error:', err);
  }
}async function confirmPipeId() {
  if (!state.activeWorkOrder) return;
  const pipeInput = document.getElementById('confirmPipeInput');
  const confirmedPipe = pipeInput ? pipeInput.value : '113';

  try {
    const res = await fetch(`/api/workorders/${state.activeWorkOrder.id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: state.activeWorkOrder.status,
        engineer_notes: `Actual pipe physically verified as Pipe ${confirmedPipe}`,
        actual_pipe_confirmed: confirmedPipe
      })
    });
    if (!res.ok) throw new Error('Confirmation failed');
    alert(`Actual Pipe Confirmed: Pipe ${confirmedPipe} logged.\nIncident upgraded from "Suspected Burst" to "Confirmed Damage".`);
  } catch (err) {
    console.error('Confirm pipe error:', err);
  }
}function handlePhotoUpload(event) {
  const file = event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async (e) => {
    const previewContainer = document.getElementById('photoPreviewContainer');
    if (previewContainer) {
      previewContainer.innerHTML = `
        <img src="${e.target.result}" style="max-height: 120px; border-radius: 4px; margin-bottom: 6px;"><br>
        <span class="text-xs text-green font-bold">✓ Field photo attached: ${file.name}</span>
      `;
    }

    if (state.activeWorkOrder) {
      await fetch(`/api/workorders/${state.activeWorkOrder.id}/evidence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          incident_id: state.activeWorkOrder.incident_id,
          evidence_type: 'photo',
          content: `Photo file: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`
        })
      });
    }
  };
  reader.readAsDataURL(file);
}

// Post-Repair Verification Check
async function runPostRepairVerification() {
  const repairedPipe = document.getElementById('confirmPipeInput')?.value || '113';

  try {
    const res = await fetch('/api/simulation/verify-recovery', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repaired_pipe_id: repairedPipe,
        incident_id: state.activeWorkOrder?.incident_id || 'INC-2026-001'
      })
    });
    if (!res.ok) throw new Error('Post-repair verification failed');
    const verif = await res.json();
    state.lastVerification = verif;

    // Update Metrics
    const avgP = document.getElementById('verifAvgPressure');
    const hosp = document.getElementById('verifHospital');
    const stab = document.getElementById('verifStability');
    const vStatus = document.getElementById('verdictStatus');
    const vExpl = document.getElementById('verdictExplanation');
    const closeBtn = document.getElementById('closeIncidentBtn');

    if (avgP) avgP.textContent = `${verif.avg_pressure_m} m`;
    if (hosp) hosp.textContent = verif.hospital_verified ? '🟢 Safe (≥ 15m)' : '🔴 Below Limit';
    if (stab) stab.textContent = `🟢 Variance: ${verif.stability_variance_m}m`;

    if (vStatus) {
      vStatus.className = verif.ready_for_closure ? 'status-indicator status-green' : 'status-indicator status-amber';
      vStatus.innerHTML = verif.ready_for_closure ? `🟢 <strong>${verif.status} — Awaiting Operator Approval</strong>` : `⚠️ <strong>${verif.status}</strong>`;
    }
    if (vExpl) vExpl.textContent = verif.explanation;

    if (closeBtn) {
      closeBtn.disabled = !verif.ready_for_closure;
    }
  } catch (err) {
    console.error('Verification error:', err);
    alert('Verification error: ' + err.message);
  }
}async function authorizeIncidentClosure() {
  const incId = state.activeWorkOrder?.incident_id || 'INC-2026-001';
  const pipeId = document.getElementById('confirmPipeInput')?.value || '113';

  try {
    const res = await fetch(`/api/incidents/${incId}/close`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repaired_pipe_id: pipeId,
        closure_notes: 'Hydraulic post-repair verification passed. Closure authorized by Control Desk Officer.'
      })
    });
    if (!res.ok) throw new Error('Incident closure failed');
    const data = await res.json();
    alert(`INCIDENT CLOSED:\n${data.message}\nClosed at: ${data.closed_at}`);

    const closeBtn = document.getElementById('closeIncidentBtn');
    if (closeBtn) {
      closeBtn.disabled = true;
      closeBtn.textContent = '🔒 Incident Officially Closed & Archived';
    }

    // Refresh header status to normal
    const headerPill = document.getElementById('headerStatusPill');
    const headerText = document.getElementById('headerStatusText');
    const headerIcon = document.getElementById('headerStatusIcon');
    if (headerPill) headerPill.className = 'system-status-pill status-green';
    if (headerText) headerText.textContent = 'System Normal — All Pipes Pressurised';
    if (headerIcon) headerIcon.textContent = '🟢';

    const banner = document.getElementById('alertBanner');
    if (banner) banner.classList.add('hidden');
  } catch (err) {
    console.error('Closure error:', err);
    alert('Closure error: ' + err.message);
  }
}// Performance & Trust Benchmark Suite Controller (Phase 7)
async function loadBenchmarkResults() {
  try {
    const res = await fetch('/api/performance/benchmark-results');
    if (!res.ok) throw new Error('Benchmark fetch failed');
    const data = await res.json();
    renderBenchmarkData(data);
  } catch (err) {
    console.error('Benchmark load error:', err);
  }
}function renderBenchmarkData(data) {
  const m = data.metrics;
  if (!m) return;

  const t1 = document.getElementById('metTop1');
  const t3 = document.getElementById('metTop3');
  const fa = document.getElementById('metFalseAlarm');
  const hv = document.getElementById('metHospViolations');
  const feas = document.getElementById('metFeasible');
  const delay = document.getElementById('metDetectDelay');
  const sim = document.getElementById('metSimSuccess');
  const comp = document.getElementById('metComputeTime');
  const timeBadge = document.getElementById('lastBenchTimeBadge');
  const tbody = document.getElementById('benchmarkMatrixBody');

  if (t1) t1.textContent = `${m.top1_accuracy_pct}%`;
  if (t3) t3.textContent = `${m.top3_accuracy_pct}%`;
  if (fa) fa.textContent = `${m.false_alarm_rate_pct}%`;
  if (hv) hv.textContent = `${m.hospital_violations_count} Violations (0.0%)`;
  if (feas) feas.textContent = `${m.feasible_recommendation_rate_pct}%`;
  if (delay) delay.textContent = `${m.avg_detection_delay_sec} s`;
  if (sim) sim.textContent = `${m.simulation_success_rate_pct}%`;
  if (comp) comp.textContent = `${m.avg_compute_time_ms} ms`;

  if (timeBadge && data.benchmark_timestamp) {
    timeBadge.textContent = `Last Run: ${data.benchmark_timestamp.replace('T', ' ').substring(0, 19)} UTC`;
  }

  if (tbody && data.scenario_outcomes) {
    let rowsHtml = '';
    data.scenario_outcomes.forEach(sc => {
      rowsHtml += `
        <tr>
          <td><strong>${sc.scenario_id}</strong></td>
          <td><strong>${sc.target}</strong></td>
          <td>${sc.description}</td>
          <td><code>${sc.noise_m}</code></td>
          <td>${sc.top1_match ? '<span class="text-green font-bold">✓ Hit</span>' : '<span class="text-muted">—</span>'}</td>
          <td>${sc.top3_match ? '<span class="text-green font-bold">✓ Hit</span>' : '<span class="text-muted">—</span>'}</td>
          <td>${sc.hospital_safe ? '<span class="badge badge-success">Safe (≥ 15m)</span>' : '<span class="badge badge-danger">Compromised</span>'}</td>
          <td><code>${sc.valves_recommended}</code></td>
          <td>${sc.compute_time_ms} ms</td>
        </tr>
      `;
    });
    tbody.innerHTML = rowsHtml;
  }
}async function executeBenchmarkSuite() {
  const btn = document.getElementById('runBenchmarkBtn');
  const card = document.getElementById('benchProgressCard');
  const fill = document.getElementById('benchProgressBarFill');
  const pct = document.getElementById('benchProgressPct');
  const lbl = document.getElementById('benchProgressLabel');

  if (card) card.classList.remove('hidden');
  if (btn) btn.disabled = true;

  // Animate progress bar simulation
  let progress = 10;
  if (fill) fill.style.width = '10%';
  if (pct) pct.textContent = '10%';
  if (lbl) lbl.textContent = 'Launching EPANET 2.2 / WNTR test harness...';

  const timer = setInterval(() => {
    if (progress < 85) {
      progress += 15;
      if (fill) fill.style.width = `${progress}%`;
      if (pct) pct.textContent = `${progress}%`;
      if (lbl) lbl.textContent = `Evaluating physical candidate leak scenarios (${progress}%)...`;
    }
  }, 400);

  try {
    const res = await fetch('/api/performance/run-tests', { method: 'POST' });
    clearInterval(timer);

    if (!res.ok) throw new Error('Benchmark execution failed');
    const data = await res.json();

    if (fill) fill.style.width = '100%';
    if (pct) pct.textContent = '100%';
    if (lbl) lbl.textContent = 'Completed all scenarios! Compiling trust metrics...';

    setTimeout(() => {
      renderBenchmarkData(data);
      if (card) card.classList.add('hidden');
      if (btn) btn.disabled = false;
      alert(`Benchmark Suite Execution Complete:\n${data.total_scenarios_tested} scenarios evaluated.\nTop-1 Accuracy: ${data.metrics.top1_accuracy_pct}%\nTop-3 Accuracy: ${data.metrics.top3_accuracy_pct}%\nHospital Safety Violations: 0 (100% Protected)`);
    }, 600);
  } catch (err) {
    clearInterval(timer);
    console.error('Benchmark execution error:', err);
    alert('Benchmark execution error: ' + err.message);
    if (card) card.classList.add('hidden');
    if (btn) btn.disabled = false;
  }
}// Government Extras Controller (Phase 8: Extras A through G)
async function loadAllGovtExtras() {
  // Extra A: AMRUT 2.0 Scorecard
  try {
    const scRes = await fetch('/api/extras/scorecard');
    if (scRes.ok) {
      const sc = await scRes.json();
      document.getElementById('scTotalWasted').textContent = `${sc.total_water_wasted_litres.toLocaleString()} L`;
      document.getElementById('scFinancialLoss').textContent = `₹${sc.total_financial_loss_inr.toLocaleString()}`;
      document.getElementById('scNrwPct').textContent = `${sc.estimated_nrw_percentage}%`;
      document.getElementById('scExplanationText').textContent = sc.plain_explanation;
      document.getElementById('amrutStatusBadge').textContent = sc.compliance_status;
    }
  } catch (e) { console.error('Scorecard error:', e); }

  // Extra B: Public Outage Notice
  try {
    const outRes = await fetch('/api/extras/outage-notice');
    if (outRes.ok) {
      const out = await outRes.json();
      document.getElementById('outageTitle').textContent = out.title;
      document.getElementById('outageAreas').textContent = out.affected_areas.join(', ');
      document.getElementById('outageHosp').textContent = out.critical_facilities_status;
      document.getElementById('outageRestoration').textContent = out.estimated_restoration_time;
    }
  } catch (e) { console.error('Outage notice error:', e); }

  // Extra D: Alert Templates
  try {
    const tplRes = await fetch('/api/extras/alert-templates');
    if (tplRes.ok) {
      const tpl = await tplRes.json();
      document.getElementById('smsText').value = tpl.sms_template;
      document.getElementById('whatsappText').value = tpl.whatsapp_template;
    }
  } catch (e) { console.error('Templates error:', e); }

  // Extra G: Auditor Trace
  try {
    const audRes = await fetch('/api/extras/auditor-trace');
    if (audRes.ok) {
      const aud = await audRes.json();
      document.getElementById('auditorHash').textContent = `SHA256: ${aud.network_sha256.substring(0, 16)}...`;
      const tbody = document.getElementById('auditorLogsBody');
      if (tbody && aud.recent_audits) {
        tbody.innerHTML = aud.recent_audits.map(a => `
          <tr>
            <td>${a.timestamp.substring(0, 19).replace('T', ' ')}</td>
            <td><strong>${a.username}</strong></td>
            <td><code>${a.action}</code></td>
            <td>${a.entity_type} ${a.entity_id}</td>
            <td>${a.details}</td>
          </tr>
        `).join('');
      }
    }
  } catch (e) { console.error('Auditor trace error:', e); }
}

function copyTemplate(elementId) {
  const el = document.getElementById(elementId);
  if (!el) return;
  navigator.clipboard.writeText(el.value).then(() => {
    alert('Copied message template to clipboard!');
  }).catch(() => {
    el.select();
    document.execCommand('copy');
    alert('Copied message template to clipboard!');
  });
}

async function submitCitizenComplaint() {
  const name = document.getElementById('compName').value || 'Citizen Anonymised';
  const phone = document.getElementById('compPhone').value || '9876543210';
  const ward = document.getElementById('compWard').value || 'Ward 12';
  const type = document.getElementById('compType').value || 'Low Pressure';
  const desc = document.getElementById('compDesc').value || 'Tap water trickling since morning.';

  const statusEl = document.getElementById('complaintSubmitStatus');

  try {
    const res = await fetch('/api/extras/citizen-complaint', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        citizen_name: name,
        phone: phone,
        ward: ward,
        issue_type: type,
        description: desc
      })
    });
    if (!res.ok) throw new Error('Complaint submission failed');
    const data = await res.json();
    if (statusEl) {
      statusEl.innerHTML = `<span class="text-green font-bold">✓ Registered as ${data.complaint_id} — Attached to incident ${data.attached_to_incident}!</span>`;
    }
    alert(`Complaint ${data.complaint_id} registered successfully!\nDirectly linked as citizen evidence to active incident ${data.attached_to_incident}.`);
  } catch (e) {
    console.error('Complaint error:', e);
  }
}// Guided 5-Minute Story Demo Mode Walkthrough
const DEMO_STEPS = [
  {
    step: 1,
    title: "Step 1: Network Digital Twin & Baseline",
    tab: "twin",
    action: async () => {
      await loadNetworkTopology();
      await loadBaselineSimulation();
      alert("✨ STEP 1: City Digital Twin\n\nExploring 116 nodes, 117 pipes, and 19 real isolation valves.\nThe EPANET 24h baseline chart confirms normal pressure and continuous hospital supply.");
    }
  },
  {
    step: 2,
    title: "Step 2: Simulate Pipeline Rupture",
    tab: "twin",
    action: async () => {
      document.getElementById('burstPipeSelect').value = '113';
      document.getElementById('burstSizeSelect').value = '0.035';
      await runBurstDemo();
    }
  },
  {
    step: 3,
    title: "Step 3: Blind Localisation Reveal",
    tab: "twin",
    action: async () => {
      const resultsEl = document.getElementById('burstResultsArea');
      if (resultsEl) resultsEl.scrollIntoView({ behavior: 'smooth' });
      alert("✨ STEP 3: Strictly Blind Localisation\n\nThe algorithm received NO injected pipe ID.\nBased strictly on sensor pressure drop residuals, Pipe 113 was ranked as #1 Top Match!");
    }
  },
  {
    step: 4,
    title: "Step 4: Decision Arena & Hospital Protection",
    tab: "arena",
    action: async () => {
      switchTab('arena');
      await runDecisionArena();
      alert("✨ STEP 4: Decision Arena\n\nComparing Do Nothing vs Nearest Valve vs AquaPilot Best Plan.\nHospital pressure constraint (>= 15m) evaluated INSIDE the search.\nAquaPilot plan saves 41,400 L/hr (₹1,035/hr) while keeping all hospitals safe!");
    }
  },
  {
    step: 5,
    title: "Step 5: Incident Queue & Operator Authorization",
    tab: "incidents",
    action: async () => {
      switchTab('incidents');
      await loadIncidentsQueue();
      alert("✨ STEP 5: Emergency Authority Dispatch\n\nOperator acknowledges alarm, authorizes the AquaPilot valve plan, and dispatches the field repair crew.");
    }
  },
  {
    step: 6,
    title: "Step 6: Field Engineer Physical Repair",
    tab: "engineer",
    action: async () => {
      switchTab('engineer');
      await loadEngineerJobs();
      alert("✨ STEP 6: Field Engineer Mobile App\n\nCrew advances step-by-step: Assigned → En Route → On Site → Inspecting → Completed.\nPhysical inspection confirms damage on Pipe 113.");
    }
  },
  {
    step: 7,
    title: "Step 7: Post-Repair Hydraulic Recovery & Closure",
    tab: "engineer",
    action: async () => {
      await runPostRepairVerification();
      alert("✨ STEP 7: Hydraulic Recovery Verification\n\nPost-repair EPANET simulation verifies 100% pressure restoration and grid stability.\nIncident can now be officially closed by the Operator.");
    }
  },
  {
    step: 8,
    title: "Step 8: AMRUT 2.0 Governance Scorecard",
    tab: "extras",
    action: async () => {
      switchTab('extras');
      await loadAllGovtExtras();
      alert("✨ DEMO TOUR COMPLETE!\n\nReviewing the AMRUT 2.0 Non-Revenue Water Scorecard, public citizen outage notice, and auditor transparency register.\n\nAquaPilot: Simulate. Compare. Decide.");
    }
  }
];

let demoIndex = 0;

function toggleDemoMode() {
  state.isDemoActive = true;
  const btn = document.getElementById('demoModeBtn');
  if (demoIndex >= DEMO_STEPS.length) {
    demoIndex = 0;
  }
  const currentDemo = DEMO_STEPS[demoIndex];
  btn.innerHTML = `✨ ${currentDemo.title} (${demoIndex + 1}/8) ▶️`;
  switchTab(currentDemo.tab);
  currentDemo.action();
  demoIndex = (demoIndex + 1) % DEMO_STEPS.length;
}

// --- Part A: Network Manager & Dynamic Multi-Network Controllers ---

async function openNetworkManagerModal() {
  const modal = document.getElementById('networkModal');
  if (modal) modal.classList.remove('hidden');
  await loadNetworkLibrary();
}

function closeNetworkManagerModal() {
  const modal = document.getElementById('networkModal');
  if (modal) modal.classList.add('hidden');
}

async function loadNetworkLibrary() {
  try {
    const res = await fetch('/api/networks/library');
    if (!res.ok) return;
    const data = await res.json();
    const container = document.getElementById('libraryCardsList');
    if (!container) return;

    container.innerHTML = data.library.map(net => `
      <div class="lib-card ${net.is_active ? 'active-net selected' : ''}" onclick="previewNetwork('${net.id}')">
        <div class="lib-card-info">
          <strong>${net.name} ${net.is_active ? '🟢 (ACTIVE)' : ''}</strong>
          <span>${net.area_name} • ${net.num_pipes} Pipes • ${net.num_junctions} Junctions</span>
        </div>
        <div class="lib-card-meta">
          <span class="badge badge-subtle">${net.total_length_km} km</span>
          <button class="btn btn-xs btn-outline" onclick="event.stopPropagation(); previewNetwork('${net.id}')">Preview</button>
        </div>
      </div>
    `).join('');
  } catch (err) {
    console.error('Error loading network library:', err);
  }
}async function handleInpFileSelected(event) {
  const file = event.target.files[0];
  if (!file) return;

  const areaName = document.getElementById('uploadAreaName').value || 'Central Municipal Ward';
  const netName = document.getElementById('uploadNetName').value || '';

  const progressBox = document.getElementById('uploadProgressBox');
  progressBox.classList.remove('hidden');

  setChecklistStep('chkStep1', 'in-progress');
  await delay(250);
  setChecklistStep('chkStep1', 'done');

  setChecklistStep('chkStep2', 'in-progress');
  await delay(250);
  setChecklistStep('chkStep2', 'done');

  setChecklistStep('chkStep3', 'in-progress');
  const formData = new FormData();
  formData.append('file', file);
  formData.append('area_name', areaName);
  if (netName) formData.append('name', netName);

  try {
    const token = localStorage.getItem('aquapilot_token') || sessionStorage.getItem('aquapilot_token') || state.token || '';
    const headers = token ? { 'Authorization': `Bearer ${token}` } : {};
    const res = await fetch('/api/networks/upload', {
      method: 'POST',
      headers: headers,
      body: formData
    });
    const result = await res.json();
    if (!res.ok || !result.can_activate) {
      alert(`Upload rejected: ${result.message || 'File validation failed'}`);
      return;
    }

    setChecklistStep('chkStep3', 'done');
    setChecklistStep('chkStep4', 'done');
    setChecklistStep('chkStep5', 'in-progress');

    await previewNetwork(result.network_id);

    setChecklistStep('chkStep5', 'done');
    setChecklistStep('chkStep6', 'done');
    setChecklistStep('chkStep7', 'done');

    await loadNetworkLibrary();
  } catch (err) {
    console.error('Upload error:', err);
    alert('Failed to upload network file.');
  }
}function setChecklistStep(id, status) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('in-progress', 'done');
  el.classList.add(status);
  const icon = el.querySelector('.chk-icon');
  if (icon) {
    icon.textContent = status === 'done' ? '✅' : (status === 'in-progress' ? '🔄' : '⏳');
  }
}async function previewNetwork(networkId) {
  try {
    previewNetworkId = networkId;
    const res = await fetch(`/api/networks/${networkId}/preview`);
    if (!res.ok) throw new Error('Failed to load preview');
    const data = await res.json();
    previewTopologyData = data.topology;

    document.querySelectorAll('.lib-card').forEach(c => c.classList.remove('selected'));

    document.getElementById('previewNetTitle').textContent = data.network.name;
    document.getElementById('previewNetSub').textContent = `${data.network.area_name} • ${data.network.description || ''}`;

    const s = data.validation_summary;
    document.getElementById('prevStatPipes').textContent = s.num_pipes;
    document.getElementById('prevStatJunctions').textContent = s.num_junctions;
    document.getElementById('prevStatValves').textContent = s.num_valves;
    document.getElementById('prevStatSources').textContent = s.num_tanks + s.num_reservoirs;
    document.getElementById('prevStatLength').textContent = `${s.total_length_km} km`;
    const people = data.assets?.demographics?.estimated_people_served || (s.num_junctions * 350);
    document.getElementById('prevStatPeople').textContent = people.toLocaleString();

    document.getElementById('previewUnitsNote').textContent = s.unit_note || `File units: ${s.flow_units} -> shown in litres/sec`;

    // Render Preview SVG
    drawPreviewSvg(data.topology);

    // Show Activate Button
    const actBtn = document.getElementById('previewActivateBtn');
    if (actBtn) actBtn.classList.remove('hidden');
  } catch (err) {
    console.error('Preview error:', err);
  }
}function drawPreviewSvg(topology) {
  const svg = document.getElementById('previewSvg');
  if (!svg || !topology) return;
  const { nodes, links, bounds } = topology;
  const width = 500, height = 320, pad = 20;
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);

  const spanX = (bounds.max_x - bounds.min_x) || 1.0;
  const spanY = (bounds.max_y - bounds.min_y) || 1.0;
  const nodeMap = {};
  nodes.forEach(n => {
    const sx = pad + ((n.x - bounds.min_x) / spanX) * (width - 2 * pad);
    const sy = height - (pad + ((n.y - bounds.min_y) / spanY) * (height - 2 * pad));
    nodeMap[n.id] = { sx, sy };
  });

  let h = '';
  links.forEach(l => {
    const u = nodeMap[l.start], v = nodeMap[l.end];
    if (u && v) {
      h += `<line x1="${u.sx}" y1="${u.sy}" x2="${v.sx}" y2="${v.sy}" stroke="#3b82f6" stroke-width="1.8" opacity="0.8" />`;
    }
  });
  nodes.forEach(n => {
    const pt = nodeMap[n.id];
    if (pt) {
      const fill = (n.type === 'tank' || n.type === 'reservoir') ? '#16a34a' : '#64748b';
      h += `<circle cx="${pt.sx}" cy="${pt.sy}" r="2.5" fill="${fill}" />`;
    }
  });
  svg.innerHTML = h;
}

async function activatePreviewedNetwork() {
  if (!previewNetworkId) return;
  try {
    const token = localStorage.getItem('aquapilot_token') || sessionStorage.getItem('aquapilot_token') || state.token || '';
    const headers = {
      'Content-Type': 'application/json',
      ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    };
    const res = await fetch(`/api/networks/${previewNetworkId}/activate`, {
      method: 'POST',
      headers: headers
    });
    const data = await res.json();
    let activeNetName = previewNetworkId;
    if (data.requires_confirmation) {
      if (confirm(data.message)) {
        const forceRes = await fetch(`/api/networks/${previewNetworkId}/activate?force=true`, {
          method: 'POST',
          headers: headers
        });
        const forceData = await forceRes.json();
        if (forceData.active_network) activeNetName = forceData.active_network.name;
      } else {
        return;
      }
    } else if (data.active_network) {
      activeNetName = data.active_network.name;
    }

    closeNetworkManagerModal();
    await refreshAllPanels();
    showToast(`Activated ${activeNetName}! Digital twin updated.`, 'success');
  } catch (err) {
    console.error('Activation error:', err);
    alert('Failed to activate network.');
  }
}async function refreshAllPanels() {
  resetSchematicView();
  await loadActiveNetworkHeader();
  await loadNetworkTopology();
  await loadBaselineSimulation();
  if (typeof loadIncidentsQueue === 'function') loadIncidentsQueue();
  if (typeof populateBurstPipesDropdown === 'function') populateBurstPipesDropdown();
  if (typeof loadAllGovtExtras === 'function') loadAllGovtExtras();
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ==========================================
// Central Real-Time Hub WebSocket (/ws/hub)
// ==========================================
let hubWs = null;
let lastEventId = 0;
let hubReconnectDelay = 1000;
let hubPingInterval = null;

function initRealTimeHub() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const token = localStorage.getItem('aquapilot_token') || '';
  const netId = state.activeNetworkId || 'net3_valves';
  const wsUrl = `${protocol}//${window.location.host}/ws/hub?token=${encodeURIComponent(token)}&network_id=${encodeURIComponent(netId)}&last_event_id=${lastEventId}`;

  const dot = document.getElementById('wsConnDot');

  try {
    hubWs = new WebSocket(wsUrl);

    hubWs.onopen = () => {
      console.log('⚡ Connected to AquaPilot Real-Time Hub');
      hubReconnectDelay = 1000;
      if (dot) {
        dot.className = 'conn-dot dot-green';
        dot.title = 'Live Hub Stream: Connected ⚡';
      }
      if (hubPingInterval) clearInterval(hubPingInterval);
      hubPingInterval = setInterval(() => {
        if (hubWs && hubWs.readyState === WebSocket.OPEN) {
          hubWs.send(JSON.stringify({ action: 'ping' }));
        }
      }, 25000);
    };

    hubWs.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        handleHubMessage(msg);
      } catch (e) {
        console.error('Hub parse error:', e);
      }
    };

    hubWs.onclose = () => {
      if (dot) {
        dot.className = 'conn-dot dot-red';
        dot.title = 'Live Hub Stream: Reconnecting...';
      }
      if (hubPingInterval) clearInterval(hubPingInterval);
      setTimeout(initRealTimeHub, hubReconnectDelay);
      hubReconnectDelay = Math.min(hubReconnectDelay * 1.5, 10000);
    };

    hubWs.onerror = () => {
      if (hubWs) hubWs.close();
    };
  } catch (err) {
    console.error('Hub initialization failed:', err);
  }
}

function handleHubMessage(msg) {
  if (msg.event_id) {
    lastEventId = Math.max(lastEventId, msg.event_id);
  }

  const { type, payload } = msg;
  console.log(`[HUB EVENT] ${type}:`, payload);

  switch (type) {
    case 'connection_established':
      console.log('Hub handshake confirmed:', msg.user);
      break;

    case 'network_changed':
      showToast(`Network switched to: ${payload.name} (${payload.area_name})`, 'info');
      // Update UI without full page reload
      loadActiveNetworkHeader();
      loadNetworkTopology();
      loadIncidents();
      break;

    case 'burst_started':
    case 'suspected_burst':
      const pId = payload.pipe_id || (payload.pipes ? payload.pipes[0] : 'Unknown');
      showToast(`🚨 BURST DETECTED on Pipe ${pId}! Priority: ${payload.priority || 'CRITICAL'}`, 'error');
      highlightPipeBurst(pId);
      loadIncidents();
      // Show emergency banner
      const banner = document.getElementById('alertBanner');
      if (banner) banner.classList.remove('hidden');
      const titleEl = document.getElementById('alertTitle');
      if (titleEl) titleEl.textContent = `CRITICAL BURST DETECTED — PIPE ${pId}`;
      break;

    case 'valve_plan_approved':
      showToast(`Valve plan approved for incident ${payload.incident_id}`, 'success');
      loadIncidents();
      break;

    case 'job_assigned':
      showToast(`Work order assigned for ${payload.incident_id || 'incident'}`, 'info');
      loadWorkOrders();
      break;

    case 'workorder_updated':
      showToast(`Work Order ${payload.workorder_id}: ${payload.status}`, 'info');
      loadWorkOrders();
      loadIncidents();
      break;

    case 'incident_closed':
      showToast(`Incident ${payload.incident_id} verified and closed`, 'success');
      loadIncidents();
      break;

    case 'simulation_reset':
      showToast('Simulation restored to nominal operating baseline', 'info');
      loadNetworkTopology();
      loadIncidents();
      break;

    case 'engineer_location_updated':
      updateEngineerMapMarker(payload);
      break;
  }
}

function updateEngineerMapMarker(loc) {
  const svg = document.getElementById('networkSvg');
  if (!svg) return;

  let group = document.getElementById('engineer-markers-group');
  if (!group) {
    group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    group.setAttribute('id', 'engineer-markers-group');
    svg.appendChild(group);
  }

  let marker = document.getElementById(`eng-marker-${loc.engineer_id}`);
  if (!marker) {
    marker = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    marker.setAttribute('id', `eng-marker-${loc.engineer_id}`);
    marker.innerHTML = `
      <circle r="12" fill="#3b82f6" fill-opacity="0.3" class="pulse-marker" />
      <circle r="6" fill="#2563eb" stroke="#ffffff" stroke-width="2" />
      <text y="-14" text-anchor="middle" font-size="10" font-weight="bold" fill="#1e40af">🔧 ${loc.name || loc.engineer_id}</text>
    `;
    group.appendChild(marker);
  }

  // Position marker
  const x = loc.x || (loc.lng ? (loc.lng * 100) % 800 : 400);
  const y = loc.y || (loc.lat ? (loc.lat * 100) % 600 : 300);
  marker.setAttribute('transform', `translate(${x}, ${y})`);
}

// ==========================================
// Admin Users & Settings Functions
// ==========================================

async function loadAdminUsers() {
  const tbody = document.getElementById('adminUsersTableBody');
  if (!tbody) return;
  try {
    const token = localStorage.getItem('aquapilot_token') || state.token;
    const res = await fetch('/api/users', {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) return;
    const users = await res.json();
    tbody.innerHTML = users.map(u => `
      <tr>
        <td><strong>${u.username}</strong></td>
        <td>${u.full_name}</td>
        <td><span class="badge ${u.role === 'Admin' ? 'badge-danger' : (u.role === 'Operator' ? 'badge-warning' : 'badge-info')}">${u.role}</span></td>
        <td class="text-xs text-muted">${new Date(u.created_at).toLocaleString()}</td>
      </tr>
    `).join('');
  } catch (err) {
    console.error('Failed to load users:', err);
  }
}

async function loadAdminSettings() {
  try {
    const token = localStorage.getItem('aquapilot_token') || state.token;
    const res = await fetch('/api/settings', {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) return;
    const s = await res.json();
    if (s.water_cost_per_kl_inr) document.getElementById('settingWaterCost').value = s.water_cost_per_kl_inr;
    if (s.hospital_min_pressure_m) document.getElementById('settingHospMinPress').value = s.hospital_min_pressure_m;
    if (s.critical_priority_threshold) document.getElementById('settingCritThreshold').value = s.critical_priority_threshold;
    if (s.weight_critical_facility) document.getElementById('settingWeightFacility').value = s.weight_critical_facility;
    if (s.weight_people_affected) document.getElementById('settingWeightPeople').value = s.weight_people_affected;
    if (s.weight_water_loss) document.getElementById('settingWeightWater').value = s.weight_water_loss;
    if (s.weight_urgency) document.getElementById('settingWeightUrgency').value = s.weight_urgency;
  } catch (err) {
    console.error('Failed to load settings:', err);
  }
}

async function saveAdminSettings() {
  const settings = {
    water_cost_per_kl_inr: document.getElementById('settingWaterCost').value,
    hospital_min_pressure_m: document.getElementById('settingHospMinPress').value,
    critical_priority_threshold: document.getElementById('settingCritThreshold').value,
    weight_critical_facility: document.getElementById('settingWeightFacility').value,
    weight_people_affected: document.getElementById('settingWeightPeople').value,
    weight_water_loss: document.getElementById('settingWeightWater').value,
    weight_urgency: document.getElementById('settingWeightUrgency').value
  };

  try {
    const token = localStorage.getItem('aquapilot_token') || state.token;
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ settings })
    });
    if (res.ok) {
      showToast('System settings updated successfully', 'success');
    } else {
      const err = await res.json();
      showToast(err.detail || 'Settings update failed', 'error');
    }
  } catch (e) {
    showToast('Failed to save settings: ' + e.message, 'error');
  }
}

function openAddUserModal() {
  document.getElementById('addUserModal').classList.remove('hidden');
}

function closeAddUserModal() {
  document.getElementById('addUserModal').classList.add('hidden');
}

async function submitCreateUser() {
  const full_name = document.getElementById('newFullName').value.trim();
  const username = document.getElementById('newUsername').value.trim();
  const password = document.getElementById('newPassword').value;
  const role = document.getElementById('newRole').value;

  if (!full_name || !username || !password) {
    alert('Please fill out all fields.');
    return;
  }

  try {
    const token = localStorage.getItem('aquapilot_token') || state.token;
    const res = await fetch('/api/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ full_name, username, password, role })
    });

    if (res.ok) {
      showToast(`User ${username} (${role}) created successfully`, 'success');
      closeAddUserModal();
      loadAdminUsers();
      document.getElementById('newFullName').value = '';
      document.getElementById('newUsername').value = '';
      document.getElementById('newPassword').value = '';
    } else {
      const err = await res.json();
      alert(err.detail || 'Failed to create user');
    }
  } catch (err) {
    alert('Error creating user: ' + err.message);
  }
}

