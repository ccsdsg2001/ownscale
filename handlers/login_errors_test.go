package handlers

import (
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gabriel-vasile/ownscale/auth"
	"github.com/gabriel-vasile/ownscale/auth/oidcprovider"
	"github.com/gabriel-vasile/ownscale/orgs"

	vwa "github.com/descope/virtualwebauthn"
	"github.com/markbates/goth"
	"github.com/markbates/goth/gothic"
	"github.com/zitadel/oidc/v3/pkg/oidc"
)

// TestLoginErrors verifies each failure has the same status and message on
// the page the browser shows and in the JSON the console reads.
func TestLoginErrors(t *testing.T) {
	const next = "/devices?q=a"
	const retry = "/login?next=%2Fdevices%3Fq%3Da"
	tests := []struct {
		name       string
		err        error
		next       string
		wantStatus int
		wantMsg    string
		wantLink   string
	}{
		{"invite", &inviteInvalidError{"This invite has expired."}, "/invite/tok", http.StatusGone, "This invite has expired.", "/login"},
		{"max orgs", orgs.ErrMaxOrgs, next, http.StatusForbidden, "isn't accepting new organizations", retry},
		{"client limit", orgs.ErrClientLimit, next, http.StatusTooManyRequests, "Too many organizations", retry},
		{"headscale unavailable", errHeadscaleUnavailable, next, http.StatusServiceUnavailable, "unavailable", retry},
		{"store full", errStoreFull, next, http.StatusServiceUnavailable, "Too many sign-ups", retry},
		{"username taken", errUsernameTaken, next, http.StatusConflict, "already taken", retry},
		{"not a member", oidcprovider.ErrNotMember, next, http.StatusForbidden, "You aren't a member", retry},
		{"suspended", auth.ErrSuspended, next, http.StatusForbidden, "Your account is suspended", retry},
		{"pending approval", auth.ErrPendingApproval, next, http.StatusForbidden, "waiting for an admin", retry},
		{"provider", errProviderSignIn, next, http.StatusBadRequest, "didn't complete", retry},
		{"unexpected", errors.New("boom"), next, http.StatusInternalServerError, "Something went wrong", retry},
		{"unsafe next", errProviderSignIn, "//evil.example", http.StatusBadRequest, "didn't complete", "/login"},
	}
	h, _ := newTestHandlers(t)
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := fmt.Errorf("secret detail: %w", tt.err)
			req := httptest.NewRequest(http.MethodGet, "/", nil)

			rec := httptest.NewRecorder()
			h.writeLoginError(rec, req, err)
			var body struct{ Error string }
			if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
				t.Fatalf("body %q: %v", rec.Body, err)
			}
			if rec.Code != tt.wantStatus || !strings.Contains(body.Error, tt.wantMsg) {
				t.Errorf("JSON = %d %q, want %d and %q", rec.Code, body.Error, tt.wantStatus, tt.wantMsg)
			}

			rec = httptest.NewRecorder()
			h.writeLoginErrorPage(rec, req, "Title", tt.next, err)
			page := wantErrorPage(t, rec, tt.wantStatus)
			for _, want := range []string{body.Error, `href="` + tt.wantLink + `"`} {
				if !strings.Contains(page, want) {
					t.Errorf("page doesn't contain %q:\n%s", want, page)
				}
			}
			if strings.Contains(page+body.Error, "secret detail") {
				t.Error("response reveals the internal error")
			}
		})
	}
}

// wantErrorPage checks rec is an HTML page with status and returns its
// unescaped content.
func wantErrorPage(t *testing.T, rec *httptest.ResponseRecorder, status int) string {
	t.Helper()
	if ct := rec.Header().Get("Content-Type"); rec.Code != status || !strings.HasPrefix(ct, "text/html") {
		t.Fatalf("response = %d %q, want %d and an HTML page: %s", rec.Code, ct, status, rec.Body)
	}
	return html.UnescapeString(rec.Body.String())
}

// TestAuthCallbackErrorPage verifies failures at each step of a sign-in
// through a provider show a page.
func TestAuthCallbackErrorPage(t *testing.T) {
	tests := []struct {
		name        string
		providerErr error
		next        string
		wantStatus  int
	}{
		{name: "provider", providerErr: errors.New("no session"), wantStatus: http.StatusBadRequest},
		{name: "sign-up", next: "/invite/no-such-token", wantStatus: http.StatusGone},
		{name: "finishing the login", next: "/authorize/callback?id=unknown", wantStatus: http.StatusInternalServerError},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			setupSessions()
			h, queries := newTestHandlers(t)
			h.oidc = newTestOIDCStorage(t, queries.Queries)

			orig := gothic.CompleteUserAuth
			t.Cleanup(func() { gothic.CompleteUserAuth = orig })
			gothic.CompleteUserAuth = func(http.ResponseWriter, *http.Request) (goth.User, error) {
				return goth.User{Provider: "oidc1", UserID: "new-user-id", Email: "new@example.com"}, tt.providerErr
			}
			req := httptest.NewRequest(http.MethodGet, "/auth/oidc1/callback", nil)
			req.AddCookie(&http.Cookie{Name: nextCookieName, Value: tt.next})
			rec := httptest.NewRecorder()
			h.AuthCallback(rec, req)
			wantErrorPage(t, rec, tt.wantStatus)
		})
	}
}

// TestPasskeyFinishLoginErrorIsJSON verifies the console can read why a
// passkey account can't sign in to an organization's tailnet.
func TestPasskeyFinishLoginErrorIsJSON(t *testing.T) {
	setupSessions()
	h, queries := newTestHandlersWithBaseDomain(t, testBaseDomain)
	storage := newTestOIDCStorage(t, queries.Queries)
	h.oidc = storage
	client := insertTestOIDCClient(t, queries.Queries, insertUser(t, queries).OrganizationID)
	authReq, err := storage.CreateAuthRequest(t.Context(), &oidc.AuthRequest{
		ClientID:     client.ClientID,
		RedirectURI:  "https://acme.example.com/oidc/callback",
		ResponseType: oidc.ResponseTypeCode,
		Scopes:       []string{oidc.ScopeOpenID},
	}, "")
	if err != nil {
		t.Fatalf("CreateAuthRequest: %v", err)
	}

	begin := httptest.NewRequest(http.MethodPost, "/api/passkey/register/begin",
		strings.NewReader(`{"username":"outsider","next":"/authorize/callback?id=`+authReq.GetID()+`"}`))
	rec := runCeremony(t, h.PasskeyRegisterBegin, h.PasskeyRegisterFinish, begin,
		registerBuilder(testRelyingParty(testBaseDomain), vwa.NewAuthenticator(), vwa.NewCredential(vwa.KeyTypeEC2)))

	var body struct{ Error string }
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("body %q: %v", rec.Body, err)
	}
	if rec.Code != http.StatusForbidden || !strings.HasPrefix(body.Error, "You aren't a member") {
		t.Errorf("response = %d %q, want 403 and the reason", rec.Code, body.Error)
	}
}
