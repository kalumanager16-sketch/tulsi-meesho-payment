(() => {
  const UPI_OPTIONS = [
    {
      id: "gpay",
      label: "Google Pay",
      subtitle: "Instant UPI • Zero Fee",
      icon: "/assets/payment-logos/google-pay.svg",
      badge: "Popular",
    },
    {
      id: "phonepe",
      label: "PhonePe",
      subtitle: "UPI / Wallet / Bank",
      icon: "/assets/payment-logos/phonepe.png",
      badge: "Fastest",
    },
    {
      id: "paytm",
      label: "Paytm UPI",
      subtitle: "Paytm App / UPI Lite",
      icon: "/assets/payment-logos/paytm.png",
      badge: "",
    },
    {
      id: "bhim",
      label: "BHIM / Other UPI",
      subtitle: "Any UPI app on phone",
      icon: "/assets/payment-logos/bhim.svg",
      badge: "",
    },
  ];

  let selectedMode = "paytm"; // 'paytm' | 'gpay' | 'phonepe' | 'bhim' | 'cod'
  let qrExpanded = false;
  let awaitingConfirmation = false;
  let activeRef = "";
  let merchantConfig = {
    upiId: "paytm.s3h7ujp@pty",
    payeeName: "Meesho",
    transactionNote: "Meesho",
    payeeClass: "P2PM_OFFLINE",
  };
  let configPromise = null;
  let lastPath = "";

  function isIOSDevice() {
    const ua = navigator.userAgent || "";
    return (
      /iPad|iPhone|iPod/i.test(ua) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
    );
  }

  function isMetaInAppIOS() {
    const ua = navigator.userAgent || "";
    return isIOSDevice() && /FBAN|FBAV|Instagram|Threads/i.test(ua);
  }

  function parseCart() {
    try {
      const raw = JSON.parse(localStorage.getItem("nexshop_cart") || "[]");
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  }

  function parseAddress() {
    try {
      const raw = JSON.parse(sessionStorage.getItem("address") || "{}");
      return raw && typeof raw === "object" ? raw : {};
    } catch {
      return {};
    }
  }

  function parsePrice(value) {
    const num = parseFloat(String(value || "0").replace(/[₹,\s]/g, ""));
    return Number.isFinite(num) && num > 0 ? num : 0;
  }

  function getCartSummary() {
    const cart = parseCart();
    let total = 0;
    let count = 0;
    for (const item of cart) {
      const qty = Math.max(1, Number(item?.qty || 1));
      total += parsePrice(item?.sellPrice) * qty;
      count += qty;
    }
    return {
      cart,
      count,
      amount: Number(total.toFixed(2)),
    };
  }

  async function fetchMerchantConfig() {
    if (merchantConfig) return merchantConfig;
    if (!configPromise) {
      configPromise = fetch("/api/create-order", { method: "GET", cache: "no-store" })
        .then(async (res) => {
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data?.upiId) {
            throw new Error(data?.error || "Payment service configuration unavailable.");
          }
          merchantConfig = data;
          return merchantConfig;
        })
        .catch((err) => {
          configPromise = null;
          throw err;
        });
    }
    return configPromise;
  }

  function standardUpiQuery({ upiId, payeeName, amount, transactionNote, tr }) {
    const parts = [
      `pa=${upiId}`,
      `pn=${encodeURIComponent(payeeName)}`,
      `am=${Number(amount).toFixed(2)}`,
      "cu=INR",
      `tn=${encodeURIComponent(transactionNote || "Online Shopping")}`,
    ];
    if (tr) {
      parts.push(`tr=${encodeURIComponent(tr)}`);
    }
    return parts.join("&");
  }

  function encodeBase64Utf8(str) {
    return btoa(unescape(encodeURIComponent(str)));
  }

  function buildPhonePeNativeUri({ vpa, name, amount }) {
    const paise = Math.round((parseFloat(amount) || 0) * 100);
    const displayName = String(name || "Online Shopping").trim();

    const payload = {
      p2pPaymentCheckoutParams: {
        checkoutType: "COLLECT",
        initialAmount: paise,
        note: {
          type: "text",
          message: `Paying ${displayName}`,
        },
        supportedInstruments: -1,
      },
      contact: {
        type: "EXTERNAL_MERCHANT",
        name: displayName,
        vpa: String(vpa || "").trim(),
      },
    };

    const encoded = encodeBase64Utf8(JSON.stringify(payload));
    return `phonepe://native?data=${encodeURIComponent(encoded)}&id=p2ppayment`;
  }

  function buildPaytmCashWalletUri({ vpa, name, amount, note }) {
    return (
      `paytmmp://cash_wallet?pa=${encodeURIComponent(vpa)}` +
      `&pn=${encodeURIComponent(name || "Online Shopping")}` +
      `&am=${Number(amount).toFixed(2)}` +
      `&tr=&mc=8999&cu=INR` +
      `&tn=${encodeURIComponent(note || "Online Shopping")}` +
      `&featuretype=money_transfer`
    );
  }

  function buildClientPaymentUrl(method, amount, config, tr) {
    const query = standardUpiQuery({
      upiId: config.upiId,
      payeeName: config.payeeName,
      amount,
      transactionNote: config.transactionNote,
      tr,
    });

    // iOS: verified PhonePe / Paytm URL schemes
    if (isIOSDevice()) {
      const iosQuery = standardUpiQuery({
        upiId: config.upiId,
        payeeName: config.payeeName,
        amount,
        transactionNote: config.transactionNote,
        tr: "",
      });
      if (method === "paytm") {
        return `paytmmp://pay?${iosQuery}`;
      }
      return `phonepe:upi://pay?${iosQuery}`;
    }

    // Android: targeted package intents for PhonePe, GPay, Paytm, BHIM
    if (method === "phonepe") {
      return `intent://pay?${query}#Intent;scheme=upi;package=com.phonepe.app;end`;
    }
    if (method === "gpay") {
      return `intent://pay?${query}#Intent;scheme=upi;package=com.google.android.apps.nbu.paisa.user;end`;
    }
    if (method === "paytm") {
      return `intent://pay?${query}#Intent;scheme=upi;package=net.one97.paytm;end`;
    }
    if (method === "bhim") {
      return `intent://pay?${query}#Intent;scheme=upi;package=in.org.npci.upiapp;end`;
    }

    return `intent://pay?${query}#Intent;scheme=upi;end`;
  }

  function launchDeepLinkSync(url) {
    try {
      const a = document.createElement("a");
      a.href = url;
      a.target = "_top";
      a.rel = "noopener noreferrer";
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        try {
          if (a.parentNode) a.parentNode.removeChild(a);
        } catch {}
      }, 500);
    } catch {
      try {
        window.location.href = url;
      } catch {
        window.location.assign(url);
      }
    }
    setTimeout(() => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        try {
          window.location.href = url;
        } catch (_) {}
      }
    }, 350);
  }

  function formatINR(num) {
    return (
      "₹" +
      Number(num || 0).toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    );
  }

  function showStatusError(container, msg) {
    const box = container.querySelector(".dupi-error-banner");
    if (!box) return;
    if (!msg) {
      box.hidden = true;
      box.textContent = "";
    } else {
      box.hidden = false;
      box.textContent = msg;
    }
  }

  async function submitOrderToApi(cart, customer, method) {
    const res = await fetch("/api/create-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      keepalive: true,
      body: JSON.stringify({
        items: cart.map((item) => ({ id: item.id, qty: item.qty })),
        customer,
        payment_method: method,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || "Unable to create order.");
    }
    return data;
  }

  function completeToSuccess(ref) {
    sessionStorage.setItem("upi_order_reference", ref || `ND${Date.now()}`);
    window.location.assign("/success.html");
  }

  function handlePrimarySubmit(container) {
    const { cart, amount } = getCartSummary();
    const customer = parseAddress();
    showStatusError(container, "");

    if (!cart.length || amount <= 0) {
      showStatusError(container, "Your cart is empty. Please add a product first.");
      return;
    }

    if (!/^\d{10}$/.test(String(customer.mobile || "").replace(/\D/g, ""))) {
      showStatusError(container, "Please fill a valid 10-digit mobile number on the Address step.");
      return;
    }

    const tr = `ND${Date.now()}`;
    activeRef = tr;

    // Prevent Instagram/Facebook iOS WKWebView error ("There was a problem while loading this website")
    if (isMetaInAppIOS()) {
      qrExpanded = true;
      renderCheckout(container);
      const qrSection = container.querySelector(".dupi-qr-section");
      if (qrSection) qrSection.scrollIntoView({ behavior: "smooth", block: "center" });
      showStatusError(
        container,
        "Instagram blocks auto-opening PhonePe on iPhone. Tap ⋯ (top right) → Open in Safari, or pay using the QR Code / UPI ID below."
      );
      return;
    }

    // Launch synchronously if config is prefetched (essential for iOS Safari)
    if (merchantConfig) {
      const paymentUrl = buildClientPaymentUrl(selectedMode, amount, merchantConfig, tr);
      if (paymentUrl === "phonepe://") {
        try {
          navigator?.clipboard?.writeText?.(merchantConfig.upiId);
        } catch {}
        qrExpanded = true;
      }
      sessionStorage.setItem("upi_payment_attempt", tr);
      sessionStorage.setItem("upi_order_reference", tr);
      launchDeepLinkSync(paymentUrl);
      awaitingConfirmation = true;
      renderCheckout(container);

      submitOrderToApi(cart, customer, selectedMode).catch((err) => {
        console.warn("Order log notice:", err);
      });
      return;
    }

    const btn = container.querySelector(".dupi-primary-btn");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Opening UPI App...";
    }

    submitOrderToApi(cart, customer, selectedMode)
      .then((res) => {
        if (!res?.payment_url) throw new Error("Unable to generate payment link.");
        activeRef = res.transaction_reference || tr;
        sessionStorage.setItem("upi_payment_attempt", activeRef);
        sessionStorage.setItem("upi_order_reference", activeRef);
        awaitingConfirmation = true;
        renderCheckout(container);
        launchDeepLinkSync(res.payment_url);
      })
      .catch((err) => {
        if (btn) {
          btn.disabled = false;
          btn.textContent = `Pay ${formatINR(amount)} Securely`;
        }
        showStatusError(container, err.message || "Unable to start UPI payment.");
      });
  }

  function renderQrMarkup(amount) {
    if (!qrExpanded) return "";
    if (!merchantConfig) {
      return `<div class="dupi-qr-box"><p class="dupi-qr-loading">Loading secure QR...</p></div>`;
    }
    const upiStr = `upi://pay?${standardUpiQuery({
      upiId: merchantConfig.upiId,
      payeeName: merchantConfig.payeeName,
      amount,
      transactionNote: merchantConfig.transactionNote,
    })}`;
    const qrSrc = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(upiStr)}`;

    return `
      <div class="dupi-qr-box">
        <div class="dupi-qr-frame">
          <img src="${qrSrc}" alt="Scan UPI QR to Pay ${formatINR(amount)}" width="200" height="200" />
        </div>
        <div class="dupi-qr-meta">
          <p class="dupi-qr-amount">Scan &amp; Pay <strong>${formatINR(amount)}</strong></p>
          <p class="dupi-qr-hint">Open PhonePe, GPay, Paytm or any UPI app and scan this QR code</p>
          <div class="dupi-vpa-row">
            <code class="dupi-vpa-code">${merchantConfig.upiId}</code>
            <button type="button" class="dupi-copy-btn" data-copy-vpa="1">Copy UPI ID</button>
          </div>
          <button type="button" class="dupi-qr-paid-btn" data-qr-paid="1">I've Paid via QR</button>
        </div>
      </div>
    `;
  }

  function renderCheckout(container) {
    const { cart, count, amount } = getCartSummary();

    const optionsHtml = UPI_OPTIONS.map((opt) => {
      const checked = selectedMode === opt.id;
      return `
        <button type="button" class="dupi-option ${checked ? "is-selected" : ""}" data-upi-method="${opt.id}">
          <span class="dupi-option-left">
            <span class="dupi-radio"><span class="dupi-radio-dot"></span></span>
            <span class="dupi-logo-wrap">
              <img src="${opt.icon}" alt="${opt.label}" loading="lazy" />
            </span>
            <span class="dupi-option-copy">
              <span class="dupi-option-title">
                ${opt.label}
                ${opt.badge ? `<span class="dupi-pill">${opt.badge}</span>` : ""}
              </span>
              <span class="dupi-option-sub">${opt.subtitle}</span>
            </span>
          </span>
          <span class="dupi-option-arrow">›</span>
        </button>
      `;
    }).join("");

    const confirmationHtml = awaitingConfirmation
      ? `
        <div class="dupi-confirm-card">
          <div class="dupi-confirm-title">Complete Your Payment Confirmation</div>
          <p class="dupi-confirm-desc">
            Once your UPI transfer of <strong>${formatINR(amount)}</strong> succeeds in PhonePe / Paytm / UPI app, tap Confirm Order below.
          </p>
          <div class="dupi-utr-row">
            <input type="text" class="dupi-utr-input" maxlength="12" inputmode="numeric" placeholder="Optional 12-digit UTR / Ref No." />
            <button type="button" class="dupi-confirm-btn" data-confirm-paid="1">Confirm Order</button>
          </div>
        </div>
      `
      : "";

    const iabNoticeHtml = isMetaInAppIOS()
      ? `
        <div class="dupi-iab-banner">
          <strong>Opened in Instagram / Facebook Browser on iPhone:</strong>
          Tap <strong>⋯</strong> (top right) → <strong>Open in Safari</strong> for 1-tap PhonePe, or scan/screenshot the QR Code or copy UPI ID below.
        </div>
      `
      : "";

    container.innerHTML = `
      <div class="dupi-summary-bar">
        <div>
          <div class="dupi-summary-label">${count} ${count === 1 ? "Item" : "Items"} • Instant Checkout</div>
          <div class="dupi-summary-amount">${formatINR(amount)}</div>
        </div>
        <span class="dupi-safe-badge">100% Secure</span>
      </div>

      ${iabNoticeHtml}
      <div class="dupi-error-banner" hidden></div>
      ${confirmationHtml}

      <section class="dupi-card">
        <div class="dupi-card-header">
          <div>
            <h2 class="dupi-card-title">Pay Online via UPI</h2>
            <p class="dupi-card-sub">Fastest dispatch &amp; instant confirmation</p>
          </div>
          <span class="dupi-rec-badge">RECOMMENDED</span>
        </div>

        <div class="dupi-options-list">
          ${optionsHtml}
        </div>

        <div class="dupi-qr-section">
          <button type="button" class="dupi-qr-toggle ${qrExpanded ? "is-open" : ""}" data-toggle-qr="1">
            <span>Scan &amp; Pay using QR Code</span>
            <span>${qrExpanded ? "▲" : "▼"}</span>
          </button>
          ${renderQrMarkup(amount)}
        </div>
      </section>

      <div class="dupi-sticky-bar">
        <div class="dupi-sticky-info">
          <span class="dupi-sticky-price">${formatINR(amount)}</span>
          <span class="dupi-sticky-sub">UPI Instant Pay</span>
        </div>
        <button type="button" class="dupi-primary-btn" ${!cart.length ? "disabled" : ""}>
          Pay ${formatINR(amount)}
        </button>
      </div>
    `;

    container.querySelectorAll("[data-upi-method]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedMode = btn.getAttribute("data-upi-method") || "gpay";
        renderCheckout(container);
      });
    });

    const qrToggle = container.querySelector("[data-toggle-qr]");
    if (qrToggle) {
      qrToggle.addEventListener("click", () => {
        qrExpanded = !qrExpanded;
        renderCheckout(container);
        if (qrExpanded && !merchantConfig) {
          fetchMerchantConfig()
            .then(() => renderCheckout(container))
            .catch((err) => showStatusError(container, err.message));
        }
      });
    }

    const copyBtn = container.querySelector("[data-copy-vpa]");
    if (copyBtn && merchantConfig?.upiId) {
      copyBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(merchantConfig.upiId);
          copyBtn.textContent = "Copied!";
          setTimeout(() => {
            copyBtn.textContent = "Copy UPI ID";
          }, 1800);
        } catch {
          copyBtn.textContent = merchantConfig.upiId;
        }
      });
    }

    const qrPaidBtn = container.querySelector("[data-qr-paid]");
    if (qrPaidBtn) {
      qrPaidBtn.addEventListener("click", () => {
        awaitingConfirmation = true;
        activeRef = activeRef || `QR${Date.now()}`;
        renderCheckout(container);
      });
    }

    const confirmBtn = container.querySelector("[data-confirm-paid]");
    if (confirmBtn) {
      confirmBtn.addEventListener("click", () => {
        const utrVal = (container.querySelector(".dupi-utr-input")?.value || "").trim();
        const finalRef = utrVal || activeRef || `ND${Date.now()}`;
        completeToSuccess(finalRef);
      });
    }

    const primaryBtn = container.querySelector(".dupi-primary-btn");
    if (primaryBtn) {
      primaryBtn.addEventListener("click", () => handlePrimarySubmit(container));
    }
  }

  function mountIfPaymentRoute() {
    const isPayment = location.pathname === "/payment";
    if (!isPayment) {
      awaitingConfirmation = false;
      qrExpanded = false;
      return;
    }

    const pmMain = document.querySelector(".pm-main");
    if (!pmMain) return;

    let container = pmMain.querySelector(".direct-upi-checkout");
    if (!container) {
      if (isMetaInAppIOS()) {
        qrExpanded = true;
      }
      container = document.createElement("div");
      container.className = "direct-upi-checkout";
      pmMain.appendChild(container);
      renderCheckout(container);

      fetchMerchantConfig()
        .then(() => {
          if (location.pathname === "/payment" && container.isConnected) {
            renderCheckout(container);
          }
        })
        .catch(() => {});
    }
  }

  function checkRouteChange() {
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      if (lastPath === "/payment") {
        fetchMerchantConfig().catch(() => {});
      }
    }
    mountIfPaymentRoute();
  }

  const origPushState = history.pushState;
  history.pushState = function (...args) {
    const out = origPushState.apply(this, args);
    setTimeout(checkRouteChange, 0);
    return out;
  };

  const origReplaceState = history.replaceState;
  history.replaceState = function (...args) {
    const out = origReplaceState.apply(this, args);
    setTimeout(checkRouteChange, 0);
    return out;
  };

  window.addEventListener("popstate", () => setTimeout(checkRouteChange, 0));

  const observer = new MutationObserver(() => mountIfPaymentRoute());
  observer.observe(document.body || document.documentElement, {
    childList: true,
    subtree: true,
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", checkRouteChange);
  } else {
    checkRouteChange();
  }
})();
