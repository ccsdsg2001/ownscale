package handlers

import (
	"errors"
	"net/http"
	"net/url"

	"github.com/gabriel-vasile/ownscale/auth"
	"github.com/gabriel-vasile/ownscale/auth/oidcprovider"
	"github.com/gabriel-vasile/ownscale/errorpage"
	"github.com/gabriel-vasile/ownscale/orgs"
)

// errProviderSignIn means the login provider's part of a sign-in failed: the
// person canceled it or took too long, or the provider refused.
var errProviderSignIn = errors.New("sign-in with the provider failed")

// explainLoginError returns the status and message for err, a failure to sign
// up, in or out, and logs what an operator should know about.
func (h *Handlers) explainLoginError(r *http.Request, err error) (int, string) {
	if invErr, ok := errors.AsType[*inviteInvalidError](err); ok {
		return http.StatusGone, invErr.Error()
	}
	switch {
	case errors.Is(err, orgs.ErrMaxOrgs):
		return http.StatusForbidden, "This server isn't accepting new organizations. Ask an organization's admin for an invite."
	case errors.Is(err, orgs.ErrClientLimit):
		return http.StatusTooManyRequests, "Too many organizations were used from your network address. Try again later."
	case errors.Is(err, errHeadscaleUnavailable), errors.Is(err, orgs.ErrNotRunning):
		h.logger.Warn("sign-up: headscale unavailable", "error", err)
		return http.StatusServiceUnavailable, "Headscale is unavailable right now. Try again in a moment."
	case errors.Is(err, errStoreFull):
		h.logger.Warn("too many sign-ups in progress", "error", err)
		return http.StatusServiceUnavailable, "Too many sign-ups are in progress. Try again in a moment."
	case errors.Is(err, errUsernameTaken):
		return http.StatusConflict, "That username is already taken in this organization."
	case errors.Is(err, oidcprovider.ErrNotMember):
		return http.StatusForbidden, "You aren't a member of this organization. Ask its owner for an invite."
	case errors.Is(err, auth.ErrSuspended):
		return http.StatusForbidden, "Your account is suspended. Contact an admin of this organization."
	case errors.Is(err, auth.ErrPendingApproval):
		return http.StatusForbidden, "Your account is waiting for an admin of this organization to approve it."
	case errors.Is(err, errProviderSignIn):
		h.logger.Error("sign-in with provider", "error", err)
		return http.StatusBadRequest, "Signing in with your provider didn't complete. Please try again."
	}
	h.loggerFromContext(r.Context()).Error("request failed", "error", err)
	return http.StatusInternalServerError, "Something went wrong on our side. Try again in a moment."
}

// writeLoginError responds to the console's own requests.
func (h *Handlers) writeLoginError(w http.ResponseWriter, r *http.Request, err error) {
	status, msg := h.explainLoginError(r, err)
	h.writeError(w, status, msg)
}

// writeLoginErrorPage responds to requests the browser itself makes, where
// JSON would be shown as is. Its link signs in again, on the way to next.
func (h *Handlers) writeLoginErrorPage(w http.ResponseWriter, r *http.Request, title, next string, err error) {
	status, msg := h.explainLoginError(r, err)
	link := "/login"
	// Another try can't fix an invalid invite.
	if _, badInvite := errors.AsType[*inviteInvalidError](err); !badInvite && isSafeNext(next) {
		link += "?next=" + url.QueryEscape(next)
	}
	errorpage.Write(w, status, errorpage.Page{
		Title:    title,
		Message:  msg,
		LinkText: "Back to sign in",
		LinkURL:  link,
	})
}
