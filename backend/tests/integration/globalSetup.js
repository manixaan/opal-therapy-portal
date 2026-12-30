'use strict';

/**
 * Jest globalSetup for the integration suite.
 *
 * Runs once before all integration test files:
 *   1. Applies the same env + safety guards as env.js (globalSetup does not
 *      receive setupFiles, so it loads them explicitly).
 *   2. Creates the *_test database if it does not exist.
 *   3. Applies the full application schema (INIT_QUERIES via initializeDatabase).
 */

/**
 * CI only: this test database logs lock waits and any statement over a second,
 * with its plan (see stall-watch.js). Set on the *_test database alone, never on
 * the server. A server that will not allow it runs the tests without it.
 */
async function traceSlowStatements(admin) {
  const settings = { log_lock_waits: 'on', log_min_duration_statement: '1000',
    session_preload_libraries: 'auto_explain', 'auto_explain.log_min_duration': '1000' };
  try {
    await admin.query(`LOAD 'auto_explain'`); // its settings are unknown until it is loaded
    for (const [name, value] of Object.entries(settings)) {
      await admin.query(`ALTER DATABASE "${process.env.DB_NAME}" SET ${name} = '${value}'`);
    }
  } catch (err) {
    console.warn(`[integration] slow statements will not be logged: ${err.message}`);
  }
}

module.exports = async function globalSetup() {
  require('./env'); // env + hard safety guards

  const { Client } = require('pg');

  const admin = new Client({
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT || 5432,
    database: 'postgres',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD,
  });

  await admin.connect();
  try {
    try {
      await admin.query(`CREATE DATABASE "${process.env.DB_NAME}"`);
      console.log(`[integration] created test database ${process.env.DB_NAME}`);
    } catch (err) {
      if (err.code !== '42P04') throw err; // 42P04 = already exists
    }
    if (process.env.CI === 'true' || process.env.TEST_DB_TRACE === '1') await traceSlowStatements(admin);
  } finally {
    await admin.end();
  }

  // Apply schema using the application's own initialiser so the test schema
  // is always exactly what production boot would create, then run tracked
  // migrations on top — the same sequence a real deployment performs.
  const db = require('../../database');
  const ok = await db.initializeDatabase();
  if (!ok) throw new Error('[integration] schema initialisation failed');
  const migrate = require('../../migrate');
  await migrate.migrate();
  await db.pool.end();
  console.log(`[integration] schema + migrations ready on ${process.env.DB_NAME}`);
};
