import { expect, it } from 'vitest';
import { certificateSegments, certificateState, summarizeCertificates, type Certificate } from './certificateSpectrum';
const now = Date.parse('2026-01-01');
const cert = (name: string, daysLeft: number): Certificate => ({ name, daysLeft, expiresAt: new Date(now + daysLeft * 86400000).toISOString(), path: name, type: 'TLS X.509' });
it('сохраняет отдельный сегмент для каждого сертификата и порядок состояний', () => {
  const certificates = [cert('expired', -3), cert('valid-b', 90), cert('soon', 3), cert('valid-a', 60), { ...cert('unknown', 40), error: 'unavailable' }];
  const segments = certificateSegments(certificates, 40, now);
  expect(segments).toHaveLength(5);
  expect(segments.map(s => s.state)).toEqual(['valid', 'valid', 'expiring', 'expired', 'unknown']);
  expect(segments.every(s => s.certificates.length === 1)).toBe(true);
  expect(summarizeCertificates(certificates, now)).toEqual({ valid: 2, expiring: 1, expired: 1, unknown: 1 });
});
it('агрегирует пропорционально, сохраняя точное число и каждый исходный сертификат', () => {
  const certificates = Array.from({ length: 100 }, (_, i) => cert('certificate-' + i, i < 80 ? 90 : i < 95 ? 10 : -1));
  const segments = certificateSegments(certificates, 20, now);
  expect(segments).toHaveLength(20);
  expect(segments.filter(s => s.state === 'valid')).toHaveLength(16);
  expect(segments.filter(s => s.state === 'expiring')).toHaveLength(3);
  expect(segments.filter(s => s.state === 'expired')).toHaveLength(1);
  expect(segments.flatMap(s => s.certificates)).toEqual(certificates);
});
it('не теряет редкое критическое состояние и различает неизвестный срок от просрочки', () => {
  const certificates = [...Array.from({ length: 999 }, (_, i) => cert('valid-' + i, 90)), cert('expired', -1)];
  expect(certificateSegments(certificates, 10, now).some(s => s.state === 'expired')).toBe(true);
  expect(certificateState({ ...cert('unknown', -1), expiresAt: '' }, now)).toBe('unknown');
  expect(certificateSegments([], 10, now)).toEqual([]);
});
