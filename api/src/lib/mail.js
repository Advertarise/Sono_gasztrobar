'use strict';

/**
 * Optional e-mail notification for contact form messages.
 * Active only when SMTP_HOST and CONTACT_NOTIFY_TO are set; messages are always stored
 * and visible in the admin page regardless.
 */

let transporter = null;

function mailConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.CONTACT_NOTIFY_TO);
}

function getTransporter() {
  if (!transporter) {
    // Required lazily: a problem here must never prevent the function app from starting.
    const nodemailer = require('nodemailer');
    const port = Number(process.env.SMTP_PORT || 587);
    const user = process.env.SMTP_USER || '';
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
      auth: user ? { user, pass: process.env.SMTP_PASS || '' } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
  }
  return transporter;
}

function formatMessage(msg) {
  const when = new Date(msg.createdAt).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest' });
  return [
    'Új üzenet érkezett a weboldal kapcsolat űrlapján.',
    '',
    `Név: ${msg.name}`,
    `E-mail: ${msg.email}`,
    msg.phone ? `Telefon: ${msg.phone}` : null,
    `Időpont: ${when}`,
    '',
    msg.message,
    '',
    '—',
    'Válaszolj erre a levélre, és a válasz közvetlenül a feladónak megy.',
  ]
    .filter((l) => l !== null)
    .join('\n');
}

/** Sends the notification. Never throws; returns true when the e-mail was accepted. */
async function notifyNewMessage(msg, context) {
  if (!mailConfigured()) return false;
  try {
    await getTransporter().sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: process.env.CONTACT_NOTIFY_TO,
      replyTo: { name: msg.name, address: msg.email },
      subject: `Új üzenet a weboldalról – ${msg.name}`.slice(0, 150),
      text: formatMessage(msg),
    });
    return true;
  } catch (err) {
    context.warn(`Contact notification e-mail failed: ${err && err.message}`);
    return false;
  }
}

module.exports = { mailConfigured, notifyNewMessage, formatMessage };
