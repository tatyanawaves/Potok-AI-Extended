# /// script
# requires-python = ">=3.10"
# dependencies = ["google-auth[requests]>=2.35,<3", "psycopg[binary]>=3.2,<4"]
# ///
"""Run with uv run scripts/import-firestore.py using Google ADC and a direct
NEON_IMPORT_URL for the firestore-import branch. Only staging is replaced.
"""
import json
import os
from urllib.parse import quote

import google.auth
from google.auth.transport.requests import AuthorizedSession
import psycopg

PROJECT = 'neon-extended'
BRANCH = 'br-noisy-brook-bhx4frj7'
ROOT = f'https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents'
EXPECTED = {'board_channels', 'boards', 'conversations', 'entitlements',
            'global_stats', 'posts', 'users'}


def pages(session, path, snapshot, *, collections=False):
    url = ROOT + ''.join('/' + quote(part, safe='') for part in path)
    params = {'readTime': snapshot, 'pageSize': 100}
    while True:
        if collections:
            response = session.post(url + ':listCollectionIds', json=params, timeout=60)
        else:
            response = session.get(url, params={**params, 'showMissing': 'true'}, timeout=60)
        if not response.ok:
            raise RuntimeError(f'Firestore HTTP {response.status_code} at depth {len(path)}')
        page = response.json()
        yield from page.get('collectionIds' if collections else 'documents', [])
        if not page.get('nextPageToken'):
            return
        params['pageToken'] = page['nextPageToken']


def walk(session, path, snapshot):
    for doc in pages(session, path, snapshot):
        child = path + [doc['name'].rsplit('/', 1)[1]]
        if 'updateTime' in doc:
            yield ('/'.join(child), json.dumps(doc.get('fields', {})),
                   doc['createTime'], doc['updateTime'])
        # Missing parent documents can still have live subcollections.
        for collection in pages(session, child, snapshot, collections=True):
            yield from walk(session, child + [collection], snapshot)


def run():
    creds, _ = google.auth.default(scopes=['https://www.googleapis.com/auth/datastore'])
    with AuthorizedSession(creds) as session, psycopg.connect(
        os.environ['NEON_IMPORT_URL'], sslmode='verify-full', sslrootcert='system'
    ) as db:
        branch, snapshot = db.execute(
            "SELECT current_setting('neon.branch_id', true), clock_timestamp() - interval '5 seconds'"
        ).fetchone()
        if branch != BRANCH:
            raise RuntimeError('Wrong destination branch')
        snapshot = snapshot.isoformat()
        roots = set(pages(session, [], snapshot, collections=True))
        if not EXPECTED.issubset(roots):
            raise RuntimeError('Missing expected Firestore collections')
        db.execute('LOCK TABLE firestore_import.documents IN SHARE ROW EXCLUSIVE MODE NOWAIT')
        db.execute('CREATE TEMP TABLE incoming (LIKE firestore_import.documents INCLUDING ALL) ON COMMIT DROP')
        total = 0
        with db.cursor().copy('COPY incoming (document_path, fields, create_time, update_time) FROM STDIN') as stream:
            for root in sorted(roots):
                for row in walk(session, [root], snapshot):
                    stream.write_row(row)
                    total += 1
        if not total or db.execute('SELECT count(*) FROM incoming').fetchone()[0] != total:
            raise RuntimeError('Incomplete snapshot')
        db.execute('DELETE FROM firestore_import.documents')
        db.execute('INSERT INTO firestore_import.documents SELECT * FROM incoming')
        mismatch = db.execute('''
            SELECT EXISTS (
                SELECT * FROM incoming EXCEPT SELECT * FROM firestore_import.documents
            ) OR (SELECT count(*) FROM firestore_import.documents) <> %s
        ''', (total,)).fetchone()[0]
        if mismatch:
            raise RuntimeError('Verification failed, rolling back')
    print(f'Verified {total} documents at {snapshot} in staging')


if __name__ == '__main__':
    run()
