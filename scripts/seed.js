const mongoose = require('mongoose');
const crypto = require('crypto');
require('dotenv').config();

const Merchant = require('../src/models/Merchant');

async function seed() {
  await mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/invoice-payment');

  const secret = crypto.randomBytes(32).toString('hex');

  const merchant = await Merchant.findOneAndUpdate(
    { merchantId: 'merchant-001' },
    { merchantId: 'merchant-001', feePercent: 2.5, webhookSecret: secret },
    { upsert: true, new: true }
  );

  console.log('Seeded merchant:');
  console.log(`  merchantId:    ${merchant.merchantId}`);
  console.log(`  feePercent:    ${merchant.feePercent}%`);
  console.log(`  webhookSecret: ${merchant.webhookSecret}`);

  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
