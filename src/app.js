const express = require('express');
const invoiceRoutes = require('./routes/invoice');
const webhookRoutes = require('./routes/webhook');

const app = express();

// Capture raw body before JSON parsing — needed for webhook signature verification
app.use(
  express.json({
    verify: (_req, _res, buf) => {
      _req.rawBody = buf;
    },
  })
);

app.use('/invoice', invoiceRoutes);
app.use('/webhook', webhookRoutes);

app.get('/health', (_req, res) => res.json({ status: 'ok' }));

module.exports = app;
