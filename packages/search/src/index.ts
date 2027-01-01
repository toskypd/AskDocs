import { QdrantClient } from '@qdrant/js-client-rest';

export type SearchMode = 'dense' | 'keyword' | 'hybrid';

export interface ChunkPoint {
  /** Chunk id; also the point id. */
  id: string;
  dense: number[];
  /** Text Qdrant turns into BM25 keyword vectors on the server. */
  keywordText: string;
}

export interface SearchHit {
  chunkId: string;
  documentId: string;
  version: number;
  score: number;
}

export interface SearchOptions {
  dense: number[];
  text: string;
  mode?: SearchMode;
  /** Results from each search type before merging. */
  prefetchLimit?: number;
  limit?: number;
  /** Qdrant's own time limit for the search, rounded up to whole seconds. */
  timeoutMs?: number;
}

const BM25 = 'qdrant/bm25';

/** Collection name carries the embedding model and size, so changing either never mixes vectors. */
export function collectionName(embeddingModel: string, dimensions: number): string {
  const slug = embeddingModel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  return `chunks_${slug}_${dimensions}_v1`;
}

export interface SearchIndexOptions {
  url: string;
  apiKey?: string | undefined;
  collection: string;
  dimensions: number;
}

/**
 * The only module that talks to Qdrant. Every search and delete takes a projectId and filters by it,
 * on each prefetch and on the merged query. There is deliberately no way to search without one.
 */
export function createSearchIndex(options: SearchIndexOptions) {
  const client = new QdrantClient({
    url: options.url,
    ...(options.apiKey ? { apiKey: options.apiKey } : {}),
    checkCompatibility: false,
  });
  const C = options.collection;

  const requireProject = (projectId: string) => {
    if (!projectId) throw new Error('projectId is required');
    return { key: 'projectId', match: { value: projectId } };
  };
  const docFilter = (projectId: string, documentId: string) => ({
    must: [requireProject(projectId), { key: 'documentId', match: { value: documentId } }],
  });

  return {
    collection: C,

    async ensureCollection() {
      const { exists } = await client.collectionExists(C);
      if (!exists) {
        try {
          await client.createCollection(C, {
            vectors: { dense: { size: options.dimensions, distance: 'Cosine' } },
            sparse_vectors: { bm25: { modifier: 'idf' } },
            // Per-tenant HNSW graphs (m: 0 globally, payload_m per project) keep filtered search fast.
            hnsw_config: { payload_m: 16, m: 0 },
          });
        } catch (err) {
          // Another process may have created it at the same moment.
          if (!(await client.collectionExists(C)).exists) throw err;
        }
      }
      await client.createPayloadIndex(C, {
        field_name: 'projectId',
        field_schema: { type: 'keyword', is_tenant: true },
        wait: true,
      });
      await client.createPayloadIndex(C, { field_name: 'documentId', field_schema: 'keyword', wait: true });
      await client.createPayloadIndex(C, { field_name: 'active', field_schema: 'bool', wait: true });
      await client.createPayloadIndex(C, { field_name: 'version', field_schema: 'integer', wait: true });
    },

    /** Writes points inactive. They become searchable only when the version is activated. */
    async upsertChunks(projectId: string, documentId: string, version: number, points: ChunkPoint[]) {
      requireProject(projectId);
      for (let i = 0; i < points.length; i += 128) {
        await client.upsert(C, {
          wait: true,
          points: points.slice(i, i + 128).map((p) => ({
            id: p.id,
            vector: { dense: p.dense, bm25: { text: p.keywordText, model: BM25 } },
            payload: { projectId, documentId, version, active: false, chunkId: p.id },
          })),
        });
      }
    },

    /**
     * Makes one version searchable. Older versions stay searchable until deleteVersionsBefore runs, and
     * PostgreSQL's activeVersion decides which chunks are used meanwhile, so visitors never see a gap.
     */
    async activateVersion(projectId: string, documentId: string, version: number) {
      await client.setPayload(C, {
        wait: true,
        payload: { active: true },
        filter: {
          must: [...docFilter(projectId, documentId).must, { key: 'version', match: { value: version } }],
        },
      });
    },

    /**
     * Removes versions older than `version`. Never newer ones: a newer upload may be indexing right now, and
     * this version's clean-up must not delete its points.
     */
    async deleteVersionsBefore(projectId: string, documentId: string, version: number) {
      await client.delete(C, {
        wait: true,
        filter: {
          must: [...docFilter(projectId, documentId).must, { key: 'version', range: { lt: version } }],
        },
      });
    },

    async deleteVersion(projectId: string, documentId: string, version: number) {
      await client.delete(C, {
        wait: true,
        filter: {
          must: [...docFilter(projectId, documentId).must, { key: 'version', match: { value: version } }],
        },
      });
    },

    async deleteDocument(projectId: string, documentId: string) {
      await client.delete(C, { wait: true, filter: docFilter(projectId, documentId) });
    },

    async deleteProject(projectId: string) {
      await client.delete(C, { wait: true, filter: { must: [requireProject(projectId)] } });
    },

    async countPoints(projectId: string, documentId?: string) {
      const filter = documentId ? docFilter(projectId, documentId) : { must: [requireProject(projectId)] };
      return (await client.count(C, { exact: true, filter })).count;
    },

    async search(projectId: string, o: SearchOptions): Promise<SearchHit[]> {
      const filter = { must: [requireProject(projectId), { key: 'active', match: { value: true } }] };
      const prefetchLimit = o.prefetchLimit ?? 40;
      const limit = o.limit ?? 40;
      const dense = { query: o.dense, using: 'dense', limit: prefetchLimit, filter };
      const keyword = { query: { text: o.text, model: BM25 }, using: 'bm25', limit: prefetchLimit, filter };
      const mode = o.mode ?? 'hybrid';
      const request =
        mode === 'dense'
          ? { ...dense, limit }
          : mode === 'keyword'
            ? { ...keyword, limit }
            : { prefetch: [dense, keyword], query: { rrf: { k: 60 } }, filter, limit };
      const res = await client.query(C, {
        ...request,
        with_payload: true,
        ...(o.timeoutMs && { timeout: Math.ceil(o.timeoutMs / 1000) }),
      });
      return res.points
        .map((p) => {
          const payload = p.payload as {
            projectId?: string;
            chunkId?: string;
            documentId?: string;
            version?: number;
          } | null;
          return { payload, score: p.score };
        })
        .filter((p) => p.payload?.projectId === projectId) // Belt and braces: never return another project's point.
        .map(({ payload, score }) => ({
          chunkId: String(payload?.chunkId),
          documentId: String(payload?.documentId),
          version: Number(payload?.version),
          score,
        }));
    },

    async health() {
      try {
        await client.collectionExists(C);
        return true;
      } catch {
        return false;
      }
    },
  };
}

export type SearchIndex = ReturnType<typeof createSearchIndex>;
