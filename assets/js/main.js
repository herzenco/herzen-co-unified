const PRIVACY_PREFERENCES_KEY = "herzen_privacy_preferences";
const GOOGLE_TAG_MANAGER_ID = "GTM-K9SZRQ94";
const GOOGLE_ADS_ID = "AW-11011556680";

const safeSessionStorage = {
  get(key) {
    try {
      return window.sessionStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      window.sessionStorage.setItem(key, value);
    } catch {
      // Attribution remains available for the current page when storage is unavailable.
    }
  },
};

const loadScript = (src, attributes = {}) =>
  new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded === "true") resolve(existing);
      else existing.addEventListener("load", () => resolve(existing), { once: true });
      return;
    }

    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    Object.entries(attributes).forEach(([key, value]) => {
      script.dataset[key] = value;
    });
    script.addEventListener("load", () => {
      script.dataset.loaded = "true";
      resolve(script);
    }, { once: true });
    script.addEventListener("error", reject, { once: true });
    document.head.appendChild(script);
  });

const loadVercelAnalytics = () => {
  window.va = window.va || function () {
    (window.vaq = window.vaq || []).push(arguments);
  };

  return loadScript("/_vercel/insights/script.js", {
    sdkn: "@vercel/analytics",
    sdkv: "2.0.1",
  }).catch(() => {
    console.log(
      "[Vercel Web Analytics] Failed to load script. Enable Web Analytics for the project and redeploy."
    );
  });
};

const loadGoogleTracking = async () => {
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
  await Promise.all([
    loadScript(`https://www.googletagmanager.com/gtm.js?id=${GOOGLE_TAG_MANAGER_ID}`),
    loadScript(`https://www.googletagmanager.com/gtag/js?id=${GOOGLE_ADS_ID}`),
  ]);
  window.gtag = window.gtag || function () {
    window.dataLayer.push(arguments);
  };
  window.gtag("js", new Date());
  window.gtag("config", GOOGLE_ADS_ID);
};

let pageTrackingStarted = false;
let activeSeconds = 0;
let engagementSent = false;

const sharedMetricEvents = new Set(["page_viewed", "page_engagement_completed", "lead_cta_clicked", "inquiry_submitted"]);
let sharedPageviewSent = false;
const trackSharedMetric = (event, properties = {}) => {
  if (!sharedMetricEvents.has(event) || !readPrivacyPreferences()?.analytics) return;
  if (event === "page_viewed" && sharedPageviewSent) return;
  if (event === "page_viewed") sharedPageviewSent = true;
  const payload = { eventId: crypto.randomUUID(), event, pagePath: window.location.pathname,
    ...(event === "page_engagement_completed" ? { activeSeconds: Math.min(86400, Math.max(0, Math.round(properties.active_seconds || 0))) } : {}) };
  const body = JSON.stringify(payload);
  if (navigator.sendBeacon?.("/api/metrics", new Blob([body], { type: "application/json" }))) return;
  void fetch("/api/metrics", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => {});
};

const recordActiveTime = () => {
  if (document.visibilityState !== "visible" || !document.hasFocus()) return;
  activeSeconds += 1;
};

const sendEngagement = () => {
  if (engagementSent || activeSeconds < 1) return;
  engagementSent = true;
  trackSharedMetric("page_engagement_completed", { active_seconds: activeSeconds });
};

const startPageTracking = () => {
  if (pageTrackingStarted) return;
  pageTrackingStarted = true;
  trackSharedMetric("page_viewed");
  window.addEventListener("pagehide", sendEngagement);
  window.setInterval(recordActiveTime, 1000);
};

const readPrivacyPreferences = () => {
  try {
    const stored = JSON.parse(window.localStorage.getItem(PRIVACY_PREFERENCES_KEY));
    if (typeof stored?.analytics === "boolean" && typeof stored?.advertising === "boolean") {
      return stored;
    }
  } catch {
    // Treat missing or malformed preferences as no consent.
  }
  return null;
};

