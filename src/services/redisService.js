const { createClient } = require('redis');
const config = require('../config');

let client = null;

async function getClient() {
  if (!client) {
    client = createClient({ url: config.redisUrl });
    client.on('error', (err) => console.error('Redis error:', err));
    await client.connect();
  }
  return client;
}

async function exists(key) {
  const c = await getClient();
  return (await c.exists(key)) === 1;
}

async function set(key, value, ttlSeconds) {
  const c = await getClient();
  await c.set(key, value, { EX: ttlSeconds });
}

async function disconnect() {
  if (client) {
    await client.disconnect();
    client = null;
  }
}

module.exports = { exists, set, disconnect, getClient };
