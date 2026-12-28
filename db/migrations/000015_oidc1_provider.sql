-- +goose Up
UPDATE users SET provider = 'oidc1' WHERE provider = 'oidc';
UPDATE org_join_rules SET provider = 'oidc1' WHERE provider = 'oidc';

-- +goose Down
UPDATE users SET provider = 'oidc' WHERE provider = 'oidc1';
UPDATE org_join_rules SET provider = 'oidc' WHERE provider = 'oidc1';
