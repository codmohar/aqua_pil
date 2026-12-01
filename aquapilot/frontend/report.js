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

  // Only execute Citizen Portal logic when on report.html
  if (!document.getElementById("viewerReportPortal")) {
    return;
  }

  const portalState = {
    lang: localStorage.getItem("aquapilot_lang") || "en",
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

    await Promise.all([loadFormConfig(), loadMyReports()]);
  });
})();
