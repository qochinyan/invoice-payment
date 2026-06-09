const mongoose = require('mongoose');
const app = require('./src/app');
const config = require('./src/config');
const redisService = require('./src/services/redisService');

async function start() {
  await mongoose.connect(config.mongoUri);
  console.log('Connected to MongoDB');

  await redisService.getClient();
  console.log('Connected to Redis');

  app.listen(config.port, () => {
    console.log(`Server running on port ${config.port}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
