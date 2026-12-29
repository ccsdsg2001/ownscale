-- +goose Up
-- directory_connections are organizations whose company directory creates and
-- suspends their members.
CREATE TABLE directory_connections (
    organization_id TEXT PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
    -- The login provider whose users the directory lists.
    provider TEXT NOT NULL,
    -- SHA-256 of the token the directory sends.
    token_hash TEXT NOT NULL DEFAULT '',
    last_sync_at DATETIME,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX idx_directory_connections_token ON directory_connections(token_hash) WHERE token_hash != '';

-- The directory's userName for them. Empty if the directory doesn't list them.
ALTER TABLE users ADD COLUMN directory_user_name TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX idx_users_directory_user_name ON users(organization_id, directory_user_name COLLATE NOCASE) WHERE directory_user_name != '';
-- Whether the directory says they left.
ALTER TABLE users ADD COLUMN directory_inactive INTEGER NOT NULL DEFAULT 0;
-- Without a login, an account is one the directory created and nobody proved
-- to be theirs yet, and it may be deleted. These accounts are older than the column.
UPDATE users SET last_login_at = created_at WHERE last_login_at IS NULL;

-- An admin and the directory suspend users independently, so that neither
-- undoes the other.
ALTER TABLE users RENAME COLUMN suspended TO suspended_by_admin;
ALTER TABLE users ADD COLUMN suspended INTEGER NOT NULL AS (suspended_by_admin OR directory_inactive) VIRTUAL;

-- +goose Down
ALTER TABLE users DROP COLUMN suspended;
UPDATE users SET suspended_by_admin = 1 WHERE directory_inactive != 0;
ALTER TABLE users RENAME COLUMN suspended_by_admin TO suspended;
ALTER TABLE users DROP COLUMN directory_inactive;
DROP INDEX idx_users_directory_user_name;
ALTER TABLE users DROP COLUMN directory_user_name;
DROP TABLE directory_connections;
