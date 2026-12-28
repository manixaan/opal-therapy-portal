'use strict';

/**
 * Is offline Opa (offline-assist/) offered, and on which port of the user's
 * own Mac does it serve its page? One answer for Opa, Opal Assist and the
 * use-record hand-over alike.
 */

/** The port the helper uses, or null if it is set to something unusable. */
function offlinePort() {
  const port = Number(process.env.OPA_OFFLINE_PORT || 4317);
  return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : null;
}

/** Off unless switched on; a bad port counts as off. */
function offlineAssistConfig() {
  const port = offlinePort();
  const enabled = process.env.OPA_OFFLINE_ENABLED === 'true' && port !== null;
  return { enabled, port: enabled ? port : null };
}

/** Keeping an encrypted copy of Assist chats on the Mac. Its own switch, as it stores text. */
function offlineChatsConfig() {
  const { enabled, port } = offlineAssistConfig();
  const on = enabled && process.env.OPA_OFFLINE_CHATS_ENABLED === 'true';
  return { enabled: on, port: on ? port : null };
}

module.exports = { offlineAssistConfig, offlineChatsConfig, offlinePort };
