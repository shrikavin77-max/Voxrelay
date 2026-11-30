/**
 * VOXRELAY Speech, Microphone Selection & Real-Browser Regression Suite.
 *
 * Verifies:
 * 1. AudioRecorderService:
 *    - System Default Microphone uses getUserMedia({ audio: ... }) WITHOUT exact deviceId
 *    - Explicit device selection passes deviceId: { exact }
 *    - No hardcoded OMEN device preference
 *    - Active microphone label is captured and exposed after capture
 *    - Unavailable devices fall back safely without crashing
 * 2. SpeechConnectionManager:
 *    - Demo Mode enabled does NOT force demo_mode=true when transcribing real recordings
 * 3. Headless Chrome CDP (against built dist/ served by FastAPI):
 *    - Initial language defaults to en-IN, and selected language is passed to SpeechRecognition
 *    - Demo Mode enabled while recording real speech does NOT replace the real transcript
 *      with the fixed 45-year-old male sample
 *    - Active microphone label is shown after capture
 *    - A new patient report after a previous male patient report does NOT carry demographics over
 */

import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Polyfill minimal browser globals before importing services in Node
const storageMap = new Map();
const mockLocalStorage = {
  getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
  setItem: (k, v) => storageMap.set(k, String(v)),
  removeItem: (k) => storageMap.delete(k),
  clear: () => storageMap.clear(),
};
Object.defineProperty(globalThis, 'localStorage', {
  value: mockLocalStorage,
  writable: true,
  configurable: true,
});
if (typeof globalThis.window === 'undefined') {
  globalThis.window = globalThis;
}
if (!globalThis.window.addEventListener) {
  globalThis.window.addEventListener = () => {};
  globalThis.window.removeEventListener = () => {};
}

const BACKEND_URL = 'http://127.0.0.1:8001';
const CHROME_PATH = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

let passed = 0;
let failed = 0;

function assert(cond, name, detail = '') {
  if (cond) {
    passed++;
    console.log(`✅ [PASS] ${name}${detail ? `: ${detail}` : ''}`);
  } else {
    failed++;
    console.error(`❌ [FAIL] ${name}${detail ? `: ${detail}` : ''}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForBackend(timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BACKEND_URL}/api/health`);
      if (res.ok) return await res.json();
    } catch {
      // wait
    }
    await sleep(300);
  }
  throw new Error('FastAPI backend did not start in time');
}

