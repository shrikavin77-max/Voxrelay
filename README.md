# Sanjeevani-108 (संजीवनी-108)
### Emergency-First, Voice-First Ambulance Communication System
> **"Speak. Send. Hospital prepares."**

---

## 🌟 Core Product Philosophy
Sanjeevani-108 connects ambulance paramedics with receiving hospitals before the ambulance arrives.
In an emergency, delayed communication costs lives. When hospitals only receive critical information upon ambulance arrival, emergency teams, trauma bays, and blood banks scramble.

**Our Objective:**
**Let paramedics communicate immediately. Let hospitals prepare earlier. Never let AI uncertainty delay emergency communication.**

### Three Fundamental Rules:
1. **Communication must be faster than data processing:** The verbatim report is transmitted immediately upon pressing Send; transmission never waits for an AI parser or extraction model to complete.
2. **The paramedic must never be forced to fill complicated forms:** A paramedic in a moving ambulance, under pressure and with one free hand, speaks or types natural language in a single screen without keyword gates, mandatory field validation, or multi-step wizards.
3. **AI must never invent or silently correct medical information:** The original transcript is the sole source of truth. Ambiguous values (e.g. *"bp eighty something"*) are explicitly marked **UNVERIFIED** and left blank—numbers are never guessed or manufactured.

---

## 📐 Independent Multi-Route Architecture

Instead of forcing a split-screen view on everyone, Sanjeevani-108 provides **two independent application environments**:

- **`/paramedic`**: Mobile-first, ultra-simple emergency reporting interface.
- **`/hospital`**: Desktop-focused emergency department trauma command receiver.
- **`/demo`**: 8-step interactive end-to-end demonstration.
- **`/tests`**: Automated in-app verification runner for Acceptance Criteria A through J.

---

## 🚑 1. Paramedic Interface (`/paramedic`)
Designed specifically for the physical conditions of a moving ambulance:
- **One Primary Emergency Screen:**
  - Sanjeevani-108 branding and ambulance unit status (`AMB-KA-04-108`).
  - Network connection indicator with simulated dead-zone offline toggle.
  - Large tactile microphone button with real-time audio volume visualizer.
  - Natural language text area accepting any phrasing (e.g. *"45 male accident case bp 80/50 pulse 110 oxygen 92 we are reaching in 8 minutes"*).
  - Quick scenario chips for 1-tap testing.
  - Prominent full-width **SEND TO HOSPITAL** button.
  - Clear transmission status:
    - `QUEUED — NOT YET DELIVERED` (when offline)
    - `DELIVERED TO CITY TRAUMA APEX` (when received)
    - `ACKNOWLEDGED BY APEX ER` (when hospital confirms)
  - Incoming hospital directive banner with real-time chime.
  - Subsequent update field to attach follow-ups without duplicate cases.
  - Collapsible background extracted telemetry drawer with verification states.

---

## 🏥 2. Hospital Interface (`/hospital`)
Designed for emergency physicians and trauma coordinators:
- **New Inbound Ambulance Alert Banner:** Visual callout with optional trauma alert warble.
- **Prominent Original Paramedic Report (Source of Truth):** Displayed prominently and immediately with timestamp and ETA.
- **Structured Clinical Telemetry:**
  - Age, Gender, Incident Type, Consciousness, BP, Pulse, SpO2, Respiratory Rate, Interventions, ETA.
  - Explicit verification badges:
    - `CONFIRMED` (Teal)
    - `UNVERIFIED` (Amber) for ambiguous phrasing like *"bp eighty something"*
    - `MISSING` (Gray) for unspoken fields
- **Operational Preparation Guidance:** Actionable trauma bay preparation checklist (e.g., Trauma team activation, Blood bank crossmatch, Airway pre-positioning). Explicitly designated as operational guidance, not medical diagnosis.
- **Essential Hospital Actions:**
  - `ACKNOWLEDGE RECEIPT`: Sends immediate delivery confirmation back to the ambulance.
  - `RAPID REPLIES`: *"Trauma bay ready."*, *"Please confirm patient consciousness."*, *"Emergency team notified."*
  - `CUSTOM DIRECTIVE`: Sends custom messages that reach the paramedic in real-time.
  - `COPY SBAR`: Copies structured medical handover format to clipboard.

---

## 🔄 3. Two-Way Communication & Offline Resilience
- **Multi-Window Sync:** Operates via `BroadcastChannel` with `localStorage` fallback. Opening `/paramedic` in one window and `/hospital` in another allows true real-time, two-way cross-window synchronization.
- **Offline Dead-Zone Queue:** When connectivity is disabled, reports are saved locally and clearly display `QUEUED — NOT YET DELIVERED`. The app **never displays SENT or DELIVERED** unless acknowledged by the communication layer. Reconnection automatically flushes the queue.

---

## 🧪 4. Acceptance Tests (A through J) — All 55 Assertions Passed
Run automated tests from CLI:
```bash
npm run test:parser
```
All criteria verified:
- **Test A (Fast typing):** Natural language entered in one attempt; transmits immediately without keyword gating.
- **Test B (Incomplete report):** Missing medical values remain blank and do not block transmission.
- **Test C (Unstructured report):** Narrative text preserved verbatim as source of truth.
- **Test D (Extraction failure resilience):** Simulated parser crash still transmits the original report.
- **Test E (Unverified value safety):** Ambiguous values like *"bp eighty something"* are marked UNVERIFIED; no numbers are invented.
- **Test F (Hospital communication):** Hospital receives original report and confirms receipt.
- **Test G (Two-way communication):** Hospital directive reply arrives on paramedic interface.
- **Test H (Offline no false-sent):** Disconnected report is queued and never falsely marked delivered.
- **Test I (User experience):** Single emergency screen with large mic and prominent send button.
- **Test J (Responsive design):** Paramedic interface fits within mobile screens (320px–414px) with zero horizontal overflow.

---

## 🛠️ Tech Stack & Scripts
- **Framework:** React 19, TypeScript, Tailwind CSS
- **Speech Capabilities:** Browser Web Speech API (with typed text fallback)
- **Audio Synthesis:** Web Audio API synthesizer (radio click, confirm chime, trauma warble)
- **Inter-tab Bus:** Web BroadcastChannel + localStorage events
- **Commands:**
  - `npm run dev`: Start local development server
  - `npm run build`: Production build (`tsc -b && vite build`)
  - `npm run test:parser`: Run full acceptance test suite
  - `npm run lint`: Run Oxlint
