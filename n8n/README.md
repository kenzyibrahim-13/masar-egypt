# n8n Gmail Automation Setup for Masar Egypt

This folder contains two ready-to-import **n8n** workflows using your **Gmail** account:

1. **`workflows/masar-auth-otp-gmail.json`** (`Send Masar Egypt Auth OTP Email`)
   - Webhook path: `POST /webhook/masar-auth-otp`
   - Sends a 6-digit verification code (OTP) to the user's Gmail on Sign Up (`signup_otp`), optional Login 2FA (`login_otp`), and a confirmation welcome email once verified (`welcome_verified`).
2. **`workflows/masar-ticket-registration-gmail.json`** (`Send Masar Egypt Ticket Registration Email`)
   - Webhook path: `POST /webhook/masar-ticket-email`
   - Sends an RTL Arabic confirmation email containing the ticket reference (`#MSR-...`), route, vehicle, total fare, payment status badge (`Paid` / `Pending`), expiry time, and embedded QR code whenever a ticket is registered or re-sent.

---

## 1. Run n8n Locally (or Open Your n8n Cloud Workspace)

In a separate terminal:

```bash
npx n8n@latest
```

Then open **http://localhost:5678** in your browser and finish creating your local owner account.

*(If you already use n8n Cloud or a self-hosted n8n URL, open that URL instead.)*

---

## 2. Import Both Workflows

1. In n8n, open **Workflows → Add workflow → ⋯ (top right) → Import from File...**
2. Import [`workflows/masar-auth-otp-gmail.json`](./workflows/masar-auth-otp-gmail.json).
3. Repeat and import [`workflows/masar-ticket-registration-gmail.json`](./workflows/masar-ticket-registration-gmail.json).

---

## 3. Connect Your Gmail Credential & Publish

In **each** of the two imported workflows:

1. Double-click the **Gmail** node (`Send Auth Email via Gmail` / `Send Ticket Receipt via Gmail`).
2. Under **Credential to connect with**, select your **Gmail OAuth2 (`gmailOAuth2`)** credential (or click **Create new credential** and complete Google OAuth sign-in).
3. Save the workflow and toggle **Publish / Active** ON (top right) so the production webhook URL is live.

---

## 4. Connect Webhook URLs to Masar Egypt

- **Local default:** If n8n runs at `http://localhost:5678` and both workflows are published, `server.js` already defaults to:
  - `http://localhost:5678/webhook/masar-auth-otp`
  - `http://localhost:5678/webhook/masar-ticket-email`
- **Custom / n8n Cloud URLs:** Either set `N8N_BASE_URL`, `N8N_AUTH_OTP_WEBHOOK_URL`, and `N8N_TICKET_EMAIL_WEBHOOK_URL` in `.env`, **or** log in as **Admin** inside the Masar Egypt app (`Admin1@example.com` / `Masar2026!`) and update + test both webhook URLs in **CARD 4: n8n Email Automation**.