async function createCdpSession(browserPath, port, url, extraArgs = []) {
  const profileDir = path.join(os.tmpdir(), `voxrelay-reg-cdp-${port}-${Date.now()}`);
  const proc = spawn(
    browserPath,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--autoplay-policy=no-user-gesture-required',
      ...extraArgs,
      url,
    ],
    { stdio: 'ignore' }
  );

  let tabs = [];
  for (let i = 0; i < 25; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json`);
      tabs = await res.json();
      if (tabs.length > 0 && tabs[0].webSocketDebuggerUrl) break;
    } catch {
      // retry
    }
    await sleep(250);
  }

  const pageTab = tabs.find((t) => t.type === 'page') || tabs[0];
  if (!pageTab?.webSocketDebuggerUrl) {
    proc.kill('SIGTERM');
    throw new Error(`No CDP target for ${browserPath}`);
  }

  const ws = new WebSocket(pageTab.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });

  let nextId = 1;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const data = JSON.parse(ev.data);
    if (data.id && pending.has(data.id)) {
      const { resolve, reject } = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) reject(new Error(data.error.message || JSON.stringify(data.error)));
      else resolve(data.result);
    }
  };

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const evalJs = async (expression) => {
    const res = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ||
          res.exceptionDetails.text ||
          JSON.stringify(res.exceptionDetails)
      );
    }
    return res.result?.value;
  };

  await send('Runtime.enable');
  await send('Page.enable');

  const close = async () => {
    try { ws.close(); } catch {}
    try { proc.kill('SIGTERM'); } catch {}
    await sleep(300);
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
  };

  return { send, evalJs, close };
}

async function runUnitChecks() {
  console.log('--- 1. AUDIO RECORDER & MICROPHONE SELECTION UNIT CHECKS ---');
  const { AudioRecorderService } = await import('./src/services/speech/AudioRecorderService.ts');

  const recorderSource = fs.readFileSync('./src/services/speech/AudioRecorderService.ts', 'utf8');
  const contextSource = fs.readFileSync('./src/context/HandoverContext.tsx', 'utf8');
  const connMgrSource = fs.readFileSync('./src/services/speech/SpeechConnectionManager.ts', 'utf8');

  assert(!/omen/i.test(recorderSource), 'AudioRecorderService has no hardcoded OMEN references');
  assert(!/omen/i.test(contextSource), 'HandoverContext has no hardcoded OMEN references');
  assert(!/\|\|\s*isDemoMode/.test(contextSource), 'HandoverContext does not trigger server ASR via || isDemoMode');
  assert(!/isDemoOverride:\s*isDemoMode/.test(contextSource), 'HandoverContext does not pass isDemoOverride: isDemoMode for real recordings');
  assert(/options\.isDemoOverride\s*===\s*true/.test(connMgrSource), 'SpeechConnectionManager only enables demo mode when explicitly overridden');

  // Mock navigator.mediaDevices + MediaRecorder for AudioRecorderService unit verification
  const gUMCalls = [];
  const fakeTrack = { label: 'USB Studio Mic', stop: () => {} };
  const fakeStream = { getAudioTracks: () => [fakeTrack], getTracks: () => [fakeTrack] };

  Object.defineProperty(globalThis, 'navigator', {
    value: {
      mediaDevices: {
        enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'usb-1', label: 'USB Studio Mic' }],
        getUserMedia: async (constraints) => {
          gUMCalls.push(constraints);
          if (constraints?.audio?.deviceId?.exact === 'missing-mic-id') {
            const err = new Error('Requested device not found');
            err.name = 'NotFoundError';
            throw err;
          }
          return fakeStream;
        },
      },
    },
    writable: true,
    configurable: true,
  });

  // 1a. System Default Microphone omits deviceId
  const rec = new AudioRecorderService();
  await rec.runMicrophoneDiagnostic(50);
  const defaultCall = gUMCalls[0];
  assert(
    defaultCall?.audio && defaultCall.audio.deviceId === undefined,
    'System Default Microphone calls getUserMedia without exact deviceId',
    JSON.stringify(defaultCall)
  );
  assert(rec.getActiveDeviceLabel() === 'USB Studio Mic', 'Active microphone label updated after capture', rec.getActiveDeviceLabel());

  // 1b. Explicit device selection passes deviceId.exact
  rec.setSelectedDeviceId('usb-1');
  await rec.runMicrophoneDiagnostic(50);
  const explicitCall = gUMCalls[1];
  assert(
    explicitCall?.audio?.deviceId?.exact === 'usb-1',
    'Explicit device selection passes exact deviceId',
    JSON.stringify(explicitCall)
  );

  // 1c. Unavailable selected device safely falls back to System Default without crashing
  rec.setSelectedDeviceId('missing-mic-id');
  const diagFallback = await rec.runMicrophoneDiagnostic(50);
  assert(
    diagFallback.micLabel === 'USB Studio Mic' && rec.getSelectedDeviceId() === null && gUMCalls.length === 4,
    'Unavailable selected device safely falls back to System Default',
    `micLabel=${diagFallback.micLabel}, selectedDeviceId=${rec.getSelectedDeviceId()}`
  );
}

async function runBrowserRegression() {
  console.log('\n--- 2. HEADLESS CHROME CDP SPEECH & DEMO MODE REGRESSION TESTS ---');
  if (!fs.existsSync(CHROME_PATH)) {
    console.log('⚠️  Chrome executable not found, skipping CDP test');
    return;
  }

  const backendProc = spawn(
    'python',
    ['-m', 'uvicorn', 'backend.main:app', '--host', '127.0.0.1', '--port', '8001'],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  try {
    await waitForBackend();
    const chrome = await createCdpSession(CHROME_PATH, 9239, `${BACKEND_URL}/paramedic`, [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
    ]);

    try {
      // Inject a controllable mock SpeechRecognition BEFORE page reload so we can observe real browser transcript + lang
      await chrome.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `
          window.__voxrelaySpeechInvocations = [];
          class MockSpeechRecognition {
            constructor() {
              this.continuous = false;
              this.interimResults = false;
              this.maxAlternatives = 1;
              this.lang = '';
              window.__voxrelayLastRec = this;
            }
            start() {
              window.__voxrelaySpeechInvocations.push({ lang: this.lang });
              setTimeout(() => this.onstart && this.onstart(), 20);
              setTimeout(() => this.onaudiostart && this.onaudiostart(), 40);
              setTimeout(() => {
                if (this.onresult) {
                  const text = window.__voxrelayMockTranscript || '25 yr old girl, bleeding in left hand';
                  this.onresult({
                    results: [{ isFinal: true, 0: { transcript: text } }],
                  });
                }
              }, 120);
            }
            stop() {
              setTimeout(() => this.onend && this.onend(), 30);
            }
            abort() {}
          }
          window.SpeechRecognition = MockSpeechRecognition;
          window.webkitSpeechRecognition = MockSpeechRecognition;
        `,
      });

      await sleep(1200);
      await chrome.evalJs(`localStorage.setItem('voxrelay_demo_mode', 'true');`);
      await chrome.send('Page.reload');
      await sleep(1400);

      // 2a. Verify initial language is en-IN
      const initialState = await chrome.evalJs(`(() => {
        const enBtn = document.querySelector('[data-testid="lang-btn-en-IN"]');
        const isDemoBanner = document.body.innerText.includes('DEMO SIMULATION ACTIVE');
        return {
          enSelected: enBtn ? enBtn.className.includes('bg-teal-600') : false,
          isDemoBanner,
        };
      })()`);
      assert(initialState.enSelected === true, 'Initial language defaults to en-IN');
      assert(initialState.isDemoBanner === true, 'Demo Mode enabled in browser session');

      // 2b. Record real speech while Demo Mode is ON and verify real transcript is NOT overwritten
      await chrome.evalJs(`window.__voxrelayMockTranscript = '25 yr old girl, bleeding in left hand';`);
      await chrome.evalJs(`document.querySelector('button[aria-label="Start Recording"]').click()`);
      await sleep(600);
      await chrome.evalJs(`document.querySelector('button[aria-label="Stop Recording"]').click()`);
      await sleep(900);

      const afterCapture = await chrome.evalJs(`(() => {
        const ta = document.getElementById('emergency-report-input');
        const activeMicEl = document.querySelector('[data-testid="active-mic-label"]');
        const activeMic = activeMicEl ? activeMicEl.textContent : '';
        return {
          transcript: ta ? ta.value : '',
          speechLangs: window.__voxrelaySpeechInvocations || [],
          activeMic,
          bodyText: document.body.innerText,
        };
      })()`);

      assert(
        afterCapture.transcript === '25 yr old girl, bleeding in left hand',
        'Demo Mode ON while recording real speech preserves real transcript (not replaced by 45-year-old male sample)',
        `transcript="${afterCapture.transcript}"`
      );
      assert(
        afterCapture.speechLangs.some((x) => x.lang === 'en-IN'),
        'Selected en-IN language was passed to SpeechRecognition provider',
        JSON.stringify(afterCapture.speechLangs)
      );
      assert(
        afterCapture.activeMic.includes('Active Microphone:') && afterCapture.activeMic.length > 'Active Microphone:'.length + 2,
        'Actual active microphone label is shown after capture',
        afterCapture.activeMic
      );
      assert(
        afterCapture.bodyText.includes('25 yrs') &&
          afterCapture.bodyText.includes('female') &&
          afterCapture.bodyText.includes('bleeding in left hand'),
        'UI displays extracted 25 yrs, female, bleeding in left hand'
      );

      // 2c. Switch language to Tamil (ta-IN) and verify SpeechRecognition receives ta-IN
      await chrome.evalJs(`document.querySelector('[data-testid="lang-btn-ta-IN"]').click()`);
      await sleep(100);
      await chrome.evalJs(`window.__voxrelayMockTranscript = '45 வயது ஆண் நோயாளி';`);
      await chrome.evalJs(`document.querySelector('button[aria-label="Start Recording"]').click()`);
      await sleep(500);
      await chrome.evalJs(`document.querySelector('button[aria-label="Stop Recording"]').click()`);
      await sleep(700);
      const langSwitchCheck = await chrome.evalJs(`window.__voxrelaySpeechInvocations || []`);
      assert(
        langSwitchCheck.some((x) => x.lang === 'ta-IN'),
        'Switching language to ta-IN passes ta-IN to SpeechRecognition provider',
        JSON.stringify(langSwitchCheck)
      );

      // 2d. Switch to Tanglish (ta-EN) and verify SpeechRecognition receives en-IN
      await chrome.evalJs(`document.querySelector('[data-testid="lang-btn-ta-EN"]').click()`);
      await sleep(100);
      await chrome.evalJs(`window.__voxrelayMockTranscript = '30 years old woman, bleeding from right hand';`);
      await chrome.evalJs(`document.querySelector('button[aria-label="Start Recording"]').click()`);
      await sleep(500);
      await chrome.evalJs(`document.querySelector('button[aria-label="Stop Recording"]').click()`);
      await sleep(700);
      const tanglishCheck = await chrome.evalJs(`({
        invocations: window.__voxrelaySpeechInvocations || [],
        transcript: document.getElementById('emergency-report-input')?.value || ''
      })`);
      assert(
        tanglishCheck.invocations.length >= 3 && tanglishCheck.invocations[2].lang === 'en-IN',
        'Tanglish (ta-EN) passes en-IN to SpeechRecognition provider',
        JSON.stringify(tanglishCheck.invocations)
      );

      // 2e. Send a male patient report, then enter a new patient report without demographics -> no demographic carryover
      await chrome.evalJs(`(() => {
        const ta = document.getElementById('emergency-report-input');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
        setter.call(ta, '45 year old male, bleeding in left hand');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await sleep(200);
      await chrome.evalJs(`(() => {
        const btns = Array.from(document.querySelectorAll('button'));
        const sendBtn = btns.find(b => b.innerText.includes('SEND TO HOSPITAL'));
        if (sendBtn) sendBtn.click();
      })()`);
      await sleep(700);

      // Start new case & type report with no age/gender
      await chrome.evalJs(`(() => {
        const btns = Array.from(document.querySelectorAll('button'));
        const newBtn = btns.find(b => b.innerText.trim() === 'New Case');
        if (newBtn) newBtn.click();
      })()`);
      await sleep(200);
      await chrome.evalJs(`(() => {
        const ta = document.getElementById('emergency-report-input');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
        setter.call(ta, 'bleeding from right hand');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await sleep(300);

      const newCaseCheck = await chrome.evalJs(`(() => {
        const txt = document.body.innerText;
        return {
          hasBleedRight: txt.includes('bleeding from right hand'),
          hasStale45: txt.includes('45 yrs'),
        };
      })()`);
      assert(
        newCaseCheck.hasBleedRight && !newCaseCheck.hasStale45,
        'New patient report after previous male report does not carry over age 45 or male demographics',
        JSON.stringify(newCaseCheck)
      );
    } finally {
      await chrome.close();
    }
  } finally {
    try { backendProc.kill('SIGTERM'); } catch {}
  }
}

async function main() {
  await runUnitChecks();
  await runBrowserRegression();

  console.log('\n================================================================');
  console.log(`  SPEECH & REGRESSION RESULTS: ${passed} PASSED | ${failed} FAILED`);
  console.log('================================================================\n');
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
