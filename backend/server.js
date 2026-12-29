/**
 * THERAPY SCHEDULER BACKEND
 *
 * What this does:
 * - Runs a server that listens for requests from your frontend (mockup_v3.html)
 * - Mirrors calendar events two ways: Your App ↔ Outlook (Splose serves
 *   patient/client data only — its calendar coupling is gated OFF by default
 *   behind ENABLE_SPLOSE_CALENDAR_SYNC)
 * - Handles user authentication with Microsoft
 * - Stores event data in a database
 * - Sends real-time updates to connected clients
 */

// ===== PIN PROCESS TZ TO UTC =====
// Postgres `TIMESTAMP` columns are timezone-naive: the pg driver constructs
// JS Date objects from them using process.env.TZ. If the server runs in Perth
// local time, a UTC instant stored in Postgres comes back interpreted as a
// Perth wallclock, then the frontend converts it to Perth *again* — events
// end up 8 hours off. Pinning TZ=UTC keeps stored timestamps interpreted as
// UTC end-to-end, so the frontend's Australia/Perth conversion is the only
// timezone shift that ever runs. MUST be set before any other require().
process.env.TZ = 'UTC';

// ===== IMPORTS =====
// These are like loading tools from a toolbox before building

// Load .env from this file's directory so startup works from any cwd
// (e.g. `node backend/server.js` from the repo root).
require('dotenv').config({ path: require('path').join(__dirname, '.env') });

// ===== TELEMETRY FIRST =====
// Application Insights instruments http/pg by patching the modules at
// initialisation — it MUST run before express/http are required and before
// http.createServer, or inbound requests are never captured (found on
// staging: dependencies flowed, requests didn't). No-op without the env var.
require('./telemetry').init(require('./logger').createLogger('telemetry'));

const express = require('express'); // Web server framework
const helmet  = require('helmet');  // Security headers (HSTS, X-Frame, X-Content-Type, etc.)
const session = require('express-session'); // User login sessions
const cors = require('cors'); // Allow frontend to talk to backend
const PgSessionStore = require('./session-store'); // Persistent session store
// database is required early so PgSessionStore has a pool before session middleware runs.
// Node's module cache means this and the later require('./database') return the same object.
const { pool: dbPool } = require('./database');
// JSON parsing is mounted from body-limits.js (applyBodyLimits) below.
const http = require('http'); // HTTP server
const socketIO = require('socket.io'); // Real-time communication
const path = require('path'); // File path utilities

// ===== CREATE EXPRESS APP =====
// This is like setting up the main control center

const app = express();
const server = http.createServer(app);
// Socket.IO CORS — mirrors the Express CORS allowlist.
// ALLOWED_ORIGINS is read later but we need it now, so parse it here.
// The const is re-used by the Express CORS middleware below.
const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:5001,http://127.0.0.1:5001').split(',');

const io = socketIO(server, {
  cors: {
    origin: (origin, cb) => {
      // Allow same-origin requests (no Origin header) and explicitly listed origins
      if (!origin || origin === 'null' || allowedOrigins.includes(origin)) return cb(null, true);
      cb(new Error(`Socket.IO CORS: origin ${origin} not permitted`));
    },
    methods: ['GET', 'POST'],
    credentials: true,
    allowedHeaders: ['Content-Type'],
  },
});

// ===== MIDDLEWARE SETUP =====
// Middleware = instructions that run on every request
// Think of it as a checklist the server goes through

// Correlation IDs + structured logging (Phase 8). Mounted first so every
// subsequent middleware and route logs under the same X-Request-Id.
const { createLogger, requestContext, requestLogger } = require('./logger');
const telemetry = require('./telemetry');
const log = createLogger('server');

// Azure App Service (and any cloud LB) terminates TLS in front of the app.
// Without trusting that proxy hop, express-session sees req.secure=false and
// REFUSES to set the production secure cookie (nobody could log in), and
// req.ip would be the load balancer, breaking per-IP rate limiting and audit.
app.set('trust proxy', 1);

app.use(requestContext);

// gzip/brotli: the shell and its scripts were sent uncompressed (response-compression.js).
app.use(require('./response-compression').responseCompression);

// Security headers — applied before every route.
// A practical CSP replaces the previously-disabled one. The frontend is a
// single file with inline scripts, so 'unsafe-inline' is still required for
// script/style until the progressive modularisation (nonces are the follow-up)
// — but this policy already pins every network destination: only same-origin
// plus the Google Maps SDK hosts can be loaded or contacted, object/embed are
// blocked, and the app cannot be framed by other origins.
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      // appsforoffice.microsoft.com: Office.js for the Opal Assist task panes (/assist?surface=…)
      scriptSrc:  ["'self'", "'unsafe-inline'", 'https://maps.googleapis.com', 'https://maps.gstatic.com', 'https://appsforoffice.microsoft.com'],
      styleSrc:   ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc:    ["'self'", 'data:', 'https://fonts.gstatic.com'],
      imgSrc:     ["'self'", 'data:', 'blob:', 'https://maps.googleapis.com', 'https://maps.gstatic.com', 'https://*.googleapis.com', 'https://*.ggpht.com'],
      connectSrc: ["'self'", 'ws:', 'wss:', 'https://maps.googleapis.com', 'https://appsforoffice.microsoft.com', 'https://*.office.com', 'https://*.officeapps.live.com', 'https://login.microsoftonline.com'],
      workerSrc:  ["'self'", 'blob:'],
      objectSrc:  ["'none'"],
      baseUri:    ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'self'"],
    },
  },
}));

