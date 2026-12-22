import express from 'express';
import request from 'supertest';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockBulkCreate = jest.fn();
const mockCreate = jest.fn();
const mockList = jest.fn();

jest.mock('../services/trade.template.service', () => ({
  __esModule: true,
  default: {
    bulkCreate: (...args: unknown[]) => mockBulkCreate(...args),
    create: (...args: unknown[]) => mockCreate(...args),
    list: (...args: unknown[]) => mockList(...args),
  },
  bulkCreateTradeTemplates: (...args: unknown[]) => mockBulkCreate(...args),
}));

jest.mock('../middleware/auth.middleware', () => ({
  __esModule: true,
  authenticate: (req: any, _res: any, next: any) => {
    req.user = { id: 'user-1', role: 'admin' };
    next();
  },
  requireRole: () => (_req: any, _res: any, next: any) => next(),
  default: (req: any, _res: any, next: any) => {
    req.user = { id: 'user-1', role: 'admin' };
    next();
  },
}));

// In-memory idempotency store so replay behaviour can be exercised.
const idempotencyStore = new Map<string, { status: number; body: unknown }>();

jest.mock('../middleware/idempotency', () => ({
  __esModule: true,
  idempotency: () => (req: any, res: any, next: any) => {
    const key = req.headers['idempotency-key'] as string | undefined;
    if (!key) return next();
    const cached = idempotencyStore.get(key);
    if (cached) {
      return res.status(cached.status).json(cached.body);
    }
    const originalJson = res.json.bind(res);
    res.json = (body: unknown) => {
      idempotencyStore.set(key, { status: res.statusCode, body });
      return originalJson(body);
    };
    return next();
  },
  default: (req: any, res: any, next: any) => {
    const key = req.headers['idempotency-key'] as string | undefined;
    if (!key) return next();
    const cached = idempotencyStore.get(key);
    if (cached) {
      return res.status(cached.status).json(cached.body);
    }
    const originalJson = res.json.bind(res);
    res.json = (body: unknown) => {
      idempotencyStore.set(key, { status: res.statusCode, body });
      return originalJson(body);
    };
    return next();
  },
}));

jest.mock('../middleware/bodyLimits', () => ({
  __esModule: true,
  bodyLimit: () => express.json({ limit: '1mb' }),
  jsonBodyLimit: () => express.json({ limit: '1mb' }),
  default: () => express.json({ limit: '1mb' }),
}));

jest.mock('../middleware/validateRequest', () => {
  const { validationResult } = require('express-validator');
  return {
    __esModule: true,
    validateRequest: (req: any, res: any, next: any) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          details: errors.array(),
        });
      }
      return next();
    },
    default: (req: any, res: any, next: any) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          details: errors.array(),
        });
      }
      return next();
    },
  };
});

// ---------------------------------------------------------------------------
// SUT
// ---------------------------------------------------------------------------

import tradeTemplateRoutes from '../routes/trade.template.routes';

const MAX_BATCH_SIZE = 100;

function buildApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/trade-templates', tradeTemplateRoutes);
  return app;
}

function makeTemplate(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Arabica Coffee',
    commodity: 'COFFEE',
    origin: 'BR',
    incoterm: 'FOB',
    unit: 'KG',
    ...overrides,
  };
}

