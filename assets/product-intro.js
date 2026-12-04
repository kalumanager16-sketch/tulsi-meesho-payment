(function () {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  var OVERLAY_ID = 'pm-product-intro';
  var dismissedPath = null;
  var lastRenderedKey = '';

  function isProductRoute() {
    var p = window.location.pathname || '/';
    return p === '/product' || p.indexOf('/product/') === 0;
  }

  function removeOverlay() {
    var existing = document.getElementById(OVERLAY_ID);
    if (existing) existing.remove();
    lastRenderedKey = '';
  }

  function getProductFromDom() {
    var titleEl = document.querySelector('.product-info-card .product-title');
    var priceEl = document.querySelector('.product-info-card .current-price');
    var imgEl =
      document.querySelector('.product-gallery img') ||
      document.querySelector('.product-page-main img');

    var title = titleEl ? (titleEl.textContent || '').trim() : '';
    var price = priceEl ? (priceEl.textContent || '').trim() : '';
    var img = imgEl ? imgEl.getAttribute('src') || imgEl.src || '' : '';

    if (!title || !price) return null;
    return { title: title, price: price, img: img };
  }

  function getCollectionTitle(title) {
    var lower = (title || '').toLowerCase();
    if (
      lower.indexOf('jacket') !== -1 ||
      lower.indexOf('blazer') !== -1 ||
      lower.indexOf('bomber') !== -1 ||
      lower.indexOf('coat') !== -1 ||
      lower.indexOf('windbreaker') !== -1
    ) {
      return 'Special Jacket Collection';
    }
    return 'Special Offer Collection';
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderOverlay() {
    var path = window.location.pathname || '/';
    if (!isProductRoute()) {
      dismissedPath = null;
      removeOverlay();
      return;
    }

    if (dismissedPath === path) {
      removeOverlay();
      return;
    }

    var info = getProductFromDom();
    if (!info) return;

    var key = path + '|' + info.title + '|' + info.price + '|' + info.img;
    if (key === lastRenderedKey && document.getElementById(OVERLAY_ID)) {
      return;
    }
    lastRenderedKey = key;

    var overlay = document.getElementById(OVERLAY_ID);
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = OVERLAY_ID;
      overlay.style.cssText = [
        'position:fixed',
        'inset:0',
        'z-index:99999',
        'overflow-y:auto',
        'background:#fdf8f6',
        'display:flex',
        'align-items:center',
        'justify-content:center',
        'padding:20px 16px',
        "font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif"
      ].join(';');
      document.body.appendChild(overlay);
    }

    var collectionTitle = getCollectionTitle(info.title);

    overlay.innerHTML =
      '<div style="width:100%;max-width:400px;background:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 12px 32px rgba(15,23,42,0.08);border:1px solid rgba(0,0,0,0.05);">' +
        '<div style="background:#581c87;color:#ffffff;text-align:center;padding:16px 18px;font-size:18px;font-weight:700;line-height:1.3;">' +
          escapeHtml(collectionTitle) +
        '</div>' +
        '<div style="background:#ff6600;color:#ffffff;text-align:center;padding:8px 12px;font-size:11px;font-weight:800;letter-spacing:0.04em;text-transform:uppercase;">' +
          '&#128293; SPECIAL OFFER - SHOP NOW &#128293;' +
        '</div>' +
        '<div style="padding:24px 24px 14px;display:flex;align-items:center;justify-content:center;background:#ffffff;">' +
          (info.img
            ? '<img src="' + escapeHtml(info.img) + '" alt="' + escapeHtml(info.title) + '" style="max-width:100%;max-height:280px;width:auto;height:auto;object-fit:contain;border-radius:8px;display:block;" />'
            : '') +
        '</div>' +
        '<div style="padding:4px 22px 20px;text-align:left;">' +
          '<h1 style="font-size:15.5px;font-weight:700;color:#111827;line-height:1.4;margin:0 0 8px 0;">' +
            escapeHtml(info.title) +
          '</h1>' +
          '<div style="display:flex;align-items:baseline;gap:10px;margin-bottom:16px;">' +
            '<span style="font-size:25px;font-weight:800;color:#111827;line-height:1.1;">' +
              escapeHtml(info.price) +
            '</span>' +
            '<span style="font-size:12.5px;font-weight:600;color:#15803d;">Special Offer</span>' +
          '</div>' +
          '<button type="button" id="pm-continue-shopping-btn" style="width:100%;background:#ff6600;color:#ffffff;border:none;border-radius:8px;padding:13px 16px;font-size:15px;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px;box-shadow:0 4px 12px rgba(255,102,0,0.25);">' +
            '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="21" r="1"></circle><circle cx="19" cy="21" r="1"></circle><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"></path></svg>' +
            '<span>Continue to Shopping</span>' +
          '</button>' +
          '<div style="margin-top:12px;text-align:center;font-size:11px;color:#6b7280;display:flex;align-items:center;justify-content:center;gap:5px;">' +
            '<span>&#128274;</span>' +
            '<span>Secure Shopping Experience</span>' +
          '</div>' +
        '</div>' +
      '</div>';

    var btn = document.getElementById('pm-continue-shopping-btn');
    if (btn) {
      btn.onclick = function () {
        dismissedPath = window.location.pathname || '/';
        removeOverlay();
        window.scrollTo(0, 0);
      };
    }
  }

  function scheduleCheck() {
    renderOverlay();
  }

  var origPush = history.pushState;
  history.pushState = function () {
    var ret = origPush.apply(this, arguments);
    setTimeout(scheduleCheck, 0);
    return ret;
  };

  var origReplace = history.replaceState;
  history.replaceState = function () {
    var ret = origReplace.apply(this, arguments);
    setTimeout(scheduleCheck, 0);
    return ret;
  };

  window.addEventListener('popstate', function () {
    setTimeout(scheduleCheck, 0);
  });

  function init() {
    scheduleCheck();
    var root = document.getElementById('root') || document.body;
    if (root && typeof MutationObserver !== 'undefined') {
      var observer = new MutationObserver(function () {
        scheduleCheck();
      });
      observer.observe(root, { childList: true, subtree: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
