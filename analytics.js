(() => {
  // Replace this placeholder with the GA4 Measurement ID from the organisation's Analytics property.
  const GA_MEASUREMENT_ID = 'G-REPLACE-WITH-YOUR-ID';
  if (!/^G-[A-Z0-9]+$/.test(GA_MEASUREMENT_ID) || GA_MEASUREMENT_ID.includes('REPLACE')) return;

  const STORAGE_KEY = 'tcs-analytics-consent';
  const updateConsent = value => {
    if (typeof window.gtag === 'function') {
      window.gtag('consent', 'update', { analytics_storage: value });
    }
    if (value === 'denied') {
      document.cookie.split(';').forEach(cookie => {
        const name = cookie.split('=')[0].trim();
        if (name === '_ga' || name.startsWith('_ga_')) {
          document.cookie = name + '=; Max-Age=0; path=/; SameSite=Lax';
        }
      });
    }
  };

  const loadAnalytics = () => {
    if (window.__tcsAnalyticsLoaded) {
      updateConsent('granted');
      return;
    }
    window.__tcsAnalyticsLoaded = true;
    window.dataLayer = window.dataLayer || [];
    function gtag(){window.dataLayer.push(arguments);}
    window.gtag = gtag;
    gtag('consent', 'default', {
      analytics_storage: 'denied',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied'
    });
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(GA_MEASUREMENT_ID);
    document.head.appendChild(script);
    gtag('js', new Date());
    gtag('config', GA_MEASUREMENT_ID, { anonymize_ip: true });
    updateConsent('granted');
  };

  const showBanner = () => {
    if (document.getElementById('tcs-analytics-banner')) return;
    const banner = document.createElement('aside');
    banner.id = 'tcs-analytics-banner';
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-label', 'Analytics preferences');
    banner.style.cssText = 'position:fixed;z-index:9999;left:16px;right:16px;bottom:16px;max-width:760px;margin:auto;padding:18px;background:#111;border:1px solid #444;color:#fff;box-shadow:0 8px 40px #000;font:13px/1.6 Arial,sans-serif;display:flex;gap:18px;align-items:center;justify-content:space-between;flex-wrap:wrap';
    const copy = document.createElement('p');
    copy.style.cssText = 'margin:0;flex:1 1 300px;color:#ddd';
    copy.innerHTML = 'We use Google Analytics to understand website traffic. Analytics stays off unless you accept. <a href="/privacy-policy.html" style="color:#ff7777">Privacy Policy</a>';
    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap';
    const makeButton = (label, accepted) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.style.cssText = 'padding:10px 14px;border:1px solid ' + (accepted ? '#ed2929' : '#555') + ';background:' + (accepted ? '#ed2929' : 'transparent') + ';color:#fff;cursor:pointer;font:700 11px Arial,sans-serif';
      button.addEventListener('click', () => {
        try { localStorage.setItem(STORAGE_KEY, accepted ? 'accepted' : 'rejected'); } catch {}
        banner.remove();
        if (accepted) loadAnalytics();
        else updateConsent('denied');
      });
      return button;
    };
    actions.append(makeButton('ACCEPT ANALYTICS', true), makeButton('DECLINE', false));
    banner.append(copy, actions);
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => document.body.appendChild(banner), { once: true });
    } else {
      document.body.appendChild(banner);
    }
  };

  let savedConsent = null;
  try { savedConsent = localStorage.getItem(STORAGE_KEY); } catch {}
  if (savedConsent === 'accepted') loadAnalytics();
  else if (savedConsent !== 'rejected') showBanner();

  document.addEventListener('click', event => {
    const trigger = event.target.closest('[data-analytics-preferences]');
    if (!trigger) return;
    event.preventDefault();
    try { localStorage.removeItem(STORAGE_KEY); } catch {}
    updateConsent('denied');
    showBanner();
  });
})();
