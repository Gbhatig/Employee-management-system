const crypto = require('node:crypto');

// Deterministic 32-byte AES-256 key derived from env or local secret
const SECRET_SEED = process.env.BIOPAY_ENC_KEY || 'biopay-hrms-2026-aes256-gcm-master-key';
const KEY = crypto.createHash('sha256').update(SECRET_SEED).digest();

function encryptAES256(plainText) {
  if (!plainText) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, encrypted]).toString('base64');
}

function decryptAES256(cipherBase64) {
  if (!cipherBase64) return '';
  try {
    const buf = Buffer.from(cipherBase64, 'base64');
    const iv = buf.subarray(0, 12);
    const authTag = buf.subarray(12, 28);
    const encrypted = buf.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function maskAccountNumber(accountNumber) {
  if (!accountNumber) return '—';
  const clean = String(accountNumber).trim();
  if (clean.length <= 4) return 'XXXX';
  return 'X'.repeat(clean.length - 4) + clean.slice(-4);
}

function sha256Hex(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

module.exports = {
  encryptAES256,
  decryptAES256,
  maskAccountNumber,
  sha256Hex
};
