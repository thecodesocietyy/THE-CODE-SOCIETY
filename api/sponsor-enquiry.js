import { enforceRateLimit } from '../lib/rate-limit.js';

const INBOX = 'thecodesociety.in@gmail.com';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));
const field = (value, max) => {
  if (typeof value !== 'string') return '';
  const cleaned = value.trim();
  return cleaned.length <= max ? cleaned : null;
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const rate = await enforceRateLimit(req, 'sponsor-enquiry', { limit: 5, windowSeconds: 900 });
  if (!rate.allowed) {
    res.setHeader('Retry-After', '900');
    return res.status(429).json({ error: 'Too many enquiries. Please try again in 15 minutes.' });
  }

  if (!req.headers['content-type']?.includes('application/json')) {
    return res.status(415).json({ error: 'Unsupported request format.' });
  }
  if (!process.env.RESEND_API_KEY) {
    return res.status(503).json({ error: 'The sponsorship form is temporarily unavailable. Please try again later.' });
  }

  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  if (field(body.website, 200)) return res.status(200).json({ ok: true });

  const name = field(body.name, 120);
  const email = field(body.email, 254);
  const phone = field(body.phone, 40);
  const sponsorType = field(body.sponsorType, 40);
  const sponsorshipType = field(body.sponsorshipType, 100);
  const otherDetails = field(body.otherDetails, 3000);
  const extra = field(body.extra, 3000);
  const consent = field(body.consent, 5);

  const validPhone = !phone || /^\+?[0-9 ()-]{7,40}$/.test(phone);
  if (name === null || email === null || phone === null || sponsorType === null ||
      sponsorshipType === null || otherDetails === null || extra === null || consent !== 'yes' ||
      !name || name.length < 2 || !email || !EMAIL_RE.test(email) || !validPhone ||
      !['Individual sponsorship', 'Company sponsorship'].includes(sponsorType) ||
      !['Financial contribution / cash sponsorship', 'Provide company services or products free to winners', 'Something else'].includes(sponsorshipType) ||
      (sponsorshipType === 'Something else' && !otherDetails)) {
    return res.status(400).json({ error: 'Please check the required fields and try again.' });
  }

  const rows = [
    ['Name', name],
    ['Contact email', email],
    ['Phone number', phone || 'Not provided'],
    ['Sponsorship type', sponsorType],
    ['Proposed support', sponsorshipType],
    ['Other details', otherDetails || 'Not applicable'],
    ['Additional information', extra || 'Not provided']
  ];
  const html = '<h2>New sponsorship enquiry — The Code Society</h2><table cellpadding="8" cellspacing="0" border="1" style="border-collapse:collapse;border-color:#ddd">' +
    rows.map(([label, value]) => '<tr><th align="left">' + escapeHtml(label) + '</th><td>' + escapeHtml(value).replace(/\n/g, '<br>') + '</td></tr>').join('') +
    '</table>';

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        from: process.env.RESEND_FROM_EMAIL || 'The Code Society <onboarding@resend.dev>',
        to: [INBOX],
        subject: 'New sponsorship enquiry — The Code Society',
        reply_to: email,
        html
      })
    });
    if (!response.ok) {
      console.error('Sponsorship enquiry email provider returned a non-success status.');
      return res.status(502).json({ error: 'We could not send your enquiry right now. Please try again later.' });
    }
    return res.status(200).json({ ok: true });
  } catch {
    console.error('Sponsorship enquiry email delivery failed.');
    return res.status(502).json({ error: 'We could not send your enquiry right now. Please try again later.' });
  }
}