// CORS — locked to localhost only. Update ALLOWED_ORIGINS in .env before cloud deployment.
// allowedOrigins is defined above (shared with Socket.IO CORS).
app.use(cors({
  origin: (origin, cb) => {
    // Allow requests with no origin (same-origin file:// loads) or from the allowed list
    if (!origin || origin === 'null' || allowedOrigins.includes(origin)) return cb(null, true);
    cb(new Error(`CORS: origin ${origin} not permitted`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
// Microsoft Graph webhook notifications MUST be captured raw BEFORE the JSON
// body parser: Graph posts JSON that the receiver re-parses from the raw
// buffer. With json() first, req.body arrived pre-parsed and the receiver's
// Buffer.toString() produced "[object Object]" — every change notification was
// silently dropped in production (handover KNOWN_ISSUES #6).
app.use('/api/webhooks/outlook', express.raw({ type: '*/*' }));

// Xero webhook — raw body needed for HMAC-SHA256 signature verification.
// Mounted before bodyParser.json, same pattern as the Outlook webhook.
app.use('/api/accounting/webhooks/xero', express.raw({ type: '*/*' }));

// JSON body limits per subtree, then the global default (body-limits.js).
require('./body-limits').applyBodyLimits(app);

// ── Origin / Referer validation (CSRF mitigation) ─────────────────────────
// For state-mutating methods (POST/PUT/PATCH/DELETE) we check that the
// Origin (or Referer) header matches our allowed-origins list.  This stops
// cross-site form submissions and CSRF attacks without requiring a token.
//
// Exemptions (no Origin header expected or safe to allow):
//   - GET / HEAD / OPTIONS — no state changes
//   - /auth/oauth/callback  — Microsoft OAuth redirect (browser navigation, no Origin)
//   - /api/auth/verify-email — email link redirect (no Origin)
//   - Same-origin requests (no Origin header set by the browser)
//
// In production this check is strict.  In development we warn and continue
// so the app can be tested from file:// or non-listed dev tooling.
app.use((req, res, next) => {
  const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
  if (!UNSAFE_METHODS.has(req.method)) return next();

  // OAuth callback and email verification link arrive without an Origin header
  const ORIGIN_EXEMPT = ['/auth/oauth/callback', '/api/auth/verify-email'];
  if (ORIGIN_EXEMPT.some(p => req.path.startsWith(p))) return next();

  const origin  = req.get('origin');
  const referer = req.get('referer');

  // No Origin header → same-origin browser request or non-browser client (server-to-server)
  if (!origin) return next();

  // Normalise the Referer to its origin for comparison
  let refOrigin = null;
  if (referer) {
    try { refOrigin = new URL(referer).origin; } catch (_) {}
  }

  const candidate = origin || refOrigin;
  // Stage 2 hardening: STRICT everywhere except development/test. Staging
  // hosts real users during the pilot, so it must enforce like production
  // (it previously only warned — audit H5).
  const strictEnv = process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'test';
  // Allow 'null' (file:// page) only in non-strict environments
  if (candidate === 'null' && !strictEnv) return next();

  if (!allowedOrigins.includes(candidate)) {
    if (strictEnv) {
      return res.status(403).json({ error: 'Request origin not permitted' });
    }
    console.warn(`⚠️  CSRF check: origin '${candidate}' not in ALLOWED_ORIGINS (dev-mode passthrough)`);
  }
  next();
});

// ── Startup security guards ────────────────────────────────────────────────
// Refuse to start in production with insecure defaults.
// In development (NODE_ENV !== 'production') we warn but keep going so
// developers can run the app without setting every env var first.
(function enforceStartupSecrets() {
  const isProd = process.env.NODE_ENV === 'production';

  const KNOWN_WEAK_SECRETS = new Set([
    '', 'dev-secret-change-in-production', 'thisismyrandomsecret12345',
    'secret', 'change_me', 'changeme', 'password',
  ]);

  const secret = process.env.SESSION_SECRET || '';
  const secretWeak = KNOWN_WEAK_SECRETS.has(secret) || secret.length < 32;

  if (secretWeak) {
    const msg =
      '❌  SESSION_SECRET is missing or too weak (must be ≥32 random characters).\n' +
      '    Generate one with: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"';
    if (isProd) {
      console.error(msg);
      process.exit(1);
    } else {
      console.warn('⚠️  ' + msg.replace('❌  ', '') + '\n    (continuing in dev mode)');
    }
  }

  // In production, insist that the token encryption key is also set
  if (isProd && !process.env.TOKEN_ENCRYPTION_KEY) {
    console.error(
      '❌  TOKEN_ENCRYPTION_KEY is not set.\n' +
      '    Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"'
    );
    process.exit(1);
  }
})();

// Full environment validation (env-validation.js): warns in development,
// refuses to boot in production/staging with missing critical configuration.
require('./env-validation').enforceEnvironmentOrExit();

// Session — 8-hour timeout, httpOnly cookie.
// Saved to a variable so it can be shared with Socket.IO middleware below.
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
const SESSION_STORE = new PgSessionStore(dbPool, SESSION_TTL_MS);
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-secret-change-in-production';
const normalSessionMiddleware = session({
  store: SESSION_STORE,
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  rolling: true, // reset timeout on each request
  cookie: {
    // Secure everywhere except development/test — staging is HTTPS-only and
    // hosts real users during the pilot (Stage 2 hardening, audit H5).
    secure: process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'test',
    httpOnly: true,   // not accessible via JS
    sameSite: 'lax',
    maxAge: SESSION_TTL_MS,
  }
});
// The Outlook app-bar tab gets its own partitioned SameSite=None cookie; every
// other request keeps the Lax one above (outlook-embed.js). Dormant unless
// OPAL_OUTLOOK_TAB_ENABLED=true and the Entra settings exist.
const outlookEmbed = require('./outlook-embed');
const sessionMiddleware = outlookEmbed.createSessionDispatcher({
  session, normal: normalSessionMiddleware, normalStore: SESSION_STORE,
  // Same table, separate object — see createSessionDispatcher.
  embedStore: new PgSessionStore(dbPool, SESSION_TTL_MS),
  secret: SESSION_SECRET, ttlMs: SESSION_TTL_MS,
});
app.use(sessionMiddleware);
app.use(outlookEmbed.embedGuards);

// Structured request log (after session so the internal user id is known).
// Logs path only — never query strings (OAuth codes / reset tokens) or bodies.
app.use(requestLogger(createLogger('http')));

// Share Express session with Socket.IO so we can read req.session.userId
// from the handshake and assign each socket to a per-user room.
// This prevents calendar update events from broadcasting to all connected clients.
io.use((socket, next) => sessionMiddleware(socket.request, socket.request.res || {}, next));

// ===== SERVE FRONTEND FILES =====
// Serve the frontend from the backend to avoid CORS issues with file:// URLs
const frontendPath = path.join(__dirname, '../frontend/current');
console.log(`📁 Serving frontend from: ${frontendPath}`);
// ?v=-pinned assets are immutable for a year; HTML is always revalidated
// (static-cache.js — the ?v= pins are what make this safe).
app.use(express.static(frontendPath, { setHeaders: require('./static-cache').setStaticCacheHeaders }));

// ===== SIMPLE TEST ROUTE =====
// This is just to verify the server is working

// ── Public auth pages (no session required) ───────────────────────────────
app.get('/login', (req, res) => {
  // Inside the Outlook tab the sign-in page cannot show (and cannot be
  // framed); the tab signs in again with Microsoft instead.
  if (outlookEmbed.isFramedNavigation(req)) return res.redirect(outlookEmbed.TAB_PATH);
  res.sendFile(path.join(frontendPath, 'login.html'));
});
app.get('/register', (req, res) => {
  res.sendFile(path.join(frontendPath, 'register.html'));
});
app.get('/forgot-password', (req, res) => {
  res.sendFile(path.join(frontendPath, 'forgot-password.html'));
});
app.get('/reset-password', (req, res) => {
  res.sendFile(path.join(frontendPath, 'reset-password.html'));
});
// Verify-email: accessible with or without session (user may not be logged in)
app.get('/verify-email', (req, res) => {
  res.sendFile(path.join(frontendPath, 'verify-email.html'));
});
// Pending-approval: shown after email verification until owner approves
app.get('/pending-approval', (req, res) => {
  res.sendFile(path.join(frontendPath, 'pending-approval.html'));
});
// Onboarding invitation: a new starter follows the emailed link here to set
// their password. Public by necessity — they have no account yet — and the
// token is validated by /api/onboarding-invite/check, which is rate limited.
app.get('/onboarding-invite', (req, res) => {
  res.sendFile(path.join(frontendPath, 'onboarding-invite.html'));
});

// First sign-in on a temporary password. Reachable only WITH a session — the
// page's whole job is to call /api/auth/change-password as the signed-in user
// — but deliberately not behind the account_status ladder below, because a
// user in this state is refused every other authenticated path by the choke
// point in requireAuth and would otherwise have nowhere to go.
app.get('/create-password', (req, res) => {
  if (!req.session?.userId) return res.redirect('/login');
  res.sendFile(path.join(frontendPath, 'create-password.html'));
});

// Two-step sign-in: turning it on, recovery codes, and the owner's reset.
app.get('/two-factor', (req, res) => {
  if (!req.session?.userId) return res.redirect('/login?next=%2Ftwo-factor');
  res.sendFile(path.join(frontendPath, 'two-factor.html'));
});

// ── Helper: look up the logged-in user's account status ───────────────────
async function getSessionUser(userId) {
  try {
    const { rows } = await db.pool.query(
      `SELECT role, account_status, email_verified, profile_completed, must_change_password
         FROM users WHERE id = $1`,
      [userId]
    );
    return rows[0] || null;
  } catch (_) { return null; }
}

/** Courtesy redirect; the enforcement is requireAuth. Reads nothing unless the practice requires it. */
async function mustSetUpTwoFactor(userId, role) {
  if (!require('./two-factor').isRequired({ role })) return false;
  const { rows } = await db.pool.query('SELECT two_factor_enabled FROM users WHERE id = $1', [userId]).catch(() => ({ rows: [] }));
  return Boolean(rows[0]) && rows[0].two_factor_enabled === false;
}

// ── Main app — full account_status guard ──────────────────────────────────
app.get('/', async (req, res) => {
  if (!req.session?.userId) return res.redirect('/login');

  const user = await getSessionUser(req.session.userId);
  if (!user) return res.redirect('/login'); // userId invalid — clear via redirect

  const status = user.account_status || 'active';
  if (status === 'pending_verification') return res.redirect('/verify-email');
  if (status === 'pending_approval')     return res.redirect('/pending-approval');
  if (status === 'suspended')            return res.redirect('/login?reason=suspended');
  if (status === 'deactivated')          return res.redirect('/login?reason=deactivated');

  // A temporary password reaches exactly one screen. Redirecting here is a
  // courtesy so the user is not handed an application that refuses every
  // request it makes; the enforcement is the choke point in requireAuth.
  if (user.must_change_password === true) return res.redirect('/create-password');
  if (await mustSetUpTwoFactor(req.session.userId, user.role)) return res.redirect('/two-factor');

  // A pre-employee skips the profile-setup wizard entirely: their whole
  // account exists to complete employee onboarding, and the wizard collects
  // clinical/scheduling preferences they have no role for yet.
  if (user.role !== 'pre_employee' && user.profile_completed === false) {
    return res.redirect('/onboarding');
  }
  res.sendFile(path.join(frontendPath, 'mockup_v3.html'));
});

// ── Opal Assist — standalone page, same account guard as the shell ─────────
// Office hosts that may frame the task pane (shared with outlook-embed.js).
// Everything else keeps the global frame-ancestors 'self'. The pane itself
// carries no data: every API call behind it is guarded (session or Microsoft
// bearer, assist-routes.js).
const { OFFICE_FRAME_ANCESTORS } = outlookEmbed;
const OFFICE_SURFACES = new Set(['word', 'excel', 'outlook']);
app.get('/assist', async (req, res) => {
  if (OFFICE_SURFACES.has(String(req.query.surface || ''))) {
    // Inside Office there is no portal cookie (cross-site iframe); the pane
    // signs in with a Microsoft token instead. Serve the shell, framable by
    // Office only.
    res.removeHeader('X-Frame-Options');
    res.set('Content-Security-Policy', `frame-ancestors ${OFFICE_FRAME_ANCESTORS.join(' ')}`);
    return res.sendFile(path.join(frontendPath, 'assist.html'));
  }
  if (!req.session?.userId) return res.redirect('/login?next=%2Fassist');
  const user = await getSessionUser(req.session.userId);
  if (!user) return res.redirect('/login');
  const status = user.account_status || 'active';
  if (status !== 'active') return res.redirect('/');
  if (user.must_change_password === true) return res.redirect('/create-password');
  if (await mustSetUpTwoFactor(req.session.userId, user.role)) return res.redirect('/two-factor');
  res.sendFile(path.join(frontendPath, 'assist.html'));
});

// ── Onboarding — requires active verified account ─────────────────────────
app.get('/onboarding', async (req, res) => {
  if (!req.session?.userId) return res.redirect('/login');

  const user = await getSessionUser(req.session.userId);
  if (!user) return res.redirect('/login');

  const status = user.account_status || 'active';
  if (status === 'pending_verification') return res.redirect('/verify-email');
  if (status === 'pending_approval')     return res.redirect('/pending-approval');
  if (status === 'suspended' || status === 'deactivated') {
    return res.redirect('/login?reason=' + status);
  }
  if (user.must_change_password === true) return res.redirect('/create-password');
  if (await mustSetUpTwoFactor(req.session.userId, user.role)) return res.redirect('/two-factor');
  res.sendFile(path.join(frontendPath, 'onboarding.html'));
});

// ===== HEALTH + READINESS =====
// /health (liveness) + /ready (DB / migrations / config, 503 while draining).
// Extracted to health-routes.js so the integration suite exercises the real
// probes. setDraining(true) is called from the SIGTERM handler below.

const { router: healthRouter, setDraining } = require('./health-routes');
app.use(healthRouter);

// ===== WEBSOCKET CONNECTION =====
// Each authenticated client joins a private room keyed to their user ID so that
// calendar update events are only sent to the user whose data changed, plus any
// owner/admin watching the master calendar.  Unauthenticated sockets receive the
// initial handshake message but no private data events.

io.on('connection', (socket) => {
  const userId = socket.request.session?.userId;
  console.log(`✓ Client connected: ${socket.id}${userId ? ` (user ${userId})` : ' (unauthenticated)'}`);

  // Join user-specific room — only this socket (and server) can emit to it.
  if (userId) socket.join(`user:${userId}`);

  socket.emit('connected', {
    message: 'Connected to Therapy Scheduler Backend',
    clientId: socket.id,
    authenticated: !!userId,
  });

  socket.on('disconnect', () => {
    console.log(`✗ Client disconnected: ${socket.id}`);
  });
});

// ===== ERROR HANDLING =====
// Catch any errors and send a proper response

app.use((err, req, res, next) => {
  // Respect upstream error semantics: body-parser emits 400 (malformed JSON)
  // and 413 (payload too large) — those are client errors, not server faults.
  const status = err.status || err.statusCode || 500;
  if (status >= 500) {
    log.error('Unhandled request error', {
      error: err,
      path: req.path,
      method: req.method,
      userId: req.session?.userId || null,
    });
    telemetry.trackException(err, { path: req.path, method: req.method });
  } else {
    log.warn('Request rejected', { status, type: err.type, path: req.path, method: req.method });
  }
  res.status(status).json({
    error: status === 413 ? 'Upload too large'
         : status < 500   ? 'Invalid request'
         : 'Server error',
    message: process.env.NODE_ENV === 'development' ? err.message : undefined,
  });
});

// ===== INITIALIZE DATABASE =====
// Create tables if they don't exist

const db = require('./database');
(async () => {
  const initialized = await db.initializeDatabase();
  if (initialized) {
    console.log('✅ Database initialized successfully');
  } else {
    console.error('⚠️  Database initialization failed - tables may not exist');
  }
})();

// ===== START SERVER =====
// ===== REGISTER ROUTES =====
// Auth routes (login / logout / me) — mounted before main routes so they
// handle /api/auth/* requests without going through requireAuth.
const authRoutes = require('./auth');
app.use('/', authRoutes);
app.use('/', require('./two-factor-routes'));
// Outlook app-bar tab: GET /outlook and the Microsoft sign-in exchange.
app.use('/', outlookEmbed.createRouter({ frontendPath }));

// Main app routes (calendar, sync, Splose, Outlook write-back, etc.)
const routes = require('./routes');
app.use('/', routes);
app.use('/auth', routes);
app.use('/api', routes);

// Recurring appointments: Outlook-style repeat rules, booked one by one (075)
app.use('/', require('./series-routes'));
app.use('/', require('./event-cancel-routes'));   // Cancel vs Delete (29 Nov 2026)
app.use('/', require('./event-type-routes'));     // Swap type + early intervention in place (7 Dec 2026)
// Non-face-to-face billable time: the block's timer and its client allocation (076)
app.use('/', require('./nf2f-routes'));
app.use('/', require('./timesheet-routes'));

// Multi-therapist calendar routes: therapist profiles + master calendar API
const calendarRoutes = require('./calendar-routes');
app.use('/', calendarRoutes);

// Registration + onboarding routes (invite-only account creation)
const registerRoutes = require('./register-routes');
app.use('/', registerRoutes);

// Invite management routes (Owner/Admin creates invites)
const inviteRoutes = require('./invite-routes');
app.use('/', inviteRoutes);

// My Profile data routes: leave, CPD, PD documents, credentials
const profileRoutes = require('./profile-routes');
app.use('/', profileRoutes);

// App-level routes: notifications, settings, search, user list
const appRoutes = require('./app-routes');
app.use('/', appRoutes);

// Google Maps proxy — keeps the API key server-side, away from browser HTML
const mapsRoutes = require('./maps-routes');
app.use('/', mapsRoutes);

// Flight lookup (AeroDataBox via RapidAPI) for Calendar → Add a flight —
// key server-side only; 503 without it and the dialog takes manual entry.
app.use('/', require('./flight-routes'));

// Smart Booking locations — a client's known service locations and a
// clinician's remembered non-client destinations (migration 072)
app.use('/', require('./client-location-routes'));
app.use('/', require('./travel-sync-routes'));   // travel legs mirrored to Outlook (073)

// Resource Hub (governed clinical resource repository; backend-enforced RBAC)
app.use('/', require('./resources-routes'));

// Resource Hub R2 (learning, standards, PD/CPD; separate module — R1 untouched)
app.use('/', require('./resource-hub-r2-routes'));
app.use('/', require('./resource-library-routes'));
// Controlled instrument register + unresolved-source review queue. Mounted
// after the hub router so it shares the same /api/rh2 namespace and auth.
app.use('/', require('./instrument-register-routes'));
// Ingestion register — administrative accounting for the catalogued source
// vault. Owner/admin only, and deliberately not part of any staff-facing
// listing: it records what was decided about material that mostly must NOT
// become a resource.
app.use('/', require('./resource-ingestion-routes'));
app.use('/', require('./opa-routes'));
// "Which Splose practitioner am I?" — self-service link/unlink of the one
// column every practitioner-scoped Splose read and write keys off.
app.use('/', require('./splose-link-routes'));
// Opal Assist — the practice-wide assistant (backend/assist/*). The model
// only ever sees tokens: see assist-routes.js and assist-deidentify.js.
app.use('/', require('./assist-routes'));
app.use('/', require('./opa-offline-routes'));
app.use('/', require('./assist-offline-routes'));
app.use('/', require('./store-search-routes'));

// Interactive induction — per-user tutorial progress (module catalogue is
// code-owned in frontend/current/induction-modules.js, required directly)
app.use('/', require('./tutorial-routes'));
app.use('/', require('./walkthrough-routes'));

// Owner-controlled learning: workflow library, versioned assignments,
// per-employee progress (owner admin surface + employee My Learning)
app.use('/', require('./learning-routes'));
// The Owner's induction assistant: chat with tools that build inductions
// and walkthroughs through the learning validators (backend/ai policy:
// induction_assistant). Mounted after the learning routes it extends.
app.use('/', require('./induction-assistant-routes'));
// Development only: the shell posts its load-time long tasks here so a slow
// refresh can be diagnosed from the server log. Never mounted elsewhere.
if (process.env.NODE_ENV === 'development') app.use('/', require('./dev-perf-routes'));

// ── Onboarding Packages ───────────────────────────────────────────────────
// The employee router is mounted FIRST because it owns the PUBLIC
// /api/onboarding-invite/* endpoints. The management routers each apply
// requireAuth across the whole /api/onboarding prefix, and mounting one of
// those first would 401 the invitation-acceptance page before it was reached.
app.use('/', require('./onboarding-employee-routes'));
// The journey router (starter packs, returned documents, extraction, account
// provisioning) is mounted BEFORE onboarding-routes for the same reason the
// employee router goes first: it owns the unauthenticated
// /api/onboarding/starter-pack/download link, which a new starter follows
// before they have an account, and onboarding-routes applies requireAuth
// across the whole /api/onboarding prefix.
app.use('/', require('./onboarding-workflow-routes'));
// The three-stage journey (offer → documentation → induction).
app.use('/', require('./onboarding-journey-routes'));
app.use('/', require('./onboarding-pack-routes'));
app.use('/', require('./onboarding-returns-routes'));
app.use('/', require('./onboarding-payroll-routes'));
app.use('/', require('./onboarding-defaults-routes'));
app.use('/', require('./onboarding-package-docs-routes'));
app.use('/', require('./onboarding-assignment-routes'));
app.use('/', require('./onboarding-library-routes'));
app.use('/', require('./onboarding-routes'));

// Travel Logbook (read-only Splose aggregation, role-scoped server-side)
app.use('/', require('./travel-routes'));

// Splose draft-and-publish sync (migration 058): queued calendar changes,
// "Sync Splose" publishing, and alerts for changes made inside Splose.
app.use('/', require('./splose-sync-routes'));
// Sync settings (081): per-direction Outlook/Splose sync choices and "Sync now".
app.use('/', require('./sync-settings-routes'));
// Block review (086): blocks booked straight into Outlook/Splose, classified
// and settled so billing and travel can use them.
app.use('/', require('./block-review-routes'));

// Snapshot Day (personal reminders + daily tasks; strictly user-scoped)
app.use('/', require('./snapshot-routes'));
app.use('/', require('./scheduler-routes'));

// Mobile companion API (own-day aggregates + voice-note drafts; local data
// only — never calls Splose/Outlook/Xero/AI; strictly caller-scoped)
app.use('/', require('./mobile-routes'));

// Case-note drafts (voice-to-case-note; clinical AI behind a fail-closed
// server-side provider; strictly caller-scoped; drafts only)
app.use('/', require('./case-note-routes'));

// AI security status (owner/admin only; configuration and boundary health —
// never credentials, never clinical content). See docs/AI_SECURITY_ARCHITECTURE.md
app.use('/', require('./ai-security-routes'));

// Purchase requests (Resource Hub V1; admin gets a stripped operational view)
app.use('/', require('./purchases-routes'));

// Opal Portal support — internal ticketing & feedback (all roles report;
// admin/owner triage). Soft states only; attachments stay private.
app.use('/', require('./support-routes'));

// Waitlist — owner/admin operational list (no therapy data). File
// attachments are off unless WAITLIST_ATTACHMENTS_ENABLED=true; downloads stay private.
app.use('/', require('./waitlist-routes'));

// Functional Capacity Assessment reports (therapist-composed DOCX from the
// Opal template; org-scoped client profiles; own-only drafts; no external AI)
app.use('/', require('./fca-routes'));

// Progress note letters — the same composition machinery as the FCA report,
// pointed at the progress-note-letter template (own-only drafts, no external AI)
app.use('/', require('./letter-routes'));

// Resource Hub → Templates. Completes an Opal master in the portal, then
// exports a document that no longer depends on it: templates/export-boundary.js
// strips every OPAL_ binding and master prompt, keeps the resolved values, and
// leaves anything unfinished as a standalone Word/PDF field. Same clinical
// guards and the same client readers as /api/fca — own-only, org-scoped.
app.use('/', require('./templates-routes'));

// WHODAS 2.0 (36-item) digital assessment. Every route 404s unless
// ENABLE_WHODAS_ASSESSMENT === 'true' — the instrument is WHO copyright and
// release is gated on licensing clearance (docs/whodas/03_LICENSING_COMPLIANCE.md).
app.use('/', require('./whodas-routes'));

// Assessment framework: the catalogue, per-client history across instruments,
// and share preparation. Deliberately NOT feature-gated — it must be able to
// say that an instrument's module is switched off. It exposes no item wording
// and no scoring rules; administration stays in the instrument's own module.
app.use('/', require('./assessments-routes'));

// Interview Preparation — structured recruitment interviews (owner-owned;
// delegable to an authorised admin one permission at a time). Every route
// requires `interviews.access`, which no role but owner holds by default, so
// the whole namespace 403s for anyone the Owner has not authorised.
// Recruitment data: deliberately unrelated to any clinical surface.
app.use('/', require('./interview-routes'));

// Referral program — business contacts, a human review queue and public-source
// discovery. Every route requires `referrals.view`, which only the Owner holds
// by default; /api/referrals/restricted/* (client-derived) is owner-only by role.
app.use('/', require('./referral-routes'));

// Accounting / Xero module (owner-only; every route enforces role server-side)
const accountingRoutes = require('./accounting-routes');
app.post('/api/accounting/webhooks/xero', accountingRoutes.xeroWebhookHandler);
app.use('/', accountingRoutes);
// Finance portal — dashboard, payroll, invoicing (owner-only, read-only over Xero)
app.use('/', require('./finance-routes'));
// Invoicing — calendar-driven NDIS invoices, travel + rural trip billing (manage_billing)
// Calendar billing-status icons (read-only, manage_billing)
app.use('/', require('./event-billing-status-routes'));
app.use('/', require('./finalisation-routes'));
app.use('/', require('./invoicing-routes'));

console.log('✅ Routes registered');

// Boot up the server and listen for requests

const PORT = process.env.PORT || 5000;

// (Application Insights is initialised at the very top of this file — it
// must patch http before the server module loads.)

// Staged-integration switchboard — logged at boot so every environment's
// posture is visible in its logs (values only, never secrets).
log.info('feature flags', require('./feature-flags').featureFlagState());
log.info('finance flags', require('./finance-flags').financeFlagState());

// ===== WHODAS 2.0 TEMPLATE INTEGRITY =====
// The WHO source PDFs are the document a clinician fills in and the base of
// every completed assessment. Their hashes are checked at boot, and the
// registry is synced, so a modified template can never quietly enter service.
// Only runs when the feature is enabled; a failure disables WHODAS rather than
// taking the whole portal down, because scheduling must keep working.
if (require('./feature-flags').isWhodasAssessmentEnabled()) {
  const whodasRegistry = require('./whodas/template-registry');
  const whodasLog = createLogger('whodas');

  const templates = whodasRegistry.verifyTemplates();
  const maps = whodasRegistry.verifyFieldMaps();

  if (!templates.ok || !maps.ok) {
    whodasLog.error('WHODAS templates failed integrity verification — feature will not serve', {
      templateFailures: templates.failures,
      fieldMapFailures: maps.failures,
    });
    process.env.ENABLE_WHODAS_ASSESSMENT = 'false';
  } else {
    whodasRegistry.syncTemplates(db.pool, { logger: whodasLog }).catch((err) => {
      whodasLog.error('WHODAS template registry sync failed — feature will not serve', {
        error: err.message,
      });
      process.env.ENABLE_WHODAS_ASSESSMENT = 'false';
    });
  }
}

// ===== GRACEFUL SHUTDOWN =====
// App Service / container platforms send SIGTERM before recycling. Flip the
// readiness probe first so the load balancer drains us, then close the HTTP
// server and the DB pool. A hard deadline guarantees exit.
let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  setDraining(true); // /ready now returns 503 so the LB stops routing to us
  log.info(`${signal} received — draining connections`);
  io.close();
  server.close(() => {
    db.pool.end()
      .catch(() => {})
      .finally(() => process.exit(0));
  });
  setTimeout(() => {
    log.warn('shutdown deadline reached — forcing exit');
    process.exit(0);
  }, 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// ===== PROCESS-LEVEL FAILURE BACKSTOPS =====
// A rejected background promise (poller tick, webhook fan-out) must not kill
// the portal — log it, count it, keep serving. A truly uncaught synchronous
// exception is unrecoverable state: log and exit so the platform restarts us.
process.on('unhandledRejection', (reason) => {
  log.error('Unhandled promise rejection', {
    error: reason instanceof Error ? reason : String(reason),
  });
  telemetry.trackException(reason);
});
process.on('uncaughtException', (err) => {
  log.error('Uncaught exception — exiting for platform restart', { error: err });
  telemetry.trackException(err);
  process.exit(1);
});

// Verify the AI security boundary before accepting traffic. A failed check
// disables AI for the life of the process — a clinical system with an
// unverifiable safety boundary should decline to use AI rather than proceed
// and hope. See docs/AI_SECURITY_ARCHITECTURE.md.
require('./ai/ai-self-check').runAndReport();

server.listen(PORT, () => {
  console.log(`
╔════════════════════════════════════════════════════╗
║     THERAPY SCHEDULER BACKEND STARTED              ║
╠════════════════════════════════════════════════════╣
║  Server running on: http://localhost:${PORT}        ║
║  Environment: ${process.env.NODE_ENV || 'development'}                    ║
║  Real-time syncing: READY                          ║
║  Database: PostgreSQL (pending connection)         ║
║  OAuth: Microsoft Graph API (pending setup)        ║
╚════════════════════════════════════════════════════╝
  `);

  // ── Onboarding Packages ─────────────────────────────────────────────────
  // Seed the compliance registry, document library, requirement templates and
  // the six starter packages. Idempotent by code: it refreshes definitions and
  // never touches a package the Owner has edited or an assignment in flight.
  require('./onboarding-seed').seedOnboarding()
    .then((r) => { if (r && !r.skipped) log.info('onboarding catalogue ready', r); })
    .catch((err) => log.error('onboarding seed failed', { error: err }));

  // Daily credential-expiry sweep: warns at 90/60/30/7 days, marks lapsed
  // records, and schedules recurring statutory re-issues (the CEIS cadence).
  // In-process like the existing pollers; single-instance assumption noted in
  // onboarding-expiry.js.
  require('./onboarding-expiry').startExpiryScheduler();

  // Invoicing: draft the current week every night (billing/run-jobs.js, migration
  // 096) so Monday's "Create drafts" only tops up. Off with INVOICING_AUTO_DRAFTS=off.
  // Calendar changes re-price drafts within seconds (migration 105); screens
  // learn which invoices changed from GET /api/invoicing/live.
  require('./billing/run-jobs').startAutoDrafts();

  // Resource Library recycle bin: anything deleted more than 90 days ago is
  // purged daily (rows, then the stored bytes nothing else still references).
  // Same in-process, single-instance pattern as the expiry sweep above.
  require('./resource-recycle-bin').startRecycleBinScheduler();

  // Health alerts: failed overnight drafts, Splose sends, invoice updates and
  // bursts of failed sign-ins reach a person (HEALTH_ALERT_EMAIL). Off with HEALTH_ALERTS=off.
  require('./health-alerts').start();
});

// ===== BACKGROUND DELTA SYNC POLLER =====
// Every 5 minutes: ask Microsoft Graph "what changed?" and upsert/delete
// only the events that actually changed. Runs for every authenticated user.

const DELTA_SYNC_INTERVAL_MS = 90 * 1000; // 90 seconds

// Get a valid access token for the user, refreshing if expired.
//
// DECRYPTS DEFENSIVELY: callers hand this rows from raw SQL (the delta and
// Splose pollers SELECT token columns directly), which return the AES-GCM
// "enc:…" ciphertext when TOKEN_ENCRYPTION_KEY is set. decrypt() passes
// plaintext values through unchanged, so this is a no-op in environments
// without the key. Found on staging: Graph received "Bearer enc:…" → 401 on
// every sync cycle, while development (no key, plaintext at rest) worked.
async function getValidTokenForUser(user) {
  const outlookApi = require('./outlook-oauth');
  const { decrypt } = require('./crypto-utils');
  const now = new Date();
  const expiresAt = user.token_expires_at ? new Date(user.token_expires_at) : null;
  const isExpired = !expiresAt || (expiresAt - now) < 60 * 1000; // refresh if < 1 min left

  if (!isExpired) return decrypt(user.access_token);

  if (!user.refresh_token) throw new Error('No refresh token stored — user must re-authenticate');

  console.log(`🔁 Refreshing token for ${user.email}...`);
  const refreshed = await outlookApi.refreshAccessToken(decrypt(user.refresh_token));
  await db.updateUserTokens(user.id, refreshed.accessToken, refreshed.refreshToken, refreshed.expiresIn);
  console.log(`✅ Token refreshed for ${user.email}`);
  return refreshed.accessToken;
}

const { classifyEventType } = require('./sync-utils');

let deltaRunning = false; // prevent overlapping runs
// Track how many delta-sync cycles have run per user so we can trigger
// periodic full reconciliation without a separate timer.
const _reconcileCounter = {};

async function runDeltaSyncForAllUsers(opts = {}) {
  // opts.manual  — a person pressed "Sync now": Outlook → portal runs even when
  //                set to manual-only (never when switched off).
  // opts.userId  — run for one person only (Sync settings page).
  // Aggregate stats returned to the manual "Sync now" route (and useful in logs).
  const stats = {
    skipped: false, usersProcessed: 0, usersHeld: 0, skippedOld: 0,
    upserted: 0, cancelled: 0, removed: 0,
    blockedDeletions: 0, warnings: [], errors: [],
  };
  const syncPrefs = require('./sync-preferences');
  const manual = !!(opts && opts.manual === true);
  const onlyUserId = opts && opts.userId ? String(opts.userId) : null;
  if (deltaRunning) {
    console.log('⏭️  Delta sync already running — skipping this tick');
    stats.skipped = true;
    return stats;
  }
  deltaRunning = true;

  try {
    const result = await db.pool.query(
      // Only live accounts (audit M-4): a suspended or deactivated user's tokens
      // must not be refreshed, nor their calendar read, every cycle.
      `SELECT id, email, access_token, refresh_token, token_expires_at FROM users
        WHERE access_token IS NOT NULL
          AND is_active = TRUE AND account_status = 'active'`
    );
    if (result.rows.length === 0) { deltaRunning = false; return stats; }

    const outlookApi = require('./outlook-oauth');

    for (const user of result.rows) {
      if (onlyUserId && String(user.id) !== onlyUserId) continue;
      try {
        // Sync settings (081): Outlook → portal off, or manual-only on a timer
        // tick, skips this person. The delta token is kept, so turning it back
        // on catches up on everything that changed meanwhile.
        const prefs = await syncPrefs.effectiveOrNull(db, user.id);
        if (!syncPrefs.allows(prefs, 'outlook_to_portal', { manual })) { stats.usersHeld++; continue; }
        const accessToken = await getValidTokenForUser(user);
        const state = await db.getDeltaState(user.id);
        const storedToken = state ? state.delta_token : null;

        const delta = await outlookApi.getOutlookCalendarDelta(
          accessToken,
          storedToken
        );
        const { deleted, deltaToken: newToken } = delta;
        // Outlook events before the sync-from date stay out of the portal.
        const cut = await syncPrefs.applyOutlookCutoff(db, user.id, delta.changed, prefs.outlook_to_portal.syncFrom);
        const changed = cut.kept;
        stats.skippedOld += cut.skippedOld;

        let upserted = 0, cancelled = 0, removed = 0;

        // Process in batches of 20 to avoid serialising thousands of DB
        // roundtrips (a ±2-year re-bootstrap previously froze the server by
        // awaiting 5,000+ upserts one at a time).
        const BATCH = 20;
        for (let i = 0; i < changed.length; i += BATCH) {
          await Promise.all(changed.slice(i, i + BATCH).map(async ev => {
            // A recurring series' master is a pattern, not a slot (occurrences carry the times).
            if (ev.type === 'seriesMaster') return;
            if (ev.isCancelled) {
              const g = await db.softDeleteEventByOutlookId(user.id, ev.outlookId);
              if (g) cancelled++;
            } else {
              await db.upsertOutlookEvent(user.id, {
                ...ev,
                eventType: classifyEventType(ev.categories || [], ev.isTeamsMeeting || false),
              });
              upserted++;
            }
          }));
        }
        // ── Deletion-volume guard on the @removed batch ────────────────────
        // A legitimate delta rarely deletes many events at once; a huge batch
        // usually means an upstream anomaly. When blocked we also skip saving
        // the new delta token so the SAME deletions are re-presented next tick
        // (delta tokens are consume-once) — nothing is lost, an owner is
        // notified, and manual cleanup can confirm a genuine mass-change.
        let deltaDeletionsBlocked = false;
        // Only @removed ids that still have a LIVE local row are deletions to
        // judge. The portal's own cancellations come back here too (it deleted
        // them from Outlook itself) and are already tombstoned locally — they
        // are acknowledged, never counted, so they cannot trip the guard.
        let toDelete = deleted;
        if (deleted.length > 0) {
          const { partitionDeltaRemovals } = require('./sync-safety');
          const rows = await db.pool.query(
            `SELECT outlook_id, is_deleted FROM events WHERE user_id = $1 AND outlook_id = ANY($2::text[])`,
            [user.id, deleted.map(String)]);
          ({ toDelete } = partitionDeltaRemovals(deleted, rows.rows));
        }
        if (toDelete.length > 0) {
          const { assessDeletionSafety, recordSafetyBlock } = require('./sync-safety');
          const linked = await db.pool.query(
            `SELECT COUNT(*) AS n FROM events
             WHERE user_id = $1 AND source = 'outlook' AND outlook_id IS NOT NULL
               AND (is_deleted IS NULL OR is_deleted = FALSE)`, [user.id]);
          const verdict = assessDeletionSafety({
            source: 'outlook_delta',
            fetchComplete: !!newToken, // delta paging finished ⇒ Graph returned a deltaLink
            liveCount: Number(linked.rows[0].n) - toDelete.length,
            deletionCandidates: toDelete.length,
            localLinkedCount: Number(linked.rows[0].n),
            explicitRemovals: true, // Graph named each @removed id
          });
          if (!verdict.safe) {
            deltaDeletionsBlocked = true;
            await recordSafetyBlock(
              { db, storeNotification: (...a) => require('./app-routes').storeNotification(...a) },
              { source: 'outlook_delta', reason: verdict.reason, stats: verdict.stats, userId: user.id }
            );
          }
        }
        if (!deltaDeletionsBlocked) {
          for (let i = 0; i < toDelete.length; i += BATCH) {
            await Promise.all(toDelete.slice(i, i + BATCH).map(async outlookId => {
              const g = await db.softDeleteEventByOutlookId(user.id, outlookId);
              if (g) removed++;
            }));
          }
        }
        if (newToken && !deltaDeletionsBlocked) await db.saveDeltaState(user.id, newToken);

        // Intake (1 Dec 2026): new or changed Outlook blocks are classified now,
        // not only when someone opens "To check" — so they are held from billing.
        if (upserted > 0) {
          const br = await require('./block-review-routes').sweepForUser(user.id, { log: (m) => console.warn(`[block-review] ${m}`) });
          if (br.classified) io.to(`user:${user.id}`).emit('blockReviewChanged', { classified: br.classified });
        }

        stats.usersProcessed++;
        stats.upserted += upserted;
        stats.cancelled += cancelled;
        stats.removed += removed;
        if (deltaDeletionsBlocked) {
          stats.blockedDeletions += toDelete.length;
          stats.warnings.push({ userId: user.id, warning: 'deletions_blocked_by_safety', count: toDelete.length });
        }

        if (upserted > 0 || cancelled > 0 || removed > 0) {
          console.log(`🔄 [Auto delta] ${user.email}: +${upserted} updated, ${cancelled} cancelled, -${removed} removed`);
          // Emit only to the user whose calendar changed (private room) —
          // never broadcast to all connected clients.
          io.to(`user:${user.id}`).emit('calendarUpdated', { upserted, cancelled, removed });
        } else {
          console.log(`✅ [Auto delta] ${user.email}: no changes`);
        }

        // ── Periodic full reconciliation (every 60 cycles ≈ 90 min) ──────────
        // The delta poller only sees changes within the Graph delta window.
        // Events deleted in Outlook outside that window never trigger @removed,
        // so they accumulate as ghost rows. Every 60 cycles we fetch a ±90-day
        // window from Outlook and soft-delete any local rows not in the result.
        _reconcileCounter[user.id] = (_reconcileCounter[user.id] || 0) + 1;
        if (_reconcileCounter[user.id] % 60 === 0) {
          try {
            const outlookApiReconcile = require('./outlook-oauth');
            const now = new Date();
            const recStart = new Date(now.getTime() - 90 * 86400000).toISOString();
            const recEnd   = new Date(now.getTime() + 90 * 86400000).toISOString();
            const liveEvents = await outlookApiReconcile.getOutlookCalendarEvents(accessToken, recStart, recEnd);
            const liveIds = liveEvents.map(e => e.outlookId).filter(Boolean);
            // Threshold-guarded: empty/truncated fetches and abnormal drops
            // block the whole batch, audit, and notify — nothing is deleted.
            const result = await db.reconcileOutlookWindowSafe(user.id, recStart, recEnd, liveIds, {
              fetchComplete: liveEvents._fetchComplete !== false,
              source: 'outlook_reconcile',
            });
            if (result.blocked) {
              const { recordSafetyBlock } = require('./sync-safety');
              await recordSafetyBlock(
                { db, storeNotification: (...a) => require('./app-routes').storeNotification(...a) },
                { source: 'outlook_reconcile', reason: result.reason, stats: result.stats, userId: user.id }
              );
            } else {
              console.log(`🔍 [Auto reconcile] ${user.email}: ±90 days, ${liveIds.length} live, ${result.pruned.length} pruned`);
            }
          } catch (reconErr) {
            console.warn(`⚠️  Auto reconcile error for ${user.email}:`, reconErr.message);
          }
        }
      } catch (userErr) {
        const status = userErr.response?.status;
        if (status === 400 || status === 410) {
          // Stale/invalid delta token — clear it so next run bootstraps fresh
          console.warn(`⚠️  Delta token invalid for ${user.email} (${status}) — clearing token, will re-bootstrap next tick`);
          try { await db.saveDeltaState(user.id, null); } catch (_) {}
          stats.warnings.push({ userId: user.id, warning: 'delta_token_reset' });
        } else {
          // Include the Graph error CODE (InvalidAuthenticationToken,
          // MailboxNotEnabledForRESTAPI, …) — an HTTP status alone cost a
          // diagnosis round-trip on staging. Codes are not sensitive.
          const graphCode = userErr.response?.data?.error?.code || null;
          console.error(`⚠️  Delta sync failed for ${user.email}:`, userErr.message,
            graphCode ? `(graph: ${graphCode})` : '');
          // userId + message only — never tokens or event content
          stats.errors.push({ userId: user.id, message: userErr.message, graphCode });
          telemetry.trackException(userErr, { component: 'outlook_delta_sync', userId: user.id, graphCode });
        }
      }
    }
  } catch (err) {
    console.error('⚠️  Delta poller error:', err.message);
    stats.errors.push({ message: err.message });
    telemetry.trackException(err, { component: 'outlook_delta_poller' });
  } finally {
    deltaRunning = false;
  }
  return stats;
}

// Expose the runner for the manual "Sync now" route (app-routes reads this
// via req.app.get so tests can inject a stub without loading server.js).
app.set('forceSyncRunner', runDeltaSyncForAllUsers);

// Start Outlook delta poller after DB is ready
setTimeout(() => {
  console.log('⏱️  Background Outlook delta sync started (every 90 seconds)');
  setInterval(runDeltaSyncForAllUsers, DELTA_SYNC_INTERVAL_MS);
  runDeltaSyncForAllUsers();
}, 5000);

// Outlook push sweep (migration 100): portal-made events whose Outlook create
// or update failed are retried with backoff. Advisory-locked, so only one app
// instance pushes at a time; inert while ENABLE_OUTLOOK_WRITE is off.
setTimeout(() => {
  const outlookPushSweep = require('./outlook-push-sweep');
  console.log(`⏱️  Outlook push sweep started (every ${outlookPushSweep.SWEEP_INTERVAL_MS / 60000} minutes)`);
  outlookPushSweep.startTimer(outlookPushSweep.defaultDeps());
}, 20000);

// ===== SPLOSE BACKGROUND POLLER =====
// Extracted to splose-poller.js (dependency-injected, unit-tested). Detects
// Splose-side cancellations every 15 minutes and converges local + Outlook.
// Deletions run behind sync-safety thresholds — an empty/truncated/anomalous
// Splose response blocks the whole batch, audits, and notifies owners.
//
// OUTLOOK-ONLY MIRROR (2026-08): the calendar integration is Outlook-only —
// the app and Outlook mirror each other; Splose serves patient/client data
// only. This poller (the last Splose→calendar feed) is therefore gated behind
// ENABLE_SPLOSE_CALENDAR_SYNC, which fails closed to OFF in every environment.
// The module is kept intact so the legacy coupling can be re-enabled with the
// env flag if ever needed. Historical Splose-sourced events already in the DB
// remain — they are simply no longer refreshed.

const SPLOSE_POLL_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes
if (require('./feature-flags').isSploseCalendarSyncEnabled()) {
  const { createSplosePoller } = require('./splose-poller');
  const { runSploseSync } = createSplosePoller({
    db,
    sploseApi: require('./splose-api'),
    outlookApi: require('./outlook-oauth'),
    io,
    getValidTokenForUser,
    storeNotification: (...args) => require('./app-routes').storeNotification(...args),
  });

  // Start Splose poller 8 seconds after boot to avoid hammering on startup
  setTimeout(() => {
    console.log('⏱️  Background Splose cancellation sync started (every 15 minutes)');
    setInterval(runSploseSync, SPLOSE_POLL_INTERVAL_MS);
    runSploseSync();
  }, 8000);
} else {
  console.log('ℹ️  Splose calendar sync disabled (ENABLE_SPLOSE_CALENDAR_SYNC=false) — calendar is Outlook-only; Splose serves patient data only');
}

// ── Splose WATCHER (migration 058) ──────────────────────────────────────────
// Every 2 minutes: compare Splose against the portal's Splose-linked events
// and record anything cancelled, moved, deleted or newly created inside
// Splose. Alerts only — it never changes an event on its own; the user
// confirms each one in the calendar. Off when the draft-sync flag is off or
// there is no API key.
const SPLOSE_WATCH_INTERVAL_MS = 2 * 60 * 1000;
// The practice key may live in the database now (migration 069) — load it
// into the client first, then decide whether there is anything to watch.
// The watcher checks isConfigured() on every run, so an Owner disconnecting
// Splose in Settings stops it without a restart.
require('./splose-credentials').apply().then((conn) => {
  const sploseApi = require('./splose-api');
  console.log(`🔑 Splose connection: ${conn.source}`);
  if (require('./feature-flags').isSploseDraftSyncEnabled() && sploseApi.isConfigured()) {
    const { createWatcher } = require('./splose-draft-sync');
    const syncPrefs = require('./sync-preferences');
    const watcher = createWatcher({
      db, sploseApi, io,
      log: (m) => console.log('👀 ' + m),
      // Sync settings (081): a new Splose appointment is only offered when
      // Splose → portal is on and it is on or after the sync-from date, and is
      // brought in without asking when that direction runs automatically. A
      // portal booking is only flagged "not in Splose" when portal → Splose is
      // on for it. Moves and cancellations of linked appointments always ask.
      decideAlert: async (alert, userId) => (userId ? syncPrefs.alertDecision(await syncPrefs.effectiveOrNull(db, userId), alert) : 'keep'),
      autoApply: (alert, userId) => require('./sync-settings-routes')._backfill().autoImport(userId, alert.sploseAppointmentId),
    });
    app.set('sploseWatcher', watcher);
    const guarded = () => { if (sploseApi.isConfigured()) watcher.run().catch(() => {}); };
    setTimeout(() => {
      console.log('⏱️  Splose change watcher started (every 2 minutes)');
      setInterval(guarded, SPLOSE_WATCH_INTERVAL_MS);
      guarded();
    }, 12000);
    // Changes left half-sent by a restart go back to the review list (database only).
    const recover = () => require('./splose-draft-sync').recoverInterrupted(db)
      .then((r) => {
        if (r.recovered) console.warn(`⚠️  Splose: ${r.recovered} interrupted change(s) returned to the review list`);
        if (r.waiting) console.warn(`⚠️  Splose: ${r.waiting} change(s) still held by a send that has not finished after 10 minutes. If this repeats, restart the app`);
      })
      .catch((e) => console.error('Splose interrupted-change check failed:', e.message));
    setTimeout(recover, 15000);
    setInterval(recover, 5 * 60 * 1000);
  } else {
    console.log('ℹ️  Splose change watcher off (ENABLE_SPLOSE_DRAFT_SYNC=false or Splose not connected)');
  }
}).catch((err) => console.error('Splose connection load failed:', err.message));

// ===== OUTLOOK WEBHOOK INFRASTRUCTURE =====
// When WEBHOOK_BASE_URL is set in .env, the server registers a Microsoft Graph
// change-notification subscription so Outlook pushes calendar changes in real
// time instead of relying solely on the 90-second poll.
//
// Required env vars:
//   WEBHOOK_BASE_URL     e.g. https://your-app.example.com  (no trailing slash)
//   WEBHOOK_CLIENT_STATE A random secret string for request verification
//
// Subscriptions expire after ~3 days; the renewal job below keeps them alive.

// subscriptionId → userId — shared with the receiver via webhook-state.js.
// Also hand our Socket.IO server to the shared module so the webhook receiver
// can emit without require('./server').
const { webhookSubscriptions: _webhookSubscriptions, setIo: _setWebhookIo } = require('./webhook-state');
_setWebhookIo(io);

async function registerOutlookWebhook(userId, accessToken) {
  const webhookUrl    = `${process.env.WEBHOOK_BASE_URL}/api/webhooks/outlook`;
  const clientState   = process.env.WEBHOOK_CLIENT_STATE || 'opal-scheduler-webhook';
  const expiresAt     = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000); // 3 days
  try {
    const axios = require('axios');
    const resp  = await axios.post(
      'https://graph.microsoft.com/v1.0/subscriptions',
      {
        changeType:           'created,updated,deleted',
        notificationUrl:      webhookUrl,
        resource:             '/me/calendar/events',
        expirationDateTime:   expiresAt.toISOString(),
        clientState,
      },
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    const subId = resp.data.id;
    _webhookSubscriptions.set(subId, userId);
    console.log(`🔔 Outlook webhook registered for user ${userId}: ${subId} (expires ${expiresAt.toDateString()})`);
    return subId;
  } catch (err) {
    console.warn('⚠️  Webhook registration failed (non-fatal):', err.response?.data?.error?.message || err.message);
    return null;
  }
}

async function renewOutlookWebhooks() {
  if (!process.env.WEBHOOK_BASE_URL) return;
  const clientState = process.env.WEBHOOK_CLIENT_STATE || 'opal-scheduler-webhook';
  const expiresAt   = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
  const axios       = require('axios');

  for (const [subId, userId] of _webhookSubscriptions) {
    try {
      const { rows } = await db.pool.query(
        'SELECT access_token, token_expires_at, refresh_token FROM users WHERE id = $1', [userId]
      );
      if (!rows.length) continue;
      const accessToken = await getValidTokenForUser(rows[0]);
      await axios.patch(
        `https://graph.microsoft.com/v1.0/subscriptions/${subId}`,
        { expirationDateTime: expiresAt.toISOString() },
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      console.log(`🔔 Webhook subscription renewed: ${subId}`);
    } catch (err) {
      // Subscription may have expired — re-register
      console.warn(`⚠️  Webhook renewal failed for ${subId}, attempting re-registration`);
      _webhookSubscriptions.delete(subId);
      const { rows } = await db.pool.query(
        'SELECT id, access_token, token_expires_at, refresh_token FROM users WHERE id = $1', [userId]
      ).catch(() => ({ rows: [] }));
      if (rows.length) {
        const accessToken = await getValidTokenForUser(rows[0]).catch(() => null);
        if (accessToken) await registerOutlookWebhook(userId, accessToken);
      }
    }
  }
}

// Place new induction packs (backend/induction-packs/) in each organisation's
// Assign Learning as drafts — once per pack, never re-adding a deleted draft —
// then bring revised packs up to date, leaving alone any induction that was
// edited in the portal or has been assigned.
setTimeout(async () => {
  if (String(process.env.INDUCTION_PACKS_AUTOPLACE || '').toLowerCase() === 'false') return;
  try {
    await require('./learning-routes').autoPlaceInductionPacks();
    await require('./scripts/import-induction-packs').refreshHosted(false);
  } catch (err) {
    console.warn('⚠️  Induction pack placement error:', err.message);
  }
}, 10000);

// Register webhooks after startup (only when WEBHOOK_BASE_URL is configured)
setTimeout(async () => {
  if (!process.env.WEBHOOK_BASE_URL) {
    console.log('ℹ️  WEBHOOK_BASE_URL not set — using polling only (set it for real-time Outlook sync)');
    return;
  }
  try {
    const { rows } = await db.pool.query(
      `SELECT id, access_token, token_expires_at, refresh_token FROM users
        WHERE access_token IS NOT NULL AND access_token != '' AND is_active = TRUE`
    );
    for (const user of rows) {
      const accessToken = await getValidTokenForUser(user).catch(() => null);
      if (accessToken) await registerOutlookWebhook(user.id, accessToken);
    }
  } catch (err) {
    console.warn('⚠️  Webhook startup registration error:', err.message);
  }
}, 10000);

// Renew subscriptions every 2 days (well before the 3-day expiry)
setInterval(renewOutlookWebhooks, 2 * 24 * 60 * 60 * 1000);

// ── AI warm-up: the directory, the fingerprints and the model path are made ready
// in the background, so the first person to ask never waits on a cold start.
require('./assist/warmup').start();

// ── Opal Assist retention: expired conversations go daily and at boot ───────
{
  const { purgeExpired, RETENTION_DAYS } = require('./assist-routes');
  const run = () => purgeExpired().then((n) => { if (n) console.log(`🧹 Opal Assist: ${n} conversation(s) past ${RETENTION_DAYS} days purged`); })
    .catch((err) => { if (!/relation .* does not exist/i.test(err.message)) console.warn('Opal Assist purge failed:', err.message); });
  setTimeout(run, 20000);
  setInterval(run, 24 * 60 * 60 * 1000).unref();
}

// ── Waitlist retention: removed rows/files purged daily — OFF unless
// WAITLIST_PURGE_REMOVED_AFTER_DAYS is set (the period is the owner's call).
{
  const { purgeRemoved, purgeAfterDays } = require('./waitlist-routes');
  const run = () => {
    if (!purgeAfterDays()) return;
    purgeRemoved().then((r) => { if (r.files || r.entries || r.failed) console.log(`🧹 Waitlist: purged ${r.entries} removed row(s), ${r.files} file(s); ${r.failed} kept for retry`); })
      .catch((err) => { if (!/relation .* does not exist/i.test(err.message)) console.warn('Waitlist purge failed:', err.message); });
  };
  setTimeout(run, 25000).unref();
  setInterval(run, 24 * 60 * 60 * 1000).unref();
}

// ── Opa push notifications (leave-now + evening notes owing) ───────────────
// Inert unless PUSH_NOTIFICATIONS_ENABLED=true and APNS_* are set.
require('./push/push-jobs').start();

// ===== FRIDAY LOCATION ALARM CRON =====
// Fires every Friday at 16:00 AWST (08:00 UTC, since AWST = UTC+8).
// For each user whose notification_preferences.locationAlarm is not false,
// checks if their next-week work_location_schedule is missing any day and,
// if so, stores a durable notification nudging them to fill it in.

const { storeNotification } = require('./app-routes');

async function runLocationAlarmCheck() {
  const now = new Date();
  // Only fire on Fridays (UTC day 5 = Friday)
  if (now.getUTCDay() !== 5) return;

  console.log('⏰ Friday location alarm check running…');

  // Compute next week's Monday in YYYY-Www format (ISO week key)
  const msPerDay   = 86400000;
  const nextMonUTC = new Date(now);
  // Advance to next Monday (UTC)
  const todayUTCDay = now.getUTCDay(); // 5 = Friday
  nextMonUTC.setUTCDate(now.getUTCDate() + (8 - todayUTCDay)); // +3 days from Fri
  nextMonUTC.setUTCHours(0, 0, 0, 0);

  // ISO week key matching the frontend's weekKeyFor() logic: "YYYY-Www"
  function isoWeekKey(date) {
    // Use the Thursday-based ISO week number
    const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    const day = d.getUTCDay() || 7; // make Sunday = 7
    d.setUTCDate(d.getUTCDate() + 4 - day); // Thursday of this week
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    const weekNum = Math.ceil((((d - yearStart) / msPerDay) + 1) / 7);
    return `${d.getUTCFullYear()}-W${String(weekNum).padStart(2, '0')}`;
  }

  const nextWeekKey = isoWeekKey(nextMonUTC);
  const WL_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri'];

  try {
    const { rows: users } = await db.pool.query(
      `SELECT id, email, notification_preferences, work_location_schedule
         FROM users
        WHERE is_active = TRUE`
    );

    for (const user of users) {
      const prefs = user.notification_preferences || {};
      // Default is ON — only skip if explicitly disabled
      if (prefs.locationAlarm === false) continue;

      const schedule  = user.work_location_schedule || {};
      const nextWeek  = schedule[nextWeekKey] || {};
      const missingDays = WL_DAYS.filter(d => !nextWeek[d]);

      if (missingDays.length === 0) continue; // all set — no notification needed

      // storeNotification is idempotent by type, so re-running on the same Friday is safe
      if (typeof storeNotification === 'function') {
        await storeNotification(user.id, {
          type:          `location_alarm_${nextWeekKey}`,
          title:         'Set next week\'s work locations',
          message:       `${missingDays.length} day(s) not yet set for the week of ${nextWeekKey.replace('W', 'Week ')}. Open My Profile → Work location to fill them in — the scheduler uses these for travel estimates.`,
          severity:      'warning',
          relatedEntity: 'work_location',
        });
        console.log(`📍 Location alarm sent → ${user.email} (missing: ${missingDays.join(', ')})`);
      }
    }
  } catch (err) {
    console.error('Location alarm check error:', err.message);
  }
}

// Check once an hour — the actual day/time guard is inside the function.
// On startup, delay 10 s so the DB init pool is ready.
setTimeout(() => {
  setInterval(runLocationAlarmCheck, 60 * 60 * 1000);
  // Run immediately on startup so a Friday restart doesn't miss the window
  runLocationAlarmCheck().catch(() => {});
}, 10000);

// ===== GRACEFUL SHUTDOWN =====
// Clean up properly when server stops

process.on('SIGTERM', () => {
  console.log('SIGTERM signal received: closing HTTP server');
  server.close(() => {
    console.log('HTTP server closed');
    process.exit(0);
  });
});

module.exports = { app, io, _webhookSubscriptions, runDeltaSyncForAllUsers };
