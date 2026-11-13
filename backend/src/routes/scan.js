const express = require('express');
const router = express.Router();
const verifyToken = require('../middleware/auth');
const { extract, importEvents, checkExisting } = require('../controllers/scan/scan');

router.post('/', verifyToken, extract);
router.post('/import', verifyToken, importEvents);
router.post('/check', verifyToken, checkExisting);

module.exports = router;
