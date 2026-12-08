'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const {
  createGuestSession,
  getGuestSession,
  updateGuestSnapshot,
} = require('../../services/onboarding/guestStartService');

const router = express.Router();

const guestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'rate_limit_exceeded',
    message: 'Too many requests. Try again shortly.',
  },
});

router.post('/guest-start', guestLimiter, async (req, res, next) => {
  try {
    const websiteUrl = typeof req.body?.websiteUrl === 'string' ? req.body.websiteUrl : '';
    const session = await createGuestSession(websiteUrl);
    return res.status(201).json(session);
  } catch (err) {
    if (err?.code === 'validation_error') {
      return res.status(400).json({ error: 'validation_error', message: err.message });
    }
    return next(err);
  }
});

router.get('/guest-start/:token', guestLimiter, async (req, res) => {
  const session = await getGuestSession(req.params.token);
  if (!session) {
    return res.status(404).json({ error: 'not_found', message: 'Guest session not found' });
  }
  return res.status(200).json(session);
});

router.put('/guest-start/:token/snapshot', guestLimiter, async (req, res, next) => {
  try {
    const session = await updateGuestSnapshot(req.params.token, req.body?.clientSnapshot);
    if (!session) {
      return res.status(404).json({ error: 'not_found', message: 'Guest session not found' });
    }
    return res.status(200).json(session);
  } catch (err) {
    if (err?.code === 'validation_error') {
      return res.status(400).json({ error: 'validation_error', message: err.message });
    }
    return next(err);
  }
});

module.exports = router;