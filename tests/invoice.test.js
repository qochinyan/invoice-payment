const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const app = require('../src/app');
const Merchant = require('../src/models/Merchant');

jest.mock('../src/services/redisService', () => ({
  exists: jest.fn().mockResolvedValue(false),
  set: jest.fn().mockResolvedValue(undefined),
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
  const { collections } = mongoose.connection;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
});

describe('POST /invoice — fee calculation', () => {
  beforeEach(async () => {
    await Merchant.create({ merchantId: 'merchant-001', feePercent: 2.5, webhookSecret: 'secret' });
  });

  it('calculates fee and amountToReceive correctly', async () => {
    const res = await request(app)
      .post('/invoice')
      .send({ amount: 100, currency: 'USD', merchantId: 'merchant-001' });

    expect(res.status).toBe(201);
    expect(res.body.fee).toBe(2.5);           // 100 * 2.5 / 100
    expect(res.body.amountToReceive).toBe(97.5);
    expect(res.body.status).toBe('pending');
    expect(res.body.invoiceId).toBeDefined();
  });

  it('handles floating-point amounts without precision errors', async () => {
    // 99.99 * 2.5% = 2.49975 — would be 2.4997500000000003 with naive float arithmetic
    const res = await request(app)
      .post('/invoice')
      .send({ amount: 99.99, currency: 'USD', merchantId: 'merchant-001' });

    expect(res.status).toBe(201);
    expect(res.body.fee).toBe(2.49975);
    expect(res.body.amountToReceive).toBeCloseTo(97.49025, 8);
  });

  it('uses merchant-specific feePercent', async () => {
    await Merchant.create({ merchantId: 'hi-fee', feePercent: 10, webhookSecret: 'secret' });

    const res = await request(app)
      .post('/invoice')
      .send({ amount: 1000, currency: 'EUR', merchantId: 'hi-fee' });

    expect(res.status).toBe(201);
    expect(res.body.fee).toBe(100);
    expect(res.body.amountToReceive).toBe(900);
  });

  it('returns 400 when required fields are missing', async () => {
    const res = await request(app)
      .post('/invoice')
      .send({ amount: 100, currency: 'USD' }); // no merchantId

    expect(res.status).toBe(400);
  });

  it('returns 400 for non-positive amount', async () => {
    const res = await request(app)
      .post('/invoice')
      .send({ amount: -50, currency: 'USD', merchantId: 'merchant-001' });

    expect(res.status).toBe(400);
  });

  it('returns 404 for unknown merchant', async () => {
    const res = await request(app)
      .post('/invoice')
      .send({ amount: 100, currency: 'USD', merchantId: 'ghost' });

    expect(res.status).toBe(404);
  });

  it('stores currency in uppercase', async () => {
    const res = await request(app)
      .post('/invoice')
      .send({ amount: 50, currency: 'usd', merchantId: 'merchant-001' });

    expect(res.status).toBe(201);
    expect(res.body.currency).toBe('USD');
  });
});

describe('GET /invoice/:id', () => {
  it('returns the invoice', async () => {
    await Merchant.create({ merchantId: 'merchant-002', feePercent: 3, webhookSecret: 'sec' });

    const created = await request(app)
      .post('/invoice')
      .send({ amount: 200, currency: 'EUR', merchantId: 'merchant-002' });

    const res = await request(app).get(`/invoice/${created.body.invoiceId}`);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('pending');
    expect(res.body.currency).toBe('EUR');
  });

  it('returns 404 for nonexistent invoice', async () => {
    const res = await request(app).get('/invoice/507f1f77bcf86cd799439011');
    expect(res.status).toBe(404);
  });

  it('returns 400 for malformed ID', async () => {
    const res = await request(app).get('/invoice/not-an-id');
    expect(res.status).toBe(400);
  });
});
