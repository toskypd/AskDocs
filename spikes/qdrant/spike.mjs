// Spikes 1 + 2: server-side BM25 from { text, model: 'qdrant/bm25' }, hybrid RRF query, tenant filter.
import { createHash } from 'node:crypto';
import { QdrantClient } from '@qdrant/js-client-rest';

const C = 'chunks_spike_v1';
const DIM = 1536;
const client = new QdrantClient({ url: 'http://localhost:6333' });

// Deterministic fake embedding: hashed words into buckets, L2-normalised.
function fakeEmbed(text) {
  const v = new Array(DIM).fill(0);
  for (const w of text.toLowerCase().match(/[a-z0-9-]+/g) ?? []) {
    v[createHash('sha256').update(w).digest().readUInt32BE(0) % DIM] += 1;
  }
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}
const uuid = (s) => {
  const h = createHash('sha1').update(s).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

if ((await client.collectionExists(C)).exists) await client.deleteCollection(C);
await client.createCollection(C, {
  vectors: { dense: { size: DIM, distance: 'Cosine' } },
  sparse_vectors: { bm25: { modifier: 'idf' } },
  hnsw_config: { payload_m: 16, m: 0 },
});
await client.createPayloadIndex(C, { field_name: 'projectId', field_schema: { type: 'keyword', is_tenant: true } });
await client.createPayloadIndex(C, { field_name: 'documentId', field_schema: 'keyword' });
await client.createPayloadIndex(C, { field_name: 'active', field_schema: 'bool' });

// Two projects with near-identical documents; only the details differ.
const docs = {
  projA: [
    'Refunds on the Pro plan are available within 30 days. Contact billing for alpha refunds.',
    'Error ERR-4012 means the upload exceeded the 50 MB size limit in project alpha.',
    'The Starter plan costs 9 dollars per month for alpha customers.',
  ],
  projB: [
    'Refunds on the Pro plan are available within 14 days. Contact billing for beta refunds.',
    'Error ERR-4013 means the upload exceeded the 20 MB size limit in project beta.',
    'The Starter plan costs 12 dollars per month for beta customers.',
    'Inactive old version: refunds are never available.',
  ],
};
const points = [];
for (const [projectId, texts] of Object.entries(docs)) {
  texts.forEach((text, i) => {
    points.push({
      id: uuid(`${projectId}-doc${i}-v1-0`),
      vector: { dense: fakeEmbed(text), bm25: { text, model: 'qdrant/bm25' } },
      payload: { projectId, documentId: `${projectId}-doc${i}`, version: 1, active: !text.startsWith('Inactive'), chunkId: `${projectId}-c${i}`, text },
    });
  });
}
await client.upsert(C, { wait: true, points });
// Upserting the same ids again must overwrite, not duplicate.
await client.upsert(C, { wait: true, points });
const count = (await client.count(C, { exact: true })).count;
console.log(`points after double upsert: ${count} (expected ${points.length})`);

// Spike 1: did the server build sparse BM25 vectors?
const [p] = await client.retrieve(C, { ids: [points[1].id], with_vector: true });
console.log('stored bm25 sparse vector:', { indices: p.vector.bm25.indices.length, values: p.vector.bm25.values.slice(0, 3) });

const filterFor = (projectId) => ({ must: [{ key: 'projectId', match: { value: projectId } }, { key: 'active', match: { value: true } }] });

async function search(mode, projectId, question) {
  const filter = filterFor(projectId);
  const dense = { query: fakeEmbed(question), using: 'dense', limit: 40, filter };
  const bm25 = { query: { text: question, model: 'qdrant/bm25' }, using: 'bm25', limit: 40, filter };
  const req =
    mode === 'dense' ? dense :
    mode === 'bm25' ? bm25 :
    { prefetch: [dense, bm25], query: { rrf: { k: 60 } }, filter, limit: 40 };
  const r = await client.query(C, { ...req, with_payload: true });
  return r.points.map((pt) => pt.payload);
}

let failures = 0;
const questions = ['How do refunds work on the Pro plan?', 'What does ERR-4012 mean?', 'What does ERR-4013 mean?', 'Starter plan price'];
for (const mode of ['dense', 'bm25', 'hybrid']) {
  for (const projectId of ['projA', 'projB']) {
    for (const q of questions) {
      const hits = await search(mode, projectId, q);
      const leaked = hits.filter((h) => h.projectId !== projectId || !h.active);
      if (leaked.length) { failures++; console.log('LEAK', mode, projectId, q, leaked); }
    }
  }
}
console.log(`tenant check: ${3 * 2 * questions.length} searches, leaks or inactive hits: ${failures}`);

const top = async (mode, proj, q) => (await search(mode, proj, q))[0]?.text;
console.log('bm25 projA "ERR-4012" top:', await top('bm25', 'projA', 'What does ERR-4012 mean?'));
console.log('hybrid projA "ERR-4012" top:', await top('hybrid', 'projA', 'What does ERR-4012 mean?'));
console.log('hybrid projB "refund" top:', await top('hybrid', 'projB', 'How do refunds work on the Pro plan?'));
console.log('hybrid projB "ERR-4012" (absent in B) returns only B:', (await search('hybrid', 'projB', 'ERR-4012')).every((h) => h.projectId === 'projB'));

const ok = count === points.length && p.vector.bm25.indices.length > 0 && failures === 0;
console.log(ok ? 'PASS' : 'FAIL');
await client.deleteCollection(C);
