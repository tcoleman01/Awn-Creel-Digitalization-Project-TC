const path = require("path");

const express = require("express");
const dotenv = require("dotenv");
const nodemailer = require("nodemailer");
const Stripe = require("stripe");

dotenv.config();

const app = express();

const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
if (!stripeSecretKey) {
  console.warn("Missing STRIPE_SECRET_KEY. Checkout sessions will fail.");
}

const stripe = stripeSecretKey ? new Stripe(stripeSecretKey) : null;

const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;

const LICENSES = {
  standard: {
    name: "Standard License",
    amount: 3500,
    description: "Personal or small-batch use. Digital download included."
  },
  extended: {
    name: "Extended License",
    amount: 8500,
    description: "Boutique or studio projects with limited commercial runs."
  },
  commercial: {
    name: "Commercial License",
    amount: 15000,
    description: "Large-scale licensing with full commercial usage."
  }
};

app.use(express.static(path.join(__dirname, "src")));

app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.post("/create-checkout-session", async (req, res) => {
  if (!stripe) {
    return res.status(500).json({ error: "Stripe not configured." });
  }

  const { license } = req.body;
  const selected = LICENSES[license];

  if (!selected) {
    return res.status(400).json({ error: "Invalid license selection." });
  }

  try {
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      line_items: [
        {
          price_data: {
            currency: "usd",
            product_data: {
              name: selected.name,
              description: selected.description
            },
            unit_amount: selected.amount
          },
          quantity: 1
        }
      ],
      success_url: `${BASE_URL}/pages/success.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${BASE_URL}/pages/cancel.html`,
      metadata: {
        license
      }
    });

    res.json({ url: session.url });
  } catch (error) {
    console.error("Stripe session error:", error);
    res.status(500).json({ error: "Unable to create checkout session." });
  }
});

app.post("/webhook", express.raw({ type: "application/json" }), (req, res) => {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!stripe || !webhookSecret) {
    return res.status(400).send("Webhook not configured.");
  }

  const signature = req.headers["stripe-signature"];

  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, signature, webhookSecret);
  } catch (error) {
    console.error("Webhook signature error:", error.message);
    return res.status(400).send("Webhook signature verification failed.");
  }

  if (event.type === "checkout.session.completed") {
    const session = event.data.object;
    sendDownloadEmail(session).catch((error) => {
      console.error("Email delivery failed:", error);
    });
  }

  res.json({ received: true });
});

app.use(express.json());

async function sendDownloadEmail(session) {
  const smtpHost = process.env.SMTP_HOST;
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;
  const smtpPort = Number(process.env.SMTP_PORT || 587);
  const fromEmail = process.env.FROM_EMAIL || "no-reply@awlcreel.com";

  if (!smtpHost || !smtpUser || !smtpPass) {
    console.log("SMTP not configured. Skipping email send.");
    return;
  }

  const transporter = nodemailer.createTransport({
    host: smtpHost,
    port: smtpPort,
    secure: smtpPort === 465,
    auth: {
      user: smtpUser,
      pass: smtpPass
    }
  });

  const customerEmail = session.customer_details?.email;

  if (!customerEmail) {
    console.log("No customer email found in session.");
    return;
  }

  const licenseType = session.metadata?.license || "license";

  await transporter.sendMail({
    from: fromEmail,
    to: customerEmail,
    subject: "Your Awl Creel download and license details",
    text:
      `Thanks for your purchase!\n\n` +
      `License type: ${licenseType}.\n` +
      `Download instructions: Visit ${BASE_URL}/pages/success.html and enter your receipt email.\n` +
      `If you need help, reply to this email.`
  });
}

app.listen(PORT, () => {
  console.log(`Server running on ${PORT}`);
});
