export interface ChallengeResponse {
  challenge: string;
}

export interface VerifyResponse {
  token: string;
}

export interface TradeResponse {
  tradeId: string;
  buyerAddress: string;
  sellerAddress: string;
  amountCngn: string;
  buyerLossBps: number;
  sellerLossBps: number;
  status: string;
  createdAt: string;
  updatedAt: string;
  eta?: string;
  carrier?: string;
}

export interface TradeListResponse {
  items: TradeResponse[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface TradeStatsResponse {
  totalTrades: number;
  totalVolume: number;
  openTrades: number;
}

export interface TradeHistoryEvent {
  eventType: string;
  timestamp: string;
  actor: string;
  metadata: Record<string, unknown>;
}

export interface TradeHistoryResponse {
  events: TradeHistoryEvent[];
}

export interface EvidenceRecord {
  id: string;
  cid: string;
  mimeType: string;
  uploadedBy: string;
  createdAt: string;
}

export interface EvidenceResponse {
  evidence: EvidenceRecord[];
}

// Request shape is derived from the shared domain schema so it cannot drift
// from what the backend accepts. See docs/shared-schemas.md.
export type { CreateTradeInput } from "@/lib/domain-schemas/trade";

export interface CreateTradeRequest {
  sellerAddress: string;
  amountUsdc: string;
  buyerLossBps: number;
  sellerLossBps: number;
}

export interface CreateTradeResponse {
  tradeId: string;
  unsignedXdr: string;
}

export interface DepositResponse {
  unsignedXdr: string;
}

export interface SubmitManifestRequest {
  driverName: string;
  driverIdNumber: string;
  vehicleRegistration: string;
  routeDescription: string;
  expectedDeliveryAt: string;
}

export interface SubmitManifestResponse {
  manifestId: number;
  unsignedXdr: string;
}

export interface PathPaymentQuote {
  source_amount: string;
  source_asset_type: string;
  source_asset_code?: string;
  destination_amount: string;
  destination_asset_type: string;
  destination_asset_code?: string;
  path: unknown[];
}

export interface SearchResultItem {
  id: string;
  title: string;
  subtitle?: string;
}

export interface SearchResponse {
  trades: SearchResultItem[];
  users: SearchResultItem[];
  contracts: SearchResultItem[];
}

export interface AdminAuditEntry {
  id: number;
  action: string;
  actorAddress: string;
  targetReference: string | null;
  note: string | null;
  createdAt: string;
}

export interface AdminAuditListResponse {
  items: AdminAuditEntry[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

/** Cursor-paginated response shape returned by the new `?cursor=` path. */
export interface AdminAuditCursorResponse {
  items: AdminAuditEntry[];
  pageInfo: {
    nextCursor: string | null;
    hasNextPage: boolean;
    limit: number;
  };
}

export type StreamStatus = "ACTIVE" | "SUSPENDED" | "TERMINATED" | "COMPLETED";

/** Derived from claimed vs. totalVested — independent of the stream's lifecycle `status`. */
export type VestingState = "not_started" | "vesting" | "fully_vested";

export interface AdminStreamSummary {
  streamId: string;
  recipient: string;
  status: StreamStatus;
  vestingState: VestingState;
  totalVested: string;
  claimed: string;
  unclaimed: string;
  pendingClawback: string;
  adminTags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AdminStreamListResponse {
  items: AdminStreamSummary[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface StreamClawbackPreviewResponse {
  streamId: string;
  remainingVested: string;
  requestedClawback: string;
  postClawbackBalance: string;
  preview: boolean;
  timestamp: string;
}

export type DisputeStatus = "OPEN" | "UNDER_REVIEW" | "RESOLVED" | "CLOSED";

export interface DisputeResponse {
  id: number;
  tradeId: string;
  initiator: string;
  reason: string;
  status: DisputeStatus;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string | null;
  trade: {
    buyerAddress: string;
    sellerAddress: string;
    amountUsdc: string;
  };
}

export interface DisputeListResponse {
  items: DisputeResponse[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    /** Cursor to fetch the next page; null when there is no next page. */
    nextCursor: number | null;
    /** Cursor to fetch the previous page; null when on the first page. */
    prevCursor: number | null;
  };
}

export interface ReputationEvent {
  id: string;
  event: string;
  impact: number;
  impactLabel: string;
  timestamp: string;
  type:
    | "trade_completed"
    | "trade_initiated"
    | "dispute_initiated"
    | "dispute_resolved"
    | "dispute_involved"
    | "account_created";
}

/** A point-in-time trust score used to chart reputation history over time. */
export interface ReputationHistoryPoint {
  score: number;
  recordedAt: string;
}

export type ReputationScorePoint = ReputationHistoryPoint;

/**
 * Cohort comparison metadata supplied by the reputation API. The frontend
 * derives percentile badges from this value and never guesses it locally.
 */
export interface ReputationCohort {
  /** Percentile rank within the cohort (0–100, higher is better). */
  percentile: number;
  /** Number of traders included in the cohort calculation. */
  cohortSize?: number;
  /** Mean trust score across the cohort, when provided. */
  averageScore?: number;
}

export interface ReputationHistoryResponse {
  history: ReputationHistoryPoint[];
}

export interface ReputationResponse {
  trustScore: number;
  totalTrades: number;
  completedTrades: number;
  disputedTrades: number;
  successRate: number;
  history: ReputationEvent[];
  /** API-provided score snapshots, when embedded in the profile response. */
  scoreHistory?: ReputationHistoryPoint[];
  /** API-provided cohort comparison metadata for percentile badges. */
  cohort?: ReputationCohort;
  /** Optional top-level aliases for API-provided cohort percentile data. */
  cohortPercentile?: number;
  cohortSize?: number;
}

// ── Trade Notes ──────────────────────────────────────────────────────────────

export interface TradeNoteResponse {
  id: string;
  tradeId: string;
  authorAddress: string;
  authorName?: string;
  body: string;
  createdAt: string;
}

export interface TradeNoteListResponse {
  notes: TradeNoteResponse[];
}

export interface CreateTradeNoteRequest {
  body: string;
}

export interface CreateTradeNoteResponse {
  note: TradeNoteResponse;
}
