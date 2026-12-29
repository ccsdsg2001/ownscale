-- name: SetDirectoryToken :exec
INSERT INTO directory_connections (organization_id, provider, token_hash)
VALUES (?, ?, ?)
ON CONFLICT(organization_id) DO UPDATE SET provider = excluded.provider, token_hash = excluded.token_hash;

-- name: GetDirectoryConnection :one
SELECT * FROM directory_connections WHERE organization_id = ?;

-- name: GetDirectoryConnectionByToken :one
SELECT * FROM directory_connections WHERE token_hash = ? AND token_hash != '';

-- name: TouchDirectoryConnection :exec
UPDATE directory_connections SET last_sync_at = CURRENT_TIMESTAMP
WHERE organization_id = ? AND (last_sync_at IS NULL OR last_sync_at < datetime('now', '-1 minute'));

-- name: DeleteDirectoryConnection :exec
DELETE FROM directory_connections WHERE organization_id = ?;

-- name: ReleaseDirectoryUsers :exec
-- Makes the directory's suspensions an admin's, so that people who left stay
-- suspended without the directory.
UPDATE users
SET suspended_by_admin = suspended, directory_user_name = '', directory_inactive = 0, updated_at = CURRENT_TIMESTAMP
WHERE organization_id = ? AND (directory_user_name != '' OR directory_inactive != 0);

-- name: CreateDirectoryUser :one
-- Leaves last_login_at empty until the person signs in.
INSERT INTO users (id, organization_id, role, provider, provider_user_id, email, name, headscale_user_id, directory_user_name, directory_inactive)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
RETURNING *;

-- name: GetDirectoryUser :one
SELECT * FROM users WHERE organization_id = ? AND id = ? AND directory_user_name != '';

-- name: GetDirectoryUserByUserName :one
SELECT * FROM users
WHERE organization_id = ? AND directory_user_name = ? COLLATE NOCASE AND directory_user_name != '';

-- name: ListDirectoryUsers :many
SELECT * FROM users WHERE organization_id = ? AND directory_user_name != ''
ORDER BY created_at, id LIMIT ? OFFSET ?;

-- name: CountDirectoryUsers :one
SELECT COUNT(*) FROM users WHERE organization_id = ? AND directory_user_name != '';

-- name: UpdateDirectoryUser :exec
-- The directory vouches for its active people, so they need no approval.
UPDATE users
SET directory_user_name = sqlc.arg(user_name),
    directory_inactive = sqlc.arg(inactive),
    pending_approval = CASE WHEN sqlc.arg(inactive) != 0 THEN pending_approval ELSE 0 END,
    updated_at = CURRENT_TIMESTAMP
WHERE id = sqlc.arg(id);

-- name: ForgetDirectoryUser :exec
-- They stay suspended.
UPDATE users SET directory_user_name = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?;

-- name: ListMembersOutsideDirectory :many
-- Lists members the directory can't suspend because it doesn't list them.
SELECT * FROM users
WHERE organization_id = ? AND suspended = 0 AND directory_user_name = ''
ORDER BY created_at;

-- name: DeleteUserWithoutLogin :execrows
DELETE FROM users WHERE id = ? AND last_login_at IS NULL;
