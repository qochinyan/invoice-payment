const express = require('express');
const crypto = require('crypto');
const Invoice = require('../models/Invoice');
const Merchant = require('../models/Merchant');
const redisService = require('../services/redisService');
const config = require('../config');

const router = express.Router();

router.post('/', async (req, res) => {
  try {
    const signature = req.headers['x-signature'];
    const timestamp = req.headers['x-timestamp'];
    const nonce = req.headers['x-nonce'];

    if (!signature || !timestamp || !nonce) {
      return res.status(400).json({ error: 'Missing required headers: X-Signature, X-Timestamp, X-Nonce' });
    }

    // Reject requests outside the tolerance window (replay protection)
    const now = Math.floor(Date.now() / 1000);
    const reqTime = parseInt(timestamp, 10);
    if (!Number.isFinite(reqTime) || Math.abs(now - reqTime) > config.webhookTimestampTolerance) {
      return res.status(401).json({ error: 'Request timestamp outside tolerance window' });
    }

    const { invoiceId, status } = req.body;
    if (!invoiceId || !status) {
      return res.status(400).json({ error: 'invoiceId and status are required' });
    }
    if (!['paid', 'failed'].includes(status)) {
      return res.status(400).json({ error: 'status must be "paid" or "failed"' });
    }

    // Look up invoice and merchant to obtain the webhook secret
    const invoice = await Invoice.findById(invoiceId);
    if (!invoice) {
      return res.status(404).json({ error: 'Invoice not found' });
    }

    const merchant = await Merchant.findOne({ merchantId: invoice.merchantId });
    if (!merchant) {
      return res.status(404).json({ error: 'Merchant not found' });
    }

    // Verify HMAC-SHA256 signature over the raw request body
    if (!req.rawBody) {
      return res.status(400).json({ error: 'Raw body unavailable' });
    }

    const expected = crypto
      .createHmac('sha256', merchant.webhookSecret)
      .update(req.rawBody)
      .digest('hex');

    let sigValid = false;
    try {
      const sigBuf = Buffer.from(signature, 'hex');
      const expBuf = Buffer.from(expected, 'hex');
      sigValid = sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
    } catch {
      // non-hex signature → invalid
    }

    if (!sigValid) {
      return res.status(401).json({ error: 'Invalid signature' });
    }

    // Check nonce uniqueness to catch exact duplicate deliveries
    const nonceKey = `nonce:${nonce}`;
    if (await redisService.exists(nonceKey)) {
      return res.status(409).json({ error: 'Duplicate request' });
    }

    // Atomic update: only transition from pending → paid/failed.
    // If the invoice was already processed, findOneAndUpdate returns null — safe guard
    // against concurrent deliveries with different nonces.
    const updated = await Invoice.findOneAndUpdate(
      { _id: invoiceId, status: 'pending' },
      { $set: { status } },
      { new: true }
    );

    // Persist nonce after the update so a crash between the two still leaves
    // the MongoDB atomic update as the idempotency backstop.
    await redisService.set(nonceKey, '1', config.nonceTtl);

    if (!updated) {
      return res.status(200).json({ message: 'Already processed', invoiceId, status: invoice.status });
    }

    return res.status(200).json({ message: 'Webhook processed', invoiceId, status });
  } catch (err) {
    if (err.name === 'CastError') {
      return res.status(400).json({ error: 'Invalid invoiceId format' });
    }
    console.error('Webhook error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
