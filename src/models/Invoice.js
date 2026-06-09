const mongoose = require('mongoose');

const invoiceSchema = new mongoose.Schema(
  {
    merchantId: { type: String, required: true, index: true },
    amount: { type: Number, required: true },
    currency: { type: String, required: true, uppercase: true },
    fee: { type: Number, required: true },
    amountToReceive: { type: Number, required: true },
    status: {
      type: String,
      enum: ['pending', 'paid', 'failed'],
      default: 'pending',
      index: true,
    },
  },
  { timestamps: true }
);

invoiceSchema.set('toJSON', {
  virtuals: true,
  transform: (_doc, ret) => {
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model('Invoice', invoiceSchema);
