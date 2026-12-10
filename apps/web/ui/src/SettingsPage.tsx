import { useState } from 'react';
import { getHealth, type HealthData, type SessionData } from './api';

export function SettingsPage({
  session,
  loggingOutAll,
  logoutAllError,
  onLogoutAllRequest
}: {
  session: SessionData;
  loggingOutAll: boolean;
  logoutAllError: string | null;
  onLogoutAllRequest: () => void;
}) {
  const [health, setHealth] = useState<HealthData | null>(null);

  async function loadHealth() {
    const result = await getHealth();
    if (result.status === 200 && result.body?.ok) setHealth(result.body.data);
  }

  return (
    <main className="app-main">
      <p className="section-kicker">Pengaturan</p>
      <h1>Info bot dan sesi</h1>
      <button type="button" className="ghost-button" onClick={() => void loadHealth()}>
        Periksa health
      </button>
      {health ? (
        <ul>
          <li>Versi: {health.version}</li>
          <li>Status: {health.status}</li>
          <li>Database: {health.database}</li>
          <li>Schema: {health.schema}</li>
        </ul>
      ) : null}
      <p className="board-copy">
        Nomor tertaut:{' '}
        {session.bot_status_known === false
          ? 'Status bot tidak diketahui'
          : (session.bot?.phone_masked ?? 'Belum ada')}{' '}
        · Status: {session.bot_status_known === false ? 'tidak diketahui' : (session.bot?.status ?? 'unpaired')}
      </p>
      <p className="disclaimer">
        Wabot memakai protokol WhatsApp Web tidak resmi. Gunakan nomor khusus bot.
      </p>
      {logoutAllError ? (
        <p className="form-error page-error" role="alert">
          {logoutAllError}
        </p>
      ) : null}
      <button
        type="button"
        className="ghost-button"
        onClick={onLogoutAllRequest}
        disabled={loggingOutAll}
      >
        {loggingOutAll ? 'Mencabut...' : 'Keluar dari semua perangkat'}
      </button>
    </main>
  );
}