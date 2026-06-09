const mongoose = require('mongoose');

const merchantSchema = new mongoose.Schema(
  {
    merchantId: { type: String, required: true, unique: true, index: true },
    feePercent: { type: Number, required: true },
    webhookSecret: { type: String, required: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Merchant', merchantSchema);