const activateConsentedServices = (preferences) => {
  if (preferences.analytics) {
    startPageTracking();
    loadVercelAnalytics();
  }
  if (preferences.advertising) {
    loadGoogleTracking().catch(() => console.warn("[Google] Failed to load consented tags."));
  }
};

const createPrivacyControls = () => {
  const existingPreferences = readPrivacyPreferences();
  const panel = document.createElement("section");
  panel.className = "privacy-panel";
  panel.hidden = Boolean(existingPreferences);
  panel.setAttribute("aria-label", "Privacy choices");
  panel.innerHTML = `
    <div class="privacy-panel__summary">
      <strong>Your privacy choices</strong>
      <p>We use optional analytics to improve the site and optional advertising tools to measure campaigns. You can accept, reject, or choose by category.</p>
      <p><a href="/privacy-policy/">Privacy Policy</a></p>
    </div>
    <div class="privacy-panel__categories" hidden>
      <label><input type="checkbox" checked disabled> Strictly necessary <span>Required for security and saving your choice.</span></label>
      <label><input type="checkbox" data-privacy-analytics> Analytics <span>First-party metrics and Vercel Web Analytics.</span></label>
      <label><input type="checkbox" data-privacy-advertising> Advertising <span>Google Tag Manager and Google Ads.</span></label>
    </div>
    <div class="privacy-panel__actions">
      <button type="button" class="button secondary" data-privacy-reject>Reject non-essential</button>
      <button type="button" class="button secondary" data-privacy-customize>Customize</button>
      <button type="button" class="button" data-privacy-accept>Accept all</button>
      <button type="button" class="button" data-privacy-save hidden>Save choices</button>
    </div>`;
  document.body.appendChild(panel);

  const categories = panel.querySelector(".privacy-panel__categories");
  const customizeButton = panel.querySelector("[data-privacy-customize]");
  const saveButton = panel.querySelector("[data-privacy-save]");
  const analyticsInput = panel.querySelector("[data-privacy-analytics]");
  const advertisingInput = panel.querySelector("[data-privacy-advertising]");

  const savePreferences = (preferences) => {
    const hadPreferences = Boolean(readPrivacyPreferences());
    window.localStorage.setItem(PRIVACY_PREFERENCES_KEY, JSON.stringify({
      ...preferences,
      updated_at: new Date().toISOString(),
    }));
    panel.hidden = true;
    if (hadPreferences) window.location.reload();
    else activateConsentedServices(preferences);
  };

  panel.querySelector("[data-privacy-accept]").addEventListener("click", () => {
    savePreferences({ analytics: true, advertising: true });
  });
  panel.querySelector("[data-privacy-reject]").addEventListener("click", () => {
    savePreferences({ analytics: false, advertising: false });
  });
  customizeButton.addEventListener("click", () => {
    categories.hidden = false;
    customizeButton.hidden = true;
    saveButton.hidden = false;
    analyticsInput.focus();
  });
  saveButton.addEventListener("click", () => {
    savePreferences({ analytics: analyticsInput.checked, advertising: advertisingInput.checked });
  });

  document.querySelectorAll("[data-privacy-choices]").forEach((button) => {
    button.addEventListener("click", () => {
      const preferences = readPrivacyPreferences() || { analytics: false, advertising: false };
      analyticsInput.checked = preferences.analytics;
      advertisingInput.checked = preferences.advertising;
      categories.hidden = false;
      customizeButton.hidden = true;
      saveButton.hidden = false;
      panel.hidden = false;
      analyticsInput.focus();
    });
  });

  if (existingPreferences) activateConsentedServices(existingPreferences);
};

createPrivacyControls();

const navToggle = document.querySelector("[data-nav-toggle]");
const navLinks = document.querySelector("[data-nav-links]");

