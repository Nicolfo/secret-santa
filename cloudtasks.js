// Cleanup on demand, for hosts that pause the process between requests (Cloud Run scales to zero and
// throttles the CPU outside requests, so the cleanup timer in server.js cannot be relied on there).
// After every claim, Cloud Tasks is asked to call POST /internal/cleanup once the grace period is over:
// an unconfirmed draw is still erased on time, and nothing (not even the database) wakes up while
// nobody uses the site.

const METADATA_TOKEN = 'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';

// queue: projects/<project>/locations/<region>/queues/<queue>
// url:   https://<host>/internal/cleanup
// token: the CLEANUP_TOKEN the endpoint expects
export function cloudTasksCleanup({ queue, url, token, delaySeconds, fetch = globalThis.fetch }) {
  let cached = { value: '', expires: 0 };

  // The credentials of the service account the instance runs as, from the metadata server.
  async function accessToken() {
    if (Date.now() < cached.expires) return cached.value;
    const response = await fetch(METADATA_TOKEN, { headers: { 'Metadata-Flavor': 'Google' } });
    if (!response.ok) throw new Error(`metadata server: HTTP ${response.status}`);
    const { access_token: value, expires_in: seconds } = await response.json();
    cached = { value, expires: Date.now() + (seconds - 60) * 1000 };
    return value;
  }

  return async function scheduleCleanup() {
    // Rounded up to the minute, plus half a minute of margin: every claim of the same minute maps to the
    // same task name, and Cloud Tasks refuses the duplicates with 409.
    const at = Math.ceil(Date.now() / 60_000) * 60_000 + (delaySeconds + 30) * 1000;
    const response = await fetch(`https://cloudtasks.googleapis.com/v2/${queue}/tasks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        task: {
          name: `${queue}/tasks/cleanup-${at}`,
          scheduleTime: new Date(at).toISOString(),
          httpRequest: { httpMethod: 'POST', url, headers: { 'X-Cleanup-Token': token } },
        },
      }),
    });
    const text = await response.text();
    if (!response.ok && response.status !== 409) throw new Error(`Cloud Tasks: HTTP ${response.status} ${text}`);
  };
}
