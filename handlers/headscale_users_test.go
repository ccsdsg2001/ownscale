package handlers

import (
	"testing"

	"github.com/gabriel-vasile/ownscale/funnelproxy"
	"github.com/gabriel-vasile/ownscale/hscl"
	"github.com/juanfont/headscale/hscontrol/types"
)

func TestHeadscaleNameFromEmail(t *testing.T) {
	tests := []struct {
		name, email, want string
	}{
		{"plain", "alice@example.com", "alice"},
		{"uppercase", "Alice@Example.com", "alice"},
		{"allowed punctuation", "a.b_c-d@example.com", "a.b_c-d"},
		{"plus", "gabriel.vasile+okta@example.com", "gabriel.vasile-okta"},
		{"quoted at signs", `"a@b@c"@example.com`, "a-b-c-"},
		{"leading punctuation", "_.+alice@example.com", "alice"},
		{"leading digit", "42@example.com", "42"},
		{"non-ASCII letters", "josé@example.com", "josé"},
		{"non-ASCII leading digit", "٣alice@example.com", "alice"},
		{"one character", "a@example.com", "user"},
		{"one non-ASCII character", "é@example.com", "user"},
		{"only punctuation", "+++@example.com", "user"},
		{"no at sign", "no-at-sign", "user"},
		{"no local part", "@example.com", "user"},
		{"empty", "", "user"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := headscaleNameFromEmail(tt.email)
			if got != tt.want {
				t.Errorf("headscaleNameFromEmail(%q) = %q, want %q", tt.email, got, tt.want)
			}
			if err := types.ValidateUsername(got); err != nil {
				t.Errorf("headscale refuses %q: %v", got, err)
			}
		})
	}
}

func TestShortID(t *testing.T) {
	got := shortID("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")
	if got != "aaaaaaaa" {
		t.Errorf("shortID = %q, want first 8 chars with dashes stripped", got)
	}
	if got := shortID("short"); got != "short" {
		t.Errorf("shortID(short id) = %q, want unchanged", got)
	}
}

func TestUniqueHeadscaleName(t *testing.T) {
	existing := []hscl.User{{ID: "1", Name: "alice"}, {ID: "2", Name: "alice-google"}}
	tests := []struct {
		name                        string
		candidate, provider, userID string
		existing                    []hscl.User
		want                        string
	}{
		{"no collision", "bob", "google", "user-id", existing, "bob"},
		{"candidate collides", "alice", "microsoft", "user-id", existing, "alice-microsoft"},
		{"provider-qualified collides too", "alice", "google", "12345678-abcd", existing, "alice-google-12345678"},
		{"funnel name reserved", funnelproxy.AgentHeadscaleUserName, "google", "user-id", nil, funnelproxy.AgentHeadscaleUserName + "-google"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := uniqueHeadscaleName(tt.candidate, tt.provider, tt.userID, tt.existing); got != tt.want {
				t.Errorf("uniqueHeadscaleName(%q) = %q, want %q", tt.candidate, got, tt.want)
			}
		})
	}
}
