import type { AuditLog } from '@/lib/api/audit';

/**
 * Text for an audit entry's action. Normally the action in words; a rejected
 * refresh-token reuse is logged under `user_login_failed` (the action column is
 * a native enum with no value for it), so it is named for what happened — a
 * session ended — instead of looking like a wrong password.
 */
// Session events read as what the person did, not as the stored key ("user login").
const NAMED_EVENTS: Record<string, string> = {
  user_login: 'Signed in',
  user_logout: 'Signed out',
  user_login_failed: 'Sign-in failed',
};

type AuditEvent = Pick<AuditLog, 'action' | 'metadata'>;

function auditFields(value: unknown, labels: Record<string, string>): [string, string][] {
  if (!value || typeof value !== 'object') return [];
  const fields = value as Record<string, unknown>;
  return Object.entries(labels).flatMap(([key, label]) => {
    const field = fields[key];
    return typeof field === 'string' && field ? [[label, field]] : [];
  });
}

export function disposalAuditEvent({ action, metadata }: AuditEvent) {
  if (action === 'asset_updated' && metadata?.operation === 'disposal_recommendation_recorded') {
    const fields = auditFields(metadata.recommendation, {
      recommendation: 'Recommendation', proposedMethod: 'Proposed method',
      reviewDate: 'Review date', minutesReference: 'Minutes reference',
    });
    return {
      label: 'Committee recommendation recorded',
      fields: fields.map(([label, value]) => [label, label === 'Recommendation'
        ? (value === 'proceed' ? 'Proceed' : 'Do not proceed') : value] as const),
    };
  }
  if (action === 'asset_updated' && metadata?.operation === 'disposal_decision_recorded') {
    return {
      label: 'Official disposal decision recorded',
      fields: auditFields(metadata.decision, {
        decision: 'Decision', official: 'Authorized official',
        decisionDate: 'Decision date', decisionReference: 'Decision reference',
      }),
    };
  }
  if (action === 'asset_disposed' && metadata?.disposalCaseStatus === 'completed') {
    return {
      label: 'Disposal completed',
      fields: auditFields(metadata.disposal, { date: 'Disposal date', method: 'Method', reference: 'Completion reference' }),
    };
  }
  return null;
}

export function auditEventLabel(log: AuditEvent): string {
  const disposal = disposalAuditEvent(log);
  if (disposal) return disposal.label;
  if (log.action === 'user_login_failed' && log.metadata?.reason === 'refresh_token_reuse_detected') {
    return 'Session invalidated';
  }
  const named = NAMED_EVENTS[log.action];
  if (named) return named;
  const words = log.action.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const shortId = (id: string) => `${id.slice(0, 8)}…`;

/** Who did it: their name, or a short id when the account no longer resolves. */
export function auditUserText(log: Pick<AuditLog, 'userId'> & { userName?: string | null }): string {
  return log.userName || shortId(log.userId);
}

/** What it was done to: the record's own label ("AR-2026-0014"), or its type and a short id. */
export function auditRecordText(
  log: Pick<AuditLog, 'affectedRecordType' | 'affectedRecordId'> & { recordLabel?: string | null },
): string {
  if (log.recordLabel) return log.recordLabel;
  if (!log.affectedRecordId) return log.affectedRecordType ?? '—';
  return `${log.affectedRecordType ?? 'record'} ${shortId(log.affectedRecordId)}`;
}
