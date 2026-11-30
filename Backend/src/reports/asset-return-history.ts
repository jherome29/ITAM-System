import type { EntityManager } from 'typeorm';
import {
  AssetRequestStatus,
  AssetRequestType,
  AuditAction,
} from '../../../packages/shared/src/enums';

interface ReturnHistoryEntry {
  received_at: Date;
  request_number: string | null;
  item_description: string | null;
  property_number: string | null;
  returned_by: string | null;
  received_by: string | null;
  condition: string | null;
  source: string;
}

/** One row per confirmed handover. Earlier versions linked returns to the request in transaction notes. */
const ASSET_RETURN_HISTORY_SQL = `
WITH completion_logs AS (
  SELECT DISTINCT ON (affected_record_id) affected_record_id, timestamp, user_id, metadata
  FROM audit_logs
  WHERE action = $1 AND affected_record_type = 'asset_request' AND metadata->>'type' = $2
  ORDER BY affected_record_id, timestamp DESC, id DESC
), request_returns AS (
  SELECT r.id::text AS request_id, r.asset_id::text AS asset_id, r.request_number,
         COALESCE(r.completed_at, l.timestamp, r.updated_at) AS received_at,
         r.requested_by_id::text AS returned_by_id,
         COALESCE(r.completed_by_id, l.user_id)::text AS received_by_id,
         l.metadata, 'Return request' AS source
  FROM asset_requests r
  LEFT JOIN completion_logs l ON l.affected_record_id = r.id
  WHERE r.type = $2 AND r.status = $3
  UNION ALL
  SELECT l.affected_record_id::text, l.metadata->>'assetId', l.metadata->>'requestNumber',
         l.timestamp, l.metadata->>'returnedById', l.user_id::text, l.metadata, 'Audit only'
  FROM completion_logs l
  WHERE NOT EXISTS (SELECT 1 FROM asset_requests r WHERE r.id = l.affected_record_id)
), all_returns AS (
  SELECT asset_id, request_number, received_at, returned_by_id, received_by_id, metadata, source
  FROM request_returns
  UNION ALL
  SELECT t.asset_id::text, NULL, t.timestamp, l.metadata->>'returnedById', t.performed_by_id::text,
         l.metadata, 'Direct return'
  FROM asset_transactions t
  LEFT JOIN audit_logs l ON l.action = $4 AND l.affected_record_id = t.asset_id
    AND l.affected_record_type = 'asset' AND l.metadata->>'assetTransactionId' = t.id::text
  WHERE t.action = $5
    AND NOT EXISTS (
      SELECT 1 FROM request_returns r
      WHERE r.request_id = l.metadata->>'assetRequestId'
        OR (r.asset_id = t.asset_id::text
          AND r.request_number = substring(t.notes from '^(AR-[0-9]+-[0-9]+) [(]Return[)]:'))
    )
)
SELECT h.received_at, h.request_number,
       COALESCE(h.metadata->>'itemDescription', a.item_description) AS item_description,
       COALESCE(h.metadata->>'propertyNumber', a.property_number) AS property_number,
       NULLIF(trim(concat_ws(' ', holder.first_name, holder.last_name)), '') AS returned_by,
       NULLIF(trim(concat_ws(' ', receiver.first_name, receiver.last_name)), '') AS received_by,
       h.metadata->>'returnCondition' AS condition, h.source
FROM all_returns h
LEFT JOIN assets a ON a.id::text = h.asset_id
LEFT JOIN users holder ON holder.id::text = h.returned_by_id
LEFT JOIN users receiver ON receiver.id::text = h.received_by_id
ORDER BY h.received_at DESC, h.request_number, property_number
`;

export function loadAssetReturnHistory(manager: EntityManager) {
  return manager.query<ReturnHistoryEntry[]>(ASSET_RETURN_HISTORY_SQL, [
    AuditAction.ASSET_REQUEST_COMPLETED,
    AssetRequestType.RETURN,
    AssetRequestStatus.COMPLETED,
    // Synchronised test schemas define separate enum types for the two tables.
    AuditAction.ASSET_RETURNED,
    AuditAction.ASSET_RETURNED,
  ]);
}
