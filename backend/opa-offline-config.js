'use strict';

/**
 * Is offline Opa (offline-assist/) offered, and on which port of the user's
 * own Mac does it serve its page? One answer for Opa and Opal Assist alike.
 * Off unless switched on; a bad port counts as off.
 */
function offlineAssistConfig() {
  const port = Number(process.env.OPA_OFFLINE_PORT || 4317);
  const enabled = process.env.OPA_OFFLINE_ENABLED === 'true'
    && Number.isInteger(port) && port >= 1024 && port <= 65535;
  return { enabled, port: enabled ? port : null };
}

module.exports = { offlineAssistConfig };
