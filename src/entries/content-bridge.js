/**
 * Content Bridge — ISOLATED world thin bridge for extension API access.
 *
 * Runs at document_start. Communicates with inject.js (MAIN world) via
 * CustomEvents on document.documentElement.
 *
 * Settings handshake:
 *   1. Bridge starts the settings read and registers VSC_REQUEST_SETTINGS
 *   2. MAIN world fires VSC_REQUEST_SETTINGS at document_idle
 *   3. Bridge responds with VSC_SETTINGS_READY once its storage snapshot is ready
 */

import browser from 'webextension-polyfill';
import { isBlacklisted } from '../utils/blacklist.js';
import { matchSiteRule } from '../utils/site-pattern.js';

// Speed limits for page→bridge write validation.
// Duplicated from constants.js (ISOLATED world can't import page modules).
const SPEED_MIN = 0.07;
const SPEED_MAX = 16;

const docEl = document.documentElement;
let bridgeInitialized = false;

/**
 * Make a payload readable by MAIN-world listeners.
 *
 * Firefox isolates content-script objects from page scripts: a page listener
 * that reads `event.detail` on an object we created here throws "Permission
 * denied to access property". `cloneInto` exists only as a Firefox
 * content-script global, so on Chrome — which has no such boundary — this is
 * the identity function and behavior is unchanged.
 *
 * A clone failure returns undefined rather than the unreadable original, so
 * the MAIN side takes its documented empty-payload path (fail closed) instead
 * of throwing inside a listener and leaving a promise unsettled.
 *
 * @param {*} detail
 * @returns {*} A page-readable payload, or undefined if it cannot be cloned.
 */
function toPageDetail(detail) {
  if (typeof cloneInto !== 'function') {
    return detail;
  }
  try {
    return cloneInto(detail, window);
  } catch (error) {
    console.error('[VSC] Bridge: could not clone payload into page context:', error?.message);
    return undefined;
  }
}

function dispatchAbort() {
  docEl.dispatchEvent(
    new CustomEvent('VSC_SETTINGS_READY', { detail: toPageDetail({ abort: true }) })
  );
}

function init() {
  try {
    // Double-injection guard (module-level flag resets on page navigation)
    if (bridgeInitialized) {
      return;
    }
    bridgeInitialized = true;

    // Inherited about: documents have no trustworthy site URL available
    // without crossing into page context. Fail closed instead: supporting media
    // in these rare frames is less important than honoring disabled-site rules.
    if (location.protocol === 'about:') {
      docEl.addEventListener('VSC_REQUEST_SETTINGS', dispatchAbort, { once: true });
      return;
    }

    let disabledForDocument = false;
    let bridgeActive = false;

    // Start the read without awaiting it. The request listener is installed in
    // this same task, so MAIN cannot fire into the old listener-free window.
    const settingsReady = browser.storage.sync.get(null).catch((error) => {
      console.error('[VSC] Initial settings load failed:', error);
      return null;
    });

    docEl.addEventListener(
      'VSC_REQUEST_SETTINGS',
      async () => {
        const settings = await settingsReady;
        if (!settings) {
          dispatchAbort();
          return;
        }

        // Legacy blacklist is consulted only before migration creates siteRules.
        const blacklisted = !settings.siteRules && isBlacklisted(settings.blacklist, location.href);
        const siteRuleMatch = matchSiteRule(settings.siteRules, location.href);
        const siteDisabled = siteRuleMatch && siteRuleMatch.enabled === false;
        if (disabledForDocument || settings.enabled === false || blacklisted || siteDisabled) {
          dispatchAbort();
          return;
        }

        const publicSettings = { ...settings };
        delete publicSettings.blacklist;
        delete publicSettings.enabled;
        bridgeActive = true;
        docEl.dispatchEvent(
          new CustomEvent('VSC_SETTINGS_READY', {
            detail: toPageDetail({
              settings: publicSettings,
              hostname: location.hostname.replace(/^www\./, ''),
            }),
          })
        );
      },
      { once: true }
    );

    browser.storage.onChanged.addListener((changes, namespace) => {
      if (namespace !== 'sync') {
        return;
      }

      const enabledChange = changes.enabled;
      if (enabledChange?.oldValue === false || enabledChange?.newValue === false) {
        // Any disabled state makes this document reload-only from here on.
        disabledForDocument = true;
      }
      if (enabledChange?.newValue === false) {
        bridgeActive = false;
        docEl.dispatchEvent(
          new CustomEvent('VSC_MESSAGE', { detail: toPageDetail({ type: 'VSC_TEARDOWN' }) })
        );
        return;
      }
      if (!bridgeActive) {
        return;
      }

      const relayChanges = { ...changes };
      delete relayChanges.enabled;
      delete relayChanges.blacklist;
      if (Object.keys(relayChanges).length > 0) {
        docEl.dispatchEvent(
          new CustomEvent('VSC_STORAGE_CHANGED', { detail: toPageDetail(relayChanges) })
        );
      }
    });

    browser.runtime.onMessage.addListener((request) => {
      if (bridgeActive) {
        docEl.dispatchEvent(new CustomEvent('VSC_MESSAGE', { detail: toPageDetail(request) }));
      }
    });

    const handleWriteError = (err) => {
      if (err?.message?.includes('Extension context invalidated')) {
        docEl.removeEventListener('VSC_WRITE_STORAGE', handleWriteStorage);
      } else {
        console.warn('[VSC] Bridge storage write failed:', err?.message);
      }
    };

    const handleWriteStorage = (e) => {
      try {
        if (!bridgeActive) {
          return;
        }

        const data = e.detail;
        if (!data || typeof data !== 'object') {
          return;
        }

        // Only lastSpeed can cross from MAIN into extension storage.
        if ('lastSpeed' in data) {
          const speed = data.lastSpeed;
          if (typeof speed === 'number' && Number.isFinite(speed)) {
            // The polyfill returns a Promise, so an invalidated context surfaces
            // as a rejection rather than a synchronous throw. Both paths must
            // retire the listener, hence the duplicated handling.
            browser.storage.sync
              .set({ lastSpeed: Math.min(Math.max(speed, SPEED_MIN), SPEED_MAX) })
              .catch(handleWriteError);
          }
        }
      } catch (err) {
        handleWriteError(err);
      }
    };
    docEl.addEventListener('VSC_WRITE_STORAGE', handleWriteStorage);
  } catch (error) {
    console.error('[VSC] Bridge init failed:', error);
  }
}

init();
