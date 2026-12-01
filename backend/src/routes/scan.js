const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const verifyToken = require('../middleware/auth');
const { extract, importEvents, checkExisting } = require('../controllers/scan/scan');

// 20 scan requests per user per 15 minutes. Runs before verifyToken, so the
// user is read from a correctly signed token here; anything else counts per IP.
const scanLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: 'draft-6',
  legacyHeaders: false,
  keyGenerator: req => {
    try {
      const { id } = jwt.verify(req.headers.authorization?.split(' ')[1], process.env.JWT_SECRET);
      return `user:${id}`;
    } catch {
      return ipKeyGenerator(req.ip);
    }
  },
  message: { success: false, message: 'Too many scans — please try again later' },
});

router.post('/', scanLimiter, verifyToken, extract);
router.post('/import', scanLimiter, verifyToken, importEvents);
router.post('/check', scanLimiter, verifyToken, checkExisting);

module.exports = router;
