'use strict';

const mongoose = require('mongoose');
const crypto = require('crypto');

const guestStartSessionSchema = new mongoose.Schema(
  {
    token: {
      type: String,
      required: true,
      unique: true,
      index: true,
      default: () => crypto.randomUUID(),
    },
    websiteUrl: { type: String, trim: true, required: true },
    scrapeStatus: {
      type: String,
      enum: ['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED'],
      default: 'QUEUED',
      index: true,
    },
    suggested: { type: mongoose.Schema.Types.Mixed },
    clientSnapshot: { type: mongoose.Schema.Types.Mixed },
    lastErrorSummary: { type: String },
    claimedAt: { type: Date },
    claimedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    expiresAt: {
      type: Date,
      required: true,
      index: true,
    },
  },
  { timestamps: true }
);

guestStartSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('GuestStartSession', guestStartSessionSchema);