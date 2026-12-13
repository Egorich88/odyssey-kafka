export interface Certificate {
  name: string; path: string; type: string; expiresAt: string; daysLeft: number;
  subject?: string; issuer?: string; commonName?: string; san?: string; error?: string;
}
export interface CertificatesResponse {
  count: number; nearestDays: number; certificates: Certificate[]; available: boolean; message?: string;
}
export const certificateStates = ['valid', 'expiring', 'expired', 'unknown'] as const;
export type CertificateState = typeof certificateStates[number];

export function certificateState(certificate: Certificate, now = Date.now()): CertificateState {
  const expiry = Date.parse(certificate.expiresAt);
  if (certificate.error || !Number.isFinite(expiry)) return 'unknown';
  if (expiry < now) return 'expired';
  return certificate.daysLeft >= 30 ? 'valid' : 'expiring';
}

export function summarizeCertificates(certificates: Certificate[], now = Date.now()) {
  const counts = { valid: 0, expiring: 0, expired: 0, unknown: 0 };
  for (const certificate of certificates) counts[certificateState(certificate, now)]++;
  return counts;
}

// При большом числе сертификатов распределяем компактные сегменты
// пропорционально состояниям, сохраняя хотя бы один сегмент каждого состояния.
export function certificateSegments(certificates: Certificate[], capacity = 40, now = Date.now()) {
  const groups = certificateStates.map(state => ({ state, certificates: certificates.filter(c => certificateState(c, now) === state) }))
    .filter(group => group.certificates.length > 0);
  const slots = Math.max(groups.length, Math.min(certificates.length, Math.floor(capacity)));
  if (!certificates.length) return [];
  const ideal = groups.map(group => group.certificates.length * slots / certificates.length);
  const allocation = ideal.map(value => Math.max(1, Math.floor(value)));
  while (allocation.reduce((a, b) => a + b, 0) > slots) {
    const candidates = allocation.map((value, i) => value > 1 ? value - ideal[i] : -Infinity);
    allocation[candidates.indexOf(Math.max(...candidates))]--;
  }
  while (allocation.reduce((a, b) => a + b, 0) < slots) {
    const missing = ideal.map((value, i) => value - allocation[i]);
    allocation[missing.indexOf(Math.max(...missing))]++;
  }
  return groups.flatMap((group, i) => Array.from({ length: allocation[i] }, (_, index) => ({
    state: group.state,
    certificates: group.certificates.slice(Math.floor(index * group.certificates.length / allocation[i]),
      Math.floor((index + 1) * group.certificates.length / allocation[i])),
  })));
}
