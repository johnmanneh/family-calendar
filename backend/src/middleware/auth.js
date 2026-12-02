const { errorResponse } = require("../utils/response/responseHandlers");
const jwt = require("jsonwebtoken");
const pool = require("../config/db");

// verifyToken — Security pass-1 hardening
//
// • Header Authorization only: req.query.token is NO LONGER accepted.
//   SSE connections must use the short-lived ticket system
//   (POST /api/stream/ticket → GET /api/stream?ticket=).
//
// • token_version check: on every successful password reset the user's
//   token_version is incremented (migration V011).  JWTs embed the version
//   at issue time; any token whose version is lower than the stored value is
//   rejected so that old sessions are invalidated instantly.
//   Tokens that pre-date V011 (no token_version claim) are treated as version 0.

const RENEW_AFTER_SEC = 24 * 60 * 60;
// Even while used every day, a sign-in lasts at most 90 days: auth_time (the
// original sign-in) is carried through renewals and renewal stops after this.
const MAX_SESSION_SEC = 90 * 24 * 60 * 60;

const verifyToken = (req, res, next) => {
  const token = req.headers["authorization"]?.split(' ')[1];

  if (!token) {
    return errorResponse(res, 401, "No token provided, access denied");
  }

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return errorResponse(res, 401, "Invalid token");
  }

  pool.query('SELECT token_version FROM users WHERE id = $1', [decoded.id])
    .then(result => {
      if (result.rows.length === 0) {
        return errorResponse(res, 401, "Account no longer exists");
      }

      const dbVersion    = result.rows[0].token_version ?? 0;
      const tokenVersion = decoded.token_version       ?? 0;

      if (tokenVersion < dbVersion) {
        return errorResponse(res, 401, "Session expired, please log in again");
      }

      req.user = decoded;

      // Sliding session: a token older than a day is quietly swapped for a fresh
      // 7-day one, so people who use the app stay signed in, while a phone that
      // isn't used for 7 days still has to sign in again. Only ever issued after
      // the checks above (valid signature, current token_version), with the
      // version from the database, so a password reset still ends every session.
      const now = Math.floor(Date.now() / 1000);
      const ageSec = now - (decoded.iat || 0);
      const authTime = decoded.auth_time || decoded.iat || 0;
      if (ageSec > RENEW_AFTER_SEC && now - authTime < MAX_SESSION_SEC) {
        try {
          const fresh = jwt.sign({ id: decoded.id, token_version: dbVersion, auth_time: authTime }, process.env.JWT_SECRET, { expiresIn: '7d' });
          res.setHeader('X-Renewed-Token', fresh);
        } catch { /* renewal is best-effort */ }
      }
      next();
    })
    .catch(() => errorResponse(res, 500, "Server error"));
};

module.exports = verifyToken;