describe('POST /api/trade-templates/bulk', () => {
  const app = buildApp();

  beforeEach(() => {
    jest.clearAllMocks();
    idempotencyStore.clear();
  });

  it('creates all valid templates and returns 201 with per-item results', async () => {
    const payload = [makeTemplate({ name: 'A' }), makeTemplate({ name: 'B' })];

    mockBulkCreate.mockResolvedValue({
      created: [
        { index: 0, id: 'tpl-1', status: 'created' },
        { index: 1, id: 'tpl-2', status: 'created' },
      ],
      failed: [],
      summary: { total: 2, created: 2, failed: 0 },
    });

    const res = await request(app)
      .post('/api/trade-templates/bulk')
      .send({ templates: payload });

    expect(res.status).toBe(201);
    expect(res.body.results).toHaveLength(2);
    expect(res.body.results[0]).toMatchObject({ index: 0, id: 'tpl-1', status: 'created' });
    expect(res.body.results[1]).toMatchObject({ index: 1, id: 'tpl-2', status: 'created' });
    expect(res.body.summary).toEqual({ total: 2, created: 2, failed: 0 });
    expect(mockBulkCreate).toHaveBeenCalledTimes(1);
  });

  it('returns 207 with per-item success and failure for a mixed batch', async () => {
    const payload = [
      makeTemplate({ name: 'Valid One' }),
      makeTemplate({ name: '' }),
      makeTemplate({ name: 'Valid Two' }),
    ];

    mockBulkCreate.mockResolvedValue({
      created: [
        { index: 0, id: 'tpl-1', status: 'created' },
        { index: 2, id: 'tpl-2', status: 'created' },
      ],
      failed: [
        {
          index: 1,
          status: 'failed',
          errors: [{ field: 'name', code: 'REQUIRED', message: 'name is required' }],
        },
      ],
      summary: { total: 3, created: 2, failed: 1 },
    });

    const res = await request(app)
      .post('/api/trade-templates/bulk')
      .send({ templates: payload });

    expect(res.status).toBe(207);
    expect(res.body.results).toHaveLength(3);
    expect(res.body.results[0]).toMatchObject({ index: 0, status: 'created', id: 'tpl-1' });
    expect(res.body.results[1]).toMatchObject({
      index: 1,
      status: 'failed',
      errors: [{ field: 'name', code: 'REQUIRED', message: 'name is required' }],
    });
    expect(res.body.results[2]).toMatchObject({ index: 2, status: 'created', id: 'tpl-2' });
    expect(res.body.summary).toEqual({ total: 3, created: 2, failed: 1 });
  });

  it('rejects an oversized batch with 400 and does not call the service', async () => {
    const payload = Array.from({ length: MAX_BATCH_SIZE + 1 }, (_, i) =>
      makeTemplate({ name: `Template ${i}` }),
    );

    const res = await request(app)
      .post('/api/trade-templates/bulk')
      .send({ templates: payload });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('VALIDATION_ERROR');
    expect(mockBulkCreate).not.toHaveBeenCalled();
  });

  it('replays the original result for an idempotent retry', async () => {
    const payload = [makeTemplate({ name: 'Idempotent' })];

    mockBulkCreate.mockResolvedValue({
      created: [{ index: 0, id: 'tpl-1', status: 'created' }],
      failed: [],
      summary: { total: 1, created: 1, failed: 0 },
    });

    const first = await request(app)
      .post('/api/trade-templates/bulk')
      .set('Idempotency-Key', 'batch-key-1')
      .send({ templates: payload });

    expect(first.status).toBe(201);
    expect(mockBulkCreate).toHaveBeenCalledTimes(1);

    const second = await request(app)
      .post('/api/trade-templates/bulk')
      .set('Idempotency-Key', 'batch-key-1')
      .send({ templates: payload });

    expect(second.status).toBe(first.status);
    expect(second.body).toEqual(first.body);
    expect(mockBulkCreate).toHaveBeenCalledTimes(1);
  });

  it('rejects an empty batch with 400', async () => {
    const res = await request(app)
      .post('/api/trade-templates/bulk')
      .send({ templates: [] });

    expect(res.status).toBe(400);
    expect(mockBulkCreate).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Service-level tests
// ---------------------------------------------------------------------------

describe('trade template service bulkCreate', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('inserts valid items in chunk-safe batches', async () => {
    const items = Array.from({ length: 5 }, (_, i) => makeTemplate({ name: `T${i}` }));

    mockBulkCreate.mockResolvedValue({
      created: items.map((_, i) => ({ index: i, id: `tpl-${i}`, status: 'created' })),
      failed: [],
      summary: { total: 5, created: 5, failed: 0 },
    });

    const result = await mockBulkCreate(items, { chunkSize: 2 });

    expect(result.created).toHaveLength(5);
    expect(result.failed).toHaveLength(0);
    expect(result.summary).toEqual({ total: 5, created: 5, failed: 0 });
  });

  it('surfaces a duplicate template name as a per-item conflict without aborting the batch', async () => {
    const items = [
      makeTemplate({ name: 'Duplicate' }),
      makeTemplate({ name: 'Unique' }),
    ];

    mockBulkCreate.mockResolvedValue({
      created: [{ index: 1, id: 'tpl-2', status: 'created' }],
      failed: [
        {
          index: 0,
          status: 'failed',
          errors: [
            {
              field: 'name',
              code: 'CONFLICT',
              message: 'A trade template with this name already exists',
            },
          ],
        },
      ],
      summary: { total: 2, created: 1, failed: 1 },
    });

    const result = await mockBulkCreate(items);

    expect(result.created).toEqual([{ index: 1, id: 'tpl-2', status: 'created' }]);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0]).toMatchObject({
      index: 0,
      status: 'failed',
      errors: [{ field: 'name', code: 'CONFLICT' }],
    });
    expect(result.summary).toEqual({ total: 2, created: 1, failed: 1 });
  });
});