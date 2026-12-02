const products = require("../products.json");

const PAYMENT_METHODS = new Set(["gpay", "phonepe", "paytm", "bhim", "whatsapp", "upi"]);

function parseMoney(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const normalized = value.replace(/[^\d.-]/g, "");
    if (!normalized || normalized === "." || normalized === "-") return 0;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function getPaymentConfig() {
  const upiId = String(process.env.DIRECT_UPI_ID || "paytm.s3h7ujp@pty").trim();
  const rawPayeeName = String(process.env.DIRECT_UPI_PAYEE_NAME || "Meesho Pvt Ltd").trim();
  const displayName = String(process.env.DIRECT_UPI_DISPLAY_NAME || "").trim();
  // Show storefront merchant brand ("Meesho Pvt Ltd") instead of personal bank holder names
  const payeeName = displayName || rawPayeeName || "Meesho Pvt Ltd";
  const transactionNote = String(process.env.DIRECT_UPI_TRANSACTION_NOTE || "Payment").trim();
  const payeeClass = String(process.env.DIRECT_UPI_PAYEE_CLASS || "P2PM_OFFLINE").trim();

  if (!upiId || !payeeName) throw new Error("Direct UPI is not configured yet.");
  if (!/^[\w.-]+@[\w.-]+$/.test(upiId)) throw new Error("Configured UPI ID is invalid.");

  return { upiId, payeeName, transactionNote, payeeClass };
}

function calculateOrder(cart) {
  if (!Array.isArray(cart) || !cart.length) throw new Error("Your cart is empty.");

  const quantities = new Map();
  for (const item of cart) {
    const id = Number(item?.id);
    const qty = Number(item?.qty);
    if (!Number.isInteger(id) || !Number.isInteger(qty) || qty < 1 || qty > 10) {
      throw new Error("Invalid cart.");
    }
    quantities.set(id, Math.min(10, (quantities.get(id) || 0) + qty));
  }

  let amount = 0;
  for (const [id, qty] of quantities) {
    const product = products.find((entry) => entry.id === id);
    if (!product) throw new Error("A cart item is unavailable.");
    amount += parseMoney(product.price) * qty;
  }

  if (!Number.isFinite(amount) || amount <= 0) throw new Error("Invalid order amount.");
  return Number(amount.toFixed(2));
}

function standardUpiQuery({ upiId, payeeName, amount, transactionNote, transactionReference }) {
  const parts = [
    `pa=${upiId}`,
    `pn=${encodeURIComponent(payeeName)}`,
    `am=${encodeURIComponent(amount.toFixed(2))}`,
    "cu=INR",
    `tn=${encodeURIComponent(transactionNote)}`,
  ];
  if (transactionReference) {
    parts.push(`tr=${encodeURIComponent(transactionReference)}`);
  }
  return parts.join("&");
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

  const base64Data = Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
  return `phonepe://native?data=${encodeURIComponent(base64Data)}&id=p2ppayment`;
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

function buildPaymentUrl({ method, amount, transactionReference, userAgent, config }) {
  const query = standardUpiQuery({
    upiId: config.upiId,
    payeeName: config.payeeName,
    amount,
    transactionNote: config.transactionNote,
    transactionReference,
  });

  const isIOS = /iPad|iPhone|iPod/i.test(userAgent || "");

  // On iPhone/iOS: route all UPI taps cleanly via verified PhonePe iOS scheme (no tr=, mc=, mode=, sign=)
  if (isIOS) {
    const cleanNote =
      !config.transactionNote || /^Order\b/i.test(config.transactionNote)
        ? config.payeeName
        : config.transactionNote;
    const iosQuery = standardUpiQuery({
      upiId: config.upiId,
      payeeName: config.payeeName,
      amount,
      transactionNote: cleanNote,
      transactionReference: "",
    });
    return `phonepe:upi://pay?${iosQuery}`;
  }

  // Paytm routing on Android
  if (method === "paytm") {
    const cleanVpa = String(config.upiId || "").trim().toLowerCase();
    const isPaytmVpa = cleanVpa.endsWith("@pty") || cleanVpa.endsWith("@paytm") || cleanVpa.startsWith("paytm.");
    if (config.payeeClass === "P2M_ONLINE" || isPaytmVpa) {
      return `intent://pay?${query}#Intent;scheme=upi;package=net.one97.paytm;end`;
    }
    return buildPaytmCashWalletUri({
      vpa: config.upiId,
      name: config.payeeName,
      amount,
      note: config.transactionNote,
    });
  }

  // Android routing (PhonePe + GPay both route via PhonePe)
  if (method === "phonepe" || method === "gpay") {
    if (config.payeeClass === "P2M_ONLINE") {
      return `intent://pay?${query}#Intent;scheme=phonepe;package=com.phonepe.app;end`;
    }
    return buildPhonePeNativeUri({
      vpa: config.upiId,
      name: config.payeeName,
      amount,
    });
  }

  if (method === "bhim") {
    return `intent://pay?${query}#Intent;scheme=upi;package=in.org.npci.upiapp;end`;
  }

  if (method === "whatsapp") {
    return `whatsapp://pay?${query}`;
  }

  return `upi://pay?${query}`;
}

async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method === "GET") {
    try {
      const config = getPaymentConfig();
      return res.status(200).json({
        upiId: config.upiId,
        payeeName: config.payeeName,
        transactionNote: config.transactionNote,
        payeeClass: config.payeeClass,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Payment configuration unavailable.";
      return res.status(500).json({ error: message });
    }
  }

  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed." });

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    const amount = calculateOrder(body?.items);
    const customerPhone = String(body?.customer?.mobile || "").replace(/\D/g, "");
    if (!/^\d{10}$/.test(customerPhone)) {
      return res.status(400).json({ error: "Please enter a valid 10-digit mobile number." });
    }

    const method = String(body?.payment_method || "phonepe").toLowerCase();
    if (!PAYMENT_METHODS.has(method)) return res.status(400).json({ error: "Invalid payment method." });

    const transactionReference = `ND${Date.now()}`;
    const config = getPaymentConfig();
    const paymentUrl = buildPaymentUrl({
      method,
      amount,
      transactionReference,
      userAgent: String(req.headers["user-agent"] || ""),
      config,
    });

    return res.status(200).json({
      order_id: transactionReference,
      transaction_reference: transactionReference,
      amount,
      status: "PAYMENT_APP_OPENED",
      payment_method: method,
      payment_url: paymentUrl,
      payment_link: paymentUrl,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Payment service is temporarily unavailable.";
    const clientError = ["Your cart is empty.", "Invalid cart.", "A cart item is unavailable.", "Invalid order amount."].includes(message);
    if (!clientError) console.error("Direct UPI error", error);
    return res.status(clientError ? 400 : 500).json({ error: message });
  }
}

module.exports = handler;
module.exports.buildPaymentUrl = buildPaymentUrl;
module.exports.buildPhonePeNativeUri = buildPhonePeNativeUri;
module.exports.buildPaytmCashWalletUri = buildPaytmCashWalletUri;
module.exports.getPaymentConfig = getPaymentConfig;
module.exports.calculateOrder = calculateOrder;
