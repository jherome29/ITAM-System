-- Disposal handoffs and outcomes appear in the existing notification inbox.
ALTER TYPE notification_alert_type ADD VALUE IF NOT EXISTS 'disposal_update';
