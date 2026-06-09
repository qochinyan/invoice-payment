const request = require('supertest');
const crypto = require('crypto');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const app = require('../src/app');
const Merchant = require('../src/models/Merchant');
const Invoice = require('../src/models/Invoice');

// In-memory Redis mock — persists nonces within a test, reset in beforeEach.
// Variable must be prefixed with "mock" so Jest allows access inside jest.mock() factory.
let mockNonceStore = {};

jest.mock('../src/services/redisService', () => ({
  exists: jest.fn().mockImplementation(async (key) => mockNonceStore[key] === '1'),
  set: jest.fn().mockImplementation(async (key, value) => { mockNonceStore[key] = value; }),
  disconnect: jest.fn().mockResolvedValue(undefined),
  getClient: jest.fn().mockResolvedValue({}),
}));

let mongod;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

afterEach(async () => {
  mockNonceStore = {};
  const { collections } = mongoose.connection;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
});

const SECRET = 'test-webhook-secret';

function sign(body, secret = SECRET) {
  return crypto.createHmac('sha256', secret).update(body).digest('hex');
}

function headers(body, nonce, secret = SECRET) {
  return {
    'Content-Type': 'application/json',
    'X-Signature': sign(body, secret),
    'X-Timestamp': String(Math.floor(Date.now() / 1000)),
    'X-Nonce': nonce ?? crypto.randomUUID(),
  };
}

async function createFixtures() {
  const merchant = await Merchant.create({ merchantId: 'mrch', feePercent: 1, webhookSecret: SECRET });
  const invoice = await Invoice.create({
    merchantId: 'mrch',
    amount: 100,
    currency: 'USD',
    fee: 1,
    amountToReceive: 99,
    status: 'pending',
  });
  return { merchant, invoice };
}

// ── Signature verification ──────────────────────────────────────────────────

describe('POST /webhook — signature verification', () => {
  it('accepts a valid signature', async () => {
    const { invoice } = await createFixtures();
    const body = JSON.stringify({ invoiceId: invoice._id.toString(), status: 'paid' });

    const res = await request(app)
      .post('/webhook')
      .set(headers(body))
      .send(JSON.parse(body));

    expect(res.status).toBe(200);
  });

  it('rejects an invalid signature (wrong secret)', async () => {
    const { invoice } = await createFixtures();
    const body = JSON.stringify({ invoiceId: invoice._id.toString(), status: 'paid' });

    const res = await request(app)
      .post('/webhook')
      .set(headers(body, null, 'wrong-secret'))
      .send(JSON.parse(body));

    expect(res.status).toBe(401);
  });

  it('rejects a tampered body (signature mismatch)', async () => {
    const { invoice } = await createFixtures();
    const originalBody = JSON.stringify({ invoiceId: invoice._id.toString(), status: 'paid' });
    const tamperedBody = { invoiceId: invoice._id.toString(), status: 'failed' };

    const res = await request(app)
      .post('/webhook')
      .set(headers(originalBody))  // signature over original body
      .send(tamperedBody);          // but send tampered body

    expect(res.status).toBe(401);
  });

  it('rejects missing headers', async () => {
    const { invoice } = await createFixtures();

    const res = await request(app)
      .post('/webhook')
      .send({ invoiceId: invoice._id.toString(), status: 'paid' });

    expect(res.status).toBe(400);
  });

  it('rejects an expired timestamp', async () => {
    const { invoice } = await createFixtures();
    const body = JSON.stringify({ invoiceId: invoice._id.toString(), status: 'paid' });
    const staleTime = String(Math.floor(Date.now() / 1000) - 600); // 10 minutes ago

    const res = await request(app)
      .post('/webhook')
      .set({
        'Content-Type': 'application/json',
        'X-Signature': sign(body),
        'X-Timestamp': staleTime,
        'X-Nonce': crypto.randomUUID(),
      })
      .send(JSON.parse(body));

    expect(res.status).toBe(401);
  });

  it('rejects a future timestamp beyond tolerance', async () => {
    const { invoice } = await createFixtures();
    const body = JSON.stringify({ invoiceId: invoice._id.toString(), status: 'paid' });
    const futureTime = String(Math.floor(Date.now() / 1000) + 600);

    const res = await request(app)
      .post('/webhook')
      .set({
        'Content-Type': 'application/json',
        'X-Signature': sign(body),
        'X-Timestamp': futureTime,
        'X-Nonce': crypto.randomUUID(),
      })
      .send(JSON.parse(body));

    expect(res.status).toBe(401);
  });
});

// ── Idempotency ─────────────────────────────────────────────────────────────

describe('POST /webhook — idempotency (duplicate delivery)', () => {
  it('processes "paid" exactly once when the same nonce is reused', async () => {
    const { invoice } = await createFixtures();
    const body = JSON.stringify({ invoiceId: invoice._id.toString(), status: 'paid' });
    const nonce = crypto.randomUUID();

    const res1 = await request(app).post('/webhook').set(headers(body, nonce)).send(JSON.parse(body));
    expect(res1.status).toBe(200);
    expect(res1.body.message).toBe('Webhook processed');

    // Second delivery with the same nonce → rejected before touching the DB
    const res2 = await request(app).post('/webhook').set(headers(body, nonce)).send(JSON.parse(body));
    expect(res2.status).toBe(409);

    const saved = await Invoice.findById(invoice._id);
    expect(saved.status).toBe('paid');
  });

  it('processes "paid" exactly once when different nonces are used', async () => {
    const { invoice } = await createFixtures();
    const body = JSON.stringify({ invoiceId: invoice._id.toString(), status: 'paid' });

    const res1 = await request(app).post('/webhook').set(headers(body)).send(JSON.parse(body));
    expect(res1.status).toBe(200);

    // Different nonce — the atomic MongoDB update is the idempotency backstop
    const res2 = await request(app).post('/webhook').set(headers(body)).send(JSON.parse(body));
    expect(res2.status).toBe(200);
    expect(res2.body.message).toBe('Already processed');

    const saved = await Invoice.findById(invoice._id);
    expect(saved.status).toBe('paid'); // still paid, not double-credited
  });

  it('processes "failed" exactly once', async () => {
    const { invoice } = await createFixtures();
    const body = JSON.stringify({ invoiceId: invoice._id.toString(), status: 'failed' });

    await request(app).post('/webhook').set(headers(body)).send(JSON.parse(body));
    await request(app).post('/webhook').set(headers(body)).send(JSON.parse(body)); // duplicate

    const saved = await Invoice.findById(invoice._id);
    expect(saved.status).toBe('failed');
  });

  it('does not overwrite a paid invoice with failed', async () => {
    const { invoice } = await createFixtures();

    const paidBody = JSON.stringify({ invoiceId: invoice._id.toString(), status: 'paid' });
    await request(app).post('/webhook').set(headers(paidBody)).send(JSON.parse(paidBody));

    const failBody = JSON.stringify({ invoiceId: invoice._id.toString(), status: 'failed' });
    const res = await request(app).post('/webhook').set(headers(failBody)).send(JSON.parse(failBody));

    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Already processed');

    const saved = await Invoice.findById(invoice._id);
    expect(saved.status).toBe('paid');
  });
});
