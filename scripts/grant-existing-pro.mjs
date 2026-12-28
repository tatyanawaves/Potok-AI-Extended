/** Preview by default. Pass --apply after reviewing the account count. */
const project = 'neon-extended';
const apply = process.argv.includes('--apply');
const cutoff = new Date(process.argv[2] || '').getTime();
if (!Number.isFinite(cutoff) || cutoff > Date.now()) {
    throw new Error('Expected the rollout cutoff as an ISO timestamp in the past.');
}

const token = process.env.NEON_MIGRATION_ACCESS_TOKEN;
if (!token) throw new Error('An authorized Google OAuth access token is required.');
const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'x-goog-user-project': project };

async function request(url, options) {
    const response = await fetch(url, { ...options, headers });
    const body = await response.json();
    if (!response.ok && !(options?.method === 'GET' && response.status === 404)) {
        throw new Error(`Google API: ${response.status} ${body.error?.status ?? ''}`);
    }
    return response.ok ? body : null;
}

const accounts = new Set();
let nextPageToken;
do {
    const query = new URLSearchParams({ maxResults: '1000', fields: 'users(localId,createdAt),nextPageToken' });
    if (nextPageToken) query.set('nextPageToken', nextPageToken);
    const page = await request(`https://identitytoolkit.googleapis.com/v1/projects/${project}/accounts:batchGet?${query}`);
    for (const user of page.users ?? []) {
        if (!user.localId || !user.createdAt) throw new Error('Account missing creation metadata.');
        if (Number(user.createdAt) <= cutoff) accounts.add(user.localId);
    }
    nextPageToken = page.nextPageToken;
} while (nextPageToken);

console.log(`Existing accounts through ${new Date(cutoff).toISOString()}: ${accounts.size}`);
if (apply) {
    const documents = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;
    const proUntilMs = Date.UTC(9999, 11, 31);
    let granted = 0;
    for (const uid of accounts) {
        const path = `${documents}/entitlements/${encodeURIComponent(uid)}`;
        const previous = await request(path, { method: 'GET' });
        if (Number(previous?.fields?.proUntilMs?.integerValue) >= proUntilMs) continue;
        const condition = previous
            ? ['currentDocument.updateTime', previous.updateTime]
            : ['currentDocument.exists', 'false'];
        const params = new URLSearchParams([condition, ['updateMask.fieldPaths', 'proUntilMs']]);
        await request(`${path}?${params}`, {
            method: 'PATCH',
            body: JSON.stringify({ fields: { proUntilMs: { integerValue: String(proUntilMs) } } })
        });
        granted++;
    }
    console.log(`Pro: ${granted} updated, ${accounts.size - granted} already covered.`);
}