if (navToggle && navLinks) {
  const setMenuOpen = (isOpen) => {
    navLinks.setAttribute("data-open", String(isOpen));
    navToggle.setAttribute("aria-expanded", String(isOpen));
    navToggle.setAttribute("aria-label", isOpen ? "Close menu" : "Menu");
    document.body.classList.toggle("menu-open", isOpen);
  };

  navToggle.addEventListener("click", () => {
    const isOpening = navLinks.getAttribute("data-open") !== "true";
    setMenuOpen(isOpening);
  });

  navLinks.addEventListener("click", (event) => {
    if (event.target.closest("a")) setMenuOpen(false);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && navLinks.getAttribute("data-open") === "true") {
      setMenuOpen(false);
      navToggle.focus();
    }
  });

  window.addEventListener("resize", () => {
    if (window.innerWidth > 920) setMenuOpen(false);
  });
}

const contactForm = document.querySelector("[data-contact-form]");

if (contactForm) {
  let submitting = false;
  const submitButton = contactForm.querySelector('button[type="submit"]');
  const formStatus = contactForm.querySelector("[data-form-status]");
  const submitLabel = submitButton?.dataset.submitLabel || submitButton?.textContent || "Send inquiry";

  if (!safeSessionStorage.get("herzen_landing_page")) {
    safeSessionStorage.set("herzen_landing_page", `${window.location.pathname}${window.location.search}`.slice(0, 300));
  }

  const getInquiryAttribution = () => {
    const attribution = {};
    const query = new URLSearchParams(window.location.search);
    ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"].forEach((key) => {
      const value = query.get(key);
      if (value) attribution[key] = value.slice(0, 200);
    });
    const landingPage = safeSessionStorage.get("herzen_landing_page");
    if (landingPage) attribution.landing_page = landingPage;
    try {
      if (document.referrer) {
        const referrer = new URL(document.referrer);
        attribution.referrer = `${referrer.origin}${referrer.pathname}`.slice(0, 500);
      }
    } catch {
      // Ignore malformed referrers.
    }
    return attribution;
  };

  const setFormState = (message, state = "") => {
    if (formStatus) {
      formStatus.textContent = message;
      formStatus.dataset.state = state;
    }
    if (submitButton) {
      submitButton.disabled = submitting;
      submitButton.textContent = submitting ? "Sending…" : submitLabel;
    }
  };

  contactForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitting || !contactForm.reportValidity()) return;
    submitting = true;
    setFormState("Sending your inquiry…", "pending");

    const data = new FormData(contactForm);
    const service = String(data.get("service") || "Not sure yet").trim();
    const payload = {
      name: String(data.get("name") || "").trim(),
      company: String(data.get("company") || "").trim(),
      email: String(data.get("email") || "").trim(),
      phone: String(data.get("phone") || "").trim(),
      service,
      message: String(data.get("message") || "").trim(),
      website: String(data.get("website") || "").trim(),
      pagePath: window.location.pathname,
      attribution: getInquiryAttribution(),
    };

    try {
      const response = await fetch("/api/inquiry", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error("inquiry_submission_failed");

      window.va?.("event", {
        name: "Lead Form Submitted",
        data: { path: window.location.pathname },
      });
      trackSharedMetric("inquiry_submitted");
      contactForm.reset();
      setFormState("Thank you. Your inquiry has been sent, and we’ll be in touch soon.", "success");
    } catch {
      setFormState("We couldn’t send your inquiry. Please try again in a moment.", "error");
    } finally {
      submitting = false;
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = submitLabel;
      }
    }
  });
}

document.querySelectorAll('a[href="/contact/"], a[href^="https://calendly.com/herzenco/"]').forEach((link) => {
  link.addEventListener("click", () => {
    window.va?.("event", {
      name: "Lead CTA Clicked",
      data: {
        label: link.textContent.trim(),
        path: window.location.pathname,
      },
    });
    trackSharedMetric("lead_cta_clicked");
  });
});
