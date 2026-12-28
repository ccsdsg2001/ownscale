package handlers

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/gabriel-vasile/ownscale/auth"
	"github.com/gabriel-vasile/ownscale/db/sqlcgen"
	"github.com/gabriel-vasile/ownscale/hscl"
)

// errSuspendedMessage is what a suspended user is told.
const errSuspendedMessage = "your account is suspended, contact an admin of your organization"

// logOutTimeout bounds restarting headscale and logging a member out.
const logOutTimeout = time.Minute

// SuspendMember handles POST /api/members/{id}/suspend. The member keeps
// their account, but can't use it until restored, and their devices are
// logged out. If that fails they stay suspended, and suspending them again retries.
func (h *Handlers) SuspendMember(w http.ResponseWriter, r *http.Request) {
	h.setMemberSuspended(w, r, true)
}

// RestoreMember handles POST /api/members/{id}/restore. The member can sign
// in again, on each device too; revoked pre-auth keys stay revoked.
func (h *Handlers) RestoreMember(w http.ResponseWriter, r *http.Request) {
	h.setMemberSuspended(w, r, false)
}

func (h *Handlers) setMemberSuspended(w http.ResponseWriter, r *http.Request, suspended bool) {
	caller, org, r, ok := h.callerAndOrg(w, r)
	if !ok {
		return
	}
	if !isManager(caller.Role) {
		h.writeError(w, http.StatusForbidden, "only owners and admins can suspend and restore members")
		return
	}
	target, ok := h.targetMember(w, r, org.ID)
	if !ok {
		return
	}
	if target.ID == caller.ID {
		h.writeError(w, http.StatusBadRequest, "you can't suspend yourself")
		return
	}
	err := h.saveSuspended(r.Context(), target.ID, suspended)
	if errors.Is(err, errOwnerSuspension) {
		h.writeError(w, http.StatusBadRequest, "transfer ownership before suspending the owner")
		return
	}
	if err != nil {
		h.serverError(w, r, err)
		return
	}
	if suspended {
		// The suspension is saved first, so no new login can start meanwhile.
		if err := h.logOut(r.Context(), org, target.HeadscaleUserID); err != nil {
			h.loggerFromContext(r.Context()).Error("log out suspended member", "error", err)
			h.writeError(w, http.StatusServiceUnavailable, "the member is suspended, but their devices couldn't be logged out, restore and suspend them again to retry")
			return
		}
	}
	h.writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// errOwnerSuspension means the organization's owner was to be suspended.
var errOwnerSuspension = errors.New("the owner can't be suspended")

// saveSuspended suspends or restores userID. Suspending also deletes their
// unused invites, which they could otherwise accept with another account.
func (h *Handlers) saveSuspended(ctx context.Context, userID string, suspended bool) error {
	q, commit, rollback, err := h.queries.StartTx(ctx)
	if err != nil {
		return err
	}
	defer rollback()
	n, err := q.SetUserSuspended(ctx, sqlcgen.SetUserSuspendedParams{Suspended: boolToInt64(suspended), ID: userID})
	if err != nil {
		return err
	}
	// Nobody could restore a suspended owner, so the query skips them.
	if n == 0 {
		return errOwnerSuspension
	}
	if suspended {
		if err := q.DeletePendingInvitesByCreator(ctx, userID); err != nil {
			return err
		}
	}
	return commit()
}

// logOut revokes the pre-auth keys of the headscale user hsUserID and logs
// out their devices. It restarts headscale first: a login waiting on its
// confirmation page would otherwise still add a device later, as confirming
// it doesn't ask ownscale again.
func (h *Handlers) logOut(ctx context.Context, org sqlcgen.Organization, hsUserID string) error {
	// An admin closing the page mustn't leave the job half done.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), logOutTimeout)
	defer cancel()

	if err := h.orgs.ForOrg(org).Restart(ctx); err != nil {
		return err
	}
	client, err := h.orgs.Ensure(ctx, org.Subdomain)
	if err != nil {
		return err
	}
	keys, err := client.ListPreAuthKeys(ctx)
	if err != nil {
		return err
	}
	for _, k := range keys {
		if k.User == nil || k.User.ID != hsUserID || k.Revoked || k.Expired {
			continue
		}
		if err := client.RevokePreAuthKey(ctx, k.ID); err != nil {
			return err
		}
	}
	nodes, err := client.ListNodes(ctx)
	if err != nil {
		return err
	}
	// On a device others are logged in to as well, their logins are kept.
	for _, n := range nodes {
		if n.User == nil || n.User.ID != hsUserID || n.Expired {
			continue
		}
		if err := client.ExpireNode(ctx, n.ID); err != nil {
			return err
		}
	}
	return nil
}

// ownedBySuspended reports whether a suspended member of the caller's
// organization owns node nodeID.
func (h *Handlers) ownedBySuspended(r *http.Request, client *hscl.Client, nodeID string) (bool, error) {
	caller, ok := auth.UserFromContext(r.Context())
	if !ok {
		return false, nil
	}
	node, err := client.GetNode(r.Context(), nodeID)
	if err != nil {
		return false, err
	}
	members, err := h.queries.ListUsersByOrganization(r.Context(), caller.OrganizationID)
	if err != nil {
		return false, err
	}
	for i := range members {
		if members[i].Suspended != 0 && node.User != nil && ownsHeadscaleUser(&members[i], node.User.ID) {
			return true, nil
		}
	}
	return false, nil
}
