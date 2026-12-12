// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import i18n from '../i18n';
import Settings from './Settings';
import pkg from '../../package.json';

vi.mock('../contexts/ThemeContext', () => ({ useTheme: () => ({ theme: 'dark', setTheme: vi.fn() }) }));
vi.mock('../contexts/LanguageContext', () => ({ useLanguage: () => ({ changeLanguage: vi.fn() }) }));
vi.mock('../contexts/ClusterContext', () => ({ useCluster: () => ({ currentCluster: null }) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each(['ru', 'en'])('открывает вкладки по ссылке без кластера (%s)', async language => {
  await i18n.changeLanguage(language);
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })));
  render(<MemoryRouter initialEntries={['/settings#about']}><Settings /></MemoryRouter>);
  expect(screen.queryByText(i18n.t('monitoring.title'))).toBeNull();
  expect(screen.queryByText(i18n.t('jmx.title'))).toBeNull();
  const tabs = screen.getAllByRole('tab');
  expect(tabs).toHaveLength(5);
  expect(tabs[0].getAttribute('aria-selected')).toBe('true');
  fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
  expect(screen.getByRole('tabpanel').textContent).toContain(pkg.version);
  fireEvent.click(tabs[2]);
  expect(screen.getByRole('link').getAttribute('href')).toBe('https://egorich88.github.io/odyssey-kafka/' + (language === 'en' ? 'en/' : ''));
  fireEvent.click(tabs[3]);
  expect(screen.getByRole('link').getAttribute('href')).toContain('LICENSE-2.0');
  fireEvent.click(tabs[4]);
  expect(screen.getByRole('link').getAttribute('href')).toBe('https://github.com/Egorich88/odyssey-kafka');
});
