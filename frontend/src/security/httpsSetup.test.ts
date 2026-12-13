import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { expect, it } from 'vitest';

it.each(['ru', 'en'])('сохраняет порядок Compose-файлов во всех командах (%s)', async language => {
  const dom = new JSDOM(readFileSync('public/https-setup.html', 'utf8'), {
    url: 'https://localhost:18443', runScripts: 'dangerously',
    beforeParse(window) {
      window.localStorage.setItem('ksc_language', language);
      window.fetch = async (url: any) => ({ ok: true, json: async () => String(url).includes('context')
        ? { project: 'existing', autoLocal: true } : { origin: 'https://localhost:18443', type: 'local' } }) as any;
    },
  });
  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    const doc = dom.window.document;
    const files = doc.getElementById('compose-files') as HTMLTextAreaElement;
    files.value = 'docker-compose.yml\nmy config/override.yml\ncompose.jmx.yml';
    files.dispatchEvent(new dom.window.Event('input'));
    const prefix = 'docker compose -p existing -f "docker-compose.yml" -f "my config/override.yml" -f "compose.jmx.yml"';
    expect(doc.getElementById('command')?.textContent).toBe(prefix + ' --profile setup run --rm owner-init');
    expect(doc.getElementById('fingerprint')?.textContent).toBe(prefix + ' exec -T frontend-service sha256sum /run/tls/ca.crt');
    expect(doc.getElementById('windows')?.textContent).toContain('Get-FileHash -Algorithm SHA256');
    files.value = '$(untrusted)';
    files.dispatchEvent(new dom.window.Event('input'));
    expect(doc.getElementById('command')?.textContent).toBe('');
    expect(doc.getElementById('fingerprint')?.textContent).toBe('');
  } finally { dom.window.close(); }
});
