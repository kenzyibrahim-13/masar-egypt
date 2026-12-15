# Masar Egypt (مسار مصر) — Smart Public Transit & Digital Ticketing Platform

**Masar Egypt (`مسار مصر`)** is a smart public transit and digital ticketing web application designed for Egypt's modern transport network — unifying **Cairo Metro Line 3 (`مترو الأنفاق`)**, **Electric Train / LRT (`القطار الكهربائي`)**, and **New Cairo Public Bus (`الأتوبيس`)** into a single seamless experience with station-based tiered pricing, a digital **Masar Card** wallet, QR ticket verification, and separated **Passenger**, **Driver**, and **Admin** portals.

---

## 🌐 Live Published Website

Access and test the live application directly in your browser (no terminal or local installation required):

👉 **[https://kenzyibrahim-13.github.io/masar-egypt/](https://kenzyibrahim-13.github.io/masar-egypt/)**
   **[https://masar-egypt-vk8t2a.flutterflow.app/](https://masar-egypt-vk8t2a.flutterflow.app/))**

---

## 📄 Project Documentation

- [**Full Project Report / Documentation (PDF)**](assets/Masar_Misr_Project_Documentation.pdf)
- **Technical Documentation (Low-Code & No-Code / Softr):** **[docs/PROJECT_DOCUMENTATION.md](docs/PROJECT_DOCUMENTATION.md)**
- **Presentation Slides:** `[Add Presentation Link Here](#)`

---

## 🎥 Demo Video

> _Embed or link the project walkthrough / demo video below:_

- **Watch the Demo Video:** `[Add Demo Video Link Here (YouTube / Google Drive)](#)`

<!-- Optional thumbnail preview once available:
[![Masar Egypt Demo Video](path/to/video-thumbnail.png)](https://your-demo-video-link)
-->

---

## 🖼️ Project Infographic

![Masar Egypt — DEPI Low-Code / No-Code Roadmap Infographic](assets/infographic.png)

---

## ✨ Key Features

### 1. Multi-Modal Transit & Station-Count Tiered Pricing
- **Cairo Metro Line 3 (`مترو الأنفاق` — 34 Stations):**
  - `1–9` stations: **8.00 EGP** | `10–16` stations: **10.00 EGP** | `17–23` stations: **15.00 EGP** | `24+` stations: **20.00 EGP**
- **Electric Train / LRT (`القطار الكهربائي` — 14 Stations):**
  - `1–3` stations: **10.00 EGP** | `4–7` stations: **15.00 EGP** | `8+` stations: **20.00 EGP**
- **New Cairo Public Bus (`الأتوبيس` — 11 Stations):**
  - `1–4` stations: **10.00 EGP** | `5–8` stations: **15.00 EGP** | `9+` stations: **20.00 EGP**

### 2. Role-Separated Portals
- **Passenger Portal:**
  - Browse live scheduled & in-transit trips, calculate exact station-to-station fares, and book single or multi-passenger tickets.
  - **Bus QR Scan-to-Pay (`ادفع بال QR`):** Dedicated QR payment flow exclusively for public buses alongside manual trip selection.
  - **Digital Masar Card & Saved Bank Cards:** Top up wallet balance or pay directly via `Masar Card`, `Visa / Mastercard / Meeza`, `NFC`, or `Cash`.
  - **Live 15-Minute Ticket Countdown:** Automatic QR ticket generation (`#MSR-...`) with real-time countdown and automatic `Expired` status updates when time runs out, plus automated ticket confirmation emails.
- **Driver Portal:**
  - Claim available scheduled trips and update live trip status (**Start Trip → `InTransit`** / **End Trip → `Completed`**), syncing immediately to passengers.
  - **Passenger Ticket Search & Status Control:** Look up any ticket by ID (`#MSR-...`) to verify passenger & route details and update payment/ticket status (`Used`, `Paid & Active`, `Pending`, `Expired`, `Failed`) in real time.
- **Admin Portal:**
  - Schedule and publish new trips across routes, vehicles, capacities, and assigned drivers.
  - One-click **Database Export (`CSV` & `JSON`)** for the latest user and ticket registrations.

---

## 📁 Repository Structure

```text
masar-egypt/
├── index.html                    # Main application UI (Passenger, Driver & Admin screens)
├── app.js                        # Client-side state, live database sync, fare tiers & QR logic
├── server.js                     # Backend API & automated status synchronization service
├── assets/                       # Branding, splash artwork, UI avatars & DEPI infographic
├── docs/PROJECT_DOCUMENTATION.md # Full project documentation (Low-Code & No-Code / Softr)
├── n8n/workflows/                # Automated email OTP & ticket receipt workflow definitions
└── README.md                     # Project overview, live deployment link & media placeholders
```
