const express = require('express');
const router = express.Router();
const verifyToken = require('../middleware/auth');
const { respondToPickup } = require('../controllers/events/respondToPickup');

// In-app pickup person responses — auth required
router.post('/:id/respond', verifyToken, respondToPickup);

// Pickups still waiting for MY answer — Notifications shows Going / Can't for these
const pool = require('../config/db');
router.get('/mine/open', verifyToken, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT pk.id FROM pickups pk JOIN pickup_people pp ON pp.id = pk.person_id
       WHERE pp.user_id = $1 AND pk.status = 'asked' AND pk.revoked_at IS NULL
         AND (pk.expires_at IS NULL OR pk.expires_at > NOW())`,
      [req.user.id]
    );
    res.json({ success: true, pickups: r.rows.map(x => Number(x.id)) });
  } catch (err) {
    console.error('open pickups error:', err.message);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

module.exports = router;
