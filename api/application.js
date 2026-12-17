import formidable from 'formidable';
import { readFile, unlink } from 'node:fs/promises';
import { enforceRateLimit } from '../lib/rate-limit.js';

export const config = { api: { bodyParser: false } };

const INBOX = 'thecodesociety.in@gmail.com';
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));
const valueOf = value => Array.isArray(value) ? String(value[0] ?? '') : String(value ?? '');
const clean = value => valueOf(value).trim();

function reply(res, status, error) {
  return res.status(status).json({ error });
}

function isValidUrl(value) {
  if (!value) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function validateFields(type, fields) {
  const limits = {
    fullName: 120, 'First name': 80, 'Last name': 80, 'Applicant email': 254,
    email: 254, 'Volunteer email': 254, 'School / college': 180,
    'Major / branch': 120, 'Graduation year': 40, Role: 100,
    'Volunteer role': 100, 'LinkedIn link': 500, 'GitHub link': 500,
    'LinkedIn profile': 500, 'GitHub profile': 500, linkedin: 500,
    portfolio: 500, university: 180, year: 40, department: 120,
    phone: 40, fit: 4000, Achievements: 4000, 'Why this role': 4000,
    'Why do you want to volunteer': 4000
  };
  for (const [key, raw] of Object.entries(fields)) {
    const value = clean(raw);
    if (value.length > (limits[key] || 4000)) return `${key} is too long.`;
  }

  const email = type === 'careers' ? clean(fields['Applicant email'])
    : type === 'volunteer' ? clean(fields['Volunteer email'])
    : clean(fields.email);
  if (!email || !EMAIL_RE.test(email)) return 'Enter a valid email address.';

  if (type === 'careers') {
    const required = ['First name', 'Last name', 'Applicant email', 'Major / branch', 'Graduation year', 'Role', 'GitHub link', 'LinkedIn link', 'Achievements', 'Why this role'];
    if (required.some(key => !clean(fields[key]))) return 'Complete all required application fields.';
    if (!isValidUrl(clean(fields['GitHub link'])) || !isValidUrl(clean(fields['LinkedIn link'])) || !isValidUrl(clean(fields['Portfolio link']))) return 'Enter valid profile links.';
  } else if (type === 'volunteer') {
    const required = ['Volunteer name', 'Volunteer email', 'School / college', 'Volunteer role', 'Why do you want to volunteer'];
    if (required.some(key => !clean(fields[key]))) return 'Complete all required application fields.';
    if (!isValidUrl(clean(fields['LinkedIn profile'])) || !isValidUrl(clean(fields['GitHub profile']))) return 'Enter valid profile links.';
  } else if (type === 'organizer') {
    const required = ['fullName', 'email', 'phone', 'university', 'year', 'department', 'linkedin', 'role', 'fit'];
    if (required.some(key => !clean(fields[key]))) return 'Complete all required application fields.';
    if (!/^\+?[0-9 ()-]{7,30}$/.test(clean(fields.phone))) return 'Enter a valid phone number.';
    if (!isValidUrl(clean(fields.linkedin)) || !isValidUrl(clean(fields.portfolio))) return 'Enter valid profile links.';
    if (clean(fields.fit).length < 30) return 'Please provide at least 30 characters about your role fit.';
  } else {
    return 'Invalid application type.';
  }

  return null;
}

function validateFile(file, type) {
  if (!file || !file.filepath || !file.originalFilename) return 'Attach one resume file.';
  if (!Number.isFinite(file.size) || file.size < 1 || file.size > MAX_UPLOAD_BYTES) return 'Resume files must be 3 MB or smaller.';
  const filename = file.originalFilename.replace(/[\\/]/g, '').slice(0, 120);
  const ext = filename.toLowerCase().split('.').pop();
  const allowed = type === 'organizer' ? ['pdf', 'doc', 'docx'] : ['pdf'];
  if (!allowed.includes(ext)) return type === 'organizer' ? 'Upload a PDF, DOC, or DOCX resume.' : 'Upload your resume as a PDF.';
  return null;
}

async function hasValidSignature(file) {
  const buffer = await readFile(file.filepath);
  if (buffer.length < 5) return false;
  const ext = file.originalFilename.toLowerCase().split('.').pop();
  if (ext === 'pdf') return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  if (ext === 'doc') return buffer.subarray(0, 8).equals(Buffer.from([0xD0,0xCF,0x11,0xE0,0xA1,0xB1,0x1A,0xE1]));
  if (ext === 'docx') return buffer.subarray(0, 4).equals(Buffer.from([0x50,0x4B,0x03,0x04])) && buffer.includes(Buffer.from('[Content_Types].xml')) && buffer.includes(Buffer.from('word/document.xml'));
  return false;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return reply(res, 405, 'Method not allowed.');
  }

  if (!process.env.RESEND_API_KEY) return reply(res, 503, 'Applications are temporarily unavailable. Please try again later.');

  const form = formidable({
    multiples: false,
    maxFiles: 1,
    maxFileSize: MAX_UPLOAD_BYTES,
    maxTotalFileSize: MAX_UPLOAD_BYTES,
    maxFields: 30,
    maxFieldsSize: 64 * 1024,
    allowEmptyFiles: false,
    minFileSize: 1
  });

  let files = {};
  try {
    const [rawFields, parsedFiles] = await new Promise((resolve, reject) => {
      form.parse(req, (error, fields, parsed) => error ? reject(error) : resolve([fields, parsed]));
    });
    files = parsedFiles || {};
    const fields = Object.fromEntries(Object.entries(rawFields || {}).map(([key, value]) => [key, clean(value)]));
    const type = clean(fields.formType);
    if (clean(fields._honey)) return res.status(200).json({ ok: true });

    const validationError = validateFields(type, fields);
    if (validationError) return reply(res, 400, validationError);

    const attached = files.attachment;
    const file = Array.isArray(attached) ? attached[0] : attached;
    const fileError = validateFile(file, type);
    if (fileError) return reply(res, 400, fileError);
    if (!await hasValidSignature(file)) return reply(res, 400, 'The uploaded file does not match its file type.');

    // Only count structurally valid applications; invalid fields and files do not consume attempts.
    const rate = await enforceRateLimit(req, 'application', { limit: 3, windowSeconds: 900 });
    if (!rate.allowed) {
      res.setHeader('Retry-After', '900');
      return reply(res, 429, 'Too many submissions. Please try again in 15 minutes.');
    }

    const buffer = await readFile(file.filepath);
    const filename = file.originalFilename.replace(/[^a-zA-Z0-9._ ()-]/g, '_').slice(0, 100);
    const email = type === 'careers' ? fields['Applicant email'] : type === 'volunteer' ? fields['Volunteer email'] : fields.email;
    const subject = type === 'careers' ? 'Careers application — The Code Society'
      : type === 'volunteer' ? 'Volunteer application — The Code Society'
      : 'Organizer application — The Code Society';
    const rows = Object.entries(fields)
      .filter(([key, value]) => !['_honey', 'dataConsent', 'formType'].includes(key) && value)
      .map(([key, value]) => `<tr><th align="left">${escapeHtml(key)}</th><td>${escapeHtml(value).replace(/\n/g, '<br>')}</td></tr>`)
      .join('');
    const html = `<h2>${escapeHtml(subject)}</h2><p>Submitted through the official The Code Society website form.</p><table cellpadding="8" cellspacing="0" border="1" style="border-collapse:collapse;border-color:#ddd">${rows}</table>`;

    let response;
    try {
      response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          from: process.env.RESEND_FROM_EMAIL || 'The Code Society <onboarding@resend.dev>',
          to: [INBOX],
          subject,
          reply_to: email,
          html,
          attachments: [{ filename, content: buffer.toString('base64') }]
        })
      });
    } catch {
      console.error('Application email delivery failed.');
      return reply(res, 502, 'We could not submit your application. Please try again later.');
    }
    if (!response.ok) {
      let providerError = {};
      try { providerError = await response.json(); } catch {}
      const providerMessage = String(providerError.message || providerError.error || 'Unknown email provider error').slice(0, 300);
      const providerName = String(providerError.name || providerError.code || 'unknown').slice(0, 100);
      console.error('Application email provider rejected the message:', JSON.stringify({
        status: response.status,
        name: providerName,
        message: providerMessage
      }));
      const lowerMessage = providerMessage.toLowerCase();
      if (lowerMessage.includes('verified') || lowerMessage.includes('domain') || lowerMessage.includes('testing')) {
        return reply(res, 502, 'The application email sender is not fully configured. Please contact thecodesociety.in@gmail.com while we resolve this.');
      }
      return reply(res, 502, 'The application email service could not accept the submission. Please contact thecodesociety.in@gmail.com and try again later.');
    }
    return res.status(200).json({ ok: true });
  } catch (error) {
    const tooLarge = error?.code === 1009 || /maxFileSize|larger than/i.test(String(error?.message || ''));
    console.error(tooLarge ? 'Application upload exceeded the configured limit.' : 'Application submission failed.');
    return reply(res, tooLarge ? 413 : 400, tooLarge ? 'Resume files must be 3 MB or smaller.' : 'We could not process this application. Check the form and try again.');
  } finally {
    const attached = files.attachment;
    const list = Array.isArray(attached) ? attached : attached ? [attached] : [];
    await Promise.all(list.map(file => unlink(file.filepath).catch(() => {})));
  }
}
