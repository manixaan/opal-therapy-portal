-- 136: Opal Assist — a chat can be pinned to the top of the side panel.
--
-- NULL = not pinned. Pinning changes where a chat is listed and nothing else:
-- a pinned chat is still deleted 30 days after its last turn.

ALTER TABLE assist_conversations ADD COLUMN IF NOT EXISTS pinned_at TIMESTAMPTZ;
