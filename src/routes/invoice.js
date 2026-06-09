const express = require('express');
const Decimal = require('decimal.js');
const Invoice = require('../models/Invoice');
const Merchant = require('../models/Merchant');

const router = express.Router();

router.post('/', async (req, res) => {
  try {
    const { amount, currency, merchantId } = req.body;

    if (amount == null || !currency || !merchantId) {
      return res.status(400).json({ error: 'amount, currency, and merchantId are required' });
    }

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({ error: 'amount must be a positive number' });
    }

    const merchant = await Merchant.findOne({ merchantId });
    if (!merchant) {
      return res.status(404).json({ error: 'Merchant not found' });
    }

    const decAmount = new Decimal(parsedAmount);
    const fee = decAmount.times(merchant.feePercent).dividedBy(100);
    const amountToReceive = decAmount.minus(fee);

    const invoice = await Invoice.create({
      merchantId,
      amount: decAmount.toNumber(),
      currency: currency.toUpperCase(),
      fee: fee.toNumber(),
      amountToReceive: amountToReceive.toNumber(),
      status: 'pending',
    });

    return res.status(201).json({
      invoiceId: invoice._id,
      amount: invoice.amount,
      currency: invoice.currency,
      fee: invoice.fee,
      amountToReceive: invoice.amountToReceive,
      status: invoice.status,
    });
  } catch (err) {
    console.error('Create invoice error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const invoice = await Invoice.findById(req.params.id);
    if (!invoice) {
      return res.status(404).json({ error: 'Invoice not found' });
    }
    return res.json(invoice.toJSON());
  } catch (err) {
    if (err.name === 'CastError') {
      return res.status(400).json({ error: 'Invalid invoice ID' });
    }
    return res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
