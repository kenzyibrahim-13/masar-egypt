# Masar Egypt (مسار مصر) — Project Documentation

**Smart Public Transit & Digital Ticketing Platform**
DEPI — Digital Egypt Pioneers Initiative · Track: **Low-Code / No-Code**

| | |
|---|---|
| **Low-Code version (live)** | https://kenzyibrahim-13.github.io/masar-egypt/ |
| **No-Code version (Softr)** | `[Add Softr app link here]` |
| **Source code** | https://github.com/kenzyibrahim-13/masar-egypt |

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Problem Statement](#2-problem-statement)
3. [Proposed Solution](#3-proposed-solution)
4. [Target Users & Roles](#4-target-users--roles)
5. [Business Rules](#5-business-rules)
6. [Database Design](#6-database-design)
7. [Part A — Low-Code Version](#7-part-a--low-code-version)
8. [Part B — No-Code Version (Softr)](#8-part-b--no-code-version-softr)
9. [Low-Code vs No-Code Comparison](#9-low-code-vs-no-code-comparison)
10. [User Guide](#10-user-guide)
11. [Testing](#11-testing)
12. [Security & Privacy](#12-security--privacy)
13. [Limitations & Future Work](#13-limitations--future-work)
14. [Team](#14-team)

---

## 1. Project Overview

Masar Egypt is a mobile-first web application that unifies ticketing for three Cairo transit modes:

| Mode | Arabic | Stations | Route |
|---|---|---|---|
| Cairo Metro Line 3 | مترو الأنفاق | 34 | Adly Mansour ↔ Cairo University |
| Electric Train / LRT | القطار الكهربائي | 14 | Light Rail Transit line |
| New Cairo Public Bus | الأتوبيس | 11 | New Cairo bus line |

Passengers choose a boarding and arrival station, pick a live trip, pay (Masar Card wallet, bank card, cash, or NFC), and receive a QR ticket valid for 15 minutes. Drivers run their trips and verify tickets; admins publish trips and export registrations.

The project was built **twice** to compare two approaches covered by the track:

- **Part A — Low-Code:** a custom web app (HTML / Tailwind / JavaScript + a light Node.js service) on top of a no-code cloud database (**Baserow**) and workflow automation (**n8n** + Gmail).
- **Part B — No-Code:** the same product rebuilt entirely in **Softr** with no hand-written code.

---

## 2. Problem Statement

- **Fragmented ticketing:** each mode uses its own paper/card ticket, so multi-modal trips require several purchases.
- **Manual fare calculation & cash queues:** station-count fares are calculated at counters, causing delays and cash handling.
- **No live trip information:** passengers can't see whether a trip is scheduled, on the way, or finished.
- **Weak ticket verification:** drivers have no fast way to confirm a ticket is paid, still valid, or already used.

## 3. Proposed Solution

- One **digital Masar Card** wallet plus saved bank cards for all modes.
- **Automatic tiered fares** based on the number of stations travelled.
- **Live trip status** (Scheduled → InTransit → Completed) driven by departure time and driver actions.
- **QR tickets** with a 15-minute validity countdown that expire automatically in the app and the database.
- **Role-separated portals** for passengers, drivers, and admins.
- **Automated emails** for account verification codes and ticket receipts.

---

## 4. Target Users & Roles

| Role | Opens on | Main capabilities |
|---|---|---|
| **Passenger** | Home (book a trip) | Choose stations & mode, view live trips, pay, recharge Masar Card, manage saved cards, view tickets & receipts, Bus QR scan-to-pay |
| **Driver** | Driver portal | Claim scheduled trips, **Start** (→ InTransit) / **End** (→ Completed) a trip, search a passenger's ticket by ID and change its status |
| **Admin** | Admin portal | Add/publish trips (route, vehicle, departure, capacity, driver), export latest registrations as CSV / JSON |

Each role only sees its own pages; the side menu and screens are filtered by the `role` field of the logged-in user.

Test accounts (password `Masar2026!`): `Passenger1@example.com`, `Driver2@example.com`, `Admin1@example.com`.

---

## 5. Business Rules

**Fare tiers (per passenger, by number of stations):**

| Mode | Tier 1 | Tier 2 | Tier 3 | Tier 4 |
|---|---|---|---|---|
| Metro Line 3 | 1–9 → 8 EGP | 10–16 → 10 EGP | 17–23 → 15 EGP | 24+ → 20 EGP |
| LRT | 1–3 → 10 EGP | 4–7 → 15 EGP | 8+ → 20 EGP | — |
| Bus | 1–4 → 10 EGP | 5–8 → 15 EGP | 9+ → 20 EGP | — |

Total = fare × number of tickets.

**Other rules**
- Boarding and arrival stations can never be the same.
- Trip status: **Scheduled** before departure, **InTransit** after departure (or when the driver presses Start), **Completed** after arrival (or when the driver presses End). Completed trips are hidden from passengers.
- A ticket is valid for **15 minutes** (`valid_until`). When the countdown ends it becomes **Expired** in the app and the database.
- Masar Card or bank card → `payment_status = Paid`, `ticket_status = Active`. Masar Card balance is deducted only when paying with Masar Card.
- Cash or NFC → `Pending` until the driver confirms.
- **Bus QR pay** is only offered for buses (not Metro or LRT), as an alternative next to **ادفع الان**.
- New accounts start with **0.00 EGP** and **0 tickets**.
- A saved card is never saved twice.
- Passwords: at least 10 characters, 1 uppercase letter, 1 number.

---

## 6. Database Design

Both versions use the same 8-table relational model.

```mermaid
erDiagram
    USERS ||--o| DRIVERS : "is a"
    USERS ||--o{ TICKETS : buys
    USERS ||--o{ PAYMENT_METHODS : saves
    ROUTES ||--o{ STATIONS : contains
    ROUTES ||--o{ TRIPS : runs
    DRIVERS ||--o{ TRIPS : drives
    TRIPS ||--o{ TICKETS : "booked on"
    STATIONS ||--o{ TICKETS : "boarding / alighting"
    TICKETS ||--o{ AUDIT_LOG : logs
```

| Table | Key fields |
|---|---|
| **Users** | user_id, Full_Name, email, language (AR/EN), role (Passenger/Driver/Admin), Active, Password_hash |
| **Drivers** | driver_id, driver_type (Bus/Microbus/Train), verification, driving_license_no, vehicle_license_no, vehicle_number, user_id → Users |
| **Routes** | route_id, name_ar, name_en, transit type, fare tiers, headway, first/last trip, active |
| **Stations** | station_id, sequence_order, name_ar, name_en, lat, lon, route_id → Routes |
| **Trips** | trip_id, vehicle_label, capacity, booked_seats, departure, trip_status (Scheduled/InTransit/Completed), route_id → Routes, driver → Drivers |
| **Payment_Methods** | provider (Paymob/Stripe), brand (Visa/Mastercard/Meeza), last4, exp_month, exp_year, user_id → Users *(no full card number or CVV stored)* |
| **Tickets** | ticket_id, short_code, ticket_token, ticket_type, fare_egp, payment_type (Card/Cash), payment_status (Pending/Paid/Failed), ticket_status (Pending/Active/Used/Expired/Failed), valid_until, used_at, user_id, trip_id, boarding_station_id, alighting_station_id |
| **Audit_Log** | event_type (CheckIn/RoutePublished/DriverInvited), actor_email, result, ticket_id |

---

## 7. Part A — Low-Code Version

### 7.1 Architecture

```mermaid
flowchart LR
    U["Passenger / Driver / Admin"] --> FE["Web App UI<br/>HTML + Tailwind + JS<br/>(GitHub Pages)"]
    FE -->|REST| API["Node.js service<br/>auth, wallet, status sweeps"]
    FE -->|REST| DB[("Baserow<br/>cloud database<br/>8 tables")]
    API --> DB
    FE -->|webhook| N8N["n8n workflows"]
    API -->|webhook| N8N
    N8N --> GM["Gmail<br/>OTP codes and ticket receipts"]
```

### 7.2 Technology Stack

| Layer | Tool | Type |
|---|---|---|
| No-Code / Low-Code Apps | **Softr**, **FlutterFlow**, **Appsmith** | Visual app & portal builders |
| Cloud Database & BaaS | **Baserow** & **Appwrite** (cloud) | No-code relational DB & BaaS REST APIs |
| Automation | **n8n** (cloud) + **Gmail** | Low-code workflow automation |
| Front-end | HTML5, Tailwind CSS, JavaScript | Custom web code |
| Back-end (optional) | Node.js, bcryptjs, dotenv | Custom service layer |
| QR codes | QR code image API | External service |
| Hosting | **GitHub Pages** | Static hosting |
| Version control | Git & GitHub | — |

### 7.3 Main Modules

| Module | What it does |
|---|---|
| Authentication | Sign up / log in with bcrypt-hashed passwords; email verification code for new passengers; direct login for all roles with an optional email code |
| Trip booking | Station pickers per mode, live trip list, tiered fare engine, multi-ticket booking |
| Payments | Masar Card wallet, saved cards (no duplicates), new card, cash, NFC; wallet recharge via Meeza, Fawry, bank card, smart wallets |
| Ticketing | QR ticket with reference `#MSR-<id>`, 15-minute live countdown, automatic expiry, ticket history with live status |
| Bus QR pay | Scan the QR inside the bus, then pay — available for buses only |
| Driver portal | Claim trips, Start/End trip, search ticket by ID and change payment/ticket status |
| Admin portal | Add trips, export latest registrations (CSV / JSON) |
| Status automation | Trips move Scheduled → InTransit → Completed; outdated tickets set to Expired (client checks + 30-second server sweep) |

### 7.4 n8n Automation Workflows

Workflow files: [`n8n/workflows/`](../n8n/workflows)

**1. Send Masar Egypt Auth OTP Email** (`masar-auth-otp-gmail.json`)

```mermaid
flowchart LR
    A["Webhook<br/>signup or login"] --> B["Validate payload"] --> C{"Valid?"}
    C -->|yes| D["Gmail: send 6-digit code"] --> E["Respond 200"]
    C -->|no| F["Respond 400"]
    D -.->|error| G["Respond 502"]
```

Payload: `event` (signup_otp / login_otp), `email`, `fullName`, `role`, `otpCode`, `expiresMinutes`.

**2. Send Masar Egypt Ticket Receipt Email** (`masar-ticket-registration-gmail.json`)

Same pattern: Webhook → Validate → If valid → Gmail ticket receipt (reference, route, fare, payment method, status, QR) → Respond 200 / 400 / 502.

Triggered automatically after each successful booking, and again when the passenger taps resend on the receipt screen.

### 7.5 Node.js Service Endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/auth/signup` | Create account (hash password, optional driver row, send code) |
| POST | `/api/auth/login` | Log in (optional email code) |
| POST | `/api/auth/verify-otp` | Verify 6-digit code and activate account |
| POST | `/api/auth/resend-otp` | Send a new code |
| POST | `/api/email/ticket` | Send ticket receipt email |
| POST | `/api/wallet` | Save Masar Card balance |
| GET/POST/PATCH | `/api/rows/<table>` | Secure proxy to the database (password hashes never returned) |

On GitHub Pages (no server) the app talks to the database and the email workflows directly, so the published site works fully on its own.

### 7.6 Deployment

- Hosted on **GitHub Pages** from the `main` branch: https://kenzyibrahim-13.github.io/masar-egypt/
- Every push to `main` republishes the site within a few minutes.
- n8n workflows are active on n8n Cloud; Baserow is hosted in the cloud.

---

## 8. Part B — No-Code Version (Softr)

### 8.1 Overview

The No-Code version rebuilds Masar Egypt in **Softr** without writing code. Pages, lists, forms, user groups and permissions are configured visually, and Softr's AI app generator was used to create the first version from a detailed app prompt (brand colours, pages, data model and business rules).

> Softr app link: `[Add Softr app link here]`

### 8.2 Architecture

```mermaid
flowchart LR
    U["Passenger / Driver / Admin"] --> S["Softr app<br/>pages, lists, forms"]
    S --> UG["Softr user groups<br/>and permissions"]
    S --> D[("Data source<br/>8 tables")]
```

> Data source used in Softr: `[Softr Databases / Airtable / Google Sheets — fill in]`

### 8.3 Pages

| # | Page | Main Softr blocks |
|---|---|---|
| 1 | Splash / Onboarding | Hero, buttons (Log in / Sign up) |
| 2 | Log in / Sign up | Softr user authentication |
| 3 | Home | Station pickers, mode tabs (Metro / LRT / Bus), **ادفع الان** and Bus-only **ادفع بال QR**, live trips list |
| 4 | Pay with QR (Bus) | QR scanner, Masar Card payment |
| 5 | Payment methods | Trip summary, ticket count, saved cards / new card / Masar Card / Cash / NFC |
| 6 | Masar Card / Recharge | Virtual card, balance, saved cards, recharge methods (Meeza, Fawry, bank card, smart wallets) |
| 7 | Ticket receipt | Status, 15-minute validity, QR code, reference `#MSR-<id>` |
| 8 | My Tickets | User's tickets list (newest first) with status badges |
| 9 | Profile / Settings | Edit name and email |
| 10 | Driver dashboard | Assigned trips, ticket verification and status update |
| 11 | Admin | Manage trips, routes, stations, drivers |

### 8.4 User Groups & Permissions

| User group | Visible pages | Data rule |
|---|---|---|
| Passenger | Home, Payment, Masar Card, Tickets, Profile | Only their own tickets, cards and balance |
| Driver | Driver dashboard | Their assigned trips; can update ticket status |
| Admin | Admin pages | Full access to all tables |

### 8.5 Styling

Same brand as the Low-Code version: cream background `#F6F4EC`, dark purple `#231942` buttons, teal `#00C5A1` accents, mint `#CCFBF1` badges, rounded white cards, Arabic RTL layout.

---

## 9. Low-Code vs No-Code Comparison

| Aspect | Low-Code (custom web app) | No-Code (Softr) |
|---|---|---|
| Build method | Hand-written UI and logic + no-code DB + n8n | Visual builder + AI generator |
| Coding required | Yes (HTML / JS, light Node.js) | None |
| UI flexibility | Pixel-level control, custom animations, live countdowns | Limited to Softr blocks and themes |
| Business logic | Any rule (tiered fares, auto expiry, live trip status) | Limited to Softr actions, formulas and integrations |
| Automation | n8n workflows (OTP + ticket emails) | Softr workflows / integrations |
| Auth & roles | Custom roles from the Users table | Built-in Softr users & user groups |
| Speed to build | Slower | Much faster |
| Hosting | GitHub Pages (free) | Softr hosting |
| Best for | Full control, complex rules | Fast prototypes, internal tools |

---

## 10. User Guide

**Passenger**
1. Sign up → enter the 6-digit code sent to your email.
2. On Home choose a mode (Metro / LRT / Bus), boarding and arrival station.
3. Pick a trip → **ادفع الان**, or on a bus tap **ادفع بال QR** and scan the bus QR.
4. Choose the payment method and confirm.
5. Show the QR receipt to the driver within 15 minutes. A copy is emailed to you.
6. Recharge your Masar Card from the Masar Card page; see all tickets under My Tickets.

**Driver**
1. Log in → Driver portal opens.
2. Claim a scheduled trip → **Start** when departing, **End** when arriving.
3. Search a passenger's ticket (e.g. `#MSR-14`) to see its status, then mark it **Used**, **Paid & Active**, or set any status manually.

**Admin**
1. Log in → Admin portal opens.
2. Add a trip (route, vehicle, departure time, capacity, driver).
3. Export the latest registrations as CSV or JSON.

---

## 11. Testing

| # | Scenario | Expected result |
|---|---|---|
| 1 | New sign-up | Balance 0.00 EGP, 0 tickets, verification email received |
| 2 | Admin / Driver login | Opens the correct portal directly, no code needed |
| 3 | Metro, 1 → 34 stations | Fare 20 EGP |
| 4 | Same boarding & arrival station | Blocked |
| 5 | Pay with Masar Card, low balance | Payment blocked with a clear message |
| 6 | Pay with saved card | Card is not saved again |
| 7 | Cash / NFC payment | Ticket Pending until driver confirms |
| 8 | Wait 15 minutes after purchase | Ticket shows Expired in app and database |
| 9 | Driver presses Start / End | Trip becomes InTransit / Completed; completed trips hidden from passengers |
| 10 | Driver searches ticket and marks Used | Passenger's receipt updates to Used |
| 11 | Booking confirmed | Ticket receipt email arrives |
| 12 | Admin exports CSV | File contains latest users & tickets |
| 13 | QR pay option | Shown for Bus only |

---

## 12. Security & Privacy

- Passwords hashed with **bcrypt** (cost 12); hashes are never returned to the browser by the Node.js service.
- Only card brand, last 4 digits and expiry are stored — never the full card number or CVV.
- Passengers can only see their own tickets, cards and balance.
- Secrets (`.env`) are not committed to the repository.
- Internal tool names are hidden from end users.

## 13. Limitations & Future Work

**Limitations**
- Card and NFC payments are simulated (no live payment gateway).
- Bus QR scanning depends on device camera support.

**Future work**
- Real payment gateway integration (Paymob / Fawry).
- Native mobile app (Android / iOS).
- Live GPS vehicle tracking and arrival estimates.
- More lines (Metro Lines 1 & 2, Monorail, BRT).
- Arabic/English language switch for the full UI.
- Analytics dashboard for admins (ridership, revenue, peak hours).

---

## 14. Team

| Name | Role |
|---|---|
| Kenzy Ibrahim | `[Role]` |
| `[Name]` | `[Role]` |
| `[Name]` | `[Role]` |

---

*Presentation slides and demo video are linked separately in the [README](../README.md).*
