// AquaPilot Citizen Reports Frontend
// Handles Viewer single-screen reporting portal (/report) when VIEWER_GRIEVANCE_MODE=true.
// Safe, additive, strictly isolated from internal operational telemetry/controls.

(function () {
  "use strict";

  const REPORT_I18N = {
    en: {
      portal_title: "AquaPilot — Water Helpdesk",
      portal_sub: "Report a water leak or supply issue",
      sign_out: "Sign Out",
      advisory_text: "We will check your report. It is not confirmed until our crew verifies it.",
      sec_report_title: "Report a problem",
      lbl_what_happened: "What happened?",
      lbl_zone: "Area / Zone",
      lbl_landmark: "Landmark or street address",
      lbl_how_serious: "How serious is it?",
      sev_small: "Small",
      sev_medium: "Medium",
      sev_large: "Large",
      btn_mark_map: "Mark on map (optional)",
      btn_use_location: "Use my location (optional)",
      gps_consent_note: "Optional location permission: coordinates are shared only with the utility crew reviewing your report.",
      map_tap_hint: "Tap the street map near the problem:",
      btn_clear_pin: "Clear pin",
      lbl_description: "Short description (optional)",
      lbl_photo: "Photo (optional)",
      photo_hint: "Compressed automatically before sending (max 1.5 MB).",
      btn_remove_photo: "Remove photo",
      lbl_phone: "Contact phone (optional)",
      phone_privacy_note: "Stored privately for utility follow-up only, never shown to other citizens.",
      btn_add_existing: "Add to previous report",
      btn_send_new: "Send as new report",
      btn_send_report: "Send report",
      sec_my_reports: "My reports",
      btn_refresh: "Refresh",
      empty_reports: "You have not sent any reports yet. Use the form if you notice a water issue.",
      helpline_title: "Emergency? Call the water helpline",
      pin_set: "Spot pinned on street map.",
      loc_attached: "Location coordinates attached.",
      loc_denied: "Location access was not granted. You can still describe your landmark.",
      loc_unsupported: "Location service is unavailable on this browser.",
      submit_ok: "Thank you — your report has been received.",
      append_ok: "Added to your earlier report.",
      view_photo: "View photo",
      hide_photo: "Hide photo"
    },
    hi: {
      portal_title: "एक्वापायलट — जल सहायता केंद्र",
      portal_sub: "पानी के रिसाव या आपूर्ति की समस्या दर्ज करें",
      sign_out: "साइन आउट",
      advisory_text: "हम आपकी रिपोर्ट की जांच करेंगे। जब तक हमारी टीम पुष्टि नहीं करती, यह सत्यापित नहीं मानी जाएगी।",
      sec_report_title: "समस्या दर्ज करें",
      lbl_what_happened: "क्या समस्या हुई?",
      lbl_zone: "क्षेत्र / ज़ोन",
      lbl_landmark: "नज़दीकी स्थान या पता",
      lbl_how_serious: "समस्या कितनी गंभीर है?",
      sev_small: "छोटी",
      sev_medium: "मध्यम",
      sev_large: "बड़ी",
      btn_mark_map: "मानचित्र पर निशान लगाएँ (वैकल्पिक)",
      btn_use_location: "मेरा स्थान उपयोग करें (वैकल्पिक)",
      gps_consent_note: "स्थान की अनुमति वैकल्पिक है: निर्देशांक केवल जल विभाग की टीम को दिखेंगे।",
      map_tap_hint: "समस्या के पास सड़क के नक्शे पर टैप करें:",
      btn_clear_pin: "पिन हटाएँ",
      lbl_description: "संक्षिप्त विवरण (वैकल्पिक)",
      lbl_photo: "फोटो (वैकल्पिक)",
      photo_hint: "भेजने से पहले स्वचालित रूप से छोटा किया जाएगा (अधिकतम 1.5 MB)।",
      btn_remove_photo: "फोटो हटाएँ",
      lbl_phone: "संपर्क फ़ोन (वैकल्पिक)",
      phone_privacy_note: "गोपनीय रखा जाएगा, केवल विभाग के संपर्क के लिए।",
      btn_add_existing: "पिछली रिपोर्ट में जोड़ें",
      btn_send_new: "नई रिपोर्ट भेजें",
      btn_send_report: "रिपोर्ट भेजें",
      sec_my_reports: "मेरी रिपोर्टें",
      btn_refresh: "रीफ़्रेश",
      empty_reports: "आपने अभी तक कोई रिपोर्ट नहीं भेजी है। समस्या दिखने पर ऊपर फ़ॉर्म भरें।",
      helpline_title: "आपातकाल? जल हेल्पलाइन पर कॉल करें",
      pin_set: "नक्शे पर स्थान चिह्नित किया गया।",
      loc_attached: "स्थान निर्देशांक जोड़ दिए गए।",
      loc_denied: "स्थान अनुमति नहीं मिली। आप पता लिखकर भेज सकते हैं।",
      loc_unsupported: "इस ब्राउज़र में लोकेशन सेवा उपलब्ध नहीं है।",
      submit_ok: "धन्यवाद — आपकी रिपोर्ट प्राप्त हो गई है।",
      append_ok: "आपकी पिछली रिपोर्ट में जोड़ दिया गया।",
      view_photo: "फोटो देखें",
      hide_photo: "फोटो छिपाएँ"
    },
    kn: {
      portal_title: "ಅಕ್ವಾಪೈಲಟ್ — ಜಲ ಸಹಾಯ ಕೇಂದ್ರ",
      portal_sub: "ನೀರಿನ ಸೋರಿಕೆ ಅಥವಾ ಪೂರೈಕೆ ಸಮಸ್ಯೆಯನ್ನು ವರದಿ ಮಾಡಿ",
      sign_out: "ಸೈನ್ ಔಟ್",
      advisory_text: "ನಾವು ನಿಮ್ಮ ವರದಿಯನ್ನು ಪರಿಶೀಲಿಸುತ್ತೇವೆ. ನಮ್ಮ ತಂಡ ದೃಢೀಕರಿಸುವವರೆಗೆ ಇದು ಅಂತಿಮವಲ್ಲ.",
      sec_report_title: "ಸಮಸ್ಯೆ ವರದಿ ಮಾಡಿ",
      lbl_what_happened: "ಏನಾಗಿದೆ?",
      lbl_zone: "ಪ್ರದೇಶ / ವಲಯ",
      lbl_landmark: "ಹತ್ತಿರದ ಗುರುತು ಅಥವಾ ವಿಳಾಸ",
      lbl_how_serious: "ಎಷ್ಟು ಗಂಭೀರವಾಗಿದೆ?",
      sev_small: "ಸಣ್ಣ",
      sev_medium: "ಮಧ್ಯಮ",
      sev_large: "ದೊಡ್ಡ",
      btn_mark_map: "ನಕ್ಷೆಯಲ್ಲಿ ಗುರುತಿಸಿ (ಐಚ್ಛಿಕ)",
      btn_use_location: "ನನ್ನ ಸ್ಥಳ ಬಳಸಿ (ಐಚ್ಛಿಕ)",
      gps_consent_note: "ಸ್ಥಳ ಅನುಮತಿ ಐಚ್ಛಿಕ: ನಿರ್ದೇಶಾಂಕಗಳನ್ನು ಜಲ ಸಿಬ್ಬಂದಿಗೆ ಮಾತ್ರ ಹಂಚಲಾಗುತ್ತದೆ.",
      map_tap_hint: "ಸಮಸ್ಯೆಯ ಹತ್ತಿರ ರಸ್ತೆ ನಕ್ಷೆಯ ಮೇಲೆ ಟ್ಯಾಪ್ ಮಾಡಿ:",
      btn_clear_pin: "ಪಿನ್ ತೆಗೆಯಿರಿ",
      lbl_description: "ಸಂಕ್ಷಿಪ್ತ ವಿವರಣೆ (ಐಚ್ಛಿಕ)",
      lbl_photo: "ಫೋಟೋ (ಐಚ್ಛಿಕ)",
      photo_hint: "ಕಳುಹಿಸುವ ಮೊದಲು ಸ್ವಯಂಚಾಲಿತವಾಗಿ ಸಂಕುಚಿತಗೊಳ್ಳುತ್ತದೆ (ಗರಿಷ್ಠ 1.5 MB).",
      btn_remove_photo: "ಫೋಟೋ ತೆಗೆಯಿರಿ",
      lbl_phone: "ಸಂಪರ್ಕ ಫೋನ್ (ಐಚ್ಛಿಕ)",
      phone_privacy_note: "ಗೌಪ್ಯವಾಗಿ ಸಂಗ್ರಹಿಸಲಾಗುತ್ತದೆ, ಇತರ ನಾಗರಿಕರಿಗೆ ತೋರಿಸಲಾಗುವುದಿಲ್ಲ.",
      btn_add_existing: "ಹಿಂದಿನ ವರದಿಗೆ ಸೇರಿಸಿ",
      btn_send_new: "ಹೊಸ ವರದಿಯಾಗಿ ಕಳುಹಿಸಿ",
      btn_send_report: "ವರದಿ ಕಳುಹಿಸಿ",
      sec_my_reports: "ನನ್ನ ವರದಿಗಳು",
      btn_refresh: "ರಿಫ್ರೆಶ್",
      empty_reports: "ನೀವು ಇನ್ನೂ ಯಾವುದೇ ವರದಿಗಳನ್ನು ಕಳುಹಿಸಿಲ್ಲ.",
      helpline_title: "ತುರ್ತು ಪರಿಸ್ಥಿತಿ? ಜಲ ಸಹಾಯವಾಣಿಗೆ ಕರೆ ಮಾಡಿ",
      pin_set: "ನಕ್ಷೆಯಲ್ಲಿ ಸ್ಥಳ ಗುರುತಿಸಲಾಗಿದೆ.",
      loc_attached: "ಸ್ಥಳ ವಿವರಗಳನ್ನು ಲಗತ್ತಿಸಲಾಗಿದೆ.",
      loc_denied: "ಸ್ಥಳ ಅನುಮತಿ ನಿರಾಕರಿಸಲಾಗಿದೆ. ನೀವು ವಿಳಾಸವನ್ನು ನಮೂದಿಸಬಹುದು.",
      loc_unsupported: "ಈ ಬ್ರೌಸರ್‌ನಲ್ಲಿ ಸ್ಥಳ ಸೇವೆ ಲಭ್ಯವಿಲ್ಲ.",
      submit_ok: "ಧನ್ಯವಾದಗಳು — ನಿಮ್ಮ ವರದಿಯನ್ನು ಸ್ವೀಕರಿಸಲಾಗಿದೆ.",
      append_ok: "ನಿಮ್ಮ ಹಿಂದಿನ ವರದಿಗೆ ಸೇರಿಸಲಾಗಿದೆ.",
      view_photo: "ಫೋಟೋ ನೋಡಿ",
      hide_photo: "ಫೋಟೋ ಮರೆಮಾಡಿ"
    }
  };

  function getAuthToken() {
    return localStorage.getItem("aquapilot_token") || sessionStorage.getItem("aquapilot_token") || "";
  }

  function getStoredUser() {
    try {
      const raw = localStorage.getItem("aquapilot_user") || sessionStorage.getItem("aquapilot_user");
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  async function apiFetch(url, opts = {}) {
    const token = getAuthToken();
    const headers = Object.assign({}, opts.headers || {});
    if (token && !headers.Authorization) {
      headers.Authorization = `Bearer ${token}`;
    }
    const res = await fetch(url, Object.assign({}, opts, { headers }));
    if (res.status === 401) {
      localStorage.removeItem("aquapilot_token");
      localStorage.removeItem("aquapilot_user");
      sessionStorage.removeItem("aquapilot_token");
      sessionStorage.removeItem("aquapilot_user");
      window.location.href = "/login?msg=session_ended";
      throw new Error("Unauthorized");
    }
    return res;
  }

  const isViewerPortal = !!document.getElementById("viewerReportPortal");
  const opPanelHost = document.getElementById("citizenReportsPanel");
  if (!isViewerPortal && !opPanelHost) {
    return;
  }

  const portalState = {
    lang: localStorage.getItem("aquapilot_lang") || "en",
    networkId: "net3_valves",
    geometry: null,
    transform: null,
    pinX: null,
    pinY: null,
    gpsLat: null,
    gpsLon: null,
    photoBase64: null,
    lastSubmittedPayload: null,
  };

  function t(key) {
    const dict = REPORT_I18N[portalState.lang] || REPORT_I18N.en;
    return dict[key] || REPORT_I18N.en[key] || key;
  }

  function applyReportLanguage(lang) {
    if (!REPORT_I18N[lang]) lang = "en";
    portalState.lang = lang;
    localStorage.setItem("aquapilot_lang", lang);
    const sel = document.getElementById("reportLangSelect");
    if (sel) sel.value = lang;
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      if (key) el.textContent = t(key);
    });
  }

  function showFormFeedback(msg, kind) {
    const box = document.getElementById("formFeedback");
    if (!box) return;
    if (!msg) {
      box.className = "alert-box hidden";
      box.textContent = "";
      return;
    }
    box.className = "alert-box " + (kind === "ok" ? "alert-ok" : kind === "warn" ? "alert-warn" : "alert-err");
    box.textContent = msg;
  }

  function drawViewerGeometry() {
    const canvas = document.getElementById("viewerGeomCanvas");
    if (!canvas || !portalState.geometry) return;
    const geom = portalState.geometry;
    const ctx = canvas.getContext("2d");
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(280, Math.round(rect.width || canvas.width || 460));
    const h = 220;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.clearRect(0, 0, w, h);

    const b = geom.bounds || {};
    let minX = Number(b.min_x ?? 0);
    let maxX = Number(b.max_x ?? 100);
    let minY = Number(b.min_y ?? 0);
    let maxY = Number(b.max_y ?? 100);
    if (!Number.isFinite(maxX - minX) || maxX <= minX) { maxX = minX + 100; }
    if (!Number.isFinite(maxY - minY) || maxY <= minY) { maxY = minY + 100; }

    const pad = 18;
    const spanX = maxX - minX;
    const spanY = maxY - minY;
    const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanY);
    const offX = (w - spanX * scale) / 2;
    const offY = (h - spanY * scale) / 2;
    portalState.transform = { minX, maxY, scale, offX, offY, w, h };
    canvas.dataset.geomReady = "1";

    const toPx = (wx, wy) => [
      offX + (wx - minX) * scale,
      offY + (maxY - wy) * scale
    ];

    // Pipes (street sketch lines ONLY - zero IDs, zero flows)
    ctx.strokeStyle = "#93c5fd";
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    for (const p of (geom.pipes || [])) {
      const pts = p.points || [];
      if (pts.length < 2) continue;
      ctx.beginPath();
      pts.forEach((pt, idx) => {
        const [px, py] = toPx(pt[0], pt[1]);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }

    // Junction dots ONLY - zero labels, zero pressures, zero equipment
    ctx.fillStyle = "#64748b";
    for (const n of (geom.nodes || [])) {
      const [px, py] = toPx(n.x, n.y);
      ctx.beginPath();
      ctx.arc(px, py, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Selected pin marker
    if (portalState.pinX !== null && portalState.pinY !== null) {
      const [mx, my] = toPx(portalState.pinX, portalState.pinY);
      ctx.fillStyle = "#dc2626";
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(mx, my, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  async function ensureGeometryLoaded() {
    if (portalState.geometry) {
      drawViewerGeometry();
      return;
    }
    const pinStatus = document.getElementById("pinStatusText");
    try {
      if (pinStatus && portalState.pinX === null) pinStatus.textContent = "Loading street sketch...";
      const res = await apiFetch("/api/reports/geometry");
      if (!res.ok) throw new Error("Unable to load map sketch.");
      portalState.geometry = await res.json();
      if (pinStatus && portalState.pinX === null) pinStatus.textContent = "";
      drawViewerGeometry();
    } catch (err) {
      if (pinStatus) pinStatus.textContent = err.message || "Map sketch unavailable.";
    }
  }

  function compressImageToDataUrl(file) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type || !/^image\/(jpeg|jpg|png|webp)$/i.test(file.type)) {
        reject(new Error("Please choose a JPEG, PNG, or WebP photo."));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Could not read selected file."));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Selected file is not a valid image."));
        img.onload = () => {
          const maxDim = 1024;
          let tw = img.width || 640;
          let th = img.height || 480;
          if (tw > maxDim || th > maxDim) {
            if (tw >= th) {
              th = Math.round((th * maxDim) / tw);
              tw = maxDim;
            } else {
              tw = Math.round((tw * maxDim) / th);
              th = maxDim;
            }
          }
          const canvas = document.createElement("canvas");
          canvas.width = tw;
          canvas.height = th;
          const c2d = canvas.getContext("2d");
          c2d.drawImage(img, 0, 0, tw, th);
          let out = canvas.toDataURL("image/jpeg", 0.78);
          if (out.length > 1400000) {
            out = canvas.toDataURL("image/jpeg", 0.55);
          }
          resolve(out);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function statusPillClass(code) {
    if (code === "RESOLVED") return "status-pill resolved";
    if (code === "NOT_CONFIRMED") return "status-pill rejected";
    if (code === "ALREADY_REPORTED") return "status-pill warn";
    return "status-pill";
  }

  function renderMyReports(reports) {
    const listEl = document.getElementById("myReportsList");
    const emptyEl = document.getElementById("myReportsEmpty");
    if (!listEl || !emptyEl) return;
    listEl.textContent = "";

    if (!reports || reports.length === 0) {
      emptyEl.classList.remove("hidden");
      return;
    }
    emptyEl.classList.add("hidden");

    for (const r of reports) {
      const card = document.createElement("article");
      card.className = "report-item";

      const top = document.createElement("div");
      top.className = "report-item-top";

      const title = document.createElement("strong");
      title.textContent = `${r.issue_type} (${r.severity})`;

      const badge = document.createElement("span");
      badge.className = statusPillClass(r.status_code);
      badge.textContent = r.status_label || "Received";

      top.appendChild(title);
      top.appendChild(badge);
      card.appendChild(top);

      const meta = document.createElement("div");
      meta.className = "field-hint";
      const when = r.created_at ? new Date(r.created_at).toLocaleString() : "";
      meta.textContent = `${r.zone || ""} • ${r.landmark || ""}${when ? " • " + when : ""}`;
      card.appendChild(meta);

      if (r.description) {
        const desc = document.createElement("div");
        desc.style.fontSize = "14px";
        desc.textContent = r.description;
        card.appendChild(desc);
      }

      if (r.status_message) {
        const msgBox = document.createElement("div");
        msgBox.style.fontSize = "13px";
        msgBox.style.color = "#334155";
        msgBox.textContent = r.status_message;
        card.appendChild(msgBox);
      }

      if (r.has_photo && r.photo_url) {
        const photoWrap = document.createElement("div");
        const photoBtn = document.createElement("button");
        photoBtn.type = "button";
        photoBtn.className = "btn btn-secondary btn-sm";
        photoBtn.textContent = t("view_photo");
        let imgEl = null;
        photoBtn.addEventListener("click", async () => {
          if (imgEl && !imgEl.classList.contains("hidden")) {
            imgEl.classList.add("hidden");
            photoBtn.textContent = t("view_photo");
            return;
          }
          if (!imgEl) {
            try {
              const pRes = await apiFetch(r.photo_url);
              if (!pRes.ok) throw new Error("Unable to load photo.");
              const blob = await pRes.blob();
              imgEl = document.createElement("img");
              imgEl.className = "photo-preview";
              imgEl.alt = "Uploaded report photo";
              imgEl.src = URL.createObjectURL(blob);
              photoWrap.appendChild(imgEl);
            } catch (err) {
              photoBtn.textContent = "Photo unavailable";
              return;
            }
          }
          imgEl.classList.remove("hidden");
          photoBtn.textContent = t("hide_photo");
        });
        photoWrap.appendChild(photoBtn);
        card.appendChild(photoWrap);
      }

      if (Array.isArray(r.updates) && r.updates.length > 0) {
        const ul = document.createElement("ul");
        ul.className = "updates-list";
        r.updates.slice(-4).reverse().forEach((u) => {
          const li = document.createElement("li");
          const ut = u.created_at ? new Date(u.created_at).toLocaleString() : "";
          li.textContent = `${u.status_label || ""}: ${u.message || ""}${ut ? " (" + ut + ")" : ""}`;
          ul.appendChild(li);
        });
        card.appendChild(ul);
      }

      listEl.appendChild(card);
    }
  }

  async function loadMyReports() {
    const errBox = document.getElementById("myReportsFeedback");
    if (errBox) errBox.classList.add("hidden");
    try {
      const res = await apiFetch("/api/reports/mine");
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Could not load your reports.");
      renderMyReports(data.reports || []);
    } catch (err) {
      if (errBox && err.message !== "Unauthorized") {
        errBox.textContent = err.message || "Could not load your reports.";
        errBox.classList.remove("hidden");
      }
    }
  }

  async function loadFormConfig() {
    const issueSel = document.getElementById("reportIssueType");
    const zoneSel = document.getElementById("reportZone");
    const errBox = document.getElementById("globalPortalError");
    try {
      const res = await apiFetch("/api/reports/form-config");
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Unable to load form options.");
      if (data.network_id) portalState.networkId = data.network_id;

      if (issueSel) {
        issueSel.textContent = "";
        (data.issue_types || []).forEach((item) => {
          const opt = document.createElement("option");
          opt.value = item;
          opt.textContent = item;
          issueSel.appendChild(opt);
        });
      }
      if (zoneSel) {
        zoneSel.textContent = "";
        (data.zones || []).forEach((z) => {
          const opt = document.createElement("option");
          opt.value = z;
          opt.textContent = z;
          zoneSel.appendChild(opt);
        });
      }
      const helplineCard = document.getElementById("helplineCard");
      if (data.helpline_number) {
        const link = document.getElementById("helplineLink");
        const sub = document.getElementById("helplineSubText");
        if (helplineCard && link) {
          link.href = `tel:${data.helpline_number}`;
          link.textContent = data.helpline_number;
          if (sub && data.helpline_text) sub.textContent = data.helpline_text;
          helplineCard.classList.remove("hidden");
        }
      } else if (helplineCard) {
        helplineCard.classList.add("hidden");
      }
    } catch (err) {
      if (errBox && err.message !== "Unauthorized") {
        errBox.textContent = err.message || "Report service temporarily unavailable.";
        errBox.classList.remove("hidden");
      }
    }
  }

  async function submitReportPayload(payload) {
    const submitBtn = document.getElementById("sendReportBtn");
    const dupBox = document.getElementById("duplicatePromptBox");
    if (dupBox) dupBox.classList.add("hidden");
    showFormFeedback("", "");
    if (submitBtn) submitBtn.disabled = true;

    try {
      const res = await apiFetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 409 && data.detail && data.detail.code === "IDENTICAL_RECENT_REPORT") {
        portalState.lastSubmittedPayload = payload;
        const promptText = document.getElementById("duplicatePromptText");
        if (promptText) promptText.textContent = data.detail.message || "Add to your previous report instead?";
        if (dupBox) dupBox.classList.remove("hidden");
        return;
      }

      if (!res.ok) {
        const detail = typeof data.detail === "string" ? data.detail : (data.detail && data.detail.message) || "Unable to submit report.";
        showFormFeedback(detail, "err");
        return;
      }

      if (data.status === "appended") {
        showFormFeedback(t("append_ok"), "ok");
      } else {
        showFormFeedback(t("submit_ok"), "ok");
      }

      // Reset optional form fields safely
      const form = document.getElementById("citizenReportForm");
      if (form) {
        const landmarkEl = document.getElementById("reportLandmark");
        const descEl = document.getElementById("reportDescription");
        const countEl = document.getElementById("descCharCount");
        if (landmarkEl) landmarkEl.value = "";
        if (descEl) descEl.value = "";
        if (countEl) countEl.textContent = "0 / 500";
      }
      portalState.photoBase64 = null;
      portalState.pinX = null;
      portalState.pinY = null;
      const previewWrap = document.getElementById("photoPreviewWrap");
      const photoInput = document.getElementById("reportPhotoInput");
      const pinStatus = document.getElementById("pinStatusText");
      if (previewWrap) previewWrap.classList.add("hidden");
      if (photoInput) photoInput.value = "";
      if (pinStatus) pinStatus.textContent = "";
      drawViewerGeometry();

      await loadMyReports();
    } catch (err) {
      if (err.message !== "Unauthorized") {
        showFormFeedback(err.message || "Network error while sending report.", "err");
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  document.addEventListener("DOMContentLoaded", async () => {
    if (!getAuthToken()) {
      window.location.href = "/login";
      return;
    }

    const user = getStoredUser();
    const chip = document.getElementById("citizenDisplayName");
    if (chip && user) {
      chip.textContent = user.full_name || user.username || "Citizen";
    }

    applyReportLanguage(portalState.lang);

    document.getElementById("reportLangSelect")?.addEventListener("change", (e) => {
      applyReportLanguage(e.target.value);
    });

    document.getElementById("citizenLogoutBtn")?.addEventListener("click", () => {
      localStorage.removeItem("aquapilot_token");
      localStorage.removeItem("aquapilot_user");
      sessionStorage.removeItem("aquapilot_token");
      sessionStorage.removeItem("aquapilot_user");
      window.location.href = "/login?msg=session_ended";
    });

    document.querySelectorAll(".sev-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".sev-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        const hiddenSev = document.getElementById("reportSeverity");
        if (hiddenSev) hiddenSev.value = btn.getAttribute("data-sev") || "Medium";
      });
    });

    const descEl = document.getElementById("reportDescription");
    const countEl = document.getElementById("descCharCount");
    descEl?.addEventListener("input", () => {
      if (countEl) countEl.textContent = `${descEl.value.length} / 500`;
    });

    document.getElementById("toggleMapPinBtn")?.addEventListener("click", async () => {
      const box = document.getElementById("mapPinContainer");
      if (!box) return;
      box.classList.toggle("hidden");
      if (!box.classList.contains("hidden")) {
        await ensureGeometryLoaded();
      }
    });

    document.getElementById("clearPinBtn")?.addEventListener("click", () => {
      portalState.pinX = null;
      portalState.pinY = null;
      const ps = document.getElementById("pinStatusText");
      if (ps) ps.textContent = "";
      drawViewerGeometry();
    });

    document.getElementById("viewerGeomCanvas")?.addEventListener("click", (e) => {
      if (!portalState.transform) return;
      const canvas = e.currentTarget;
      const rect = canvas.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      const tr = portalState.transform;
      portalState.pinX = Number((tr.minX + (cx - tr.offX) / tr.scale).toFixed(2));
      portalState.pinY = Number((tr.maxY - (cy - tr.offY) / tr.scale).toFixed(2));
      const ps = document.getElementById("pinStatusText");
      if (ps) ps.textContent = t("pin_set");
      drawViewerGeometry();
    });

    document.getElementById("useLocationBtn")?.addEventListener("click", () => {
      const locText = document.getElementById("locationStatusText");
      if (!navigator.geolocation) {
        if (locText) {
          locText.textContent = t("loc_unsupported");
          locText.classList.remove("hidden");
        }
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          portalState.gpsLat = Number(pos.coords.latitude.toFixed(6));
          portalState.gpsLon = Number(pos.coords.longitude.toFixed(6));
          if (locText) {
            locText.textContent = t("loc_attached");
            locText.classList.remove("hidden");
          }
        },
        () => {
          if (locText) {
            locText.textContent = t("loc_denied");
            locText.classList.remove("hidden");
          }
        },
        { enableHighAccuracy: false, timeout: 8000 }
      );
    });

    document.getElementById("reportPhotoInput")?.addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      const previewWrap = document.getElementById("photoPreviewWrap");
      const previewImg = document.getElementById("photoPreviewImg");
      if (!file) return;
      try {
        const compressed = await compressImageToDataUrl(file);
        portalState.photoBase64 = compressed;
        if (previewImg) previewImg.src = compressed;
        if (previewWrap) previewWrap.classList.remove("hidden");
      } catch (err) {
        portalState.photoBase64 = null;
        e.target.value = "";
        showFormFeedback(err.message || "Invalid photo file.", "err");
      }
    });

    document.getElementById("removePhotoBtn")?.addEventListener("click", () => {
      portalState.photoBase64 = null;
      const inp = document.getElementById("reportPhotoInput");
      const previewWrap = document.getElementById("photoPreviewWrap");
      if (inp) inp.value = "";
      if (previewWrap) previewWrap.classList.add("hidden");
    });

    document.getElementById("citizenReportForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const issueType = document.getElementById("reportIssueType")?.value || "";
      const zone = document.getElementById("reportZone")?.value || "";
      const landmark = (document.getElementById("reportLandmark")?.value || "").trim();
      const severity = document.getElementById("reportSeverity")?.value || "Medium";
      const description = (document.getElementById("reportDescription")?.value || "").trim();
      const phone = (document.getElementById("reportPhone")?.value || "").trim();

      if (!landmark) {
        showFormFeedback("Please enter a landmark or street address.", "err");
        return;
      }

      await submitReportPayload({
        issue_type: issueType,
        zone: zone,
        landmark: landmark,
        severity: severity,
        description: description,
        phone: phone,
        pin_x: portalState.pinX,
        pin_y: portalState.pinY,
        gps_lat: portalState.gpsLat,
        gps_lon: portalState.gpsLon,
        photo_base64: portalState.photoBase64,
      });
    });

    document.getElementById("dupAppendBtn")?.addEventListener("click", async () => {
      if (!portalState.lastSubmittedPayload) return;
      await submitReportPayload(Object.assign({}, portalState.lastSubmittedPayload, { add_to_existing: true }));
    });

    document.getElementById("dupForceBtn")?.addEventListener("click", async () => {
      if (!portalState.lastSubmittedPayload) return;
      await submitReportPayload(Object.assign({}, portalState.lastSubmittedPayload, { force_new: true }));
    });

    document.getElementById("refreshReportsBtn")?.addEventListener("click", loadMyReports);

    // Refresh-safe startup: load REST state first, then open filtered WebSocket with last_event_id
    await Promise.all([loadFormConfig(), loadMyReports()]);
    connectViewerReportsHub();
  });

  let _viewerHubWs = null;
  let _viewerReconnectTimer = null;

  function connectViewerReportsHub() {
    if (!isViewerPortal) return;
    const token = getAuthToken();
    if (!token) return;
    if (_viewerHubWs && (_viewerHubWs.readyState === WebSocket.OPEN || _viewerHubWs.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const storageKey = "aquapilot_viewer_last_event_id";
    const lastId = parseInt(sessionStorage.getItem(storageKey) || "0", 10) || 0;
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const netId = portalState.networkId || "net3_valves";
    const wsUrl = `${proto}//${window.location.host}/ws/hub?token=${encodeURIComponent(token)}&network_id=${encodeURIComponent(netId)}&last_event_id=${lastId}`;

    try {
      _viewerHubWs = new WebSocket(wsUrl);
      _viewerHubWs.onmessage = async (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.event_id) {
            const prev = parseInt(sessionStorage.getItem(storageKey) || "0", 10) || 0;
            if (msg.event_id > prev) sessionStorage.setItem(storageKey, String(msg.event_id));
          }
          if (msg.type === "report_updated" || msg.type === "report_resolved") {
            const p = msg.payload || {};
            const fb = document.getElementById("myReportsFeedback");
            if (fb && p.status_message) {
              fb.className = "alert-box " + (msg.type === "report_resolved" ? "alert-ok" : "alert-warn");
              fb.textContent = `${p.status_label || "Update"}: ${p.status_message}`;
            }
            await loadMyReports();
          }
        } catch (_) {}
      };
      _viewerHubWs.onclose = () => {
        clearTimeout(_viewerReconnectTimer);
        _viewerReconnectTimer = setTimeout(connectViewerReportsHub, 3500);
      };
    } catch (_) {}
  }

  // =========================================================================
  // OPERATOR / ADMIN LAZY-LOADED "CITIZEN REPORTS" PANEL (console.html)
  // =========================================================================
  function playSoftReportChime() {
    try {
      if (localStorage.getItem("aquapilot_muted") === "true") return;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.exponentialRampToValueAtTime(659.25, now + 0.16);
      gain.gain.setValueAtTime(0.04, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.36);
    } catch (_) {}
  }

  function initOperatorReportsPanel() {
    const panel = document.getElementById("citizenReportsPanel");
    if (!panel) return;
    const user = getStoredUser();
    if (!user || (user.role !== "Operator" && user.role !== "Admin")) return;

    panel.classList.remove("hidden");
    const opState = {
      reports: [],
      openIncidents: [],
      formConfig: null,
      statusFilter: "ALL",
      zoneFilter: "ALL",
    };

    // Build static shell once cleanly
    panel.innerHTML = `
      <div style="border: 1px solid #cbd5e1; border-radius: 12px; background: #ffffff; padding: 16px;">
        <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; margin-bottom:12px;">
          <div style="display:flex; align-items:center; gap:10px;">
            <h3 style="margin:0; font-size:17px;">📣 Citizen Reports (Unverified Incoming)</h3>
            <span id="citizenReportsNewBadge" style="background:#dbeafe; color:#1e40af; font-weight:700; font-size:12px; padding:3px 10px; border-radius:999px;">0 new</span>
          </div>
          <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center;">
            <select id="opRepStatusFilter" class="input-sm">
              <option value="ALL">All Statuses</option>
              <option value="RECEIVED">Received (New)</option>
              <option value="UNDER_REVIEW">Under Review</option>
              <option value="CREW_ON_THE_WAY">Crew on the way</option>
              <option value="BEING_REPAIRED">Being repaired</option>
              <option value="RESOLVED">Resolved</option>
              <option value="ALREADY_REPORTED">Duplicate</option>
              <option value="NOT_CONFIRMED">Not confirmed</option>
            </select>
            <select id="opRepZoneFilter" class="input-sm">
              <option value="ALL">All Zones</option>
            </select>
            <button type="button" id="opRepLogCallerToggleBtn" class="btn btn-secondary btn-sm">+ Log Caller Report</button>
            <button type="button" id="opRepRefreshBtn" class="btn btn-secondary btn-sm">🔄 Refresh</button>
          </div>
        </div>
        <div id="citizenReportsNotice" class="hidden" style="margin-bottom:10px; padding:10px 12px; border-radius:8px; font-size:13px;"></div>
        <div id="opCallerReportBox" class="hidden" style="margin-bottom:12px; padding:12px; border:1px solid #e2e8f0; border-radius:10px; background:#f8fafc;">
          <div style="font-weight:700; margin-bottom:8px; font-size:14px;">Log Citizen Phone / Walk-in Report</div>
          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(160px, 1fr)); gap:8px;">
            <input id="opCallerName" type="text" class="input-sm" placeholder="Caller name (optional)" maxlength="80">
            <select id="opCallerIssue" class="input-sm"></select>
            <select id="opCallerZone" class="input-sm"></select>
            <select id="opCallerSev" class="input-sm">
              <option value="Medium">Medium</option>
              <option value="Small">Small</option>
              <option value="Large">Large</option>
            </select>
            <input id="opCallerLandmark" type="text" class="input-sm" placeholder="Landmark / address *" maxlength="200">
            <input id="opCallerPhone" type="tel" class="input-sm" placeholder="Phone (optional)" maxlength="20">
          </div>
          <div style="display:flex; gap:8px; margin-top:8px; align-items:center;">
            <input id="opCallerDesc" type="text" class="input-sm" style="flex:1;" placeholder="Short details..." maxlength="500">
            <button type="button" id="opCallerSubmitBtn" class="btn btn-primary btn-sm">Save Caller Report</button>
          </div>
        </div>
        <div id="citizenReportsList" style="display:flex; flex-direction:column; gap:12px;"></div>
      </div>
    `;

    function setPanelNotice(text, kind) {
      const box = document.getElementById("citizenReportsNotice");
      if (!box) return;
      if (!text) {
        box.classList.add("hidden");
        box.textContent = "";
        return;
      }
      box.classList.remove("hidden");
      box.style.background = kind === "err" ? "#fee2e2" : kind === "ok" ? "#dcfce7" : "#dbeafe";
      box.style.color = kind === "err" ? "#991b1b" : kind === "ok" ? "#166534" : "#1e40af";
      box.textContent = text;
    }

    async function runCardAction(url, body, okMsg) {
      try {
        const res = await apiFetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body || {}),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "Action failed.");
        setPanelNotice(okMsg, "ok");
        await refreshOperatorReports();
        if (typeof window.loadIncidentsQueue === "function") {
          opState._skipNextQueueSync = true;
          try { await window.loadIncidentsQueue(); } finally { opState._skipNextQueueSync = false; }
        }
      } catch (err) {
        setPanelNotice(err.message || "Could not complete action.", "err");
      }
    }

    function renderOperatorReports() {
      const listEl = document.getElementById("citizenReportsList");
      const badgeEl = document.getElementById("citizenReportsNewBadge");
      if (!listEl) return;
      listEl.textContent = "";

      if (badgeEl) {
        badgeEl.textContent = `${opState.newCount || 0} new`;
      }

      if (!opState.reports.length) {
        const empty = document.createElement("div");
        empty.style.cssText = "color:#64748b; font-size:13px; padding:10px 0;";
        empty.textContent = "No citizen reports matching the current filter for the active network.";
        listEl.appendChild(empty);
        return;
      }

      const openIncList = (opState.openIncidents || []).filter((i) => String(i.status || "").toUpperCase() !== "CLOSED");

      for (const r of opState.reports) {
        const card = document.createElement("div");
        card.setAttribute("data-report-id", r.id);
        card.style.cssText = "border:1px solid #e2e8f0; border-radius:10px; padding:12px; background:#f8fafc; display:flex; flex-direction:column; gap:8px;";

        const top = document.createElement("div");
        top.style.cssText = "display:flex; flex-wrap:wrap; justify-content:space-between; gap:8px; align-items:center;";
        const title = document.createElement("strong");
        title.textContent = `${r.id} • ${r.issue_type} (${r.severity}) — Unverified report`;
        const stPill = document.createElement("span");
        stPill.style.cssText = "padding:3px 10px; border-radius:999px; font-size:12px; font-weight:700; background:#e0e7ff; color:#1e3a8a;";
        stPill.textContent = r.status_label || r.status_code;
        top.appendChild(title);
        top.appendChild(stPill);
        card.appendChild(top);

        const meta = document.createElement("div");
        meta.style.cssText = "font-size:13px; color:#334155;";
        const when = r.created_at ? new Date(r.created_at).toLocaleString() : "";
        const phoneStr = r.phone_private ? ` • Tel: ${r.phone_private}` : "";
        meta.textContent = `Reporter: ${r.reporter_name || r.reporter_username}${phoneStr} • Zone: ${r.zone} • Landmark: ${r.landmark} • ${when}`;
        card.appendChild(meta);

        if (r.description) {
          const d = document.createElement("div");
          d.style.cssText = "font-size:13px; color:#0f172a;";
          d.textContent = r.description;
          card.appendChild(d);
        }

        // Context chips: pin, GPS, nearby duplicates, zone sensor alerts, linked incident
        const chips = document.createElement("div");
        chips.style.cssText = "display:flex; flex-wrap:wrap; gap:6px; font-size:12px;";
        const mkChip = (txt, bg, fg) => {
          const sp = document.createElement("span");
          sp.style.cssText = `padding:2px 8px; border-radius:6px; background:${bg}; color:${fg}; font-weight:600;`;
          sp.textContent = txt;
          return sp;
        };
        if (r.pin_x !== null && r.pin_y !== null) {
          chips.appendChild(mkChip(`Pinned near ${r.pin_pipe_id || "network"} (${r.pin_x}, ${r.pin_y})`, "#f1f5f9", "#334155"));
        }
        if (r.gps_lat !== null && r.gps_lon !== null) {
          chips.appendChild(mkChip(`GPS: ${r.gps_lat}, ${r.gps_lon}`, "#f1f5f9", "#334155"));
        }
        if (r.similar_nearby_count > 0) {
          chips.appendChild(mkChip(`${r.similar_nearby_count} similar nearby (6h)`, "#fef3c7", "#92400e"));
        }
        if (Array.isArray(r.zone_sensor_incidents) && r.zone_sensor_incidents.length > 0) {
          const ids = r.zone_sensor_incidents.map((z) => `${z.id} (${z.suspected_pipe_id})`).join(", ");
          chips.appendChild(mkChip(`Sensors flagged in zone: ${ids}`, "#fee2e2", "#991b1b"));
        }
        if (r.linked_incident) {
          chips.appendChild(mkChip(`Linked Incident: ${r.linked_incident.id} [${r.linked_incident.status}]`, "#dcfce7", "#166534"));
        }
        card.appendChild(chips);

        if (r.has_photo && r.photo_url) {
          const pWrap = document.createElement("div");
          const pBtn = document.createElement("button");
          pBtn.type = "button";
          pBtn.className = "btn btn-secondary btn-sm";
          pBtn.textContent = "📷 View Citizen Photo";
          let imgEl = null;
          pBtn.addEventListener("click", async () => {
            if (imgEl) {
              imgEl.classList.toggle("hidden");
              return;
            }
            const res = await apiFetch(r.photo_url);
            if (res.ok) {
              const blob = await res.blob();
              imgEl = document.createElement("img");
              imgEl.src = URL.createObjectURL(blob);
              imgEl.style.cssText = "max-height:160px; border-radius:8px; display:block; margin-top:6px;";
              pWrap.appendChild(imgEl);
            }
          });
          pWrap.appendChild(pBtn);
          card.appendChild(pWrap);
        }

        // Actions when report is not finalized
        const isFinal = r.status_code === "RESOLVED" || r.status_code === "NOT_CONFIRMED" || r.status_code === "ALREADY_REPORTED";
        if (!isFinal) {
          const actBar = document.createElement("div");
          actBar.style.cssText = "display:flex; flex-wrap:wrap; gap:8px; align-items:center; padding-top:4px; border-top:1px solid #e2e8f0;";

          if (!r.linked_incident) {
            const pipeSel = document.createElement("select");
            pipeSel.className = "input-sm";
            (r.candidate_pipes || []).forEach((cp) => {
              const o = document.createElement("option");
              o.value = cp.pipe_id;
              o.textContent = `${cp.pipe_id} (${cp.reason || cp.zone || ""})`;
              pipeSel.appendChild(o);
            });

            const planPreviewBox = document.createElement("div");
            planPreviewBox.setAttribute("data-active-plan-box", r.id);
            planPreviewBox.className = "hidden";
            planPreviewBox.style.cssText = "width:100%; margin-top:8px; padding:12px; border:1px solid #bfdbfe; border-radius:10px; background:#eff6ff;";

            const planBtn = document.createElement("button");
            planBtn.type = "button";
            planBtn.className = "btn btn-primary btn-sm";
            planBtn.textContent = "📋 View Active Plan";
            planBtn.addEventListener("click", async () => {
              if (!planPreviewBox.classList.contains("hidden") && planPreviewBox.dataset.pipeId === pipeSel.value) {
                planPreviewBox.classList.add("hidden");
                return;
              }
              const pipeId = pipeSel.value;
              const coeff = r.severity === "Small" ? 0.015 : (r.severity === "Large" ? 0.035 : 0.025);
              planBtn.disabled = true;
              planBtn.textContent = "⏳ Calculating Plans...";
              planPreviewBox.classList.remove("hidden");
              planPreviewBox.dataset.pipeId = pipeId;
              planPreviewBox.textContent = `Computing Do Nothing vs Nearest Valve vs AquaPilot Best Plan for Pipe ${pipeId}...`;

              try {
                const res = await apiFetch("/api/simulation/compare-plans", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ pipe_id: pipeId, leak_coeff: coeff, cost_per_kl_inr: 25.0 }),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok || !Array.isArray(data.plans) || data.plans.length < 3) {
                  throw new Error(data.detail || "Could not simulate active plans.");
                }
                const [dn, nv, bp] = data.plans;
                planPreviewBox.textContent = "";

                const hdr = document.createElement("div");
                hdr.style.cssText = "display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;";
                const hTitle = document.createElement("strong");
                hTitle.textContent = `⚖️ Active Isolation Plans for Pipe ${pipeId} (Review & Approve to Create Incident)`;
                const closeBtn = document.createElement("button");
                closeBtn.type = "button";
                closeBtn.className = "btn btn-outline btn-xs";
                closeBtn.textContent = "✕ Close";
                closeBtn.addEventListener("click", () => planPreviewBox.classList.add("hidden"));
                hdr.appendChild(hTitle);
                hdr.appendChild(closeBtn);
                planPreviewBox.appendChild(hdr);

                const grid = document.createElement("div");
                grid.style.cssText = "display:grid; grid-template-columns:repeat(auto-fit, minmax(210px, 1fr)); gap:8px; margin-bottom:10px;";

                let chosenPlan = bp;
                const radioName = `rep_plan_${r.id}`;
                const planCards = [];

                [
                  { label: "Do Nothing (Baseline)", plan: dn, selectable: false },
                  { label: "Nearest Valve Shutoff", plan: nv, selectable: true, recommended: false },
                  { label: "AquaPilot Best Plan", plan: bp, selectable: true, recommended: true },
                ].forEach((item) => {
                  const box = document.createElement("div");
                  box.style.cssText = `background:#ffffff; border:2px solid ${item.recommended ? "#2563eb" : "#cbd5e1"}; border-radius:8px; padding:10px; font-size:12px; display:flex; flex-direction:column; gap:4px;`;
                  const topRow = document.createElement("div");
                  topRow.style.cssText = "display:flex; align-items:center; gap:6px; font-weight:700;";
                  if (item.selectable) {
                    const rad = document.createElement("input");
                    rad.type = "radio";
                    rad.name = radioName;
                    rad.checked = !!item.recommended;
                    rad.addEventListener("change", () => {
                      if (rad.checked) {
                        chosenPlan = item.plan;
                        planCards.forEach((pc) => { pc.box.style.borderColor = pc.plan === chosenPlan ? "#2563eb" : "#cbd5e1"; });
                      }
                    });
                    topRow.appendChild(rad);
                    planCards.push({ box, plan: item.plan });
                  }
                  const lblSpan = document.createElement("span");
                  lblSpan.textContent = item.label + (item.recommended ? " ⭐" : "");
                  topRow.appendChild(lblSpan);
                  box.appendChild(topRow);

                  const addLine = (txt) => {
                    const d = document.createElement("div");
                    d.textContent = txt;
                    box.appendChild(d);
                  };
                  const valvesList = Array.isArray(item.plan.valves_closed) ? item.plan.valves_closed : [];
                  addLine(`Valves: ${valvesList.length ? valvesList.join(", ") : "None"}`);
                  addLine(`Water Wasted: ~${Number(item.plan.water_wasted_lph || 0).toLocaleString()} L/hr`);
                  addLine(`Hospitals: ${item.plan.hospital_safe_bool ? "SAFE (>=15m)" : "COMPROMISED"}`);
                  addLine(`Homes Unsupplied: ${item.plan.homes_unsupplied ?? 0}`);
                  addLine(`Est. Cost: ₹${Number(item.plan.estimated_cost_inr_hr || 0).toLocaleString()}/hr`);
                  if (item.plan.why_explanation) addLine(item.plan.why_explanation);
                  grid.appendChild(box);
                });
                planPreviewBox.appendChild(grid);

                const approveBtn = document.createElement("button");
                approveBtn.type = "button";
                approveBtn.className = "btn btn-success btn-sm";
                approveBtn.textContent = "✅ Approve Plan & Create Incident";
                approveBtn.addEventListener("click", async () => {
                  approveBtn.disabled = true;
                  const valvesArr = Array.isArray(chosenPlan.valves_closed) ? chosenPlan.valves_closed : [];
                  await runCardAction(`/api/reports/${r.id}/verify`, {
                    pipe_id: pipeId,
                    approve_plan: true,
                    plan_type: chosenPlan.plan_type || "AquaPilot Best Plan",
                    valves_closed: valvesArr,
                    water_wasted_lps: Number(chosenPlan.water_wasted_lph || 0) / 3600.0,
                    homes_unsupplied: Number(chosenPlan.homes_unsupplied || 0),
                    min_pressure_m: Number(chosenPlan.min_pressure_m ?? 0.5),
                    why_explanation: chosenPlan.why_explanation || "Approved from Citizen Report Active Plan review.",
                  }, `Plan approved & incident created for ${r.id} (PLAN_APPROVED) — ready to assign Engineer!`);
                  approveBtn.disabled = false;
                });
                planPreviewBox.appendChild(approveBtn);
              } catch (err) {
                planPreviewBox.textContent = err.message || "Active plan preview unavailable.";
              } finally {
                planBtn.disabled = false;
                planBtn.textContent = "📋 View Active Plan";
              }
            });

            const verBtn = document.createElement("button");
            verBtn.type = "button";
            verBtn.className = "btn btn-secondary btn-sm";
            verBtn.textContent = "Verify & create incident";
            verBtn.addEventListener("click", async () => {
              verBtn.disabled = true;
              await runCardAction(`/api/reports/${r.id}/verify`, { pipe_id: pipeSel.value }, `Verified ${r.id} -> created SUSPECTED incident (Citizen report).`);
              verBtn.disabled = false;
            });
            actBar.appendChild(pipeSel);
            actBar.appendChild(planBtn);
            actBar.appendChild(verBtn);
            card.appendChild(planPreviewBox);

            if (openIncList.length > 0) {
              const incSel = document.createElement("select");
              incSel.className = "input-sm";
              openIncList.forEach((inc) => {
                const o = document.createElement("option");
                o.value = inc.id;
                o.textContent = `${inc.id} (${inc.suspected_pipe_id})`;
                incSel.appendChild(o);
              });
              const linkBtn = document.createElement("button");
              linkBtn.type = "button";
              linkBtn.className = "btn btn-secondary btn-sm";
              linkBtn.textContent = "Link to existing";
              linkBtn.addEventListener("click", () => runCardAction(`/api/reports/${r.id}/link`, { incident_id: incSel.value }, `Linked ${r.id} to ${incSel.value}.`));
              actBar.appendChild(incSel);
              actBar.appendChild(linkBtn);
            }

            const peerList = opState.reports.filter((p) => p.id !== r.id);
            if (peerList.length > 0) {
              const dupSel = document.createElement("select");
              dupSel.className = "input-sm";
              peerList.slice(0, 15).forEach((p) => {
                const o = document.createElement("option");
                o.value = p.id;
                o.textContent = `Dup of ${p.id}`;
                dupSel.appendChild(o);
              });
              const dupBtn = document.createElement("button");
              dupBtn.type = "button";
              dupBtn.className = "btn btn-secondary btn-sm";
              dupBtn.textContent = "Mark duplicate";
              dupBtn.addEventListener("click", () => runCardAction(`/api/reports/${r.id}/duplicate`, { original_report_id: dupSel.value }, `Marked ${r.id} duplicate of ${dupSel.value}.`));
              actBar.appendChild(dupSel);
              actBar.appendChild(dupBtn);
            }
          } else {
            const incSt = String(r.linked_incident.status || "").toUpperCase();
            if (incSt === "SUSPECTED") {
              const incPlanBtn = document.createElement("button");
              incPlanBtn.type = "button";
              incPlanBtn.className = "btn btn-primary btn-sm";
              incPlanBtn.textContent = "🔍 View Action Plan";
              incPlanBtn.addEventListener("click", () => {
                if (typeof window.viewIncidentActionPlan === "function") {
                  window.viewIncidentActionPlan(r.linked_incident.id, r.linked_incident.suspected_pipe_id, 0.035);
                }
              });
              const incApproveBtn = document.createElement("button");
              incApproveBtn.type = "button";
              incApproveBtn.className = "btn btn-success btn-sm";
              incApproveBtn.textContent = "✅ Approve Valve Plan";
              incApproveBtn.addEventListener("click", async () => {
                if (typeof window.approveIncidentPlan === "function") {
                  await window.approveIncidentPlan(r.linked_incident.id);
                  await refreshOperatorReports();
                }
              });
              actBar.appendChild(incPlanBtn);
              actBar.appendChild(incApproveBtn);
            } else if (incSt === "PLAN_APPROVED" || incSt === "DECLINED") {
              const assignBtn = document.createElement("button");
              assignBtn.type = "button";
              assignBtn.className = "btn btn-primary btn-sm";
              assignBtn.textContent = "👷 Assign Field Engineer";
              assignBtn.addEventListener("click", () => {
                if (typeof window.openAssignEngineerModal === "function") {
                  window.openAssignEngineerModal(r.linked_incident.id);
                }
              });
              actBar.appendChild(assignBtn);
            }
          }

          // Inline Reason / Question input + Reject & Ask buttons
          const msgInput = document.createElement("input");
          msgInput.type = "text";
          msgInput.className = "input-sm";
          msgInput.placeholder = "Note / reason for citizen...";
          msgInput.style.minWidth = "180px";

          const askBtn = document.createElement("button");
          askBtn.type = "button";
          askBtn.className = "btn btn-secondary btn-sm";
          askBtn.textContent = "Ask for more details";
          askBtn.addEventListener("click", () => {
            const msg = (msgInput.value || "").trim() || "Could you share the nearest house number or street corner?";
            runCardAction(`/api/reports/${r.id}/ask-info`, { message: msg }, `Requested more details on ${r.id}.`);
          });

          const rejBtn = document.createElement("button");
          rejBtn.type = "button";
          rejBtn.className = "btn btn-secondary btn-sm";
          rejBtn.textContent = "Reject / Not confirmed";
          rejBtn.addEventListener("click", () => {
            const reason = (msgInput.value || "").trim() || "Inspected — no active water fault found at location.";
            runCardAction(`/api/reports/${r.id}/reject`, { reason }, `Marked ${r.id} Not confirmed.`);
          });

          actBar.appendChild(msgInput);
          actBar.appendChild(askBtn);
          actBar.appendChild(rejBtn);
          card.appendChild(actBar);
        }

        listEl.appendChild(card);
      }
    }

    async function refreshOperatorReports() {
      try {
        const qs = new URLSearchParams();
        if (opState.statusFilter && opState.statusFilter !== "ALL") qs.set("status_filter", opState.statusFilter);
        if (opState.zoneFilter && opState.zoneFilter !== "ALL") qs.set("zone", opState.zoneFilter);

        const [repRes, cfgRes, incRes] = await Promise.all([
          apiFetch(`/api/reports?${qs.toString()}`),
          apiFetch("/api/reports/form-config"),
          apiFetch("/api/incidents"),
        ]);
        if (!repRes.ok) {
          const e = await repRes.json().catch(() => ({}));
          throw new Error(e.detail || "Unable to load citizen reports.");
        }
        const repData = await repRes.json();
        opState.reports = repData.reports || [];
        opState.newCount = repData.new_count || 0;

        if (cfgRes.ok) {
          const cfg = await cfgRes.json();
          opState.formConfig = cfg;
          const zFilter = document.getElementById("opRepZoneFilter");
          const callerZone = document.getElementById("opCallerZone");
          const callerIssue = document.getElementById("opCallerIssue");
          if (zFilter && zFilter.options.length <= 1) {
            (cfg.zones || []).forEach((z) => {
              const o = document.createElement("option");
              o.value = z;
              o.textContent = z;
              zFilter.appendChild(o);
            });
          }
          if (callerZone && callerZone.options.length === 0) {
            (cfg.zones || []).forEach((z) => {
              const o = document.createElement("option");
              o.value = z;
              o.textContent = z;
              callerZone.appendChild(o);
            });
          }
          if (callerIssue && callerIssue.options.length === 0) {
            (cfg.issue_types || []).forEach((it) => {
              const o = document.createElement("option");
              o.value = it;
              o.textContent = it;
              callerIssue.appendChild(o);
            });
          }
        }
        if (incRes.ok) {
          opState.openIncidents = await incRes.json();
        }
        renderOperatorReports();
      } catch (err) {
        setPanelNotice(err.message || "Citizen reports panel unavailable.", "err");
      }
    }

    document.getElementById("opRepStatusFilter")?.addEventListener("change", (e) => {
      opState.statusFilter = e.target.value;
      refreshOperatorReports();
    });
    document.getElementById("opRepZoneFilter")?.addEventListener("change", (e) => {
      opState.zoneFilter = e.target.value;
      refreshOperatorReports();
    });
    document.getElementById("opRepRefreshBtn")?.addEventListener("click", refreshOperatorReports);
    document.getElementById("opRepLogCallerToggleBtn")?.addEventListener("click", () => {
      document.getElementById("opCallerReportBox")?.classList.toggle("hidden");
    });
    document.getElementById("opCallerSubmitBtn")?.addEventListener("click", async () => {
      const landmark = (document.getElementById("opCallerLandmark")?.value || "").trim();
      if (!landmark) {
        setPanelNotice("Please enter a landmark for the caller report.", "err");
        return;
      }
      await runCardAction("/api/reports", {
        caller_name: (document.getElementById("opCallerName")?.value || "").trim(),
        issue_type: document.getElementById("opCallerIssue")?.value || "Burst pipe",
        zone: document.getElementById("opCallerZone")?.value || "",
        severity: document.getElementById("opCallerSev")?.value || "Medium",
        landmark,
        phone: (document.getElementById("opCallerPhone")?.value || "").trim(),
        description: (document.getElementById("opCallerDesc")?.value || "").trim(),
      }, "Caller report saved.");
      document.getElementById("opCallerLandmark").value = "";
      document.getElementById("opCallerDesc").value = "";
    });

    // Hook existing console WebSocket handler without editing app.js
    const origHandleHub = window.handleHubMessage;
    if (typeof origHandleHub === "function" && !origHandleHub._citizenReportsHooked) {
      window.handleHubMessage = function (msg) {
        origHandleHub(msg);
        if (!msg) return;
        if (msg.type === "report_created") {
          const p = msg.payload || {};
          setPanelNotice(`New citizen report: ${p.issue_type || "Issue"} in ${p.zone || ""} (${p.landmark || ""})`, "info");
          if (typeof window.showToast === "function") {
            window.showToast(`Citizen report: ${p.issue_type || ""} in ${p.zone || ""}`, "info");
          }
          playSoftReportChime();
          refreshOperatorReports();
        } else if (msg.type === "report_updated" || msg.type === "report_resolved") {
          refreshOperatorReports();
        } else if (msg.type === "network_changed") {
          refreshOperatorReports();
        }
      };
      window.handleHubMessage._citizenReportsHooked = true;
    }

    // Sync Citizen Reports whenever Incidents Queue refreshes (e.g. after Engineer dispatch or Admin closure)
    const origLoadInc = window.loadIncidentsQueue;
    if (typeof origLoadInc === "function" && !origLoadInc._citizenReportsSynced) {
      window.loadIncidentsQueue = async function (...args) {
        const res = await origLoadInc.apply(this, args);
        if (!opState._skipNextQueueSync) {
          refreshOperatorReports();
        }
        return res;
      };
      window.loadIncidentsQueue._citizenReportsSynced = true;
    }

    refreshOperatorReports();
  }

  if (!isViewerPortal && opPanelHost) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", initOperatorReportsPanel);
    } else {
      initOperatorReportsPanel();
    }
  }
})();
