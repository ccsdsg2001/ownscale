package auth

import (
	"errors"

	"github.com/gabriel-vasile/ownscale/db/sqlcgen"
)

// ErrSuspended means the user is suspended.
var ErrSuspended = errors.New("user is suspended")

// ErrPendingApproval means the user joined through a join rule and no manager
// approved them yet.
var ErrPendingApproval = errors.New("user is waiting for approval")

// Blocked returns why u can't use their account, or nil if they can.
func Blocked(u sqlcgen.User) error {
	switch {
	case u.Suspended != 0:
		return ErrSuspended
	case u.PendingApproval != 0:
		return ErrPendingApproval
	}
	return nil
}
