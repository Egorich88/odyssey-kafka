// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import CreateClusterPanel from './CreateClusterPanel';
import ClusterSettingsPanel from './ClusterSettingsPanel';

afterEach(cleanup);

it('создаёт профиль через bootstrap без поля ZooKeeper', () => {
  const save = vi.fn();
  const { container } = render(<CreateClusterPanel onSave={save} onCancel={vi.fn()} />);
  expect(screen.queryByText(/Zookeeper/i)).toBeNull();
  fireEvent.change(container.querySelector('input[name="name"]')!, { target: { value: 'Тестовый кластер' } });
  fireEvent.change(container.querySelector('input[name="brokers"]')!, { target: { value: 'a.test:9092,b.test:9092' } });
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  expect(save.mock.calls[0][0]).toMatchObject({ brokers: 'a.test:9092,b.test:9092', authType: 'PLAINTEXT' });
  expect(save.mock.calls[0][0]).not.toHaveProperty('zookeeper');
});

it('сохраняет старый профиль без потери настроек и без редактирования ZooKeeper', () => {
  const save = vi.fn();
  const cluster = { id: 'old', name: 'Старый кластер', brokers: 'a.test:9093,b.test:9093',
    zookeeper: 'zk.test:2181', authType: 'SASL', saslMechanism: 'SCRAM-SHA-512',
    username: 'synthetic-user', password: 'synthetic-password' };
  const { container } = render(<ClusterSettingsPanel cluster={cluster} onSave={save}
    onCancel={vi.fn()} onDelete={vi.fn()} />);
  expect(container.querySelector('[name="zookeeper"]')).toBeNull();
  fireEvent.change(container.querySelector('input[name="name"]')!, { target: { value: 'Новое имя' } });
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить изменения' }));
  expect(save).toHaveBeenCalledWith({ ...cluster, name: 'Новое имя' });
});

it('редактирует серверный профиль без возвращённых паролей и ключей', () => {
  const save=vi.fn();
  const profile={id:'server-id',name:'SASL',brokers:'a.test:9094,b.test:9094',authType:'SASL',saslMechanism:'SCRAM-SHA-512',revision:3};
  const {container}=render(<ClusterSettingsPanel cluster={profile} onSave={save} onCancel={vi.fn()} onDelete={vi.fn()} />);
  expect((container.querySelector('input[name="password"]') as HTMLInputElement).value).toBe('');
  fireEvent.change(container.querySelector('input[name="name"]')!,{target:{value:'Новое имя'}});
  fireEvent.click(screen.getByRole('button',{name:'Сохранить изменения'}));
  expect(save).toHaveBeenCalledWith({...profile,name:'Новое имя'});
  expect(save.mock.calls[0][0]).not.toHaveProperty('password');
});

it('маскирует введённый пароль и снова скрывает его при выходе из поля', () => {
  const save = vi.fn();
  const profile = { id: 'id', name: 'SASL', brokers: 'a.test:9094', authType: 'SASL', revision: 3 };
  render(<ClusterSettingsPanel cluster={profile} onSave={save} onCancel={vi.fn()} onDelete={vi.fn()} />);
  const field = screen.getByLabelText('Пароль Kafka') as HTMLInputElement;
  fireEvent.change(field, { target: { value: 'synthetic-password' } });
  expect(field.type).toBe('password');
  fireEvent.click(screen.getByRole('button', { name: 'Показать пароль' }));
  expect(field.type).toBe('text');
  fireEvent.blur(screen.getByRole('button', { name: 'Скрыть пароль' }), { relatedTarget: screen.getByRole('button', { name: 'Сохранить изменения' }) });
  expect(field.type).toBe('password');
  expect(field.value).toBe('synthetic-password');
  expect(save).not.toHaveBeenCalled();
});
