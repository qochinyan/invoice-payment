require('dotenv').config();

module.exports = {
  port: process.env.PORT || 3000,
  mongoUri: process.env.MONGO_URI || 'mongodb://localhost:27017/invoice-payment',
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  // tolerance window in seconds — reject webhooks outside this window (replay protection)
  webhookTimestampTolerance: parseInt(process.env.WEBHOOK_TIMESTAMP_TOLERANCE || '300', 10),
  nonceTtl: parseInt(process.env.NONCE_TTL || '300', 10),
};
